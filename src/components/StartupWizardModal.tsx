import React, { useEffect, useRef, useState } from 'react';
import { useAnalysisStore } from '../store/analysisStore';
import { useDisplayStore } from '../store/displayStore';
import {
  collectFilesFromDirectoryHandle,
  dispatchAb1FilesToStore,
} from '../utils/storeBridge';

export interface StagedAb1Item {
  uid: string;
  file: File;
  name: string;
  size: number;
  ctl: boolean;
  relativePath?: string;
}

export interface StagedFastaItem {
  uid: string;
  file: File;
  name: string;
  text: string;
  seqHeaders: string[];
}

interface StartupWizardModalProps {
  open: boolean;
  onClose: () => void;
  onApplyFasta?: (file: File) => Promise<void>;
  onOpenDatabaseModal: () => void;
  onClearDbLabel: () => void;
  projectName?: string;
  onProjectNameChange?: (name: string) => void;
}

const AB1_RE = /\.(ab1|abi|scf)$/i;
const FASTA_RE = /\.(fa|fasta|fna)$/i;

function extractFastaHeaders(text: string, fallbackName: string): string[] {
  const headers: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('>')) {
      const h = line.slice(1).trim().split(/\s+/)[0];
      if (h) headers.push(h);
    }
  }
  return headers.length > 0 ? headers : [fallbackName.replace(/\.(fa|fasta|fna)$/i, '')];
}

async function readDroppedEntries(dataTransfer: DataTransfer): Promise<File[]> {
  const files: File[] = [];
  const items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
  const entries = items
    .map((it) => (it as any).webkitGetAsEntry?.())
    .filter(Boolean);

  if (entries.length > 0) {
    const walkEntry = async (entry: any, prefix = ''): Promise<void> => {
      if (entry.isFile) {
        const f: File = await new Promise((resolve, reject) =>
          entry.file(resolve, reject)
        );
        if (prefix && !(f as any)._relPath) {
          Object.defineProperty(f, '_relPath', { value: `${prefix}/${f.name}` });
        }
        files.push(f);
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        const readBatch = (): Promise<any[]> =>
          new Promise((resolve, reject) => reader.readEntries(resolve, reject));
        let batch = await readBatch();
        while (batch.length > 0) {
          for (const child of batch) {
            await walkEntry(child, prefix ? `${prefix}/${entry.name}` : entry.name);
          }
          batch = await readBatch();
        }
      }
    };
    for (const ent of entries) {
      await walkEntry(ent, '');
    }
    return files;
  }

  return Array.from(dataTransfer.files || []);
}

export const StartupWizardModal: React.FC<StartupWizardModalProps> = ({
  open,
  onClose,
  onOpenDatabaseModal,
  onClearDbLabel,
  projectName,
  onProjectNameChange,
}) => {
  const samples = useAnalysisStore((s) => s.samples);
  const setActiveTab = useDisplayStore((s) => s.setActiveTab);

  // 4 steps: 1: Source Selection, 2: Ab1 files, 3: Reference FASTA, 4: Confirmation
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [sourceMode, setSourceMode] = useState<'local' | 'database'>('local');

  // Default Sample Ploidy: NO memory, NO default — must be explicitly selected
  const [selectedPloidy, setSelectedPloidy] = useState<number | null>(null);
  const [customPloidyInput, setCustomPloidyInput] = useState<string>('');

  // Step 2: Staged AB1 files (supports drag-and-drop add, reorder, and CTRL selection)
  const [stagedAb1, setStagedAb1] = useState<StagedAb1Item[]>([]);
  const [dragAb1Idx, setDragAb1Idx] = useState<number | null>(null);
  const [ab1DropActive, setAb1DropActive] = useState(false);

  // Step 3: Multiple Reference FASTA files
  const [stagedFastas, setStagedFastas] = useState<StagedFastaItem[]>([]);
  const [fastaDropActive, setFastaDropActive] = useState(false);

  const [busyMsg, setBusyMsg] = useState<string>('');
  const [errMsg, setErrMsg] = useState<string>('');

  const ab1InputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const fastaInputRef = useRef<HTMLInputElement | null>(null);

  // Reset wizard completely when opened on a fresh/empty session (e.g. New Session)
  useEffect(() => {
    if (!open) return;
    setStep(1);
    setSourceMode('local');
    setSelectedPloidy(null);
    setCustomPloidyInput('');
    setStagedAb1([]);
    setStagedFastas([]);
    setBusyMsg('');
    setErrMsg('');
  }, [open, samples.length === 0]);

  if (!open) return null;

  const applyPloidyToStore = (val: number) => {
    const st = useAnalysisStore.getState() as any;
    if (typeof st.setGlobalPloidy === 'function') {
      st.setGlobalPloidy(val);
    } else {
      useAnalysisStore.setState({
        globalPloidy: val,
        samples: (st.samples || []).map((smp: any) => ({ ...smp, ploidy: val })),
      });
    }
  };

  const addIncomingAb1Files = (incoming: File[]) => {
    const valid = incoming.filter((f) => AB1_RE.test(f.name));
    if (valid.length === 0) {
      setErrMsg('No .ab1 / .abi / .scf files detected.');
      return;
    }
    setErrMsg('');
    setStagedAb1((prev) => {
      const existingKeys = new Set(prev.map((x) => `${x.name}::${x.size}`));
      const next = [...prev];
      valid.forEach((f, idx) => {
        const key = `${f.name}::${f.size}`;
        if (!existingKeys.has(key)) {
          existingKeys.add(key);
          next.push({
            uid: `ab1_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
            file: f,
            name: f.name,
            size: f.size,
            ctl: false,
            relativePath: (f as any)._relPath || (f as any).webkitRelativePath || undefined,
          });
        }
      });
      return next;
    });
  };

  const addIncomingFastaFiles = async (incoming: File[]) => {
    const valid = incoming.filter((f) => FASTA_RE.test(f.name));
    if (valid.length === 0) {
      setErrMsg('No .fa / .fasta / .fna reference files detected.');
      return;
    }
    setErrMsg('');
    const parsedItems: StagedFastaItem[] = [];
    for (let i = 0; i < valid.length; i++) {
      const f = valid[i];
      const text = await f.text();
      const seqHeaders = extractFastaHeaders(text, f.name);
      parsedItems.push({
        uid: `fa_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 7)}`,
        file: f,
        name: f.name,
        text,
        seqHeaders,
      });
    }
    setStagedFastas((prev) => {
      const existingNames = new Set(prev.map((x) => `${x.name}::${x.file.size}`));
      const next = [...prev];
      for (const item of parsedItems) {
        const key = `${item.name}::${item.file.size}`;
        if (!existingNames.has(key)) {
          existingNames.add(key);
          next.push(item);
        }
      }
      return next;
    });
  };

  const handleFolderPick = async () => {
    setErrMsg('');
    if (typeof (window as any).showDirectoryPicker === 'function') {
      try {
        setBusyMsg('Scanning folder...');
        const dirHandle: FileSystemDirectoryHandle = await (window as any).showDirectoryPicker({
          mode: 'read',
        });
        const res = await collectFilesFromDirectoryHandle(dirHandle);
        if (res.ab1Files.length === 0) {
          setErrMsg('No .ab1 / .abi / .scf files found in the selected folder.');
        } else {
          addIncomingAb1Files(res.ab1Files);
          if (res.allFastaFiles && res.allFastaFiles.length > 0) {
            await addIncomingFastaFiles(res.allFastaFiles);
          }
        }
      } catch (e: any) {
        if (e?.name !== 'AbortError') {
          setErrMsg(e?.message || 'Failed to read folder.');
        }
      } finally {
        setBusyMsg('');
      }
    } else {
      folderInputRef.current?.click();
    }
  };

  const reorderStagedAb1 = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0) return;
    setStagedAb1((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(fromIdx, 1);
      copy.splice(toIdx, 0, moved);
      return copy;
    });
  };

  const toggleStagedCtrl = (uid: string) => {
    setStagedAb1((prev) =>
      prev.map((item) => (item.uid === uid ? { ...item, ctl: !item.ctl } : item))
    );
  };

  const removeStagedAb1 = (uid: string) => {
    setStagedAb1((prev) => prev.filter((item) => item.uid !== uid));
  };

  const removeStagedFasta = (uid: string) => {
    setStagedFastas((prev) => prev.filter((item) => item.uid !== uid));
  };

  // Validation rules
  const hasPloidy = selectedPloidy !== null && selectedPloidy >= 1;
  const ctrlCount = stagedAb1.filter((x) => x.ctl).length;
  const requiresCtrl = stagedAb1.length >= 2;
  const step2Valid = stagedAb1.length > 0 && (!requiresCtrl || ctrlCount >= 1);

  const handleStep1Next = () => {
    if (!hasPloidy) {
      setErrMsg('Please select a Default Sample Ploidy before continuing.');
      return;
    }
    setErrMsg('');
    applyPloidyToStore(selectedPloidy!);
    if (sourceMode === 'database') {
      onClose();
      onOpenDatabaseModal();
      return;
    }
    setStep(2);
  };

  const handleStep2Next = () => {
    if (stagedAb1.length === 0) {
      setErrMsg('Please add at least one .ab1 file.');
      return;
    }
    if (requiresCtrl && ctrlCount === 0) {
      setErrMsg('Please select at least one Control (CTRL) sample when analyzing multiple files.');
      return;
    }
    setErrMsg('');
    setStep(3);
  };

  const handleStartAnalysis = async () => {
    if (!hasPloidy || !step2Valid) return;
    setErrMsg('');
    setBusyMsg(`Loading ${stagedAb1.length} trace file(s) and starting alignment...`);
    try {
      applyPloidyToStore(selectedPloidy!);
      onClearDbLabel();

      // Merge multiple Reference FASTA files into a single multi-FASTA payload
      let overrideRef: { text: string; name: string } | null = null;
      if (stagedFastas.length > 0) {
        const mergedText = stagedFastas
          .map((f) => {
            const raw = f.text.trim();
            return raw.startsWith('>') ? raw : `>${f.name}\n${raw}`;
          })
          .join('\n');
        const labelName =
          stagedFastas.length === 1
            ? stagedFastas[0].name
            : `${stagedFastas.length} FASTA files (${stagedFastas.map((x) => x.name).join(', ')})`;
        overrideRef = { text: mergedText + '\n', name: labelName };
      }

      const orderedFiles = stagedAb1.map((x) => x.file);
      const ctrlFlags = stagedAb1.map((x) => x.ctl);

      await dispatchAb1FilesToStore(orderedFiles, overrideRef, {
        append: false,
        ctrlFlags,
        candidates: stagedAb1.map((x) => ({
          file: x.file,
          relativePath: x.relativePath,
        })),
      } as any);

      setActiveTab('chromatogram');
      onClose();
    } catch (e: any) {
      setErrMsg(e?.message || 'Failed to start analysis.');
    } finally {
      setBusyMsg('');
    }
  };

  const ploidyPresets = [
    { val: 1, title: '1x (Haploid)', desc: 'Single allele per locus' },
    { val: 2, title: '2x (Diploid)', desc: 'Two-copy genome (50% ratio)' },
    { val: 3, title: '3x (Triploid)', desc: 'Three-copy genome (33% / 67%)' },
    { val: 4, title: '4x (Tetraploid)', desc: 'Four-copy genome (25% / 50% / 75%)' },
  ];

  const stepsMeta = [
    { num: 1 as const, label: '1. Source Selection' },
    { num: 2 as const, label: '2. Ab1 files' },
    { num: 3 as const, label: '3. Reference FASTA' },
    { num: 4 as const, label: '4. Confirmation' },
  ];

  const canJumpToStep = (target: 1 | 2 | 3 | 4): boolean => {
    if (target === 1) return true;
    if (!hasPloidy || sourceMode === 'database') return false;
    if (target === 2) return true;
    if (!step2Valid) return false;
    return true;
  };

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
              Step {step} of 4 &bull; Local browser processing (no server upload)
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            title="Close wizard"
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

        {/* 4-Step Progress Bar */}
        <div
          style={{
            display: 'flex',
            borderBottom: '1px solid #E2E8F0',
            background: '#FFFFFF',
            fontSize: 12,
          }}
        >
          {stepsMeta.map((s) => {
            const active = step === s.num;
            const allowed = canJumpToStep(s.num);
            return (
              <div
                key={s.num}
                onClick={() => {
                  if (allowed) {
                    setErrMsg('');
                    setStep(s.num);
                  }
                }}
                style={{
                  flex: 1,
                  padding: '10px 8px',
                  textAlign: 'center',
                  cursor: allowed ? 'pointer' : 'not-allowed',
                  fontWeight: active ? 700 : 500,
                  color: active ? '#1D4ED8' : allowed ? '#334155' : '#94A3B8',
                  borderBottom: active ? '2px solid #2563EB' : '2px solid transparent',
                  background: active ? '#F8FAFC' : '#FFFFFF',
                }}
              >
                {s.label}
              </div>
            );
          })}
        </div>

        {/* Body */}
        <div style={{ padding: 20, overflowY: 'auto', flex: 1 }}>
          {errMsg && (
            <div
              style={{
                background: '#FEF2F2',
                border: '1px solid #FCA5A5',
                color: '#B91C1C',
                padding: '8px 12px',
                borderRadius: 6,
                fontSize: 12,
                marginBottom: 14,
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
                marginBottom: 14,
              }}
            >
              {busyMsg}
            </div>
          )}

          {/* STEP 1: Source Selection & Mandatory Ploidy Selection */}
          {step === 1 && (
            <div>
              {typeof projectName === 'string' && onProjectNameChange && (
                <div style={{ marginBottom: 14 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#0F172A', marginBottom: 4 }}>
                    Project Name
                  </div>
                  <input
                    type="text"
                    value={projectName}
                    onChange={(e) => onProjectNameChange(e.target.value)}
                    placeholder="Untitled Project"
                    style={{
                      width: '100%',
                      padding: '6px 10px',
                      borderRadius: 6,
                      border: '1px solid #CBD5E1',
                      fontSize: 13,
                    }}
                  />
                </div>
              )}
              <div style={{ fontSize: 13, fontWeight: 700, color: '#0F172A', marginBottom: 8 }}>
                1. Data Source
              </div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(2, 1fr)',
                  gap: 10,
                  marginBottom: 18,
                }}
              >
                <div
                  onClick={() => setSourceMode('local')}
                  style={{
                    padding: '12px 14px',
                    borderRadius: 8,
                    border: sourceMode === 'local' ? '2px solid #2563EB' : '1px solid #CBD5E1',
                    background: sourceMode === 'local' ? '#EFF6FF' : '#FFFFFF',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: 13, color: '#0F172A' }}>
                    Local Files / Folder
                  </div>
                  <div style={{ fontSize: 11, color: '#64748B', marginTop: 3 }}>
                    Select or drag-and-drop .ab1 trace files and Reference FASTA files from your computer
                  </div>
                </div>

                <div
                  onClick={() => setSourceMode('database')}
                  style={{
                    padding: '12px 14px',
                    borderRadius: 8,
                    border: sourceMode === 'database' ? '2px solid #2563EB' : '1px solid #CBD5E1',
                    background: sourceMode === 'database' ? '#EFF6FF' : '#FFFFFF',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: 13, color: '#0F172A' }}>
                    Local Database
                  </div>
                  <div style={{ fontSize: 11, color: '#64748B', marginTop: 3 }}>
                    Browse organized Species &gt; Region &gt; Dataset repository with built-in references
                  </div>
                </div>
              </div>

              <div style={{ fontSize: 13, fontWeight: 700, color: '#0F172A', marginBottom: 4 }}>
                2. Default Sample Ploidy <span style={{ color: '#DC2626' }}>*</span>
              </div>
              <div style={{ fontSize: 12, color: '#64748B', marginBottom: 10 }}>
                Required: Choose the expected ploidy before proceeding (no default is pre-selected).
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(2, 1fr)',
                  gap: 10,
                  marginBottom: 12,
                }}
              >
                {ploidyPresets.map((p) => {
                  const selected = selectedPloidy === p.val;
                  return (
                    <div
                      key={p.val}
                      onClick={() => {
                        setSelectedPloidy(p.val);
                        setCustomPloidyInput('');
                        setErrMsg('');
                      }}
                      style={{
                        padding: '10px 12px',
                        borderRadius: 6,
                        border: selected ? '2px solid #2563EB' : '1px solid #CBD5E1',
                        background: selected ? '#EFF6FF' : '#FFFFFF',
                        cursor: 'pointer',
                      }}
                    >
                      <div style={{ fontWeight: 700, fontSize: 13, color: '#0F172A' }}>
                        {p.title}
                      </div>
                      <div style={{ fontSize: 11, color: '#64748B', marginTop: 2 }}>{p.desc}</div>
                    </div>
                  );
                })}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
                <span style={{ color: '#475569' }}>Or custom ploidy (1–16):</span>
                <input
                  type="number"
                  min={1}
                  max={16}
                  placeholder="e.g. 6"
                  value={customPloidyInput}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setCustomPloidyInput(raw);
                    const n = parseInt(raw, 10);
                    if (Number.isFinite(n) && n >= 1 && n <= 16) {
                      setSelectedPloidy(n);
                      setErrMsg('');
                    } else {
                      setSelectedPloidy(null);
                    }
                  }}
                  style={{
                    width: 76,
                    padding: '4px 8px',
                    borderRadius: 4,
                    border:
                      customPloidyInput && selectedPloidy
                        ? '2px solid #2563EB'
                        : '1px solid #CBD5E1',
                  }}
                />
                {selectedPloidy !== null && (
                  <span style={{ color: '#1D4ED8', fontWeight: 600 }}>
                    Selected: {selectedPloidy}x
                  </span>
                )}
              </div>

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginTop: 20,
                }}
              >
                <button type="button" className="btn-secondary" onClick={onClose}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={!hasPloidy}
                  style={{ opacity: hasPloidy ? 1 : 0.5, cursor: hasPloidy ? 'pointer' : 'not-allowed' }}
                  onClick={handleStep1Next}
                >
                  {sourceMode === 'database'
                    ? 'Open Database Browser →'
                    : 'Next: Ab1 files →'}
                </button>
              </div>
            </div>
          )}

          {/* STEP 2: Ab1 files (Drag & Drop + Staged files reorder & CTRL selection) */}
          {step === 2 && (
            <div>
              {/* Dropzone */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setAb1DropActive(true);
                }}
                onDragLeave={() => setAb1DropActive(false)}
                onDrop={async (e) => {
                  e.preventDefault();
                  setAb1DropActive(false);
                  const dropped = await readDroppedEntries(e.dataTransfer);
                  addIncomingAb1Files(dropped);
                }}
                style={{
                  border: ab1DropActive ? '2px dashed #2563EB' : '2px dashed #CBD5E1',
                  background: ab1DropActive ? '#EFF6FF' : '#F8FAFC',
                  borderRadius: 8,
                  padding: '16px 14px',
                  textAlign: 'center',
                  marginBottom: 14,
                  transition: 'all 0.15s ease',
                }}
              >
                <div style={{ fontSize: 13, fontWeight: 600, color: '#1E293B' }}>
                  Drag &amp; drop <code>.ab1</code> / <code>.abi</code> / <code>.scf</code> files or folders here
                </div>
                <div style={{ fontSize: 11, color: '#64748B', marginTop: 4, marginBottom: 10 }}>
                  Or choose files / folders using the buttons below
                </div>
                <div style={{ display: 'flex', justifyContent: 'center', gap: 8 }}>
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => ab1InputRef.current?.click()}
                  >
                    + Add .ab1 Files
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={handleFolderPick}
                  >
                    + Add Folder
                  </button>
                </div>
                <input
                  ref={ab1InputRef}
                  type="file"
                  multiple
                  accept=".ab1,.abi,.scf"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    if (e.target.files) addIncomingAb1Files(Array.from(e.target.files));
                    e.target.value = '';
                  }}
                />
                <input
                  ref={folderInputRef}
                  type="file"
                  multiple
                  // @ts-ignore
                  webkitdirectory=""
                  directory=""
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    if (e.target.files) {
                      const all = Array.from(e.target.files);
                      addIncomingAb1Files(all);
                      const fastas = all.filter((f) => FASTA_RE.test(f.name));
                      if (fastas.length > 0) addIncomingFastaFiles(fastas);
                    }
                    e.target.value = '';
                  }}
                />
              </div>

              {/* Staged Files List */}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: 6,
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 700, color: '#1E293B' }}>
                  Staged files ({stagedAb1.length})
                  <span style={{ fontWeight: 400, color: '#64748B', marginLeft: 8 }}>
                    Drag rows to reorder &bull;{' '}
                    {requiresCtrl ? (
                      <span style={{ color: ctrlCount > 0 ? '#059669' : '#DC2626', fontWeight: 600 }}>
                        Select Control (CTRL) required ({ctrlCount} selected)
                      </span>
                    ) : (
                      <span>Single sample (CTRL optional)</span>
                    )}
                  </span>
                </div>
                {stagedAb1.length > 0 && (
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ padding: '2px 8px', fontSize: 11 }}
                    onClick={() => setStagedAb1([])}
                  >
                    Clear all
                  </button>
                )}
              </div>

              {stagedAb1.length === 0 ? (
                <div
                  style={{
                    border: '1px solid #E2E8F0',
                    borderRadius: 6,
                    padding: 18,
                    textAlign: 'center',
                    color: '#94A3B8',
                    fontSize: 12,
                  }}
                >
                  No files staged yet.
                </div>
              ) : (
                <div
                  style={{
                    border: '1px solid #E2E8F0',
                    borderRadius: 6,
                    maxHeight: 230,
                    overflowY: 'auto',
                  }}
                >
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                    <thead>
                      <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', color: '#475569' }}>
                        <th style={{ padding: '6px', width: 32, textAlign: 'center' }}>#</th>
                        <th style={{ padding: '6px', width: 54, textAlign: 'center' }}>CTRL</th>
                        <th style={{ padding: '6px 8px', textAlign: 'left' }}>File Name</th>
                        <th style={{ padding: '6px 8px', width: 70, textAlign: 'right' }}>Size</th>
                        <th style={{ padding: '6px', width: 36, textAlign: 'center' }}></th>
                      </tr>
                    </thead>
                    <tbody>
                      {stagedAb1.map((item, idx) => (
                        <tr
                          key={item.uid}
                          draggable
                          onDragStart={() => setDragAb1Idx(idx)}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={() => {
                            if (dragAb1Idx !== null && dragAb1Idx !== idx) {
                              reorderStagedAb1(dragAb1Idx, idx);
                            }
                            setDragAb1Idx(null);
                          }}
                          style={{
                            borderBottom: '1px solid #F1F5F9',
                            background: item.ctl ? '#F0FDF4' : '#FFFFFF',
                            cursor: 'grab',
                          }}
                        >
                          <td style={{ padding: '6px', textAlign: 'center', color: '#94A3B8' }}>
                            ⋮⋮ {idx + 1}
                          </td>
                          <td style={{ padding: '6px', textAlign: 'center' }}>
                            <input
                              type="checkbox"
                              checked={item.ctl}
                              onChange={() => toggleStagedCtrl(item.uid)}
                              title="Mark as Control (CTRL) reference sample"
                            />
                          </td>
                          <td
                            style={{
                              padding: '6px 8px',
                              fontWeight: item.ctl ? 600 : 400,
                              color: '#0F172A',
                            }}
                          >
                            {item.name}
                          </td>
                          <td style={{ padding: '6px 8px', textAlign: 'right', color: '#64748B' }}>
                            {(item.size / 1024).toFixed(1)} KB
                          </td>
                          <td style={{ padding: '6px', textAlign: 'center' }}>
                            <button
                              type="button"
                              onClick={() => removeStagedAb1(item.uid)}
                              title="Remove file"
                              style={{
                                border: 'none',
                                background: 'transparent',
                                color: '#94A3B8',
                                cursor: 'pointer',
                                fontSize: 13,
                              }}
                            >
                              ✕
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginTop: 18,
                }}
              >
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    setErrMsg('');
                    setStep(1);
                  }}
                >
                  &larr; Back
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={!step2Valid}
                  style={{
                    opacity: step2Valid ? 1 : 0.5,
                    cursor: step2Valid ? 'pointer' : 'not-allowed',
                  }}
                  onClick={handleStep2Next}
                >
                  Next: Reference FASTA →
                </button>
              </div>
            </div>
          )}

          {/* STEP 3: Reference FASTA (Multiple files & Drag & Drop supported) */}
          {step === 3 && (
            <div>
              <div style={{ fontSize: 13, fontWeight: 700, color: '#0F172A', marginBottom: 4 }}>
                Reference FASTA Files (Optional — Multiple Files Supported)
              </div>
              <div style={{ fontSize: 12, color: '#64748B', marginBottom: 12 }}>
                Upload or drag-and-drop one or more <code>.fa</code> / <code>.fasta</code> / <code>.fna</code> files. If omitted, reads will be aligned to an auto-built consensus sequence.
              </div>

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setFastaDropActive(true);
                }}
                onDragLeave={() => setFastaDropActive(false)}
                onDrop={async (e) => {
                  e.preventDefault();
                  setFastaDropActive(false);
                  const dropped = await readDroppedEntries(e.dataTransfer);
                  await addIncomingFastaFiles(dropped);
                }}
                style={{
                  border: fastaDropActive ? '2px dashed #2563EB' : '2px dashed #CBD5E1',
                  background: fastaDropActive ? '#EFF6FF' : '#F8FAFC',
                  borderRadius: 8,
                  padding: '16px 14px',
                  textAlign: 'center',
                  marginBottom: 14,
                }}
              >
                <div style={{ fontSize: 13, fontWeight: 600, color: '#1E293B' }}>
                  Drag &amp; drop one or multiple Reference FASTA files here
                </div>
                <div style={{ fontSize: 11, color: '#64748B', marginTop: 4, marginBottom: 10 }}>
                  All records across uploaded FASTA files will be available in the Reference switcher
                </div>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => fastaInputRef.current?.click()}
                >
                  + Choose Reference FASTA File(s)
                </button>
                <input
                  ref={fastaInputRef}
                  type="file"
                  multiple
                  accept=".fa,.fasta,.fna,.txt"
                  style={{ display: 'none' }}
                  onChange={async (e) => {
                    if (e.target.files) {
                      await addIncomingFastaFiles(Array.from(e.target.files));
                    }
                    e.target.value = '';
                  }}
                />
              </div>

              {stagedFastas.length > 0 && (
                <div
                  style={{
                    border: '1px solid #E2E8F0',
                    borderRadius: 6,
                    overflow: 'hidden',
                    marginBottom: 12,
                  }}
                >
                  <div
                    style={{
                      background: '#F8FAFC',
                      padding: '6px 10px',
                      borderBottom: '1px solid #E2E8F0',
                      fontSize: 12,
                      fontWeight: 600,
                      color: '#334155',
                      display: 'flex',
                      justifyContent: 'space-between',
                    }}
                  >
                    <span>Staged Reference FASTA ({stagedFastas.length} file(s))</span>
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ padding: '1px 7px', fontSize: 11 }}
                      onClick={() => setStagedFastas([])}
                    >
                      Clear all
                    </button>
                  </div>
                  {stagedFastas.map((fa) => (
                    <div
                      key={fa.uid}
                      style={{
                        padding: '8px 10px',
                        borderBottom: '1px solid #F1F5F9',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        fontSize: 12,
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 600, color: '#0F172A' }}>{fa.name}</div>
                        <div style={{ fontSize: 11, color: '#64748B' }}>
                          {fa.seqHeaders.length} sequence(s): {fa.seqHeaders.slice(0, 4).join(', ')}
                          {fa.seqHeaders.length > 4 ? ' ...' : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeStagedFasta(fa.uid)}
                        style={{
                          border: 'none',
                          background: 'transparent',
                          color: '#94A3B8',
                          cursor: 'pointer',
                          fontSize: 14,
                        }}
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginTop: 18,
                }}
              >
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    setErrMsg('');
                    setStep(2);
                  }}
                >
                  &larr; Back
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => {
                    setErrMsg('');
                    setStep(4);
                  }}
                >
                  Next: Confirmation →
                </button>
              </div>
            </div>
          )}

          {/* STEP 4: Confirmation */}
          {step === 4 && (
            <div>
              <div style={{ fontSize: 13, fontWeight: 700, color: '#0F172A', marginBottom: 10 }}>
                Review Configuration &amp; Start Analysis
              </div>

              <div
                style={{
                  background: '#F8FAFC',
                  border: '1px solid #E2E8F0',
                  borderRadius: 8,
                  padding: 14,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                  fontSize: 12,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#64748B' }}>Source Mode:</span>
                  <strong style={{ color: '#0F172A' }}>Local Files / Folder</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#64748B' }}>Default Sample Ploidy:</span>
                  <strong style={{ color: '#1D4ED8' }}>{selectedPloidy}x</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#64748B' }}>Staged .ab1 Files (in track order):</span>
                  <strong style={{ color: '#0F172A' }}>{stagedAb1.length} file(s)</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#64748B' }}>Control (CTRL) Sample(s):</span>
                  <strong style={{ color: ctrlCount > 0 ? '#059669' : '#475569' }}>
                    {ctrlCount > 0
                      ? stagedAb1
                          .filter((x) => x.ctl)
                          .map((x) => x.name)
                          .join(', ')
                      : 'None (Single-sample mode)'}
                  </strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#64748B' }}>Reference FASTA:</span>
                  <strong style={{ color: '#0F172A' }}>
                    {stagedFastas.length > 0
                      ? `${stagedFastas.length} file(s) (${stagedFastas.reduce(
                          (acc, f) => acc + f.seqHeaders.length,
                          0
                        )} sequences)`
                      : 'None (Use auto-consensus)'}
                  </strong>
                </div>
              </div>

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginTop: 20,
                }}
              >
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    setErrMsg('');
                    setStep(3);
                  }}
                >
                  &larr; Back
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={handleStartAnalysis}
                >
                  Start Analysis &rarr;
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
