import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useAnalysisStore } from '../store/analysisStore';
import { useDisplayStore } from '../store/displayStore';
import { BASE_COL, VAR_COL, VariantType, isMapped } from '../types/sanger';
import { getReadWarp, getTraceWindow } from '../utils/traceWarp';
import {
  BaseLetterMode,
  drawBaseCallLabel,
  resolveBaseCallPair,
} from '../utils/baseCallDisplay';
import { ExportConfig, ExportPopover, ToolbarPopover } from './ToolbarPopover';
import { PdfVectorContext, SvgVectorContext } from '../utils/vectorCanvas';
import { generateVcfContent } from '../utils/localDbAndVcf';

const VAR_DARK: Record<VariantType, string> = {
  SNP: '#C99A00',
  DEL: '#C2185B',
  INS: '#7E4BB5',
  MIX: '#E07000',
};

interface SiteSpanInfo {
  site: any;
  siteStart: number;
  siteEnd: number;
  delLen: number;
  nb: number;
  panelW: number;
  x0: number;
}

export const SitePanelsView: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const alignment = useAnalysisStore((s) => s.alignment);
  const samples = useAnalysisStore((s) => s.samples);
  const variantResult = useAnalysisStore((s) => s.variantResult);
  const analysisSettings = useAnalysisStore((s) => s.settings);

  const setViewport = useDisplayStore((s) => s.setViewport);
  const setActiveTab = useDisplayStore((s) => s.setActiveTab);

  const letterMode = useDisplayStore((s) => s.letterMode);
  const setLetterMode = useDisplayStore((s) => s.setLetterMode);
  const [scaleMode, setScaleMode] = useState<'cell' | 'site' | 'sample'>('cell');
  const [flank, setFlank] = useState(1);
  const [rowPx, setRowPx] = useState(48);
  const [unitW, setUnitW] = useState(22);
  const [maxSites, setMaxSites] = useState(0);

  const [labelPt, setLabelPt] = useState(10);
  const [basePt, setBasePt] = useState(10);
  const [lwd, setLwd] = useState(1.5);
  const [gapLines, setGapLines] = useState(0.5);

  const hmFilter = useDisplayStore((s) => s.hmFilter);
  const updateDisplay = useDisplayStore((s) => s.updateDisplay);
  const [draftMin, setDraftMin] = useState(hmFilter.draftMin);
  const [draftMax, setDraftMax] = useState(hmFilter.draftMax);
  const [draftList, setDraftList] = useState(hmFilter.draftList);
  const filterCfg = hmFilter;
  const labelCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    setDraftMin(hmFilter.draftMin);
    setDraftMax(hmFilter.draftMax);
    setDraftList(hmFilter.draftList);
  }, [hmFilter.draftMin, hmFilter.draftMax, hmFilter.draftList]);
  const [previewCfg, setPreviewCfg] = useState<ExportConfig | null>(null);

  const active = useMemo(
    () => samples.filter((s) => s.use && alignment?.reads[s.id]?.ok),
    [samples, alignment]
  );

  const sites = useMemo(() => {
    let list = variantResult?.sites || [];
    if (filterCfg.list.length > 0) {
      const set = new Set(filterCfg.list);
      list = list.filter((s) => set.has(s.pos));
    } else {
      if (filterCfg.min !== null) list = list.filter((s) => s.pos >= filterCfg.min!);
      if (filterCfg.max !== null) list = list.filter((s) => s.pos <= filterCfg.max!);
    }
    return maxSites > 0 ? list.slice(0, maxSites) : list;
  }, [variantResult, filterCfg, maxSites]);

  const effRowH =
    previewCfg && !previewCfg.sameSize ? (previewCfg.heightCm / 2.54) * 96 : rowPx;

  const siteLayout = useMemo(() => {
    const labelPx = Math.round(labelPt * 1.33);
    const labelW = Math.max(
      125,
      ...active.map((s) => s.name.length * (labelPx * 0.65) + 24)
    );
    const panelGap = 14;
    const events = variantResult?.events || [];

    const readDelSpans: Array<{ start: number; end: number }> = [];
    if (alignment) {
      for (const s of active) {
        const rd = alignment.reads[s.id];
        if (!rd || !rd.ok) continue;
        let prevC = Number.NaN;
        for (let i = 0; i < rd.coord.length; i++) {
          const c = rd.coord[i];
          if (!isMapped(c)) continue;
          if (Number.isFinite(prevC) && c - prevC > 1.5) {
            readDelSpans.push({ start: prevC + 1, end: c - 1 });
          }
          prevC = c;
        }
      }
    }

    let curX = labelW;
    const items: SiteSpanInfo[] = sites.map((site) => {
      const vType: VariantType = site.type || 'SNP';
      const siteStart = Number(site.pos);
      let siteEnd = Number((site as any).end ?? (site as any).hi ?? siteStart);

      if (vType === 'DEL') {
        const refStr = String(site.ref || '');
        const altStr = String(site.alt || '');
        if (refStr.length > 1) {
          const inferredLen =
            altStr === '-' || altStr === ''
              ? refStr.length
              : Math.max(1, refStr.length - altStr.length);
          siteEnd = Math.max(siteEnd, siteStart + inferredLen - 1);
        }
        for (const span of readDelSpans) {
          if (Math.abs(span.start - siteStart) <= 1) {
            siteEnd = Math.max(siteEnd, span.end);
          }
        }
        for (const ev of events) {
          if (ev.k > 0) {
            const evLo = Number((ev as any).lo ?? (ev as any).bp ?? 0);
            if (Math.abs(evLo - siteStart) <= 1) {
              siteEnd = Math.max(siteEnd, siteStart + ev.k - 1);
            }
          }
        }
      }

      const delLen = Math.max(1, siteEnd - siteStart + 1);
      const nb = delLen + 2 * flank;
      const panelW = Math.max(58, nb * unitW);
      const info: SiteSpanInfo = {
        site,
        siteStart,
        siteEnd,
        delLen,
        nb,
        panelW,
        x0: curX,
      };
      curX += panelW + panelGap;
      return info;
    });

    const totalWidth = Math.max(320, curX - panelGap + 16);
    const topLegendH = 26;
    const headerBoxH = 42;
    const topH = topLegendH + headerBoxH + 4;
    const totalHeight = topH + active.length * effRowH + 10;

    return {
      labelW,
      unitW,
      panelGap,
      items,
      totalWidth,
      totalHeight,
      topLegendH,
      headerBoxH,
      topH,
    };
  }, [active, sites, flank, unitW, labelPt, effRowH, alignment, variantResult]);

  const drawScene = (ctx: any, customRowH?: number) => {
    if (!alignment || !variantResult || siteLayout.items.length === 0) return;

    const labelPx = Math.round(labelPt * 1.33);
    const basePx = Math.round(basePt * 1.33);
    const rowH = customRowH || effRowH;
    const {
      labelW,
      items,
      totalWidth: width,
      topLegendH,
      headerBoxH,
      topH,
    } = siteLayout;
    const height = topH + active.length * rowH + 10;
    const gapPx = gapLines * basePx * 0.6;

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
      ctx.fillStyle = '#222222';
      ctx.font = `${labelPx}px sans-serif`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(sample.name, labelW - 12, yMid);
    });

    const cellData: Array<
      Array<{
        rd: any;
        warp: ReturnType<typeof getReadWarp>;
        pts: { t: number; c: number }[];
        localMax: number;
      } | null>
    > = items.map((info) => {
      const lo = info.siteStart - flank - 0.5;
      const hi = info.siteEnd + flank + 0.5;
      return active.map((sample) => {
        const rd = alignment.reads[sample.id];
        if (!rd || !rd.ok) return null;
        const warp = getReadWarp(rd);
        const [tStart, tEnd] = getTraceWindow(warp.ct, lo, hi);
        const pts: { t: number; c: number }[] = [];
        let localMax = 1;
        for (let t = tStart; t <= tEnd; t++) {
          const c = warp.ct[t];
          if (c >= lo && c <= hi) {
            pts.push({ t, c });
            const m = Math.max(
              rd.trace.A[t],
              rd.trace.C[t],
              rd.trace.G[t],
              rd.trace.T[t]
            );
            if (m > localMax) localMax = m;
          }
        }
        return { rd, warp, pts, localMax };
      });
    });

    const siteMaxes = items.map((_, sIdx) =>
      Math.max(1, ...cellData[sIdx].map((c) => (c ? c.localMax : 0)))
    );
    const sampleMaxes = active.map((_, rIdx) =>
      Math.max(1, ...cellData.map((col) => (col[rIdx] ? col[rIdx]!.localMax : 0)))
    );

    items.forEach((info, sIdx) => {
      const { site, siteStart, siteEnd, delLen, panelW, x0 } = info;
      const vType: VariantType = site.type || 'SNP';
      const headerBg = VAR_COL[vType];
      const lo = siteStart - flank - 0.5;
      const hi = siteEnd + flank + 0.5;
      const spanCoord = Math.max(1e-6, hi - lo);
      const coordToX = (c: number) => x0 + ((c - lo) / spanCoord) * panelW;
      const cellW = panelW / Math.max(1, info.nb);

      ctx.fillStyle = headerBg;
      ctx.fillRect(x0, topLegendH, panelW, headerBoxH);

      ctx.fillStyle = '#111111';
      ctx.font = `bold ${labelPx}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const posLabel =
        delLen > 1 ? `${siteStart}-${siteEnd}` : String(siteStart);
      ctx.fillText(posLabel, x0 + panelW / 2, topLegendH + 15);

      ctx.fillStyle = '#475569';
      ctx.font = `${Math.max(9, labelPx - 2)}px sans-serif`;
      const subLabel =
        vType === 'DEL' && delLen > 1
          ? `DEL ${delLen}bp`
          : `${site.ref}>${site.alt}`;
      ctx.fillText(subLabel, x0 + panelW / 2, topLegendH + 31);

      const hlX1 = coordToX(siteStart - 0.5);
      const hlX2 = coordToX(siteEnd + 0.5);
      ctx.fillStyle = headerBg + '55';
      ctx.fillRect(hlX1, topH, hlX2 - hlX1, active.length * rowH);

      active.forEach((sampleObj, rIdx) => {
        const cell = cellData[sIdx][rIdx];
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

        if (!cell) return;
        const { rd, warp, pts, localMax } = cell;
        const denom =
          scaleMode === 'site'
            ? siteMaxes[sIdx]
            : scaleMode === 'sample'
            ? sampleMaxes[rIdx]
            : localMax;

        const delCoordRanges: [number, number][] = [];
        let prevMapped = Number.NaN;
        for (let bIdx = 0; bIdx < rd.coord.length; bIdx++) {
          const c = rd.coord[bIdx];
          if (!isMapped(c)) continue;
          if (Number.isFinite(prevMapped) && c - prevMapped > 1.5) {
            const gLo = prevMapped + 0.5;
            const gHi = c - 0.5;
            if (gHi > gLo && gHi >= lo && gLo <= hi) {
              delCoordRanges.push([gLo, gHi]);
            }
          }
          prevMapped = c;
        }

        const inDelGap = (cVal: number) =>
          delCoordRanges.some(([gLo, gHi]) => cVal > gLo && cVal < gHi);

        if (delCoordRanges.length > 0) {
          ctx.save();
          ctx.beginPath();
          ctx.strokeStyle = '#94A3B8';
          ctx.lineWidth = 1.2;
          for (const [gLo, gHi] of delCoordRanges) {
            const sx = Math.max(x0, coordToX(gLo));
            const ex = Math.min(x0 + panelW, coordToX(gHi));
            for (let dx = sx; dx < ex; dx += 6) {
              ctx.moveTo(dx, yBot - 1);
              ctx.lineTo(Math.min(dx + 3.5, ex), yBot - 1);
            }
          }
          ctx.stroke();
          ctx.restore();
        }

        const letterSpace = letterMode !== 'off' ? basePx + 4 : 2;
        const traceH = Math.max(8, rowH - gapPx - letterSpace);

        const channels: ('A' | 'C' | 'G' | 'T')[] = ['A', 'C', 'G', 'T'];
        channels.forEach((ch) => {
          ctx.beginPath();
          ctx.strokeStyle = BASE_COL[ch];
          ctx.lineWidth = lwd;
          let started = false;
          let lastPx = 0;
          let lastC = Number.NaN;
          for (const pt of pts) {
            if (inDelGap(pt.c)) {
              if (started) {
                const gapLeft = delCoordRanges.find(([gLo]) => lastC <= gLo && pt.c > gLo);
                ctx.lineTo(gapLeft ? coordToX(gapLeft[0]) : lastPx + 1.5, yBot);
                started = false;
              }
              lastC = pt.c;
              continue;
            }
            const px = coordToX(pt.c);
            const py = yBot - (rd.trace[ch][pt.t] / denom) * traceH;
            if (!started) {
              const gapRight = delCoordRanges.find(
                ([, gHi]) => Number.isFinite(lastC) && lastC < gHi && pt.c >= gHi
              );
              if (gapRight) {
                ctx.moveTo(coordToX(gapRight[1]), yBot);
                ctx.lineTo(px, py);
              } else {
                ctx.moveTo(px, py);
              }
              started = true;
            } else {
              ctx.lineTo(px, py);
            }
            lastPx = px;
            lastC = pt.c;
          }
          ctx.stroke();
        });

        if (letterMode !== 'off') {
          for (let bIdx = 0; bIdx < warp.x.length; bIdx++) {
            const c = warp.x[bIdx];
            if (c >= lo && c <= hi) {
              const { majorBase, minorBase, isIns } = resolveBaseCallPair(
                rd,
                bIdx,
                sampleObj.ploidy || 2,
                analysisSettings,
                letterMode
              );
              drawBaseCallLabel(
                ctx,
                majorBase,
                minorBase,
                coordToX(c),
                yTop,
                basePx,
                cellW,
                isIns
              );
            }
          }
        }
      });
    });
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !alignment || !variantResult || siteLayout.items.length === 0) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 2;
    const { totalWidth: width, totalHeight: height } = siteLayout;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.scale(dpr, dpr);
    drawScene(ctx);
    ctx.restore();

    const lCanvas = labelCanvasRef.current;
    if (lCanvas) {
      const lCtx = lCanvas.getContext('2d');
      if (lCtx) {
        const lw = siteLayout.labelW;
        lCanvas.width = Math.round(lw * dpr);
        lCanvas.height = Math.round(height * dpr);
        lCanvas.style.width = `${lw}px`;
        lCanvas.style.height = `${height}px`;
        lCtx.save();
        lCtx.setTransform(1, 0, 0, 1, 0, 0);
        lCtx.scale(dpr, dpr);
        drawScene(lCtx);
        lCtx.strokeStyle = '#E2E8F0';
        lCtx.lineWidth = 1;
        lCtx.beginPath();
        lCtx.moveTo(lw - 0.5, 0);
        lCtx.lineTo(lw - 0.5, height);
        lCtx.stroke();
        lCtx.restore();
      }
    }
  }, [
    alignment,
    variantResult,
    analysisSettings,
    active,
    siteLayout,
    flank,
    rowPx,
    unitW,
    scaleMode,
    letterMode,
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
    const hit = siteLayout.items.find(
      (item) => clickX >= item.x0 && clickX <= item.x0 + item.panelW
    );
    if (hit) {
      const midPos = Math.round((hit.siteStart + hit.siteEnd) / 2);
      const targetSpan = Math.max(30, hit.delLen + 2 * flank + 12);
      setViewport(midPos, targetSpan);
      setActiveTab('chromatogram');
    }
  };

  const handleDownload = (cfg: ExportConfig) => {
    const customRowH = cfg.sameSize ? undefined : (cfg.heightCm / 2.54) * 96;
    const w = siteLayout.totalWidth;
    const h = siteLayout.topH + active.length * (customRowH || effRowH) + 10;
    const link = document.createElement('a');

    if (cfg.format === 'png') {
      const offscreen = document.createElement('canvas');
      const scaleFactor = cfg.dpi / 96;
      offscreen.width = Math.round(w * scaleFactor);
      offscreen.height = Math.round(h * scaleFactor);
      const ctx = offscreen.getContext('2d');
      if (!ctx) return;
      ctx.scale(scaleFactor, scaleFactor);
      drawScene(ctx, customRowH);
      link.download = 'SangerBrowser_sites.png';
      link.href = offscreen.toDataURL('image/png');
      link.click();
    } else if (cfg.format === 'svg') {
      const svgCtx = new SvgVectorContext(w, h);
      drawScene(svgCtx as any, customRowH);
      const blob = new Blob([svgCtx.toSvgString()], {
        type: 'image/svg+xml;charset=utf-8',
      });
      link.download = 'SangerBrowser_sites.svg';
      link.href = URL.createObjectURL(blob);
      link.click();
    } else {
      const pdfCtx = new PdfVectorContext(w, h);
      drawScene(pdfCtx as any, customRowH);
      const blob = new Blob([pdfCtx.toPdfBytes() as any], {
        type: 'application/pdf',
      });
      link.download = 'SangerBrowser_sites.pdf';
      link.href = URL.createObjectURL(blob);
      link.click();
    }
  };

  const handleExportVcf = () => {
    const vcfText = generateVcfContent({
      variantResult,
      samples,
      reads: alignment.reads,
      chromName: alignment.chrom || (alignment.hasRef ? 'Reference' : 'Consensus'),
      hasRef: alignment.hasRef,
      refLength: alignment.refSeq?.length,
    });
    const blob = new Blob([vcfText], { type: 'text/vcf;charset=utf-8' });
    const link = document.createElement('a');
    link.download = 'SangerBrowser_variants.vcf';
    link.href = URL.createObjectURL(blob);
    link.click();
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
            Display variants: {sites.length} / {variantResult.sites.length}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ color: '#475569' }}>Base letters</span>
          <select
            value={letterMode}
            onChange={(e) => setLetterMode(e.target.value as BaseLetterMode)}
            style={{ padding: '4px 6px' }}
          >
            <option value="major">Major allele</option>
            <option value="mirror">Hetero REF/ALT</option>
            <option value="off">Off</option>
          </select>
        </div>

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
            <span>Row height (px)</span>
            <input
              type="number"
              min={20}
              max={400}
              step={2}
              value={rowPx}
              onChange={(e) => setRowPx(Math.max(20, Number(e.target.value) || 48))}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span>Base width (px/bp)</span>
            <input
              type="number"
              min={10}
              max={100}
              step={1}
              value={unitW}
              onChange={(e) => setUnitW(Math.max(10, Number(e.target.value) || 22))}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span>Scaling</span>
            <select
              value={scaleMode}
              onChange={(e) => setScaleMode(e.target.value as any)}
            >
              <option value="cell">Each panel</option>
              <option value="site">Each site (all samples)</option>
              <option value="sample">Each sample (all sites)</option>
            </select>
          </label>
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
                updateDisplay({
                  hmFilter: {
                    min: draftMin.trim() ? Number(draftMin) : null,
                    max: draftMax.trim() ? Number(draftMax) : null,
                    list: nums,
                    draftMin,
                    draftMax,
                    draftList,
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
                  hmFilter: {
                    min: null,
                    max: null,
                    list: [],
                    draftMin: '',
                    draftMax: '',
                    draftList: '',
                  },
                });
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

          <button type="button" className="btn-secondary" onClick={handleExportVcf}>
            Export VCF
          </button>
        </div>

      <div style={{ fontSize: 12, color: '#64748B', marginBottom: 8 }}>
        Each panel shows the variant base and the flank (± bp) on each side for all samples; click a panel to centre the other tabs on that site.
      </div>

      {sites.length === 0 ? (
        <div className="info-box">No variants match the current settings / filter.</div>
      ) : (
        <div
          style={{
            position: 'relative',
            overflowX: 'auto',
            background: '#FFFFFF',
            padding: '4px 0',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', width: siteLayout.totalWidth }}>
            <canvas
              ref={labelCanvasRef}
              style={{
                position: 'sticky',
                left: 0,
                zIndex: 2,
                flexShrink: 0,
                pointerEvents: 'none',
                display: 'block',
                background: '#FFFFFF',
              }}
            />
            <canvas
              ref={canvasRef}
              onClick={handleCanvasClick}
              style={{
                cursor: 'pointer',
                display: 'block',
                flexShrink: 0,
                marginLeft: -siteLayout.labelW,
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
};
