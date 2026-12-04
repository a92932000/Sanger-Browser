import { generateVcfContent } from '../utils/localDbAndVcf';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAnalysisStore } from '../store/analysisStore';
import { useDisplayStore } from '../store/displayStore';
import { BASE_COL, VAR_COL, VariantType, isMapped } from '../types/sanger';
import { getReadWarp, getTraceWindow } from '../utils/traceWarp';
import { resolveBaseCallPair, drawBaseCallLabel } from '../utils/baseCallDisplay';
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

interface HoverSignalInfo {
  clientX: number;
  clientY: number;
  sampleName: string;
  flipped: boolean;
  refPos: number;
  sampleBase: string;
  isInsertion: boolean;
  phred: number | null;
  traceIndex: number;
  sigA: number;
  sigC: number;
  sigG: number;
  sigT: number;
  pctA: number;
  pctC: number;
  pctG: number;
  pctT: number;
}

function findNearestIndex(arr: ArrayLike<number>, target: number): number {
  const n = arr.length;
  if (n === 0) return -1;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  if (lo > 0 && Math.abs(arr[lo - 1] - target) <= Math.abs(arr[lo] - target)) {
    return lo - 1;
  }
  return lo;
}


function drawSingleLineBaseCall(
  ctx: any,
  majorBase: string,
  minorBase: string | null,
  cx: number,
  yTop: number,
  basePx: number,
  maxCellW: number,
  isIns: boolean
) {
  const fontPrefix = isIns ? 'italic ' : '';
  if (!minorBase || minorBase === majorBase || minorBase === 'N' || minorBase === '-') {
    ctx.fillStyle = BASE_COL[majorBase] || '#333333';
    ctx.font = `${fontPrefix}${basePx}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(majorBase, cx, yTop + 2);
    return;
  }

  // Hetero 位點：單行水平顯示 Major/Minor（REF/ALT 或 switch 後的 ALT/REF）
  const fitPx = Math.max(7, Math.min(basePx, Math.floor(maxCellW * 0.44)));
  ctx.font = `bold ${fontPrefix}${fitPx}px sans-serif`;
  ctx.textBaseline = 'top';

  const wMaj = ctx.measureText(majorBase).width;
  const wSlash = ctx.measureText('/').width;
  const wMin = ctx.measureText(minorBase).width;
  const totalW = wMaj + wSlash + wMin;
  let curX = cx - totalW / 2;

  ctx.textAlign = 'left';
  ctx.fillStyle = BASE_COL[majorBase] || '#333333';
  ctx.fillText(majorBase, curX, yTop + 2 + (basePx - fitPx) * 0.5);
  curX += wMaj;

  ctx.fillStyle = '#64748B';
  ctx.fillText('/', curX, yTop + 2 + (basePx - fitPx) * 0.5);
  curX += wSlash;

  ctx.fillStyle = BASE_COL[minorBase] || '#333333';
  ctx.fillText(minorBase, curX, yTop + 2 + (basePx - fitPx) * 0.5);
}

export const ChromatogramCanvas: React.FC = () => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{ dragging: boolean; startX: number; moved: boolean }>({
    dragging: false,
    startX: 0,
    moved: false,
  });

  const [containerWidth, setContainerWidth] = useState<number>(1100);

  const alignment = useAnalysisStore((s) => s.alignment);
  const samples = useAnalysisStore((s) => s.samples);
  const variantResult = useAnalysisStore((s) => s.variantResult);
  const analysisSettings = useAnalysisStore((s) => s.settings);
  const primerHits = useAnalysisStore((s) => s.primerHits);

  const center = useDisplayStore((s) => s.center);
  const span = useDisplayStore((s) => s.span);
  const showAnnot = useDisplayStore((s) => s.showAnnot);
  const panBy = useDisplayStore((s) => s.panBy);
  const setViewport = useDisplayStore((s) => s.setViewport);
  const targetBaseWidthPx = useDisplayStore((s) => s.targetBaseWidthPx);
  const updateDisplay = useDisplayStore((s) => s.updateDisplay);

  const letterMode = useDisplayStore((s) => s.letterMode);
  const setLetterMode = useDisplayStore((s) => s.setLetterMode);
  const initAppliedRef = useRef<string | null>(null);
  const [showVar, setShowVar] = useState(true);
  const [trackPx, setTrackPx] = useState(48);
  const [gain, setGain] = useState(1);
  const [scaleMode, setScaleMode] = useState<'each' | 'shared'>('each');
  const [lwd, setLwd] = useState(1.5);
  const [gapLines, setGapLines] = useState(0.5);
  const [labelPt, setLabelPt] = useState(10);
  const [basePt, setBasePt] = useState(10);
  const [previewCfg, setPreviewCfg] = useState<ExportConfig | null>(null);
  const [hoverInfo, setHoverInfo] = useState<HoverSignalInfo | null>(null);
  const hoverRafRef = useRef<number | null>(null);
  const pendingHoverEventRef = useRef<{ clientX: number; clientY: number } | null>(null);

  const hasReadyData = Boolean(alignment && variantResult);
  useLayoutEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const updateW = () => {
      const w = el.getBoundingClientRect().width || el.clientWidth;
      if (w > 0) setContainerWidth(Math.floor(w));
    };
    updateW();
    const rafId = requestAnimationFrame(updateW);
    const ro = new ResizeObserver(updateW);
    ro.observe(el);
    window.addEventListener('resize', updateW);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      window.removeEventListener('resize', updateW);
    };
  }, [hasReadyData]);

  // 依據容器寬度與目標 Base 寬度 (預設 18 px/bp) 自動推算初始顯示跨度
  useEffect(() => {
    if (!alignment || !variantResult || containerWidth <= 200) return;
    const key = `${variantResult.cmin}_${variantResult.cmax}_${alignment.chrom || ''}`;
    if (initAppliedRef.current === key) return;
    initAppliedRef.current = key;
    const estPlotW = Math.max(260, containerWidth - 170);
    const idealSpan = Math.max(11, Math.min(1000, Math.round(estPlotW / Math.max(4, targetBaseWidthPx))));
    setViewport(center, idealSpan);
  }, [alignment, variantResult, analysisSettings, containerWidth, targetBaseWidthPx]);

  const active = samples.filter((s) => s.use && alignment?.reads[s.id]?.ok);
  const hasFoundLane = showAnnot && primerHits.length > 0;

  const effTrackPx =
    previewCfg && !previewCfg.sameSize ? (previewCfg.heightCm / 2.54) * 96 : trackPx;

  const computeLayout = (customTotalW?: number, customRowH?: number) => {
    const lo = Math.round(center - (span - 1) / 2);
    const hi = lo + span - 1;
    const nBases = hi - lo + 1;
    const labelPx = Math.round(labelPt * 1.33);
    const basePx = Math.round(basePt * 1.33);
    const topCoordLabel = alignment?.chrom || 'Position';
    const seqRowLabel = alignment?.hasRef ? 'Reference' : 'Consensus';

    const displayLabel = (s: typeof active[number]) =>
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

    const targetTotalW =
      customTotalW ??
      (previewCfg && !previewCfg.sameSize
        ? Math.max(400, (previewCfg.widthCm / 2.54) * 96)
        : Math.max(containerWidth, nBases * 14 + labelW + 16));

    const plotW = Math.max(260, targetTotalW - labelW - 14);
    const rowH = customRowH || effTrackPx;
    const foundLaneH = hasFoundLane ? 24 : 0;
    const hdrH = 100 + foundLaneH;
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

    // 1. 變異位點垂直高亮色塊 + INDEL 上方文字標註（同位點去重 + 防重疊）
    if (showVar) {
      const drawnPositions = new Set<number>();
      const indelTags = new Map<number, { vType: VariantType; text: string }>();

      variantResult.sites.forEach((site) => {
        if (site.pos >= lo - 0.5 && site.pos <= hi + 0.5) {
          const vType: VariantType = site.type || 'SNP';
          if (!drawnPositions.has(site.pos)) {
            drawnPositions.add(site.pos);
            const vx = posToX(site.pos - 0.5);
            ctx.fillStyle = VAR_COL[vType];
            ctx.fillRect(vx, 70, baseW, height - 74);
          }

          if (vType === 'DEL' || vType === 'INS') {
            const tagText = String(site.alt || '').trim();
            if (tagText) {
              const prev = indelTags.get(site.pos);
              // 若同一位置有多筆記錄，優先保留最長/最具代表性的標籤，不重複疊字
              if (!prev || tagText.length > prev.text.length) {
                indelTags.set(site.pos, { vType, text: tagText });
              }
            }
          }
        }
      });

      // 依座標由左至右繪製 INDEL 標籤，並檢查水平間距避免相鄰標籤互撞重疊
      const sortedTags = Array.from(indelTags.entries()).sort((a, b) => a[0] - b[0]);
      ctx.font = `italic bold ${Math.max(9, labelPx - 2)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      let lastTagRightX = -Infinity;

      for (const [pos, info] of sortedTags) {
        const cx = posToX(pos);
        const tw = ctx.measureText(info.text).width;
        const leftEdge = cx - tw / 2;
        if (leftEdge >= lastTagRightX + 4) {
          ctx.fillStyle = VAR_DARK[info.vType];
          ctx.fillText(info.text, cx, 68);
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

    // 2. 座標軸刻度
    ctx.fillStyle = '#555555';
    ctx.font = `${Math.max(9, labelPx - 1)}px sans-serif`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(topCoordLabel, labelW - 12, 32);

    const step = span <= 25 ? 5 : span <= 60 ? 5 : span <= 120 ? 10 : 20;
    const firstTick = Math.ceil(lo / step) * step;
    for (let p = firstTick; p <= hi; p += step) {
      const tx = posToX(p);
      ctx.fillStyle = '#333333';
      ctx.textAlign = 'center';
      ctx.fillText(String(p), tx, 31);
      ctx.beginPath();
      ctx.moveTo(tx, 40);
      ctx.lineTo(tx, 47);
      ctx.strokeStyle = '#666666';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // 3. Reference / Consensus 列
    ctx.fillStyle = '#555555';
    ctx.font = `${Math.max(9, labelPx - 1)}px sans-serif`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(seqRowLabel, labelW - 12, 84);

    for (let p = lo; p <= hi; p++) {
      const idx = p - variantResult.cmin;
      if (idx >= 0 && idx < variantResult.L) {
        const b = variantResult.cons[idx];
        if (b && b !== 'N') {
          ctx.fillStyle = BASE_COL[b] || '#333333';
          if (baseW >= 8) {
            ctx.font = `bold ${basePx}px sans-serif`;
            ctx.textAlign = 'center';
            ctx.fillText(b, posToX(p), 84);
          } else {
            ctx.fillRect(posToX(p - 0.5), 76, baseW, 14);
          }
        }
      }
    }

    // 4. Found 序列搜尋軌道
    if (hasFoundLane) {
      const laneTop = 96;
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

    // 5. 預先計算每個樣本的單調內插座標與視窗內波形點
    const winData = active.map((sample) => {
      const rd = alignment.reads[sample.id];
      if (!rd || !rd.ok) return null;
      const warp = getReadWarp(rd);
      const [tStart, tEnd] = getTraceWindow(warp.ct, lo - 0.5, hi + 0.5);
      if (tEnd < tStart) return null;

      // 若點數過多，等距抽樣避免效能與檔案體積膨脹
      const totalPts = tEnd - tStart + 1;
      const stride = totalPts > 4000 ? Math.ceil(totalPts / 4000) : 1;
      const pts: { t: number; c: number }[] = [];
      let localMax = 1;
      for (let t = tStart; t <= tEnd; t += stride) {
        const c = warp.ct[t];
        pts.push({ t, c });
        const m = Math.max(rd.trace.A[t], rd.trace.C[t], rd.trace.G[t], rd.trace.T[t]);
        if (m > localMax) localMax = m;
      }
      return { rd, warp, pts, localMax };
    });

    const globalMax = Math.max(1, ...winData.map((w) => (w ? w.localMax : 0)));
    const gapPx = gapLines * basePx * 0.6;
    const events = variantResult.events || [];

    // 6. 逐樣本繪製：移碼區間底色、樣本標籤、波峰與鹼基字母
    active.forEach((sample, i) => {
      const w = winData[i];
      const yTop = hdrH + i * rowH;
      const yBot = yTop + rowH - gapPx;

      // 繪製該樣本的移碼 (Frame-shift / Partial INDEL) 區間底色
      if (showVar && events.length > 0) {
        events.forEach((ev) => {
          if (ev.sampleId === sample.id) {
            const sPos = Number((ev as any).lo ?? (ev as any).bp ?? 0);
            const ePos = Number((ev as any).hi ?? (ev as any).bp ?? 0);
            const x1 = posToX(Math.max(sPos - 0.5, lo - 0.5));
            const x2 = posToX(Math.min(ePos + 0.5, hi + 0.5));
            if (x2 > x1) {
              const evType: VariantType = ev.k > 0 ? 'DEL' : 'INS';
              ctx.fillStyle = hexToRgba(VAR_DARK[evType], 0.14);
              ctx.fillRect(x1, yTop, x2 - x1, rowH - gapPx / 2);
            }
          }
        });
      }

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
      const { rd, warp, pts, localMax } = w;
      const denom = scaleMode === 'shared' ? globalMax : localMax;
      const letterSpace = letterMode !== 'off' ? basePx + 4 : 2;
      const traceH = Math.max(10, rowH - gapPx - letterSpace);

      ctx.save();
      ctx.beginPath();
      ctx.rect(labelW, yTop + letterSpace - 2, plotW, rowH - letterSpace + 2);
      ctx.clip();

      // 僅針對該樣本自身已對位座標 rd.coord 的實際 Deletion Gap [cPrev + 0.5, cNext - 0.5] 留白與畫底虛線
      const delCoordRanges: [number, number][] = [];
      let prevMappedCoord = Number.NaN;
      for (let bIdx = 0; bIdx < rd.coord.length; bIdx++) {
        const c = rd.coord[bIdx];
        if (!isMapped(c)) continue;
        if (Number.isFinite(prevMappedCoord) && c - prevMappedCoord > 1.5) {
          const gLo = prevMappedCoord + 0.5;
          const gHi = c - 0.5;
          if (gHi > gLo && gHi >= lo - 0.5 && gLo <= hi + 0.5) {
            delCoordRanges.push([gLo, gHi]);
          }
        }
        prevMappedCoord = c;
      }

      const inDelGap = (cVal: number): boolean => {
        for (let r = 0; r < delCoordRanges.length; r++) {
          if (cVal > delCoordRanges[r][0] && cVal < delCoordRanges[r][1]) return true;
        }
        return false;
      };

      // 於每個 Deletion Gap 區段的底部基線繪製淡灰虛線（相容 Canvas 與 SVG/PDF 匯出）
      if (delCoordRanges.length > 0) {
        ctx.save();
        ctx.beginPath();
        ctx.strokeStyle = '#94A3B8';
        ctx.lineWidth = 1.25;
        for (const [gLo, gHi] of delCoordRanges) {
          const startX = Math.max(labelW, posToX(gLo));
          const endX = Math.min(labelW + plotW, posToX(gHi));
          for (let dx = startX; dx < endX; dx += 7) {
            ctx.moveTo(dx, yBot - 1);
            ctx.lineTo(Math.min(dx + 4, endX), yBot - 1);
          }
        }
        ctx.stroke();
        ctx.restore();
      }

      // 繪製四色波形：Deletion Gap 中間不畫訊號，上下游波峰於邊界 (gLo / gHi) 平滑落地/升起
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
              const landX = gapLeft ? posToX(gapLeft[0]) : lastPx + 1.5;
              ctx.lineTo(landX, yBot);
              started = false;
            }
            lastC = pt.c;
            continue;
          }
          const px = posToX(pt.c);
          const py = yBot - (rd.trace[ch][pt.t] / denom) * traceH * gain;
          if (!started) {
            const gapRight = delCoordRanges.find(([, gHi]) => Number.isFinite(lastC) && lastC < gHi && pt.c >= gHi);
            if (gapRight) {
              ctx.moveTo(posToX(gapRight[1]), yBot);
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
      ctx.restore();

      // 繪製鹼基字母（與 Site Panels 共用 resolveBaseCallPair / drawBaseCallLabel）
      if (letterMode !== 'off' && baseW >= 8) {
        for (let bIdx = 0; bIdx < warp.x.length; bIdx++) {
          const c = warp.x[bIdx];
          if (c >= lo - 0.5 && c <= hi + 0.5) {
            const { majorBase, minorBase, isIns } = resolveBaseCallPair(
              rd,
              bIdx,
              sample.ploidy || 2,
              analysisSettings,
              letterMode
            );
            drawBaseCallLabel(ctx, majorBase, minorBase, posToX(c), yTop, basePx, baseW, isIns);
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
  }, [
    alignment,
    variantResult,
    active,
    primerHits,
    showAnnot,
    center,
    span,
    containerWidth,
    letterMode,
    showVar,
    trackPx,
    gain,
    scaleMode,
    lwd,
    gapLines,
    labelPt,
    basePt,
    previewCfg,
  ]);

  useEffect(() => {
    return () => {
      if (hoverRafRef.current !== null) {
        cancelAnimationFrame(hoverRafRef.current);
      }
    };
  }, []);

  if (!alignment || !variantResult) return null;

  const handleExportVcf = () => {
    if (!alignment || !variantResult) return;
    const vcfText = generateVcfContent({
      variantResult,
      samples,
      reads: alignment.reads,
      chromName: alignment.chrom || (alignment.hasRef ? 'Reference' : 'Consensus'),
      hasRef: alignment.hasRef,
      refLength: alignment.refSeq?.length || variantResult.L,
    });
    const blob = new Blob([vcfText], { type: 'text/vcard;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const baseTag = (alignment.chrom || 'SangerBrowser').replace(/[^a-zA-Z0-9._-]+/g, '_');
    a.href = url;
    a.download = `${baseTag}_variants.vcf`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleExport = (cfg: ExportConfig) => {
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

  // 計算中心點倒三角形 Icon 的水平像素位置（與 renderWithContext 的 posToX 完全同源）
  const layout = computeLayout();
  const centerInView = center >= layout.lo - 0.5 && center <= layout.hi + 0.5;
  const centerIconX =
    layout.labelW + ((center - (layout.lo - 0.5)) / layout.nBases) * layout.plotW;

  const updateHoverFromClientPos = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas || !alignment || !variantResult) {
      setHoverInfo(null);
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;

    const { lo, hi, nBases, labelW, plotW, rowH, hdrH } = computeLayout();
    // 排除樣本名稱區、右側邊界、座標軸與標頭區域
    if (x < labelW || x > labelW + plotW || y < hdrH) {
      setHoverInfo(null);
      return;
    }

    const sampleIdx = Math.floor((y - hdrH) / rowH);
    if (sampleIdx < 0 || sampleIdx >= active.length) {
      setHoverInfo(null);
      return;
    }

    const sample = active[sampleIdx];
    const rd = alignment.reads[sample.id];
    if (!rd || !rd.ok) {
      setHoverInfo(null);
      return;
    }

    const hoverCoord = lo - 0.5 + ((x - labelW) / plotW) * nBases;
    if (hoverCoord < lo - 0.5 || hoverCoord > hi + 0.5) {
      setHoverInfo(null);
      return;
    }

    const warp = getReadWarp(rd);
    if (!warp.ct || warp.ct.length === 0) {
      setHoverInfo(null);
      return;
    }

    const tIdx = findNearestIndex(warp.ct, hoverCoord);
    if (tIdx < 0) {
      setHoverInfo(null);
      return;
    }

    // 確認該樣本在此座標確實有有效訊號覆盖（避免在該樣本無讀長覆蓋的空白區誤顯示）
    const nearestCoord = warp.ct[tIdx];
    if (Math.abs(nearestCoord - hoverCoord) > 1.2) {
      setHoverInfo(null);
      return;
    }

    const bIdx = warp.x && warp.x.length > 0 ? findNearestIndex(warp.x, hoverCoord) : -1;
    const hasCloseBase = bIdx >= 0 && Math.abs(warp.x[bIdx] - hoverCoord) <= 1.2;
    const sampleBase = hasCloseBase ? rd.p1[bIdx] || '-' : '-';
    const isInsertion = hasCloseBase && !isMapped(rd.coord[bIdx]);

    const qualArr = rd.qual;
    const rawPhred = hasCloseBase && qualArr ? Number(qualArr[bIdx]) : NaN;
    const phred = Number.isFinite(rawPhred) ? rawPhred : null;

    const sigA = Math.round(rd.trace.A[tIdx] ?? 0);
    const sigC = Math.round(rd.trace.C[tIdx] ?? 0);
    const sigG = Math.round(rd.trace.G[tIdx] ?? 0);
    const sigT = Math.round(rd.trace.T[tIdx] ?? 0);
    const totalSig = Math.max(1, sigA + sigC + sigG + sigT);

    setHoverInfo({
      clientX,
      clientY,
      sampleName: sample.name,
      flipped: Boolean(rd.flipped),
      refPos: Math.round(hoverCoord),
      sampleBase,
      isInsertion,
      phred,
      traceIndex: tIdx,
      sigA,
      sigC,
      sigG,
      sigT,
      pctA: Math.round((sigA / totalSig) * 1000) / 10,
      pctC: Math.round((sigC / totalSig) * 1000) / 10,
      pctG: Math.round((sigG / totalSig) * 1000) / 10,
      pctT: Math.round((sigT / totalSig) * 1000) / 10,
    });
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
        }}
      >
        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span>Base letters</span>
          <select
            value={letterMode}
            onChange={(e) => setLetterMode(e.target.value as 'off' | 'major' | 'mirror')}
            style={{ padding: '3px 6px', borderRadius: 4, border: '1px solid #CBD5E1', fontSize: 12 }}
          >
            <option value="off">Off</option>
            <option value="major">Major allele</option>
            <option value="mirror">Hetero REF/ALT</option>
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
            <span>Base width (px/bp)</span>
            <input
              type="number"
              min={4}
              max={60}
              step={1}
              value={targetBaseWidthPx}
              onChange={(e) => {
                const bw = Math.max(4, Math.min(60, Number(e.target.value) || 18));
                updateDisplay({ targetBaseWidthPx: bw });
                const estPlotW = Math.max(260, containerWidth - 170);
                const nextSpan = Math.max(11, Math.min(1000, Math.round(estPlotW / bw)));
                setViewport(center, nextSpan);
              }}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span>Track height (px)</span>
            <input
              type="number"
              min={20}
              max={800}
              step={5}
              value={trackPx}
              onChange={(e) => setTrackPx(Math.max(20, Number(e.target.value) || 48))}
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
          previewActive={Boolean(previewCfg && !previewCfg.sameSize)}
          onApplyPreview={(cfg) => setPreviewCfg(cfg)}
          onResetPreview={() => setPreviewCfg(null)}
          onDownload={handleExport}
        />

        <button
          type="button"
          className="btn-secondary"
          style={{ fontSize: 12, padding: '5px 10px', fontWeight: 600 }}
          onClick={handleExportVcf}
          title="Export detected variant sites in VCF v4.2 format"
        >
          Export VCF
        </button>
      </div>

      {previewCfg && !previewCfg.sameSize && (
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
            Previewing export layout ({previewCfg.widthCm} cm × {previewCfg.heightCm} cm/sample).
          </span>
          <button type="button" className="btn-secondary" onClick={() => setPreviewCfg(null)}>
            Back to screen layout
          </button>
        </div>
      )}

      <div
        style={{ width: '100%', overflowX: 'auto', cursor: 'grab', background: '#FFFFFF' }}
        onMouseDown={(e) => {
          dragRef.current = { dragging: true, startX: e.clientX, moved: false };
          setHoverInfo(null);
        }}
        onMouseMove={(e) => {
          if (dragRef.current.dragging) {
            setHoverInfo(null);
            const dx = e.clientX - dragRef.current.startX;
            if (Math.abs(dx) > 10) {
              dragRef.current.moved = true;
              const basesDelta = Math.round((-dx / Math.max(400, containerWidth)) * span);
              if (basesDelta !== 0) {
                panBy(basesDelta, variantResult.cmin, variantResult.cmax);
                dragRef.current.startX = e.clientX;
              }
            }
            return;
          }

          pendingHoverEventRef.current = { clientX: e.clientX, clientY: e.clientY };
          if (hoverRafRef.current === null) {
            hoverRafRef.current = requestAnimationFrame(() => {
              hoverRafRef.current = null;
              const pt = pendingHoverEventRef.current;
              if (pt && !dragRef.current.dragging) {
                updateHoverFromClientPos(pt.clientX, pt.clientY);
              }
            });
          }
        }}
        onMouseUp={() => {
          dragRef.current.dragging = false;
        }}
        onMouseLeave={() => {
          dragRef.current.dragging = false;
          pendingHoverEventRef.current = null;
          setHoverInfo(null);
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
        <div
          style={{
            position: 'relative',
            width: layout.width,
            height: layout.height,
          }}
        >
          <canvas ref={canvasRef} style={{ display: 'block' }} />

          {/* 獨立 HTML/SVG Overlay：目前 center 座標位置的倒三角形 Icon（不會進入匯出圖片） */}
          {centerInView && (
            <svg
              aria-label={`Center position ${Math.round(center)}`}
              width={12}
              height={8}
              viewBox="0 0 12 8"
              style={{
                position: 'absolute',
                left: centerIconX - 6,
                top: 49,
                pointerEvents: 'none',
                display: 'block',
                overflow: 'visible',
              }}
            >
              <polygon
                points="0,0 12,0 6,8"
                fill="#DC2626"
                stroke="#FFFFFF"
                strokeWidth="0.8"
              />
            </svg>
          )}
        </div>
      </div>

      {/* 訊號資訊 Hover Tooltip（獨立 DOM Overlay，pointerEvents: none） */}
      {hoverInfo && (
        <div
          style={{
            position: 'fixed',
            left: Math.min(window.innerWidth - 235, hoverInfo.clientX + 14),
            top: Math.min(window.innerHeight - 165, hoverInfo.clientY + 14),
            zIndex: 3000,
            pointerEvents: 'none',
            background: 'rgba(15, 23, 42, 0.92)',
            color: '#F8FAFC',
            borderRadius: 6,
            padding: '8px 10px',
            fontSize: 11.5,
            lineHeight: 1.45,
            boxShadow: '0 8px 20px rgba(15, 23, 42, 0.32)',
            border: '1px solid rgba(148, 163, 184, 0.35)',
            minWidth: 210,
            backdropFilter: 'blur(2px)',
          }}
        >
          <div style={{ fontWeight: 700, color: '#FFFFFF', marginBottom: 2 }}>
            {hoverInfo.sampleName}
            {hoverInfo.flipped && (
              <span style={{ color: '#FBBF24', marginLeft: 5 }}>(rc)</span>
            )}
          </div>
          <div style={{ color: '#CBD5E1', fontSize: 11, marginBottom: 5 }}>
            Pos:{' '}
            <strong style={{ color: '#F8FAFC' }}>
              {alignment.chrom ? `${alignment.chrom}:` : ''}
              {hoverInfo.refPos.toLocaleString()}
            </strong>
            {' • '}
            Base:{' '}
            <strong style={{ color: '#38BDF8' }}>
              {hoverInfo.sampleBase}
              {hoverInfo.isInsertion ? ' (ins)' : ''}
            </strong>
            {hoverInfo.phred !== null && (
              <>
                {' • '}Q: <strong style={{ color: '#4ADE80' }}>{hoverInfo.phred}</strong>
              </>
            )}
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(4, 1fr)',
              gap: 4,
              borderTop: '1px solid rgba(148, 163, 184, 0.25)',
              paddingTop: 5,
              textAlign: 'center',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {(
              [
                { ch: 'A', val: hoverInfo.sigA, pct: hoverInfo.pctA, col: '#4ADE80' },
                { ch: 'C', val: hoverInfo.sigC, pct: hoverInfo.pctC, col: '#60A5FA' },
                { ch: 'G', val: hoverInfo.sigG, pct: hoverInfo.pctG, col: '#E2E8F0' },
                { ch: 'T', val: hoverInfo.sigT, pct: hoverInfo.pctT, col: '#F87171' },
              ] as const
            ).map((item) => (
              <div
                key={item.ch}
                style={{
                  background: 'rgba(30, 41, 59, 0.8)',
                  borderRadius: 4,
                  padding: '3px 2px',
                }}
              >
                <div style={{ fontWeight: 700, color: item.col }}>{item.ch}</div>
                <div style={{ fontSize: 11, color: '#F8FAFC' }}>{item.val}</div>
                <div style={{ fontSize: 10, color: '#94A3B8' }}>{item.pct}%</div>
              </div>
            ))}
          </div>
        </div>
      )}
      <div style={{ fontSize: 12, color: '#64748B', marginTop: 6 }}>
        Tip: Drag horizontally to pan, or click any base position to center.
      </div>
    </div>
  );
};
