import { AnalysisSettings, SampleMeta, SourceMode } from '../types/sanger';

const DB_NAME = 'sanger_browser_session_v1';
const STORE_NAME = 'session_state';
const SESSION_KEY = 'active_session';

export interface PersistedSampleSpec {
  id: string;
  file: string;
  name: string;
  use: boolean;
  sel: boolean;
  ctl: boolean;
  ploidy: number;
  ploidyEst: number | null;
  relativePath?: string;
  contentHash?: string;
  fileHandle?: FileSystemFileHandle;
}

export interface PersistedSessionRecord {
  savedAt: number;
  sourceMode: SourceMode;
  activeDatasetId: string | null;
  activeDatasetLabel: string;
  globalPloidy: number;
  settings: AnalysisSettings;
  viewRange: { center: number; span: number };
  fastaFileName: string | null;
  rawFastaText: string | null;
  selectedFastaId: string | null;
  samples: PersistedSampleSpec[];
  dbRootHandle?: FileSystemDirectoryHandle | null;
  localDirHandle?: FileSystemDirectoryHandle | null;
}

function openSessionDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE_NAME)) {
        req.result.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

export async function saveSessionToIndexedDb(record: PersistedSessionRecord): Promise<void> {
  const db = await openSessionDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record, SESSION_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function loadSessionFromIndexedDb(): Promise<PersistedSessionRecord | null> {
  const db = await openSessionDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(SESSION_KEY);
      req.onsuccess = () => resolve((req.result as PersistedSessionRecord) || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function clearSessionFromIndexedDb(): Promise<void> {
  const db = await openSessionDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(SESSION_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function checkHandlePermission(
  handle: FileSystemHandle | null | undefined
): Promise<'granted' | 'prompt' | 'denied' | 'none'> {
  if (!handle) return 'none';
  try {
    const perm = await (handle as any).queryPermission?.({ mode: 'read' });
    return perm || 'prompt';
  } catch {
    return 'denied';
  }
}

export function toPersistedSamples(
  samples: SampleMeta[],
  handleMap: Record<string, FileSystemFileHandle>
): PersistedSampleSpec[] {
  return samples.map((s) => ({
    id: s.id,
    file: s.file,
    name: s.name,
    use: s.use,
    sel: s.sel,
    ctl: s.ctl,
    ploidy: s.ploidy,
    ploidyEst: s.ploidyEst,
    relativePath: s.relativePath,
    contentHash: s.contentHash,
    fileHandle: handleMap[s.id],
  }));
}
