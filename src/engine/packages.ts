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

export function isBlenderInstalled(machine: HostMachine): boolean {
  const binPaths = ['/usr/bin/blender', '/usr/local/bin/blender', '/snap/bin/blender'];
  return binPaths.some((p) => {
    const n = resolveNode(machine.root, p, true);
    return n !== null && n.type === 'file';
  });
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
  machine: HostMachine
): { lines: TerminalLine[]; success: boolean } {
  const cleanArgs = args.filter((a) => a !== '-y' && a !== '--yes' && a !== '--classic');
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
          line('Fetched 42.8 kB in 0s (1,240 kB/s)', 'default'),
          line('Reading package lists... Done', 'success'),
          line('All packages are up to date.', 'muted'),
        ],
        success: true,
      };
    }

    if (sub === 'search') {
      if (!pkg || 'blender'.includes(pkg.toLowerCase())) {
        return {
          lines: [
            line('Sorting... Done', 'muted'),
            line('Full Text Search... Done', 'muted'),
            line('blender/stable 4.3.2-1 relayos64', 'accent', true),
            line('  Very fast and versatile 3D modeller/renderer', 'default'),
          ],
          success: true,
        };
      }
      return { lines: [line('Sorting... Done', 'muted')], success: true };
    }

    if (sub === 'list') {
      const installed = isBlenderInstalled(machine);
      return {
        lines: [
          line('Listing... Done', 'muted'),
          ...(installed
            ? [line('blender/stable,now 4.3.2-1 relayos64 [installed]', 'success')]
            : [line('No user-installed packages found. Try: apt install blender', 'muted')]),
        ],
        success: true,
      };
    }

    if (sub === 'install') {
      if (!pkg) return { lines: [line('E: Missing package name (try: apt install blender)', 'error')], success: false };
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
    if (sub === 'install' && (pkg === 'blender' || pkg === '--cask')) {
      const target = pkg === '--cask' ? cleanArgs[2] : pkg;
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
    if (sub === 'uninstall' && pkg === 'blender') {
      removeBlenderFromVfs(machine);
      return { lines: [line('==> Uninstalling Cask blender', 'success')], success: true };
    }
    if (sub === 'list') {
      return {
        lines: isBlenderInstalled(machine) ? [line('blender 4.3.2', 'default')] : [],
        success: true,
      };
    }
    return { lines: [line('Usage: brew [install blender | uninstall blender | list]', 'muted')], success: true };
  }

  if (cmd === 'snap') {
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
    if (sub === 'remove' && pkg === 'blender') {
      removeBlenderFromVfs(machine);
      return { lines: [line('blender removed', 'success')], success: true };
    }
    if (sub === 'list') {
      return {
        lines: isBlenderInstalled(machine)
          ? [line('Name     Version  Rev   Tracking       Publisher', 'muted'), line('blender  4.3.2    5421  latest/stable  blenderfoundation✓', 'default')]
          : [line('No snaps are installed yet. Try: snap install blender --classic', 'muted')],
        success: true,
      };
    }
    return { lines: [line('Usage: snap [install blender --classic | remove blender | list]', 'muted')], success: true };
  }

  if (cmd === 'flatpak' || cmd === 'dnf' || cmd === 'pacman' || cmd === 'pkg') {
    const joined = cleanArgs.join(' ').toLowerCase();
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
    return { lines: [line(`Usage: ${cmd} install blender`, 'muted')], success: true };
  }

  return { lines: [line(`${cmd}: unsupported operation`, 'error')], success: false };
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
