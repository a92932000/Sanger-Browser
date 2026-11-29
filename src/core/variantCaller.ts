import {
  AlignedRead,
  AlignmentBundle,
  AnalysisSettings,
  BASES,
  BaseChar,
  IndelEvent,
  NO_COORD,
  SampleMeta,
  VariantResult,
  VariantSite,
  VariantType,
} from '../types/sanger';
import { medianOfArray } from './abifParser';
import { compVec } from './aligner';

/**
 * Port of R's estimate_ploidy():
 * Estimates copy number (2..6) from isolated secondary peak ratios.
 */
export function estimatePloidyForRead(
  rd: AlignedRead,
  t5 = 40,
  t3 = 30,
  mmin = 0.15
): number | null {
  if (!rd.ok) return null;
  const trimStart = rd.flipped ? t3 : t5;
  const trimEnd = rd.flipped ? t5 : t3;
  const i1 = Math.max(0, trimStart);
  const i2 = Math.min(rd.p1.length - 1, rd.p1.length - 1 - trimEnd);
  if (i2 - i1 < 30) return null;

  const validIdx: number[] = [];
  for (let i = i1; i <= i2; i++) {
    if (rd.coord[i] !== NO_COORD) validIdx.push(i);
  }
  if (validIdx.length < 30) return null;

  const m = validIdx.length;
  const s1 = new Float32Array(m);
  const mm = new Float32Array(m);

  for (let k = 0; k < m; k++) {
    const idx = validIdx[k];
    const vals = [rd.sig.A[idx], rd.sig.C[idx], rd.sig.G[idx], rd.sig.T[idx]].sort(
      (a, b) => b - a
    );
    s1[k] = vals[0];
    const s2 = Math.max(0, vals[1]);
    mm[k] = s2 / Math.max(vals[0] + s2, 1);
  }

  const medS1 = medianOfArray(s1);
  const isolated: number[] = [];
  for (let k = 0; k < m; k++) {
    const prevMm = k > 0 ? mm[k - 1] : 0;
    const nextMm = k < m - 1 ? mm[k + 1] : 0;
    if (s1[k] >= 0.3 * medS1 && prevMm < 0.12 && nextMm < 0.12 && mm[k] >= mmin) {
      isolated.push(mm[k]);
    }
  }
  if (isolated.length < 4) return null;

  const scores: { n: number; sc: number }[] = [];
  for (let n = 2; n <= 6; n++) {
    const half = Math.floor(n / 2);
    const expected: number[] = [];
    for (let j = 1; j <= half; j++) expected.push(j / n);

    let hits = 0;
    for (const x of isolated) {
      let minDist = Infinity;
      for (const e of expected) {
        const d = Math.abs(x - e);
        if (d < minDist) minDist = d;
      }
      if (minDist <= 0.07) hits++;
    }
    scores.push({ n, sc: hits / isolated.length });
  }

  const maxSc = Math.max(...scores.map((s) => s.sc));
  const best = scores.find((s) => s.sc >= maxSc - 0.15);
  return best ? best.n : null;
}

/**
 * Port of R's clean_runs():
 * Finds the start and end indices of sustained clean runs (windows of W calls with <= maxn noisy calls)
 */
function cleanRuns(nz: Uint8Array, W = 10, maxn = 1, minrun = 6): [number, number] | null {
  const n = nz.length;
  if (n < W) return null;
  const winCount = n - W + 1;
  const badWin = new Uint8Array(winCount);

  let sum = 0;
  for (let i = 0; i < W; i++) sum += nz[i];
  badWin[0] = sum > maxn ? 1 : 0;

  for (let i = 1; i < winCount; i++) {
    sum += nz[i + W - 1] - nz[i - 1];
    badWin[i] = sum > maxn ? 1 : 0;
  }

  const coveredByBad = new Uint8Array(n);
  for (let i = 0; i < winCount; i++) {
    if (badWin[i]) {
      for (let k = i; k < i + W; k++) coveredByBad[k] = 1;
    }
  }

  let firstStart = -1;
  let lastEnd = -1;
  let runLen = 0;
  let runStart = 0;

  for (let i = 0; i <= n; i++) {
    if (i < n && coveredByBad[i] === 0) {
      if (runLen === 0) runStart = i;
      runLen++;
    } else {
      if (runLen >= minrun) {
        if (firstStart === -1) firstStart = runStart;
        lastEnd = i - 1;
      }
      runLen = 0;
    }
  }

  return firstStart !== -1 ? [firstStart, lastEnd] : null;
}

/**
 * Port of R's detect_indels():
 * Detects heterozygous / partial indels by testing whether the secondary signal at each position
 * matches the REF base k positions away (shifted copy) across a sliding window of Wc = 24 bp.
 */
/**
 * Put partial-indel events of different samples on the same footing.
 *
 * A mixed (heterozygous / polyploid) indel is seen from two sides: a read whose called bases follow the
 * normal allele has a plain in-frame alignment and the event is a deletion (k > 0) of the minor allele;
 * a read whose called bases follow the DELETED allele is aligned with an explicit gap and the signal
 * detector then sees the normal allele as the minor one (k < 0, breakpoint displaced downstream).
 * Both describe the same locus, so the second kind is rewritten as "deletion at the gap, with the
 * deleted-allele fraction = 1 - minor fraction". Echo events (same |k| further down the same read,
 * inside the already frame-shifted stretch) are dropped.
 */
function normalizeEvents(
  events: IndelEvent[],
  samples: SampleMeta[],
  gapsOf: (r: number) => { start: number; len: number }[],
  insOf: (r: number) => { anchor: number; len: number }[],
  flipped: boolean[]
): IndelEvent[] {
  const out: IndelEvent[] = [];
  const bySample = new Map<string, IndelEvent[]>();
  for (const ev of events) {
    const r = samples.findIndex((s) => s.id === ev.sampleId);
    let e = ev;
    if (r !== -1 && ev.k < 0) {
      const g = gapsOf(r).find((x) => x.len === -ev.k && Math.abs(x.start - ev.bp) <= 30);
      if (g) e = { ...ev, bp: g.start, k: -ev.k, frac: 1 - ev.frac };
    } else if (r !== -1 && ev.k > 0) {
      // mirror case: the read's called bases CONTAIN an insertion (major path); the signal detector then
      // sees the no-insertion allele as a "deletion" of the inserted bases. Report it as the insertion.
      const g = insOf(r).find((x) => x.len === ev.k && Math.abs(x.anchor - ev.bp) <= 30);
      if (g) e = { ...ev, bp: g.anchor, k: -ev.k, frac: 1 - ev.frac };
    }
    const list = bySample.get(ev.sampleId) ?? [];
    list.push(e);
    bySample.set(ev.sampleId, list);
  }
  for (const [sid, list] of bySample) {
    const r = samples.findIndex((s) => s.id === sid);
    const fl = r !== -1 && flipped[r];
    // earliest in read direction first
    list.sort((a, b) => (fl ? b.bp - a.bp : a.bp - b.bp));
    const kept: IndelEvent[] = [];
    for (const e of list) {
      const echo = kept.some((q) => Math.abs(q.k) === Math.abs(e.k) && Math.abs(q.bp - e.bp) <= 100);
      if (!echo) kept.push(e);
    }
    out.push(...kept);
  }
  return out;
}

function detectPartialIndels(
  samples: SampleMeta[],
  sigA: Float32Array[],
  sigC: Float32Array[],
  sigG: Float32Array[],
  sigT: Float32Array[],
  major: (BaseChar | null)[],
  flipped: boolean[],
  cmin: number,
  L: number,
  K = 10,
  thr = 0.12,
  Wc = 24
): IndelEvent[] {
  const nr = samples.length;
  if (L < 2 * Wc) return [];

  const ks: number[] = [];
  for (let k = -K; k <= K; k++) {
    if (k !== 0) ks.push(k);
  }
  const numK = ks.length;
  const events: IndelEvent[] = [];

  for (let r = 0; r < nr; r++) {
    const isFlip = flipped[r];
    // Transform into READ direction (if reverse-complemented, mirror coordinates & complement bases)
    const sg = new Array<Float32Array>(L);
    const mj = new Array<number>(L); // 0=A, 1=C, 2=G, 3=T, -1=null

    const revMajor = isFlip ? compVec([...major].reverse()) : major;

    for (let j = 0; j < L; j++) {
      const srcJ = isFlip ? L - 1 - j : j;
      if (isFlip) {
        // Mirror and complement channels: A<->T, C<->G
        sg[j] = new Float32Array([
          sigT[r][srcJ],
          sigG[r][srcJ],
          sigC[r][srcJ],
          sigA[r][srcJ],
        ]);
      } else {
        sg[j] = new Float32Array([
          sigA[r][srcJ],
          sigC[r][srcJ],
          sigG[r][srcJ],
          sigT[r][srcJ],
        ]);
      }
      const b = revMajor[j];
      mj[j] = b === 'A' ? 0 : b === 'C' ? 1 : b === 'G' ? 2 : b === 'T' ? 3 : -1;
    }

    const has = new Uint8Array(L);
    const frac = new Array<Float32Array>(L);
    let hasCount = 0;
    for (let j = 0; j < L; j++) {
      const tot = sg[j][0] + sg[j][1] + sg[j][2] + sg[j][3];
      if (tot > 0) {
        has[j] = 1;
        hasCount++;
        frac[j] = new Float32Array([
          sg[j][0] / tot,
          sg[j][1] / tot,
          sg[j][2] / tot,
          sg[j][3] / tot,
        ]);
      } else {
        frac[j] = new Float32Array(4);
      }
    }
    if (hasCount < 2 * Wc) continue;

    // E[j][ik] = fraction of shifted base in secondary signal
    const E = Array.from({ length: L }, () => new Float32Array(numK).fill(NaN));
    const infm = Array.from({ length: L }, () => new Uint8Array(numK));
    const evm = Array.from({ length: L }, () => new Uint8Array(numK));

    for (let ik = 0; ik < numK; ik++) {
      const k = ks[ik];
      for (let j = 0; j < L; j++) {
        const src = j + k;
        if (src >= 0 && src < L && has[j] && mj[j] !== -1 && mj[src] !== -1 && mj[src] !== mj[j]) {
          const val = frac[j][mj[src]];
          E[j][ik] = val;
          infm[j][ik] = 1;
          if (val >= thr) evm[j][ik] = 1;
        }
      }
    }

    const winN = L - Wc + 1;
    const posHits: { w: number; ik: number }[] = [];

    for (let w = 0; w < winN; w++) {
      let bestIk = 0;
      let bestPf = -1;
      let secondPf = -1;
      let bestNe = 0;

      for (let ik = 0; ik < numK; ik++) {
        let nI = 0;
        let nE = 0;
        for (let j = w; j < w + Wc; j++) {
          nI += infm[j][ik];
          nE += evm[j][ik];
        }
        const pf = nI >= 8 ? nE / nI : 0;
        if (pf > bestPf) {
          secondPf = bestPf;
          bestPf = pf;
          bestIk = ik;
          bestNe = nE;
        } else if (pf > secondPf) {
          secondPf = pf;
        }
      }

      if (bestPf >= 0.8 && bestPf - secondPf >= 0.3 && bestNe >= 7) {
        posHits.push({ w, ik: bestIk });
      }
    }

    if (posHits.length === 0) continue;

    // Group contiguous hit windows with same shift k
    const groups: { w: number; ik: number }[][] = [[posHits[0]]];
    for (let i = 1; i < posHits.length; i++) {
      const prev = posHits[i - 1];
      const cur = posHits[i];
      if (cur.w - prev.w > Wc || cur.ik !== prev.ik) {
        groups.push([cur]);
      } else {
        groups[groups.length - 1].push(cur);
      }
    }

    const firstHas = has.findIndex((v) => v === 1);
    let lastHas = L - 1;
    while (lastHas >= 0 && has[lastHas] === 0) lastHas--;

    for (const grp of groups) {
      const ik = grp[0].ik;
      const k = ks[ik];
      const colStart = grp[0].w;
      const colEnd = Math.min(L - 1, grp[grp.length - 1].w + Wc - 1);

      const evCols: number[] = [];
      const evVals: number[] = [];
      for (let j = colStart; j <= colEnd; j++) {
        if (evm[j][ik]) {
          evCols.push(j);
          evVals.push(E[j][ik]);
        }
      }
      if (evCols.length < 6) continue;

      const fr = medianOfArray(evVals);
      if (fr < 0.15 || (Math.abs(k) === 1 && fr < 0.2)) continue;

      const first = evCols[0];
      let befMax = -1;
      for (let j = 0; j < first; j++) {
        if (infm[j][ik] && !evm[j][ik]) befMax = j;
      }

      const st = Math.max(befMax !== -1 ? befMax + 1 : 0, first - 15, firstHas);
      const la = lastHas;

      // Convert back from read direction to global alignment column indices (0-based)
      const loIdx = isFlip ? L - 1 - la : st;
      const hiIdx = isFlip ? L - 1 - st : la;
      const bpIdx = isFlip ? L - 1 - st : st;

      events.push({
        sampleId: samples[r].id,
        sampleName: samples[r].name,
        bp: cmin + bpIdx,
        lo: cmin + loIdx,
        hi: cmin + hiIdx,
        k,
        frac: fr,
      });
    }
  }

  return events;
}

/**
 * Complete 5-stage Sanger variant detection pipeline matching R's call_variants():
 * 1. Trim unstable ends (trim5, trim3) & low signal (< minFrac * s1med)
 * 2. Unstable read starts/ends mask (80% agreement window + clean run start)
 * 3. Partial indel detection (detectPartialIndels) & downstream frameshift masking
 * 4. Noisy tail mask (broad overlapping peaks at read end)
 * 5. Allele ratio calculation & SNP / DEL / INS / MIX classification
 */
export function callVariants(
  bundle: AlignmentBundle,
  samples: SampleMeta[],
  settings: AnalysisSettings
): VariantResult {
  const activeSamples = samples.filter(
    (s) => s.use && bundle.reads[s.id] && bundle.reads[s.id].ok
  );

  if (activeSamples.length === 0) {
    return {
      cmin: 1,
      cmax: 1,
      L: 1,
      chrom: bundle.chrom,
      hasRef: bundle.hasRef,
      cons: [],
      sites: [],
      events: [],
      baseMatrix: {},
      ratioMatrix: {},
      minorMatrix: {},
      insMatrix: {},
    };
  }

  const nr = activeSamples.length;
  const flipped = activeSamples.map((s) => bundle.reads[s.id].flipped);

  // 1. Compute trimmed ranges in read direction
  const validRanges = activeSamples.map((s) => {
    const rd = bundle.reads[s.id];
    const t5 = rd.flipped ? settings.trim3 : settings.trim5;
    const t3 = rd.flipped ? settings.trim5 : settings.trim3;
    let i1 = Math.max(0, t5);
    let i2 = Math.min(rd.p1.length - 1, rd.p1.length - 1 - t3);

    // Bases outside the real local alignment only carry extrapolated coordinates: no alignment evidence.
    i1 = Math.max(i1, rd.alnStart ?? 0);
    i2 = Math.min(i2, rd.alnEnd ?? rd.p1.length - 1);
    return { i1, i2 };
  });

  let cmin = Infinity;
  let cmax = -Infinity;
  activeSamples.forEach((s, r) => {
    const rd = bundle.reads[s.id];
    const { i1, i2 } = validRanges[r];
    for (let i = i1; i <= i2; i++) {
      const c = rd.coord[i];
      if (c !== NO_COORD) {
        if (c < cmin) cmin = c;
        if (c > cmax) cmax = c;
      }
    }
  });

  if (!Number.isFinite(cmin) || !Number.isFinite(cmax) || cmax < cmin) {
    cmin = 1;
    cmax = 1;
  }

  const L = cmax - cmin + 1;

  // Matrices [r][j] where r = sample index, j = coord - cmin
  const B: string[][] = Array.from({ length: nr }, () => new Array<string>(L).fill(''));
  const INS: Uint8Array[] = Array.from({ length: nr }, () => new Uint8Array(L));
  const sigA: Float32Array[] = Array.from({ length: nr }, () => new Float32Array(L));
  const sigC: Float32Array[] = Array.from({ length: nr }, () => new Float32Array(L));
  const sigG: Float32Array[] = Array.from({ length: nr }, () => new Float32Array(L));
  const sigT: Float32Array[] = Array.from({ length: nr }, () => new Float32Array(L));

  activeSamples.forEach((s, r) => {
    const rd = bundle.reads[s.id];
    const { i1, i2 } = validRanges[r];
    if (i2 < i1) return;

    const minIntensity = settings.minFrac * rd.s1med;
    const hasCol = new Uint8Array(L);
    let minCol = L;
    let maxCol = -1;
    let lastValidCol = -1;

    for (let i = i1; i <= i2; i++) {
      const c = rd.coord[i];
      if (c === NO_COORD) {
        // Insertion relative to reference/consensus -> mark right after lastValidCol
        // Low-Phred inserted bases (typically homopolymer slippage at noisy ends) are ignored.
        // An insertion that extends a homopolymer run (>=3 identical bases) is the classic Sanger
        // length-calling error, so it must be backed by a higher Phred.
        const prevB = i > 0 ? rd.p1[i - 1] : '';
        const nextB = i + 1 < rd.p1.length ? rd.p1[i + 1] : '';
        const nextB2 = i + 2 < rd.p1.length ? rd.p1[i + 2] : '';
        const prevB2 = i > 1 ? rd.p1[i - 2] : '';
        const b = rd.p1[i];
        const homopolymer =
          (b === prevB && b === prevB2) || (b === nextB && b === nextB2) || (b === prevB && b === nextB);
        const needQ = Math.max(settings.minInsQual ?? 20, homopolymer ? 30 : 0);
        const insQ = rd.qual ? rd.qual[i] : Infinity;
        if (lastValidCol >= 0 && lastValidCol < L && insQ >= needQ) {
          INS[r][lastValidCol] = 1;
        }
        continue;
      }
      if (c < cmin || c > cmax) continue;

      const col = c - cmin;
      hasCol[col] = 1;
      if (col < minCol) minCol = col;
      if (col > maxCol) maxCol = col;
      lastValidCol = col;

      if (rd.s1[i] >= minIntensity) {
        B[r][col] = rd.p1[i];
        sigA[r][col] = rd.sig.A[i];
        sigC[r][col] = rd.sig.C[i];
        sigG[r][col] = rd.sig.G[i];
        sigT[r][col] = rd.sig.T[i];
      }
    }

    // Internal deletions ('-') within spanned read region
    if (maxCol >= minCol) {
      for (let col = minCol; col <= maxCol; col++) {
        if (!hasCol[col]) {
          B[r][col] = '-';
        }
      }
    }
  });

  const applyMask = (keep: Uint8Array[]) => {
    for (let r = 0; r < nr; r++) {
      for (let j = 0; j < L; j++) {
        if (!keep[r][j]) {
          B[r][j] = '';
          INS[r][j] = 0;
          sigA[r][j] = 0;
          sigC[r][j] = 0;
          sigG[r][j] = 0;
          sigT[r][j] = 0;
        }
      }
    }
  };

  // Helper: summarize consensus / major base per column
  const summarizeCols = (): {
    cnt: Record<string, Int32Array>;
    cov: Int32Array;
    major: (BaseChar | null)[];
  } => {
    const alle = ['A', 'C', 'G', 'T', '-'];
    const cnt: Record<string, Int32Array> = {
      A: new Int32Array(L),
      C: new Int32Array(L),
      G: new Int32Array(L),
      T: new Int32Array(L),
      '-': new Int32Array(L),
    };
    const cov = new Int32Array(L);
    const major = new Array<BaseChar | null>(L).fill(null);

    const tieRow = bundle.refId
      ? Math.max(0, activeSamples.findIndex((s) => s.id === bundle.refId))
      : 0;

    for (let j = 0; j < L; j++) {
      let cSum = 0;
      for (let r = 0; r < nr; r++) {
        const b = B[r][j];
        if (b && cnt[b]) {
          cnt[b][j]++;
          cSum++;
        }
      }
      cov[j] = cSum;

      if (cSum > 0) {
        let bestB: BaseChar = 'A';
        let bestScore = -1;
        for (const a of alle) {
          const tieBonus = B[tieRow]?.[j] === a ? 0.1 : 0;
          const sc = cnt[a][j] + tieBonus;
          if (sc > bestScore) {
            bestScore = sc;
            bestB = a as BaseChar;
          }
        }
        major[j] = bestB;
      }

      // Only a user-supplied reference overrides the vote. In anchor-free mode the "consensus"
      // must be the per-column majority, not the first-come anchor/extension bases.
      if (bundle.hasRef && bundle.refSeq) {
        const p = cmin + j - bundle.refStart;
        if (p >= 0 && p < bundle.refSeq.length) {
          const rb = bundle.refSeq[p];
          if (rb === 'A' || rb === 'C' || rb === 'G' || rb === 'T') {
            major[j] = rb;
          }
        }
      }
    }

    return { cnt, cov, major };
  };

  let sm = summarizeCols();

  // Stage 1: Unstable read starts/ends mask (matching R's unstable_mask)
  const keepUnstable = Array.from({ length: nr }, () => new Uint8Array(L).fill(1));
  const W_UNST = 10;
  for (let r = 0; r < nr; r++) {
    const cols: number[] = [];
    for (let j = 0; j < L; j++) {
      if (B[r][j] !== '' && sm.major[j] !== null) cols.push(j);
    }
    if (cols.length < W_UNST + 2) continue;

    let firstGood = -1;
    let lastGood = -1;
    for (let w = 0; w <= cols.length - W_UNST; w++) {
      let agree = 0;
      for (let k = 0; k < W_UNST; k++) {
        const j = cols[w + k];
        if (B[r][j] === sm.major[j]) agree++;
      }
      if (agree / W_UNST >= 0.8) {
        if (firstGood === -1) firstGood = cols[w];
        lastGood = cols[w + W_UNST - 1];
      }
    }

    if (firstGood === -1) {
      keepUnstable[r].fill(0);
      continue;
    }

    // Check noisy read START in read direction
    const cr = flipped[r] ? [...cols].reverse() : cols;
    const nz = new Uint8Array(cr.length);
    for (let k = 0; k < cr.length; k++) {
      const j = cr[k];
      const vals = [sigA[r][j], sigC[r][j], sigG[r][j], sigT[r][j]].sort((a, b) => b - a);
      nz[k] = vals[1] / Math.max(vals[0], 1) >= 0.2 ? 1 : 0;
    }
    const sp = cleanRuns(nz);
    if (!sp) {
      keepUnstable[r].fill(0);
      continue;
    }
    const sc = cr[sp[0]];
    if (flipped[r]) lastGood = Math.min(lastGood, sc);
    else firstGood = Math.max(firstGood, sc);

    for (let j = 0; j < L; j++) {
      keepUnstable[r][j] = j >= firstGood && j <= lastGood ? 1 : 0;
    }
  }
  applyMask(keepUnstable);
  sm = summarizeCols();

  // Stage 2 & 3: Detect partial indels & mask frameshift-scrambled stretches
  let events: IndelEvent[] = [];
  if (settings.detectIndel) {
    events = detectPartialIndels(
      activeSamples,
      sigA,
      sigC,
      sigG,
      sigT,
      sm.major,
      flipped,
      cmin,
      L
    );
    events = normalizeEvents(
      events,
      activeSamples,
      (r) => {
        const rd = bundle.reads[activeSamples[r].id];
        const gaps: { start: number; len: number }[] = [];
        if (!rd || !rd.ok) return gaps;
        let prev = NaN;
        for (let i = rd.alnStart; i <= rd.alnEnd; i++) {
          const c = rd.coord[i];
          if (c === NO_COORD) continue;
          if (Number.isFinite(prev) && c - prev > 2) gaps.push({ start: prev + 1, len: c - prev - 1 });
          prev = c;
        }
        return gaps;
      },
      (r) => {
        const rd = bundle.reads[activeSamples[r].id];
        const ins: { anchor: number; len: number }[] = [];
        if (!rd || !rd.ok) return ins;
        let anchor = NaN;
        let run = 0;
        for (let i = rd.alnStart; i <= rd.alnEnd; i++) {
          const c = rd.coord[i];
          if (c === NO_COORD) {
            run++;
          } else {
            if (run > 0 && Number.isFinite(anchor)) ins.push({ anchor, len: run });
            run = 0;
            anchor = c;
          }
        }
        return ins;
      },
      flipped
    );
    if (events.length > 0) {
      const keepFs = Array.from({ length: nr }, () => new Uint8Array(L).fill(1));
      for (const ev of events) {
        const r = activeSamples.findIndex((s) => s.id === ev.sampleId);
        if (r === -1) continue;
        const jStart = Math.max(0, ev.lo - cmin);
        const jEnd = Math.min(L - 1, ev.hi - cmin);
        for (let j = jStart; j <= jEnd; j++) {
          keepFs[r][j] = 0;
        }
      }
      applyMask(keepFs);
    }
  }

  // Stage 4: Poor read TAIL mask (noisy_tail_mask: broad overlapping peaks at read end)
  const keepTail = Array.from({ length: nr }, () => new Uint8Array(L).fill(1));
  for (let r = 0; r < nr; r++) {
    const cols: number[] = [];
    for (let j = 0; j < L; j++) {
      if (B[r][j] !== '') cols.push(j);
    }
    if (cols.length < 12) continue;
    const cr = flipped[r] ? [...cols].reverse() : cols;
    const nz = new Uint8Array(cr.length);
    for (let k = 0; k < cr.length; k++) {
      const j = cr[k];
      const vals = [sigA[r][j], sigC[r][j], sigG[r][j], sigT[r][j]].sort((a, b) => b - a);
      nz[k] = vals[1] / Math.max(vals[0], 1) >= 0.2 ? 1 : 0;
    }
    const sp = cleanRuns(nz);
    if (!sp) {
      keepTail[r].fill(0);
      continue;
    }
    const ec = cr[sp[1]];
    for (let j = 0; j < L; j++) {
      keepTail[r][j] = flipped[r] ? (j >= ec ? 1 : 0) : j <= ec ? 1 : 0;
    }
  }
  applyMask(keepTail);
  sm = summarizeCols();

  // Stage 5: Compute Allele Ratio (%) = ALT / (REF + ALT) * 100
  const explicitCtl = activeSamples.map((s) => s.ctl);
  const hasCtl = explicitCtl.some(Boolean);
  const ctlMask = hasCtl ? explicitCtl : activeSamples.map(() => true);

  const M: Float32Array[] = Array.from({ length: nr }, () => new Float32Array(L).fill(NaN));
  const MN: string[][] = Array.from({ length: nr }, () => new Array<string>(L).fill(''));
  const altPerCol = new Array<'A' | 'C' | 'G' | 'T'>(L).fill('A');

  for (let j = 0; j < L; j++) {
    const maj = sm.major[j];
    const refB: 'A' | 'C' | 'G' | 'T' =
      maj === 'A' || maj === 'C' || maj === 'G' || maj === 'T' ? maj : 'A';

    // Sum signals across control samples to identify strongest non-REF channel (ALT)
    const ctlSums = { A: 0, C: 0, G: 0, T: 0 };
    for (let r = 0; r < nr; r++) {
      if (ctlMask[r]) {
        ctlSums.A += sigA[r][j];
        ctlSums.C += sigC[r][j];
        ctlSums.G += sigG[r][j];
        ctlSums.T += sigT[r][j];
      }
    }

    let altB: 'A' | 'C' | 'G' | 'T' = 'A';
    let bestAltSum = -1;
    for (const b of BASES) {
      if (b !== refB && ctlSums[b] > bestAltSum) {
        bestAltSum = ctlSums[b];
        altB = b;
      }
    }
    altPerCol[j] = altB;

    const getCh = (r: number, b: 'A' | 'C' | 'G' | 'T') =>
      b === 'A' ? sigA[r][j] : b === 'C' ? sigC[r][j] : b === 'G' ? sigG[r][j] : sigT[r][j];

    for (let r = 0; r < nr; r++) {
      if (B[r][j] === '') continue;
      const sRef = getCh(r, refB);
      const sAlt = getCh(r, altB);
      if (sRef + sAlt > 0) {
        M[r][j] = (sAlt / (sRef + sAlt)) * 100;
        MN[r][j] = altB;
      }
    }
  }

  // Cutoff per sample: half of smallest expected allele ratio 1/ploidy (min 10%), or custom %
  const cutPerSample = activeSamples.map((s) =>
    settings.mafMode === 'auto'
      ? Math.max(10, 50 / Math.max(1, s.ploidy || 2))
      : settings.mafCut * 100
  );

  // Build Variant Sites table matching R's site classification & consecutive DEL merging
  const rawSites: VariantSite[] = [];
  const alle = ['A', 'C', 'G', 'T', '-'];

  for (let j = 0; j < L; j++) {
    const cov = sm.cov[j];
    const maj = sm.major[j];
    const matchCount = maj && sm.cnt[maj] ? sm.cnt[maj][j] : 0;
    const nDiff = cov - matchCount;

    let nMulti = 0;
    let maxMaf = -Infinity;
    for (let r = 0; r < nr; r++) {
      const val = M[r][j];
      if (Number.isFinite(val)) {
        if (val > maxMaf) maxMaf = val;
        if (val >= cutPerSample[r] && val <= 100 - cutPerSample[r]) {
          nMulti++;
        }
      }
    }

    let anyIns = false;
    for (let r = 0; r < nr; r++) {
      if (INS[r][j]) anyIns = true;
    }

    const isDiff = nDiff >= 1 && cov >= 2;
    const isMulti = settings.detectMixed && nMulti >= 1;
    const isIns = anyIns;

    if (!isDiff && !isMulti && !isIns) continue;

    // Variant TYPES present at this site (SNP / DEL / INS). MIX = more than one TYPE
    // (SNP+DEL, SNP+INS, INS+DEL). Several different substituted bases are still just SNP.
    const types = new Set<VariantType>();
    const nonRefAlleles: string[] = [];
    const callSummaryParts: string[] = [];

    for (const a of alle) {
      const c = sm.cnt[a][j];
      if (c > 0) {
        callSummaryParts.push(`${a}:${c}`);
        if (a !== maj) {
          nonRefAlleles.push(a);
          types.add(a === '-' ? 'DEL' : 'SNP');
        }
      }
    }
    if (nMulti > 0) types.add('SNP'); // secondary peak = base substitution signal
    if (anyIns) types.add('INS');

    let siteType: VariantType = 'SNP';
    if (types.size >= 2) siteType = 'MIX';
    else if (types.has('DEL')) siteType = 'DEL';
    else if (types.has('INS')) siteType = 'INS';

    let altStr = nonRefAlleles.length > 0 ? nonRefAlleles.join('/') : '.';
    if (altStr === '.' && nMulti > 0) {
      altStr = altPerCol[j];
    }

    const ratiosMap: Record<string, number> = {};
    const minorMap: Record<string, string> = {};
    const gtMap: Record<string, string> = {};

    activeSamples.forEach((s, r) => {
      ratiosMap[s.id] = M[r][j];
      minorMap[s.id] = MN[r][j];
      gtMap[s.id] = B[r][j];
    });

    rawSites.push({
      pos: cmin + j,
      ref: maj || '.',
      alt: altStr,
      type: siteType,
      readsCount: cov,
      differCount: nDiff,
      multiCount: nMulti,
      maxRatio: Number.isFinite(maxMaf) ? Math.round(maxMaf * 10) / 10 : 0,
      callsSummary: callSummaryParts.join(' '),
      ratios: ratiosMap,
      minorAlleles: minorMap,
      genotypes: gtMap,
    });
  }

  // Merge consecutive '-' DEL sites into "del Nbp" (matching R's consecutive DEL grouping)
  const mergedSites: VariantSite[] = [];
  let i = 0;
  while (i < rawSites.length) {
    const cur = rawSites[i];
    if (cur.alt === '-' && cur.type === 'DEL') {
      let runLen = 1;
      while (
        i + runLen < rawSites.length &&
        rawSites[i + runLen].alt === '-' &&
        rawSites[i + runLen].type === 'DEL' &&
        rawSites[i + runLen].pos === cur.pos + runLen
      ) {
        runLen++;
      }
      mergedSites.push({
        ...cur,
        alt: `del ${runLen}bp`,
      });
      i += runLen;
    } else {
      mergedSites.push(cur);
      i++;
    }
  }

  // Append putative partial indel events. Events from different samples belong to the same
  // locus when they have the same |shift| and breakpoints within 12 bp (chain-linked); the sign can
  // legitimately differ between samples (it depends on which allele is the major one).
  if (events.length > 0) {
    const sorted = [...events].sort((x, y) => Math.abs(x.k) - Math.abs(y.k) || x.bp - y.bp);
    const evGroups: IndelEvent[][] = [];
    for (const ev of sorted) {
      const last = evGroups[evGroups.length - 1];
      const lastEv = last ? last[last.length - 1] : null;
      if (lastEv && Math.abs(lastEv.k) === Math.abs(ev.k) && ev.bp - lastEv.bp <= 12) last.push(ev);
      else evGroups.push([ev]);
    }

    for (const grp of evGroups) {
      const bp = Math.min(...grp.map((e) => e.bp));
      const size = Math.abs(grp[0].k);
      const nDel = grp.filter((e) => e.k > 0).length;
      const evType: VariantType = nDel * 2 >= grp.length ? 'DEL' : 'INS';
      const evAlt = `${evType === 'DEL' ? 'del' : 'ins'} ${size}bp?`;
      const medFrac = Math.max(...grp.map((e) => e.frac)); // MAXAF semantics: strongest sample
      const summary = grp.map((e) => `${e.sampleName}:~${Math.round(e.frac * 100)}%`).join(' ');

      // Merge into a site already reported at (or next to) this breakpoint instead of listing twice
      const existing = mergedSites.find((x) => Math.abs(x.pos - bp) <= 1);
      if (existing) {
        existing.type = existing.type === evType ? evType : 'MIX';
        if (!existing.alt.includes(evAlt.replace('?', ''))) existing.alt = `${existing.alt}/${evAlt}`;
        existing.readsCount = Math.max(existing.readsCount, grp.length);
        existing.differCount = Math.max(existing.differCount, grp.length);
        existing.callsSummary = `${existing.callsSummary} ${summary}`.trim();
        existing.maxRatio = Math.max(existing.maxRatio, Math.round(medFrac * 1000) / 10);
        continue;
      }

      const maj = sm.major[bp - cmin];
      mergedSites.push({
        pos: bp,
        ref: maj || '.',
        alt: evAlt,
        type: evType,
        readsCount: grp.length,
        differCount: grp.length,
        multiCount: 0,
        maxRatio: Math.round(medFrac * 1000) / 10,
        callsSummary: summary,
        ratios: {},
        minorAlleles: {},
        genotypes: {},
      });
    }
    mergedSites.sort((a, b) => a.pos - b.pos);
  }

  const baseMatrix: Record<string, string[]> = {};
  const ratioMatrix: Record<string, Float32Array> = {};
  const minorMatrix: Record<string, string[]> = {};
  const insMatrix: Record<string, Uint8Array> = {};

  activeSamples.forEach((s, r) => {
    baseMatrix[s.id] = B[r];
    ratioMatrix[s.id] = M[r];
    minorMatrix[s.id] = MN[r];
    insMatrix[s.id] = INS[r];
  });

  return {
    cmin,
    cmax,
    L,
    chrom: bundle.chrom,
    hasRef: bundle.hasRef,
    cons: sm.major,
    sites: mergedSites,
    events,
    baseMatrix,
    ratioMatrix,
    minorMatrix,
    insMatrix,
  };
}
