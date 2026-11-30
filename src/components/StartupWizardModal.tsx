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
  handle?: FileSystemFileHandle;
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
    globalPloidy,
    settings,
    fastaName: activeFastaName,
    dbRootName,
    dbDatasets,
    setGlobalPloidy,
    setSourceMode,
    setDatabaseCatalog,
    setActiveDatasetId,
    setRawFastaText,
    setFastaCatalog,
    clearAllSamples,
  } = useAnalysisStore();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [chosenSource, setChosenSource] = useState<'local' | 'database'>('local');
  const [appendToExisting, setAppendToExisting] = useState<boolean>(false);
  const [wizardProjectName, setWizardProjectName] = useState<string>(() =>
    formatDefaultProjectName()
  );

  // Step 2: Local Files staging state (accumulative)
  const [stagedFiles, setStagedFiles] = useState<StagedLocalFile[]>([]);
  const [stagedRefFile, setStagedRefFile] = useState<File | null>(null);
  const [stagedDirHandle, setStagedDirHandle] = useState<FileSystemDirectoryHandle | null>(null);

  // Step 2: Database lazy-loaded state
  const [dbSearch, setDbSearch] = useState<string>('');
  const [selectedDsId, setSelectedDsId] = useState<string>('');

  const [busyMsg, setBusyMsg] = useState<string>('');
  const [errMsg, setErrMsg] = useState<string>('');

  const ab1InputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const dbFallbackInputRef = useRef<HTMLInputElement | null>(null);
  const refInputRef = useRef<HTMLInputElement | null>(null);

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

  useEffect(() => {
    if (!open) return;
    if (activeSessionSamples.length === 0) {
      setStep(1);
      setChosenSource('local');
      setAppendToExisting(false);
      setWizardProjectName(formatDefaultProjectName());
      setStagedFiles([]);
      setStagedRefFile(null);
      setStagedDirHandle(null);
      setDbSearch('');
      setSelectedDsId('');
      setBusyMsg('');
      setErrMsg('');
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
      ctl: false,
      ploidy: 2,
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
      const additions: StagedLocalFile[] = dedup.accepted.map((item, idx) => ({
        key: `stg_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        file: item.file,
        displayName: item.displayName,
        relativePath: item.relativePath,
        contentHash: item.contentHash,
        handle: item.handle,
      }));
      setStagedFiles((prev) => [...prev, ...additions]);
    }
    if (dedup.skippedDuplicateCount > 0) {
      setErrMsg(`Skipped ${dedup.skippedDuplicateCount} duplicate file(s) (identical path or SHA-256 content).`);
    }
  };

  const handleAddAb1Files = async (fileList: FileList) => {
    const ab1s = Array.from(fileList).filter((f) => /\.(ab1|abi|scf)$/i.test(f.name));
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
        if (!stagedRefFile && preferredRef) {
          setStagedRefFile(preferredRef);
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
    const ab1s = all.filter((f) => /\.(ab1|abi|scf)$/i.test(f.name));
    const fastas = all.filter((f) => /\.(fa|fasta|fna)$/i.test(f.name));
    const preferredRef =
      fastas.find((f) => /^reference\.(fa|fasta)$/i.test(f.name)) || fastas[0] || null;
    if (ab1s.length === 0) {
      setErrMsg('No .ab1 / .abi / .scf files found in selected folder.');
      return;
    }
    await stageCandidates(ab1s.map((file) => ({ file })));
    if (!stagedRefFile && preferredRef) {
      setStagedRefFile(preferredRef);
    }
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

  const handleStartAnalysis = async () => {
    setErrMsg('');
    const finalProjectName = wizardProjectName.trim() || formatDefaultProjectName();
    try {
      useAnalysisStore.getState().setRecoveryBanner(null);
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

        let overrideRef: { text: string; name: string } | null = null;
        if (stagedRefFile) {
          overrideRef = {
            text: await stagedRefFile.text(),
            name: stagedRefFile.name,
          };
        } else if (!shouldAppend) {
          setRawFastaText(null);
          setFastaCatalog([], null, null);
        }

        const files = stagedFiles.map((s) => s.file);
        const candidates: IncomingAb1Candidate[] = stagedFiles.map((s) => ({
          file: s.file,
          relativePath: s.relativePath,
          handle: s.handle,
        }));

        await dispatchAb1FilesToStore(files, overrideRef, {
          append: shouldAppend,
          candidates,
          dirHandle: stagedDirHandle,
        });
        setStagedFiles([]);
        setStagedRefFile(null);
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

        const [ab1Files, refFile] = await Promise.all([
          selectedDataset.getAb1Files(),
          selectedDataset.getRefFile(),
        ]);
        let overrideRef: { text: string; name: string } | null = null;
        if (refFile) {
          overrideRef = { text: await refFile.text(), name: refFile.name };
        }
        await dispatchAb1FilesToStore(ab1Files, overrideRef, { append: false });
        useDisplayStore.getState().setActiveTab('chromatogram');
        onClose();
      }
    } catch (e: any) {
      setErrMsg(e?.message || 'Failed to start analysis.');
    } finally {
      setBusyMsg('');
    }
  };

  const canProceedStep2 =
    chosenSource === 'local' ? stagedFiles.length > 0 : selectedDataset !== null;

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
          width: 'min(700px, 96vw)',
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
              Step {step} of 3 &bull; Local browser processing (no data uploaded)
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

        {/* 3-Step Navigation Bar */}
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
            { num: 2, label: '2. Data Selection' },
            { num: 3, label: '3. Confirmation' },
          ].map((s) => (
            <div
              key={s.num}
              onClick={() => {
                if (s.num === 1 || s.num === 2 || (s.num === 3 && canProceedStep2)) {
                  setStep(s.num as 1 | 2 | 3);
                }
              }}
              style={{
                flex: 1,
                padding: '9px 14px',
                cursor: 'pointer',
                fontWeight: step === s.num ? 700 : 500,
                color: step === s.num ? '#1D4ED8' : '#64748B',
                borderBottom: step === s.num ? '2px solid #2563EB' : '2px solid transparent',
                textAlign: 'center',
              }}
            >
              {s.label}
            </div>
          ))}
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

          {/* STEP 1: SOURCE SELECTION */}
          {step === 1 && (
            <div>
              {/* Project Name Input */}
              <div
                style={{
                  background: '#F8FAFC',
                  border: '1px solid #CBD5E1',
                  borderRadius: 8,
                  padding: 12,
                  marginBottom: 16,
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
                <div style={{ fontSize: 11, color: '#64748B', marginTop: 5 }}>
                  Defaults to current system date &amp; time if left unchanged or blank, preventing duplicate project names when reopening bookmarks.
                </div>
              </div>

              <div style={{ fontSize: 13, fontWeight: 700, color: '#0F172A', marginBottom: 8 }}>
                Choose your sequencing data source:
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 16 }}>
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
                    Select individual <code>.ab1</code> traces or folders accumulatively, with an optional Reference FASTA file.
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

              {/* Default Sample Ploidy */}
              <div
                style={{
                  background: '#F8FAFC',
                  border: '1px solid #E2E8F0',
                  borderRadius: 8,
                  padding: 12,
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 700, color: '#334155', marginBottom: 6 }}>
                  Default Sample Ploidy
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <select
                    value={globalPloidy ?? 2}
                    onChange={(e) => setGlobalPloidy(Number(e.target.value))}
                    style={{ padding: '5px 10px', borderRadius: 5, border: '1px solid #CBD5E1', fontSize: 13 }}
                  >
                    <option value={1}>1x (Haploid)</option>
                    <option value={2}>2x (Diploid)</option>
                    <option value={3}>3x (Triploid)</option>
                    <option value={4}>4x (Tetraploid)</option>
                    <option value={6}>6x (Hexaploid)</option>
                  </select>
                  <span style={{ fontSize: 11, color: '#64748B' }}>
                    Can be customized per sample in the Samples tab or globally in Setting.
                  </span>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 18 }}>
                <button type="button" className="btn-primary" onClick={() => setStep(2)}>
                  Next: Select Data &rarr;
                </button>
              </div>
            </div>
          )}

          {/* STEP 2: DATA SELECTION */}
          {step === 2 && chosenSource === 'local' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {/* Optional Reference FASTA */}
              <div
                style={{
                  background: '#F8FAFC',
                  border: '1px solid #E2E8F0',
                  borderRadius: 8,
                  padding: 12,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 8,
                }}
              >
                <div style={{ fontSize: 12 }}>
                  <strong>Optional Reference FASTA:</strong>{' '}
                  <span style={{ color: stagedRefFile ? '#059669' : '#64748B', fontWeight: 600 }}>
                    {stagedRefFile ? stagedRefFile.name : 'None (Auto Consensus)'}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ fontSize: 12, padding: '4px 10px' }}
                    onClick={() => refInputRef.current?.click()}
                  >
                    {stagedRefFile ? 'Replace FASTA' : 'Choose FASTA'}
                  </button>
                  {stagedRefFile && (
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ fontSize: 12, padding: '4px 8px' }}
                      onClick={() => setStagedRefFile(null)}
                    >
                      Clear
                    </button>
                  )}
                  <input
                    ref={refInputRef}
                    type="file"
                    accept=".fa,.fasta,.fna,.txt"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      if (e.target.files?.[0]) setStagedRefFile(e.target.files[0]);
                      e.target.value = '';
                    }}
                  />
                </div>
              </div>

              {/* Accumulative AB1 / Folder Controls */}
              <div
                style={{
                  background: '#FFFFFF',
                  border: '1px solid #CBD5E1',
                  borderRadius: 8,
                  padding: 12,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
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
                  </div>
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

                {/* Staged File List */}
                <div
                  style={{
                    maxHeight: 200,
                    overflowY: 'auto',
                    border: '1px solid #E2E8F0',
                    borderRadius: 6,
                    background: '#F8FAFC',
                  }}
                >
                  {stagedFiles.length === 0 ? (
                    <div style={{ padding: 20, textAlign: 'center', color: '#64748B', fontSize: 12 }}>
                      No files selected yet. Click <strong>+ Add AB1 Files</strong> or <strong>+ Add Folder</strong> multiple times to accumulate samples.
                    </div>
                  ) : (
                    stagedFiles.map((sf, idx) => (
                      <div
                        key={sf.key}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          padding: '6px 10px',
                          borderBottom: '1px solid #E2E8F0',
                          background: '#FFFFFF',
                          fontSize: 12,
                        }}
                      >
                        <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          <span style={{ color: '#94A3B8', marginRight: 6 }}>{idx + 1}.</span>
                          <strong>{sf.displayName}</strong>{' '}
                          <span style={{ color: '#64748B', fontSize: 11 }}>({sf.file.name})</span>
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
                  Next: Review &amp; Confirm &rarr;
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
                  Next: Review &amp; Confirm &rarr;
                </button>
              </div>
            </div>
          )}

          {/* STEP 3: CONFIRMATION */}
          {step === 3 && (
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
                  <strong>Reference Sequence:</strong>{' '}
                  {chosenSource === 'local'
                    ? stagedRefFile?.name || (appendToExisting && activeFastaName ? activeFastaName : 'Auto Consensus')
                    : selectedDataset?.refFileName || 'Auto Consensus'}
                </div>
                <div>
                  <strong>Samples to Load:</strong>{' '}
                  {chosenSource === 'local'
                    ? `${stagedFiles.length} .ab1 trace file(s)`
                    : `${selectedDataset?.ab1Count || 0} .ab1 trace file(s)`}
                </div>
                <div>
                  <strong>Primary Analysis Settings:</strong>{' '}
                  Ploidy {globalPloidy ?? 2}x &bull; Trim 5&apos;={settings.trim5}bp, 3&apos;={settings.trim3}bp &bull; Multi-allele threshold={settings.mafMode === 'auto' ? 'Auto' : settings.mafCut}
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8 }}>
                <button type="button" className="btn-secondary" onClick={() => setStep(2)}>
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
