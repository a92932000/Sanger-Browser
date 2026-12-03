import { generateVcfContent } from '../utils/localDbAndVcf';
import React, { useEffect, useRef, useState } from 'react';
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

export type BaseLetterMode = 'off' | 'major' | 'major_minor';

const INITIAL_BASE_WIDTH_PX = 18;

const VAR_DARK: Record<VariantType, string> = {
  SNP: '#C99A00',
  DEL: '#C2185B',
  INS: '#7E4BB5',
  MIX: '#E07000',
};

const ANNOT_PAL = [
  '#2B7BBA',
  '#D9822B',
  '#3C9D5A',
  '#A4469A',
  '#C0392B',
  '#16A085',
  '#7F8C8D',
  '#B7950B',
];

function hexToRgba(hex: string, alpha: number): string {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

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

export const ChromatogramCanvas: React.FC = () => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{ dragging: boolean; startX: number; moved: boolean }>({
    dragging: false,
    startX: 0,
    moved: false,
  });

  // Tracks whether the initial screen-adapted span has been set for the current alignment
  const initializedAlignmentRef = useRef<object | null>(null);

  const [containerWidth, setContainerWidth] = useState<number>(0);

  const alignment = useAnalysisStore((s) => s.alignment);
  const samples = useAnalysisStore((s) => s.samples);
  const variantResult = useAnalysisStore((s) => s.variantResult);
  const primerHits = useAnalysisStore((s) => s.primerHits);
  const settings = useAnalysisStore((s) => s.settings);

  const center = useDisplayStore((s) => s.center);
  const span = useDisplayStore((s) => s.span);
  const showAnnot = useDisplayStore((s) => s.showAnnot);
  const panBy = useDisplayStore((s) => s.panBy);
  const setViewport = useDisplayStore((s) => s.setViewport);
  const baseLetterMode: BaseLetterMode = useDisplayStore(
    (s) => (s as any).baseLetterMode ?? 'major'
  );

  const setBaseLetterMode = (mode: BaseLetterMode) => {
    useDisplayStore.setState({
      baseLetterMode: mode,
      showLetters: mode !== 'off',
    } as any);
  };

  const [showVar, setShowVar] = useState(true);
  const [trackPx, setTrackPx] = useState(52);
  const [gain, setGain] = useState(1);
  const [scaleMode, setScaleMode] = useState<'each' | 'shared'>('each');
  const [lwd, setLwd] = useState(1.5);
  const [gapLines, setGapLines] = useState(0.5);
  const [labelPt, setLabelPt] = useState(10);
  const [basePt, setBasePt] = useState(10);
  const [previewCfg, setPreviewCfg] = useState<ExportConfig | null>(null);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const updateW = () => {
      const w = Math.floor(el.getBoundingClientRect().width || el.clientWidth);
      if (w > 100) setContainerWidth(w);
    };
    updateW();
    const ro = new ResizeObserver(updateW);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const active = samples.filter((s) => s.use && alignment?.reads[s.id]?.ok);
  const hasFoundLane = showAnnot && primerHits.length > 0;

  // Set initial span ONCE per loaded dataset using fixed initial per-base width (18 px/bp)
  // so the initial visible range adapts to the user's screen width without locking subsequent zoom in/out.
  useEffect(() => {
    if (!alignment || containerWidth <= 100) return;
    if (initializedAlignmentRef.current === alignment) return;
    initializedAlignmentRef.current = alignment;

    const labelPx = Math.round(labelPt * 1.33);
    const estLabelW = Math.max(
      115,
      ...active.map((s) => s.name.length * (labelPx * 0.65) + 28)
    );
    const estPlotW = Math.max(240, containerWidth - estLabelW - 14);
    const initialSpan = Math.max(10, Math.min(300, Math.round(estPlotW / INITIAL_BASE_WIDTH_PX)));
    setViewport(center, initialSpan);
  }, [alignment, containerWidth]);

  const effTrackPx =
    previewCfg && !previewCfg.sameSize ? (previewCfg.heightCm / 2.54) * 96 : trackPx;

  const computeLayout = (customTotalW?: number, customRowH?: number) => {
    const lo = Math.round(center - (span - 1) / 2);
    const hi = lo + span - 1;
    const nBases = Math.max(1, hi - lo + 1);
    const labelPx = Math.round(labelPt * 1.33);
    const basePx = Math.round(basePt * 1.33);
    const topCoordLabel = alignment?.chrom || 'Position';
    const seqRowLabel = alignment?.hasRef ? 'Reference' : 'Consensus';

    const displayLabel = (s: (typeof active)[number]) =>
      `${s.name}${alignment?.reads[s.id]?.flipped ? ' (rc)' : ''}`;
    const allLabels = [
      ...active.map(displayLabel),
      topCoordLabel,
      seqRowLabel,
      ...(hasFoundLane ? ['Found'] : []),
    ];

    const mCanvas = document.createElement('canvas');
    const mCtx = mCanvas.getContext('2d');
    if (mCtx) mCtx.font = `${labelPx}px sans-serif`;
    const labelW = Math.max(
      115,
      ...allLabels.map(
        (lbl) => Math.ceil(mCtx ? mCtx.measureText(lbl).width : lbl.length * labelPx * 0.62) + 24
      )
    );

    const effContainerW = containerWidth > 100 ? containerWidth : 1000;
    const targetTotalW =
      customTotalW ??
      (previewCfg && !previewCfg.sameSize
        ? Math.max(400, (previewCfg.widthCm / 2.54) * 96)
        : effContainerW);

    // Always fill full container width so zoom in stretches bases cleanly and zoom out never creates a scrollbar
    const plotW = Math.max(200, targetTotalW - labelW - 14);
    const rowH = customRowH || effTrackPx;
    const foundLaneH = hasFoundLane ? 24 : 0;
    const hdrH = 96 + foundLaneH;
    const width = labelW + plotW + 14;
    const height = hdrH + active.length * rowH + 10;

    return {
      lo,
      hi,
      nBases,
      labelPx,
      basePx,
      topCoordLabel,
      seqRowLabel,
      displayLabel,
      labelW,
      plotW,
      rowH,
      hdrH,
      width,
      height,
    };
  };

  /**
   * Returns the secondary allele ONLY when the site is truly heterozygous in this sample
   * (intermediate allele ratio between cutoff% and 100 - cutoff%).
   * Homozygous REF or homozygous ALT sites return null so only a single base letter is shown.
   */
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

    // ratioMatrix stores ALT / (REF + ALT) * 100 (0..100)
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

    // Fallback: check peak signal ratio directly on the read if minorMatrix was not populated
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

  const renderWithContext = (
    ctx: VectorDrawContext,
    scaleFactor: number,
    customTotalW?: number,
    customRowH?: number
  ) => {
    if (!alignment || !variantResult) return;
    const {
      lo,
      hi,
      nBases,
      labelPx,
      basePx,
      topCoordLabel,
      seqRowLabel,
      displayLabel,
      labelW,
      plotW,
      rowH,
      hdrH,
      width,
      height,
    } = computeLayout(customTotalW, customRowH);

    ctx.save();
    ctx.scale(scaleFactor, scaleFactor);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);

    const posToX = (p: number) => labelW + ((p - (lo - 0.5)) / nBases) * plotW;
    const baseW = plotW / nBases;

    if (showVar) {
      const drawnVarCols = new Set<number>();
      const indelTags = new Map<number, { vType: VariantType; text: string }>();

      variantResult.sites.forEach((site) => {
        if (site.pos >= lo - 0.5 && site.pos <= hi + 0.5) {
          const vType: VariantType = site.type || 'SNP';
          if (!drawnVarCols.has(site.pos)) {
            drawnVarCols.add(site.pos);
            const vx = posToX(site.pos - 0.5);
            ctx.fillStyle = VAR_COL[vType] || '#FFE38A';
            ctx.fillRect(vx, 68, baseW, height - 72);
          }

          if (vType === 'DEL' || vType === 'INS') {
            const rawTag = String(site.alt || '').trim();
            const tagText = rawTag && rawTag !== '-' && rawTag !== site.ref
              ? rawTag
              : (vType === 'DEL' ? 'del' : 'ins');
            const prev = indelTags.get(site.pos);
            if (!prev || tagText.length > prev.text.length) {
              indelTags.set(site.pos, { vType, text: tagText });
            }
          }
        }
      });

      // 由左至右繪製 INDEL 長度標籤，避免相鄰位點文字重疊
      const sortedIndelTags = Array.from(indelTags.entries()).sort((a, b) => a[0] - b[0]);
      ctx.font = 'italic bold 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      let lastTagRightX = -Infinity;
      for (const [pos, info] of sortedIndelTags) {
        const cx = posToX(pos);
        const tw = ctx.measureText(info.text).width;
        if (cx - tw / 2 >= lastTagRightX + 4) {
          ctx.fillStyle = VAR_DARK[info.vType] || '#C2185B';
          ctx.fillText(info.text, cx, 58);
          lastTagRightX = cx + tw / 2;
        }
      }

      const legItems: VariantType[] = ['SNP', 'DEL', 'INS', 'MIX'];
      let lx = labelW + plotW;
      ctx.font = `${Math.max(9, labelPx - 2)}px sans-serif`;
      ctx.textBaseline = 'middle';
      for (let k = legItems.length - 1; k >= 0; k--) {
        const key = legItems[k];
        const tw = ctx.measureText(key).width;
        lx -= tw;
        ctx.fillStyle = '#444444';
        ctx.textAlign = 'left';
        ctx.fillText(key, lx, 11);
        lx -= 16;
        ctx.fillStyle = VAR_COL[key];
        ctx.fillRect(lx, 5, 11, 11);
        ctx.strokeStyle = VAR_DARK[key];
        ctx.lineWidth = 0.7;
        ctx.strokeRect(lx, 5, 11, 11);
        lx -= 10;
      }
    }

    ctx.fillStyle = '#555555';
    ctx.font = `${Math.max(9, labelPx - 1)}px sans-serif`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(topCoordLabel, labelW - 12, 26);

    const step = span <= 25 ? 5 : span <= 60 ? 5 : span <= 120 ? 10 : 20;
    const firstTick = Math.ceil(lo / step) * step;
    for (let p = firstTick; p <= hi; p += step) {
      const tx = posToX(p);
      ctx.fillStyle = '#333333';
      ctx.textAlign = 'center';
      ctx.fillText(String(p), tx, 26);
      ctx.beginPath();
      ctx.moveTo(tx, 34); ctx.lineTo(tx, 40);
      ctx.strokeStyle = '#666666';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    ctx.fillStyle = '#555555';
    ctx.font = `${Math.max(9, labelPx - 1)}px sans-serif`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(seqRowLabel, labelW - 12, 81);

    for (let p = lo; p <= hi; p++) {
      const idx = p - variantResult.cmin;
      if (idx >= 0 && idx < variantResult.L) {
        const b = variantResult.cons[idx];
        if (b && b !== 'N') {
          ctx.fillStyle = BASE_COL[b] || '#333333';
          if (baseW >= 7) {
            ctx.font = `bold ${basePx}px sans-serif`;
            ctx.textAlign = 'center';
            ctx.fillText(b, posToX(p), 81);
          } else {
            ctx.fillRect(posToX(p - 0.5), 74, baseW, 14);
          }
        }
      }
    }

    if (hasFoundLane) {
      const laneTop = 78;
      const laneH = 18;
      const laneMidY = laneTop + laneH / 2;

      ctx.fillStyle = '#555555';
      ctx.font = `${Math.max(9, labelPx - 1)}px sans-serif`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText('Found', labelW - 12, laneMidY);

      const uniqueNames: string[] = [];
      primerHits.forEach((h) => {
        if (!uniqueNames.includes(h.name)) uniqueNames.push(h.name);
      });

      const visibleHits = primerHits.filter(
        (h) => h.end >= lo - 0.5 && h.start <= hi + 0.5
      );

      ctx.save();
      ctx.beginPath();
      ctx.rect(labelW, laneTop - 1, plotW, laneH + 2);
      ctx.clip();

      visibleHits.forEach((hit) => {
        const qIdx =
          hit.colorIdx !== undefined ? hit.colorIdx : uniqueNames.indexOf(hit.name);
        const col = ANNOT_PAL[Math.max(0, qIdx) % ANNOT_PAL.length];
        const x1 = posToX(Math.max(hit.start - 0.5, lo - 0.5));
        const x2 = posToX(Math.min(hit.end + 0.5, hi + 0.5));
        const barW = Math.max(2, x2 - x1);

        ctx.fillStyle = hexToRgba(col, 0.32);
        ctx.fillRect(x1, laneTop, barW, laneH);
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.1;
        ctx.strokeRect(x1, laneTop, barW, laneH);

        const arrow = hit.strand === '+' ? '-> ' : '<- ';
        const mmTag = hit.mismatches > 0 ? ` (${hit.mismatches} mm)` : '';
        let label = `${arrow}${hit.name}${mmTag}`;

        const fontPx = Math.max(9, Math.round(labelPx * 0.85));
        ctx.font = `600 ${fontPx}px sans-serif`;
        while (label.length > 4 && ctx.measureText(label).width > barW - 6) {
          label = label.slice(0, -2) + '~';
        }
        if (ctx.measureText(label).width <= barW - 4) {
          ctx.fillStyle = '#1E293B';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, x1 + barW / 2, laneMidY + 0.5);
        }
      });

      ctx.restore();
    }

    const winData = active.map((sample) => {
      const rd = alignment.reads[sample.id];
      if (!rd || !rd.ok) return null;
      const [tStart, tEnd] = coordToTraceRange(rd, lo - 0.5, hi + 0.5);
      const pts: { t: number; c: number }[] = [];
      let localMax = 1;
      for (let t = tStart; t <= tEnd; t++) {
        const c = traceIndexToCoord(rd, t);
        if (c >= lo - 0.5 && c <= hi + 0.5) {
          pts.push({ t, c });
          const m = Math.max(rd.trace.A[t], rd.trace.C[t], rd.trace.G[t], rd.trace.T[t]);
          if (m > localMax) localMax = m;
        }
      }
      return { rd, pts, localMax };
    });

    const globalMax = Math.max(1, ...winData.map((w) => (w ? w.localMax : 0)));
    const gapPx = gapLines * basePx * 0.6;

    active.forEach((sample, i) => {
      const w = winData[i];
      const yTop = hdrH + i * rowH;
      const yBot = yTop + rowH - gapPx;

      const isFlipped = Boolean(alignment.reads[sample.id]?.flipped);
      ctx.fillStyle = isFlipped ? '#B45F06' : '#222222';
      ctx.font = `${labelPx}px sans-serif`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(displayLabel(sample), labelW - 12, yTop + rowH / 2);

      if (i > 0) {
        ctx.beginPath();
        ctx.moveTo(labelW, yTop - gapPx / 2);
        ctx.lineTo(labelW + plotW, yTop - gapPx / 2);
        ctx.strokeStyle = '#E2E2E2';
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }

      if (!w) return;
      const { rd, pts, localMax } = w;
      const denom = scaleMode === 'shared' ? globalMax : localMax;
      // Single-line base letters (both 'major' and 'major_minor' stay on one line)
      const letterSpace = baseLetterMode === 'off' ? 2 : basePx + 4;
      const traceH = Math.max(10, rowH - gapPx - letterSpace);

      ctx.save();
      ctx.beginPath();
      ctx.rect(labelW, yTop + letterSpace - 2, plotW, rowH - letterSpace + 2);
      ctx.clip();

      // Post-INDEL frameshift downstream red mask (direction-aware)
      const fsEvents = (variantResult as any).events || [];
      for (const ev of fsEvents) {
        if (ev.sampleId !== sample.id) continue;
        const onset = Number(ev.bp ?? ev.pos ?? ev.lo ?? NaN);
        if (!Number.isFinite(onset)) continue;
        const isRev = typeof ev.flipped === 'boolean' ? ev.flipped : Boolean(rd.flipped);
        const maskStart = isRev ? lo - 0.5 : Math.max(lo - 0.5, onset - 0.5);
        const maskEnd = isRev ? Math.min(hi + 0.5, onset + 0.5) : hi + 0.5;
        if (maskEnd > maskStart) {
          const mx1 = Math.max(labelW, posToX(maskStart));
          const mx2 = Math.min(labelW + plotW, posToX(maskEnd));
          if (mx2 > mx1) {
            ctx.save();
            ctx.fillStyle = 'rgba(239, 68, 68, 0.14)';
            ctx.fillRect(mx1, yTop + 1, mx2 - mx1, rowH - 3);

            const edgeX = isRev ? mx2 : mx1;
            if (edgeX >= labelW && edgeX <= labelW + plotW) {
              ctx.strokeStyle = 'rgba(220, 38, 38, 0.75)';
              ctx.lineWidth = 1.2;
              ctx.beginPath();
              for (let dy = yTop + 2; dy < yBot; dy += 6) {
                ctx.moveTo(edgeX, dy);
                ctx.lineTo(edgeX, Math.min(dy + 3, yBot));
              }
              ctx.stroke();
            }
            ctx.restore();
          }
        }
      }

      // Deletion Gap 區間偵測與基線虛線繪製
      const delGapRanges: [number, number][] = [];
      let prevC = Number.NaN;
      for (let bIdx = 0; bIdx < rd.coord.length; bIdx++) {
        const c = rd.coord[bIdx];
        if (c === null || c === undefined || !Number.isFinite(c) || c <= 0) continue;
        if (Number.isFinite(prevC) && c - prevC > 1.5) {
          const gLo = prevC + 0.48;
          const gHi = c - 0.48;
          if (gHi > gLo && gHi >= lo - 0.5 && gLo <= hi + 0.5) {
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
          const sx = Math.max(labelW, posToX(gLo));
          const ex = Math.min(labelW + plotW, posToX(gHi));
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
              ctx.lineTo(posToX(gap[0]), yBot);
              started = false;
            }
            prevPtC = pt.c;
            continue;
          }
          const px = posToX(pt.c);
          const py = yBot - (rd.trace[ch][pt.t] / denom) * traceH * gain;
          if (!started) {
            const leftGap = delGapRanges.find(([, gHi]) => Number.isFinite(prevPtC) && prevPtC < gHi && pt.c >= gHi);
            if (leftGap) {
              ctx.moveTo(posToX(leftGap[1]), yBot);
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
      ctx.restore();

      if (baseLetterMode !== 'off' && baseW >= 7) {
        for (let bIdx = 0; bIdx < rd.coord.length; bIdx++) {
          const c = rd.coord[bIdx];
          if (c >= lo && c <= hi) {
            const majorBase = rd.p1[bIdx];
            const bx = posToX(c);
            const minorBase =
              baseLetterMode === 'major_minor'
                ? resolveHeteroMinorBase(sample, rd, bIdx, c, majorBase)
                : null;

            if (minorBase) {
              // Single-line Major/Minor (e.g. T/A or A/T) colored per allele
              const pairFontPx = Math.max(8, Math.min(basePx, Math.floor(baseW * 0.56)));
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
              ctx.font = `${basePx}px sans-serif`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'top';
              ctx.fillText(majorBase, bx, yTop + 2);
            }
          }
        }
      }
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
  
    // === Center position red triangle indicator ===
    {
      const lo = Math.round(center - (span - 1) / 2);
      const hi = lo + span - 1;
      const nBases = hi - lo + 1;
      if (center >= lo - 0.5 && center <= hi + 0.5) {
        const layout = computeLayout();
        const cx = layout.labelW + ((center - (lo - 0.5)) / nBases) * layout.plotW;
        const tipY = layout.hdrH - 29;
        const dpr = window.devicePixelRatio || 2;
        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.beginPath();
        ctx.moveTo(cx, tipY);
        ctx.lineTo(cx - 5.5, tipY - 8);
        ctx.lineTo(cx + 5.5, tipY - 8);
        ctx.closePath();
        ctx.fillStyle = '#D62728';
        ctx.fill();
        ctx.restore();
      }
    }
    // === End center indicator ===
    }, [
    alignment,
    variantResult,
    active,
    primerHits,
    showAnnot,
    center,
    span,
    containerWidth,
    baseLetterMode,
    showVar,
    trackPx,
    gain,
    scaleMode,
    lwd,
    gapLines,
    labelPt,
    basePt,
    previewCfg,
    settings?.mafCut,
    (settings?.mafMode ?? 'auto') === 'auto',
  ]);

  if (!alignment || !variantResult) return null;

  const handleDownload = (cfg: ExportConfig) => {
    const customTotalW = cfg.sameSize ? undefined : (cfg.widthCm / 2.54) * 96;
    const customRowH = cfg.sameSize ? undefined : (cfg.heightCm / 2.54) * 96;
    exportFigureWithRenderer(
      cfg,
      `SangerBrowser_chromatogram_pos${Math.round(center)}`,
      () => {
        const d = computeLayout(customTotalW, customRowH);
        return { width: d.width, height: d.height };
      },
      (vCtx, scaleFactor) => renderWithContext(vCtx, scaleFactor, customTotalW, customRowH)
    );
  };

  const isCustomPreview = Boolean(previewCfg && !previewCfg.sameSize);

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
    <div ref={wrapperRef} style={{ width: '100%' }}>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 12,
          alignItems: 'center',
          marginTop: 8,
          marginBottom: 10,
          padding: '6px 10px',
          background: '#F8FAFC',
          border: '1px solid #E2E8F0',
          borderRadius: 6,
          fontSize: 12,
        }}
      >
        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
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

        <label style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={showVar}
            onChange={(e) => setShowVar(e.target.checked)}
          />
          <span>Variants</span>
        </label>

        <ToolbarPopover buttonLabel={<span>⚙ Display settings</span>} title="Display settings" width={260}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span>Track height (px)</span>
            <input
              type="number"
              min={20}
              max={800}
              step={5}
              value={trackPx}
              onChange={(e) => setTrackPx(Math.max(20, Number(e.target.value) || 52))}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span>Vertical zoom ({gain.toFixed(2)}x)</span>
            <input
              type="range"
              min={1}
              max={6}
              step={0.25}
              value={gain}
              onChange={(e) => setGain(Number(e.target.value))}
            />
          </label>
          <div>
            <div style={{ marginBottom: 3 }}>Scaling</div>
            <div style={{ display: 'flex', gap: 12 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <input
                  type="radio"
                  checked={scaleMode === 'each'}
                  onChange={() => setScaleMode('each')}
                />
                Per sample
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <input
                  type="radio"
                  checked={scaleMode === 'shared'}
                  onChange={() => setScaleMode('shared')}
                />
                Shared
              </label>
            </div>
          </div>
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
            <span>Gap between tracks (text lines)</span>
            <input
              type="number"
              min={0}
              max={5}
              step={0.25}
              value={gapLines}
              onChange={(e) => setGapLines(Number(e.target.value) || 0)}
            />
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
        </ToolbarPopover>

        <ExportPopover
          defaultHeightCm={1.3}
          heightLabel="Height per sample (cm)"
          allowWidth={true}
          previewActive={isCustomPreview}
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

      {isCustomPreview && previewCfg && (
        <div
          style={{
            background: '#FEF3C7',
            border: '1px solid #F59E0B',
            color: '#92400E',
            padding: '6px 10px',
            borderRadius: 4,
            fontSize: 12,
            marginBottom: 8,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <span>
            Previewing download layout ({previewCfg.widthCm} cm × {previewCfg.heightCm} cm/sample).
          </span>
          <button type="button" className="btn-secondary" onClick={() => setPreviewCfg(null)}>
            Back to screen layout
          </button>
        </div>
      )}

      <div
        style={{
          width: '100%',
          overflowX: isCustomPreview ? 'auto' : 'hidden',
          cursor: 'grab',
          background: '#FFFFFF',
        }}
        onMouseDown={(e) => {
          dragRef.current = { dragging: true, startX: e.clientX, moved: false };
        }}
        onMouseMove={(e) => {
          if (!dragRef.current.dragging) return;
          const dx = e.clientX - dragRef.current.startX;
          if (Math.abs(dx) > 10) {
            dragRef.current.moved = true;
            const basesDelta = Math.round((-dx / Math.max(300, containerWidth)) * span);
            if (basesDelta !== 0) {
              panBy(basesDelta, variantResult.cmin, variantResult.cmax);
              dragRef.current.startX = e.clientX;
            }
          }
        }}
        onMouseUp={() => {
          dragRef.current.dragging = false;
        }}
        onMouseLeave={() => {
          dragRef.current.dragging = false;
        }}
        onClick={(e) => {
          if (dragRef.current.moved) return;
          const canvas = canvasRef.current;
          if (!canvas) return;
          const rect = canvas.getBoundingClientRect();
          const { labelW, plotW, lo } = computeLayout();
          const clickX = e.clientX - rect.left - labelW;
          if (clickX >= 0 && clickX <= plotW) {
            const targetPos = Math.round(lo + (clickX / plotW) * span);
            setViewport(targetPos);
          }
        }}
      >
        <canvas ref={canvasRef} style={{ display: 'block' }} />
      </div>
      <div style={{ fontSize: 12, color: '#64748B', marginTop: 6 }}>
        Tip: Drag horizontally to pan, or click any base position to center.
      </div>
    </div>
  );
};
