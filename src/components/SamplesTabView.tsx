import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useAnalysisStore } from '../store/analysisStore';
import { estimatePloidyForRead } from '../core/variantCaller';
import { getSampleNote, setSampleNote, subscribeNotes } from '../utils/noteStorage';
import { FlatDatabaseDataset } from '../types/sanger';

interface HeaderHelpProps {
  label: string;
  tip: string;
  align?: 'left' | 'center' | 'right';
}

const HeaderWithTip: React.FC<HeaderHelpProps> = ({ label, tip, align = 'center' }) => (
  <span
    title={tip}
    style={{
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: align === 'left' ? 'flex-start' : align === 'right' ? 'flex-end' : 'center',
      gap: 4,
      cursor: 'help',
      userSelect: 'none',
      whiteSpace: 'nowrap',
    }}
  >
    <span>{label}</span>
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: 14,
        height: 14,
        borderRadius: '50%',
        background: '#E2E8F0',
        color: '#475569',
        fontSize: 10,
        fontWeight: 700,
        lineHeight: 1,
        flexShrink: 0,
      }}
    >
      ?
    </span>
  </span>
);

export interface SamplesTabViewProps {
  onAddLocalFiles?: (files: File[]) => Promise<void>;
  onAddLocalFolder?: () => Promise<boolean | void>;
  onAddLocalFolderFallback?: (files: File[]) => Promise<void>;
  onReplaceReferenceFasta?: (file: File) => Promise<void>;
  onClearReferenceFasta?: () => void;
  onRemoveSelectedSamples?: (ids: string[]) => void;
  onClearAllSamples?: () => void;
  onPickDatabaseRoot?: () => Promise<void>;
  onSelectDatabaseDataset?: (ds: FlatDatabaseDataset) => Promise<void>;
  onSwitchSourceMode?: (target: 'local' | 'database') => void;
  onRestoreRecoveredSession?: () => Promise<void>;
}

export const SamplesTabView: React.FC<SamplesTabViewProps> = ({
  onAddLocalFiles,
  onAddLocalFolder,
  onAddLocalFolderFallback,
  onReplaceReferenceFasta,
  onClearReferenceFasta,
  onRemoveSelectedSamples,
  onClearAllSamples,
  onPickDatabaseRoot,
  onSelectDatabaseDataset,
  onSwitchSourceMode,
  onRestoreRecoveredSession,
}) => {
  const sourceMode = useAnalysisStore((s) => s.sourceMode);
  const samples = useAnalysisStore((s) => s.samples);
  const alignment = useAnalysisStore((s) => s.alignment);
  const cores = useAnalysisStore((s) => s.cores);
  const settings = useAnalysisStore((s) => s.settings);
  const fastaName = useAnalysisStore((s) => s.fastaName);
  const dbRootName = useAnalysisStore((s) => s.dbRootName);
  const dbDatasets = useAnalysisStore((s) => s.dbDatasets);
  const activeDatasetId = useAnalysisStore((s) => s.activeDatasetId);
  const recoveryBanner = useAnalysisStore((s) => s.recoveryBanner);
  const ploidyEstimates = useAnalysisStore((s) => (s as any).ploidyEstimates);

  const updateSampleBio = useAnalysisStore((s) => s.updateSampleBio);
  const updateSampleDisplayOnly = useAnalysisStore((s) => s.updateSampleDisplayOnly);
  const selectAllSamples = useAnalysisStore((s) => s.selectAllSamples);
  const reorderSamples = useAnalysisStore((s) => s.reorderSamples);
  const sortSamplesBySimilarity = useAnalysisStore((s) => s.sortSamplesBySimilarity);
  const sortSamplesAZ = useAnalysisStore((s) => s.sortSamplesAZ);
  const reverseSamplesOrder = useAnalysisStore((s) => s.reverseSamplesOrder);
  const trimCommonPrefixSuffix = useAnalysisStore((s) => s.trimCommonPrefixSuffix);
  const resetSampleNames = useAnalysisStore((s) => s.resetSampleNames);
  const findReplaceSampleNames = useAnalysisStore((s) => s.findReplaceSampleNames);

  const addFilesInputRef = useRef<HTMLInputElement | null>(null);
  const addFolderInputRef = useRef<HTMLInputElement | null>(null);
  const refFastaInputRef = useRef<HTMLInputElement | null>(null);

  const [dbSearch, setDbSearch] = useState('');
  const [orderAction, setOrderAction] = useState<'similarity' | 'az' | 'reverse'>('similarity');
  const [renameOpen, setRenameOpen] = useState(false);
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [useRegex, setUseRegex] = useState(false);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);

  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [, setNoteRevision] = useState(0);

  const getOriginalFileName = (s: any): string => {
    const core = cores?.[s.id] as any;
    return s.file || s.fileName || s.origName || core?.fileName || core?.name || s.name || '';
  };

  useEffect(() => {
    return subscribeNotes(() => {
      setNoteRevision((n) => n + 1);
      setNoteDrafts((prev) => {
        const next = { ...prev };
        samples.forEach((s) => {
          const fname = getOriginalFileName(s);
          const stored = getSampleNote(fname);
          if (stored && !next[fname]) {
            next[fname] = stored;
          }
        });
        return next;
      });
    });
  }, [samples]);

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

  const activeDsIdx = useMemo(
    () => filteredDatasets.findIndex((d) => d.id === activeDatasetId),
    [filteredDatasets, activeDatasetId]
  );

  const handleOrderChange = (val: 'similarity' | 'az' | 'reverse') => {
    setOrderAction(val);
    if (val === 'similarity') sortSamplesBySimilarity();
    else if (val === 'az') sortSamplesAZ();
    else if (val === 'reverse') reverseSamplesOrder();
  };

  const selectedSampleIds = useMemo(
    () => samples.filter((s) => s.sel).map((s) => s.id),
    [samples]
  );
  const allSelected = samples.length > 0 && samples.every((s) => s.sel);
  const allShown = samples.length > 0 && samples.every((s) => s.use);

  const toggleAllShow = (checked: boolean) => {
    samples.forEach((s) => {
      if (s.use !== checked) updateSampleBio(s.id, { use: checked });
    });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* Session Recovery Banner (F5 / Re-authorization) */}
      {recoveryBanner && (
        <div
          style={{
            background: '#FEF3C7',
            border: '1px solid #F59E0B',
            borderRadius: 8,
            padding: '10px 14px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ fontSize: 12, color: '#92400E', fontWeight: 500 }}>
            {recoveryBanner}
          </div>
          {onRestoreRecoveredSession && (
            <button
              type="button"
              className="btn-primary"
              style={{ fontSize: 12, padding: '5px 12px', fontWeight: 600 }}
              onClick={() => void onRestoreRecoveredSession()}
            >
              Restore Folder / File Access
            </button>
          )}
        </div>
      )}

      {/* DATA SOURCE MANAGEMENT PANEL (Mutually Exclusive Local Files vs Database Mode) */}
      <div
        style={{
          background: '#FFFFFF',
          border: '1px solid #CBD5E1',
          borderRadius: 8,
          padding: '10px 14px',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 13, fontWeight: 700, color: '#0F172A' }}>
              Data Source Management
            </span>
            <span
              style={{
                fontSize: 11,
                fontWeight: 600,
                padding: '2px 8px',
                borderRadius: 4,
                background: sourceMode === 'database' ? '#EFF6FF' : '#F0FDF4',
                color: sourceMode === 'database' ? '#1D4ED8' : '#15803D',
                border: '1px solid rgba(15,23,42,0.08)',
              }}
            >
              {sourceMode === 'database' ? 'Database Mode' : 'Local Files Mode'}
            </span>
          </div>

          {onSwitchSourceMode && (
            <button
              type="button"
              className="btn-secondary"
              style={{ fontSize: 12, padding: '4px 10px' }}
              onClick={() =>
                onSwitchSourceMode(sourceMode === 'database' ? 'local' : 'database')
              }
            >
              Switch to {sourceMode === 'database' ? 'Local Files Mode' : 'Database Mode'}
            </button>
          )}
        </div>

        {sourceMode === 'database' ? (
          /* DATABASE MODE BROWSER BAR */
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              background: '#F8FAFC',
              padding: '10px 12px',
              borderRadius: 6,
              border: '1px solid #E2E8F0',
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              <button
                type="button"
                className="btn-secondary"
                style={{ fontSize: 12, padding: '5px 10px', fontWeight: 600 }}
                onClick={() => onPickDatabaseRoot && void onPickDatabaseRoot()}
              >
                {dbRootName ? `DB Root: ${dbRootName} (Change)` : 'Select Database Root Folder'}
              </button>

              <input
                type="text"
                placeholder="Search dataset, region, or reference..."
                value={dbSearch}
                onChange={(e) => setDbSearch(e.target.value)}
                style={{
                  padding: '5px 8px',
                  fontSize: 12,
                  borderRadius: 5,
                  border: '1px solid #CBD5E1',
                  width: 230,
                }}
              />

              <select
                value={activeDatasetId || ''}
                disabled={filteredDatasets.length === 0}
                onChange={(e) => {
                  const ds = filteredDatasets.find((d) => d.id === e.target.value);
                  if (ds && onSelectDatabaseDataset) {
                    void onSelectDatabaseDataset(ds);
                  }
                }}
                style={{
                  padding: '5px 8px',
                  fontSize: 12,
                  borderRadius: 5,
                  border: '1px solid #CBD5E1',
                  minWidth: 260,
                  maxWidth: 420,
                  background: '#FFFFFF',
                }}
              >
                {filteredDatasets.length === 0 ? (
                  <option value="">No datasets available</option>
                ) : (
                  filteredDatasets.map((ds) => (
                    <option key={ds.id} value={ds.id}>
                      [{ds.regionName}] {ds.datasetName} ({ds.ab1Count} .ab1)
                    </option>
                  ))
                )}
              </select>

              <button
                type="button"
                className="btn-secondary"
                style={{ fontSize: 12, padding: '4px 8px' }}
                disabled={activeDsIdx <= 0}
                onClick={() => {
                  const prev = filteredDatasets[activeDsIdx - 1];
                  if (prev && onSelectDatabaseDataset) void onSelectDatabaseDataset(prev);
                }}
                title="Previous dataset"
              >
                ◀ Prev Dataset
              </button>

              <button
                type="button"
                className="btn-secondary"
                style={{ fontSize: 12, padding: '4px 8px' }}
                disabled={activeDsIdx < 0 || activeDsIdx >= filteredDatasets.length - 1}
                onClick={() => {
                  const next = filteredDatasets[activeDsIdx + 1];
                  if (next && onSelectDatabaseDataset) void onSelectDatabaseDataset(next);
                }}
                title="Next dataset"
              >
                Next Dataset ▶
              </button>
            </div>

            {activeDsIdx >= 0 && filteredDatasets[activeDsIdx] && (
              <div style={{ fontSize: 11, color: '#475569', display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                <span>
                  <strong>Region:</strong> {filteredDatasets[activeDsIdx].regionName}
                </span>
                <span>
                  <strong>Dataset:</strong> {filteredDatasets[activeDsIdx].datasetName}
                </span>
                <span>
                  <strong>Samples:</strong> {filteredDatasets[activeDsIdx].ab1Count} trace(s)
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <strong>Reference FASTA:</strong>{' '}
                  <span style={{ color: fastaName ? '#059669' : '#64748B', fontWeight: 600 }}>
                    {fastaName || filteredDatasets[activeDsIdx].refFileName || 'None (Auto Consensus)'}
                  </span>
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ fontSize: 11, padding: '2px 7px' }}
                    onClick={() => refFastaInputRef.current?.click()}
                  >
                    {fastaName ? 'Replace FASTA' : 'Load FASTA'}
                  </button>
                </span>
              </div>
            )}
          </div>
        ) : (
          /* LOCAL FILES MODE ACTION BAR (Accumulative Add, Remove Selected, Clear All, Reference FASTA) */
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              background: '#F8FAFC',
              padding: '8px 12px',
              borderRadius: 6,
              border: '1px solid #E2E8F0',
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className="btn-primary"
                style={{ fontSize: 12, padding: '5px 10px', fontWeight: 600 }}
                onClick={() => addFilesInputRef.current?.click()}
              >
                + Add Files
              </button>
              <input
                ref={addFilesInputRef}
                type="file"
                multiple
                accept=".ab1,.abi,.scf"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const files = e.target.files ? Array.from(e.target.files) : [];
                  e.target.value = '';
                  if (files.length > 0 && onAddLocalFiles) void onAddLocalFiles(files);
                }}
              />

              <button
                type="button"
                className="btn-secondary"
                style={{ fontSize: 12, padding: '5px 10px' }}
                onClick={async () => {
                  if (onAddLocalFolder) {
                    const handled = await onAddLocalFolder();
                    if (handled === false) {
                      addFolderInputRef.current?.click();
                    }
                  } else {
                    addFolderInputRef.current?.click();
                  }
                }}
              >
                + Add Folder
              </button>
              <input
                ref={addFolderInputRef}
                type="file"
                multiple
                // @ts-ignore
                webkitdirectory=""
                directory=""
                style={{ display: 'none' }}
                onChange={(e) => {
                  const files = e.target.files ? Array.from(e.target.files) : [];
                  e.target.value = '';
                  if (files.length > 0 && onAddLocalFolderFallback) {
                    void onAddLocalFolderFallback(files);
                  }
                }}
              />

              <button
                type="button"
                className="btn-secondary"
                style={{ fontSize: 12, padding: '5px 10px' }}
                disabled={selectedSampleIds.length === 0}
                onClick={() => onRemoveSelectedSamples && onRemoveSelectedSamples(selectedSampleIds)}
              >
                Remove Selected ({selectedSampleIds.length})
              </button>

              <button
                type="button"
                className="btn-secondary"
                style={{ fontSize: 12, padding: '5px 10px', color: '#B91C1C' }}
                disabled={samples.length === 0}
                onClick={() => onClearAllSamples && onClearAllSamples()}
              >
                Clear All
              </button>
            </div>

            {/* Reference FASTA Management */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ fontSize: 11, color: '#475569' }}>
                Reference FASTA:{' '}
                <strong style={{ color: fastaName ? '#059669' : '#64748B' }}>
                  {fastaName || 'None (Auto Consensus)'}
                </strong>
              </span>
              <button
                type="button"
                className="btn-secondary"
                style={{ fontSize: 11, padding: '3px 8px' }}
                onClick={() => refFastaInputRef.current?.click()}
              >
                {fastaName ? 'Replace FASTA' : 'Load FASTA'}
              </button>
              <input
                ref={refFastaInputRef}
                type="file"
                accept=".fa,.fasta,.fna,.txt"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f && onReplaceReferenceFasta) void onReplaceReferenceFasta(f);
                }}
              />
              {fastaName && onClearReferenceFasta && (
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ fontSize: 11, padding: '3px 7px' }}
                  onClick={onClearReferenceFasta}
                >
                  Clear
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {samples.length === 0 ? (
        <div
          style={{
            padding: 28,
            background: '#FFFFFF',
            border: '1px dashed #CBD5E1',
            borderRadius: 8,
            color: '#64748B',
            fontSize: 13,
            textAlign: 'center',
          }}
        >
          No samples in the current session. Use the buttons above to add .ab1 files, a folder, or select a database dataset.
        </div>
      ) : (
        <>
          {/* Sample Ordering & Rename Toolbar */}
          <div
            style={{
              background: '#FFFFFF',
              border: '1px solid #E2E8F0',
              borderRadius: 8,
              padding: '8px 12px',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 16,
              }}
            >
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 20 }}>
                {/* Group 1: Order */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ fontSize: 12, fontWeight: 600, color: '#334155' }}>Order:</span>
                  <select
                    value={orderAction}
                    onChange={(e) => handleOrderChange(e.target.value as 'similarity' | 'az' | 'reverse')}
                    style={{
                      padding: '4px 8px',
                      borderRadius: 5,
                      border: '1px solid #CBD5E1',
                      fontSize: 12,
                      background: '#F8FAFC',
                      color: '#0F172A',
                    }}
                  >
                    <option value="similarity">Order by similarity</option>
                    <option value="az">Sort A→Z</option>
                    <option value="reverse">Reverse order</option>
                  </select>
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ padding: '4px 9px', fontSize: 12 }}
                    onClick={() => handleOrderChange(orderAction)}
                    title="Re-apply selected ordering"
                  >
                    Apply
                  </button>
                </div>

                {/* Group 2: Rename */}
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                  <span style={{ fontSize: 12, fontWeight: 600, color: '#334155', marginRight: 2 }}>
                    Rename:
                  </span>
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ padding: '4px 9px', fontSize: 12 }}
                    onClick={trimCommonPrefixSuffix}
                    title="Remove shared prefix and suffix across sample names"
                  >
                    Trim prefix/suffix
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ padding: '4px 9px', fontSize: 12 }}
                    onClick={() => setRenameOpen((v) => !v)}
                  >
                    {renameOpen ? 'Hide Find & Replace' : 'Find & Replace'}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ padding: '4px 9px', fontSize: 12 }}
                    onClick={resetSampleNames}
                    title="Restore original file names"
                  >
                    Reset
                  </button>
                </div>
              </div>

              <div style={{ fontSize: 12, color: '#475569' }}>
                Showing <strong>{samples.filter((s) => s.use).length}</strong> / {samples.length} sample(s)
              </div>
            </div>

            {renameOpen && (
              <div
                style={{
                  borderTop: '1px solid #E2E8F0',
                  paddingTop: 8,
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: 12,
                }}
              >
                <input
                  type="text"
                  placeholder="Find pattern..."
                  value={findText}
                  onChange={(e) => setFindText(e.target.value)}
                  style={{ padding: '4px 8px', borderRadius: 4, border: '1px solid #CBD5E1', width: 170 }}
                />
                <input
                  type="text"
                  placeholder="Replace with..."
                  value={replaceText}
                  onChange={(e) => setReplaceText(e.target.value)}
                  style={{ padding: '4px 8px', borderRadius: 4, border: '1px solid #CBD5E1', width: 170 }}
                />
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: '#475569' }}>
                  <input
                    type="checkbox"
                    checked={useRegex}
                    onChange={(e) => setUseRegex(e.target.checked)}
                  />
                  Regex
                </label>
                <button
                  type="button"
                  className="btn-primary"
                  style={{ padding: '4px 10px', fontSize: 12 }}
                  disabled={!findText}
                  onClick={() => findReplaceSampleNames(findText, replaceText, useRegex)}
                >
                  Replace all
                </button>
              </div>
            )}
          </div>

          {/* Main Sample Table */}
          <div
            style={{
              background: '#FFFFFF',
              border: '1px solid #E2E8F0',
              borderRadius: 8,
              overflowX: 'auto',
            }}
          >
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', color: '#334155' }}>
                  <th style={{ padding: '8px 6px', width: 34, textAlign: 'center' }}>
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={(e) => selectAllSamples(e.target.checked)}
                      title="Select / deselect rows for batch removal"
                    />
                  </th>
                  <th
                    style={{ padding: '8px 6px', width: 42, textAlign: 'center', whiteSpace: 'nowrap' }}
                    title="Drag the # handle to reorder rows"
                  >
                    #
                  </th>
                  <th style={{ padding: '8px 8px', width: 70, textAlign: 'center' }}>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <input
                        type="checkbox"
                        checked={allShown}
                        onChange={(e) => toggleAllShow(e.target.checked)}
                        title="Toggle all samples"
                      />
                      <HeaderWithTip
                        label="Show"
                        tip="Include sample in alignment, consensus calling, variant detection, and plots."
                      />
                    </div>
                  </th>
                  <th style={{ padding: '8px 8px', width: 64, textAlign: 'center' }}>
                    <HeaderWithTip
                      label="Ctrl"
                      tip="Ctrl = control sample(s) defining REF allele."
                    />
                  </th>
                  <th style={{ padding: '8px 10px', textAlign: 'left', width: 260, minWidth: 210 }}>
                    <HeaderWithTip
                      label="Display name"
                      align="left"
                      tip="Editable sample name shown in plots and exported tables."
                    />
                  </th>
                  <th style={{ padding: '8px 10px', textAlign: 'left', width: 190, minWidth: 150 }}>
                    <HeaderWithTip
                      label="Filename"
                      align="left"
                      tip="Original .ab1 / .abi / .scf trace file name."
                    />
                  </th>
                  <th style={{ padding: '8px 8px', width: 80, textAlign: 'center' }}>
                    <HeaderWithTip
                      label="Ploidy"
                      tip="Ploidy = copies per genome."
                    />
                  </th>
                  <th style={{ padding: '8px 8px', width: 64, textAlign: 'center' }}>
                    <HeaderWithTip
                      label="Est."
                      tip="Est. = program estimate from second/main peak ratios; ? = too little evidence."
                    />
                  </th>
                  <th style={{ padding: '8px 8px', width: 64, textAlign: 'center' }}>
                    <HeaderWithTip
                      label="Strand"
                      tip="Alignment orientation relative to reference/consensus (+ forward, - reverse complement)."
                    />
                  </th>
                  <th style={{ padding: '8px 10px', textAlign: 'left', width: '100%', minWidth: 180 }}>
                    <HeaderWithTip
                      label="Note"
                      align="left"
                      tip="Sample annotation automatically saved to the source folder (.sanger_notes.json) and restored when reopened."
                    />
                  </th>
                </tr>
              </thead>
              <tbody>
                {samples.map((s, idx) => {
                  const rd = alignment?.reads?.[s.id] as any;
                  const origFileName = getOriginalFileName(s);
                  const strandStr = rd
                    ? rd.flipped || rd.rc || rd.revComp || rd.isReverse || rd.strand === '-'
                      ? '-'
                      : '+'
                    : '-';

                  let rawEst: number | null | undefined =
                    (s as any).ploidyEst ??
                    (s as any).estimatedPloidy ??
                    (s as any).estPloidy ??
                    (s as any).est ??
                    ploidyEstimates?.[s.id];

                  if ((rawEst === undefined || rawEst === null) && rd) {
                    try {
                      rawEst = estimatePloidyForRead(rd, settings?.trim5 ?? 40, settings?.trim3 ?? 30);
                    } catch {
                      rawEst = null;
                    }
                  }

                  const estDisplay =
                    typeof rawEst === 'number' && !Number.isNaN(rawEst) && rawEst > 0
                      ? `${rawEst}`
                      : '?';

                  const noteVal =
                    noteDrafts[origFileName] !== undefined
                      ? noteDrafts[origFileName]
                      : getSampleNote(origFileName);

                  return (
                    <tr
                      key={s.id}
                      onDragOver={(e) => {
                        if (dragIdx !== null) {
                          e.preventDefault();
                          setDragOverIdx(idx);
                        }
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (dragIdx !== null && dragIdx !== idx) {
                          reorderSamples(dragIdx, idx);
                        }
                        setDragIdx(null);
                        setDragOverIdx(null);
                      }}
                      style={{
                        borderBottom: '1px solid #F1F5F9',
                        borderTop: dragOverIdx === idx && dragIdx !== idx ? '2px solid #2563EB' : undefined,
                        background: s.sel ? '#EFF6FF' : s.use ? '#FFFFFF' : '#F8FAFC',
                        opacity: s.use ? 1 : 0.65,
                      }}
                    >
                      <td style={{ padding: '6px', textAlign: 'center' }}>
                        <input
                          type="checkbox"
                          checked={Boolean(s.sel)}
                          onChange={(e) => updateSampleDisplayOnly(s.id, { sel: e.target.checked })}
                        />
                      </td>

                      <td
                        draggable
                        onDragStart={(e) => {
                          setDragIdx(idx);
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/plain', String(idx));
                        }}
                        onDragEnd={() => {
                          setDragIdx(null);
                          setDragOverIdx(null);
                        }}
                        title="Drag here to reorder row"
                        style={{
                          padding: '6px',
                          textAlign: 'center',
                          color: '#64748B',
                          cursor: 'grab',
                          userSelect: 'none',
                          fontWeight: 600,
                          whiteSpace: 'nowrap',
                        }}
                      >
                        ⠿ {idx + 1}
                      </td>

                      <td style={{ padding: '6px 8px', textAlign: 'center' }}>
                        <input
                          type="checkbox"
                          checked={Boolean(s.use)}
                          onChange={(e) => updateSampleBio(s.id, { use: e.target.checked })}
                        />
                      </td>

                      <td style={{ padding: '6px 8px', textAlign: 'center' }}>
                        <input
                          type="checkbox"
                          checked={Boolean(s.ctl)}
                          onChange={(e) => updateSampleBio(s.id, { ctl: e.target.checked })}
                        />
                      </td>

                      <td style={{ padding: '6px 10px', width: 260, minWidth: 210 }}>
                        <input
                          type="text"
                          value={s.name}
                          onChange={(e) => updateSampleDisplayOnly(s.id, { name: e.target.value })}
                          style={{
                            width: '100%',
                            padding: '3px 6px',
                            borderRadius: 4,
                            border: '1px solid #E2E8F0',
                            background: '#FFFFFF',
                            fontSize: 12,
                            fontWeight: s.ctl ? 600 : 400,
                            color: '#0F172A',
                          }}
                          onFocus={(e) => (e.currentTarget.style.borderColor = '#3B82F6')}
                          onBlur={(e) => (e.currentTarget.style.borderColor = '#E2E8F0')}
                        />
                      </td>

                      <td
                        style={{
                          padding: '6px 10px',
                          width: 190,
                          minWidth: 150,
                          maxWidth: 230,
                          color: s.missingFile ? '#DC2626' : '#64748B',
                          fontSize: 11,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                        title={s.relativePath || origFileName}
                      >
                        {origFileName}
                        {s.missingFile && ' (Missing)'}
                      </td>

                      <td style={{ padding: '6px 8px', textAlign: 'center' }}>
                        <input
                          type="number"
                          min={1}
                          max={16}
                          value={s.ploidy ?? 2}
                          onChange={(e) =>
                            updateSampleBio(s.id, { ploidy: Math.max(1, Number(e.target.value) || 2) })
                          }
                          style={{
                            width: 50,
                            padding: '3px 5px',
                            borderRadius: 4,
                            border: '1px solid #CBD5E1',
                            textAlign: 'center',
                            fontSize: 12,
                          }}
                        />
                      </td>

                      <td
                        style={{
                          padding: '6px 8px',
                          textAlign: 'center',
                          color: estDisplay === '?' ? '#94A3B8' : '#0369A1',
                          fontWeight: 600,
                        }}
                      >
                        {estDisplay}
                      </td>

                      <td style={{ padding: '6px 8px', textAlign: 'center', color: '#475569' }}>
                        {strandStr}
                      </td>

                      <td style={{ padding: '6px 10px', width: '100%' }}>
                        <input
                          type="text"
                          placeholder="Add note..."
                          value={noteVal}
                          onChange={(e) => {
                            const val = e.target.value;
                            setNoteDrafts((prev) => ({ ...prev, [origFileName]: val }));
                          }}
                          onBlur={(e) => {
                            void setSampleNote(origFileName, e.target.value);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.currentTarget.blur();
                            }
                          }}
                          style={{
                            width: '100%',
                            padding: '3px 8px',
                            borderRadius: 4,
                            border: '1px solid #E2E8F0',
                            background: noteVal ? '#FFFBEB' : '#FFFFFF',
                            fontSize: 12,
                            color: '#1E293B',
                          }}
                          onFocus={(e) => (e.currentTarget.style.borderColor = '#3B82F6')}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
};
