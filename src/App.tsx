import React, { useEffect, useRef, useState } from 'react';
import { useAnalysisStore } from './store/analysisStore';
import { useDisplayStore, ActiveTab } from './store/displayStore';
import { OverviewBar } from './components/OverviewBar';
import { ChromatogramCanvas } from './components/ChromatogramCanvas';
import { SitePanelsView } from './components/SitePanelsView';
import { HeatmapView } from './components/HeatmapView';
import { SampleMeta, VAR_COL } from './types/sanger';
import './styles.css';

export const App: React.FC = () => {
  const workerRef = useRef<Worker | null>(null);
  const [regionInput, setRegionInput] = useState('');
  const [dragSampleIdx, setDragSampleIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);
  const [primerPopOpen, setPrimerPopOpen] = useState(false);
  const [primerText, setPrimerText] = useState('');
  const [primerMm, setPrimerMm] = useState(0);
  const [primerRc, setPrimerRc] = useState(true);
  const [primerMsg, setPrimerMsg] = useState('');
  const [primerSel, setPrimerSel] = useState('');

  // Find & replace sample names inputs
  const [frFind, setFrFind] = useState('');
  const [frRepl, setFrRepl] = useState('');
  const [frRegex, setFrRegex] = useState(false);

  // Help sub-tab
  const [helpLang, setHelpLang] = useState<'en' | 'zh'>('zh');

  const {
    globalPloidy,
    cores,
    alignment,
    fastaText,
    fastaName,
    samples,
    settings,
    variantResult,
    primerHits,
    isProcessing,
    progressText,
    errors,
    setGlobalPloidy,
    setProcessing,
    setIngestionResult,
    setFasta,
    updateAnalysisSettings,
    updateSampleBio,
    hideSelectedSamples,
    showSelectedSamples,
    applyEstimatedPloidyAll,
    updateSampleDisplayOnly,
    reorderSamples,
    selectAllSamples,
    moveSelectedSamples,
    sortSamplesAZ,
    reverseSamplesOrder,
    sortSamplesBySimilarity,
    trimCommonPrefixSuffix,
    resetSampleNames,
    findReplaceSampleNames,
    searchPrimers,
    clearPrimers,
  } = useAnalysisStore();

  const {
    activeTab,
    sidebarOpen,
    center,
    span,
    showAnnot,
    setActiveTab,
    toggleSidebar,
    setViewport,
    panBy,
    zoomBy,
    updateDisplay,
  } = useDisplayStore();

  // Keep region box in sync with center & span (matching R's updateTextInput("region", ...))
  useEffect(() => {
    if (!alignment || !variantResult) return;
    const lo = Math.round(center - (span - 1) / 2);
    const hi = lo + span - 1;
    const prefix = alignment.chrom ? `${alignment.chrom}:` : '';
    setRegionInput(`${prefix}${lo.toLocaleString()}-${hi.toLocaleString()}`);
  }, [center, span, alignment, variantResult]);

  // Keyboard shortcuts (ArrowLeft / ArrowRight / [ / ] matching R's JS keynav)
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

    w.onmessage = (e: MessageEvent<any>) => {
      const msg = e.data;
      if (msg.type === 'PROGRESS') {
        setProcessing(true, `${msg.stage} (${msg.done}/${msg.total})`);
      } else if (msg.type === 'COMPLETE') {
        const existingSamples = useAnalysisStore.getState().samples;
        const p = useAnalysisStore.getState().globalPloidy || 2;
        const estMap: Record<string, number | null> = msg.ploidyEstimates || {};

        let nextSamples: SampleMeta[] = existingSamples;
        if (
          existingSamples.length === 0 ||
          Object.keys(msg.cores).length !== existingSamples.length
        ) {
          const ids = Object.keys(msg.cores);
          nextSamples = ids.map((id, idx) => {
            const rawName = msg.cores[id].fileName.replace(/\.(ab1|abi|scf)$/i, '');
            return {
              id,
              file: msg.cores[id].fileName,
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

        setIngestionResult(msg.cores, msg.alignment, nextSamples, msg.errors || []);

        const vRes = useAnalysisStore.getState().variantResult;
        if (vRes) {
          const initPos =
            vRes.sites.length > 0
              ? vRes.sites[0].pos
              : Math.round((vRes.cmin + vRes.cmax) / 2);
          setViewport(initPos, 35);
        }
      } else if (msg.type === 'ERROR') {
        setProcessing(false, '');
        alert(`Error: ${msg.message}`);
      }
    };

    workerRef.current = w;
    return () => w.terminate();
  }, []);

  const handleAb1Upload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0 || !workerRef.current) return;

    setProcessing(true, 'Loading .ab1 files into browser memory...');
    const filesPayload: { id: string; name: string; buffer: ArrayBuffer }[] = [];

    for (let i = 0; i < fileList.length; i++) {
      const f = fileList[i];
      const buffer = await f.arrayBuffer();
      filesPayload.push({
        id: `s_${Date.now()}_${i}`,
        name: f.name,
        buffer,
      });
    }

    workerRef.current.postMessage({
      type: 'PARSE_AND_ALIGN',
      files: filesPayload,
      fastaText,
      trim5: settings.trim5,
      trim3: settings.trim3,
    });
  };

  const handleFastaUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const txt = await f.text();
    setFasta(txt, f.name);
    if (Object.keys(cores).length > 0 && workerRef.current) {
      setProcessing(true, 'Re-aligning against uploaded reference FASTA...');
      workerRef.current.postMessage({
        type: 'REALIGN_ONLY',
        cores,
        fastaText: txt,
        trim5: settings.trim5,
        trim3: settings.trim3,
      });
    }
  };

  const handleClearFasta = () => {
    setFasta(null, null);
    if (Object.keys(cores).length > 0 && workerRef.current) {
      setProcessing(true, 'Re-aligning in anchor-free mode...');
      workerRef.current.postMessage({
        type: 'REALIGN_ONLY',
        cores,
        fastaText: null,
        trim5: settings.trim5,
        trim3: settings.trim3,
      });
    }
  };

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

  const downloadVariantsCsv = () => {
    if (!variantResult) return;
    const posCol = variantResult.chrom ? `Position (${variantResult.chrom})` : 'Position';
    const header = [posCol, 'Ref', 'Alt', 'Type', 'Reads', 'Differ', 'Multi-allelic', 'Max allele ratio %', 'Calls'];
    const rows = variantResult.sites.map((s) => [
      s.pos,
      s.ref,
      s.alt,
      s.type,
      s.readsCount,
      s.differCount,
      s.multiCount,
      s.maxRatio.toFixed(1),
      `"${s.callsSummary}"`,
    ]);
    const csv = [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'SangerBrowser_variants.csv';
    a.click();
  };

  const downloadBasecallsCsv = () => {
    if (!variantResult) return;
    const active = samples.filter((s) => s.use && alignment?.reads[s.id]?.ok);
    const coords = Array.from({ length: variantResult.L }, (_, idx) => variantResult.cmin + idx);
    const header = ['Sample', ...coords];
    const rows = active.map((s) => {
      const calls = variantResult.baseMatrix[s.id] || [];
      return [`"${s.name}"`, ...coords.map((_, idx) => calls[idx] || '')];
    });
    const csv = [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'SangerBrowser_basecalls.csv';
    a.click();
  };

  const hasData = alignment !== null && samples.length > 0;
  const unalignedReads = alignment
    ? Object.values(alignment.reads).filter((r) => !r.ok)
    : [];
  const hasControlSample = samples.some((s) => s.use && s.ctl);

  return (
    <div className="app-shell">
      <header className="top-header">
        <div>
          <span className="brand-title">Sanger Browser</span>
          <span className="version-badge">v1.0.3</span>
          <span className="brand-sub">multi-read Sanger (.ab1) viewer</span>
        </div>
        {isProcessing && <div className="progress-pill">{progressText}</div>}
      </header>

      <div className="main-layout">
        {sidebarOpen && (
          <aside className="sidebar">
            <div className="step-title">1 · Ploidy of the samples</div>
            <select
              className="full-select"
              value={globalPloidy ?? ''}
              onChange={(e) => setGlobalPloidy(Number(e.target.value))}
            >
              <option value="" disabled>
                Select ploidy...
              </option>
              <option value={1}>1 (haploid)</option>
              <option value={2}>2 (diploid)</option>
              <option value={3}>3 (triploid)</option>
              <option value={4}>4 (tetraploid)</option>
              <option value={5}>5</option>
              <option value={6}>6 (hexaploid)</option>
              <option value={8}>8 (octoploid)</option>
            </select>

            {globalPloidy === null ? (
              <div className="warn-box">
                Choose the ploidy first - then the file upload appears.
              </div>
            ) : (
              <>
                <div className="small-note">
                  Applied to all samples; each sample can be changed in the Samples tab.
                </div>
                <div className="step-title">2 · Upload .ab1</div>
                <input
                  type="file"
                  multiple
                  accept=".ab1,.abi,.scf"
                  onChange={handleAb1Upload}
                  className="file-input"
                />
                {samples.length > 0 && (
                  <div className="small-note">{samples.length} file(s) loaded.</div>
                )}
              </>
            )}

            <div className="step-title">3 · Reference FASTA (optional)</div>
            <input
              type="file"
              accept=".fa,.fasta,.fna,.txt"
              onChange={handleFastaUpload}
              className="file-input"
            />
            {fastaName && (
              <div className="small-note" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>Ref: {fastaName}</span>
                <button className="btn-xs" onClick={handleClearFasta}>
                  Clear
                </button>
              </div>
            )}

            <div className="step-title">4 · Variant detection</div>
            <label className="chk-row">
              <input
                type="checkbox"
                checked={settings.detectMixed}
                onChange={(e) => updateAnalysisSettings({ detectMixed: e.target.checked })}
              />
              <span>Detect multi-allelic sites (several alleles in one sample)</span>
            </label>

            <div style={{ marginTop: 6 }}>
              <div className="small-note" style={{ fontWeight: 600 }}>Multi-allele threshold</div>
              <select
                className="full-select"
                value={settings.mafMode}
                onChange={(e) =>
                  updateAnalysisSettings({ mafMode: e.target.value as 'auto' | 'custom' })
                }
              >
                <option value="auto">Auto (from each sample&apos;s ploidy)</option>
                <option value="custom">Custom ratio</option>
              </select>
            </div>

            {settings.mafMode === 'custom' && (
              <div style={{ marginTop: 6 }}>
                <div className="small-note">
                  Minimum minor-allele ratio: <strong>{settings.mafCut.toFixed(2)}</strong>
                </div>
                <input
                  type="range"
                  min={0.05}
                  max={0.5}
                  step={0.01}
                  style={{ width: '100%' }}
                  value={settings.mafCut}
                  onChange={(e) => updateAnalysisSettings({ mafCut: Number(e.target.value) })}
                />
              </div>
            )}

            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <div style={{ flex: 1 }}>
                <div className="small-note">Ignore read start (bases)</div>
                <input
                  type="number"
                  min={0}
                  max={500}
                  style={{ width: '100%', padding: 4 }}
                  value={settings.trim5}
                  onChange={(e) => updateAnalysisSettings({ trim5: Number(e.target.value) })}
                />
              </div>
              <div style={{ flex: 1 }}>
                <div className="small-note">Ignore read end (bases)</div>
                <input
                  type="number"
                  min={0}
                  max={500}
                  style={{ width: '100%', padding: 4 }}
                  value={settings.trim3}
                  onChange={(e) => updateAnalysisSettings({ trim3: Number(e.target.value) })}
                />
              </div>
            </div>

            <label className="chk-row" style={{ marginTop: 8 }}>
              <input
                type="checkbox"
                checked={settings.detectIndel}
                onChange={(e) => updateAnalysisSettings({ detectIndel: e.target.checked })}
              />
              <span>Detect partial indels (frame-shifted signal)</span>
            </label>
          </aside>
        )}

        <main className="content-area">
          {!hasData && (
            <div className="tb" style={{ marginBottom: 8 }}>
              <button onClick={toggleSidebar} title="Show / hide the left panel">
                ☰
              </button>
            </div>
          )}

          {errors.length > 0 && (
            <div className="warn-box">File read error(s): {errors.join('; ')}</div>
          )}

          {hasData && variantResult && (
            <>
              <div className="tb" style={{ marginBottom: 6 }}>
                <button onClick={toggleSidebar} title="Show / hide the left panel">
                  ☰
                </button>
                <input
                  type="text"
                  placeholder="start-end (e.g. 211,120-211,155)"
                  value={regionInput}
                  onChange={(e) => setRegionInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleRegionGo()}
                  style={{ width: 220 }}
                />
                <button onClick={handleRegionGo}>Go</button>
                <span className="small-note" style={{ whiteSpace: 'nowrap' }}>
                  {span.toLocaleString()} bp
                </span>

                <button
                  onClick={() =>
                    panBy(-Math.max(1, Math.round(span / 2)), variantResult.cmin, variantResult.cmax)
                  }
                  title="Move half a window left"
                >
                  &lt;&lt;
                </button>
                <button
                  onClick={() => panBy(-1, variantResult.cmin, variantResult.cmax)}
                  title="Move 1 base left"
                >
                  &lt;
                </button>
                <button
                  onClick={() => panBy(1, variantResult.cmin, variantResult.cmax)}
                  title="Move 1 base right"
                >
                  &gt;
                </button>
                <button
                  onClick={() =>
                    panBy(Math.max(1, Math.round(span / 2)), variantResult.cmin, variantResult.cmax)
                  }
                  title="Move half a window right"
                >
                  &gt;&gt;
                </button>

                <button onClick={() => zoomBy(2)} title="Zoom out (2x wider)">
                  🔍−
                </button>
                <button onClick={() => zoomBy(0.5)} title="Zoom in (2x narrower)">
                  🔍+
                </button>

                <button onClick={() => jumpVariant(-1)}>◀ Prev</button>
                <button onClick={() => jumpVariant(1)}>Next ▶</button>

                <select
                  value=""
                  onChange={(e) => {
                    if (e.target.value) setViewport(Number(e.target.value));
                  }}
                  style={{ maxWidth: 230 }}
                >
                  <option value="">Jump to variant ({variantResult.sites.length})...</option>
                  {variantResult.sites.map((s) => (
                    <option key={s.pos} value={s.pos}>
                      {s.pos}  {s.ref}&gt;{s.alt}  [{s.type}]
                    </option>
                  ))}
                </select>

                <div style={{ position: 'relative' }}>
                  <button onClick={() => setPrimerPopOpen(!primerPopOpen)}>
                    🔎 Find sequences
                  </button>
                  {primerPopOpen && (
                    <div className="pop-card" style={{ width: 360 }}>
                      <div className="pop-head">
                        <span>Find sequences (primers, probes, fragments)</span>
                        <button className="btn-xs" onClick={() => setPrimerPopOpen(false)}>
                          ✕
                        </button>
                      </div>
                      <textarea
                        rows={5}
                        style={{ width: '100%', fontFamily: 'monospace', fontSize: 12 }}
                        placeholder={'>primer_F\nACGTACGTACGT\n>primer_R\nTTGCATTGCATG'}
                        value={primerText}
                        onChange={(e) => setPrimerText(e.target.value)}
                      />
                      <div className="tb" style={{ marginTop: 6 }}>
                        <label className="chk-inline">
                          Max mismatches:
                          <input
                            type="number"
                            min={0}
                            max={6}
                            style={{ width: 48 }}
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
                          Show on plots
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
                          Search &amp; annotate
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

              <div className="legend-bar">
                <span className="small-note">Variant types:</span>
                {(['SNP', 'DEL', 'INS', 'MIX'] as const).map((t) => (
                  <span key={t} className="chip" style={{ background: VAR_COL[t] }}>
                    {t}
                  </span>
                ))}
                <span className="small-note">
                  MIX = more than one kind of variant at the same site
                </span>
              </div>

              {unalignedReads.length > 0 && (
                <div className="warn-box">
                  {unalignedReads.length} read(s) could not be aligned.
                </div>
              )}

              <OverviewBar />
            </>
          )}

          <div className="tab-bar">
            {(
              [
                ['samples', 'Samples'],
                ['chromatogram', 'Chromatogram'],
                ['sites', 'Site Panels'],
                ['heatmap', 'Heatmap'],
                ['variants', 'Variants'],
                ['alignment', 'Alignment'],
                ['help', 'Help'],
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
            {/* TAB 1: SAMPLES */}
            {activeTab === 'samples' && (
              <>
                {!hasData ? (
                  <div className="quick-start">
                    <h4>Quick start</h4>
                    <ol>
                      <li>
                        Choose the ploidy of the samples (left panel), then upload several{' '}
                        <code>.ab1</code> files from the same region.
                      </li>
                      <li>Optional: upload the reference FASTA for exact indel positions.</li>
                      <li>Back here: name the samples, tick the control sample(s), check the ploidy.</li>
                      <li>
                        Browse the <strong>Chromatogram</strong>, <strong>Heatmap</strong> and{' '}
                        <strong>Site Panels</strong> tabs. See Help (English / 中文).
                      </li>
                    </ol>
                  </div>
                ) : (
                  <>
                    {!hasControlSample && (
                      <div className="warn-box">
                        No control sample is ticked (Ctrl column) — allele ratios use the majority
                        base across all samples as REF.
                      </div>
                    )}
                    <div className="samples-grid">
                      {/* Left 8-col card: Sample Table */}
                      <div className="card">
                        <div className="card-title">Samples</div>
                        <div style={{ maxHeight: 560, overflowY: 'auto' }}>
                          <table className="data-table">
                            <thead>
                              <tr>
                                <th>#</th>
                                <th>Move</th>
                                <th>Show</th>
                                <th>Ctrl</th>
                                <th>Ploidy</th>
                                <th>Est.</th>
                                <th style={{ minWidth: 180 }}>Display name</th>
                                <th>File</th>
                              </tr>
                            </thead>
                            <tbody>
                              {samples.map((s, idx) => (
                                <tr
                          key={s.id}
                          onDragOver={(e) => {
                            e.preventDefault();
                            if (dragOverIdx !== idx) setDragOverIdx(idx);
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            if (dragSampleIdx !== null && dragSampleIdx !== idx) {
                              reorderSamples(dragSampleIdx, idx);
                            }
                            setDragSampleIdx(null);
                            setDragOverIdx(null);
                          }}
                          onDragEnd={() => {
                            setDragSampleIdx(null);
                            setDragOverIdx(null);
                          }}
                          style={{
                                                        background:
                              dragOverIdx === idx && dragSampleIdx !== idx
                                ? '#E0F2FE'
                                : undefined,
                            borderTop:
                              dragOverIdx === idx && dragSampleIdx !== idx
                                ? '2px solid #0284C7'
                                : undefined,
                          }}
                        >
                                  <td
                            draggable
                            onDragStart={(e) => {
                              setDragSampleIdx(idx);
                              e.dataTransfer.effectAllowed = 'move';
                              const rowEl = e.currentTarget.closest('tr');
                              if (rowEl) {
                                e.dataTransfer.setDragImage(rowEl, 20, 16);
                              }
                            }}
                            style={{
                              cursor: 'grab',
                              userSelect: 'none',
                              color: '#475569',
                              fontWeight: 600,
                              whiteSpace: 'nowrap',
                            }}
                            title="Drag # cell to reorder row"
                          >
                            <span style={{ color: '#94A3B8', marginRight: 5 }}>⋮⋮</span>
                            {idx + 1}
                          </td>
                                  <td>
                                    <input
                                      type="checkbox"
                                      checked={s.sel}
                                      onChange={(e) =>
                                        updateSampleDisplayOnly(s.id, { sel: e.target.checked })
                                      }
                                    />
                                  </td>
                                  <td>
                                    <input
                                      type="checkbox"
                                      checked={s.use}
                                      onChange={(e) =>
                                        updateSampleBio(s.id, { use: e.target.checked })
                                      }
                                    />
                                  </td>
                                  <td>
                                    <input
                                      type="checkbox"
                                      checked={s.ctl}
                                      onChange={(e) =>
                                        updateSampleBio(s.id, { ctl: e.target.checked })
                                      }
                                    />
                                  </td>
                                  <td>
                                    <input
                                      type="number"
                                      min={1}
                                      max={12}
                                      style={{ width: 54 }}
                                      value={s.ploidy}
                                      onChange={(e) =>
                                        updateSampleBio(s.id, { ploidy: Number(e.target.value) })
                                      }
                                    />
                                  </td>
                                  <td style={{ color: '#888' }} title="Estimated ploidy">
                                    {s.ploidyEst ?? '?'}
                                  </td>
                                  <td>
                                    <input
                                      type="text"
                                      style={{ width: '100%' }}
                                      value={s.name}
                                      onChange={(e) =>
                                        updateSampleDisplayOnly(s.id, { name: e.target.value })
                                      }
                                    />
                                  </td>
                                  <td style={{ fontSize: 11, color: '#64748B' }}>{s.file}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>

                      {/* Right 4-col stack: Order, Show/Hide, Control & Ploidy, Rename */}
                      <div>
                        <div className="card">
                          <div className="card-title">Order</div>
                          <div className="small-note" style={{ marginBottom: 6 }}>
                            Tick Move for the samples to reorder, then:
                          </div>
                          <div className="btnrow">
                            <button onClick={() => moveSelectedSamples('up')}>▲ Up</button>
                            <button onClick={() => moveSelectedSamples('down')}>▼ Down</button>
                            <button onClick={() => moveSelectedSamples('top')}>⤒ Top</button>
                            <button onClick={() => moveSelectedSamples('bottom')}>⤓ Bottom</button>
                          </div>
                          <div className="btnrow">
                            <button onClick={() => selectAllSamples(true)}>Select all</button>
                            <button onClick={() => selectAllSamples(false)}>Select none</button>
                          </div>
                          <div className="btnrow">
                            <button onClick={sortSamplesAZ}>Sort A→Z</button>
                            <button onClick={reverseSamplesOrder}>Reverse order</button>
                          </div>
                          <div className="small-note" style={{ margin: '4px 0' }}>
                            Group samples with similar genotypes (clustering of allele ratios at
                            detected variant sites; hidden samples go last):
                          </div>
                          <div className="btnrow">
                            <button onClick={sortSamplesBySimilarity}>Order by similarity</button>
                          </div>
                        </div>

                        <div className="card">
                          <div className="card-title">Show / hide</div>
                          <div className="small-note" style={{ marginBottom: 6 }}>
                            Hidden samples are left out of every plot and of variant detection.
                          </div>
                          <div className="btnrow">
                            <button onClick={hideSelectedSamples}>Hide selected</button>
                            <button onClick={showSelectedSamples}>Show selected</button>
                          </div>
                        </div>

                        <div className="card">
                          <div className="card-title">Control &amp; ploidy</div>
                          <div className="small-note" style={{ marginBottom: 6 }}>
                            Ctrl = control sample(s) defining REF allele. Ploidy = copies per
                            genome. Est. = program estimate from second/main peak ratios; ? = too
                            little evidence.
                          </div>
                          <div className="btnrow">
                            <button onClick={applyEstimatedPloidyAll}>
                              Apply estimated ploidy to all samples
                            </button>
                          </div>
                        </div>

                        <div className="card">
                          <div className="card-title">Rename</div>
                          <div className="btnrow">
                            <button onClick={trimCommonPrefixSuffix}>
                              Remove common prefix/suffix
                            </button>
                            <button onClick={resetSampleNames}>Reset to file names</button>
                          </div>
                          <div className="btnrow" style={{ marginTop: 6 }}>
                            <input
                              type="text"
                              placeholder="Find"
                              style={{ width: 95 }}
                              value={frFind}
                              onChange={(e) => setFrFind(e.target.value)}
                            />
                            <input
                              type="text"
                              placeholder="Replace with"
                              style={{ width: 95 }}
                              value={frRepl}
                              onChange={(e) => setFrRepl(e.target.value)}
                            />
                            <label className="chk-inline">
                              <input
                                type="checkbox"
                                checked={frRegex}
                                onChange={(e) => setFrRegex(e.target.checked)}
                              />
                              Regex
                            </label>
                            <button
                              onClick={() => findReplaceSampleNames(frFind, frRepl, frRegex)}
                            >
                              Apply
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  </>
                )}
              </>
            )}

            {/* TAB 2: CHROMATOGRAM */}
            {activeTab === 'chromatogram' && <ChromatogramCanvas />}

            {/* TAB 3: SITE PANELS */}
            {activeTab === 'sites' && <SitePanelsView />}

            {/* TAB 4: HEATMAP */}
            {activeTab === 'heatmap' && <HeatmapView />}

            {/* TAB 5: VARIANTS TABLE */}
            {activeTab === 'variants' && variantResult && (
              <div>
                <div className="small-note" style={{ marginBottom: 8 }}>
                  {variantResult.sites.length} variant site(s). diff = base differs from REF; multi =
                  several alleles in one sample (allele ratio between threshold and 100 - threshold);
                  ins = insertion.
                </div>
                <div className="tb" style={{ marginBottom: 8 }}>
                  <button className="btn-primary" onClick={downloadVariantsCsv}>
                    ⬇ Variants CSV
                  </button>
                  <button onClick={downloadBasecallsCsv}>⬇ Base calls CSV</button>
                </div>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>
                        {variantResult.chrom ? `Position (${variantResult.chrom})` : 'Position'}
                      </th>
                      <th>Ref</th>
                      <th>Alt</th>
                      <th>Type</th>
                      <th>Reads</th>
                      <th>Differ</th>
                      <th>Multi-allelic</th>
                      <th>Max allele ratio %</th>
                      <th>Calls</th>
                    </tr>
                  </thead>
                  <tbody>
                    {variantResult.sites.map((s, idx) => (
                      <tr
                        key={`${s.pos}_${idx}`}
                        style={{ cursor: 'pointer' }}
                        onClick={() => {
                          setViewport(s.pos);
                          setActiveTab('chromatogram');
                        }}
                      >
                        <td>
                          <strong>{s.pos}</strong>
                        </td>
                        <td>{s.ref}</td>
                        <td>{s.alt}</td>
                        <td>
                          <span className="chip" style={{ background: VAR_COL[s.type] }}>
                            {s.type}
                          </span>
                        </td>
                        <td>{s.readsCount}</td>
                        <td>{s.differCount}</td>
                        <td>{s.multiCount}</td>
                        <td>{s.maxRatio.toFixed(1)}</td>
                        <td style={{ textAlign: 'left' }}>{s.callsSummary}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* TAB 6: ALIGNMENT SUMMARY */}
            {activeTab === 'alignment' && alignment && (
              <div>
                <div className="small-note" style={{ marginBottom: 8 }}>
                  {alignment.hasRef
                    ? `Aligned against reference FASTA (${fastaName || 'custom'}) starting at ${alignment.refStart}.`
                    : `Anchor-free consensus alignment (anchor read: ${
                        samples.find((s) => s.id === alignment.refId)?.name || alignment.refId
                      }).`}
                </div>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Sample</th>
                      <th>File</th>
                      <th>Status</th>
                      <th>Orientation</th>
                      <th>Aligned bases</th>
                      <th>Identity %</th>
                      <th>Start coord</th>
                      <th>End coord</th>
                      <th>Median peak height</th>
                      <th>Partial Indel / Frameshift</th>
                    </tr>
                  </thead>
                  <tbody>
                    {samples.map((s) => {
                      const rd = alignment.reads[s.id];
                      let rMin = Infinity;
                      let rMax = -Infinity;
                      if (rd?.ok) {
                        for (let i = 0; i < rd.coord.length; i++) {
                          if (rd.coord[i] !== -1) {
                            if (rd.coord[i] < rMin) rMin = rd.coord[i];
                            if (rd.coord[i] > rMax) rMax = rd.coord[i];
                          }
                        }
                      }
                      const evs = variantResult?.events.filter((e) => e.sampleId === s.id) || [];
                      return (
                        <tr key={s.id}>
                          <td style={{ fontWeight: 600 }}>{s.name}</td>
                          <td>{s.file}</td>
                          <td>
                            {rd?.ok ? (
                              <span style={{ color: '#16A34A', fontWeight: 600 }}>OK</span>
                            ) : (
                              <span style={{ color: '#DC2626' }}>{rd?.why || 'Failed'}</span>
                            )}
                          </td>
                          <td>{rd?.ok ? (rd.flipped ? 'reverse (rc)' : 'forward') : '—'}</td>
                          <td>{rd?.ok ? rd.ncol : '—'}</td>
                          <td>{rd?.ok ? `${(rd.ident * 100).toFixed(1)}%` : '—'}</td>
                          <td>{rd?.ok && Number.isFinite(rMin) ? rMin : '—'}</td>
                          <td>{rd?.ok && Number.isFinite(rMax) ? rMax : '—'}</td>
                          <td>{rd ? Math.round(rd.s1med) : '—'}</td>
                          <td>
                            {evs.length > 0
                              ? evs
                                  .map(
                                    (e) =>
                                      `bp ${e.bp} (${e.k > 0 ? 'del' : 'ins'} ${Math.abs(e.k)}bp, ~${Math.round(e.frac * 100)}%)`
                                  )
                                  .join('; ')
                              : 'None'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* TAB 7: HELP */}
            {activeTab === 'help' && (
              <div style={{ maxWidth: 900 }}>
                <div className="tb" style={{ marginBottom: 10 }}>
                  <button
                    className={helpLang === 'en' ? 'btn-primary' : ''}
                    onClick={() => setHelpLang('en')}
                  >
                    English
                  </button>
                  <button
                    className={helpLang === 'zh' ? 'btn-primary' : ''}
                    onClick={() => setHelpLang('zh')}
                  >
                    中文說明
                  </button>
                </div>

                {helpLang === 'en' ? (
                  <div className="quick-start">
                    <h4>Sanger Browser v1.0.3 — User Guide</h4>
                    <ul>
                      <li>
                        <strong>1. Ploidy &amp; Upload:</strong> Select sample ploidy first in the
                        left sidebar, then select multiple <code>.ab1</code> / <code>.abi</code>{' '}
                        files. All parsing, alignment, and rendering run locally in your browser.
                      </li>
                      <li>
                        <strong>2. Partial Indel / Frameshift Detection:</strong> Automatically
                        detects heterozygous indels by matching secondary trace peaks against shifted
                        reference bases, shades the frameshift stretch, and masks downstream
                        scrambled signals from false SNP calls.
                      </li>
                      <li>
                        <strong>3. Navigation:</strong> Click the overview bar, drag horizontally
                        on the Chromatogram, use <code>&lt;</code> / <code>&gt;</code> buttons, or
                        press keyboard shortcuts (<code>←</code>, <code>→</code>, <code>[</code>,{' '}
                        <code>]</code>).
                      </li>
                    </ul>
                  </div>
                ) : (
                  <div className="quick-start">
                    <h4>Sanger Browser v1.0.3 — 使用與演算法說明</h4>
                    <ul>
                      <li>
                        <strong>1. 步驟一與二（倍體數與上傳）：</strong>先於左側選單選擇樣本倍體數（Ploidy），再選擇多個{' '}
                        <code>.ab1</code> 檔案。所有檔案解析、序列比對與繪圖皆在瀏覽器端完成，不佔用伺服器運算資源。
                      </li>
                      <li>
                        <strong>2. 獨立染料通道波峰高度：</strong>針對四種螢光染料遷移率微幅偏移的特性，於各通道獨立的
                        ±0.5 base cell 區間內尋找真正的局部最大值（Local Maximum），確保 Allele Ratio 計算精準。
                      </li>
                      <li>
                        <strong>3. Partial Indel 與 Frameshift 遮罩：</strong>當樣本存在異型合子（Heterozygous）或部分缺失/插入時，自動比對位移
                        $k$ 個鹼基後的次要波峰訊號，標記斷點並自動遮罩下游亂碼區段，避免產生大量偽陽性 SNP。
                      </li>
                      <li>
                        <strong>4. 瀏覽操作：</strong>可直接點擊上方總覽條跳轉位置、在波形圖上按住滑鼠左鍵左右拖曳平移，或使用鍵盤方向鍵{' '}
                        <code>←</code> / <code>→</code> 微調與 <code>[</code> / <code>]</code>{' '}
                        切換上下一個變異位點。
                      </li>
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
};
