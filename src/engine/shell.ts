import {
  DriveConnectionStatus,
  EditorState,
  HostMachine,
  PendingInteraction,
  SshFrame,
  TerminalLine,
  TerminalTab,
  TextSegment,
  VfsDirectory,
  VfsNode,
} from '../types/terminal';
import {
  BANDIT17_PRIVATE_KEY,
  decodeBzipLayer,
  decodeGzipLayer,
  formatXxdDump,
} from '../data/virtualSystems';
import {
  findManEntries,
  formatManPageText,
  MAN_ENTRIES,
  searchApropos,
} from '../data/manPages';
import { runGitCommand } from './git';
import {
  installOpencodeToVfs,
  installTerminalAppToVfs,
  isBlenderInstalled,
  isOpencodeInstalled,
  isTerminalAppInstalled,
  runBlenderCli,
  runOpencodeCli,
  runPackageManagerCommand,
  runTerminalAppCli,
} from './packages';
import {
  buildLsListing,
  buildTreeLines,
  calculateDuBytes,
  canReadNode,
  canTraversePath,
  cloneMachineMap,
  detectFileType,
  expandGlobToken,
  extractPrintableStrings,
  formatDisplayPath,
  formatHumanSize,
  getCurrentTimestamp,
  getNodeByteSize,
  isDriveNodePath,
  isExecutable,
  LsOptions,
  normalizePath,
  resolveNode,
  resolveParentDir,
  splitParentAndName,
  writeFileAtPath,
} from './vfs';

let lineCounter = 1;
export function makeLine(segments: TextSegment[]): TerminalLine {
  return { id: `line-${Date.now()}-${lineCounter++}`, segments };
}

export function textLine(text: string, tone: TextSegment['tone'] = 'default', bold = false): TerminalLine {
  return makeLine([{ text, tone, bold }]);
}

export interface DriveRuntimeContext {
  status: DriveConnectionStatus;
  email?: string;
  fileCount?: number;
  folderCount?: number;
}

export interface ExecutionContext {
  machines: Record<string, HostMachine>;
  tab: TerminalTab;
  driveContext?: DriveRuntimeContext;
}

export interface ExecutionOutcome {
  machines: Record<string, HostMachine>;
  tab: TerminalTab;
  shouldResetWorld?: boolean;
  shouldLogout?: boolean;
  shouldCloseTab?: boolean;
  shouldSyncDrive?: boolean;
  shouldConnectDrive?: boolean;
  shouldDisconnectDrive?: boolean;
  shouldSwitchDrive?: boolean;
  shouldMountLocalDrive?: boolean;
}

export function getActiveFrame(tab: TerminalTab): SshFrame {
  return tab.stack[tab.stack.length - 1];
}

export function buildPromptSegments(tab: TerminalTab, machines: Record<string, HostMachine>): TextSegment[] {
  const frame = getActiveFrame(tab);
  const machine = machines[frame.machineId];
  const userObj = machine?.users[frame.user];
  const home = userObj?.home || `/home/${frame.user}`;
  const displayCwd = formatDisplayPath(frame.cwd, home);
  const isRemote = tab.stack.length > 1;
  const promptChar = frame.user === 'root' ? ' # ' : ' % ';

  return [
    { text: frame.user, tone: isRemote ? 'warning' : 'prompt-user', bold: true },
    { text: '@', tone: 'muted' },
    { text: machine?.hostname || frame.machineId, tone: isRemote ? 'accent' : 'prompt-host', bold: true },
    { text: ' ', tone: 'default' },
    { text: displayCwd, tone: 'prompt-path', bold: true },
    { text: promptChar, tone: 'muted', bold: true },
  ];
}

function tokenizeArgs(
  input: string
): Array<{ value: string; quoted: boolean; quoteChar: '"' | "'" | null }> {
  const tokens: Array<{ value: string; quoted: boolean; quoteChar: '"' | "'" | null }> = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let hasToken = false;
  let wasQuoted = false;
  let firstQuote: '"' | "'" | null = null;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < input.length) {
        current += input[++i];
      } else if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      hasToken = true;
    } else {
      if (ch === '"' || ch === "'") {
        quote = ch;
        if (!firstQuote) firstQuote = ch;
        hasToken = true;
        wasQuoted = true;
      } else if (/\s/.test(ch)) {
        if (hasToken) {
          tokens.push({ value: current, quoted: wasQuoted, quoteChar: firstQuote });
          current = '';
          hasToken = false;
          wasQuoted = false;
          firstQuote = null;
        }
      } else if (ch === '\\' && i + 1 < input.length) {
        current += input[++i];
        hasToken = true;
        wasQuoted = true;
      } else if (ch === '#' && !hasToken) {
        // Unquoted `#` at start of word begins a shell comment for rest of line
        break;
      } else {
        current += ch;
        hasToken = true;
      }
    }
  }
  if (hasToken) tokens.push({ value: current, quoted: wasQuoted, quoteChar: firstQuote });
  return tokens;
}

function splitUnquoted(input: string, delimiter: string): string[] {
  const parts: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < input.length) {
        current += ch + input[++i];
        continue;
      }
      if (ch === quote) quote = null;
      current += ch;
    } else {
      if (ch === '"' || ch === "'") {
        quote = ch;
        current += ch;
      } else if (input.slice(i, i + delimiter.length) === delimiter) {
        parts.push(current);
        current = '';
        i += delimiter.length - 1;
      } else {
        current += ch;
      }
    }
  }
  parts.push(current);
  return parts;
}

function expandBraces(token: string): string[] {
  const match = token.match(/^(.*)\{(\d+)\.\.(\d+)\}(.*)$/);
  if (!match) return [token];
  const [, prefix, startStr, endStr, suffix] = match;
  const start = parseInt(startStr, 10);
  const end = parseInt(endStr, 10);
  const padWidth = startStr.length === endStr.length ? startStr.length : 0;
  const count = Math.abs(end - start) + 1;
  // Cap large loops (e.g. {0000..9999}) cleanly while still returning representative sequence
  const maxItems = Math.min(count, 10000);
  const step = start <= end ? 1 : -1;
  const out: string[] = [];
  for (let i = 0; i < maxItems; i++) {
    const n = start + i * step;
    const formatted = padWidth ? String(n).padStart(padWidth, '0') : String(n);
    out.push(`${prefix}${formatted}${suffix}`);
  }
  return out;
}

interface SshConfigEntry {
  hostPattern: string;
  hostName?: string;
  user?: string;
  port?: number;
  identityFile?: string;
}

function parseSshConfig(machine: HostMachine, home: string): SshConfigEntry[] {
  const cfgNode = resolveNode(machine.root, `${home}/.ssh/config`, true);
  if (!cfgNode || cfgNode.type !== 'file') return [];

  const entries: SshConfigEntry[] = [];
  let current: SshConfigEntry | null = null;

  for (const rawLine of cfgNode.content.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const [keyRaw, ...rest] = line.split(/\s+/);
    const key = keyRaw.toLowerCase();
    const val = rest.join(' ');
    if (key === 'host') {
      current = { hostPattern: val };
      entries.push(current);
    } else if (current) {
      if (key === 'hostname') current.hostName = val;
      else if (key === 'user') current.user = val;
      else if (key === 'port') current.port = parseInt(val, 10) || 22;
      else if (key === 'identityfile') current.identityFile = val;
    }
  }
  return entries;
}

function findMachineByHost(
  machines: Record<string, HostMachine>,
  hostOrIp: string,
  currentMachine: HostMachine
): HostMachine | undefined {
  const target = hostOrIp.toLowerCase();
  if (target === 'localhost' || target === '127.0.0.1') {
    return currentMachine;
  }
  return Object.values(machines).find(
    (m) =>
      m.id.toLowerCase() === target ||
      m.hostname.toLowerCase() === target ||
      m.ip === target ||
      (target === 'bandit' && m.id === 'bandit.labs.overthewire.org')
  );
}

function hashHostString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function ensureCustomMachineUser(machine: HostMachine, username: string) {
  if (machine.users[username]) return;
  const home = username === 'root' ? '/root' : `/home/${username}`;
  const group = username === 'root' ? 'root' : username;
  machine.users[username] = {
    username,
    password: '',
    home,
    group,
    authorizedKeys: [],
    shellBehavior: 'normal',
  };

  if (username === 'root') {
    if (!machine.root.children['root']) {
      machine.root.children['root'] = {
        type: 'dir',
        name: 'root',
        mode: '0700',
        owner: 'root',
        group: 'root',
        mtime: getCurrentTimestamp(),
        children: {},
      };
    }
  } else {
    if (!machine.root.children['home'] || machine.root.children['home'].type !== 'dir') {
      machine.root.children['home'] = {
        type: 'dir',
        name: 'home',
        mode: '0755',
        owner: 'root',
        group: 'root',
        mtime: getCurrentTimestamp(),
        children: {},
      };
    }
    const homeParent = machine.root.children['home'] as VfsDirectory;
    if (!homeParent.children[username]) {
      homeParent.children[username] = {
        type: 'dir',
        name: username,
        mode: '0755',
        owner: username,
        group,
        mtime: getCurrentTimestamp(),
        children: {},
      };
    }
  }

  writeFileAtPath(
    machine,
    `${home}/.zshrc`,
    'export SHELL="/bin/zsh"\nexport PATH="/usr/local/bin:/usr/bin:/bin"\nsetopt AUTO_CD\nalias ll="ls -al"\nalias la="ls -A"\nalias l="ls -lh"\n',
    username,
    group,
    false,
    '0644'
  );
  writeFileAtPath(
    machine,
    `${home}/.bashrc`,
    'export PATH="/usr/local/bin:/usr/bin:/bin"\nalias ll="ls -al"\n',
    username,
    group,
    false,
    '0644'
  );
  writeFileAtPath(
    machine,
    `/etc/passwd`,
    `${username}:x:1000:1000:${username}:${home}:/bin/zsh\n`,
    'root',
    'root',
    true,
    '0644'
  );
}

function resolveOrProvisionMachine(
  machines: Record<string, HostMachine>,
  hostOrIp: string,
  currentMachine: HostMachine,
  port = 22,
  defaultUser = 'root'
): HostMachine | undefined {
  const existing = findMachineByHost(machines, hostOrIp, currentMachine);
  if (existing) return existing;

  const trimmed = hostOrIp.trim();
  if (!trimmed || /\s/.test(trimmed) || trimmed.startsWith('-')) {
    return undefined;
  }

  const key = trimmed.toLowerCase();
  const h = hashHostString(key);
  const isIpv4 = /^(\d{1,3}\.){3}\d{1,3}$/.test(trimmed);
  const ip = isIpv4
    ? trimmed
    : `10.${(h & 0xff) % 240 + 10}.${((h >> 8) & 0xff)}.${(((h >> 16) & 0xff) % 250) + 2}`;
  const fpToken = h.toString(36).toUpperCase().padStart(7, '0');
  const now = getCurrentTimestamp();

  const makeDir = (
    name: string,
    childrenList: VfsNode[],
    mode = '0755',
    owner = 'root',
    group = 'root'
  ): VfsDirectory => {
    const children: Record<string, VfsNode> = {};
    for (const c of childrenList) children[c.name] = c;
    return { type: 'dir', name, mode, owner, group, mtime: now, children };
  };

  const makeFile = (
    name: string,
    content: string,
    mode = '0644',
    owner = 'root',
    group = 'root'
  ): VfsNode => ({
    type: 'file',
    name,
    content,
    mode,
    owner,
    group,
    mtime: now,
  });

  const machine: HostMachine = {
    id: key,
    hostname: trimmed,
    ip,
    port,
    role: 'Remote SSH Host',
    osName: 'Ubuntu 24.04 LTS (Browser VM)',
    arch: 'x86_64',
    fingerprint: `SHA256:Host${fpToken}Ed25519Key`,
    defaultUser,
    isCustom: true,
    motd: [
      `Welcome to ${trimmed} (${ip}) — RelayOS Remote Host`,
      `System load:  0.04   Processes: 84   Users logged in: 1`,
    ],
    users: {},
    root: makeDir('/', [
      makeDir('home', []),
      makeDir('root', [], '0700'),
      makeDir('etc', [
        makeFile('hostname', `${trimmed}\n`),
        makeFile('hosts', `127.0.0.1 localhost\n${ip} ${trimmed}\n`),
        makeFile('os-release', 'NAME="Ubuntu"\nVERSION="24.04 LTS"\nID=ubuntu\n'),
        makeFile('passwd', 'root:x:0:0:root:/root:/bin/bash\n'),
      ]),
      makeDir('usr', [makeDir('bin', [])]),
      makeDir('tmp', [], '1777'),
      makeDir('var', [makeDir('log', [])]),
    ]),
  };

  ensureCustomMachineUser(machine, defaultUser);
  machines[key] = machine;
  return machine;
}

function isKnownHost(machine: HostMachine, home: string, host: string, ip: string): boolean {
  const kh = resolveNode(machine.root, `${home}/.ssh/known_hosts`, true);
  if (!kh || kh.type !== 'file') return false;
  return kh.content.split('\n').some((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return false;
    const firstCol = trimmed.split(/\s+/)[0] || '';
    const aliases = firstCol.split(',');
    return aliases.includes(host) || aliases.includes(ip);
  });
}

function addKnownHost(
  machine: HostMachine,
  user: string,
  group: string,
  home: string,
  host: string,
  ip: string,
  fingerprint: string
) {
  const sshDirPath = `${home}/.ssh`;
  if (!resolveNode(machine.root, sshDirPath, true)) {
    const parent = resolveParentDir(machine.root, sshDirPath);
    if (parent) {
      parent.parent.children['.ssh'] = {
        type: 'dir',
        name: '.ssh',
        mode: '0700',
        owner: user,
        group,
        mtime: getCurrentTimestamp(),
        children: {},
      };
    }
  }
  const hostCol = ip && ip !== host ? `${host},${ip}` : host;
  const entry = `${hostCol} ssh-ed25519 ${fingerprint}\n`;
  writeFileAtPath(machine, `${home}/.ssh/known_hosts`, entry, user, group, true, '0644');
}

export function recordKnownHostEntry(
  machine: HostMachine,
  user: string,
  host: string,
  ip: string,
  fingerprint: string
): void {
  const userObj = machine.users[user];
  const group = userObj?.group || 'staff';
  const home = userObj?.home || (user === 'root' ? '/root' : `/home/${user}`);
  addKnownHost(machine, user, group, home, host, ip, fingerprint);
}

function getKnownFingerprintsForHost(machine: HostMachine, home: string, host: string): string[] {
  const kh = resolveNode(machine.root, `${home}/.ssh/known_hosts`, true);
  if (!kh || kh.type !== 'file') return [];
  const lowerHost = host.toLowerCase();
  const fps: string[] = [];
  for (const line of kh.content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const parts = trimmed.split(/\s+/);
    if (parts.length < 3) continue;
    const aliases = parts[0].split(',').map((a) => a.toLowerCase());
    if (aliases.includes(lowerHost)) {
      fps.push(parts[2]);
    }
  }
  return fps;
}

function isLocalOrPrivateSshHost(host: string): boolean {
  const lower = host.trim().toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === 'local' ||
    lower.endsWith('.local') ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(lower)) return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(lower)) return true;
  const m172 = lower.match(/^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  return false;
}

function getLocalPublicKey(
  machine: HostMachine,
  cwd: string,
  home: string,
  identityPath?: string
): { pubKey: string | null; privateMatchHint?: string } {
  if (identityPath) {
    const absPriv = normalizePath(identityPath, cwd, home);
    const privNode = resolveNode(machine.root, absPriv, true);
    if (privNode && privNode.type === 'file') {
      const pubNode = resolveNode(machine.root, `${absPriv}.pub`, true);
      if (pubNode && pubNode.type === 'file') {
        return { pubKey: pubNode.content.trim() };
      }
      if (privNode.content.includes('Bandit14LocalPrivateKeyDemoRelayOS')) {
        return {
          pubKey: 'ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQDNfBandit14Key9x2k9pQ bandit13@bandit',
        };
      }
      if (privNode.content.includes('Bandit17PrivateKeyFromPort31790')) {
        return {
          pubKey: 'ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQDNfBandit17Key31790 bandit16@bandit',
        };
      }
    }
    return { pubKey: null };
  }

  const defaultPub = resolveNode(machine.root, `${home}/.ssh/id_ed25519.pub`, true);
  if (defaultPub && defaultPub.type === 'file') {
    return { pubKey: defaultPub.content.trim() };
  }
  return { pubKey: null };
}

function completeSshConnection(
  machines: Record<string, HostMachine>,
  tab: TerminalTab,
  targetMachineId: string,
  targetUser: string,
  remoteCommand?: string
): { tab: TerminalTab; lines: TerminalLine[] } {
  const targetMachine = machines[targetMachineId];
  const userObj = targetMachine.users[targetUser];
  const nextFrame: SshFrame = {
    machineId: targetMachine.id,
    user: targetUser,
    cwd: userObj.home,
    env: {
      USER: targetUser,
      LOGNAME: targetUser,
      HOME: userObj.home,
      HOSTNAME: targetMachine.hostname,
      PATH: '/usr/local/bin:/usr/bin:/bin',
      SHELL: '/bin/zsh',
      ZSH_VERSION: '5.9',
      HISTFILE: `${userObj.home}/.zsh_history`,
      TERM: 'xterm-256color',
      PWD: userObj.home,
    },
    aliases: {
      ll: 'ls -al',
      la: 'ls -A',
      l: 'ls -lh',
      'ls-al': 'ls -al',
      '..': 'cd ..',
      '...': 'cd ../..',
    },
    inUpperShell: userObj.shellBehavior === 'uppershell',
  };

  if (remoteCommand) {
    const tempTab: TerminalTab = {
      ...tab,
      stack: [...tab.stack, nextFrame],
      lines: [],
      pendingInteraction: null,
    };
    const remoteRes = executePipeline(remoteCommand, machines, tempTab, true);
    return {
      tab: { ...tab, pendingInteraction: null },
      lines: remoteRes.collected,
    };
  }

  if (userObj.shellBehavior === 'byebye') {
    return {
      tab: { ...tab, pendingInteraction: null },
      lines: [
        textLine('Byebye !', 'warning'),
        textLine(`Connection to ${targetMachine.hostname} closed.`, 'muted'),
      ],
    };
  }

  if (userObj.shellBehavior === 'showtext') {
    const textNode = resolveNode(targetMachine.root, `${userObj.home}/text.txt`, true);
    const editor: EditorState = {
      mode: 'more',
      filePath: `${userObj.home}/text.txt`,
      content: textNode && textNode.type === 'file' ? textNode.content : '',
      isNew: false,
      shellPath: '/bin/sh',
    };
    return {
      tab: {
        ...tab,
        title: `${targetUser}@${targetMachine.hostname}`,
        stack: [...tab.stack, nextFrame],
        pendingInteraction: null,
        editor,
      },
      lines: [],
    };
  }

  const motdLines = targetMachine.motd.map((m) => textLine(m, 'muted'));
  return {
    tab: {
      ...tab,
      title: `${targetUser}@${targetMachine.hostname}`,
      stack: [...tab.stack, nextFrame],
      pendingInteraction: null,
    },
    lines: [
      ...motdLines,
      ...(userObj.shellBehavior === 'uppershell'
        ? [textLine('Welcome to uppershell! Everything you type is converted to UPPERCASE.', 'warning')]
        : [textLine(`Type "exit" to disconnect from ${targetMachine.hostname}.`, 'muted')]),
    ],
  };
}

export function handlePendingInteraction(
  rawInput: string,
  context: ExecutionContext
): ExecutionOutcome {
  const machines = cloneMachineMap(context.machines);
  const tab = { ...context.tab, lines: [...context.tab.lines], stack: [...context.tab.stack] };
  const pending = tab.pendingInteraction;
  if (!pending) return { machines, tab };

  const frame = getActiveFrame(tab);
  const currentMachine = machines[frame.machineId];
  const currentUser = currentMachine.users[frame.user];
  const currentHome = currentUser?.home || `/home/${frame.user}`;

  if (pending.kind === 'ssh-fingerprint') {
    const answer = rawInput.trim().toLowerCase();
    tab.lines.push(textLine(rawInput, 'default'));
    if (answer === 'yes' || answer === 'y') {
      addKnownHost(
        currentMachine,
        frame.user,
        currentUser?.group || 'staff',
        currentHome,
        pending.hostAlias,
        pending.ip,
        pending.fingerprint
      );
      tab.lines.push(
        textLine(
          `Warning: Permanently added '${pending.hostAlias},${pending.ip}' (ED25519) to the list of known hosts.`,
          'warning'
        )
      );

      const targetMachine = machines[pending.targetMachineId];
      const targetUser = targetMachine.users[pending.targetUser];
      const { pubKey } = getLocalPublicKey(currentMachine, frame.cwd, currentHome, pending.identityFile);

      if (pubKey && targetUser && targetUser.authorizedKeys.includes(pubKey)) {
        const connected = completeSshConnection(
          machines,
          tab,
          targetMachine.id,
          pending.targetUser,
          pending.remoteCommand
        );
        connected.tab.lines.push(...connected.lines);
        return { machines, tab: connected.tab };
      }

      tab.pendingInteraction = {
        kind: 'ssh-password',
        targetMachineId: pending.targetMachineId,
        targetUser: pending.targetUser,
        hostAlias: pending.hostAlias,
        attempts: 0,
        remoteCommand: pending.remoteCommand,
      };
      return { machines, tab };
    } else {
      tab.pendingInteraction = null;
      tab.lines.push(textLine('Host key verification failed.', 'error'));
      return { machines, tab };
    }
  }

  if (pending.kind === 'ssh-password') {
    tab.lines.push(textLine('••••••••', 'muted'));
    const targetMachine = machines[pending.targetMachineId];
    const targetUser = targetMachine.users[pending.targetUser];

    if (targetUser && (targetMachine.isCustom || rawInput === targetUser.password)) {
      const connected = completeSshConnection(
        machines,
        tab,
        targetMachine.id,
        pending.targetUser,
        pending.remoteCommand
      );
      connected.tab.lines.push(...connected.lines);
      return { machines, tab: connected.tab };
    }

    const nextAttempts = pending.attempts + 1;
    if (nextAttempts >= 3) {
      tab.pendingInteraction = null;
      tab.lines.push(textLine(`${pending.targetUser}@${pending.hostAlias}: Permission denied (publickey,password).`, 'error'));
      return { machines, tab };
    }

    tab.lines.push(textLine('Permission denied, please try again.', 'error'));
    tab.pendingInteraction = { ...pending, attempts: nextAttempts };
    return { machines, tab };
  }

  return { machines, tab };
}

function expandEnvVars(str: string, env: Record<string, string>, lastExitCode = 0): string {
  return str
    .replace(/\$\?/g, String(lastExitCode))
    .replace(/\$0\b/g, env.SHELL || '/bin/zsh')
    .replace(/\$\$/g, '1042')
    .replace(/\$RANDOM\b/g, () => String(Math.floor(Math.random() * 32768)))
    .replace(/\$\{([A-Za-z_][A-Za-z0-9_]*):-([^}]*)\}/g, (_, name, fallback) => env[name] || fallback)
    .replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, name) => env[name] ?? '')
    .replace(/\$([A-Za-z_][A-Za-z0-9_]*)/g, (_, name) => env[name] ?? '');
}

function runBandit24CronSpool(machines: Record<string, HostMachine>, tab: TerminalTab) {
  const frame = getActiveFrame(tab);
  const machine = machines[frame.machineId];
  if (machine.id !== 'bandit.labs.overthewire.org') return;
  const spoolNode = resolveNode(machine.root, '/var/spool/bandit24/foo', true);
  if (!spoolNode || spoolNode.type !== 'dir') return;

  const entries = Object.values(spoolNode.children);
  if (entries.length === 0) return;

  const bandit24Account = machine.users['bandit24'];
  if (!bandit24Account) return;

  for (const item of entries) {
    if (item.type === 'file' && isExecutable(item)) {
      const tempTab: TerminalTab = {
        ...tab,
        stack: [
          ...tab.stack,
          {
            machineId: machine.id,
            user: 'bandit24',
            cwd: '/var/spool/bandit24/foo',
            env: {
              USER: 'bandit24',
              HOME: bandit24Account.home,
              HOSTNAME: machine.hostname,
              PATH: '/usr/local/bin:/usr/bin:/bin',
            },
          },
        ],
        lines: [],
      };
      for (const rawLine of item.content.split('\n')) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        runShellStatement(line, machines, tempTab);
      }
      delete spoolNode.children[item.name];
    }
  }
}

export function executeShellInput(
  rawCommand: string,
  context: ExecutionContext
): ExecutionOutcome {
  const machines = cloneMachineMap(context.machines);
  let tab: TerminalTab = {
    ...context.tab,
    lines: [...context.tab.lines],
    stack: [...context.tab.stack],
    history: [...context.tab.history],
  };

  if (tab.pendingInteraction) {
    return handlePendingInteraction(rawCommand, { machines, tab });
  }

  const trimmed = rawCommand.trim();
  const promptSegs = buildPromptSegments(tab, machines);
  tab.lines.push(makeLine([...promptSegs, { text: rawCommand, tone: 'default' }]));

  if (!trimmed) {
    return { machines, tab };
  }

  if (tab.history[tab.history.length - 1] !== trimmed) {
    tab.history.push(trimmed);
  }

  const activeFrameForHist = getActiveFrame(tab);
  const histMachine = machines[activeFrameForHist.machineId];
  const histUser = histMachine?.users[activeFrameForHist.user];
  if (histMachine && histUser && !trimmed.startsWith(' ')) {
    writeFileAtPath(
      histMachine,
      `${histUser.home}/.zsh_history`,
      trimmed + '\n',
      activeFrameForHist.user,
      histUser.group || 'staff',
      true,
      '0600'
    );
  }

  const frame = getActiveFrame(tab);
  if (frame.inUpperShell) {
    if (trimmed === '$0') {
      const nextStack = [...tab.stack];
      nextStack[nextStack.length - 1] = { ...frame, inUpperShell: false };
      tab.stack = nextStack;
      tab.lines.push(textLine('Escaped uppershell to /bin/sh.', 'success'));
      return { machines, tab };
    }
    const upperRes = runShellStatement(trimmed.toUpperCase(), machines, tab, context.driveContext);
    return {
      machines,
      tab: upperRes.tab,
      shouldResetWorld: upperRes.shouldResetWorld,
      shouldLogout: upperRes.shouldLogout,
      shouldCloseTab: upperRes.shouldCloseTab,
      shouldSyncDrive: upperRes.shouldSyncDrive,
      shouldConnectDrive: upperRes.shouldConnectDrive,
      shouldDisconnectDrive: upperRes.shouldDisconnectDrive,
      shouldSwitchDrive: upperRes.shouldSwitchDrive,
      shouldMountLocalDrive: upperRes.shouldMountLocalDrive,
    };
  }

  const res = runShellStatement(trimmed, machines, tab, context.driveContext);
  runBandit24CronSpool(machines, res.tab);
  return {
    machines,
    tab: res.tab,
    shouldResetWorld: res.shouldResetWorld,
    shouldLogout: res.shouldLogout,
    shouldCloseTab: res.shouldCloseTab,
    shouldSyncDrive: res.shouldSyncDrive,
    shouldConnectDrive: res.shouldConnectDrive,
    shouldDisconnectDrive: res.shouldDisconnectDrive,
    shouldSwitchDrive: res.shouldSwitchDrive,
    shouldMountLocalDrive: res.shouldMountLocalDrive,
  };
}

function expandCommandSubstitutions(
  statement: string,
  machines: Record<string, HostMachine>,
  tab: TerminalTab
): string {
  return statement.replace(/\$\(([^()]+)\)/g, (_, innerCmd: string) => {
    const tempTab: TerminalTab = { ...tab, lines: [] };
    const pipeRes = executePipeline(innerCmd.trim(), machines, tempTab, true);
    return pipeRes.collected
      .map((l) => l.segments.map((s) => s.text).join(''))
      .join(' ')
      .trim();
  });
}

function splitLogicalOperators(segment: string): Array<{ op: 'start' | '&&' | '||'; cmd: string }> {
  const result: Array<{ op: 'start' | '&&' | '||'; cmd: string }> = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let nextOp: 'start' | '&&' | '||' = 'start';

  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i];
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < segment.length) {
        current += ch + segment[++i];
        continue;
      }
      if (ch === quote) quote = null;
      current += ch;
    } else {
      if (ch === '"' || ch === "'") {
        quote = ch;
        current += ch;
      } else if (segment.slice(i, i + 2) === '&&') {
        result.push({ op: nextOp, cmd: current.trim() });
        current = '';
        nextOp = '&&';
        i++;
      } else if (segment.slice(i, i + 2) === '||') {
        result.push({ op: nextOp, cmd: current.trim() });
        current = '';
        nextOp = '||';
        i++;
      } else {
        current += ch;
      }
    }
  }
  result.push({ op: nextOp, cmd: current.trim() });
  return result.filter((item) => item.cmd.length > 0);
}

function runShellStatement(
  rawStatement: string,
  machines: Record<string, HostMachine>,
  tab: TerminalTab,
  driveContext?: DriveRuntimeContext
): {
  tab: TerminalTab;
  shouldResetWorld?: boolean;
  shouldLogout?: boolean;
  shouldCloseTab?: boolean;
  shouldSyncDrive?: boolean;
  shouldConnectDrive?: boolean;
  shouldDisconnectDrive?: boolean;
  shouldSwitchDrive?: boolean;
  shouldMountLocalDrive?: boolean;
} {
  const strippedComment = rawStatement.trim();
  if (!strippedComment || strippedComment.startsWith('#')) {
    return { tab };
  }
  const withoutBg = strippedComment.replace(/\s+&\s*$/, '').trim();
  const statement = expandCommandSubstitutions(withoutBg, machines, tab);
  // Support `for VAR in ITEMS; do BODY; done` (optionally piped e.g. `| nc localhost 30002`)
  const forMatch = statement.match(
    /^for\s+([A-Za-z_][A-Za-z0-9_]*)\s+in\s+(.+?);\s*do\s+(.+?);\s*done(?:\s*\|\s*(.+))?$/
  );
  if (forMatch) {
    const [, varName, itemsRaw, bodyCmd, postPipe] = forMatch;
    const itemTokens = tokenizeArgs(itemsRaw).flatMap((t) =>
      t.quoted ? [t.value] : expandBraces(t.value)
    );
    const frame = getActiveFrame(tab);
    const collectedOutput: TerminalLine[] = [];

    // Cap iterations in UI so {0000..9999} completes instantaneously
    const capped = itemTokens.slice(0, 10000);
    for (const val of capped) {
      const nextEnv = { ...frame.env, [varName]: val };
      const tempFrame = { ...frame, env: nextEnv };
      const tempTab: TerminalTab = { ...tab, stack: [...tab.stack.slice(0, -1), tempFrame], lines: [] };
      const pipeRes = executePipeline(bodyCmd.trim(), machines, tempTab, true, null, driveContext);
      collectedOutput.push(...pipeRes.collected);
    }

    if (postPipe) {
      const stdinText = collectedOutput
        .map((l) => l.segments.map((s) => s.text).join(''))
        .join('\n');
      const finalRes = executePipeline(postPipe.trim(), machines, tab, false, stdinText, driveContext);
      tab = finalRes.tab;
    } else {
      tab.lines.push(...collectedOutput.slice(0, 200));
      if (collectedOutput.length > 200) {
        tab.lines.push(
          textLine(`... (${collectedOutput.length - 200} additional lines truncated)`, 'muted')
        );
      }
    }
    return { tab };
  }

  let shouldSyncDrive = false;
  let shouldConnectDrive = false;
  let shouldDisconnectDrive = false;
  let shouldSwitchDrive = false;
  let shouldMountLocalDrive = false;

  const semiSegments = splitUnquoted(statement, ';');
  for (const seg of semiSegments) {
    const chain = splitLogicalOperators(seg.trim());
    let prevSuccess = true;
    for (const node of chain) {
      if (node.op === '&&' && !prevSuccess) continue;
      if (node.op === '||' && prevSuccess) continue;
      const result = executePipeline(node.cmd, machines, tab, false, null, driveContext);
      tab = { ...result.tab, lastExitCode: result.success ? 0 : 1 };
      prevSuccess = result.success;
      if (result.shouldSyncDrive) shouldSyncDrive = true;
      if (result.shouldConnectDrive) shouldConnectDrive = true;
      if (result.shouldDisconnectDrive) shouldDisconnectDrive = true;
      if (result.shouldSwitchDrive) shouldSwitchDrive = true;
      if (result.shouldMountLocalDrive) shouldMountLocalDrive = true;
      if (result.shouldResetWorld || result.shouldLogout || result.shouldCloseTab) {
        return {
          tab,
          shouldResetWorld: result.shouldResetWorld,
          shouldLogout: result.shouldLogout,
          shouldCloseTab: result.shouldCloseTab,
          shouldSyncDrive,
          shouldConnectDrive,
          shouldDisconnectDrive,
          shouldSwitchDrive,
          shouldMountLocalDrive,
        };
      }
      if (tab.pendingInteraction || tab.editor) {
        break;
      }
    }
    if (tab.pendingInteraction || tab.editor) break;
  }

  return {
    tab,
    shouldSyncDrive,
    shouldConnectDrive,
    shouldDisconnectDrive,
    shouldSwitchDrive,
    shouldMountLocalDrive,
  };
}

function executePipeline(
  pipelineStr: string,
  machines: Record<string, HostMachine>,
  tab: TerminalTab,
  collectOnly = false,
  initialStdin: string | null = null,
  driveContext?: DriveRuntimeContext
): {
  tab: TerminalTab;
  success: boolean;
  shouldResetWorld?: boolean;
  shouldLogout?: boolean;
  shouldCloseTab?: boolean;
  shouldSyncDrive?: boolean;
  shouldConnectDrive?: boolean;
  shouldDisconnectDrive?: boolean;
  shouldSwitchDrive?: boolean;
  shouldMountLocalDrive?: boolean;
  collected: TerminalLine[];
} {
  const stages = splitUnquoted(pipelineStr, '|').map((s) => s.trim()).filter(Boolean);
  if (stages.length === 0) return { tab, success: true, collected: [] };

  let stdinText: string | null = initialStdin;
  let lastLines: TerminalLine[] = [];
  let success = true;
  let shouldSyncDrive = false;
  let shouldConnectDrive = false;
  let shouldDisconnectDrive = false;
  let shouldSwitchDrive = false;
  let shouldMountLocalDrive = false;

  for (let i = 0; i < stages.length; i++) {
    const isLast = i === stages.length - 1;
    let stageStr = stages[i];
    let redirectPath: string | null = null;
    let appendMode = false;
    let suppressStderr = false;

    // Strip `2>&1`, `2>/dev/null`, `&>/dev/null`
    if (/\s+2>&1\b/.test(stageStr)) {
      stageStr = stageStr.replace(/\s+2>&1\b/g, '').trim();
    }
    if (/\s+2>\s*\/dev\/null\b/.test(stageStr)) {
      suppressStderr = true;
      stageStr = stageStr.replace(/\s+2>\s*\/dev\/null\b/g, '').trim();
    }
    if (/\s+&>\s*\/dev\/null\b/.test(stageStr)) {
      suppressStderr = true;
      redirectPath = '/dev/null';
      stageStr = stageStr.replace(/\s+&>\s*\/dev\/null\b/g, '').trim();
    }

    // Handle here-string `<<< ...`
    const hereParts = splitUnquoted(stageStr, '<<<');
    if (hereParts.length === 2) {
      stageStr = hereParts[0].trim();
      const hereTokens = tokenizeArgs(hereParts[1].trim());
      const frame = getActiveFrame(tab);
      const val = hereTokens
        .map((t) =>
          t.quoteChar === "'" ? t.value : expandEnvVars(t.value, frame.env, tab.lastExitCode ?? 0)
        )
        .join(' ');
      stdinText = val;
    }

    if (isLast && !redirectPath) {
      const appendParts = splitUnquoted(stageStr, '>>');
      if (appendParts.length === 2) {
        stageStr = appendParts[0].trim();
        redirectPath = tokenizeArgs(appendParts[1].trim())[0]?.value || null;
        appendMode = true;
      } else {
        const writeParts = splitUnquoted(stageStr, '>');
        if (writeParts.length === 2) {
          stageStr = writeParts[0].trim();
          redirectPath = tokenizeArgs(writeParts[1].trim())[0]?.value || null;
          appendMode = false;
        }
      }
    }

    // Handle input redirection `< file` (when no `<<<` was matched)
    const inputRedirParts = splitUnquoted(stageStr, '<');
    if (inputRedirParts.length === 2) {
      stageStr = inputRedirParts[0].trim();
      const inFileToken = tokenizeArgs(inputRedirParts[1].trim())[0]?.value;
      if (inFileToken) {
        const frame = getActiveFrame(tab);
        const curMachine = machines[frame.machineId];
        const home = curMachine.users[frame.user]?.home || `/home/${frame.user}`;
        const absIn = normalizePath(inFileToken, frame.cwd, home);
        const inNode = resolveNode(curMachine.root, absIn, true);
        if (!inNode || inNode.type !== 'file') {
          if (!collectOnly) tab.lines.push(textLine(`zsh: no such file or directory: ${inFileToken}`, 'error'));
          return { tab, success: false, collected: [] };
        }
        stdinText = inNode.content;
      }
    }

    let rawTokens = tokenizeArgs(stageStr);
    if (rawTokens.length === 0) continue;

    const frame = getActiveFrame(tab);
    const currentMachine = machines[frame.machineId];
    const currentUser = currentMachine.users[frame.user];
    const home = currentUser?.home || `/home/${frame.user}`;

    // Handle inline shell variable assignment(s) e.g. FOO=bar or FOO=bar cmd
    const tempEnv: Record<string, string> = {};
    while (
      rawTokens.length > 0 &&
      !rawTokens[0].quoted &&
      /^[A-Za-z_][A-Za-z0-9_]*=/.test(rawTokens[0].value)
    ) {
      const eq = rawTokens[0].value.indexOf('=');
      const key = rawTokens[0].value.slice(0, eq);
      const valRaw = rawTokens[0].value.slice(eq + 1);
      tempEnv[key] = expandEnvVars(valRaw, { ...frame.env, ...tempEnv }, tab.lastExitCode ?? 0);
      rawTokens = rawTokens.slice(1);
    }

    if (rawTokens.length === 0 && Object.keys(tempEnv).length > 0) {
      const nextStack = [...tab.stack];
      nextStack[nextStack.length - 1] = {
        ...frame,
        env: { ...frame.env, ...tempEnv },
      };
      tab = { ...tab, stack: nextStack };
      success = true;
      lastLines = [];
      continue;
    }

    // Zsh alias expansion for unquoted first command word (skip if `\cmd` or `command ...`)
    const frameAliases = frame.aliases || {};
    if (
      rawTokens.length > 0 &&
      !rawTokens[0].quoted &&
      frameAliases[rawTokens[0].value] &&
      rawTokens[0].value !== 'alias' &&
      rawTokens[0].value !== 'unalias'
    ) {
      const aliasTokens = tokenizeArgs(frameAliases[rawTokens[0].value]);
      rawTokens = [...aliasTokens, ...rawTokens.slice(1)];
    }

    const activeEnv = Object.keys(tempEnv).length > 0 ? { ...frame.env, ...tempEnv } : frame.env;
    const expandedTokens: string[] = [];
    for (const tok of rawTokens) {
      const envExpanded =
        tok.quoteChar === "'"
          ? tok.value
          : expandEnvVars(tok.value, activeEnv, tab.lastExitCode ?? 0);
      if (tok.quoted) {
        expandedTokens.push(envExpanded);
      } else {
        const braced = expandBraces(envExpanded);
        for (const b of braced) {
          expandedTokens.push(...expandGlobToken(b, currentMachine, frame.cwd, home));
        }
      }
    }

    const cmd = expandedTokens[0];
    const args = expandedTokens.slice(1);

    const execTab =
      Object.keys(tempEnv).length > 0
        ? {
            ...tab,
            stack: [...tab.stack.slice(0, -1), { ...frame, env: activeEnv }],
          }
        : tab;

    const isOutputCaptured = !isLast || Boolean(redirectPath) || collectOnly;
    const outcome = runSingleCommand(
      cmd,
      args,
      stdinText,
      machines,
      execTab,
      isOutputCaptured,
      driveContext
    );
    tab =
      Object.keys(tempEnv).length > 0
        ? {
            ...outcome.tab,
            stack: outcome.tab.stack.map((f, idx) =>
              idx === outcome.tab.stack.length - 1 ? { ...f, env: frame.env } : f
            ),
          }
        : outcome.tab;
    success = outcome.success;
    if (outcome.shouldSyncDrive) shouldSyncDrive = true;
    if (outcome.shouldConnectDrive) shouldConnectDrive = true;
    if (outcome.shouldDisconnectDrive) shouldDisconnectDrive = true;
    if (outcome.shouldSwitchDrive) shouldSwitchDrive = true;
    if (outcome.shouldMountLocalDrive) shouldMountLocalDrive = true;

    if (outcome.shouldResetWorld || outcome.shouldLogout || outcome.shouldCloseTab) {
      return {
        tab,
        success: true,
        shouldResetWorld: outcome.shouldResetWorld,
        shouldLogout: outcome.shouldLogout,
        shouldCloseTab: outcome.shouldCloseTab,
        shouldSyncDrive,
        shouldConnectDrive,
        shouldDisconnectDrive,
        shouldSwitchDrive,
        shouldMountLocalDrive,
        collected: [],
      };
    }

    if (outcome.clearScreen) {
      tab.lines = [];
      lastLines = [];
      stdinText = null;
      continue;
    }

    if (tab.pendingInteraction || tab.editor) {
      if (!collectOnly) tab.lines.push(...outcome.output);
      return {
        tab,
        success,
        shouldSyncDrive,
        shouldConnectDrive,
        shouldDisconnectDrive,
        shouldSwitchDrive,
        shouldMountLocalDrive,
        collected: outcome.output,
      };
    }

    const filteredOutput = suppressStderr
      ? outcome.output.filter((l) => !l.segments.every((s) => s.tone === 'error'))
      : outcome.output;

    if (redirectPath) {
      const absTarget = normalizePath(redirectPath, frame.cwd, home);
      const plainText =
        filteredOutput.map((l) => l.segments.map((s) => s.text).join('')).join('\n') +
        (filteredOutput.length > 0 ? '\n' : '');
      const err = writeFileAtPath(
        currentMachine,
        absTarget,
        plainText,
        frame.user,
        currentUser?.group || 'staff',
        appendMode
      );
      if (err) {
        if (!collectOnly) tab.lines.push(textLine(`zsh: ${err}`, 'error'));
        return {
          tab,
          success: false,
          shouldSyncDrive,
          shouldConnectDrive,
          shouldDisconnectDrive,
          shouldSwitchDrive,
          shouldMountLocalDrive,
          collected: [],
        };
      }
      lastLines = [];
    } else if (!isLast) {
      stdinText = filteredOutput.map((l) => l.segments.map((s) => s.text).join('')).join('\n');
      lastLines = filteredOutput;
    } else {
      lastLines = filteredOutput;
    }

    if (!success) break;
  }

  if (!collectOnly) {
    tab.lines.push(...lastLines);
  }
  return {
    tab,
    success,
    shouldSyncDrive,
    shouldConnectDrive,
    shouldDisconnectDrive,
    shouldSwitchDrive,
    shouldMountLocalDrive,
    collected: lastLines,
  };
}

function expandTrSet(spec: string): string[] {
  let s = spec
    .replace(/\[:lower:\]/g, 'a-z')
    .replace(/\[:upper:\]/g, 'A-Z')
    .replace(/\[:digit:\]/g, '0-9')
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, '\t');

  const chars: string[] = [];
  for (let i = 0; i < s.length; i++) {
    if (i + 2 < s.length && s[i + 1] === '-') {
      const start = s.charCodeAt(i);
      const end = s.charCodeAt(i + 2);
      if (start <= end) {
        for (let c = start; c <= end; c++) chars.push(String.fromCharCode(c));
      } else {
        for (let c = start; c >= end; c--) chars.push(String.fromCharCode(c));
      }
      i += 2;
    } else {
      chars.push(s[i]);
    }
  }
  return chars;
}

function parseFindSizeMatcher(expr: string): (bytes: number) => boolean {
  const m = expr.match(/^([+-]?)(\d+)([ckMGb]?)$/);
  if (!m) return () => true;
  const [, op, numStr, unit] = m;
  let multiplier = 512;
  if (unit === 'c') multiplier = 1;
  else if (unit === 'k') multiplier = 1024;
  else if (unit === 'M') multiplier = 1024 * 1024;
  else if (unit === 'G') multiplier = 1024 * 1024 * 1024;
  else if (unit === 'b') multiplier = 512;

  const target = parseInt(numStr, 10) * multiplier;
  if (op === '+') return (bytes) => bytes > target;
  if (op === '-') return (bytes) => bytes < target;
  return (bytes) => bytes === target;
}

interface SingleCommandOutcome {
  tab: TerminalTab;
  output: TerminalLine[];
  success: boolean;
  clearScreen?: boolean;
  shouldResetWorld?: boolean;
  shouldLogout?: boolean;
  shouldCloseTab?: boolean;
  shouldSyncDrive?: boolean;
  shouldConnectDrive?: boolean;
  shouldDisconnectDrive?: boolean;
  shouldSwitchDrive?: boolean;
  shouldMountLocalDrive?: boolean;
}

function runSingleCommand(
  cmd: string,
  args: string[],
  stdin: string | null,
  machines: Record<string, HostMachine>,
  tab: TerminalTab,
  isOutputCaptured = false,
  driveContext?: DriveRuntimeContext
): SingleCommandOutcome {
  const frame = getActiveFrame(tab);
  const machine = machines[frame.machineId];
  const userObj = machine.users[frame.user];
  const home = userObj?.home || `/home/${frame.user}`;
  const group = userObj?.group || 'staff';

  const fail = (msg: string): SingleCommandOutcome => ({
    tab,
    output: [textLine(msg, 'error')],
    success: false,
  });

  const ok = (output: TerminalLine[]): SingleCommandOutcome => ({
    tab,
    output,
    success: true,
  });

  const readLinesFromArgsOrStdin = (fileArgs: string[], cmdName: string): { lines?: string[]; error?: string } => {
    if (fileArgs.length === 0) {
      if (stdin === null) return { error: `${cmdName}: missing file operand` };
      const split = stdin.endsWith('\n') ? stdin.slice(0, -1).split('\n') : stdin.split('\n');
      return { lines: stdin === '' ? [] : split };
    }
    const collected: string[] = [];
    for (const f of fileArgs) {
      const abs = normalizePath(f, frame.cwd, home);
      if (!canTraversePath(machine, abs, frame.user)) {
        return { error: `${cmdName}: ${f}: Permission denied` };
      }
      const node = resolveNode(machine.root, abs, true);
      if (!node) return { error: `${cmdName}: ${f}: No such file or directory` };
      if (node.type === 'dir') return { error: `${cmdName}: ${f}: Is a directory` };
      if (!canReadNode(machine, abs, node, frame.user)) {
        return { error: `${cmdName}: ${f}: Permission denied` };
      }
      if (node.type === 'file') {
        const split = node.content.endsWith('\n')
          ? node.content.slice(0, -1).split('\n')
          : node.content.split('\n');
        collected.push(...split);
      }
    }
    return { lines: collected };
  };

  if (cmd === 'ls' || cmd === 'ls-al' || cmd === 'll') {
    const opts: LsOptions = {
      all: cmd === 'ls-al' || cmd === 'll',
      long: cmd === 'ls-al' || cmd === 'll',
      human: false,
    };
    const targets: string[] = [];
    for (const a of args) {
      if (a.startsWith('-') && a.length > 1) {
        for (const ch of a.slice(1)) {
          if (ch === 'a' || ch === 'A') opts.all = true;
          else if (ch === 'l') opts.long = true;
          else if (ch === 'h') opts.human = true;
          else if (ch === 'S' || ch === 't' || ch === 'r') {
            // Accepted cleanly
          } else return fail(`ls: invalid option -- '${ch}'`);
        }
      } else {
        targets.push(a);
      }
    }
    if (targets.length === 0) targets.push('.');

    const driveMountPath = `${home}/drive`;
    const out: TerminalLine[] = [];
    let touchedDisconnectedDrive = false;

    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      const absTarget = normalizePath(target, frame.cwd, home);
      if (
        frame.machineId === 'local' &&
        (!driveContext || driveContext.status !== 'connected') &&
        (absTarget === driveMountPath || absTarget.startsWith(driveMountPath + '/'))
      ) {
        touchedDisconnectedDrive = true;
      }
      if (targets.length > 1) out.push(textLine(`${target}:`, 'accent', true));
      const res = buildLsListing(machine, absTarget, frame.cwd, opts, frame.user);
      if (res.error) return fail(res.error);
      for (const segs of res.lines) out.push(makeLine(segs));
      if (targets.length > 1 && i < targets.length - 1) out.push(textLine(''));
    }

    if (touchedDisconnectedDrive) {
      out.push(
        textLine(
          'Google Drive is not connected yet. Use "Sign in with Google" at the top to load your Drive files into ~/drive.',
          'warning'
        )
      );
      return { tab, output: out, success: true, shouldConnectDrive: true };
    }
    return ok(out);
  }

  if (cmd === 'drive') {
    const sub = (args[0] || 'status').toLowerCase();
    if (frame.machineId !== 'local') {
      return fail('drive: Google Drive mount is only available on your local terminal machine.');
    }
    if (sub === 'status') {
      if (!driveContext || driveContext.status === 'disconnected') {
        return {
          tab,
          output: [
            textLine('Google Drive: disconnected', 'warning'),
            textLine('Mount point: ~/drive (empty until signed in)', 'muted'),
            textLine('Click "Sign in with Google" above or run "drive connect" to browse your Drive files.', 'muted'),
          ],
          success: true,
        };
      }
      if (driveContext.status === 'expired') {
        return {
          tab,
          output: [
            textLine('Google Drive: session expired — please reconnect using "Sign in with Google" above.', 'warning'),
          ],
          success: false,
          shouldConnectDrive: true,
        };
      }
      return ok([
        textLine(`Google Drive: ${driveContext.status}${driveContext.email ? ` (${driveContext.email})` : ''}`, 'success'),
        textLine(`Mount point: ~/drive`, 'default'),
        textLine(
          `Synced items: ${driveContext.folderCount ?? 0} folders, ${driveContext.fileCount ?? 0} files`,
          'muted'
        ),
        textLine('Commands: ls ~/drive | ls -al ~/drive | cd ~/drive | drive sync | drive switch | drive mount | drive disconnect', 'muted'),
      ]);
    }
    if (sub === 'sync' || sub === 'refresh') {
      if (!driveContext || driveContext.status !== 'connected') {
        return {
          tab,
          output: [
            textLine('Google Drive is not connected. Use "Sign in with Google" above or run "drive mount".', 'warning'),
          ],
          success: false,
          shouldConnectDrive: true,
        };
      }
      return {
        tab,
        output: [textLine('Syncing Drive files to ~/drive...', 'muted')],
        success: true,
        shouldSyncDrive: true,
      };
    }
    if (sub === 'mount' || sub === 'import' || sub === 'folder') {
      return {
        tab,
        output: [textLine('Opening folder picker to mount a local or synced Google Drive folder into ~/drive...', 'accent')],
        success: true,
        shouldMountLocalDrive: true,
      };
    }
    if (sub === 'switch' || sub === 'account') {
      return {
        tab,
        output: [textLine('Switching Google Drive account — pick an account in the popup...', 'accent')],
        success: true,
        shouldSwitchDrive: true,
      };
    }
    if (sub === 'connect' || sub === 'login') {
      return {
        tab,
        output: [textLine('Use "Sign in with Google" above (or run "drive mount" for a local Drive folder).', 'accent')],
        success: true,
        shouldConnectDrive: true,
      };
    }
    if (sub === 'disconnect' || sub === 'logout') {
      return {
        tab,
        output: [textLine('Disconnecting Drive and clearing ~/drive mount...', 'muted')],
        success: true,
        shouldDisconnectDrive: true,
      };
    }
    return fail(`drive: unknown subcommand '${args[0]}'. Try: drive status, drive connect, drive switch, drive mount, drive sync, drive disconnect`);
  }

  if (cmd === 'pwd') return ok([textLine(frame.cwd, 'default')]);
  if (cmd === 'clear' || cmd === 'reset') {
    return { tab, output: [], success: true, clearScreen: true };
  }

  if (cmd === 'cd') {
    const dest = args[0] || '~';
    const absDest = dest === '-' ? frame.env.OLDPWD || home : normalizePath(dest, frame.cwd, home);
    const node = resolveNode(machine.root, absDest, true);
    if (!node) return fail(`cd: ${dest}: No such file or directory`);
    if (node.type !== 'dir') return fail(`cd: ${dest}: Not a directory`);
    if (!canTraversePath(machine, absDest === '/' ? '/' : `${absDest}/.`, frame.user)) {
      return fail(`cd: ${dest}: Permission denied`);
    }

    const nextStack = [...tab.stack];
    nextStack[nextStack.length - 1] = {
      ...frame,
      cwd: absDest,
      env: { ...frame.env, OLDPWD: frame.cwd, PWD: absDest },
    };
    const driveMountPath = `${home}/drive`;
    const isEnteringDisconnectedDrive =
      frame.machineId === 'local' &&
      (!driveContext || driveContext.status !== 'connected') &&
      (absDest === driveMountPath || absDest.startsWith(driveMountPath + '/'));
    return {
      tab: { ...tab, stack: nextStack },
      output: isEnteringDisconnectedDrive
        ? [textLine('Google Drive is not connected yet. Click "Sign in with Google" above to load your Drive files.', 'warning')]
        : [],
      success: true,
      shouldConnectDrive: isEnteringDisconnectedDrive,
    };
  }

  if (cmd === 'cat') {
    const fileArgs = args.filter((a) => a !== '--');
    if (fileArgs.length === 0) {
      if (stdin !== null) return ok(stdin.split('\n').map((l) => textLine(l)));
      return fail('cat: missing file operand');
    }
    const lines: TerminalLine[] = [];
    for (const arg of fileArgs) {
      const abs = normalizePath(arg, frame.cwd, home);
      if (!canTraversePath(machine, abs, frame.user)) {
        return fail(`cat: ${arg}: Permission denied`);
      }
      const node = resolveNode(machine.root, abs, true);
      if (!node) return fail(`cat: ${arg}: No such file or directory`);
      if (node.type === 'dir') return fail(`cat: ${arg}: Is a directory`);
      if (!canReadNode(machine, abs, node, frame.user)) {
        return fail(`cat: ${arg}: Permission denied`);
      }
      if (node.type === 'file') {
        if (node.isBinary && !isOutputCaptured) {
          // Format binary blobs as realistic terminal replacement noise so passwords aren't casually exposed by cat
          let sanitized = '';
          for (let i = 0; i < node.content.length; i++) {
            const code = node.content.charCodeAt(i);
            if (code === 10 || code === 9) {
              sanitized += node.content[i];
            } else if (code >= 32 && code <= 126) {
              sanitized += node.content[i];
            } else {
              sanitized += '\ufffd';
            }
          }
          const split = sanitized.endsWith('\n')
            ? sanitized.slice(0, -1).split('\n')
            : sanitized.split('\n');
          split.forEach((l) => lines.push(textLine(l, 'muted')));
        } else {
          const split = node.content.endsWith('\n')
            ? node.content.slice(0, -1).split('\n')
            : node.content.split('\n');
          split.forEach((l) => lines.push(textLine(l)));
        }
      }
    }
    return ok(lines);
  }

  if (cmd === 'file') {
    const brief = args.includes('-b');
    const targets = args.filter((a) => a !== '-b' && a !== '-i');
    if (targets.length === 0) return fail('Usage: file [-b] <file...>');
    const out: TerminalLine[] = [];
    for (const t of targets) {
      const abs = normalizePath(t, frame.cwd, home);
      const node = resolveNode(machine.root, abs, false);
      if (!node) {
        out.push(textLine(`${t}: cannot open (${t}: No such file or directory)`, 'error'));
        continue;
      }
      const desc = detectFileType(node);
      if (brief) {
        out.push(textLine(desc, desc === 'ASCII text' ? 'success' : 'default'));
      } else {
        out.push(
          makeLine([
            { text: `${t}: `, tone: 'accent' },
            { text: desc, tone: desc.includes('ASCII') ? 'success' : 'muted' },
          ])
        );
      }
    }
    return ok(out);
  }

  if (cmd === 'du') {
    const human = args.includes('-h') || args.includes('-sh');
    const summary = args.includes('-s') || args.includes('-sh');
    const bytesMode = args.includes('-b');
    const targets = args.filter((a) => !a.startsWith('-'));
    if (targets.length === 0) targets.push('.');

    const out: TerminalLine[] = [];
    for (const t of targets) {
      const abs = normalizePath(t, frame.cwd, home);
      const node = resolveNode(machine.root, abs, true);
      if (!node) return fail(`du: cannot access '${t}': No such file or directory`);

      const formatSize = (bytes: number) => {
        if (bytesMode) return String(bytes);
        if (human) return formatHumanSize(bytes);
        return String(Math.max(4, Math.ceil(bytes / 1024)));
      };

      if (summary || node.type !== 'dir') {
        out.push(textLine(`${formatSize(calculateDuBytes(node)).padEnd(8, ' ')}${t}`));
      } else {
        const walk = (n: VfsNode, p: string) => {
          if (n.type === 'dir') {
            for (const key of Object.keys(n.children).sort()) {
              walk(n.children[key], `${p === '.' ? '.' : p}/${key}`);
            }
          }
          if (n.type === 'dir') {
            out.push(textLine(`${formatSize(calculateDuBytes(n)).padEnd(8, ' ')}${p}`));
          }
        };
        walk(node, t);
      }
    }
    return ok(out);
  }

  if (cmd === 'find') {
    let startArg = '.';
    let idx = 0;
    if (args[0] && !args[0].startsWith('-') && args[0] !== '!') {
      startArg = args[0];
      idx = 1;
    }

    let typeFilter: 'f' | 'd' | null = null;
    let namePattern: string | null = null;
    let sizeMatcher: ((b: number) => boolean) | null = null;
    let userFilter: string | null = null;
    let groupFilter: string | null = null;
    let wantExecutable: boolean | null = null;
    let wantReadable = false;

    for (let i = idx; i < args.length; i++) {
      const tok = args[i];
      if (tok === '!' && args[i + 1] === '-executable') {
        wantExecutable = false;
        i++;
      } else if (tok === '-executable') {
        wantExecutable = true;
      } else if (tok === '-readable') {
        wantReadable = true;
      } else if (tok === '-type' && args[i + 1]) {
        const t = args[++i];
        if (t === 'f' || t === 'd') typeFilter = t;
      } else if (tok === '-name' && args[i + 1]) {
        namePattern = args[++i];
      } else if (tok === '-size' && args[i + 1]) {
        sizeMatcher = parseFindSizeMatcher(args[++i]);
      } else if (tok === '-user' && args[i + 1]) {
        userFilter = args[++i];
      } else if (tok === '-group' && args[i + 1]) {
        groupFilter = args[++i];
      }
    }

    const absStart = normalizePath(startArg, frame.cwd, home);
    const startNode = resolveNode(machine.root, absStart, true);
    if (!startNode) return fail(`find: '${startArg}': No such file or directory`);

    const nameRegex = namePattern
      ? new RegExp('^' + namePattern.replace(/\./g, '\\.').replace(/\*/g, '.*').replace(/\?/g, '.') + '$')
      : null;

    const results: string[] = [];
    const walk = (n: VfsNode, displayPath: string) => {
      let match = true;
      if (typeFilter === 'f' && n.type !== 'file') match = false;
      if (typeFilter === 'd' && n.type !== 'dir') match = false;
      if (nameRegex && !nameRegex.test(n.name)) match = false;
      if (sizeMatcher && (n.type !== 'file' || !sizeMatcher(getNodeByteSize(n)))) match = false;
      if (userFilter && n.owner !== userFilter) match = false;
      if (groupFilter && n.group !== groupFilter) match = false;
      if (wantExecutable === true && !isExecutable(n)) match = false;
      if (wantExecutable === false && isExecutable(n)) match = false;
      if (wantReadable && n.mode.endsWith('00') && n.owner !== frame.user) match = false;

      if (match) results.push(displayPath);

      if (n.type === 'dir') {
        for (const key of Object.keys(n.children).sort()) {
          const nextPath =
            displayPath === '/'
              ? `/${key}`
              : displayPath === '.'
              ? `./${key}`
              : `${displayPath}/${key}`;
          walk(n.children[key], nextPath);
        }
      }
    };

    walk(startNode, startArg === '/' ? '/' : startArg.replace(/\/$/, ''));
    return ok(results.map((r) => textLine(r)));
  }

  if (cmd === 'grep') {
    let ignoreCase = false;
    let invert = false;
    let countOnly = false;
    let lineNums = false;
    const positional: string[] = [];
    for (const a of args) {
      if (a.startsWith('-') && a.length > 1) {
        for (const ch of a.slice(1)) {
          if (ch === 'i') ignoreCase = true;
          else if (ch === 'v') invert = true;
          else if (ch === 'c') countOnly = true;
          else if (ch === 'n') lineNums = true;
        }
      } else {
        positional.push(a);
      }
    }
    const pattern = positional[0];
    if (!pattern) return fail('Usage: grep [-i] [-v] [-c] [-n] PATTERN [FILE...]');

    const { lines: sourceLines, error } = readLinesFromArgsOrStdin(positional.slice(1), 'grep');
    if (error || !sourceLines) return fail(error || 'grep: failed to read input');

    const needle = ignoreCase ? pattern.toLowerCase() : pattern;
    const out: TerminalLine[] = [];
    let matchCount = 0;

    sourceLines.forEach((line, idx) => {
      const hay = ignoreCase ? line.toLowerCase() : line;
      const hasMatch = hay.includes(needle);
      const keep = invert ? !hasMatch : hasMatch;
      if (!keep) return;
      matchCount++;
      if (countOnly) return;

      const prefixSegs: TextSegment[] = lineNums
        ? [{ text: `${idx + 1}:`, tone: 'muted' }]
        : [];
      const matchPos = hay.indexOf(needle);
      if (matchPos === -1 || invert) {
        out.push(makeLine([...prefixSegs, { text: line, tone: 'default' }]));
      } else {
        out.push(
          makeLine([
            ...prefixSegs,
            { text: line.slice(0, matchPos), tone: 'default' },
            { text: line.slice(matchPos, matchPos + pattern.length), tone: 'warning', bold: true },
            { text: line.slice(matchPos + pattern.length), tone: 'default' },
          ])
        );
      }
    });

    if (countOnly) return ok([textLine(String(matchCount))]);
    return ok(out);
  }

  if (cmd === 'sort') {
    const reverse = args.includes('-r');
    const unique = args.includes('-u');
    const numeric = args.includes('-n');
    const fileArgs = args.filter((a) => !a.startsWith('-'));
    const { lines, error } = readLinesFromArgsOrStdin(fileArgs, 'sort');
    if (error || !lines) return fail(error || 'sort: no input');

    let sorted = [...lines].sort((a, b) => {
      if (numeric) return (parseFloat(a) || 0) - (parseFloat(b) || 0);
      return a.localeCompare(b);
    });
    if (reverse) sorted.reverse();
    if (unique) sorted = Array.from(new Set(sorted));
    return ok(sorted.map((l) => textLine(l)));
  }

  if (cmd === 'uniq') {
    const onlyUnique = args.includes('-u');
    const onlyDuplicates = args.includes('-d');
    const showCount = args.includes('-c');
    const ignoreCase = args.includes('-i');
    const fileArgs = args.filter((a) => !a.startsWith('-'));
    const { lines, error } = readLinesFromArgsOrStdin(fileArgs, 'uniq');
    if (error || !lines) return fail(error || 'uniq: no input');

    const groups: Array<{ line: string; count: number }> = [];
    for (const l of lines) {
      const prev = groups[groups.length - 1];
      const same =
        prev &&
        (ignoreCase ? prev.line.toLowerCase() === l.toLowerCase() : prev.line === l);
      if (same) {
        prev.count++;
      } else {
        groups.push({ line: l, count: 1 });
      }
    }

    const filtered = groups.filter((g) => {
      if (onlyUnique) return g.count === 1;
      if (onlyDuplicates) return g.count > 1;
      return true;
    });

    return ok(
      filtered.map((g) =>
        textLine(showCount ? `${String(g.count).padStart(7, ' ')} ${g.line}` : g.line)
      )
    );
  }

  if (cmd === 'strings') {
    let minLen = 4;
    const files: string[] = [];
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '-n' && args[i + 1]) {
        minLen = Math.max(1, parseInt(args[++i], 10) || 4);
      } else if (!args[i].startsWith('-')) {
        files.push(args[i]);
      }
    }
    if (files.length === 0) {
      if (stdin === null) return fail('strings: missing file operand');
      return ok(extractPrintableStrings(stdin, minLen).map((s) => textLine(s)));
    }

    const out: TerminalLine[] = [];
    for (const f of files) {
      const abs = normalizePath(f, frame.cwd, home);
      if (!canTraversePath(machine, abs, frame.user)) {
        return fail(`strings: '${f}': Permission denied`);
      }
      const node = resolveNode(machine.root, abs, true);
      if (!node) return fail(`strings: '${f}': No such file`);
      if (node.type !== 'file') return fail(`strings: Warning: '${f}' is not an ordinary file`);
      if (!canReadNode(machine, abs, node, frame.user)) {
        return fail(`strings: '${f}': Permission denied`);
      }
      extractPrintableStrings(node.content, minLen).forEach((s) => out.push(textLine(s)));
    }
    return ok(out);
  }

  if (cmd === 'base64') {
    const decode = args.includes('-d') || args.includes('--decode');
    const fileArgs = args.filter((a) => !a.startsWith('-'));
    const { lines, error } = readLinesFromArgsOrStdin(fileArgs, 'base64');
    if (error || !lines) return fail(error || 'base64: missing input');
    const joined = lines.join('\n');

    try {
      if (decode) {
        const cleaned = joined.replace(/\s+/g, '');
        const decoded = atob(cleaned);
        const split = decoded.endsWith('\n')
          ? decoded.slice(0, -1).split('\n')
          : decoded.split('\n');
        return ok(split.map((l) => textLine(l)));
      } else {
        const encoded = btoa(joined + (joined ? '\n' : ''));
        return ok([textLine(encoded)]);
      }
    } catch {
      return fail('base64: invalid input');
    }
  }

  if (cmd === 'tr') {
    const deleteMode = args.includes('-d');
    const positional = args.filter((a) => a !== '-d');
    if (stdin === null) return fail('tr: expects piped standard input (e.g. cat file | tr ...)');
    if (positional.length === 0) return fail('tr: missing operand');

    const set1 = expandTrSet(positional[0]);
    if (deleteMode) {
      const delSet = new Set(set1);
      const outStr = [...stdin].filter((ch) => !delSet.has(ch)).join('');
      return ok(outStr.split('\n').map((l) => textLine(l)));
    }

    const set2 = expandTrSet(positional[1] || '');
    if (set2.length === 0) return fail('tr: missing operand after SET1');

    const map = new Map<string, string>();
    for (let i = 0; i < set1.length; i++) {
      map.set(set1[i], set2[Math.min(i, set2.length - 1)]);
    }

    const translated = [...stdin].map((ch) => map.get(ch) ?? ch).join('');
    return ok(translated.split('\n').map((l) => textLine(l)));
  }

  if (cmd === 'crontab' || cmd === 'cron') {
    if (cmd === 'crontab' && args.includes('-l')) {
      const cronDir = resolveNode(machine.root, '/etc/cron.d', true);
      if (!cronDir || cronDir.type !== 'dir') {
        return ok([textLine(`no crontab for ${frame.user}`, 'muted')]);
      }
      const entries = Object.values(cronDir.children)
        .filter((n) => n.type === 'file')
        .map((n) => (n.type === 'file' ? n.content.trimEnd() : ''));
      return ok([
        textLine('# System cron schedules (/etc/cron.d):', 'muted'),
        ...entries.flatMap((c) => c.split('\n').map((l) => textLine(l))),
      ]);
    }
    const cronDir = resolveNode(machine.root, '/etc/cron.d', true);
    if (!cronDir || cronDir.type !== 'dir') {
      return ok([textLine('No /etc/cron.d jobs configured on this host.', 'muted')]);
    }
    const out: TerminalLine[] = [textLine('/etc/cron.d entries:', 'accent', true)];
    for (const child of Object.values(cronDir.children)) {
      if (child.type === 'file') {
        out.push(textLine(`  ${child.name}: ${child.content.trim()}`));
      }
    }
    return ok(out);
  }

  if (cmd === 'seq') {
    const nums = args.map((a) => parseInt(a, 10)).filter((n) => !isNaN(n));
    if (nums.length === 0) return fail('seq: missing operand');
    const start = nums.length >= 2 ? nums[0] : 1;
    const end = nums.length >= 2 ? nums[nums.length - 1] : nums[0];
    const step = nums.length === 3 ? nums[1] : 1;
    const out: TerminalLine[] = [];
    for (let v = start; step > 0 ? v <= end : v >= end; v += step) {
      out.push(textLine(String(v)));
      if (out.length >= 500) break;
    }
    return ok(out);
  }

  if (cmd === 'xxd') {
    const reverse = args.includes('-r');
    const files = args.filter((a) => !a.startsWith('-'));
    if (!reverse) {
      const f = files[0];
      if (!f) return fail('usage: xxd [-r] <infile> [outfile]');
      const abs = normalizePath(f, frame.cwd, home);
      const node = resolveNode(machine.root, abs, true);
      if (!node || node.type !== 'file') return fail(`xxd: ${f}: No such file`);
      return ok(formatXxdDump(node.content).trimEnd().split('\n').map((l) => textLine(l)));
    }
    const inFile = files[0];
    const outFile = files[1];
    let hexSource = '';
    if (inFile) {
      const absIn = normalizePath(inFile, frame.cwd, home);
      const inNode = resolveNode(machine.root, absIn, true);
      if (!inNode || inNode.type !== 'file') return fail(`xxd: ${inFile}: No such file`);
      hexSource = inNode.content;
    } else if (stdin !== null) {
      hexSource = stdin;
    } else {
      return fail('xxd: missing input file');
    }

    let decoded = '';
    for (const line of hexSource.split('\n')) {
      const m = line.match(/^[0-9a-fA-F]+:\s+([0-9a-fA-F\s]{1,40})/);
      if (!m) continue;
      const hex = m[1].replace(/\s+/g, '');
      for (let i = 0; i + 1 < hex.length; i += 2) {
        decoded += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
      }
    }
    if (outFile) {
      const absOut = normalizePath(outFile, frame.cwd, home);
      writeFileAtPath(machine, absOut, decoded, frame.user, group, false, '0644');
      const written = resolveNode(machine.root, absOut, true);
      if (written && written.type === 'file') written.isBinary = true;
      return ok([]);
    }
    return ok([textLine(decoded)]);
  }

  if (cmd === 'gzip' || cmd === 'zcat') {
    const decompress = cmd === 'zcat' || args.includes('-d');
    const targetArg = args.find((a) => !a.startsWith('-'));
    if (!decompress || !targetArg) return fail(`usage: ${cmd} -d <file.gz>`);
    const abs = normalizePath(targetArg, frame.cwd, home);
    const node = resolveNode(machine.root, abs, true);
    if (!node || node.type !== 'file') return fail(`${cmd}: ${targetArg}: No such file`);
    if (!node.content.startsWith('\x1f\x8b')) return fail(`${cmd}: ${targetArg}: not in gzip format`);
    const inner = decodeGzipLayer(node.content);
    if (cmd === 'zcat') return ok([textLine(inner)]);

    const outPath = abs.endsWith('.gz') ? abs.slice(0, -3) : `${abs}.out`;
    writeFileAtPath(machine, outPath, inner, frame.user, group, false, '0644');
    const outNode = resolveNode(machine.root, outPath, true);
    if (outNode && outNode.type === 'file') {
      outNode.isBinary =
        inner.startsWith('\x1f\x8b') || inner.startsWith('BZh') || inner.includes('ustar');
    }
    const pInfo = resolveParentDir(machine.root, abs);
    if (pInfo) delete pInfo.parent.children[pInfo.name];
    return ok([]);
  }

  if (cmd === 'bzip2') {
    const decompress = args.includes('-d');
    const targetArg = args.find((a) => !a.startsWith('-'));
    if (!decompress || !targetArg) return fail('usage: bzip2 -d <file.bz2>');
    const abs = normalizePath(targetArg, frame.cwd, home);
    const node = resolveNode(machine.root, abs, true);
    if (!node || node.type !== 'file') return fail(`bzip2: Can't open input file ${targetArg}`);
    if (!node.content.startsWith('BZh')) return fail(`bzip2: ${targetArg} is not a bzip2 file.`);
    const inner = decodeBzipLayer(node.content);
    const outPath = abs.endsWith('.bz2') ? abs.slice(0, -4) : `${abs}.out`;
    writeFileAtPath(machine, outPath, inner, frame.user, group, false, '0644');
    const outNode = resolveNode(machine.root, outPath, true);
    if (outNode && outNode.type === 'file') {
      outNode.isBinary =
        inner.startsWith('\x1f\x8b') || inner.startsWith('BZh') || inner.includes('ustar');
    }
    const pInfo = resolveParentDir(machine.root, abs);
    if (pInfo) delete pInfo.parent.children[pInfo.name];
    return ok([]);
  }

  if (cmd === 'tar') {
    const fIdx = args.findIndex((a) => a.includes('f'));
    const archiveArg =
      fIdx !== -1 && args[fIdx + 1] ? args[fIdx + 1] : args.find((a) => !a.startsWith('-'));
    if (!archiveArg) return fail('usage: tar -xf <archive>');
    const abs = normalizePath(archiveArg, frame.cwd, home);
    const node = resolveNode(machine.root, abs, true);
    if (!node || node.type !== 'file') return fail(`tar: ${archiveArg}: Cannot open: No such file`);
    const ustarMarker = node.content.indexOf('ustar|');
    if (ustarMarker === -1) return fail(`tar: This does not look like a tar archive`);

    const parts = node.content.slice(ustarMarker + 6);
    const sep = parts.indexOf('|');
    const innerName = sep !== -1 ? parts.slice(0, sep) : 'extracted.bin';
    const innerContent = sep !== -1 ? parts.slice(sep + 1) : parts;
    if (args.some((a) => a.includes('t'))) {
      return ok([textLine(innerName)]);
    }
    const destPath = normalizePath(innerName, frame.cwd, home);
    writeFileAtPath(machine, destPath, innerContent, frame.user, group, false, '0644');
    const destNode = resolveNode(machine.root, destPath, true);
    if (destNode && destNode.type === 'file') {
      destNode.isBinary =
        innerContent.startsWith('\x1f\x8b') ||
        innerContent.startsWith('BZh') ||
        innerContent.includes('ustar|');
    }
    return ok(args.some((a) => a.includes('v')) ? [textLine(innerName)] : []);
  }

  if (cmd === 'diff') {
    const files = args.filter((a) => !a.startsWith('-'));
    if (files.length < 2) return fail('usage: diff <file1> <file2>');
    const abs1 = normalizePath(files[0], frame.cwd, home);
    const abs2 = normalizePath(files[1], frame.cwd, home);
    if (!canTraversePath(machine, abs1, frame.user)) return fail(`diff: ${files[0]}: Permission denied`);
    if (!canTraversePath(machine, abs2, frame.user)) return fail(`diff: ${files[1]}: Permission denied`);
    const n1 = resolveNode(machine.root, abs1, true);
    const n2 = resolveNode(machine.root, abs2, true);
    if (!n1 || n1.type !== 'file') return fail(`diff: ${files[0]}: No such file`);
    if (!n2 || n2.type !== 'file') return fail(`diff: ${files[1]}: No such file`);
    if (!canReadNode(machine, abs1, n1, frame.user)) return fail(`diff: ${files[0]}: Permission denied`);
    if (!canReadNode(machine, abs2, n2, frame.user)) return fail(`diff: ${files[1]}: Permission denied`);

    const l1 = n1.content.split('\n');
    const l2 = n2.content.split('\n');
    const out: TerminalLine[] = [];
    const max = Math.max(l1.length, l2.length);
    for (let i = 0; i < max; i++) {
      if (l1[i] !== l2[i]) {
        out.push(textLine(`${i + 1}c${i + 1}`, 'muted'));
        if (l1[i] !== undefined) out.push(textLine(`< ${l1[i]}`, 'error'));
        out.push(textLine('---', 'muted'));
        if (l2[i] !== undefined) out.push(textLine(`> ${l2[i]}`, 'success'));
      }
    }
    return ok(out);
  }

  if (cmd === 'nmap') {
    const pIdx = args.indexOf('-p');
    const range = pIdx !== -1 ? args[pIdx + 1] || '1-65535' : '1-1000';
    const isBandit16Range = range.includes('31000') || range.includes('31790');
    return ok([
      textLine(`Starting Nmap 7.94 at 2026-12-16 13:22 UTC`, 'muted'),
      textLine(`Nmap scan report for localhost (127.0.0.1)`, 'default'),
      textLine('PORT      STATE SERVICE', 'muted'),
      ...(isBandit16Range
        ? [
            textLine('31046/tcp open  echo', 'default'),
            textLine('31518/tcp open  ssl/echo', 'default'),
            textLine('31691/tcp open  echo', 'default'),
            textLine('31790/tcp open  ssl/unknown', 'default'),
            textLine('31960/tcp open  echo', 'default'),
          ]
        : [
            textLine('2220/tcp  open  ssh', 'default'),
            textLine('30000/tcp open  unknown', 'default'),
            textLine('30001/tcp open  ssl/unknown', 'default'),
            textLine('30002/tcp open  unknown', 'default'),
          ]),
      textLine('Nmap done: 1 IP address (1 host up) scanned in 0.42 seconds', 'muted'),
    ]);
  }

  if (cmd === 'openssl') {
    if (args[0] === 's_client') {
      const cIdx = args.indexOf('-connect');
      const target = cIdx !== -1 ? args[cIdx + 1] || '' : '';
      const port = target.split(':')[1] || '';
      const inputTrim = (stdin || '').trim();

      if (port === '30001') {
        if (inputTrim === machine.users['bandit15']?.password) {
          return ok([
            textLine('CONNECTED(00000003)', 'muted'),
            textLine('Correct!', 'success', true),
            textLine(machine.users['bandit16']?.password || '', 'success'),
          ]);
        }
        return ok([
          textLine('CONNECTED(00000003)', 'muted'),
          textLine('Wrong! Please enter the correct current password.', 'warning'),
        ]);
      }

      if (port === '31790') {
        if (inputTrim === machine.users['bandit16']?.password) {
          return ok([
            textLine('CONNECTED(00000003)', 'muted'),
            textLine('Correct!', 'success', true),
            ...BANDIT17_PRIVATE_KEY.split('\n').map((l) => textLine(l)),
          ]);
        }
        return ok([
          textLine('CONNECTED(00000003)', 'muted'),
          textLine('Wrong! Send the bandit16 password over SSL to port 31790.', 'warning'),
        ]);
      }

      if (port === '31518') {
        return ok([textLine('CONNECTED(00000003)', 'muted'), textLine(inputTrim || '(echo)', 'default')]);
      }
      return fail(`s_client: connect to ${target}: Connection refused`);
    }
    return fail('usage: openssl s_client -connect <host>:<port>');
  }

  if (cmd === 'md5sum') {
    const text = stdin ?? '';
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    const hex = (h >>> 0).toString(16).padStart(8, '0');
    const digest = text.includes('bandit23')
      ? '8ca319486bfbbc3663ea0fbe81326349'
      : `${hex}${hex}${hex}${hex}`;
    return ok([textLine(`${digest}  -`)]);
  }

  if (cmd === 'cut') {
    const dIdx = args.indexOf('-d');
    const fIdx = args.indexOf('-f');
    const delim = dIdx !== -1 ? args[dIdx + 1] || '\t' : '\t';
    const field = fIdx !== -1 ? parseInt(args[fIdx + 1], 10) || 1 : 1;
    const text = stdin ?? '';
    return ok(
      text
        .split('\n')
        .filter((l) => l !== '')
        .map((l) => textLine(l.split(delim)[field - 1] ?? ''))
    );
  }

  if (cmd === './bandit20-do' || cmd === 'bandit20-do' || cmd === './bandit27-do' || cmd === 'bandit27-do') {
    const is27 = cmd.includes('27');
    const targetUser = is27 ? 'bandit27' : 'bandit20';
    const requiredUser = is27 ? 'bandit26' : 'bandit19';
    if (frame.user !== requiredUser && frame.user !== targetUser) {
      return fail(`${cmd}: Permission denied`);
    }
    if (args.length === 0) {
      return ok([textLine(`Run a command as another user.\n  Example: ${cmd} id`, 'muted')]);
    }
    const setuidFrame: SshFrame = { ...frame, user: targetUser };
    const tempTab: TerminalTab = { ...tab, stack: [...tab.stack.slice(0, -1), setuidFrame] };
    const subRes = runSingleCommand(args[0], args.slice(1), stdin, machines, tempTab, isOutputCaptured);
    return { tab, output: subRes.output, success: subRes.success };
  }

  if (cmd === './suconnect' || cmd === 'suconnect') {
    const port = parseInt(args[0], 10);
    if (!port) return fail('usage: ./suconnect <port>');
    const listener = machine.ncListeners?.[port];
    if (!listener) return fail(`suconnect: could not connect to localhost:${port}`);
    if (listener.payload.trim() === machine.users['bandit20']?.password) {
      return ok([
        textLine('Read: ' + listener.payload.trim(), 'muted'),
        textLine('Password matches, sending next password', 'success'),
        textLine(machine.users['bandit21']?.password || '', 'success', true),
      ]);
    }
    return ok([textLine('Password does not match!', 'error')]);
  }

  if (cmd === 'nc' || cmd === 'ncat' || cmd === 'telnet') {
    if (args.includes('-l')) {
      const pIdx = args.indexOf('-p');
      const listenPort = parseInt(pIdx !== -1 ? args[pIdx + 1] : args.find((a) => /^\d+$/.test(a)) || '0', 10);
      if (!listenPort) return fail('usage: nc -l -p <port>');
      machine.ncListeners = machine.ncListeners || {};
      machine.ncListeners[listenPort] = {
        user: frame.user,
        payload: stdin || '',
      };
      return ok([textLine(`Listening on 0.0.0.0:${listenPort}`, 'muted')]);
    }

    const host = args[0];
    const port = args[1];
    if (!host || !port) return fail(`usage: ${cmd} <host> <port>`);

    if (port === '30000') {
      if ((stdin || '').trim() === machine.users['bandit14']?.password) {
        return ok([
          textLine('Correct!', 'success', true),
          textLine(machine.users['bandit15']?.password || '', 'success'),
        ]);
      }
      return ok([textLine('Wrong! Please enter the correct current password.', 'warning')]);
    }

    if (port === '30002') {
      const b24 = machine.users['bandit24']?.password || 'gb8KRRCsshuZXI0tUuR6ypOFjiZbf3G8';
      const hasValidGuess =
        stdin &&
        (stdin.includes(`${b24} 4927`) ||
          (stdin.includes(b24) && stdin.split('\n').length > 100));
      if (hasValidGuess) {
        return ok([
          textLine('I am the pincode checker for user bandit25. Please enter the password for user bandit24 and the secret pincode on a single line, separated by a space.', 'muted'),
          textLine('Correct!', 'success', true),
          textLine(`The password of user bandit25 is ${machine.users['bandit25']?.password}`, 'success'),
        ]);
      }
      return ok([
        textLine('I am the pincode checker for user bandit25.', 'muted'),
        textLine('Wrong! Please enter the correct current password and 4-digit pincode. Try again.', 'warning'),
      ]);
    }
    return ok([textLine(`Connected to ${host}:${port}`, 'muted')]);
  }

  if (cmd === 'curl') {
    const url = args.find((a) => !a.startsWith('-'));
    if (!url) return fail('curl: try \'curl --help\' or provide a URL');
    if (url.includes('opencode.ai/install') || url.includes('opencode.ai/v2/install') || url.includes('opencode')) {
      return ok([
        textLine('#!/usr/bin/env bash', 'muted'),
        textLine('echo "Resolving latest OpenCode release (v2.15.2)..."', 'default'),
        textLine('__install_opencode__', 'muted'),
      ]);
    }
    if (
      url.toLowerCase().includes('vihaans34-web.github.io/terminal/install') ||
      url.toLowerCase().includes('/terminal/install')
    ) {
      return ok([
        textLine('#!/usr/bin/env bash', 'muted'),
        textLine('echo "Installing Terminal from https://github.com/vihaans34-web/Terminal.git..."', 'default'),
        textLine('__install_terminal__', 'muted'),
      ]);
    }
    return ok([textLine(`<!doctype html><html><body>200 OK (${url})</body></html>`, 'default')]);
  }

  if (cmd === 'zsh' || cmd === 'bash' || cmd === 'sh') {
    if (cmd === 'zsh' && (args[0] === '--version' || args[0] === '-v')) {
      return ok([textLine(`zsh ${frame.env.ZSH_VERSION || '5.9'} (${machine.arch}-relayos)`)]);
    }
    if (args[0] === '-c' && args[1]) {
      if (args[1].includes('__install_terminal__')) {
        installTerminalAppToVfs(machine, home, frame.user, group);
        return ok([
          textLine(
            `Terminal installed to ${home}/.terminal-app (launcher: ${home}/.local/bin/terminal-app).`,
            'success',
            true
          ),
          textLine(
            'Run "terminal-app" to start the server (or "ALLOW_PRIVATE_SSH=true terminal-app" for local/LAN SSH).',
            'accent'
          ),
        ]);
      }
      if (args[1].includes('__install_opencode__')) {
        installOpencodeToVfs(machine, 'curl', home, frame.user, group);
        return ok([
          textLine('  ██████╗ ██████╗ ███████╗███╗   ██╗ ██████╗ ██████╗ ██████╗ ███████╗', 'accent', true),
          textLine(' ██╔═══██╗██╔══██╗██╔════╝████╗  ██║██╔════╝██╔═══██╗██╔══██╗██╔════╝', 'accent', true),
          textLine(' ██║   ██║██████╔╝█████╗  ██╔██╗ ██║██║     ██║   ██║██║  ██║█████╗  ', 'accent', true),
          textLine(' ██║   ██║██╔═══╝ ██╔══╝  ██║╚██╗██║██║     ██║   ██║██║  ██║██╔══╝  ', 'accent', true),
          textLine(' ╚██████╔╝██║     ███████╗██║ ╚████║╚██████╗╚██████╔╝██████╔╝███████╗', 'accent', true),
          textLine('  ╚═════╝ ╚═╝     ╚══════╝╚═╝  ╚═══╝ ╚═════╝ ╚═════╝ ╚═════╝ ╚══════╝', 'accent', true),
          textLine('', 'default'),
          textLine('  Platform    linux-x64 (glibc) · Release v2.15.2 (latest)', 'muted'),
          textLine('  Download    opencode-linux-x64.tar.gz [24.6 MB]  100%  SHA256 verified', 'default'),
          textLine(`  Binary      ${home}/.opencode/bin/opencode -> /usr/local/bin/opencode`, 'default'),
          textLine(`  Config      ${home}/.config/opencode/opencode.json`, 'default'),
          textLine('  Model       opencode/big-pickle (Big Pickle · 200K context · $0.0000)', 'success', true),
          textLine('  Providers   opencode, anthropic (fable-5-2, sonnet-5-5), openai (gpt-6.3-astra), google (gemini-4-neon)', 'muted'),
          textLine('', 'default'),
          textLine('  Get started:', 'default', true),
          textLine('    opencode                         Launch full interactive TUI', 'accent'),
          textLine('    opencode run "Explain this dir"  Run a single headless prompt', 'accent'),
          textLine('    opencode models                  List configured models & defaults', 'accent'),
          textLine('    /init · @file · !cmd · Tab       Inside TUI: init, attach, shell, Build/Plan', 'muted'),
        ]);
      }
      const res = runShellStatement(args[1], machines, tab);
      return {
        tab: res.tab,
        output: [],
        success: true,
        shouldResetWorld: res.shouldResetWorld,
        shouldLogout: res.shouldLogout,
        shouldCloseTab: res.shouldCloseTab,
      };
    }
    if (args.length === 0) {
      if (stdin !== null) {
        let curTab = tab;
        for (const rawLine of stdin.split('\n')) {
          const line = rawLine.trim();
          if (!line || line.startsWith('#')) continue;
          if (line === '__install_opencode__') {
            const curFrame = getActiveFrame(curTab);
            const curMachine = machines[curFrame.machineId];
            const curUserObj = curMachine.users[curFrame.user];
            const curHome = curUserObj?.home || `/home/${curFrame.user}`;
            const curGroup = curUserObj?.group || 'staff';
            installOpencodeToVfs(curMachine, 'curl', curHome, curFrame.user, curGroup);
            curTab = {
              ...curTab,
              lines: [
                ...curTab.lines,
                textLine('  ██████╗ ██████╗ ███████╗███╗   ██╗ ██████╗ ██████╗ ██████╗ ███████╗', 'accent', true),
                textLine(' ██╔═══██╗██╔══██╗██╔════╝████╗  ██║██╔════╝██╔═══██╗██╔══██╗██╔════╝', 'accent', true),
                textLine(' ██║   ██║██████╔╝█████╗  ██╔██╗ ██║██║     ██║   ██║██║  ██║█████╗  ', 'accent', true),
                textLine(' ██║   ██║██╔═══╝ ██╔══╝  ██║╚██╗██║██║     ██║   ██║██║  ██║██╔══╝  ', 'accent', true),
                textLine(' ╚██████╔╝██║     ███████╗██║ ╚████║╚██████╗╚██████╔╝██████╔╝███████╗', 'accent', true),
                textLine('  ╚═════╝ ╚═╝     ╚══════╝╚═╝  ╚═══╝ ╚═════╝ ╚═════╝ ╚═════╝ ╚══════╝', 'accent', true),
                textLine('', 'default'),
                textLine('  Platform    linux-x64 (glibc) · Release v2.15.2 (latest)', 'muted'),
                textLine('  Download    opencode-linux-x64.tar.gz [24.6 MB]  100%  SHA256 verified', 'default'),
                textLine(`  Binary      ${curHome}/.opencode/bin/opencode -> /usr/local/bin/opencode`, 'default'),
                textLine(`  Config      ${curHome}/.config/opencode/opencode.json`, 'default'),
                textLine('  Model       opencode/big-pickle (Big Pickle · 200K context · $0.0000)', 'success', true),
                textLine('  Providers   opencode, anthropic (fable-5-2, sonnet-5-5), openai (gpt-6.3-astra), google (gemini-4-neon)', 'muted'),
                textLine('', 'default'),
                textLine('  Get started:', 'default', true),
                textLine('    opencode                         Launch full interactive TUI', 'accent'),
                textLine('    opencode run "Explain this dir"  Run a single headless prompt', 'accent'),
                textLine('    opencode models                  List configured models & defaults', 'accent'),
                textLine('    /init · @file · !cmd · Tab       Inside TUI: init, attach, shell, Build/Plan', 'muted'),
              ],
            };
            continue;
          }
          if (line === '__install_terminal__') {
            const curFrame = getActiveFrame(curTab);
            const curMachine = machines[curFrame.machineId];
            const curUserObj = curMachine.users[curFrame.user];
            const curHome = curUserObj?.home || `/home/${curFrame.user}`;
            const curGroup = curUserObj?.group || 'staff';
            installTerminalAppToVfs(curMachine, curHome, curFrame.user, curGroup);
            curTab = {
              ...curTab,
              lines: [
                ...curTab.lines,
                textLine(
                  `Terminal installed to ${curHome}/.terminal-app (launcher: ${curHome}/.local/bin/terminal-app).`,
                  'success',
                  true
                ),
                textLine(
                  'Run "terminal-app" to start the server (or "ALLOW_PRIVATE_SSH=true terminal-app" for local/LAN SSH).',
                  'accent'
                ),
              ],
            };
            continue;
          }
          const res = runShellStatement(line, machines, curTab);
          curTab = res.tab;
        }
        return { tab: curTab, output: [], success: true };
      }
      return ok([
        textLine(
          cmd === 'zsh'
            ? `zsh ${frame.env.ZSH_VERSION || '5.9'} interactive session active.`
            : 'Interactive subshell active (POSIX mode).',
          'muted'
        ),
      ]);
    }
    const scriptPath = normalizePath(args[0], frame.cwd, home);
    const scriptNode = resolveNode(machine.root, scriptPath, true);
    if (!scriptNode || scriptNode.type !== 'file') {
      return fail(`${cmd}: ${args[0]}: No such file or directory`);
    }
    let curTab = tab;
    for (const rawLine of scriptNode.content.split('\n')) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const res = runShellStatement(line, machines, curTab);
      curTab = res.tab;
    }
    return { tab: curTab, output: [], success: true };
  }

  if (cmd === 'less') {
    if (args.length === 0) {
      if (stdin !== null) {
        if (isOutputCaptured || tab.opencodeOpen) {
          return ok(stdin.split('\n').map((l) => textLine(l)));
        }
        const editor: EditorState = {
          mode: 'less',
          filePath: '(stdin)',
          title: 'Standard Input',
          content: stdin,
          isNew: false,
        };
        return { tab: { ...tab, editor }, output: [], success: true };
      }
      return fail('Missing filename ("less --help" for help)');
    }
    const targetFile = args.find((a) => !a.startsWith('-'));
    if (!targetFile) return fail('Missing filename');
    const abs = normalizePath(targetFile, frame.cwd, home);
    if (!canTraversePath(machine, abs, frame.user)) return fail(`${targetFile}: Permission denied`);
    const existing = resolveNode(machine.root, abs, true);
    if (!existing) return fail(`${targetFile}: No such file or directory`);
    if (existing.type === 'dir') return fail(`${targetFile} is a directory`);
    if (!canReadNode(machine, abs, existing, frame.user)) return fail(`${targetFile}: Permission denied`);
    const content = existing.type === 'file' ? existing.content : '';
    if (isOutputCaptured || tab.opencodeOpen) {
      return ok(content.split('\n').map((l) => textLine(l)));
    }
    const editor: EditorState = {
      mode: 'less',
      filePath: abs,
      title: abs,
      content,
      isNew: false,
    };
    return { tab: { ...tab, editor }, output: [], success: true };
  }

  if (cmd === 'more' || cmd === 'vi' || cmd === 'vim' || cmd === 'nano' || cmd === 'edit') {
    if (args.length === 0) return fail(`Usage: ${cmd} <filename>`);
    const abs = normalizePath(args[0], frame.cwd, home);
    if (!canTraversePath(machine, abs, frame.user)) return fail(`${cmd}: ${args[0]}: Permission denied`);
    const existing = resolveNode(machine.root, abs, true);
    if (existing && existing.type === 'dir') return fail(`${cmd}: '${args[0]}' is a directory`);
    if (existing && !canReadNode(machine, abs, existing, frame.user)) return fail(`${cmd}: ${args[0]}: Permission denied`);
    if (cmd === 'more' && !existing) return fail(`more: stat of ${args[0]} failed: No such file or directory`);
    const parentInfo = resolveParentDir(machine.root, abs);
    if (!parentInfo) return fail(`${cmd}: cannot open '${args[0]}': Parent directory does not exist`);

    const mode: EditorState['mode'] =
      cmd === 'more' ? 'more' : cmd === 'vi' || cmd === 'vim' ? 'vi' : 'nano';
    const editor: EditorState = {
      mode,
      filePath: abs,
      content: existing && existing.type === 'file' ? existing.content : '',
      isNew: !existing,
      shellPath: '/bin/sh',
    };
    return { tab: { ...tab, editor }, output: [], success: true };
  }

  if (cmd === 'git') {
    const gitRes = runGitCommand(args, machine, machines, frame.cwd, home, frame.user, group);
    return { tab, output: gitRes.lines, success: gitRes.success };
  }

  if (cmd === 'sudo') {
    const clean = args.filter((a) => a !== '-S' && a !== '-k' && a !== '-E');
    if (clean.length === 0) return fail('usage: sudo <command>');
    return runSingleCommand(clean[0], clean.slice(1), stdin, machines, tab, isOutputCaptured);
  }

  if (
    cmd === 'apt' ||
    cmd === 'apt-get' ||
    cmd === 'brew' ||
    cmd === 'snap' ||
    cmd === 'flatpak' ||
    cmd === 'dnf' ||
    cmd === 'pacman' ||
    cmd === 'pkg' ||
    cmd === 'npm' ||
    cmd === 'bun' ||
    cmd === 'pnpm'
  ) {
    const pkgRes = runPackageManagerCommand(cmd, args, machine, home, frame.user, group);
    return { tab, output: pkgRes.lines, success: pkgRes.success };
  }

  if (cmd === 'which' || cmd === 'whereis') {
    const target = args[0];
    if (!target) return fail(`${cmd}: missing argument`);
    if (target === 'blender') {
      if (isBlenderInstalled(machine)) {
        const path = resolveNode(machine.root, '/usr/bin/blender', true)
          ? '/usr/bin/blender'
          : '/usr/local/bin/blender';
        return ok([textLine(cmd === 'whereis' ? `blender: ${path} /usr/share/blender` : path)]);
      }
      return fail(cmd === 'whereis' ? 'blender:' : `which: no ${target} in (/usr/local/bin:/usr/bin:/bin)`);
    }
    if (target === 'opencode' || target === 'open-code') {
      if (isOpencodeInstalled(machine, home)) {
        const path = resolveNode(machine.root, '/usr/local/bin/opencode', true)
          ? '/usr/local/bin/opencode'
          : '/usr/bin/opencode';
        return ok([textLine(cmd === 'whereis' ? `opencode: ${path} /usr/share/opencode` : path)]);
      }
      return fail(cmd === 'whereis' ? 'opencode:' : `which: no ${target} in (/usr/local/bin:/usr/bin:/bin)`);
    }
    if (target === 'terminal-app') {
      if (isTerminalAppInstalled(machine, home)) {
        const path = resolveNode(machine.root, `${home}/.local/bin/terminal-app`, true)
          ? `${home}/.local/bin/terminal-app`
          : '/usr/local/bin/terminal-app';
        return ok([textLine(cmd === 'whereis' ? `terminal-app: ${path} ${home}/.terminal-app` : path)]);
      }
      return fail(cmd === 'whereis' ? 'terminal-app:' : `which: no ${target} in (/usr/local/bin:/usr/bin:/bin)`);
    }
    if (ALL_COMMANDS.includes(target)) {
      return ok([textLine(`/usr/bin/${target}`)]);
    }
    return fail(`which: no ${target} in (/usr/local/bin:/usr/bin:/bin)`);
  }

  if (cmd === 'blender') {
    const blenderRes = runBlenderCli(args, machine, frame.cwd, home, frame.user, group);
    if (blenderRes.openGui) {
      return {
        tab: { ...tab, blenderOpen: true },
        output: blenderRes.lines,
        success: true,
      };
    }
    return { tab, output: blenderRes.lines, success: blenderRes.success };
  }

  if (cmd === 'opencode' || cmd === 'open-code') {
    const ocRes = runOpencodeCli(args, machine, frame.cwd, home);
    if (ocRes.openTui) {
      return {
        tab: { ...tab, opencodeOpen: true },
        output: ocRes.lines,
        success: true,
      };
    }
    return { tab, output: ocRes.lines, success: ocRes.success };
  }

  if (cmd === 'terminal-app' || cmd === `${home}/.local/bin/terminal-app` || cmd === '/usr/local/bin/terminal-app' || cmd === '~/.local/bin/terminal-app') {
    const termRes = runTerminalAppCli(args, machine, home);
    return { tab, output: termRes.lines, success: termRes.success };
  }

  if (cmd === 'whoami') return ok([textLine(frame.user, 'default')]);
  if (cmd === 'id') {
    const uid = frame.user === 'root' ? 0 : 1000;
    return ok([textLine(`uid=${uid}(${frame.user}) gid=${uid}(${group}) groups=${uid}(${group})`, 'default')]);
  }
  if (cmd === 'hostname') return ok([textLine(machine.hostname, 'default')]);

  if (cmd === 'uname') {
    if (args[0] === '-a') {
      return ok([
        textLine(`${machine.osName} ${machine.hostname} 2.4.0-browser ${machine.arch} RelayShell (Zero-Linux)`, 'default'),
      ]);
    }
    return ok([textLine('RelayOS (Browser Runtime — No Linux Kernel)', 'default')]);
  }

  if (cmd === 'uptime') {
    return ok([textLine(` 13:07:41 up 14 days,  3:25,  ${tab.stack.length} session(s),  load average: 0.08, 0.04, 0.01`)]);
  }

  if (cmd === 'echo') {
    const noNewline = args[0] === '-n';
    const interpretEscapes = args[0] === '-e';
    const rest = noNewline || interpretEscapes ? args.slice(1) : args;
    let text = rest.join(' ');
    if (interpretEscapes) {
      text = text.replace(/\\n/g, '\n').replace(/\\t/g, '\t');
    }
    return ok(text.split('\n').map((l) => textLine(l)));
  }

  if (cmd === 'env') {
    return ok(Object.entries(frame.env).map(([k, v]) => textLine(`${k}=${v}`, 'default')));
  }

  if (cmd === 'export') {
    const nextStack = [...tab.stack];
    const nextEnv = { ...frame.env };
    for (const arg of args) {
      const eq = arg.indexOf('=');
      if (eq > 0) nextEnv[arg.slice(0, eq)] = arg.slice(eq + 1);
    }
    nextStack[nextStack.length - 1] = { ...frame, env: nextEnv };
    return { tab: { ...tab, stack: nextStack }, output: [], success: true };
  }

  if (cmd === 'history') {
    return ok(tab.history.map((h, i) => textLine(`${String(i + 1).padStart(4, ' ')}  ${h}`, 'muted')));
  }

  if (cmd === 'head' || cmd === 'tail') {
    let count = 10;
    const files: string[] = [];
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '-n' && args[i + 1]) {
        count = Math.max(1, parseInt(args[++i], 10) || 10);
      } else if (args[i].startsWith('-') && /^\d+$/.test(args[i].slice(1))) {
        count = Math.max(1, parseInt(args[i].slice(1), 10));
      } else {
        files.push(args[i]);
      }
    }
    const { lines: rawLines, error } = readLinesFromArgsOrStdin(files, cmd);
    if (error || !rawLines) return fail(error || `${cmd}: no input`);
    const slice = cmd === 'head' ? rawLines.slice(0, count) : rawLines.slice(-count);
    return ok(slice.map((l) => textLine(l)));
  }

  if (cmd === 'wc') {
    const countLinesOnly = args.includes('-l');
    const fileArgs = args.filter((a) => !a.startsWith('-'));
    const { lines, error } = readLinesFromArgsOrStdin(fileArgs, 'wc');
    if (error || !lines) return fail(error || 'wc: missing operand');
    const content = lines.join('\n') + (lines.length ? '\n' : '');
    const label = fileArgs[0] ? ` ${fileArgs[0]}` : '';
    if (countLinesOnly) return ok([textLine(`${lines.length}${label}`)]);
    const words = content.trim() ? content.trim().split(/\s+/).length : 0;
    return ok([textLine(` ${lines.length}  ${words}  ${content.length}${label}`)]);
  }

  if (cmd === 'tree') {
    const target = args[0] || '.';
    const abs = normalizePath(target, frame.cwd, home);
    const node = resolveNode(machine.root, abs, true);
    if (!node) return fail(`tree: '${target}': No such file or directory`);
    return ok(buildTreeLines(node).map((segs) => makeLine(segs)));
  }

  if (cmd === 'mkdir') {
    const recursive = args.includes('-p');
    const dirs = args.filter((a) => !a.startsWith('-'));
    if (dirs.length === 0) return fail('mkdir: missing operand');
    for (const d of dirs) {
      const abs = normalizePath(d, frame.cwd, home);
      if (isDriveNodePath(machine.root, abs)) {
        return fail(`mkdir: cannot create directory '${d}': Read-only file system (Google Drive mounted read-only)`);
      }
      if (recursive) {
        const parts = abs.split('/').filter(Boolean);
        let cur: VfsDirectory = machine.root;
        for (const part of parts) {
          if (!cur.children[part]) {
            cur.children[part] = {
              type: 'dir',
              name: part,
              mode: '0755',
              owner: frame.user,
              group,
              mtime: getCurrentTimestamp(),
              children: {},
            };
          }
          const next: VfsNode = cur.children[part];
          if (next.type !== 'dir') return fail(`mkdir: cannot create directory '${d}': File exists`);
          cur = next;
        }
      } else {
        const parentInfo = resolveParentDir(machine.root, abs);
        if (!parentInfo) return fail(`mkdir: cannot create directory '${d}': No such file or directory`);
        if (parentInfo.parent.children[parentInfo.name]) {
          return fail(`mkdir: cannot create directory '${d}': File exists`);
        }
        parentInfo.parent.children[parentInfo.name] = {
          type: 'dir',
          name: parentInfo.name,
          mode: '0755',
          owner: frame.user,
          group,
          mtime: getCurrentTimestamp(),
          children: {},
        };
      }
    }
    return ok([]);
  }

  if (cmd === 'touch') {
    if (args.length === 0) return fail('touch: missing file operand');
    for (const fileArg of args) {
      const abs = normalizePath(fileArg, frame.cwd, home);
      if (isDriveNodePath(machine.root, abs)) {
        return fail(`touch: cannot touch '${fileArg}': Read-only file system (Google Drive mounted read-only)`);
      }
      const existing = resolveNode(machine.root, abs, false);
      if (existing) existing.mtime = getCurrentTimestamp();
      else {
        const err = writeFileAtPath(machine, abs, '', frame.user, group, false, '0644');
        if (err) return fail(`touch: ${err}`);
      }
    }
    return ok([]);
  }

  if (cmd === 'rm' || cmd === 'rmdir') {
    const recursive = args.includes('-r') || args.includes('-rf') || args.includes('-fr');
    const force = args.includes('-f') || args.includes('-rf') || args.includes('-fr');
    const targets = args.filter((a) => !a.startsWith('-'));
    if (targets.length === 0) return fail(`${cmd}: missing operand`);

    for (const t of targets) {
      const abs = normalizePath(t, frame.cwd, home);
      if (abs === '/') return fail(`${cmd}: refusing to remove '/'`);
      if (isDriveNodePath(machine.root, abs)) {
        return fail(`${cmd}: cannot remove '${t}': Read-only file system (Google Drive mounted read-only)`);
      }
      const parentInfo = resolveParentDir(machine.root, abs);
      if (!parentInfo || !parentInfo.parent.children[parentInfo.name]) {
        if (force) continue;
        return fail(`${cmd}: cannot remove '${t}': No such file or directory`);
      }
      const targetNode = parentInfo.parent.children[parentInfo.name];
      if (targetNode.type === 'dir') {
        if (cmd === 'rmdir' && Object.keys(targetNode.children).length > 0) {
          return fail(`rmdir: failed to remove '${t}': Directory not empty`);
        }
        if (cmd === 'rm' && !recursive) {
          return fail(`rm: cannot remove '${t}': Is a directory (use -r)`);
        }
      }
      delete parentInfo.parent.children[parentInfo.name];
    }
    return ok([]);
  }

  if (cmd === 'cp' || cmd === 'mv') {
    const nonFlags = args.filter((a) => !a.startsWith('-'));
    if (nonFlags.length < 2) return fail(`${cmd}: missing destination file operand`);
    const [srcArg, dstArg] = nonFlags;
    const absSrc = normalizePath(srcArg, frame.cwd, home);
    if (cmd === 'mv' && isDriveNodePath(machine.root, absSrc)) {
      return fail(`mv: cannot move '${srcArg}': Read-only file system (Google Drive mounted read-only)`);
    }
    if (!canTraversePath(machine, absSrc, frame.user)) {
      return fail(`${cmd}: cannot open '${srcArg}' for reading: Permission denied`);
    }
    const srcNode = resolveNode(machine.root, absSrc, false);
    if (!srcNode) return fail(`${cmd}: cannot stat '${srcArg}': No such file or directory`);
    if (!canReadNode(machine, absSrc, srcNode, frame.user)) {
      return fail(`${cmd}: cannot open '${srcArg}' for reading: Permission denied`);
    }

    let absDst = normalizePath(dstArg, frame.cwd, home);
    const existingDst = resolveNode(machine.root, absDst, true);
    if (existingDst && existingDst.type === 'dir') {
      absDst = absDst === '/' ? `/${srcNode.name}` : `${absDst}/${srcNode.name}`;
    }

    if (isDriveNodePath(machine.root, absDst)) {
      return fail(`${cmd}: cannot create '${dstArg}': Read-only file system (Google Drive mounted read-only)`);
    }

    const dstParent = resolveParentDir(machine.root, absDst);
    if (!dstParent) return fail(`${cmd}: cannot create '${dstArg}': No such file or directory`);

    const stripDriveProps = (n: VfsNode): VfsNode => {
      const cleaned = { ...n };
      delete cleaned.isDrive;
      delete cleaned.driveId;
      delete cleaned.driveMimeType;
      delete cleaned.driveWebViewLink;
      if (cleaned.type === 'file') {
        delete cleaned.driveSize;
        delete cleaned.driveFetched;
      } else if (cleaned.type === 'dir') {
        const nextChildren: Record<string, VfsNode> = {};
        for (const [k, child] of Object.entries(cleaned.children)) {
          nextChildren[k] = stripDriveProps(child);
        }
        cleaned.children = nextChildren;
      }
      return cleaned;
    };

    const cloneNode = stripDriveProps(JSON.parse(JSON.stringify(srcNode)) as VfsNode);
    cloneNode.name = dstParent.name;
    cloneNode.mtime = getCurrentTimestamp();
    dstParent.parent.children[dstParent.name] = cloneNode;

    if (cmd === 'mv') {
      const srcParent = resolveParentDir(machine.root, absSrc);
      if (srcParent) delete srcParent.parent.children[srcParent.name];
    }
    return ok([]);
  }

  if (cmd === 'chmod') {
    if (args.length < 2) return fail('chmod: missing operand (e.g. chmod +x script.sh)');
    const [modeArg, ...targets] = args;
    for (const t of targets) {
      const abs = normalizePath(t, frame.cwd, home);
      if (isDriveNodePath(machine.root, abs)) {
        return fail(`chmod: changing permissions of '${t}': Read-only file system (Google Drive mounted read-only)`);
      }
      const node = resolveNode(machine.root, abs, false);
      if (!node) return fail(`chmod: cannot access '${t}': No such file or directory`);
      if (/^[0-7]{3,4}$/.test(modeArg)) {
        node.mode = modeArg.padStart(4, '0');
      } else if (modeArg === '+x' || modeArg === 'u+x' || modeArg === 'a+x') {
        const last = parseInt(node.mode.slice(-3), 8) || 0o644;
        node.mode = (last | 0o111).toString(8).padStart(4, '0');
      } else if (modeArg === '-x') {
        const last = parseInt(node.mode.slice(-3), 8) || 0o644;
        node.mode = (last & ~0o111).toString(8).padStart(4, '0');
      } else if (modeArg === 'a+rx') {
        node.mode = '0755';
      } else {
        return fail(`chmod: invalid mode '${modeArg}'`);
      }
    }
    return ok([]);
  }

  if (cmd === 'ln') {
    const isSymbolic = args.includes('-s');
    const paths = args.filter((a) => !a.startsWith('-'));
    if (!isSymbolic || paths.length < 2) return fail('Usage: ln -s <target> <link_name>');
    const [target, linkName] = paths;
    const absLink = normalizePath(linkName, frame.cwd, home);
    if (isDriveNodePath(machine.root, absLink)) {
      return fail(`ln: failed to create symbolic link '${linkName}': Read-only file system (Google Drive mounted read-only)`);
    }
    const parentInfo = resolveParentDir(machine.root, absLink);
    if (!parentInfo) return fail(`ln: failed to create symbolic link '${linkName}'`);
    parentInfo.parent.children[parentInfo.name] = {
      type: 'symlink',
      name: parentInfo.name,
      target,
      mode: '0777',
      owner: frame.user,
      group,
      mtime: getCurrentTimestamp(),
    };
    return ok([]);
  }

  if (cmd === 'ssh-keygen') {
    const rand = Math.random().toString(36).slice(2, 12).toUpperCase();
    const pub = `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI${rand}KeyGenVirtual ${frame.user}@${machine.hostname}\n`;
    const priv = `-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjE=${rand}====\n-----END OPENSSH PRIVATE KEY-----\n`;

    const sshDirPath = `${home}/.ssh`;
    if (!resolveNode(machine.root, sshDirPath, true)) {
      const p = resolveParentDir(machine.root, sshDirPath);
      if (p) {
        p.parent.children['.ssh'] = {
          type: 'dir',
          name: '.ssh',
          mode: '0700',
          owner: frame.user,
          group,
          mtime: getCurrentTimestamp(),
          children: {},
        };
      }
    }
    writeFileAtPath(machine, `${home}/.ssh/id_ed25519`, priv, frame.user, group, false, '0600');
    writeFileAtPath(machine, `${home}/.ssh/id_ed25519.pub`, pub, frame.user, group, false, '0644');
    return ok([
      textLine('Generating public/private ed25519 key pair.', 'default'),
      textLine(`Your identification has been saved in ${home}/.ssh/id_ed25519`, 'success'),
      textLine(`Your public key has been saved in ${home}/.ssh/id_ed25519.pub`, 'success'),
    ]);
  }

  if (cmd === 'ssh-copy-id') {
    const targetArg = args.find((a) => !a.startsWith('-'));
    if (!targetArg) return fail('Usage: ssh-copy-id [user@]hostname');
    const [uPart, hPart] = targetArg.includes('@') ? targetArg.split('@') : [null, targetArg];
    const targetMachine = resolveOrProvisionMachine(machines, hPart, machine, 22, uPart || frame.user);
    if (!targetMachine) return fail(`ssh-copy-id: Could not resolve hostname ${hPart}`);
    const targetUser = uPart || targetMachine.defaultUser;
    if (targetMachine.isCustom) ensureCustomMachineUser(targetMachine, targetUser);
    const remoteAccount = targetMachine.users[targetUser];
    if (!remoteAccount) return fail(`ssh-copy-id: user '${targetUser}' not found on ${targetMachine.hostname}`);

    const { pubKey } = getLocalPublicKey(machine, frame.cwd, home);
    if (!pubKey) return fail('ssh-copy-id: No public key found (~/.ssh/id_ed25519.pub). Run ssh-keygen first.');

    if (!remoteAccount.authorizedKeys.includes(pubKey)) {
      remoteAccount.authorizedKeys.push(pubKey);
    }
    writeFileAtPath(targetMachine, `${remoteAccount.home}/.ssh/authorized_keys`, pubKey + '\n', targetUser, remoteAccount.group, true, '0600');
    return ok([
      textLine(`Number of key(s) added: 1`, 'success'),
      textLine(`Now try logging into the machine with: "ssh ${targetUser}@${targetMachine.hostname}"`, 'muted'),
    ]);
  }

  if (cmd === 'scp') {
    const cleanArgs: string[] = [];
    for (let i = 0; i < args.length; i++) {
      if ((args[i] === '-P' || args[i] === '-i') && args[i + 1]) {
        i++;
      } else if (!args[i].startsWith('-')) {
        cleanArgs.push(args[i]);
      }
    }
    if (cleanArgs.length < 2) return fail('Usage: scp <src> <dst> (e.g. scp file user@host:~/)');
    const [srcArg, dstArg] = cleanArgs;

    if (srcArg.includes(':') && !dstArg.includes(':')) {
      const colonIdx = srcArg.indexOf(':');
      const hostSpec = srcArg.slice(0, colonIdx);
      const remotePathRaw = srcArg.slice(colonIdx + 1) || '~';
      const [uPart, hPart] = hostSpec.includes('@') ? hostSpec.split('@') : [null, hostSpec];
      const targetMachine = resolveOrProvisionMachine(machines, hPart, machine, 22, uPart || frame.user);
      if (!targetMachine) return fail(`scp: Could not resolve hostname ${hPart}`);

      const targetUser = uPart || targetMachine.defaultUser;
      if (targetMachine.isCustom) ensureCustomMachineUser(targetMachine, targetUser);
      const remoteAccount = targetMachine.users[targetUser];
      if (!remoteAccount) return fail(`scp: invalid remote user '${targetUser}'`);

      const absRemote = normalizePath(remotePathRaw, remoteAccount.home, remoteAccount.home);
      const remoteNode = resolveNode(targetMachine.root, absRemote, true);
      if (!remoteNode || remoteNode.type !== 'file') return fail(`scp: ${srcArg}: No such file`);

      let absLocal = normalizePath(dstArg, frame.cwd, home);
      const existingLocal = resolveNode(machine.root, absLocal, true);
      if (existingLocal && existingLocal.type === 'dir') {
        absLocal = absLocal === '/' ? `/${remoteNode.name}` : `${absLocal}/${remoteNode.name}`;
      }
      const err = writeFileAtPath(machine, absLocal, remoteNode.content, frame.user, group, false, remoteNode.mode);
      if (err) return fail(`scp: ${err}`);
      return ok([textLine(`${remoteNode.name}  100%  ${remoteNode.content.length}B  14.2MB/s  00:00`, 'success')]);
    }

    const colonIdx = dstArg.indexOf(':');
    if (colonIdx === -1) return fail('scp: source or destination must include ":"');

    const hostSpec = dstArg.slice(0, colonIdx);
    const remotePathRaw = dstArg.slice(colonIdx + 1) || '~';
    const [uPart, hPart] = hostSpec.includes('@') ? hostSpec.split('@') : [null, hostSpec];
    const targetMachine = resolveOrProvisionMachine(machines, hPart, machine, 22, uPart || frame.user);
    if (!targetMachine) return fail(`scp: Could not resolve hostname ${hPart}`);

    const targetUser = uPart || targetMachine.defaultUser;
    if (targetMachine.isCustom) ensureCustomMachineUser(targetMachine, targetUser);
    const remoteAccount = targetMachine.users[targetUser];
    if (!remoteAccount) return fail(`scp: invalid remote user '${targetUser}'`);

    const absSrc = normalizePath(srcArg, frame.cwd, home);
    const srcNode = resolveNode(machine.root, absSrc, true);
    if (!srcNode || srcNode.type !== 'file') return fail(`scp: ${srcArg}: No such file`);

    let absRemote = normalizePath(remotePathRaw, remoteAccount.home, remoteAccount.home);
    const existingRemote = resolveNode(targetMachine.root, absRemote, true);
    if (existingRemote && existingRemote.type === 'dir') {
      absRemote = absRemote === '/' ? `/${srcNode.name}` : `${absRemote}/${srcNode.name}`;
    }

    const err = writeFileAtPath(targetMachine, absRemote, srcNode.content, targetUser, remoteAccount.group, false, srcNode.mode);
    if (err) return fail(`scp: ${err}`);
    return ok([textLine(`${srcNode.name}  100%  ${srcNode.content.length}B  12.4MB/s  00:00`, 'success')]);
  }

  if (cmd === 'ssh') {
    let explicitUser: string | null = null;
    let explicitPort: number | null = null;
    let explicitIdentity: string | undefined;
    let forceSimulated = false;
    const positional: string[] = [];

    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '--sim' || a === '--virtual') {
        forceSimulated = true;
      } else if (a === '-p' && args[i + 1]) {
        explicitPort = parseInt(args[++i], 10) || 22;
      } else if (a.startsWith('-p') && a.length > 2) {
        explicitPort = parseInt(a.slice(2), 10) || 22;
      } else if (a === '-i' && args[i + 1]) {
        explicitIdentity = args[++i];
      } else if (a === '-l' && args[i + 1]) {
        explicitUser = args[++i];
      } else if (a === '-o' && args[i + 1]) {
        i++;
      } else if (!a.startsWith('-')) {
        positional.push(a);
      }
    }

    if (positional.length === 0) {
      return ok([
        textLine('usage: ssh [--sim] [-i identity_file] [-l login_name] [-p port] [user@]hostname [command]', 'muted'),
        textLine('Example: ssh bandit0@bandit.labs.overthewire.org -p 2220', 'muted'),
      ]);
    }

    let targetSpec = positional[0];
    const remoteCmdParts = positional.slice(1);
    if (targetSpec.startsWith('ssh://')) {
      targetSpec = targetSpec.slice('ssh://'.length).split('/')[0];
    }
    const [parsedUser, rawHostPart] = targetSpec.includes('@') ? targetSpec.split('@') : [null, targetSpec];
    const colonMatch = rawHostPart.match(/^(.+):(\d+)$/);
    const parsedHost = colonMatch ? colonMatch[1] : rawHostPart;
    if (colonMatch && explicitPort === null) {
      explicitPort = parseInt(colonMatch[2], 10) || 22;
    }

    const sshConfigs = parseSshConfig(machine, home);
    const matchedConfig = sshConfigs.find((c) => c.hostPattern.toLowerCase() === parsedHost.toLowerCase());

    const resolvedHostName = matchedConfig?.hostName || parsedHost;
    const requestedPort = explicitPort ?? matchedConfig?.port ?? 22;
    const requestedUser = explicitUser || parsedUser || matchedConfig?.user || frame.user || 'root';
    const identityFile = explicitIdentity || matchedConfig?.identityFile;
    const remoteCmd = remoteCmdParts.length > 0 ? remoteCmdParts.join(' ') : undefined;

    const existingSimMachine = findMachineByHost(machines, resolvedHostName, machine);
    const isBuiltInNonLive =
      isLocalOrPrivateSshHost(resolvedHostName) ||
      Boolean(existingSimMachine && existingSimMachine.isCustom);

    if (!forceSimulated && !isBuiltInNonLive && !isOutputCaptured) {
      let privateKey: string | undefined;
      const keyCandidates = identityFile
        ? [normalizePath(identityFile, frame.cwd, home)]
        : [`${home}/.ssh/id_ed25519`, `${home}/.ssh/id_rsa`];
      for (const kp of keyCandidates) {
        const keyNode = resolveNode(machine.root, kp, true);
        if (keyNode && keyNode.type === 'file' && keyNode.content.includes('PRIVATE KEY')) {
          privateKey = keyNode.content;
          break;
        }
      }

      const simArgs = args.filter((a) => a !== '--sim' && a !== '--virtual');
      return {
        tab: {
          ...tab,
          liveSsh: {
            id: `live-${Date.now()}`,
            host: resolvedHostName,
            port: requestedPort,
            username: requestedUser,
            privateKey,
            remoteCommand: remoteCmd,
            knownFingerprints: getKnownFingerprintsForHost(machine, home, resolvedHostName),
            originalCommand: `ssh --sim ${simArgs.join(' ')}`,
          },
        },
        output: [
          textLine(
            `Opening live SSH session to ${requestedUser}@${resolvedHostName}:${requestedPort}...`,
            'muted'
          ),
        ],
        success: true,
      };
    }

    const targetMachine = resolveOrProvisionMachine(
      machines,
      resolvedHostName,
      machine,
      requestedPort,
      requestedUser
    );

    if (!targetMachine) {
      return fail(`ssh: Could not resolve hostname ${parsedHost}: Name or service not known`);
    }

    const port = explicitPort ?? matchedConfig?.port ?? (resolvedHostName === 'localhost' ? targetMachine.port : targetMachine.isCustom ? targetMachine.port : 22);
    if (!targetMachine.isCustom && port !== targetMachine.port) {
      return fail(`ssh: connect to host ${targetMachine.hostname} port ${port}: Connection refused`);
    }

    const targetUser = explicitUser || parsedUser || matchedConfig?.user || targetMachine.defaultUser;
    if (targetMachine.isCustom) {
      ensureCustomMachineUser(targetMachine, targetUser);
    }
    const targetAccount = targetMachine.users[targetUser];
    if (!targetAccount) {
      return fail(`ssh: user '${targetUser}' is not configured on ${targetMachine.hostname}`);
    }

    // Skip known_hosts confirmation when connecting via localhost to same virtual node
    const isLocalSwitch = targetMachine.id === machine.id;
    if (!isLocalSwitch && !isKnownHost(machine, home, targetMachine.hostname, targetMachine.ip)) {
      const pending: PendingInteraction = {
        kind: 'ssh-fingerprint',
        targetMachineId: targetMachine.id,
        targetUser,
        hostAlias: targetMachine.hostname,
        ip: targetMachine.ip,
        fingerprint: targetMachine.fingerprint,
        identityFile,
        remoteCommand: remoteCmd,
      };
      return {
        tab: { ...tab, pendingInteraction: pending },
        output: [
          textLine(`The authenticity of host '${targetMachine.hostname} (${targetMachine.ip})' can't be established.`, 'default'),
          textLine(`ED25519 key fingerprint is ${targetMachine.fingerprint}.`, 'muted'),
          textLine('Are you sure you want to continue connecting (yes/no)?', 'warning'),
        ],
        success: true,
      };
    }

    const { pubKey } = getLocalPublicKey(machine, frame.cwd, home, identityFile);
    if (pubKey && targetAccount.authorizedKeys.includes(pubKey)) {
      const connected = completeSshConnection(machines, tab, targetMachine.id, targetUser, remoteCmd);
      return { tab: connected.tab, output: connected.lines, success: true };
    }

    return {
      tab: {
        ...tab,
        pendingInteraction: {
          kind: 'ssh-password',
          targetMachineId: targetMachine.id,
          targetUser,
          hostAlias: targetMachine.hostname,
          attempts: 0,
          remoteCommand: remoteCmd,
        },
      },
      output: [],
      success: true,
    };
  }

  if (cmd === 'exit' || cmd === 'logout') {
    if (tab.stack.length > 1) {
      const leavingHost = machine.hostname;
      const nextStack = tab.stack.slice(0, -1);
      const prev = nextStack[nextStack.length - 1];
      const prevMachine = machines[prev.machineId];
      return {
        tab: { ...tab, stack: nextStack, title: `${prev.user}@${prevMachine.hostname}` },
        output: [textLine(`Connection to ${leavingHost} closed.`, 'muted')],
        success: true,
      };
    }
    if (cmd === 'logout') {
      return { tab, output: [], success: true, shouldLogout: true };
    }
    return { tab, output: [], success: true, shouldCloseTab: true };
  }

  if (cmd === 'ping') {
    const hostArg = args.find((a) => !a.startsWith('-'));
    if (!hostArg) return fail('ping: usage error: Destination address required');
    const target = resolveOrProvisionMachine(machines, hostArg, machine, 22, frame.user);
    if (!target) return fail(`ping: ${hostArg}: Name or service not known`);
    return ok([
      textLine(`PING ${target.hostname} (${target.ip}) 56(84) bytes of data.`, 'default'),
      textLine(`64 bytes from ${target.ip}: icmp_seq=1 ttl=64 time=0.41 ms`, 'muted'),
      textLine(`64 bytes from ${target.ip}: icmp_seq=2 ttl=64 time=0.38 ms`, 'muted'),
      textLine(`3 packets transmitted, 3 received, 0% packet loss`, 'success'),
    ]);
  }

  if (cmd === 'resetfs') {
    return {
      tab,
      output: [textLine('Virtual filesystems reset to clean factory state.', 'success')],
      success: true,
      shouldResetWorld: true,
    };
  }

  if (cmd === 'whatis') {
    if (args.length === 0) return fail('whatis what?');
    const out: TerminalLine[] = [];
    let anyFound = false;
    for (const topic of args) {
      if (topic.startsWith('-')) continue;
      const matches = findManEntries(topic);
      if (matches.length === 0) {
        out.push(textLine(`${topic}: nothing appropriate.`, 'error'));
      } else {
        anyFound = true;
        for (const m of matches) {
          out.push(textLine(`${m.name} (${m.section})`.padEnd(20, ' ') + `- ${m.summary}`));
        }
      }
    }
    return { tab, output: out, success: anyFound };
  }

  if (cmd === 'apropos') {
    const query = args.find((a) => !a.startsWith('-'));
    if (!query) return fail('apropos what?');
    const matches = searchApropos(query);
    if (matches.length === 0) return fail(`${query}: nothing appropriate.`);
    return ok(
      matches.map((m) => textLine(`${m.name} (${m.section})`.padEnd(20, ' ') + `- ${m.summary}`))
    );
  }

  if (cmd === 'man') {
    let showAll = false;
    let whatisMode = false;
    let aproposMode = false;
    let whereMode = false;
    let localFileMode = false;
    let pager = (frame.env.MANPAGER || frame.env.PAGER || '').toLowerCase();
    const positional: string[] = [];

    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '-h' || a === '--help') {
        return ok([
          textLine('Usage: man [OPTION...] [SECTION] PAGE...', 'default'),
          textLine('  -a, --all            display all matching manual pages'),
          textLine('  -f, --whatis         equivalent to whatis'),
          textLine('  -k, --apropos        equivalent to apropos'),
          textLine('  -l, --local-file     interpret PAGE argument(s) as local filenames'),
          textLine('  -P, --pager=PAGER    use program PAGER to display output (e.g. -P cat)'),
          textLine('  -w, --where, --path  print physical location of man page(s)'),
          textLine('  -h, --help           give this help list'),
        ]);
      } else if (a === '-a' || a === '--all') {
        showAll = true;
      } else if (a === '-f' || a === '--whatis') {
        whatisMode = true;
      } else if (a === '-k' || a === '--apropos') {
        aproposMode = true;
      } else if (a === '-w' || a === '--where' || a === '--path') {
        whereMode = true;
      } else if (a === '-l' || a === '--local-file') {
        localFileMode = true;
      } else if (a === '-P' && args[i + 1]) {
        pager = args[++i].toLowerCase();
      } else if (a.startsWith('--pager=')) {
        pager = a.slice('--pager='.length).toLowerCase();
      } else if (!a.startsWith('-')) {
        positional.push(a);
      } else {
        for (const ch of a.slice(1)) {
          if (ch === 'a') showAll = true;
          else if (ch === 'f') whatisMode = true;
          else if (ch === 'k') aproposMode = true;
          else if (ch === 'w') whereMode = true;
          else if (ch === 'l') localFileMode = true;
          else return fail(`man: invalid option -- '${ch}'`);
        }
      }
    }

    if (positional.length === 0) {
      return fail("What manual page do you want?\nFor example, try 'man man'.");
    }

    if (aproposMode) {
      const matches = searchApropos(positional[0]);
      if (matches.length === 0) return fail(`${positional[0]}: nothing appropriate.`);
      return ok(
        matches.map((m) => textLine(`${m.name} (${m.section})`.padEnd(20, ' ') + `- ${m.summary}`))
      );
    }

    if (whatisMode) {
      const out: TerminalLine[] = [];
      let anyFound = false;
      for (const topic of positional) {
        const matches = findManEntries(topic);
        if (matches.length === 0) {
          out.push(textLine(`${topic}: nothing appropriate.`, 'error'));
        } else {
          anyFound = true;
          for (const m of matches) {
            out.push(textLine(`${m.name} (${m.section})`.padEnd(20, ' ') + `- ${m.summary}`));
          }
        }
      }
      return { tab, output: out, success: anyFound };
    }

    if (localFileMode || positional[0].includes('/')) {
      const abs = normalizePath(positional[0], frame.cwd, home);
      const node = resolveNode(machine.root, abs, true);
      if (!node || node.type !== 'file') {
        return fail(`man: ${positional[0]}: No such file or directory`);
      }
      if (whereMode) return ok([textLine(abs)]);
      if (isOutputCaptured || tab.opencodeOpen || pager === 'cat') {
        return ok(node.content.split('\n').map((l) => textLine(l)));
      }
      return {
        tab: {
          ...tab,
          editor: {
            mode: 'less',
            filePath: abs,
            title: `Manual page ${positional[0]}`,
            content: node.content,
            isNew: false,
          },
        },
        output: [],
        success: true,
      };
    }

    let section: string | undefined;
    let topics = positional;
    if (positional.length >= 2 && /^[1-9]$/.test(positional[0])) {
      section = positional[0];
      topics = positional.slice(1);
    }

    const collectedEntries = [];
    for (const topic of topics) {
      const matches = findManEntries(topic, section);
      if (matches.length === 0) {
        return fail(
          section
            ? `No manual entry for ${topic} in section ${section}`
            : `No manual entry for ${topic}`
        );
      }
      if (showAll) collectedEntries.push(...matches);
      else collectedEntries.push(matches[0]);
    }

    if (whereMode) {
      return ok(
        collectedEntries.map((e) =>
          textLine(`/usr/share/man/man${e.section}/${e.name}.${e.section}.gz`)
        )
      );
    }

    const renderedText = collectedEntries.map((e) => formatManPageText(e)).join('\n\n');
    if (isOutputCaptured || tab.opencodeOpen || pager === 'cat') {
      return ok(renderedText.split('\n').map((l) => textLine(l)));
    }

    const first = collectedEntries[0];
    const editor: EditorState = {
      mode: 'less',
      filePath: `/usr/share/man/man${first.section}/${first.name}.${first.section}`,
      title: `Manual page ${first.name}(${first.section})`,
      content: renderedText,
      isNew: false,
    };
    return { tab: { ...tab, editor }, output: [], success: true };
  }

  if (cmd === 'alias') {
    const curAliases = { ...(frame.aliases || {}) };
    if (args.length === 0) {
      return ok(
        Object.entries(curAliases)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, v]) => textLine(`${k}='${v}'`))
      );
    }
    const out: TerminalLine[] = [];
    let updated = false;
    for (const a of args) {
      const eq = a.indexOf('=');
      if (eq > 0) {
        curAliases[a.slice(0, eq)] = a.slice(eq + 1);
        updated = true;
      } else if (curAliases[a]) {
        out.push(textLine(`${a}='${curAliases[a]}'`));
      } else {
        return fail(`alias: ${a} not found`);
      }
    }
    if (updated) {
      const nextStack = [...tab.stack];
      nextStack[nextStack.length - 1] = { ...frame, aliases: curAliases };
      return { tab: { ...tab, stack: nextStack }, output: out, success: true };
    }
    return ok(out);
  }

  if (cmd === 'unalias') {
    if (args.length === 0) return fail('unalias: not enough arguments');
    const curAliases = { ...(frame.aliases || {}) };
    if (args.includes('-a')) {
      const nextStack = [...tab.stack];
      nextStack[nextStack.length - 1] = { ...frame, aliases: {} };
      return { tab: { ...tab, stack: nextStack }, output: [], success: true };
    }
    for (const name of args) {
      if (!(name in curAliases)) return fail(`unalias: no such hash table element: ${name}`);
      delete curAliases[name];
    }
    const nextStack = [...tab.stack];
    nextStack[nextStack.length - 1] = { ...frame, aliases: curAliases };
    return { tab: { ...tab, stack: nextStack }, output: [], success: true };
  }

  if (cmd === 'source' || cmd === '.') {
    if (args.length === 0) return fail(`${cmd}: not enough arguments`);
    const abs = normalizePath(args[0], frame.cwd, home);
    const node = resolveNode(machine.root, abs, true);
    if (!node || node.type !== 'file') {
      return fail(`${cmd}: no such file or directory: ${args[0]}`);
    }
    let curTab = tab;
    for (const rawLine of node.content.split('\n')) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const res = runShellStatement(line, machines, curTab);
      curTab = res.tab;
    }
    return { tab: curTab, output: [], success: true };
  }

  if (cmd === 'setopt' || cmd === 'unsetopt') {
    return ok([]);
  }

  if (cmd === 'unset') {
    const nextEnv = { ...frame.env };
    for (const k of args) delete nextEnv[k];
    const nextStack = [...tab.stack];
    nextStack[nextStack.length - 1] = { ...frame, env: nextEnv };
    return { tab: { ...tab, stack: nextStack }, output: [], success: true };
  }

  if (cmd === 'type' || cmd === 'whence' || cmd === 'command') {
    if (cmd === 'command' && args[0] !== '-v' && args[0] !== '-V') {
      if (args.length === 0) return ok([]);
      return runSingleCommand(args[0], args.slice(1), stdin, machines, tab, isOutputCaptured);
    }
    const targets = args.filter((a) => !a.startsWith('-'));
    if (targets.length === 0) return fail(`${cmd}: missing argument`);
    const builtins = new Set([
      'cd', 'pwd', 'echo', 'printf', 'export', 'unset', 'alias', 'unalias',
      'source', '.', 'setopt', 'unsetopt', 'type', 'whence', 'command',
      'history', 'fc', 'exit', 'logout', 'true', 'false', ':', 'test', '[',
    ]);
    const out: TerminalLine[] = [];
    let allFound = true;
    const isShort = cmd === 'command';
    for (const t of targets) {
      if (frame.aliases?.[t]) {
        out.push(textLine(isShort ? `alias ${t}='${frame.aliases[t]}'` : `${t} is an alias for ${frame.aliases[t]}`));
      } else if (builtins.has(t)) {
        out.push(textLine(isShort ? t : `${t} is a shell builtin`));
      } else if (t === 'blender' && isBlenderInstalled(machine)) {
        out.push(textLine(isShort ? '/usr/bin/blender' : `${t} is /usr/bin/blender`));
      } else if ((t === 'opencode' || t === 'open-code') && isOpencodeInstalled(machine, home)) {
        out.push(textLine(isShort ? '/usr/local/bin/opencode' : `${t} is /usr/local/bin/opencode`));
      } else if (t === 'terminal-app' && isTerminalAppInstalled(machine, home)) {
        out.push(textLine(isShort ? `${home}/.local/bin/terminal-app` : `${t} is ${home}/.local/bin/terminal-app`));
      } else if (ALL_COMMANDS.includes(t)) {
        out.push(textLine(isShort ? `/usr/bin/${t}` : `${t} is /usr/bin/${t}`));
      } else {
        allFound = false;
        out.push(textLine(`${t} not found`, 'error'));
      }
    }
    return { tab, output: out, success: allFound };
  }

  if (cmd === 'true' || cmd === ':') return ok([]);
  if (cmd === 'false') return { tab, output: [], success: false };

  if (cmd === 'test' || cmd === '[') {
    const clean = cmd === '[' && args[args.length - 1] === ']' ? args.slice(0, -1) : args;
    if (clean.length === 0) return { tab, output: [], success: false };
    let negate = false;
    const expr = clean[0] === '!' ? ((negate = true), clean.slice(1)) : clean;
    let res = false;
    if (expr.length === 1) {
      res = expr[0].length > 0;
    } else if (expr.length === 2) {
      const [op, val] = expr;
      if (op === '-z') res = val.length === 0;
      else if (op === '-n') res = val.length > 0;
      else {
        const node = resolveNode(machine.root, normalizePath(val, frame.cwd, home), true);
        if (op === '-e') res = Boolean(node);
        else if (op === '-f') res = node?.type === 'file';
        else if (op === '-d') res = node?.type === 'dir';
        else if (op === '-s') res = Boolean(node && getNodeByteSize(node) > 0);
        else if (op === '-x') res = Boolean(node && isExecutable(node));
        else if (op === '-r') res = Boolean(node);
      }
    } else if (expr.length === 3) {
      const [lhs, op, rhs] = expr;
      if (op === '=' || op === '==') res = lhs === rhs;
      else if (op === '!=') res = lhs !== rhs;
      else if (op === '-eq') res = Number(lhs) === Number(rhs);
      else if (op === '-ne') res = Number(lhs) !== Number(rhs);
      else if (op === '-lt') res = Number(lhs) < Number(rhs);
      else if (op === '-le') res = Number(lhs) <= Number(rhs);
      else if (op === '-gt') res = Number(lhs) > Number(rhs);
      else if (op === '-ge') res = Number(lhs) >= Number(rhs);
    }
    const finalOk = negate ? !res : res;
    return { tab, output: [], success: finalOk };
  }

  if (cmd === 'printf') {
    if (args.length === 0) return fail('printf: not enough arguments');
    const fmt = args[0]
      .replace(/\\n/g, '\n')
      .replace(/\\t/g, '\t')
      .replace(/\\r/g, '\r');
    let argIdx = 1;
    const formatted = fmt.replace(/%([sd])/g, (_, spec) => {
      const val = args[argIdx++] ?? '';
      return spec === 'd' ? String(parseInt(val, 10) || 0) : val;
    });
    const outLines = formatted.endsWith('\n')
      ? formatted.slice(0, -1).split('\n')
      : formatted.split('\n');
    return ok(outLines.map((l) => textLine(l)));
  }

  if (cmd === 'date') {
    const now = new Date();
    const pad2 = (n: number) => String(n).padStart(2, '0');
    const fmtArg = args.find((a) => a.startsWith('+'));
    if (fmtArg) {
      const out = fmtArg
        .slice(1)
        .replace(/%Y/g, String(now.getFullYear()))
        .replace(/%m/g, pad2(now.getMonth() + 1))
        .replace(/%d/g, pad2(now.getDate()))
        .replace(/%H/g, pad2(now.getHours()))
        .replace(/%M/g, pad2(now.getMinutes()))
        .replace(/%S/g, pad2(now.getSeconds()))
        .replace(/%F/g, `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`)
        .replace(/%T/g, `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`)
        .replace(/%s/g, String(Math.floor(now.getTime() / 1000)));
      return ok([textLine(out)]);
    }
    return ok([textLine(now.toString())]);
  }

  if (cmd === 'cal') {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    const monthName = now.toLocaleString('en-US', { month: 'long' });
    const header = `${monthName} ${y}`;
    const padHeader = ' '.repeat(Math.max(0, Math.floor((20 - header.length) / 2))) + header;
    const firstDay = new Date(y, m, 1).getDay();
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const rows: string[] = [padHeader, 'Su Mo Tu We Th Fr Sa'];
    let cur = '   '.repeat(firstDay);
    for (let d = 1; d <= daysInMonth; d++) {
      cur += String(d).padStart(2, ' ') + ' ';
      if ((firstDay + d) % 7 === 0 || d === daysInMonth) {
        rows.push(cur.trimEnd());
        cur = '';
      }
    }
    return ok(rows.map((r) => textLine(r)));
  }

  if (cmd === 'sleep') {
    return ok([]);
  }

  if (cmd === 'tee') {
    const append = args.includes('-a');
    const files = args.filter((a) => !a.startsWith('-'));
    const text = stdin ?? '';
    for (const f of files) {
      const abs = normalizePath(f, frame.cwd, home);
      const err = writeFileAtPath(
        machine,
        abs,
        text.endsWith('\n') || text === '' ? text : text + '\n',
        frame.user,
        group,
        append,
        '0644'
      );
      if (err) return fail(`tee: ${f}: ${err}`);
    }
    return ok(text === '' ? [] : text.split('\n').map((l) => textLine(l)));
  }

  if (cmd === 'basename' || cmd === 'dirname' || cmd === 'realpath' || cmd === 'readlink') {
    const target = args.find((a) => !a.startsWith('-'));
    if (!target) return fail(`${cmd}: missing operand`);
    if (cmd === 'basename') {
      const suffix = args[1];
      const base = target.replace(/\/+$/, '').split('/').pop() || '/';
      const stripped = suffix && base.endsWith(suffix) ? base.slice(0, -suffix.length) : base;
      return ok([textLine(stripped)]);
    }
    if (cmd === 'dirname') {
      const cleaned = target.replace(/\/+$/, '');
      const idx = cleaned.lastIndexOf('/');
      return ok([textLine(idx === -1 ? '.' : idx === 0 ? '/' : cleaned.slice(0, idx))]);
    }
    const abs = normalizePath(target, frame.cwd, home);
    const node = resolveNode(machine.root, abs, false);
    if (!node) return fail(`${cmd}: ${target}: No such file or directory`);
    if (cmd === 'readlink' && !args.includes('-f')) {
      if (node.type !== 'symlink') return { tab, output: [], success: false };
      return ok([textLine(node.target)]);
    }
    return ok([textLine(abs)]);
  }

  if (cmd === 'stat') {
    if (args.length === 0) return fail('stat: missing operand');
    const out: TerminalLine[] = [];
    for (const f of args) {
      const abs = normalizePath(f, frame.cwd, home);
      const node = resolveNode(machine.root, abs, false);
      if (!node) return fail(`stat: cannot stat '${f}': No such file or directory`);
      const size = getNodeByteSize(node);
      const kind = node.type === 'dir' ? 'directory' : node.type === 'symlink' ? 'symbolic link' : 'regular file';
      out.push(textLine(`  File: ${f}${node.type === 'symlink' ? ` -> ${node.target}` : ''}`));
      out.push(textLine(`  Size: ${size}          Blocks: ${Math.max(0, Math.ceil(size / 512))}          ${kind}`));
      out.push(textLine(`Access: (${node.mode}/${node.type === 'dir' ? 'd' : '-'}...)  Uid: (${node.owner})   Gid: (${node.group})`));
      out.push(textLine(`Modify: ${node.mtime}`));
    }
    return ok(out);
  }

  if (cmd === 'ps') {
    const showAll = args.some((a) => a.includes('a') || a.includes('x') || a.includes('e'));
    const out: TerminalLine[] = [
      textLine(showAll ? 'USER       PID %CPU %MEM   STAT TTY      TIME COMMAND' : '  PID TTY          TIME CMD', 'muted'),
    ];
    if (showAll) {
      out.push(textLine(`root         1  0.0  0.1   Ss   ?        0:01 /sbin/init`));
      out.push(textLine(`root       218  0.0  0.2   Ss   ?        0:00 sshd: /usr/sbin/sshd -D`));
      out.push(textLine(`${frame.user.padEnd(10, ' ')} 1042  0.1  0.3   Ss   pts/0    0:00 -zsh`));
      if (isOpencodeInstalled(machine, home)) {
        out.push(textLine(`${frame.user.padEnd(10, ' ')} 1108  0.0  0.2   S    pts/0    0:00 opencode`));
      }
      out.push(textLine(`${frame.user.padEnd(10, ' ')} 1190  0.0  0.0   R+   pts/0    0:00 ps ${args.join(' ')}`));
    } else {
      out.push(textLine(' 1042 pts/0    00:00:00 zsh'));
      out.push(textLine(' 1190 pts/0    00:00:00 ps'));
    }
    return ok(out);
  }

  if (cmd === 'df') {
    const human = args.includes('-h');
    return ok([
      textLine(
        human
          ? 'Filesystem      Size  Used Avail Use% Mounted on'
          : 'Filesystem     1K-blocks    Used Available Use% Mounted on',
        'muted'
      ),
      textLine(
        human
          ? 'relayfs          32G  1.4G   30G   5% /'
          : 'relayfs         33554432 1468006  32086426   5% /'
      ),
      textLine(
        human
          ? 'tmpfs           4.0G   12M  4.0G   1% /tmp'
          : 'tmpfs            4194304   12288   4182016   1% /tmp'
      ),
    ]);
  }

  if (cmd === 'free') {
    const human = args.includes('-h');
    return ok([
      textLine('               total        used        free      shared  buff/cache   available', 'muted'),
      textLine(
        human
          ? 'Mem:           8.0Gi       1.2Gi       5.4Gi       124Mi       1.4Gi       6.5Gi'
          : 'Mem:         8388608     1258291     5662310      126976     1468006     6815744'
      ),
      textLine(
        human
          ? 'Swap:          2.0Gi          0B       2.0Gi'
          : 'Swap:        2097152           0     2097152'
      ),
    ]);
  }

  if (cmd === 'rev') {
    const files = args.filter((a) => !a.startsWith('-'));
    const { lines, error } = readLinesFromArgsOrStdin(files, 'rev');
    if (error || !lines) return fail(error || 'rev: missing input');
    return ok(lines.map((l) => textLine([...l].reverse().join(''))));
  }

  if (cmd === 'sed') {
    const quiet = args.includes('-n');
    const inPlace = args.includes('-i');
    const clean = args.filter((a) => a !== '-n' && a !== '-i' && a !== '-E' && a !== '-r');
    const expr = clean[0];
    if (!expr) return fail('usage: sed [-n] [-i] SCRIPT [FILE...]');
    const fileArgs = clean.slice(1);
    const { lines, error } = readLinesFromArgsOrStdin(fileArgs, 'sed');
    if (error || !lines) return fail(error || 'sed: missing input');

    let resultLines: string[] = [];
    const subMatch = expr.match(/^s(.)(.*?)\1(.*?)\1([gi]*)$/);
    const rangePrintMatch = expr.match(/^(\d+)(?:,(\d+))?p$/);
    const delMatch = expr.match(/^(\d+)d$/);

    if (subMatch) {
      const [, , pat, rep, flags] = subMatch;
      const re = new RegExp(pat, flags.includes('g') ? (flags.includes('i') ? 'gi' : 'g') : flags.includes('i') ? 'i' : '');
      resultLines = lines.map((l) => l.replace(re, rep));
    } else if (rangePrintMatch) {
      const start = Math.max(1, parseInt(rangePrintMatch[1], 10));
      const end = rangePrintMatch[2] ? parseInt(rangePrintMatch[2], 10) : start;
      resultLines = lines.filter((_, i) => i + 1 >= start && i + 1 <= end);
    } else if (delMatch) {
      const target = parseInt(delMatch[1], 10);
      resultLines = lines.filter((_, i) => i + 1 !== target);
    } else {
      return fail(`sed: unsupported expression '${expr}'`);
    }

    if (inPlace && fileArgs[0]) {
      const abs = normalizePath(fileArgs[0], frame.cwd, home);
      writeFileAtPath(machine, abs, resultLines.join('\n') + '\n', frame.user, group, false);
      return ok([]);
    }
    if (quiet && !rangePrintMatch) return ok([]);
    return ok(resultLines.map((l) => textLine(l)));
  }

  if (cmd === 'awk') {
    let fsRegex: RegExp = /\s+/;
    const positional: string[] = [];
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '-F' && args[i + 1]) {
        fsRegex = new RegExp(args[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      } else if (args[i].startsWith('-F') && args[i].length > 2) {
        fsRegex = new RegExp(args[i].slice(2).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      } else {
        positional.push(args[i]);
      }
    }
    const prog = positional[0];
    if (!prog) return fail('usage: awk [-F fs] PROGRAM [FILE...]');
    const { lines, error } = readLinesFromArgsOrStdin(positional.slice(1), 'awk');
    if (error || !lines) return fail(error || 'awk: missing input');

    const printMatch = prog.match(/\{?\s*print\s*(.*?)\s*\}?$/);
    const exprList = printMatch ? printMatch[1].trim() : '$0';
    const out = lines.map((line, idx) => {
      const fields = fsRegex.source === '\\s+' ? line.trim().split(/\s+/) : line.split(fsRegex);
      if (!exprList || exprList === '$0') return textLine(line);
      const tokens = exprList.split(',').map((t) => t.trim());
      const rendered = tokens
        .map((tok) => {
          if (tok === 'NR') return String(idx + 1);
          if (tok === 'NF') return String(fields.length);
          if (tok === '$NF') return fields[fields.length - 1] ?? '';
          const m = tok.match(/^\$(\d+)$/);
          if (m) {
            const n = parseInt(m[1], 10);
            return n === 0 ? line : fields[n - 1] ?? '';
          }
          return tok.replace(/^["']|["']$/g, '');
        })
        .join(' ');
      return textLine(rendered);
    });
    return ok(out);
  }

  if (cmd === 'xargs') {
    const targetCmd = args[0] || 'echo';
    const initialArgs = args.slice(1);
    const extraArgs = (stdin || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (extraArgs.length === 0 && targetCmd !== 'echo') return ok([]);
    return runSingleCommand(targetCmd, [...initialArgs, ...extraArgs], null, machines, tab, isOutputCaptured);
  }

  if (cmd === 'fc') {
    return ok(tab.history.map((h, i) => textLine(`${String(i + 1).padStart(4, ' ')}  ${h}`, 'muted')));
  }

  if (cmd === 'open') {
    const target = args[0];
    if (!target) return fail('usage: open <file|dir|app>');
    if (target === 'blender') return runSingleCommand('blender', [], stdin, machines, tab, isOutputCaptured);
    if (target === 'opencode' || target === 'open-code') {
      return runSingleCommand('opencode', [], stdin, machines, tab, isOutputCaptured);
    }
    const abs = normalizePath(target, frame.cwd, home);
    const node = resolveNode(machine.root, abs, true);
    if (!node) return fail(`open: ${target}: No such file or directory`);
    if (node.type === 'dir') {
      return runSingleCommand('ls', ['-la', target], stdin, machines, tab, isOutputCaptured);
    }
    return runSingleCommand('less', [target], stdin, machines, tab, isOutputCaptured);
  }

  if (cmd === 'help') {
    return ok([
      textLine('zsh 5.9 Built-in & Terminal Commands (Browser Runtime)', 'accent', true),
      textLine(''),
      textLine('  SSH & Remote Access:', 'default', true),
      textLine('    ssh bandit0@bandit.labs.overthewire.org -p 2220   Connect to Bandit lab'),
      textLine('    ssh -i <key> user@localhost -p 2220               Key-based login'),
      textLine('    ssh-keygen, ssh-copy-id, scp, ping, exit          Keys, file copy, logout'),
      textLine(''),
      textLine('  Files, Inspection & Text Processing:', 'default', true),
      textLine('    ls, ll, la, cd, pwd, du, df, stat                 Navigate & inspect files'),
      textLine('    cat, file, find (-size/-user/-group), tree        Find & identify data'),
      textLine('    grep, sed, awk, sort, uniq, strings, base64, tr   Filter & transform text'),
      textLine('    man <cmd>, whatis <cmd>, apropos <kw>             Manual pages & search'),
      textLine(''),
      textLine('  Zsh Shell, Scripting & Editors:', 'default', true),
      textLine('    alias, unalias, source ~/.zshrc, type, export     Zsh environment & AUTO_CD'),
      textLine('    chmod, crontab -l, cron, zsh, bash, sh, nc        Automation & networking'),
      textLine('    more, less, vi, vim, nano                         Pagers & editors (Ctrl+R search)'),
      textLine(''),
      textLine('  Git Version Control:', 'default', true),
      textLine('    git clone, status, log, show, diff, branch, checkout, tag, add -f, commit, push'),
      textLine(''),
      textLine('  Packages & Apps:', 'default', true),
      textLine('    curl -fsSL https://opencode.ai/install | bash     Install OpenCode CLI/TUI'),
      textLine('    npm i -g opencode-ai | brew install opencode      Also supports apt/snap/pacman'),
      textLine('    sudo apt install blender | brew install blender   Install Blender 4.3.2'),
      textLine('    opencode, blender, blender -b -f 1                Launch or run installed apps'),
      textLine('    drive status, drive sync, ls -al ~/drive          Browse connected Google Drive'),
    ]);
  }

  // Zsh AUTO_CD: typing a valid directory name navigates into it automatically
  if (args.length === 0 && !isOutputCaptured && !cmd.startsWith('-')) {
    const autoAbs = cmd === '-' ? frame.env.OLDPWD || home : normalizePath(cmd, frame.cwd, home);
    const autoNode = resolveNode(machine.root, autoAbs, true);
    if (autoNode && autoNode.type === 'dir') {
      const nextStack = [...tab.stack];
      nextStack[nextStack.length - 1] = {
        ...frame,
        cwd: autoAbs,
        env: { ...frame.env, OLDPWD: frame.cwd, PWD: autoAbs },
      };
      const driveMountPath = `${home}/drive`;
      const isEnteringDisconnectedDrive =
        frame.machineId === 'local' &&
        (!driveContext || driveContext.status !== 'connected') &&
        (autoAbs === driveMountPath || autoAbs.startsWith(driveMountPath + '/'));
      return {
        tab: { ...tab, stack: nextStack },
        output: isEnteringDisconnectedDrive
          ? [textLine('Google Drive is not connected yet. Click "Sign in with Google" above to load your Drive files.', 'warning')]
          : [],
        success: true,
        shouldConnectDrive: isEnteringDisconnectedDrive,
      };
    }
  }

  return fail(`zsh: command not found: ${cmd}`);
}

export function findUnfetchedDriveFilesInCommand(
  rawInput: string,
  machines: Record<string, HostMachine>,
  tab: TerminalTab
): string[] {
  const frame = getActiveFrame(tab);
  if (frame.machineId !== 'local') return [];
  const machine = machines[frame.machineId];
  const home = machine?.users[frame.user]?.home || `/home/${frame.user}`;

  const found = new Set<string>();
  const tokens = tokenizeArgs(rawInput);
  for (const tok of tokens) {
    if (!tok.value || tok.value.startsWith('-')) continue;
    const expanded = tok.quoted ? [tok.value] : expandGlobToken(tok.value, machine, frame.cwd, home);
    for (const candidate of expanded) {
      const abs = normalizePath(candidate, frame.cwd, home);
      const node = resolveNode(machine.root, abs, true);
      if (node && node.type === 'file' && node.isDrive && node.driveId && !node.driveFetched) {
        found.add(abs);
      }
    }
  }
  return Array.from(found);
}

export const ALL_COMMANDS = [
  'drive',
  'ssh',
  'ssh-keygen',
  'ssh-copy-id',
  'scp',
  'ls',
  'ls-al',
  'll',
  'la',
  'l',
  'cd',
  'cat',
  'file',
  'find',
  'du',
  'df',
  'free',
  'stat',
  'ps',
  'pwd',
  'grep',
  'sed',
  'awk',
  'sort',
  'uniq',
  'strings',
  'base64',
  'tr',
  'rev',
  'tee',
  'xargs',
  'printf',
  'date',
  'cal',
  'sleep',
  'basename',
  'dirname',
  'realpath',
  'readlink',
  'chmod',
  'crontab',
  'cron',
  'zsh',
  'bash',
  'sh',
  'echo',
  'seq',
  'nc',
  'more',
  'less',
  'vi',
  'vim',
  'nano',
  'git',
  'head',
  'tail',
  'wc',
  'tree',
  'mkdir',
  'rmdir',
  'touch',
  'rm',
  'cp',
  'mv',
  'ln',
  'ping',
  'whoami',
  'id',
  'hostname',
  'uname',
  'uptime',
  'env',
  'export',
  'unset',
  'alias',
  'unalias',
  'source',
  'setopt',
  'type',
  'whence',
  'command',
  'true',
  'false',
  'test',
  'history',
  'fc',
  'clear',
  'exit',
  'help',
  'man',
  'whatis',
  'apropos',
  'open',
  'resetfs',
  'sudo',
  'apt',
  'apt-get',
  'brew',
  'snap',
  'flatpak',
  'dnf',
  'pacman',
  'pkg',
  'npm',
  'bun',
  'pnpm',
  'curl',
  'which',
  'whereis',
  'blender',
  'opencode',
  'open-code',
  'terminal-app',
  'xxd',
  'gzip',
  'zcat',
  'bzip2',
  'tar',
  'diff',
  'nmap',
  'openssl',
  'telnet',
  'md5sum',
  'cut',
];

export function autocompleteInput(
  input: string,
  machines: Record<string, HostMachine>,
  tab: TerminalTab
): { completed: string; suggestions: string[] } {
  const frame = getActiveFrame(tab);
  const machine = machines[frame.machineId];
  const userObj = machine.users[frame.user];
  const home = userObj?.home || `/home/${frame.user}`;

  const endsWithSpace = /\s$/.test(input);
  const parts = input.trimStart().split(/\s+/);

  if (parts.length <= 1 && !endsWithSpace) {
    const prefix = parts[0] || '';
    const cmdPool = Array.from(
      new Set([...ALL_COMMANDS, ...Object.keys(frame.aliases || {})])
    ).sort();
    const matches = cmdPool.filter((c) => c.startsWith(prefix));
    if (matches.length === 1) return { completed: matches[0] + ' ', suggestions: [] };
    if (matches.length > 1) return { completed: input, suggestions: matches };

    // If no command matches, check directory names for zsh AUTO_CD completion
    const curDirNode = resolveNode(machine.root, frame.cwd, true);
    if (curDirNode && curDirNode.type === 'dir') {
      const dirMatches = Object.values(curDirNode.children)
        .filter((c) => c.type === 'dir' && c.name.startsWith(prefix))
        .map((c) => `${c.name}/`)
        .sort();
      if (dirMatches.length === 1) return { completed: dirMatches[0], suggestions: [] };
      if (dirMatches.length > 1) return { completed: input, suggestions: dirMatches };
    }
    return { completed: input, suggestions: [] };
  }

  const cmd = parts[0];
  const currentArg = endsWithSpace ? '' : parts[parts.length - 1];

  if ((cmd === 'man' || cmd === 'whatis') && !currentArg.startsWith('-')) {
    const manTopics = Array.from(
      new Set([
        ...MAN_ENTRIES.flatMap((e) => [e.name, ...(e.aliases || [])]),
        ...ALL_COMMANDS,
      ])
    ).sort();
    const matches = manTopics.filter((t) => t.startsWith(currentArg));
    if (matches.length === 1) {
      const prefix = endsWithSpace ? input : input.slice(0, input.length - currentArg.length);
      return { completed: prefix + matches[0] + ' ', suggestions: [] };
    }
    if (matches.length > 1) return { completed: input, suggestions: matches };
  }

  if ((cmd === 'ssh' || cmd === 'ssh-copy-id' || cmd === 'ping') && !currentArg.startsWith('-')) {
    const hostCandidates = [
      'bandit0@bandit.labs.overthewire.org',
      'bandit.labs.overthewire.org',
      ...Object.values(machines)
        .filter((m) => m.id !== 'local')
        .flatMap((m) => [m.hostname, `${m.defaultUser}@${m.hostname}`]),
      'bandit',
      'atlas',
      'vault',
    ];
    const unique = Array.from(new Set(hostCandidates));
    const matches = unique.filter((h) => h.startsWith(currentArg));
    if (matches.length === 1) {
      const prefix = endsWithSpace ? input : input.slice(0, input.length - currentArg.length);
      return { completed: prefix + matches[0] + ' ', suggestions: [] };
    }
    if (matches.length > 1) return { completed: input, suggestions: matches };
  }

  const slashIdx = currentArg.lastIndexOf('/');
  const dirPart = slashIdx === -1 ? '' : currentArg.slice(0, slashIdx + 1);
  const filePrefix = slashIdx === -1 ? currentArg : currentArg.slice(slashIdx + 1);

  const absDir = normalizePath(dirPart || '.', frame.cwd, home);
  const dirNode = resolveNode(machine.root, absDir, true);
  if (!dirNode || dirNode.type !== 'dir') return { completed: input, suggestions: [] };

  const entries = Object.values(dirNode.children)
    .filter((child) => child.name.startsWith(filePrefix))
    .filter((child) => filePrefix.startsWith('.') || !child.name.startsWith('.'))
    .sort((a, b) => a.name.localeCompare(b.name));

  if (entries.length === 1) {
    const entry = entries[0];
    const suffix = entry.type === 'dir' ? '/' : ' ';
    const prefix = endsWithSpace ? input : input.slice(0, input.length - currentArg.length);
    return { completed: prefix + dirPart + entry.name + suffix, suggestions: [] };
  }

  return {
    completed: input,
    suggestions: entries.map((e) => (e.type === 'dir' ? `${e.name}/` : e.name)),
  };
}

export function getDirectorySummary(
  machine: HostMachine,
  cwd: string
): Array<{ name: string; type: VfsNode['type']; mode: string; size: number; owner: string }> {
  const node = resolveNode(machine.root, cwd, true);
  if (!node || node.type !== 'dir') return [];
  return Object.values(node.children)
    .sort((a, b) => {
      if (a.type === 'dir' && b.type !== 'dir') return -1;
      if (a.type !== 'dir' && b.type === 'dir') return 1;
      return a.name.localeCompare(b.name);
    })
    .map((child) => ({
      name: child.name,
      type: child.type,
      mode: child.mode,
      size: child.type === 'file' ? child.content.length : 4096,
      owner: child.owner,
    }));
}

export function getParentPath(cwd: string): string {
  return splitParentAndName(cwd).parentPath;
}
