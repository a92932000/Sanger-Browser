import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useAnalysisStore } from '../store/analysisStore';
import { useDisplayStore } from '../store/displayStore';
import { BASE_COL, BASE_FILL, isMapped } from '../types/sanger';
import { resolveBaseCallPair } from '../utils/baseCallDisplay';
import { VectorDrawContext } from '../utils/vectorCanvas';
import {
  ExportConfig,
  ExportPopover,
  exportFigureWithRenderer,
  ToolbarPopover,
} from './ToolbarPopover';

function getMafColor(val: number): string {
  const v = Math.max(0, Math.min(100, val));
  let r: number, g: number, b: number;
  if (v <= 50) {
    const t = v / 50;
    r = Math.round(33 + (247 - 33) * t);
    g = Math.round(102 + (247 - 102) * t);
    b = Math.round(172 + (247 - 172) * t);
  } else {
    const t = (v - 50) / 50;
    r = Math.round(247 + (214 - 247) * t);
    g = Math.round(247 + (39 - 247) * t);
    b = Math.round(247 + (40 - 247) * t);
  }
  return `rgb(${r},${g},${b})`;
}

export const HeatmapView: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const alignment = useAnalysisStore((s) => s.alignment);
  const samples = useAnalysisStore((s) => s.samples);
  const variantResult = useAnalysisStore((s) => s.variantResult);
  const globalPloidy = useAnalysisStore((s) => s.globalPloidy);
  const analysisSettings = useAnalysisStore((s) => s.settings);

  const mxType = useDisplayStore((s) => s.mxType);
  const diffOnly = useDisplayStore((s) => s.diffOnly);
  const letterMode = useDisplayStore((s) => s.letterMode);
  const center = useDisplayStore((s) => s.center);
  const span = useDisplayStore((s) => s.span);
  const hmFilter = useDisplayStore((s) => s.hmFilter);
  const updateDisplay = useDisplayStore((s) => s.updateDisplay);
  const setViewport = useDisplayStore((s) => s.setViewport);
  const setActiveTab = useDisplayStore((s) => s.setActiveTab);

  const [mafCols, setMafCols] = useState<'variants' | 'window'>('variants');
  const [hmPx, setHmPx] = useState(28);
  const [cellPt, setCellPt] = useState(10);
  const [hmLabelPt, setHmLabelPt] = useState(10);

  const [draftMin, setDraftMin] = useState(hmFilter.draftMin);
  const [draftMax, setDraftMax] = useState(hmFilter.draftMax);
  const [draftList, setDraftList] = useState<string>(hmFilter.draftList);
  const filterCfg = hmFilter;
  const [previewCfg, setPreviewCfg] = useState<ExportConfig | null>(null);

  useEffect(() => {
    setDraftMin(hmFilter.draftMin);
    setDraftMax(hmFilter.draftMax);
    setDraftList(hmFilter.draftList);
  }, [hmFilter.draftMin, hmFilter.draftMax, hmFilter.draftList]);

  const active = samples.filter((s) => s.use && alignment?.reads[s.id]?.ok);
  const ploidy = Math.max(1, globalPloidy || 3);

  const filteredSites = useMemo(() => {
    let list = variantResult?.sites || [];
    if (filterCfg.list.length > 0) {
      const set = new Set(filterCfg.list);
      list = list.filter((s) => set.has(s.pos));
    } else {
      if (filterCfg.min !== null) list = list.filter((s) => s.pos >= filterCfg.min!);
      if (filterCfg.max !== null) list = list.filter((s) => s.pos <= filterCfg.max!);
    }
    return list;
  }, [variantResult, filterCfg]);

  const effCellPx = previewCfg && !previewCfg.sameSize ? (previewCfg.heightCm / 2.54) * 96 : hmPx;

  const computeLayout = (customCellPx?: number) => {
    const cell = customCellPx || effCellPx;
    const labelPx = Math.round(hmLabelPt * 1.33);
    const cellTextPx = Math.round(cellPt * 1.33);
    const displayLabel = (s: typeof active[number]) =>
      `${s.name}${alignment?.reads[s.id]?.flipped ? ' (rc)' : ''}`;
    const mCanvas = document.createElement('canvas');
    const mCtx = mCanvas.getContext('2d');
    if (mCtx) mCtx.font = `${labelPx}px sans-serif`;
    const labelW = Math.max(
      120,
      ...active.map(
        (s) =>
          Math.ceil(
            mCtx ? mCtx.measureText(displayLabel(s)).width : displayLabel(s).length * labelPx * 0.65
          ) + 24
      )
    );
    const byVariants = mxType === 'maf' && mafCols === 'variants';
    const cols = byVariants
      ? filteredSites.map((s) => s.pos)
      : Array.from({ length: span }, (_, i) => Math.round(center - (span - 1) / 2) + i);

    const topH = mxType === 'maf' ? (byVariants ? 115 : 88) : 55;
    const nc = Math.max(1, cols.length);
    const nr = active.length;
    const width = labelW + nc * cell + 24;
    const height = topH + nr * cell + 16;

    return {
      cell,
      labelPx,
      cellTextPx,
      displayLabel,
      labelW,
      byVariants,
      cols,
      topH,
      nc,
      nr,
      width,
      height,
    };
  };

  const renderWithContext = (ctx: VectorDrawContext, scaleFactor: number, customCellPx?: number) => {
    if (!alignment || !variantResult) return;
    const {
      cell,
      labelPx,
      cellTextPx,
      displayLabel,
      labelW,
      byVariants,
      cols,
      topH,
      nc,
      width,
      height,
    } = computeLayout(customCellPx);

    ctx.save();
    ctx.scale(scaleFactor, scaleFactor);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);

    if (mxType === 'maf') {
      const legW = Math.min(180, Math.max(110, nc * cell * 0.45));
      const legX = labelW + nc * cell - legW;
      const legY = 24;
      const legH = 12;

      ctx.fillStyle = '#333333';
      ctx.font = `bold ${Math.max(9, labelPx - 1)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText('Allele ratio (%)', legX + legW / 2, legY - 7);

      for (let i = 0; i <= 100; i++) {
        ctx.fillStyle = getMafColor(i);
        const x0 = legX + (i / 101) * legW;
        const w0 = legW / 101 + 0.6;
        ctx.fillRect(x0, legY, w0, legH);
      }
      ctx.strokeStyle = '#999999';
      ctx.lineWidth = 0.8;
      ctx.strokeRect(legX, legY, legW, legH);

      ctx.fillStyle = '#333333';
      ctx.font = `${Math.max(8, labelPx - 2)}px sans-serif`;
      for (let k = 0; k <= ploidy; k++) {
        const pct = Math.round((k / ploidy) * 100);
        const tx = legX + (pct / 100) * legW;
        ctx.beginPath();
        ctx.moveTo(tx, legY + legH);
        ctx.lineTo(tx, legY + legH - 4);
        ctx.strokeStyle = '#555555';
        ctx.stroke();
        ctx.fillText(String(pct), tx, legY + legH + 11);
      }
    }

    const chromLabel = alignment.chrom || (alignment.hasRef ? 'Reference' : 'Consensus');
    ctx.fillStyle = '#555555';
    ctx.font = `${Math.max(9, labelPx - 1)}px sans-serif`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(chromLabel, labelW - 12, topH - 18);

    cols.forEach((pos, j) => {
      const cx = labelW + j * cell + cell / 2;
      if (byVariants) {
        ctx.save();
        ctx.translate(cx, topH - 8);
        ctx.rotate(-Math.PI / 2);
        ctx.fillStyle = '#111111';
        ctx.font = `${Math.max(9, labelPx - 1)}px sans-serif`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(pos), 0, 0);
        ctx.restore();
      } else if (j === 0 || pos % 5 === 0) {
        ctx.fillStyle = '#333333';
        ctx.font = `${Math.max(8, labelPx - 2)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText(String(pos), cx, topH - 12);
      }
    });

    const coordToBaseIdx = new Map<string, Map<number, number>>();
    const isHetLetterMode = letterMode === 'mirror' || letterMode === 'ref_alt';
    if (mxType !== 'maf' && isHetLetterMode) {
      active.forEach((s) => {
        const rd = alignment.reads[s.id];
        const map = new Map<number, number>();
        if (rd && rd.ok) {
          for (let b = 0; b < rd.coord.length; b++) {
            const c = rd.coord[b];
            if (isMapped(c)) map.set(Math.round(c), b);
          }
        }
        coordToBaseIdx.set(s.id, map);
      });
    }

    active.forEach((sample, i) => {
      const y = topH + i * cell;
      const isFlipped = Boolean(alignment.reads[sample.id]?.flipped);
      ctx.fillStyle = isFlipped ? '#B45F06' : '#222222';
      ctx.font = `${labelPx}px sans-serif`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(displayLabel(sample), labelW - 12, y + cell / 2);

      cols.forEach((pos, j) => {
        const x = labelW + j * cell;
        const pad = 1.1;

        if (mxType === 'maf') {
          let r: number | undefined;
          if (byVariants) {
            r = filteredSites[j]?.ratios[sample.id];
          } else {
            const idx = pos - variantResult.cmin;
            r =
              idx >= 0 && idx < variantResult.L
                ? variantResult.ratioMatrix[sample.id]?.[idx]
                : undefined;
          }
          const valid = r !== undefined && Number.isFinite(r);
          ctx.fillStyle = valid ? getMafColor(r!) : '#EFEFEF';
          ctx.fillRect(x + pad, y + pad, cell - pad * 2, cell - pad * 2);

          if (valid && cell >= 16) {
            const rounded = Math.round(r!);
            ctx.fillStyle = rounded < 25 || rounded > 75 ? '#FFFFFF' : '#111111';
            ctx.font = `bold ${cellTextPx}px sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(rounded), x + cell / 2, y + cell / 2 + 0.5);
          }
        } else {
          const idx = pos - variantResult.cmin;
          const rawGt =
            idx >= 0 && idx < variantResult.L
              ? variantResult.baseMatrix[sample.id]?.[idx] || ''
              : '';
          const refBase =
            idx >= 0 && idx < variantResult.L ? variantResult.cons[idx] : '';

          let majorB = rawGt;
          let minorB: string | null = null;
          if (isHetLetterMode && rawGt && rawGt !== '-' && rawGt !== 'N') {
            const rd = alignment.reads[sample.id];
            const bIdx = coordToBaseIdx.get(sample.id)?.get(pos);
            if (rd && rd.ok && bIdx !== undefined) {
              const pair = resolveBaseCallPair(
                rd,
                bIdx,
                sample.ploidy || ploidy,
                analysisSettings,
                letterMode,
                refBase || null
              );
              if (
                pair.minorBase &&
                pair.minorBase !== pair.majorBase &&
                pair.minorBase !== 'N' &&
                pair.minorBase !== '-'
              ) {
                majorB = pair.majorBase;
                minorB = pair.minorBase;
              }
            }
          }

          const isHet = Boolean(minorB);
          const isRef = !isHet && majorB === refBase;
          const tintKey = isHet
            ? minorB !== refBase
              ? minorB!
              : majorB
            : majorB?.[0] || '';
          const bg =
            diffOnly && isRef ? '#FFFFFF' : BASE_FILL[tintKey] || '#F1F1F1';
          ctx.fillStyle = bg;
          ctx.fillRect(x + pad, y + pad, cell - pad * 2, cell - pad * 2);

          if (majorB && cell >= 14) {
            if (isHet && minorB) {
              const fitPx = Math.max(7, Math.min(cellTextPx, Math.floor(cell * 0.36)));
              ctx.font = `bold ${fitPx}px sans-serif`;
              ctx.textBaseline = 'middle';
              const wMaj = ctx.measureText(majorB).width;
              const wSlash = ctx.measureText('/').width;
              const wMin = ctx.measureText(minorB).width;
              let curX = x + cell / 2 - (wMaj + wSlash + wMin) / 2;
              const midY = y + cell / 2;

              ctx.textAlign = 'left';
              ctx.fillStyle = BASE_COL[majorB] || '#333333';
              ctx.fillText(majorB, curX, midY);
              curX += wMaj;
              ctx.fillStyle = '#64748B';
              ctx.fillText('/', curX, midY);
              curX += wSlash;
              ctx.fillStyle = BASE_COL[minorB] || '#333333';
              ctx.fillText(minorB, curX, midY);
            } else {
              ctx.fillStyle = BASE_COL[majorB[0]] || '#333333';
              ctx.font = isRef ? `${cellTextPx}px sans-serif` : `bold ${cellTextPx}px sans-serif`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(diffOnly && isRef ? '.' : majorB, x + cell / 2, y + cell / 2);
            }
          }
        }
      });
    });

    ctx.restore();
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !alignment || !variantResult) return;
    const dpr = window.devicePixelRatio || 2;
    const { width, height } = computeLayout();
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    renderWithContext(ctx as unknown as VectorDrawContext, dpr);
  }, [
    alignment,
    variantResult,
    analysisSettings,
    active,
    filteredSites,
    mxType,
    mafCols,
    diffOnly,
    letterMode,
    center,
    span,
    ploidy,
    hmPx,
    cellPt,
    hmLabelPt,
    previewCfg,
  ]);

  if (!alignment || !variantResult) return null;

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const { labelW } = computeLayout();
    const j = Math.floor((clickX - labelW) / effCellPx);
    if (mxType === 'maf' && mafCols === 'variants' && j >= 0 && j < filteredSites.length) {
      setViewport(filteredSites[j].pos);
      setActiveTab('chromatogram');
    } else if (j >= 0 && j < span) {
      const lo = Math.round(center - (span - 1) / 2);
      setViewport(lo + j);
      setActiveTab('chromatogram');
    }
  };

  const handleExport = (cfg: ExportConfig) => {
    const customCellPx = cfg.sameSize ? undefined : (cfg.heightCm / 2.54) * 96;
    exportFigureWithRenderer(
      cfg,
      `SangerBrowser_${mxType}_pos${Math.round(center)}`,
      () => {
        const d = computeLayout(customCellPx);
        return { width: d.width, height: d.height };
      },
      (vCtx, scaleFactor) => renderWithContext(vCtx, scaleFactor, customCellPx)
    );
  };

  return (
    <div>
      <div className="view-toolbar">
        <div style={{ flexBasis: '100%', display: 'flex', alignItems: 'center' }}>
          <span
            style={{
              fontWeight: 600,
              color: 'var(--text-primary, #0f172a)',
              background: 'var(--bg-subtle, #f1f5f9)',
              border: '1px solid var(--border-subtle, #e2e8f0)',
              borderRadius: 999,
              padding: '2px 10px',
              fontSize: 11.5,
            }}
          >
            Display variants: {filteredSites.length} / {variantResult.sites.length}
          </span>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
            <input
              type="radio"
              checked={mxType === 'maf'}
              onChange={() => updateDisplay({ mxType: 'maf' })}
            />
            <strong>Allele ratio %</strong>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
            <input
              type="radio"
              checked={mxType === 'bases'}
              onChange={() => updateDisplay({ mxType: 'bases' })}
            />
            <strong>Base calls</strong>
          </label>
        </div>

        {mxType === 'maf' && (
          <div
            style={{
              display: 'flex',
              gap: 10,
              alignItems: 'center',
              borderLeft: '1px solid #CBD5E1',
              paddingLeft: 12,
            }}
          >
            <label style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
              <input
                type="radio"
                checked={mafCols === 'variants'}
                onChange={() => setMafCols('variants')}
              />
              <span>All detected variants</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
              <input
                type="radio"
                checked={mafCols === 'window'}
                onChange={() => setMafCols('window')}
              />
              <span>Every base in view</span>
            </label>
          </div>
        )}

        {mxType === 'bases' && (
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 5,
              borderLeft: '1px solid #CBD5E1',
              paddingLeft: 12,
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={diffOnly}
              onChange={(e) => updateDisplay({ diffOnly: e.target.checked })}
            />
            <span>Differences only</span>
          </label>
        )}

        {mxType === 'maf' && mafCols === 'variants' && (
          <ToolbarPopover buttonLabel={<span>🔍 Filter variants</span>} title="Filter variants" width={250}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <span>Min pos</span>
              <input
                type="number"
                value={draftMin}
                onChange={(e) => setDraftMin(e.target.value)}
                placeholder="e.g. 211100"
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <span>Max pos</span>
              <input
                type="number"
                value={draftMax}
                onChange={(e) => setDraftMax(e.target.value)}
                placeholder="e.g. 211400"
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <span>Specific positions (e.g. 100, 120)</span>
              <input
                type="text"
                value={draftList}
                onChange={(e) => setDraftList(e.target.value)}
                placeholder="211167, 211260"
              />
            </label>
            <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
              <button
                type="button"
                className="btn-primary"
                style={{ flex: 1 }}
                onClick={() => {
                  const nums = draftList
                    .split(/[\s,;]+/)
                    .map((x: string) => parseInt(x, 10))
                    .filter((n: number) => Number.isFinite(n));
                  updateDisplay({
                    hmFilter: {
                      draftMin,
                      draftMax,
                      draftList,
                      min: draftMin.trim() ? Number(draftMin) : null,
                      max: draftMax.trim() ? Number(draftMax) : null,
                      list: nums,
                    },
                  });
                }}
              >
                Apply
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  setDraftMin('');
                  setDraftMax('');
                  setDraftList('');
                  updateDisplay({
                    hmFilter: { draftMin: '', draftMax: '', draftList: '', min: null, max: null, list: [] },
                  });
                }}
              >
                Clear
              </button>
            </div>
          </ToolbarPopover>
        )}

        <ToolbarPopover buttonLabel={<span>⚙ Display settings</span>} title="Display settings" width={240}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span>Cell size (px, square)</span>
            <input
              type="number"
              min={12}
              max={200}
              value={hmPx}
              onChange={(e) => setHmPx(Math.max(12, Number(e.target.value) || 28))}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span>Cell text size (pt)</span>
            <input
              type="number"
              min={4}
              max={40}
              value={cellPt}
              onChange={(e) => setCellPt(Number(e.target.value) || 10)}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span>Label / legend size (pt)</span>
            <input
              type="number"
              min={4}
              max={40}
              value={hmLabelPt}
              onChange={(e) => setHmLabelPt(Number(e.target.value) || 10)}
            />
          </label>
        </ToolbarPopover>

        <ExportPopover
          defaultHeightCm={0.75}
          heightLabel="Cell size (cm, square)"
          allowWidth={false}
          previewActive={Boolean(previewCfg && !previewCfg.sameSize)}
          onApplyPreview={(cfg) => setPreviewCfg(cfg)}
          onResetPreview={() => setPreviewCfg(null)}
          onDownload={handleExport}
        />
      </div>

      {mxType === 'maf' && mafCols === 'variants' && filteredSites.length === 0 ? (
        <div className="info-box">No variant sites match the current thresholds / filter.</div>
      ) : (
        <div style={{ overflowX: 'auto', background: '#FFFFFF', padding: '4px 0' }}>
          <canvas
            ref={canvasRef}
            onClick={handleCanvasClick}
            style={{ cursor: 'pointer', display: 'block' }}
          />
        </div>
      )}
    </div>
  );
};
