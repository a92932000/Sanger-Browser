import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useAnalysisStore } from '../store/analysisStore';
import { useDisplayStore } from '../store/displayStore';
import {
  collectFilesFromDirectoryHandle,
  dispatchAb1FilesToStore,
} from '../utils/storeBridge';
import {
  deduplicateIncomingFiles,
  IncomingAb1Candidate,
} from '../utils/fileDeduplicator';
import {
  scanAdaptiveDirectoryHandleToDb,
  flattenLocalDbTree,
  saveSavedDbHandle,
  buildDbFromFileList,
} from '../utils/localDbAndVcf';
import { bindDirectoryForNotes } from '../utils/noteStorage';
import { formatDefaultProjectName } from '../utils/projectName';
import { parseMultiFastaEntries } from '../store/analysisStore';
import { FlatDatabaseDataset } from '../types/sanger';

interface StartupWizardModalProps {
  open: boolean;
  onClose: () => void;
  onApplyFasta: (file: File) => Promise<void>;
  onOpenDatabaseModal: () => void;
  onClearDbLabel: () => void;
  projectName?: string;
  onProjectNameChange?: (name: string) => void;
}

interface StagedLocalFile {
  key: string;
  file: File;
  displayName: string;
  relativePath: string;
  contentHash: string;
  ctl: boolean;
  handle?: FileSystemFileHandle;
}

const AB1_EXT_RE = /\.(ab1|abi|scf)$/i;
const FASTA_EXT_RE = /\.(fa|fasta|fna|txt)$/i;

async function traverseDataTransferItems(items: DataTransferItemList): Promise<{
  ab1Candidates: IncomingAb1Candidate[];
  fastaFiles: File[];
}> {
  const ab1Candidates: IncomingAb1Candidate[] = [];
  const fastaFiles: File[] = [];

  const readEntry = async (entry: any, prefixPath: string): Promise<void> => {
    if (!entry) return;
    if (entry.isFile) {
      const file: File = await new Promise((resolve, reject) =>
        entry.file(resolve, reject)
      );
      const relPath = prefixPath ? `${prefixPath}/${file.name}` : file.name;
      if (AB1_EXT_RE.test(file.name)) {
        ab1Candidates.push({ file, relativePath: relPath });
      } else if (FASTA_EXT_RE.test(file.name)) {
        fastaFiles.push(file);
      }
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      const nextPrefix = prefixPath ? `${prefixPath}/${entry.name}` : entry.name;
      let batch: any[] = [];
      do {
        batch = await new Promise((resolve, reject) =>
          reader.readEntries(resolve, reject)
        );
        for (const child of batch) {
          await readEntry(child, nextPrefix);
        }
      } while (batch.length > 0);
    }
  };

  const entries: any[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (typeof (item as any).webkitGetAsEntry === 'function') {
      const entry = (item as any).webkitGetAsEntry();
      if (entry) entries.push(entry);
    } else if (item.kind === 'file') {
      const f = item.getAsFile();
      if (f) {
        if (AB1_EXT_RE.test(f.name)) ab1Candidates.push({ file: f });
        else if (FASTA_EXT_RE.test(f.name)) fastaFiles.push(f);
      }
    }
  }

  for (const ent of entries) {
    await readEntry(ent, '');
  }

  return { ab1Candidates, fastaFiles };
}

export const StartupWizardModal: React.FC<StartupWizardModalProps> = ({
  open,
  onClose,
  onClearDbLabel,
  projectName,
  onProjectNameChange,
}) => {
  const {
    sourceMode: activeSessionSource,
    samples: activeSessionSamples,
    settings,
    fastaName: activeFastaName,
    dbRootName,
    dbDatasets,
    setSourceMode,
    setActiveDatasetId,
    setGlobalPloidy,
    setDatabaseCatalog,
    setRawFastaText,
    setFastaCatalog,
    clearAllSamples,
  } = useAnalysisStore();

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [chosenSource, setChosenSource] = useState<'local' | 'database'>('local');
  const [selectedPloidy, setSelectedPloidy] = useState<number | null>(null);
  const [appendToExisting, setAppendToExisting] = useState<boolean>(false);
  const [wizardProjectName, setWizardProjectName] = useState<string>(() =>
    formatDefaultProjectName()
  );

  // Step 2: Local Files staging state (accumulative + reorder + CTRL)
  const [stagedFiles, setStagedFiles] = useState<StagedLocalFile[]>([]);
  const [stagedDirHandle, setStagedDirHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [dragRowIdx, setDragRowIdx] = useState<number | null>(null);
  const [dragOverRowIdx, setDragOverRowIdx] = useState<number | null>(null);
  const [isDraggingAb1, setIsDraggingAb1] = useState<boolean>(false);

  // Step 3: Multi-FASTA staging state (accumulative)
  const [stagedRefFiles, setStagedRefFiles] = useState<File[]>([]);
  const [isDraggingFasta, setIsDraggingFasta] = useState<boolean>(false);

  // Step 2: Database lazy-loaded state
  const [dbSearch, setDbSearch] = useState<string>('');
  const [selectedDsId, setSelectedDsId] = useState<string>('');
  const [dbStagedFiles, setDbStagedFiles] = useState<{ name: string; file: File; ctl: boolean }[]>([]);

  const [busyMsg, setBusyMsg] = useState<string>('');
  const [errMsg, setErrMsg] = useState<string>('');

  const ab1InputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const dbFallbackInputRef = useRef<HTMLInputElement | null>(null);
  const refInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    const ds = dbDatasets.find((d) => d.id === selectedDsId);
    if (!ds) {
      setDbStagedFiles([]);
      return;
    }
    ds.getAb1Files()
      .then((files) => {
        if (!cancelled) {
          setDbStagedFiles(files.map((f) => ({ name: f.name, file: f, ctl: false })));
        }
      })
      .catch(() => {
        if (!cancelled) setDbStagedFiles([]);
      });
    return () => {
      cancelled = true;
    };
  }, [dbDatasets, selectedDsId]);

  const filteredDatasets = useMemo(() => {
    const q = dbSearch.trim().toLowerCase();
    if (!q) return dbDatasets;
    return dbDatasets.filter(
      (d) =>
        d.datasetName.toLowerCase().includes(q) ||
        d.regionName.toLowerCase().includes(q) ||
        d.speciesName.toLowerCase().includes(q) ||
        (d.refFileName && d.refFileName.toLowerCase().includes(q))
    );
  }, [dbDatasets, dbSearch]);

  const selectedDataset: FlatDatabaseDataset | null = useMemo(
    () => dbDatasets.find((d) => d.id === selectedDsId) || filteredDatasets[0] || null,
    [dbDatasets, filteredDatasets, selectedDsId]
  );

  // 每次開啟精靈時，Default Sample Ploidy 強制重設為未選取 (null)
  useEffect(() => {
    if (!open) return;
    setSelectedPloidy(null);
    setStep(1);
    setErrMsg('');
    setBusyMsg('');
    if (activeSessionSamples.length === 0) {
      setChosenSource('local');
      setAppendToExisting(false);
      setWizardProjectName(formatDefaultProjectName());
      setStagedFiles([]);
      setStagedRefFiles([]);
      setStagedDirHandle(null);
      setDbSearch('');
      setSelectedDsId('');
    } else {
      const existing = (projectName || '').trim();
      setWizardProjectName(
        existing && existing !== 'Untitled Project'
          ? existing
          : formatDefaultProjectName()
      );
    }
  }, [open, activeSessionSamples.length, projectName]);

  if (!open) return null;

  const hasExistingSession = activeSessionSamples.length > 0;
  const resolvedProjectName = wizardProjectName.trim() || formatDefaultProjectName();

  // Accumulative file staging with 3-tier SHA-256 deduplication
  const stageCandidates = async (candidates: IncomingAb1Candidate[]) => {
    setErrMsg('');
    const virtualExistingMetas = stagedFiles.map((sf) => ({
      id: sf.key,
      file: sf.file.name,
      name: sf.displayName,
      use: true,
      sel: false,
      ctl: sf.ctl,
      ploidy: selectedPloidy || 2,
      ploidyEst: null,
      relativePath: sf.relativePath,
      contentHash: sf.contentHash,
    }));
    const virtualSizes: Record<string, number> = {};
    stagedFiles.forEach((sf) => {
      virtualSizes[sf.key] = sf.file.size;
    });

    const dedup = await deduplicateIncomingFiles(
      candidates,
      virtualExistingMetas,
      virtualSizes
    );

    if (dedup.accepted.length > 0) {
      setStagedFiles((prev) => {
        const hasAnyCtl = prev.some((p) => p.ctl);
        const totalAfter = prev.length + dedup.accepted.length;
        const additions: StagedLocalFile[] = dedup.accepted.map((item, idx) => ({
          key: `stg_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
          file: item.file,
          displayName: item.displayName,
          relativePath: item.relativePath,
          contentHash: item.contentHash,
          ctl: !hasAnyCtl && prev.length === 0 && idx === 0 && totalAfter > 1,
          handle: item.handle,
        }));
        return [...prev, ...additions];
      });
    }
    if (dedup.skippedDuplicateCount > 0) {
      setErrMsg(`Skipped ${dedup.skippedDuplicateCount} duplicate file(s) (identical path or SHA-256 content).`);
    }
  };

  const stageFastaFiles = (files: File[]) => {
    const valid = files.filter((f) => FASTA_EXT_RE.test(f.name));
    if (valid.length === 0) {
      setErrMsg('No .fa / .fasta / .fna files selected.');
      return;
    }
    setErrMsg('');
    setStagedRefFiles((prev) => {
      const existingSig = new Set(prev.map((f) => `${f.name}_${f.size}`));
      const unique = valid.filter((f) => !existingSig.has(`${f.name}_${f.size}`));
      return [...prev, ...unique];
    });
  };

  const handleAddAb1Files = async (fileList: FileList) => {
    const ab1s = Array.from(fileList).filter((f) => AB1_EXT_RE.test(f.name));
    if (ab1s.length === 0) {
      setErrMsg('No .ab1 / .abi / .scf files selected.');
      return;
    }
    await stageCandidates(ab1s.map((file) => ({ file })));
  };

  const handleAddFolder = async () => {
    setErrMsg('');
    if (typeof (window as any).showDirectoryPicker === 'function') {
      try {
        setBusyMsg('Scanning folder...');
        const dirHandle: FileSystemDirectoryHandle = await (window as any).showDirectoryPicker({
          mode: 'read',
        });
        setStagedDirHandle(dirHandle);
        const { candidates, preferredRef } = await collectFilesFromDirectoryHandle(dirHandle);
        if (candidates.length === 0) {
          setErrMsg('No .ab1 / .abi / .scf files found in selected folder.');
          setBusyMsg('');
          return;
        }
        await stageCandidates(candidates);
        if (preferredRef) {
          stageFastaFiles([preferredRef]);
        }
      } catch (e: any) {
        if (e?.name === 'AbortError') return;
        if (e?.name === 'SecurityError') {
          folderInputRef.current?.click();
          return;
        }
        setErrMsg(e?.message || 'Unable to scan folder.');
      } finally {
        setBusyMsg('');
      }
    } else {
      folderInputRef.current?.click();
    }
  };

  const handleFallbackFolderInput = async (fileList: FileList) => {
    const all = Array.from(fileList);
    const ab1s = all.filter((f) => AB1_EXT_RE.test(f.name));
    const fastas = all.filter((f) => FASTA_EXT_RE.test(f.name));
    if (ab1s.length === 0) {
      setErrMsg('No .ab1 / .abi / .scf files found in selected folder.');
      return;
    }
    await stageCandidates(ab1s.map((file) => ({ file })));
    if (fastas.length > 0) {
      stageFastaFiles(fastas);
    }
  };

  const handleDropStep2 = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingAb1(false);
    setErrMsg('');
    if (e.dataTransfer?.items && e.dataTransfer.items.length > 0) {
      setBusyMsg('Scanning dropped items...');
      try {
        const { ab1Candidates, fastaFiles } = await traverseDataTransferItems(e.dataTransfer.items);
        if (ab1Candidates.length === 0 && fastaFiles.length === 0) {
          setErrMsg('No .ab1 / .abi / .scf files detected in dropped items.');
        } else {
          if (ab1Candidates.length > 0) await stageCandidates(ab1Candidates);
          if (fastaFiles.length > 0) stageFastaFiles(fastaFiles);
        }
      } catch (err: any) {
        setErrMsg(err?.message || 'Failed to read dropped files.');
      } finally {
        setBusyMsg('');
      }
    } else if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
      await handleAddAb1Files(e.dataTransfer.files);
    }
  };

  const handleDropStep3 = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingFasta(false);
    if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
      stageFastaFiles(Array.from(e.dataTransfer.files));
    }
  };

  const handleReorderStaged = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0) return;
    setStagedFiles((prev) => {
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return next;
    });
  };

  const handlePickDatabaseFolder = async () => {
    setErrMsg('');
    if (typeof (window as any).showDirectoryPicker === 'function') {
      try {
        setBusyMsg('Scanning database directory (lazy index)...');
        const handle: FileSystemDirectoryHandle = await (window as any).showDirectoryPicker({
          mode: 'read',
        });
        await saveSavedDbHandle(handle);
        await bindDirectoryForNotes(handle);
        const tree = await scanAdaptiveDirectoryHandleToDb(handle);
        const flat = flattenLocalDbTree(tree);
        setDatabaseCatalog(tree.rootName, flat, flat[0]?.id || null);
        if (flat.length > 0) {
          setSelectedDsId(flat[0].id);
        } else {
          setErrMsg('No valid datasets (.ab1 folders) detected in the selected database directory.');
        }
      } catch (e: any) {
        if (e?.name === 'AbortError') return;
        if (e?.name === 'SecurityError') {
          dbFallbackInputRef.current?.click();
          return;
        }
        setErrMsg(e?.message || 'Unable to scan database folder.');
      } finally {
        setBusyMsg('');
      }
    } else {
      dbFallbackInputRef.current?.click();
    }
  };

  const handleFallbackDatabaseFolder = (fileList: FileList) => {
    const tree = buildDbFromFileList(fileList);
    const flat = flattenLocalDbTree(tree);
    setDatabaseCatalog(tree.rootName, flat, flat[0]?.id || null);
    if (flat.length > 0) {
      setSelectedDsId(flat[0].id);
      setErrMsg('');
    } else {
      setErrMsg('No valid datasets detected in the selected folder.');
    }
  };

  const buildMergedOverrideRef = async (): Promise<{ text: string; name: string } | null> => {
    if (stagedRefFiles.length === 0) return null;
    const texts = await Promise.all(stagedRefFiles.map((f) => f.text()));
    const combinedText = texts.map((t) => t.trim()).filter(Boolean).join('\n');
    const combinedName =
      stagedRefFiles.length === 1
        ? stagedRefFiles[0].name
        : `${stagedRefFiles[0].name} (+${stagedRefFiles.length - 1} more)`;
    return { text: combinedText, name: combinedName };
  };

  const handleStartAnalysis = async () => {
    setErrMsg('');
    if (selectedPloidy === null) {
      setErrMsg('Please select Default Sample Ploidy in Step 1 first.');
      setStep(1);
      return;
    }
    const finalProjectName = wizardProjectName.trim() || formatDefaultProjectName();
    try {
      useAnalysisStore.getState().setRecoveryBanner(null);
      setGlobalPloidy(selectedPloidy);

      if (chosenSource === 'local') {
        if (stagedFiles.length === 0) {
          setErrMsg('Please add at least one .ab1 file before starting analysis.');
          return;
        }
        setBusyMsg(`Starting analysis on ${stagedFiles.length} sample(s)...`);
        const shouldAppend = hasExistingSession && activeSessionSource === 'local' && appendToExisting;
        if (!shouldAppend) {
          onClearDbLabel();
          clearAllSamples();
          setSourceMode('local', '');
        }
        onProjectNameChange?.(finalProjectName);

        const overrideRef = await buildMergedOverrideRef();
        if (overrideRef) {
          setRawFastaText(overrideRef.text);
          const entries = parseMultiFastaEntries(overrideRef.text);
          const firstId = entries.length > 0 ? entries[0].id : null;
          setFastaCatalog(entries, firstId, overrideRef.name);
        } else if (!shouldAppend) {
          setRawFastaText(null);
          setFastaCatalog([], null, null);
        }

        const files = stagedFiles.map((s) => s.file);
        const ctlFlags = stagedFiles.map((s) => s.ctl);
        const candidates: IncomingAb1Candidate[] = stagedFiles.map((s) => ({
          file: s.file,
          relativePath: s.relativePath,
          handle: s.handle,
        }));

        await dispatchAb1FilesToStore(files, overrideRef, {
          append: shouldAppend,
          candidates,
          dirHandle: stagedDirHandle,
          ctlFlags,
        });
        setStagedFiles([]);
        setStagedRefFiles([]);
        useDisplayStore.getState().setActiveTab('chromatogram');
        onClose();
      } else {
        if (!selectedDataset) {
          setErrMsg('Please select a dataset from the database before starting analysis.');
          return;
        }
        setBusyMsg(`Loading dataset ${selectedDataset.datasetName}...`);
        clearAllSamples();
        setRawFastaText(null);
        setFastaCatalog([], null, null);
        const label = `${selectedDataset.regionName} / ${selectedDataset.datasetName}`;
        setSourceMode('database', label);
        setActiveDatasetId(selectedDataset.id, label);
        onProjectNameChange?.(finalProjectName);

        const ab1Files = dbStagedFiles.map((s) => s.file);
        const ctlFlags = dbStagedFiles.map((s) => s.ctl);

        let overrideRef = await buildMergedOverrideRef();
        if (!overrideRef) {
          const dsRefFiles = selectedDataset.getRefFiles
            ? await selectedDataset.getRefFiles()
            : await selectedDataset.getRefFile().then((f) => (f ? [f] : []));
          if (dsRefFiles.length > 0) {
            const parts: string[] = [];
            for (const f of dsRefFiles) {
              const txt = (await f.text()).trim();
              if (txt) parts.push(txt.startsWith('>') ? txt : `>${f.name}\n${txt}`);
            }
            if (parts.length > 0) {
              overrideRef = {
                text: parts.join('\n'),
                name: dsRefFiles.length === 1 ? dsRefFiles[0].name : `${dsRefFiles[0].name} (+${dsRefFiles.length - 1})`,
              };
            }
          }
        }

        await dispatchAb1FilesToStore(ab1Files, overrideRef, { append: false, ctlFlags });
        setStagedRefFiles([]);
        useDisplayStore.getState().setActiveTab('chromatogram');
        onClose();
      }
    } catch (e: any) {
      setErrMsg(e?.message || 'Failed to start analysis.');
    } finally {
      setBusyMsg('');
    }
  };

  const stagedCtlCount = stagedFiles.filter((s) => s.ctl).length;
  const localNeedsCtl = stagedFiles.length >= 2 && stagedCtlCount === 0;
  const dbCtlCount = dbStagedFiles.filter((s) => s.ctl).length;
  const dbNeedsCtl = dbStagedFiles.length >= 2 && dbCtlCount === 0;

  const canProceedStep1 = selectedPloidy !== null;
  const canProceedStep2 =
    chosenSource === 'local'
      ? stagedFiles.length > 0 && !localNeedsCtl
      : selectedDataset !== null && dbStagedFiles.length > 0 && !dbNeedsCtl;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15, 23, 42, 0.55)',
        zIndex: 2050,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
    >
      <div
        style={{
          width: 'min(740px, 96vw)',
          maxHeight: '90vh',
          background: '#FFFFFF',
          borderRadius: 10,
          boxShadow: '0 24px 50px rgba(15, 23, 42, 0.28)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '14px 18px',
            background: '#F8FAFC',
            borderBottom: '1px solid #E2E8F0',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <div>
            <div style={{ fontWeight: 700, fontSize: 16, color: '#0F172A' }}>
              Sanger Browser Setup Wizard
            </div>
            <div style={{ fontSize: 12, color: '#64748B', marginTop: 2 }}>
              Step {step} of 4 &bull; Local browser processing (no data uploaded)
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            title="Close wizard without clearing active session"
            style={{
              border: 'none',
              background: 'transparent',
              fontSize: 18,
              cursor: 'pointer',
              color: '#64748B',
            }}
          >
            ✕
          </button>
        </div>

        {/* 4-Step Navigation Bar */}
        <div
          style={{
            display: 'flex',
            borderBottom: '1px solid #E2E8F0',
            background: '#FFFFFF',
            fontSize: 12,
          }}
        >
          {[
            { num: 1, label: '1. Source Selection' },
            { num: 2, label: '2. Ab1 files' },
            { num: 3, label: '3. Reference FASTA' },
            { num: 4, label: '4. Confirmation' },
          ].map((s) => {
            const reachable =
              s.num === 1 ||
              (s.num === 2 && canProceedStep1) ||
              ((s.num === 3 || s.num === 4) && canProceedStep1 && canProceedStep2);
            return (
              <div
                key={s.num}
                onClick={() => {
                  if (reachable) setStep(s.num as 1 | 2 | 3 | 4);
                }}
                style={{
                  flex: 1,
                  padding: '9px 10px',
                  cursor: reachable ? 'pointer' : 'not-allowed',
                  fontWeight: step === s.num ? 700 : 500,
                  color: step === s.num ? '#1D4ED8' : reachable ? '#475569' : '#94A3B8',
                  borderBottom: step === s.num ? '2px solid #2563EB' : '2px solid transparent',
                  textAlign: 'center',
                }}
              >
                {s.label}
              </div>
            );
          })}
        </div>

        {/* Body */}
        <div style={{ padding: 20, overflowY: 'auto', flex: 1 }}>
          {hasExistingSession && (
            <div
              style={{
                background: '#F0F9FF',
                border: '1px solid #BAE6FD',
                color: '#0369A1',
                padding: '8px 12px',
                borderRadius: 6,
                fontSize: 12,
                marginBottom: 12,
              }}
            >
              Active session detected ({activeSessionSamples.length} sample(s) loaded). Closing this wizard preserves your current workspace; use <strong>New Session</strong> in the header to reset everything.
            </div>
          )}

          {errMsg && (
            <div
              style={{
                background: '#FEF2F2',
                border: '1px solid #FCA5A5',
                color: '#B91C1C',
                padding: '8px 12px',
                borderRadius: 6,
                fontSize: 12,
                marginBottom: 12,
              }}
            >
              {errMsg}
            </div>
          )}

          {busyMsg && (
            <div
              style={{
                background: '#EFF6FF',
                border: '1px solid #93C5FD',
                color: '#1D4ED8',
                padding: '8px 12px',
                borderRadius: 6,
                fontSize: 12,
                marginBottom: 12,
              }}
            >
              {busyMsg}
            </div>
          )}

          {/* STEP 1: SOURCE SELECTION & MANDATORY PLOIDY */}
          {step === 1 && (
            <div>
              <div
                style={{
                  background: '#F8FAFC',
                  border: '1px solid #CBD5E1',
                  borderRadius: 8,
                  padding: 12,
                  marginBottom: 14,
                }}
              >
                <label
                  htmlFor="wizard-project-name"
                  style={{
                    display: 'block',
                    fontSize: 12,
                    fontWeight: 700,
                    color: '#0F172A',
                    marginBottom: 6,
                  }}
                >
                  Project Name
                </label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    id="wizard-project-name"
                    type="text"
                    value={wizardProjectName}
                    onChange={(e) => setWizardProjectName(e.target.value)}
                    placeholder={formatDefaultProjectName()}
                    style={{
                      flex: 1,
                      padding: '6px 10px',
                      borderRadius: 5,
                      border: '1px solid #94A3B8',
                      fontSize: 13,
                      background: '#FFFFFF',
                      color: '#0F172A',
                    }}
                  />
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ fontSize: 11, padding: '4px 10px', whiteSpace: 'nowrap' }}
                    title="Reset to current system date & time"
                    onClick={() => setWizardProjectName(formatDefaultProjectName())}
                  >
                    Use Current Time
                  </button>
                </div>
              </div>

              <div style={{ fontSize: 13, fontWeight: 700, color: '#0F172A', marginBottom: 8 }}>
                Choose your sequencing data source:
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 14 }}>
                <div
                  onClick={() => setChosenSource('local')}
                  style={{
                    padding: 14,
                    borderRadius: 8,
                    border: chosenSource === 'local' ? '2px solid #2563EB' : '1px solid #CBD5E1',
                    background: chosenSource === 'local' ? '#EFF6FF' : '#FFFFFF',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: 14, color: '#0F172A' }}>
                    Local Files
                  </div>
                  <div style={{ fontSize: 12, color: '#475569', marginTop: 4, lineHeight: 1.45 }}>
                    Drag &amp; drop or select <code>.ab1</code> traces/folders accumulatively, set CTRL samples, and attach Reference FASTA(s).
                  </div>
                </div>

                <div
                  onClick={() => setChosenSource('database')}
                  style={{
                    padding: 14,
                    borderRadius: 8,
                    border: chosenSource === 'database' ? '2px solid #2563EB' : '1px solid #CBD5E1',
                    background: chosenSource === 'database' ? '#EFF6FF' : '#FFFFFF',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: 14, color: '#0F172A' }}>
                    Database
                  </div>
                  <div style={{ fontSize: 12, color: '#475569', marginTop: 4, lineHeight: 1.45 }}>
                    Browse a structured local database directory by Dataset, automatically loading its Reference FASTA and notes.
                  </div>
                </div>
              </div>

              {/* Default Sample Ploidy (Mandatory Selection) */}
              <div
                style={{
                  background: selectedPloidy === null ? '#FFFBEB' : '#F8FAFC',
                  border: selectedPloidy === null ? '1px solid #F59E0B' : '1px solid #E2E8F0',
                  borderRadius: 8,
                  padding: 12,
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 700, color: '#0F172A', marginBottom: 6 }}>
                  Default Sample Ploidy <span style={{ color: '#DC2626' }}>*</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <select
                    value={selectedPloidy === null ? '' : String(selectedPloidy)}
                    onChange={(e) => {
                      const v = e.target.value;
                      setSelectedPloidy(v === '' ? null : Number(v));
                    }}
                    style={{
                      padding: '6px 10px',
                      borderRadius: 5,
                      border: selectedPloidy === null ? '1.5px solid #D97706' : '1px solid #CBD5E1',
                      fontSize: 13,
                      fontWeight: 600,
                      background: '#FFFFFF',
                    }}
                  >
                    <option value="" disabled>
                      -- Select Ploidy (Required) --
                    </option>
                    <option value="1">1x (Haploid)</option>
                    <option value="2">2x (Diploid)</option>
                    <option value="3">3x (Triploid)</option>
                    <option value="4">4x (Tetraploid)</option>
                    <option value="6">6x (Hexaploid)</option>
                    <option value="8">8x (Octoploid)</option>
                  </select>
                  <span style={{ fontSize: 11, color: selectedPloidy === null ? '#B45309' : '#64748B' }}>
                    {selectedPloidy === null
                      ? 'Please select expected sample ploidy before continuing.'
                      : 'Can also be customized per sample in the Samples tab.'}
                  </span>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 18 }}>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={!canProceedStep1}
                  onClick={() => setStep(2)}
                >
                  Next: Ab1 files &rarr;
                </button>
              </div>
            </div>
          )}

          {/* STEP 2: AB1 FILES (LOCAL OR DATABASE) */}
          {step === 2 && chosenSource === 'local' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingAb1(true);
                }}
                onDragLeave={() => setIsDraggingAb1(false)}
                onDrop={(e) => void handleDropStep2(e)}
                style={{
                  background: isDraggingAb1 ? '#EFF6FF' : '#FFFFFF',
                  border: isDraggingAb1 ? '2px dashed #2563EB' : '1px solid #CBD5E1',
                  borderRadius: 8,
                  padding: 12,
                  transition: 'all 0.15s ease',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="btn-primary"
                      style={{ fontSize: 12, padding: '5px 12px', fontWeight: 600 }}
                      onClick={() => ab1InputRef.current?.click()}
                    >
                      + Add AB1 Files
                    </button>
                    <input
                      ref={ab1InputRef}
                      type="file"
                      multiple
                      accept=".ab1,.abi,.scf"
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        if (e.target.files && e.target.files.length > 0) {
                          void handleAddAb1Files(e.target.files);
                        }
                        e.target.value = '';
                      }}
                    />

                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ fontSize: 12, padding: '5px 12px' }}
                      onClick={() => void handleAddFolder()}
                    >
                      + Add Folder
                    </button>
                    <input
                      ref={folderInputRef}
                      type="file"
                      multiple
                      // @ts-ignore
                      webkitdirectory=""
                      directory=""
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        if (e.target.files && e.target.files.length > 0) {
                          void handleFallbackFolderInput(e.target.files);
                        }
                        e.target.value = '';
                      }}
                    />
                  </div>

                  <div style={{ fontSize: 12, fontWeight: 600, color: '#0F172A' }}>
                    Staged files: {stagedFiles.length}
                    {stagedFiles.length > 0 && ` (CTRL: ${stagedCtlCount})`}
                  </div>
                </div>

                <div style={{ fontSize: 11, color: '#64748B', marginBottom: 8 }}>
                  Tip: Drag &amp; drop <code>.ab1</code> / <code>.abi</code> / <code>.scf</code> files or folders directly here. Drag rows below to reorder samples.
                </div>

                {hasExistingSession && activeSessionSource === 'local' && (
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#334155', marginBottom: 8 }}>
                    <input
                      type="checkbox"
                      checked={appendToExisting}
                      onChange={(e) => setAppendToExisting(e.target.checked)}
                    />
                    <span>Append to currently loaded {activeSessionSamples.length} sample(s) instead of replacing</span>
                  </label>
                )}

                {/* Staged File List with Drag Reorder & CTRL Checkbox */}
                <div
                  style={{
                    maxHeight: 220,
                    overflowY: 'auto',
                    border: '1px solid #E2E8F0',
                    borderRadius: 6,
                    background: '#F8FAFC',
                  }}
                >
                  {stagedFiles.length === 0 ? (
                    <div style={{ padding: 24, textAlign: 'center', color: '#64748B', fontSize: 12 }}>
                      Drag &amp; drop <code>.ab1</code> files or folders here, or click <strong>+ Add AB1 Files</strong> / <strong>+ Add Folder</strong>.
                    </div>
                  ) : (
                    stagedFiles.map((sf, idx) => (
                      <div
                        key={sf.key}
                        draggable
                        onDragStart={() => setDragRowIdx(idx)}
                        onDragOver={(e) => {
                          e.preventDefault();
                          setDragOverRowIdx(idx);
                        }}
                        onDragLeave={() => setDragOverRowIdx(null)}
                        onDrop={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          if (dragRowIdx !== null && dragRowIdx !== idx) {
                            handleReorderStaged(dragRowIdx, idx);
                          }
                          setDragRowIdx(null);
                          setDragOverRowIdx(null);
                        }}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          padding: '6px 10px',
                          borderBottom: '1px solid #E2E8F0',
                          borderTop:
                            dragOverRowIdx === idx && dragRowIdx !== idx
                              ? '2px solid #2563EB'
                              : undefined,
                          background: sf.ctl ? '#F0F9FF' : '#FFFFFF',
                          fontSize: 12,
                          gap: 8,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, overflow: 'hidden', flex: 1 }}>
                          <span
                            title="Drag row to reorder"
                            style={{ cursor: 'grab', color: '#94A3B8', userSelect: 'none', fontWeight: 700 }}
                          >
                            ⠿
                          </span>
                          <span style={{ color: '#94A3B8', minWidth: 18 }}>{idx + 1}.</span>
                          <label
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4,
                              cursor: 'pointer',
                              padding: '1px 6px',
                              borderRadius: 4,
                              background: sf.ctl ? '#DBEAFE' : '#F1F5F9',
                              color: sf.ctl ? '#1D4ED8' : '#475569',
                              fontWeight: 600,
                              fontSize: 11,
                            }}
                            title="Mark as Control (CTRL) reference sample"
                          >
                            <input
                              type="checkbox"
                              checked={sf.ctl}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setStagedFiles((prev) =>
                                  prev.map((item) =>
                                    item.key === sf.key ? { ...item, ctl: checked } : item
                                  )
                                );
                              }}
                            />
                            CTRL
                          </label>
                          <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            <strong>{sf.displayName}</strong>{' '}
                            <span style={{ color: '#64748B', fontSize: 11 }}>({sf.file.name})</span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setStagedFiles((prev) => prev.filter((item) => item.key !== sf.key))
                          }
                          style={{
                            border: 'none',
                            background: 'transparent',
                            color: '#DC2626',
                            cursor: 'pointer',
                            fontSize: 12,
                            fontWeight: 600,
                            padding: '2px 6px',
                          }}
                          title="Remove from staged list"
                        >
                          Remove
                        </button>
                      </div>
                    ))
                  )}
                </div>

                {localNeedsCtl && (
                  <div
                    style={{
                      marginTop: 8,
                      padding: '6px 10px',
                      background: '#FFFBEB',
                      border: '1px solid #F59E0B',
                      borderRadius: 5,
                      color: '#B45309',
                      fontSize: 12,
                      fontWeight: 500,
                    }}
                  >
                    When 2 or more samples are staged, please check at least one <strong>CTRL</strong> sample before proceeding.
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8 }}>
                <button type="button" className="btn-secondary" onClick={() => setStep(1)}>
                  &larr; Back
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={!canProceedStep2}
                  onClick={() => setStep(3)}
                >
                  Next: Reference FASTA &rarr;
                </button>
              </div>
            </div>
          )}

          {step === 2 && chosenSource === 'database' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn-primary"
                  style={{ fontSize: 12, padding: '6px 12px', fontWeight: 600 }}
                  onClick={() => void handlePickDatabaseFolder()}
                >
                  {dbRootName ? `Database Root: ${dbRootName} (Change)` : 'Select Database Root Folder'}
                </button>
                <input
                  ref={dbFallbackInputRef}
                  type="file"
                  multiple
                  // @ts-ignore
                  webkitdirectory=""
                  directory=""
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    if (e.target.files && e.target.files.length > 0) {
                      handleFallbackDatabaseFolder(e.target.files);
                    }
                    e.target.value = '';
                  }}
                />

                <input
                  type="text"
                  placeholder="Filter datasets..."
                  value={dbSearch}
                  onChange={(e) => setDbSearch(e.target.value)}
                  style={{ padding: '5px 8px', fontSize: 12, borderRadius: 5, border: '1px solid #CBD5E1', width: 220 }}
                />
              </div>

              <div
                style={{
                  maxHeight: 220,
                  overflowY: 'auto',
                  border: '1px solid #CBD5E1',
                  borderRadius: 6,
                  background: '#F8FAFC',
                }}
              >
                {filteredDatasets.length === 0 ? (
                  <div style={{ padding: 20, textAlign: 'center', color: '#64748B', fontSize: 12 }}>
                    Select a database root folder to index available datasets.
                  </div>
                ) : (
                  filteredDatasets.map((ds) => {
                    const active = selectedDataset?.id === ds.id;
                    return (
                      <div
                        key={ds.id}
                        onClick={() => setSelectedDsId(ds.id)}
                        style={{
                          padding: '8px 12px',
                          borderBottom: '1px solid #E2E8F0',
                          background: active ? '#EFF6FF' : '#FFFFFF',
                          cursor: 'pointer',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 700, fontSize: 13, color: '#0F172A' }}>
                            {ds.datasetName}
                          </div>
                          <div style={{ fontSize: 11, color: '#64748B' }}>
                            Region: {ds.regionName} &bull; Ref: {ds.refFileName || 'Auto Consensus'}
                          </div>
                        </div>
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 600,
                            padding: '2px 8px',
                            borderRadius: 10,
                            background: '#E2E8F0',
                            color: '#334155',
                          }}
                        >
                          {ds.ab1Count} .ab1
                        </span>
                      </div>
                    );
                  })
                )}
              </div>

              {selectedDataset && dbStagedFiles.length > 0 && (
                <div
                  style={{
                    border: '1px solid #CBD5E1',
                    borderRadius: 6,
                    padding: '8px 10px',
                    background: '#FFFFFF',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginBottom: 6,
                      fontSize: 12,
                    }}
                  >
                    <strong style={{ color: '#0F172A' }}>
                      Select CTRL sample(s) ({dbStagedFiles.length} files, CTRL: {dbCtlCount})
                    </strong>
                    {dbNeedsCtl && (
                      <span style={{ color: '#DC2626', fontWeight: 600 }}>
                        Please select at least one CTRL sample
                      </span>
                    )}
                  </div>
                  <div style={{ maxHeight: 130, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {dbStagedFiles.map((sf, idx) => (
                      <label
                        key={sf.name + idx}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          padding: '4px 8px',
                          borderRadius: 4,
                          background: sf.ctl ? '#EFF6FF' : '#F8FAFC',
                          fontSize: 12,
                          cursor: 'pointer',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={sf.ctl}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setDbStagedFiles((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, ctl: checked } : item))
                            );
                          }}
                        />
                        <span style={{ fontWeight: sf.ctl ? 600 : 400, color: '#0F172A' }}>
                          {sf.name}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8 }}>
                <button type="button" className="btn-secondary" onClick={() => setStep(1)}>
                  &larr; Back
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={!canProceedStep2}
                  onClick={() => setStep(3)}
                >
                  Next: Reference FASTA &rarr;
                </button>
              </div>
            </div>
          )}

          {/* STEP 3: REFERENCE FASTA (MULTI-FASTA + DRAG & DROP) */}
          {step === 3 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: '#0F172A' }}>
                Reference FASTA Sequence (Optional)
              </div>
              <div style={{ fontSize: 12, color: '#475569', lineHeight: 1.45 }}>
                {chosenSource === 'database'
                  ? `Database dataset "${selectedDataset?.datasetName}" includes: ${selectedDataset?.refFileName || 'Auto Consensus'}. You may optionally attach additional FASTA file(s) below to override or add references.`
                  : 'Attach one or more .fa / .fasta / .fna files to define exact reference coordinates, or leave empty to build an automatic consensus reference.'}
              </div>

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingFasta(true);
                }}
                onDragLeave={() => setIsDraggingFasta(false)}
                onDrop={handleDropStep3}
                style={{
                  background: isDraggingFasta ? '#EFF6FF' : '#F8FAFC',
                  border: isDraggingFasta ? '2px dashed #2563EB' : '1px dashed #94A3B8',
                  borderRadius: 8,
                  padding: 16,
                  textAlign: 'center',
                }}
              >
                <div style={{ fontSize: 12, color: '#334155', marginBottom: 10 }}>
                  Drag &amp; drop one or multiple <code>.fa</code> / <code>.fasta</code> / <code>.fna</code> files here
                </div>
                <div style={{ display: 'flex', justifyContent: 'center', gap: 8 }}>
                  <button
                    type="button"
                    className="btn-primary"
                    style={{ fontSize: 12, padding: '5px 14px' }}
                    onClick={() => refInputRef.current?.click()}
                  >
                    + Add Reference FASTA
                  </button>
                  {stagedRefFiles.length > 0 && (
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ fontSize: 12, padding: '5px 10px' }}
                      onClick={() => setStagedRefFiles([])}
                    >
                      Clear All
                    </button>
                  )}
                </div>
                <input
                  ref={refInputRef}
                  type="file"
                  multiple
                  accept=".fa,.fasta,.fna,.txt"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    if (e.target.files && e.target.files.length > 0) {
                      stageFastaFiles(Array.from(e.target.files));
                    }
                    e.target.value = '';
                  }}
                />
              </div>

              {stagedRefFiles.length > 0 && (
                <div
                  style={{
                    border: '1px solid #E2E8F0',
                    borderRadius: 6,
                    background: '#FFFFFF',
                    maxHeight: 150,
                    overflowY: 'auto',
                  }}
                >
                  {stagedRefFiles.map((rf, idx) => (
                    <div
                      key={`${rf.name}_${idx}`}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '6px 10px',
                        borderBottom: '1px solid #F1F5F9',
                        fontSize: 12,
                      }}
                    >
                      <span style={{ color: '#065F46', fontWeight: 600 }}>
                        {idx + 1}. {rf.name} ({(rf.size / 1024).toFixed(1)} KB)
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setStagedRefFiles((prev) => prev.filter((_, i) => i !== idx))
                        }
                        style={{
                          border: 'none',
                          background: 'transparent',
                          color: '#DC2626',
                          cursor: 'pointer',
                          fontSize: 12,
                          fontWeight: 600,
                        }}
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8 }}>
                <button type="button" className="btn-secondary" onClick={() => setStep(2)}>
                  &larr; Back
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => setStep(4)}
                >
                  Next: Confirmation &rarr;
                </button>
              </div>
            </div>
          )}

          {/* STEP 4: CONFIRMATION */}
          {step === 4 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ fontSize: 14, fontWeight: 700, color: '#0F172A' }}>
                Confirm Analysis Setup
              </div>

              <div
                style={{
                  background: '#F8FAFC',
                  border: '1px solid #CBD5E1',
                  borderRadius: 8,
                  padding: 14,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                  fontSize: 13,
                }}
              >
                <div>
                  <strong>Project Name:</strong> {resolvedProjectName}
                </div>
                <div>
                  <strong>Data Source:</strong>{' '}
                  {chosenSource === 'local'
                    ? appendToExisting
                      ? 'Local Files (Append to existing session)'
                      : 'Local Files (New batch)'
                    : `Database (${selectedDataset?.regionName} / ${selectedDataset?.datasetName})`}
                </div>
                <div>
                  <strong>Default Sample Ploidy:</strong> {selectedPloidy}x
                </div>
                <div>
                  <strong>Reference Sequence:</strong>{' '}
                  {stagedRefFiles.length > 0
                    ? stagedRefFiles.map((f) => f.name).join(', ')
                    : chosenSource === 'local'
                    ? appendToExisting && activeFastaName
                      ? activeFastaName
                      : 'Auto Consensus'
                    : selectedDataset?.refFileName || 'Auto Consensus'}
                </div>
                <div>
                  <strong>Samples to Load:</strong>{' '}
                  {chosenSource === 'local'
                    ? `${stagedFiles.length} .ab1 trace file(s) (CTRL: ${stagedCtlCount})`
                    : `${selectedDataset?.ab1Count || 0} .ab1 trace file(s)`}
                </div>
                <div>
                  <strong>Primary Analysis Settings:</strong>{' '}
                  Trim 5&apos;={settings.trim5}bp, 3&apos;={settings.trim3}bp &bull; Multi-allele threshold={settings.mafMode === 'auto' ? 'Auto' : settings.mafCut}
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8 }}>
                <button type="button" className="btn-secondary" onClick={() => setStep(3)}>
                  &larr; Back
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  style={{ padding: '7px 18px', fontWeight: 700, fontSize: 13 }}
                  onClick={() => void handleStartAnalysis()}
                >
                  Start Analysis
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
