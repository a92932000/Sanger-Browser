import { Ab1Core, AlignedRead, AlignmentBundle, BaseChar } from '../types/sanger';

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

function locateWindow(query: BaseChar[], subject: BaseChar[]): { start: number; end: number } {
  const k = 11;
  if (subject.length <= 20000 || query.length < k) {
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
  /** queryIndex -> subjectIndex (0-based, -1 if unmapped / inserted) */
  map: Int32Array;
}

function smithWatermanLocal(query: BaseChar[], subject: BaseChar[], subOffset: number): LocalAlignHit {
  const m = query.length;
  const n = subject.length;
  const MATCH = 2;
  const MISMATCH = -3;
  const GAP_OPEN = -8;
  const GAP_EXT = -3;

  const size = (m + 1) * (n + 1);
  const H = new Int32Array(size);
  const E = new Int32Array(size);
  const F = new Int32Array(size);
  const trace = new Uint8Array(size);

  let maxScore = 0;
  let maxI = 0;
  let maxJ = 0;

  const width = n + 1;

  for (let i = 1; i <= m; i++) {
    const qb = query[i - 1];
    const rowOff = i * width;
    const prevRowOff = (i - 1) * width;

    for (let j = 1; j <= n; j++) {
      const sb = subject[j - 1];
      const idx = rowOff + j;

      const eVal = Math.max(H[idx - 1] + GAP_OPEN + GAP_EXT, E[idx - 1] + GAP_EXT);
      const fVal = Math.max(H[prevRowOff + j] + GAP_OPEN + GAP_EXT, F[prevRowOff + j] + GAP_EXT);
      E[idx] = eVal;
      F[idx] = fVal;

      const subScore = qb === 'N' || sb === 'N' ? 0 : qb === sb ? MATCH : MISMATCH;
      const diag = H[prevRowOff + j - 1] + subScore;

      let best = 0;
      let dir = 0;
      if (diag > best) {
        best = diag;
        dir = 1;
      }
      if (fVal > best) {
        best = fVal;
        dir = 2;
      }
      if (eVal > best) {
        best = eVal;
        dir = 3;
      }

      H[idx] = best;
      trace[idx] = dir;

      if (best > maxScore) {
        maxScore = best;
        maxI = i;
        maxJ = j;
      }
    }
  }

  const map = new Int32Array(m).fill(-1);
  let i = maxI;
  let j = maxJ;
  let matches = 0;
  let alignedCols = 0;

  while (i > 0 && j > 0) {
    const idx = i * width + j;
    const dir = trace[idx];
    if (dir === 0 || H[idx] <= 0) break;

    if (dir === 1) {
      map[i - 1] = subOffset + (j - 1);
      alignedCols++;
      if (query[i - 1] === subject[j - 1] && query[i - 1] !== 'N') {
        matches++;
      }
      i--;
      j--;
    } else if (dir === 2) {
      // Gap in subject = insertion in query; keep map[i-1] = -1 so caller detects INS!
      i--;
    } else {
      j--;
    }
  }

  // Extrapolate leading/trailing bases outside the local alignment block
  const firstIdx = map.findIndex((v) => v !== -1);
  if (firstIdx > 0) {
    for (let k = firstIdx - 1; k >= 0; k--) {
      map[k] = map[k + 1] - 1;
    }
  }
  for (let k = m - 1; k >= 0; k--) {
    if (map[k] !== -1) {
      for (let r = k + 1; r < m; r++) {
        map[r] = map[r - 1] + 1;
      }
      break;
    }
  }

  return {
    score: maxScore,
    ident: alignedCols > 0 ? matches / alignedCols : 0,
    ncol: alignedCols,
    map,
  };
}

function tryPlaceRead(
  core: Ab1Core,
  subject: BaseChar[],
  coordOffset: number,
  minIdent: number,
  minLen: number
): { oriented: Ab1Core; coord: Int32Array; ident: number; ncol: number; flipped: boolean } | null {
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
    // Keep -1 as -1 for internal insertions, otherwise 1-based coordinate
    coord[i] = bestHit.map[i] === -1 ? -1 : bestHit.map[i] + 1 + coordOffset;
  }

  return {
    oriented: bestCore,
    coord,
    ident: bestHit.ident,
    ncol: bestHit.ncol,
    flipped: useRev,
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
      };

      const n = placed.oriented.p1.length;
      for (let k = extTrim; k < n - extTrim; k++) {
        const c = placed.coord[k];
        if (c === -1) continue;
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
    };
  }

  return {
    reads,
    refId: anchorId,
    hasRef: false,
    chrom: null,
    refSeq: cons,
    refStart: off + 1,
  };
}
