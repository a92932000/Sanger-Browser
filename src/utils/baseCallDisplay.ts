import { AlignedRead, AnalysisSettings, BASE_COL, isMapped } from '../types/sanger';

export type BaseLetterMode = 'off' | 'major' | 'mirror';

const BASES: ('A' | 'C' | 'G' | 'T')[] = ['A', 'C', 'G', 'T'];

/**
 * 依據讀段在 bIdx 的四通道波峰訊號 rd.sig 判定是否為 Hetero 雙峰。
 * 主峰在左、次峰在右，自然呈現 REF/ALT 或 switch 後的 ALT/REF。
 */
export function resolveBaseCallPair(
  rd: AlignedRead,
  bIdx: number,
  ploidy: number,
  settings: AnalysisSettings | undefined,
  letterMode: BaseLetterMode
): { majorBase: string; minorBase: string | null; isIns: boolean } {
  const majorBase = rd.p1[bIdx] || 'N';
  const isIns = !isMapped(rd.coord[bIdx]);

  if (
    letterMode !== 'mirror' ||
    isIns ||
    majorBase === 'N' ||
    majorBase === '-' ||
    !rd.sig
  ) {
    return { majorBase, minorBase: null, isIns };
  }

  const sMajor = Number((rd.sig as any)[majorBase]?.[bIdx] ?? 0);
  if (!(sMajor > 0)) {
    return { majorBase, minorBase: null, isIns };
  }

  let bestOtherBase: string | null = null;
  let bestOtherSig = 0;
  for (const b of BASES) {
    if (b === majorBase) continue;
    const val = Number(rd.sig[b]?.[bIdx] ?? 0);
    if (val > bestOtherSig) {
      bestOtherSig = val;
      bestOtherBase = b;
    }
  }

  if (!bestOtherBase || bestOtherSig <= 0) {
    return { majorBase, minorBase: null, isIns };
  }

  const mafCutFrac =
    settings?.mafMode === 'custom'
      ? settings.mafCut
      : Math.max(0.1, 0.5 / Math.max(2, ploidy || 2));

  const minorFrac = bestOtherSig / (sMajor + bestOtherSig);
  if (minorFrac >= mafCutFrac) {
    return { majorBase, minorBase: bestOtherBase, isIns };
  }

  return { majorBase, minorBase: null, isIns };
}

/**
 * Chromatogram 與 Site Panels 共用的單行鹼基繪製函式（字體、大小、對齊完全一致）
 */
export function drawBaseCallLabel(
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
    ctx.font = `bold ${fontPrefix}${basePx}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(majorBase, cx, yTop + 2);
    return;
  }

  const fitPx = Math.max(7, Math.min(basePx, Math.floor(maxCellW * 0.44)));
  ctx.font = `bold ${fontPrefix}${fitPx}px sans-serif`;
  ctx.textBaseline = 'top';

  const wMaj = ctx.measureText(majorBase).width;
  const wSlash = ctx.measureText('/').width;
  const wMin = ctx.measureText(minorBase).width;
  const totalW = wMaj + wSlash + wMin;
  let curX = cx - totalW / 2;
  const drawY = yTop + 2 + (basePx - fitPx) * 0.5;

  ctx.textAlign = 'left';
  ctx.fillStyle = BASE_COL[majorBase] || '#333333';
  ctx.fillText(majorBase, curX, drawY);
  curX += wMaj;

  ctx.fillStyle = '#64748B';
  ctx.fillText('/', curX, drawY);
  curX += wSlash;

  ctx.fillStyle = BASE_COL[minorBase] || '#333333';
  ctx.fillText(minorBase, curX, drawY);
}
