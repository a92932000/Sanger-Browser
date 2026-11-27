import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useAnalysisStore } from '../store/analysisStore';
import { useDisplayStore } from '../store/displayStore';
import { AlignedRead, BASE_COL, VAR_COL, VariantType } from '../types/sanger';
import { VectorDrawContext } from '../utils/vectorCanvas';
import {
  ExportConfig,
  ExportPopover,
  exportFigureWithRenderer,
  ToolbarPopover,
} from './ToolbarPopover';

const VAR_DARK: Record<VariantType, string> = {
  SNP: '#C99A00',
  DEL: '#C2185B',
  INS: '#7E4BB5',
  MIX: '#E07000',
};

function traceIndexToCoord(rd: AlignedRead, t: number): number {
  const n = rd.peakPos.length;
  if (n === 0) return t;
  if (t <= rd.peakPos[0]) {
    const step = n > 1 ? Math.max(1, rd.peakPos[1] - rd.peakPos[0]) : 10;
    return rd.coord[0] - (rd.peakPos[0] - t) / step;
  }
  if (t >= rd.peakPos[n - 1]) {
    const step = n > 1 ? Math.max(1, rd.peakPos[n - 1] - rd.peakPos[n - 2]) : 10;
    return rd.coord[n - 1] + (t - rd.peakPos[n - 1]) / step;
  }
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (rd.peakPos[mid] <= t) lo = mid;
    else hi = mid;
  }
  const span = Math.max(1e-6, rd.peakPos[hi] - rd.peakPos[lo]);
  const frac = (t - rd.peakPos[lo]) / span;
  return rd.coord[lo] + frac * (rd.coord[hi] - rd.coord[lo]);
}

function coordToTraceRange(rd: AlignedRead, cLo: number, cHi: number): [number, number] {
  const n = rd.peakPos.length;
  const nt = rd.trace.A.length;
  if (n === 0 || nt === 0) return [0, -1];
  let idxLo = 0;
  while (idxLo < n - 1 && rd.coord[idxLo] < cLo) idxLo++;
  let idxHi = idxLo;
  while (idxHi < n - 1 && rd.coord[idxHi] <= cHi) idxHi++;

  const tStart = Math.max(0, Math.floor(rd.peakPos[Math.max(0, idxLo - 1)]));
  const tEnd = Math.min(nt - 1, Math.ceil(rd.peakPos[Math.min(n - 1, idxHi + 1)]));
  return [tStart, tEnd];
}

export const SitePanelsView: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const alignment = useAnalysisStore((s) => s.alignment);
  const samples = useAnalysisStore((s) => s.samples);
  const variantResult = useAnalysisStore((s) => s.variantResult);

  const setViewport = useDisplayStore((s) => s.setViewport);
  const setActiveTab = useDisplayStore((s) => s.setActiveTab);

  const [showLetters, setShowLetters] = useState(true);
  const [scaleMode, setScaleMode] = useState<'cell' | 'site' | 'sample'>('cell');
  const [flank, setFlank] = useState(1);
  const [rowPx, setRowPx] = useState(45);
  const [siteW, setSiteW] = useState(55);
  const [maxSites, setMaxSites] = useState(12);

  const [labelPt, setLabelPt] = useState(10);
  const [basePt, setBasePt] = useState(10);
  const [lwd, setLwd] = useState(1.5);
  const [gapLines, setGapLines] = useState(0.5);

  const [draftMin, setDraftMin] = useState('');
  const [draftMax, setDraftMax] = useState('');
  const [draftList, setDraftList] = useState('');
  const [filterCfg, setFilterCfg] = useState<{ min: number | null; max: number | null; list: number[] }>({
    min: null,
    max: null,
    list: [],
  });
  const [previewCfg, setPreviewCfg] = useState<ExportConfig | null>(null);

  const active = samples.filter((s) => s.use && alignment?.reads[s.id]?.ok);

  const sites = useMemo(() => {
    let list = variantResult?.sites || [];
    if (filterCfg.list.length > 0) {
      const set = new Set(filterCfg.list);
      list = list.filter((s) => set.has(s.pos));
    } else {
      if (filterCfg.min !== null) list = list.filter((s) => s.pos >= filterCfg.min!);
      if (filterCfg.max !== null) list = list.filter((s) => s.pos <= filterCfg.max!);
    }
    return list.slice(0, maxSites);
  }, [variantResult, filterCfg, maxSites]);

  const effRowH = previewCfg && !previewCfg.sameSize ? (previewCfg.heightCm / 2.54) * 96 : rowPx;

  const computeLayout = (customRowH?: number) => {
    const labelPx = Math.round(labelPt * 1.33);
    const basePx = Math.round(basePt * 1.33);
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
    const panelW = siteW;
    const panelGap = 12;
    const topLegendH = 26;
    const headerBoxH = 42;
    const topH = topLegendH + headerBoxH + 4;
    const rowH = customRowH || effRowH;
    const width = labelW + sites.length * panelW + Math.max(0, sites.length - 1) * panelGap + 16;
    const height = topH + active.length * rowH + 10;
    return {
      labelPx,
      basePx,
      displayLabel,
      labelW,
      panelW,
      panelGap,
      topLegendH,
      headerBoxH,
      topH,
      rowH,
      width,
      height,
    };
  };

  const renderWithContext = (ctx: VectorDrawContext, scaleFactor: number, customRowH?: number) => {
    if (!alignment || !variantResult || sites.length === 0) return;
    const {
      labelPx,
      basePx,
      displayLabel,
      labelW,
      panelW,
      panelGap,
      topLegendH,
      headerBoxH,
      topH,
      rowH,
      width,
      height,
    } = computeLayout(customRowH);

    ctx.save();
    ctx.scale(scaleFactor, scaleFactor);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);

    const legItems: VariantType[] = ['SNP', 'DEL', 'INS', 'MIX'];
    let lx = width - 16;
    ctx.font = `${Math.max(9, labelPx - 2)}px sans-serif`;
    ctx.textBaseline = 'middle';
    for (let k = legItems.length - 1; k >= 0; k--) {
      const key = legItems[k];
      const tw = ctx.measureText(key).width;
      lx -= tw;
      ctx.fillStyle = '#444444';
      ctx.textAlign = 'left';
      ctx.fillText(key, lx, 12);
      lx -= 15;
      ctx.fillStyle = VAR_COL[key];
      ctx.fillRect(lx, 6, 11, 11);
      ctx.strokeStyle = VAR_DARK[key];
      ctx.lineWidth = 0.7;
      ctx.strokeRect(lx, 6, 11, 11);
      lx -= 9;
    }

    active.forEach((sample, i) => {
      const yMid = topH + i * rowH + rowH / 2;
      const isFlipped = Boolean(alignment.reads[sample.id]?.flipped);
      ctx.fillStyle = isFlipped ? '#B45F06' : '#222222';
      ctx.font = `${labelPx}px sans-serif`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(displayLabel(sample), labelW - 12, yMid);
    });

    const cellData = sites.map((site) => {
      const lo = site.pos - flank - 0.5;
      const hi = site.pos + flank + 0.5;
      return active.map((sample) => {
        const rd = alignment.reads[sample.id];
        if (!rd || !rd.ok) return null;
        const [tStart, tEnd] = coordToTraceRange(rd, lo, hi);
        const pts: { t: number; c: number }[] = [];
        let localMax = 1;
        for (let t = tStart; t <= tEnd; t++) {
          const c = traceIndexToCoord(rd, t);
          if (c >= lo && c <= hi) {
            pts.push({ t, c });
            const m = Math.max(rd.trace.A[t], rd.trace.C[t], rd.trace.G[t], rd.trace.T[t]);
            if (m > localMax) localMax = m;
          }
        }
        return { rd, pts, localMax };
      });
    });

    const siteMax = sites.map((_, sIdx) =>
      Math.max(1, ...cellData[sIdx].map((c) => (c ? c.localMax : 0)))
    );
    const sampleMax = active.map((_, rIdx) =>
      Math.max(1, ...sites.map((_, sIdx) => cellData[sIdx][rIdx]?.localMax || 0))
    );

    const nb = 1 + 2 * flank;
    const unitW = panelW / nb;
    const gapPx = gapLines * basePx * 0.6;

    sites.forEach((site, sIdx) => {
      const x0 = labelW + sIdx * (panelW + panelGap);
      const vType: VariantType = site.type || 'SNP';
      const headerBg = VAR_COL[vType];

      ctx.fillStyle = headerBg;
      ctx.fillRect(x0, topLegendH, panelW, headerBoxH);

      ctx.fillStyle = '#111111';
      ctx.font = `bold ${labelPx}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(site.pos), x0 + panelW / 2, topLegendH + 15);

      ctx.fillStyle = '#555555';
      ctx.font = `${Math.max(9, labelPx - 2)}px sans-serif`;
      ctx.fillText(`${site.ref}>${site.alt}`, x0 + panelW / 2, topLegendH + 31);

      const centerColX = x0 + flank * unitW;
      ctx.fillStyle = headerBg + '55';
      ctx.fillRect(centerColX, topH, unitW, active.length * rowH);

      active.forEach((_, rIdx) => {
        const yTop = topH + rIdx * rowH;
        const yBot = yTop + rowH - gapPx;

        if (rIdx > 0) {
          ctx.beginPath();
          ctx.moveTo(x0, yTop - gapPx / 2);
          ctx.lineTo(x0 + panelW, yTop - gapPx / 2);
          ctx.strokeStyle = '#DCDCDC';
          ctx.lineWidth = 0.8;
          ctx.stroke();
        }

        const cell = cellData[sIdx][rIdx];
        if (!cell) return;
        const { rd, pts, localMax } = cell;
        const denom =
          scaleMode === 'site'
            ? siteMax[sIdx]
            : scaleMode === 'sample'
            ? sampleMax[rIdx]
            : localMax;

        const lo = site.pos - flank - 0.5;
        const hi = site.pos + flank + 0.5;
        const letterSpace = showLetters ? basePx + 3 : 2;
        const traceH = Math.max(8, rowH - gapPx - letterSpace);

        const channels: ('A' | 'C' | 'G' | 'T')[] = ['A', 'C', 'G', 'T'];
        channels.forEach((ch) => {
          ctx.beginPath();
          ctx.strokeStyle = BASE_COL[ch];
          ctx.lineWidth = lwd;
          let started = false;
          for (const pt of pts) {
            const px = x0 + ((pt.c - lo) / (hi - lo)) * panelW;
            const py = yBot - (rd.trace[ch][pt.t] / denom) * traceH;
            if (!started) {
              ctx.moveTo(px, py);
              started = true;
            } else {
              ctx.lineTo(px, py);
            }
          }
          ctx.stroke();
        });

        if (showLetters) {
          for (let bIdx = 0; bIdx < rd.coord.length; bIdx++) {
            const c = rd.coord[bIdx];
            if (c >= site.pos - flank && c <= site.pos + flank) {
              const base = rd.p1[bIdx];
              const bx = x0 + ((c - lo) / (hi - lo)) * panelW;
              ctx.fillStyle = BASE_COL[base] || '#333333';
              ctx.font = `bold ${basePx}px sans-serif`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'top';
              ctx.fillText(base, bx, yTop + 2);
            }
          }
        }
      });
    });

    ctx.restore();
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !alignment || !variantResult || sites.length === 0) return;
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
    active,
    sites,
    flank,
    rowPx,
    siteW,
    scaleMode,
    showLetters,
    labelPt,
    basePt,
    lwd,
    gapLines,
    previewCfg,
  ]);

  if (!alignment || !variantResult) return null;

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const { labelW, panelGap } = computeLayout();
    const sIdx = Math.floor((clickX - labelW) / (siteW + panelGap));
    if (sIdx >= 0 && sIdx < sites.length) {
      setViewport(sites[sIdx].pos);
      setActiveTab('chromatogram');
    }
  };

  const handleDownload = (cfg: ExportConfig) => {
    const customRowH = cfg.sameSize ? undefined : (cfg.heightCm / 2.54) * 96;
    exportFigureWithRenderer(
      cfg,
      'SangerBrowser_sites',
      () => {
        const d = computeLayout(customRowH);
        return { width: d.width, height: d.height };
      },
      (vCtx, scaleFactor) => renderWithContext(vCtx, scaleFactor, customRowH)
    );
  };

  return (
    <div>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 10,
          alignItems: 'center',
          marginTop: 8,
          marginBottom: 8,
          padding: '6px 10px',
          background: '#F8FAFC',
          border: '1px solid #E2E8F0',
          borderRadius: 6,
          fontSize: 12,
        }}
      >
        <label style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={showLetters}
            onChange={(e) => setShowLetters(e.target.checked)}
          />
          <span>Base letters</span>
        </label>

        <select
          value={scaleMode}
          onChange={(e) => setScaleMode(e.target.value as any)}
          style={{ padding: '4px 6px' }}
        >
          <option value="cell">Scale: each panel</option>
          <option value="site">Scale: each site (all samples)</option>
          <option value="sample">Scale: each sample (all sites)</option>
        </select>

        <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <span>Flank (± bp)</span>
          <input
            type="number"
            min={0}
            max={20}
            step={1}
            value={flank}
            onChange={(e) => setFlank(Math.max(0, Number(e.target.value) || 0))}
            style={{ width: 52 }}
          />
        </label>

        <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <span>Row height (px)</span>
          <input
            type="number"
            min={20}
            max={400}
            step={5}
            value={rowPx}
            onChange={(e) => setRowPx(Math.max(20, Number(e.target.value) || 45))}
            style={{ width: 58 }}
          />
        </label>

        <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <span>Width per site (px)</span>
          <input
            type="number"
            min={25}
            max={800}
            step={5}
            value={siteW}
            onChange={(e) => setSiteW(Math.max(25, Number(e.target.value) || 55))}
            style={{ width: 58 }}
          />
        </label>

        <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <span>Max sites</span>
          <input
            type="number"
            min={1}
            max={60}
            value={maxSites}
            onChange={(e) => setMaxSites(Math.max(1, Number(e.target.value) || 12))}
            style={{ width: 54 }}
          />
        </label>

        <ToolbarPopover buttonLabel={<span>⚙ Panel settings</span>} title="Panel settings" width={240}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span>Name size (pt)</span>
            <input
              type="number"
              min={4}
              max={40}
              value={labelPt}
              onChange={(e) => setLabelPt(Number(e.target.value) || 10)}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span>Base letter size (pt)</span>
            <input
              type="number"
              min={4}
              max={40}
              value={basePt}
              onChange={(e) => setBasePt(Number(e.target.value) || 10)}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span>Line width</span>
            <input
              type="number"
              min={0.5}
              max={6}
              step={0.25}
              value={lwd}
              onChange={(e) => setLwd(Number(e.target.value) || 1.5)}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span>Gap between rows (text lines)</span>
            <input
              type="number"
              min={0}
              max={5}
              step={0.25}
              value={gapLines}
              onChange={(e) => setGapLines(Number(e.target.value) || 0)}
            />
          </label>
        </ToolbarPopover>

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
                  .map((x) => parseInt(x, 10))
                  .filter((n) => Number.isFinite(n));
                setFilterCfg({
                  min: draftMin.trim() ? Number(draftMin) : null,
                  max: draftMax.trim() ? Number(draftMax) : null,
                  list: nums,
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
                setFilterCfg({ min: null, max: null, list: [] });
              }}
            >
              Clear
            </button>
          </div>
        </ToolbarPopover>

        <ExportPopover
          defaultHeightCm={1.3}
          heightLabel="Row height (cm)"
          allowWidth={false}
          previewActive={Boolean(previewCfg && !previewCfg.sameSize)}
          onApplyPreview={(cfg) => setPreviewCfg(cfg)}
          onResetPreview={() => setPreviewCfg(null)}
          onDownload={handleDownload}
        />
      </div>

      <div style={{ fontSize: 12, color: '#64748B', marginBottom: 8 }}>
        Each panel shows the variant base and the flank (± bp) on each side for all samples; click a panel to centre the other tabs on that site.
      </div>

      {sites.length === 0 ? (
        <div className="info-box">No variants match the current settings / filter.</div>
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
