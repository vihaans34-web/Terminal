import React, { useEffect, useRef, useState } from 'react';
import { HostMachine } from '../types/terminal';
import { normalizePath, resolveNode } from '../engine/vfs';

interface OpencodeViewportProps {
  machine: HostMachine;
  cwd: string;
  home: string;
  onWriteAgentsMd: (content: string) => void;
  onQuit: () => void;
}

interface TuiEntry {
  id: string;
  kind: 'system' | 'user' | 'output' | 'error';
  text: string;
}

export const OpencodeViewport: React.FC<OpencodeViewportProps> = ({
  machine,
  cwd,
  home,
  onWriteAgentsMd,
  onQuit,
}) => {
  const [agentMode, setAgentMode] = useState<'build' | 'plan'>('build');
  const [input, setInput] = useState('');
  const [entries, setEntries] = useState<TuiEntry[]>(() => {
    const cwdNode = resolveNode(machine.root, cwd, true);
    const childNames =
      cwdNode && cwdNode.type === 'dir' ? Object.keys(cwdNode.children).sort() : [];
    return [
      {
        id: 'boot-1',
        kind: 'system',
        text: `opencode v0.15.2  |  cwd: ${cwd}  |  ${childNames.length} item(s) in directory`,
      },
      {
        id: 'boot-2',
        kind: 'output',
        text: 'Commands: /help, /files, /read <file>, /init (create AGENTS.md), /tab (build|plan), /clear, /exit',
      },
    ];
  });

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [entries.length]);

  const appendEntry = (kind: TuiEntry['kind'], text: string) => {
    setEntries((prev) => [
      ...prev,
      { id: `oc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, kind, text },
    ]);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = input.trim();
    setInput('');
    if (!raw) return;

    appendEntry('user', raw);

    if (raw === '/exit' || raw === '/quit' || raw === '/q') {
      onQuit();
      return;
    }

    if (raw === '/clear') {
      setEntries([]);
      return;
    }

    if (raw === '/tab') {
      const next = agentMode === 'build' ? 'plan' : 'build';
      setAgentMode(next);
      appendEntry('system', `Switched agent mode to [${next}]`);
      return;
    }

    if (raw === '/help') {
      appendEntry(
        'output',
        [
          '/files         List files and folders in current directory',
          '/read <path>   Inspect file contents from virtual filesystem',
          '/init          Generate AGENTS.md summary for this directory',
          '/tab           Toggle between build and plan modes',
          '/clear         Clear OpenCode output',
          '/exit          Return to shell (or press Esc)',
        ].join('\n')
      );
      return;
    }

    if (raw === '/files') {
      const cwdNode = resolveNode(machine.root, cwd, true);
      if (!cwdNode || cwdNode.type !== 'dir') {
        appendEntry('error', `Cannot read directory: ${cwd}`);
        return;
      }
      const items = Object.values(cwdNode.children)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((n) => (n.type === 'dir' ? `${n.name}/` : `${n.name} (${n.mode})`));
      appendEntry('output', items.length > 0 ? items.join('\n') : '(empty directory)');
      return;
    }

    if (raw.startsWith('/read ') || raw.startsWith('cat ')) {
      const target = raw.startsWith('/read ') ? raw.slice(6).trim() : raw.slice(4).trim();
      const abs = normalizePath(target, cwd, home);
      const node = resolveNode(machine.root, abs, true);
      if (!node) {
        appendEntry('error', `No such file: ${target}`);
      } else if (node.type === 'dir') {
        appendEntry('error', `${target} is a directory`);
      } else if (node.type === 'file') {
        appendEntry('output', node.content.trimEnd() || '(empty file)');
      }
      return;
    }

    if (raw === '/init') {
      const cwdNode = resolveNode(machine.root, cwd, true);
      const names =
        cwdNode && cwdNode.type === 'dir' ? Object.keys(cwdNode.children).sort() : [];
      const doc = `# AGENTS.md\n\nWorkspace: \`${cwd}\`\nHost: \`${machine.hostname}\`\n\n## Directory Contents\n${
        names.length > 0 ? names.map((n) => `- ${n}`).join('\n') : '- (empty)'
      }\n`;
      onWriteAgentsMd(doc);
      appendEntry('system', `Wrote ${cwd === '/' ? '' : cwd}/AGENTS.md (${doc.length} bytes).`);
      return;
    }

    // Check if user mentioned a file name in cwd
    const cwdNode = resolveNode(machine.root, cwd, true);
    const children = cwdNode && cwdNode.type === 'dir' ? Object.values(cwdNode.children) : [];
    const matched = children.find((c) => raw.includes(c.name));
    if (matched && matched.type === 'file') {
      appendEntry(
        'output',
        `[${agentMode}] Found ${matched.name} (${matched.content.length} bytes):\n${matched.content.trimEnd()}`
      );
      return;
    }

    appendEntry(
      'output',
      `[${agentMode}] Inspected ${cwd} (${children.length} items). Use /files, /read <file>, or /init to inspect or initialize AGENTS.md.`
    );
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape' || (e.ctrlKey && e.key.toLowerCase() === 'c')) {
      e.preventDefault();
      onQuit();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      setAgentMode((prev) => (prev === 'build' ? 'plan' : 'build'));
    }
  };

  return (
    <div
      onClick={() => {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || sel.toString().length === 0) {
          inputRef.current?.focus();
        }
      }}
      className="flex flex-1 flex-col min-h-0 bg-[#0A0D12] text-slate-200 font-mono text-[13.5px]"
    >
      <div className="flex items-center justify-between px-4 py-2 bg-[#111620] border-b border-slate-800 text-xs shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-emerald-400 font-semibold">opencode</span>
          <span className="text-slate-500">v0.15.2</span>
          <span className="text-sky-400 truncate">{cwd}</span>
          <span className="px-1.5 py-0.5 rounded bg-[#181F2B] text-amber-300 uppercase text-[10px]">
            {agentMode}
          </span>
        </div>
        <button
          type="button"
          onClick={onQuit}
          className="text-slate-400 hover:text-slate-100 shrink-0"
        >
          Quit (Esc)
        </button>
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-2 select-text">
        {entries.map((entry) => (
          <div
            key={entry.id}
            className={`whitespace-pre-wrap break-words leading-relaxed ${
              entry.kind === 'user'
                ? 'text-sky-300 font-medium'
                : entry.kind === 'system'
                ? 'text-emerald-400'
                : entry.kind === 'error'
                ? 'text-rose-400'
                : 'text-slate-300'
            }`}
          >
            {entry.kind === 'user' ? `> ${entry.text}` : entry.text}
          </div>
        ))}
      </div>

      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-2 px-4 py-2.5 bg-[#0F131A] border-t border-slate-800 shrink-0"
      >
        <span className="text-emerald-400 font-semibold shrink-0">{'>'}</span>
        <input
          ref={inputRef}
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Ask about this directory or type /help, /files, /read <file>, /init, /exit..."
          autoFocus
          spellCheck={false}
          aria-label="OpenCode prompt"
          className="flex-1 min-w-0 bg-transparent text-slate-100 caret-emerald-400 focus:outline-none"
        />
      </form>
    </div>
  );
};
