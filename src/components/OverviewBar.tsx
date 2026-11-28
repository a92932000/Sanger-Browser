import React, { useEffect, useRef } from 'react';
import { useAnalysisStore } from '../store/analysisStore';
import { useDisplayStore } from '../store/displayStore';
import { VAR_COL, isMapped } from '../types/sanger';

const VAR_DARK: Record<string, string> = {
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

export const OverviewBar: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const alignment = useAnalysisStore((s) => s.alignment);
  const samples = useAnalysisStore((s) => s.samples);
  const variantResult = useAnalysisStore((s) => s.variantResult);
  const primerHits = useAnalysisStore((s) => s.primerHits);

  const center = useDisplayStore((s) => s.center);
  const span = useDisplayStore((s) => s.span);
  const showAnnot = useDisplayStore((s) => s.showAnnot);
  const setViewport = useDisplayStore((s) => s.setViewport);

  const active = samples.filter((s) => s.use && alignment?.reads[s.id]?.ok);
  const hasAnnotLane = showAnnot && primerHits.length > 0;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !alignment || !variantResult) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 2;
    const rect = canvas.getBoundingClientRect();
    const W = Math.max(400, rect.width || 1000);
    const nr = Math.max(1, active.length);
    const rowH = Math.max(5, Math.min(8, Math.floor(42 / nr)));
    const topPad = 14;
    const annotH = hasAnnotLane ? 10 : 0;
    const axisH = 18;
    const H = topPad + nr * rowH + annotH + axisH;

    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.height = `${H}px`;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, W, H);

    // 計算整體座標範圍（涵蓋 reads 與所有命中位置）
    let minC = variantResult.cmin;
    let maxC = variantResult.cmax;
    if (hasAnnotLane) {
      primerHits.forEach((h) => {
        if (h.start < minC) minC = h.start;
        if (h.end > maxC) maxC = h.end;
      });
    }
    const padBases = Math.max(1, (maxC - minC) * 0.01);
    const xLo = minC - padBases;
    const xHi = maxC + padBases;
    const padL = 8;
    const padR = 8;
    const plotW = W - padL - padR;

    const coordToX = (c: number) => padL + ((c - xLo) / Math.max(1, xHi - xLo)) * plotW;

    // 1. 頂部變異位點垂直標記線
    variantResult.sites.forEach((site) => {
      const vx = coordToX(site.pos);
      ctx.strokeStyle = VAR_DARK[site.type] || VAR_COL[site.type] || '#D97706';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(vx, 2);
      ctx.lineTo(vx, topPad - 2);
      ctx.stroke();
    });

    // 2. 各樣本 read 覆蓋範圍條
    active.forEach((sample, idx) => {
      const rd = alignment.reads[sample.id];
      if (!rd || !rd.ok || rd.coord.length === 0) return;
      let rMin = Infinity;
      let rMax = -Infinity;
      for (let i = 0; i < rd.coord.length; i++) {
        const c = rd.coord[i];
        if (!isMapped(c)) continue;
        if (c < rMin) rMin = c;
        if (c > rMax) rMax = c;
      }
      if (!Number.isFinite(rMin)) return;
      const x1 = coordToX(rMin - 0.5);
      const x2 = coordToX(rMax + 0.5);
      const y = topPad + idx * rowH + 1;
      ctx.fillStyle = rd.flipped ? '#F4B183' : '#9DC3E6';
      ctx.fillRect(x1, y, Math.max(2, x2 - x1), Math.max(3, rowH - 2));
    });

    // 3. 底部 Find sequences 命中序列彩色標記軌道
    if (hasAnnotLane) {
      const uniqueNames: string[] = [];
      primerHits.forEach((h) => {
        if (!uniqueNames.includes(h.name)) uniqueNames.push(h.name);
      });
      const annotY = topPad + nr * rowH + 2;
      primerHits.forEach((hit) => {
        const qIdx =
          hit.colorIdx !== undefined ? hit.colorIdx : uniqueNames.indexOf(hit.name);
        ctx.fillStyle = ANNOT_PAL[Math.max(0, qIdx) % ANNOT_PAL.length];
        const x1 = coordToX(hit.start - 0.5);
        const x2 = coordToX(hit.end + 0.5);
        ctx.fillRect(x1, annotY, Math.max(3, x2 - x1), 6);
      });
    }

    // 4. 紅色當前視窗框線（涵蓋到底部標記軌道）
    const viewLo = Math.round(center - (span - 1) / 2);
    const viewHi = viewLo + span - 1;
    const vx1 = coordToX(viewLo - 0.5);
    const vx2 = coordToX(viewHi + 0.5);
    const boxH = topPad + nr * rowH + annotH;
    ctx.fillStyle = 'rgba(214, 39, 40, 0.08)';
    ctx.fillRect(vx1, 1, Math.max(3, vx2 - vx1), boxH - 1);
    ctx.strokeStyle = '#D62728';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(vx1, 1, Math.max(3, vx2 - vx1), boxH - 1);

    // 5. 底部座標刻度
    const axisY = boxH + 12;
    ctx.fillStyle = '#475569';
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'center';
    const rawStep = (maxC - minC) / 6;
    const mag = Math.pow(10, Math.floor(Math.log10(Math.max(1, rawStep))));
    const step = Math.max(1, Math.ceil(rawStep / mag) * mag);
    const firstTick = Math.ceil(minC / step) * step;
    for (let p = firstTick; p <= maxC; p += step) {
      ctx.fillText(String(p), coordToX(p), axisY);
    }

    ctx.restore();
  }, [alignment, variantResult, active, primerHits, showAnnot, center, span]);

  if (!alignment || !variantResult) return null;

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    let minC = variantResult.cmin;
    let maxC = variantResult.cmax;
    if (hasAnnotLane) {
      primerHits.forEach((h) => {
        if (h.start < minC) minC = h.start;
        if (h.end > maxC) maxC = h.end;
      });
    }
    const padBases = Math.max(1, (maxC - minC) * 0.01);
    const xLo = minC - padBases;
    const xHi = maxC + padBases;
    const padL = 8;
    const plotW = Math.max(10, rect.width - 16);
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left - padL) / plotW));
    const targetPos = Math.round(xLo + frac * (xHi - xLo));
    setViewport(targetPos);
  };

  return (
    <div style={{ width: '100%', marginTop: 4 }}>
      <canvas
        ref={canvasRef}
        onClick={handleClick}
        style={{ width: '100%', display: 'block', cursor: 'pointer' }}
        title="Click anywhere on overview bar to jump"
      />
    </div>
  );
};
