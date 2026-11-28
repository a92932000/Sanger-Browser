import React, { useEffect, useState } from 'react';
import { useAnalysisStore } from '../store/analysisStore';
import { useDisplayStore } from '../store/displayStore';
import { AnalysisSettings, DisplaySettings } from '../types/sanger';

interface SettingTabViewProps {
  onTrimmingChanged: (trim5: number, trim3: number) => void;
}

export const SettingTabView: React.FC<SettingTabViewProps> = ({ onTrimmingChanged }) => {
  const {
    settings,
    globalPloidy,
    setGlobalPloidy,
    updateAnalysisSettings,
  } = useAnalysisStore();

  const displayState = useDisplayStore();

  // Local draft states so changes are applied atomically on "Apply Changes"
  const [draftAnalysis, setDraftAnalysis] = useState<AnalysisSettings>(settings);
  const [draftPloidy, setDraftPloidy] = useState<number>(globalPloidy ?? 2);
  const [draftDisplay, setDraftDisplay] = useState<Pick<
    DisplaySettings,
    'showLetters' | 'showVar' | 'trackPx' | 'gain' | 'scale' | 'stFlank' | 'mxType' | 'diffOnly' | 'showAnnot'
  >>({
    showLetters: displayState.showLetters,
    showVar: displayState.showVar,
    trackPx: displayState.trackPx,
    gain: displayState.gain,
    scale: displayState.scale,
    stFlank: displayState.stFlank,
    mxType: displayState.mxType,
    diffOnly: displayState.diffOnly,
    showAnnot: displayState.showAnnot,
  });

  const [statusBanner, setStatusBanner] = useState<string>('');

  useEffect(() => {
    setDraftAnalysis(settings);
  }, [settings]);

  useEffect(() => {
    if (globalPloidy !== null) setDraftPloidy(globalPloidy);
  }, [globalPloidy]);

  const hasDirtyChanges =
    draftPloidy !== (globalPloidy ?? 2) ||
    draftAnalysis.detectMixed !== settings.detectMixed ||
    draftAnalysis.mafMode !== settings.mafMode ||
    draftAnalysis.mafCut !== settings.mafCut ||
    draftAnalysis.trim5 !== settings.trim5 ||
    draftAnalysis.trim3 !== settings.trim3 ||
    draftAnalysis.minFrac !== settings.minFrac ||
    draftAnalysis.detectIndel !== settings.detectIndel ||
    draftDisplay.showLetters !== displayState.showLetters ||
    draftDisplay.showVar !== displayState.showVar ||
    draftDisplay.trackPx !== displayState.trackPx ||
    draftDisplay.gain !== displayState.gain ||
    draftDisplay.scale !== displayState.scale ||
    draftDisplay.stFlank !== displayState.stFlank ||
    draftDisplay.mxType !== displayState.mxType ||
    draftDisplay.diffOnly !== displayState.diffOnly ||
    draftDisplay.showAnnot !== displayState.showAnnot;

  const handleApplyChanges = () => {
    const trimChanged =
      draftAnalysis.trim5 !== settings.trim5 || draftAnalysis.trim3 !== settings.trim3;

    const variantChanged =
      draftAnalysis.detectMixed !== settings.detectMixed ||
      draftAnalysis.mafMode !== settings.mafMode ||
      draftAnalysis.mafCut !== settings.mafCut ||
      draftAnalysis.minFrac !== settings.minFrac ||
      draftAnalysis.detectIndel !== settings.detectIndel;

    const ploidyChanged = draftPloidy !== (globalPloidy ?? 2);

    // 1. Display updates (immediate redraw, zero recomputation)
    displayState.updateDisplay(draftDisplay);

    // 2. Ploidy & Variant / Alignment updates based on dependency scope
    if (ploidyChanged) {
      setGlobalPloidy(draftPloidy);
    }

    if (trimChanged) {
      updateAnalysisSettings(draftAnalysis);
      onTrimmingChanged(draftAnalysis.trim5, draftAnalysis.trim3);
      setStatusBanner('Applied changes: Re-running sequence alignment and variant detection.');
    } else if (variantChanged || ploidyChanged) {
      updateAnalysisSettings(draftAnalysis);
      setStatusBanner('Applied changes: Re-calculated variant calls without re-aligning reads.');
    } else {
      setStatusBanner('Applied display changes (no sequence recomputation required).');
    }
  };

  const handleResetDraft = () => {
    setDraftAnalysis(settings);
    setDraftPloidy(globalPloidy ?? 2);
    setDraftDisplay({
      showLetters: displayState.showLetters,
      showVar: displayState.showVar,
      trackPx: displayState.trackPx,
      gain: displayState.gain,
      scale: displayState.scale,
      stFlank: displayState.stFlank,
      mxType: displayState.mxType,
      diffOnly: displayState.diffOnly,
      showAnnot: displayState.showAnnot,
    });
    setStatusBanner('');
  };

  return (
    <div style={{ maxWidth: 960, padding: '8px 4px' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 14,
          padding: '10px 14px',
          background: '#F8FAFC',
          border: '1px solid #E2E8F0',
          borderRadius: 8,
        }}
      >
        <div>
          <div style={{ fontSize: 15, fontWeight: 700, color: '#0F172A' }}>
            Global Analysis &amp; Display Settings
          </div>
          <div style={{ fontSize: 12, color: '#64748B' }}>
            Adjust parameters below and click Apply Changes. Only affected pipeline stages will recompute.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {hasDirtyChanges && (
            <span style={{ fontSize: 12, color: '#D97706', fontWeight: 600 }}>
              Unsaved changes
            </span>
          )}
          <button
            type="button"
            className="btn-secondary"
            disabled={!hasDirtyChanges}
            onClick={handleResetDraft}
          >
            Discard
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={handleApplyChanges}
            style={{ fontWeight: 600 }}
          >
            Apply Changes
          </button>
        </div>
      </div>

      {statusBanner && (
        <div
          style={{
            marginBottom: 14,
            padding: '8px 12px',
            background: '#ECFDF5',
            border: '1px solid #A7F3D0',
            borderRadius: 6,
            color: '#065F46',
            fontSize: 12,
            fontWeight: 500,
          }}
        >
          {statusBanner}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
        {/* 1. Variant Detection */}
        <section style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 8, padding: 14 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: '#0F172A', marginBottom: 4 }}>
            1 · Variant Detection
          </div>
          <div style={{ fontSize: 11, color: '#64748B', marginBottom: 10 }}>
            Triggers variant re-calling only (preserves existing alignment).
          </div>

          <label className="chk-row">
            <input
              type="checkbox"
              checked={draftAnalysis.detectMixed}
              onChange={(e) =>
                setDraftAnalysis({ ...draftAnalysis, detectMixed: e.target.checked })
              }
            />
            <span>Detect multi-allelic / heterozygous sites</span>
          </label>

          <div style={{ marginTop: 10 }}>
            <div className="small-note" style={{ fontWeight: 600 }}>Multi-allele threshold mode</div>
            <select
              className="full-select"
              value={draftAnalysis.mafMode}
              onChange={(e) =>
                setDraftAnalysis({ ...draftAnalysis, mafMode: e.target.value as 'auto' | 'custom' })
              }
            >
              <option value="auto">Auto (derived from sample ploidy)</option>
              <option value="custom">Custom minor-allele ratio</option>
            </select>
          </div>

          {draftAnalysis.mafMode === 'custom' && (
            <div style={{ marginTop: 10 }}>
              <div className="small-note">
                Minimum minor-allele ratio: <strong>{draftAnalysis.mafCut.toFixed(2)}</strong>
              </div>
              <input
                type="range"
                min={0.05}
                max={0.5}
                step={0.01}
                style={{ width: '100%' }}
                value={draftAnalysis.mafCut}
                onChange={(e) =>
                  setDraftAnalysis({ ...draftAnalysis, mafCut: Number(e.target.value) })
                }
              />
            </div>
          )}

          <label className="chk-row" style={{ marginTop: 10 }}>
            <input
              type="checkbox"
              checked={draftAnalysis.detectIndel}
              onChange={(e) =>
                setDraftAnalysis({ ...draftAnalysis, detectIndel: e.target.checked })
              }
            />
            <span>Detect partial indels (frame-shifted secondary signal)</span>
          </label>

          {draftAnalysis.detectIndel && (
            <div style={{ marginTop: 8 }}>
              <div className="small-note">
                Minimum frameshift signal fraction: <strong>{draftAnalysis.minFrac.toFixed(2)}</strong>
              </div>
              <input
                type="range"
                min={0.05}
                max={0.45}
                step={0.01}
                style={{ width: '100%' }}
                value={draftAnalysis.minFrac}
                onChange={(e) =>
                  setDraftAnalysis({ ...draftAnalysis, minFrac: Number(e.target.value) })
                }
              />
            </div>
          )}
        </section>

        {/* 2. Alignment & Trimming */}
        <section style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 8, padding: 14 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: '#0F172A', marginBottom: 4 }}>
            2 · Alignment &amp; Trimming
          </div>
          <div style={{ fontSize: 11, color: '#64748B', marginBottom: 10 }}>
            Changing trim lengths triggers sequence re-alignment and variant re-calling.
          </div>

          <div style={{ display: 'flex', gap: 12 }}>
            <div style={{ flex: 1 }}>
              <div className="small-note" style={{ fontWeight: 600 }}>Ignore 5&apos; read start (bases)</div>
              <input
                type="number"
                min={0}
                max={500}
                style={{ width: '100%', padding: '5px 8px', borderRadius: 5, border: '1px solid #CBD5E1' }}
                value={draftAnalysis.trim5}
                onChange={(e) =>
                  setDraftAnalysis({ ...draftAnalysis, trim5: Math.max(0, Number(e.target.value)) })
                }
              />
            </div>
            <div style={{ flex: 1 }}>
              <div className="small-note" style={{ fontWeight: 600 }}>Ignore 3&apos; read end (bases)</div>
              <input
                type="number"
                min={0}
                max={500}
                style={{ width: '100%', padding: '5px 8px', borderRadius: 5, border: '1px solid #CBD5E1' }}
                value={draftAnalysis.trim3}
                onChange={(e) =>
                  setDraftAnalysis({ ...draftAnalysis, trim3: Math.max(0, Number(e.target.value)) })
                }
              />
            </div>
          </div>
        </section>

        {/* 3. Analysis (Ploidy Defaults) */}
        <section style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 8, padding: 14 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: '#0F172A', marginBottom: 4 }}>
            3 · Analysis Defaults
          </div>
          <div style={{ fontSize: 11, color: '#64748B', marginBottom: 10 }}>
            Global default ploidy across samples; individual samples can still be overridden in the Samples tab.
          </div>

          <div className="small-note" style={{ fontWeight: 600, marginBottom: 4 }}>Default Sample Ploidy</div>
          <select
            className="full-select"
            value={draftPloidy}
            onChange={(e) => setDraftPloidy(Number(e.target.value))}
          >
            <option value={1}>1 (Haploid)</option>
            <option value={2}>2 (Diploid)</option>
            <option value={3}>3 (Triploid)</option>
            <option value={4}>4 (Tetraploid)</option>
            <option value={6}>6 (Hexaploid)</option>
          </select>
        </section>

        {/* 4. Display Settings */}
        <section style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 8, padding: 14 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: '#0F172A', marginBottom: 4 }}>
            4 · Display &amp; Visualization
          </div>
          <div style={{ fontSize: 11, color: '#64748B', marginBottom: 10 }}>
            Updates visual rendering immediately without re-running bioinformatics calculations.
          </div>

          <label className="chk-row">
            <input
              type="checkbox"
              checked={draftDisplay.showLetters}
              onChange={(e) => setDraftDisplay({ ...draftDisplay, showLetters: e.target.checked })}
            />
            <span>Show base call letters on chromatogram</span>
          </label>

          <label className="chk-row" style={{ marginTop: 6 }}>
            <input
              type="checkbox"
              checked={draftDisplay.showVar}
              onChange={(e) => setDraftDisplay({ ...draftDisplay, showVar: e.target.checked })}
            />
            <span>Highlight variant columns on chromatogram</span>
          </label>

          <label className="chk-row" style={{ marginTop: 6 }}>
            <input
              type="checkbox"
              checked={draftDisplay.showAnnot}
              onChange={(e) => setDraftDisplay({ ...draftDisplay, showAnnot: e.target.checked })}
            />
            <span>Show primer / sequence annotations on plots</span>
          </label>

          <div style={{ display: 'flex', gap: 12, marginTop: 10 }}>
            <div style={{ flex: 1 }}>
              <div className="small-note" style={{ fontWeight: 600 }}>Track height (px)</div>
              <input
                type="number"
                min={30}
                max={160}
                style={{ width: '100%', padding: '4px 8px', borderRadius: 5, border: '1px solid #CBD5E1' }}
                value={draftDisplay.trackPx}
                onChange={(e) =>
                  setDraftDisplay({ ...draftDisplay, trackPx: Math.max(30, Number(e.target.value)) })
                }
              />
            </div>
            <div style={{ flex: 1 }}>
              <div className="small-note" style={{ fontWeight: 600 }}>Site panel flank (bp)</div>
              <input
                type="number"
                min={0}
                max={10}
                style={{ width: '100%', padding: '4px 8px', borderRadius: 5, border: '1px solid #CBD5E1' }}
                value={draftDisplay.stFlank}
                onChange={(e) =>
                  setDraftDisplay({ ...draftDisplay, stFlank: Math.max(0, Number(e.target.value)) })
                }
              />
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
