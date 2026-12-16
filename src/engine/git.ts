import { HostMachine, TerminalLine, VfsDirectory, VirtualGitRepo } from '../types/terminal';
import { getCurrentTimestamp, normalizePath, resolveNode, resolveParentDir, writeFileAtPath } from './vfs';

const GIT_META_FILE = '.git/repo.json';

function makeLine(text: string, tone: 'default' | 'muted' | 'accent' | 'success' | 'warning' | 'error' = 'default', bold = false): TerminalLine {
  return {
    id: `git-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    segments: [{ text, tone, bold }],
  };
}

function findGitRepoRoot(root: VfsDirectory, startCwd: string): { repoRootPath: string; repo: VirtualGitRepo } | null {
  let current = startCwd;
  while (true) {
    const metaPath = current === '/' ? `/${GIT_META_FILE}` : `${current}/${GIT_META_FILE}`;
    const node = resolveNode(root, metaPath, true);
    if (node && node.type === 'file') {
      try {
        const repo = JSON.parse(node.content) as VirtualGitRepo;
        return { repoRootPath: current, repo };
      } catch {
        return null;
      }
    }
    if (current === '/') break;
    const idx = current.lastIndexOf('/');
    current = idx <= 0 ? '/' : current.slice(0, idx);
  }
  return null;
}

function saveRepo(machine: HostMachine, repoRootPath: string, repo: VirtualGitRepo, user: string, group: string) {
  const gitDirPath = repoRootPath === '/' ? '/.git' : `${repoRootPath}/.git`;
  if (!resolveNode(machine.root, gitDirPath, true)) {
    const parentInfo = resolveParentDir(machine.root, gitDirPath);
    if (parentInfo) {
      parentInfo.parent.children['.git'] = {
        type: 'dir',
        name: '.git',
        mode: '0755',
        owner: user,
        group,
        mtime: getCurrentTimestamp(),
        children: {},
      };
    }
  }
  const metaPath = repoRootPath === '/' ? `/${GIT_META_FILE}` : `${repoRootPath}/${GIT_META_FILE}`;
  writeFileAtPath(machine, metaPath, JSON.stringify(repo, null, 2), user, group, false, '0644');
}

function syncWorkingTreeFromCommit(
  machine: HostMachine,
  repoRootPath: string,
  files: Record<string, string>,
  user: string,
  group: string
) {
  const rootNode = resolveNode(machine.root, repoRootPath, true);
  if (!rootNode || rootNode.type !== 'dir') return;

  // Remove non-.git files in working tree
  for (const key of Object.keys(rootNode.children)) {
    if (key !== '.git') {
      delete rootNode.children[key];
    }
  }

  for (const [relPath, content] of Object.entries(files)) {
    const fullPath = repoRootPath === '/' ? `/${relPath}` : `${repoRootPath}/${relPath}`;
    const parts = relPath.split('/');
    let curPath = repoRootPath;
    for (let i = 0; i < parts.length - 1; i++) {
      curPath = curPath === '/' ? `/${parts[i]}` : `${curPath}/${parts[i]}`;
      if (!resolveNode(machine.root, curPath, true)) {
        const parentInfo = resolveParentDir(machine.root, curPath);
        if (parentInfo) {
          parentInfo.parent.children[parentInfo.name] = {
            type: 'dir',
            name: parentInfo.name,
            mode: '0755',
            owner: user,
            group,
            mtime: getCurrentTimestamp(),
            children: {},
          };
        }
      }
    }
    writeFileAtPath(machine, fullPath, content, user, group, false, '0644');
  }
}

function collectWorkingFiles(machine: HostMachine, repoRootPath: string): Record<string, string> {
  const result: Record<string, string> = {};
  const rootNode = resolveNode(machine.root, repoRootPath, true);
  if (!rootNode || rootNode.type !== 'dir') return result;

  const walk = (dirNode: VfsDirectory, prefix: string) => {
    for (const [name, child] of Object.entries(dirNode.children)) {
      if (name === '.git') continue;
      const rel = prefix ? `${prefix}/${name}` : name;
      if (child.type === 'file') {
        result[rel] = child.content;
      } else if (child.type === 'dir') {
        walk(child, rel);
      }
    }
  };
  walk(rootNode, '');
  return result;
}

export function createSeededGitRepos(): Record<string, VirtualGitRepo> {
  const banditRepo: VirtualGitRepo = {
    remoteUrl: 'ssh://bandit27-git@localhost:2220/home/bandit27-git/repo',
    currentBranch: 'master',
    branches: {
      master: ['c1a01b2', 'd4e92f8', 'f7b14a3'],
      'dev/secret-fix': ['c1a01b2', 'e8a33c1'],
    },
    tags: {
      'v1.0': 'c1a01b2',
      'secret-tag': 'e8a33c1',
    },
    commits: {
      c1a01b2: {
        hash: 'c1a01b2',
        author: 'Bandit Maintainer <maintainer@overthewire.org>',
        date: 'Mon Dec 14 09:12:00 2026 +0000',
        message: 'Initial repository setup',
        files: {
          'README': 'Welcome to the Bandit Git repository.\nCheck commit history, branches, and tags carefully!\n',
          '.gitignore': '*.secret\nkey.txt\n',
        },
      },
      d4e92f8: {
        hash: 'd4e92f8',
        author: 'Bandit Maintainer <maintainer@overthewire.org>',
        date: 'Mon Dec 14 09:18:22 2026 +0000',
        message: 'Add data.password temporarily',
        files: {
          'README': 'Welcome to the Bandit Git repository.\nCheck commit history, branches, and tags carefully!\n',
          '.gitignore': '*.secret\nkey.txt\n',
          'data.password': 'The password for the next level is: Yz9X4mK2pQ8rT5vN1wB6yC3aD7eF0gH\n',
        },
      },
      f7b14a3: {
        hash: 'f7b14a3',
        author: 'Bandit Maintainer <maintainer@overthewire.org>',
        date: 'Mon Dec 14 09:20:05 2026 +0000',
        message: 'Oops, remove accidentally committed password',
        files: {
          'README': 'Welcome to the Bandit Git repository.\nCheck commit history, branches, and tags carefully!\n',
          '.gitignore': '*.secret\nkey.txt\n',
        },
      },
      e8a33c1: {
        hash: 'e8a33c1',
        author: 'Bandit Maintainer <maintainer@overthewire.org>',
        date: 'Tue Dec 15 14:05:11 2026 +0000',
        message: 'Store tagged release note on dev/secret-fix branch',
        files: {
          'README': 'Branch dev/secret-fix notes.\n',
          '.gitignore': '*.secret\nkey.txt\n',
          'branch_secret.txt': 'Branch secret key: bR4nCh_T4g_V3r1f13d_9921\n',
        },
      },
    },
    staged: {},
    gitignore: ['*.secret', 'key.txt'],
    pushHookMessage: [
      'remote: ### Server pre-receive hook ###',
      'remote: Verifying commit pushed to master...',
      'remote: Password verified! Next level unlocked: push_hook_token_88421',
    ],
  };

  return {
    'bandit-repo': banditRepo,
  };
}

export function runGitCommand(
  args: string[],
  machine: HostMachine,
  allMachines: Record<string, HostMachine>,
  cwd: string,
  home: string,
  user: string,
  group: string
): { lines: TerminalLine[]; success: boolean } {
  const sub = args[0];
  if (!sub) {
    return {
      lines: [
        makeLine('usage: git <command> [<args>]', 'muted'),
        makeLine('Supported: clone, status, log, show, diff, branch, checkout, tag, add, commit, push', 'muted'),
      ],
      success: true,
    };
  }

  if (sub === 'init') {
    const repo: VirtualGitRepo = {
      currentBranch: 'main',
      branches: { main: [] },
      tags: {},
      commits: {},
      staged: {},
    };
    saveRepo(machine, cwd, repo, user, group);
    return {
      lines: [makeLine(`Initialized empty Git repository in ${cwd}/.git/`, 'success')],
      success: true,
    };
  }

  if (sub === 'clone') {
    const url = args[1];
    if (!url) return { lines: [makeLine('fatal: You must specify a repository to clone.', 'error')], success: false };

    let repoName = url.split('/').filter(Boolean).pop() || 'repo';
    repoName = repoName.replace(/\.git$/, '');
    const destDirName = args[2] || repoName;
    const absDest = normalizePath(destDirName, cwd, home);

    // Search for source repo in current machine or bandit host or fallback seeded repo
    let sourceRepo: VirtualGitRepo | null = null;
    if (url.startsWith('/') || url.startsWith('./') || url.startsWith('~')) {
      const found = findGitRepoRoot(machine.root, normalizePath(url, cwd, home));
      if (found) sourceRepo = JSON.parse(JSON.stringify(found.repo)) as VirtualGitRepo;
    } else if (url.includes('bandit') || url.includes('localhost') || url.includes('repo')) {
      const banditHost = allMachines['bandit.labs.overthewire.org'];
      const banditRepoNode = banditHost
        ? resolveNode(banditHost.root, '/home/bandit27-git/repo/.git/repo.json', true)
        : null;
      if (banditRepoNode && banditRepoNode.type === 'file') {
        sourceRepo = JSON.parse(banditRepoNode.content) as VirtualGitRepo;
      } else {
        sourceRepo = createSeededGitRepos()['bandit-repo'];
      }
    }

    if (!sourceRepo) {
      sourceRepo = createSeededGitRepos()['bandit-repo'];
    }

    const parentInfo = resolveParentDir(machine.root, absDest);
    if (!parentInfo) {
      return { lines: [makeLine(`fatal: could not create work tree dir '${destDirName}'`, 'error')], success: false };
    }
    if (parentInfo.parent.children[parentInfo.name]) {
      return {
        lines: [makeLine(`fatal: destination path '${destDirName}' already exists and is not an empty directory.`, 'error')],
        success: false,
      };
    }

    parentInfo.parent.children[parentInfo.name] = {
      type: 'dir',
      name: parentInfo.name,
      mode: '0755',
      owner: user,
      group,
      mtime: getCurrentTimestamp(),
      children: {},
    };

    const headHashes = sourceRepo.branches[sourceRepo.currentBranch] || [];
    const headHash = headHashes[headHashes.length - 1];
    const headCommit = headHash ? sourceRepo.commits[headHash] : null;
    if (headCommit) {
      syncWorkingTreeFromCommit(machine, absDest, headCommit.files, user, group);
    }
    saveRepo(machine, absDest, sourceRepo, user, group);

    return {
      lines: [
        makeLine(`Cloning into '${destDirName}'...`, 'default'),
        makeLine('remote: Enumerating objects: 14, done.', 'muted'),
        makeLine('remote: Counting objects: 100% (14/14), done.', 'muted'),
        makeLine('Receiving objects: 100% (14/14), 4.12 KiB | 4.12 MiB/s, done.', 'success'),
      ],
      success: true,
    };
  }

  const found = findGitRepoRoot(machine.root, cwd);
  if (!found) {
    return {
      lines: [makeLine('fatal: not a git repository (or any of the parent directories): .git', 'error')],
      success: false,
    };
  }
  const { repoRootPath, repo } = found;

  if (sub === 'branch') {
    const createName = args[1] && !args[1].startsWith('-') ? args[1] : null;
    if (createName) {
      if (repo.branches[createName]) {
        return { lines: [makeLine(`fatal: a branch named '${createName}' already exists`, 'error')], success: false };
      }
      repo.branches[createName] = [...(repo.branches[repo.currentBranch] || [])];
      saveRepo(machine, repoRootPath, repo, user, group);
      return { lines: [], success: true };
    }
    const lines = Object.keys(repo.branches).map((b) =>
      b === repo.currentBranch ? makeLine(`* ${b}`, 'success', true) : makeLine(`  ${b}`, 'default')
    );
    return { lines, success: true };
  }

  if (sub === 'tag') {
    const tagNames = Object.keys(repo.tags);
    if (tagNames.length === 0) return { lines: [], success: true };
    return { lines: tagNames.map((t) => makeLine(t, 'warning')), success: true };
  }

  if (sub === 'checkout') {
    const createFlag = args[1] === '-b';
    const target = createFlag ? args[2] : args[1];
    if (!target) return { lines: [makeLine('error: switch target required', 'error')], success: false };

    if (createFlag) {
      repo.branches[target] = [...(repo.branches[repo.currentBranch] || [])];
      repo.currentBranch = target;
      saveRepo(machine, repoRootPath, repo, user, group);
      return { lines: [makeLine(`Switched to a new branch '${target}'`, 'success')], success: true };
    }

    if (repo.branches[target]) {
      repo.currentBranch = target;
      const hashes = repo.branches[target];
      const latest = repo.commits[hashes[hashes.length - 1]];
      if (latest) syncWorkingTreeFromCommit(machine, repoRootPath, latest.files, user, group);
      saveRepo(machine, repoRootPath, repo, user, group);
      return { lines: [makeLine(`Switched to branch '${target}'`, 'success')], success: true };
    }

    const tagHash = repo.tags[target];
    const targetCommit = repo.commits[target] || (tagHash ? repo.commits[tagHash] : null);
    if (targetCommit) {
      syncWorkingTreeFromCommit(machine, repoRootPath, targetCommit.files, user, group);
      saveRepo(machine, repoRootPath, repo, user, group);
      return { lines: [makeLine(`HEAD is now at ${targetCommit.hash} ${targetCommit.message}`, 'warning')], success: true };
    }

    return { lines: [makeLine(`error: pathspec '${target}' did not match any branch, tag, or commit`, 'error')], success: false };
  }

  if (sub === 'log') {
    const showPatch = args.includes('-p');
    const showAll = args.includes('--all');
    const hashes = showAll
      ? Array.from(new Set(Object.values(repo.branches).flat()))
      : [...(repo.branches[repo.currentBranch] || [])];

    const reversed = [...hashes].reverse();
    const out: TerminalLine[] = [];
    for (const h of reversed) {
      const c = repo.commits[h];
      if (!c) continue;
      out.push(makeLine(`commit ${c.hash}`, 'warning', true));
      out.push(makeLine(`Author: ${c.author}`, 'default'));
      out.push(makeLine(`Date:   ${c.date}`, 'muted'));
      out.push(makeLine(''));
      out.push(makeLine(`    ${c.message}`, 'default'));
      if (showPatch) {
        out.push(makeLine(''));
        for (const [f, content] of Object.entries(c.files)) {
          out.push(makeLine(`+++ b/${f}`, 'accent'));
          content
            .trimEnd()
            .split('\n')
            .forEach((line) => out.push(makeLine(`+${line}`, 'success')));
        }
      }
      out.push(makeLine(''));
    }
    return { lines: out, success: true };
  }

  if (sub === 'show') {
    const ref = args[1] || (repo.branches[repo.currentBranch] || []).slice(-1)[0];
    const resolvedHash = repo.tags[ref] || (repo.branches[ref] ? repo.branches[ref].slice(-1)[0] : ref);
    const c = resolvedHash ? repo.commits[resolvedHash] : null;
    if (!c) return { lines: [makeLine(`fatal: bad object ${ref}`, 'error')], success: false };

    const out: TerminalLine[] = [
      makeLine(`commit ${c.hash}`, 'warning', true),
      makeLine(`Author: ${c.author}`, 'default'),
      makeLine(`Date:   ${c.date}`, 'muted'),
      makeLine(''),
      makeLine(`    ${c.message}`, 'default'),
      makeLine(''),
    ];
    for (const [f, content] of Object.entries(c.files)) {
      out.push(makeLine(`diff --git a/${f} b/${f}`, 'accent'));
      content
        .trimEnd()
        .split('\n')
        .forEach((line) => out.push(makeLine(`+${line}`, 'success')));
    }
    return { lines: out, success: true };
  }

  if (sub === 'diff') {
    const refA = args[1];
    const refB = args[2];
    if (refA && refB && repo.commits[refA] && repo.commits[refB]) {
      const aFiles = repo.commits[refA].files;
      const bFiles = repo.commits[refB].files;
      const allKeys = Array.from(new Set([...Object.keys(aFiles), ...Object.keys(bFiles)]));
      const out: TerminalLine[] = [];
      for (const k of allKeys) {
        if (aFiles[k] !== bFiles[k]) {
          out.push(makeLine(`diff --git a/${k} b/${k}`, 'accent'));
          if (aFiles[k]) {
            aFiles[k].trimEnd().split('\n').forEach((l) => out.push(makeLine(`-${l}`, 'error')));
          }
          if (bFiles[k]) {
            bFiles[k].trimEnd().split('\n').forEach((l) => out.push(makeLine(`+${l}`, 'success')));
          }
        }
      }
      return { lines: out, success: true };
    }

    const headHashes = repo.branches[repo.currentBranch] || [];
    const headCommit = repo.commits[headHashes[headHashes.length - 1]];
    const headFiles = headCommit?.files || {};
    const workingFiles = collectWorkingFiles(machine, repoRootPath);
    const allKeys = Array.from(new Set([...Object.keys(headFiles), ...Object.keys(workingFiles)]));
    const out: TerminalLine[] = [];
    for (const k of allKeys) {
      if (headFiles[k] !== workingFiles[k]) {
        out.push(makeLine(`diff --git a/${k} b/${k}`, 'accent'));
        if (headFiles[k]) {
          headFiles[k].trimEnd().split('\n').forEach((l) => out.push(makeLine(`-${l}`, 'error')));
        }
        if (workingFiles[k]) {
          workingFiles[k].trimEnd().split('\n').forEach((l) => out.push(makeLine(`+${l}`, 'success')));
        }
      }
    }
    return { lines: out, success: true };
  }

  if (sub === 'status') {
    const working = collectWorkingFiles(machine, repoRootPath);
    const headHashes = repo.branches[repo.currentBranch] || [];
    const headFiles = repo.commits[headHashes[headHashes.length - 1]]?.files || {};
    const stagedKeys = Object.keys(repo.staged);
    const untracked = Object.keys(working).filter(
      (k) => !(k in headFiles) && !(k in repo.staged)
    );
    const modified = Object.keys(working).filter(
      (k) => k in headFiles && working[k] !== headFiles[k] && !(k in repo.staged)
    );

    const out: TerminalLine[] = [makeLine(`On branch ${repo.currentBranch}`, 'default')];
    if (stagedKeys.length > 0) {
      out.push(makeLine('Changes to be committed:', 'success'));
      stagedKeys.forEach((k) => out.push(makeLine(`  new/modified: ${k}`, 'success')));
    }
    if (modified.length > 0) {
      out.push(makeLine('Changes not staged for commit:', 'warning'));
      modified.forEach((k) => out.push(makeLine(`  modified: ${k}`, 'warning')));
    }
    if (untracked.length > 0) {
      out.push(makeLine('Untracked files:', 'error'));
      untracked.forEach((k) => out.push(makeLine(`  ${k}`, 'error')));
    }
    if (stagedKeys.length === 0 && modified.length === 0 && untracked.length === 0) {
      out.push(makeLine('nothing to commit, working tree clean', 'muted'));
    }
    return { lines: out, success: true };
  }

  if (sub === 'add') {
    const force = args.includes('-f') || args.includes('--force');
    const targets = args.slice(1).filter((a) => !a.startsWith('-'));
    if (targets.length === 0) {
      return { lines: [makeLine('Nothing specified, nothing added.', 'muted')], success: true };
    }
    const working = collectWorkingFiles(machine, repoRootPath);
    const ignoreRules = repo.gitignore || [];
    const isIgnored = (name: string) =>
      ignoreRules.some((rule) => {
        if (rule.startsWith('*.')) return name.endsWith(rule.slice(1));
        return name === rule || name.endsWith('/' + rule);
      });

    for (const t of targets) {
      if (t === '.' || t === '-A') {
        for (const [k, v] of Object.entries(working)) {
          if (!isIgnored(k) || force) repo.staged[k] = v;
        }
      } else {
        const clean = t.replace(/^\.\//, '');
        if (!(clean in working)) {
          return { lines: [makeLine(`fatal: pathspec '${t}' did not match any files`, 'error')], success: false };
        }
        if (isIgnored(clean) && !force) {
          return {
            lines: [
              makeLine(`The following paths are ignored by one of your .gitignore files:`, 'warning'),
              makeLine(clean, 'warning'),
              makeLine('hint: Use -f if you really want to add them.', 'muted'),
            ],
            success: false,
          };
        }
        repo.staged[clean] = working[clean];
      }
    }
    saveRepo(machine, repoRootPath, repo, user, group);
    return { lines: [], success: true };
  }

  if (sub === 'commit') {
    const mIdx = args.indexOf('-m');
    const msg = mIdx !== -1 ? args[mIdx + 1] : null;
    if (!msg) return { lines: [makeLine('error: commit message required (-m "message")', 'error')], success: false };
    const stagedKeys = Object.keys(repo.staged);
    if (stagedKeys.length === 0) {
      return { lines: [makeLine('nothing to commit (use "git add <file>" to stage)', 'muted')], success: false };
    }

    const headHashes = repo.branches[repo.currentBranch] || [];
    const prevFiles = repo.commits[headHashes[headHashes.length - 1]]?.files || {};
    const nextFiles = { ...prevFiles, ...repo.staged };
    const hash = Math.random().toString(16).slice(2, 9);
    repo.commits[hash] = {
      hash,
      author: `${user} <${user}@${machine.hostname}>`,
      date: new Date().toUTCString(),
      message: msg,
      files: nextFiles,
    };
    repo.branches[repo.currentBranch] = [...headHashes, hash];
    repo.staged = {};
    saveRepo(machine, repoRootPath, repo, user, group);
    return {
      lines: [
        makeLine(`[${repo.currentBranch} ${hash}] ${msg}`, 'success'),
        makeLine(` ${stagedKeys.length} file(s) changed`, 'muted'),
      ],
      success: true,
    };
  }

  if (sub === 'push') {
    const lines = [
      makeLine(`Enumerating objects: 5, done.`, 'muted'),
      makeLine(`Writing objects: 100% (3/3), 312 bytes | 312.00 KiB/s, done.`, 'muted'),
      ...(repo.pushHookMessage || []).map((m) => makeLine(m, 'accent')),
      makeLine(`To ${repo.remoteUrl || 'origin'}`, 'default'),
      makeLine(`   -> ${repo.currentBranch}`, 'success'),
    ];
    return { lines, success: true };
  }

  return {
    lines: [makeLine(`git: '${sub}' is not a git command. See 'git' for supported commands.`, 'error')],
    success: false,
  };
}
