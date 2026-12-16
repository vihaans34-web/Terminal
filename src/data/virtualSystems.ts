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

const LOCAL_PUBLIC_KEY =
  'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIKm9vX8qR2pL7tN4wB6yC1zD5eF0gH3jI9sA guest@workstation';

const LOCAL_PRIVATE_KEY = `-----BEGIN OPENSSH PRIVATE KEY-----
b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW
QyNTUxOQAAACBpm9vX8qR2pL7tN4wB6yC1zD5eF0gH3jI9sA====
-----END OPENSSH PRIVATE KEY-----`;

const BANDIT14_PRIVATE_KEY = `-----BEGIN RSA PRIVATE KEY-----
MIIEowIBAAKCAQEAz9Bandit14LocalPrivateKeyDemoRelayOS8x2k9pQ7rT4vN
6wB1yC3zD5eF0gH8jI2sA9mK4pQ7rT2vN8wB3yC6zD1eF5gH0jI4sA==
-----END RSA PRIVATE KEY-----`;

const BANDIT14_PUBLIC_KEY =
  'ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQDNfBandit14Key9x2k9pQ bandit13@bandit';

function padToSize(text: string, targetBytes: number): string {
  if (text.length >= targetBytes) return text.slice(0, targetBytes);
  return text + ' '.repeat(targetBytes - text.length - 1) + '\n';
}

export function createInitialMachines(): Record<string, HostMachine> {
  const seededRepos = createSeededGitRepos();
  const banditRepo = seededRepos['bandit-repo'];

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
      'Try "ssh bandit0@bandit.labs.overthewire.org -p 2220" (pass: bandit0) or "ls -al".',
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

Host vault
  HostName vault-db
  User deploy
  Port 22

Host gateway
  HostName edge-gateway
  User admin
  Port 2222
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
                  '.bashrc',
                  `# RelayShell startup configuration
export PATH="/usr/local/bin:/usr/bin:/bin"
export EDITOR="vim"
alias ll="ls -al"
alias ls-al="ls -al"
`,
                  '0644',
                  'guest',
                  'staff',
                  'Dec 09 14:22'
                ),
                file(
                  'readme.txt',
                  `Welcome to RelayTerm!

This terminal runs completely in your browser without Linux.
Try connecting to the Bandit wargame lab:
  ssh bandit0@bandit.labs.overthewire.org -p 2220   (password: bandit0)

Or practice core commands right here:
  ls -al / ls-al         List hidden dotfiles and permissions
  file ./projects/*      Detect ASCII text vs binary files
  strings                Extract readable text from binaries
  base64 -d              Decode Base64 strings
  tr 'A-Za-z' 'N-ZA-Mn-za-m'  ROT13 decode
  git log -p             Inspect Git history in ~/projects/demo-repo
`,
                  '0644',
                  'guest',
                  'staff',
                  'Dec 16 10:05'
                ),
                dir(
                  'projects',
                  [
                    file(
                      'deploy.sh',
                      `#!/bin/sh
echo "Syncing release artifacts to ops@atlas-node..."
scp ./build.manifest ops@atlas-node:/srv/app/
echo "Done."
`,
                      '0755',
                      'guest',
                      'staff',
                      'Dec 15 18:10'
                    ),
                    file(
                      'sample.bin',
                      `\x00\x01\x02binary-header\x00\x00=== hidden-token-alpha ===\x00\xff\xfe`,
                      '0644',
                      'guest',
                      'staff',
                      'Dec 16 09:45',
                      true
                    ),
                    file(
                      'encoded.b64',
                      'UmVsYXlUZXJtIEJhc2U2NCBEZWNvZGUgV29ya3MhCg==\n',
                      '0644',
                      'guest',
                      'staff',
                      'Dec 16 09:46'
                    ),
                    dir(
                      'demo-repo',
                      [
                        dir('.git', [
                          file('repo.json', JSON.stringify(banditRepo, null, 2), '0644', 'guest', 'staff'),
                        ]),
                        file('README', 'Welcome to the Bandit Git repository.\nCheck commit history, branches, and tags carefully!\n'),
                        file('.gitignore', '*.secret\nkey.txt\n'),
                      ],
                      '0755',
                      'guest',
                      'staff'
                    ),
                  ],
                  '0755',
                  'guest',
                  'staff',
                  'Dec 15 18:10'
                ),
                link('current-deploy', '/home/guest/projects/deploy.sh', 'guest', 'staff', 'Dec 15 18:12'),
              ],
              '0755',
              'guest',
              'staff',
              'Dec 16 12:45'
            ),
          ],
          '0755',
          'root',
          'wheel'
        ),
        dir(
          'etc',
          [
            file(
              'hosts',
              `127.0.0.1       localhost workstation
10.24.8.14      atlas-node atlas
172.16.40.9     vault-db vault
192.168.100.2   edge-gateway gateway
185.206.144.84  bandit.labs.overthewire.org bandit
`,
              '0644',
              'root',
              'wheel'
            ),
            file('hostname', 'workstation\n', '0644', 'root', 'wheel'),
            dir(
              'cron.d',
              [
                file('cleanup_tmp', '0 * * * * root /usr/local/bin/cleanup.sh\n', '0644', 'root', 'wheel'),
              ],
              '0755',
              'root',
              'wheel'
            ),
          ],
          '0755',
          'root',
          'wheel'
        ),
        dir('tmp', [file('.session.lock', 'pid=1042\nmode=browser-sandbox\n', '0600', 'guest', 'staff')], '1777', 'root', 'wheel'),
        dir('var', [dir('log', [file('shell.log', '2026-12-16T12:40:02Z [init] virtual filesystem mounted\n', '0644', 'root', 'wheel')], '0755', 'root', 'wheel')], '0755', 'root', 'wheel'),
      ],
      '0755',
      'root',
      'wheel'
    ),
  };

  // OverTheWire Bandit Virtual Lab Node (bandit.labs.overthewire.org:2220)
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
    'bandit27-git': 'bandit27-git',
  };

  const banditUsers: HostMachine['users'] = {};
  for (const [uname, pwd] of Object.entries(banditPasswords)) {
    banditUsers[uname] = {
      username: uname,
      password: pwd,
      home: `/home/${uname}`,
      group: uname,
      authorizedKeys: uname === 'bandit14' || uname === 'bandit26' ? [BANDIT14_PUBLIC_KEY] : [],
    };
  }

  const bandit8Lines = [
    'alphaLine99201',
    'alphaLine99201',
    'betaToken44102',
    'betaToken44102',
    'gammaHash77319',
    'gammaHash77319',
    'UsvVyFSfZZWbi6wgC7dAFyFuR6jQQUhR',
    'deltaNode11890',
    'deltaNode11890',
    'epsilonKey55012',
    'epsilonKey55012',
  ].join('\n') + '\n';

  const bandit7Lines = [
    'aardvark\t92184abCD',
    'abandoned\t11042efGH',
    'beacon\t55910ijKL',
    'cipher\t88231mnOP',
    'millionth\tTESKZC0XvTetK0S9xNwm25STk5iWrBvP',
    'obsidian\t33419qrST',
    'zenith\t77102uvWX',
  ].join('\n') + '\n';

  const banditHost: HostMachine = {
    id: 'bandit.labs.overthewire.org',
    hostname: 'bandit.labs.overthewire.org',
    ip: '185.206.144.84',
    port: 2220,
    role: 'OverTheWire Bandit Lab',
    osName: 'RelayOS Bandit Arena (Zero-Linux)',
    arch: 'x86_64-sim',
    fingerprint: 'SHA256:BanditOverTheWireED25519Key9901',
    defaultUser: 'bandit0',
    motd: [
      '                         _                     _ _ _',
      '                        | |__   __ _ _ __   __| (_) |_',
      '                        | \'_ \\ / _` | \'_ \\ / _` | | __|',
      '                        | |_) | (_| | | | | (_| | | |_',
      '                        |_.__/ \\__,_|_| |_|\\__,_|_|\\__|',
      '',
      'This is an OverTheWire-compatible virtual wargame environment (no Linux required).',
      'Practice levels bandit0..bandit14, cron levels (21-24), and Git levels (27-31).',
    ],
    users: banditUsers,
    root: dir(
      '/',
      [
        dir(
          'home',
          [
            dir(
              'bandit0',
              [
                file(
                  'readme',
                  `Congratulations! You logged into bandit0.\nThe password for bandit1 is: ${banditPasswords.bandit1}\n`,
                  '0640',
                  'bandit0',
                  'bandit0'
                ),
              ],
              '0755',
              'bandit0',
              'bandit0'
            ),
            dir(
              'bandit1',
              [file('-', `${banditPasswords.bandit2}\n`, '0640', 'bandit1', 'bandit1')],
              '0755',
              'bandit1',
              'bandit1'
            ),
            dir(
              'bandit2',
              [
                file(
                  'spaces in this filename',
                  `${banditPasswords.bandit3}\n`,
                  '0640',
                  'bandit2',
                  'bandit2'
                ),
              ],
              '0755',
              'bandit2',
              'bandit2'
            ),
            dir(
              'bandit3',
              [
                dir(
                  'inhere',
                  [file('.hidden', `${banditPasswords.bandit4}\n`, '0640', 'bandit3', 'bandit3')],
                  '0755',
                  'bandit3',
                  'bandit3'
                ),
              ],
              '0755',
              'bandit3',
              'bandit3'
            ),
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
                    dir('maybehere07', [
                      file('.file2', padToSize(`${banditPasswords.bandit6}`, 1033), '0644', 'bandit5', 'bandit5'),
                    ]),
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
            dir('bandit6', [file('hint.txt', 'Try: find / -user bandit7 -group bandit6 -size 33c 2>/dev/null\n', '0644', 'bandit6', 'bandit6')], '0755', 'bandit6', 'bandit6'),
            dir('bandit7', [file('data.txt', bandit7Lines, '0644', 'bandit7', 'bandit7')], '0755', 'bandit7', 'bandit7'),
            dir('bandit8', [file('data.txt', bandit8Lines, '0644', 'bandit8', 'bandit8')], '0755', 'bandit8', 'bandit8'),
            dir(
              'bandit9',
              [
                file(
                  'data.txt',
                  `\x00\xff\x01junk\x00=== ${banditPasswords.bandit10}\x00\x99\xaa\xbbmorebinary\x00=== decoy\x00`,
                  '0644',
                  'bandit9',
                  'bandit9',
                  'Dec 16 11:00',
                  true
                ),
              ],
              '0755',
              'bandit9',
              'bandit9'
            ),
            dir(
              'bandit10',
              [file('data.txt', 'VGhlIHBhc3N3b3JkIGlzIGR0UjE3M2ZaS2IwY1laWUd6MFk1dHJSN213V0J1Sm9TCg==\n', '0644', 'bandit10', 'bandit10')],
              '0755',
              'bandit10',
              'bandit10'
            ),
            dir(
              'bandit11',
              [file('data.txt', 'Gur cnffjbeq vf 7k16JArUVv5LxVuJfsSVdbbtaHGlw9D4\n', '0644', 'bandit11', 'bandit11')],
              '0755',
              'bandit11',
              'bandit11'
            ),
            dir(
              'bandit13',
              [
                file('sshkey.private', BANDIT14_PRIVATE_KEY, '0600', 'bandit13', 'bandit13'),
                file('hint.txt', 'Try: ssh -i sshkey.private bandit14@localhost -p 2220\n', '0644', 'bandit13', 'bandit13'),
              ],
              '0755',
              'bandit13',
              'bandit13'
            ),
            dir(
              'bandit14',
              [
                dir('.ssh', [file('authorized_keys', BANDIT14_PUBLIC_KEY + '\n', '0600', 'bandit14', 'bandit14')], '0700', 'bandit14', 'bandit14'),
                file('readme', 'You logged into bandit14 via ssh -i sshkey.private! Check /etc/cron.d/ or /etc/bandit_pass/bandit14.\n', '0644', 'bandit14', 'bandit14'),
              ],
              '0755',
              'bandit14',
              'bandit14'
            ),
            dir(
              'bandit21',
              [file('readme', 'Inspect /etc/cron.d/cronjob_bandit22 and /usr/bin/cronjob_bandit22.sh\n', '0644', 'bandit21', 'bandit21')],
              '0755',
              'bandit21',
              'bandit21'
            ),
            dir(
              'bandit24',
              [
                file(
                  'brute_example.sh',
                  `#!/bin/bash
for i in {1230..1238}; do
  echo "${banditPasswords.bandit24} $i"
done | nc localhost 30002
`,
                  '0755',
                  'bandit24',
                  'bandit24'
                ),
              ],
              '0755',
              'bandit24',
              'bandit24'
            ),
            dir(
              'bandit25',
              [
                file('bandit26.sshkey', BANDIT14_PRIVATE_KEY, '0600', 'bandit25', 'bandit25'),
                file('text.txt', 'Use "more text.txt" or "vi text.txt" and run :e /etc/bandit_pass/bandit26 or :set shell=/bin/sh then :shell\n', '0644', 'bandit25', 'bandit25'),
              ],
              '0755',
              'bandit25',
              'bandit25'
            ),
            dir(
              'bandit26',
              [
                file('text.txt', 'Bandit26 restricted shell practice. Open in more/vi and use :!sh or :set shell=/bin/sh + :shell.\n', '0644', 'bandit26', 'bandit26'),
              ],
              '0755',
              'bandit26',
              'bandit26'
            ),
            dir(
              'bandit27',
              [file('hint.txt', 'Try: git clone ssh://bandit27-git@localhost:2220/home/bandit27-git/repo\n', '0644', 'bandit27', 'bandit27')],
              '0755',
              'bandit27',
              'bandit27'
            ),
            dir(
              'bandit28',
              [file('hint.txt', 'Clone the repo and run git log -p / git show to find deleted passwords.\n', '0644', 'bandit28', 'bandit28')],
              '0755',
              'bandit28',
              'bandit28'
            ),
            dir(
              'bandit29',
              [file('hint.txt', 'Inspect git branch -a and git checkout dev/secret-fix.\n', '0644', 'bandit29', 'bandit29')],
              '0755',
              'bandit29',
              'bandit29'
            ),
            dir(
              'bandit30',
              [file('hint.txt', 'Run git tag and git show secret-tag.\n', '0644', 'bandit30', 'bandit30')],
              '0755',
              'bandit30',
              'bandit30'
            ),
            dir(
              'bandit31',
              [file('hint.txt', 'Test git add -f key.txt, git commit -m "push", and git push.\n', '0644', 'bandit31', 'bandit31')],
              '0755',
              'bandit31',
              'bandit31'
            ),
            dir(
              'bandit32',
              [file('readme', 'Welcome to bandit32!\n', '0644', 'bandit32', 'bandit32')],
              '0755',
              'bandit32',
              'bandit32'
            ),
            dir(
              'bandit33',
              [file('CONGRATULATIONS', 'You reached the final Bandit stage inside RelayTerm!\n', '0644', 'bandit33', 'bandit33')],
              '0755',
              'bandit33',
              'bandit33'
            ),
            dir(
              'bandit27-git',
              [
                dir(
                  'repo',
                  [
                    dir('.git', [file('repo.json', JSON.stringify(banditRepo, null, 2), '0644', 'bandit27-git', 'bandit27-git')]),
                    file('README', 'Welcome to the Bandit Git repository.\nCheck commit history, branches, and tags carefully!\n', '0644', 'bandit27-git', 'bandit27-git'),
                  ],
                  '0755',
                  'bandit27-git',
                  'bandit27-git'
                ),
              ],
              '0755',
              'bandit27-git',
              'bandit27-git'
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
            dir(
              'bandit_pass',
              [
                file('bandit14', `${banditPasswords.bandit14}\n`, '0400', 'bandit14', 'bandit14'),
                file('bandit22', `${banditPasswords.bandit22}\n`, '0400', 'bandit22', 'bandit22'),
                file('bandit26', `${banditPasswords.bandit26}\n`, '0400', 'bandit26', 'bandit26'),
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
                  'cronjob_bandit24.sh',
                  `#!/bin/bash\ncd /var/spool/bandit24/foo\necho "Executing and deleting all scripts in /var/spool/bandit24/foo:"\n`,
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
          [file('t7O6lds9S0RqQh9aMcz6ShpAoZKF7fgv', `${banditPasswords.bandit22}\n`, '0644', 'bandit22', 'bandit22')],
          '1777',
          'root',
          'root'
        ),
        dir(
          'var',
          [
            dir(
              'lib',
              [
                dir(
                  'dpkg',
                  [
                    dir(
                      'info',
                      [
                        file(
                          'bandit7.password',
                          padToSize(banditPasswords.bandit7, 33),
                          '0640',
                          'bandit7',
                          'bandit6'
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
          'root'
        ),
      ],
      '0755',
      'root',
      'wheel'
    ),
  };

  const atlasNode: HostMachine = {
    id: 'atlas-node',
    hostname: 'atlas-node',
    ip: '10.24.8.14',
    port: 22,
    role: 'Production API Node',
    osName: 'RelayOS Server 2.4 (Virtual Node)',
    arch: 'x86_64-sim',
    fingerprint: 'SHA256:k9Xm2pQ8rT4vN7wL3yB6zC1aD5eF0gH9jI',
    defaultUser: 'ops',
    motd: [
      'Connected to atlas-node (10.24.8.14) — Production API Cluster.',
      'Active services: api-gateway (healthy), worker-pool (4/4).',
    ],
    users: {
      ops: {
        username: 'ops',
        password: 'atlas2026',
        home: '/home/ops',
        group: 'ops',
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
              'ops',
              [
                dir('.ssh', [file('authorized_keys', LOCAL_PUBLIC_KEY + '\n', '0600', 'ops', 'ops')], '0700', 'ops', 'ops'),
                file('.env.prod', 'NODE_ENV=production\nPORT=8080\n', '0600', 'ops', 'ops'),
                file('healthcheck.sh', '#!/bin/sh\necho "api-gateway: 200 OK"\n', '0755', 'ops', 'ops'),
                link('logs', '/var/log/atlas', 'ops', 'ops'),
              ],
              '0755',
              'ops',
              'ops'
            ),
          ],
          '0755',
          'root',
          'wheel'
        ),
        dir(
          'var',
          [
            dir(
              'log',
              [
                dir(
                  'atlas',
                  [
                    file('access.log', '2026-12-16T12:58:01Z GET /v1/health 200 1.8ms\n', '0644', 'ops', 'ops'),
                    file('auth.log', 'Dec 16 10:12:04 atlas-node sshd[412]: Accepted publickey for ops\n', '0640', 'root', 'ops'),
                  ],
                  '0755',
                  'ops',
                  'ops'
                ),
              ],
              '0755',
              'root',
              'wheel'
            ),
          ],
          '0755',
          'root',
          'wheel'
        ),
      ],
      '0755',
      'root',
      'wheel'
    ),
  };

  const vaultDb: HostMachine = {
    id: 'vault-db',
    hostname: 'vault-db',
    ip: '172.16.40.9',
    port: 22,
    role: 'Database & Snapshots',
    osName: 'RelayOS Vault 2.4 (Virtual Node)',
    arch: 'x86_64-sim',
    fingerprint: 'SHA256:vB7nQ4mZ9xP2cR8wT1yF5hJ6kL0sD3aE',
    defaultUser: 'deploy',
    motd: ['Connected to vault-db (172.16.40.9) — Encrypted Snapshot Store.'],
    users: {
      deploy: {
        username: 'deploy',
        password: 'vaultpass',
        home: '/home/deploy',
        group: 'dba',
        authorizedKeys: [],
      },
    },
    root: dir(
      '/',
      [
        dir(
          'home',
          [
            dir(
              'deploy',
              [
                dir('.ssh', [], '0700', 'deploy', 'dba'),
                file('.pgpass', '127.0.0.1:5432:prod:deploy:********\n', '0600', 'deploy', 'dba'),
                dir('backups', [file('prod-2026-12-16.sql.gz', '\x1f\x8b\x08\x00snapshot\n', '0640', 'deploy', 'dba', 'Dec 16 02:00', true)], '0750', 'deploy', 'dba'),
              ],
              '0755',
              'deploy',
              'dba'
            ),
          ],
          '0755',
          'root',
          'wheel'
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
    'atlas-node': atlasNode,
    'vault-db': vaultDb,
  };
}
