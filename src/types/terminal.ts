export type VfsNodeType = 'file' | 'dir' | 'symlink';

export interface VfsBaseNode {
  type: VfsNodeType;
  name: string;
  mode: string; // e.g. '0755', '0644', '0600'
  owner: string;
  group: string;
  mtime: string; // e.g. 'Dec 16 13:04'
  isDrive?: boolean;
  driveId?: string;
  driveMimeType?: string;
  driveWebViewLink?: string;
}

export interface VfsFile extends VfsBaseNode {
  type: 'file';
  content: string;
  isBinary?: boolean;
  driveSize?: number;
  driveFetched?: boolean;
}

export interface VfsDirectory extends VfsBaseNode {
  type: 'dir';
  children: Record<string, VfsNode>;
}

export interface VfsSymlink extends VfsBaseNode {
  type: 'symlink';
  target: string;
}

export type VfsNode = VfsFile | VfsDirectory | VfsSymlink;

export type DriveConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'syncing'
  | 'connected'
  | 'expired'
  | 'error';

export interface DriveUserSummary {
  email: string;
  displayName: string;
  source?: 'google' | 'folder';
}

export interface HostUserAccount {
  username: string;
  password: string;
  home: string;
  group: string;
  authorizedKeys: string[];
  shellBehavior?: 'normal' | 'byebye' | 'showtext' | 'uppershell';
}

export interface GitCommitRecord {
  hash: string;
  author: string;
  date: string;
  message: string;
  files: Record<string, string>;
}

export interface VirtualGitRepo {
  remoteUrl?: string;
  currentBranch: string;
  branches: Record<string, string[]>; // branch -> array of commit hashes (oldest..newest)
  tags: Record<string, string>; // tagName -> commit hash
  commits: Record<string, GitCommitRecord>;
  staged: Record<string, string>; // filePath -> content
  gitignore?: string[];
  pushHookMessage?: string[];
  requireKeyFileContent?: string;
}

export interface HostMachine {
  id: string;
  hostname: string;
  ip: string;
  port: number;
  role: string;
  osName: string;
  arch: string;
  fingerprint: string;
  defaultUser: string;
  motd: string[];
  users: Record<string, HostUserAccount>;
  root: VfsDirectory;
  isCustom?: boolean;
  ncListeners?: Record<number, { user: string; payload: string }>;
}

export type SegmentTone =
  | 'default'
  | 'muted'
  | 'accent'
  | 'dir'
  | 'exec'
  | 'symlink'
  | 'hidden'
  | 'success'
  | 'warning'
  | 'error'
  | 'prompt-user'
  | 'prompt-host'
  | 'prompt-path';

export interface TextSegment {
  text: string;
  tone?: SegmentTone;
  bold?: boolean;
}

export interface TerminalLine {
  id: string;
  segments: TextSegment[];
}

export interface SshFrame {
  machineId: string;
  user: string;
  cwd: string;
  env: Record<string, string>;
  aliases?: Record<string, string>;
  inUpperShell?: boolean;
}

export type PendingInteraction =
  | {
      kind: 'ssh-fingerprint';
      targetMachineId: string;
      targetUser: string;
      hostAlias: string;
      ip: string;
      fingerprint: string;
      identityFile?: string;
      remoteCommand?: string;
    }
  | {
      kind: 'ssh-password';
      targetMachineId: string;
      targetUser: string;
      hostAlias: string;
      attempts: number;
      remoteCommand?: string;
    };

export interface EditorState {
  mode: 'nano' | 'vi' | 'more' | 'less';
  filePath: string;
  content: string;
  isNew: boolean;
  shellPath?: string;
  title?: string;
}

export interface LiveSshSessionRequest {
  id: string;
  host: string;
  port: number;
  username: string;
  privateKey?: string;
  remoteCommand?: string;
  knownFingerprints?: string[];
  originalCommand: string;
}

export interface TerminalTab {
  id: string;
  title: string;
  stack: SshFrame[];
  lines: TerminalLine[];
  history: string[];
  pendingInteraction: PendingInteraction | null;
  editor: EditorState | null;
  lastExitCode?: number;
  blenderOpen?: boolean;
  opencodeOpen?: boolean;
  liveSsh?: LiveSshSessionRequest | null;
}

export interface VirtualWorldState {
  machines: Record<string, HostMachine>;
}

export interface UserProfile {
  username: string;
  hostname: string;
  loggedIn: boolean;
  lastUsedAt?: number;
}

