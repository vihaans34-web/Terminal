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
        ],
        '0755',
        username,
        group
      );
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

  // Build multi-layer virtual archive for Bandit 12: gzip -> bzip2 -> tar(data8.bin)
  const tarLayer = `ustar|data8.bin|The password is ${banditPasswords.bandit13}\n`;
  const bzipLayer = `BZh9${tarLayer}`;
  const gzipLayer = `\x1f\x8b\x08\x00${bzipLayer}`;
  const bandit12Hexdump = formatXxdDump(gzipLayer);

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

  const bandit7Lines = [
    'aardvark\t92184abCD',
    'abandoned\t11042efGH',
    'beacon\t55910ijKL',
    'cipher\t88231mnOP',
    `millionth\t${banditPasswords.bandit8}`,
    'obsidian\t33419qrST',
    'zenith\t77102uvWX',
  ].join('\n') + '\n';

  const bandit8Lines = [
    'alphaLine99201',
    'alphaLine99201',
    'betaToken44102',
    'betaToken44102',
    'gammaHash77319',
    'gammaHash77319',
    banditPasswords.bandit9,
    'deltaNode11890',
    'deltaNode11890',
    'epsilonKey55012',
    'epsilonKey55012',
  ].join('\n') + '\n';

  const bandit17Old = [
    'alpha001:aaa111',
    'beta002:bbb222',
    `gamma003:oldPassWord999`,
    'delta004:ddd444',
  ].join('\n') + '\n';

  const bandit17New = [
    'alpha001:aaa111',
    'beta002:bbb222',
    `gamma003:${banditPasswords.bandit18}`,
    'delta004:ddd444',
  ].join('\n') + '\n';

  const banditPassFiles: VfsNode[] = Object.entries(banditPasswords)
    .filter(([k]) => /^bandit\d+$/.test(k))
    .map(([uname, pwd]) => file(uname, `${pwd}\n`, '0400', uname, uname));

  const banditHost: HostMachine = {
    id: 'bandit.labs.overthewire.org',
    hostname: 'bandit.labs.overthewire.org',
    ip: '185.206.144.84',
    port: 2220,
    role: 'OverTheWire Bandit Lab',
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
            dir('bandit0', [file('readme', `Congratulations! The password for bandit1 is: ${banditPasswords.bandit1}\n`, '0640', 'bandit0', 'bandit0')], '0755', 'bandit0', 'bandit0'),
            dir('bandit1', [file('-', `${banditPasswords.bandit2}\n`, '0640', 'bandit1', 'bandit1')], '0755', 'bandit1', 'bandit1'),
            dir('bandit2', [file('spaces in this filename', `${banditPasswords.bandit3}\n`, '0640', 'bandit2', 'bandit2')], '0755', 'bandit2', 'bandit2'),
            dir('bandit3', [dir('inhere', [file('.hidden', `${banditPasswords.bandit4}\n`, '0640', 'bandit3', 'bandit3')], '0755', 'bandit3', 'bandit3')], '0755', 'bandit3', 'bandit3'),
            dir(
              'bandit4',
              [
                dir(
                  'inhere',
                  [
                    file('-file00', '\x00\x9f\x12\x88binary\x00data', '0644', 'bandit4', 'bandit4', 'Dec 16 11:00', true),
                    file('-file01', '\x7f\x45\x4c\x46\x02\x01\x01', '0644', 'bandit4', 'bandit4', 'Dec 16 11:00', true),
                    file('-file02', '\xff\xd8\xff\xe0\x00\x10JFIF', '0644', 'bandit4', 'bandit4', 'Dec 16 11:00', true),
                    file('-file07', `${banditPasswords.bandit5}\n`, '0644', 'bandit4', 'bandit4'),
                    file('-file08', '\x1f\x8b\x08\x00\x00\x00\x00', '0644', 'bandit4', 'bandit4', 'Dec 16 11:00', true),
                  ],
                  '0755',
                  'bandit4',
                  'bandit4'
                ),
              ],
              '0755',
              'bandit4',
              'bandit4'
            ),
            dir(
              'bandit5',
              [
                dir(
                  'inhere',
                  [
                    dir('maybehere00', [file('.file1', padToSize('not this one', 512), '0644', 'bandit5', 'bandit5')]),
                    dir('maybehere03', [file('file2', padToSize('executable decoy', 1033), '0755', 'bandit5', 'bandit5')]),
                    dir('maybehere07', [file('.file2', padToSize(banditPasswords.bandit6, 1033), '0644', 'bandit5', 'bandit5')]),
                  ],
                  '0755',
                  'bandit5',
                  'bandit5'
                ),
              ],
              '0755',
              'bandit5',
              'bandit5'
            ),
            dir('bandit6', [file('hint.txt', 'Find the file owned by user bandit7, group bandit6, 33 bytes.\n', '0644', 'bandit6', 'bandit6')], '0755', 'bandit6', 'bandit6'),
            dir('bandit7', [file('data.txt', bandit7Lines, '0644', 'bandit7', 'bandit7')], '0755', 'bandit7', 'bandit7'),
            dir('bandit8', [file('data.txt', bandit8Lines, '0644', 'bandit8', 'bandit8')], '0755', 'bandit8', 'bandit8'),
            dir('bandit9', [file('data.txt', `\x00\xff\x01junk\x00=== ${banditPasswords.bandit10}\x00\x99\xaa\xbbmorebinary\x00=== decoy\x00`, '0644', 'bandit9', 'bandit9', 'Dec 16 11:00', true)], '0755', 'bandit9', 'bandit9'),
            dir('bandit10', [file('data.txt', 'VGhlIHBhc3N3b3JkIGlzIGR0UjE3M2ZaS2IwY1laWUd6MFk1dHJSN213V0J1Sm9TCg==\n', '0644', 'bandit10', 'bandit10')], '0755', 'bandit10', 'bandit10'),
            dir('bandit11', [file('data.txt', 'Gur cnffjbeq vf 7k16JArUVv5LxVuJfsSVdbbtaHGlw9D4\n', '0644', 'bandit11', 'bandit11')], '0755', 'bandit11', 'bandit11'),
            dir('bandit12', [file('data.txt', bandit12Hexdump, '0644', 'bandit12', 'bandit12')], '0755', 'bandit12', 'bandit12'),
            dir('bandit13', [file('sshkey.private', BANDIT14_PRIVATE_KEY, '0600', 'bandit13', 'bandit13')], '0755', 'bandit13', 'bandit13'),
            dir('bandit14', [dir('.ssh', [file('authorized_keys', BANDIT14_PUBLIC_KEY + '\n', '0600', 'bandit14', 'bandit14')], '0700', 'bandit14', 'bandit14'), file('readme', 'Submit the password of bandit14 to port 30000 on localhost.\n', '0644', 'bandit14', 'bandit14')], '0755', 'bandit14', 'bandit14'),
            dir('bandit15', [file('readme', 'Submit the password of bandit15 to port 30001 on localhost using SSL (openssl s_client -connect localhost:30001).\n', '0644', 'bandit15', 'bandit15')], '0755', 'bandit15', 'bandit15'),
            dir('bandit16', [file('readme', 'Scan ports 31000-32000 on localhost (nmap -p 31000-32000 localhost) and send bandit16 password over SSL.\n', '0644', 'bandit16', 'bandit16')], '0755', 'bandit16', 'bandit16'),
            dir('bandit17', [dir('.ssh', [file('authorized_keys', BANDIT17_PUBLIC_KEY + '\n', '0600', 'bandit17', 'bandit17')], '0700', 'bandit17', 'bandit17'), file('passwords.old', bandit17Old, '0644', 'bandit17', 'bandit17'), file('passwords.new', bandit17New, '0644', 'bandit17', 'bandit17')], '0755', 'bandit17', 'bandit17'),
            dir('bandit18', [file('readme', `${banditPasswords.bandit19}\n`, '0640', 'bandit18', 'bandit18')], '0755', 'bandit18', 'bandit18'),
            dir('bandit19', [file('bandit20-do', '[ELF setuid binary running commands as bandit20]', '4750', 'bandit20', 'bandit19', 'Dec 16 10:00', true)], '0755', 'bandit19', 'bandit19'),
            dir('bandit20', [file('suconnect', '[ELF setuid binary connecting to localhost:<port> as bandit21]', '4750', 'bandit21', 'bandit20', 'Dec 16 10:00', true)], '0755', 'bandit20', 'bandit20'),
            dir('bandit21', [file('readme', 'Check /etc/cron.d/ for scheduled jobs.\n', '0644', 'bandit21', 'bandit21')], '0755', 'bandit21', 'bandit21'),
            dir('bandit22', [file('readme', 'Check /etc/cron.d/cronjob_bandit23.\n', '0644', 'bandit22', 'bandit22')], '0755', 'bandit22', 'bandit22'),
            dir('bandit23', [file('readme', 'Check /etc/cron.d/cronjob_bandit24 and place an executable script in /var/spool/bandit24/foo.\n', '0644', 'bandit23', 'bandit23')], '0755', 'bandit23', 'bandit23'),
            dir('bandit24', [file('readme', 'Brute-force the 4-digit PIN daemon on localhost port 30002.\n', '0644', 'bandit24', 'bandit24')], '0755', 'bandit24', 'bandit24'),
            dir('bandit25', [file('bandit26.sshkey', BANDIT14_PRIVATE_KEY, '0600', 'bandit25', 'bandit25')], '0755', 'bandit25', 'bandit25'),
            dir('bandit26', [file('text.txt', '  _                     _ _ _   ____   __\n | |__   __ _ _ __   __| (_) |_|___ \\ / /_\n | \'_ \\ / _` | \'_ \\ / _` | | __| __) | \'_ \\\n | |_) | (_| | | | | (_| | | |_ / __/| (_) |\n |_.__/ \\__,_|_| |_|\\__,_|_|\\__|_____|\\___/\n\nPress v for vi, then :set shell=/bin/bash and :shell (or :e /etc/bandit_pass/bandit26).\n', '0644', 'bandit26', 'bandit26'), file('bandit27-do', '[ELF setuid binary running commands as bandit27]', '4750', 'bandit27', 'bandit26', 'Dec 16 10:00', true)], '0755', 'bandit26', 'bandit26'),
            dir('bandit27', [file('readme', 'Clone ssh://bandit27-git@localhost:2220/home/bandit27-git/repo\n', '0644', 'bandit27', 'bandit27')], '0755', 'bandit27', 'bandit27'),
            dir('bandit28', [file('readme', 'Clone ssh://bandit28-git@localhost:2220/home/bandit28-git/repo\n', '0644', 'bandit28', 'bandit28')], '0755', 'bandit28', 'bandit28'),
            dir('bandit29', [file('readme', 'Clone ssh://bandit29-git@localhost:2220/home/bandit29-git/repo\n', '0644', 'bandit29', 'bandit29')], '0755', 'bandit29', 'bandit29'),
            dir('bandit30', [file('readme', 'Clone ssh://bandit30-git@localhost:2220/home/bandit30-git/repo\n', '0644', 'bandit30', 'bandit30')], '0755', 'bandit30', 'bandit30'),
            dir('bandit31', [file('readme', 'Clone ssh://bandit31-git@localhost:2220/home/bandit31-git/repo\n', '0644', 'bandit31', 'bandit31')], '0755', 'bandit31', 'bandit31'),
            dir('bandit32', [file('readme', 'UPPERCASE SHELL! Type $0 to escape to /bin/sh and read /etc/bandit_pass/bandit33.\n', '0644', 'bandit32', 'bandit32')], '0755', 'bandit32', 'bandit32'),
            dir('bandit33', [file('README.txt', 'Congratulations on solving OverTheWire Bandit Levels 0 through 33!\nYou are a true shell master.\n', '0644', 'bandit33', 'bandit33')], '0755', 'bandit33', 'bandit33'),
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
          ],
          '1777',
          'root',
          'root'
        ),
        dir(
          'var',
          [
            dir(
              'spool',
              [
                dir('bandit24', [dir('foo', [], '1777', 'bandit24', 'bandit24')], '0755', 'bandit24', 'bandit24'),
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
                      [file('bandit7.password', padToSize(banditPasswords.bandit7, 33), '0640', 'bandit7', 'bandit6')],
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
