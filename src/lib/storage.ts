import { AlmanacState } from '../types';
import { addDays, todayKey } from './date';

const STORAGE_KEY = 'almanac_state_v1';
const CORRUPT_BACKUP_KEY = 'almanac_state_v1_corrupt_backup';
const NO_SEED_KEY = 'almanac_no_seed_v1';
const DB_NAME = 'almanac_files_db';
const STORE_NAME = 'blobs';
const MAX_AGENT_MESSAGES = 60;
const MAX_DISMISSED_ALERTS = 40;
const MAX_STUDY_LOGS = 365;

let dbPromise: Promise<IDBDatabase> | null = null;

export interface DetailedLoadResult {
  state: AlmanacState | null;
  loadFailed: boolean;
  rawCorrupt?: string;
}

export function isSampleSeedingDisabled(): boolean {
  try {
    return localStorage.getItem(NO_SEED_KEY) === '1';
  } catch {
    return false;
  }
}

export function setSampleSeedingDisabled(disabled: boolean): void {
  try {
    if (disabled) localStorage.setItem(NO_SEED_KEY, '1');
    else localStorage.removeItem(NO_SEED_KEY);
  } catch {
    // ignore storage errors
  }
}

function compactStateForStorage(state: AlmanacState, tier: 0 | 1 | 2 | 3 = 0): AlmanacState {
  let next: AlmanacState = state;
  const needsMsgCap = Array.isArray(state.agentMessages) && state.agentMessages.length > MAX_AGENT_MESSAGES;
  const needsAlertCap = Array.isArray(state.dismissedAlerts) && state.dismissedAlerts.length > MAX_DISMISSED_ALERTS;
  const needsLogCap = Boolean(state.study && Array.isArray(state.study.logs) && state.study.logs.length > MAX_STUDY_LOGS);

  if (needsMsgCap || needsAlertCap || needsLogCap) {
    next = {
      ...next,
      agentMessages: needsMsgCap ? next.agentMessages.slice(-MAX_AGENT_MESSAGES) : next.agentMessages,
      dismissedAlerts: needsAlertCap ? next.dismissedAlerts.slice(-MAX_DISMISSED_ALERTS) : next.dismissedAlerts,
      study:
        needsLogCap && next.study
          ? { ...next.study, logs: next.study.logs.slice(-MAX_STUDY_LOGS) }
          : next.study,
    };
  }

  if (tier >= 1) {
    // Truncate bulky email bodies beyond the newest 20 Gmail messages (never touches notes/tasks/courses)
    const emails = next.emails.map((e, idx) =>
      e.source === 'gmail' && idx >= 20 && e.body.length > 3500
        ? { ...e, body: `${e.body.slice(0, 3500)}\n…[trimmed for local storage]` }
        : e
    );
    next = { ...next, emails };
  }

  if (tier >= 2) {
    // Keep all needing-reply/unread emails + newest 40 read/archived emails; strip cached sample file bodies
    const keepIds = new Set<string>();
    let archivedKept = 0;
    for (const e of next.emails) {
      if (e.needsReply || e.unread || e.source !== 'gmail' || archivedKept < 40) {
        keepIds.add(e.id);
        if (e.source === 'gmail' && !e.needsReply && !e.unread) archivedKept += 1;
      }
    }
    const files = next.files.map((f) =>
      f.generatedContent && f.generatedContent.length > 1000
        ? { ...f, generatedContent: f.generatedContent.slice(0, 1000) }
        : f
    );
    next = { ...next, emails: next.emails.filter((e) => keepIds.has(e.id)), files };
  }

  if (tier >= 3) {
    // Last-resort compaction before failing: drop old synced feed/google events & tighten email bodies
    const cutoff = addDays(todayKey(), -14);
    const events = next.events.filter(
      (ev) => (ev.source !== 'feed' && ev.source !== 'google') || ev.date >= cutoff
    );
    const emails = next.emails.map((e) =>
      e.source === 'gmail' && e.body.length > 1800
        ? { ...e, body: `${e.body.slice(0, 1800)}\n…[trimmed for local storage]` }
        : e
    );
    next = { ...next, events, emails };
  }

  return next;
}

export function loadStateDetailed(): DetailedLoadResult {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { state: null, loadFailed: false };
    const parsed = JSON.parse(raw) as AlmanacState;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.courses)) {
      try {
        localStorage.setItem(CORRUPT_BACKUP_KEY, raw);
      } catch {
        // ignore backup error
      }
      return { state: null, loadFailed: true, rawCorrupt: raw };
    }
    return { state: parsed, loadFailed: false };
  } catch {
    try {
      const raw = localStorage.getItem(STORAGE_KEY) || '';
      if (raw) localStorage.setItem(CORRUPT_BACKUP_KEY, raw);
      return { state: null, loadFailed: Boolean(raw), rawCorrupt: raw || undefined };
    } catch {
      return { state: null, loadFailed: false };
    }
  }
}

export function loadState(): AlmanacState | null {
  return loadStateDetailed().state;
}

export function getCorruptBackup(): string | null {
  try {
    return localStorage.getItem(CORRUPT_BACKUP_KEY);
  } catch {
    return null;
  }
}

export function saveState(state: AlmanacState, onQuotaError?: () => void): boolean {
  for (const tier of [0, 1, 2, 3] as const) {
    try {
      const compacted = compactStateForStorage(state, tier);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(compacted));
      return true;
    } catch {
      // Retry with tighter synced-cache compaction before giving up
    }
  }
  onQuotaError?.();
  return false;
}

export function clearState(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // noop
  }
}

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        reject(req.error);
      };
    });
  }
  return dbPromise;
}

export async function putFileBlob(id: string, blob: Blob): Promise<boolean> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(blob, id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return true;
  } catch {
    return false;
  }
}

export async function getFileBlob(id: string): Promise<Blob | null> {
  try {
    const db = await openDb();
    return await new Promise<Blob | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve((req.result as Blob) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function deleteFileBlob(id: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // noop
  }
}

export async function clearAllFileBlobs(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // noop
  }
}
