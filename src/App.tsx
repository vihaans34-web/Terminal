import { useEffect, useState } from 'react';
import { createInitialMachines } from './data/virtualSystems';
import {
  executeShellInput,
  getActiveFrame,
  textLine,
} from './engine/shell';
import { normalizePath, resolveNode, writeFileAtPath } from './engine/vfs';
import { HostMachine, TerminalTab } from './types/terminal';
import { TerminalViewport } from './components/TerminalViewport';

const STORAGE_KEY_MACHINES = 'relayterm_virtual_machines_v3';

function createInitialTab(id = 'tab-1'): TerminalTab {
  return {
    id,
    title: 'guest@workstation',
    stack: [
      {
        machineId: 'local',
        user: 'guest',
        cwd: '/home/guest',
        env: {
          USER: 'guest',
          HOME: '/home/guest',
          HOSTNAME: 'workstation',
          PATH: '/usr/local/bin:/usr/bin:/bin',
          SHELL: '/bin/relaysh',
          EDITOR: 'vim',
          TERM: 'xterm-256color',
          PWD: '/home/guest',
        },
      },
    ],
    lines: [],
    history: [],
    pendingInteraction: null,
    editor: null,
  };
}

function loadSavedMachines(): Record<string, HostMachine> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_MACHINES);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, HostMachine>;
      if (parsed && parsed.local && parsed['bandit.labs.overthewire.org']) {
        return parsed;
      }
    }
  } catch {
    // Fall back to fresh machines
  }
  return createInitialMachines();
}

export default function App() {
  const [machines, setMachines] = useState<Record<string, HostMachine>>(loadSavedMachines);
  const [tabs, setTabs] = useState<TerminalTab[]>(() => [createInitialTab('tab-1')]);
  const [activeTabId, setActiveTabId] = useState<string>('tab-1');

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_MACHINES, JSON.stringify(machines));
    } catch {
      // Ignore quota errors
    }
  }, [machines]);

  const handleExecuteCommand = (tabId: string, rawInput: string) => {
    const targetTab = tabs.find((t) => t.id === tabId);
    if (!targetTab) return;

    const outcome = executeShellInput(rawInput, { machines, tab: targetTab });
    if (outcome.shouldResetWorld) {
      setMachines(createInitialMachines());
      setTabs((prev) => prev.map((t) => (t.id === tabId ? outcome.tab : t)));
      return;
    }

    setMachines(outcome.machines);
    setTabs((prev) => prev.map((t) => (t.id === tabId ? outcome.tab : t)));
  };

  const handleAbortInteraction = (tabId: string) => {
    setTabs((prev) =>
      prev.map((t) =>
        t.id === tabId
          ? { ...t, pendingInteraction: null, lines: [...t.lines, textLine('^C', 'muted')] }
          : t
      )
    );
  };

  const handleClearTab = (tabId: string) => {
    setTabs((prev) => prev.map((t) => (t.id === tabId ? { ...t, lines: [] } : t)));
  };

  const handleCreateTab = () => {
    const nextId = `tab-${Date.now()}`;
    setTabs((prev) => [...prev, createInitialTab(nextId)]);
    setActiveTabId(nextId);
  };

  const handleCloseTab = (tabId: string) => {
    setTabs((prev) => {
      if (prev.length <= 1) return prev;
      const filtered = prev.filter((t) => t.id !== tabId);
      if (activeTabId === tabId) {
        setActiveTabId(filtered[filtered.length - 1].id);
      }
      return filtered;
    });
  };

  const handleSaveEditor = (tabId: string, content: string, closeAfter: boolean) => {
    const targetTab = tabs.find((t) => t.id === tabId);
    if (!targetTab?.editor) return;

    const frame = getActiveFrame(targetTab);
    const cloned = JSON.parse(JSON.stringify(machines)) as Record<string, HostMachine>;
    const machine = cloned[frame.machineId];
    const userObj = machine.users[frame.user];
    const err = writeFileAtPath(
      machine,
      targetTab.editor.filePath,
      content,
      frame.user,
      userObj?.group || 'staff',
      false
    );

    setMachines(cloned);
    setTabs((prev) =>
      prev.map((t) => {
        if (t.id !== tabId) return t;
        return {
          ...t,
          editor: closeAfter ? null : { ...t.editor!, content, isNew: false },
          lines: closeAfter
            ? [
                ...t.lines,
                textLine(
                  err
                    ? `editor: ${err}`
                    : `Wrote ${content.length} bytes to ${targetTab.editor?.filePath}`,
                  err ? 'error' : 'muted'
                ),
              ]
            : t.lines,
        };
      })
    );
  };

  const handleCloseEditor = (tabId: string, message?: string) => {
    setTabs((prev) =>
      prev.map((t) =>
        t.id === tabId
          ? {
              ...t,
              editor: null,
              lines: message ? [...t.lines, textLine(message, 'muted')] : t.lines,
            }
          : t
      )
    );
  };

  const handleEditorOpenFile = (tabId: string, filePathArg: string) => {
    const targetTab = tabs.find((t) => t.id === tabId);
    if (!targetTab?.editor) return;
    const frame = getActiveFrame(targetTab);
    const machine = machines[frame.machineId];
    const home = machine.users[frame.user]?.home || `/home/${frame.user}`;
    const abs = normalizePath(filePathArg, frame.cwd, home);
    const node = resolveNode(machine.root, abs, true);
    const content = node && node.type === 'file' ? node.content : '';
    setTabs((prev) =>
      prev.map((t) =>
        t.id === tabId && t.editor
          ? { ...t, editor: { ...t.editor, filePath: abs, content, isNew: !node } }
          : t
      )
    );
  };

  const handleEditorShellEscape = (tabId: string, shellCmd?: string) => {
    const targetTab = tabs.find((t) => t.id === tabId);
    if (!targetTab) return;
    const withoutEditor: TerminalTab = {
      ...targetTab,
      editor: null,
      lines: [
        ...targetTab.lines,
        textLine('Escaped to shell via editor command.', 'muted'),
      ],
    };
    if (shellCmd && shellCmd !== 'sh' && shellCmd !== '/bin/sh' && shellCmd !== 'bash') {
      const outcome = executeShellInput(shellCmd, { machines, tab: withoutEditor });
      setMachines(outcome.machines);
      setTabs((prev) => prev.map((t) => (t.id === tabId ? outcome.tab : t)));
    } else {
      setTabs((prev) => prev.map((t) => (t.id === tabId ? withoutEditor : t)));
    }
  };

  const handleCloseBlender = (tabId: string) => {
    setTabs((prev) =>
      prev.map((t) =>
        t.id === tabId
          ? {
              ...t,
              blenderOpen: false,
              lines: [...t.lines, textLine('Blender session closed.', 'muted')],
            }
          : t
      )
    );
  };

  const handleBlenderRender = (tabId: string) => {
    const targetTab = tabs.find((t) => t.id === tabId);
    if (!targetTab) return;
    const frame = getActiveFrame(targetTab);
    const cloned = JSON.parse(JSON.stringify(machines)) as Record<string, HostMachine>;
    const machine = cloned[frame.machineId];
    const userObj = machine.users[frame.user];
    const home = userObj?.home || `/home/${frame.user}`;
    const outPath = `${home}/render_0001.png`;
    writeFileAtPath(
      machine,
      outPath,
      '\x89PNG\r\n\x1a\n[Blender 4.3.2 Cycles Render 1920x1080]',
      frame.user,
      userObj?.group || 'staff',
      false,
      '0644'
    );
    setMachines(cloned);
  };

  return (
    <main className="h-screen w-screen flex flex-col bg-[#0A0D12] overflow-hidden">
      <TerminalViewport
        tabs={tabs}
        activeTabId={activeTabId}
        machines={machines}
        onSelectTab={setActiveTabId}
        onCloseTab={handleCloseTab}
        onCreateTab={handleCreateTab}
        onExecuteCommand={handleExecuteCommand}
        onAbortInteraction={handleAbortInteraction}
        onClearTab={handleClearTab}
        onSaveEditor={handleSaveEditor}
        onCloseEditor={handleCloseEditor}
        onEditorOpenFile={handleEditorOpenFile}
        onEditorShellEscape={handleEditorShellEscape}
        onCloseBlender={handleCloseBlender}
        onBlenderRender={handleBlenderRender}
      />
    </main>
  );
}
