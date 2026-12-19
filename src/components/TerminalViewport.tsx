import React, { useEffect, useRef, useState } from 'react';
import {
  DriveConnectionStatus,
  DriveUserSummary,
  HostMachine,
  SegmentTone,
  TerminalTab,
} from '../types/terminal';
import { autocompleteInput, buildPromptSegments, getActiveFrame } from '../engine/shell';
import { BlenderViewport } from './BlenderViewport';
import { OpencodeViewport } from './OpencodeViewport';
import { LiveSshViewport } from './LiveSshViewport';
import { GoogleSignInButton } from './GoogleSignInButton';

interface TerminalViewportProps {
  tabs: TerminalTab[];
  activeTabId: string;
  machines: Record<string, HostMachine>;
  driveStatus: DriveConnectionStatus;
  driveUser: DriveUserSummary | null;
  driveStats: { fileCount: number; folderCount: number } | null;
  driveError: string | null;
  drivePromptOpen: boolean;
  driveMountTrigger: number;
  onConnectDrive: () => void;
  onSwitchDriveAccount: () => void;
  onMountLocalDrive: (files: FileList) => void;
  onSyncDrive: () => void;
  onDisconnectDrive: () => void;
  onDismissDrivePrompt: () => void;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onCreateTab: () => void;
  onNewSession: () => void;
  onLogout: () => void;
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
  onOpencodeUpdateMachine: (tabId: string, updatedMachine: HostMachine) => void;
  onCloseLiveSsh: (tabId: string, message?: string) => void;
  onLiveSshSaveKnownHost: (tabId: string, host: string, ip: string, fingerprint: string) => void;
  onLiveSshFallbackSimulated: (tabId: string, originalCommand: string) => void;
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
  driveStatus,
  driveUser,
  driveStats,
  driveError,
  drivePromptOpen,
  driveMountTrigger,
  onConnectDrive,
  onSwitchDriveAccount,
  onMountLocalDrive,
  onSyncDrive,
  onDisconnectDrive,
  onDismissDrivePrompt,
  onSelectTab,
  onCloseTab,
  onCreateTab,
  onNewSession,
  onLogout,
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
  onOpencodeUpdateMachine,
  onCloseLiveSsh,
  onLiveSshSaveKnownHost,
  onLiveSshFallbackSimulated,
}) => {
  const activeTab = tabs.find((t) => t.id === activeTabId) || tabs[0];
  const [inputValue, setInputValue] = useState<string>(() =>
    activeTab?.pendingInteraction?.kind === 'ssh-password'
      ? ''
      : readDraftMap(STORAGE_KEY_INPUT_DRAFTS)[activeTab?.id || ''] || ''
  );
  const [historyIndex, setHistoryIndex] = useState<number>(-1);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [reverseSearchActive, setReverseSearchActive] = useState(false);
  const [reverseSearchQuery, setReverseSearchQuery] = useState('');
  const [reverseSearchOffset, setReverseSearchOffset] = useState(0);

  // Editor / Pager local state
  const [editorDraft, setEditorDraft] = useState('');
  const [viSubMode, setViSubMode] = useState<'normal' | 'insert' | 'command'>('normal');
  const [exInput, setExInput] = useState('');
  const [editorNotice, setEditorNotice] = useState('');

  // Pager (`less` / `man`) local state
  const [pagerSearching, setPagerSearching] = useState(false);
  const [pagerSearchInput, setPagerSearchInput] = useState('');
  const [pagerQuery, setPagerQuery] = useState('');
  const [pagerMatchIdx, setPagerMatchIdx] = useState(0);
  const [pagerTopLine, setPagerTopLine] = useState(1);
  const [pagerHelpVisible, setPagerHelpVisible] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const exInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const pagerRef = useRef<HTMLDivElement>(null);
  const pagerSearchRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (driveMountTrigger > 0) {
      folderInputRef.current?.click();
    }
  }, [driveMountTrigger]);

  useEffect(() => {
    if (activeTab?.editor) {
      const isReadOnlyPager = activeTab.editor.mode === 'more' || activeTab.editor.mode === 'less';
      const draftKey = `${activeTab.id}:${activeTab.editor.filePath}`;
      const savedDraft = isReadOnlyPager ? undefined : readDraftMap(STORAGE_KEY_EDITOR_DRAFTS)[draftKey];
      setEditorDraft(typeof savedDraft === 'string' ? savedDraft : activeTab.editor.content);
      setViSubMode(activeTab.editor.mode === 'nano' ? 'insert' : 'normal');
      setExInput('');
      setPagerSearching(false);
      setPagerSearchInput('');
      setPagerQuery('');
      setPagerMatchIdx(0);
      setPagerTopLine(1);
      setPagerHelpVisible(false);
      setEditorNotice(
        activeTab.editor.mode === 'more'
          ? '--More-- (q: quit, Space/b/j/k: scroll, :!sh / :e file)'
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
    setReverseSearchActive(false);
    setReverseSearchQuery('');
    setReverseSearchOffset(0);
    const saved =
      activeTab?.pendingInteraction?.kind === 'ssh-password'
        ? ''
        : readDraftMap(STORAGE_KEY_INPUT_DRAFTS)[activeTabId] || '';
    setInputValue(saved);
    if (!activeTab?.editor && !activeTab?.blenderOpen && !activeTab?.opencodeOpen && !activeTab?.liveSsh) {
      inputRef.current?.focus();
    }
  }, [activeTabId, activeTab?.editor, activeTab?.blenderOpen, activeTab?.opencodeOpen, activeTab?.liveSsh]);

  useEffect(() => {
    if (!activeTab || activeTab.pendingInteraction?.kind === 'ssh-password') return;
    writeDraftValue(STORAGE_KEY_INPUT_DRAFTS, activeTab.id, inputValue);
  }, [inputValue, activeTab?.id, activeTab?.pendingInteraction]);

  useEffect(() => {
    if (!activeTab?.editor) return;
    if (activeTab.editor.mode === 'more' || activeTab.editor.mode === 'less') return;
    const draftKey = `${activeTab.id}:${activeTab.editor.filePath}`;
    if (editorDraft === activeTab.editor.content) {
      writeDraftValue(STORAGE_KEY_EDITOR_DRAFTS, draftKey, null);
    } else {
      writeDraftValue(STORAGE_KEY_EDITOR_DRAFTS, draftKey, editorDraft);
    }
  }, [editorDraft, activeTab?.id, activeTab?.editor]);

  useEffect(() => {
    if (activeTab?.editor?.mode === 'less') {
      if (pagerSearching) {
        pagerSearchRef.current?.focus();
      } else {
        pagerRef.current?.focus();
      }
    } else if (viSubMode === 'command') {
      exInputRef.current?.focus();
    } else if (activeTab?.editor) {
      textareaRef.current?.focus();
    }
  }, [viSubMode, activeTab?.editor, pagerSearching]);

  if (!activeTab) return null;

  const promptSegments = buildPromptSegments(activeTab, machines);
  const isPasswordPrompt = activeTab.pendingInteraction?.kind === 'ssh-password';
  const isFingerprintPrompt = activeTab.pendingInteraction?.kind === 'ssh-fingerprint';

  const reverseSearchMatches = reverseSearchActive
    ? [...activeTab.history]
        .reverse()
        .filter((h) => !reverseSearchQuery || h.toLowerCase().includes(reverseSearchQuery.toLowerCase()))
    : [];
  const reverseMatchedCmd =
    reverseSearchMatches.length > 0
      ? reverseSearchMatches[reverseSearchOffset % reverseSearchMatches.length]
      : '';

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const val = reverseSearchActive ? reverseMatchedCmd : inputValue;
    setReverseSearchActive(false);
    setReverseSearchQuery('');
    setReverseSearchOffset(0);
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
    if (activeTab.editor || activeTab.blenderOpen || activeTab.opencodeOpen || activeTab.liveSsh) return;
    const text = e.clipboardData?.getData('text');
    if (typeof text !== 'string' || text.length === 0) return;
    e.preventDefault();
    insertIntoCommandInput(text);
  };

  const handleContainerKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (activeTab.editor || activeTab.blenderOpen || activeTab.opencodeOpen || activeTab.liveSsh) return;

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

    if (reverseSearchActive) {
      if (e.ctrlKey && !e.shiftKey && !e.metaKey && key === 'r') {
        e.preventDefault();
        if (reverseSearchMatches.length > 0) {
          setReverseSearchOffset((o) => (o + 1) % reverseSearchMatches.length);
        }
        return;
      }
      if (e.ctrlKey && !e.shiftKey && !e.metaKey && (key === 'c' || key === 'g')) {
        e.preventDefault();
        setReverseSearchActive(false);
        setReverseSearchQuery('');
        setReverseSearchOffset(0);
        return;
      }
      if (e.key === 'Escape' || e.key === 'Tab' || e.key === 'ArrowRight') {
        e.preventDefault();
        if (reverseMatchedCmd) setInputValue(reverseMatchedCmd);
        setReverseSearchActive(false);
        setReverseSearchQuery('');
        setReverseSearchOffset(0);
        return;
      }
      if (e.key === 'Backspace') {
        e.preventDefault();
        setReverseSearchQuery((q) => q.slice(0, -1));
        setReverseSearchOffset(0);
        return;
      }
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setReverseSearchQuery((q) => q + e.key);
        setReverseSearchOffset(0);
        return;
      }
    }

    if (e.ctrlKey && !e.shiftKey && !e.metaKey && key === 'r') {
      if (activeTab.pendingInteraction) return;
      e.preventDefault();
      setReverseSearchActive(true);
      setReverseSearchQuery('');
      setReverseSearchOffset(0);
      return;
    }

    if (e.ctrlKey && !e.shiftKey && !e.metaKey && key === 'l') {
      e.preventDefault();
      onClearTab(activeTab.id);
      return;
    }

    if (e.ctrlKey && !e.shiftKey && !e.metaKey && key === 'a') {
      e.preventDefault();
      e.currentTarget.setSelectionRange(0, 0);
      return;
    }

    if (e.ctrlKey && !e.shiftKey && !e.metaKey && key === 'e') {
      e.preventDefault();
      const len = e.currentTarget.value.length;
      e.currentTarget.setSelectionRange(len, len);
      return;
    }

    if (e.ctrlKey && !e.shiftKey && !e.metaKey && key === 'u') {
      e.preventDefault();
      const pos = e.currentTarget.selectionStart ?? inputValue.length;
      setInputValue(inputValue.slice(pos));
      requestAnimationFrame(() => inputRef.current?.setSelectionRange(0, 0));
      return;
    }

    if (e.ctrlKey && !e.shiftKey && !e.metaKey && key === 'k') {
      e.preventDefault();
      const pos = e.currentTarget.selectionStart ?? inputValue.length;
      setInputValue(inputValue.slice(0, pos));
      return;
    }

    if (e.ctrlKey && !e.shiftKey && !e.metaKey && key === 'w') {
      e.preventDefault();
      const pos = e.currentTarget.selectionStart ?? inputValue.length;
      const before = inputValue.slice(0, pos).replace(/\s*\S+\s*$/, '');
      const after = inputValue.slice(pos);
      setInputValue(before + after);
      requestAnimationFrame(() => inputRef.current?.setSelectionRange(before.length, before.length));
      return;
    }

    if (e.ctrlKey && !e.shiftKey && !e.metaKey && key === 'd') {
      if (inputValue === '' && !activeTab.pendingInteraction) {
        e.preventDefault();
        onExecuteCommand(activeTab.id, 'exit');
      }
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
      const el = textareaRef.current;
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
      } else if (e.key === ' ' || e.key === 'PageDown') {
        e.preventDefault();
        if (el) el.scrollTop += Math.max(48, el.clientHeight - 48);
      } else if (e.key === 'b' || e.key === 'PageUp') {
        e.preventDefault();
        if (el) el.scrollTop -= Math.max(48, el.clientHeight - 48);
      } else if (e.key === 'j' || e.key === 'ArrowDown' || e.key === 'Enter') {
        e.preventDefault();
        if (el) el.scrollTop += 24;
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (el) el.scrollTop -= 24;
      } else if (e.key === 'g' || e.key === 'Home') {
        e.preventDefault();
        if (el) el.scrollTop = 0;
      } else if (e.key === 'G' || e.key === 'End') {
        e.preventDefault();
        if (el) el.scrollTop = el.scrollHeight;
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

        <div className="flex items-center gap-3 shrink-0">
          {driveStatus === 'connected' ? (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-emerald-400 whitespace-nowrap">
                Drive: {driveUser?.email || 'connected'}
                {driveUser?.source === 'folder' ? ' (local)' : ''}
                {driveStats ? ` (${driveStats.folderCount + driveStats.fileCount})` : ''}
              </span>
              <button
                type="button"
                onClick={
                  driveUser?.source === 'folder'
                    ? () => folderInputRef.current?.click()
                    : onSyncDrive
                }
                title={
                  driveUser?.source === 'folder'
                    ? 'Pick a different folder to mount at ~/drive'
                    : 'Refresh Google Drive files in ~/drive'
                }
                className="text-slate-400 hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {driveUser?.source === 'folder' ? 'Replace' : 'Sync'}
              </button>
              <button
                type="button"
                onClick={onSwitchDriveAccount}
                title="Connect a different Google Drive account"
                className="text-slate-400 hover:text-sky-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Switch
              </button>
              <button
                type="button"
                onClick={onDisconnectDrive}
                title="Disconnect Drive"
                className="text-slate-500 hover:text-rose-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Disconnect
              </button>
            </div>
          ) : driveStatus === 'connecting' || driveStatus === 'syncing' ? (
            <span className="text-amber-300 text-xs whitespace-nowrap">
              {driveStatus === 'connecting' ? 'Connecting Drive...' : 'Syncing Drive...'}
            </span>
          ) : (
            <div className="flex items-center gap-2 shrink-0">
              <GoogleSignInButton
                compact
                onClick={onConnectDrive}
                label={driveStatus === 'expired' ? 'Reconnect Google' : 'Sign in with Google'}
              />
              <button
                type="button"
                onClick={() => folderInputRef.current?.click()}
                title="Mount a local or synced Google Drive folder into ~/drive"
                className="px-2 py-1 rounded border border-slate-700/80 text-xs text-slate-300 hover:text-slate-100 hover:border-slate-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Mount Folder
              </button>
            </div>
          )}
          <input
            ref={folderInputRef}
            type="file"
            multiple
            className="hidden"
            {...({ webkitdirectory: '', directory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
            onChange={(e) => {
              const files = e.target.files;
              if (files && files.length > 0) {
                onMountLocalDrive(files);
              }
              e.target.value = '';
            }}
          />
          <span className="text-slate-700 select-none" aria-hidden="true">·</span>
          <button
            type="button"
            onClick={onNewSession}
            title="Start a fresh terminal session without the current screen"
            className="text-slate-400 hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            New Session
          </button>
          <span className="text-slate-700 select-none" aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => onClearTab(activeTab.id)}
            className="text-slate-500 hover:text-slate-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            clear
          </button>
          <span className="text-slate-700 select-none" aria-hidden="true">·</span>
          <button
            type="button"
            onClick={onLogout}
            className="text-slate-400 hover:text-rose-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Log Out
          </button>
        </div>
      </div>

      {(drivePromptOpen || driveError || driveStatus === 'expired') &&
        driveStatus !== 'connected' && (
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 bg-[#121824] border-b border-slate-800 text-xs shrink-0">
            <div className="min-w-0 space-y-0.5 flex-1">
              <div className="text-slate-200 font-medium">
                {driveStatus === 'expired'
                  ? 'Google Drive session expired'
                  : 'Connect your Drive to ~/drive'}
              </div>
              <div className={driveError ? 'text-rose-300' : 'text-slate-400'}>
                {driveError ||
                  'Sign in with any Google account or mount a synced/local Drive folder to browse files with ls, ls -al, cd, and cat.'}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <GoogleSignInButton
                compact
                onClick={onConnectDrive}
                loading={driveStatus === 'connecting' || driveStatus === 'syncing'}
                label="Sign in with Google"
              />
              <button
                type="button"
                onClick={() => folderInputRef.current?.click()}
                className="px-2.5 py-1.5 rounded border border-slate-700 text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
              >
                Mount Folder
              </button>
              <button
                type="button"
                onClick={onDismissDrivePrompt}
                className="px-2 py-1 text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

      {/* Blender 3D Viewport, OpenCode TUI, Live SSH PTY, Inline Pager / Vi / Nano, or Plain Terminal Scrollback */}
      {activeTab.blenderOpen ? (
        <BlenderViewport
          onQuit={() => onCloseBlender(activeTab.id)}
          onRenderFrame={() => onBlenderRender(activeTab.id)}
        />
      ) : activeTab.opencodeOpen ? (
        <OpencodeViewport
          machines={machines}
          activeTab={activeTab}
          onUpdateMachine={(updated) => onOpencodeUpdateMachine(activeTab.id, updated)}
          onQuit={() => onCloseOpencode(activeTab.id)}
        />
      ) : activeTab.liveSsh ? (
        <LiveSshViewport
          session={activeTab.liveSsh}
          onSaveKnownHost={(host, ip, fp) => onLiveSshSaveKnownHost(activeTab.id, host, ip, fp)}
          onFallbackToSimulated={() =>
            onLiveSshFallbackSimulated(activeTab.id, activeTab.liveSsh?.originalCommand || '')
          }
          onClose={(msg) => onCloseLiveSsh(activeTab.id, msg)}
        />
      ) : activeTab.editor?.mode === 'less' ? (
        (() => {
          const pagerLines = activeTab.editor.content.split('\n');
          const lowerQ = pagerQuery.trim().toLowerCase();
          const matchedLineIndices: number[] = [];
          if (lowerQ) {
            pagerLines.forEach((ln, idx) => {
              if (ln.toLowerCase().includes(lowerQ)) matchedLineIndices.push(idx);
            });
          }
          const activeMatchLine =
            matchedLineIndices.length > 0
              ? matchedLineIndices[pagerMatchIdx % matchedLineIndices.length]
              : -1;

          const jumpToMatch = (targetIdx: number) => {
            if (matchedLineIndices.length === 0) return;
            const norm = ((targetIdx % matchedLineIndices.length) + matchedLineIndices.length) % matchedLineIndices.length;
            setPagerMatchIdx(norm);
            const lineIndex = matchedLineIndices[norm];
            const el = pagerRef.current;
            if (el) {
              const targetTop = Math.max(0, lineIndex * 22 - el.clientHeight / 3);
              el.scrollTop = targetTop;
            }
          };

          const handleLessKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
            if (pagerSearching) return;
            if (e.ctrlKey || e.metaKey) {
              if (e.ctrlKey && e.key.toLowerCase() === 'c') {
                const sel = window.getSelection()?.toString() || '';
                if (sel) {
                  navigator.clipboard?.writeText(sel).catch(() => {});
                  return;
                }
              } else {
                return;
              }
            }
            const el = pagerRef.current;
            if (e.key === 'q' || e.key === 'Escape') {
              e.preventDefault();
              onCloseEditor(activeTab.id);
            } else if (e.key === '/') {
              e.preventDefault();
              setPagerSearchInput(pagerQuery);
              setPagerSearching(true);
            } else if (e.key === 'h') {
              e.preventDefault();
              setPagerHelpVisible((v) => !v);
            } else if (e.key === 'n' && matchedLineIndices.length > 0) {
              e.preventDefault();
              jumpToMatch(pagerMatchIdx + 1);
            } else if (e.key === 'N' && matchedLineIndices.length > 0) {
              e.preventDefault();
              jumpToMatch(pagerMatchIdx - 1);
            } else if (e.key === ' ' || e.key === 'PageDown' || e.key === 'f') {
              e.preventDefault();
              if (el) el.scrollTop += Math.max(44, el.clientHeight - 44);
            } else if (e.key === 'b' || e.key === 'PageUp') {
              e.preventDefault();
              if (el) el.scrollTop -= Math.max(44, el.clientHeight - 44);
            } else if (e.key === 'd') {
              e.preventDefault();
              if (el) el.scrollTop += Math.max(22, Math.floor(el.clientHeight / 2));
            } else if (e.key === 'u') {
              e.preventDefault();
              if (el) el.scrollTop -= Math.max(22, Math.floor(el.clientHeight / 2));
            } else if (e.key === 'j' || e.key === 'ArrowDown' || e.key === 'Enter') {
              e.preventDefault();
              if (el) el.scrollTop += 22;
            } else if (e.key === 'k' || e.key === 'ArrowUp') {
              e.preventDefault();
              if (el) el.scrollTop -= 22;
            } else if (e.key === 'g' || e.key === 'Home') {
              e.preventDefault();
              if (el) el.scrollTop = 0;
            } else if (e.key === 'G' || e.key === 'End') {
              e.preventDefault();
              if (el) el.scrollTop = el.scrollHeight;
            }
          };

          const renderHighlightedLine = (line: string, lineIdx: number) => {
            const isSectionHeader = /^(NAME|SYNOPSIS|DESCRIPTION|OPTIONS|EXAMPLES|EXIT STATUS|SEE ALSO)$/.test(
              line.trim()
            );
            const isBanner = lineIdx === 0 || lineIdx === pagerLines.length - 1;
            const isMatchedLine = lowerQ && line.toLowerCase().includes(lowerQ);

            if (!isMatchedLine || !lowerQ) {
              return (
                <span
                  className={
                    isSectionHeader
                      ? 'font-semibold text-sky-300'
                      : isBanner
                      ? 'font-semibold text-slate-300'
                      : 'text-slate-200'
                  }
                >
                  {line || ' '}
                </span>
              );
            }

            const lowerLine = line.toLowerCase();
            const parts: React.ReactNode[] = [];
            let pos = 0;
            let k = 0;
            while (pos < line.length) {
              const found = lowerLine.indexOf(lowerQ, pos);
              if (found === -1) {
                parts.push(<span key={k++}>{line.slice(pos)}</span>);
                break;
              }
              if (found > pos) {
                parts.push(<span key={k++}>{line.slice(pos, found)}</span>);
              }
              parts.push(
                <mark
                  key={k++}
                  className={
                    lineIdx === activeMatchLine
                      ? 'bg-amber-400 text-slate-950 rounded-xs px-0.5'
                      : 'bg-amber-500/30 text-amber-200 rounded-xs'
                  }
                >
                  {line.slice(found, found + lowerQ.length)}
                </mark>
              );
              pos = found + lowerQ.length;
            }
            return <span className={isSectionHeader ? 'font-semibold text-sky-300' : 'text-slate-200'}>{parts}</span>;
          };

          return (
            <div className="flex flex-1 flex-col min-h-0 font-mono text-[13px]">
              <div
                ref={pagerRef}
                tabIndex={0}
                onKeyDown={handleLessKeyDown}
                onScroll={(e) => {
                  const top = Math.max(1, Math.floor(e.currentTarget.scrollTop / 22) + 1);
                  setPagerTopLine(Math.min(pagerLines.length, top));
                }}
                onClick={() => {
                  const sel = window.getSelection();
                  if (!sel || sel.isCollapsed || sel.toString().length === 0) {
                    pagerRef.current?.focus();
                  }
                }}
                className="flex-1 overflow-y-auto p-4 bg-[#0A0D12] select-text focus:outline-none leading-[22px]"
              >
                <div className="whitespace-pre font-mono">
                  {pagerLines.map((line, idx) => (
                    <div key={idx} className="min-h-[22px]">
                      {renderHighlightedLine(line, idx)}
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-4 px-4 py-2 bg-[#111620] border-t border-slate-800 text-xs shrink-0">
                {pagerSearching ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const q = pagerSearchInput.trim();
                      setPagerQuery(q);
                      setPagerSearching(false);
                      if (q) {
                        const qLow = q.toLowerCase();
                        const firstHit = pagerLines.findIndex((ln) => ln.toLowerCase().includes(qLow));
                        if (firstHit !== -1) {
                          setPagerMatchIdx(0);
                          if (pagerRef.current) {
                            pagerRef.current.scrollTop = Math.max(
                              0,
                              firstHit * 22 - pagerRef.current.clientHeight / 3
                            );
                          }
                        }
                      }
                    }}
                    className="flex items-center flex-1 gap-1"
                  >
                    <span className="text-amber-300">/</span>
                    <input
                      ref={pagerSearchRef}
                      type="text"
                      value={pagerSearchInput}
                      onChange={(e) => setPagerSearchInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          e.preventDefault();
                          setPagerSearching(false);
                        }
                      }}
                      placeholder="Search manual page (Enter to jump, Esc to cancel)"
                      autoFocus
                      className="flex-1 bg-transparent text-slate-100 focus:outline-none"
                    />
                  </form>
                ) : (
                  <span className="text-slate-300 truncate tabular-nums">
                    {pagerHelpVisible
                      ? 'Keys: Space/b page, j/k line, g/G top/bottom, /pattern search, n/N next/prev, q quit'
                      : `${activeTab.editor.title || activeTab.editor.filePath}  line ${pagerTopLine}/${pagerLines.length}${
                          lowerQ
                            ? `  [${matchedLineIndices.length} match${matchedLineIndices.length === 1 ? '' : 'es'}]`
                            : ''
                        }  (press h for help or q to quit)`}
                  </span>
                )}

                <div className="flex items-center gap-3 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setPagerSearchInput(pagerQuery);
                      setPagerSearching(true);
                    }}
                    className="text-slate-400 hover:text-slate-200"
                  >
                    Search (/)
                  </button>
                  <button
                    type="button"
                    onClick={() => onCloseEditor(activeTab.id)}
                    className="text-slate-300 hover:text-white font-medium"
                  >
                    Quit (q)
                  </button>
                </div>
              </div>
            </div>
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
              ) : reverseSearchActive ? (
                <span className="text-amber-300">
                  {`(${reverseMatchedCmd ? 'bck-i-search' : 'failing bck-i-search'}) \`${reverseSearchQuery}': `}
                </span>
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
              value={reverseSearchActive ? reverseMatchedCmd : inputValue}
              readOnly={reverseSearchActive}
              onChange={(e) => {
                if (!reverseSearchActive) setInputValue(e.target.value);
              }}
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
