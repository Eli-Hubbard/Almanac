import { ClassFile, Course, FileKind, NoteItem } from '../types';
import {
  expandAncestorFolders,
  extractInlineTags,
  getBaseName,
  getParentFolder,
  normalizeFolderPath,
  sanitizeSegment,
  stripMdExt,
} from './vaultTree';
import { escapeRegExp } from './utils';
import { putFileBlob } from './storage';

const VAULT_DB = 'almanac_vault_db';
const HANDLE_STORE = 'handles';
const HANDLE_KEY = 'local_vault_root';

const IGNORED_NAMES = new Set(['.obsidian', '.git', '.trash', 'node_modules', '.DS_Store', 'Thumbs.db']);

export interface FileSystemPermissionDescriptor {
  mode?: 'read' | 'readwrite';
}

export interface DirectoryPickerWindow extends Window {
  showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite'; id?: string }) => Promise<FileSystemDirectoryHandle>;
}

export interface ScannedVault {
  name: string;
  folders: string[];
  notes: NoteItem[];
  files: ClassFile[];
  fileHandles: Map<string, FileSystemFileHandle>;
}

export function isFileSystemAccessSupported(): boolean {
  return typeof window !== 'undefined' && typeof (window as DirectoryPickerWindow).showDirectoryPicker === 'function';
}

function stableId(prefix: string, path: string): string {
  let h = 2166136261;
  for (let i = 0; i < path.length; i++) {
    h ^= path.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${prefix}_${(h >>> 0).toString(36)}`;
}

function guessKind(filename: string, folderPath: string): FileKind {
  const s = `${filename} ${folderPath}`.toLowerCase();
  if (/syllabus|rubric/.test(s)) return 'syllabus';
  if (/slide|deck|lecture/.test(s)) return 'slides';
  if (/lab|protocol/.test(s)) return 'lab';
  if (/hw|homework|ps\d|problem.?set|assignment|quiz|exam/.test(s)) return 'problem_set';
  if (/reading|chapter|article|packet|book/.test(s)) return 'reading';
  return 'handout';
}

function guessMime(filename: string, fallback = ''): string {
  if (fallback) return fallback;
  const ext = filename.toLowerCase().split('.').pop() ?? '';
  const map: Record<string, string> = {
    md: 'text/markdown',
    markdown: 'text/markdown',
    txt: 'text/plain',
    csv: 'text/csv',
    json: 'application/json',
    pdf: 'application/pdf',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    svg: 'image/svg+xml',
  };
  return map[ext] ?? 'application/octet-stream';
}

function matchCourseFromPath(path: string, courses: Course[]): string | undefined {
  const lower = path.toLowerCase();
  const compact = lower.replace(/\s+/g, '');
  for (const c of courses) {
    const code = c.code.toLowerCase();
    const codeCompact = code.replace(/\s+/g, '');
    if (new RegExp(`(?:^|[/\\s_-])${escapeRegExp(code)}(?:$|[/\\s_.-])`, 'i').test(lower) ||
        new RegExp(`(?:^|[/\\s_-])${escapeRegExp(codeCompact)}(?:$|[/\\s_.-])`, 'i').test(compact)) {
      return c.id;
    }
  }
  return undefined;
}

// --- IndexedDB Persistence for FileSystemDirectoryHandle ---

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(VAULT_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(HANDLE_STORE)) {
        db.createObjectStore(HANDLE_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveVaultHandle(handle: FileSystemDirectoryHandle): Promise<void> {
  try {
    const db = await openVaultDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(HANDLE_STORE, 'readwrite');
      tx.objectStore(HANDLE_STORE).put(handle, HANDLE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore storage failures
  }
}

export async function loadVaultHandle(): Promise<FileSystemDirectoryHandle | null> {
  try {
    const db = await openVaultDb();
    const handle = await new Promise<FileSystemDirectoryHandle | null>((resolve, reject) => {
      const tx = db.transaction(HANDLE_STORE, 'readonly');
      const req = tx.objectStore(HANDLE_STORE).get(HANDLE_KEY);
      req.onsuccess = () => resolve((req.result as FileSystemDirectoryHandle) ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return handle;
  } catch {
    return null;
  }
}

export async function clearVaultHandle(): Promise<void> {
  try {
    const db = await openVaultDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(HANDLE_STORE, 'readwrite');
      tx.objectStore(HANDLE_STORE).delete(HANDLE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // noop
  }
}

export async function verifyHandlePermission(
  handle: FileSystemDirectoryHandle,
  requestIfPrompt = false
): Promise<boolean> {
  const h = handle as unknown as {
    queryPermission?: (d: FileSystemPermissionDescriptor) => Promise<PermissionState>;
    requestPermission?: (d: FileSystemPermissionDescriptor) => Promise<PermissionState>;
  };
  if (!h.queryPermission) return true;
  try {
    const status = await h.queryPermission({ mode: 'readwrite' });
    if (status === 'granted') return true;
    if (requestIfPrompt && h.requestPermission) {
      return (await h.requestPermission({ mode: 'readwrite' })) === 'granted';
    }
    return false;
  } catch {
    return false;
  }
}

export async function pickLocalVaultFolder(): Promise<FileSystemDirectoryHandle | null> {
  const win = window as DirectoryPickerWindow;
  if (!win.showDirectoryPicker) return null;
  const handle = await win.showDirectoryPicker({ mode: 'readwrite', id: 'almanac-vault' });
  await saveVaultHandle(handle);
  return handle;
}

// --- Recursive Local Vault Scanner ---

export async function scanVaultDirectory(
  root: FileSystemDirectoryHandle,
  courses: Course[],
  existingNotes: NoteItem[] = [],
  existingFiles: ClassFile[] = []
): Promise<ScannedVault> {
  const folders: string[] = [];
  const notes: NoteItem[] = [];
  const files: ClassFile[] = [];
  const fileHandles = new Map<string, FileSystemFileHandle>();

  const existingNoteByPath = new Map<string, NoteItem>();
  existingNotes.forEach((n) => {
    if (n.vaultPath) existingNoteByPath.set(normalizeFolderPath(n.vaultPath), n);
  });

  const existingFileByPath = new Map<string, ClassFile>();
  existingFiles.forEach((f) => {
    if (f.vaultPath) existingFileByPath.set(normalizeFolderPath(f.vaultPath), f);
  });

  const walk = async (dir: FileSystemDirectoryHandle, relPrefix: string) => {
    const iter = (dir as unknown as { entries: () => AsyncIterable<[string, FileSystemHandle]> }).entries();
    for await (const [name, entry] of iter) {
      if (IGNORED_NAMES.has(name) || name.startsWith('.')) continue;
      const relPath = relPrefix ? `${relPrefix}/${name}` : name;

      if (entry.kind === 'directory') {
        folders.push(relPath);
        await walk(entry as FileSystemDirectoryHandle, relPath);
        continue;
      }

      const fh = entry as FileSystemFileHandle;
      let fileObj: File;
      try {
        fileObj = await fh.getFile();
      } catch {
        continue;
      }

      if (/\.(md|markdown)$/i.test(name)) {
        let content = '';
        try {
          content = await fileObj.text();
        } catch {
          continue;
        }
        const prev = existingNoteByPath.get(relPath);
        const folderPath = normalizeFolderPath(relPrefix);
        notes.push({
          id: prev?.id ?? stableId('vn', relPath),
          title: stripMdExt(name),
          courseId: prev?.courseId ?? matchCourseFromPath(relPath, courses),
          folderPath,
          vaultPath: relPath,
          content,
          updatedAt: new Date(fileObj.lastModified).toISOString(),
          pinned: prev?.pinned ?? false,
          tags: extractInlineTags(content),
          summary: prev?.summary,
        });
      } else {
        const prev = existingFileByPath.get(relPath);
        const id = prev?.id ?? stableId('vf', relPath);
        fileHandles.set(id, fh);
        files.push({
          id,
          name,
          courseId: prev?.courseId ?? matchCourseFromPath(relPath, courses),
          folderPath: normalizeFolderPath(relPrefix),
          vaultPath: relPath,
          kind: prev?.kind ?? guessKind(name, relPrefix),
          mimeType: guessMime(name, fileObj.type),
          sizeBytes: fileObj.size,
          uploadedAt: new Date(fileObj.lastModified).toISOString(),
          note: prev?.note,
          pinned: prev?.pinned ?? false,
          hasBlob: true,
        });
      }
    }
  };

  await walk(root, '');

  return {
    name: root.name,
    folders: expandAncestorFolders(folders),
    notes,
    files,
    fileHandles,
  };
}

// --- Write-Through Disk Operations ---

async function ensureDirectory(
  root: FileSystemDirectoryHandle,
  folderPath: string,
  create: boolean
): Promise<FileSystemDirectoryHandle> {
  let curr = root;
  const clean = normalizeFolderPath(folderPath);
  if (!clean) return curr;
  for (const part of clean.split('/')) {
    curr = await curr.getDirectoryHandle(part, { create });
  }
  return curr;
}

export async function createVaultFolder(
  root: FileSystemDirectoryHandle,
  folderPath: string
): Promise<void> {
  await ensureDirectory(root, folderPath, true);
}

export async function writeVaultTextFile(
  root: FileSystemDirectoryHandle,
  vaultPath: string,
  content: string
): Promise<FileSystemFileHandle> {
  const clean = normalizeFolderPath(vaultPath);
  const parent = getParentFolder(clean);
  const name = getBaseName(clean);
  const dir = await ensureDirectory(root, parent, true);
  const fh = await dir.getFileHandle(name, { create: true });
  const writable = await fh.createWritable();
  try {
    await writable.write(content);
    await writable.close();
  } catch (err) {
    await writable.abort().catch(() => undefined);
    throw err;
  }
  return fh;
}

export async function writeVaultBinaryFile(
  root: FileSystemDirectoryHandle,
  vaultPath: string,
  data: Blob | File
): Promise<FileSystemFileHandle> {
  const clean = normalizeFolderPath(vaultPath);
  const parent = getParentFolder(clean);
  const name = getBaseName(clean);
  const dir = await ensureDirectory(root, parent, true);
  const fh = await dir.getFileHandle(name, { create: true });
  const writable = await fh.createWritable();
  try {
    await writable.write(data);
    await writable.close();
  } catch (err) {
    await writable.abort().catch(() => undefined);
    throw err;
  }
  return fh;
}

export async function deleteVaultEntry(
  root: FileSystemDirectoryHandle,
  vaultPath: string,
  recursive = false
): Promise<void> {
  const clean = normalizeFolderPath(vaultPath);
  if (!clean) return;
  const parent = getParentFolder(clean);
  const name = getBaseName(clean);
  const dir = await ensureDirectory(root, parent, false);
  await dir.removeEntry(name, { recursive });
}

export async function readVaultFileHandle(handle: FileSystemFileHandle): Promise<Blob | null> {
  try {
    return await handle.getFile();
  } catch {
    return null;
  }
}

// --- Fallback Folder Importer (Safari / Firefox / Mobile) ---

export async function importFolderFromFileList(
  fileList: FileList,
  courses: Course[]
): Promise<{ name: string; folders: string[]; notes: NoteItem[]; files: ClassFile[] }> {
  const rawFiles = Array.from(fileList);
  if (rawFiles.length === 0) {
    return { name: 'Imported Vault', folders: [], notes: [], files: [] };
  }

  // Strip shared root folder name from webkitRelativePath
  const firstParts = rawFiles[0].webkitRelativePath?.split('/') ?? [];
  const rootName = firstParts.length > 1 ? firstParts[0] : 'Imported Vault';

  const folders: string[] = [];
  const notes: NoteItem[] = [];
  const files: ClassFile[] = [];

  for (const file of rawFiles) {
    const rawRel = file.webkitRelativePath || file.name;
    const parts = rawRel.replace(/\\/g, '/').split('/');
    const trimmedParts = (parts.length > 1 && parts[0] === rootName ? parts.slice(1) : parts)
      .map((p) => sanitizeSegment(p))
      .filter((p) => p && p !== '.' && p !== '..');
    if (trimmedParts.length === 0 || trimmedParts.some((p) => IGNORED_NAMES.has(p) || p.startsWith('.'))) continue;

    const relPath = trimmedParts.join('/');
    const fileName = trimmedParts[trimmedParts.length - 1];
    const folderPath = trimmedParts.slice(0, -1).join('/');
    if (folderPath) folders.push(folderPath);

    if (/\.(md|markdown)$/i.test(fileName)) {
      let content = '';
      try {
        content = await file.text();
      } catch {
        continue;
      }
      notes.push({
        id: stableId('vn', relPath),
        title: stripMdExt(fileName),
        courseId: matchCourseFromPath(relPath, courses),
        folderPath,
        vaultPath: relPath,
        content,
        updatedAt: new Date(file.lastModified).toISOString(),
        pinned: false,
        tags: extractInlineTags(content),
      });
    } else {
      const id = stableId('vf', relPath);
      let stored = false;
      if (file.size <= 15 * 1024 * 1024) {
        stored = await putFileBlob(id, file);
      }
      files.push({
        id,
        name: fileName,
        courseId: matchCourseFromPath(relPath, courses),
        folderPath,
        vaultPath: relPath,
        kind: guessKind(fileName, folderPath),
        mimeType: guessMime(fileName, file.type),
        sizeBytes: file.size,
        uploadedAt: new Date(file.lastModified).toISOString(),
        pinned: false,
        hasBlob: stored,
      });
    }
  }

  return {
    name: rootName,
    folders: expandAncestorFolders(folders),
    notes,
    files,
  };
}
