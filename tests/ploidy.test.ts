import { describe, it, expect } from 'vitest';
import { AlignedRead, BaseChar } from '../src/types/sanger';
import { diagnosePloidyForRead, estimatePloidyForRead } from '../src/core/variantCaller';

function makeMockRead(
  id: string,
  len: number,
  snpMap: Record<number, number>,
  opts: { flipped?: boolean; scale?: number } = {}
): AlignedRead {
  const scale = opts.scale ?? 1000;
  const p1: BaseChar[] = new Array(len).fill('A');
  const p2: BaseChar[] = new Array(len).fill('A');
  const coord = new Int32Array(len);
  const sigA = new Float32Array(len);
  const sigC = new Float32Array(len);
  const sigG = new Float32Array(len);
  const sigT = new Float32Array(len);
  const s1 = new Float32Array(len);
  const peakPos = new Float64Array(len);

  for (let i = 0; i < len; i++) {
    coord[i] = i + 1;
    peakPos[i] = i * 10;
    const mm = snpMap[i] ?? 0;
    const major = scale * (1 - mm);
    const minor = scale * mm;
    sigA[i] = major;
    sigC[i] = minor;
    s1[i] = Math.max(major, minor);
    p1[i] = minor > major ? 'C' : 'A';
  }

  return {
    id,
    fileName: `${id}.ab1`,
    p1,
    p2,
    trace: { A: sigA, C: sigC, G: sigG, T: sigT },
    peakPos,
    sig: { A: sigA, C: sigC, G: sigG, T: sigT },
    s1,
    ok: true,
    flipped: Boolean(opts.flipped),
    coord,
    ident: 1,
    ncol: len,
    alnStart: 0,
    alnEnd: len - 1,
  };
}

describe('Multi-Control Ploidy Estimation (diagnosePloidyForRead / estimatePloidyForRead)', () => {
  const snpPos = [60, 80, 100, 120, 140, 160, 180, 200];

  it('1. Control 3x / Sample 3x -> estimates 3x', () => {
    const ctlSnps = Object.fromEntries(snpPos.map((p) => [p, 0.33]));
    const ctl1 = makeMockRead('ctl1', 260, ctlSnps);
    const ctl2 = makeMockRead('ctl2', 260, ctlSnps);
    const smp = makeMockRead('smp', 260, Object.fromEntries(snpPos.map((p) => [p, 0.34])));
    const res = estimatePloidyForRead(smp, 40, 30, 0.15, 3, undefined, [ctl1, ctl2]);
    expect(res).toBe(3);
  });

  it('2. Control 3x / Sample 2x -> estimates 2x', () => {
    const ctl1 = makeMockRead('ctl1', 260, Object.fromEntries(snpPos.map((p) => [p, 0.33])));
    const ctl2 = makeMockRead('ctl2', 260, Object.fromEntries(snpPos.map((p) => [p, 0.33])));
    const smp = makeMockRead('smp', 260, Object.fromEntries(snpPos.map((p) => [p, 0.49])));
    const res = estimatePloidyForRead(smp, 40, 30, 0.15, 3, undefined, [ctl1, ctl2]);
    expect(res).toBe(2);
  });

  it('3. Control 3x / Sample 4x -> estimates 4x', () => {
    const ctl1 = makeMockRead('ctl1', 260, Object.fromEntries(snpPos.map((p) => [p, 0.33])));
    const ctl2 = makeMockRead('ctl2', 260, Object.fromEntries(snpPos.map((p) => [p, 0.33])));
    const smp = makeMockRead('smp', 260, Object.fromEntries(snpPos.map((p) => [p, 0.25])));
    const res = estimatePloidyForRead(smp, 40, 30, 0.15, 3, undefined, [ctl1, ctl2]);
    expect(res).toBe(4);
  });

  it('4. Control 3x / Sample 3x with natural haplotype/dye bias -> still estimates 3x', () => {
    const biasedCtl = Object.fromEntries(snpPos.map((p, idx) => [p, idx % 2 === 0 ? 0.29 : 0.37]));
    const ctl1 = makeMockRead('ctl1', 260, biasedCtl);
    const ctl2 = makeMockRead('ctl2', 260, biasedCtl);
    const smp = makeMockRead('smp', 260, biasedCtl);
    const res = estimatePloidyForRead(smp, 40, 30, 0.15, 3, undefined, [ctl1, ctl2]);
    expect(res).toBe(3);
  });

  it('5. Insufficient SNPs (< 4) -> returns null', () => {
    const smp = makeMockRead('smp', 260, { 60: 0.33, 80: 0.33, 100: 0.33 });
    expect(estimatePloidyForRead(smp, 40, 30, 0.15, 3)).toBeNull();
  });

  it('6. Isolated SNPs excluded by cleanMask -> returns null', () => {
    const smp = makeMockRead('smp', 260, Object.fromEntries(snpPos.map((p) => [p, 0.33])));
    const cleanMask = new Uint8Array(260).fill(1);
    // Mask out all but 2 SNPs (e.g. INDEL frameshift)
    for (let i = 90; i < 260; i++) cleanMask[i] = 0;
    expect(estimatePloidyForRead(smp, 40, 30, 0.15, 3, cleanMask)).toBeNull();
  });

  it('7. 3x sample with 1 outlier near 1/6 -> not misclassified as 6x', () => {
    const mostly3x = makeMockRead('smp', 260, {
      60: 0.33,
      80: 0.33,
      100: 0.33,
      120: 0.33,
      140: 0.33,
      160: 0.33,
      180: 0.33,
      200: 0.17,
    });
    const diag = diagnosePloidyForRead(mostly3x, { expectedPloidy: 3 });
    expect(diag.estimatedPloidy).toBe(3);
  });

  it('8. Local CNV / unstable WT control SNPs excluded by MAD', () => {
    const ctl1 = makeMockRead('ctl1', 260, Object.fromEntries(snpPos.map((p) => [p, 0.33])));
    // ctl2 has wildly different MAF at all positions (MAD > 0.06) -> excluded
    const ctl2 = makeMockRead('ctl2', 260, Object.fromEntries(snpPos.map((p) => [p, 0.18])));
    const smp = makeMockRead('smp', 260, Object.fromEntries(snpPos.map((p) => [p, 0.33])));
    const diag = diagnosePloidyForRead(smp, { expectedPloidy: 3, controlReads: [ctl1, ctl2] });
    expect(diag.totalInformativeSNPs).toBe(8);
  });

  it('9. Different signal depth/scale between Control and Sample -> still estimates 3x', () => {
    const ctl1 = makeMockRead('ctl1', 260, Object.fromEntries(snpPos.map((p) => [p, 0.33])), { scale: 4000 });
    const smp = makeMockRead('smp', 260, Object.fromEntries(snpPos.map((p) => [p, 0.33])), { scale: 600 });
    const res = estimatePloidyForRead(smp, 40, 30, 0.15, 3, undefined, [ctl1]);
    expect(res).toBe(3);
  });

  it('10. Sequencing noise / allele-specific bias below 60% accuracy -> returns null', () => {
    const noisy = makeMockRead('smp', 260, {
      60: 0.16,
      80: 0.28,
      100: 0.31,
      120: 0.44,
      140: 0.47,
      160: 0.19,
      180: 0.29,
      200: 0.45,
    });
    expect(estimatePloidyForRead(noisy, 40, 30, 0.15, 3)).toBeNull();
  });

  it('11. Nested ploidy gate (2x vs 4x) & LOO outlier flagging on single 1/4 artifact', () => {
    const pos10 = [50, 65, 80, 95, 110, 125, 140, 155, 170, 185];
    const map: Record<number, number> = Object.fromEntries(pos10.map((p) => [p, 0.49]));
    map[185] = 0.25; // single 1/4-like outlier
    const read2x = makeMockRead('smp2x', 260, map);
    const diag = diagnosePloidyForRead(read2x, { expectedPloidy: 2 });
    expect(diag.estimatedPloidy).toBe(2);
    const score4x = diag.candidateScores.find((c) => c.ploidy === 4);
    expect(score4x?.disqualifiedByNestedGate).toBeTruthy();
    expect(diag.outlierCoords).toContain(185 + 1); // coord is i + 1
  });

  it('12. True 6x sample with sufficient 6x-exclusive ratios (1/6 and 3/6) passes nested gate', () => {
    const true6x = makeMockRead('smp6x', 260, {
      60: 0.167,
      80: 0.167,
      100: 0.167,
      120: 0.333,
      140: 0.333,
      160: 0.333,
      180: 0.50,
      200: 0.50,
    });
    const diag = diagnosePloidyForRead(true6x, { expectedPloidy: 3 });
    expect(diag.estimatedPloidy).toBe(6);
    expect(diag.looStability).toBe(1);
  });

  it('13. Control 3x -> Sample 2x with LOH (Het in CTRL -> Hom in Sample) retains all 9 sites and penalizes 4x/5x', () => {
    const pos9 = [50, 65, 80, 95, 110, 125, 140, 155, 170];
    const ctl = makeMockRead('ctl3x', 260, Object.fromEntries(pos9.map((p) => [p, 0.33])));
    // 5 LOH sites (mm = 0.01) + 4 retained heterozygous sites (mm = 0.48)
    const smpMap: Record<number, number> = {
      50: 0.01,
      65: 0.015,
      80: 0.48,
      95: 0.47,
      110: 0.01,
      125: 0.48,
      140: 0.49,
      155: 0.02,
      170: 0.01,
    };
    const smp2x = makeMockRead('del2x', 260, smpMap);
    const diag = diagnosePloidyForRead(smp2x, { expectedPloidy: 3, controlReads: [ctl] });
    expect(diag.estimatedPloidy).toBe(2);
    expect(diag.totalInformativeSNPs).toBe(9);
    expect(diag.lohCount).toBe(5);
    const sc2 = diag.candidateScores.find((c) => c.ploidy === 2)!;
    const sc4 = diag.candidateScores.find((c) => c.ploidy === 4)!;
    expect(sc2.accuracy).toBe(1);
    expect(sc4.accuracy).toBeLessThan(0.5); // 4x cannot explain LOH sites
  });

  it('14. Control 3x -> Sample 2x where < 4 sites remain Het (e.g. 5 LOH + 2 Het) is rescued by LOH evidence', () => {
    const pos7 = [55, 75, 95, 115, 135, 155, 175];
    const ctl = makeMockRead('ctl3x', 260, Object.fromEntries(pos7.map((p) => [p, 0.33])));
    const smp2x = makeMockRead('del2x_heavy_loh', 260, {
      55: 0.01,
      75: 0.01,
      95: 0.49,
      115: 0.02,
      135: 0.01,
      155: 0.48,
      175: 0.01,
    });
    const diag = diagnosePloidyForRead(smp2x, { expectedPloidy: 3, controlReads: [ctl] });
    expect(diag.totalInformativeSNPs).toBe(7);
    expect(diag.lohCount).toBe(5);
    expect(diag.estimatedPloidy).toBe(2);
  });

  it('15. Control 3x -> Sample 3x with Mitotic Recombination (copy-neutral LOH + 1:2 -> 2:1 allele swap) estimates 3x [MR]', () => {
    const pos9 = [50, 65, 80, 95, 110, 125, 140, 155, 170];
    // WT 3x (A1, A2, A3): minor allele fraction ~0.33-0.42 (including one dye-biased site at 170: 0.42)
    const ctlMap: Record<number, number> = {
      50: 0.34,
      65: 0.33,
      80: 0.35,
      95: 0.32,
      110: 0.35,
      125: 0.34,
      140: 0.32,
      155: 0.33,
      170: 0.42, // dye-biased 1:2 site -> when swapped to 2:1, directed C/(A+C) becomes 4*0.42/(1+3*0.42) ≈ 0.743
    };
    const ctl = makeMockRead('ctl3x', 260, ctlMap);
    // MR 3x (A1, A2, A2: lost A3 & gained A2):
    // - 2 sites on A3 become LOH (f ≈ 0.02)
    // - 2 sites on A1 stay 1:2 (f ≈ 0.33)
    // - 5 sites on A2 swap to 2:1 (directed C/(A+C) ≈ 0.67, or 0.74 at dye-biased site 170)
    const mrSample = makeMockRead('mr3x', 260, {
      50: 0.66,  // swapped 2:1
      65: 0.67,  // swapped 2:1
      80: 0.02,  // copy-neutral LOH
      95: 0.015, // copy-neutral LOH
      110: 0.68, // swapped 2:1
      125: 0.33, // unchanged 1:2
      140: 0.32, // unchanged 1:2
      155: 0.67, // swapped 2:1
      170: 0.74, // swapped 2:1 with dye-odds shift (folded mm = 0.26!)
    });
    const diag = diagnosePloidyForRead(mrSample, { expectedPloidy: 3, controlReads: [ctl] });
    expect(diag.estimatedPloidy).toBe(3);
    expect(diag.isMitoticRecomb).toBe(true);
    expect(diag.lohCount).toBe(2);
    expect(diag.swapCount).toBe(5);
    expect(diag.looStability).toBe(1);
  });
});
