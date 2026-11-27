import { bindDirectoryForNotes } from '../utils/noteStorage';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildDbFromFileList,
  DbRegionNode,
  loadSavedDbHandle,
  LocalDbTree,
  saveSavedDbHandle,
  scanDirectoryHandleToDb,
} from '../utils/localDbAndVcf';

interface LocalDatabaseModalProps {
  open: boolean;
  onClose: () => void;
  onLoadDatasetFiles: (params: {
    ab1Files: File[];
    refFile: File | null;
    label: string;
  }) => Promise<void>;
}

export const LocalDatabaseModal: React.FC<LocalDatabaseModalProps> = ({
  open,
  onClose,
  onLoadDatasetFiles,
}) => {
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const [dbTree, setDbTree] = useState<LocalDbTree | null>(null);
  const [savedHandle, setSavedHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [selectedSpecies, setSelectedSpecies] = useState<string>('');
  const [selectedRegionId, setSelectedRegionId] = useState<string>('');
  const [checkedDatasetIds, setCheckedDatasetIds] = useState<Record<string, boolean>>({});
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [busyMsg, setBusyMsg] = useState<string>('');
  const [errMsg, setErrMsg] = useState<string>('');

  useEffect(() => {
    if (!open) return;
    loadSavedDbHandle().then((h) => {
      if (h) setSavedHandle(h);
    });
  }, [open]);

  const applyTree = (tree: LocalDbTree) => {
    setDbTree(tree);
    setErrMsg('');
    if (tree.species.length > 0) {
      const firstSp = tree.species[0];
      setSelectedSpecies(firstSp.name);
      if (firstSp.regions.length > 0) {
        const firstReg = firstSp.regions[0];
        setSelectedRegionId(firstReg.id);
        const initChecks: Record<string, boolean> = {};
        if (firstReg.datasets[0]) initChecks[firstReg.datasets[0].id] = true;
        setCheckedDatasetIds(initChecks);
      }
    }
  };

  const handlePickDatabaseRoot = async () => {
    setErrMsg('');
    if (typeof (window as any).showDirectoryPicker === 'function') {
      try {
        setBusyMsg('Scanning database directory...');
        const handle: FileSystemDirectoryHandle = await (window as any).showDirectoryPicker({
          mode: 'read',
        });
        await saveSavedDbHandle(handle);
        setSavedHandle(handle);
        const tree = await scanDirectoryHandleToDb(handle);
        applyTree(tree);
      } catch (e: any) {
        if (e?.name !== 'AbortError') {
          setErrMsg(e?.message || 'Unable to read selected directory.');
        }
      } finally {
        setBusyMsg('');
      }
    } else {
      folderInputRef.current?.click();
    }
  };

  const handleReconnectSaved = async () => {
    if (!savedHandle) return;
    setErrMsg('');
    try {
      setBusyMsg('Reconnecting to saved database folder...');
      const perm = await (savedHandle as any).requestPermission?.({ mode: 'read' });
      if (perm && perm !== 'granted') {
        setErrMsg('Permission denied for saved folder. Please choose the folder again.');
        return;
      }
      const tree = await scanDirectoryHandleToDb(savedHandle);
      applyTree(tree);
    } catch (e: any) {
      setErrMsg(e?.message || 'Failed to reconnect saved folder.');
    } finally {
      setBusyMsg('');
    }
  };

  const filteredSpecies = useMemo(() => {
    if (!dbTree) return [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return dbTree.species;
    return dbTree.species
      .map((sp) => {
        const spMatch = sp.name.toLowerCase().includes(q);
        const regions = sp.regions
          .map((reg) => {
            const regMatch = reg.regionName.toLowerCase().includes(q);
            const datasets = reg.datasets.filter(
              (ds) => spMatch || regMatch || ds.name.toLowerCase().includes(q)
            );
            if (spMatch || regMatch || datasets.length > 0) {
              return { ...reg, datasets };
            }
            return null;
          })
          .filter(Boolean) as DbRegionNode[];
        if (regions.length > 0) return { ...sp, regions };
        return null;
      })
      .filter(Boolean) as typeof dbTree.species;
  }, [dbTree, searchQuery]);

  const currentSpecies =
    filteredSpecies.find((s) => s.name === selectedSpecies) || filteredSpecies[0] || null;
  const currentRegion =
    currentSpecies?.regions.find((r) => r.id === selectedRegionId) ||
    currentSpecies?.regions[0] ||
    null;

  const handleOpenSelected = async (datasetsToLoad: DbRegionNode['datasets']) => {
    if (!currentRegion || datasetsToLoad.length === 0) return;
    setBusyMsg('Opening sequencing files & reference...');
    setErrMsg('');
    try {
      const ab1Arrays = await Promise.all(datasetsToLoad.map((d) => d.getAb1Files()));
      const allAb1 = ab1Arrays.flat();
      if (allAb1.length === 0) {
        setErrMsg('No .ab1 / .abi / .scf files found in selected dataset.');
        return;
      }
      const refFile = await currentRegion.getRefFile();
      const label = `${currentRegion.speciesName} > ${currentRegion.regionName} (${datasetsToLoad
        .map((d) => d.name)
        .join(', ')})`;
      await onLoadDatasetFiles({ ab1Files: allAb1, refFile, label });
      onClose();
    } catch (e: any) {
      setErrMsg(e?.message || 'Error opening dataset files.');
    } finally {
      setBusyMsg('');
    }
  };

  if (!open) return null;

  const selectedDatasets =
    currentRegion?.datasets.filter((d) => checkedDatasetIds[d.id]) || [];

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15, 23, 42, 0.45)',
        zIndex: 2100,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        style={{
          width: 'min(920px, 96vw)',
          maxHeight: '86vh',
          background: '#FFFFFF',
          borderRadius: 8,
          boxShadow: '0 20px 45px rgba(15, 23, 42, 0.25)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            padding: '12px 16px',
            borderBottom: '1px solid #E2E8F0',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            background: '#F8FAFC',
          }}
        >
          <div>
            <div style={{ fontWeight: 700, fontSize: 15, color: '#0F172A' }}>
              Local Sequence Database Browser
            </div>
            <div style={{ fontSize: 11, color: '#64748B', marginTop: 2 }}>
              3-tier hierarchy: Species &gt; Region (optional .fa / .fasta reference) &gt; Dataset
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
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

        <div
          style={{
            padding: '10px 16px',
            borderBottom: '1px solid #E2E8F0',
            display: 'flex',
            flexWrap: 'wrap',
            gap: 8,
            alignItems: 'center',
          }}
        >
          <button type="button" className="btn-primary" onClick={handlePickDatabaseRoot}>
            Select Database Location
          </button>

          {savedHandle && !dbTree && (
            <button type="button" className="btn-secondary" onClick={handleReconnectSaved}>
              Reopen &quot;{savedHandle.name}&quot;
            </button>
          )}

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
                applyTree(buildDbFromFileList(e.target.files));
              }
            }}
          />

          {dbTree && (
            <>
              <span
                style={{
                  fontSize: 12,
                  background: '#EFF6FF',
                  color: '#1D4ED8',
                  padding: '3px 8px',
                  borderRadius: 4,
                  fontWeight: 600,
                }}
              >
                Root: {dbTree.rootName}
              </span>
              <input
                type="text"
                placeholder="Search species / region / dataset..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{
                  marginLeft: 'auto',
                  padding: '4px 10px',
                  borderRadius: 4,
                  border: '1px solid #CBD5E1',
                  fontSize: 12,
                  width: 240,
                }}
              />
            </>
          )}
        </div>

        {busyMsg && (
          <div style={{ padding: '8px 16px', background: '#EFF6FF', color: '#1E40AF', fontSize: 12 }}>
            {busyMsg}
          </div>
        )}
        {errMsg && (
          <div style={{ padding: '8px 16px', background: '#FEF2F2', color: '#B91C1C', fontSize: 12 }}>
            {errMsg}
          </div>
        )}

        {!dbTree ? (
          <div style={{ padding: 24, fontSize: 13, color: '#475569', lineHeight: 1.7 }}>
            <p style={{ marginTop: 0 }}>
              <strong>Select a root folder on your computer or mounted drive</strong> (all files are read locally in your browser; nothing is transmitted to any server):
            </p>
            <pre
              style={{
                background: '#F8FAFC',
                border: '1px solid #E2E8F0',
                borderRadius: 6,
                padding: 12,
                fontSize: 12,
                color: '#1E293B',
              }}
            >
{`Database_Root/
├── Species_1/
│   ├── Region_1/
│   │   ├── reference.fa          <-- Place .fa/.fasta here to auto-load as Reference
│   │   ├── Dataset_1/            <-- Contains .ab1 sequencing files
│   │   └── Dataset_2/
│   └── Region_2/
└── Species_2/`}
            </pre>
          </div>
        ) : filteredSpecies.length === 0 ? (
          <div style={{ padding: 24, textAlign: 'center', color: '#64748B', fontSize: 13 }}>
            No matching species, regions, or datasets found.
          </div>
        ) : (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1.1fr 1.5fr',
              flex: 1,
              minHeight: 300,
              overflow: 'hidden',
            }}
          >
            <div style={{ borderRight: '1px solid #E2E8F0', overflowY: 'auto', padding: 10 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: '#64748B', marginBottom: 6 }}>
                1. SPECIES
              </div>
              {filteredSpecies.map((sp) => {
                const active = currentSpecies?.name === sp.name;
                return (
                  <div
                    key={sp.name}
                    onClick={() => {
                      setSelectedSpecies(sp.name);
                      const firstReg = sp.regions[0];
                      if (firstReg) {
                        setSelectedRegionId(firstReg.id);
                        const nextChecks: Record<string, boolean> = {};
                        if (firstReg.datasets[0]) nextChecks[firstReg.datasets[0].id] = true;
                        setCheckedDatasetIds(nextChecks);
                      }
                    }}
                    style={{
                      padding: '7px 10px',
                      borderRadius: 5,
                      cursor: 'pointer',
                      fontSize: 13,
                      fontWeight: active ? 600 : 400,
                      background: active ? '#EFF6FF' : 'transparent',
                      color: active ? '#1D4ED8' : '#1E293B',
                      marginBottom: 2,
                    }}
                  >
                    {sp.name}
                  </div>
                );
              })}
            </div>

            <div style={{ borderRight: '1px solid #E2E8F0', overflowY: 'auto', padding: 10 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: '#64748B', marginBottom: 6 }}>
                2. REGION / LOCUS
              </div>
              {currentSpecies?.regions.map((reg) => {
                const active = currentRegion?.id === reg.id;
                return (
                  <div
                    key={reg.id}
                    onClick={() => {
                      setSelectedRegionId(reg.id);
                      const nextChecks: Record<string, boolean> = {};
                      if (reg.datasets[0]) nextChecks[reg.datasets[0].id] = true;
                      setCheckedDatasetIds(nextChecks);
                    }}
                    style={{
                      padding: '7px 10px',
                      borderRadius: 5,
                      cursor: 'pointer',
                      fontSize: 13,
                      background: active ? '#EFF6FF' : 'transparent',
                      color: active ? '#1D4ED8' : '#1E293B',
                      marginBottom: 4,
                    }}
                  >
                    <div style={{ fontWeight: active ? 600 : 500 }}>{reg.regionName}</div>
                    <div style={{ fontSize: 11, color: reg.refFileName ? '#059669' : '#94A3B8', marginTop: 2 }}>
                      {reg.refFileName ? `Ref: ${reg.refFileName}` : 'No .fa/.fasta (use Consensus)'}
                    </div>
                  </div>
                );
              })}
            </div>

            <div style={{ overflowY: 'auto', padding: 10, display: 'flex', flexDirection: 'column' }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: '#64748B', marginBottom: 6 }}>
                3. DATASETS (Open single or merge multiple)
              </div>
              <div style={{ flex: 1 }}>
                {currentRegion?.datasets.map((ds) => {
                  const checked = Boolean(checkedDatasetIds[ds.id]);
                  return (
                    <div
                      key={ds.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '6px 8px',
                        borderRadius: 5,
                        border: checked ? '1px solid #93C5FD' : '1px solid #E2E8F0',
                        background: checked ? '#F0F9FF' : '#FFFFFF',
                        marginBottom: 6,
                        fontSize: 12,
                      }}
                    >
                      <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', flex: 1, minWidth: 0, overflow: 'hidden' }}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setCheckedDatasetIds((prev) => ({ ...prev, [ds.id]: e.target.checked }))
                          }
                        />
                        <span style={{ fontWeight: 600, wordBreak: 'break-all' }}>{ds.name}</span>
                        <span style={{ color: '#64748B', whiteSpace: 'nowrap', flexShrink: 0 }}>({ds.ab1Count} files)</span>
                      </label>
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ padding: '2px 8px', fontSize: 11, flexShrink: 0, marginLeft: 6 }}
                        onClick={() => handleOpenSelected([ds])}
                      >
                        Open
                      </button>
                    </div>
                  );
                })}
              </div>

              {currentRegion && currentRegion.datasets.length > 0 && (
                <div style={{ borderTop: '1px solid #E2E8F0', paddingTop: 8, marginTop: 8 }}>
                  <button
                    type="button"
                    className="btn-primary"
                    style={{ width: '100%' }}
                    disabled={selectedDatasets.length === 0}
                    onClick={() => handleOpenSelected(selectedDatasets)}
                  >
                    Open {selectedDatasets.length} Selected Dataset(s)
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
