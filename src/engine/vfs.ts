import {
  HostMachine,
  TextSegment,
  VfsDirectory,
  VfsFile,
  VfsNode,
} from '../types/terminal';

export function normalizePath(path: string, cwd: string, home: string): string {
  let raw = path.trim();
  if (!raw || raw === '~') {
    return home;
  }
  if (raw.startsWith('~/')) {
    raw = home + raw.slice(1);
  }
  const combined = raw.startsWith('/') ? raw : `${cwd === '/' ? '' : cwd}/${raw}`;
  const parts = combined.split('/');
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      stack.pop();
    } else {
      stack.push(part);
    }
  }
  return '/' + stack.join('/');
}

export function splitParentAndName(absPath: string): { parentPath: string; name: string } {
  if (absPath === '/') return { parentPath: '/', name: '/' };
  const idx = absPath.lastIndexOf('/');
  const parentPath = idx <= 0 ? '/' : absPath.slice(0, idx);
  const name = absPath.slice(idx + 1);
  return { parentPath, name };
}

export function resolveNode(
  root: VfsDirectory,
  absPath: string,
  followFinalSymlink = true,
  depth = 0
): VfsNode | null {
  if (depth > 8) return null;
  if (absPath === '/') return root;

  const parts = absPath.split('/').filter(Boolean);
  let current: VfsNode = root;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (current.type === 'symlink') {
      const resolvedTarget = current.target.startsWith('/')
        ? current.target
        : '/' + parts.slice(0, i).join('/') + '/' + current.target;
      const targetNode = resolveNode(root, normalizePath(resolvedTarget, '/', '/'), true, depth + 1);
      if (!targetNode) return null;
      current = targetNode;
    }

    if (current.type !== 'dir') {
      return null;
    }

    const next: VfsNode | undefined = current.children[part];
    if (!next) return null;

    const isLast = i === parts.length - 1;
    if (isLast && next.type === 'symlink' && followFinalSymlink) {
      const baseDir = '/' + parts.slice(0, i).join('/');
      const resolved = normalizePath(next.target, baseDir || '/', '/');
      return resolveNode(root, resolved, true, depth + 1);
    }
    current = next;
  }

  return current;
}

export function resolveParentDir(
  root: VfsDirectory,
  absPath: string
): { parent: VfsDirectory; name: string } | null {
  const { parentPath, name } = splitParentAndName(absPath);
  const parentNode = resolveNode(root, parentPath, true);
  if (!parentNode || parentNode.type !== 'dir') return null;
  return { parent: parentNode, name };
}

export function formatModeBits(node: VfsNode): string {
  const typeChar = node.type === 'dir' ? 'd' : node.type === 'symlink' ? 'l' : '-';
  const raw = node.mode.slice(-3).padStart(3, '0');
  const mapDigit = (d: string) => {
    const n = parseInt(d, 8) || 0;
    return (n & 4 ? 'r' : '-') + (n & 2 ? 'w' : '-') + (n & 1 ? 'x' : '-');
  };
  return typeChar + mapDigit(raw[0]) + mapDigit(raw[1]) + mapDigit(raw[2]);
}

export function getNodeByteSize(node: VfsNode): number {
  if (node.type === 'file') return node.driveSize ?? node.content.length;
  if (node.type === 'symlink') return node.target.length;
  return 4096;
}

export function formatHumanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}K`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}M`;
}

export function isExecutable(node: VfsNode): boolean {
  if (node.type !== 'file') return false;
  const lastThree = node.mode.slice(-3);
  return [...lastThree].some((d) => (parseInt(d, 8) & 1) !== 0);
}

export function canReadNode(
  machine: HostMachine,
  absPath: string,
  node: VfsNode,
  user: string
): boolean {
  if (user === 'root') return true;
  if (absPath.startsWith('/etc/bandit_pass/') && node.owner !== user) {
    return false;
  }
  const digits = node.mode.slice(-3).padStart(3, '0');
  const ownerPerm = parseInt(digits[0], 8) || 0;
  const groupPerm = parseInt(digits[1], 8) || 0;
  const otherPerm = parseInt(digits[2], 8) || 0;
  const userGroup = machine.users[user]?.group || user;

  if (node.owner === user) return (ownerPerm & 4) !== 0;
  if (node.group === userGroup) return (groupPerm & 4) !== 0;
  return (otherPerm & 4) !== 0;
}

export function canTraversePath(
  machine: HostMachine,
  absPath: string,
  user: string
): boolean {
  if (user === 'root' || absPath === '/') return true;
  const parts = absPath.split('/').filter(Boolean);
  let cur: VfsNode = machine.root;
  const userGroup = machine.users[user]?.group || user;
  for (let i = 0; i < parts.length - 1; i++) {
    if (cur.type !== 'dir') return false;
    const next: VfsNode | undefined = cur.children[parts[i]];
    if (!next) return false;
    if (next.type === 'dir') {
      const digits = next.mode.slice(-3).padStart(3, '0');
      const ownerPerm = parseInt(digits[0], 8) || 0;
      const groupPerm = parseInt(digits[1], 8) || 0;
      const otherPerm = parseInt(digits[2], 8) || 0;
      const allowed =
        next.owner === user
          ? (ownerPerm & 1) !== 0
          : next.group === userGroup
          ? (groupPerm & 1) !== 0
          : (otherPerm & 1) !== 0;
      if (!allowed) return false;
    }
    cur = next;
  }
  return true;
}

export function formatDisplayPath(absPath: string, home: string): string {
  if (absPath === home) return '~';
  if (absPath.startsWith(home + '/')) return '~' + absPath.slice(home.length);
  return absPath;
}

export function getCurrentTimestamp(): string {
  const now = new Date();
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const m = months[now.getMonth()];
  const d = String(now.getDate()).padStart(2, ' ');
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${m} ${d} ${hh}:${mm}`;
}

export function detectFileType(node: VfsNode): string {
  if (node.type === 'dir') return node.isDrive ? 'directory (Google Drive)' : 'directory';
  if (node.type === 'symlink') return `symbolic link to ${node.target}`;
  if (node.driveMimeType) {
    if (node.driveMimeType === 'application/vnd.google-apps.document') return 'Google Docs document (UTF-8 export)';
    if (node.driveMimeType === 'application/vnd.google-apps.spreadsheet') return 'Google Sheets spreadsheet (CSV export)';
    if (node.driveMimeType === 'application/vnd.google-apps.presentation') return 'Google Slides presentation';
    if (node.driveMimeType === 'application/pdf') return 'PDF document';
    if (node.driveMimeType.startsWith('image/')) return `${node.driveMimeType} image data`;
  }
  if (node.content.length === 0) return node.isDrive ? 'Google Drive file (on-demand)' : 'empty';
  if (node.content.startsWith('\x1f\x8b')) return 'gzip compressed data';
  if (node.content.startsWith('BZh')) return 'bzip2 compressed data';
  if (node.content.includes('ustar')) return 'POSIX tar archive (GNU)';
  if (node.content.startsWith('\x7fELF')) return 'ELF 64-bit LSB executable';
  if (node.content.startsWith('\xff\xd8\xff')) return 'JPEG image data';
  if (node.isBinary) {
    return 'data';
  }
  // Check for non-printable control characters besides \n, \r, \t
  for (let i = 0; i < node.content.length; i++) {
    const code = node.content.charCodeAt(i);
    if (code < 9 || (code > 13 && code < 32) || code === 127) {
      return 'data';
    }
  }
  if (node.content.startsWith('#!/bin/bash') || node.content.startsWith('#!/bin/sh')) {
    return 'Bourne-Again shell script, ASCII text executable';
  }
  return 'ASCII text';
}

export function extractPrintableStrings(content: string, minLen = 4): string[] {
  const results: string[] = [];
  let current = '';
  for (let i = 0; i < content.length; i++) {
    const code = content.charCodeAt(i);
    if (code >= 32 && code <= 126) {
      current += content[i];
    } else {
      if (current.length >= minLen) {
        results.push(current);
      }
      current = '';
    }
  }
  if (current.length >= minLen) {
    results.push(current);
  }
  return results;
}

export function calculateDuBytes(node: VfsNode): number {
  if (node.type === 'file') return node.content.length;
  if (node.type === 'symlink') return node.target.length;
  let total = 4096;
  for (const child of Object.values(node.children)) {
    total += calculateDuBytes(child);
  }
  return total;
}

export function expandGlobToken(
  token: string,
  machine: HostMachine,
  cwd: string,
  home: string
): string[] {
  if (!token.includes('*') && !token.includes('?')) return [token];
  const slashIdx = token.lastIndexOf('/');
  const dirPart = slashIdx === -1 ? '' : token.slice(0, slashIdx + 1);
  const patternPart = slashIdx === -1 ? token : token.slice(slashIdx + 1);

  const absDir = normalizePath(dirPart || '.', cwd, home);
  const dirNode = resolveNode(machine.root, absDir, true);
  if (!dirNode || dirNode.type !== 'dir') return [token];

  const regexStr =
    '^' +
    patternPart
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*')
      .replace(/\?/g, '.') +
    '$';
  const regex = new RegExp(regexStr);

  const matches = Object.keys(dirNode.children)
    .filter((name) => {
      if (!patternPart.startsWith('.') && name.startsWith('.')) return false;
      return regex.test(name);
    })
    .sort()
    .map((name) => `${dirPart}${name}`);

  return matches.length > 0 ? matches : [token];
}

export interface LsOptions {
  all: boolean;
  long: boolean;
  human: boolean;
}

export function buildLsListing(
  machine: HostMachine,
  absTargetPath: string,
  cwd: string,
  options: LsOptions,
  currentUser?: string
): { lines: TextSegment[][]; error?: string } {
  if (currentUser && !canTraversePath(machine, absTargetPath, currentUser)) {
    return {
      lines: [],
      error: `ls: cannot access '${absTargetPath}': Permission denied`,
    };
  }
  const rawNode = resolveNode(machine.root, absTargetPath, false);
  const resolvedNode = resolveNode(machine.root, absTargetPath, true);

  if (!rawNode || !resolvedNode) {
    return {
      lines: [],
      error: `ls: cannot access '${absTargetPath}': No such file or directory`,
    };
  }

  if (resolvedNode.type !== 'dir') {
    if (!options.long) {
      const tone = isExecutable(resolvedNode) ? 'exec' : 'default';
      return { lines: [[{ text: rawNode.name, tone }]] };
    }
    return {
      lines: [formatLongEntry(rawNode.name, rawNode, options.human)],
    };
  }

  if (currentUser && !canReadNode(machine, absTargetPath, resolvedNode, currentUser)) {
    return {
      lines: [],
      error: `ls: cannot open directory '${absTargetPath}': Permission denied`,
    };
  }

  const entries: Array<{ displayName: string; node: VfsNode }> = [];

  if (options.all) {
    entries.push({ displayName: '.', node: resolvedNode });
    const { parentPath } = splitParentAndName(absTargetPath);
    const parentNode = resolveNode(machine.root, parentPath, true) || resolvedNode;
    entries.push({ displayName: '..', node: parentNode });
  }

  const childNames = Object.keys(resolvedNode.children).sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: 'base' })
  );

  for (const name of childNames) {
    if (!options.all && name.startsWith('.')) continue;
    entries.push({ displayName: name, node: resolvedNode.children[name] });
  }

  if (!options.long) {
    if (entries.length === 0) return { lines: [] };
    const row: TextSegment[] = [];
    entries.forEach((entry, idx) => {
      const tone =
        entry.node.type === 'dir'
          ? 'dir'
          : entry.node.type === 'symlink'
          ? 'symlink'
          : isExecutable(entry.node)
          ? 'exec'
          : entry.displayName.startsWith('.')
          ? 'hidden'
          : 'default';
      row.push({ text: entry.displayName, tone, bold: entry.node.type === 'dir' });
      if (idx < entries.length - 1) {
        row.push({ text: '  ', tone: 'default' });
      }
    });
    return { lines: [row] };
  }

  const totalBlocks = entries.reduce(
    (sum, e) => sum + Math.max(4, Math.ceil(getNodeByteSize(e.node) / 512) * 4),
    0
  );

  const lines: TextSegment[][] = [[{ text: `total ${totalBlocks}`, tone: 'muted' }]];

  const meta = entries.map(({ displayName, node }) => {
    const modeStr = formatModeBits(node);
    const links =
      node.type === 'dir'
        ? String(2 + Object.values((node as VfsDirectory).children).filter((c) => c.type === 'dir').length)
        : '1';
    const sizeStr = options.human
      ? formatHumanSize(getNodeByteSize(node))
      : String(getNodeByteSize(node));
    return { displayName, node, modeStr, links, owner: node.owner, group: node.group, sizeStr };
  });

  const maxLinks = Math.max(1, ...meta.map((m) => m.links.length));
  const maxOwner = Math.max(1, ...meta.map((m) => m.owner.length));
  const maxGroup = Math.max(1, ...meta.map((m) => m.group.length));
  const maxSize = Math.max(1, ...meta.map((m) => m.sizeStr.length));

  for (const item of meta) {
    const prefix = `${item.modeStr} ${item.links.padStart(maxLinks, ' ')} ${item.owner.padEnd(
      maxOwner,
      ' '
    )} ${item.group.padEnd(maxGroup, ' ')} ${item.sizeStr.padStart(maxSize, ' ')} ${item.node.mtime} `;

    const nameTone =
      item.node.type === 'dir'
        ? 'dir'
        : item.node.type === 'symlink'
        ? 'symlink'
        : isExecutable(item.node)
        ? 'exec'
        : item.displayName.startsWith('.')
        ? 'hidden'
        : 'default';

    const segs: TextSegment[] = [
      { text: prefix, tone: 'muted' },
      { text: item.displayName, tone: nameTone, bold: item.node.type === 'dir' },
    ];

    if (item.node.type === 'symlink') {
      segs.push({ text: ' -> ', tone: 'muted' });
      segs.push({ text: item.node.target, tone: 'accent' });
    }

    lines.push(segs);
  }

  void cwd;
  return { lines };
}

function formatLongEntry(displayName: string, node: VfsNode, human: boolean): TextSegment[] {
  const modeStr = formatModeBits(node);
  const sizeStr = human ? formatHumanSize(getNodeByteSize(node)) : String(getNodeByteSize(node));
  const prefix = `${modeStr} 1 ${node.owner} ${node.group} ${sizeStr.padStart(5, ' ')} ${node.mtime} `;
  const tone =
    node.type === 'symlink' ? 'symlink' : isExecutable(node) ? 'exec' : 'default';
  const segs: TextSegment[] = [
    { text: prefix, tone: 'muted' },
    { text: displayName, tone },
  ];
  if (node.type === 'symlink') {
    segs.push({ text: ' -> ', tone: 'muted' });
    segs.push({ text: node.target, tone: 'accent' });
  }
  return segs;
}

export function isDriveNodePath(root: VfsDirectory, absPath: string): boolean {
  const parts = absPath.split('/').filter(Boolean);
  let cur: VfsNode = root;
  if (cur.isDrive) return true;
  for (const part of parts) {
    if (cur.type !== 'dir') break;
    const next: VfsNode | undefined = cur.children[part];
    if (!next) break;
    if (next.isDrive) return true;
    cur = next;
  }
  return false;
}

export function writeFileAtPath(
  machine: HostMachine,
  absPath: string,
  content: string,
  owner: string,
  group: string,
  append = false,
  mode = '0644'
): string | null {
  if (absPath === '/dev/null') return null;
  if (isDriveNodePath(machine.root, absPath)) {
    return `cannot modify '${absPath}': Read-only file system (Google Drive mounted read-only)`;
  }
  const parentInfo = resolveParentDir(machine.root, absPath);
  if (!parentInfo) return `cannot create '${absPath}': No such file or directory`;
  const { parent, name } = parentInfo;
  if (parent.isDrive) {
    return `cannot modify '${absPath}': Read-only file system (Google Drive mounted read-only)`;
  }
  if (!name || name === '/') return `cannot overwrite root directory`;

  const existing = parent.children[name];
  if (existing && existing.type === 'dir') {
    return `cannot overwrite directory '${absPath}' with non-directory`;
  }

  const nextContent = append && existing?.type === 'file' ? existing.content + content : content;
  const fileNode: VfsFile = {
    type: 'file',
    name,
    content: nextContent,
    mode: existing?.mode ?? mode,
    owner: existing?.owner ?? owner,
    group: existing?.group ?? group,
    mtime: getCurrentTimestamp(),
  };
  parent.children[name] = fileNode;
  return null;
}

export function buildTreeLines(
  node: VfsNode,
  prefix = '',
  isLast = true,
  isRoot = true
): TextSegment[][] {
  const lines: TextSegment[][] = [];
  if (isRoot) {
    lines.push([{ text: node.name || '.', tone: 'dir', bold: true }]);
  }
  if (node.type !== 'dir') return lines;

  const entries = Object.values(node.children).sort((a, b) => a.name.localeCompare(b.name));
  entries.forEach((child, idx) => {
    const last = idx === entries.length - 1;
    const connector = last ? '└── ' : '├── ';
    const childPrefix = isRoot ? '' : prefix + (isLast ? '    ' : '│   ');
    const tone =
      child.type === 'dir'
        ? 'dir'
        : child.type === 'symlink'
        ? 'symlink'
        : isExecutable(child)
        ? 'exec'
        : child.name.startsWith('.')
        ? 'hidden'
        : 'default';

    const segs: TextSegment[] = [
      { text: childPrefix + connector, tone: 'muted' },
      { text: child.name, tone, bold: child.type === 'dir' },
    ];
    if (child.type === 'symlink') {
      segs.push({ text: ' -> ' + child.target, tone: 'muted' });
    }
    lines.push(segs);

    if (child.type === 'dir') {
      lines.push(...buildTreeLines(child, childPrefix, last, false));
    }
  });
  return lines;
}

export function cloneMachineMap(machines: Record<string, HostMachine>): Record<string, HostMachine> {
  return JSON.parse(JSON.stringify(machines)) as Record<string, HostMachine>;
}
