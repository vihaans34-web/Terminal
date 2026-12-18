import React, { useEffect, useMemo, useRef, useState } from 'react';
import { HostMachine, TerminalTab, VfsNode } from '../types/terminal';
import { executeShellInput, getActiveFrame } from '../engine/shell';
import { normalizePath, resolveNode, resolveParentDir, writeFileAtPath } from '../engine/vfs';

export type OpencodeThemeId = 'default' | 'tokyonight' | 'catppuccin';
export type OpencodeMode = 'build' | 'plan';

interface OpencodeTheme {
  id: OpencodeThemeId;
  label: string;
  bg: string;
  surface: string;
  elevated: string;
  border: string;
  text: string;
  muted: string;
  blue: string;
  green: string;
  amber: string;
  red: string;
  diffAddBg: string;
  diffDelBg: string;
}

const THEMES: Record<OpencodeThemeId, OpencodeTheme> = {
  default: {
    id: 'default',
    label: 'default',
    bg: '#0a0d12',
    surface: '#10151f',
    elevated: '#171f2e',
    border: '#253044',
    text: '#e2e8f0',
    muted: '#7d8ca3',
    blue: '#38bdf8',
    green: '#34d399',
    amber: '#fbbf24',
    red: '#fb7185',
    diffAddBg: 'rgba(52, 211, 153, 0.12)',
    diffDelBg: 'rgba(251, 113, 133, 0.12)',
  },
  tokyonight: {
    id: 'tokyonight',
    label: 'tokyonight',
    bg: '#1a1b26',
    surface: '#16161e',
    elevated: '#24283b',
    border: '#292e42',
    text: '#c0caf5',
    muted: '#737aa2',
    blue: '#7aa2f7',
    green: '#9ece6a',
    amber: '#e0af68',
    red: '#f7768e',
    diffAddBg: 'rgba(158, 206, 106, 0.14)',
    diffDelBg: 'rgba(247, 118, 142, 0.14)',
  },
  catppuccin: {
    id: 'catppuccin',
    label: 'catppuccin',
    bg: '#1e1e2e',
    surface: '#181825',
    elevated: '#313244',
    border: '#45475a',
    text: '#cdd6f4',
    muted: '#9399b2',
    blue: '#89b4fa',
    green: '#a6e3a1',
    amber: '#f9e2af',
    red: '#f38ba8',
    diffAddBg: 'rgba(166, 227, 161, 0.14)',
    diffDelBg: 'rgba(243, 139, 168, 0.14)',
  },
};

const BASE_MODELS = [
  { id: 'anthropic/claude-fable-5-2', label: 'claude-fable-5-2', ratePer1k: 0.003 },
  { id: 'anthropic/claude-sonnet-5-5', label: 'claude-sonnet-5-5', ratePer1k: 0.0025 },
  { id: 'openai/gpt-6.3-astra', label: 'gpt-6.3-astra', ratePer1k: 0.0025 },
  { id: 'google/gemini-4-neon', label: 'gemini-4-neon', ratePer1k: 0.0018 },
  { id: 'google/gemini-helium', label: 'gemini-helium', ratePer1k: 0.0005 },
  { id: 'local/workspace-inspector', label: 'workspace-inspector', ratePer1k: 0 },
];

const BIG_PICKLE_MODEL = {
  id: 'opencode/big-pickle',
  label: 'Big Pickle',
  ratePer1k: 0,
};

interface DiffLine {
  type: 'context' | 'add' | 'del';
  oldLine?: number;
  newLine?: number;
  text: string;
}

interface TimelineItem {
  id: string;
  kind: 'user' | 'assistant' | 'tool' | 'diff' | 'error';
  text?: string;
  mode?: OpencodeMode;
  toolName?: string;
  toolTarget?: string;
  toolOutput?: string;
  filePath?: string;
  diffLines?: DiffLine[];
  additions?: number;
  deletions?: number;
  timestamp: string;
}

interface ModifiedFileRecord {
  path: string;
  additions: number;
  deletions: number;
}

interface UndoAction {
  absPath: string;
  beforeContent: string | null;
  afterContent: string | null;
}

interface OpencodeSession {
  id: string;
  title: string;
  updatedAt: string;
  items: TimelineItem[];
  tokens: number;
  cost: number;
  modifiedFiles: ModifiedFileRecord[];
  undoStack: UndoAction[];
  redoStack: UndoAction[];
}

interface OpencodeViewportProps {
  machines: Record<string, HostMachine>;
  activeTab: TerminalTab;
  onUpdateMachine: (updatedMachine: HostMachine) => void;
  onQuit: () => void;
}

const SLASH_COMMANDS = [
  { cmd: '/models', desc: 'Select or inspect active model' },
  { cmd: '/sessions', desc: 'List, switch, or create session' },
  { cmd: '/init', desc: 'Analyze directory and write AGENTS.md' },
  { cmd: '/themes', desc: 'Switch TUI theme (default, tokyonight, catppuccin)' },
  { cmd: '/undo', desc: 'Revert last file edit in workspace' },
  { cmd: '/redo', desc: 'Re-apply last reverted file edit' },
  { cmd: '/clear', desc: 'Clear current timeline' },
  { cmd: '/help', desc: 'Show OpenCode shortcuts and commands' },
  { cmd: '/exit', desc: 'Exit OpenCode and return to terminal' },
];

const STORAGE_KEY_OPENCODE = 'opencode_tui_workspace_v1';

function nowTime(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function computeInlineDiff(before: string | null, after: string | null): {
  lines: DiffLine[];
  additions: number;
  deletions: number;
} {
  const oldLines = before === null ? [] : before.replace(/\n$/, '').split('\n');
  const newLines = after === null ? [] : after.replace(/\n$/, '').split('\n');
  const lines: DiffLine[] = [];
  let additions = 0;
  let deletions = 0;

  let i = 0;
  let j = 0;
  while (i < oldLines.length || j < newLines.length) {
    if (i < oldLines.length && j < newLines.length && oldLines[i] === newLines[j]) {
      lines.push({ type: 'context', oldLine: i + 1, newLine: j + 1, text: oldLines[i] });
      i++;
      j++;
    } else {
      const nextMatchInNew =
        i < oldLines.length ? newLines.indexOf(oldLines[i], j) : -1;
      const nextMatchInOld =
        j < newLines.length ? oldLines.indexOf(newLines[j], i) : -1;

      if (i < oldLines.length && (nextMatchInNew === -1 || (nextMatchInOld !== -1 && nextMatchInOld - i <= nextMatchInNew - j))) {
        lines.push({ type: 'del', oldLine: i + 1, text: oldLines[i] });
        deletions++;
        i++;
      } else if (j < newLines.length) {
        lines.push({ type: 'add', newLine: j + 1, text: newLines[j] });
        additions++;
        j++;
      }
    }
  }

  return { lines, additions, deletions };
}

function collectVfsFiles(
  machine: HostMachine,
  baseDir: string,
  maxFiles = 40
): string[] {
  const rootNode = resolveNode(machine.root, baseDir, true);
  if (!rootNode || rootNode.type !== 'dir') return [];
  const results: string[] = [];

  const walk = (node: VfsNode, rel: string, depth: number) => {
    if (results.length >= maxFiles || depth > 3) return;
    if (node.type === 'dir') {
      if (node.name === '.git' && rel) return;
      const children = Object.values(node.children).sort((a, b) => a.name.localeCompare(b.name));
      for (const child of children) {
        const nextRel = rel ? `${rel}/${child.name}` : child.name;
        if (child.type === 'file') {
          results.push(nextRel);
        } else if (child.type === 'dir') {
          results.push(`${nextRel}/`);
          walk(child, nextRel, depth + 1);
        }
      }
    }
  };

  walk(rootNode, '', 0);
  return results;
}

function createFreshSession(cwd: string, hostName: string, fileCount: number): OpencodeSession {
  return {
    id: `sess-${Date.now().toString(36)}`,
    title: `${cwd === '/' ? '/' : cwd.split('/').pop() || cwd} (${hostName})`,
    updatedAt: nowTime(),
    tokens: 340,
    cost: 0.001,
    modifiedFiles: [],
    undoStack: [],
    redoStack: [],
    items: [
      {
        id: 'welcome-tool',
        kind: 'tool',
        toolName: 'list',
        toolTarget: cwd,
        toolOutput: `Indexed ${fileCount} entry(ies) in ${cwd}`,
        timestamp: nowTime(),
      },
      {
        id: 'welcome-msg',
        kind: 'assistant',
        text: `Ready in ${cwd}. Use /init to generate AGENTS.md, @file to reference files, !cmd for shell commands, Tab to switch Build/Plan, or Ctrl+P for the command palette.`,
        timestamp: nowTime(),
      },
    ],
  };
}

export const OpencodeViewport: React.FC<OpencodeViewportProps> = ({
  machines,
  activeTab,
  onUpdateMachine,
  onQuit,
}) => {
  const frame = getActiveFrame(activeTab);
  const machine = machines[frame.machineId];
  const userObj = machine.users[frame.user];
  const home = userObj?.home || `/home/${frame.user}`;
  const group = userObj?.group || 'staff';
  const cwd = frame.cwd;

  const vfsFiles = useMemo(() => collectVfsFiles(machine, cwd), [machine, cwd]);
  const gitActive = Boolean(resolveNode(machine.root, `${cwd === '/' ? '' : cwd}/.git`, true));

  const opencodeConfig = useMemo(() => {
    const cfgNode = resolveNode(machine.root, `${home}/.config/opencode/opencode.json`, true);
    if (cfgNode && cfgNode.type === 'file') {
      try {
        const parsed = JSON.parse(cfgNode.content) as {
          model?: string;
          provider?: { opencode?: { models?: Record<string, unknown> } };
        };
        const hasBigPickle =
          parsed.model === BIG_PICKLE_MODEL.id ||
          Boolean(parsed.provider?.opencode?.models?.['big-pickle']);
        return {
          configuredModel: typeof parsed.model === 'string' ? parsed.model : undefined,
          hasBigPickle,
        };
      } catch {
        // Ignore malformed config
      }
    }
    return { configuredModel: undefined, hasBigPickle: false };
  }, [machine, home]);

  const availableModels = useMemo(
    () => (opencodeConfig.hasBigPickle ? [BIG_PICKLE_MODEL, ...BASE_MODELS] : BASE_MODELS),
    [opencodeConfig.hasBigPickle]
  );

  const [persistedInit] = useState(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_OPENCODE);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.sessions) && parsed.sessions.length > 0) {
          return parsed as {
            themeId: OpencodeThemeId;
            mode: OpencodeMode;
            modelId: string;
            sidebarOpen: boolean;
            sessions: OpencodeSession[];
            activeSessionId: string;
          };
        }
      }
    } catch {
      // Ignore parse errors
    }
    const initialSess = createFreshSession(cwd, machine.hostname, vfsFiles.length);
    return {
      themeId: 'tokyonight' as OpencodeThemeId,
      mode: 'build' as OpencodeMode,
      modelId: opencodeConfig.configuredModel || BASE_MODELS[0].id,
      sidebarOpen: typeof window !== 'undefined' ? window.innerWidth >= 768 : true,
      sessions: [initialSess],
      activeSessionId: initialSess.id,
    };
  });

  const [themeId, setThemeId] = useState<OpencodeThemeId>(persistedInit.themeId);
  const [mode, setMode] = useState<OpencodeMode>(persistedInit.mode);
  const [modelId, setModelId] = useState<string>(
    opencodeConfig.configuredModel &&
      (opencodeConfig.configuredModel === BIG_PICKLE_MODEL.id ||
        BASE_MODELS.some((m) => m.id === opencodeConfig.configuredModel))
      ? opencodeConfig.configuredModel
      : persistedInit.modelId
  );
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(persistedInit.sidebarOpen);
  const [sessions, setSessions] = useState<OpencodeSession[]>(persistedInit.sessions);
  const [activeSessionId, setActiveSessionId] = useState<string>(persistedInit.activeSessionId);

  const [input, setInput] = useState('');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [paletteIndex, setPaletteIndex] = useState(0);
  const [pickerIndex, setPickerIndex] = useState(0);

  const timelineRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const paletteInputRef = useRef<HTMLInputElement>(null);

  const activeSession =
    sessions.find((s) => s.id === activeSessionId) || sessions[0];
  const theme = THEMES[themeId] || THEMES.default;
  const activeModel =
    availableModels.find((m) => m.id === modelId) || availableModels[0];

  const selectModel = (nextModelId: string) => {
    setModelId(nextModelId);
    const cfgPath = `${home}/.config/opencode/opencode.json`;
    const cfgNode = resolveNode(machine.root, cfgPath, true);
    const cloned = JSON.parse(JSON.stringify(machine)) as HostMachine;
    let parsedCfg: Record<string, unknown> = {
      $schema: 'https://opencode.ai/config.json',
      theme: 'dark',
      autoupdate: true,
    };
    if (cfgNode && cfgNode.type === 'file') {
      try {
        const parsed = JSON.parse(cfgNode.content);
        if (parsed && typeof parsed === 'object') {
          parsedCfg = parsed as Record<string, unknown>;
        }
      } catch {
        // Ignore parse error
      }
    }
    parsedCfg.model = nextModelId;
    writeFileAtPath(
      cloned,
      cfgPath,
      JSON.stringify(parsedCfg, null, 2) + '\n',
      frame.user,
      group,
      false,
      '0644'
    );
    onUpdateMachine(cloned);
  };

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY_OPENCODE,
        JSON.stringify({
          themeId,
          mode,
          modelId,
          sidebarOpen,
          sessions: sessions.map((s) => ({
            ...s,
            items: s.items.slice(-200),
          })),
          activeSessionId,
        })
      );
    } catch {
      // Ignore quota errors
    }
  }, [themeId, mode, modelId, sidebarOpen, sessions, activeSessionId]);

  useEffect(() => {
    if (timelineRef.current) {
      timelineRef.current.scrollTop = timelineRef.current.scrollHeight;
    }
  }, [activeSession.items.length, activeSessionId]);

  useEffect(() => {
    if (paletteOpen) {
      paletteInputRef.current?.focus();
    } else {
      inputRef.current?.focus();
    }
  }, [paletteOpen]);

  // Detect slash popup or @ file autocomplete
  const atMatch = useMemo(() => {
    const m = input.match(/(?:^|\s)@([^\s]*)$/);
    return m ? m[1] : null;
  }, [input]);

  const slashSuggestions = useMemo(() => {
    if (!input.startsWith('/') || input.includes(' ')) return [];
    const q = input.toLowerCase();
    return SLASH_COMMANDS.filter((c) => c.cmd.startsWith(q));
  }, [input]);

  const atSuggestions = useMemo(() => {
    if (atMatch === null) return [];
    const q = atMatch.toLowerCase();
    return vfsFiles.filter((f) => f.toLowerCase().includes(q)).slice(0, 10);
  }, [atMatch, vfsFiles]);

  useEffect(() => {
    setPickerIndex(0);
  }, [slashSuggestions.length, atSuggestions.length]);

  const lspServers = useMemo(() => {
    const hasTs = vfsFiles.some((f) => f.endsWith('.ts') || f.endsWith('.tsx') || f.endsWith('.js'));
    const hasSh = vfsFiles.some((f) => f.endsWith('.sh') || f.endsWith('.bash'));
    const hasJson = vfsFiles.some((f) => f.endsWith('.json'));
    return [
      { name: 'typescript-ls', status: hasTs ? 'ready' : 'idle' },
      { name: 'bash-ls', status: hasSh ? 'ready' : 'idle' },
      { name: 'json-ls', status: hasJson ? 'ready' : 'ready' },
    ];
  }, [vfsFiles]);

  const updateActiveSession = (updater: (s: OpencodeSession) => OpencodeSession) => {
    setSessions((prev) =>
      prev.map((s) => (s.id === activeSession.id ? updater(s) : s))
    );
  };

  const applyFileWriteWithDiff = (
    absPath: string,
    nextContent: string,
    toolName: 'write' | 'edit',
    summaryText: string
  ) => {
    const cloned = JSON.parse(JSON.stringify(machine)) as HostMachine;
    const prevNode = resolveNode(cloned.root, absPath, true);
    const beforeContent = prevNode && prevNode.type === 'file' ? prevNode.content : null;

    const err = writeFileAtPath(cloned, absPath, nextContent, frame.user, group, false, '0644');
    if (err) {
      updateActiveSession((s) => ({
        ...s,
        items: [
          ...s.items,
          { id: `err-${Date.now()}`, kind: 'error', text: err, timestamp: nowTime() },
        ],
      }));
      return;
    }

    onUpdateMachine(cloned);
    const diff = computeInlineDiff(beforeContent, nextContent);
    const relLabel = absPath.startsWith(cwd + '/') ? absPath.slice(cwd.length + 1) : absPath;

    updateActiveSession((s) => {
      const existingMod = s.modifiedFiles.filter((f) => f.path !== relLabel);
      const nextMod: ModifiedFileRecord[] = [
        { path: relLabel, additions: diff.additions, deletions: diff.deletions },
        ...existingMod,
      ];
      const addedTokens = Math.max(120, Math.ceil(nextContent.length / 3));
      const addedCost = Number(((addedTokens / 1000) * activeModel.ratePer1k).toFixed(5));
      return {
        ...s,
        updatedAt: nowTime(),
        tokens: s.tokens + addedTokens,
        cost: Number((s.cost + addedCost).toFixed(5)),
        modifiedFiles: nextMod,
        undoStack: [...s.undoStack, { absPath, beforeContent, afterContent: nextContent }],
        redoStack: [],
        items: [
          ...s.items,
          {
            id: `tool-${Date.now()}`,
            kind: 'tool',
            toolName,
            toolTarget: relLabel,
            toolOutput: `${beforeContent === null ? 'Created' : 'Updated'} ${relLabel} (+${diff.additions} / -${diff.deletions})`,
            timestamp: nowTime(),
          },
          {
            id: `diff-${Date.now() + 1}`,
            kind: 'diff',
            filePath: relLabel,
            diffLines: diff.lines,
            additions: diff.additions,
            deletions: diff.deletions,
            timestamp: nowTime(),
          },
          {
            id: `asst-${Date.now() + 2}`,
            kind: 'assistant',
            text: summaryText,
            timestamp: nowTime(),
          },
        ],
      };
    });
  };

  const runUndo = () => {
    const last = activeSession.undoStack[activeSession.undoStack.length - 1];
    if (!last) {
      updateActiveSession((s) => ({
        ...s,
        items: [
          ...s.items,
          { id: `asst-${Date.now()}`, kind: 'assistant', text: 'Nothing to undo in this session.', timestamp: nowTime() },
        ],
      }));
      return;
    }

    const cloned = JSON.parse(JSON.stringify(machine)) as HostMachine;
    if (last.beforeContent === null) {
      const pInfo = resolveParentDir(cloned.root, last.absPath);
      if (pInfo) delete pInfo.parent.children[pInfo.name];
    } else {
      writeFileAtPath(cloned, last.absPath, last.beforeContent, frame.user, group, false, '0644');
    }
    onUpdateMachine(cloned);

    const diff = computeInlineDiff(last.afterContent, last.beforeContent);
    const relLabel = last.absPath.startsWith(cwd + '/') ? last.absPath.slice(cwd.length + 1) : last.absPath;

    updateActiveSession((s) => ({
      ...s,
      undoStack: s.undoStack.slice(0, -1),
      redoStack: [...s.redoStack, last],
      modifiedFiles:
        last.beforeContent === null
          ? s.modifiedFiles.filter((f) => f.path !== relLabel)
          : s.modifiedFiles,
      items: [
        ...s.items,
        {
          id: `tool-undo-${Date.now()}`,
          kind: 'tool',
          toolName: 'undo',
          toolTarget: relLabel,
          toolOutput: `Reverted ${relLabel}`,
          timestamp: nowTime(),
        },
        {
          id: `diff-undo-${Date.now() + 1}`,
          kind: 'diff',
          filePath: relLabel,
          diffLines: diff.lines,
          additions: diff.additions,
          deletions: diff.deletions,
          timestamp: nowTime(),
        },
      ],
    }));
  };

  const runRedo = () => {
    const last = activeSession.redoStack[activeSession.redoStack.length - 1];
    if (!last || last.afterContent === null) {
      updateActiveSession((s) => ({
        ...s,
        items: [
          ...s.items,
          { id: `asst-${Date.now()}`, kind: 'assistant', text: 'Nothing to redo in this session.', timestamp: nowTime() },
        ],
      }));
      return;
    }

    const cloned = JSON.parse(JSON.stringify(machine)) as HostMachine;
    writeFileAtPath(cloned, last.absPath, last.afterContent, frame.user, group, false, '0644');
    onUpdateMachine(cloned);

    const diff = computeInlineDiff(last.beforeContent, last.afterContent);
    const relLabel = last.absPath.startsWith(cwd + '/') ? last.absPath.slice(cwd.length + 1) : last.absPath;

    updateActiveSession((s) => ({
      ...s,
      redoStack: s.redoStack.slice(0, -1),
      undoStack: [...s.undoStack, last],
      modifiedFiles: [
        { path: relLabel, additions: diff.additions, deletions: diff.deletions },
        ...s.modifiedFiles.filter((f) => f.path !== relLabel),
      ],
      items: [
        ...s.items,
        {
          id: `tool-redo-${Date.now()}`,
          kind: 'tool',
          toolName: 'redo',
          toolTarget: relLabel,
          toolOutput: `Re-applied ${relLabel}`,
          timestamp: nowTime(),
        },
        {
          id: `diff-redo-${Date.now() + 1}`,
          kind: 'diff',
          filePath: relLabel,
          diffLines: diff.lines,
          additions: diff.additions,
          deletions: diff.deletions,
          timestamp: nowTime(),
        },
      ],
    }));
  };

  const runInitCommand = () => {
    const cwdNode = resolveNode(machine.root, cwd, true);
    const entries =
      cwdNode && cwdNode.type === 'dir' ? Object.values(cwdNode.children).sort((a, b) => a.name.localeCompare(b.name)) : [];
    const doc = [
      `# AGENTS.md`,
      ``,
      `Repository guidance for OpenCode in \`${cwd}\` on \`${machine.hostname}\`.`,
      ``,
      `## Project Layout`,
      ...(entries.length > 0
        ? entries.map((e) => `- \`${e.name}${e.type === 'dir' ? '/' : ''}\` (${e.mode})`)
        : [`- (empty directory)`]),
      ``,
      `## Conventions`,
      `- Active mode: ${mode}`,
      `- Verify changes with local inspection before finalizing edits.`,
      ``,
    ].join('\n');

    const absOut = cwd === '/' ? '/AGENTS.md' : `${cwd}/AGENTS.md`;
    applyFileWriteWithDiff(absOut, doc, 'write', `Initialized ${absOut} for OpenCode workspace context.`);
  };

  const createNewSession = () => {
    const next = createFreshSession(cwd, machine.hostname, vfsFiles.length);
    setSessions((prev) => [next, ...prev]);
    setActiveSessionId(next.id);
  };

  const executePromptOrCommand = (rawInput: string) => {
    const raw = rawInput.trim();
    if (!raw) return;

    const userItem: TimelineItem = {
      id: `user-${Date.now()}`,
      kind: 'user',
      text: raw,
      mode,
      timestamp: nowTime(),
    };

    if (raw === '/exit' || raw === '/quit' || raw === '/q') {
      onQuit();
      return;
    }

    if (raw === '/clear') {
      updateActiveSession((s) => ({ ...s, items: [] }));
      return;
    }

    if (raw === '/undo') {
      updateActiveSession((s) => ({ ...s, items: [...s.items, userItem] }));
      runUndo();
      return;
    }

    if (raw === '/redo') {
      updateActiveSession((s) => ({ ...s, items: [...s.items, userItem] }));
      runRedo();
      return;
    }

    if (raw === '/init') {
      updateActiveSession((s) => ({ ...s, items: [...s.items, userItem] }));
      runInitCommand();
      return;
    }

    if (raw === '/models' || raw.startsWith('/models ')) {
      const arg = raw.slice('/models'.length).trim();
      if (arg) {
        const match = availableModels.find(
          (m) => m.id.toLowerCase().includes(arg.toLowerCase()) || m.label.toLowerCase().includes(arg.toLowerCase())
        );
        if (match) {
          selectModel(match.id);
          updateActiveSession((s) => ({
            ...s,
            items: [
              ...s.items,
              userItem,
              { id: `m-${Date.now()}`, kind: 'assistant', text: `Switched model to \`${match.id}\` (${match.label}).`, timestamp: nowTime() },
            ],
          }));
          return;
        }
      }
      updateActiveSession((s) => ({
        ...s,
        items: [
          ...s.items,
          userItem,
          {
            id: `models-${Date.now()}`,
            kind: 'assistant',
            text:
              `Available models (use \`/models <name>\` or Ctrl+P to switch):\n` +
              availableModels
                .map((m) => `${m.id === activeModel.id ? '●' : '○'} ${m.id}${m.id === BIG_PICKLE_MODEL.id ? ' (Big Pickle)' : ''}`)
                .join('\n'),
            timestamp: nowTime(),
          },
        ],
      }));
      return;
    }

    if (raw === '/themes' || raw.startsWith('/themes ') || raw.startsWith('/theme ')) {
      const arg = raw.replace(/^\/themes?\s*/, '').trim().toLowerCase() as OpencodeThemeId;
      if (arg && THEMES[arg]) {
        setThemeId(arg);
        updateActiveSession((s) => ({
          ...s,
          items: [
            ...s.items,
            userItem,
            { id: `th-${Date.now()}`, kind: 'assistant', text: `Theme set to \`${arg}\`.`, timestamp: nowTime() },
          ],
        }));
        return;
      }
      const order: OpencodeThemeId[] = ['default', 'tokyonight', 'catppuccin'];
      const nextTheme = order[(order.indexOf(themeId) + 1) % order.length];
      setThemeId(nextTheme);
      updateActiveSession((s) => ({
        ...s,
        items: [
          ...s.items,
          userItem,
          {
            id: `th-${Date.now()}`,
            kind: 'assistant',
            text: `Switched theme to \`${nextTheme}\` (available: default, tokyonight, catppuccin).`,
            timestamp: nowTime(),
          },
        ],
      }));
      return;
    }

    if (raw === '/sessions' || raw.startsWith('/sessions ')) {
      const arg = raw.slice('/sessions'.length).trim();
      if (arg === 'new') {
        createNewSession();
        return;
      }
      const matched = sessions.find((s) => s.id === arg || s.title.toLowerCase().includes(arg.toLowerCase()));
      if (arg && matched) {
        setActiveSessionId(matched.id);
        return;
      }
      updateActiveSession((s) => ({
        ...s,
        items: [
          ...s.items,
          userItem,
          {
            id: `sess-list-${Date.now()}`,
            kind: 'assistant',
            text:
              `Sessions (\`/sessions new\` or \`/sessions <id>\`):\n` +
              sessions
                .map((sess) => `${sess.id === activeSession.id ? '●' : '○'} ${sess.id} · ${sess.title} (${sess.updatedAt})`)
                .join('\n'),
            timestamp: nowTime(),
          },
        ],
      }));
      return;
    }

    if (raw === '/help') {
      updateActiveSession((s) => ({
        ...s,
        items: [
          ...s.items,
          userItem,
          {
            id: `help-${Date.now()}`,
            kind: 'assistant',
            text: [
              `OpenCode Keybindings & Commands:`,
              `  Tab         Toggle Build / Plan mode`,
              `  Ctrl+P      Open Command Palette`,
              `  Ctrl+B      Toggle right sidebar`,
              `  @file       Autocomplete and attach a file from VFS`,
              `  !command    Run inline shell command in ${cwd}`,
              `  /models     Switch model profile`,
              `  /sessions   List, switch, or create sessions`,
              `  /init       Generate AGENTS.md with inline diff`,
              `  /themes     Switch truecolor theme (default, tokyonight, catppuccin)`,
              `  /undo /redo Revert or re-apply file changes`,
              `  /exit       Return to terminal`,
            ].join('\n'),
            timestamp: nowTime(),
          },
        ],
      }));
      return;
    }

    // Inline shell command via `!`
    if (raw.startsWith('!')) {
      const shellCmd = raw.slice(1).trim();
      if (!shellCmd) return;
      const scopedTab: TerminalTab = {
        ...activeTab,
        lines: [],
        pendingInteraction: null,
        editor: null,
      };
      const res = executeShellInput(shellCmd, { machines, tab: scopedTab });
      const updatedMachine = res.machines[frame.machineId];
      if (updatedMachine) {
        onUpdateMachine(updatedMachine);
      }
      const outLines = res.tab.lines
        .slice(1)
        .map((l) => l.segments.map((seg) => seg.text).join(''))
        .join('\n');

      updateActiveSession((s) => ({
        ...s,
        tokens: s.tokens + 85,
        cost: Number((s.cost + 0.0002).toFixed(5)),
        items: [
          ...s.items,
          userItem,
          {
            id: `bash-${Date.now()}`,
            kind: 'tool',
            toolName: 'bash',
            toolTarget: shellCmd,
            toolOutput: outLines || '(completed with no output)',
            timestamp: nowTime(),
          },
        ],
      }));
      return;
    }

    // Reference `@file` tokens from VFS
    const mentionedRefs = Array.from(raw.matchAll(/@([^\s]+)/g)).map((m) => m[1]);
    const toolItems: TimelineItem[] = [];
    const readSummaries: string[] = [];

    for (const ref of mentionedRefs) {
      const cleanRef = ref.replace(/\/$/, '');
      const abs = normalizePath(cleanRef, cwd, home);
      const node = resolveNode(machine.root, abs, true);
      if (node && node.type === 'file') {
        const preview = node.content.split('\n').slice(0, 12).join('\n').trimEnd();
        toolItems.push({
          id: `read-${Date.now()}-${cleanRef}`,
          kind: 'tool',
          toolName: 'read',
          toolTarget: cleanRef,
          toolOutput: preview || '(empty file)',
          timestamp: nowTime(),
        });
        readSummaries.push(`Read \`${cleanRef}\` (${node.content.length} bytes).`);
      } else if (node && node.type === 'dir') {
        const entries = Object.keys(node.children).sort();
        toolItems.push({
          id: `list-${Date.now()}-${cleanRef}`,
          kind: 'tool',
          toolName: 'list',
          toolTarget: cleanRef,
          toolOutput: entries.join('  ') || '(empty directory)',
          timestamp: nowTime(),
        });
        readSummaries.push(`Listed \`${cleanRef}/\` (${entries.length} items).`);
      } else {
        toolItems.push({
          id: `err-${Date.now()}-${cleanRef}`,
          kind: 'error',
          text: `File not found in VFS: ${cleanRef}`,
          timestamp: nowTime(),
        });
      }
    }

    // Check if user requested creating/updating a note or sample file in Build mode
    const writeMatch = raw.match(/^(?:create|write)\s+([^\s]+)(?:\s+(?:with|:)\s+(.+))?$/i);
    if (writeMatch && mode === 'build') {
      const targetName = writeMatch[1].replace(/^@/, '');
      const body = writeMatch[2] || `# ${targetName}\nCreated by OpenCode in ${cwd}\n`;
      const absTarget = normalizePath(targetName, cwd, home);
      updateActiveSession((s) => ({ ...s, items: [...s.items, userItem] }));
      applyFileWriteWithDiff(absTarget, body, 'write', `Applied change to \`${targetName}\` in **Build** mode.`);
      return;
    }

    // Default inspection response
    const cwdNode = resolveNode(machine.root, cwd, true);
    const dirEntries = cwdNode && cwdNode.type === 'dir' ? Object.keys(cwdNode.children).sort() : [];
    if (toolItems.length === 0) {
      toolItems.push({
        id: `glob-${Date.now()}`,
        kind: 'tool',
        toolName: 'glob',
        toolTarget: `${cwd}/*`,
        toolOutput: dirEntries.slice(0, 14).join('  ') || '(empty directory)',
        timestamp: nowTime(),
      });
    }

    const replyText =
      mode === 'plan'
        ? `[Plan] Analyzed ${cwd} (${dirEntries.length} items). ${
            readSummaries.length > 0 ? readSummaries.join(' ') : 'No edits performed in Plan mode.'
          } Press Tab to switch to Build mode to write files or run /init.`
        : `[Build] ${
            readSummaries.length > 0
              ? readSummaries.join(' ')
              : `Inspected ${cwd} (${dirEntries.length} items).`
          } Reference files with @file, run shell commands with !cmd, or use \`create <file> with <text>\` / \`/init\` to generate tracked file diffs.`;

    const addedTokens = 180 + raw.length * 2;
    const addedCost = Number(((addedTokens / 1000) * activeModel.ratePer1k).toFixed(5));

    updateActiveSession((s) => ({
      ...s,
      updatedAt: nowTime(),
      tokens: s.tokens + addedTokens,
      cost: Number((s.cost + addedCost).toFixed(5)),
      items: [
        ...s.items,
        userItem,
        ...toolItems,
        {
          id: `asst-${Date.now() + 3}`,
          kind: 'assistant',
          text: replyText,
          timestamp: nowTime(),
        },
      ],
    }));
  };

  const applySlashCompletion = (cmd: string) => {
    setInput(cmd);
    inputRef.current?.focus();
  };

  const applyAtCompletion = (fileRel: string) => {
    setInput((prev) => prev.replace(/(?:^|\s)@([^\s]*)$/, (full) => {
      const lead = full.startsWith(' ') ? ' ' : '';
      return `${lead}@${fileRel} `;
    }));
    inputRef.current?.focus();
  };

  const paletteCommands = useMemo(
    () => [
      { id: 'toggle-mode', label: `Switch to ${mode === 'build' ? 'Plan' : 'Build'} mode`, shortcut: 'Tab', run: () => setMode((m) => (m === 'build' ? 'plan' : 'build')) },
      { id: 'toggle-sidebar', label: `${sidebarOpen ? 'Hide' : 'Show'} right sidebar`, shortcut: 'Ctrl+B', run: () => setSidebarOpen((o) => !o) },
      { id: 'init', label: 'Initialize AGENTS.md (/init)', shortcut: '/init', run: runInitCommand },
      { id: 'undo', label: 'Undo last file change (/undo)', shortcut: '/undo', run: runUndo },
      { id: 'redo', label: 'Redo last file change (/redo)', shortcut: '/redo', run: runRedo },
      { id: 'new-sess', label: 'New OpenCode session', shortcut: '/sessions new', run: createNewSession },
      ...availableModels.map((m) => ({
        id: `model-${m.id}`,
        label: `Model: ${m.id}${m.id === BIG_PICKLE_MODEL.id ? ' (Big Pickle)' : ''}`,
        shortcut: m.id === activeModel.id ? 'active' : '',
        run: () => selectModel(m.id),
      })),
      ...(['default', 'tokyonight', 'catppuccin'] as OpencodeThemeId[]).map((tid) => ({
        id: `theme-${tid}`,
        label: `Theme: ${tid}`,
        shortcut: tid === themeId ? 'active' : '',
        run: () => setThemeId(tid),
      })),
      { id: 'clear', label: 'Clear timeline (/clear)', shortcut: '/clear', run: () => updateActiveSession((s) => ({ ...s, items: [] })) },
      { id: 'exit', label: 'Exit OpenCode (/exit)', shortcut: 'Esc', run: onQuit },
    ],
    [mode, sidebarOpen, activeModel.id, availableModels, themeId, activeSession, machine, cwd]
  );

  const filteredPalette = useMemo(() => {
    const q = paletteQuery.trim().toLowerCase();
    if (!q) return paletteCommands;
    return paletteCommands.filter(
      (c) => c.label.toLowerCase().includes(q) || c.shortcut.toLowerCase().includes(q)
    );
  }, [paletteCommands, paletteQuery]);

  useEffect(() => {
    setPaletteIndex(0);
  }, [paletteQuery, paletteOpen]);

  const handleGlobalKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const key = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && key === 'p') {
      e.preventDefault();
      setPaletteQuery('');
      setPaletteOpen((prev) => !prev);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && key === 'b') {
      e.preventDefault();
      setSidebarOpen((prev) => !prev);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      if (paletteOpen) {
        setPaletteOpen(false);
      } else {
        onQuit();
      }
    }
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      if (atSuggestions.length > 0) {
        applyAtCompletion(atSuggestions[pickerIndex] || atSuggestions[0]);
      } else if (slashSuggestions.length > 0) {
        applySlashCompletion(slashSuggestions[pickerIndex]?.cmd || slashSuggestions[0].cmd);
      } else {
        setMode((prev) => (prev === 'build' ? 'plan' : 'build'));
      }
      return;
    }

    if (atSuggestions.length > 0 || slashSuggestions.length > 0) {
      const len = atSuggestions.length > 0 ? atSuggestions.length : slashSuggestions.length;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setPickerIndex((i) => (i + 1) % len);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setPickerIndex((i) => (i - 1 + len) % len);
        return;
      }
      if (e.key === 'Enter') {
        if (atSuggestions.length > 0) {
          e.preventDefault();
          applyAtCompletion(atSuggestions[pickerIndex] || atSuggestions[0]);
          return;
        }
        const pickedSlash = slashSuggestions[pickerIndex];
        if (pickedSlash && input.trim() !== pickedSlash.cmd) {
          e.preventDefault();
          applySlashCompletion(pickedSlash.cmd);
          return;
        }
      }
    }

    if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'c') {
      const sel = window.getSelection()?.toString() || '';
      if (!sel) {
        e.preventDefault();
        onQuit();
      }
    }
  };

  const themeVars = {
    '--oc-bg': theme.bg,
    '--oc-surface': theme.surface,
    '--oc-elevated': theme.elevated,
    '--oc-border': theme.border,
    '--oc-text': theme.text,
    '--oc-muted': theme.muted,
    '--oc-blue': theme.blue,
    '--oc-green': theme.green,
    '--oc-amber': theme.amber,
    '--oc-red': theme.red,
    '--oc-diff-add': theme.diffAddBg,
    '--oc-diff-del': theme.diffDelBg,
  } as React.CSSProperties;

  return (
    <div
      style={themeVars}
      onKeyDown={handleGlobalKeyDown}
      className="relative flex flex-1 flex-col min-h-0 bg-[var(--oc-bg)] text-[var(--oc-text)] font-mono text-[13px]"
    >
      {/* Top Bar */}
      <header className="flex items-center justify-between gap-4 px-4 py-2 bg-[var(--oc-surface)] border-b border-[var(--oc-border)] shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          {/* OpenCode geometric emblem */}
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
            className="shrink-0"
          >
            <rect x="3" y="3" width="18" height="18" rx="3" stroke={theme.border} strokeWidth="2" fill={theme.elevated} />
            <path d="M8 9L11.5 12L8 15" stroke={theme.blue} strokeWidth="2" strokeLinecap="square" />
            <path d="M13 15H16.5" stroke={theme.green} strokeWidth="2" strokeLinecap="square" />
          </svg>
          <span className="font-semibold tracking-tight text-[var(--oc-text)] whitespace-nowrap shrink-0">
            opencode
          </span>
          <span className="text-[var(--oc-muted)] whitespace-nowrap shrink-0">/</span>
          <span className="text-[var(--oc-blue)] truncate">{cwd}</span>
          <span className="text-[var(--oc-muted)] text-xs whitespace-nowrap shrink-0 tabular-nums">
            v2.15.2
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setPaletteQuery('');
              setPaletteOpen(true);
            }}
            className="px-2.5 py-1 rounded border border-[var(--oc-border)] bg-[var(--oc-elevated)] text-xs text-[var(--oc-text)] hover:opacity-90 whitespace-nowrap shrink-0"
          >
            Commands (Ctrl+P)
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpen((o) => !o)}
            className="px-2.5 py-1 rounded border border-[var(--oc-border)] bg-[var(--oc-elevated)] text-xs text-[var(--oc-text)] hover:opacity-90 whitespace-nowrap shrink-0"
          >
            {sidebarOpen ? 'Hide Sidebar' : 'Sidebar'} (Ctrl+B)
          </button>
          <button
            type="button"
            onClick={onQuit}
            className="px-2.5 py-1 rounded border border-[var(--oc-border)] text-xs text-[var(--oc-muted)] hover:text-[var(--oc-text)] whitespace-nowrap shrink-0"
          >
            Exit (Esc)
          </button>
        </div>
      </header>

      {/* Main Split Body: Central Timeline + Collapsible Right Sidebar */}
      <div className="relative flex flex-1 min-h-0">
        {/* Left/Center Column: Timeline + Bottom Prompt Box */}
        <div
          onClick={() => {
            const sel = window.getSelection();
            if (!sel || sel.isCollapsed || sel.toString().length === 0) {
              inputRef.current?.focus();
            }
          }}
          className="flex flex-1 flex-col min-w-0 min-h-0"
        >
          {/* Central Timeline */}
          <div ref={timelineRef} className="flex-1 overflow-y-auto px-5 py-4 space-y-3 select-text">
            {activeSession.items.length === 0 ? (
              <div className="text-xs text-[var(--oc-muted)] py-8 text-center">
                Timeline cleared. Type a prompt, <span className="text-[var(--oc-blue)]">/init</span>,{' '}
                <span className="text-[var(--oc-green)]">@file</span>, or{' '}
                <span className="text-[var(--oc-amber)]">!command</span>.
              </div>
            ) : (
              activeSession.items.map((item) => {
                if (item.kind === 'user') {
                  return (
                    <div
                      key={item.id}
                      className="rounded-md px-3.5 py-2.5 bg-[var(--oc-surface)] border border-[var(--oc-border)]"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--oc-muted)] mb-1">
                        <span
                          className="font-semibold uppercase tracking-wide"
                          style={{ color: item.mode === 'plan' ? theme.amber : theme.blue }}
                        >
                          {item.mode === 'plan' ? 'Plan' : 'Build'} Prompt
                        </span>
                        <span className="tabular-nums">{item.timestamp}</span>
                      </div>
                      <div className="text-[var(--oc-text)] whitespace-pre-wrap break-words">
                        {item.text}
                      </div>
                    </div>
                  );
                }

                if (item.kind === 'tool') {
                  return (
                    <div
                      key={item.id}
                      className="rounded-md border border-[var(--oc-border)] bg-[var(--oc-surface)] overflow-hidden"
                    >
                      <div className="flex items-center justify-between gap-3 px-3 py-1.5 bg-[var(--oc-elevated)] text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-semibold text-[var(--oc-green)] shrink-0">
                            {item.toolName}
                          </span>
                          <span className="text-[var(--oc-text)] truncate">{item.toolTarget}</span>
                        </div>
                        <span className="text-[11px] text-[var(--oc-muted)] tabular-nums shrink-0">
                          {item.timestamp}
                        </span>
                      </div>
                      {item.toolOutput && (
                        <pre className="px-3 py-2 text-xs text-[var(--oc-muted)] whitespace-pre-wrap break-all overflow-x-auto leading-relaxed">
                          {item.toolOutput}
                        </pre>
                      )}
                    </div>
                  );
                }

                if (item.kind === 'diff') {
                  return (
                    <div
                      key={item.id}
                      className="rounded-md border border-[var(--oc-border)] bg-[var(--oc-surface)] overflow-hidden"
                    >
                      <div className="flex items-center justify-between px-3 py-1.5 bg-[var(--oc-elevated)] border-b border-[var(--oc-border)] text-xs">
                        <span className="font-medium text-[var(--oc-text)] truncate">
                          diff {item.filePath}
                        </span>
                        <span className="tabular-nums shrink-0">
                          <span style={{ color: theme.green }}>+{item.additions ?? 0}</span>{' '}
                          <span style={{ color: theme.red }}>-{item.deletions ?? 0}</span>
                        </span>
                      </div>
                      <div className="text-xs font-mono leading-5 overflow-x-auto">
                        {(item.diffLines || []).map((dl, idx) => (
                          <div
                            key={idx}
                            style={{
                              backgroundColor:
                                dl.type === 'add'
                                  ? theme.diffAddBg
                                  : dl.type === 'del'
                                  ? theme.diffDelBg
                                  : 'transparent',
                              color:
                                dl.type === 'add'
                                  ? theme.green
                                  : dl.type === 'del'
                                  ? theme.red
                                  : theme.muted,
                            }}
                            className="flex px-3 whitespace-pre"
                          >
                            <span className="w-8 select-none opacity-60 tabular-nums shrink-0">
                              {dl.oldLine ?? dl.newLine ?? ''}
                            </span>
                            <span className="w-4 select-none shrink-0">
                              {dl.type === 'add' ? '+' : dl.type === 'del' ? '-' : ' '}
                            </span>
                            <span>{dl.text}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                }

                if (item.kind === 'error') {
                  return (
                    <div
                      key={item.id}
                      className="rounded-md border border-[var(--oc-border)] px-3.5 py-2 text-xs"
                      style={{ color: theme.red, backgroundColor: theme.diffDelBg }}
                    >
                      Error: {item.text}
                    </div>
                  );
                }

                return (
                  <div
                    key={item.id}
                    className="px-1 py-1 text-[var(--oc-text)] whitespace-pre-wrap break-words leading-relaxed"
                  >
                    {item.text}
                  </div>
                );
              })
            )}
          </div>

          {/* Bottom Interactive Prompt Box */}
          <div className="relative px-4 pb-3 pt-1 shrink-0">
            {/* Slash / @file Autocomplete Popup */}
            {(slashSuggestions.length > 0 || atSuggestions.length > 0) && (
              <div className="mb-2 rounded-md border border-[var(--oc-border)] bg-[var(--oc-elevated)] shadow-lg overflow-hidden max-h-52 overflow-y-auto">
                {slashSuggestions.length > 0
                  ? slashSuggestions.map((s, idx) => (
                      <button
                        key={s.cmd}
                        type="button"
                        onClick={() => applySlashCompletion(s.cmd)}
                        className="w-full flex items-center justify-between px-3 py-1.5 text-left text-xs transition-colors"
                        style={{
                          backgroundColor: idx === pickerIndex ? theme.surface : 'transparent',
                        }}
                      >
                        <span className="font-semibold text-[var(--oc-blue)]">{s.cmd}</span>
                        <span className="text-[var(--oc-muted)] truncate ml-4">{s.desc}</span>
                      </button>
                    ))
                  : atSuggestions.map((f, idx) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => applyAtCompletion(f)}
                        className="w-full flex items-center justify-between px-3 py-1.5 text-left text-xs transition-colors"
                        style={{
                          backgroundColor: idx === pickerIndex ? theme.surface : 'transparent',
                        }}
                      >
                        <span className="text-[var(--oc-green)]">@{f}</span>
                        <span className="text-[var(--oc-muted)]">
                          {f.endsWith('/') ? 'directory' : 'file'}
                        </span>
                      </button>
                    ))}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const val = input;
                setInput('');
                executePromptOrCommand(val);
              }}
              className="rounded-lg border border-[var(--oc-border)] bg-[var(--oc-surface)] px-3.5 py-2.5"
            >
              <div className="flex items-center gap-2">
                {input.startsWith('!') && (
                  <span
                    className="text-[11px] font-semibold uppercase px-1.5 py-0.5 rounded shrink-0"
                    style={{ backgroundColor: theme.elevated, color: theme.amber }}
                  >
                    shell
                  </span>
                )}
                <input
                  ref={inputRef}
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleInputKeyDown}
                  placeholder='Ask anything, "/" commands, "@" file, or "!" shell...'
                  autoFocus
                  spellCheck={false}
                  aria-label="OpenCode prompt input"
                  className="flex-1 min-w-0 bg-transparent text-[var(--oc-text)] placeholder:text-[var(--oc-muted)] focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-between gap-3 mt-2 pt-2 border-t border-[var(--oc-border)] text-xs">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setMode((m) => (m === 'build' ? 'plan' : 'build'))}
                    className="px-2 py-0.5 rounded font-semibold text-xs whitespace-nowrap shrink-0 transition-colors"
                    style={{
                      backgroundColor: theme.elevated,
                      color: mode === 'build' ? theme.green : theme.amber,
                      border: `1px solid ${mode === 'build' ? theme.blue : theme.amber}`,
                    }}
                  >
                    {mode === 'build' ? 'Build' : 'Plan'}
                  </button>
                  <button
                    type="button"
                    onClick={() => executePromptOrCommand('/models')}
                    className="text-[var(--oc-muted)] hover:text-[var(--oc-text)] truncate"
                  >
                    {activeModel.label}
                  </button>
                </div>

                <div className="flex items-center gap-3 shrink-0 text-[11px] text-[var(--oc-muted)]">
                  <span className="hidden sm:inline whitespace-nowrap">Tab mode</span>
                  <span className="hidden sm:inline whitespace-nowrap">@ files</span>
                  <span className="hidden sm:inline whitespace-nowrap">! bash</span>
                  <button
                    type="submit"
                    className="px-2.5 py-0.5 rounded font-medium text-xs whitespace-nowrap"
                    style={{ backgroundColor: theme.elevated, color: theme.green }}
                  >
                    Enter
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>

        {/* Collapsible Right Sidebar */}
        {sidebarOpen && (
          <aside className="absolute md:static inset-y-0 right-0 z-20 flex w-[280px] md:w-[290px] shrink-0 flex-col border-l border-[var(--oc-border)] bg-[var(--oc-surface)] overflow-y-auto p-4 space-y-5 text-xs shadow-xl md:shadow-none">
            {/* Session Info */}
            <div>
              <div className="text-[11px] font-semibold text-[var(--oc-muted)] mb-1.5">
                Session
              </div>
              <div className="text-[var(--oc-text)] font-medium truncate">
                {activeSession.title}
              </div>
              <div className="text-[var(--oc-muted)] mt-0.5 truncate">
                {activeModel.id}
              </div>
            </div>

            {/* Context & Cost */}
            <div className="pt-3 border-t border-[var(--oc-border)] space-y-2">
              <div className="text-[11px] font-semibold text-[var(--oc-muted)]">
                Context & Cost
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--oc-muted)]">Tokens</span>
                <span className="tabular-nums text-[var(--oc-text)]">
                  {activeSession.tokens.toLocaleString()} / 200,000
                </span>
              </div>
              <div className="w-full h-1.5 rounded bg-[var(--oc-elevated)] overflow-hidden">
                <div
                  className="h-full rounded transition-all"
                  style={{
                    width: `${Math.min(100, Math.max(2, (activeSession.tokens / 200000) * 100))}%`,
                    backgroundColor: mode === 'build' ? theme.green : theme.amber,
                  }}
                />
              </div>
              <div className="flex items-center justify-between pt-1">
                <span className="text-[var(--oc-muted)]">Session Cost</span>
                <span className="tabular-nums font-medium" style={{ color: theme.green }}>
                  ${activeSession.cost.toFixed(4)}
                </span>
              </div>
            </div>

            {/* Modified Files */}
            <div className="pt-3 border-t border-[var(--oc-border)] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[var(--oc-muted)]">
                  Modified Files
                </span>
                <span className="tabular-nums text-[var(--oc-muted)]">
                  {activeSession.modifiedFiles.length}
                </span>
              </div>
              {activeSession.modifiedFiles.length === 0 ? (
                <div className="text-[var(--oc-muted)]">
                  No modified files yet. Run /init or create a file.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {activeSession.modifiedFiles.map((f) => (
                    <button
                      key={f.path}
                      type="button"
                      onClick={() => executePromptOrCommand(`@${f.path}`)}
                      className="w-full flex items-center justify-between gap-2 text-left hover:opacity-80"
                    >
                      <span className="text-[var(--oc-text)] truncate">{f.path}</span>
                      <span className="tabular-nums shrink-0">
                        <span style={{ color: theme.green }}>+{f.additions}</span>{' '}
                        <span style={{ color: theme.red }}>-{f.deletions}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* LSP Status */}
            <div className="pt-3 border-t border-[var(--oc-border)] space-y-2">
              <div className="text-[11px] font-semibold text-[var(--oc-muted)]">LSP</div>
              <div className="space-y-1.5">
                {lspServers.map((lsp) => (
                  <div key={lsp.name} className="flex items-center justify-between">
                    <span className="text-[var(--oc-text)]">{lsp.name}</span>
                    <span
                      style={{
                        color: lsp.status === 'ready' ? theme.green : theme.muted,
                      }}
                    >
                      {lsp.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </aside>
        )}
      </div>

      {/* Bottom Truecolor Status & Theme Bar */}
      <footer className="flex items-center justify-between gap-4 px-4 py-1.5 bg-[var(--oc-surface)] border-t border-[var(--oc-border)] text-xs shrink-0">
        <div className="flex items-center gap-3 min-w-0 text-[var(--oc-muted)]">
          <span className="truncate">{cwd}</span>
          {gitActive && (
            <>
              <span aria-hidden="true">·</span>
              <span style={{ color: theme.blue }}>git:main</span>
            </>
          )}
          <span aria-hidden="true">·</span>
          <span className="tabular-nums whitespace-nowrap">{activeSession.tokens.toLocaleString()} tok</span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="text-[var(--oc-muted)] hidden sm:inline whitespace-nowrap">Theme:</span>
          {(['default', 'tokyonight', 'catppuccin'] as OpencodeThemeId[]).map((tid) => (
            <button
              key={tid}
              type="button"
              onClick={() => setThemeId(tid)}
              className="px-2 py-0.5 rounded text-[11px] whitespace-nowrap shrink-0 transition-colors"
              style={{
                backgroundColor: themeId === tid ? theme.elevated : 'transparent',
                color: themeId === tid ? theme.text : theme.muted,
                border:
                  themeId === tid
                    ? `1px solid ${theme.border}`
                    : '1px solid transparent',
              }}
            >
              {tid}
            </button>
          ))}
        </div>
      </footer>

      {/* Searchable Command Palette Modal (Ctrl+P) */}
      {paletteOpen && (
        <div
          onClick={() => setPaletteOpen(false)}
          className="absolute inset-0 z-30 flex items-start justify-center pt-16 px-4 bg-black/60"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-lg border border-[var(--oc-border)] bg-[var(--oc-surface)] shadow-2xl overflow-hidden"
          >
            <div className="px-3.5 py-2.5 border-b border-[var(--oc-border)]">
              <input
                ref={paletteInputRef}
                type="text"
                value={paletteQuery}
                onChange={(e) => setPaletteQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setPaletteOpen(false);
                  } else if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setPaletteIndex((i) =>
                      filteredPalette.length ? (i + 1) % filteredPalette.length : 0
                    );
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setPaletteIndex((i) =>
                      filteredPalette.length
                        ? (i - 1 + filteredPalette.length) % filteredPalette.length
                        : 0
                    );
                  } else if (e.key === 'Enter' && filteredPalette[paletteIndex]) {
                    e.preventDefault();
                    const picked = filteredPalette[paletteIndex];
                    setPaletteOpen(false);
                    picked.run();
                  }
                }}
                placeholder="Type a command or setting..."
                autoFocus
                spellCheck={false}
                className="w-full bg-transparent text-[var(--oc-text)] placeholder:text-[var(--oc-muted)] focus:outline-none text-sm"
              />
            </div>

            <div className="max-h-72 overflow-y-auto py-1">
              {filteredPalette.length === 0 ? (
                <div className="px-4 py-4 text-xs text-[var(--oc-muted)]">
                  No matching commands.
                </div>
              ) : (
                filteredPalette.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setPaletteOpen(false);
                      item.run();
                    }}
                    className="w-full flex items-center justify-between px-4 py-2 text-left text-xs transition-colors"
                    style={{
                      backgroundColor: idx === paletteIndex ? theme.elevated : 'transparent',
                    }}
                  >
                    <span className="text-[var(--oc-text)]">{item.label}</span>
                    {item.shortcut && (
                      <span className="text-[var(--oc-muted)] whitespace-nowrap ml-3">
                        {item.shortcut}
                      </span>
                    )}
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
