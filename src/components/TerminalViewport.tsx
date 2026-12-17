import React, { useEffect, useRef, useState } from 'react';
import { HostMachine, SegmentTone, TerminalTab } from '../types/terminal';
import { autocompleteInput, buildPromptSegments, getActiveFrame } from '../engine/shell';
import { BlenderViewport } from './BlenderViewport';
import { OpencodeViewport } from './OpencodeViewport';

interface TerminalViewportProps {
  tabs: TerminalTab[];
  activeTabId: string;
  machines: Record<string, HostMachine>;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onCreateTab: () => void;
  onExecuteCommand: (tabId: string, rawInput: string) => void;
  onAbortInteraction: (tabId: string) => void;
  onClearTab: (tabId: string) => void;
  onSaveEditor: (tabId: string, content: string, closeAfter: boolean) => void;
  onCloseEditor: (tabId: string, message?: string) => void;
  onEditorOpenFile: (tabId: string, filePath: string) => void;
  onEditorShellEscape: (tabId: string, shellCmd?: string) => void;
  onCloseBlender: (tabId: string) => void;
  onBlenderRender: (tabId: string) => void;
  onCloseOpencode: (tabId: string) => void;
  onOpencodeWriteAgentsMd: (tabId: string, content: string) => void;
}

const TONE_CLASS: Record<SegmentTone, string> = {
  default: 'text-slate-200',
  muted: 'text-slate-400',
  accent: 'text-sky-400',
  dir: 'text-sky-400',
  exec: 'text-emerald-400',
  symlink: 'text-cyan-300',
  hidden: 'text-slate-400',
  success: 'text-emerald-400',
  warning: 'text-amber-300',
  error: 'text-rose-400',
  'prompt-user': 'text-emerald-400',
  'prompt-host': 'text-sky-400',
  'prompt-path': 'text-indigo-300',
};

const STORAGE_KEY_INPUT_DRAFTS = 'terminal_input_drafts_v1';
const STORAGE_KEY_EDITOR_DRAFTS = 'terminal_editor_drafts_v1';

function readDraftMap(key: string): Record<string, string> {
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed as Record<string, string>;
    }
  } catch {
    // Ignore storage read errors
  }
  return {};
}

function writeDraftValue(storageKey: string, entryKey: string, value: string | null) {
  try {
    const map = readDraftMap(storageKey);
    if (value === null || value === '') {
      delete map[entryKey];
    } else {
      map[entryKey] = value;
    }
    localStorage.setItem(storageKey, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export const TerminalViewport: React.FC<TerminalViewportProps> = ({
  tabs,
  activeTabId,
  machines,
  onSelectTab,
  onCloseTab,
  onCreateTab,
  onExecuteCommand,
  onAbortInteraction,
  onClearTab,
  onSaveEditor,
  onCloseEditor,
  onEditorOpenFile,
  onEditorShellEscape,
  onCloseBlender,
  onBlenderRender,
  onCloseOpencode,
  onOpencodeWriteAgentsMd,
}) => {
  const activeTab = tabs.find((t) => t.id === activeTabId) || tabs[0];
  const [inputValue, setInputValue] = useState<string>(() =>
    activeTab?.pendingInteraction?.kind === 'ssh-password'
      ? ''
      : readDraftMap(STORAGE_KEY_INPUT_DRAFTS)[activeTab?.id || ''] || ''
  );
  const [historyIndex, setHistoryIndex] = useState<number>(-1);
  const [suggestions, setSuggestions] = useState<string[]>([]);

  // Editor / Pager local state
  const [editorDraft, setEditorDraft] = useState('');
  const [viSubMode, setViSubMode] = useState<'normal' | 'insert' | 'command'>('normal');
  const [exInput, setExInput] = useState('');
  const [editorNotice, setEditorNotice] = useState('');

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const exInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (activeTab?.editor) {
      const draftKey = `${activeTab.id}:${activeTab.editor.filePath}`;
      const savedDraft = readDraftMap(STORAGE_KEY_EDITOR_DRAFTS)[draftKey];
      setEditorDraft(typeof savedDraft === 'string' ? savedDraft : activeTab.editor.content);
      setViSubMode(activeTab.editor.mode === 'nano' ? 'insert' : 'normal');
      setExInput('');
      setEditorNotice(
        activeTab.editor.mode === 'more'
          ? '--More-- (q: quit, :!sh / :e file)'
          : activeTab.editor.mode === 'vi'
          ? `"${activeTab.editor.filePath}" [NORMAL] — i: insert, :wq save+quit, :q quit, :set shell=/bin/sh, :shell`
          : `Editing ${activeTab.editor.filePath} — Ctrl+S save, Esc exit`
      );
    }
  }, [activeTab?.id, activeTab?.editor]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [activeTab?.lines.length, activeTabId, activeTab?.pendingInteraction]);

  useEffect(() => {
    setSuggestions([]);
    setHistoryIndex(-1);
    const saved =
      activeTab?.pendingInteraction?.kind === 'ssh-password'
        ? ''
        : readDraftMap(STORAGE_KEY_INPUT_DRAFTS)[activeTabId] || '';
    setInputValue(saved);
    if (!activeTab?.editor && !activeTab?.blenderOpen && !activeTab?.opencodeOpen) {
      inputRef.current?.focus();
    }
  }, [activeTabId, activeTab?.editor, activeTab?.blenderOpen, activeTab?.opencodeOpen]);

  useEffect(() => {
    if (!activeTab || activeTab.pendingInteraction?.kind === 'ssh-password') return;
    writeDraftValue(STORAGE_KEY_INPUT_DRAFTS, activeTab.id, inputValue);
  }, [inputValue, activeTab?.id, activeTab?.pendingInteraction]);

  useEffect(() => {
    if (!activeTab?.editor) return;
    const draftKey = `${activeTab.id}:${activeTab.editor.filePath}`;
    if (editorDraft === activeTab.editor.content) {
      writeDraftValue(STORAGE_KEY_EDITOR_DRAFTS, draftKey, null);
    } else {
      writeDraftValue(STORAGE_KEY_EDITOR_DRAFTS, draftKey, editorDraft);
    }
  }, [editorDraft, activeTab?.id, activeTab?.editor]);

  useEffect(() => {
    if (viSubMode === 'command') {
      exInputRef.current?.focus();
    } else if (activeTab?.editor) {
      textareaRef.current?.focus();
    }
  }, [viSubMode, activeTab?.editor]);

  if (!activeTab) return null;

  const promptSegments = buildPromptSegments(activeTab, machines);
  const isPasswordPrompt = activeTab.pendingInteraction?.kind === 'ssh-password';
  const isFingerprintPrompt = activeTab.pendingInteraction?.kind === 'ssh-fingerprint';

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const val = inputValue;
    setInputValue('');
    writeDraftValue(STORAGE_KEY_INPUT_DRAFTS, activeTab.id, null);
    setHistoryIndex(-1);
    setSuggestions([]);
    onExecuteCommand(activeTab.id, val);
  };

  const insertIntoCommandInput = (rawText: string) => {
    const cleaned = rawText
      .replace(/\r\n/g, '\n')
      .replace(/\n+$/, '')
      .split('\n')
      .map((l) => l.trimEnd())
      .filter((l, idx, arr) => l.length > 0 || arr.length === 1)
      .join('; ');

    const el = inputRef.current;
    if (el && typeof el.selectionStart === 'number' && typeof el.selectionEnd === 'number') {
      const start = el.selectionStart;
      const end = el.selectionEnd;
      setInputValue((prev) => prev.slice(0, start) + cleaned + prev.slice(end));
      requestAnimationFrame(() => {
        el.focus();
        const caret = start + cleaned.length;
        el.setSelectionRange(caret, caret);
      });
    } else {
      setInputValue((prev) => prev + cleaned);
      inputRef.current?.focus();
    }
  };

  const handleTerminalPaste = (e: React.ClipboardEvent) => {
    if (activeTab.editor || activeTab.blenderOpen || activeTab.opencodeOpen) return;
    const text = e.clipboardData?.getData('text');
    if (typeof text !== 'string' || text.length === 0) return;
    e.preventDefault();
    insertIntoCommandInput(text);
  };

  const handleContainerKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (activeTab.editor || activeTab.blenderOpen || activeTab.opencodeOpen) return;

    const key = e.key.toLowerCase();
    const selText = window.getSelection()?.toString() || '';

    // Ctrl+Shift+C copies current selection (Linux terminal style)
    if (e.ctrlKey && e.shiftKey && key === 'c') {
      if (selText) {
        e.preventDefault();
        navigator.clipboard?.writeText(selText).catch(() => {});
      }
      return;
    }

    // Ctrl+Shift+V pastes from clipboard (Linux terminal style)
    if (e.ctrlKey && e.shiftKey && key === 'v') {
      e.preventDefault();
      navigator.clipboard
        ?.readText()
        .then((clip) => {
          if (clip) insertIntoCommandInput(clip);
        })
        .catch(() => {});
      return;
    }

    // If user selected output text and presses Ctrl+C / Cmd+C while focus is on scrollback, let copy happen
    if ((e.ctrlKey || e.metaKey) && key === 'c' && selText && document.activeElement !== inputRef.current) {
      navigator.clipboard?.writeText(selText).catch(() => {});
      return;
    }

    // If user presses Ctrl+V / Cmd+V while scrollback is focused, focus input so native paste lands in it
    if ((e.ctrlKey || e.metaKey) && key === 'v' && document.activeElement !== inputRef.current) {
      inputRef.current?.focus();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const key = e.key.toLowerCase();

    if (e.ctrlKey && !e.shiftKey && !e.metaKey && key === 'l') {
      e.preventDefault();
      onClearTab(activeTab.id);
      return;
    }

    if (e.ctrlKey && e.shiftKey && key === 'c') {
      const selText = window.getSelection()?.toString() || '';
      const hasInputSelection =
        typeof e.currentTarget.selectionStart === 'number' &&
        typeof e.currentTarget.selectionEnd === 'number' &&
        e.currentTarget.selectionStart !== e.currentTarget.selectionEnd;
      const toCopy =
        selText ||
        (hasInputSelection
          ? e.currentTarget.value.slice(
              e.currentTarget.selectionStart!,
              e.currentTarget.selectionEnd!
            )
          : '');
      if (toCopy) {
        e.preventDefault();
        navigator.clipboard?.writeText(toCopy).catch(() => {});
      }
      return;
    }

    if (e.ctrlKey && !e.shiftKey && !e.metaKey && key === 'c') {
      const winSel = window.getSelection()?.toString() || '';
      const hasInputSelection =
        typeof e.currentTarget.selectionStart === 'number' &&
        typeof e.currentTarget.selectionEnd === 'number' &&
        e.currentTarget.selectionStart !== e.currentTarget.selectionEnd;

      if (winSel || hasInputSelection) {
        if (winSel && !hasInputSelection) {
          navigator.clipboard?.writeText(winSel).catch(() => {});
        }
        return;
      }

      e.preventDefault();
      setInputValue('');
      setSuggestions([]);
      setHistoryIndex(-1);
      onAbortInteraction(activeTab.id);
      return;
    }

    if (e.metaKey && key === 'c') {
      const winSel = window.getSelection()?.toString() || '';
      const hasInputSelection =
        typeof e.currentTarget.selectionStart === 'number' &&
        typeof e.currentTarget.selectionEnd === 'number' &&
        e.currentTarget.selectionStart !== e.currentTarget.selectionEnd;
      if (winSel && !hasInputSelection) {
        navigator.clipboard?.writeText(winSel).catch(() => {});
      }
      return;
    }

    if (e.metaKey && (key === 'v' || key === 'a' || key === 'x')) {
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      if (activeTab.pendingInteraction) return;
      const res = autocompleteInput(inputValue, machines, activeTab);
      setInputValue(res.completed);
      setSuggestions(res.suggestions);
      return;
    }

    if (e.key === 'ArrowUp') {
      if (activeTab.pendingInteraction || activeTab.history.length === 0) return;
      e.preventDefault();
      const nextIdx =
        historyIndex === -1 ? activeTab.history.length - 1 : Math.max(0, historyIndex - 1);
      setHistoryIndex(nextIdx);
      setInputValue(activeTab.history[nextIdx] || '');
      return;
    }

    if (e.key === 'ArrowDown') {
      if (activeTab.pendingInteraction || historyIndex === -1) return;
      e.preventDefault();
      if (historyIndex >= activeTab.history.length - 1) {
        setHistoryIndex(-1);
        setInputValue('');
      } else {
        const nextIdx = historyIndex + 1;
        setHistoryIndex(nextIdx);
        setInputValue(activeTab.history[nextIdx] || '');
      }
      return;
    }

    if (suggestions.length > 0 && e.key !== 'Shift') {
      setSuggestions([]);
    }
  };

  const clearActiveEditorDraft = () => {
    if (activeTab.editor) {
      writeDraftValue(STORAGE_KEY_EDITOR_DRAFTS, `${activeTab.id}:${activeTab.editor.filePath}`, null);
    }
  };

  const handleExSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cmd = exInput.trim();
    setExInput('');
    setViSubMode('normal');

    if (cmd === 'q' || cmd === 'q!') {
      clearActiveEditorDraft();
      onCloseEditor(activeTab.id);
    } else if (cmd === 'w') {
      clearActiveEditorDraft();
      onSaveEditor(activeTab.id, editorDraft, false);
      setEditorNotice(`"${activeTab.editor?.filePath}" written`);
    } else if (cmd === 'wq' || cmd === 'x') {
      clearActiveEditorDraft();
      onSaveEditor(activeTab.id, editorDraft, true);
    } else if (cmd.startsWith('e ')) {
      clearActiveEditorDraft();
      onEditorOpenFile(activeTab.id, cmd.slice(2).trim());
    } else if (cmd.startsWith('set shell=')) {
      setEditorNotice(`shell=${cmd.slice('set shell='.length).trim()}`);
    } else if (cmd === 'shell' || cmd === 'sh' || cmd.startsWith('!')) {
      clearActiveEditorDraft();
      const shellCmd = cmd.startsWith('!') ? cmd.slice(1).trim() : undefined;
      onEditorShellEscape(activeTab.id, shellCmd);
    } else {
      setEditorNotice(`Not an editor command: ${cmd}`);
    }
  };

  const handleEditorTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!activeTab.editor) return;

    if (activeTab.editor.mode === 'nano') {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        clearActiveEditorDraft();
        onSaveEditor(activeTab.id, editorDraft, true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        clearActiveEditorDraft();
        onCloseEditor(activeTab.id);
      }
      return;
    }

    if (activeTab.editor.mode === 'more') {
      if (e.ctrlKey || e.metaKey) return;
      if (e.key === 'q') {
        e.preventDefault();
        clearActiveEditorDraft();
        onCloseEditor(activeTab.id);
      } else if (e.key === ':') {
        e.preventDefault();
        setViSubMode('command');
      } else if (e.key === 'v') {
        e.preventDefault();
        setEditorNotice('Switched to vi mode (i: insert, :wq save+quit, :q quit)');
      } else {
        e.preventDefault();
      }
      return;
    }

    // vi / vim mode
    if (viSubMode === 'insert') {
      if (e.key === 'Escape') {
        e.preventDefault();
        setViSubMode('normal');
        setEditorNotice('-- NORMAL --');
      }
      return;
    }

    if (viSubMode === 'normal') {
      if (e.ctrlKey || e.metaKey) return;
      if (e.key === 'i' || e.key === 'a') {
        e.preventDefault();
        setViSubMode('insert');
        setEditorNotice('-- INSERT --');
      } else if (e.key === ':') {
        e.preventDefault();
        setViSubMode('command');
      } else if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
      }
    }
  };

  return (
    <div
      tabIndex={-1}
      onPaste={handleTerminalPaste}
      onKeyDown={handleContainerKeyDown}
      className="flex flex-1 flex-col min-h-0 bg-[#0A0D12] text-slate-200 focus:outline-none"
    >
      {/* Subtle minimal tab strip only if multiple tabs or quick tab creation */}
      <div className="flex items-center justify-between px-3 py-1.5 bg-[#0F131A] border-b border-slate-800/80 text-xs font-mono shrink-0">
        <div className="flex items-center gap-1 overflow-x-auto min-w-0">
          {tabs.map((tab) => {
            const isActive = tab.id === activeTab.id;
            const frame = getActiveFrame(tab);
            const machine = machines[frame.machineId];
            return (
              <div
                key={tab.id}
                className={`flex items-center gap-2 px-2.5 py-1 rounded transition-colors shrink-0 ${
                  isActive
                    ? 'bg-[#181F2B] text-slate-100'
                    : 'text-slate-500 hover:text-slate-300'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectTab(tab.id)}
                  className="whitespace-nowrap focus:outline-none"
                >
                  {frame.user}@{machine?.hostname}
                </button>
                {tabs.length > 1 && (
                  <button
                    type="button"
                    onClick={() => onCloseTab(tab.id)}
                    aria-label="Close tab"
                    className="text-slate-500 hover:text-slate-200"
                  >
                    ×
                  </button>
                )}
              </div>
            );
          })}
          <button
            type="button"
            onClick={onCreateTab}
            title="New terminal tab"
            className="px-2 py-1 text-slate-500 hover:text-slate-200 transition-colors"
          >
            +
          </button>
        </div>

        <button
          type="button"
          onClick={() => onClearTab(activeTab.id)}
          className="text-slate-500 hover:text-slate-300 transition-colors whitespace-nowrap shrink-0"
        >
          clear
        </button>
      </div>

      {/* Blender 3D Viewport, OpenCode TUI, Inline Pager / Vi / Nano, or Plain Terminal Scrollback */}
      {activeTab.blenderOpen ? (
        <BlenderViewport
          onQuit={() => onCloseBlender(activeTab.id)}
          onRenderFrame={() => onBlenderRender(activeTab.id)}
        />
      ) : activeTab.opencodeOpen ? (
        (() => {
          const frame = getActiveFrame(activeTab);
          const machine = machines[frame.machineId];
          const home = machine.users[frame.user]?.home || `/home/${frame.user}`;
          return (
            <OpencodeViewport
              machine={machine}
              cwd={frame.cwd}
              home={home}
              onWriteAgentsMd={(content) => onOpencodeWriteAgentsMd(activeTab.id, content)}
              onQuit={() => onCloseOpencode(activeTab.id)}
            />
          );
        })()
      ) : activeTab.editor ? (
        <div className="flex flex-1 flex-col min-h-0 font-mono text-[13px]">
          <textarea
            ref={textareaRef}
            value={editorDraft}
            readOnly={activeTab.editor.mode === 'more' || viSubMode === 'normal'}
            onChange={(e) => setEditorDraft(e.target.value)}
            onKeyDown={handleEditorTextareaKeyDown}
            spellCheck={false}
            autoFocus
            aria-label={`Buffer ${activeTab.editor.filePath}`}
            className="flex-1 w-full p-4 bg-[#0A0D12] text-slate-100 leading-6 resize-none focus:outline-none"
          />

          <div className="flex items-center justify-between gap-4 px-4 py-2 bg-[#111620] border-t border-slate-800 text-xs">
            {viSubMode === 'command' ? (
              <form onSubmit={handleExSubmit} className="flex items-center flex-1 gap-1">
                <span className="text-amber-300">:</span>
                <input
                  ref={exInputRef}
                  type="text"
                  value={exInput}
                  onChange={(e) => setExInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setViSubMode('normal');
                      setExInput('');
                    }
                  }}
                  placeholder="w, q, wq, e <file>, set shell=/bin/sh, shell"
                  className="flex-1 bg-transparent text-slate-100 focus:outline-none"
                />
              </form>
            ) : (
              <span className="text-slate-400 truncate">{editorNotice}</span>
            )}

            <div className="flex items-center gap-3 shrink-0">
              {activeTab.editor.mode !== 'more' && (
                <button
                  type="button"
                  onClick={() => {
                    clearActiveEditorDraft();
                    onSaveEditor(activeTab.id, editorDraft, true);
                  }}
                  className="text-emerald-400 hover:text-emerald-300"
                >
                  Save & Quit
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  clearActiveEditorDraft();
                  onCloseEditor(activeTab.id);
                }}
                className="text-slate-400 hover:text-slate-200"
              >
                Quit
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div
          ref={scrollRef}
          onClick={() => {
            const sel = window.getSelection();
            if (!sel || sel.isCollapsed || sel.toString().length === 0) {
              inputRef.current?.focus();
            }
          }}
          className="flex-1 overflow-y-auto p-4 font-mono text-[13.5px] leading-[1.6] cursor-text select-text"
        >
          <div className="space-y-0.5 select-text">
            {activeTab.lines.map((line) => (
              <div key={line.id} className="whitespace-pre-wrap break-all min-h-[1.3em]">
                {line.segments.map((seg, idx) => (
                  <span
                    key={idx}
                    className={`${TONE_CLASS[seg.tone || 'default']} ${
                      seg.bold ? 'font-semibold' : 'font-normal'
                    }`}
                  >
                    {seg.text}
                  </span>
                ))}
              </div>
            ))}
          </div>

          {suggestions.length > 0 && (
            <div className="mt-2 mb-1 flex flex-wrap gap-x-5 gap-y-1 text-sky-300/90 text-[13px]">
              {suggestions.map((item) => (
                <span key={item}>{item}</span>
              ))}
            </div>
          )}

          <form onSubmit={handleSubmit} className="flex items-center mt-1">
            <span className="whitespace-pre shrink-0">
              {isPasswordPrompt ? (
                <span className="text-amber-300">
                  {activeTab.pendingInteraction?.kind === 'ssh-password'
                    ? `${activeTab.pendingInteraction.targetUser}@${activeTab.pendingInteraction.hostAlias}'s password: `
                    : ''}
                </span>
              ) : isFingerprintPrompt ? (
                <span className="text-amber-300">{'(yes/no): '}</span>
              ) : (
                promptSegments.map((seg, idx) => (
                  <span
                    key={idx}
                    className={`${TONE_CLASS[seg.tone || 'default']} ${
                      seg.bold ? 'font-semibold' : 'font-normal'
                    }`}
                  >
                    {seg.text}
                  </span>
                ))
              )}
            </span>

            <input
              ref={inputRef}
              type={isPasswordPrompt ? 'password' : 'text'}
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              onKeyDown={handleKeyDown}
              autoFocus
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              aria-label="Terminal command input"
              className="flex-1 min-w-0 bg-transparent text-slate-100 caret-emerald-400 focus:outline-none font-mono text-[13.5px]"
            />
          </form>
        </div>
      )}
    </div>
  );
};
