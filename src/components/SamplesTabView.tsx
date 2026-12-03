import React, { useState } from 'react';
import { useAnalysisStore } from '../store/analysisStore';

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
      }}
    >
      ?
    </span>
  </span>
);

export type OrderOption = 'custom' | 'similarity' | 'az' | 'reverse';

export interface SamplesTabViewProps {
  onAddLocalFiles?: (files: File[]) => Promise<void>;
  onAddLocalFolder?: () => Promise<boolean>;
  onAddLocalFolderFallback?: (files: File[]) => Promise<void>;
  onRestoreRecoveredSession?: () => Promise<void>;
  [key: string]: any;
}

export const SamplesTabView: React.FC<SamplesTabViewProps> = () => {
  const samples = useAnalysisStore((s) => s.samples);
  const alignment = useAnalysisStore((s) => s.alignment);
  const cores = useAnalysisStore((s) => s.cores);
  const updateSampleBio = useAnalysisStore((s) => s.updateSampleBio);
  const updateSampleDisplayOnly = useAnalysisStore((s) => s.updateSampleDisplayOnly);
  const reorderSamples = useAnalysisStore((s) => s.reorderSamples);
  const sortSamplesBySimilarity = useAnalysisStore((s) => s.sortSamplesBySimilarity);
  const sortSamplesAZ = useAnalysisStore((s) => s.sortSamplesAZ);
  const reverseSamplesOrder = useAnalysisStore((s) => s.reverseSamplesOrder);
  const trimCommonPrefixSuffix = useAnalysisStore((s) => s.trimCommonPrefixSuffix);
  const resetSampleNames = useAnalysisStore((s) => s.resetSampleNames);
  const findReplaceSampleNames = useAnalysisStore((s) => s.findReplaceSampleNames);

  // Default is 'custom' (Custom (Manual)); selecting any preset applies immediately without an Apply button
  const [orderAction, setOrderAction] = useState<OrderOption>('custom');
  const [renameOpen, setRenameOpen] = useState(false);
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [useRegex, setUseRegex] = useState(false);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);

  const handleOrderChange = (val: OrderOption) => {
    setOrderAction(val);
    if (val === 'similarity') sortSamplesBySimilarity();
    else if (val === 'az') sortSamplesAZ();
    else if (val === 'reverse') reverseSamplesOrder();
  };

  const allShown = samples.length > 0 && samples.every((s) => s.use);
  const toggleAllShow = (checked: boolean) => {
    samples.forEach((s) => {
      if (s.use !== checked) updateSampleBio(s.id, { use: checked });
    });
  };

  if (samples.length === 0) {
    return (
      <div style={{ padding: 24, color: '#64748B', fontSize: 13 }}>
        No samples loaded yet. Open .ab1 files, a folder, or a dataset from the sidebar to begin.
      </div>
    );
  }

  const getOriginalFileName = (s: any): string => {
    const core = cores?.[s.id] as any;
    return s.file || s.fileName || s.origName || core?.fileName || core?.name || s.name || '';
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* Top Toolbar: Order (instant apply, no Apply button) & Rename */}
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
            gap: 10,
          }}
        >
          {/* Left: Order selector */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: '#334155' }}>Order:</span>
            <select
              value={orderAction}
              onChange={(e) => handleOrderChange(e.target.value as OrderOption)}
              style={{
                padding: '4px 8px',
                borderRadius: 5,
                border: '1px solid #CBD5E1',
                fontSize: 12,
                background: '#F8FAFC',
                color: '#0F172A',
              }}
            >
              <option value="custom">Custom (Manual)</option>
              <option value="similarity">Order by similarity</option>
              <option value="az">Sort A→Z</option>
              <option value="reverse">Reverse order</option>
            </select>
          </div>

          {/* Right: Rename tools */}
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

        {/* Expandable Find & Replace Row */}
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
              <th
                style={{ padding: '8px 6px', width: 48, textAlign: 'center', whiteSpace: 'nowrap' }}
                title="Drag the ⠿ handle to reorder rows"
              >
                ⠿ #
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
              <th style={{ padding: '8px 10px', textAlign: 'left', width: 200, minWidth: 160 }}>
                <HeaderWithTip
                  label="File"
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
              <th style={{ padding: '8px 8px', width: 68, textAlign: 'center' }}>
                <HeaderWithTip
                  label="Est."
                  tip="Est. = program estimate from second/main peak ratios; ? = too little evidence."
                />
              </th>
              <th style={{ padding: '8px 8px', width: 68, textAlign: 'center' }}>
                <HeaderWithTip
                  label="Strand"
                  tip="Alignment orientation relative to reference/consensus (+ forward, - reverse complement)."
                />
              </th>
              <th style={{ padding: '8px 10px', textAlign: 'left', width: 285, minWidth: 240 }}>
                <HeaderWithTip
                  label="Display name"
                  align="left"
                  tip="Editable sample name shown in plots and exported tables."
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
              const rd = alignment?.reads?.[s.id];
              const origFileName = getOriginalFileName(s);
              const core = cores?.[s.id];
              const seqLen = core?.p1?.length ?? rd?.p1?.length ?? 0;
              const qualArr: number[] = core?.qual ? Array.from(core.qual) : [];
              const meanQ =
                qualArr.length > 0
                  ? (qualArr.reduce((a, b) => a + b, 0) / qualArr.length).toFixed(1)
                  : '-';
              const strandStr = rd ? (rd.flipped ? '-' : '+') : '-';
              const estRaw = (s as any).estPloidy ?? (s as any).ploidyEst;
              const estDisplay =
                estRaw !== null && estRaw !== undefined ? `${estRaw}x` : '?';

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
                    background: s.use ? '#FFFFFF' : '#F8FAFC',
                    opacity: s.use ? 1 : 0.6,
                  }}
                >
                  {/* # 欄位：保留原有的 ⠿ 拖曳圖示 */}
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

                  {/* Show */}
                  <td style={{ padding: '6px 8px', textAlign: 'center' }}>
                    <input
                      type="checkbox"
                      checked={Boolean(s.use)}
                      onChange={(e) => updateSampleBio(s.id, { use: e.target.checked })}
                    />
                  </td>

                  {/* Ctrl */}
                  <td style={{ padding: '6px 8px', textAlign: 'center' }}>
                    <input
                      type="checkbox"
                      checked={Boolean(s.ctl)}
                      onChange={(e) => updateSampleBio(s.id, { ctl: e.target.checked })}
                    />
                  </td>

                  {/* File (原始檔案名稱) */}
                  <td
                    style={{
                      padding: '6px 10px',
                      width: 200,
                      minWidth: 160,
                      maxWidth: 240,
                      color: '#64748B',
                      fontSize: 11,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                    title={origFileName}
                  >
                    {origFileName}
                  </td>

                  {/* Ploidy */}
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

                  {/* Est. */}
                  <td
                    style={{
                      padding: '6px 8px',
                      textAlign: 'center',
                      color: estDisplay === '?' ? '#94A3B8' : '#0369A1',
                      fontWeight: 600,
                    }}
                    title="Est. = program estimate from second/main peak ratios; ? = too little evidence."
                  >
                    {estDisplay}
                  </td>

                  {/* Strand */}
                  <td style={{ padding: '6px 8px', textAlign: 'center', color: '#475569' }}>
                    {strandStr}
                  </td>

                  {/* Display name (位於 Note 左側) */}
                  <td style={{ padding: '6px 10px', width: 285, minWidth: 240 }}>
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

                  {/* Note */}
                  <td style={{ padding: '6px 10px', width: '100%', minWidth: 180 }}>
                    <input
                      type="text"
                      placeholder="Add note..."
                      value={(s as any).note ?? ''}
                      onChange={(e) =>
                        updateSampleDisplayOnly(s.id, { note: e.target.value } as any)
                      }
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
                        background: (s as any).note ? '#FFFBEB' : '#FFFFFF',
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
    </div>
  );
};
