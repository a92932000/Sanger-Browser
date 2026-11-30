import { formatDefaultProjectName } from './projectName';
import { AnalysisSettings, DisplaySettings, SampleMeta, SourceMode } from '../types/sanger';
import { getAllSampleNotes } from './noteStorage';

export interface SangerProjectSampleSpec {
  id: string;
  file: string;
  name: string;
  use: boolean;
  ctl: boolean;
  ploidy: number;
  relativePath?: string;
  contentHash?: string;
}

export interface SangerProjectFileV1 {
  format: 'sanger-browser-project';
  version: 1;
  projectId: string;
  projectName: string;
  createdAt: string;
  updatedAt: string;
  sourceMode: SourceMode;
  activeDatasetId: string | null;
  activeDatasetLabel: string;
  globalPloidy: number;
  reference: {
    fastaFileName: string | null;
    rawFastaText: string | null;
    selectedFastaId: string | null;
  };
  analysisSettings: AnalysisSettings;
  displaySettings: Partial<DisplaySettings>;
  samples: SangerProjectSampleSpec[];
  notes: Record<string, string>;
}

export interface RecentProjectEntry {
  projectId: string;
  projectName: string;
  updatedAt: number;
  sampleCount: number;
  fastaFileName: string | null;
  sourceMode: SourceMode;
  snapshot: SangerProjectFileV1;
  dirHandle?: FileSystemDirectoryHandle | null;
  fileHandles?: Record<string, FileSystemFileHandle>;
}

const RECENT_DB_NAME = 'sanger_browser_projects_v1';
const RECENT_STORE_NAME = 'recent_projects';
const MAX_RECENT_PROJECTS = 15;

function openProjectsDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const req = indexedDB.open(RECENT_DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(RECENT_STORE_NAME)) {
        req.result.createObjectStore(RECENT_STORE_NAME, { keyPath: 'projectId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

export function buildProjectPayload(params: {
  projectId: string;
  projectName: string;
  createdAt?: string;
  sourceMode: SourceMode;
  activeDatasetId: string | null;
  activeDatasetLabel: string;
  globalPloidy: number;
  fastaFileName: string | null;
  rawFastaText: string | null;
  selectedFastaId: string | null;
  analysisSettings: AnalysisSettings;
  displaySettings: DisplaySettings;
  samples: SampleMeta[];
}): SangerProjectFileV1 {
  const allNotes = getAllSampleNotes();
  const relevantNotes: Record<string, string> = {};
  for (const s of params.samples) {
    if (allNotes[s.file]) {
      relevantNotes[s.file] = allNotes[s.file];
    }
  }

  return {
    format: 'sanger-browser-project',
    version: 1,
    projectId: params.projectId,
    projectName: params.projectName.trim() || formatDefaultProjectName(),
    createdAt: params.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    sourceMode: params.sourceMode,
    activeDatasetId: params.activeDatasetId,
    activeDatasetLabel: params.activeDatasetLabel,
    globalPloidy: params.globalPloidy,
    reference: {
      fastaFileName: params.fastaFileName,
      rawFastaText: params.rawFastaText,
      selectedFastaId: params.selectedFastaId,
    },
    analysisSettings: { ...params.analysisSettings },
    displaySettings: {
      center: params.displaySettings.center,
      span: params.displaySettings.span,
      showLetters: params.displaySettings.showLetters,
      showVar: params.displaySettings.showVar,
      trackPx: params.displaySettings.trackPx,
      gain: params.displaySettings.gain,
      scale: params.displaySettings.scale,
      lwd: params.displaySettings.lwd,
      gap: params.displaySettings.gap,
      labelPt: params.displaySettings.labelPt,
      basePt: params.displaySettings.basePt,
      mxType: params.displaySettings.mxType,
      mafCols: params.displaySettings.mafCols,
      diffOnly: params.displaySettings.diffOnly,
      showAnnot: params.displaySettings.showAnnot,
    },
    samples: params.samples.map((s) => ({
      id: s.id,
      file: s.file,
      name: s.name,
      use: s.use,
      ctl: s.ctl,
      ploidy: s.ploidy,
      relativePath: s.relativePath,
      contentHash: s.contentHash,
    })),
    notes: relevantNotes,
  };
}

export function parseProjectJsonText(rawText: string): SangerProjectFileV1 {
  const parsed = JSON.parse(rawText);
  if (!parsed || parsed.format !== 'sanger-browser-project' || parsed.version !== 1) {
    throw new Error('Invalid or unsupported Sanger Browser project file (.sanger-project.json).');
  }
  if (!Array.isArray(parsed.samples)) {
    throw new Error('Project file is missing a valid samples array.');
  }
  return parsed as SangerProjectFileV1;
}

export async function exportProjectToDisk(
  project: SangerProjectFileV1
): Promise<{ savedFileName: string }> {
  const jsonStr = JSON.stringify(project, null, 2);
  const safeBase =
    project.projectName
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'sanger_project';
  const suggestedName = safeBase.endsWith('.sanger-project.json')
    ? safeBase
    : `${safeBase}.sanger-project.json`;

  if ('showSaveFilePicker' in window) {
    try {
      const handle: FileSystemFileHandle = await (window as any).showSaveFilePicker({
        suggestedName,
        types: [
          {
            description: 'Sanger Browser Project (.sanger-project.json)',
            accept: { 'application/json': ['.json'] },
          },
        ],
      });
      const writable = await handle.createWritable();
      await writable.write(jsonStr);
      await writable.close();
      return { savedFileName: handle.name || suggestedName };
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        throw err;
      }
      // Fall through to anchor download in non-secure / restricted contexts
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

export async function upsertRecentProject(entry: RecentProjectEntry): Promise<void> {
  const db = await openProjectsDb();
  if (!db) return;
  const existing = await listRecentProjects();
  const filtered = existing.filter((item) => item.projectId !== entry.projectId);
  const nextList = [entry, ...filtered].slice(0, MAX_RECENT_PROJECTS);

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(RECENT_STORE_NAME, 'readwrite');
      const store = tx.objectStore(RECENT_STORE_NAME);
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

export async function deleteRecentProject(projectId: string): Promise<void> {
  const db = await openProjectsDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(RECENT_STORE_NAME, 'readwrite');
      tx.objectStore(RECENT_STORE_NAME).delete(projectId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function listRecentProjects(): Promise<RecentProjectEntry[]> {
  const db = await openProjectsDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(RECENT_STORE_NAME, 'readonly');
      const req = tx.objectStore(RECENT_STORE_NAME).getAll();
      req.onsuccess = () => {
        const rows = (req.result as RecentProjectEntry[]) || [];
        rows.sort((a, b) => b.updatedAt - a.updatedAt);
        resolve(rows);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}
