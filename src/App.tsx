import { formatDefaultProjectName } from './utils/projectName';
import React, { useEffect, useRef, useState } from 'react';
import {
  registerWorkerDispatcher,
  dispatchAb1FilesToStore,
  collectFilesFromDirectoryHandle,
  DispatchBatchOptions,
} from './utils/storeBridge';
import { LocalDatabaseModal } from './components/LocalDatabaseModal';
import { StartupWizardModal } from './components/StartupWizardModal';
import { AppHeader } from './components/AppHeader';
import { WorkspaceHome } from './components/WorkspaceHome';
import { WorkspacePanel } from './components/WorkspacePanel';
import { SettingTabView } from './components/SettingTabView';
import { SamplesTabView } from './components/SamplesTabView';
import { OverviewBar } from './components/OverviewBar';
import { ChromatogramCanvas } from './components/ChromatogramCanvas';
import { SitePanelsView } from './components/SitePanelsView';
import { HeatmapView } from './components/HeatmapView';
import { VariantsTabView } from './components/VariantsTabView';
import { useAnalysisStore, parseMultiFastaEntries, registerVariantWorkerDispatcher } from './store/analysisStore';
import { useDisplayStore } from './store/displayStore';
import { ActiveTab } from './store/displayStore';
import { FlatDatabaseDataset, SampleMeta, VAR_COL } from './types/sanger';
import { deduplicateIncomingFiles, IncomingAb1Candidate } from './utils/fileDeduplicator';
import {
  scanAdaptiveDirectoryHandleToDb,
  flattenLocalDbTree,
  saveSavedDbHandle,
} from './utils/localDbAndVcf';
import {
  saveSessionToIndexedDb,
  loadSessionFromIndexedDb,
  clearSessionFromIndexedDb,
  checkHandlePermission,
  toPersistedSamples,
  PersistedSessionRecord,
} from './utils/sessionPersistence';
import { bindDirectoryForNotes, mergeSampleNotes } from './utils/noteStorage';
import {
  buildProjectPayload,
  deleteRecentProject,
  exportProjectToDisk,
  listRecentProjects,
  parseProjectJsonText,
  RecentProjectEntry,
  SangerProjectFileV1,
  upsertRecentProject,
} from './utils/projectStorage';
import { ViewAllWorkspaceItemsModal } from './components/ViewAllWorkspaceItemsModal';
import {
  deleteRecentBookmark,
  exportBookmarkToDisk,
  listRecentBookmarks,
  parseBookmarkJsonText,
  RecentBookmarkEntry,
  SangerBookmarkFileV1,
  upsertRecentBookmark,
} from './utils/bookmarkStorage';
import { CreateBookmarkModal } from './components/CreateBookmarkModal';
import { ToastContainer } from './components/ToastContainer';
import { showToast } from './utils/toast';
import './styles.css';

export const App: React.FC = () => {
  const [wizardOpen, setWizardOpen] = useState(false);
  const [dbModalOpen, setDbModalOpen] = useState(false);
  const [recoveredSnapshot, setRecoveredSnapshot] = useState<PersistedSessionRecord | null>(null);
  const [projectId, setProjectId] = useState<string>(() => `proj_${Date.now()}`);
  const [projectName, setProjectName] = useState<string>(formatDefaultProjectName());
  const [projectCreatedAt, setProjectCreatedAt] = useState<string>(() => new Date().toISOString());
  const [recentProjects, setRecentProjects] = useState<RecentProjectEntry[]>([]);
  const [recentBookmarks, setRecentBookmarks] = useState<RecentBookmarkEntry[]>([]);
  const [bookmarkModalOpen, setBookmarkModalOpen] = useState(false);
  const [editingBookmark, setEditingBookmark] = useState<RecentBookmarkEntry | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [viewAllModalMode, setViewAllModalMode] = useState<'projects' | 'bookmarks' | null>(null);
  const workerRef = useRef<Worker | null>(null);

  // Maps sampleId -> original file size and optional FileSystemFileHandle for deduplication & persistence
  const sampleFileSizesRef = useRef<Record<string, number>>({});
  const sampleHandlesRef = useRef<Record<string, FileSystemFileHandle>>({});
  const dbRootHandleRef = useRef<FileSystemDirectoryHandle | null>(null);
  const localDirHandleRef = useRef<FileSystemDirectoryHandle | null>(null);
  const pendingSamplesMetaRef = useRef<SampleMeta[] | null>(null);
  const recoveredRecordRef = useRef<PersistedSessionRecord | null>(null);

  const [primerPopOpen, setPrimerPopOpen] = useState(false);
  const [primerText, setPrimerText] = useState('');
  const [primerMm, setPrimerMm] = useState(0);
  const [primerRc, setPrimerRc] = useState(true);
  const [primerMsg, setPrimerMsg] = useState('');
  const [primerSel, setPrimerSel] = useState('');

  const {
    sessionId,
    sourceMode,
    activeDatasetId,
    activeDatasetLabel,
    globalPloidy,
    alignment,
    fastaName,
    rawFastaText,
    selectedFastaId,
    samples,
    settings,
    variantResult,
    primerHits,
    recoveryBanner,
    isProcessing,
    progressText,
    errors,
    setSourceMode,
    setDatabaseCatalog,
    setActiveDatasetId,
    setRawFastaText,
    setRecoveryBanner,
    setProcessing,
    nextRequestId,
    setIngestionResult,
    setVariantResultOnly,
    setFastaCatalog,
    selectFastaEntryById,
    removeSamplesByIds,
    clearAllSamples,
    resetSession,
    updateAnalysisSettings,
    setGlobalPloidy,
    searchPrimers,
    clearPrimers,
  } = useAnalysisStore();

  const {
    workspaceView,
    activeTab,
    center,
    span,
    showAnnot,
    setWorkspaceView,
    setActiveTab,
    setViewport,
    panBy,
    updateDisplay,
  } = useDisplayStore();

  // Persist session metadata & handles to IndexedDB on meaningful state changes
  useEffect(() => {
    if (sourceMode === 'none') return;
    if (sourceMode === 'local' && samples.length === 0) return;
    if (sourceMode === 'database' && samples.length === 0 && !activeDatasetId) return;
    const timer = window.setTimeout(() => {
      void saveSessionToIndexedDb({
        savedAt: Date.now(),
        sourceMode,
        activeDatasetId,
        activeDatasetLabel,
        globalPloidy: globalPloidy ?? 2,
        settings,
        viewRange: { center, span },
        fastaFileName: fastaName,
        rawFastaText,
        selectedFastaId,
        samples: toPersistedSamples(samples, sampleHandlesRef.current),
        dbRootHandle: dbRootHandleRef.current,
        localDirHandle: localDirHandleRef.current,
      }).then(() => {
        setLastSavedAt(Date.now());
      });
    }, 400);
    return () => window.clearTimeout(timer);
  }, [
    sessionId,
    sourceMode,
    activeDatasetId,
    activeDatasetLabel,
    globalPloidy,
    settings,
    center,
    span,
    fastaName,
    rawFastaText,
    selectedFastaId,
    samples,
  ]);

  // Load recent projects & check IndexedDB on startup (F5 reload recovery)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [recents, bms] = await Promise.all([listRecentProjects(), listRecentBookmarks()]);
      if (!cancelled) {
        setRecentProjects(recents);
        setRecentBookmarks(bms);
      }

      const saved = await loadSessionFromIndexedDb();
      if (cancelled || !saved || saved.sourceMode === 'none') return;
      if (saved.sourceMode === 'local' && (!saved.samples || saved.samples.length === 0)) {
        void clearSessionFromIndexedDb();
        return;
      }

      recoveredRecordRef.current = saved;
      setRecoveredSnapshot(saved);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const executeSessionRecovery = async (record: PersistedSessionRecord) => {
    setRecoveredSnapshot(null);
    setWorkspaceView('analysis');
    setActiveTab('samples');
    setSourceMode(record.sourceMode, record.activeDatasetLabel);
    setGlobalPloidy(record.globalPloidy);
    updateAnalysisSettings(record.settings);
    setViewport(record.viewRange.center, record.viewRange.span);

    if (record.rawFastaText) {
      setRawFastaText(record.rawFastaText);
      const entries = parseMultiFastaEntries(record.rawFastaText);
      setFastaCatalog(entries, record.selectedFastaId, record.fastaFileName);
    }

    if (record.dbRootHandle) dbRootHandleRef.current = record.dbRootHandle;
    if (record.localDirHandle) localDirHandleRef.current = record.localDirHandle;

    const restoredMetas: SampleMeta[] = record.samples.map((sp) => {
      if (sp.fileHandle) sampleHandlesRef.current[sp.id] = sp.fileHandle;
      return {
        id: sp.id,
        file: sp.file,
        name: sp.name,
        use: sp.use,
        sel: false,
        ctl: sp.ctl,
        ploidy: sp.ploidy,
        ploidyEst: sp.ploidyEst,
        relativePath: sp.relativePath,
        contentHash: sp.contentHash,
        missingFile: !sp.fileHandle && record.sourceMode === 'local',
      };
    });

    if (restoredMetas.length > 0) {
      useAnalysisStore.setState({ samples: restoredMetas });
    }

    setRecoveryBanner(null);
    if (record.sourceMode === 'database' && record.dbRootHandle) {
      try {
        await (record.dbRootHandle as any).requestPermission?.({ mode: 'read' });
        const tree = await scanAdaptiveDirectoryHandleToDb(record.dbRootHandle);
        const flat = flattenLocalDbTree(tree);
        setDatabaseCatalog(tree.rootName, flat, record.activeDatasetId);
        const targetDs = flat.find((d) => d.id === record.activeDatasetId) || flat[0];
        if (targetDs) {
          await handleSelectDatabaseDataset(targetDs);
        }
      } catch (err: any) {
        setRecoveryBanner(`Unable to re-authorize database folder: ${err?.message || 'Permission denied'}`);
      }
    } else if (record.sourceMode === 'local') {
      const filesToReload: File[] = [];
      const candidates: IncomingAb1Candidate[] = [];
      const updatedMetas: SampleMeta[] = [];

      for (const sp of record.samples) {
        if (sp.fileHandle) {
          try {
            const perm = await (sp.fileHandle as any).requestPermission?.({ mode: 'read' });
            if (perm === 'granted') {
              const f = await sp.fileHandle.getFile();
              filesToReload.push(f);
              candidates.push({ file: f, relativePath: sp.relativePath, handle: sp.fileHandle });
              updatedMetas.push({
                ...sp,
                sel: false,
                missingFile: false,
              });
              continue;
            }
          } catch {
            // File moved or deleted
          }
        }
        updatedMetas.push({
          ...sp,
          sel: false,
          missingFile: true,
        });
      }

      if (filesToReload.length > 0) {
        pendingSamplesMetaRef.current = updatedMetas.filter((m) => !m.missingFile);
        await dispatchAb1FilesToStore(filesToReload, null, {
          append: false,
          candidates,
        });
      } else {
        // 無痕模式或傳統 <input type="file"> 匯入時無持久化 FileSystemHandle，點擊按鈕直接觸發檔案選擇器補載入
        useAnalysisStore.setState({ samples: updatedMetas });
        const promptManualFileReselect = (): Promise<{ files: File[]; candidates: IncomingAb1Candidate[] }> =>
          new Promise(async (resolve) => {
            if ('showOpenFilePicker' in window) {
              try {
                const handles: FileSystemFileHandle[] = await (window as any).showOpenFilePicker({
                  multiple: true,
                  types: [
                    {
                      description: 'Sanger Trace Files (.ab1, .abi, .scf)',
                      accept: { 'application/octet-stream': ['.ab1', '.abi', '.scf'] },
                    },
                  ],
                });
                const pickedFiles: File[] = [];
                const pickedCandidates: IncomingAb1Candidate[] = [];
                for (const h of handles) {
                  const f = await h.getFile();
                  pickedFiles.push(f);
                  pickedCandidates.push({ file: f, relativePath: f.name, handle: h });
                }
                resolve({ files: pickedFiles, candidates: pickedCandidates });
                return;
              } catch (err: any) {
                if (err?.name === 'AbortError') {
                  resolve({ files: [], candidates: [] });
                  return;
                }
              }
            }
            const input = document.createElement('input');
            input.type = 'file';
            input.multiple = true;
            input.accept = '.ab1,.abi,.scf';
            input.onchange = () => {
              const list = Array.from(input.files || []);
              resolve({
                files: list,
                candidates: list.map((f) => ({ file: f, relativePath: f.name })),
              });
            };
            input.oncancel = () => resolve({ files: [], candidates: [] });
            input.click();
          });

        const { files: reselectedFiles, candidates: reselectedCandidates } = await promptManualFileReselect();
        if (reselectedFiles.length > 0) {
          // 依原始檔名比對並保留先前的樣本名稱、use/ctl 勾選狀態與倍數設定
          const metaByFile = new Map(record.samples.map((m) => [m.file.toLowerCase(), m]));
          const matchedMetas: SampleMeta[] = reselectedFiles.map((f, idx) => {
            const prev = metaByFile.get(f.name.toLowerCase());
            return prev
              ? { ...prev, sel: false, missingFile: false }
              : {
                  id: `reloaded_${Date.now()}_${idx}`,
                  file: f.name,
                  name: f.name.replace(/\.(ab1|abi|scf)$/i, ''),
                  use: true,
                  sel: false,
                  ctl: false,
                  ploidy: record.globalPloidy || 2,
                  ploidyEst: null,
                  missingFile: false,
                };
          });
          pendingSamplesMetaRef.current = matchedMetas;
          await dispatchAb1FilesToStore(reselectedFiles, null, {
            append: false,
            candidates: reselectedCandidates,
          });
        } else {
          setRecoveryBanner('Original local files could not be accessed automatically. Click "Restore Folder / File Access" or "+ Add Files" to reload traces.');
        }
      }
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (!variantResult) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        panBy(-1, variantResult.cmin, variantResult.cmax);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        panBy(1, variantResult.cmin, variantResult.cmax);
      } else if (e.key === '[') {
        e.preventDefault();
        jumpVariant(-1);
      } else if (e.key === ']') {
        e.preventDefault();
        jumpVariant(1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [variantResult, center]);

  useEffect(() => {
    const w = new Worker(new URL('./workers/bio.worker.ts', import.meta.url), {
      type: 'module',
    });

    w.onerror = (err) => {
      console.error('Bio worker error:', err);
      useAnalysisStore.getState().setProcessing(false, '');
      useAnalysisStore.setState({
        errors: [`Sequence analysis worker error: ${err.message || 'Failed to execute worker script'}`],
      });
    };

    w.onmessageerror = () => {
      useAnalysisStore.getState().setProcessing(false, '');
      useAnalysisStore.setState({
        errors: ['Sequence analysis worker failed to deserialize message.'],
      });
    };

    w.onmessage = (e: MessageEvent<any>) => {
      const msg = e.data;
      const storeState = useAnalysisStore.getState();

      // Strict stale-result discard check: ignore messages from older sessions or superseded requests
      if (
        msg.sessionId !== storeState.sessionId ||
        msg.requestId !== storeState.activeRequestId
      ) {
        return;
      }

      if (msg.type === 'PROGRESS') {
        setProcessing(true, `${msg.stage} (${msg.done}/${msg.total})`);
      } else if (msg.type === 'COMPLETE') {
        const existingSamples = storeState.samples;
        const p = storeState.globalPloidy || 2;
        const estMap: Record<string, number | null> = msg.ploidyEstimates || {};
        const incomingCores = msg.newCores || msg.cores || {};

        let nextSamples: SampleMeta[] = existingSamples;
        if (pendingSamplesMetaRef.current) {
          nextSamples = pendingSamplesMetaRef.current.map((s) => ({
            ...s,
            ploidyEst: estMap[s.id] ?? s.ploidyEst,
          }));
          pendingSamplesMetaRef.current = null;
        } else if (
          existingSamples.length === 0 ||
          (!msg.isDeltaCores && Object.keys(incomingCores).length !== existingSamples.length)
        ) {
          const ids = Object.keys(incomingCores);
          nextSamples = ids.map((id, idx) => {
            const rawName = incomingCores[id].fileName.replace(/\.(ab1|abi|scf)$/i, '');
            return {
              id,
              file: incomingCores[id].fileName,
              name: rawName,
              use: true,
              sel: false,
              ctl: idx === 0 && ids.length > 1,
              ploidy: p,
              ploidyEst: estMap[id] ?? null,
            };
          });
        } else {
          nextSamples = existingSamples.map((s) => ({
            ...s,
            ploidyEst: estMap[s.id] ?? s.ploidyEst,
          }));
        }

        const prevAlign = storeState.alignment;
        setIngestionResult(
          incomingCores,
          Boolean(msg.isDeltaCores),
          msg.alignment,
          nextSamples,
          msg.errors || [],
          msg.variantResult
        );

        const vRes = useAnalysisStore.getState().variantResult;
        if (vRes && (!prevAlign || prevAlign.chrom !== msg.alignment.chrom || prevAlign.hasRef !== msg.alignment.hasRef)) {
          const initPos =
            vRes.sites.length > 0
              ? vRes.sites[0].pos
              : Math.round((vRes.cmin + vRes.cmax) / 2);
          setViewport(initPos, 35);
        }
      } else if (msg.type === 'VARIANTS_COMPLETE') {
        setVariantResultOnly(msg.variantResult);
      } else if (msg.type === 'ERROR') {
        setProcessing(false, '');
        showToast(`Analysis error: ${msg.message}`, 'error', 6000);
      }
    };

    workerRef.current = w;

    registerWorkerDispatcher(
      async (
        files: File[],
        overrideRef?: { text: string; name: string } | null,
        options?: DispatchBatchOptions
      ) => {
        const store = useAnalysisStore.getState();
        const isAppend = Boolean(options?.append && store.samples.length > 0);

        if (store.sourceMode === 'none') {
          store.setSourceMode('local');
        }

        if (overrideRef) {
          store.setRawFastaText(overrideRef.text);
          const entries = parseMultiFastaEntries(overrideRef.text);
          const firstId = entries.length > 0 ? entries[0].id : null;
          store.setFastaCatalog(entries, firstId, overrideRef.name);
        }

        const rawCandidates: IncomingAb1Candidate[] =
          options?.candidates || files.map((f) => ({ file: f }));

        const dedup = await deduplicateIncomingFiles(
          rawCandidates,
          isAppend ? store.samples : [],
          isAppend ? sampleFileSizesRef.current : {}
        );

        if (dedup.skippedDuplicateCount > 0) {
          console.info(dedup.skippedMessages.join('\n'));
          if (dedup.accepted.length > 0) {
            showToast(
              `Loaded ${dedup.accepted.length} file(s); skipped ${dedup.skippedDuplicateCount} duplicate(s).`,
              'info'
            );
          }
        }

        if (dedup.accepted.length === 0) {
          if (dedup.skippedDuplicateCount > 0) {
            showToast(
              `All ${dedup.skippedDuplicateCount} selected file(s) are already loaded (identical path or SHA-256).`,
              'info'
            );
          }
          return;
        }

        const freshStore = useAnalysisStore.getState();
        const targetFastaText = freshStore.fastaText;
        const defaultPloidy = freshStore.globalPloidy || 2;

        if (!isAppend) {
          sampleFileSizesRef.current = {};
          sampleHandlesRef.current = {};
        }

        const batchTs = Date.now();
        const baseSamples: SampleMeta[] = isAppend ? [...freshStore.samples] : [];
        const newFileEntries = await Promise.all(
          dedup.accepted.map(async (item, idx) => {
            const id = `s_${batchTs}_${idx}`;
            sampleFileSizesRef.current[id] = item.file.size;
            if (item.handle) {
              sampleHandlesRef.current[id] = item.handle;
            }
            baseSamples.push({
              id,
              file: item.file.name,
              name: item.displayName,
              use: true,
              sel: false,
              ctl: Array.isArray((options as any)?.ctrlFlags) ? Boolean((options as any).ctrlFlags[idx]) : (baseSamples.length === 0 && dedup.accepted.length > 1),
              ploidy: defaultPloidy,
              ploidyEst: null,
              relativePath: item.relativePath || undefined,
              contentHash: item.contentHash || undefined,
            });
            return {
              id,
              name: item.file.name,
              buffer: await item.file.arrayBuffer(),
            };
          })
        );

        pendingSamplesMetaRef.current = baseSamples;

        const reqId = freshStore.nextRequestId();
        const sessId = freshStore.sessionId;
        const transferables = newFileEntries.map((item) => item.buffer);

        if (isAppend && Object.keys(freshStore.cores).length > 0) {
          freshStore.setProcessing(true, `Parsing ${newFileEntries.length} newly added file(s)...`);
          w.postMessage(
            {
              type: 'APPEND_AND_ALIGN',
              sessionId: sessId,
              requestId: reqId,
              files: newFileEntries,
              fallbackCores: freshStore.cores,
              fastaText: targetFastaText,
              settings: freshStore.settings,
              samplesMeta: baseSamples,
            },
            transferables
          );
        } else {
          freshStore.setProcessing(true, `Parsing and aligning ${newFileEntries.length} file(s)...`);
          w.postMessage(
            {
              type: 'PARSE_AND_ALIGN',
              sessionId: sessId,
              requestId: reqId,
              files: newFileEntries,
              fastaText: targetFastaText,
              settings: freshStore.settings,
              samplesMeta: baseSamples,
            },
            transferables
          );
        }
      }
    );

    registerVariantWorkerDispatcher((targetAlignment, nextSamples, nextSettings) => {
      const st = useAnalysisStore.getState();
      const reqId = st.nextRequestId();
      st.setProcessing(true, 'Calling variants...');
      w.postMessage({
        type: 'CALL_VARIANTS',
        sessionId: st.sessionId,
        requestId: reqId,
        fallbackAlignment: targetAlignment,
        settings: nextSettings,
        samplesMeta: nextSamples,
      });
    });

    return () => {
      registerVariantWorkerDispatcher(null);
      w.terminate();
    };
  }, []);

  const triggerRealign = (
    nextFastaText: string | null,
    trim5Val: number,
    trim3Val: number,
    label: string,
    overrideCores?: Record<string, any>
  ) => {
    const st = useAnalysisStore.getState();
    const curCores = overrideCores || st.cores;
    if (workerRef.current && curCores && Object.keys(curCores).length > 0) {
      const reqId = nextRequestId();
      setProcessing(true, label);
      workerRef.current.postMessage({
        type: 'REALIGN_ONLY',
        sessionId: st.sessionId,
        requestId: reqId,
        keepIds: overrideCores ? Object.keys(overrideCores) : undefined,
        fallbackCores: curCores,
        fastaText: nextFastaText,
        settings: { ...st.settings, trim5: trim5Val, trim3: trim3Val },
        samplesMeta: st.samples,
      });
    }
  };

  const handleSelectFastaId = (fastaId: string | null) => {
    const { fastaText: nextText, fastaName: nextName } = selectFastaEntryById(fastaId);
    triggerRealign(
      nextText,
      settings.trim5,
      settings.trim3,
      nextName ? `Re-aligning to ${nextName}...` : 'Re-aligning to Auto Consensus...'
    );
  };

  const applyFastaFileWithAutoSelect = async (file: File) => {
    const txt = await file.text();
    setRawFastaText(txt);
    const entries = parseMultiFastaEntries(txt);
    const firstId = entries.length > 0 ? entries[0].id : null;
    setFastaCatalog(entries, firstId, file.name);
    const nextText = useAnalysisStore.getState().fastaText;
    triggerRealign(
      nextText,
      settings.trim5,
      settings.trim3,
      `Re-aligning to ${file.name}...`
    );
  };

  const handleClearFasta = () => {
    setRawFastaText(null);
    setFastaCatalog([], null, null);
    triggerRealign(null, settings.trim5, settings.trim3, 'Re-aligning to Auto Consensus...');
  };

  // 共用：若目前有 session 還原產生的 missingFile 佔位列，依檔名對應並替換，保留原樣本設定
  const prepareMissingReplacement = (incomingFiles: File[]): boolean => {
    const curSamples = useAnalysisStore.getState().samples;
    const hasMissing = curSamples.some((s) => s.missingFile);
    if (!hasMissing) return true;

    const incomingMap = new Map(incomingFiles.map((f) => [f.name.toLowerCase(), f]));
    const remainingSamples = curSamples.filter(
      (s) => !(s.missingFile && incomingMap.has(s.file.toLowerCase()))
    );
    const matchedMetas: SampleMeta[] = incomingFiles.map((f, idx) => {
      const prev = curSamples.find(
        (s) => s.missingFile && s.file.toLowerCase() === f.name.toLowerCase()
      );
      return prev
        ? { ...prev, sel: false, missingFile: false }
        : {
            id: `local_${Date.now()}_${idx}`,
            file: f.name,
            name: f.name.replace(/\.(ab1|abi|scf)$/i, ''),
            use: true,
            sel: false,
            ctl: false,
            ploidy: useAnalysisStore.getState().globalPloidy || 2,
            ploidyEst: null,
            missingFile: false,
          };
    });

    useAnalysisStore.setState({ samples: remainingSamples });
    pendingSamplesMetaRef.current = [...remainingSamples, ...matchedMetas];
    return remainingSamples.length > 0;
  };

  // Local Files Mode handlers in Samples Tab
  const handleAddLocalFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setSourceMode('local');
    setRecoveryBanner(null);
    const shouldAppend = prepareMissingReplacement(files);
    await dispatchAb1FilesToStore(files, null, { append: shouldAppend });
  };

  const handleAddLocalFolder = async (): Promise<boolean> => {
    if ('showDirectoryPicker' in window) {
      try {
        const dirHandle: FileSystemDirectoryHandle = await (window as any).showDirectoryPicker({
          mode: 'read',
        });
        localDirHandleRef.current = dirHandle;
        const { ab1Files, candidates, preferredRef } = await collectFilesFromDirectoryHandle(dirHandle);
        if (ab1Files.length === 0) return true;
        setSourceMode('local');
        setRecoveryBanner(null);
        const shouldAppend = prepareMissingReplacement(ab1Files);
        const hasExistingRef = Boolean(useAnalysisStore.getState().fastaName);
        let overrideRef: { text: string; name: string } | null = null;
        if (!hasExistingRef && preferredRef) {
          overrideRef = { text: await preferredRef.text(), name: preferredRef.name };
        }
        await dispatchAb1FilesToStore(ab1Files, overrideRef, {
          append: shouldAppend,
          candidates,
          dirHandle,
        });
        return true;
      } catch (err: any) {
        if (err?.name === 'AbortError') return true;
        // 若因 HTTP 非安全連線或沙盒限制拋出 SecurityError，回傳 false 讓按鈕自動改用 <input webkitdirectory>
        return false;
      }
    }
    return false;
  };

  const handleAddLocalFolderFallback = async (files: File[]) => {
    const ab1s = files.filter((f) => /\.(ab1|abi|scf)$/i.test(f.name));
    if (ab1s.length === 0) return;
    setSourceMode('local');
    setRecoveryBanner(null);
    const shouldAppend = prepareMissingReplacement(ab1s);
    const hasExistingRef = Boolean(useAnalysisStore.getState().fastaName);
    const fastas = files.filter((f) => /\.(fa|fasta|fna)$/i.test(f.name));
    const preferredRef =
      fastas.find((f) => /^reference\.(fa|fasta)$/i.test(f.name)) || fastas[0] || null;
    let overrideRef: { text: string; name: string } | null = null;
    if (!hasExistingRef && preferredRef) {
      overrideRef = { text: await preferredRef.text(), name: preferredRef.name };
    }
    await dispatchAb1FilesToStore(ab1s, overrideRef, { append: shouldAppend });
  };

  // H-03: Actionable missing-file reconnection helpers for loaded/transferred projects
  const handleReconnectMissingFiles = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.accept = '.ab1,.abi,.scf';
    input.onchange = async () => {
      const list = Array.from(input.files || []).filter((f) => /\.(ab1|abi|scf)$/i.test(f.name));
      if (list.length === 0) return;
      await handleAddLocalFiles(list);
      const remaining = useAnalysisStore.getState().samples.filter((s) => s.missingFile).length;
      if (remaining > 0) {
        setRecoveryBanner(
          `Reconnected ${list.length} file(s). ${remaining} trace file(s) still missing.`
        );
      }
    };
    input.click();
  };

  const handleReconnectMissingFolder = async () => {
    const ok = await handleAddLocalFolder();
    if (ok) {
      const remaining = useAnalysisStore.getState().samples.filter((s) => s.missingFile).length;
      if (remaining > 0) {
        setRecoveryBanner(`${remaining} trace file(s) still missing after folder scan.`);
      }
      return;
    }
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    (input as any).webkitdirectory = true;
    input.onchange = async () => {
      const list = Array.from(input.files || []);
      if (list.length === 0) return;
      await handleAddLocalFolderFallback(list);
      const remaining = useAnalysisStore.getState().samples.filter((s) => s.missingFile).length;
      if (remaining > 0) {
        setRecoveryBanner(`${remaining} trace file(s) still missing after folder scan.`);
      }
    };
    input.click();
  };

  const handleRemoveSelectedSamples = (ids: string[]) => {
    if (ids.length === 0) return;
    ids.forEach((id) => {
      delete sampleFileSizesRef.current[id];
      delete sampleHandlesRef.current[id];
    });
    const remainingCores = removeSamplesByIds(ids);
    const remainingCount = Object.keys(remainingCores).length;
    if (remainingCount > 0) {
      triggerRealign(
        useAnalysisStore.getState().fastaText,
        settings.trim5,
        settings.trim3,
        'Re-aligning remaining samples...',
        remainingCores
      );
    }
  };

  const handleClearAllSamples = () => {
    if (samples.length === 0) return;
    if (!window.confirm('Clear all loaded samples from this session?')) return;
    sampleFileSizesRef.current = {};
    sampleHandlesRef.current = {};
    clearAllSamples();
  };

  // Database Mode handlers (Lazy Loading + Full State Isolation on Dataset Switch)
  const handlePickDatabaseRoot = async () => {
    if (!('showDirectoryPicker' in window)) {
      setDbModalOpen(true);
      return;
    }
    try {
      const handle: FileSystemDirectoryHandle = await (window as any).showDirectoryPicker({
        mode: 'read',
      });
      dbRootHandleRef.current = handle;
      await saveSavedDbHandle(handle);
      await bindDirectoryForNotes(handle);
      const tree = await scanAdaptiveDirectoryHandleToDb(handle);
      const flat = flattenLocalDbTree(tree);
      setSourceMode('database', '');
      setDatabaseCatalog(tree.rootName, flat, null);
      if (flat.length > 0) {
        await handleSelectDatabaseDataset(flat[0]);
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        showToast(err?.message || 'Unable to scan database folder.', 'error');
      }
    }
  };

  const handleSelectDatabaseDataset = async (ds: FlatDatabaseDataset) => {
    // Isolate state cleanly before loading new dataset
    sampleFileSizesRef.current = {};
    sampleHandlesRef.current = {};
    clearAllSamples();
    setRawFastaText(null);
    setFastaCatalog([], null, null);
    setSourceMode('database', `${ds.regionName} / ${ds.datasetName}`);
    setActiveDatasetId(ds.id, `${ds.regionName} / ${ds.datasetName}`);

    const [ab1Files, refFile] = await Promise.all([ds.getAb1Files(), ds.getRefFile()]);
    let overrideRef: { text: string; name: string } | null = null;
    if (refFile) {
      overrideRef = { text: await refFile.text(), name: refFile.name };
    }
    await dispatchAb1FilesToStore(ab1Files, overrideRef, { append: false });
  };

  const handleSwitchSourceMode = (target: 'local' | 'database') => {
    if (samples.length > 0) {
      const ok = window.confirm(
        `Switch to ${target === 'database' ? 'Database Mode' : 'Local Files Mode'}? Current samples will be cleared to keep sources isolated.`
      );
      if (!ok) return;
    }
    sampleFileSizesRef.current = {};
    sampleHandlesRef.current = {};
    clearAllSamples();
    setRawFastaText(null);
    setFastaCatalog([], null, null);
    setSourceMode(target, '');
  };

  const handleNewSession = () => {
    if (samples.length > 0) {
      const ok = window.confirm(
        'Start a new session? This will clear all currently loaded samples, alignment results, and reference selections.'
      );
      if (!ok) return;
    }
    sampleFileSizesRef.current = {};
    sampleHandlesRef.current = {};
    dbRootHandleRef.current = null;
    localDirHandleRef.current = null;
    pendingSamplesMetaRef.current = null;
    recoveredRecordRef.current = null;
    setRecoveryBanner(null);
    void clearSessionFromIndexedDb();
    resetSession();
    setWorkspaceView('analysis');
    setActiveTab('chromatogram');
    setWizardOpen(true);
  };

  const refreshRecentProjectsList = async () => {
    const [projList, bmList] = await Promise.all([listRecentProjects(), listRecentBookmarks()]);
    setRecentProjects(projList);
    setRecentBookmarks(bmList);
  };

  const getCurrentVariantSummary = (): string | null => {
    if (!variantResult || variantResult.sites.length === 0) return null;
    const exact = variantResult.sites.find((s) => s.pos === center);
    if (exact) return `${exact.ref}>${exact.alt} [${exact.type}]`;
    const nearby = variantResult.sites.find((s) => Math.abs(s.pos - center) <= 2);
    return nearby ? `${nearby.ref}>${nearby.alt} [${nearby.type}]` : null;
  };

  const handleSaveBookmark = async (params: {
    title: string;
    note: string;
    exportToFile: boolean;
    updateLocusToCurrent?: boolean;
    editingBookmarkId?: string;
  }) => {
    const st = useAnalysisStore.getState();
    const disp = useDisplayStore.getState();

    if (params.editingBookmarkId) {
      const existing = recentBookmarks.find((b) => b.bookmarkId === params.editingBookmarkId);
      if (existing) {
        const targetTab: ActiveTab =
          disp.activeTab === 'samples' || disp.activeTab === 'setting'
            ? 'chromatogram'
            : disp.activeTab;

        const nextSnapshot: SangerBookmarkFileV1 = params.updateLocusToCurrent
          ? {
              ...existing.snapshot,
              title: params.title,
              note: params.note,
              locus: {
                chrom: st.alignment?.chrom || st.variantResult?.chrom || null,
                pos: disp.center,
                span: disp.span,
                activeTab: targetTab,
                variantSummary: getCurrentVariantSummary(),
              },
              projectSnapshot: buildProjectPayload({
                projectId,
                projectName,
                createdAt: projectCreatedAt,
                sourceMode: st.sourceMode,
                activeDatasetId: st.activeDatasetId,
                activeDatasetLabel: st.activeDatasetLabel,
                globalPloidy: st.globalPloidy ?? 2,
                fastaFileName: st.fastaName,
                rawFastaText: st.rawFastaText,
                selectedFastaId: st.selectedFastaId,
                analysisSettings: st.settings,
                displaySettings: disp,
                samples: st.samples,
              }),
            }
          : {
              ...existing.snapshot,
              title: params.title,
              note: params.note,
            };

        await upsertRecentBookmark({
          ...existing,
          title: params.title,
          note: params.note,
          chrom: nextSnapshot.locus.chrom,
          pos: nextSnapshot.locus.pos,
          span: nextSnapshot.locus.span,
          activeTab: nextSnapshot.locus.activeTab,
          variantSummary: nextSnapshot.locus.variantSummary,
          snapshot: nextSnapshot,
        });
        await refreshRecentProjectsList();

        if (params.exportToFile) {
          try {
            await exportBookmarkToDisk(nextSnapshot);
            showToast('Bookmark updated & exported to JSON.', 'success');
          } catch (err: any) {
            if (err?.name !== 'AbortError') {
              showToast(err?.message || 'Failed to export bookmark file.', 'error');
            }
          }
        } else {
          showToast('Bookmark updated.', 'success');
        }
        return;
      }
    }
    const projSnapshot = buildProjectPayload({
      projectId,
      projectName,
      createdAt: projectCreatedAt,
      sourceMode: st.sourceMode,
      activeDatasetId: st.activeDatasetId,
      activeDatasetLabel: st.activeDatasetLabel,
      globalPloidy: st.globalPloidy ?? 2,
      fastaFileName: st.fastaName,
      rawFastaText: st.rawFastaText,
      selectedFastaId: st.selectedFastaId,
      analysisSettings: st.settings,
      displaySettings: disp,
      samples: st.samples,
    });

    const targetTab: ActiveTab =
      disp.activeTab === 'samples' || disp.activeTab === 'setting'
        ? 'chromatogram'
        : disp.activeTab;

    const varSummary = getCurrentVariantSummary();
    const bmId = `bm_${Date.now()}`;
    const bmPayload: SangerBookmarkFileV1 = {
      format: 'sanger-browser-bookmark',
      version: 1,
      bookmarkId: bmId,
      title: params.title,
      note: params.note,
      createdAt: new Date().toISOString(),
      projectId: projSnapshot.projectId,
      projectName: projSnapshot.projectName,
      locus: {
        chrom: st.alignment?.chrom || st.variantResult?.chrom || null,
        pos: disp.center,
        span: disp.span,
        activeTab: targetTab,
        variantSummary: varSummary,
      },
      projectSnapshot: projSnapshot,
    };

    await upsertRecentBookmark({
      bookmarkId: bmId,
      title: bmPayload.title,
      note: bmPayload.note,
      createdAt: Date.now(),
      projectId: bmPayload.projectId,
      projectName: bmPayload.projectName,
      chrom: bmPayload.locus.chrom,
      pos: bmPayload.locus.pos,
      span: bmPayload.locus.span,
      activeTab: bmPayload.locus.activeTab,
      variantSummary: bmPayload.locus.variantSummary,
      snapshot: bmPayload,
    });

    await upsertRecentProject({
      projectId: projSnapshot.projectId,
      projectName: projSnapshot.projectName,
      updatedAt: Date.now(),
      sampleCount: projSnapshot.samples.length,
      fastaFileName: projSnapshot.reference.fastaFileName,
      sourceMode: projSnapshot.sourceMode,
      snapshot: projSnapshot,
      dirHandle: localDirHandleRef.current || dbRootHandleRef.current,
      fileHandles: { ...sampleHandlesRef.current },
    });

    await refreshRecentProjectsList();

    if (params.exportToFile) {
      try {
        await exportBookmarkToDisk(bmPayload);
        showToast('Bookmark saved & exported to JSON.', 'success');
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          showToast(err?.message || 'Failed to export bookmark file.', 'error');
        }
      }
    } else {
      showToast('Bookmark saved.', 'success');
    }
  };

  const applyBookmarkNavigation = async (
    bm: SangerBookmarkFileV1,
    bundledTraceFiles: File[] = []
  ) => {
    const st = useAnalysisStore.getState();
    const isSameLoadedProject =
      workspaceView === 'analysis' &&
      projectId === bm.projectId &&
      st.alignment !== null &&
      st.samples.length > 0;

    if (isSameLoadedProject) {
      setActiveTab(bm.locus.activeTab || 'chromatogram');
      setViewport(bm.locus.pos, bm.locus.span || 35);
      showToast(
        `Jumped to "${bm.title}" (${bm.locus.chrom || 'Consensus'}:${bm.locus.pos}).`,
        'info'
      );
      return;
    }

    const matchingRecentProj = recentProjects.find((p) => p.projectId === bm.projectId);
    await applyLoadedProject(bm.projectSnapshot, bundledTraceFiles, {
      dirHandle: matchingRecentProj?.dirHandle,
      fileHandles: matchingRecentProj?.fileHandles,
    });
    setViewport(bm.locus.pos, bm.locus.span || 35);
    if (useAnalysisStore.getState().samples.some((s) => !s.missingFile)) {
      setActiveTab(bm.locus.activeTab || 'chromatogram');
    }
  };

  const handleOpenRecentBookmarkById = async (bookmarkId: string) => {
    const found = recentBookmarks.find((b) => b.bookmarkId === bookmarkId);
    if (!found) return;
    await applyBookmarkNavigation(found.snapshot);
  };

  const handleDeleteBookmarkById = async (bookmarkId: string) => {
    await deleteRecentBookmark(bookmarkId);
    await refreshRecentProjectsList();
  };

  const handleDeleteProjectById = async (targetProjectId: string) => {
    await deleteRecentProject(targetProjectId);
    await refreshRecentProjectsList();
  };

  const handleOpenBookmarkFilePicker = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,.sanger-bookmark.json';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = parseBookmarkJsonText(text);
        await upsertRecentBookmark({
          bookmarkId: parsed.bookmarkId,
          title: parsed.title,
          note: parsed.note,
          createdAt: Date.now(),
          projectId: parsed.projectId,
          projectName: parsed.projectName,
          chrom: parsed.locus.chrom,
          pos: parsed.locus.pos,
          span: parsed.locus.span,
          activeTab: parsed.locus.activeTab,
          variantSummary: parsed.locus.variantSummary,
          snapshot: parsed,
        });
        await refreshRecentProjectsList();
        await applyBookmarkNavigation(parsed);
      } catch (err: any) {
        showToast(err?.message || 'Failed to parse bookmark file.', 'error');
      }
    };
    input.click();
  };

  const handleSaveProject = async () => {
    const st = useAnalysisStore.getState();
    const disp = useDisplayStore.getState();
    if (st.samples.length === 0) {
      showToast('Load at least one sample before exporting a project.', 'warning');
      return;
    }
    const payload = buildProjectPayload({
      projectId,
      projectName,
      createdAt: projectCreatedAt,
      sourceMode: st.sourceMode,
      activeDatasetId: st.activeDatasetId,
      activeDatasetLabel: st.activeDatasetLabel,
      globalPloidy: st.globalPloidy ?? 2,
      fastaFileName: st.fastaName,
      rawFastaText: st.rawFastaText,
      selectedFastaId: st.selectedFastaId,
      analysisSettings: st.settings,
      displaySettings: disp,
      samples: st.samples,
    });

    try {
      await exportProjectToDisk(payload);
      await upsertRecentProject({
        projectId: payload.projectId,
        projectName: payload.projectName,
        updatedAt: Date.now(),
        sampleCount: payload.samples.length,
        fastaFileName: payload.reference.fastaFileName,
        sourceMode: payload.sourceMode,
        snapshot: payload,
        dirHandle: localDirHandleRef.current || dbRootHandleRef.current,
        fileHandles: { ...sampleHandlesRef.current },
      });
      await refreshRecentProjectsList();
      showToast(`Exported project "${payload.projectName}".`, 'success');
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        showToast(err?.message || 'Failed to export project file.', 'error');
      }
    }
  };

  const applyLoadedProject = async (
    proj: SangerProjectFileV1,
    bundledTraceFiles: File[] = [],
    storedHandles?: {
      dirHandle?: FileSystemDirectoryHandle | null;
      fileHandles?: Record<string, FileSystemFileHandle>;
    }
  ) => {
    sampleFileSizesRef.current = {};
    sampleHandlesRef.current = {};
    resetSession();

    setProjectId(proj.projectId || `proj_${Date.now()}`);
    setProjectName(proj.projectName || 'Loaded Project');
    setProjectCreatedAt(proj.createdAt || new Date().toISOString());

    setSourceMode(proj.sourceMode === 'none' ? 'local' : proj.sourceMode, proj.activeDatasetLabel);
    setActiveDatasetId(proj.activeDatasetId, proj.activeDatasetLabel);
    setGlobalPloidy(proj.globalPloidy || 2);
    updateAnalysisSettings(proj.analysisSettings);
    if (proj.displaySettings) {
      updateDisplay(proj.displaySettings);
    }
    if (proj.notes) {
      mergeSampleNotes(proj.notes);
    }

    if (proj.reference?.rawFastaText) {
      setRawFastaText(proj.reference.rawFastaText);
      const entries = parseMultiFastaEntries(proj.reference.rawFastaText);
      setFastaCatalog(entries, proj.reference.selectedFastaId, proj.reference.fastaFileName);
    }

    setWorkspaceView('analysis');

    // Attempt to resolve trace files from bundled files or persisted FileSystemHandles
    const resolvedFiles: File[] = [];
    const resolvedCandidates: IncomingAb1Candidate[] = [];
    const resolvedMetas: SampleMeta[] = [];

    const bundledByName = new Map(bundledTraceFiles.map((f) => [f.name.toLowerCase(), f]));

    for (const sp of proj.samples) {
      const fromBundle = bundledByName.get(sp.file.toLowerCase());
      if (fromBundle) {
        resolvedFiles.push(fromBundle);
        resolvedCandidates.push({ file: fromBundle, relativePath: sp.relativePath });
        resolvedMetas.push({
          ...sp,
          sel: false,
          ploidyEst: null,
          missingFile: false,
        });
        continue;
      }

      const h = storedHandles?.fileHandles?.[sp.id];
      if (h) {
        try {
          let perm = await checkHandlePermission(h);
          if (perm !== 'granted') {
            perm = await (h as any).requestPermission?.({ mode: 'read' });
          }
          if (perm === 'granted') {
            const f = await h.getFile();
            sampleHandlesRef.current[sp.id] = h;
            resolvedFiles.push(f);
            resolvedCandidates.push({ file: f, relativePath: sp.relativePath, handle: h });
            resolvedMetas.push({
              ...sp,
              sel: false,
              ploidyEst: null,
              missingFile: false,
            });
            continue;
          }
        } catch {
          // Handle no longer valid
        }
      }

      resolvedMetas.push({
        ...sp,
        sel: false,
        ploidyEst: null,
        missingFile: true,
      });
    }

    if (resolvedFiles.length > 0) {
      setActiveTab('chromatogram');
      pendingSamplesMetaRef.current = resolvedMetas.filter((m) => !m.missingFile);
      await dispatchAb1FilesToStore(resolvedFiles, null, {
        append: false,
        candidates: resolvedCandidates,
      });
      const missingCount = resolvedMetas.filter((m) => m.missingFile).length;
      if (missingCount > 0) {
        setRecoveryBanner(
          `Loaded ${resolvedFiles.length} trace(s) from "${proj.projectName}". ${missingCount} file(s) need folder/file reconnection in Samples.`
        );
      }
    } else {
      setActiveTab('samples');
      useAnalysisStore.setState({ samples: resolvedMetas });
      setRecoveryBanner(
        `Project "${proj.projectName}" metadata & notes loaded (${resolvedMetas.length} sample(s)). Click "+ Add Files" or "Open Folder" in Samples to reconnect the original .ab1/.scf files.`
      );
    }

    await upsertRecentProject({
      projectId: proj.projectId,
      projectName: proj.projectName,
      updatedAt: Date.now(),
      sampleCount: proj.samples.length,
      fastaFileName: proj.reference?.fastaFileName || null,
      sourceMode: proj.sourceMode,
      snapshot: proj,
      dirHandle: storedHandles?.dirHandle || null,
      fileHandles: { ...sampleHandlesRef.current },
    });
    await refreshRecentProjectsList();
  };

  const handleOpenRecentProjectById = async (targetProjectId: string) => {
    const found = recentProjects.find((r) => r.projectId === targetProjectId);
    if (!found) return;

    // M-05: Auto-snapshot active project to IndexedDB before switching so edits are never lost
    const curSt = useAnalysisStore.getState();
    if (curSt.samples.length > 0 && projectId && projectId !== targetProjectId) {
      try {
        const curDisp = useDisplayStore.getState();
        const curSnap = buildProjectPayload({
          projectId,
          projectName,
          createdAt: projectCreatedAt,
          sourceMode: curSt.sourceMode,
          activeDatasetId: curSt.activeDatasetId,
          activeDatasetLabel: curSt.activeDatasetLabel,
          globalPloidy: curSt.globalPloidy ?? 2,
          fastaFileName: curSt.fastaName,
          rawFastaText: curSt.rawFastaText,
          selectedFastaId: curSt.selectedFastaId,
          analysisSettings: curSt.settings,
          displaySettings: curDisp,
          samples: curSt.samples,
        });
        await upsertRecentProject({
          projectId: curSnap.projectId,
          projectName: curSnap.projectName,
          updatedAt: Date.now(),
          sampleCount: curSnap.samples.length,
          fastaFileName: curSnap.reference.fastaFileName,
          sourceMode: curSnap.sourceMode,
          snapshot: curSnap,
          dirHandle: localDirHandleRef.current || dbRootHandleRef.current,
          fileHandles: { ...sampleHandlesRef.current },
        });
      } catch {
        // Non-blocking auto-snapshot
      }
    }
    await applyLoadedProject(found.snapshot, [], {
      dirHandle: found.dirHandle,
      fileHandles: found.fileHandles,
    });
  };

  const handleStartNewProjectFromWorkspace = () => {
    if (samples.length > 0) {
      const ok = window.confirm(
        'Start a new project? This will clear the currently open samples and alignment from the active view.'
      );
      if (!ok) return;
    }
    sampleFileSizesRef.current = {};
    sampleHandlesRef.current = {};
    dbRootHandleRef.current = null;
    localDirHandleRef.current = null;
    pendingSamplesMetaRef.current = null;
    setRecoveryBanner(null);
    resetSession();
    setProjectId(`proj_${Date.now()}`);
    setProjectName(formatDefaultProjectName());
    setProjectCreatedAt(new Date().toISOString());
    setActiveTab('chromatogram');
    setWizardOpen(true);
  };

  const handleHomeOpenDroppedOrSelectedFiles = async (files: File[]) => {
    const ab1s = files.filter((f) => /\.(ab1|abi|scf)$/i.test(f.name));
    const fastas = files.filter((f) => /\.(fa|fasta|fna)$/i.test(f.name));

    // C-01: Strictly detect explicit .sanger-bookmark.json / .sanger-project.json first;
    // ignore dotfiles like .sanger_notes.json or unrelated lab metadata JSON inside folders.
    const explicitBm = files.find((f) => /\.sanger-bookmark\.json$/i.test(f.name));
    const explicitProj = files.find((f) => /\.sanger-project\.json$/i.test(f.name));

    if (explicitBm) {
      try {
        const text = await explicitBm.text();
        const parsed = parseBookmarkJsonText(text);
        await upsertRecentBookmark({
          bookmarkId: parsed.bookmarkId,
          title: parsed.title,
          note: parsed.note,
          createdAt: Date.now(),
          projectId: parsed.projectId,
          projectName: parsed.projectName,
          chrom: parsed.locus.chrom,
          pos: parsed.locus.pos,
          span: parsed.locus.span,
          activeTab: parsed.locus.activeTab,
          variantSummary: parsed.locus.variantSummary,
          snapshot: parsed,
        });
        await refreshRecentProjectsList();
        await applyBookmarkNavigation(parsed, ab1s);
        return;
      } catch (err: any) {
        showToast(err?.message || 'Failed to parse bookmark file.', 'error');
        return;
      }
    }

    if (explicitProj) {
      try {
        const text = await explicitProj.text();
        const parsed = parseProjectJsonText(text);
        await applyLoadedProject(parsed, ab1s);
        return;
      } catch (err: any) {
        showToast(err?.message || 'Failed to parse project file.', 'error');
        return;
      }
    }

    // Check generic non-dotfile .json files by inspecting their format field safely
    const genericJsons = files.filter(
      (f) => f.name.toLowerCase().endsWith('.json') && !f.name.startsWith('.')
    );
    for (const jf of genericJsons) {
      try {
        const raw = JSON.parse(await jf.text());
        if (raw?.format === 'sanger-browser-bookmark' && raw?.version === 1) {
          const parsed = raw as SangerBookmarkFileV1;
          await upsertRecentBookmark({
            bookmarkId: parsed.bookmarkId,
            title: parsed.title,
            note: parsed.note,
            createdAt: Date.now(),
            projectId: parsed.projectId,
            projectName: parsed.projectName,
            chrom: parsed.locus.chrom,
            pos: parsed.locus.pos,
            span: parsed.locus.span,
            activeTab: parsed.locus.activeTab,
            variantSummary: parsed.locus.variantSummary,
            snapshot: parsed,
          });
          await refreshRecentProjectsList();
          await applyBookmarkNavigation(parsed, ab1s);
          return;
        }
        if (raw?.format === 'sanger-browser-project' && raw?.version === 1) {
          await applyLoadedProject(raw as SangerProjectFileV1, ab1s);
          return;
        }
      } catch {
        // Ignore non-Sanger or malformed auxiliary JSON files when traces are present
      }
    }

    if (ab1s.length === 0) {
      showToast('No valid Sanger Browser project/bookmark (.json) or .ab1/.abi/.scf trace files found.', 'warning');
      return;
    }

    sampleFileSizesRef.current = {};
    sampleHandlesRef.current = {};
    resetSession();
    const newProjId = `proj_${Date.now()}`;
    const inferredName =
      ab1s[0].webkitRelativePath?.split('/')[0] ||
      ab1s[0].name.replace(/\.(ab1|abi|scf)$/i, '') ||
      formatDefaultProjectName();
    setProjectId(newProjId);
    setProjectName(inferredName);
    setProjectCreatedAt(new Date().toISOString());
    setSourceMode('local', '');
    setWorkspaceView('analysis');
    setActiveTab('chromatogram');

    const preferredRef =
      fastas.find((f) => /^reference\.(fa|fasta)$/i.test(f.name)) || fastas[0] || null;
    const overrideRef = preferredRef
      ? { text: await preferredRef.text(), name: preferredRef.name }
      : null;
    await dispatchAb1FilesToStore(ab1s, overrideRef, { append: false });
  };

  const handleHomeOpenProjectPicker = async () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.accept = '.json,.sanger-project.json,.ab1,.abi,.scf,.fa,.fasta,.fna';
    input.onchange = async () => {
      const list = Array.from(input.files || []);
      if (list.length > 0) {
        await handleHomeOpenDroppedOrSelectedFiles(list);
      }
    };
    input.click();
  };

  // C-02: True directory picker for Open Trace Folder (showDirectoryPicker + webkitdirectory fallback)
  const handleHomeOpenTraceFolder = async () => {
    if ('showDirectoryPicker' in window) {
      try {
        const dirHandle: FileSystemDirectoryHandle = await (window as any).showDirectoryPicker({
          mode: 'read',
        });
        const ab1Files: File[] = [];
        const ab1Candidates: IncomingAb1Candidate[] = [];
        const fastaFiles: File[] = [];
        let projectJsonFile: File | null = null;

        const walkDir = async (handle: FileSystemDirectoryHandle, prefix: string) => {
          for await (const [name, entry] of (handle as any).entries()) {
            const rel = prefix ? `${prefix}/${name}` : name;
            if (entry.kind === 'file') {
              if (/\.(ab1|abi|scf)$/i.test(name)) {
                const file = await entry.getFile();
                ab1Files.push(file);
                ab1Candidates.push({ file, relativePath: rel, handle: entry });
              } else if (/\.(fa|fasta|fna)$/i.test(name)) {
                fastaFiles.push(await entry.getFile());
              } else if (/\.sanger-project\.json$/i.test(name) && !projectJsonFile) {
                projectJsonFile = await entry.getFile();
              }
            } else if (entry.kind === 'directory' && !name.startsWith('.')) {
              await walkDir(entry, rel);
            }
          }
        };

        await walkDir(dirHandle, dirHandle.name);

        if (projectJsonFile) {
          try {
            const parsed = parseProjectJsonText(await (projectJsonFile as File).text());
            localDirHandleRef.current = dirHandle;
            await bindDirectoryForNotes(dirHandle);
            await applyLoadedProject(parsed, ab1Files, { dirHandle });
            return;
          } catch {
            // Fall through to loading trace files directly
          }
        }

        if (ab1Files.length === 0) {
          showToast(`No .ab1, .abi, or .scf trace files found in "${dirHandle.name}".`, 'warning');
          return;
        }

        sampleFileSizesRef.current = {};
        sampleHandlesRef.current = {};
        resetSession();
        localDirHandleRef.current = dirHandle;
        await bindDirectoryForNotes(dirHandle);

        setProjectId(`proj_${Date.now()}`);
        setProjectName(dirHandle.name || formatDefaultProjectName());
        setProjectCreatedAt(new Date().toISOString());
        setSourceMode('local', '');
        setWorkspaceView('analysis');
        setActiveTab('chromatogram');

        const preferredRef =
          fastaFiles.find((f) => /^reference\.(fa|fasta)$/i.test(f.name)) || fastaFiles[0] || null;
        const overrideRef = preferredRef
          ? { text: await preferredRef.text(), name: preferredRef.name }
          : null;
        await dispatchAb1FilesToStore(ab1Files, overrideRef, {
          append: false,
          candidates: ab1Candidates,
        });
        return;
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
        // Fall through to webkitdirectory input
      }
    }

    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    (input as any).webkitdirectory = true;
    input.onchange = async () => {
      const list = Array.from(input.files || []);
      if (list.length > 0) {
        await handleHomeOpenDroppedOrSelectedFiles(list);
      }
    };
    input.click();
  };

  const jumpVariant = (dir: -1 | 1) => {
    if (!variantResult || variantResult.sites.length === 0) return;
    const sites = variantResult.sites;
    if (dir === 1) {
      const next = sites.find((s) => s.pos > center) || sites[0];
      setViewport(next.pos);
    } else {
      const prev = [...sites].reverse().find((s) => s.pos < center) || sites[sites.length - 1];
      setViewport(prev.pos);
    }
  };

  const hasData = alignment !== null && samples.length > 0;
  const unalignedReads = alignment
    ? Object.values(alignment.reads).filter((r) => !r.ok)
    : [];

  return (
    <div className="app-shell">
      {workspaceView === 'home' ? (
        <WorkspaceHome
          recoveredSession={recoveredSnapshot}
          recentProjects={recentProjects.map((rp) => ({
            id: rp.projectId,
            title: rp.projectName,
            subtitle: `${rp.sampleCount} sample(s) · ${rp.fastaFileName || 'Auto Consensus'} · ${new Date(
              rp.updatedAt
            ).toLocaleDateString()}`,
            updatedAt: rp.updatedAt,
          }))}
          onNewProject={() => {
            setProjectId(`proj_${Date.now()}`);
            setProjectName(formatDefaultProjectName());
            setProjectCreatedAt(new Date().toISOString());
            setWizardOpen(true);
          }}
          onOpenProjectFiles={handleHomeOpenDroppedOrSelectedFiles}
          onOpenProjectPicker={handleHomeOpenProjectPicker}
          onOpenTraceFolder={() => {
            void handleHomeOpenTraceFolder();
          }}
          recentBookmarks={recentBookmarks.map((bm) => ({
            id: bm.bookmarkId,
            title: bm.title,
            subtitle: `${bm.projectName} · ${bm.chrom || 'Consensus'}:${bm.pos}${
              bm.note ? ` — ${bm.note}` : ''
            }`,
            updatedAt: bm.createdAt,
          }))}
          onOpenBookmarkPicker={handleOpenBookmarkFilePicker}
          onSelectRecentBookmark={(id) => {
            void handleOpenRecentBookmarkById(id);
          }}
          onDeleteRecentBookmark={(id) => {
            void handleDeleteBookmarkById(id);
          }}
          onSelectRecentProject={(id) => {
            void handleOpenRecentProjectById(id);
          }}
          onDeleteRecentProject={(id) => {
            void handleDeleteProjectById(id);
          }}
          onViewAllBookmarks={() => setViewAllModalMode('bookmarks')}
          onViewAllProjects={() => setViewAllModalMode('projects')}
          onRestoreLastSession={() => {
            if (recoveredRecordRef.current) {
              void executeSessionRecovery(recoveredRecordRef.current);
            }
          }}
          onDismissRecoveryPrompt={() => {
            // Keep persisted session intact in IndexedDB; simply start fresh on Workspace Home
            setRecoveredSnapshot(null);
          }}
        />
      ) : (
        <>
          <AppHeader
            projectName={projectName}
            lastSavedAt={lastSavedAt}
            onCreateBookmark={() => {
              setEditingBookmark(null);
              setBookmarkModalOpen(true);
            }}
            onSelectFastaId={handleSelectFastaId}
            onLoadFastaFile={applyFastaFileWithAutoSelect}
            onJumpVariant={jumpVariant}
          />

          <div className="ws-analysis-body">
            <WorkspacePanel
              projectName={projectName}
              recentProjects={recentProjects}
              recentBookmarks={recentBookmarks}
              onRenameProject={setProjectName}
              onGoHome={() => {
                void refreshRecentProjectsList();
                setWorkspaceView('home');
              }}
              onNewProject={handleStartNewProjectFromWorkspace}
              onSaveProject={() => {
                void handleSaveProject();
              }}
              onOpenProject={handleHomeOpenProjectPicker}
              onOpenTraceFolder={() => {
                void handleHomeOpenTraceFolder();
              }}
              onSelectRecentProject={(id) => {
                void handleOpenRecentProjectById(id);
              }}
              onCreateBookmark={() => {
                setEditingBookmark(null);
                setBookmarkModalOpen(true);
              }}
              onEditBookmark={(bm) => {
                setEditingBookmark(bm);
                setBookmarkModalOpen(true);
              }}
              onOpenBookmark={handleOpenBookmarkFilePicker}
              onSelectBookmark={(id) => {
                void handleOpenRecentBookmarkById(id);
              }}
              onViewAllBookmarks={() => setViewAllModalMode('bookmarks')}
              onViewAllProjects={() => setViewAllModalMode('projects')}
            />

            <main className="content-area" style={{ flex: 1, minWidth: 0 }}>
        {recoveryBanner && (
          <div className="ws-missing-bar">
            <div className="ws-missing-bar-text">
              <strong>⚠ Trace Reconnection:</strong> {recoveryBanner}
            </div>
            <div className="ws-missing-bar-actions">
              {samples.some((s) => s.missingFile) && (
                <>
                  <button
                    type="button"
                    className="btn-primary"
                    style={{ padding: '4px 10px', fontSize: 12 }}
                    onClick={() => {
                      void handleReconnectMissingFolder();
                    }}
                  >
                    Reconnect Trace Folder
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ padding: '4px 10px', fontSize: 12 }}
                    onClick={handleReconnectMissingFiles}
                  >
                    Select Missing Files
                  </button>
                </>
              )}
              <button
                type="button"
                className="btn-xs"
                onClick={() => setRecoveryBanner(null)}
                title="Dismiss banner"
              >
                ✕
              </button>
            </div>
          </div>
        )}

        {errors.length > 0 && (
          <div className="warn-box">File read error(s): {errors.join('; ')}</div>
        )}

        {hasData && variantResult && (
          <>
            <div className="legend-bar" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span className="small-note">Variant types:</span>
                {(['SNP', 'DEL', 'INS', 'MIX'] as const).map((t) => (
                  <span key={t} className="chip" style={{ background: VAR_COL[t] }}>
                    {t}
                  </span>
                ))}
                <span className="small-note">
                  ({variantResult.sites.length} variant site(s))
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <select
                  value=""
                  onChange={(e) => {
                    if (e.target.value) setViewport(Number(e.target.value));
                  }}
                  style={{ maxWidth: 230, fontSize: 12, padding: '3px 6px' }}
                >
                  <option value="">Jump to variant ({variantResult.sites.length})...</option>
                  {variantResult.sites.map((s) => (
                    <option key={s.pos} value={s.pos}>
                      {s.pos}  {s.ref}&gt;{s.alt}  [{s.type}]
                    </option>
                  ))}
                </select>

                <div style={{ position: 'relative' }}>
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ fontSize: 12, padding: '3px 8px' }}
                    onClick={() => setPrimerPopOpen(!primerPopOpen)}
                  >
                    Find sequences
                  </button>
                  {primerPopOpen && (
                    <div className="pop-card" style={{ width: 360, right: 0, left: 'auto' }}>
                      <div className="pop-head">
                        <span>Find sequences (primers, probes)</span>
                        <button className="btn-xs" onClick={() => setPrimerPopOpen(false)}>
                          ✕
                        </button>
                      </div>
                      <textarea
                        rows={4}
                        style={{ width: '100%', fontFamily: 'monospace', fontSize: 12 }}
                        placeholder={'>primer_F\nACGTACGTACGT'}
                        value={primerText}
                        onChange={(e) => setPrimerText(e.target.value)}
                      />
                      <div className="tb" style={{ marginTop: 6 }}>
                        <label className="chk-inline">
                          Max mm:
                          <input
                            type="number"
                            min={0}
                            max={6}
                            style={{ width: 44 }}
                            value={primerMm}
                            onChange={(e) => setPrimerMm(Number(e.target.value))}
                          />
                        </label>
                        <label className="chk-inline">
                          <input
                            type="checkbox"
                            checked={primerRc}
                            onChange={(e) => setPrimerRc(e.target.checked)}
                          />
                          Both strands
                        </label>
                        <label className="chk-inline">
                          <input
                            type="checkbox"
                            checked={showAnnot}
                            onChange={(e) => updateDisplay({ showAnnot: e.target.checked })}
                          />
                          Show
                        </label>
                      </div>
                      <div className="tb" style={{ marginTop: 6 }}>
                        <button
                          className="btn-primary"
                          onClick={() => {
                            const cnt = searchPrimers(primerText, primerMm, primerRc);
                            setPrimerMsg(`${cnt} hit(s) found.`);
                          }}
                        >
                          Search
                        </button>
                        <button
                          onClick={() => {
                            clearPrimers();
                            setPrimerMsg('');
                            setPrimerSel('');
                          }}
                        >
                          Clear
                        </button>
                        {primerMsg && <span className="small-note">{primerMsg}</span>}
                      </div>
                      {primerHits.length > 0 && (
                        <select
                          style={{ width: '100%', marginTop: 6 }}
                          value={primerSel}
                          onChange={(e) => {
                            setPrimerSel(e.target.value);
                            if (e.target.value) setViewport(Number(e.target.value));
                          }}
                        >
                          <option value="">Jump to a hit...</option>
                          {primerHits.map((h, i) => (
                            <option key={i} value={Math.round((h.start + h.end) / 2)}>
                              {h.name} ({h.strand}) {h.start}-{h.end} [mm:{h.mismatches}]
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {unalignedReads.length > 0 && (
              <div className="warn-box">
                {unalignedReads.length} read(s) could not be aligned.
              </div>
            )}

            <OverviewBar />
          </>
        )}

        {/* 5 Main Tabs */}
        <div className="tab-bar">
          {(
            [
              ['chromatogram', 'Chromatogram'],
              ['sites', 'Site Panels'],
              ['heatmap', 'Heatmap'],
              ['samples', 'Samples'],
              ['setting', 'Setting'],
            ] as [ActiveTab, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              className={`tab-btn ${activeTab === key ? 'active' : ''}`}
              onClick={() => setActiveTab(key)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="tab-panel">
          {isProcessing && !hasData && (
            <div
              style={{
                background: '#EFF6FF',
                border: '1px solid #93C5FD',
                color: '#1E40AF',
                padding: '18px 20px',
                borderRadius: 8,
                marginTop: 12,
                fontSize: 13,
                fontWeight: 600,
                textAlign: 'center',
              }}
            >
              {progressText || 'Aligning sequences and calling variants...'}
            </div>
          )}

          {!isProcessing && !hasData && activeTab !== 'samples' && activeTab !== 'setting' && (
            <div
              style={{
                background: '#FFFFFF',
                border: '1px solid #CBD5E1',
                borderRadius: 8,
                padding: '32px 20px',
                marginTop: 12,
                textAlign: 'center',
                color: '#475569',
              }}
            >
              <div style={{ fontSize: 15, fontWeight: 700, color: '#0F172A', marginBottom: 6 }}>
                No sequence alignment loaded yet
              </div>
              <div style={{ fontSize: 13, marginBottom: 14 }}>
                Select .ab1 trace files via the Setup Wizard or add samples in the Samples tab to begin analysis.
              </div>
              <div style={{ display: 'flex', justifyContent: 'center', gap: 10 }}>
                <button
                  type="button"
                  className="btn-primary"
                  style={{ fontSize: 13, padding: '6px 14px', fontWeight: 600 }}
                  onClick={() => setWizardOpen(true)}
                >
                  Open Setup Wizard
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ fontSize: 13, padding: '6px 14px' }}
                  onClick={() => setActiveTab('samples')}
                >
                  Go to Samples Tab
                </button>
              </div>
            </div>
          )}

          {activeTab === 'chromatogram' && <ChromatogramCanvas />}
          {activeTab === 'sites' && <SitePanelsView />}
          {activeTab === 'heatmap' && <HeatmapView />}
            {activeTab === 'variants' && <VariantsTabView />}
          {activeTab === 'samples' && (
            <SamplesTabView
              onAddLocalFiles={handleAddLocalFiles}
              onAddLocalFolder={handleAddLocalFolder}
              onAddLocalFolderFallback={handleAddLocalFolderFallback}
              onReplaceReferenceFasta={applyFastaFileWithAutoSelect}
              onClearReferenceFasta={handleClearFasta}
              onRemoveSelectedSamples={handleRemoveSelectedSamples}
              onClearAllSamples={handleClearAllSamples}
              onPickDatabaseRoot={handlePickDatabaseRoot}
              onSelectDatabaseDataset={handleSelectDatabaseDataset}
              onSwitchSourceMode={handleSwitchSourceMode}
              onRestoreRecoveredSession={
                recoveredRecordRef.current
                  ? () => executeSessionRecovery(recoveredRecordRef.current!)
                  : undefined
              }
            />
          )}
          {activeTab === 'setting' && (
            <SettingTabView
              onTrimmingChanged={(nextTrim5, nextTrim3) => {
                const curFastaText = useAnalysisStore.getState().fastaText;
                triggerRealign(curFastaText, nextTrim5, nextTrim3, 'Re-aligning with updated trim lengths...');
              }}
            />
          )}
        </div>
            </main>
          </div>
        </>
      )}

      <ViewAllWorkspaceItemsModal
        mode={viewAllModalMode}
        projects={recentProjects}
        bookmarks={recentBookmarks}
        onClose={() => setViewAllModalMode(null)}
        onSelectProject={(id) => {
          void handleOpenRecentProjectById(id);
        }}
        onDeleteProject={(id) => {
          void handleDeleteProjectById(id);
        }}
        onSelectBookmark={(id) => {
          void handleOpenRecentBookmarkById(id);
        }}
        onEditBookmark={(bm) => {
          setEditingBookmark(bm);
          setBookmarkModalOpen(true);
        }}
        onDeleteBookmark={(id) => {
          void handleDeleteBookmarkById(id);
        }}
      />

      <CreateBookmarkModal
        open={bookmarkModalOpen}
        editingBookmark={editingBookmark}
        projectName={projectName}
        chrom={alignment?.chrom || variantResult?.chrom || null}
        pos={center}
        span={span}
        activeTab={activeTab}
        variantSummary={getCurrentVariantSummary()}
        onClose={() => {
          setEditingBookmark(null);
          setBookmarkModalOpen(false);
        }}
        onSaveBookmark={handleSaveBookmark}
      />

      <StartupWizardModal
        open={wizardOpen}
        onClose={() => {
          setWizardOpen(false);
          if (useAnalysisStore.getState().samples.length > 0 || useAnalysisStore.getState().isProcessing) {
            setWorkspaceView('analysis');
          }
        }}
        onApplyFasta={applyFastaFileWithAutoSelect}
        onOpenDatabaseModal={() => {
          setWizardOpen(false);
          setDbModalOpen(true);
        }}
        onClearDbLabel={() => setSourceMode('local', '')}
        projectName={projectName}
        onProjectNameChange={setProjectName}
      />

<ToastContainer />

      <LocalDatabaseModal
        open={dbModalOpen}
        onClose={() => setDbModalOpen(false)}
        onLoadDatasetFiles={async ({ ab1Files, refFile, label }) => {
          setWorkspaceView('analysis');
          setActiveTab('chromatogram');
          setSourceMode('database', label);
          let overrideRef: { text: string; name: string } | null = null;
          if (refFile) {
            overrideRef = { text: await refFile.text(), name: refFile.name };
          } else {
            setRawFastaText(null);
            setFastaCatalog([], null, null);
          }
          await dispatchAb1FilesToStore(ab1Files, overrideRef, { append: false });
        }}
      />
    </div>
  );
};
