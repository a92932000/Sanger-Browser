import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useAnalysisStore } from '../store/analysisStore';
import { useDisplayStore } from '../store/displayStore';
import { VAR_COL, VariantType, isMapped } from '../types/sanger';
import { resolveBaseCallPair } from '../utils/baseCallDisplay';
import { ANNOT_PAL, VAR_DARK } from '../utils/canvasLayout';

export const OverviewBar: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [resizeTick, setResizeTick] = useState(0);
  const alignment = useAnalysisStore((s) => s.alignment);
  const samples = useAnalysisStore((s) => s.samples);
  const variantResult = useAnalysisStore((s) => s.variantResult);
  const primerHits = useAnalysisStore((s) => s.primerHits);
  const settings = useAnalysisStore((s) => s.settings);

  const center = useDisplayStore((s) => s.center);
  const span = useDisplayStore((s) => s.span);
  const showAnnot = useDisplayStore((s) => s.showAnnot);
  const setViewport = useDisplayStore((s) => s.setViewport);

  const active = useMemo(
    () => samples.filter((s) => s.use && alignment?.reads[s.id]?.ok),
    [samples, alignment]
  );
  const hasAnnotLane = showAnnot && primerHits.length > 0;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setResizeTick((t) => t + 1));
    ro.observe(canvas);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !alignment || !variantResult) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 2;
    const rect = canvas.getBoundingClientRect();
    const W = Math.max(400, rect.width || 1000);
    const nr = Math.max(1, active.length);
    const rowH = Math.max(8, Math.min(11, Math.floor(68 / nr)));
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
    active.forEach((s) => {
      const rd = alignment.reads[s.id];
      if (!rd || !rd.ok) return;
      for (let i = 0; i < rd.coord.length; i++) {
        const c = rd.coord[i];
        if (isMapped(c)) {
          if (c < minC) minC = c;
          if (c > maxC) maxC = c;
        }
      }
    });
    if (hasAnnotLane) {
      primerHits.forEach((h) => {
        if (h.start < minC) minC = h.start;
        if (h.end > maxC) maxC = h.end;
      });
    }

    const padBases = Math.max(2, (maxC - minC) * 0.015);
    const xLo = minC - padBases;
    const xHi = maxC + padBases;
    const padL = 14;
    const padR = 14;
    const plotW = Math.max(20, W - padL - padR);

    const coordToX = (c: number) =>
      padL + ((c - xLo) / Math.max(1, xHi - xLo)) * plotW;

    // 1. 頂部變異位點位置細刻度
    variantResult.sites.forEach((site) => {
      const vx = coordToX(site.pos);
      ctx.strokeStyle = VAR_DARK[site.type] || VAR_COL[site.type] || '#D97706';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(vx, 3);
      ctx.lineTo(vx, topPad - 3);
      ctx.stroke();
    });

    // 2. 各樣本覆蓋條與 3' 尾端延伸三角形（CTRL 為淺灰，非 CTRL 統一為淡藍色）
    const tipLen = Math.max(6, Math.min(9, rowH * 0.85));

    active.forEach((sample, idx) => {
      const rd = alignment.reads[sample.id];
      if (!rd || !rd.ok || rd.coord.length === 0) return;

      let rMin = Infinity;
      let rMax = -Infinity;
      for (let i = 0; i < rd.coord.length; i++) {
        const c = rd.coord[i];
        if (isMapped(c)) {
          if (c < rMin) rMin = c;
          if (c > rMax) rMax = c;
        }
      }
      if (!Number.isFinite(rMin) || !Number.isFinite(rMax)) return;

      const x1 = coordToX(rMin - 0.5);
      const x2 = coordToX(rMax + 0.5);
      const barH = Math.max(5, rowH - 2);
      const y = topPad + idx * rowH + (rowH - barH) / 2;
      const yMid = y + barH / 2;
      const yBot = y + barH;

      ctx.fillStyle = sample.ctl ? '#E2E8F0' : '#BAE6FD';
      ctx.strokeStyle = sample.ctl ? '#94A3B8' : '#7DD3FC';
      ctx.lineWidth = 0.8;

      ctx.beginPath();
      if (!rd.flipped) {
        const bodyRight = Math.max(x1 + 2, x2);
        ctx.moveTo(x1, y);
        ctx.lineTo(bodyRight, y);
        ctx.lineTo(bodyRight + tipLen, yMid);
        ctx.lineTo(bodyRight, yBot);
        ctx.lineTo(x1, yBot);
      } else {
        const bodyLeft = Math.min(x2 - 2, x1);
        ctx.moveTo(bodyLeft - tipLen, yMid);
        ctx.lineTo(bodyLeft, y);
        ctx.lineTo(x2, y);
        ctx.lineTo(x2, yBot);
        ctx.lineTo(bodyLeft, yBot);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    });

    // 建立每個 sample 在每個基因體座標 pos 的標準化基因型（涵蓋 baseMatrix, rd.p1/sig 與 DEL '-'）
    const coordToBaseIdx = new Map<string, Map<number, number>>();
    active.forEach((sample) => {
      const rd = alignment.reads[sample.id];
      const map = new Map<number, number>();
      if (rd && rd.ok) {
        for (let b = 0; b < rd.coord.length; b++) {
          const c = rd.coord[b];
          if (isMapped(c)) map.set(Math.round(c), b);
        }
      }
      coordToBaseIdx.set(sample.id, map);
    });

    const getSampleGenotype = (sample: (typeof active)[number], gIdx: number): string | null => {
      const pos = variantResult.cmin + gIdx;
      const matBase = variantResult.baseMatrix?.[sample.id]?.[gIdx];
      if (matBase === '-') return 'DEL';

      const rd = alignment.reads[sample.id];
      const bIdx = coordToBaseIdx.get(sample.id)?.get(pos);

      if (rd && rd.ok && bIdx !== undefined) {
        const { majorBase, minorBase } = resolveBaseCallPair(
          rd,
          bIdx,
          sample.ploidy || 2,
          settings,
          'mirror'
        );
        if (majorBase && majorBase !== 'N') {
          if (majorBase === '-') return 'DEL';
          if (minorBase && minorBase !== majorBase && minorBase !== 'N' && minorBase !== '-') {
            return [majorBase, minorBase].sort().join('/');
          }
          return majorBase;
        }
      }

      if (!matBase || matBase === 'N') return null;
      const mafCutPct =
        (settings?.mafMode === 'custom'
          ? settings.mafCut
          : Math.max(0.1, 0.5 / Math.max(2, sample.ploidy || 2))) * 100;
      const rPct = variantResult.ratioMatrix?.[sample.id]?.[gIdx];
      const mBase = variantResult.minorMatrix?.[sample.id]?.[gIdx];
      if (
        Number.isFinite(rPct) &&
        rPct >= mafCutPct &&
        mBase &&
        mBase !== 'N' &&
        mBase !== '-' &&
        mBase !== matBase
      ) {
        return [matBase, mBase].sort().join('/');
      }
      return matBase;
    };

    // 建立 site 類型查詢表（使已知位點優先套用 SNP / DEL / INS / MIX 顏色）
    const siteTypeAtPos = new Map<number, VariantType>();
    variantResult.sites.forEach((site) => {
      const vType: VariantType = site.type || 'SNP';
      const sStart = Number(site.pos);
      let sEnd = sStart;
      if (vType === 'DEL') {
        const refStr = String(site.ref || '');
        const altStr = String(site.alt || '');
        if (refStr.length > 1) {
          const delLen =
            altStr === '-' || altStr === ''
              ? refStr.length
              : Math.max(1, refStr.length - altStr.length);
          sEnd = sStart + delLen - 1;
        }
      }
      for (let p = sStart; p <= sEnd; p++) {
        siteTypeAtPos.set(p, vType);
      }
    });

    const ctlSamples = active.filter((s) => s.ctl);

    // 3. 逐一比對全區段每個座標：只要非 CTRL 樣本之 genotype 與 CTRL 相異，即標示變異顏色
    for (let gIdx = 0; gIdx < variantResult.L; gIdx++) {
      const pos = variantResult.cmin + gIdx;

      const ctrlGts = new Set<string>();
      if (ctlSamples.length > 0) {
        for (const cs of ctlSamples) {
          const gt = getSampleGenotype(cs, gIdx);
          if (gt) ctrlGts.add(gt);
        }
      }
      const ctrlHasIns =
        ctlSamples.length > 0 &&
        ctlSamples.some((cs) => (variantResult.insMatrix?.[cs.id]?.[gIdx] || 0) > 0);

      // 若未勾選 CTRL（或 CTRL 未覆蓋此位置），則以群體多數基因型作為基準
      if (ctrlGts.size === 0) {
        const counts = new Map<string, number>();
        for (const s of active) {
          const gt = getSampleGenotype(s, gIdx);
          if (gt) counts.set(gt, (counts.get(gt) || 0) + 1);
        }
        let bestGt = '';
        let bestCnt = -1;
        counts.forEach((cnt, gt) => {
          if (cnt > bestCnt) {
            bestCnt = cnt;
            bestGt = gt;
          }
        });
        if (bestGt) ctrlGts.add(bestGt);
      }

      if (ctrlGts.size === 0) continue;

      const sx1 = coordToX(pos - 0.5);
      const sx2 = coordToX(pos + 0.5);
      const markW = Math.max(2.5, sx2 - sx1);
      const markX = (sx1 + sx2) / 2 - markW / 2;

      active.forEach((sample, idx) => {
        if (sample.ctl) return;
        const rd = alignment.reads[sample.id];
        if (!rd || !rd.ok) return;

        const gt = getSampleGenotype(sample, gIdx);
        const sHasIns = (variantResult.insMatrix?.[sample.id]?.[gIdx] || 0) > 0;
        const hasFrameshift = Boolean(
          variantResult.events?.some(
            (ev) => ev.sampleId === sample.id && pos >= ev.lo && pos <= ev.hi
          )
        );

        const gtDiff = gt !== null && !ctrlGts.has(gt);
        const insDiff = ctlSamples.length > 0 && sHasIns !== ctrlHasIns;

        if (gtDiff || insDiff || hasFrameshift) {
          const barH = Math.max(5, rowH - 2);
          const y = topPad + idx * rowH + (rowH - barH) / 2;
          ctx.fillStyle = '#DC2626';
          ctx.fillRect(markX, y, markW, barH);
        }
      });
    }

    // 4. 底部 Find sequences 命中序列彩色標記軌道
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

    // 5. 紅色當前視窗框線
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

    // 6. 底部座標刻度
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
  }, [alignment, variantResult, settings, active, primerHits, showAnnot, center, span, resizeTick]);

  if (!alignment || !variantResult) return null;

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    let minC = variantResult.cmin;
    let maxC = variantResult.cmax;
    active.forEach((s) => {
      const rd = alignment.reads[s.id];
      if (!rd || !rd.ok) return;
      for (let i = 0; i < rd.coord.length; i++) {
        const c = rd.coord[i];
        if (isMapped(c)) {
          if (c < minC) minC = c;
          if (c > maxC) maxC = c;
        }
      }
    });
    if (hasAnnotLane) {
      primerHits.forEach((h) => {
        if (h.start < minC) minC = h.start;
        if (h.end > maxC) maxC = h.end;
      });
    }
    const padBases = Math.max(2, (maxC - minC) * 0.015);
    const xLo = minC - padBases;
    const xHi = maxC + padBases;
    const padL = 14;
    const plotW = Math.max(20, rect.width - 28);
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
