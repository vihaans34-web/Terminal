import { HostMachine, TerminalLine, VfsDirectory } from '../types/terminal';
import {
  getCurrentTimestamp,
  normalizePath,
  resolveNode,
  resolveParentDir,
  writeFileAtPath,
} from './vfs';

function line(
  text: string,
  tone: 'default' | 'muted' | 'accent' | 'success' | 'warning' | 'error' = 'default',
  bold = false
): TerminalLine {
  return {
    id: `pkg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    segments: [{ text, tone, bold }],
  };
}

function ensureDirPath(machine: HostMachine, absDir: string, owner = 'root', group = 'root') {
  const parts = absDir.split('/').filter(Boolean);
  let cur: VfsDirectory = machine.root;
  for (const part of parts) {
    if (!cur.children[part]) {
      cur.children[part] = {
        type: 'dir',
        name: part,
        mode: '0755',
        owner,
        group,
        mtime: getCurrentTimestamp(),
        children: {},
      };
    }
    const next = cur.children[part];
    if (next.type !== 'dir') return;
    cur = next;
  }
}

export function installTerminalAppToVfs(
  machine: HostMachine,
  home = '/home/guest',
  user = 'guest',
  group = 'staff'
): void {
  const installDir = `${home}/.terminal-app`;
  const binDir = `${home}/.local/bin`;
  ensureDirPath(machine, installDir, user, group);
  ensureDirPath(machine, binDir, user, group);
  ensureDirPath(machine, '/usr/local/bin');

  const launcher = `#!/usr/bin/env bash\n# Terminal launcher (from https://vihaans34-web.github.io/Terminal/install)\nexec npm --prefix "${installDir}" run dev\n`;
  writeFileAtPath(machine, `${binDir}/terminal-app`, launcher, user, group, false, '0755');
  writeFileAtPath(machine, '/usr/local/bin/terminal-app', launcher, 'root', 'root', false, '0755');
  writeFileAtPath(
    machine,
    `${installDir}/README.md`,
    'Terminal\nSource: https://github.com/vihaans34-web/Terminal\nInstaller: https://vihaans34-web.github.io/Terminal/install\n',
    user,
    group,
    false,
    '0644'
  );
}

export function isTerminalAppInstalled(machine: HostMachine, home?: string): boolean {
  const binPaths = ['/usr/local/bin/terminal-app', '/usr/bin/terminal-app'];
  if (home) {
    binPaths.push(`${home}/.local/bin/terminal-app`);
  }
  return binPaths.some((p) => {
    const n = resolveNode(machine.root, p, true);
    return n !== null && n.type === 'file';
  });
}

export function runTerminalAppCli(
  args: string[],
  machine: HostMachine,
  home: string
): { lines: TerminalLine[]; success: boolean } {
  if (!isTerminalAppInstalled(machine, home)) {
    return {
      lines: [
        line("Command 'terminal-app' not found, install it with:", 'error'),
        line('  curl -fsSL https://vihaans34-web.github.io/Terminal/install | bash', 'accent'),
      ],
      success: false,
    };
  }
  const sub = args[0] || '';
  if (sub === '--help' || sub === '-h') {
    return {
      lines: [
        line('Usage: terminal-app [--update | --uninstall | --help]', 'default'),
        line('Env:   PORT=3000  ALLOW_PRIVATE_SSH=true', 'muted'),
      ],
      success: true,
    };
  }
  if (sub === '--update') {
    return {
      lines: [
        line(`Already up to date in ${home}/.terminal-app`, 'success'),
      ],
      success: true,
    };
  }
  if (sub === '--uninstall') {
    return {
      lines: [
        line(`To uninstall, remove ${home}/.local/bin/terminal-app and ${home}/.terminal-app`, 'muted'),
      ],
      success: true,
    };
  }
  return {
    lines: [
      line('Terminal is already running in this browser session.', 'success'),
      line(
        'On macOS/Linux, run "curl -fsSL https://vihaans34-web.github.io/Terminal/install | bash" then "terminal-app" to run the local Node + WebSocket SSH server on http://localhost:3000.',
        'muted'
      ),
    ],
    success: true,
  };
}

export function isBlenderInstalled(machine: HostMachine): boolean {
  const binPaths = ['/usr/bin/blender', '/usr/local/bin/blender', '/snap/bin/blender'];
  return binPaths.some((p) => {
    const n = resolveNode(machine.root, p, true);
    return n !== null && n.type === 'file';
  });
}

export function isOpencodeInstalled(machine: HostMachine, home?: string): boolean {
  const binPaths = ['/usr/bin/opencode', '/usr/local/bin/opencode', '/snap/bin/opencode'];
  if (home) {
    binPaths.push(`${home}/.opencode/bin/opencode`);
  }
  return binPaths.some((p) => {
    const n = resolveNode(machine.root, p, true);
    return n !== null && n.type === 'file';
  });
}

export function installOpencodeToVfs(
  machine: HostMachine,
  manager: string,
  home = '/home/guest',
  user = 'guest',
  group = 'staff'
): void {
  const binPath =
    manager === 'curl'
      ? `${home}/.opencode/bin/opencode`
      : manager === 'brew' || manager === 'npm' || manager === 'bun' || manager === 'pnpm'
      ? '/usr/local/bin/opencode'
      : manager === 'snap'
      ? '/snap/bin/opencode'
      : '/usr/bin/opencode';

  ensureDirPath(machine, '/usr/bin');
  ensureDirPath(machine, '/usr/local/bin');
  ensureDirPath(machine, '/snap/bin');
  ensureDirPath(machine, '/usr/share/opencode');
  ensureDirPath(machine, `${home}/.opencode/bin`, user, group);
  ensureDirPath(machine, `${home}/.config/opencode`, user, group);

  const script = '#!/bin/sh\n# OpenCode 2.15.2 CLI binary\nexec opencode "$@"\n';
  writeFileAtPath(machine, binPath, script, 'root', 'root', false, '0755');
  writeFileAtPath(machine, '/usr/local/bin/opencode', script, 'root', 'root', false, '0755');
  writeFileAtPath(machine, '/usr/bin/opencode', script, 'root', 'root', false, '0755');
  writeFileAtPath(
    machine,
    `${home}/.opencode/bin/opencode`,
    script,
    user,
    group,
    false,
    '0755'
  );
  writeFileAtPath(
    machine,
    '/usr/share/opencode/README.md',
    'OpenCode 2.15.2\nTerminal-native coding agent & workspace CLI.\n',
    'root',
    'root',
    false,
    '0644'
  );
  const configPath = `${home}/.config/opencode/opencode.json`;
  const existingCfgNode = resolveNode(machine.root, configPath, true);
  let parsedCfg: Record<string, unknown> = {};
  if (existingCfgNode && existingCfgNode.type === 'file') {
    try {
      const parsed = JSON.parse(existingCfgNode.content);
      if (parsed && typeof parsed === 'object') {
        parsedCfg = parsed as Record<string, unknown>;
      }
    } catch {
      // Ignore invalid existing JSON and rewrite cleanly
    }
  }
  const existingProvider =
    parsedCfg.provider && typeof parsedCfg.provider === 'object'
      ? (parsedCfg.provider as Record<string, unknown>)
      : {};
  const existingOpencodeProv =
    existingProvider.opencode && typeof existingProvider.opencode === 'object'
      ? (existingProvider.opencode as Record<string, unknown>)
      : {};
  const existingModels =
    existingOpencodeProv.models && typeof existingOpencodeProv.models === 'object'
      ? (existingOpencodeProv.models as Record<string, unknown>)
      : {};

  const nextConfig = {
    $schema: 'https://opencode.ai/config.json',
    theme: 'dark',
    autoupdate: true,
    ...parsedCfg,
    model: 'opencode/big-pickle',
    provider: {
      ...existingProvider,
      opencode: {
        ...existingOpencodeProv,
        models: {
          ...existingModels,
          'big-pickle': {
            name: 'Big Pickle (Latest)',
          },
        },
      },
    },
  };
  writeFileAtPath(
    machine,
    configPath,
    JSON.stringify(nextConfig, null, 2) + '\n',
    user,
    group,
    false,
    '0644'
  );
}

export function removeOpencodeFromVfs(machine: HostMachine, home = '/home/guest'): boolean {
  let removed = false;
  for (const p of [
    '/usr/bin/opencode',
    '/usr/local/bin/opencode',
    '/snap/bin/opencode',
    `${home}/.opencode/bin/opencode`,
  ]) {
    const parentInfo = resolveParentDir(machine.root, p);
    if (parentInfo && parentInfo.parent.children[parentInfo.name]) {
      delete parentInfo.parent.children[parentInfo.name];
      removed = true;
    }
  }
  return removed;
}

function isOpencodePackageName(raw: string | undefined): boolean {
  if (!raw) return false;
  const clean = raw.toLowerCase().replace(/@latest$/, '');
  return (
    clean === 'opencode' ||
    clean === 'open-code' ||
    clean === 'opencode-ai' ||
    clean === '@opencode/cli' ||
    clean === 'anomalyco/tap/opencode' ||
    clean === 'anomalyco/tap/opencode-v2' ||
    clean === 'sst/tap/opencode'
  );
}

export function installBlenderToVfs(machine: HostMachine, manager: string): void {
  const binPath =
    manager === 'brew'
      ? '/usr/local/bin/blender'
      : manager === 'snap'
      ? '/snap/bin/blender'
      : '/usr/bin/blender';

  ensureDirPath(machine, '/usr/bin');
  ensureDirPath(machine, '/usr/local/bin');
  ensureDirPath(machine, '/snap/bin');
  ensureDirPath(machine, '/usr/share/blender/4.3/scripts');
  ensureDirPath(machine, '/usr/share/blender/4.3/datafiles');

  writeFileAtPath(
    machine,
    binPath,
    '#!/bin/sh\n# Blender 4.3.2 RelayOS binary\nexec blender "$@"\n',
    'root',
    'root',
    false,
    '0755'
  );
  if (binPath !== '/usr/bin/blender') {
    writeFileAtPath(
      machine,
      '/usr/bin/blender',
      '#!/bin/sh\n# Blender 4.3.2 RelayOS binary\nexec blender "$@"\n',
      'root',
      'root',
      false,
      '0755'
    );
  }
  writeFileAtPath(
    machine,
    '/usr/share/blender/4.3/README.txt',
    'Blender 4.3.2 (RelayOS Virtual Build)\nEngines: CYCLES, BLENDER_EEVEE_NEXT, WORKBENCH\n',
    'root',
    'root',
    false,
    '0644'
  );
  writeFileAtPath(
    machine,
    '/usr/share/blender/4.3/scripts/startup.py',
    'import bpy\nprint("Blender 4.3.2 startup ready")\n',
    'root',
    'root',
    false,
    '0644'
  );
}

export function removeBlenderFromVfs(machine: HostMachine): boolean {
  let removed = false;
  for (const p of ['/usr/bin/blender', '/usr/local/bin/blender', '/snap/bin/blender']) {
    const parentInfo = resolveParentDir(machine.root, p);
    if (parentInfo && parentInfo.parent.children[parentInfo.name]) {
      delete parentInfo.parent.children[parentInfo.name];
      removed = true;
    }
  }
  return removed;
}

export function runPackageManagerCommand(
  cmd: string,
  args: string[],
  machine: HostMachine,
  home = '/home/guest',
  user = 'guest',
  group = 'staff'
): { lines: TerminalLine[]; success: boolean } {
  const cleanArgs = args.filter(
    (a) => a !== '-y' && a !== '--yes' && a !== '--classic' && a !== '-g' && a !== '--global'
  );
  const sub = cleanArgs[0];
  const pkg = cleanArgs[1];

  if (cmd === 'apt' || cmd === 'apt-get') {
    if (!sub) {
      return {
        lines: [
          line('apt 2.7.14 (relayos-pkg)', 'muted'),
          line('Usage: apt [update | search <pkg> | install <pkg> | remove <pkg> | list]', 'muted'),
        ],
        success: true,
      };
    }

    if (sub === 'update') {
      return {
        lines: [
          line('Hit:1 https://packages.relayos.local/main stable InRelease', 'muted'),
          line('Get:2 https://packages.relayos.local/creative blender-4.3 InRelease [42.8 kB]', 'muted'),
          line('Get:3 https://packages.relayos.local/dev opencode InRelease [18.4 kB]', 'muted'),
          line('Fetched 61.2 kB in 0s (1,420 kB/s)', 'default'),
          line('Reading package lists... Done', 'success'),
          line('All packages are up to date.', 'muted'),
        ],
        success: true,
      };
    }

    if (sub === 'search') {
      const q = (pkg || '').toLowerCase();
      const results: TerminalLine[] = [
        line('Sorting... Done', 'muted'),
        line('Full Text Search... Done', 'muted'),
      ];
      if (!q || 'blender'.includes(q)) {
        results.push(
          line('blender/stable 4.3.2-1 relayos64', 'accent', true),
          line('  Very fast and versatile 3D modeller/renderer', 'default')
        );
      }
      if (!q || 'opencode'.includes(q) || 'open-code'.includes(q)) {
        results.push(
          line('opencode/stable 2.15.2-1 relayos64', 'accent', true),
          line('  Open-source terminal coding assistant & repository explorer', 'default')
        );
      }
      return { lines: results, success: true };
    }

    if (sub === 'list') {
      const hasBlender = isBlenderInstalled(machine);
      const hasOpencode = isOpencodeInstalled(machine, home);
      const items: TerminalLine[] = [];
      if (hasBlender) items.push(line('blender/stable,now 4.3.2-1 relayos64 [installed]', 'success'));
      if (hasOpencode) items.push(line('opencode/stable,now 2.15.2-1 relayos64 [installed]', 'success'));
      return {
        lines: [
          line('Listing... Done', 'muted'),
          ...(items.length > 0
            ? items
            : [line('No user-installed packages found. Try: apt install opencode | blender', 'muted')]),
        ],
        success: true,
      };
    }

    if (sub === 'install') {
      if (!pkg) {
        return {
          lines: [line('E: Missing package name (try: apt install opencode | apt install blender)', 'error')],
          success: false,
        };
      }
      if (isOpencodePackageName(pkg)) {
        if (isOpencodeInstalled(machine, home)) {
          return {
            lines: [
              line('Reading package lists... Done', 'muted'),
              line('opencode is already the newest version (2.15.2-1).', 'success'),
            ],
            success: true,
          };
        }
        installOpencodeToVfs(machine, 'apt', home, user, group);
        return {
          lines: [
            line('Reading package lists... Done', 'muted'),
            line('Building dependency tree... Done', 'muted'),
            line('The following NEW packages will be installed:', 'default'),
            line('  opencode', 'accent'),
            line('Get:1 https://packages.relayos.local/dev opencode 2.15.2-1 [24.6 MB]', 'muted'),
            line('Unpacking opencode (2.15.2-1) ...', 'default'),
            line('Setting up opencode (2.15.2-1) ...', 'default'),
            line('Installed OpenCode 2.15.2 to /usr/bin/opencode. Run "opencode" to launch.', 'success', true),
          ],
          success: true,
        };
      }
      if (pkg.toLowerCase() !== 'blender') {
        return { lines: [line(`E: Unable to locate package ${pkg}`, 'error')], success: false };
      }
      if (isBlenderInstalled(machine)) {
        return {
          lines: [
            line('Reading package lists... Done', 'muted'),
            line('blender is already the newest version (4.3.2-1).', 'success'),
          ],
          success: true,
        };
      }

      installBlenderToVfs(machine, 'apt');
      return {
        lines: [
          line('Reading package lists... Done', 'muted'),
          line('Building dependency tree... Done', 'muted'),
          line('The following NEW packages will be installed:', 'default'),
          line('  blender blender-data libopenexr30 libcycles4', 'accent'),
          line('0 upgraded, 4 newly installed, 0 to remove.', 'muted'),
          line('Get:1 https://packages.relayos.local/creative blender 4.3.2-1 [184 MB]', 'muted'),
          line('Unpacking blender (4.3.2-1) ...', 'default'),
          line('Setting up blender (4.3.2-1) ...', 'default'),
          line('Installed Blender 4.3.2 to /usr/bin/blender. Run "blender" or "blender --version".', 'success', true),
        ],
        success: true,
      };
    }

    if (sub === 'remove' || sub === 'purge') {
      if (isOpencodePackageName(pkg)) {
        const didRemove = removeOpencodeFromVfs(machine, home);
        if (!didRemove) {
          return { lines: [line("Package 'opencode' is not installed, so not removed", 'muted')], success: true };
        }
        return {
          lines: [line('Removing opencode (2.15.2-1) ...', 'default'), line('opencode removed.', 'success')],
          success: true,
        };
      }
      if (pkg?.toLowerCase() === 'blender') {
        const didRemove = removeBlenderFromVfs(machine);
        if (!didRemove) {
          return { lines: [line("Package 'blender' is not installed, so not removed", 'muted')], success: true };
        }
        return {
          lines: [
            line('Removing blender (4.3.2-1) ...', 'default'),
            line('blender removed.', 'success'),
          ],
          success: true,
        };
      }
      return { lines: [line(`E: Unable to locate package ${pkg || ''}`, 'error')], success: false };
    }
  }

  if (cmd === 'brew') {
    if (sub === 'install') {
      const target = pkg === '--cask' ? cleanArgs[2] : pkg;
      if (isOpencodePackageName(target)) {
        installOpencodeToVfs(machine, 'brew', home, user, group);
        return {
          lines: [
            line('==> Downloading https://github.com/anomalyco/opencode/releases/download/v2.15.2/opencode-linux-x64.tar.gz', 'muted'),
            line('######################################################################## 100.0%', 'default'),
            line('==> Pouring opencode--2.15.2.tar.gz', 'default'),
            line('🍺  opencode was successfully installed! Run "opencode" to launch.', 'success', true),
          ],
          success: true,
        };
      }
      if (target !== 'blender') {
        return { lines: [line(`Error: No available formula with the name "${target || ''}"`, 'error')], success: false };
      }
      installBlenderToVfs(machine, 'brew');
      return {
        lines: [
          line('==> Downloading https://download.blender.org/release/Blender4.3/blender-4.3.2.tar.xz', 'muted'),
          line('######################################################################## 100.0%', 'default'),
          line('==> Installing Cask blender', 'default'),
          line('🍺  blender was successfully installed! Run "blender" to launch.', 'success', true),
        ],
        success: true,
      };
    }
    if (sub === 'uninstall') {
      if (isOpencodePackageName(pkg)) {
        removeOpencodeFromVfs(machine, home);
        return { lines: [line('==> Uninstalling opencode', 'success')], success: true };
      }
      if (pkg === 'blender') {
        removeBlenderFromVfs(machine);
        return { lines: [line('==> Uninstalling Cask blender', 'success')], success: true };
      }
    }
    if (sub === 'list') {
      const list: TerminalLine[] = [];
      if (isBlenderInstalled(machine)) list.push(line('blender 4.3.2', 'default'));
      if (isOpencodeInstalled(machine, home)) list.push(line('opencode 2.15.2', 'default'));
      return { lines: list, success: true };
    }
    return { lines: [line('Usage: brew [install opencode | install blender | uninstall <pkg> | list]', 'muted')], success: true };
  }

  if (cmd === 'npm' || cmd === 'bun' || cmd === 'pnpm') {
    if (sub === 'install' || sub === 'i' || sub === 'add') {
      if (isOpencodePackageName(pkg)) {
        installOpencodeToVfs(machine, cmd, home, user, group);
        return {
          lines: [
            line(`added 1 package in 1.2s (${cmd})`, 'default'),
            line(`${home ? '' : ''}opencode@2.15.2 -> /usr/local/bin/opencode`, 'muted'),
            line('Installed OpenCode 2.15.2. Run "opencode" to launch.', 'success', true),
          ],
          success: true,
        };
      }
      return { lines: [line(`${cmd} ERR! 404 Not Found - ${pkg || 'missing package name'}`, 'error')], success: false };
    }
    if (sub === 'uninstall' || sub === 'remove' || sub === 'rm') {
      if (isOpencodePackageName(pkg)) {
        removeOpencodeFromVfs(machine, home);
        return { lines: [line('removed 1 package in 0.2s', 'success')], success: true };
      }
    }
    if (sub === 'list' || sub === 'ls') {
      return {
        lines: isOpencodeInstalled(machine, home)
          ? [line('/usr/local/lib', 'muted'), line('└── opencode-ai@2.15.2', 'default')]
          : [line('/usr/local/lib (empty)', 'muted')],
        success: true,
      };
    }
    return { lines: [line(`Usage: ${cmd} install -g opencode-ai`, 'muted')], success: true };
  }

  if (cmd === 'snap') {
    if (sub === 'install' && isOpencodePackageName(pkg)) {
      installOpencodeToVfs(machine, 'snap', home, user, group);
      return {
        lines: [
          line('Download snap "opencode" (152) from channel "latest/stable"  100%', 'muted'),
          line('opencode 2.15.2 installed', 'success', true),
        ],
        success: true,
      };
    }
    if (sub === 'install' && pkg === 'blender') {
      installBlenderToVfs(machine, 'snap');
      return {
        lines: [
          line('Download snap "blender" (5421) from channel "latest/stable"  100%', 'muted'),
          line('blender 4.3.2 from Blender Foundation (blenderfoundation✓) installed', 'success', true),
        ],
        success: true,
      };
    }
    if (sub === 'remove' && isOpencodePackageName(pkg)) {
      removeOpencodeFromVfs(machine, home);
      return { lines: [line('opencode removed', 'success')], success: true };
    }
    if (sub === 'remove' && pkg === 'blender') {
      removeBlenderFromVfs(machine);
      return { lines: [line('blender removed', 'success')], success: true };
    }
    if (sub === 'list') {
      const snaps: TerminalLine[] = [];
      if (isBlenderInstalled(machine)) snaps.push(line('blender   4.3.2    5421  latest/stable  blenderfoundation✓', 'default'));
      if (isOpencodeInstalled(machine, home)) snaps.push(line('opencode  2.15.2   152   latest/stable  opencode-ai', 'default'));
      return {
        lines: snaps.length > 0
          ? [line('Name      Version  Rev   Tracking       Publisher', 'muted'), ...snaps]
          : [line('No snaps are installed yet. Try: snap install opencode', 'muted')],
        success: true,
      };
    }
    return { lines: [line('Usage: snap [install opencode | install blender --classic | remove <pkg> | list]', 'muted')], success: true };
  }

  if (cmd === 'flatpak' || cmd === 'dnf' || cmd === 'pacman' || cmd === 'pkg') {
    const joined = cleanArgs.join(' ').toLowerCase();
    if (joined.includes('opencode') || joined.includes('open-code')) {
      installOpencodeToVfs(machine, cmd, home, user, group);
      return {
        lines: [
          line(`Resolving opencode (2.15.2) via ${cmd}...`, 'muted'),
          line('Downloading opencode-2.15.2... 100%', 'default'),
          line('OpenCode 2.15.2 installed to /usr/bin/opencode. Run "opencode" to launch.', 'success', true),
        ],
        success: true,
      };
    }
    if (joined.includes('blender')) {
      installBlenderToVfs(machine, cmd);
      return {
        lines: [
          line(`Resolving blender (4.3.2) via ${cmd}...`, 'muted'),
          line('Downloading blender-4.3.2... 100%', 'default'),
          line('Blender 4.3.2 installed to /usr/bin/blender. Run "blender" to launch.', 'success', true),
        ],
        success: true,
      };
    }
    return { lines: [line(`Usage: ${cmd} install <opencode|blender>`, 'muted')], success: true };
  }

  return { lines: [line(`${cmd}: unsupported operation`, 'error')], success: false };
}

export function runOpencodeCli(
  args: string[],
  machine: HostMachine,
  cwd: string,
  home: string
): { lines: TerminalLine[]; success: boolean; openTui?: boolean } {
  if (!isOpencodeInstalled(machine, home)) {
    return {
      lines: [
        line("Command 'opencode' not found, but can be installed with:", 'error'),
        line('  curl -fsSL https://opencode.ai/install | bash', 'accent'),
        line('  npm install -g opencode-ai', 'accent'),
        line('  brew install opencode', 'muted'),
        line('  sudo apt install opencode', 'muted'),
      ],
      success: false,
    };
  }

  if (args.includes('--version') || args.includes('-v')) {
    return {
      lines: [line('opencode 2.15.2', 'default', true)],
      success: true,
    };
  }

  if (args.includes('--help') || args.includes('-h')) {
    return {
      lines: [
        line('opencode 2.15.2 — open source terminal coding agent', 'accent', true),
        line('Usage: opencode [path] [command] [options]', 'default'),
        line('', 'default'),
        line('Commands:', 'default', true),
        line('  run <prompt>        Execute a prompt non-interactively with workspace tools', 'muted'),
        line('  models              List configured providers, models, and active default', 'muted'),
        line('  -m, --model <id>    Override model for this invocation', 'muted'),
        line('  -v, --version       Print version and exit', 'muted'),
        line('  -h, --help          Show this help message', 'muted'),
        line('', 'default'),
        line('Examples:', 'default', true),
        line('  opencode                               Launch interactive TUI', 'accent'),
        line('  opencode run "Explain package.json"    One-shot headless inspection', 'accent'),
        line('  opencode models                        Verify Big Pickle & latest models', 'accent'),
        line('', 'default'),
        line('Inside the TUI: /init · /models · /agents · /grep · /undo · /redo · Tab · Ctrl+P', 'muted'),
      ],
      success: true,
    };
  }

  if (args[0] === 'models') {
    const cfgNode = resolveNode(machine.root, `${home}/.config/opencode/opencode.json`, true);
    let configuredModel = 'local/workspace-inspector';
    let hasBigPickle = false;
    if (cfgNode && cfgNode.type === 'file') {
      try {
        const parsed = JSON.parse(cfgNode.content) as {
          model?: string;
          provider?: { opencode?: { models?: Record<string, unknown> } };
        };
        if (typeof parsed.model === 'string' && parsed.model.trim()) {
          configuredModel = parsed.model.trim();
        }
        if (parsed.provider?.opencode?.models?.['big-pickle'] || configuredModel === 'opencode/big-pickle') {
          hasBigPickle = true;
        }
      } catch {
        // Ignore parse errors
      }
    }
    const modelIds = [
      ...(hasBigPickle || configuredModel === 'opencode/big-pickle' ? ['opencode/big-pickle'] : []),
      'anthropic/claude-fable-5-2',
      'anthropic/claude-sonnet-5-5',
      'openai/gpt-6.3-astra',
      'google/gemini-4-neon',
      'google/gemini-helium',
      'local/workspace-inspector',
    ];
    return {
      lines: [
        ...modelIds.map((id) =>
          line(
            `${id === configuredModel ? '* ' : '  '}${id}${
              id === 'opencode/big-pickle' ? ' (Big Pickle — latest · 200K · $0.0000)' : ''
            }${id === configuredModel ? ' [default]' : ''}`,
            id === configuredModel ? 'success' : 'default'
          )
        ),
        line('config: ~/.config/opencode/opencode.json', 'muted'),
      ],
      success: true,
    };
  }

  if (args[0] === 'run') {
    const promptText = args.slice(1).join(' ').trim();
    const cfgNode = resolveNode(machine.root, `${home}/.config/opencode/opencode.json`, true);
    let activeModel = 'opencode/big-pickle';
    if (cfgNode && cfgNode.type === 'file') {
      try {
        const parsed = JSON.parse(cfgNode.content) as { model?: string };
        if (typeof parsed.model === 'string' && parsed.model.trim()) {
          activeModel = parsed.model.trim();
        }
      } catch {
        // Keep default model
      }
    }
    const cwdNode = resolveNode(machine.root, cwd, true);
    const childNodes = cwdNode && cwdNode.type === 'dir' ? Object.values(cwdNode.children).sort((a, b) => a.name.localeCompare(b.name)) : [];
    const fileCount = childNodes.filter((n) => n.type === 'file').length;
    const dirCount = childNodes.filter((n) => n.type === 'dir').length;
    const entryNames = childNodes.map((n) => `${n.name}${n.type === 'dir' ? '/' : ''}`);

    const readLines: TerminalLine[] = [];
    const mentioned = Array.from(promptText.matchAll(/@?([A-Za-z0-9_./-]+\.[A-Za-z0-9]+)/g)).map((m) => m[1]);
    for (const ref of mentioned.slice(0, 3)) {
      const targetPath = normalizePath(ref, cwd, home);
      const node = resolveNode(machine.root, targetPath, true);
      if (node && node.type === 'file') {
        const lineCount = node.content.split('\n').length;
        readLines.push(line(`  ↳ read   ${ref} (${lineCount} lines, ${node.content.length} B)`, 'muted'));
      }
    }

    return {
      lines: [
        line(`opencode · ${activeModel} · Build`, 'muted'),
        line(`> ${promptText || 'Inspect current workspace'}`, 'accent', true),
        line(`  ↳ glob   ${cwd}/* (${dirCount} dirs, ${fileCount} files)`, 'muted'),
        ...readLines,
        line(
          `Entries: ${entryNames.slice(0, 12).join('  ') || '(empty directory)'}${
            entryNames.length > 12 ? `  (+${entryNames.length - 12} more)` : ''
          }`,
          'default'
        ),
        line('Run "opencode" for full TUI diffs, @file pinning, !shell, /init, /agents, and /undo.', 'muted'),
      ],
      success: true,
    };
  }

  return {
    lines: [line('Launching opencode 2.15.2 interactive TUI...', 'success')],
    success: true,
    openTui: true,
  };
}

export function runBlenderCli(
  args: string[],
  machine: HostMachine,
  cwd: string,
  home: string,
  user: string,
  group: string
): { lines: TerminalLine[]; success: boolean; openGui?: boolean } {
  if (!isBlenderInstalled(machine)) {
    return {
      lines: [
        line("Command 'blender' not found, but can be installed with:", 'error'),
        line('  sudo apt install blender', 'accent'),
        line('  brew install blender', 'muted'),
        line('  sudo snap install blender --classic', 'muted'),
      ],
      success: false,
    };
  }

  if (args.includes('--version') || args.includes('-v')) {
    return {
      lines: [
        line('Blender 4.3.2', 'default', true),
        line('  build date: 2026-12-16', 'muted'),
        line('  build platform: RelayOS (Browser Runtime)', 'muted'),
        line('  build cflags: -O2 -wasm64', 'muted'),
      ],
      success: true,
    };
  }

  if (args.includes('--help') || args.includes('-h')) {
    return {
      lines: [
        line('Blender 4.3.2', 'accent', true),
        line('Usage: blender [args ...] [file] [args ...]', 'default'),
        line('  -b, --background        Run in background (no UI) for headless rendering', 'muted'),
        line('  -f, --render-frame <n>  Render frame <n> and save output', 'muted'),
        line('  -o, --render-output <p> Set render output path', 'muted'),
        line('  -E, --engine <engine>   Render engine (CYCLES, BLENDER_EEVEE_NEXT)', 'muted'),
        line('  -v, --version           Print Blender version and exit', 'muted'),
      ],
      success: true,
    };
  }

  if (args.includes('-b') || args.includes('--background')) {
    const outIdx = args.findIndex((a) => a === '-o' || a === '--render-output');
    const frameIdx = args.findIndex((a) => a === '-f' || a === '--render-frame');
    const engIdx = args.findIndex((a) => a === '-E' || a === '--engine');
    const frameNum = frameIdx !== -1 ? args[frameIdx + 1] || '1' : '1';
    const engine = engIdx !== -1 ? args[engIdx + 1] || 'CYCLES' : 'CYCLES';
    const rawOut = outIdx !== -1 ? args[outIdx + 1] : './render_0001.png';
    const absOut = normalizePath(rawOut.replace(/#+/g, frameNum.padStart(4, '0')), cwd, home);

    writeFileAtPath(
      machine,
      absOut,
      `\x89PNG\r\n\x1a\n[Blender ${engine} Frame ${frameNum} 1920x1080]`,
      user,
      group,
      false,
      '0644'
    );

    return {
      lines: [
        line(`Blender 4.3.2 (${engine} headless)`, 'accent'),
        line(`Fra:${frameNum} Mem:42.10M | Sample 32/32 | Path Tracing Tile 4/4`, 'muted'),
        line(`Saved: '${absOut}'`, 'success'),
        line('Time: 00:00.84 (Saving: 00:00.02)', 'muted'),
      ],
      success: true,
    };
  }

  // Launch interactive Blender 3D viewport!
  return {
    lines: [line('Launching Blender 4.3.2 interactive viewport...', 'success')],
    success: true,
    openGui: true,
  };
}
