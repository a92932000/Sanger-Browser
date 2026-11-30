const LOCAL_STORAGE_KEY = 'sanger_browser_sample_notes_v1';
const NOTES_FILENAME = '.sanger_notes.json';

let activeDirHandle: FileSystemDirectoryHandle | null = null;
let cachedNotesMap: Record<string, string> = {};
const listeners = new Set<() => void>();

function notifyListeners() {
  listeners.forEach((fn) => fn());
}

export function subscribeNotes(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getSampleNote(fileName: string): string {
  return cachedNotesMap[fileName] || '';
}

export function getAllSampleNotes(): Record<string, string> {
  return { ...cachedNotesMap };
}

export function mergeSampleNotes(incoming: Record<string, string>): void {
  if (!incoming || typeof incoming !== 'object') return;
  cachedNotesMap = { ...cachedNotesMap, ...incoming };
  saveToLocalStorage(cachedNotesMap);
  notifyListeners();
}

function loadFromLocalStorage(): Record<string, string> {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveToLocalStorage(map: Record<string, string>) {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore quota errors
  }
}

// 初始化先載入 localStorage 備份
cachedNotesMap = loadFromLocalStorage();

/**
 * 當透過 Open folder 或 Local Database 開啟目錄時呼叫，
 * 自動讀取該目錄下的 .sanger_notes.json 並合併進快取。
 */
export async function bindDirectoryForNotes(
  dirHandle: FileSystemDirectoryHandle | null
): Promise<void> {
  activeDirHandle = dirHandle;
  const baseMap = loadFromLocalStorage();

  if (!dirHandle) {
    cachedNotesMap = baseMap;
    notifyListeners();
    return;
  }

  try {
    const fileHandle = await dirHandle.getFileHandle(NOTES_FILENAME, { create: false });
    const file = await fileHandle.getFile();
    const text = await file.text();
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object') {
      cachedNotesMap = { ...baseMap, ...parsed };
      saveToLocalStorage(cachedNotesMap);
    } else {
      cachedNotesMap = baseMap;
    }
  } catch {
    // 檔案尚未建立屬正常情況
    cachedNotesMap = baseMap;
  }
  notifyListeners();
}

/**
 * 更新單一樣本的註解，並自動寫入所屬資料夾的 .sanger_notes.json（若無資料夾權限則寫入 localStorage）
 */
export async function setSampleNote(fileName: string, note: string): Promise<void> {
  if (!fileName) return;
  const trimmed = note;
  if (trimmed === '') {
    delete cachedNotesMap[fileName];
  } else {
    cachedNotesMap[fileName] = trimmed;
  }
  saveToLocalStorage(cachedNotesMap);
  notifyListeners();

  if (activeDirHandle) {
    try {
      const perm = await (activeDirHandle as any).queryPermission?.({ mode: 'readwrite' });
      if (perm !== 'granted') {
        const req = await (activeDirHandle as any).requestPermission?.({ mode: 'readwrite' });
        if (req !== 'granted') return;
      }
      const fileHandle = await activeDirHandle.getFileHandle(NOTES_FILENAME, { create: true });
      const writable = await fileHandle.createWritable();
      await writable.write(JSON.stringify(cachedNotesMap, null, 2));
      await writable.close();
    } catch (err) {
      console.warn('Could not write .sanger_notes.json to directory:', err);
    }
  }
}
