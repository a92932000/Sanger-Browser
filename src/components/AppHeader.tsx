import React, { useEffect, useRef, useState } from 'react';
import { useAnalysisStore } from '../store/analysisStore';
import { useDisplayStore } from '../store/displayStore';

interface AppHeaderProps {
  onOpenWizard: () => void;
  onNewSession: () => void;
  onSelectFastaId: (fastaId: string | null) => void;
  onLoadFastaFile: (file: File) => Promise<void>;
  onJumpVariant: (dir: -1 | 1) => void;
}

export const AppHeader: React.FC<AppHeaderProps> = ({
  onOpenWizard,
  onNewSession,
  onSelectFastaId,
  onLoadFastaFile,
  onJumpVariant,
}) => {
  const {
    sourceMode,
    activeDatasetLabel,
    fastaEntries,
    selectedFastaId,
    alignment,
    variantResult,
    isProcessing,
    progressText,
  } = useAnalysisStore();

  const { center, span, setViewport, panBy, zoomBy } = useDisplayStore();
  const [regionInput, setRegionInput] = useState('');
  const headerFastaInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!alignment || !variantResult) {
      setRegionInput('');
      return;
    }
    const lo = Math.round(center - (span - 1) / 2);
    const hi = lo + span - 1;
    const prefix = alignment.chrom ? `${alignment.chrom}:` : '';
    setRegionInput(`${prefix}${lo.toLocaleString()}-${hi.toLocaleString()}`);
  }, [center, span, alignment, variantResult]);

  const handleRegionGo = () => {
    const cleaned = regionInput.replace(/^.*:/, '').replace(/,/g, '').trim();
    const nums = cleaned.match(/\d+/g)?.map((n) => parseInt(n, 10));
    if (!nums || nums.length === 0) return;
    if (nums.length === 1) {
      setViewport(nums[0]);
    } else {
      const a = Math.min(nums[0], nums[1]);
      const b = Math.max(nums[0], nums[1]);
      setViewport((a + b) / 2, b - a + 1);
    }
  };

  const modeBadge =
    sourceMode === 'database'
      ? `Database${activeDatasetLabel ? `: ${activeDatasetLabel}` : ''}`
      : sourceMode === 'local'
      ? 'Local Files'
      : 'No Source';

  const hasRefEntries = fastaEntries.length > 0;

  return (
    <header
      className="top-header"
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        padding: '8px 14px',
        flexWrap: 'wrap',
      }}
    >
      {/* Left: Brand + Current Source Mode */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span className="brand-title">Sanger Browser</span>
        <span className="version-badge">v{__APP_VERSION__}</span>
        <span
          style={{
            fontSize: 11,
            fontWeight: 600,
            padding: '2px 8px',
            borderRadius: 12,
            background:
              sourceMode === 'database'
                ? '#DBEAFE'
                : sourceMode === 'local'
                ? '#DCFCE7'
                : '#F1F5F9',
            color:
              sourceMode === 'database'
                ? '#1E40AF'
                : sourceMode === 'local'
                ? '#166534'
                : '#475569',
            border: '1px solid rgba(15,23,42,0.08)',
          }}
        >
          {modeBadge}
        </span>
        {isProcessing && <span className="progress-pill">{progressText}</span>}
      </div>

      {/* Center: Reference / Consensus selector (LEFT of range box) + Sequence Range */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <span style={{ fontSize: 11, fontWeight: 600, color: '#CBD5E1' }}>Ref:</span>
          <select
            aria-label="Reference or Consensus sequence"
            value={hasRefEntries && selectedFastaId ? selectedFastaId : 'consensus'}
            onChange={(e) => {
              const val = e.target.value;
              onSelectFastaId(val === 'consensus' ? null : val);
            }}
            style={{
              padding: '4px 8px',
              fontSize: 12,
              borderRadius: 5,
              border: '1px solid #475569',
              background: '#1E293B',
              color: '#F8FAFC',
              maxWidth: 210,
            }}
          >
            {!hasRefEntries ? (
              <option value="consensus">Auto Consensus</option>
            ) : (
              <>
                {fastaEntries.map((ent) => (
                  <option key={ent.id} value={ent.id}>
                    {ent.name} ({ent.seq.length} bp)
                  </option>
                ))}
                <option value="consensus">Auto Consensus</option>
              </>
            )}
          </select>
          <button
            type="button"
            className="btn-secondary"
            style={{ padding: '4px 8px', fontSize: 11, fontWeight: 600 }}
            onClick={() => headerFastaInputRef.current?.click()}
            title="Load or replace Reference FASTA file (.fa, .fasta, .fna)"
          >
            {hasRefEntries ? 'Replace FASTA' : 'Load FASTA'}
          </button>
          <input
            ref={headerFastaInputRef}
            type="file"
            accept=".fa,.fasta,.fna,.txt"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void onLoadFastaFile(f);
            }}
          />
        </div>

        <input
          type="text"
          placeholder="start-end (e.g. 211,120-211,155)"
          value={regionInput}
          disabled={!alignment || !variantResult}
          onChange={(e) => setRegionInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleRegionGo()}
          style={{
            width: 195,
            padding: '4px 8px',
            fontSize: 12,
            borderRadius: 5,
            border: '1px solid #475569',
            background: alignment ? '#FFFFFF' : '#334155',
            color: alignment ? '#0F172A' : '#94A3B8',
          }}
        />
        <button
          type="button"
          className="btn-secondary"
          disabled={!alignment || !variantResult}
          onClick={handleRegionGo}
          style={{ padding: '4px 8px', fontSize: 12 }}
        >
          Go
        </button>

        {alignment && variantResult && (
          <>
            <span style={{ fontSize: 11, color: '#CBD5E1', marginLeft: 2 }}>
              {span.toLocaleString()} bp
            </span>
            <button
              type="button"
              className="btn-secondary"
              style={{ padding: '3px 6px', fontSize: 11 }}
              onClick={() =>
                panBy(-Math.max(1, Math.round(span / 2)), variantResult.cmin, variantResult.cmax)
              }
              title="Move half a window left"
            >
              &lt;&lt;
            </button>
            <button
              type="button"
              className="btn-secondary"
              style={{ padding: '3px 6px', fontSize: 11 }}
              onClick={() => panBy(-1, variantResult.cmin, variantResult.cmax)}
              title="Move 1 base left"
            >
              &lt;
            </button>
            <button
              type="button"
              className="btn-secondary"
              style={{ padding: '3px 6px', fontSize: 11 }}
              onClick={() => panBy(1, variantResult.cmin, variantResult.cmax)}
              title="Move 1 base right"
            >
              &gt;
            </button>
            <button
              type="button"
              className="btn-secondary"
              style={{ padding: '3px 6px', fontSize: 11 }}
              onClick={() =>
                panBy(Math.max(1, Math.round(span / 2)), variantResult.cmin, variantResult.cmax)
              }
              title="Move half a window right"
            >
              &gt;&gt;
            </button>
            <button
              type="button"
              className="btn-secondary"
              style={{ padding: '3px 6px', fontSize: 11 }}
              onClick={() => zoomBy(2)}
              title="Zoom out"
            >
              −
            </button>
            <button
              type="button"
              className="btn-secondary"
              style={{ padding: '3px 6px', fontSize: 11 }}
              onClick={() => zoomBy(0.5)}
              title="Zoom in"
            >
              +
            </button>
            <button
              type="button"
              className="btn-secondary"
              style={{ padding: '3px 7px', fontSize: 11 }}
              onClick={() => onJumpVariant(-1)}
              title="Previous variant ([)"
            >
              ◀ Var
            </button>
            <button
              type="button"
              className="btn-secondary"
              style={{ padding: '3px 7px', fontSize: 11 }}
              onClick={() => onJumpVariant(1)}
              title="Next variant (])"
            >
              Var ▶
            </button>
          </>
        )}
      </div>

      {/* Right: Setup Wizard vs New Session */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <button
          type="button"
          className="btn-secondary"
          onClick={onOpenWizard}
          style={{ padding: '5px 10px', fontSize: 12, fontWeight: 600 }}
          title="Re-open setup wizard without clearing current session"
        >
          Setup Wizard
        </button>
        <button
          type="button"
          className="btn-primary"
          onClick={onNewSession}
          style={{ padding: '5px 10px', fontSize: 12, fontWeight: 600 }}
          title="Clear current session and start fresh"
        >
          New Session
        </button>
      </div>
    </header>
  );
};
