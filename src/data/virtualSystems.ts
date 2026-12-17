import { HostMachine, VfsDirectory, VfsFile, VfsNode, VfsSymlink } from '../types/terminal';
import { createSeededGitRepos } from '../engine/git';

function file(
  name: string,
  content: string,
  mode = '0644',
  owner = 'guest',
  group = 'staff',
  mtime = 'Dec 16 11:20',
  isBinary = false
): VfsFile {
  return { type: 'file', name, content, mode, owner, group, mtime, isBinary };
}

function dir(
  name: string,
  childrenList: VfsNode[],
  mode = '0755',
  owner = 'guest',
  group = 'staff',
  mtime = 'Dec 16 12:45'
): VfsDirectory {
  const children: Record<string, VfsNode> = {};
  for (const child of childrenList) {
    children[child.name] = child;
  }
  return { type: 'dir', name, mode, owner, group, mtime, children };
}

function link(
  name: string,
  target: string,
  owner = 'guest',
  group = 'staff',
  mtime = 'Dec 16 09:15'
): VfsSymlink {
  return { type: 'symlink', name, target, mode: '0777', owner, group, mtime };
}

export function formatXxdDump(raw: string): string {
  const lines: string[] = [];
  for (let offset = 0; offset < raw.length; offset += 16) {
    const chunk = raw.slice(offset, offset + 16);
    const hexPairs: string[] = [];
    for (let i = 0; i < 16; i += 2) {
      const b1 = i < chunk.length ? chunk.charCodeAt(i).toString(16).padStart(2, '0') : '  ';
      const b2 = i + 1 < chunk.length ? chunk.charCodeAt(i + 1).toString(16).padStart(2, '0') : '  ';
      hexPairs.push(b1 + b2);
    }
    const ascii = [...chunk]
      .map((ch) => {
        const c = ch.charCodeAt(0);
        return c >= 32 && c <= 126 ? ch : '.';
      })
      .join('');
    lines.push(`${offset.toString(16).padStart(8, '0')}: ${hexPairs.join(' ')}  ${ascii}`);
  }
  return lines.join('\n') + '\n';
}

const LOCAL_PUBLIC_KEY =
  'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIKm9vX8qR2pL7tN4wB6yC1zD5eF0gH3jI9sA guest@workstation';

const LOCAL_PRIVATE_KEY = `-----BEGIN OPENSSH PRIVATE KEY-----
b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW
QyNTUxOQAAACBpm9vX8qR2pL7tN4wB6yC1zD5eF0gH3jI9sA====
-----END OPENSSH PRIVATE KEY-----`;

export const BANDIT14_PRIVATE_KEY = `-----BEGIN RSA PRIVATE KEY-----
MIIEowIBAAKCAQEAz9Bandit14LocalPrivateKeyDemoRelayOS8x2k9pQ7rT4vN
6wB1yC3zD5eF0gH8jI2sA9mK4pQ7rT2vN8wB3yC6zD1eF5gH0jI4sA==
-----END RSA PRIVATE KEY-----`;

export const BANDIT14_PUBLIC_KEY =
  'ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQDNfBandit14Key9x2k9pQ bandit13@bandit';

export const BANDIT17_PRIVATE_KEY = `-----BEGIN RSA PRIVATE KEY-----
MIIEowIBAAKCAQEAz9Bandit17PrivateKeyFromPort31790RelayOS7k2m4pQ9
8wB1yC3zD5eF0gH8jI2sA9mK4pQ7rT2vN8wB3yC6zD1eF5gH0jI4sB==
-----END RSA PRIVATE KEY-----`;

export const BANDIT17_PUBLIC_KEY =
  'ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQDNfBandit17Key31790 bandit16@bandit';

function padToSize(text: string, targetBytes: number): string {
  if (text.length >= targetBytes) return text.slice(0, targetBytes);
  return text + ' '.repeat(targetBytes - text.length - 1) + '\n';
}

export function rot13Text(text: string): string {
  return text.replace(/[A-Za-z]/g, (c) => {
    const base = c <= 'Z' ? 65 : 97;
    return String.fromCharCode(((c.charCodeAt(0) - base + 13) % 26) + base);
  });
}

export function encodeGzipLayer(raw: string): string {
  let out = '\x1f\x8b\x08\x00';
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i) & 0xff;
    const mask = (0x5a + ((i * 31) % 256)) & 0xff;
    out += String.fromCharCode(code ^ mask);
  }
  return out;
}

export function decodeGzipLayer(encoded: string): string {
  const body = encoded.slice(4);
  let out = '';
  for (let i = 0; i < body.length; i++) {
    const code = body.charCodeAt(i) & 0xff;
    const mask = (0x5a + ((i * 31) % 256)) & 0xff;
    out += String.fromCharCode(code ^ mask);
  }
  return out;
}

export function encodeBzipLayer(raw: string): string {
  let out = 'BZh9';
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i) & 0xff;
    const mask = (0xa5 + ((i * 17) % 256)) & 0xff;
    out += String.fromCharCode(code ^ mask);
  }
  return out;
}

export function decodeBzipLayer(encoded: string): string {
  const body = encoded.slice(4);
  let out = '';
  for (let i = 0; i < body.length; i++) {
    const code = body.charCodeAt(i) & 0xff;
    const mask = (0xa5 + ((i * 17) % 256)) & 0xff;
    out += String.fromCharCode(code ^ mask);
  }
  return out;
}

function deterministicToken(seed: number, length = 32): string {
  const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  let state = (seed >>> 0) || 1;
  let out = '';
  for (let i = 0; i < length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    out += alphabet[state % alphabet.length];
  }
  return out;
}

function binaryNoise(seed: number, length: number): string {
  let state = (seed >>> 0) || 1;
  let out = '';
  for (let i = 0; i < length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const b = (state >>> 24) & 0xff;
    // Keep outside plain ASCII letter/digit range cleanly so `strings` doesn't hit false words
    const nonPrintable = b < 32 ? b : 0x80 + (b % 127);
    out += String.fromCharCode(nonPrintable);
  }
  return out;
}

export function sanitizeUnixName(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9._-]/g, '')
    .replace(/^[-.]+|[-.]+$/g, '');
  return cleaned || fallback;
}

export function provisionLocalAccount(
  localMachine: HostMachine,
  rawUsername: string,
  rawHostname: string
): { username: string; hostname: string } {
  const username = sanitizeUnixName(rawUsername, 'user');
  const hostname = sanitizeUnixName(rawHostname, 'computer');
  const homePath = username === 'root' ? '/root' : `/home/${username}`;
  const group = username === 'root' ? 'root' : 'staff';
  const pubKey = `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIKm9vX8qR2pL7tN4wB6yC1zD5eF0gH3jI9sA ${username}@${hostname}`;

  localMachine.hostname = hostname;
  localMachine.defaultUser = username;

  if (!localMachine.users[username]) {
    localMachine.users[username] = {
      username,
      password: username,
      home: homePath,
      group,
      authorizedKeys: [pubKey],
    };
  }

  // Ensure /home exists if non-root
  if (username !== 'root') {
    if (!localMachine.root.children.home || localMachine.root.children.home.type !== 'dir') {
      localMachine.root.children.home = dir('home', [], '0755', 'root', 'wheel');
    }
    const homeParent = localMachine.root.children.home as VfsDirectory;
    if (!homeParent.children[username] || homeParent.children[username].type !== 'dir') {
      homeParent.children[username] = dir(
        username,
        [
          dir(
            '.ssh',
            [
              file('id_ed25519', LOCAL_PRIVATE_KEY, '0600', username, group, 'Dec 10 08:12'),
              file('id_ed25519.pub', pubKey + '\n', '0644', username, group, 'Dec 10 08:12'),
              file(
                'config',
                `Host bandit\n  HostName bandit.labs.overthewire.org\n  User bandit0\n  Port 2220\n\nHost atlas\n  HostName atlas-node\n  User ops\n  Port 22\n  IdentityFile ~/.ssh/id_ed25519\n`,
                '0600',
                username,
                group,
                'Dec 14 16:40'
              ),
              file(
                'known_hosts',
                '# Populated automatically after verifying remote SSH host fingerprints\n',
                '0644',
                username,
                group,
                'Dec 15 09:00'
              ),
            ],
            '0700',
            username,
            group,
            'Dec 14 16:40'
          ),
          file(
            '.zshrc',
            `# ~/.zshrc — zsh 5.9 interactive configuration\nexport SHELL="/bin/zsh"\nexport PATH="/usr/local/bin:/usr/bin:/bin"\nexport EDITOR="vim"\nsetopt AUTO_CD\nalias ll="ls -al"\nalias la="ls -A"\nalias l="ls -lh"\nalias ..="cd .."\nalias ...="cd ../.."\n`,
            '0644',
            username,
            group
          ),
          file('.zsh_history', '', '0600', username, group),
          file(
            '.bashrc',
            `export PATH="/usr/local/bin:/usr/bin:/bin"\nexport EDITOR="vim"\nalias ll="ls -al"\nalias ls-al="ls -al"\n`,
            '0644',
            username,
            group
          ),
          file(
            'readme.txt',
            `Welcome to Terminal, ${username}!\n\nConnect to Bandit: ssh bandit0@bandit.labs.overthewire.org -p 2220 (password: bandit0)\n`,
            '0644',
            username,
            group
          ),
          dir(
            'projects',
            [file('deploy.sh', '#!/bin/sh\necho "Ready"\n', '0755', username, group)],
            '0755',
            username,
            group
          ),
          {
            type: 'dir',
            name: 'drive',
            mode: '0755',
            owner: username,
            group,
            mtime: 'Dec 16 12:45',
            isDrive: true,
            children: {},
          },
        ],
        '0755',
        username,
        group
      );
    } else {
      const userHomeDir = homeParent.children[username] as VfsDirectory;
      if (!userHomeDir.children.drive) {
        userHomeDir.children.drive = {
          type: 'dir',
          name: 'drive',
          mode: '0755',
          owner: username,
          group,
          mtime: 'Dec 16 12:45',
          isDrive: true,
          children: {},
        };
      }
    }
  }

  // Update /etc/hostname, /etc/hosts, and /etc/passwd
  const etcNode = localMachine.root.children.etc;
  if (etcNode && etcNode.type === 'dir') {
    etcNode.children.hostname = file('hostname', `${hostname}\n`, '0644', 'root', 'wheel');
    etcNode.children.hosts = file(
      'hosts',
      `127.0.0.1 localhost ${hostname}\n185.206.144.84 bandit.labs.overthewire.org bandit\n`,
      '0644',
      'root',
      'wheel'
    );
    const passwdNode = etcNode.children.passwd;
    const existingPasswd =
      passwdNode && passwdNode.type === 'file'
        ? passwdNode.content
        : 'root:x:0:0:root:/root:/bin/zsh\n';
    if (!existingPasswd.split('\n').some((ln) => ln.startsWith(`${username}:`))) {
      etcNode.children.passwd = file(
        'passwd',
        `${existingPasswd.trimEnd()}\n${username}:x:1001:1000:${username}:${homePath}:/bin/zsh\n`,
        '0644',
        'root',
        'wheel'
      );
    }
  }

  return { username, hostname };
}

export function createInitialMachines(): Record<string, HostMachine> {
  const banditPasswords: Record<string, string> = {
    bandit0: 'bandit0',
    bandit1: 'NH2SXQwcBdpmTEzi3bvBHMM9H66vVXjL',
    bandit2: 'rRGizSaX8Mk1RTb1CNQoXTcYZWU6lgzi',
    bandit3: 'aBZ0W5EmUfAf7kHTQeOwd8bauFJ2lAiG',
    bandit4: '2EW7BBsr6aMMoJ2HjW067dm8EgX26xNe',
    bandit5: 'lrIWWI6bB37kxfiCQZqUdOIYfr6eEeqR',
    bandit6: 'P4L4vucdmLnm8I7Vl7jG1ApGSfjYKqJU',
    bandit7: 'z7WtoNQU2XfjmMtWA8u5rN4vzqu4v99S',
    bandit8: 'TESKZC0XvTetK0S9xNwm25STk5iWrBvP',
    bandit9: 'UsvVyFSfZZWbi6wgC7dAFyFuR6jQQUhR',
    bandit10: 'FGUW5ilLVJrxX9kMYMmlN4MgbpfMiqey',
    bandit11: 'dtR173fZKb0cYZYGz0Y5trR7mwWBuJoS',
    bandit12: '7k16JArUVv5LxVuJfsSVdbbtaHGlw9D4',
    bandit13: 'FO5dwFsc0cbaIiH0h8J2eUks2vdTDwAn',
    bandit14: 'MU4VWeTyJk8ROof1qqmcBPaLh7lDCPvS',
    bandit15: '8xCjnmgoKbGLhHFAZlGE5Tmu4M2tKJQo',
    bandit16: 'kSkvUpMQ7lBYyCM4GBPvCvT1BfWRy0Dx',
    bandit17: 'EReVavePLFHt1P70d00L3z7eA2o9y8K2',
    bandit18: 'x2gLTTjFwMOhQ8oWNbMN362QKxfRqGlO',
    bandit19: 'cGWpMaKXVwDUNgPAVJbWYuGHVn9zl3j8',
    bandit20: '0qXahG8ZjOVMN9Ghs7iOWsCfZyXOUbYO',
    bandit21: 'EeoULMCra2q0dSkYj561DX7s1CpBuOBt',
    bandit22: 'tRae0UfB9v0UzbCdn9cY0gQnds9GF58Q',
    bandit23: '0Zf114AaMVn5L5W9X7n9K2cR4vB6yM8p',
    bandit24: 'gb8KRRCsshuZXI0tUuR6ypOFjiZbf3G8',
    bandit25: 'uNG9O58gUE7snukf3bvZ0rxhtnjzSGzG',
    bandit26: 's0773XXkk0MXfdqOfPRVr9L3jJBUOgCZ',
    bandit27: 'upsNCc7vzaRDx6oZC6GiR6ERwe1MowGB',
    bandit28: 'Yz9X4mK2pQ8rT5vN1wB6yC3aD7eF0gH',
    bandit29: 'bR4nCh_T4g_V3r1f13d_9921',
    bandit30: 'push_hook_token_88421',
    bandit31: 'fb5S2xb7bRyFmAv0Q9N0rL7V4v7Q2x9Z',
    bandit32: '3O9RfhbhHZHM22b98f70022988d010a2',
    bandit33: 'tQ22988d010a23O9RfhbhHZHM22b98f7',
    'bandit27-git': 'upsNCc7vzaRDx6oZC6GiR6ERwe1MowGB',
    'bandit28-git': 'Yz9X4mK2pQ8rT5vN1wB6yC3aD7eF0gH',
    'bandit29-git': 'bR4nCh_T4g_V3r1f13d_9921',
    'bandit30-git': 'push_hook_token_88421',
    'bandit31-git': 'fb5S2xb7bRyFmAv0Q9N0rL7V4v7Q2x9Z',
  };

  const seededRepos = createSeededGitRepos(banditPasswords);

  // Build multi-layer virtual archive for Bandit 12:
  // gzip -> bzip2 -> gzip -> tar(data5.bin) -> tar(data6.bin) -> bzip2 -> gzip -> plaintext
  const plainBandit12 = `The password is ${banditPasswords.bandit13}\n`;
  const innerGzip = encodeGzipLayer(plainBandit12);
  const innerBzip = encodeBzipLayer(innerGzip);
  const innerTar = `ustar|data6.bin|${innerBzip}`;
  const outerTar = `ustar|data5.bin|${innerTar}`;
  const midGzip = encodeGzipLayer(outerTar);
  const midBzip = encodeBzipLayer(midGzip);
  const topGzip = encodeGzipLayer(midBzip);
  const bandit12Hexdump = formatXxdDump(topGzip);

  const localMachine: HostMachine = {
    id: 'local',
    hostname: 'workstation',
    ip: '127.0.0.1',
    port: 22,
    role: 'Local Browser Shell',
    osName: 'RelayOS 2.4 (Zero-Linux Runtime)',
    arch: 'wasm64',
    fingerprint: 'SHA256:localWorkstationKey001',
    defaultUser: 'guest',
    motd: [
      'RelayOS 2.4 standalone shell environment (no Linux kernel required).',
      'Try "ssh bandit0@bandit.labs.overthewire.org -p 2220" (password: bandit0).',
    ],
    users: {
      guest: {
        username: 'guest',
        password: 'guest',
        home: '/home/guest',
        group: 'staff',
        authorizedKeys: [LOCAL_PUBLIC_KEY],
      },
    },
    root: dir(
      '/',
      [
        dir(
          'home',
          [
            dir(
              'guest',
              [
                dir(
                  '.ssh',
                  [
                    file('id_ed25519', LOCAL_PRIVATE_KEY, '0600', 'guest', 'staff', 'Dec 10 08:12'),
                    file('id_ed25519.pub', LOCAL_PUBLIC_KEY + '\n', '0644', 'guest', 'staff', 'Dec 10 08:12'),
                    file(
                      'config',
                      `Host bandit
  HostName bandit.labs.overthewire.org
  User bandit0
  Port 2220

Host atlas
  HostName atlas-node
  User ops
  Port 22
  IdentityFile ~/.ssh/id_ed25519
`,
                      '0600',
                      'guest',
                      'staff',
                      'Dec 14 16:40'
                    ),
                    file(
                      'known_hosts',
                      '# Populated automatically after verifying remote SSH host fingerprints\n',
                      '0644',
                      'guest',
                      'staff',
                      'Dec 15 09:00'
                    ),
                  ],
                  '0700',
                  'guest',
                  'staff',
                  'Dec 14 16:40'
                ),
                file(
                  '.zshrc',
                  `# ~/.zshrc — zsh 5.9 interactive configuration\nexport SHELL="/bin/zsh"\nexport PATH="/usr/local/bin:/usr/bin:/bin"\nexport EDITOR="vim"\nsetopt AUTO_CD\nalias ll="ls -al"\nalias la="ls -A"\nalias l="ls -lh"\nalias ..="cd .."\nalias ...="cd ../.."\n`,
                  '0644',
                  'guest',
                  'staff'
                ),
                file(
                  '.zsh_history',
                  '',
                  '0600',
                  'guest',
                  'staff'
                ),
                file(
                  '.bashrc',
                  `export PATH="/usr/local/bin:/usr/bin:/bin"\nexport EDITOR="vim"\nalias ll="ls -al"\nalias ls-al="ls -al"\n`,
                  '0644',
                  'guest',
                  'staff'
                ),
                file(
                  'readme.txt',
                  `Welcome to Terminal!\n\nConnect to Bandit: ssh bandit0@bandit.labs.overthewire.org -p 2220 (password: bandit0)\n`,
                  '0644',
                  'guest',
                  'staff'
                ),
                dir(
                  'projects',
                  [
                    file('deploy.sh', '#!/bin/sh\necho "Ready"\n', '0755', 'guest', 'staff'),
                    dir(
                      'demo-repo',
                      [
                        dir('.git', [file('repo.json', JSON.stringify(seededRepos['bandit27-git'], null, 2), '0644', 'guest', 'staff')]),
                        file('README', 'Local Git demo repository.\n', '0644', 'guest', 'staff'),
                      ],
                      '0755',
                      'guest',
                      'staff'
                    ),
                  ],
                  '0755',
                  'guest',
                  'staff'
                ),
              ],
              '0755',
              'guest',
              'staff'
            ),
          ],
          '0755',
          'root',
          'wheel'
        ),
        dir(
          'etc',
          [
            file('hosts', '127.0.0.1 localhost workstation\n185.206.144.84 bandit.labs.overthewire.org bandit\n', '0644', 'root', 'wheel'),
            file('hostname', 'workstation\n', '0644', 'root', 'wheel'),
            file('passwd', 'root:x:0:0:root:/root:/bin/zsh\nguest:x:1000:1000:guest:/home/guest:/bin/zsh\n', '0644', 'root', 'wheel'),
            file('shells', '/bin/sh\n/bin/bash\n/bin/zsh\n/usr/bin/zsh\n', '0644', 'root', 'wheel'),
            dir('cron.d', [file('cleanup_tmp', '0 * * * * root /usr/local/bin/cleanup.sh\n', '0644', 'root', 'wheel')], '0755', 'root', 'wheel'),
          ],
          '0755',
          'root',
          'wheel'
        ),
        dir('tmp', [], '1777', 'root', 'wheel'),
        dir('var', [dir('log', [], '0755', 'root', 'wheel')], '0755', 'root', 'wheel'),
      ],
      '0755',
      'root',
      'wheel'
    ),
  };

  const banditUsers: HostMachine['users'] = {};
  for (const [uname, pwd] of Object.entries(banditPasswords)) {
    let shellBehavior: HostMachine['users'][string]['shellBehavior'] = 'normal';
    if (uname === 'bandit18') shellBehavior = 'byebye';
    if (uname === 'bandit26') shellBehavior = 'showtext';
    if (uname === 'bandit32') shellBehavior = 'uppershell';

    const authKeys: string[] = [];
    if (uname === 'bandit14' || uname === 'bandit26') authKeys.push(BANDIT14_PUBLIC_KEY);
    if (uname === 'bandit17') authKeys.push(BANDIT17_PUBLIC_KEY);

    banditUsers[uname] = {
      username: uname,
      password: pwd,
      home: `/home/${uname}`,
      group: uname,
      authorizedKeys: authKeys,
      shellBehavior,
    };
  }

  const wordRoots = [
    'aardvark', 'abacus', 'abalone', 'abandon', 'abbey', 'abdomen', 'abide', 'ability', 'ablaze', 'aboard',
    'abound', 'absence', 'absent', 'absorb', 'abstract', 'absurd', 'accent', 'accept', 'access', 'accord',
    'account', 'accuse', 'achieve', 'acorn', 'acquire', 'across', 'acting', 'action', 'active', 'actor',
    'actual', 'acuity', 'adapt', 'addict', 'address', 'adhere', 'adjust', 'admire', 'admit', 'adobe',
    'adopt', 'adorn', 'adult', 'advance', 'advent', 'adverse', 'advice', 'advise', 'aerial', 'affair',
    'affect', 'affirm', 'afford', 'afield', 'afloat', 'afraid', 'afresh', 'after', 'again', 'against',
    'agency', 'agenda', 'agent', 'agile', 'aging', 'agony', 'agree', 'ahead', 'ailment', 'aimless',
    'airbag', 'aircraft', 'airflow', 'airline', 'airmail', 'airport', 'airtight', 'alarm', 'album', 'alchemist',
    'alcohol', 'alcove', 'alert', 'algebra', 'alias', 'alibi', 'alien', 'align', 'alike', 'alive',
    'allay', 'allege', 'alley', 'allied', 'allot', 'allow', 'alloy', 'allude', 'allure', 'almond',
    'almost', 'alone', 'along', 'aloof', 'aloud', 'alpha', 'alpine', 'already', 'also', 'altar',
    'alter', 'although', 'alto', 'always', 'amass', 'amateur', 'amaze', 'amber', 'ambient', 'ambit',
    'amble', 'ambush', 'amend', 'amethyst', 'amid', 'amino', 'amiss', 'amity', 'ammo', 'among',
    'amount', 'ampere', 'ample', 'amplify', 'amuse', 'analog', 'anchor', 'ancient', 'anecdote', 'angel',
    'anger', 'angle', 'angora', 'angry', 'animal', 'animate', 'ankle', 'annex', 'annual', 'annul',
    'anode', 'anoint', 'answer', 'anthem', 'anther', 'antic', 'antler', 'anvil', 'anybody', 'anyhow',
    'anyone', 'anyway', 'aorta', 'apart', 'apathy', 'apex', 'aphid', 'apiece', 'aplomb', 'apology',
    'apostle', 'appall', 'apparel', 'appeal', 'appear', 'append', 'apple', 'apply', 'appoint', 'apprise',
    'approve', 'apricot', 'april', 'apron', 'aptitude', 'aqua', 'aquatic', 'arable', 'arbiter', 'arbor',
    'arcade', 'arcane', 'arch', 'archaic', 'archer', 'archive', 'archway', 'arctic', 'ardent', 'ardor',
  ];

  const bandit7Entries: string[] = [];
  for (let i = 0; i < 1200; i++) {
    if (i === 734) {
      bandit7Entries.push(`millionth\t${banditPasswords.bandit8}`);
    } else {
      const w = `${wordRoots[i % wordRoots.length]}${i >= wordRoots.length ? Math.floor(i / wordRoots.length) : ''}`;
      bandit7Entries.push(`${w}\t${deterministicToken(10000 + i * 37)}`);
    }
  }
  const bandit7Lines = bandit7Entries.join('\n') + '\n';

  const bandit8Entries: string[] = [];
  for (let i = 0; i < 100; i++) {
    const tok = deterministicToken(20000 + i * 53);
    for (let rep = 0; rep < 10; rep++) {
      bandit8Entries.push(tok);
    }
  }
  bandit8Entries.push(banditPasswords.bandit9);
  // Deterministic Fisher-Yates shuffle
  let shuffleSeed = 918273645;
  for (let i = bandit8Entries.length - 1; i > 0; i--) {
    shuffleSeed = (Math.imul(shuffleSeed, 1664525) + 1013904223) >>> 0;
    const j = shuffleSeed % (i + 1);
    const tmp = bandit8Entries[i];
    bandit8Entries[i] = bandit8Entries[j];
    bandit8Entries[j] = tmp;
  }
  const bandit8Lines = bandit8Entries.join('\n') + '\n';

  // Bandit 9: ~16KB binary blob with 150+ scattered decoy strings and === password buried deep inside
  const bandit9Chunks: string[] = [];
  for (let i = 0; i < 240; i++) {
    bandit9Chunks.push(binaryNoise(30000 + i * 19, 44));
    if (i === 168) {
      bandit9Chunks.push(`========== ${banditPasswords.bandit10}`);
    } else if (i % 5 === 0) {
      bandit9Chunks.push(`== ${deterministicToken(40000 + i, 32)}`);
    } else if (i % 3 === 0) {
      bandit9Chunks.push(`= ${deterministicToken(41000 + i, 24)}`);
    } else {
      bandit9Chunks.push(deterministicToken(42000 + i, 12));
    }
    if (i % 12 === 0) {
      bandit9Chunks.push('\n');
    }
  }
  bandit9Chunks.push(binaryNoise(39999, 128));
  const bandit9Binary = bandit9Chunks.join('');

  // Bandit 17: 100-line password lists with only 1 modified line
  const bandit17OldArr: string[] = [];
  const bandit17NewArr: string[] = [];
  for (let i = 0; i < 100; i++) {
    const oldVal = deterministicToken(50000 + i * 71);
    bandit17OldArr.push(oldVal);
    bandit17NewArr.push(i === 63 ? banditPasswords.bandit18 : oldVal);
  }
  const bandit17Old = bandit17OldArr.join('\n') + '\n';
  const bandit17New = bandit17NewArr.join('\n') + '\n';

  const banditPassFiles: VfsNode[] = Object.entries(banditPasswords)
    .filter(([k]) => /^bandit\d+$/.test(k))
    .map(([uname, pwd]) => file(uname, `${pwd}\n`, '0400', uname, uname));

  const banditHost: HostMachine = {
    id: 'bandit.labs.overthewire.org',
    hostname: 'bandit.labs.overthewire.org',
    ip: '185.206.144.84',
    port: 2220,
    role: 'OverTheWire Bandit Lab (Hardened v2)',
    osName: 'RelayOS Bandit Arena (Levels 0-33)',
    arch: 'x86_64-sim',
    fingerprint: 'SHA256:BanditOverTheWireED25519Key9901',
    defaultUser: 'bandit0',
    ncListeners: {},
    motd: [
      '                         _                     _ _ _',
      '                        | |__   __ _ _ __   __| (_) |_',
      "                        | '_ \\ / _` | '_ \\ / _` | | __|",
      '                        | |_) | (_| | | | | (_| | | |_',
      '                        |_.__/ \\__,_|_| |_|\\__,_|_|\\__|',
      '',
      'Welcome to OverTheWire Bandit (Full Levels 0 through 33).',
    ],
    users: banditUsers,
    root: dir(
      '/',
      [
        dir(
          'home',
          [
            dir('bandit0', [file('readme', `Congratulations! The password for bandit1 is: ${banditPasswords.bandit1}\n`, '0640', 'bandit0', 'bandit0')], '0750', 'bandit0', 'bandit0'),
            dir('bandit1', [file('-', `${banditPasswords.bandit2}\n`, '0640', 'bandit1', 'bandit1')], '0750', 'bandit1', 'bandit1'),
            dir('bandit2', [file('--spaces in this filename--', `${banditPasswords.bandit3}\n`, '0640', 'bandit2', 'bandit2')], '0750', 'bandit2', 'bandit2'),
            dir('bandit3', [dir('inhere', [file('...Hiding-From-You', `${banditPasswords.bandit4}\n`, '0640', 'bandit3', 'bandit3')], '0750', 'bandit3', 'bandit3')], '0750', 'bandit3', 'bandit3'),
            dir(
              'bandit4',
              [
                dir(
                  'inhere',
                  Array.from({ length: 10 }, (_, idx) => {
                    const fname = `-file0${idx}`;
                    if (idx === 7) {
                      return file(fname, `${banditPasswords.bandit5}\n`, '0640', 'bandit4', 'bandit4');
                    }
                    return file(
                      fname,
                      binaryNoise(7000 + idx * 97, 33),
                      '0640',
                      'bandit4',
                      'bandit4',
                      'Dec 16 11:00',
                      true
                    );
                  }),
                  '0750',
                  'bandit4',
                  'bandit4'
                ),
              ],
              '0750',
              'bandit4',
              'bandit4'
            ),
            dir(
              'bandit5',
              [
                dir(
                  'inhere',
                  Array.from({ length: 20 }, (_, dIdx) => {
                    const dName = `maybehere${String(dIdx).padStart(2, '0')}`;
                    const children: VfsNode[] = [
                      file('.file1', binaryNoise(8100 + dIdx, 1033), '0640', 'bandit5', 'bandit5', 'Dec 16 11:00', true),
                      file('spaces file1', padToSize(deterministicToken(8200 + dIdx, 40), 512), '0640', 'bandit5', 'bandit5'),
                      file(
                        '.file2',
                        dIdx === 7
                          ? padToSize(banditPasswords.bandit6, 1033)
                          : padToSize(deterministicToken(8300 + dIdx, 32), dIdx % 2 === 0 ? 1033 : 890),
                        dIdx === 7 ? '0640' : dIdx % 2 === 0 ? '0750' : '0640',
                        'bandit5',
                        'bandit5'
                      ),
                      file('.file3', padToSize(deterministicToken(8400 + dIdx, 32), 2048), '0640', 'bandit5', 'bandit5'),
                    ];
                    return dir(dName, children, '0750', 'bandit5', 'bandit5');
                  }),
                  '0750',
                  'bandit5',
                  'bandit5'
                ),
              ],
              '0750',
              'bandit5',
              'bandit5'
            ),
            dir('bandit6', [], '0750', 'bandit6', 'bandit6'),
            dir('bandit7', [file('data.txt', bandit7Lines, '0640', 'bandit7', 'bandit7')], '0750', 'bandit7', 'bandit7'),
            dir('bandit8', [file('data.txt', bandit8Lines, '0640', 'bandit8', 'bandit8')], '0750', 'bandit8', 'bandit8'),
            dir('bandit9', [file('data.txt', bandit9Binary, '0640', 'bandit9', 'bandit9', 'Dec 16 11:00', true)], '0750', 'bandit9', 'bandit9'),
            dir('bandit10', [file('data.txt', 'VGhlIHBhc3N3b3JkIGlzIGR0UjE3M2ZaS2IwY1laWUd6MFk1dHJSN213V0J1Sm9TCg==\n', '0640', 'bandit10', 'bandit10')], '0750', 'bandit10', 'bandit10'),
            dir('bandit11', [file('data.txt', rot13Text(`The password is ${banditPasswords.bandit12}\n`), '0640', 'bandit11', 'bandit11')], '0750', 'bandit11', 'bandit11'),
            dir('bandit12', [file('data.txt', bandit12Hexdump, '0640', 'bandit12', 'bandit12')], '0750', 'bandit12', 'bandit12'),
            dir('bandit13', [file('sshkey.private', BANDIT14_PRIVATE_KEY, '0600', 'bandit13', 'bandit13')], '0750', 'bandit13', 'bandit13'),
            dir('bandit14', [dir('.ssh', [file('authorized_keys', BANDIT14_PUBLIC_KEY + '\n', '0600', 'bandit14', 'bandit14')], '0700', 'bandit14', 'bandit14')], '0750', 'bandit14', 'bandit14'),
            dir('bandit15', [], '0750', 'bandit15', 'bandit15'),
            dir('bandit16', [], '0750', 'bandit16', 'bandit16'),
            dir('bandit17', [dir('.ssh', [file('authorized_keys', BANDIT17_PUBLIC_KEY + '\n', '0600', 'bandit17', 'bandit17')], '0700', 'bandit17', 'bandit17'), file('passwords.old', bandit17Old, '0640', 'bandit17', 'bandit17'), file('passwords.new', bandit17New, '0640', 'bandit17', 'bandit17')], '0750', 'bandit17', 'bandit17'),
            dir('bandit18', [file('readme', `${banditPasswords.bandit19}\n`, '0640', 'bandit18', 'bandit18')], '0750', 'bandit18', 'bandit18'),
            dir('bandit19', [file('bandit20-do', '[ELF setuid binary running commands as bandit20]', '4750', 'bandit20', 'bandit19', 'Dec 16 10:00', true)], '0750', 'bandit19', 'bandit19'),
            dir('bandit20', [file('suconnect', '[ELF setuid binary connecting to localhost:<port> as bandit21]', '4750', 'bandit21', 'bandit20', 'Dec 16 10:00', true)], '0750', 'bandit20', 'bandit20'),
            dir('bandit21', [], '0750', 'bandit21', 'bandit21'),
            dir('bandit22', [], '0750', 'bandit22', 'bandit22'),
            dir('bandit23', [], '0750', 'bandit23', 'bandit23'),
            dir('bandit24', [], '0750', 'bandit24', 'bandit24'),
            dir('bandit25', [file('bandit26.sshkey', BANDIT14_PRIVATE_KEY, '0600', 'bandit25', 'bandit25')], '0750', 'bandit25', 'bandit25'),
            dir('bandit26', [file('text.txt', '  _                     _ _ _   ____   __\n | |__   __ _ _ __   __| (_) |_|___ \\ / /_\n | \'_ \\ / _` | \'_ \\ / _` | | __| __) | \'_ \\\n | |_) | (_| | | | | (_| | | |_ / __/| (_) |\n |_.__/ \\__,_|_| |_|\\__,_|_|\\__|_____|\\___/\n', '0640', 'bandit26', 'bandit26'), file('bandit27-do', '[ELF setuid binary running commands as bandit27]', '4750', 'bandit27', 'bandit26', 'Dec 16 10:00', true)], '0750', 'bandit26', 'bandit26'),
            dir('bandit27', [file('readme', 'Repo: ssh://bandit27-git@localhost:2220/home/bandit27-git/repo\n', '0640', 'bandit27', 'bandit27')], '0750', 'bandit27', 'bandit27'),
            dir('bandit28', [file('readme', 'Repo: ssh://bandit28-git@localhost:2220/home/bandit28-git/repo\n', '0640', 'bandit28', 'bandit28')], '0750', 'bandit28', 'bandit28'),
            dir('bandit29', [file('readme', 'Repo: ssh://bandit29-git@localhost:2220/home/bandit29-git/repo\n', '0640', 'bandit29', 'bandit29')], '0750', 'bandit29', 'bandit29'),
            dir('bandit30', [file('readme', 'Repo: ssh://bandit30-git@localhost:2220/home/bandit30-git/repo\n', '0640', 'bandit30', 'bandit30')], '0750', 'bandit30', 'bandit30'),
            dir('bandit31', [file('readme', 'Repo: ssh://bandit31-git@localhost:2220/home/bandit31-git/repo\n', '0640', 'bandit31', 'bandit31')], '0750', 'bandit31', 'bandit31'),
            dir('bandit32', [], '0750', 'bandit32', 'bandit32'),
            dir('bandit33', [file('README.txt', 'Congratulations on solving OverTheWire Bandit Levels 0 through 33!\nYou are a true shell master.\n', '0640', 'bandit33', 'bandit33')], '0750', 'bandit33', 'bandit33'),
            ...(['bandit27-git', 'bandit28-git', 'bandit29-git', 'bandit30-git', 'bandit31-git'] as const).map((gitUser) =>
              dir(
                gitUser,
                [
                  dir(
                    'repo',
                    [dir('.git', [file('repo.json', JSON.stringify(seededRepos[gitUser], null, 2), '0644', gitUser, gitUser)])],
                    '0755',
                    gitUser,
                    gitUser
                  ),
                ],
                '0755',
                gitUser,
                gitUser
              )
            ),
          ],
          '0755',
          'root',
          'wheel'
        ),
        dir(
          'etc',
          [
            dir(
              'cron.d',
              [
                file('cronjob_bandit22', '* * * * * bandit22 /usr/bin/cronjob_bandit22.sh &> /dev/null\n', '0644', 'root', 'root'),
                file('cronjob_bandit23', '* * * * * bandit23 /usr/bin/cronjob_bandit23.sh &> /dev/null\n', '0644', 'root', 'root'),
                file('cronjob_bandit24', '* * * * * bandit24 /usr/bin/cronjob_bandit24.sh &> /dev/null\n', '0644', 'root', 'root'),
              ],
              '0755',
              'root',
              'root'
            ),
            dir('bandit_pass', banditPassFiles, '0755', 'root', 'root'),
          ],
          '0755',
          'root',
          'root'
        ),
        dir(
          'usr',
          [
            dir(
              'bin',
              [
                file(
                  'cronjob_bandit22.sh',
                  `#!/bin/bash\nchmod 644 /tmp/t7O6lds9S0RqQh9aMcz6ShpAoZKF7fgv\ncat /etc/bandit_pass/bandit22 > /tmp/t7O6lds9S0RqQh9aMcz6ShpAoZKF7fgv\n`,
                  '0755',
                  'bandit22',
                  'bandit22'
                ),
                file(
                  'cronjob_bandit23.sh',
                  `#!/bin/bash\nmyname=$(whoami)\nmytarget=$(echo I am user $myname | md5sum | cut -d ' ' -f 1)\necho "Copying passwordfile /etc/bandit_pass/$myname to /tmp/$mytarget"\ncat /etc/bandit_pass/$myname > /tmp/$mytarget\n`,
                  '0755',
                  'bandit23',
                  'bandit23'
                ),
                file(
                  'cronjob_bandit24.sh',
                  `#!/bin/bash\nmyname=$(whoami)\ncd /var/spool/$myname/foo\necho "Executing and deleting all scripts in /var/spool/$myname/foo:"\nfor i in * .*; do\n  if [ "$i" != "." -a "$i" != ".." ]; then\n    chmod 755 "$i"\n    ./"$i"\n    rm -f "$i"\n  fi\ndone\n`,
                  '0755',
                  'bandit24',
                  'bandit24'
                ),
              ],
              '0755',
              'root',
              'root'
            ),
          ],
          '0755',
          'root',
          'root'
        ),
        dir(
          'tmp',
          [
            file('t7O6lds9S0RqQh9aMcz6ShpAoZKF7fgv', `${banditPasswords.bandit22}\n`, '0644', 'bandit22', 'bandit22'),
            file('8ca319486bfbbc3663ea0fbe81326349', `${banditPasswords.bandit23}\n`, '0644', 'bandit23', 'bandit23'),
            ...Array.from({ length: 24 }, (_, idx) =>
              file(
                deterministicToken(90000 + idx * 13, 32).toLowerCase(),
                `${deterministicToken(95000 + idx * 29, 32)}\n`,
                '0640',
                'root',
                'root'
              )
            ),
          ],
          '1733',
          'root',
          'root'
        ),
        dir(
          'var',
          [
            dir(
              'spool',
              [
                dir('bandit24', [dir('foo', [], '1773', 'bandit24', 'bandit24')], '0755', 'bandit24', 'bandit24'),
              ],
              '0755',
              'root',
              'root'
            ),
            dir(
              'lib',
              [
                dir(
                  'dpkg',
                  [
                    dir(
                      'info',
                      [
                        file('bandit7.password', padToSize(banditPasswords.bandit7, 33), '0640', 'bandit7', 'bandit6'),
                        file('apt.list', padToSize('usr/bin/apt', 64), '0644', 'root', 'root'),
                        file('base-files.md5sums', padToSize('deadbeef', 33), '0644', 'root', 'root'),
                        file('dpkg.cfg', padToSize('no-debsig', 48), '0640', 'bandit7', 'bandit6'),
                      ],
                      '0755',
                      'root',
                      'root'
                    ),
                  ],
                  '0755',
                  'root',
                  'root'
                ),
              ],
              '0755',
              'root',
              'root'
            ),
          ],
          '0755',
          'root',
          'root'
        ),
      ],
      '0755',
      'root',
      'wheel'
    ),
  };

  return {
    local: localMachine,
    'bandit.labs.overthewire.org': banditHost,
  };
}
