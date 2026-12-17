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
import {
  compVec,
  IndelHaplotype,
  leftAlignDeletion,
  leftAlignInsertion,
} from './aligner';

/**
 * Port of R's estimate_ploidy():
 * Estimates copy number (2..6) from isolated secondary peak ratios.
 */
export interface PloidyCandidateScore {
  ploidy: number;
  accuracy: number;
  informativeSNPs: number;
  likelihood: number;
  isMitoticRecomb?: boolean;
  exclusiveSupportCount?: number;
  exclusiveSupportRatio?: number;
  disqualifiedByNestedGate?: string;
}

export interface PloidySnpDiagnostic {
  coord: number;
  mm: number;
  directedFreq?: number;
  muCtl: number | null;
  sigmaCtl: number;
  weight: number;
  residualZ: number;
  looPloidy: number | null;
  looMarginDelta: number;
  isOutlier: boolean;
  isLoh?: boolean;
  isAlleleSwap?: boolean;
}

export interface PloidyDiagnosis {
  estimatedPloidy: number | null;
  isMitoticRecomb?: boolean;
  expectedPloidy: number;
  totalInformativeSNPs: number;
  lohCount?: number;
  swapCount?: number;
  usedCoords: number[];
  candidateCoords: number[];
  confidence: number;
  looStability: number;
  outlierCoords: number[];
  snpDetails: PloidySnpDiagnostic[];
  candidateScores: PloidyCandidateScore[];
}

export interface PloidyEstimateOptions {
  t5?: number;
  t3?: number;
  mmin?: number;
  expectedPloidy?: number;
  cleanMask?: Uint8Array;
  controlReads?: AlignedRead[];
  controlMasks?: Record<string, Uint8Array>;
  includedCoords?: number[] | null;
}

function buildPloidyCandidates(expectedPloidy?: number): number[] {
  const candidates = [2, 3, 4, 5, 6];
  if (expectedPloidy && expectedPloidy >= 2 && expectedPloidy <= 6) {
    candidates.sort((a, b) => {
      const da = Math.abs(a - expectedPloidy);
      const db = Math.abs(b - expectedPloidy);
      if (da !== db) return da - db;
      return b - a; // N+1 before N-1 when equidistant
    });
  }
  return candidates;
}

interface CleanCoordReadout {
  mm: number;
  s1: number;
  majorBase: BaseChar;
  minorBase: BaseChar;
  chSig: Record<'A' | 'C' | 'G' | 'T', number>;
}

function extractCleanReadoutByCoord(
  rd: AlignedRead,
  t5: number,
  t3: number,
  cleanMask?: Uint8Array
): Map<number, CleanCoordReadout> {
  const out = new Map<number, CleanCoordReadout>();
  if (!rd.ok) return out;
  const trimStart = rd.flipped ? t3 : t5;
  const trimEnd = rd.flipped ? t5 : t3;
  const i1 = Math.max(0, trimStart);
  const i2 = Math.min(rd.p1.length - 1, rd.p1.length - 1 - trimEnd);
  if (i2 - i1 < 30) return out;

  const validIdx: number[] = [];
  for (let i = i1; i <= i2; i++) {
    if (rd.coord[i] === NO_COORD) continue;
    if (cleanMask && !cleanMask[i]) continue;
    validIdx.push(i);
  }
  if (validIdx.length < 30) return out;

  const m = validIdx.length;
  const s1 = new Float32Array(m);
  const mm = new Float32Array(m);
  const majors: BaseChar[] = new Array(m);
  const minors: BaseChar[] = new Array(m);
  const chSigs: Array<Record<'A' | 'C' | 'G' | 'T', number>> = new Array(m);
  const chNames: ('A' | 'C' | 'G' | 'T')[] = ['A', 'C', 'G', 'T'];

  for (let k = 0; k < m; k++) {
    const idx = validIdx[k];
    const sigObj = {
      A: Math.max(0, rd.sig.A[idx]),
      C: Math.max(0, rd.sig.C[idx]),
      G: Math.max(0, rd.sig.G[idx]),
      T: Math.max(0, rd.sig.T[idx]),
    };
    chSigs[k] = sigObj;
    const pairs = chNames
      .map((b) => ({ b, v: sigObj[b] }))
      .sort((a, b) => b.v - a.v);
    s1[k] = pairs[0].v;
    const s2 = pairs[1].v;
    mm[k] = s2 / Math.max(pairs[0].v + s2, 1);
    majors[k] = pairs[0].b;
    minors[k] = pairs[1].b;
  }

  const medS1 = medianOfArray(s1);
  for (let k = 0; k < m; k++) {
    const prevMm = k > 0 ? mm[k - 1] : 0;
    const nextMm = k < m - 1 ? mm[k + 1] : 0;
    if (s1[k] >= 0.3 * medS1 && prevMm < 0.12 && nextMm < 0.12) {
      out.set(rd.coord[validIdx[k]], {
        mm: mm[k],
        s1: s1[k],
        majorBase: majors[k],
        minorBase: minors[k],
        chSig: chSigs[k],
      });
    }
  }
  return out;
}

interface InternalSnpObs {
  coord: number;
  mm: number;
  /** Directed frequency of WT minor allele in sample: S(A_min) / (S(A_maj) + S(A_min)) in [0, 1], or mm when no control */
  fSmp: number;
  muCtl: number | null;
  sigmaCtl: number;
  weight: number;
  isLoh: boolean;
}

/**
 * Exact allele-specific dye-efficiency odds projection:
 * Given WT ploidy N, WT minor copy count d0, and observed WT minor signal fraction muCtl in (0, 1),
 * returns expected directed signal fraction f in [0, 1] when new ploidy is M and new minor copy count is dNew.
 */
function projectDirectedDyeFreq(
  dNew: number,
  M: number,
  d0: number,
  N: number,
  muCtl: number
): number {
  if (dNew <= 0) return 0;
  if (dNew >= M) return 1;
  const num = dNew * (N - d0) * muCtl;
  const den = (M - dNew) * d0 * (1 - muCtl) + num;
  return den > 0 ? Math.max(0, Math.min(1, num / den)) : dNew / M;
}

function getDirectedTargetsForCandidate(
  M: number,
  expectedPloidy: number,
  muCtl: number | null,
  allowMitoticRecomb = false
): number[] {
  const half = Math.floor(M / 2);
  const theoretical: number[] = [];
  for (let j = 1; j <= half; j++) theoretical.push(j / M);

  if (muCtl === null || expectedPloidy < 2) {
    return theoretical;
  }

  const N = expectedPloidy;
  if (M === N && !allowMitoticRecomb) {
    return [muCtl];
  }

  const targets: number[] = [];
  const addTarget = (val: number) => {
    const clean = val <= 0.001 ? 0 : val >= 0.999 ? 1 : Math.min(0.95, Math.max(0.05, val));
    if (!targets.some((x) => Math.abs(x - clean) <= 0.03)) {
      targets.push(clean);
    }
  };

  // Primary WT minor dosage d0; if muCtl >= 0.44 in odd ploidy (strong dye bias near 0.50 boundary),
  // also admit the complementary dosage N - d0 where dye bias inverted major/minor ordering in WT.
  const primaryD0 = Math.max(1, Math.min(Math.floor(N / 2), Math.round(muCtl * N)));
  const d0List =
    muCtl >= 0.44 && N % 2 === 1 && N - primaryD0 !== primaryD0
      ? [primaryD0, N - primaryD0]
      : [primaryD0];

  for (const d0 of d0List) {
    if (M === N && allowMitoticRecomb) {
      // Single mitotic recombination / haplotype replacement event shifts allele dosage by -1, 0, or +1
      const dMin = Math.max(0, d0 - 1);
      const dMax = Math.min(N, d0 + 1);
      for (let dNew = dMin; dNew <= dMax; dNew++) {
        addTarget(projectDirectedDyeFreq(dNew, N, d0, N, muCtl));
      }
    } else if (M < N) {
      // Copy-loss transition model: losing L = N - M chromosomes without duplication
      const L = N - M;
      const rMin = Math.max(0, L - (N - d0));
      const rMax = Math.min(L, d0);
      for (let r = rMin; r <= rMax; r++) {
        const dNew = d0 - r;
        addTarget(projectDirectedDyeFreq(dNew, M, d0, N, muCtl));
      }
    } else {
      // Copy-gain transition model: gaining delta = M - N copies of existing chromosomes without loss
      const delta = M - N;
      for (let a = 0; a <= delta; a++) {
        const dNew = d0 + a;
        addTarget(projectDirectedDyeFreq(dNew, M, d0, N, muCtl));
      }
    }
  }

  return targets.sort((a, b) => a - b);
}

function minDistToDirectedTargets(obsVal: number, targets: number[], hasControl: boolean): number {
  let minDist = Infinity;
  for (const t of targets) {
    let d: number;
    if (hasControl && t === 0) {
      d = Math.max(0, obsVal - 0.03);
    } else if (hasControl && t === 1) {
      d = Math.max(0, 1 - obsVal - 0.03);
    } else {
      d = Math.abs(obsVal - t);
    }
    if (d < minDist) minDist = d;
  }
  return minDist;
}

interface PloidyEvalResult {
  estimatedPloidy: number | null;
  isMitoticRecomb: boolean;
  candidateScores: PloidyCandidateScore[];
  normMargin: number;
  topPloidyFallback: number;
}

function scoreSingleCandidateModel(
  M: number,
  obsList: InternalSnpObs[],
  expectedPloidy: number,
  totalW: number,
  allowMitoticRecomb: boolean
): {
  score: PloidyCandidateScore;
  dists: number[];
} {
  const tol = Math.min(0.05, 0.25 / M);
  let weightedHits = 0;
  let totalLogLik = 0;
  let maxTargets = 1;
  const dists: number[] = [];

  for (const obs of obsList) {
    const hasCtl = obs.muCtl !== null;
    const targets = getDirectedTargetsForCandidate(
      M,
      expectedPloidy,
      obs.muCtl,
      allowMitoticRecomb
    );
    if (targets.length > maxTargets) maxTargets = targets.length;

    const obsVal = hasCtl ? obs.fSmp : obs.mm;
    const minDist = minDistToDirectedTargets(obsVal, targets, hasCtl);
    dists.push(minDist);

    if (minDist <= tol) weightedHits += obs.weight;
    const z = Math.min(3.5, minDist / obs.sigmaCtl);
    totalLogLik += obs.weight * (-0.5 * z * z);
  }

  const bicPenalty = (0.5 * Math.log(Math.max(4, obsList.length)) + 1.5) * (maxTargets - 1);
  totalLogLik -= bicPenalty;

  return {
    dists,
    score: {
      ploidy: M,
      accuracy: totalW > 0 ? weightedHits / totalW : 0,
      informativeSNPs: obsList.length,
      likelihood: totalLogLik,
      isMitoticRecomb: allowMitoticRecomb || undefined,
    },
  };
}

function evaluatePloidyOnObs(
  obsList: InternalSnpObs[],
  candidates: number[],
  expectedPloidy: number,
  minSnps = 4
): PloidyEvalResult {
  if (obsList.length < minSnps) {
    return {
      estimatedPloidy: null,
      isMitoticRecomb: false,
      candidateScores: [],
      normMargin: 0,
      topPloidyFallback: expectedPloidy,
    };
  }

  const totalW = obsList.reduce((acc, o) => acc + o.weight, 0);
  const rawScores = new Map<number, PloidyCandidateScore>();
  const perObsDist = new Map<number, number[]>();
  const hasAnyControl = obsList.some((o) => o.muCtl !== null);

  for (const M of candidates) {
    const baseRes = scoreSingleCandidateModel(M, obsList, expectedPloidy, totalW, false);
    let chosen = baseRes;

    // For M === expectedPloidy with WT controls, also test Copy-Neutral Mitotic Recombination (MR)
    if (M === expectedPloidy && hasAnyControl && expectedPloidy >= 2) {
      const mrRes = scoreSingleCandidateModel(M, obsList, expectedPloidy, totalW, true);
      const tolN = Math.min(0.05, 0.25 / M);
      let recombShiftedHits = 0;
      let retainedNPloidHetHits = 0;

      for (let i = 0; i < obsList.length; i++) {
        const obs = obsList[i];
        const dWt = baseRes.dists[i];
        const dMr = mrRes.dists[i];
        const shiftMargin = Math.max(0.04, 1.5 * obs.sigmaCtl);
        if (dMr <= tolN && dWt > tolN && dWt - dMr >= shiftMargin) {
          recombShiftedHits++;
        }
        if (obs.mm >= 0.12 && dMr <= tolN) {
          if (M % 2 === 0 || Math.abs(obs.fSmp - 0.5) >= 0.05) {
            retainedNPloidHetHits++;
          }
        }
      }

      const minHetNeed = obsList.length >= 4 ? 2 : 1;
      if (
        recombShiftedHits >= 1 &&
        retainedNPloidHetHits >= minHetNeed &&
        mrRes.score.likelihood > baseRes.score.likelihood + 1.0
      ) {
        chosen = mrRes;
      }
    }

    perObsDist.set(M, chosen.dists);
    rawScores.set(M, chosen.score);
  }

  // Nested Ploidy Exclusive Ratio Support Gate:
  // For (2x c 4x), (2x c 6x), (3x c 6x), require >= 2 independent SNPs and >= 25% weighted support
  // on ratios uniquely explained by M_high (and not M_low).
  for (const M of candidates) {
    const scoreHigh = rawScores.get(M)!;
    const distsHigh = perObsDist.get(M)!;
    const tolHigh = Math.min(0.05, 0.25 / M);
    const divisors = candidates.filter((d) => d < M && M % d === 0);
    if (divisors.length === 0) continue;

    let worstExclCount = Infinity;
    let worstExclRatio = Infinity;
    let failedReason: string | undefined;

    for (const dLow of divisors) {
      const distsLow = perObsDist.get(dLow)!;
      const tolLow = Math.min(0.05, 0.25 / dLow);
      let exclCount = 0;
      let exclWeight = 0;

      for (let i = 0; i < obsList.length; i++) {
        const dh = distsHigh[i];
        const dl = distsLow[i];
        const marginNeed = Math.max(0.035, 1.5 * obsList[i].sigmaCtl);
        if (dh <= tolHigh && dl > tolLow && dl - dh >= marginNeed) {
          exclCount++;
          exclWeight += obsList[i].weight;
        }
      }

      const exclRatio = totalW > 0 ? exclWeight / totalW : 0;
      if (exclRatio < worstExclRatio) {
        worstExclRatio = exclRatio;
        worstExclCount = exclCount;
      }
      if (!failedReason && (exclCount < 2 || exclRatio < 0.25)) {
        failedReason = `Lacks ${M}x-exclusive allele ratios vs ${dLow}x (${exclCount}/${obsList.length}, ${(exclRatio * 100).toFixed(0)}% < 25%)`;
      }
    }

    if (Number.isFinite(worstExclRatio)) {
      scoreHigh.exclusiveSupportCount = worstExclCount;
      scoreHigh.exclusiveSupportRatio = worstExclRatio;
    }
    if (failedReason) {
      scoreHigh.disqualifiedByNestedGate = failedReason;
    }
  }

  const candidateScores = candidates.map((M) => rawScores.get(M)!);
  const MIN_ACCURACY = 0.6;
  const qualified = candidateScores.filter(
    (c) => c.accuracy >= MIN_ACCURACY && !c.disqualifiedByNestedGate
  );

  const byLikAll = [...candidateScores]
    .filter((c) => !c.disqualifiedByNestedGate)
    .sort((a, b) => b.likelihood - a.likelihood);
  const topPloidyFallback = byLikAll[0]?.ploidy ?? expectedPloidy;

  if (qualified.length === 0) {
    return {
      estimatedPloidy: null,
      isMitoticRecomb: false,
      candidateScores,
      normMargin: 0,
      topPloidyFallback,
    };
  }

  const ranked = [...qualified].sort((a, b) => {
    if (Math.abs(b.likelihood - a.likelihood) > 1e-6) return b.likelihood - a.likelihood;
    return b.accuracy - a.accuracy;
  });

  const best = ranked[0];
  const second = ranked[1];
  const rawMargin = second
    ? best.likelihood - second.likelihood
    : Math.max(0.5, 4 + best.likelihood / Math.max(1, totalW));
  const normMargin = totalW > 0 ? rawMargin / totalW : 0;

  if (second) {
    const accDiff = best.accuracy - second.accuracy;
    const llDiff = best.likelihood - second.likelihood;
    if (accDiff < 0.08 && llDiff < 0.5) {
      return {
        estimatedPloidy: null,
        isMitoticRecomb: false,
        candidateScores,
        normMargin,
        topPloidyFallback: best.ploidy,
      };
    }
  }

  return {
    estimatedPloidy: best.ploidy,
    isMitoticRecomb: Boolean(best.isMitoticRecomb),
    candidateScores,
    normMargin,
    topPloidyFallback: best.ploidy,
  };
}

/**
 * Multi-Control Calibration + Control-Guided Dosage Inference
 * with Directed Dye-Odds Mitotic Recombination Model, Nested-Ploidy Gate, and LOO Diagnostics.
 */
export function diagnosePloidyForRead(
  rd: AlignedRead,
  opts: PloidyEstimateOptions = {}
): PloidyDiagnosis {
  const t5 = opts.t5 ?? 40;
  const t3 = opts.t3 ?? 30;
  const mmin = opts.mmin ?? 0.15;
  const expectedPloidy = opts.expectedPloidy ?? 3;
  const candidates = buildPloidyCandidates(expectedPloidy);

  const smpCleanMap = extractCleanReadoutByCoord(rd, t5, t3, opts.cleanMask);
  const smpHetMap = new Map<number, CleanCoordReadout>();
  for (const [coord, info] of smpCleanMap.entries()) {
    if (info.mm >= mmin) smpHetMap.set(coord, info);
  }

  const ctlCleanMaps = (opts.controlReads || [])
    .filter((c) => c && c.ok && c.id !== rd.id)
    .map((c) => extractCleanReadoutByCoord(c, t5, t3, opts.controlMasks?.[c.id]));

  const includeSet = opts.includedCoords ? new Set(opts.includedCoords) : null;
  const candidateCoordSet = new Set<number>(smpHetMap.keys());
  const chNames: ('A' | 'C' | 'G' | 'T')[] = ['A', 'C', 'G', 'T'];

  // Build SNP-specific directed reference distribution from WT controls (preserving LOH and allele-swap MR sites)
  const snpObs: InternalSnpObs[] = [];
  if (ctlCleanMaps.length > 0) {
    const ctlCandidateCoords = new Set<number>();
    for (const cm of ctlCleanMaps) {
      for (const [coord, info] of cm.entries()) {
        if (info.mm >= mmin) ctlCandidateCoords.add(coord);
      }
    }

    for (const coord of ctlCandidateCoords) {
      const smpHit = smpCleanMap.get(coord);
      if (!smpHit) continue;

      // Determine consensus WT major & minor alleles across control replicates
      const sumSig: Record<'A' | 'C' | 'G' | 'T', number> = { A: 0, C: 0, G: 0, T: 0 };
      const ctlHits: CleanCoordReadout[] = [];
      for (const cm of ctlCleanMaps) {
        const hit = cm.get(coord);
        if (hit) {
          ctlHits.push(hit);
          for (const b of chNames) sumSig[b] += hit.chSig[b];
        }
      }
      if (ctlHits.length === 0) continue;

      const rankedBases = [...chNames].sort((a, b) => sumSig[b] - sumSig[a]);
      const ctrlMajBase = rankedBases[0];
      const ctrlMinBase = rankedBases[1];

      const ctlVals: number[] = [];
      for (const hit of ctlHits) {
        const tot = hit.chSig[ctrlMajBase] + hit.chSig[ctrlMinBase];
        if (tot > 0) ctlVals.push(hit.chSig[ctrlMinBase] / tot);
      }
      if (ctlVals.length === 0) continue;

      const muCtl = medianOfArray(new Float32Array(ctlVals));
      if (muCtl < mmin) continue; // must be genuinely heterozygous in WT control

      const devs = new Float32Array(ctlVals.map((v) => Math.abs(v - muCtl)));
      const mad = ctlVals.length > 1 ? medianOfArray(devs) : 0;
      if (mad > 0.06) continue; // exclude unstable WT control SNP

      // Sample's dominant allele(s) must belong to the biallelic WT pair {ctrlMajBase, ctrlMinBase}
      const inPairMaj = smpHit.majorBase === ctrlMajBase || smpHit.majorBase === ctrlMinBase;
      const inPairMin =
        smpHit.mm < 0.12 || smpHit.minorBase === ctrlMajBase || smpHit.minorBase === ctrlMinBase;
      if (!inPairMaj || !inPairMin) continue;

      const smpPairTot = smpHit.chSig[ctrlMajBase] + smpHit.chSig[ctrlMinBase];
      if (smpPairTot <= 0) continue;
      const fSmp = smpHit.chSig[ctrlMinBase] / smpPairTot;

      candidateCoordSet.add(coord);
      if (includeSet && !includeSet.has(coord)) continue;

      const sigmaCtl = Math.max(0.025, 1.4826 * mad);
      const weight = 1 / (1 + (mad / 0.03) ** 2);
      const isLoh = smpHit.mm < 0.1 || fSmp < 0.08 || fSmp > 0.92;
      snpObs.push({ coord, mm: smpHit.mm, fSmp, muCtl, sigmaCtl, weight, isLoh });
    }
  }

  const candidateCoords = Array.from(candidateCoordSet).sort((a, b) => a - b);

  // Fallback to single-sample heterozygous mode if no controls or < 4 control-calibrated sites
  const useObs: InternalSnpObs[] = (
    snpObs.length >= 4
      ? snpObs
      : Array.from(smpHetMap.entries())
          .filter(([coord]) => !includeSet || includeSet.has(coord))
          .map(([coord, { mm }]) => ({
            coord,
            mm,
            fSmp: mm,
            muCtl: null as number | null,
            sigmaCtl: 0.035,
            weight: 1,
            isLoh: false,
          }))
  ).sort((a, b) => a.coord - b.coord);

  const usedCoords = useObs.map((o) => o.coord);
  const lohCount = useObs.filter((o) => o.isLoh).length;

  if (useObs.length < 4) {
    return {
      estimatedPloidy: null,
      isMitoticRecomb: false,
      expectedPloidy,
      totalInformativeSNPs: useObs.length,
      lohCount,
      swapCount: 0,
      usedCoords,
      candidateCoords,
      confidence: 0,
      looStability: 0,
      outlierCoords: [],
      snpDetails: [],
      candidateScores: [],
    };
  }

  const fullEval = evaluatePloidyOnObs(useObs, candidates, expectedPloidy, 4);
  const refPloidy = fullEval.estimatedPloidy ?? fullEval.topPloidyFallback;

  // Exact Leave-One-Out (Jackknife) stability & per-site influence diagnostics
  let concordantLoo = 0;
  let swapCount = 0;
  const snpDetails: PloidySnpDiagnostic[] = [];
  const outlierCoords: number[] = [];

  for (let i = 0; i < useObs.length; i++) {
    const obs = useObs[i];
    const subObs = useObs.filter((_, j) => j !== i);
    const looEval = evaluatePloidyOnObs(subObs, candidates, expectedPloidy, Math.min(4, subObs.length));
    if (fullEval.estimatedPloidy !== null && looEval.estimatedPloidy === fullEval.estimatedPloidy) {
      concordantLoo++;
    }

    const anchorPloidy = looEval.estimatedPloidy ?? refPloidy;
    const useMrTargets =
      anchorPloidy === expectedPloidy &&
      (looEval.isMitoticRecomb || fullEval.isMitoticRecomb);
    const hasCtl = obs.muCtl !== null;
    const targets = getDirectedTargetsForCandidate(
      anchorPloidy,
      expectedPloidy,
      obs.muCtl,
      useMrTargets
    );
    const dist = minDistToDirectedTargets(hasCtl ? obs.fSmp : obs.mm, targets, hasCtl);
    const residualZ = dist / obs.sigmaCtl;
    const looMarginDelta = looEval.normMargin - fullEval.normMargin;

    const flipsCall =
      fullEval.estimatedPloidy !== looEval.estimatedPloidy && looMarginDelta > 0.05;
    const isOutlier =
      residualZ > 2.2 || (residualZ > 1.5 && (looMarginDelta > 0.12 || flipsCall));

    const isAlleleSwap =
      !obs.isLoh &&
      obs.muCtl !== null &&
      ((obs.fSmp >= 0.58 && obs.fSmp - obs.muCtl > 0.16) ||
        (fullEval.isMitoticRecomb && Math.abs(obs.fSmp - obs.muCtl) > 0.16));

    if (isAlleleSwap) swapCount++;
    if (isOutlier) outlierCoords.push(obs.coord);
    snpDetails.push({
      coord: obs.coord,
      mm: obs.mm,
      directedFreq: obs.muCtl !== null ? obs.fSmp : undefined,
      muCtl: obs.muCtl,
      sigmaCtl: obs.sigmaCtl,
      weight: obs.weight,
      residualZ,
      looPloidy: looEval.estimatedPloidy,
      looMarginDelta,
      isOutlier,
      isLoh: obs.isLoh,
      isAlleleSwap,
    });
  }

  const looStability =
    fullEval.estimatedPloidy !== null && useObs.length > 0
      ? concordantLoo / useObs.length
      : 0;

  if (fullEval.estimatedPloidy === null) {
    return {
      estimatedPloidy: null,
      isMitoticRecomb: false,
      expectedPloidy,
      totalInformativeSNPs: useObs.length,
      lohCount,
      swapCount,
      usedCoords,
      candidateCoords,
      confidence: 0,
      looStability: 0,
      outlierCoords,
      snpDetails,
      candidateScores: fullEval.candidateScores,
    };
  }

  const ranked = fullEval.candidateScores
    .filter((c) => c.accuracy >= 0.6 && !c.disqualifiedByNestedGate)
    .sort((a, b) => b.likelihood - a.likelihood);
  const best = ranked[0];
  const second = ranked[1];
  const marginBonus = second
    ? Math.min(0.25, Math.max(0, (best.likelihood - second.likelihood) * 0.05))
    : 0.2;
  const rawConf = Math.min(1, Math.max(0, best.accuracy * 0.75 + marginBonus));
  const confidence = Math.min(1, Math.max(0, rawConf * (0.65 + 0.35 * looStability)));

  return {
    estimatedPloidy: fullEval.estimatedPloidy,
    isMitoticRecomb: fullEval.isMitoticRecomb,
    expectedPloidy,
    totalInformativeSNPs: useObs.length,
    lohCount,
    swapCount,
    usedCoords,
    candidateCoords,
    confidence,
    looStability,
    outlierCoords,
    snpDetails,
    candidateScores: fullEval.candidateScores,
  };
}

export function estimatePloidyForRead(
  rd: AlignedRead,
  t5 = 40,
  t3 = 30,
  mmin = 0.15,
  expectedPloidy?: number,
  cleanMask?: Uint8Array,
  controlReads?: AlignedRead[],
  controlMasks?: Record<string, Uint8Array>
): number | null {
  return diagnosePloidyForRead(rd, {
    t5,
    t3,
    mmin,
    expectedPloidy,
    cleanMask,
    controlReads,
    controlMasks,
  }).estimatedPloidy;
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
          if (Number.isFinite(prev) && c - prev >= 2) gaps.push({ start: prev + 1, len: c - prev - 1 });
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
  // Cutoff per sample: half of smallest expected allele ratio 1/ploidy (min 10%), or custom %
  const cutPerSample = activeSamples.map((s) =>
    settings.mafMode === 'auto'
      ? Math.max(10, 50 / Math.max(1, s.ploidy || 2))
      : settings.mafCut * 100
  );

  const explicitCtl = activeSamples.map((s) => s.ctl);
  const hasCtl = explicitCtl.some(Boolean);
  const ctlMask = hasCtl ? explicitCtl : activeSamples.map(() => true);

  const M: Float32Array[] = Array.from({ length: nr }, () => new Float32Array(L).fill(NaN));
  const MN: string[][] = Array.from({ length: nr }, () => new Array<string>(L).fill(''));
  const altPerCol = new Array<'A' | 'C' | 'G' | 'T'>(L).fill('A');

  const getColCh = (r: number, j: number, b: 'A' | 'C' | 'G' | 'T') =>
    b === 'A' ? sigA[r][j] : b === 'C' ? sigC[r][j] : b === 'G' ? sigG[r][j] : sigT[r][j];

  for (let j = 0; j < L; j++) {
    const maj = sm.major[j];
    const refB: 'A' | 'C' | 'G' | 'T' =
      maj === 'A' || maj === 'C' || maj === 'G' || maj === 'T' ? maj : 'A';

    // 1. Prioritize non-REF channels backed by actual above-cutoff or primary-call evidence in ANY
    //    active sample (so de novo mutations in non-CTRL samples are not masked by CTRL noise),
    //    while preventing sub-threshold background crosstalk across many WT samples from outvoting CTRL.
    const evidCount = { A: 0, C: 0, G: 0, T: 0 };
    const evidFracSum = { A: 0, C: 0, G: 0, T: 0 };
    const ctlEvidCount = { A: 0, C: 0, G: 0, T: 0 };
    const ctlSums = { A: 0, C: 0, G: 0, T: 0 };
    const allSums = { A: 0, C: 0, G: 0, T: 0 };

    for (let r = 0; r < nr; r++) {
      const callB = B[r][j];
      if (callB === '' || callB === '-') continue;

      const sA = sigA[r][j];
      const sC = sigC[r][j];
      const sG = sigG[r][j];
      const sT = sigT[r][j];
      allSums.A += sA;
      allSums.C += sC;
      allSums.G += sG;
      allSums.T += sT;
      if (ctlMask[r]) {
        ctlSums.A += sA;
        ctlSums.C += sC;
        ctlSums.G += sG;
        ctlSums.T += sT;
      }

      const tot4 = sA + sC + sG + sT;
      const sRef = getColCh(r, j, refB);
      for (const b of BASES) {
        if (b === refB) continue;
        const sCand = getColCh(r, j, b);
        const pairRatio = sRef + sCand > 0 ? (sCand / (sRef + sCand)) * 100 : 0;
        const totRatio = tot4 > 0 ? (sCand / tot4) * 100 : 0;
        const isPrimary = callB === b;
        const isMixed = pairRatio >= cutPerSample[r] && totRatio >= cutPerSample[r] * 0.5;
        if (isPrimary || isMixed) {
          evidCount[b]++;
          evidFracSum[b] += isPrimary && tot4 === 0 ? 1 : totRatio / 100;
          if (ctlMask[r]) ctlEvidCount[b]++;
        }
      }
    }

    let altB: 'A' | 'C' | 'G' | 'T' = refB === 'A' ? 'C' : 'A';
    const hasAnyEvidence = BASES.some((b) => b !== refB && evidCount[b] > 0);

    if (hasAnyEvidence) {
      let bestScore = -1;
      for (const b of BASES) {
        if (b === refB || evidCount[b] === 0) continue;
        const sc = evidCount[b] * 100 + evidFracSum[b] * 10 + ctlEvidCount[b] * 0.1;
        if (sc > bestScore) {
          bestScore = sc;
          altB = b;
        }
      }
    } else {
      const ctlNonRefTotal = BASES.reduce(
        (acc, b) => (b === refB ? acc : acc + ctlSums[b]),
        0
      );
      const fallbackSums = ctlNonRefTotal > 0 ? ctlSums : allSums;
      let bestAltSum = -1;
      for (const b of BASES) {
        if (b !== refB && fallbackSums[b] > bestAltSum) {
          bestAltSum = fallbackSums[b];
          altB = b;
        }
      }
    }
    altPerCol[j] = altB;

    for (let r = 0; r < nr; r++) {
      const callB = B[r][j];
      if (callB === '') continue;

      let sampleAlt = altB;
      if (callB !== '-') {
        const tot4 = sigA[r][j] + sigC[r][j] + sigG[r][j] + sigT[r][j];
        const sRef = getColCh(r, j, refB);
        let bestSampleSig = getColCh(r, j, altB);
        for (const b of BASES) {
          if (b === refB || b === altB) continue;
          const sCand = getColCh(r, j, b);
          const pairRatio = sRef + sCand > 0 ? (sCand / (sRef + sCand)) * 100 : 0;
          const totRatio = tot4 > 0 ? (sCand / tot4) * 100 : 0;
          const hasOwnEvidence =
            callB === b || (pairRatio >= cutPerSample[r] && totRatio >= cutPerSample[r] * 0.5);
          if (hasOwnEvidence && sCand > bestSampleSig) {
            bestSampleSig = sCand;
            sampleAlt = b;
          }
        }
      }

      const sRef = getColCh(r, j, refB);
      const sAlt = getColCh(r, j, sampleAlt);
      if (sRef + sAlt > 0) {
        M[r][j] = (sAlt / (sRef + sAlt)) * 100;
        MN[r][j] = sampleAlt;
      }
    }
  }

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
    const extraMixedAlleles = new Set<'A' | 'C' | 'G' | 'T'>();

    for (let r = 0; r < nr; r++) {
      const val = M[r][j];
      let sampleIsMulti = false;
      if (Number.isFinite(val)) {
        if (val > maxMaf) maxMaf = val;
        const mn = MN[r][j];
        if (
          val >= cutPerSample[r] &&
          (mn === 'A' || mn === 'C' || mn === 'G' || mn === 'T') &&
          mn !== maj
        ) {
          extraMixedAlleles.add(mn);
        }
        if (val >= cutPerSample[r] && val <= 100 - cutPerSample[r]) {
          sampleIsMulti = true;
        }
      }

      // Also capture secondary peak when primary call itself differs from maj/REF (e.g. FASTA=C, CTRL=A, Sample=A/G)
      const callB = B[r][j];
      if (
        (callB === 'A' || callB === 'C' || callB === 'G' || callB === 'T') &&
        callB !== maj
      ) {
        const sPrim = getColCh(r, j, callB);
        if (sPrim > 0) {
          for (const b2 of BASES) {
            if (b2 === callB || b2 === maj) continue;
            const sSec = getColCh(r, j, b2);
            if (sSec > 0 && (sSec / (sPrim + sSec)) * 100 >= cutPerSample[r]) {
              sampleIsMulti = true;
              extraMixedAlleles.add(b2);
            }
          }
        }
      }

      if (sampleIsMulti) nMulti++;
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
    if (settings.detectMixed && nMulti > 0) {
      types.add('SNP'); // secondary peak = base substitution signal
      for (const b of extraMixedAlleles) {
        if (!nonRefAlleles.includes(b)) nonRefAlleles.push(b);
      }
    }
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

  const keepMask: Record<string, Uint8Array> = {};
  activeSamples.forEach((s, r) => {
    baseMatrix[s.id] = B[r];
    ratioMatrix[s.id] = M[r];
    minorMatrix[s.id] = MN[r];
    insMatrix[s.id] = INS[r];
    keepMask[s.id] = Uint8Array.from(B[r], (b) => (b !== '' ? 1 : 0));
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
    keepMask,
  };
}

/**
 * Collect left-aligned DEL and INS candidate haplotypes from a first-pass VariantResult
 * so reads carrying those alleles can be consistently placed in a second alignment pass.
 */
export function collectIndelHaplotypes(
  vr: VariantResult,
  bundle: AlignmentBundle
): IndelHaplotype[] {
  if (!bundle.hasRef || !bundle.refSeq || bundle.refSeq.length === 0) {
    return [];
  }
  const refSeq = bundle.refSeq;
  const refStart = bundle.refStart;
  const out: IndelHaplotype[] = [];
  const seen = new Set<string>();

  for (const site of vr.sites) {
    const toks = String(site.alt || '')
      .split('/')
      .map((t) => t.trim())
      .filter(Boolean);
    const foundInsLens = new Set<number>();

    for (const tok of toks) {
      if (tok === '-' && (site.type === 'DEL' || site.type === 'MIX')) {
        const norm = leftAlignDeletion(refSeq, refStart, site.pos, 1);
        const key = `DEL:${norm.pos}:${norm.len}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push({ kind: 'DEL', pos: norm.pos, len: norm.len });
        }
      } else {
        const dm = /^del\s+(\d+)\s*bp(\?)?$/i.exec(tok);
        if (dm) {
          const len = parseInt(dm[1], 10);
          const isPutative = Boolean(dm[2]);
          if (len > 0 && !(isPutative && site.type === 'MIX' && len === 1)) {
            const norm = leftAlignDeletion(refSeq, refStart, site.pos, len);
            const key = `DEL:${norm.pos}:${norm.len}`;
            if (!seen.has(key)) {
              seen.add(key);
              out.push({ kind: 'DEL', pos: norm.pos, len: norm.len });
            }
          }
        }
      }
    }

    const col = site.pos - vr.cmin;
    if (col >= 0 && col < vr.L && (site.type === 'INS' || site.type === 'MIX')) {
      for (const [sid, insArr] of Object.entries(vr.insMatrix)) {
        if (insArr[col] !== 1) continue;
        const rd = bundle.reads[sid];
        if (!rd || !rd.ok) continue;
        const at = rd.coord.indexOf(site.pos);
        if (at < 0) continue;
        const seq: BaseChar[] = [];
        for (let i = at + 1; i < rd.coord.length && rd.coord[i] === NO_COORD; i++) {
          const b = rd.p1[i];
          seq.push(b === 'A' || b === 'C' || b === 'G' || b === 'T' ? b : 'N');
        }
        if (seq.length > 0) {
          foundInsLens.add(seq.length);
          const norm = leftAlignInsertion(refSeq, refStart, site.pos, seq);
          const key = `INS:${norm.pos}:${norm.seq.join('')}`;
          if (!seen.has(key)) {
            seen.add(key);
            out.push({ kind: 'INS', pos: norm.pos, seq: norm.seq });
          }
        }
      }
    }

    // Fallback for partial-indel `ins Nbp?` sites whose raw NO_COORD run sat inside the frameshift mask
    for (const tok of toks) {
      const im = /^ins\s+(\d+)\s*bp(\?)?$/i.exec(tok);
      if (!im) continue;
      const insLen = parseInt(im[1], 10);
      const isPutative = Boolean(im[2]);
      if (insLen <= 0 || (isPutative && site.type === 'MIX' && insLen === 1)) continue;
      if (foundInsLens.has(insLen)) continue;

      for (const rd of Object.values(bundle.reads)) {
        if (!rd.ok || rd.alnEnd < rd.alnStart) continue;
        let anchor = NaN;
        let runStart = -1;
        let runLen = 0;
        for (let i = rd.alnStart; i <= rd.alnEnd + 1; i++) {
          const c = i <= rd.alnEnd ? rd.coord[i] : 0;
          if (i <= rd.alnEnd && c === NO_COORD) {
            if (runLen === 0) runStart = i;
            runLen++;
          } else {
            if (
              runLen === insLen &&
              Number.isFinite(anchor) &&
              Math.abs(anchor - site.pos) <= 30
            ) {
              const seq: BaseChar[] = [];
              for (let k = runStart; k < runStart + runLen; k++) {
                const b = rd.p1[k];
                seq.push(b === 'A' || b === 'C' || b === 'G' || b === 'T' ? b : 'N');
              }
              const norm = leftAlignInsertion(refSeq, refStart, anchor, seq);
              const key = `INS:${norm.pos}:${norm.seq.join('')}`;
              if (!seen.has(key)) {
                seen.add(key);
                out.push({ kind: 'INS', pos: norm.pos, seq: norm.seq });
              }
            }
            runLen = 0;
            if (i <= rd.alnEnd) anchor = c;
          }
        }
      }
    }
  }

  return out;
}
