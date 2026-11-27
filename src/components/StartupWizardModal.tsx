import React, { useRef, useState } from 'react';
import { useAnalysisStore } from '../store/analysisStore';
import {
  collectFilesFromDirectoryHandle,
  dispatchAb1FilesToStore,
} from '../utils/storeBridge';

interface StartupWizardModalProps {
  open: boolean;
  onClose: () => void;
  onApplyFasta: (file: File) => Promise<void>;
  onOpenDatabaseModal: () => void;
  onClearDbLabel: () => void;
}

export const StartupWizardModal: React.FC<StartupWizardModalProps> = ({
  open,
  onClose,
  onApplyFasta,
  onOpenDatabaseModal,
  onClearDbLabel,
}) => {
  const globalPloidy = useAnalysisStore((s) => s.globalPloidy);
  const setGlobalPloidy = (val: number) => {
    const st = useAnalysisStore.getState() as any;
    if (typeof st.setGlobalPloidy === 'function') {
      st.setGlobalPloidy(val);
    } else {
      useAnalysisStore.setState({
        globalPloidy: val,
        samples: st.samples.map((smp: any) => ({ ...smp, ploidy: val })),
      });
    }
  };

  const [step, setStep] = useState<1 | 2>(1);
  const [sourceMode, setSourceMode] = useState<'files' | 'folder' | 'database'>('files');
  const [pendingRefFile, setPendingRefFile] = useState<File | null>(null);
  const [busyMsg, setBusyMsg] = useState<string>('');
  const [errMsg, setErrMsg] = useState<string>('');

  const ab1InputRef = useRef<HTMLInputElement | null>(null);
  const refInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const handleAb1FilesChosen = async (fileList: FileList) => {
    const ab1s = Array.from(fileList).filter((f) => /\.(ab1|abi|scf)$/i.test(f.name));
    if (ab1s.length === 0) {
      setErrMsg('No .ab1 / .abi / .scf files were selected.');
      return;
    }
    setErrMsg('');
    setBusyMsg(`Opening ${ab1s.length} sequencing file(s)...`);
    try {
      onClearDbLabel();
      let overrideRef: { text: string; name: string } | null = null;
      if (pendingRefFile) {
        overrideRef = { text: await pendingRefFile.text(), name: pendingRefFile.name };
        await onApplyFasta(pendingRefFile);
      }
      await dispatchAb1FilesToStore(ab1s, overrideRef);
      onClose();
    } catch (e: any) {
      setErrMsg(e?.message || 'Failed to open sequencing files.');
    } finally {
      setBusyMsg('');
    }
  };

  const handleOpenFolderAction = async () => {
    setErrMsg('');
    if (typeof (window as any).showDirectoryPicker === 'function') {
      try {
        setBusyMsg('Scanning selected folder...');
        const dirHandle: FileSystemDirectoryHandle = await (window as any).showDirectoryPicker({
          mode: 'read',
        });
        const { ab1Files, preferredRef } = await collectFilesFromDirectoryHandle(dirHandle);
        if ((ab1Files?.length ?? 0) === 0) {
          setErrMsg('No .ab1 / .abi / .scf files found in the selected folder.');
          setBusyMsg('');
          return;
        }
        onClearDbLabel();
        let overrideRef: { text: string; name: string } | null = null;
        if (preferredRef) {
          overrideRef = { text: await preferredRef.text(), name: preferredRef.name };
          await onApplyFasta(preferredRef);
        }
        await dispatchAb1FilesToStore(ab1Files, overrideRef);
        setBusyMsg('');
        onClose();
      } catch (e: any) {
        setBusyMsg('');
        if (e?.name !== 'AbortError') {
          setErrMsg(e?.message || 'Unable to open folder.');
        }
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
      setErrMsg('No .ab1 / .abi / .scf files found in the selected folder.');
      return;
    }
    setErrMsg('');
    setBusyMsg(`Opening ${ab1s.length} file(s) from folder...`);
    try {
      onClearDbLabel();
      let overrideRef: { text: string; name: string } | null = null;
      if (preferredRef) {
        overrideRef = { text: await preferredRef.text(), name: preferredRef.name };
        await onApplyFasta(preferredRef);
      }
      await dispatchAb1FilesToStore(ab1s, overrideRef);
      onClose();
    } catch (e: any) {
      setErrMsg(e?.message || 'Failed to open folder files.');
    } finally {
      setBusyMsg('');
    }
  };

  const ploidyPresets = [
    { val: 1, title: '1x (Haploid)', desc: 'Single allele per locus' },
    { val: 2, title: '2x (Diploid)', desc: 'Standard two-copy genome (50% ratio)' },
    { val: 3, title: '3x (Triploid)', desc: 'Three-copy genome (33% / 67% ratio)' },
    { val: 4, title: '4x (Tetraploid)', desc: 'Four-copy genome (25% / 50% / 75%)' },
  ];

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15, 23, 42, 0.52)',
        zIndex: 2050,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
    >
      <div
        style={{
          width: 'min(640px, 95vw)',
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
              SangerBrowser Guided Setup
            </div>
            <div style={{ fontSize: 12, color: '#64748B', marginTop: 2 }}>
              Step {step} of 2 &bull; All data stays strictly in your local browser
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

        {/* Step Indicator */}
        <div
          style={{
            display: 'flex',
            borderBottom: '1px solid #E2E8F0',
            background: '#FFFFFF',
            fontSize: 12,
          }}
        >
          <div
            onClick={() => setStep(1)}
            style={{
              flex: 1,
              padding: '9px 14px',
              cursor: 'pointer',
              fontWeight: step === 1 ? 700 : 500,
              color: step === 1 ? '#1D4ED8' : '#64748B',
              borderBottom: step === 1 ? '2px solid #2563EB' : '2px solid transparent',
            }}
          >
            1. Select Sample Ploidy ({globalPloidy || 2}x)
          </div>
          <div
            onClick={() => setStep(2)}
            style={{
              flex: 1,
              padding: '9px 14px',
              cursor: 'pointer',
              fontWeight: step === 2 ? 700 : 500,
              color: step === 2 ? '#1D4ED8' : '#64748B',
              borderBottom: step === 2 ? '2px solid #2563EB' : '2px solid transparent',
            }}
          >
            2. Open Sequencing Data
          </div>
        </div>

        {/* Body */}
        <div style={{ padding: 20 }}>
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

          {step === 1 ? (
            <div>
              <div style={{ fontSize: 13, fontWeight: 600, color: '#1E293B', marginBottom: 6 }}>
                Choose the expected ploidy of your samples:
              </div>
              <div style={{ fontSize: 12, color: '#64748B', marginBottom: 14 }}>
                Ploidy sets the expected minor-allele ratio step and multi-allele detection threshold. You can also adjust individual samples later in the Samples tab.
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(2, 1fr)',
                  gap: 10,
                  marginBottom: 14,
                }}
              >
                {ploidyPresets.map((p) => {
                  const selected = (globalPloidy || 2) === p.val;
                  return (
                    <div
                      key={p.val}
                      onClick={() => setGlobalPloidy(p.val)}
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
                <span style={{ color: '#475569' }}>Custom ploidy:</span>
                <input
                  type="number"
                  min={1}
                  max={16}
                  value={globalPloidy || 2}
                  onChange={(e) => setGlobalPloidy(Math.max(1, Number(e.target.value) || 2))}
                  style={{ width: 64, padding: '4px 6px' }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 18 }}>
                <button type="button" className="btn-primary" onClick={() => setStep(2)}>
                  Next: Choose Data Source &rarr;
                </button>
              </div>
            </div>
          ) : (
            <div>
              <div style={{ fontSize: 13, fontWeight: 600, color: '#1E293B', marginBottom: 10 }}>
                How would you like to open your sequencing files?
              </div>

              {/* Three Source Mode Cards */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, 1fr)',
                  gap: 8,
                  marginBottom: 16,
                }}
              >
                <div
                  onClick={() => setSourceMode('files')}
                  style={{
                    padding: '10px',
                    borderRadius: 6,
                    border: sourceMode === 'files' ? '2px solid #2563EB' : '1px solid #CBD5E1',
                    background: sourceMode === 'files' ? '#EFF6FF' : '#FFFFFF',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: 13, color: '#0F172A' }}>
                    AB1 Files
                  </div>
                  <div style={{ fontSize: 11, color: '#64748B', marginTop: 3 }}>
                    Pick multiple .ab1 traces and an optional FASTA reference
                  </div>
                </div>

                <div
                  onClick={() => setSourceMode('folder')}
                  style={{
                    padding: '10px',
                    borderRadius: 6,
                    border: sourceMode === 'folder' ? '2px solid #2563EB' : '1px solid #CBD5E1',
                    background: sourceMode === 'folder' ? '#EFF6FF' : '#FFFFFF',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: 13, color: '#0F172A' }}>
                    Folder
                  </div>
                  <div style={{ fontSize: 11, color: '#64748B', marginTop: 3 }}>
                    Auto-scan all .ab1 files &amp; detect reference.fa / .fasta
                  </div>
                </div>

                <div
                  onClick={() => setSourceMode('database')}
                  style={{
                    padding: '10px',
                    borderRadius: 6,
                    border: sourceMode === 'database' ? '2px solid #2563EB' : '1px solid #CBD5E1',
                    background: sourceMode === 'database' ? '#EFF6FF' : '#FFFFFF',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: 13, color: '#0F172A' }}>
                    Local Database
                  </div>
                  <div style={{ fontSize: 11, color: '#64748B', marginTop: 3 }}>
                    Browse Species &gt; Region &gt; Dataset hierarchy
                  </div>
                </div>
              </div>

              {/* Dynamic Panel per Selected Mode */}
              {sourceMode === 'files' && (
                <div
                  style={{
                    background: '#F8FAFC',
                    border: '1px solid #E2E8F0',
                    borderRadius: 6,
                    padding: 14,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div style={{ fontSize: 12 }}>
                      <strong>Step A (Optional):</strong> Select Reference FASTA (<code>.fa</code> / <code>.fasta</code>)
                      {pendingRefFile && (
                        <span style={{ color: '#059669', marginLeft: 8, fontWeight: 600 }}>
                          Selected: {pendingRefFile.name}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => refInputRef.current?.click()}
                    >
                      Choose Reference FASTA
                    </button>
                    <input
                      ref={refInputRef}
                      type="file"
                      accept=".fa,.fasta,.fna,.txt"
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        if (e.target.files?.[0]) setPendingRefFile(e.target.files[0]);
                      }}
                    />
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div style={{ fontSize: 12 }}>
                      <strong>Step B:</strong> Select Sanger trace files (<code>.ab1</code> / <code>.abi</code> / <code>.scf</code>)
                    </div>
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => ab1InputRef.current?.click()}
                    >
                      Open .ab1 Files
                    </button>
                    <input
                      ref={ab1InputRef}
                      type="file"
                      multiple
                      accept=".ab1,.abi,.scf"
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        if (e.target.files && e.target.files.length > 0) {
                          handleAb1FilesChosen(e.target.files);
                        }
                      }}
                    />
                  </div>
                </div>
              )}

              {sourceMode === 'folder' && (
                <div
                  style={{
                    background: '#F8FAFC',
                    border: '1px solid #E2E8F0',
                    borderRadius: 6,
                    padding: 14,
                  }}
                >
                  <div style={{ fontSize: 12, color: '#334155', marginBottom: 10, lineHeight: 1.5 }}>
                    Choose a folder containing your sequencing runs. All <code>.ab1</code> files will be opened automatically, and any <code>reference.fa</code> or <code>reference.fasta</code> inside will be loaded as the reference coordinate axis.
                  </div>
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={handleOpenFolderAction}
                  >
                    Choose Folder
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
                        handleFallbackFolderInput(e.target.files);
                      }
                    }}
                  />
                </div>
              )}

              {sourceMode === 'database' && (
                <div
                  style={{
                    background: '#F8FAFC',
                    border: '1px solid #E2E8F0',
                    borderRadius: 6,
                    padding: 14,
                  }}
                >
                  <div style={{ fontSize: 12, color: '#334155', marginBottom: 10, lineHeight: 1.5 }}>
                    Open the 3-tier Local Sequence Database Browser (<strong>Species &gt; Region &gt; Dataset</strong>) to switch between loci and auto-load region-specific reference FASTA files.
                  </div>
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => {
                      onClose();
                      onOpenDatabaseModal();
                    }}
                  >
                    Open Local Database Browser
                  </button>
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 18 }}>
                <button type="button" className="btn-secondary" onClick={() => setStep(1)}>
                  &larr; Back to Ploidy
                </button>
                <button type="button" className="btn-secondary" onClick={onClose}>
                  Close Wizard
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
