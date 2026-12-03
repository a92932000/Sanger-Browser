import { generateVcfContent } from '../utils/localDbAndVcf';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useAnalysisStore } from '../store/analysisStore';
import { useDisplayStore } from '../store/displayStore';
import { AlignedRead, BASE_COL, VAR_COL, VariantType } from '../types/sanger';
import { BaseLetterMode } from './ChromatogramCanvas';
import { ExportConfig, ExportPopover, ToolbarPopover } from './ToolbarPopover';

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
  const cSpan = rd.coord[hi] - rd.coord[lo];
  if (cSpan > 1.5) {
    return frac <= 0.5 ? rd.coord[lo] + frac : rd.coord[hi] - (1 - frac);
  }
  return rd.coord[lo] + frac * cSpan;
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

interface SitePanelBox {
  startPos: number;
  endPos: number;
  delLen: number;
  lo: number;
  hi: number;
  panelW: number;
  varOffsetX: number;
  varHighlightW: number;
  centerPos: number;
}

function computeSitePanelBox(site: any, flank: number, baseSiteW: number): SitePanelBox {
  let delLen = 1;
  const vType = String(site?.type || '');
  const altStr = String(site?.alt || '');
  if (vType === 'DEL' || vType === 'MIX') {
    const m = altStr.match(/del\s*(\d+)\s*bp/i);
    if (m) {
      delLen = Math.max(1, parseInt(m[1], 10));
    } else if (vType === 'DEL' && typeof site?.ref === 'string' && site.ref.length > 1) {
      delLen = site.ref.length;
    }
  }
  const startPos = Number(site.pos);
  const endPos = startPos + delLen - 1;
  const lo = startPos - flank - 0.5;
  const hi = endPos + flank + 0.5;
  const totalBases = Math.max(0.5, hi - lo);
  const refBases = Math.max(0.5, 1 + 2 * flank);
  const panelW = Math.round(baseSiteW * (totalBases / refBases));
  const unitW = panelW / totalBases;
  return {
    startPos,
    endPos,
    delLen,
    lo,
    hi,
    panelW,
    varOffsetX: flank * unitW,
    varHighlightW: delLen * unitW,
    centerPos: (startPos + endPos) / 2,
  };
}

export const SitePanelsView: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const alignment = useAnalysisStore((s) => s.alignment);
  const samples = useAnalysisStore((s) => s.samples);
  const variantResult = useAnalysisStore((s) => s.variantResult);
  const settings = useAnalysisStore((s) => s.settings);

  const setViewport = useDisplayStore((s) => s.setViewport);
  const setActiveTab = useDisplayStore((s) => s.setActiveTab);

  const [baseLetterMode, setBaseLetterMode] = useState<BaseLetterMode>('major');
  const [scaleMode, setScaleMode] = useState<'cell' | 'site' | 'sample'>('cell');
  const [flank, setFlank] = useState(1);
  const [rowPx, setRowPx] = useState(48);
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

  const resolveHeteroMinorBase = (
    sample: (typeof active)[number],
    rd: AlignedRead,
    bIdx: number,
    coordPos: number,
    majorBase: string
  ): string | null => {
    if (!variantResult) return null;
    const idx = Math.round(coordPos) - variantResult.cmin;
    if (idx < 0 || idx >= variantResult.L) return null;

    const ploidy = Math.max(1, sample.ploidy || 2);
    if (ploidy === 1) return null;

    const rawCut = settings?.mafCut ?? 0.2;
    const cutPct = (settings?.mafMode ?? 'auto') === 'auto'
      ? Math.max(10, 50 / ploidy)
      : rawCut <= 1
      ? rawCut * 100
      : rawCut;

    const ratioPct = variantResult.ratioMatrix?.[sample.id]?.[idx];
    const minorFromCall = variantResult.minorMatrix?.[sample.id]?.[idx];

    if (
      typeof ratioPct === 'number' &&
      Number.isFinite(ratioPct) &&
      ratioPct >= cutPct &&
      ratioPct <= 100 - cutPct &&
      minorFromCall &&
      minorFromCall !== 'N' &&
      minorFromCall !== '-' &&
      minorFromCall !== majorBase
    ) {
      return minorFromCall;
    }

    const sigA = rd.sig?.A?.[bIdx] ?? 0;
    const sigC = rd.sig?.C?.[bIdx] ?? 0;
    const sigG = rd.sig?.G?.[bIdx] ?? 0;
    const sigT = rd.sig?.T?.[bIdx] ?? 0;
    const entries: [string, number][] = [
      ['A', sigA],
      ['C', sigC],
      ['G', sigG],
      ['T', sigT],
    ];
    entries.sort((a, b) => b[1] - a[1]);
    const top1 = entries[0];
    const top2 = entries[1];
    if (top1[1] > 0 && top2[1] > 0) {
      const secPct = (top2[1] / (top1[1] + top2[1])) * 100;
      if (secPct >= cutPct && secPct <= 100 - cutPct) {
        const other = top1[0] === majorBase ? top2[0] : top1[0];
        if (other && other !== majorBase) return other;
      }
    }

    return null;
  };

  const renderToCanvas = (canvas: HTMLCanvasElement, scaleFactor: number, customRowH?: number) => {
    if (!alignment || !variantResult || sites.length === 0) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const labelPx = Math.round(labelPt * 1.33);
    const basePx = Math.round(basePt * 1.33);
    const labelW = Math.max(120, ...active.map((s) => s.name.length * (labelPx * 0.65) + 24));
    const panelGap = 12;
    let accumX = labelW;
    const panelBoxes = sites.map((site) => {
      const box = computeSitePanelBox(site, flank, siteW);
      const item = { ...box, x0: accumX };
      accumX += box.panelW + panelGap;
      return item;
    });
    const totalPanelsW = sites.length > 0 ? accumX - labelW - panelGap : 0;
    const topLegendH = 26;
    const headerBoxH = 42;
    const topH = topLegendH + headerBoxH + 4;
    const rowH = customRowH || effRowH;

    const width = labelW + totalPanelsW + 16;
    const height = topH + active.length * rowH + 10;

    canvas.width = Math.round(width * scaleFactor);
    canvas.height = Math.round(height * scaleFactor);
    if (canvas === canvasRef.current) {
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }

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
      ctx.fillStyle = '#222222';
      ctx.font = `${labelPx}px sans-serif`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(sample.name, labelW - 12, yMid);
    });

    const cellData = sites.map((site, sIdx) => {
      const { lo, hi } = panelBoxes[sIdx];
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

    const gapPx = gapLines * basePx * 0.6;

    sites.forEach((site, sIdx) => {
      const box = panelBoxes[sIdx];
      const { x0, panelW, lo, hi, startPos, endPos, varOffsetX, varHighlightW } = box;
      const unitW = panelW / Math.max(0.5, hi - lo);
      const vType: VariantType = site.type || 'SNP';
      const headerBg = VAR_COL[vType];

      ctx.fillStyle = headerBg;
      ctx.fillRect(x0, topLegendH, panelW, headerBoxH);

      ctx.fillStyle = '#111111';
      ctx.font = `bold ${labelPx}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const posLabel = startPos === endPos ? String(startPos) : `${startPos}-${endPos}`;
      ctx.fillText(posLabel, x0 + panelW / 2, topLegendH + 15);

      ctx.fillStyle = '#555555';
      ctx.font = `${Math.max(9, labelPx - 2)}px sans-serif`;
      ctx.fillText(`${site.ref}>${site.alt}`, x0 + panelW / 2, topLegendH + 31);

      ctx.fillStyle = headerBg + '55';
      ctx.fillRect(x0 + varOffsetX, topH, varHighlightW, active.length * rowH);

      active.forEach((sample, rIdx) => {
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

        const letterSpace = baseLetterMode === 'off' ? 2 : basePx + 3;
        const traceH = Math.max(8, rowH - gapPx - letterSpace);

      // Deletion Gap 區間偵測與基線虛線繪製
      const delGapRanges: [number, number][] = [];
      let prevC = Number.NaN;
      for (let bIdx = 0; bIdx < rd.coord.length; bIdx++) {
        const c = rd.coord[bIdx];
        if (c === null || c === undefined || !Number.isFinite(c) || c <= 0) continue;
        if (Number.isFinite(prevC) && c - prevC > 1.5) {
          const gLo = prevC + 0.48;
          const gHi = c - 0.48;
          if (gHi > gLo && gHi >= lo && gLo <= hi) {
            delGapRanges.push([gLo, gHi]);
          }
        }
        prevC = c;
      }
      if (delGapRanges.length > 0) {
        ctx.save();
        ctx.beginPath();
        ctx.strokeStyle = '#94A3B8';
        ctx.lineWidth = 1.2;
        for (const [gLo, gHi] of delGapRanges) {
          const sx = Math.max(x0, x0 + ((gLo - lo) / (hi - lo)) * panelW);
          const ex = Math.min(x0 + panelW, x0 + ((gHi - lo) / (hi - lo)) * panelW);
          for (let dx = sx; dx < ex; dx += 7) {
            ctx.moveTo(dx, yBot - 1);
            ctx.lineTo(Math.min(dx + 4, ex), yBot - 1);
          }
        }
        ctx.stroke();
        ctx.restore();
      }
        const inDelGap = (cVal: number): [number, number] | null => {
          for (let r = 0; r < delGapRanges.length; r++) {
            if (cVal > delGapRanges[r][0] && cVal < delGapRanges[r][1]) return delGapRanges[r];
          }
          return null;
        };

        const channels: ('A' | 'C' | 'G' | 'T')[] = ['A', 'C', 'G', 'T'];
        channels.forEach((ch) => {
          ctx.beginPath();
          ctx.strokeStyle = BASE_COL[ch];
          ctx.lineWidth = lwd;
          let started = false;
          let prevPtC = Number.NaN;
          for (const pt of pts) {
            const gap = inDelGap(pt.c);
            if (gap) {
              if (started) {
                ctx.lineTo(x0 + ((gap[0] - lo) / (hi - lo)) * panelW, yBot);
                started = false;
              }
              prevPtC = pt.c;
              continue;
            }
            const px = x0 + ((pt.c - lo) / (hi - lo)) * panelW;
            const py = yBot - (rd.trace[ch][pt.t] / denom) * traceH;
            if (!started) {
              const leftGap = delGapRanges.find(([, gHi]) => Number.isFinite(prevPtC) && prevPtC < gHi && pt.c >= gHi);
              if (leftGap) {
                ctx.moveTo(x0 + ((leftGap[1] - lo) / (hi - lo)) * panelW, yBot);
                ctx.lineTo(px, py);
              } else {
                ctx.moveTo(px, py);
              }
              started = true;
            } else {
              ctx.lineTo(px, py);
            }
            prevPtC = pt.c;
          }
          ctx.stroke();
        });

        if (baseLetterMode !== 'off') {
          for (let bIdx = 0; bIdx < rd.coord.length; bIdx++) {
            const c = rd.coord[bIdx];
            if (c >= startPos - flank && c <= endPos + flank) {
              const majorBase = rd.p1[bIdx];
              const bx = x0 + ((c - lo) / (hi - lo)) * panelW;
              const minorBase =
                baseLetterMode === 'major_minor'
                  ? resolveHeteroMinorBase(sample, rd, bIdx, c, majorBase)
                  : null;

              if (minorBase) {
                const pairFontPx = Math.max(8, Math.min(basePx, Math.floor(unitW * 0.56)));
                ctx.font = `bold ${pairFontPx}px sans-serif`;
                ctx.textBaseline = 'top';
                const w1 = ctx.measureText(majorBase).width;
                const wSlash = ctx.measureText('/').width;
                const w2 = ctx.measureText(minorBase).width;
                const totalW = w1 + wSlash + w2;
                let curX = bx - totalW / 2;

                ctx.textAlign = 'left';
                ctx.fillStyle = BASE_COL[majorBase] || '#333333';
                ctx.fillText(majorBase, curX, yTop + 2);
                curX += w1;

                ctx.fillStyle = '#64748B';
                ctx.fillText('/', curX, yTop + 2);
                curX += wSlash;

                ctx.fillStyle = BASE_COL[minorBase] || '#333333';
                ctx.fillText(minorBase, curX, yTop + 2);
              } else {
                ctx.fillStyle = BASE_COL[majorBase] || '#333333';
                ctx.font = `bold ${basePx}px sans-serif`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'top';
                ctx.fillText(majorBase, bx, yTop + 2);
              }
            }
          }
        }
      });
    });

    ctx.restore();
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    renderToCanvas(canvas, window.devicePixelRatio || 2);
  }, [
    alignment,
    variantResult,
    active,
    sites,
    flank,
    rowPx,
    siteW,
    scaleMode,
    baseLetterMode,
    labelPt,
    basePt,
    lwd,
    gapLines,
    previewCfg,
    settings?.mafCut,
    (settings?.mafMode ?? 'auto') === 'auto',
  ]);

  if (!alignment || !variantResult) return null;

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const labelPx = Math.round(labelPt * 1.33);
    const labelW = Math.max(120, ...active.map((s) => s.name.length * (labelPx * 0.65) + 24));
    const panelGap = 12;
    let curX = labelW;
    for (let i = 0; i < sites.length; i++) {
      const box = computeSitePanelBox(sites[i], flank, siteW);
      if (clickX >= curX && clickX <= curX + box.panelW) {
        setViewport(Math.round(box.centerPos));
        setActiveTab('chromatogram');
        break;
      }
      curX += box.panelW + panelGap;
    }
  };

  const handleDownload = (cfg: ExportConfig) => {
    const offscreen = document.createElement('canvas');
    const customRowH = cfg.sameSize ? undefined : (cfg.heightCm / 2.54) * 96;
    const scaleFactor = cfg.format === 'png' ? cfg.dpi / 96 : 2;
    renderToCanvas(offscreen, scaleFactor, customRowH);

    const link = document.createElement('a');
    if (cfg.format === 'png') {
      link.download = 'SangerBrowser_sites.png';
      link.href = offscreen.toDataURL('image/png');
    } else {
      const w = offscreen.width / scaleFactor;
      const h = offscreen.height / scaleFactor;
      const dataUrl = offscreen.toDataURL('image/png');
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><image href="${dataUrl}" width="${w}" height="${h}"/></svg>`;
      link.download = 'SangerBrowser_sites.svg';
      link.href = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    }
    link.click();
  };

  const handleExportVcf = () => {
    const st = useAnalysisStore.getState();
    const aln = st.alignment;
    const vRes = st.variantResult;
    if (!aln || !vRes) return;
    const vcfText = generateVcfContent({
      variantResult: vRes,
      samples: st.samples,
      reads: aln.reads,
      chromName: aln.chrom || (aln.hasRef ? 'Reference' : 'Consensus'),
      hasRef: Boolean(aln.hasRef),
      refLength: aln.refSeq?.length,
    });
    const blob = new Blob([vcfText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const prefix = (aln.chrom || 'SangerBrowser').replace(/[^a-zA-Z0-9._-]+/g, '_');
    a.href = url;
    a.download = `${prefix}_variants.vcf`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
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
        <label style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <span style={{ fontWeight: 600, color: '#334155' }}>Base letters:</span>
          <select
            value={baseLetterMode}
            onChange={(e) => setBaseLetterMode(e.target.value as BaseLetterMode)}
            style={{
              padding: '3px 7px',
              borderRadius: 4,
              border: '1px solid #CBD5E1',
              background: '#FFFFFF',
              fontSize: 12,
            }}
          >
            <option value="off">Hidden</option>
            <option value="major">Major allele</option>
            <option value="major_minor">Major / Minor (Hetero)</option>
          </select>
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
            onChange={(e) => setRowPx(Math.max(20, Number(e.target.value) || 48))}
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
        <button
          type="button"
          className="btn-secondary"
          onClick={handleExportVcf}
          title="Export detected variants in standard VCF v4.2 format"
        >
          Export VCF
        </button>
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
