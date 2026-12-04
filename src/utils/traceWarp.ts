import { AlignedRead, isMapped } from '../types/sanger';

export interface WarpTable {
  ct: Float64Array; // 每個 trace sample 對應的基因體座標
  x: Float64Array;  // 每個 base call 對應的基因體座標
}

const warpCache = new WeakMap<AlignedRead, WarpTable>();

export function getReadWarp(rd: AlignedRead): WarpTable {
  const cached = warpCache.get(rd);
  if (cached) return cached;

  const n = rd.peakPos.length;
  const nt = rd.trace.A.length;
  const ax: number[] = [];
  const ay: number[] = [];

  let lastPk = -Infinity;
  let lastCoord = -Infinity;
  for (let i = 0; i < n; i++) {
    const c = rd.coord[i];
    const pk = rd.peakPos[i];
    if (isMapped(c) && Number.isFinite(pk)) {
      if (pk > lastPk && c > lastCoord) {
        ax.push(pk);
        ay.push(c);
        lastPk = pk;
        lastCoord = c;
      }
    }
  }

  const ct = new Float64Array(nt);
  const x = new Float64Array(n);

  if (ax.length < 2) {
    for (let t = 0; t < nt; t++) ct[t] = t;
    for (let i = 0; i < n; i++) x[i] = rd.peakPos[i] ?? i;
    const res = { ct, x };
    warpCache.set(rd, res);
    return res;
  }

  const ratios: number[] = [];
  for (let i = 1; i < ax.length; i++) {
    const dc = ay[i] - ay[i - 1];
    if (dc > 0 && dc <= 1.5) ratios.push((ax[i] - ax[i - 1]) / dc);
  }
  ratios.sort((a, b) => a - b);
  const medStep = ratios.length > 0 ? ratios[ratios.length >> 1] : 10;
  const slope = 1 / Math.max(1e-6, medStep);

  const m = ax.length;
  const evalAt = (t: number): number => {
    if (t <= ax[0]) return ay[0] + (t - ax[0]) * slope;
    if (t >= ax[m - 1]) return ay[m - 1] + (t - ax[m - 1]) * slope;
    let lo = 0;
    let hi = m - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (ax[mid] <= t) lo = mid;
      else hi = mid;
    }
    const span = Math.max(1e-6, ax[hi] - ax[lo]);
    const cSpan = ay[hi] - ay[lo];

    // Deletion Gap (缺失 >= 1 bp)：左側波峰下降沿收在 ay[lo] + 0.5，右側波峰上升沿起自 ay[hi] - 0.5
    if (cSpan > 1.5) {
      const tMid = 0.5 * (ax[lo] + ax[hi]);
      const halfSpan = Math.max(1e-6, 0.5 * span);
      if (t <= tMid) {
        return ay[lo] + ((t - ax[lo]) / halfSpan) * 0.5;
      } else {
        return ay[hi] - 0.5 + ((t - tMid) / halfSpan) * 0.5;
      }
    }

    return ay[lo] + ((t - ax[lo]) / span) * cSpan;
  };

  for (let t = 0; t < nt; t++) ct[t] = evalAt(t);
  for (let i = 0; i < n; i++) x[i] = evalAt(rd.peakPos[i]);

  const res = { ct, x };
  warpCache.set(rd, res);
  return res;
}

export function getTraceWindow(
  ct: Float64Array,
  cLo: number,
  cHi: number
): [number, number] {
  const nt = ct.length;
  if (nt === 0 || cHi < ct[0] || cLo > ct[nt - 1]) return [0, -1];

  let lo = 0;
  let hi = nt - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ct[mid] < cLo) lo = mid + 1;
    else hi = mid;
  }
  const tStart = Math.max(0, lo - 1);

  lo = tStart;
  hi = nt - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ct[mid] <= cHi) lo = mid;
    else hi = mid - 1;
  }
  const tEnd = Math.min(nt - 1, lo + 1);
  return [tStart, tEnd];
}
