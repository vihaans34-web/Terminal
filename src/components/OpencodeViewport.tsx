import React, { useEffect, useMemo, useRef, useState } from 'react';
import { HostMachine, TerminalTab, VfsDirectory, VfsNode } from '../types/terminal';
import { executeShellInput, getActiveFrame } from '../engine/shell';
import { getCurrentTimestamp, isDriveNodePath, normalizePath, resolveNode, resolveParentDir, writeFileAtPath } from '../engine/vfs';
import { runLocalOpencodePrompt } from '../engine/opencodeLocal';
import { OpencodeMarkdown } from './OpencodeMarkdown';

export type OpencodeThemeId = 'opencode' | 'tokyonight' | 'catppuccin';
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
  primary: string;
  build: string;
  plan: string;
  green: string;
  red: string;
  diffAddBg: string;
  diffDelBg: string;
}

const THEMES: Record<OpencodeThemeId, OpencodeTheme> = {
  opencode: {
    id: 'opencode',
    label: 'opencode',
    bg: '#0a0a0a',
    surface: '#141414',
    elevated: '#1e1e1e',
    border: '#262626',
    text: '#eeeeee',
    muted: '#808080',
    primary: '#fab283',
    build: '#5c9cf5',
    plan: '#9d7cd8',
    green: '#7fd88f',
    red: '#e06c75',
    diffAddBg: 'rgba(127, 216, 143, 0.10)',
    diffDelBg: 'rgba(224, 108, 117, 0.10)',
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
    primary: '#7aa2f7',
    build: '#7aa2f7',
    plan: '#bb9af7',
    green: '#9ece6a',
    red: '#f7768e',
    diffAddBg: 'rgba(158, 206, 106, 0.13)',
    diffDelBg: 'rgba(247, 118, 142, 0.13)',
  },
  catppuccin: {
    id: 'catppuccin',
    label: 'catppuccin',
    bg: '#1e1e2e',
    surface: '#181825',
    elevated: '#313244',
    border: '#3b3e52',
    text: '#cdd6f4',
    muted: '#9399b2',
    primary: '#fab387',
    build: '#89b4fa',
    plan: '#cba6f7',
    green: '#a6e3a1',
    red: '#f38ba8',
    diffAddBg: 'rgba(166, 227, 161, 0.13)',
    diffDelBg: 'rgba(243, 139, 168, 0.13)',
  },
};

interface ModelOption {
  id: string;
  label: string;
  provider: string;
  contextLength: number;
  ratePer1k: number;
  isFree?: boolean;
}

const DEFAULT_OPENROUTER_MODELS: ModelOption[] = [
  { id: 'openrouter/free', label: 'OpenRouter Free Router (auto)', provider: 'OpenRouter', contextLength: 200000, ratePer1k: 0, isFree: true },
  { id: 'z-ai/glm-5.3:free', label: 'Z.ai: GLM 5.3', provider: 'OpenRouter', contextLength: 1048576, ratePer1k: 0, isFree: true },
  { id: 'nvidia/nemotron-3-ultra-550b-a55b:free', label: 'NVIDIA: Nemotron 3 Ultra', provider: 'OpenRouter', contextLength: 1000000, ratePer1k: 0, isFree: true },
  { id: 'recursive/flint-v1.1:free', label: 'Recursive: Flint 1.1', provider: 'OpenRouter', contextLength: 262144, ratePer1k: 0, isFree: true },
  { id: 'nvidia/nemotron-3.5-lightning:free', label: 'NVIDIA: Nemotron 3.5 Lightning', provider: 'OpenRouter', contextLength: 1000000, ratePer1k: 0, isFree: true },
  { id: 'google/gemma-4-26b-a4b-it:free', label: 'Google: Gemma 4 26B A4B', provider: 'OpenRouter', contextLength: 262144, ratePer1k: 0, isFree: true },
];

const LOCAL_MODEL_OPTION: ModelOption = {
  id: 'local/workspace-engine',
  label: 'Workspace Engine (offline)',
  provider: 'Local',
  contextLength: 128000,
  ratePer1k: 0,
  isFree: true,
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
  commands?: string[];
  modelUsed?: string;
  durationMs?: number;
  tokensUsed?: number;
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
  lastModelUsed?: string;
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
  { cmd: '/models', desc: 'Open interactive model selector' },
  { cmd: '/init', desc: 'Analyze directory and write AGENTS.md' },
  { cmd: '/agents', desc: 'Show Build & Plan agent permissions' },
  { cmd: '/grep', desc: 'Search text across workspace files' },
  { cmd: '/sessions', desc: 'List, switch, or create session' },
  { cmd: '/new', desc: 'Start a fresh session in current folder' },
  { cmd: '/compact', desc: 'Summarize and compact timeline context' },
  { cmd: '/themes', desc: 'Switch theme (opencode, tokyonight, catppuccin)' },
  { cmd: '/undo', desc: 'Revert last file edit in workspace' },
  { cmd: '/redo', desc: 'Re-apply last reverted file edit' },
  { cmd: '/clear', desc: 'Clear current timeline' },
  { cmd: '/help', desc: 'Show OpenCode shortcuts and commands' },
  { cmd: '/exit', desc: 'Exit OpenCode and return to terminal' },
];

const OPEN_WORDMARK_LINES = [
  '█▀▀█ █▀▀█ █▀▀▀ █▀▀▄',
  '█  █ █  █ █▀▀  █  █',
  '▀▀▀▀ █▀▀▀ ▀▀▀▀ ▀  ▀',
];

const CODE_WORDMARK_LINES = [
  '█▀▀▀ █▀▀█ █▀▀▄ █▀▀▀',
  '█    █  █ █  █ █▀▀ ',
  '▀▀▀▀ ▀▀▀▀ ▀▀▀  ▀▀▀▀',
];

const QUICK_TIPS = [
  { cmd: 'build a todo app', label: 'Build a multi-file todo app' },
  { cmd: '/init', label: 'Initialize AGENTS.md context' },
  { cmd: 'scaffold python my-cli', label: 'Scaffold a Python CLI' },
  { cmd: '!ls -al', label: 'Inspect directory inline' },
];

const STORAGE_KEY_V2 = 'opencode_tui_workspace_v2';
const STORAGE_KEY_V1 = 'opencode_tui_workspace_v1';

function nowTime(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function formatContextSize(ctx: number): string {
  if (ctx >= 1000000) return `${Math.round(ctx / 100000) / 10}M`;
  return `${Math.round(ctx / 1000)}K`;
}

function shortModelName(id: string): string {
  if (!id) return '';
  return id.replace(/:free$/i, '');
}

function toolGlyph(name?: string): string {
  switch (name) {
    case 'read': return '→';
    case 'write':
    case 'edit': return '←';
    case 'delete': return '×';
    case 'bash': return '$';
    case 'grep': return '⌕';
    case 'mkdir': return '+';
    case 'undo': return '↩';
    case 'redo': return '↪';
    case 'compact': return '≡';
    default: return '•';
  }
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
      const nextMatchInNew = i < oldLines.length ? newLines.indexOf(oldLines[i], j) : -1;
      const nextMatchInOld = j < newLines.length ? oldLines.indexOf(newLines[j], i) : -1;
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

function collectVfsFiles(machine: HostMachine, baseDir: string, maxFiles = 40): string[] {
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

function ensureParentDirs(root: VfsDirectory, absPath: string, owner: string, group: string): string | null {
  if (isDriveNodePath(root, absPath)) {
    return `cannot modify '${absPath}': Read-only file system (Google Drive mounted read-only)`;
  }
  const parts = absPath.split('/').filter(Boolean);
  if (parts.length <= 1) return null;
  let curr: VfsDirectory = root;
  for (let i = 0; i < parts.length - 1; i++) {
    const seg = parts[i];
    const existing = curr.children[seg];
    if (!existing) {
      const nextDir: VfsDirectory = {
        type: 'dir',
        name: seg,
        mode: '0755',
        owner,
        group,
        mtime: getCurrentTimestamp(),
        children: {},
      };
      curr.children[seg] = nextDir;
      curr = nextDir;
    } else if (existing.type === 'dir') {
      if (existing.isDrive) {
        return `cannot modify '${absPath}': Read-only file system (Google Drive mounted read-only)`;
      }
      curr = existing;
    } else {
      return `cannot create directory '${seg}' inside '${absPath}': Not a directory`;
    }
  }
  return null;
}

function createFreshSession(cwd: string, hostName: string): OpencodeSession {
  const folder = cwd === '/' ? '/' : cwd.split('/').pop() || cwd;
  return {
    id: `sess-${Date.now().toString(36)}`,
    title: `${folder} · ${hostName}`,
    updatedAt: nowTime(),
    tokens: 0,
    cost: 0,
    modifiedFiles: [],
    undoStack: [],
    redoStack: [],
    items: [],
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

  const [persistedInit] = useState(() => {
    try {
      const rawV2 = localStorage.getItem(STORAGE_KEY_V2);
      if (rawV2) {
        const parsed = JSON.parse(rawV2);
        if (parsed && Array.isArray(parsed.sessions) && parsed.sessions.length > 0) {
          const tId = (parsed.themeId === 'tokyonight' || parsed.themeId === 'catppuccin' || parsed.themeId === 'opencode'
            ? parsed.themeId
            : 'opencode') as OpencodeThemeId;
          return {
            themeId: tId,
            mode: (parsed.mode === 'plan' ? 'plan' : 'build') as OpencodeMode,
            modelId: typeof parsed.modelId === 'string' ? parsed.modelId : DEFAULT_OPENROUTER_MODELS[0].id,
            sidebarOpen: typeof parsed.sidebarOpen === 'boolean' ? parsed.sidebarOpen : true,
            sessions: parsed.sessions as OpencodeSession[],
            activeSessionId: typeof parsed.activeSessionId === 'string' ? parsed.activeSessionId : parsed.sessions[0].id,
          };
        }
      }
      const rawV1 = localStorage.getItem(STORAGE_KEY_V1);
      if (rawV1) {
        const parsed = JSON.parse(rawV1);
        if (parsed && Array.isArray(parsed.sessions) && parsed.sessions.length > 0) {
          return {
            themeId: 'opencode' as OpencodeThemeId,
            mode: (parsed.mode === 'plan' ? 'plan' : 'build') as OpencodeMode,
            modelId: DEFAULT_OPENROUTER_MODELS[0].id,
            sidebarOpen: typeof window !== 'undefined' ? window.innerWidth >= 900 : true,
            sessions: parsed.sessions as OpencodeSession[],
            activeSessionId: typeof parsed.activeSessionId === 'string' ? parsed.activeSessionId : parsed.sessions[0].id,
          };
        }
      }
    } catch {
      // Ignore storage errors
    }
    const initialSess = createFreshSession(cwd, machine.hostname);
    return {
      themeId: 'opencode' as OpencodeThemeId,
      mode: 'build' as OpencodeMode,
      modelId: DEFAULT_OPENROUTER_MODELS[0].id,
      sidebarOpen: typeof window !== 'undefined' ? window.innerWidth >= 900 : true,
      sessions: [initialSess],
      activeSessionId: initialSess.id,
    };
  });

  const [themeId, setThemeId] = useState<OpencodeThemeId>(persistedInit.themeId);
  const [mode, setMode] = useState<OpencodeMode>(persistedInit.mode);
  const [catalogModels, setCatalogModels] = useState<ModelOption[]>(DEFAULT_OPENROUTER_MODELS);
  const [modelId, setModelId] = useState<string>(persistedInit.modelId);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(persistedInit.sidebarOpen);
  const [sessions, setSessions] = useState<OpencodeSession[]>(persistedInit.sessions);
  const [activeSessionId, setActiveSessionId] = useState<string>(persistedInit.activeSessionId);

  const [input, setInput] = useState('');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [paletteIndex, setPaletteIndex] = useState(0);
  const [modelModalOpen, setModelModalOpen] = useState(false);
  const [modelQuery, setModelQuery] = useState('');
  const [modelIndex, setModelIndex] = useState(0);
  const [pickerIndex, setPickerIndex] = useState(0);
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [collapsedDiffs, setCollapsedDiffs] = useState<Record<string, boolean>>({});

  const [liveConfigured, setLiveConfigured] = useState(false);
  const [serverDefaultModel, setServerDefaultModel] = useState('openrouter/free');
  const [isGenerating, setIsGenerating] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  const timelineRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const paletteInputRef = useRef<HTMLInputElement>(null);
  const modelInputRef = useRef<HTMLInputElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetch('/api/opencode/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { configured?: boolean; model?: string } | null) => {
        if (cancelled || !data) return;
        const isLive = Boolean(data.configured);
        setLiveConfigured(isLive);
        if (typeof data.model === 'string' && data.model.trim()) {
          setServerDefaultModel(data.model.trim());
          setModelId((prev) =>
            prev === 'opencode/big-pickle' ||
            prev.startsWith('anthropic/claude-fable') ||
            prev.startsWith('openai/gpt-6') ||
            prev.startsWith('google/gemini-4') ||
            !prev
              ? data.model!.trim()
              : prev
          );
        }
      })
      .catch(() => {
        // Stay in offline workspace mode
      });

    void fetch('/api/opencode/models')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { models?: Array<{ id: string; name: string; contextLength: number; isFree?: boolean }> } | null) => {
        if (cancelled || !data || !Array.isArray(data.models) || data.models.length === 0) return;
        const mapped: ModelOption[] = data.models.map((m) => ({
          id: m.id,
          label: m.name,
          provider: 'OpenRouter',
          contextLength: m.contextLength || 128000,
          ratePer1k: 0,
          isFree: Boolean(m.isFree),
        }));
        setCatalogModels(mapped);
      })
      .catch(() => {
        // Keep built-in OpenRouter free defaults
      });

    return () => {
      cancelled = true;
      abortControllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!isGenerating) {
      setElapsedSec(0);
      return;
    }
    const start = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSec((Date.now() - start) / 1000);
    }, 100);
    return () => window.clearInterval(timer);
  }, [isGenerating]);

  const availableModels = useMemo(() => {
    return liveConfigured ? catalogModels : [LOCAL_MODEL_OPTION, ...catalogModels];
  }, [liveConfigured, catalogModels]);

  const activeSession = sessions.find((s) => s.id === activeSessionId) || sessions[0];
  const theme = THEMES[themeId] || THEMES.opencode;
  const activeModel =
    availableModels.find((m) => m.id === modelId) ||
    availableModels.find((m) => m.id === serverDefaultModel) ||
    availableModels[0];

  const selectModel = (nextModelId: string) => {
    setModelId(nextModelId);
    const cfgPath = `${home}/.config/opencode/opencode.json`;
    const cfgNode = resolveNode(machine.root, cfgPath, true);
    const cloned = JSON.parse(JSON.stringify(machine)) as HostMachine;
    let parsedCfg: Record<string, unknown> = {
      $schema: 'https://opencode.ai/config.json',
      theme: themeId,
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
    writeFileAtPath(cloned, cfgPath, JSON.stringify(parsedCfg, null, 2) + '\n', frame.user, group, false, '0644');
    onUpdateMachine(cloned);
  };

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY_V2,
        JSON.stringify({
          themeId,
          mode,
          modelId,
          sidebarOpen,
          sessions: sessions.map((s) => ({ ...s, items: s.items.slice(-200) })),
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
  }, [activeSession.items.length, activeSessionId, isGenerating]);

  useEffect(() => {
    if (modelModalOpen) {
      modelInputRef.current?.focus();
    } else if (paletteOpen) {
      paletteInputRef.current?.focus();
    } else {
      inputRef.current?.focus();
    }
  }, [paletteOpen, modelModalOpen]);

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

  const filteredModels = useMemo(() => {
    const q = modelQuery.trim().toLowerCase();
    if (!q) return availableModels;
    return availableModels.filter(
      (m) => m.id.toLowerCase().includes(q) || m.label.toLowerCase().includes(q)
    );
  }, [availableModels, modelQuery]);

  useEffect(() => {
    setModelIndex(0);
  }, [modelQuery, modelModalOpen]);

  const lspServers = useMemo(() => {
    const active: Array<{ name: string; status: string }> = [];
    if (vfsFiles.some((f) => f.endsWith('.ts') || f.endsWith('.tsx') || f.endsWith('.js'))) {
      active.push({ name: 'typescript-ls', status: 'connected' });
    }
    if (vfsFiles.some((f) => f.endsWith('.py'))) {
      active.push({ name: 'pyright', status: 'connected' });
    }
    if (vfsFiles.some((f) => f.endsWith('.sh') || f.endsWith('.bash'))) {
      active.push({ name: 'bash-ls', status: 'connected' });
    }
    if (vfsFiles.some((f) => f.endsWith('.json'))) {
      active.push({ name: 'json-ls', status: 'connected' });
    }
    return active;
  }, [vfsFiles]);

  const updateActiveSession = (updater: (s: OpencodeSession) => OpencodeSession) => {
    setSessions((prev) => prev.map((s) => (s.id === activeSession.id ? updater(s) : s)));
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
        items: [...s.items, { id: `err-${Date.now()}`, kind: 'error', text: err, timestamp: nowTime() }],
      }));
      return;
    }

    onUpdateMachine(cloned);
    const diff = computeInlineDiff(beforeContent, nextContent);
    const relLabel = absPath.startsWith(cwd + '/') ? absPath.slice(cwd.length + 1) : absPath;

    updateActiveSession((s) => {
      const existingMod = s.modifiedFiles.filter((f) => f.path !== relLabel);
      const addedTokens = Math.max(120, Math.ceil(nextContent.length / 3));
      return {
        ...s,
        updatedAt: nowTime(),
        tokens: s.tokens + addedTokens,
        modifiedFiles: [{ path: relLabel, additions: diff.additions, deletions: diff.deletions }, ...existingMod],
        undoStack: [...s.undoStack, { absPath, beforeContent, afterContent: nextContent }],
        redoStack: [],
        items: [
          ...s.items,
          {
            id: `tool-${Date.now()}`,
            kind: 'tool',
            toolName,
            toolTarget: relLabel,
            toolOutput: `${beforeContent === null ? 'Created' : 'Updated'} ${relLabel} (+${diff.additions} -${diff.deletions})`,
            additions: diff.additions,
            deletions: diff.deletions,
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
            mode,
            modelUsed: 'workspace-engine',
            tokensUsed: addedTokens,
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
        items: [...s.items, { id: `asst-${Date.now()}`, kind: 'assistant', text: 'Nothing to undo in this session.', mode, timestamp: nowTime() }],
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
        last.beforeContent === null ? s.modifiedFiles.filter((f) => f.path !== relLabel) : s.modifiedFiles,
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
        items: [...s.items, { id: `asst-${Date.now()}`, kind: 'assistant', text: 'Nothing to redo in this session.', mode, timestamp: nowTime() }],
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
      modifiedFiles: [{ path: relLabel, additions: diff.additions, deletions: diff.deletions }, ...s.modifiedFiles.filter((f) => f.path !== relLabel)],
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
      `- Verify changes before finalizing edits.`,
      ``,
    ].join('\n');

    const absOut = cwd === '/' ? '/AGENTS.md' : `${cwd}/AGENTS.md`;
    applyFileWriteWithDiff(absOut, doc, 'write', `Initialized \`${absOut}\` with repository layout and OpenCode conventions.`);
  };

  const createNewSession = () => {
    const next = createFreshSession(cwd, machine.hostname);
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

    if (raw === '/new') {
      createNewSession();
      return;
    }

    if (raw === '/compact') {
      updateActiveSession((s) => ({
        ...s,
        tokens: Math.min(s.tokens, Math.max(120, Math.round(s.tokens * 0.25))),
        items: [
          {
            id: `compact-${Date.now()}`,
            kind: 'tool',
            toolName: 'compact',
            toolTarget: `${s.items.length} message(s)`,
            toolOutput: `Compacted session history in ${cwd}. Modified files tracked: ${s.modifiedFiles.length}.`,
            timestamp: nowTime(),
          },
        ],
      }));
      return;
    }

    if (raw === '/agents') {
      updateActiveSession((s) => ({
        ...s,
        items: [
          ...s.items,
          userItem,
          {
            id: `agents-${Date.now()}`,
            kind: 'assistant',
            mode,
            text: [
              `Active agent: **${mode === 'build' ? 'Build' : 'Plan'}** (press \`Tab\` to switch)`,
              `- **build** — full tool access: read, grep, bash, write, edit, undo/redo`,
              `- **plan** — read-only exploration: read, grep, bash (no file writes)`,
            ].join('\n'),
            timestamp: nowTime(),
          },
        ],
      }));
      return;
    }

    if (raw === '/grep' || raw.startsWith('/grep ')) {
      const needle = raw.slice('/grep'.length).trim();
      if (!needle) {
        updateActiveSession((s) => ({
          ...s,
          items: [...s.items, userItem, { id: `grep-err-${Date.now()}`, kind: 'error', text: 'Usage: /grep <pattern>', timestamp: nowTime() }],
        }));
        return;
      }
      const lowerNeedle = needle.toLowerCase();
      const hits: string[] = [];
      for (const rel of vfsFiles) {
        if (rel.endsWith('/')) continue;
        const abs = normalizePath(rel, cwd, home);
        const node = resolveNode(machine.root, abs, true);
        if (node && node.type === 'file') {
          node.content.split('\n').forEach((ln, idx) => {
            if (hits.length < 30 && ln.toLowerCase().includes(lowerNeedle)) {
              hits.push(`${rel}:${idx + 1}  ${ln.trim().slice(0, 120)}`);
            }
          });
        }
      }
      const toolId = `grep-${Date.now()}`;
      setExpandedTools((prev) => ({ ...prev, [toolId]: true }));
      updateActiveSession((s) => ({
        ...s,
        items: [
          ...s.items,
          userItem,
          {
            id: toolId,
            kind: 'tool',
            toolName: 'grep',
            toolTarget: `"${needle}"`,
            toolOutput: hits.length > 0 ? hits.join('\n') : `No matches for "${needle}" in ${cwd}`,
            timestamp: nowTime(),
          },
        ],
      }));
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
              { id: `m-${Date.now()}`, kind: 'assistant', mode, text: `Switched model to \`${match.id}\` (${match.label}).`, timestamp: nowTime() },
            ],
          }));
          return;
        }
      }
      setModelQuery('');
      setModelModalOpen(true);
      return;
    }

    if (raw === '/themes' || raw.startsWith('/themes ') || raw.startsWith('/theme ')) {
      const arg = raw.replace(/^\/themes?\s*/, '').trim().toLowerCase() as OpencodeThemeId;
      if (arg && THEMES[arg]) {
        setThemeId(arg);
        updateActiveSession((s) => ({
          ...s,
          items: [...s.items, userItem, { id: `th-${Date.now()}`, kind: 'assistant', mode, text: `Theme set to \`${arg}\`.`, timestamp: nowTime() }],
        }));
        return;
      }
      const order: OpencodeThemeId[] = ['opencode', 'tokyonight', 'catppuccin'];
      const nextTheme = order[(order.indexOf(themeId) + 1) % order.length];
      setThemeId(nextTheme);
      updateActiveSession((s) => ({
        ...s,
        items: [...s.items, userItem, { id: `th-${Date.now()}`, kind: 'assistant', mode, text: `Switched theme to \`${nextTheme}\`.`, timestamp: nowTime() }],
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
            mode,
            text:
              `Sessions (\`/sessions new\` or \`/sessions <id>\`):\n` +
              sessions.map((sess) => `- ${sess.id === activeSession.id ? '**' : ''}\`${sess.id}\`${sess.id === activeSession.id ? '**' : ''} — ${sess.title} (${sess.updatedAt})`).join('\n'),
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
            mode,
            text: [
              `### OpenCode Commands & Shortcuts`,
              `- \`Tab\` — switch Build / Plan agent`,
              `- \`Ctrl+P\` — command palette`,
              `- \`Ctrl+B\` — toggle sidebar`,
              `- \`@file\` — attach a file from the workspace`,
              `- \`!cmd\` — run a shell command inline`,
              `- \`/models\` — search & switch OpenRouter models`,
              `- \`/init\` — generate \`AGENTS.md\` with inline diff`,
              `- \`/undo\` / \`/redo\` — revert or re-apply changes`,
              `- \`/themes\` — cycle theme (opencode, tokyonight, catppuccin)`,
              `- \`/exit\` — return to terminal`,
            ].join('\n'),
            timestamp: nowTime(),
          },
        ],
      }));
      return;
    }

    // Inline shell execution via `!`
    if (raw.startsWith('!')) {
      const shellCmd = raw.slice(1).trim();
      if (!shellCmd) return;
      const scopedTab: TerminalTab = { ...activeTab, lines: [], pendingInteraction: null, editor: null };
      const res = executeShellInput(shellCmd, { machines, tab: scopedTab });
      const updatedMachine = res.machines[frame.machineId];
      if (updatedMachine) onUpdateMachine(updatedMachine);
      const outLines = res.tab.lines.slice(1).map((l) => l.segments.map((seg) => seg.text).join('')).join('\n');
      const bashId = `bash-${Date.now()}`;
      setExpandedTools((prev) => ({ ...prev, [bashId]: true }));

      updateActiveSession((s) => ({
        ...s,
        tokens: s.tokens + 85,
        items: [
          ...s.items,
          userItem,
          {
            id: bashId,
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

    // Standalone `@file` or `@dir` click
    if (/^@[^\s]+$/.test(raw)) {
      const cleanRef = raw.slice(1).replace(/\/$/, '');
      const abs = normalizePath(cleanRef, cwd, home);
      const node = resolveNode(machine.root, abs, true);
      const toolId = `read-${Date.now()}-${cleanRef}`;
      if (node && node.type === 'file') {
        setExpandedTools((prev) => ({ ...prev, [toolId]: true }));
        updateActiveSession((s) => ({
          ...s,
          updatedAt: nowTime(),
          items: [
            ...s.items,
            userItem,
            {
              id: toolId,
              kind: 'tool',
              toolName: 'read',
              toolTarget: cleanRef,
              toolOutput: node.content.split('\n').slice(0, 60).join('\n').trimEnd() || '(empty file)',
              timestamp: nowTime(),
            },
          ],
        }));
      } else if (node && node.type === 'dir') {
        setExpandedTools((prev) => ({ ...prev, [toolId]: true }));
        updateActiveSession((s) => ({
          ...s,
          updatedAt: nowTime(),
          items: [
            ...s.items,
            userItem,
            {
              id: toolId,
              kind: 'tool',
              toolName: 'list',
              toolTarget: cleanRef,
              toolOutput: Object.keys(node.children).sort().join('  ') || '(empty directory)',
              timestamp: nowTime(),
            },
          ],
        }));
      } else {
        updateActiveSession((s) => ({
          ...s,
          items: [...s.items, userItem, { id: `err-${Date.now()}`, kind: 'error', text: `File not found: ${cleanRef}`, timestamp: nowTime() }],
        }));
      }
      return;
    }

    // Gather `@file` and mentioned existing workspace files
    const mentionedRefs = new Set<string>(Array.from(raw.matchAll(/@([^\s]+)/g)).map((m) => m[1].replace(/\/$/, '')));
    const bareFileMatches = Array.from(raw.matchAll(/\b([a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)*\.[a-zA-Z0-9]{1,8})\b/g)).map((m) => m[1]);
    for (const candidate of bareFileMatches) {
      if (mentionedRefs.size >= 8) break;
      if (mentionedRefs.has(candidate)) continue;
      const node = resolveNode(machine.root, normalizePath(candidate, cwd, home), true);
      if (node && node.type === 'file') mentionedRefs.add(candidate);
    }

    const toolItems: TimelineItem[] = [];
    const attachedFiles: Array<{ path: string; content: string }> = [];

    for (const cleanRef of mentionedRefs) {
      const abs = normalizePath(cleanRef, cwd, home);
      const node = resolveNode(machine.root, abs, true);
      if (node && node.type === 'file') {
        toolItems.push({
          id: `read-${Date.now()}-${cleanRef}`,
          kind: 'tool',
          toolName: 'read',
          toolTarget: cleanRef,
          toolOutput: node.content.split('\n').slice(0, 18).join('\n').trimEnd() || '(empty file)',
          timestamp: nowTime(),
        });
        attachedFiles.push({ path: cleanRef, content: node.content.slice(0, 16000) });
      } else if (node && node.type === 'dir') {
        toolItems.push({
          id: `list-${Date.now()}-${cleanRef}`,
          kind: 'tool',
          toolName: 'list',
          toolTarget: cleanRef,
          toolOutput: Object.keys(node.children).sort().join('  ') || '(empty directory)',
          timestamp: nowTime(),
        });
      }
    }

    const commitOpencodeResult = (
      result: {
        summary: string;
        actions: Array<{ type: 'write' | 'delete' | 'mkdir'; path: string; content?: string }>;
        commands: string[];
        modelUsed?: string;
        durationMs?: number;
        totalTokens?: number;
      },
      targetSessionId: string,
      baseMachine: HostMachine,
      turnMode: OpencodeMode,
      prependItems: TimelineItem[] = []
    ) => {
      const newItems: TimelineItem[] = [];
      const newUndoActions: UndoAction[] = [];
      const newModifiedMap = new Map<string, ModifiedFileRecord>();
      let didMutateMachine = false;
      let outputChars = result.summary.length;

      const cloned = result.actions.length > 0 ? (JSON.parse(JSON.stringify(baseMachine)) as HostMachine) : null;

      for (let idx = 0; idx < result.actions.length; idx++) {
        const act = result.actions[idx];
        if (!cloned || !act.path) continue;
        const absPath = normalizePath(act.path, cwd, home);
        const relLabel = absPath.startsWith(cwd + '/') ? absPath.slice(cwd.length + 1) : cwd === '/' ? absPath.slice(1) : absPath;

        const withinCwd = absPath === cwd || absPath.startsWith(cwd === '/' ? '/' : cwd + '/');
        if (!withinCwd && !act.path.startsWith('/')) {
          newItems.push({ id: `err-scope-${Date.now()}-${idx}`, kind: 'error', text: `Skipped path outside ${cwd}: ${act.path}`, timestamp: nowTime() });
          continue;
        }

        if (act.type === 'mkdir') {
          const dirErr = ensureParentDirs(cloned.root, `${absPath.replace(/\/$/, '')}/.keep`, frame.user, group);
          if (dirErr) {
            newItems.push({ id: `err-dir-${Date.now()}-${idx}`, kind: 'error', text: dirErr, timestamp: nowTime() });
            continue;
          }
          didMutateMachine = true;
          newItems.push({ id: `tool-mkdir-${Date.now()}-${idx}`, kind: 'tool', toolName: 'mkdir', toolTarget: relLabel, toolOutput: `Created directory ${relLabel}/`, timestamp: nowTime() });
          continue;
        }

        const prevNode = resolveNode(cloned.root, absPath, true);
        const beforeContent = prevNode && prevNode.type === 'file' ? prevNode.content : null;

        if (act.type === 'delete') {
          if (isDriveNodePath(cloned.root, absPath)) {
            newItems.push({ id: `err-ro-${Date.now()}-${idx}`, kind: 'error', text: `cannot delete '${absPath}': Read-only file system`, timestamp: nowTime() });
            continue;
          }
          if (beforeContent === null) {
            newItems.push({ id: `err-missing-${Date.now()}-${idx}`, kind: 'error', text: `File not found: ${relLabel}`, timestamp: nowTime() });
            continue;
          }
          const pInfo = resolveParentDir(cloned.root, absPath);
          if (pInfo) {
            delete pInfo.parent.children[pInfo.name];
            didMutateMachine = true;
            const diff = computeInlineDiff(beforeContent, null);
            newUndoActions.push({ absPath, beforeContent, afterContent: null });
            newModifiedMap.set(relLabel, { path: relLabel, additions: diff.additions, deletions: diff.deletions });
            newItems.push(
              { id: `tool-del-${Date.now()}-${idx}`, kind: 'tool', toolName: 'delete', toolTarget: relLabel, additions: diff.additions, deletions: diff.deletions, timestamp: nowTime() },
              { id: `diff-del-${Date.now()}-${idx}`, kind: 'diff', filePath: relLabel, diffLines: diff.lines, additions: diff.additions, deletions: diff.deletions, timestamp: nowTime() }
            );
          }
          continue;
        }

        const nextContent = act.content ?? '';
        outputChars += nextContent.length;
        const dirErr = ensureParentDirs(cloned.root, absPath, frame.user, group);
        if (dirErr) {
          newItems.push({ id: `err-dir-${Date.now()}-${idx}`, kind: 'error', text: dirErr, timestamp: nowTime() });
          continue;
        }

        const writeErr = writeFileAtPath(cloned, absPath, nextContent, frame.user, group, false, '0644');
        if (writeErr) {
          newItems.push({ id: `err-wr-${Date.now()}-${idx}`, kind: 'error', text: writeErr, timestamp: nowTime() });
          continue;
        }

        didMutateMachine = true;
        const diff = computeInlineDiff(beforeContent, nextContent);
        newUndoActions.push({ absPath, beforeContent, afterContent: nextContent });
        newModifiedMap.set(relLabel, { path: relLabel, additions: diff.additions, deletions: diff.deletions });
        newItems.push(
          {
            id: `tool-wr-${Date.now()}-${idx}`,
            kind: 'tool',
            toolName: beforeContent === null ? 'write' : 'edit',
            toolTarget: relLabel,
            additions: diff.additions,
            deletions: diff.deletions,
            timestamp: nowTime(),
          },
          {
            id: `diff-wr-${Date.now()}-${idx}`,
            kind: 'diff',
            filePath: relLabel,
            diffLines: diff.lines,
            additions: diff.additions,
            deletions: diff.deletions,
            timestamp: nowTime(),
          }
        );
      }

      if (didMutateMachine && cloned) onUpdateMachine(cloned);

      const addedTokens =
        result.totalTokens && result.totalTokens > 0
          ? result.totalTokens
          : Math.max(90, Math.ceil((raw.length + outputChars) / 4));

      newItems.push({
        id: `asst-${Date.now()}`,
        kind: 'assistant',
        text: result.summary,
        mode: turnMode,
        modelUsed: result.modelUsed,
        durationMs: result.durationMs,
        tokensUsed: addedTokens,
        commands: result.commands.length > 0 ? result.commands : undefined,
        timestamp: nowTime(),
      });

      setSessions((prev) =>
        prev.map((s) => {
          if (s.id !== targetSessionId) return s;
          const keptMod = s.modifiedFiles.filter((f) => !newModifiedMap.has(f.path));
          return {
            ...s,
            updatedAt: nowTime(),
            tokens: s.tokens + addedTokens,
            lastModelUsed: result.modelUsed || s.lastModelUsed,
            modifiedFiles: [...Array.from(newModifiedMap.values()), ...keptMod],
            undoStack: [...s.undoStack, ...newUndoActions],
            redoStack: newUndoActions.length > 0 ? [] : s.redoStack,
            items: [...s.items, ...prependItems, ...newItems],
          };
        })
      );
    };

    const cwdNode = resolveNode(machine.root, cwd, true);
    const dirEntries = cwdNode && cwdNode.type === 'dir' ? Object.keys(cwdNode.children).sort() : [];

    if (!liveConfigured) {
      const result = runLocalOpencodePrompt({ raw, mode, cwd, dirEntries, attachedFiles });
      commitOpencodeResult(
        { ...result, modelUsed: 'workspace-engine' },
        activeSession.id,
        machine,
        mode,
        [userItem, ...toolItems]
      );
      return;
    }

    if (isGenerating) return;

    const targetSessionId = activeSession.id;
    const baseMachine = machine;
    const requestMode = mode;
    const requestModel = activeModel.id;

    const entryMap = new Map<string, { path: string; type: string }>();
    for (const name of dirEntries) {
      const node = cwdNode && cwdNode.type === 'dir' ? cwdNode.children[name] : undefined;
      entryMap.set(name, { path: name, type: node?.type === 'dir' ? 'dir' : 'file' });
    }
    for (const rel of vfsFiles.slice(0, 60)) {
      entryMap.set(rel.replace(/\/$/, ''), { path: rel.replace(/\/$/, ''), type: rel.endsWith('/') ? 'dir' : 'file' });
    }

    const historyForApi = activeSession.items
      .filter((it) => (it.kind === 'user' || it.kind === 'assistant') && typeof it.text === 'string' && it.text.trim())
      .slice(-8)
      .map((it) => ({ role: it.kind === 'user' ? 'user' : 'assistant', text: (it.text || '').slice(0, 2000) }));

    updateActiveSession((s) => ({
      ...s,
      updatedAt: nowTime(),
      items: [...s.items, userItem, ...toolItems],
    }));

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsGenerating(true);

    void (async () => {
      try {
        const res = await fetch('/api/opencode/agent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            prompt: raw,
            mode: requestMode,
            model: requestModel,
            cwd,
            hostname: baseMachine.hostname,
            entries: Array.from(entryMap.values()).slice(0, 80),
            files: attachedFiles,
            history: historyForApi,
          }),
        });

        const payload = (await res.json().catch(() => ({}))) as {
          error?: string;
          summary?: string;
          actions?: Array<{ type: 'write' | 'delete' | 'mkdir'; path: string; content?: string }>;
          commands?: string[];
          modelUsed?: string;
          durationMs?: number;
          usage?: { totalTokens?: number };
        };

        if (!res.ok) {
          setSessions((prev) =>
            prev.map((s) =>
              s.id === targetSessionId
                ? {
                    ...s,
                    items: [...s.items, { id: `err-${Date.now()}`, kind: 'error', text: payload.error || `Request failed (${res.status}).`, timestamp: nowTime() }],
                  }
                : s
            )
          );
          return;
        }

        commitOpencodeResult(
          {
            summary: payload.summary || 'Completed request.',
            actions: requestMode === 'build' && Array.isArray(payload.actions) ? payload.actions : [],
            commands: Array.isArray(payload.commands) ? payload.commands : [],
            modelUsed: payload.modelUsed || requestModel,
            durationMs: payload.durationMs,
            totalTokens: payload.usage?.totalTokens,
          },
          targetSessionId,
          baseMachine,
          requestMode
        );
      } catch (err: unknown) {
        const isAbort = (err as { name?: string })?.name === 'AbortError';
        setSessions((prev) =>
          prev.map((s) =>
            s.id === targetSessionId
              ? {
                  ...s,
                  items: [
                    ...s.items,
                    {
                      id: `${isAbort ? 'abort' : 'err-net'}-${Date.now()}`,
                      kind: isAbort ? 'assistant' : 'error',
                      mode: requestMode,
                      text: isAbort ? 'Request cancelled.' : err instanceof Error ? err.message : 'Network error calling OpenCode.',
                      timestamp: nowTime(),
                    },
                  ],
                }
              : s
          )
        );
      } finally {
        if (abortControllerRef.current === controller) abortControllerRef.current = null;
        setIsGenerating(false);
      }
    })();
  };

  const applySlashCompletion = (cmd: string) => {
    setInput(cmd);
    inputRef.current?.focus();
  };

  const applyAtCompletion = (fileRel: string) => {
    setInput((prev) => prev.replace(/(?:^|\s)@([^\s]*)$/, (full) => `${full.startsWith(' ') ? ' ' : ''}@${fileRel} `));
    inputRef.current?.focus();
  };

  const paletteCommands = useMemo(
    () => [
      { id: 'switch-model', label: 'Switch model', shortcut: '/models', run: () => { setModelQuery(''); setModelModalOpen(true); } },
      { id: 'toggle-mode', label: `Switch agent to ${mode === 'build' ? 'Plan' : 'Build'}`, shortcut: 'Tab', run: () => setMode((m) => (m === 'build' ? 'plan' : 'build')) },
      { id: 'toggle-sidebar', label: `${sidebarOpen ? 'Hide' : 'Show'} sidebar`, shortcut: 'Ctrl+B', run: () => setSidebarOpen((o) => !o) },
      { id: 'init', label: 'Initialize AGENTS.md', shortcut: '/init', run: runInitCommand },
      { id: 'undo', label: 'Undo last file change', shortcut: '/undo', run: runUndo },
      { id: 'redo', label: 'Redo last file change', shortcut: '/redo', run: runRedo },
      { id: 'new-sess', label: 'New session', shortcut: '/new', run: createNewSession },
      ...(['opencode', 'tokyonight', 'catppuccin'] as OpencodeThemeId[]).map((tid) => ({
        id: `theme-${tid}`,
        label: `Theme: ${tid}`,
        shortcut: tid === themeId ? 'active' : '',
        run: () => setThemeId(tid),
      })),
      { id: 'clear', label: 'Clear timeline', shortcut: '/clear', run: () => updateActiveSession((s) => ({ ...s, items: [] })) },
      { id: 'exit', label: 'Exit OpenCode', shortcut: 'Esc', run: onQuit },
    ],
    [mode, sidebarOpen, themeId, activeSession, machine, cwd]
  );

  const filteredPalette = useMemo(() => {
    const q = paletteQuery.trim().toLowerCase();
    if (!q) return paletteCommands;
    return paletteCommands.filter((c) => c.label.toLowerCase().includes(q) || c.shortcut.toLowerCase().includes(q));
  }, [paletteCommands, paletteQuery]);

  useEffect(() => {
    setPaletteIndex(0);
  }, [paletteQuery, paletteOpen]);

  const handleGlobalKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const key = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && key === 'p') {
      e.preventDefault();
      setModelModalOpen(false);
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
      if (modelModalOpen) {
        setModelModalOpen(false);
      } else if (paletteOpen) {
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
    '--oc-primary': theme.primary,
    '--oc-build': theme.build,
    '--oc-plan': theme.plan,
    '--oc-green': theme.green,
    '--oc-red': theme.red,
  } as React.CSSProperties;

  const isEmptySession = activeSession.items.length === 0;
  const activeAgentColor = mode === 'build' ? theme.build : theme.plan;
  const displayContextWindow = activeModel.contextLength || 200000;
  const contextPct = Math.min(100, Math.round((activeSession.tokens / displayContextWindow) * 100));

  const renderPromptBox = (centered: boolean) => (
    <div className={centered ? 'w-full max-w-2xl' : 'relative px-4 pb-3 pt-1 shrink-0'}>
      {(slashSuggestions.length > 0 || atSuggestions.length > 0) && (
        <div
          className="mb-2 overflow-hidden max-h-52 overflow-y-auto"
          style={{ backgroundColor: theme.surface, border: `1px solid ${theme.border}` }}
        >
          {slashSuggestions.length > 0
            ? slashSuggestions.map((s, idx) => (
                <button
                  key={s.cmd}
                  type="button"
                  onClick={() => applySlashCompletion(s.cmd)}
                  className="w-full flex items-center justify-between px-3 py-1.5 text-left text-xs cursor-pointer"
                  style={{ backgroundColor: idx === pickerIndex ? theme.elevated : 'transparent' }}
                >
                  <span style={{ color: theme.primary }}>{s.cmd}</span>
                  <span className="text-[var(--oc-muted)] truncate ml-4">{s.desc}</span>
                </button>
              ))
            : atSuggestions.map((f, idx) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => applyAtCompletion(f)}
                  className="w-full flex items-center justify-between px-3 py-1.5 text-left text-xs cursor-pointer"
                  style={{ backgroundColor: idx === pickerIndex ? theme.elevated : 'transparent' }}
                >
                  <span style={{ color: theme.green }}>@{f}</span>
                  <span className="text-[var(--oc-muted)]">{f.endsWith('/') ? 'dir' : 'file'}</span>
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
        style={{
          backgroundColor: theme.surface,
          border: `1px solid ${theme.border}`,
          borderTopColor: input.startsWith('!') ? theme.primary : theme.border,
        }}
        className="px-4 py-3"
      >
        <div className="flex items-center gap-2.5">
          {input.startsWith('!') && (
            <span className="text-[11px] font-semibold shrink-0" style={{ color: theme.primary }}>
              shell
            </span>
          )}
          <input
            ref={inputRef}
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder='Ask anything... "Build a responsive todo app"'
            autoFocus
            spellCheck={false}
            aria-label="OpenCode prompt input"
            className="flex-1 min-w-0 bg-transparent text-[13px] text-[var(--oc-text)] placeholder:text-[var(--oc-muted)] focus:outline-none"
          />
          {isGenerating && (
            <button
              type="button"
              onClick={() => abortControllerRef.current?.abort()}
              className="text-[11px] px-2 py-0.5 text-[var(--oc-muted)] hover:text-[var(--oc-text)] cursor-pointer shrink-0"
              style={{ backgroundColor: theme.elevated }}
            >
              esc cancel
            </button>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 mt-3 text-[12px]">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMode((m) => (m === 'build' ? 'plan' : 'build'))}
              className="font-semibold whitespace-nowrap shrink-0 cursor-pointer hover:opacity-85 transition-opacity"
              style={{ color: activeAgentColor }}
            >
              {mode === 'build' ? 'Build' : 'Plan'}
            </button>
            <span className="text-[var(--oc-muted)] shrink-0">·</span>
            <button
              type="button"
              onClick={() => {
                setModelQuery('');
                setModelModalOpen(true);
              }}
              className="text-[var(--oc-text)] hover:opacity-80 truncate cursor-pointer"
              title={activeModel.id}
            >
              {shortModelName(activeModel.id)}
            </button>
            <span className="hidden sm:inline text-[var(--oc-muted)] shrink-0">·</span>
            <span className="hidden sm:inline text-[var(--oc-muted)] whitespace-nowrap shrink-0">
              {activeModel.provider}
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0 text-[11px] text-[var(--oc-muted)]">
            <span className="hidden md:inline whitespace-nowrap">
              <span className="text-[var(--oc-text)]">tab</span> agents
            </span>
            <span className="hidden md:inline whitespace-nowrap">
              <span className="text-[var(--oc-text)]">ctrl+p</span> commands
            </span>
            <button
              type="submit"
              disabled={isGenerating}
              className="text-[var(--oc-text)] hover:opacity-80 disabled:opacity-40 whitespace-nowrap cursor-pointer"
            >
              {isGenerating ? 'running' : 'enter ↵'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );

  return (
    <div
      style={themeVars}
      onKeyDown={handleGlobalKeyDown}
      className="relative flex flex-1 flex-col min-h-0 bg-[var(--oc-bg)] text-[var(--oc-text)] font-mono text-[13px]"
    >
      {/* Minimal Single-Row Header */}
      <header className="flex items-center justify-between gap-4 px-4 py-2 bg-[var(--oc-bg)] border-b border-[var(--oc-border)] shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="font-semibold tracking-tight whitespace-nowrap shrink-0">
            <span className="text-[var(--oc-muted)]">open</span>
            <span className="text-[var(--oc-text)]">code</span>
          </span>
          <span className="text-[var(--oc-muted)] shrink-0">/</span>
          <span className="text-xs text-[var(--oc-muted)] truncate">{activeSession.title}</span>
        </div>

        <div className="flex items-center gap-4 shrink-0 text-xs text-[var(--oc-muted)]">
          <button
            type="button"
            onClick={() => {
              setModelQuery('');
              setModelModalOpen(true);
            }}
            className="hover:text-[var(--oc-text)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Models
          </button>
          <button
            type="button"
            onClick={() => {
              setPaletteQuery('');
              setPaletteOpen(true);
            }}
            className="hover:text-[var(--oc-text)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Commands
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpen((o) => !o)}
            className="hover:text-[var(--oc-text)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {sidebarOpen ? 'Hide Panel' : 'Panel'}
          </button>
          <button
            type="button"
            onClick={onQuit}
            className="hover:text-[var(--oc-text)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Exit
          </button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="relative flex flex-1 min-h-0">
        <div
          onClick={() => {
            const sel = window.getSelection();
            if (!sel || sel.isCollapsed || sel.toString().length === 0) {
              if (!paletteOpen && !modelModalOpen) inputRef.current?.focus();
            }
          }}
          className="flex flex-1 flex-col min-w-0 min-h-0"
        >
          <div ref={timelineRef} className="flex-1 overflow-y-auto px-4 md:px-6 py-5 space-y-4 select-text">
            {isEmptySession ? (
              <div className="flex flex-col items-center justify-center min-h-[82%] py-8 px-2">
                <div className="flex flex-col items-center w-full max-w-2xl space-y-7">
                  {/* Iconic Two-Tone opencode Wordmark */}
                  <div className="flex flex-col items-center space-y-2 select-none">
                    <div className="flex items-start gap-2 sm:gap-3 font-mono text-[13px] sm:text-[15px] leading-[1.1] tracking-tight">
                      <pre style={{ color: theme.muted }}>{OPEN_WORDMARK_LINES.join('\n')}</pre>
                      <pre style={{ color: theme.text }}>{CODE_WORDMARK_LINES.join('\n')}</pre>
                    </div>
                  </div>

                  {/* Centered Signature Prompt Box */}
                  {renderPromptBox(true)}

                  {/* Quiet Example Tips */}
                  <div className="w-full max-w-2xl flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2 text-[12px] text-[var(--oc-muted)] px-1">
                    {QUICK_TIPS.map((tip) => (
                      <button
                        key={tip.cmd}
                        type="button"
                        onClick={() => executePromptOrCommand(tip.cmd)}
                        className="text-left hover:text-[var(--oc-text)] transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <span style={{ color: theme.primary }}>→</span> {tip.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="max-w-4xl mx-auto w-full space-y-4">
                {activeSession.items.map((item) => {
                  if (item.kind === 'user') {
                    return (
                      <div
                        key={item.id}
                        className="px-4 py-3"
                        style={{
                          backgroundColor: theme.surface,
                          border: `1px solid ${theme.border}`,
                        }}
                      >
                        <div className="text-[var(--oc-text)] whitespace-pre-wrap break-words leading-relaxed">
                          {item.text}
                        </div>
                        <div className="flex items-center gap-2 mt-2 text-[11px] text-[var(--oc-muted)]">
                          <span style={{ color: item.mode === 'plan' ? theme.plan : theme.build }}>
                            {item.mode === 'plan' ? 'Plan' : 'Build'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{item.timestamp}</span>
                        </div>
                      </div>
                    );
                  }

                  if (item.kind === 'tool') {
                    const isOpen = Boolean(expandedTools[item.id]);
                    const hasOutput = Boolean(item.toolOutput);
                    return (
                      <div key={item.id} className="text-[12px]">
                        <button
                          type="button"
                          onClick={() => hasOutput && setExpandedTools((prev) => ({ ...prev, [item.id]: !prev[item.id] }))}
                          className={`flex items-center gap-2 w-full text-left py-0.5 px-1 ${hasOutput ? 'cursor-pointer hover:bg-[var(--oc-surface)]' : 'cursor-default'}`}
                        >
                          <span className="w-3 text-center shrink-0" style={{ color: theme.muted }}>
                            {toolGlyph(item.toolName)}
                          </span>
                          <span className="font-medium shrink-0" style={{ color: theme.primary }}>
                            {item.toolName}
                          </span>
                          <span className="text-[var(--oc-text)] truncate">{item.toolTarget}</span>
                          {(item.additions !== undefined || item.deletions !== undefined) && (
                            <span className="tabular-nums shrink-0 text-[11px]">
                              <span style={{ color: theme.green }}>+{item.additions ?? 0}</span>{' '}
                              <span style={{ color: theme.red }}>-{item.deletions ?? 0}</span>
                            </span>
                          )}
                          {hasOutput && (
                            <span className="ml-auto text-[11px] text-[var(--oc-muted)] shrink-0">
                              {isOpen ? 'hide' : 'view'}
                            </span>
                          )}
                        </button>
                        {hasOutput && isOpen && (
                          <pre
                            className="mt-1 ml-5 px-3 py-2 text-[11.5px] whitespace-pre-wrap break-all overflow-x-auto leading-relaxed"
                            style={{
                              backgroundColor: theme.surface,
                              border: `1px solid ${theme.border}`,
                              color: theme.muted,
                            }}
                          >
                            {item.toolOutput}
                          </pre>
                        )}
                      </div>
                    );
                  }

                  if (item.kind === 'diff') {
                    const isCollapsed = Boolean(collapsedDiffs[item.id]);
                    return (
                      <div
                        key={item.id}
                        className="overflow-hidden"
                        style={{ backgroundColor: theme.surface, border: `1px solid ${theme.border}` }}
                      >
                        <button
                          type="button"
                          onClick={() => setCollapsedDiffs((prev) => ({ ...prev, [item.id]: !prev[item.id] }))}
                          className="w-full flex items-center justify-between px-3 py-1.5 text-xs cursor-pointer hover:bg-[var(--oc-elevated)] transition-colors"
                          style={{ borderBottom: isCollapsed ? 'none' : `1px solid ${theme.border}` }}
                        >
                          <span className="text-[var(--oc-text)] truncate">{item.filePath}</span>
                          <span className="tabular-nums shrink-0 flex items-center gap-2">
                            <span style={{ color: theme.green }}>+{item.additions ?? 0}</span>
                            <span style={{ color: theme.red }}>-{item.deletions ?? 0}</span>
                            <span className="text-[11px] text-[var(--oc-muted)]">
                              {isCollapsed ? 'expand' : 'collapse'}
                            </span>
                          </span>
                        </button>
                        {!isCollapsed && (
                          <div className="text-[12px] font-mono leading-5 overflow-x-auto">
                            {(item.diffLines || []).map((dl, idx) => (
                              <div
                                key={idx}
                                style={{
                                  backgroundColor:
                                    dl.type === 'add' ? theme.diffAddBg : dl.type === 'del' ? theme.diffDelBg : 'transparent',
                                  color: dl.type === 'add' ? theme.green : dl.type === 'del' ? theme.red : theme.muted,
                                }}
                                className="flex px-3 whitespace-pre"
                              >
                                <span className="w-7 select-none opacity-50 tabular-nums shrink-0 text-right pr-2">
                                  {dl.oldLine ?? ''}
                                </span>
                                <span className="w-7 select-none opacity-50 tabular-nums shrink-0 text-right pr-2">
                                  {dl.newLine ?? ''}
                                </span>
                                <span className="w-4 select-none shrink-0">
                                  {dl.type === 'add' ? '+' : dl.type === 'del' ? '-' : ' '}
                                </span>
                                <span>{dl.text}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  }

                  if (item.kind === 'error') {
                    return (
                      <div
                        key={item.id}
                        className="px-3.5 py-2.5 text-xs"
                        style={{
                          color: theme.red,
                          backgroundColor: theme.diffDelBg,
                          border: `1px solid ${theme.border}`,
                        }}
                      >
                        {item.text}
                      </div>
                    );
                  }

                  return (
                    <div key={item.id} className="px-1 py-0.5 space-y-2">
                      <OpencodeMarkdown
                        content={item.text || ''}
                        accentColor={theme.primary}
                        codeBg={theme.surface}
                        borderColor={theme.border}
                        mutedColor={theme.muted}
                        textColor={theme.text}
                      />
                      {item.commands && item.commands.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {item.commands.map((cmd) => (
                            <button
                              key={cmd}
                              type="button"
                              onClick={() => executePromptOrCommand(`!${cmd}`)}
                              className="px-2.5 py-1 text-xs font-mono cursor-pointer hover:opacity-85 transition-opacity"
                              style={{
                                backgroundColor: theme.surface,
                                border: `1px solid ${theme.border}`,
                                color: theme.primary,
                              }}
                            >
                              $ {cmd}
                            </button>
                          ))}
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--oc-muted)] pt-0.5">
                        <span style={{ color: item.mode === 'plan' ? theme.plan : theme.build }}>
                          ▣ {item.mode === 'plan' ? 'Plan' : 'Build'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{item.modelUsed || shortModelName(activeModel.id)}</span>
                        {typeof item.durationMs === 'number' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">{(item.durationMs / 1000).toFixed(1)}s</span>
                          </>
                        )}
                        {typeof item.tokensUsed === 'number' && item.tokensUsed > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">{item.tokensUsed.toLocaleString()} tok</span>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}

                {isGenerating && (
                  <div className="flex items-center justify-between gap-3 px-1 py-1 text-xs text-[var(--oc-muted)]">
                    <span>
                      <span style={{ color: activeAgentColor }}>
                        ▣ {mode === 'build' ? 'Build' : 'Plan'}
                      </span>
                      {' · '}
                      <span className="text-[var(--oc-text)]">{shortModelName(activeModel.id)}</span>
                      {' · '}
                      <span className="tabular-nums">thinking ({elapsedSec.toFixed(1)}s)</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => abortControllerRef.current?.abort()}
                      className="text-[11px] hover:text-[var(--oc-text)] cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Bottom Prompt Box when session has messages */}
          {!isEmptySession && (
            <div className="max-w-4xl mx-auto w-full">{renderPromptBox(false)}</div>
          )}
        </div>

        {/* Collapsible Minimal Right Sidebar */}
        {sidebarOpen && (
          <aside className="absolute md:static inset-y-0 right-0 z-20 flex w-[264px] shrink-0 flex-col border-l border-[var(--oc-border)] bg-[var(--oc-surface)] overflow-y-auto p-4 space-y-5 text-xs shadow-xl md:shadow-none">
            <div className="space-y-1">
              <div className="text-[var(--oc-text)] font-medium truncate">{activeSession.title}</div>
              <div className="text-[var(--oc-muted)] truncate">{cwd}</div>
            </div>

            <div className="pt-3 border-t border-[var(--oc-border)] space-y-2">
              <div className="font-semibold text-[var(--oc-text)]">Context</div>
              <div className="flex items-center justify-between text-[var(--oc-muted)]">
                <span>Tokens</span>
                <span className="tabular-nums text-[var(--oc-text)]">
                  {activeSession.tokens.toLocaleString()}
                </span>
              </div>
              <div className="flex items-center justify-between text-[var(--oc-muted)]">
                <span>Used</span>
                <span className="tabular-nums text-[var(--oc-text)]">{contextPct}%</span>
              </div>
              <div className="flex items-center justify-between text-[var(--oc-muted)]">
                <span>Cost</span>
                <span className="tabular-nums text-[var(--oc-text)]">${activeSession.cost.toFixed(4)}</span>
              </div>
            </div>

            <div className="pt-3 border-t border-[var(--oc-border)] space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[var(--oc-text)]">Model</span>
                <button
                  type="button"
                  onClick={() => { setModelQuery(''); setModelModalOpen(true); }}
                  className="text-[11px] hover:text-[var(--oc-text)] text-[var(--oc-muted)] cursor-pointer"
                >
                  Change
                </button>
              </div>
              <div className="text-[var(--oc-text)] truncate" title={activeModel.id}>
                {shortModelName(activeModel.id)}
              </div>
              <div className="text-[11px] text-[var(--oc-muted)]">
                {liveConfigured ? `${activeModel.provider} · ${formatContextSize(displayContextWindow)}` : 'Local workspace mode'}
              </div>
              {activeSession.lastModelUsed && activeSession.lastModelUsed !== activeModel.id && (
                <div className="text-[11px] text-[var(--oc-muted)] truncate pt-0.5" title={activeSession.lastModelUsed}>
                  Last routed: {shortModelName(activeSession.lastModelUsed)}
                </div>
              )}
            </div>

            <div className="pt-3 border-t border-[var(--oc-border)] space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[var(--oc-text)]">Modified Files</span>
                <span className="tabular-nums text-[var(--oc-muted)]">{activeSession.modifiedFiles.length}</span>
              </div>
              {activeSession.modifiedFiles.length === 0 ? (
                <div className="text-[var(--oc-muted)]">None yet</div>
              ) : (
                <div className="space-y-1.5">
                  {activeSession.modifiedFiles.map((f) => (
                    <button
                      key={f.path}
                      type="button"
                      onClick={() => executePromptOrCommand(`@${f.path}`)}
                      className="w-full flex items-center justify-between gap-2 text-left hover:opacity-80 cursor-pointer"
                    >
                      <span className="text-[var(--oc-text)] truncate">{f.path}</span>
                      <span className="tabular-nums shrink-0 text-[11px]">
                        <span style={{ color: theme.green }}>+{f.additions}</span>{' '}
                        <span style={{ color: theme.red }}>-{f.deletions}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="pt-3 border-t border-[var(--oc-border)] space-y-1.5">
              <div className="font-semibold text-[var(--oc-text)]">LSP</div>
              {lspServers.length === 0 ? (
                <div className="text-[var(--oc-muted)]">No active servers</div>
              ) : (
                lspServers.map((lsp) => (
                  <div key={lsp.name} className="flex items-center justify-between">
                    <span className="text-[var(--oc-text)]">{lsp.name}</span>
                    <span style={{ color: theme.green }}>{lsp.status}</span>
                  </div>
                ))
              )}
            </div>
          </aside>
        )}
      </div>

      {/* Minimal Bottom Bar */}
      <footer className="flex items-center justify-between gap-4 px-4 py-1.5 bg-[var(--oc-bg)] border-t border-[var(--oc-border)] text-[11px] shrink-0 text-[var(--oc-muted)]">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="truncate">{cwd}</span>
          {gitActive && (
            <>
              <span aria-hidden="true">·</span>
              <span style={{ color: theme.primary }}>main</span>
            </>
          )}
          <span aria-hidden="true">·</span>
          <span className="tabular-nums whitespace-nowrap">v2.15.2</span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {(['opencode', 'tokyonight', 'catppuccin'] as OpencodeThemeId[]).map((tid) => (
            <button
              key={tid}
              type="button"
              onClick={() => setThemeId(tid)}
              className="px-1.5 py-0.5 cursor-pointer whitespace-nowrap transition-colors"
              style={{
                color: themeId === tid ? theme.text : theme.muted,
                backgroundColor: themeId === tid ? theme.elevated : 'transparent',
              }}
            >
              {tid}
            </button>
          ))}
        </div>
      </footer>

      {/* Model Picker Modal */}
      {modelModalOpen && (
        <div
          onClick={() => setModelModalOpen(false)}
          className="absolute inset-0 z-30 flex items-start justify-center pt-16 px-4 bg-black/70"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl overflow-hidden"
            style={{ backgroundColor: theme.surface, border: `1px solid ${theme.border}` }}
          >
            <div className="px-4 py-3 flex items-center justify-between" style={{ borderBottom: `1px solid ${theme.border}` }}>
              <span className="text-xs font-semibold text-[var(--oc-text)]">Select model</span>
              <span className="text-[11px] text-[var(--oc-muted)]">esc</span>
            </div>
            <div className="px-4 py-2.5" style={{ borderBottom: `1px solid ${theme.border}` }}>
              <input
                ref={modelInputRef}
                type="text"
                value={modelQuery}
                onChange={(e) => setModelQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setModelModalOpen(false);
                  } else if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setModelIndex((i) => (filteredModels.length ? (i + 1) % filteredModels.length : 0));
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setModelIndex((i) => (filteredModels.length ? (i - 1 + filteredModels.length) % filteredModels.length : 0));
                  } else if (e.key === 'Enter' && filteredModels[modelIndex]) {
                    e.preventDefault();
                    selectModel(filteredModels[modelIndex].id);
                    setModelModalOpen(false);
                  }
                }}
                placeholder="Search OpenRouter free models..."
                autoFocus
                spellCheck={false}
                className="w-full bg-transparent text-xs text-[var(--oc-text)] placeholder:text-[var(--oc-muted)] focus:outline-none"
              />
            </div>
            <div className="max-h-80 overflow-y-auto py-1">
              {filteredModels.length === 0 ? (
                <div className="px-4 py-4 text-xs text-[var(--oc-muted)]">No matching models.</div>
              ) : (
                filteredModels.map((m, idx) => {
                  const isActive = m.id === activeModel.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        selectModel(m.id);
                        setModelModalOpen(false);
                      }}
                      className="w-full flex items-center justify-between gap-4 px-4 py-2 text-left text-xs cursor-pointer"
                      style={{ backgroundColor: idx === modelIndex ? theme.elevated : 'transparent' }}
                    >
                      <div className="min-w-0">
                        <div className="truncate" style={{ color: isActive ? theme.primary : theme.text }}>
                          {isActive ? '● ' : '  '}
                          {m.label}
                        </div>
                        <div className="text-[11px] text-[var(--oc-muted)] truncate pl-3">{m.id}</div>
                      </div>
                      <div className="text-[11px] text-[var(--oc-muted)] shrink-0 tabular-nums whitespace-nowrap">
                        {formatContextSize(m.contextLength)} · {m.isFree ? 'free' : `$${m.ratePer1k}/1k`}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Command Palette Modal (Ctrl+P) */}
      {paletteOpen && (
        <div
          onClick={() => setPaletteOpen(false)}
          className="absolute inset-0 z-30 flex items-start justify-center pt-16 px-4 bg-black/70"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg overflow-hidden"
            style={{ backgroundColor: theme.surface, border: `1px solid ${theme.border}` }}
          >
            <div className="px-4 py-2.5" style={{ borderBottom: `1px solid ${theme.border}` }}>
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
                    setPaletteIndex((i) => (filteredPalette.length ? (i + 1) % filteredPalette.length : 0));
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setPaletteIndex((i) => (filteredPalette.length ? (i - 1 + filteredPalette.length) % filteredPalette.length : 0));
                  } else if (e.key === 'Enter' && filteredPalette[paletteIndex]) {
                    e.preventDefault();
                    const picked = filteredPalette[paletteIndex];
                    setPaletteOpen(false);
                    picked.run();
                  }
                }}
                placeholder="Search commands..."
                autoFocus
                spellCheck={false}
                className="w-full bg-transparent text-xs text-[var(--oc-text)] placeholder:text-[var(--oc-muted)] focus:outline-none"
              />
            </div>

            <div className="max-h-72 overflow-y-auto py-1">
              {filteredPalette.length === 0 ? (
                <div className="px-4 py-4 text-xs text-[var(--oc-muted)]">No matching commands.</div>
              ) : (
                filteredPalette.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setPaletteOpen(false);
                      item.run();
                    }}
                    className="w-full flex items-center justify-between px-4 py-2 text-left text-xs cursor-pointer"
                    style={{ backgroundColor: idx === paletteIndex ? theme.elevated : 'transparent' }}
                  >
                    <span className="text-[var(--oc-text)]">{item.label}</span>
                    {item.shortcut && (
                      <span className="text-[var(--oc-muted)] whitespace-nowrap ml-3">{item.shortcut}</span>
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
