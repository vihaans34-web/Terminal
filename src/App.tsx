import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createInitialMachines,
  provisionLocalAccount,
  sanitizeUnixName,
} from './data/virtualSystems';
import {
  DriveRuntimeContext,
  executeShellInput,
  findUnfetchedDriveFilesInCommand,
  getActiveFrame,
  recordKnownHostEntry,
  textLine,
} from './engine/shell';
import { cloneMachineMap, normalizePath, resolveNode, writeFileAtPath } from './engine/vfs';
import {
  DriveConnectionStatus,
  DriveUserSummary,
  HostMachine,
  TerminalTab,
  UserProfile,
  VfsDirectory,
} from './types/terminal';
import { LoginScreen } from './components/LoginScreen';
import { TerminalViewport } from './components/TerminalViewport';
import {
  clearAccessToken,
  getAccessToken,
  googleSignIn,
  googleSignOut,
  initAuth,
} from './services/googleAuth';
import {
  buildLocalFolderDriveTree,
  DriveUnauthorizedError,
  fetchDriveFileContent,
  syncGoogleDriveTree,
} from './services/googleDrive';

const STORAGE_KEY_MACHINES = 'relayterm_virtual_machines_v3';
const STORAGE_KEY_SESSION = 'terminal_session_v1';
const STORAGE_KEY_PROFILE = 'terminal_profile_v1';
const STORAGE_KEY_SAVED_PROFILES = 'terminal_saved_profiles_v1';
const STORAGE_KEY_INPUT_DRAFTS = 'terminal_input_drafts_v1';
const STORAGE_KEY_EDITOR_DRAFTS = 'terminal_editor_drafts_v1';
const MAX_PERSISTED_LINES = 1500;

interface SavedSession {
  tabs: TerminalTab[];
  activeTabId: string;
}

const DEFAULT_ZSH_ALIASES: Record<string, string> = {
  ll: 'ls -al',
  la: 'ls -A',
  l: 'ls -lh',
  'ls-al': 'ls -al',
  '..': 'cd ..',
  '...': 'cd ../..',
};

function clearDraftStorage() {
  try {
    localStorage.removeItem(STORAGE_KEY_INPUT_DRAFTS);
    localStorage.removeItem(STORAGE_KEY_EDITOR_DRAFTS);
  } catch {
    // Ignore storage errors
  }
}

function clearDriveChildrenOnMachine(machine: HostMachine): void {
  const clearMount = (dirNode: VfsDirectory | undefined) => {
    if (!dirNode || dirNode.type !== 'dir') return;
    const driveNode = dirNode.children.drive;
    if (driveNode && driveNode.type === 'dir') {
      driveNode.children = {};
      driveNode.isDrive = true;
    }
  };

  clearMount(machine.root.children.root as VfsDirectory | undefined);
  const homeParent = machine.root.children.home;
  if (homeParent && homeParent.type === 'dir') {
    for (const child of Object.values(homeParent.children)) {
      if (child.type === 'dir') {
        clearMount(child);
      }
    }
  }
}

function stripDriveFromMachines(machines: Record<string, HostMachine>): Record<string, HostMachine> {
  const cloned = cloneMachineMap(machines);
  if (cloned.local) {
    clearDriveChildrenOnMachine(cloned.local);
  }
  return cloned;
}

function mountDriveTreeOnMachine(
  machine: HostMachine,
  driveRoot: VfsDirectory,
  username: string
): void {
  const homePath = username === 'root' ? '/root' : `/home/${username}`;
  const homeNode = resolveNode(machine.root, homePath, true);
  if (homeNode && homeNode.type === 'dir') {
    homeNode.children.drive = driveRoot;
  }
}

function createInitialTab(id: string, username: string, hostname: string): TerminalTab {
  const home = username === 'root' ? '/root' : `/home/${username}`;
  return {
    id,
    title: `${username}@${hostname}`,
    stack: [
      {
        machineId: 'local',
        user: username,
        cwd: home,
        env: {
          USER: username,
          LOGNAME: username,
          HOME: home,
          HOSTNAME: hostname,
          PATH: '/usr/local/bin:/usr/bin:/bin',
          SHELL: '/bin/zsh',
          ZSH_VERSION: '5.9',
          HISTFILE: `${home}/.zsh_history`,
          EDITOR: 'vim',
          TERM: 'xterm-256color',
          PWD: home,
        },
        aliases: { ...DEFAULT_ZSH_ALIASES },
      },
    ],
    lines: [],
    history: [],
    lastExitCode: 0,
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
        if (parsed['bandit.labs.overthewire.org'].role !== 'OverTheWire Bandit Lab (Hardened v2)') {
          parsed['bandit.labs.overthewire.org'] =
            createInitialMachines()['bandit.labs.overthewire.org'];
        }
        clearDriveChildrenOnMachine(parsed.local);
        return parsed;
      }
    }
  } catch {
    // Fall back to fresh machines
  }
  return createInitialMachines();
}

function loadSavedProfile(): UserProfile | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_PROFILE);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<UserProfile>;
      if (parsed && typeof parsed.username === 'string' && typeof parsed.hostname === 'string') {
        return {
          username: parsed.username,
          hostname: parsed.hostname,
          loggedIn: Boolean(parsed.loggedIn),
          lastUsedAt: parsed.lastUsedAt,
        };
      }
    }
  } catch {
    // Ignore parse errors
  }
  return null;
}

function loadSavedProfilesList(): UserProfile[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_SAVED_PROFILES);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter(
          (p): p is UserProfile =>
            Boolean(p && typeof p.username === 'string' && typeof p.hostname === 'string')
        );
      }
    }
  } catch {
    // Ignore parse errors
  }
  return [];
}

function loadSavedSession(
  machines: Record<string, HostMachine>,
  profile: UserProfile | null
): SavedSession {
  const fallbackUser = profile?.username || 'user';
  const fallbackHost = profile?.hostname || 'computer';

  try {
    const raw = localStorage.getItem(STORAGE_KEY_SESSION);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SavedSession>;
      if (Array.isArray(parsed.tabs) && parsed.tabs.length > 0) {
        const validTabs = parsed.tabs
          .filter((t): t is TerminalTab => {
            if (!t || typeof t.id !== 'string' || !Array.isArray(t.stack) || t.stack.length === 0) {
              return false;
            }
            const top = t.stack[t.stack.length - 1];
            return Boolean(machines[top.machineId]?.users[top.user]);
          })
          .map((t) => ({
            ...t,
            liveSsh: null,
            stack: t.stack.map((frame) => ({
              ...frame,
              env: {
                ...frame.env,
                SHELL:
                  !frame.env.SHELL || frame.env.SHELL === '/bin/relaysh'
                    ? '/bin/zsh'
                    : frame.env.SHELL,
                ZSH_VERSION: frame.env.ZSH_VERSION || '5.9',
              },
              aliases: frame.aliases || { ...DEFAULT_ZSH_ALIASES },
            })),
          }));
        if (validTabs.length > 0) {
          const activeId =
            typeof parsed.activeTabId === 'string' && validTabs.some((t) => t.id === parsed.activeTabId)
              ? parsed.activeTabId
              : validTabs[0].id;
          return { tabs: validTabs, activeTabId: activeId };
        }
      }
    }
  } catch {
    // Fall back to fresh tab
  }
  const initialTab = createInitialTab(`tab-${Date.now()}`, fallbackUser, fallbackHost);
  return { tabs: [initialTab], activeTabId: initialTab.id };
}

function persistSession(tabs: TerminalTab[], activeTabId: string) {
  const serialize = (maxLines: number) =>
    JSON.stringify({
      tabs: tabs.map((t) => ({
        ...t,
        liveSsh: null,
        lines: t.lines.length > maxLines ? t.lines.slice(-maxLines) : t.lines,
      })),
      activeTabId,
    });
  try {
    localStorage.setItem(STORAGE_KEY_SESSION, serialize(MAX_PERSISTED_LINES));
  } catch {
    try {
      localStorage.setItem(STORAGE_KEY_SESSION, serialize(300));
    } catch {
      // Ignore storage quota errors
    }
  }
}

export default function App() {
  const [profile, setProfile] = useState<UserProfile | null>(loadSavedProfile);
  const [savedProfiles, setSavedProfiles] = useState<UserProfile[]>(loadSavedProfilesList);
  const [machines, setMachines] = useState<Record<string, HostMachine>>(() => {
    const initial = loadSavedMachines();
    const savedProf = loadSavedProfile();
    if (savedProf?.loggedIn && savedProf.username && savedProf.hostname) {
      provisionLocalAccount(initial.local, savedProf.username, savedProf.hostname);
    }
    return initial;
  });
  const [initialSession] = useState<SavedSession>(() => loadSavedSession(machines, profile));
  const [tabs, setTabs] = useState<TerminalTab[]>(initialSession.tabs);
  const [activeTabId, setActiveTabId] = useState<string>(initialSession.activeTabId);

  // Google Drive integration state (OAuth token strictly in-memory via googleAuth.ts)
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [driveStatus, setDriveStatus] = useState<DriveConnectionStatus>('disconnected');
  const [driveUser, setDriveUser] = useState<DriveUserSummary | null>(null);
  const [driveStats, setDriveStats] = useState<{ fileCount: number; folderCount: number } | null>(null);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [drivePromptOpen, setDrivePromptOpen] = useState(false);
  const [driveMountTrigger, setDriveMountTrigger] = useState(0);

  const machinesRef = useRef(machines);
  machinesRef.current = machines;
  const profileRef = useRef(profile);
  profileRef.current = profile;

  useEffect(() => {
    const unsubscribe = initAuth(
      (firebaseUser) => {
        setDriveUser({
          email: firebaseUser.email || '',
          displayName: firebaseUser.displayName || firebaseUser.email || 'Google User',
        });
        setIsCheckingAuth(false);
      },
      () => {
        setDriveUser(null);
        setDriveStats(null);
        setDriveStatus((prev) => (prev === 'expired' ? 'expired' : 'disconnected'));
        setMachines((prev) => stripDriveFromMachines(prev));
        setIsCheckingAuth(false);
      }
    );
    return unsubscribe;
  }, []);

  useEffect(() => {
    try {
      // Never persist Google Drive contents in localStorage
      localStorage.setItem(STORAGE_KEY_MACHINES, JSON.stringify(stripDriveFromMachines(machines)));
    } catch {
      // Ignore quota errors
    }
  }, [machines]);

  useEffect(() => {
    try {
      if (profile) {
        localStorage.setItem(STORAGE_KEY_PROFILE, JSON.stringify(profile));
      } else {
        localStorage.removeItem(STORAGE_KEY_PROFILE);
      }
    } catch {
      // Ignore quota errors
    }
  }, [profile]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_SAVED_PROFILES, JSON.stringify(savedProfiles));
    } catch {
      // Ignore quota errors
    }
  }, [savedProfiles]);

  useEffect(() => {
    if (profile?.loggedIn) {
      persistSession(tabs, activeTabId);
    }
  }, [tabs, activeTabId, profile?.loggedIn]);

  const performDriveSync = useCallback(
    async (accessToken: string, ownerUsername: string) => {
      setDriveStatus('syncing');
      setDriveError(null);
      try {
        const result = await syncGoogleDriveTree(accessToken, ownerUsername, 'drive');
        setMachines((prev) => {
          const cloned = cloneMachineMap(prev);
          mountDriveTreeOnMachine(cloned.local, result.driveRoot, ownerUsername);
          return cloned;
        });
        setDriveStats({ fileCount: result.fileCount, folderCount: result.folderCount });
        setDriveStatus('connected');
        setDrivePromptOpen(false);
        return result;
      } catch (err) {
        if (err instanceof DriveUnauthorizedError) {
          clearAccessToken();
          setMachines((prev) => stripDriveFromMachines(prev));
          setDriveStats(null);
          setDriveStatus('expired');
          setDriveError(err.message);
          setDrivePromptOpen(true);
        } else {
          setDriveStatus('error');
          setDriveError(
            err instanceof Error ? err.message : 'Unable to sync Google Drive files.'
          );
          setDrivePromptOpen(true);
        }
        return null;
      }
    },
    []
  );

  const handleLogin = (rawUsername: string, rawHostname: string): { username: string; hostname: string } => {
    const cloned = cloneMachineMap(machinesRef.current);
    const { username, hostname } = provisionLocalAccount(cloned.local, rawUsername, rawHostname);
    const nextProfile: UserProfile = {
      username,
      hostname,
      loggedIn: true,
      lastUsedAt: Date.now(),
    };

    clearDraftStorage();
    const freshTab = createInitialTab(`tab-${Date.now()}`, username, hostname);

    setMachines(cloned);
    setProfile(nextProfile);
    setSavedProfiles((prev) => {
      const filtered = prev.filter(
        (p) => !(p.username === username && p.hostname === hostname)
      );
      return [nextProfile, ...filtered].slice(0, 8);
    });
    setTabs([freshTab]);
    setActiveTabId(freshTab.id);
    return { username, hostname };
  };

  const handleConnectDrive = async (preferredUsername?: string, preferredHostname?: string, startSessionIfLoggedOut = false) => {
    setDriveStatus('connecting');
    setDriveError(null);
    try {
      const { user, accessToken } = await googleSignIn();
      setDriveUser({
        email: user.email || '',
        displayName: user.displayName || user.email || 'Google User',
        source: 'google',
      });

      let targetUsername = profileRef.current?.username || 'user';
      if (startSessionIfLoggedOut || !profileRef.current?.loggedIn) {
        const derivedUser =
          sanitizeUnixName(preferredUsername || '', '') ||
          sanitizeUnixName((user.email || '').split('@')[0] || '', '') ||
          sanitizeUnixName(user.displayName || '', '') ||
          'user';
        const derivedHost = sanitizeUnixName(preferredHostname || '', 'computer');
        const logged = handleLogin(derivedUser, derivedHost);
        targetUsername = logged.username;
      }

      const syncResult = await performDriveSync(accessToken, targetUsername);
      if (syncResult) {
        setTabs((prev) =>
          prev.map((t, idx) =>
            idx === 0 || t.id === activeTabId
              ? {
                  ...t,
                  lines: [
                    ...t.lines,
                    textLine(
                      `Google Drive connected (${user.email || 'account'}) — mounted ${syncResult.folderCount} folders and ${syncResult.fileCount} files at ~/drive`,
                      'success'
                    ),
                  ],
                }
              : t
          )
        );
      }
    } catch (err) {
      setDriveStatus('error');
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Google sign-in was cancelled or blocked. Please allow pop-ups and try again.';
      setDriveError(msg);
      if (profileRef.current?.loggedIn) {
        setDrivePromptOpen(true);
      }
    }
  };

  const handleSyncDrive = async () => {
    if (driveUser?.source === 'folder') {
      setDriveMountTrigger((n) => n + 1);
      return;
    }
    const token = getAccessToken();
    if (!token) {
      setDriveStatus('expired');
      setDriveError('Google Drive session expired. Please sign in with Google again.');
      setDrivePromptOpen(true);
      return;
    }
    const owner = profileRef.current?.username || machinesRef.current.local.defaultUser || 'user';
    const res = await performDriveSync(token, owner);
    if (res) {
      setTabs((prev) =>
        prev.map((t) =>
          t.id === activeTabId
            ? {
                ...t,
                lines: [
                  ...t.lines,
                  textLine(
                    `Google Drive synced: ${res.folderCount} folders, ${res.fileCount} files at ~/drive`,
                    'success'
                  ),
                ],
              }
            : t
        )
      );
    }
  };

  const handleDisconnectDrive = async () => {
    await googleSignOut();
    setMachines((prev) => stripDriveFromMachines(prev));
    setDriveUser(null);
    setDriveStats(null);
    setDriveError(null);
    setDriveStatus('disconnected');
    setDrivePromptOpen(false);
  };

  const handleSwitchDriveAccount = async () => {
    await googleSignOut();
    setMachines((prev) => stripDriveFromMachines(prev));
    setDriveUser(null);
    setDriveStats(null);
    setDriveError(null);
    await handleConnectDrive(undefined, undefined, false);
  };

  const handleMountLocalDrive = async (
    fileList: FileList | File[],
    preferredUsername?: string,
    preferredHostname?: string,
    startSessionIfLoggedOut = false
  ) => {
    if (!fileList || fileList.length === 0) return;
    setDriveStatus('syncing');
    setDriveError(null);
    try {
      let targetUsername = profileRef.current?.username || 'user';
      if (startSessionIfLoggedOut || !profileRef.current?.loggedIn) {
        const derivedUser = sanitizeUnixName(preferredUsername || '', 'user');
        const derivedHost = sanitizeUnixName(preferredHostname || '', 'computer');
        const logged = handleLogin(derivedUser, derivedHost);
        targetUsername = logged.username;
      }

      const result = await buildLocalFolderDriveTree(fileList, targetUsername, 'drive');
      setMachines((prev) => {
        const cloned = cloneMachineMap(prev);
        clearDriveChildrenOnMachine(cloned.local);
        mountDriveTreeOnMachine(cloned.local, result.driveRoot, targetUsername);
        return cloned;
      });
      setDriveUser({
        email: result.folderLabel,
        displayName: result.folderLabel,
        source: 'folder',
      });
      setDriveStats({ fileCount: result.fileCount, folderCount: result.folderCount });
      setDriveStatus('connected');
      setDrivePromptOpen(false);
      setTabs((prev) =>
        prev.map((t, idx) =>
          idx === 0 || t.id === activeTabId
            ? {
                ...t,
                lines: [
                  ...t.lines,
                  textLine(
                    `Local folder "${result.folderLabel}" mounted at ~/drive (${result.folderCount} folders, ${result.fileCount} files${
                      result.skippedCount > 0 ? `; ${result.skippedCount} skipped over limit` : ''
                    }).`,
                    'success'
                  ),
                ],
              }
            : t
        )
      );
    } catch (err) {
      setDriveStatus('error');
      setDriveError(
        err instanceof Error ? err.message : 'Unable to mount local folder into ~/drive.'
      );
      if (profileRef.current?.loggedIn) {
        setDrivePromptOpen(true);
      }
    }
  };

  const handleRemoveSavedProfile = (username: string, hostname: string) => {
    setSavedProfiles((prev) =>
      prev.filter((p) => !(p.username === username && p.hostname === hostname))
    );
  };

  const handleLogout = () => {
    clearDraftStorage();
    try {
      localStorage.removeItem(STORAGE_KEY_SESSION);
    } catch {
      // Ignore storage errors
    }
    clearAccessToken();
    setMachines((prev) => stripDriveFromMachines(prev));
    setDriveStats(null);
    setDriveStatus('disconnected');
    setDriveError(null);
    setDrivePromptOpen(false);
    setProfile((prev) =>
      prev ? { ...prev, loggedIn: false } : null
    );
  };

  const handleNewSession = () => {
    const username = profile?.username || machines.local.defaultUser || 'user';
    const hostname = profile?.hostname || machines.local.hostname || 'computer';
    clearDraftStorage();
    const freshTab = createInitialTab(`tab-${Date.now()}`, username, hostname);
    setTabs([freshTab]);
    setActiveTabId(freshTab.id);
  };

  const handleExecuteCommand = async (tabId: string, rawInput: string) => {
    const targetTab = tabs.find((t) => t.id === tabId);
    if (!targetTab) return;

    let activeMachines = machinesRef.current;

    // On-demand fetch for unread Google Drive files targeted by cat/head/tail/grep/less/cp
    const unfetchedPaths = findUnfetchedDriveFilesInCommand(rawInput, activeMachines, targetTab);
    if (unfetchedPaths.length > 0) {
      const token = getAccessToken();
      if (!token) {
        setDriveStatus('expired');
        setDriveError('Please sign in with Google to read file contents from ~/drive.');
        setDrivePromptOpen(true);
      } else {
        try {
          const cloned = cloneMachineMap(activeMachines);
          const localMachine = cloned.local;
          await Promise.all(
            unfetchedPaths.slice(0, 10).map(async (absPath) => {
              const node = resolveNode(localMachine.root, absPath, true);
              if (!node || node.type !== 'file') return;
              const fetched = await fetchDriveFileContent(token, node);
              node.content = fetched.content;
              node.isBinary = fetched.isBinary;
              node.driveSize = fetched.driveSize;
              node.driveFetched = true;
            })
          );
          activeMachines = cloned;
          setMachines(cloned);
        } catch (err) {
          if (err instanceof DriveUnauthorizedError) {
            clearAccessToken();
            setMachines((prev) => stripDriveFromMachines(prev));
            setDriveStats(null);
            setDriveStatus('expired');
            setDriveError(err.message);
            setDrivePromptOpen(true);
            setTabs((prev) =>
              prev.map((t) =>
                t.id === tabId
                  ? {
                      ...t,
                      lines: [...t.lines, textLine(`drive: ${err.message}`, 'error')],
                    }
                  : t
              )
            );
            return;
          }
          setTabs((prev) =>
            prev.map((t) =>
              t.id === tabId
                ? {
                    ...t,
                    lines: [
                      ...t.lines,
                      textLine(
                        `drive: ${err instanceof Error ? err.message : 'Failed to fetch Drive file.'}`,
                        'error'
                      ),
                    ],
                  }
                : t
            )
          );
          return;
        }
      }
    }

    const driveContext: DriveRuntimeContext = {
      status: driveStatus,
      email: driveUser?.email,
      fileCount: driveStats?.fileCount,
      folderCount: driveStats?.folderCount,
    };

    const outcome = executeShellInput(rawInput, {
      machines: activeMachines,
      tab: targetTab,
      driveContext,
    });

    if (outcome.shouldLogout) {
      handleLogout();
      return;
    }

    if (outcome.shouldCloseTab) {
      if (tabs.length <= 1) {
        handleLogout();
      } else {
        handleCloseTab(tabId);
      }
      return;
    }

    if (outcome.shouldResetWorld) {
      const resetMachines = createInitialMachines();
      const username = profile?.username || 'user';
      const hostname = profile?.hostname || 'computer';
      provisionLocalAccount(resetMachines.local, username, hostname);
      setMachines(resetMachines);
      const fresh = createInitialTab(tabId, username, hostname);
      fresh.lines = outcome.tab.lines;
      setTabs((prev) => prev.map((t) => (t.id === tabId ? fresh : t)));
      return;
    }

    setMachines(outcome.machines);
    setTabs((prev) => prev.map((t) => (t.id === tabId ? outcome.tab : t)));

    if (outcome.shouldSyncDrive) {
      void handleSyncDrive();
    } else if (outcome.shouldSwitchDrive) {
      void handleSwitchDriveAccount();
    } else if (outcome.shouldMountLocalDrive) {
      setDrivePromptOpen(true);
      setDriveMountTrigger((n) => n + 1);
    } else if (outcome.shouldConnectDrive) {
      setDrivePromptOpen(true);
    } else if (outcome.shouldDisconnectDrive) {
      void handleDisconnectDrive();
    }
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
    const username = profile?.username || machines.local.defaultUser || 'user';
    const hostname = profile?.hostname || machines.local.hostname || 'computer';
    const nextId = `tab-${Date.now()}`;
    setTabs((prev) => [...prev, createInitialTab(nextId, username, hostname)]);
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

  const handleCloseOpencode = (tabId: string) => {
    setTabs((prev) =>
      prev.map((t) =>
        t.id === tabId
          ? {
              ...t,
              opencodeOpen: false,
              lines: [...t.lines, textLine('OpenCode session closed.', 'muted')],
            }
          : t
      )
    );
  };

  const handleOpencodeUpdateMachine = (_tabId: string, updatedMachine: HostMachine) => {
    setMachines((prev) => ({
      ...prev,
      [updatedMachine.id]: updatedMachine,
    }));
  };

  const handleCloseLiveSsh = (tabId: string, message?: string) => {
    setTabs((prev) =>
      prev.map((t) =>
        t.id === tabId
          ? {
              ...t,
              liveSsh: null,
              lines: message ? [...t.lines, textLine(message, 'muted')] : t.lines,
            }
          : t
      )
    );
  };

  const handleLiveSshSaveKnownHost = (
    tabId: string,
    host: string,
    ip: string,
    fingerprint: string
  ) => {
    const targetTab = tabs.find((t) => t.id === tabId);
    if (!targetTab) return;
    const frame = getActiveFrame(targetTab);
    setMachines((prev) => {
      const cloned = cloneMachineMap(prev);
      const targetMachine = cloned[frame.machineId];
      if (targetMachine) {
        recordKnownHostEntry(targetMachine, frame.user, host, ip, fingerprint);
      }
      return cloned;
    });
  };

  const handleLiveSshFallbackSimulated = (tabId: string, originalCommand: string) => {
    const targetTab = tabs.find((t) => t.id === tabId);
    if (!targetTab) return;
    const clearedTab: TerminalTab = { ...targetTab, liveSsh: null };
    if (!originalCommand.trim()) {
      setTabs((prev) => prev.map((t) => (t.id === tabId ? clearedTab : t)));
      return;
    }
    const outcome = executeShellInput(originalCommand, {
      machines: machinesRef.current,
      tab: clearedTab,
    });
    setMachines(outcome.machines);
    setTabs((prev) => prev.map((t) => (t.id === tabId ? outcome.tab : t)));
  };

  if (isCheckingAuth && !profile?.loggedIn) {
    return (
      <main className="min-h-screen w-screen bg-[#0A0D12] text-slate-400 flex items-center justify-center p-6 font-mono text-sm">
        Checking session...
      </main>
    );
  }

  if (!profile?.loggedIn) {
    return (
      <LoginScreen
        savedProfiles={savedProfiles}
        initialUsername={profile?.username || ''}
        initialHostname={profile?.hostname}
        onLogin={handleLogin}
        onGoogleLogin={(u, h) => void handleConnectDrive(u, h, true)}
        onMountLocalDrive={(files, u, h) => void handleMountLocalDrive(files, u, h, true)}
        googleConnecting={driveStatus === 'connecting' || driveStatus === 'syncing'}
        googleError={driveError}
        onRemoveProfile={handleRemoveSavedProfile}
      />
    );
  }

  return (
    <main className="h-screen w-screen flex flex-col bg-[#0A0D12] overflow-hidden">
      <TerminalViewport
        tabs={tabs}
        activeTabId={activeTabId}
        machines={machines}
        driveStatus={driveStatus}
        driveUser={driveUser}
        driveStats={driveStats}
        driveError={driveError}
        drivePromptOpen={drivePromptOpen}
        driveMountTrigger={driveMountTrigger}
        onConnectDrive={() => void handleConnectDrive(undefined, undefined, false)}
        onSwitchDriveAccount={() => void handleSwitchDriveAccount()}
        onMountLocalDrive={(files) => void handleMountLocalDrive(files, undefined, undefined, false)}
        onSyncDrive={() => void handleSyncDrive()}
        onDisconnectDrive={() => void handleDisconnectDrive()}
        onDismissDrivePrompt={() => {
          setDrivePromptOpen(false);
          setDriveError(null);
        }}
        onSelectTab={setActiveTabId}
        onCloseTab={handleCloseTab}
        onCreateTab={handleCreateTab}
        onNewSession={handleNewSession}
        onLogout={handleLogout}
        onExecuteCommand={(tabId, rawInput) => void handleExecuteCommand(tabId, rawInput)}
        onAbortInteraction={handleAbortInteraction}
        onClearTab={handleClearTab}
        onSaveEditor={handleSaveEditor}
        onCloseEditor={handleCloseEditor}
        onEditorOpenFile={handleEditorOpenFile}
        onEditorShellEscape={handleEditorShellEscape}
        onCloseBlender={handleCloseBlender}
        onBlenderRender={handleBlenderRender}
        onCloseOpencode={handleCloseOpencode}
        onOpencodeUpdateMachine={handleOpencodeUpdateMachine}
        onCloseLiveSsh={handleCloseLiveSsh}
        onLiveSshSaveKnownHost={handleLiveSshSaveKnownHost}
        onLiveSshFallbackSimulated={handleLiveSshFallbackSimulated}
      />
    </main>
  );
}
