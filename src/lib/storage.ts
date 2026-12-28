import { AlmanacState } from '../types';

const STORAGE_KEY = 'almanac_state_v1';
const DB_NAME = 'almanac_files_db';
const STORE_NAME = 'blobs';
const MAX_AGENT_MESSAGES = 60;
const MAX_DISMISSED_ALERTS = 40;
const MAX_STUDY_LOGS = 365;

let dbPromise: Promise<IDBDatabase> | null = null;

function compactStateForStorage(state: AlmanacState): AlmanacState {
  const needsMsgCap = Array.isArray(state.agentMessages) && state.agentMessages.length > MAX_AGENT_MESSAGES;
  const needsAlertCap = Array.isArray(state.dismissedAlerts) && state.dismissedAlerts.length > MAX_DISMISSED_ALERTS;
  const needsLogCap = Boolean(state.study && Array.isArray(state.study.logs) && state.study.logs.length > MAX_STUDY_LOGS);
  if (!needsMsgCap && !needsAlertCap && !needsLogCap) return state;

  return {
    ...state,
    agentMessages: needsMsgCap ? state.agentMessages.slice(-MAX_AGENT_MESSAGES) : state.agentMessages,
    dismissedAlerts: needsAlertCap ? state.dismissedAlerts.slice(-MAX_DISMISSED_ALERTS) : state.dismissedAlerts,
    study:
      needsLogCap && state.study
        ? { ...state.study, logs: state.study.logs.slice(-MAX_STUDY_LOGS) }
        : state.study,
  };
}

export function loadState(): AlmanacState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AlmanacState;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.courses)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveState(state: AlmanacState, onQuotaError?: () => void): boolean {
  try {
    const compacted = compactStateForStorage(state);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(compacted));
    return true;
  } catch {
    onQuotaError?.();
    return false;
  }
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
