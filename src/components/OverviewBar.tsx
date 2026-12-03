import React, { useEffect, useRef } from 'react';
import { useAnalysisStore } from '../store/analysisStore';
import { useDisplayStore } from '../store/displayStore';
import { VAR_COL } from '../types/sanger';

const VAR_DARK: Record<string, string> = {
  SNP: '#D97706',
  DEL: '#BE185D',
  INS: '#7C3AED',
  MIX: '#EA580C',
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
  const settings = useAnalysisStore((s) => s.settings);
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
    const rowH = Math.max(6, Math.min(10, Math.floor(54 / nr)));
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

    // 1. 頂部變異位點總覽刻度線
    variantResult.sites.forEach((site) => {
      const vx = coordToX(site.pos);
      ctx.strokeStyle = VAR_DARK[site.type] || VAR_COL[site.type] || '#D97706';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(vx, 2);
      ctx.lineTo(vx, topPad - 2);
      ctx.stroke();
    });

    // 預先計算每個 variant site 的 CTRL 基準基因型
    const explicitControls = active.filter((s) => s.ctl);
    const hasExplicitCtrl = explicitControls.length > 0;
    const isAutoMaf = (settings?.mafMode ?? 'auto') === 'auto';
    const customCutPct = (settings?.mafCut ?? 0.2) * 100;

    const siteCtrlBaseline = variantResult.sites.map((site) => {
      const idx = site.pos - variantResult.cmin;
      if (idx < 0 || idx >= variantResult.L) {
        return { base: site.ref || '', hasIns: false, maxRatio: 0 };
      }
      if (!hasExplicitCtrl) {
        const consBase = variantResult.cons[idx] || site.ref || '';
        return { base: consBase, hasIns: false, maxRatio: 0 };
      }
      const counts: Record<string, number> = {};
      let ctrlHasIns = false;
      let ctrlMaxRatio = 0;
      for (const c of explicitControls) {
        const b = variantResult.baseMatrix[c.id]?.[idx] || '';
        if (b) counts[b] = (counts[b] || 0) + 1;
        if ((variantResult.insMatrix?.[c.id]?.[idx] ?? 0) > 0) ctrlHasIns = true;
        const r = variantResult.ratioMatrix[c.id]?.[idx] ?? 0;
        if (r > ctrlMaxRatio) ctrlMaxRatio = r;
      }
      let bestBase = '';
      let bestCnt = 0;
      for (const [b, cnt] of Object.entries(counts)) {
        if (cnt > bestCnt) {
          bestCnt = cnt;
          bestBase = b;
        }
      }
      if (!bestBase) bestBase = variantResult.cons[idx] || site.ref || '';
      return { base: bestBase, hasIns: ctrlHasIns, maxRatio: ctrlMaxRatio };
    });

    // 2. 各樣本 read 覆蓋範圍條 ＋ 相異於 CTRL 的變異色塊標記
    active.forEach((sample, idx) => {
      const rd = alignment.reads[sample.id];
      if (!rd || !rd.ok || rd.coord.length === 0) return;

      let rMin = Infinity;
      let rMax = -Infinity;
      for (let i = 0; i < rd.coord.length; i++) {
        const c = rd.coord[i];
        if (c > 0) {
          if (c < rMin) rMin = c;
          if (c > rMax) rMax = c;
        }
      }
      if (!Number.isFinite(rMin) || !Number.isFinite(rMax)) return;

      const x1 = coordToX(rMin - 0.5);
      const x2 = coordToX(rMax + 0.5);
      const y = topPad + idx * rowH + 1;
      const barH = Math.max(4, rowH - 2);

      ctx.fillStyle = sample.ctl
        ? '#BAE6FD'
        : rd.flipped
        ? '#FDE68A'
        : '#DBEAFE';
      ctx.fillRect(x1, y, Math.max(2, x2 - x1), barH);

      if (sample.ctl) {
        ctx.strokeStyle = '#0284C7';
        ctx.lineWidth = 0.8;
        ctx.strokeRect(x1, y, Math.max(2, x2 - x1), barH);
      }

      const ploidy = Math.max(1, sample.ploidy || 2);
      const cutPct = isAutoMaf ? Math.max(10, 50 / ploidy) : customCutPct;
      const calls = variantResult.baseMatrix[sample.id];
      const ratios = variantResult.ratioMatrix[sample.id];
      const insArr = variantResult.insMatrix?.[sample.id];

      variantResult.sites.forEach((site, sIdx) => {
        if (site.pos < rMin || site.pos > rMax) return;
        const colIdx = site.pos - variantResult.cmin;
        if (colIdx < 0 || colIdx >= variantResult.L) return;

        const call = calls?.[colIdx] || '';
        const ratio = ratios?.[colIdx] ?? 0;
        const hasIns = (insArr?.[colIdx] ?? 0) > 0;
        if (!call && ratio <= 0 && !hasIns) return;

        const ctrl = siteCtrlBaseline[sIdx];
        let differsFromCtrl = false;

        if (sample.ctl && hasExplicitCtrl) {
          if (call && ctrl.base && call !== ctrl.base) differsFromCtrl = true;
        } else {
          if (call && ctrl.base && call !== ctrl.base) {
            differsFromCtrl = true;
          } else if (hasIns && !ctrl.hasIns) {
            differsFromCtrl = true;
          } else if (ratio >= cutPct && ratio > ctrl.maxRatio + 10) {
            differsFromCtrl = true;
          }
        }

        if (differsFromCtrl) {
          const vx = coordToX(site.pos);
          ctx.fillStyle = VAR_DARK[site.type] || '#D97706';
          ctx.fillRect(vx - 1.3, y, 2.6, barH);
        }
      });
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
          hit.queryIdx !== undefined ? hit.queryIdx : uniqueNames.indexOf(hit.name);
        ctx.fillStyle = ANNOT_PAL[Math.max(0, qIdx) % ANNOT_PAL.length];
        const x1 = coordToX(hit.start - 0.5);
        const x2 = coordToX(hit.end + 0.5);
        ctx.fillRect(x1, annotY, Math.max(3, x2 - x1), 6);
      });
    }

    // 4. 紅色當前視窗框線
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
  }, [alignment, variantResult, active, settings, primerHits, showAnnot, center, span]);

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
        title="Overview: colored ticks on each sample bar indicate variants differing from CTRL. Click anywhere to jump."
      />
    </div>
  );
};
