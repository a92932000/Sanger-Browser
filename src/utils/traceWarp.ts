import { AlignedRead } from '../types/sanger';

export interface WarpTable {
  ct: Float64Array; // 每個 trace sample 對應的基因體座標
  x: Float64Array;  // 每個 base call 對應的基因體座標
}

const warpCache = new WeakMap<AlignedRead, WarpTable>();

/**
 * 完全對應原版 R Shiny 的 build_warp()：
 * 僅使用有效且嚴格單調遞增的 (peakPos, coord) 錨點進行線性內插與端點外推，
 * 避免 Insertion (coord = NaN) 造成二分搜尋失敗或波峰水平折返。
 */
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
    if (c !== null && c !== undefined && Number.isFinite(c) && Number.isFinite(pk)) {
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

  // 計算中位數斜率 (coord / trace_step) 供兩端外推使用
  const ratios: number[] = [];
  for (let i = 1; i < ax.length; i++) {
    const dc = ay[i] - ay[i - 1];
    if (dc > 0) ratios.push((ax[i] - ax[i - 1]) / dc);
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
    return ay[lo] + ((t - ax[lo]) / span) * (ay[hi] - ay[lo]);
  };

  for (let t = 0; t < nt; t++) ct[t] = evalAt(t);
  for (let i = 0; i < n; i++) x[i] = evalAt(rd.peakPos[i]);

  const res = { ct, x };
  warpCache.set(rd, res);
  return res;
}

/**
 * 利用單調遞增的 ct 陣列快速定位 [cLo, cHi] 視窗內的 trace 索引範圍
 */
export function getTraceWindow(
  ct: Float64Array,
  cLo: number,
  cHi: number
): [number, number] {
  const nt = ct.length;
  if (nt === 0 || cHi < ct[0] || cLo > ct[nt - 1]) return [0, -1];

  // lower_bound(cLo)
  let lo = 0;
  let hi = nt - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ct[mid] < cLo) lo = mid + 1;
    else hi = mid;
  }
  const tStart = Math.max(0, lo - 1);

  // upper_bound(cHi)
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
