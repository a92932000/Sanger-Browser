import { ActiveTab } from '../store/displayStore';
import { SangerProjectFileV1 } from './projectStorage';

export interface SangerBookmarkFileV1 {
  format: 'sanger-browser-bookmark';
  version: 1;
  bookmarkId: string;
  title: string;
  note: string;
  createdAt: string;
  projectId: string;
  projectName: string;
  locus: {
    chrom: string | null;
    pos: number;
    span: number;
    activeTab: ActiveTab;
    variantSummary: string | null;
  };
  projectSnapshot: SangerProjectFileV1;
}

export interface RecentBookmarkEntry {
  bookmarkId: string;
  title: string;
  note: string;
  createdAt: number;
  projectId: string;
  projectName: string;
  chrom: string | null;
  pos: number;
  span: number;
  activeTab: ActiveTab;
  variantSummary: string | null;
  snapshot: SangerBookmarkFileV1;
}

const BM_DB_NAME = 'sanger_browser_bookmarks_v1';
const BM_STORE_NAME = 'recent_bookmarks';
const MAX_BOOKMARKS = 30;

function openBookmarksDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const req = indexedDB.open(BM_DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(BM_STORE_NAME)) {
        req.result.createObjectStore(BM_STORE_NAME, { keyPath: 'bookmarkId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

export function parseBookmarkJsonText(rawText: string): SangerBookmarkFileV1 {
  const parsed = JSON.parse(rawText);
  if (!parsed || parsed.format !== 'sanger-browser-bookmark' || parsed.version !== 1) {
    throw new Error('Invalid or unsupported Sanger Browser bookmark file (.sanger-bookmark.json).');
  }
  if (!parsed.locus || typeof parsed.locus.pos !== 'number' || !parsed.projectSnapshot) {
    throw new Error('Bookmark file is missing locus or project snapshot metadata.');
  }
  return parsed as SangerBookmarkFileV1;
}

export async function exportBookmarkToDisk(
  bookmark: SangerBookmarkFileV1
): Promise<{ savedFileName: string }> {
  const jsonStr = JSON.stringify(bookmark, null, 2);
  const safeBase =
    bookmark.title
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'sanger_bookmark';
  const suggestedName = safeBase.endsWith('.sanger-bookmark.json')
    ? safeBase
    : `${safeBase}.sanger-bookmark.json`;

  if ('showSaveFilePicker' in window) {
    try {
      const handle: FileSystemFileHandle = await (window as any).showSaveFilePicker({
        suggestedName,
        types: [
          {
            description: 'Sanger Browser Bookmark (.sanger-bookmark.json)',
            accept: { 'application/json': ['.json'] },
          },
        ],
      });
      const writable = await handle.createWritable();
      await writable.write(jsonStr);
      await writable.close();
      return { savedFileName: handle.name || suggestedName };
    } catch (err: any) {
      if (err?.name === 'AbortError') throw err;
    }
  }

  const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = suggestedName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return { savedFileName: suggestedName };
}

export async function upsertRecentBookmark(entry: RecentBookmarkEntry): Promise<void> {
  const db = await openBookmarksDb();
  if (!db) return;
  const existing = await listRecentBookmarks();
  const filtered = existing.filter((b) => b.bookmarkId !== entry.bookmarkId);
  const nextList = [entry, ...filtered].slice(0, MAX_BOOKMARKS);

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(BM_STORE_NAME, 'readwrite');
      const store = tx.objectStore(BM_STORE_NAME);
      store.clear();
      for (const item of nextList) {
        store.put(item);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function deleteRecentBookmark(bookmarkId: string): Promise<void> {
  const db = await openBookmarksDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(BM_STORE_NAME, 'readwrite');
      tx.objectStore(BM_STORE_NAME).delete(bookmarkId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function listRecentBookmarks(): Promise<RecentBookmarkEntry[]> {
  const db = await openBookmarksDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(BM_STORE_NAME, 'readonly');
      const req = tx.objectStore(BM_STORE_NAME).getAll();
      req.onsuccess = () => {
        const rows = (req.result as RecentBookmarkEntry[]) || [];
        rows.sort((a, b) => b.createdAt - a.createdAt);
        resolve(rows);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}
