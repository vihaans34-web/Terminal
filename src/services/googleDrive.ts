import { VfsDirectory, VfsFile, VfsNode, VfsSymlink } from '../types/terminal';

export class DriveUnauthorizedError extends Error {
  constructor(message = 'Google Drive session expired. Please sign in with Google again.') {
    super(message);
    this.name = 'DriveUnauthorizedError';
  }
}

export class DriveApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'DriveApiError';
    this.status = status;
  }
}

interface RawDriveOwner {
  displayName?: string;
  emailAddress?: string;
}

interface RawDriveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  parents?: string[];
  owners?: RawDriveOwner[];
  webViewLink?: string;
  shortcutDetails?: {
    targetId?: string;
    targetMimeType?: string;
  };
}

const FOLDER_MIME = 'application/vnd.google-apps.folder';
const SHORTCUT_MIME = 'application/vnd.google-apps.shortcut';

const EXPORTABLE_GOOGLE_MIMES: Record<string, { exportMime: string; label: string }> = {
  'application/vnd.google-apps.document': {
    exportMime: 'text/plain',
    label: 'Google Doc',
  },
  'application/vnd.google-apps.spreadsheet': {
    exportMime: 'text/csv',
    label: 'Google Sheet',
  },
  'application/vnd.google-apps.presentation': {
    exportMime: 'text/plain',
    label: 'Google Slides',
  },
  'application/vnd.google-apps.script': {
    exportMime: 'application/vnd.google-apps.script+json',
    label: 'Apps Script',
  },
  'application/vnd.google-apps.drawing': {
    exportMime: 'image/svg+xml',
    label: 'Google Drawing',
  },
};

export function formatDriveMtime(isoDate?: string): string {
  if (!isoDate) return 'Dec 16 00:00';
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return 'Dec 16 00:00';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const month = months[parsed.getMonth()];
  const day = String(parsed.getDate()).padStart(2, ' ');
  const sixMonthsMs = 180 * 24 * 60 * 60 * 1000;
  if (Math.abs(Date.now() - parsed.getTime()) > sixMonthsMs) {
    return `${month} ${day}  ${parsed.getFullYear()}`;
  }
  const hh = String(parsed.getHours()).padStart(2, '0');
  const mm = String(parsed.getMinutes()).padStart(2, '0');
  return `${month} ${day} ${hh}:${mm}`;
}

function sanitizeDriveEntryName(rawName: string): string {
  const cleaned = rawName.replace(/\//g, '_').replace(/[\x00-\x1f]/g, '').trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return 'untitled';
  }
  return cleaned;
}

function uniqueChildName(children: Record<string, VfsNode>, desiredName: string): string {
  if (!children[desiredName]) return desiredName;
  const dotIdx = desiredName.lastIndexOf('.');
  const hasExt = dotIdx > 0;
  const base = hasExt ? desiredName.slice(0, dotIdx) : desiredName;
  const ext = hasExt ? desiredName.slice(dotIdx) : '';
  let n = 2;
  while (children[`${base} (${n})${ext}`]) {
    n += 1;
  }
  return `${base} (${n})${ext}`;
}

function normalizeDriveOwner(owners: RawDriveOwner[] | undefined, fallback: string): string {
  const first = owners?.[0];
  const raw = first?.emailAddress?.split('@')[0] || first?.displayName || fallback;
  const cleaned = raw
    .toLowerCase()
    .replace(/\s+/g, '.')
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, 14);
  return cleaned || fallback;
}

function isExecutableDriveFile(name: string, mimeType: string): boolean {
  const lower = name.toLowerCase();
  if (
    lower.endsWith('.sh') ||
    lower.endsWith('.zsh') ||
    lower.endsWith('.py') ||
    lower.endsWith('.command')
  ) {
    return true;
  }
  return mimeType === 'application/x-sh' || mimeType === 'application/x-executable';
}

function isTextLikeMime(name: string, mimeType: string): boolean {
  if (mimeType.startsWith('text/')) return true;
  if (
    mimeType === 'application/json' ||
    mimeType === 'application/xml' ||
    mimeType === 'application/javascript' ||
    mimeType === 'application/x-sh' ||
    mimeType === 'application/csv'
  ) {
    return true;
  }
  const lower = name.toLowerCase();
  return /\.(txt|md|markdown|json|csv|tsv|log|yaml|yml|toml|ini|conf|cfg|env|sh|zsh|bash|py|js|jsx|ts|tsx|css|html|xml|sql|rs|go|c|cpp|h|java|rb|php)$/i.test(
    lower
  );
}

async function fetchDriveJson<T>(url: string, accessToken: string): Promise<T> {
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });
  if (res.status === 401) {
    throw new DriveUnauthorizedError();
  }
  if (!res.ok) {
    let msg = `Google Drive request failed (${res.status})`;
    try {
      const errBody = await res.json();
      if (errBody?.error?.message) {
        msg = errBody.error.message;
      }
    } catch {
      // Ignore parse failure
    }
    throw new DriveApiError(res.status, msg);
  }
  return (await res.json()) as T;
}

export interface DriveSyncResult {
  driveRoot: VfsDirectory;
  totalItems: number;
  folderCount: number;
  fileCount: number;
}

export async function syncGoogleDriveTree(
  accessToken: string,
  ownerFallback: string,
  groupFallback = 'drive'
): Promise<DriveSyncResult> {
  let myDriveRootId = 'root';
  try {
    const rootMeta = await fetchDriveJson<{ id: string }>(
      'https://www.googleapis.com/drive/v3/files/root?fields=id',
      accessToken
    );
    if (rootMeta?.id) {
      myDriveRootId = rootMeta.id;
    }
  } catch (err) {
    if (err instanceof DriveUnauthorizedError) throw err;
  }

  const allItems: RawDriveFile[] = [];
  let pageToken: string | undefined;
  let pages = 0;

  do {
    const params = new URLSearchParams({
      q: 'trashed = false',
      fields:
        'nextPageToken,files(id,name,mimeType,size,modifiedTime,parents,owners(displayName,emailAddress),webViewLink,shortcutDetails(targetId,targetMimeType))',
      pageSize: '500',
      orderBy: 'folder,name_natural',
      includeItemsFromAllDrives: 'true',
      supportsAllDrives: 'true',
    });
    if (pageToken) {
      params.set('pageToken', pageToken);
    }

    const data = await fetchDriveJson<{ nextPageToken?: string; files?: RawDriveFile[] }>(
      `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
      accessToken
    );
    if (Array.isArray(data.files)) {
      allItems.push(...data.files);
    }
    pageToken = data.nextPageToken;
    pages += 1;
  } while (pageToken && pages < 5);

  const driveRoot: VfsDirectory = {
    type: 'dir',
    name: 'drive',
    mode: '0555',
    owner: ownerFallback,
    group: groupFallback,
    mtime: formatDriveMtime(new Date().toISOString()),
    isDrive: true,
    driveId: myDriveRootId,
    driveMimeType: FOLDER_MIME,
    children: {},
  };

  const folderMap = new Map<string, VfsDirectory>();
  folderMap.set(myDriveRootId, driveRoot);

  // First pass: instantiate all folders so parents can be linked in any order
  const rawFolders = allItems.filter((item) => item.mimeType === FOLDER_MIME);
  for (const item of rawFolders) {
    if (item.id === myDriveRootId) continue;
    const owner = normalizeDriveOwner(item.owners, ownerFallback);
    folderMap.set(item.id, {
      type: 'dir',
      name: sanitizeDriveEntryName(item.name),
      mode: '0555',
      owner,
      group: groupFallback,
      mtime: formatDriveMtime(item.modifiedTime),
      isDrive: true,
      driveId: item.id,
      driveMimeType: item.mimeType,
      driveWebViewLink: item.webViewLink,
      children: {},
    });
  }

  let sharedWithMeDir: VfsDirectory | null = null;
  const ensureSharedWithMeDir = (): VfsDirectory => {
    if (!sharedWithMeDir) {
      sharedWithMeDir = {
        type: 'dir',
        name: 'Shared with me',
        mode: '0555',
        owner: ownerFallback,
        group: groupFallback,
        mtime: formatDriveMtime(new Date().toISOString()),
        isDrive: true,
        driveMimeType: FOLDER_MIME,
        children: {},
      };
      const slotName = uniqueChildName(driveRoot.children, 'Shared with me');
      sharedWithMeDir.name = slotName;
      driveRoot.children[slotName] = sharedWithMeDir;
    }
    return sharedWithMeDir;
  };

  const resolveParentDirectory = (parents?: string[]): VfsDirectory => {
    if (!parents || parents.length === 0) {
      return ensureSharedWithMeDir();
    }
    for (const parentId of parents) {
      const found = folderMap.get(parentId);
      if (found) return found;
    }
    return ensureSharedWithMeDir();
  };

  // Attach folders into their parent directories (preventing cycles)
  for (const item of rawFolders) {
    if (item.id === myDriveRootId) continue;
    const folderNode = folderMap.get(item.id);
    if (!folderNode) continue;
    const parentDir = resolveParentDirectory(item.parents);
    if (parentDir === folderNode) continue;
    const childName = uniqueChildName(parentDir.children, folderNode.name);
    folderNode.name = childName;
    parentDir.children[childName] = folderNode;
  }

  // Second pass: attach files and shortcuts
  const idToPath = new Map<string, string>();
  const indexFolderPaths = (dirNode: VfsDirectory, currentPath: string) => {
    if (dirNode.driveId) {
      idToPath.set(dirNode.driveId, currentPath);
    }
    for (const child of Object.values(dirNode.children)) {
      if (child.type === 'dir') {
        indexFolderPaths(child, `${currentPath}/${child.name}`);
      }
    }
  };
  indexFolderPaths(driveRoot, '~/drive');

  let fileCount = 0;
  for (const item of allItems) {
    if (item.mimeType === FOLDER_MIME) continue;
    const parentDir = resolveParentDirectory(item.parents);
    const desiredName = sanitizeDriveEntryName(item.name);
    const finalName = uniqueChildName(parentDir.children, desiredName);
    const owner = normalizeDriveOwner(item.owners, ownerFallback);
    const mtime = formatDriveMtime(item.modifiedTime);

    if (item.mimeType === SHORTCUT_MIME) {
      const targetId = item.shortcutDetails?.targetId;
      const targetPath = (targetId && idToPath.get(targetId)) || `drive-id:${targetId || item.id}`;
      const symNode: VfsSymlink = {
        type: 'symlink',
        name: finalName,
        target: targetPath,
        mode: '0777',
        owner,
        group: groupFallback,
        mtime,
        isDrive: true,
        driveId: item.id,
        driveMimeType: item.mimeType,
        driveWebViewLink: item.webViewLink,
      };
      parentDir.children[finalName] = symNode;
      fileCount += 1;
      continue;
    }

    const parsedSize = item.size !== undefined ? Number(item.size) : undefined;
    const driveSize = Number.isFinite(parsedSize) ? parsedSize : 0;
    const execMode = isExecutableDriveFile(finalName, item.mimeType) ? '0555' : '0444';

    const fileNode: VfsFile = {
      type: 'file',
      name: finalName,
      content: '',
      mode: execMode,
      owner,
      group: groupFallback,
      mtime,
      isBinary: !isTextLikeMime(finalName, item.mimeType) && !EXPORTABLE_GOOGLE_MIMES[item.mimeType],
      isDrive: true,
      driveId: item.id,
      driveMimeType: item.mimeType,
      driveWebViewLink: item.webViewLink,
      driveSize,
      driveFetched: false,
    };
    parentDir.children[finalName] = fileNode;
    fileCount += 1;
  }

  return {
    driveRoot,
    totalItems: rawFolders.length + fileCount,
    folderCount: rawFolders.length,
    fileCount,
  };
}

export async function fetchDriveFileContent(
  accessToken: string,
  node: VfsFile
): Promise<{ content: string; isBinary: boolean; driveSize: number }> {
  const fileId = node.driveId;
  if (!fileId) {
    return {
      content: node.content,
      isBinary: Boolean(node.isBinary),
      driveSize: node.driveSize ?? node.content.length,
    };
  }

  const mime = node.driveMimeType || '';
  const exportConfig = EXPORTABLE_GOOGLE_MIMES[mime];

  if (exportConfig) {
    const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      fileId
    )}/export?mimeType=${encodeURIComponent(exportConfig.exportMime)}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (res.status === 401) throw new DriveUnauthorizedError();
    if (!res.ok) {
      throw new DriveApiError(res.status, `Unable to export ${node.name} (${res.status}).`);
    }
    const text = await res.text();
    return {
      content: text,
      isBinary: false,
      driveSize: node.driveSize || text.length,
    };
  }

  if (mime.startsWith('application/vnd.google-apps.')) {
    const summary = `[${mime.replace('application/vnd.google-apps.', 'Google ')}]\nName: ${
      node.name
    }\nFile ID: ${fileId}\n${
      node.driveWebViewLink ? `URL: ${node.driveWebViewLink}\n` : ''
    }`;
    return {
      content: summary,
      isBinary: false,
      driveSize: node.driveSize ?? summary.length,
    };
  }

  const rawSize = node.driveSize ?? 0;
  if (!isTextLikeMime(node.name, mime) || rawSize > 1024 * 1024) {
    const summary = `[Binary Google Drive file: ${node.name} (${mime || 'application/octet-stream'}, ${rawSize} bytes)]\n`;
    return {
      content: summary,
      isBinary: true,
      driveSize: rawSize,
    };
  }

  const mediaUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
    fileId
  )}?alt=media`;
  const res = await fetch(mediaUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 401) throw new DriveUnauthorizedError();
  if (!res.ok) {
    throw new DriveApiError(res.status, `Unable to read ${node.name} (${res.status}).`);
  }
  const text = await res.text();
  return {
    content: text,
    isBinary: false,
    driveSize: rawSize || text.length,
  };
}

export interface LocalFolderMountResult extends DriveSyncResult {
  folderLabel: string;
  skippedCount: number;
}

const MAX_LOCAL_DRIVE_FILES = 400;
const MAX_LOCAL_TEXT_BYTES = 1024 * 1024;

export async function buildLocalFolderDriveTree(
  fileList: FileList | File[],
  ownerFallback: string,
  groupFallback = 'drive'
): Promise<LocalFolderMountResult> {
  const files = Array.from(fileList);
  const nowStr = formatDriveMtime(new Date().toISOString());
  const driveRoot: VfsDirectory = {
    type: 'dir',
    name: 'drive',
    mode: '0555',
    owner: ownerFallback,
    group: groupFallback,
    mtime: nowStr,
    isDrive: true,
    driveMimeType: FOLDER_MIME,
    children: {},
  };

  let folderCount = 0;
  let fileCount = 0;
  let skippedCount = 0;
  let folderLabel = 'Local Drive';

  if (files.length > 0) {
    const firstRel = (files[0] as File & { webkitRelativePath?: string }).webkitRelativePath || '';
    const topSeg = firstRel.split('/').filter(Boolean)[0];
    if (topSeg) folderLabel = topSeg;
  }

  const ensureFolder = (parent: VfsDirectory, segName: string): VfsDirectory => {
    const clean = sanitizeDriveEntryName(segName);
    const existing = parent.children[clean];
    if (existing && existing.type === 'dir') return existing;
    const nextDir: VfsDirectory = {
      type: 'dir',
      name: clean,
      mode: '0555',
      owner: ownerFallback,
      group: groupFallback,
      mtime: nowStr,
      isDrive: true,
      driveMimeType: FOLDER_MIME,
      children: {},
    };
    parent.children[clean] = nextDir;
    folderCount += 1;
    return nextDir;
  };

  const limited = files.slice(0, MAX_LOCAL_DRIVE_FILES);
  skippedCount = Math.max(0, files.length - limited.length);

  for (const file of limited) {
    const relRaw = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    const parts = relRaw.split('/').filter(Boolean);
    // Drop the top-level picked folder name so its contents live directly at ~/drive
    const innerParts = parts.length > 1 ? parts.slice(1) : parts;
    if (innerParts.length === 0) continue;

    let current = driveRoot;
    for (let i = 0; i < innerParts.length - 1; i++) {
      current = ensureFolder(current, innerParts[i]);
    }

    const desiredName = sanitizeDriveEntryName(innerParts[innerParts.length - 1]);
    const finalName = uniqueChildName(current.children, desiredName);
    const mime = file.type || '';
    const textLike = isTextLikeMime(finalName, mime);
    let content = '';
    let isBinary = !textLike;

    if (textLike && file.size <= MAX_LOCAL_TEXT_BYTES) {
      try {
        content = await file.text();
      } catch {
        content = `[Unable to read file: ${finalName}]\n`;
        isBinary = true;
      }
    } else {
      content = `[${textLike ? 'Large file' : 'Binary file'}: ${finalName} (${mime || 'application/octet-stream'}, ${file.size} bytes)]\n`;
      isBinary = true;
    }

    const mtime = formatDriveMtime(
      file.lastModified ? new Date(file.lastModified).toISOString() : undefined
    );
    const fileNode: VfsFile = {
      type: 'file',
      name: finalName,
      content,
      mode: isExecutableDriveFile(finalName, mime) ? '0555' : '0444',
      owner: ownerFallback,
      group: groupFallback,
      mtime,
      isBinary,
      isDrive: true,
      driveMimeType: mime || (textLike ? 'text/plain' : 'application/octet-stream'),
      driveSize: file.size,
      driveFetched: true,
    };
    current.children[finalName] = fileNode;
    fileCount += 1;
  }

  return {
    driveRoot,
    folderLabel,
    totalItems: folderCount + fileCount,
    folderCount,
    fileCount,
    skippedCount,
  };
}

