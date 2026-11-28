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
import { SettingTabView } from './components/SettingTabView';
import { SamplesTabView } from './components/SamplesTabView';
import { OverviewBar } from './components/OverviewBar';
import { ChromatogramCanvas } from './components/ChromatogramCanvas';
import { SitePanelsView } from './components/SitePanelsView';
import { HeatmapView } from './components/HeatmapView';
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
import { bindDirectoryForNotes } from './utils/noteStorage';
import './styles.css';

export const App: React.FC = () => {
  const [wizardOpen, setWizardOpen] = useState(true);
  const [dbModalOpen, setDbModalOpen] = useState(false);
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
    activeTab,
    center,
    span,
    showAnnot,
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

  // Check IndexedDB on startup (F5 reload recovery)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const saved = await loadSessionFromIndexedDb();
      if (cancelled || !saved || saved.sourceMode === 'none') return;
      if (saved.sourceMode === 'local' && (!saved.samples || saved.samples.length === 0)) {
        void clearSessionFromIndexedDb();
        return;
      }

      recoveredRecordRef.current = saved;
      setWizardOpen(false);
      setActiveTab('samples');
      setSourceMode(saved.sourceMode, saved.activeDatasetLabel);
      setGlobalPloidy(saved.globalPloidy);
      updateAnalysisSettings(saved.settings);
      setViewport(saved.viewRange.center, saved.viewRange.span);

      if (saved.rawFastaText) {
        setRawFastaText(saved.rawFastaText);
        const entries = parseMultiFastaEntries(saved.rawFastaText);
        setFastaCatalog(entries, saved.selectedFastaId, saved.fastaFileName);
      }

      if (saved.dbRootHandle) dbRootHandleRef.current = saved.dbRootHandle;
      if (saved.localDirHandle) localDirHandleRef.current = saved.localDirHandle;

      const restoredMetas: SampleMeta[] = saved.samples.map((sp) => {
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
          missingFile: !sp.fileHandle && saved.sourceMode === 'local',
        };
      });

      if (restoredMetas.length > 0) {
        useAnalysisStore.setState({ samples: restoredMetas });
      }

      // Check handle permissions
      if (saved.sourceMode === 'database' && saved.dbRootHandle) {
        const perm = await checkHandlePermission(saved.dbRootHandle);
        if (perm === 'granted') {
          await executeSessionRecovery(saved);
        } else {
          setRecoveryBanner(
            `Session restored (${saved.activeDatasetLabel || 'Database'}). Click "Restore Folder / File Access" to reload trace waveforms.`
          );
        }
      } else if (saved.sourceMode === 'local') {
        const handleList = saved.samples.map((s) => s.fileHandle).filter(Boolean) as FileSystemFileHandle[];
        if (handleList.length > 0) {
          const perm = await checkHandlePermission(handleList[0]);
          if (perm === 'granted') {
            await executeSessionRecovery(saved);
          } else {
            setRecoveryBanner(
              `Previous session metadata restored (${saved.samples.length} sample(s)). Click "Restore Folder / File Access" to re-authorize local files.`
            );
          }
        } else if (saved.samples.length > 0) {
          setRecoveryBanner(
            `Previous session settings & notes restored (${saved.samples.length} sample(s)). Re-select original .ab1 files to reload trace waveforms.`
          );
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const executeSessionRecovery = async (record: PersistedSessionRecord) => {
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
        alert(`Error: ${msg.message}`);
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
        }

        if (dedup.accepted.length === 0) {
          if (dedup.skippedDuplicateCount > 0) {
            alert(`All ${dedup.skippedDuplicateCount} selected file(s) are already loaded (identical path or SHA-256 content).`);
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
              ctl: baseSamples.length === 0 && dedup.accepted.length > 1,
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
        alert(err?.message || 'Unable to scan database folder.');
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
    setActiveTab('chromatogram');
    setWizardOpen(true);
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
      <AppHeader
        onOpenWizard={() => setWizardOpen(true)}
        onNewSession={handleNewSession}
        onSelectFastaId={handleSelectFastaId}
        onLoadFastaFile={applyFastaFileWithAutoSelect}
        onJumpVariant={jumpVariant}
      />

      <main className="content-area" style={{ width: '100%', maxWidth: '100%' }}>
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

      <StartupWizardModal
        open={wizardOpen}
        onClose={() => setWizardOpen(false)}
        onApplyFasta={applyFastaFileWithAutoSelect}
        onOpenDatabaseModal={() => {
          setWizardOpen(false);
          setDbModalOpen(true);
        }}
        onClearDbLabel={() => setSourceMode('local', '')}
      />

      <LocalDatabaseModal
        open={dbModalOpen}
        onClose={() => setDbModalOpen(false)}
        onLoadDatasetFiles={async ({ ab1Files, refFile, label }) => {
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
