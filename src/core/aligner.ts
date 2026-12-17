import { Ab1Core, AlignedRead, AlignmentBundle, BaseChar, NO_COORD } from '../types/sanger';

const COMP_MAP: Record<string, BaseChar> = {
  A: 'T',
  T: 'A',
  C: 'G',
  G: 'C',
  N: 'N',
  '-': '-',
};

export function revCompSeq(seq: BaseChar[]): BaseChar[] {
  const n = seq.length;
  const out = new Array<BaseChar>(n);
  for (let i = 0; i < n; i++) {
    out[i] = COMP_MAP[seq[n - 1 - i]] || 'N';
  }
  return out;
}

export function compVec(seq: (BaseChar | null)[]): (BaseChar | null)[] {
  return seq.map((b) => (b ? COMP_MAP[b] || 'N' : null));
}

function reverseFloat32(arr: Float32Array): Float32Array {
  const n = arr.length;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = arr[n - 1 - i];
  return out;
}

export function orientCore(core: Ab1Core, flip: boolean): Ab1Core {
  if (!flip) {
    return { ...core };
  }
  const n = core.p1.length;
  const nt = core.trace.A.length;

  const peakPos = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    peakPos[i] = nt - 1 - core.peakPos[n - 1 - i];
  }

  return {
    ...core,
    p1: revCompSeq(core.p1),
    p2: revCompSeq(core.p2),
    peakPos,
    trace: {
      A: reverseFloat32(core.trace.T),
      C: reverseFloat32(core.trace.G),
      G: reverseFloat32(core.trace.C),
      T: reverseFloat32(core.trace.A),
    },
    sig: {
      A: reverseFloat32(core.sig.T),
      C: reverseFloat32(core.sig.G),
      G: reverseFloat32(core.sig.C),
      T: reverseFloat32(core.sig.A),
    },
    s1: reverseFloat32(core.s1),
    qual: core.qual ? core.qual.slice().reverse() : undefined,
  };
}

export function selectAutoRef(cores: Record<string, Ab1Core>): string {
  let bestId = Object.keys(cores)[0];
  let bestScore = -1;
  for (const [id, c] of Object.entries(cores)) {
    let validBases = 0;
    for (let i = 0; i < c.p1.length; i++) {
      if (c.p1[i] !== 'N' && c.p1[i] !== '-') validBases++;
    }
    const score = validBases * Math.max(1, c.s1med);
    if (score > bestScore) {
      bestScore = score;
      bestId = id;
    }
  }
  return bestId;
}

/** Subjects longer than this are first narrowed to a k-mer-seeded window before Smith-Waterman. */
const WINDOW_MIN_SUBJECT = 4000;

function locateWindow(query: BaseChar[], subject: BaseChar[]): { start: number; end: number } {
  const k = 11;
  if (subject.length <= WINDOW_MIN_SUBJECT || query.length < k) {
    return { start: 0, end: subject.length };
  }
  const kmerMap = new Map<string, number[]>();
  const qStr = query.join('');
  for (let i = 0; i <= qStr.length - k; i += 3) {
    const sub = qStr.slice(i, i + k);
    if (sub.includes('N')) continue;
    const list = kmerMap.get(sub);
    if (list) list.push(i);
    else kmerMap.set(sub, [i]);
  }

  const binSize = 2000;
  const numBins = Math.ceil(subject.length / binSize);
  const bins = new Int32Array(numBins);
  const sStr = subject.join('');

  for (let j = 0; j <= sStr.length - k; j++) {
    const sub = sStr.slice(j, j + k);
    if (kmerMap.has(sub)) {
      bins[Math.floor(j / binSize)]++;
    }
  }

  let bestBin = 0;
  for (let b = 1; b < numBins; b++) {
    if (bins[b] > bins[bestBin]) bestBin = b;
  }

  const winStart = Math.max(0, bestBin * binSize - query.length - 500);
  const winEnd = Math.min(subject.length, (bestBin + 1) * binSize + query.length + 500);
  return { start: winStart, end: winEnd };
}

interface LocalAlignHit {
  score: number;
  ident: number;
  ncol: number;
  /** first / last query index that is part of the real local alignment (outside = extrapolated) */
  alnStart: number;
  alnEnd: number;
  /** queryIndex -> subjectIndex (0-based in the full subject; NO_COORD if the base is an insertion) */
  map: Int32Array;
}

/**
 * Local alignment with affine gaps (Gotoh). Scores use rolling rows (O(n) memory); only a 1-byte
 * traceback cell per (i,j) is stored. Traceback tracks the H/E/F state so multi-base gaps stay
 * contiguous (the previous version re-read the H direction after every gap step).
 *
 * trace byte: bits0-1 = H source (0 stop, 1 diag, 2 F/insertion-in-query, 3 E/deletion-in-query)
 *             bit2 = E extended from E (else opened from H); bit3 = F extended from F.
 */
function smithWatermanLocal(query: BaseChar[], subject: BaseChar[], subOffset: number): LocalAlignHit {
  const m = query.length;
  const n = subject.length;
  const MATCH = 2;
  const MISMATCH = -3;
  const GAP_OPEN = -8;
  const GAP_EXT = -3;
  const NEG = -1_000_000;

  const width = n + 1;
  const trace = new Uint8Array((m + 1) * width);

  let Hprev = new Int32Array(width);
  let Hcur = new Int32Array(width);
  let Fprev = new Int32Array(width).fill(NEG);
  let Fcur = new Int32Array(width).fill(NEG);

  let maxScore = 0;
  let maxI = 0;
  let maxJ = 0;

  for (let i = 1; i <= m; i++) {
    const qb = query[i - 1];
    const rowOff = i * width;
    Hcur[0] = 0;
    Fcur[0] = NEG;
    let E = NEG;
    for (let j = 1; j <= n; j++) {
      const sb = subject[j - 1];

      // E: gap consuming subject (deletion in query)
      const eOpen = Hcur[j - 1] + GAP_OPEN + GAP_EXT;
      const eExt = E + GAP_EXT;
      let tb = 0;
      if (eExt > eOpen) {
        E = eExt;
        tb |= 4;
      } else {
        E = eOpen;
      }

      // F: gap consuming query (insertion in query)
      const fOpen = Hprev[j] + GAP_OPEN + GAP_EXT;
      const fExt = Fprev[j] + GAP_EXT;
      let F: number;
      if (fExt > fOpen) {
        F = fExt;
        tb |= 8;
      } else {
        F = fOpen;
      }
      Fcur[j] = F;

      const subScore = qb === 'N' || sb === 'N' ? 0 : qb === sb ? MATCH : MISMATCH;
      const diag = Hprev[j - 1] + subScore;

      let best = 0;
      let dir = 0;
      if (diag > best) {
        best = diag;
        dir = 1;
      }
      if (F > best) {
        best = F;
        dir = 2;
      }
      if (E > best) {
        best = E;
        dir = 3;
      }
      Hcur[j] = best;
      trace[rowOff + j] = tb | dir;

      if (best > maxScore) {
        maxScore = best;
        maxI = i;
        maxJ = j;
      }
    }
    const tH = Hprev; Hprev = Hcur; Hcur = tH;
    const tF = Fprev; Fprev = Fcur; Fcur = tF;
  }

  const map = new Int32Array(m).fill(NO_COORD);
  let i = maxI;
  let j = maxJ;
  let matches = 0;
  let alignedCols = 0;
  let alnStart = Infinity;
  let alnEnd = -1;
  let state = 0; // 0 = H, 2 = F (insertion in query), 3 = E (deletion in query)

  while (i > 0 && j > 0) {
    const cell = trace[i * width + j];
    if (state === 0) {
      const dir = cell & 3;
      if (dir === 0) break;
      if (dir === 1) {
        map[i - 1] = subOffset + (j - 1);
        alignedCols++;
        if (i - 1 < alnStart) alnStart = i - 1;
        if (i - 1 > alnEnd) alnEnd = i - 1;
        if (query[i - 1] === subject[j - 1] && query[i - 1] !== 'N') matches++;
        i--;
        j--;
      } else {
        state = dir;
      }
    } else if (state === 2) {
      // query base i-1 is an insertion: stays NO_COORD
      const ext = (cell & 8) !== 0;
      i--;
      if (!ext) state = 0;
    } else {
      const ext = (cell & 4) !== 0;
      j--;
      if (!ext) state = 0;
    }
  }

  // Extrapolate leading/trailing bases outside the local alignment block (collinear overhang).
  const firstIdx = map.findIndex((v) => v !== NO_COORD);
  if (firstIdx > 0) {
    for (let k = firstIdx - 1; k >= 0; k--) map[k] = map[k + 1] - 1;
  }
  for (let k = m - 1; k >= 0; k--) {
    if (map[k] !== NO_COORD) {
      for (let r = k + 1; r < m; r++) map[r] = map[r - 1] + 1;
      break;
    }
  }

  return {
    score: maxScore,
    ident: alignedCols > 0 ? matches / alignedCols : 0,
    ncol: alignedCols,
    alnStart: alnEnd < 0 ? 0 : alnStart,
    alnEnd: alnEnd < 0 ? -1 : alnEnd,
    map,
  };
}

function tryPlaceRead(
  core: Ab1Core,
  subject: BaseChar[],
  coordOffset: number,
  minIdent: number,
  minLen: number
): { oriented: Ab1Core; coord: Int32Array; ident: number; ncol: number; flipped: boolean; alnStart: number; alnEnd: number } | null {
  const fwdCore = orientCore(core, false);
  const revCore = orientCore(core, true);

  const winF = locateWindow(fwdCore.p1, subject);
  const hitF = smithWatermanLocal(
    fwdCore.p1,
    subject.slice(winF.start, winF.end),
    winF.start
  );

  const winR = locateWindow(revCore.p1, subject);
  const hitR = smithWatermanLocal(
    revCore.p1,
    subject.slice(winR.start, winR.end),
    winR.start
  );

  const useRev = hitR.score > hitF.score;
  const bestHit = useRev ? hitR : hitF;
  const bestCore = useRev ? revCore : fwdCore;

  if (bestHit.ncol < minLen || bestHit.ident < minIdent) {
    return null;
  }

  const coord = new Int32Array(bestCore.p1.length);
  for (let i = 0; i < coord.length; i++) {
    // Insertions keep the NO_COORD sentinel, everything else is a 1-based coordinate
    coord[i] = bestHit.map[i] === NO_COORD ? NO_COORD : bestHit.map[i] + 1 + coordOffset;
  }

  return {
    oriented: bestCore,
    coord,
    ident: bestHit.ident,
    ncol: bestHit.ncol,
    flipped: useRev,
    alnStart: bestHit.alnStart,
    alnEnd: bestHit.alnEnd,
  };
}

export function parseFastaReference(fastaText: string): {
  header: string;
  seq: BaseChar[];
  chrom: string | null;
  start: number;
} | null {
  const lines = fastaText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;

  let header = 'Reference';
  const seqParts: string[] = [];
  for (const line of lines) {
    if (line.startsWith('>')) {
      if (seqParts.length > 0) break;
      header = line.slice(1).trim();
    } else {
      seqParts.push(line.toUpperCase().replace(/[^ACGTN]/g, 'N'));
    }
  }

  let seq = seqParts.join('').split('') as BaseChar[];
  if (seq.length === 0) return null;

  let chrom: string | null = null;
  let start = 1;
  let minus = false;

  const regMatch = header.match(/^([^\s:]+):(\d+)-(\d+)(?:\(([+-])\))?/);
  if (regMatch) {
    chrom = regMatch[1];
    const s = parseInt(regMatch[2], 10);
    const e = parseInt(regMatch[3], 10);
    start = Math.min(s, e);
    minus = regMatch[4] === '-' || s > e;
  }

  if (minus) {
    seq = revCompSeq(seq);
  }

  return { header, seq, chrom, start };
}

export function alignAllReads(
  cores: Record<string, Ab1Core>,
  refFasta: { header: string; seq: BaseChar[]; chrom: string | null; start: number } | null,
  onProgress?: (done: number, total: number) => void
): AlignmentBundle {
  const ids = Object.keys(cores);
  const total = ids.length;
  const reads: Record<string, AlignedRead> = {};
  if (total === 0) {
    return {
      reads,
      refId: null,
      hasRef: Boolean(refFasta && refFasta.seq.length > 0),
      chrom: refFasta?.chrom ?? null,
      refSeq: refFasta?.seq ?? [],
      refStart: refFasta?.start ?? 1,
    };
  }
  const failReason = 'No similar region found (different amplicon or low quality)';

  if (refFasta && refFasta.seq.length > 0) {
    ids.forEach((id, idx) => {
      const placed = tryPlaceRead(cores[id], refFasta.seq, refFasta.start - 1, 0.72, 35);
      if (!placed) {
        reads[id] = {
          ...cores[id],
          ok: false,
          why: failReason,
          flipped: false,
          coord: new Int32Array(0),
          ident: 0,
          ncol: 0,
          alnStart: 0,
          alnEnd: -1,
        };
      } else {
        reads[id] = {
          ...placed.oriented,
          id,
          ok: true,
          flipped: placed.flipped,
          coord: placed.coord,
          ident: placed.ident,
          ncol: placed.ncol,
          alnStart: placed.alnStart,
          alnEnd: placed.alnEnd,
        };
      }
      onProgress?.(idx + 1, total);
    });

    return {
      reads,
      refId: null,
      hasRef: true,
      chrom: refFasta.chrom,
      refSeq: refFasta.seq,
      refStart: refFasta.start,
    };
  }

  // Anchor-free mode: select best anchor read and iteratively extend consensus
  const anchorId = selectAutoRef(cores);
  const anchorCore = orientCore(cores[anchorId], false);
  const anchorCoord = new Int32Array(anchorCore.p1.length);
  for (let i = 0; i < anchorCoord.length; i++) anchorCoord[i] = i + 1;

  reads[anchorId] = {
    ...anchorCore,
    id: anchorId,
    ok: true,
    flipped: false,
    coord: anchorCoord,
    ident: 1,
    ncol: anchorCore.p1.length,
    alnStart: 0,
    alnEnd: anchorCore.p1.length - 1,
  };

  let cons = [...anchorCore.p1];
  let off = 0;
  let done = 1;
  onProgress?.(done, total);

  let todo = ids.filter((id) => id !== anchorId);
  const extTrim = 25;

  while (todo.length > 0) {
    const rejected: string[] = [];
    let moved = false;

    for (const id of todo) {
      const placed = tryPlaceRead(cores[id], cons, off, 0.72, 35);
      if (!placed) {
        rejected.push(id);
        continue;
      }

      reads[id] = {
        ...placed.oriented,
        id,
        ok: true,
        flipped: placed.flipped,
        coord: placed.coord,
        ident: placed.ident,
        ncol: placed.ncol,
        alnStart: placed.alnStart,
        alnEnd: placed.alnEnd,
      };

      const n = placed.oriented.p1.length;
      for (let k = extTrim; k < n - extTrim; k++) {
        const c = placed.coord[k];
        if (c === NO_COORD) continue;
        const b = placed.oriented.p1[k];
        if (b === 'N' || b === '-') continue;

        const idxInCons = c - 1 - off;
        if (idxInCons < 0) {
          const pad = -idxInCons;
          cons = [...Array(pad).fill('N'), ...cons];
          off -= pad;
          cons[0] = b;
        } else if (idxInCons >= cons.length) {
          const pad = idxInCons - cons.length + 1;
          cons = [...cons, ...Array(pad).fill('N')];
          cons[cons.length - 1] = b;
        } else if (cons[idxInCons] === 'N') {
          cons[idxInCons] = b;
        }
      }

      moved = true;
      done++;
      onProgress?.(done, total);
    }

    if (!moved) break;
    todo = rejected;
  }

  for (const id of todo) {
    reads[id] = {
      ...cores[id],
      ok: false,
      why: failReason,
      flipped: false,
      coord: new Int32Array(0),
      ident: 0,
      ncol: 0,
      alnStart: 0,
      alnEnd: -1,
    };
  }

  // Re-base the consensus axis so the leftmost consensus column is coordinate 1
  // (left-extension otherwise leaves 0 / negative coordinates).
  if (off !== 0) {
    for (const rd of Object.values(reads)) {
      if (!rd.ok) continue;
      for (let i = 0; i < rd.coord.length; i++) {
        if (rd.coord[i] !== NO_COORD) rd.coord[i] -= off;
      }
    }
  }

  return {
    reads,
    refId: anchorId,
    hasRef: false,
    chrom: null,
    refSeq: cons,
    refStart: 1,
  };
}

export type IndelHaplotype =
  | { kind: 'DEL'; pos: number; len: number }
  | { kind: 'INS'; pos: number; seq: BaseChar[] };

/**
 * Left-align a deletion [pos, pos + len - 1] (1-based) on refSeq (bcftools-norm convention).
 */
export function leftAlignDeletion(
  refSeq: BaseChar[],
  refStart: number,
  pos: number,
  len: number
): { pos: number; len: number } {
  let p = pos;
  while (p > refStart) {
    const prevIdx = p - 1 - refStart;
    const endIdx = p + len - 1 - refStart;
    if (prevIdx < 0 || endIdx >= refSeq.length) break;
    const a = refSeq[prevIdx];
    const b = refSeq[endIdx];
    if (a === 'N' || a !== b) break;
    p--;
  }
  return { pos: p, len };
}

/**
 * Left-align an insertion anchored immediately after 1-based coordinate `anchorPos` on refSeq.
 */
export function leftAlignInsertion(
  refSeq: BaseChar[],
  refStart: number,
  anchorPos: number,
  seq: BaseChar[]
): { pos: number; seq: BaseChar[] } {
  let p = anchorPos;
  let s = [...seq];
  const L = s.length;
  if (L === 0) return { pos: p, seq: s };
  while (p > refStart) {
    const refIdx = p - refStart;
    if (refIdx < 0 || refIdx >= refSeq.length) break;
    const rb = refSeq[refIdx];
    if (rb === 'N' || rb !== s[L - 1]) break;
    s = [rb, ...s.slice(0, L - 1)];
    p--;
  }
  return { pos: p, seq: s };
}

function buildAltSliceWithMap(
  refSlice: BaseChar[],
  sliceStartCoord: number,
  edits: IndelHaplotype[]
): { altSeq: BaseChar[]; altToRef: Int32Array } {
  const n = refSlice.length;
  const delMask = new Uint8Array(n);
  const insAfter = new Map<number, BaseChar[]>();

  for (const h of edits) {
    if (h.kind === 'DEL') {
      const s = h.pos - sliceStartCoord;
      for (let k = Math.max(0, s); k < Math.min(n, s + h.len); k++) {
        delMask[k] = 1;
      }
    } else {
      const rIdx = h.pos - sliceStartCoord;
      if (rIdx >= 0 && rIdx < n) {
        insAfter.set(rIdx, h.seq);
      }
    }
  }

  const altSeq: BaseChar[] = [];
  const altToRef: number[] = [];

  for (let r = 0; r < n; r++) {
    if (!delMask[r]) {
      altSeq.push(refSlice[r]);
      altToRef.push(sliceStartCoord + r);
    }
    const ins = insAfter.get(r);
    if (ins) {
      for (let k = 0; k < ins.length; k++) {
        altSeq.push(ins[k]);
        altToRef.push(NO_COORD);
      }
    }
  }

  return { altSeq, altToRef: Int32Array.from(altToRef) };
}

function indelEndPos(h: IndelHaplotype): number {
  return h.kind === 'DEL' ? h.pos + h.len - 1 : h.pos + 1;
}

/**
 * Second-pass alternate-haplotype INDEL alignment refinement (reference mode only).
 *
 * Mixed/polyploid Sanger traces carrying a DEL or INS inside a tandem repeat or homopolymer often have
 * garbled downstream primary basecalls, breaking Smith-Waterman tie-breaking across replicates.
 * Aligning each oriented read against both the wild-type reference slice and left-aligned alternate
 * haplotype slices guarantees consistent left-aligned gap / insertion placement whenever
 * `score(ALT) - score(REF) >= minScoreDelta` (default 0).
 */
export function refineIndelAlignments(
  bundle: AlignmentBundle,
  indels: IndelHaplotype[],
  opts: { minScoreDelta?: number } = {}
): { bundle: AlignmentBundle; changed: string[] } {
  if (!bundle.hasRef || !bundle.refSeq || bundle.refSeq.length === 0 || indels.length === 0) {
    return { bundle, changed: [] };
  }

  const minScoreDelta = opts.minScoreDelta ?? 0;
  const refSeq = bundle.refSeq;
  const refStart = bundle.refStart;
  const sortedIndels = [...indels]
    .sort((a, b) => a.pos - b.pos || (a.kind === 'DEL' ? a.len : a.seq.length) - (b.kind === 'DEL' ? b.len : b.seq.length))
    .slice(0, 8);

  const newReads: Record<string, AlignedRead> = { ...bundle.reads };
  const changed: string[] = [];

  for (const [sid, rd] of Object.entries(bundle.reads)) {
    if (!rd.ok || rd.alnEnd < rd.alnStart || rd.p1.length === 0) continue;

    let readMin = Infinity;
    let readMax = -Infinity;
    for (let i = rd.alnStart; i <= rd.alnEnd; i++) {
      const c = rd.coord[i];
      if (c !== NO_COORD) {
        if (c < readMin) readMin = c;
        if (c > readMax) readMax = c;
      }
    }
    if (!Number.isFinite(readMin) || !Number.isFinite(readMax)) continue;

    const localIndels = sortedIndels.filter(
      (h) => indelEndPos(h) >= readMin - 20 && h.pos <= readMax + 20
    );
    if (localIndels.length === 0) continue;

    let winStartIdx = 0;
    let winEndIdx = refSeq.length;
    if (refSeq.length > WINDOW_MIN_SUBJECT) {
      const pad = Math.max(250, rd.p1.length);
      winStartIdx = Math.max(0, readMin - refStart - pad);
      winEndIdx = Math.min(refSeq.length, readMax - refStart + 1 + pad);
    }
    const sliceStartCoord = refStart + winStartIdx;
    const sliceEndCoord = refStart + winEndIdx - 1;
    const refSlice = refSeq.slice(winStartIdx, winEndIdx);

    const fittingIndels = localIndels.filter(
      (h) => h.pos >= sliceStartCoord && indelEndPos(h) <= sliceEndCoord
    );
    if (fittingIndels.length === 0) continue;

    const hitRef = smithWatermanLocal(rd.p1, refSlice, 0);

    interface PassingCand {
      h: IndelHaplotype;
      delta: number;
      hit: LocalAlignHit;
      altToRef: Int32Array;
    }
    const passing: PassingCand[] = [];

    for (const h of fittingIndels) {
      const { altSeq, altToRef } = buildAltSliceWithMap(refSlice, sliceStartCoord, [h]);
      const hit = smithWatermanLocal(rd.p1, altSeq, 0);
      const delta = hit.score - hitRef.score;
      if (delta >= minScoreDelta && hit.alnEnd >= hit.alnStart) {
        passing.push({ h, delta, hit, altToRef });
      }
    }
    if (passing.length === 0) continue;

    // Resolve competing alleles at the same locus (< 10 bp apart), keeping highest score delta per locus
    const nonOverlapping: PassingCand[] = [];
    for (const cand of passing) {
      const last = nonOverlapping[nonOverlapping.length - 1];
      if (last && cand.h.pos <= indelEndPos(last.h) + 10) {
        if (cand.delta > last.delta) {
          nonOverlapping[nonOverlapping.length - 1] = cand;
        }
      } else {
        nonOverlapping.push(cand);
      }
    }

    let chosenHit = nonOverlapping[0].hit;
    let chosenMap = nonOverlapping[0].altToRef;
    for (let k = 1; k < nonOverlapping.length; k++) {
      if (nonOverlapping[k].hit.score > chosenHit.score) {
        chosenHit = nonOverlapping[k].hit;
        chosenMap = nonOverlapping[k].altToRef;
      }
    }

    if (nonOverlapping.length >= 2) {
      const comb = buildAltSliceWithMap(
        refSlice,
        sliceStartCoord,
        nonOverlapping.map((c) => c.h)
      );
      const combHit = smithWatermanLocal(rd.p1, comb.altSeq, 0);
      if (combHit.score >= chosenHit.score && combHit.alnEnd >= combHit.alnStart) {
        chosenHit = combHit;
        chosenMap = comb.altToRef;
      }
    }

    const m = rd.p1.length;
    const coord = new Int32Array(m).fill(NO_COORD);
    let firstMapped = -1;
    let lastMapped = -1;

    for (let k = chosenHit.alnStart; k <= chosenHit.alnEnd; k++) {
      const aIdx = chosenHit.map[k];
      const mapped = aIdx === NO_COORD ? NO_COORD : chosenMap[aIdx];
      coord[k] = mapped;
      if (mapped !== NO_COORD) {
        if (firstMapped === -1) firstMapped = k;
        lastMapped = k;
      }
    }
    if (firstMapped === -1 || lastMapped === -1) continue;

    // Extrapolate leading/trailing unaligned overhangs in 1-based reference space
    for (let k = chosenHit.alnStart - 1, c = coord[firstMapped] - 1; k >= 0; k--, c--) {
      coord[k] = c;
    }
    for (let k = chosenHit.alnEnd + 1, c = coord[lastMapped] + 1; k < m; k++, c++) {
      coord[k] = c;
    }

    let differs =
      chosenHit.alnStart !== rd.alnStart || chosenHit.alnEnd !== rd.alnEnd;
    if (!differs) {
      for (let k = 0; k < m; k++) {
        if (coord[k] !== rd.coord[k]) {
          differs = true;
          break;
        }
      }
    }

    if (differs) {
      newReads[sid] = {
        ...rd,
        coord,
        ident: chosenHit.ident,
        ncol: chosenHit.ncol,
        alnStart: chosenHit.alnStart,
        alnEnd: chosenHit.alnEnd,
      };
      changed.push(sid);
    }
  }

  return changed.length > 0
    ? { bundle: { ...bundle, reads: newReads }, changed }
    : { bundle, changed: [] };
}
