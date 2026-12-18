import { describe, it, expect } from 'vitest';
import { makeAb1, randSeq, rc } from './fixtures/simulate';
import { toScf } from './fixtures/scfWriter';
import { parseTraceBuffer } from '../src/core/traceFile';
import { alignAllReads, parseFastaReference } from '../src/core/aligner';
import { callVariants } from '../src/core/variantCaller';
import { NO_COORD } from '../src/types/sanger';
import { generateVcfContent } from '../src/utils/localDbAndVcf';
import { deduplicateIncomingFiles } from '../src/utils/fileDeduplicator';
import { resolveBaseCallPair } from '../src/utils/baseCallDisplay';

const S = (id: string) => ({ id, file: id, name: id, use: true, sel: false, ctl: false, ploidy: 2, ploidyEst: null } as any);
const settings: any = { detectMixed: true, mafMode: 'auto', mafCut: 0.2, trim5: 40, trim3: 30, minFrac: 0.1, detectIndel: true };
const ref = randSeq(700, 3);
const fa = (s: string) => `>ref\n${s.match(/.{1,60}/g)!.join('\n')}\n`;
const load = (m: Record<string, string>) =>
  Object.fromEntries(Object.entries(m).map(([k, v]) => [k, parseTraceBuffer(makeAb1(v), k, k + '.ab1')]));
const run = (cores: any, withRef = true) => {
  const al = alignAllReads(cores, withRef ? parseFastaReference(fa(ref)) : null);
  return { al, vr: callVariants(al, Object.keys(cores).map(S), settings) };
};
const desc = (vr: any) => vr.sites.map((s: any) => `${s.pos}:${s.type}`);

describe('parsers', () => {
  it('ABIF round trip incl. Phred (PCON)', () => {
    const b = ref.slice(0, 200);
    const c = parseTraceBuffer(makeAb1(b, {}, { withPcon: true }), 'x', 'x.ab1');
    expect(c.p1.join('')).toBe(b);
    expect(c.qual?.[0]).toBe(40);
  });
  it.each(['3.00', '2.90'] as const)('SCF v%s decodes identically to its source', (ver) => {
    const a = parseTraceBuffer(makeAb1(ref.slice(0, 250), {}, { withPcon: true }), 'x', 'x.ab1');
    const s = parseTraceBuffer(toScf(a, ver), 'y', 'y.scf');
    expect(s.p1.join('')).toBe(a.p1.join(''));
    expect(Array.from(s.qual!)).toEqual(Array.from(a.qual!));
    expect(Array.from(s.trace.G)).toEqual(Array.from(a.trace.G));
  });
  it('rejects garbage / truncated files with a clear message', () => {
    expect(() => parseTraceBuffer(new Uint8Array(300).buffer, 'x', 'x')).toThrow(/ABIF or SCF/);
    const a = parseTraceBuffer(makeAb1(ref.slice(0, 250)), 'x', 'x');
    expect(() => parseTraceBuffer(toScf(a, '3.00').slice(0, 2000), 'x', 'x.scf')).toThrow(/Truncated/);
  });
});

describe('alignment + variants (reference axis)', () => {
  it('forward + reverse read, homozygous SNP', () => {
    const snp = ref.slice(0, 300) + (ref[300] === 'A' ? 'G' : 'A') + ref.slice(301);
    const { al, vr } = run(load({ f: snp.slice(150, 450), r: rc(snp.slice(200, 500)) }));
    expect(al.reads.f.flipped).toBe(false);
    expect(al.reads.r.flipped).toBe(true);
    expect(desc(vr)).toEqual(['301:SNP']);
  });
  it('3 bp deletion', () => {
    const mut = ref.slice(0, 300) + ref.slice(303);
    expect(desc(run(load({ a: mut.slice(150, 440), b: mut.slice(160, 450) })).vr)).toEqual(['301:DEL']);
  });
  it('2 bp insertion', () => {
    const mut = ref.slice(0, 301) + 'GT' + ref.slice(301);
    expect(desc(run(load({ a: mut.slice(150, 440), b: mut.slice(160, 450) })).vr)).toEqual(['301:INS']);
  });
  it('read overhanging the reference start creates NO false insertion', () => {
    const short = ref.slice(100, 400);
    const cores = load({ a: ref.slice(40, 340), b: ref.slice(40, 340) });
    const al = alignAllReads(cores, parseFastaReference(fa(short)));
    expect(Array.from(al.reads.a.coord).filter((c) => c === NO_COORD).length).toBe(0);
    const vr = callVariants(al, ['a', 'b'].map(S), settings);
    expect(vr.sites).toEqual([]);
  });
});

describe('alignment (consensus axis, no reference)', () => {
  it('staggered perfect reads: no false sites, 1-based coordinates', () => {
    const cores = load({ a: ref.slice(200, 500), b: ref.slice(100, 400), c: ref.slice(0, 300), d: ref.slice(50, 350) });
    const { al, vr } = run(cores, false);
    expect(al.refStart).toBe(1);
    expect(vr.cmin).toBeGreaterThanOrEqual(1);
    expect(vr.sites).toEqual([]);
  });
});

describe('MIX definition (>=2 variant TYPES at one site)', () => {
  it('SNP in one sample + deletion in another at the same site => MIX', () => {
    const del = ref.slice(0, 300) + ref.slice(301); // 1bp del at coord 301
    const snp = ref.slice(0, 300) + (ref[300] === 'A' ? 'G' : 'A') + ref.slice(301);
    const { vr } = run(load({ d1: del.slice(150, 440), d2: del.slice(160, 450), s1: snp.slice(150, 450), s2: snp.slice(160, 450) }));
    const site = vr.sites.find((s) => s.pos === 301)!;
    expect(site.type).toBe('MIX');
  });
  it('two different substituted bases are still SNP, not MIX', () => {
    const mk = (b: string) => ref.slice(0, 300) + b + ref.slice(301);
    const others = [...'ACGT'].filter((x) => x !== ref[300]);
    const { vr } = run(load({ p: mk(others[0]).slice(150, 450), q: mk(others[1]).slice(150, 450), r: mk(others[0]).slice(160, 460) }));
    expect(vr.sites.find((s) => s.pos === 301)?.type).toBe('SNP');
  });
});

describe('file de-duplication', () => {
  it('re-adding an identical file is skipped', async () => {
    const f = () => new File([new Uint8Array([1, 2, 3, 4, 5])], 's1.ab1');
    const r1 = await deduplicateIncomingFiles([{ file: f() }], [], {});
    const meta = r1.accepted.map((a, i) => ({ id: 'i' + i, file: a.file.name, name: a.displayName, contentHash: a.contentHash || undefined } as any));
    const r2 = await deduplicateIncomingFiles([{ file: f() }], meta, { i0: 5 });
    expect(r2.accepted.length).toBe(0);
    expect(r2.skippedDuplicateCount).toBe(1);
  });
});

describe('Phred / alignment-evidence handling', () => {
  it('a real SNP with low Phred (het-like) is still called', () => {
    const snp = ref.slice(0, 300) + (ref[300] === 'A' ? 'G' : 'A') + ref.slice(301);
    const mk = (s: string) => parseTraceBuffer(makeAb1(s, {}, { withPcon: true }), 'x', 'x.ab1');
    const cores = { f: mk(snp.slice(150, 450)), g: mk(snp.slice(160, 460)) } as any;
    cores.f.qual[150] = 11; cores.g.qual[140] = 12; // low Q exactly at the SNP
    const al = alignAllReads(cores, parseFastaReference(fa(ref)));
    expect(callVariants(al, ['f', 'g'].map(S), settings).sites.map((s) => s.pos)).toEqual([301]);
  });
  it('aligned block is reported and excludes extrapolated overhang', () => {
    const cores = load({ a: ref.slice(40, 340), b: ref.slice(40, 340) });
    const al = alignAllReads(cores, parseFastaReference(fa(ref.slice(100, 400))));
    expect(al.reads.a.alnStart).toBeGreaterThanOrEqual(55); // ~60 bases hang off the reference start
    expect(al.reads.a.coord[al.reads.a.alnStart]).toBe(1);
  });
});

describe('mixed (partial) deletion seen from both sides is reported as one consistent event', () => {
  // 5 bp deletion allele at ref idx 300..304 in a mixed template.
  // normal-major reads: called bases = normal allele, 33% of signal = deleted allele
  // deleted-major reads: called bases = deleted allele (explicit gap on alignment), 46% = normal allele
  const K = 5, POS = 300;
  const normal = ref;
  const deleted = ref.slice(0, POS) + ref.slice(POS + K);
  const mkNormalMajor = (from: number, to: number, f: number) => {
    const sec: Record<number, [string, number]> = {};
    for (let i = from; i < to; i++) if (i >= POS && i + K < ref.length && normal[i + K] !== normal[i]) sec[i - from] = [normal[i + K], f];
    return makeAb1(normal.slice(from, to), sec);
  };
  const mkDeletedMajor = (from: number, to: number, f: number) => {
    const sec: Record<number, [string, number]> = {};
    for (let i = from; i < to; i++) if (i >= POS && deleted[i] !== normal[i]) sec[i - from] = [normal[i], f];
    return makeAb1(deleted.slice(from, to), sec);
  };
  it('reference axis: all samples -> one DEL event at the same breakpoint', () => {
    const cores = Object.fromEntries(
      Object.entries({ n1: mkNormalMajor(150, 450, 0.33), n2: mkNormalMajor(155, 455, 0.33), d1: mkDeletedMajor(150, 445, 0.46), d2: mkDeletedMajor(152, 447, 0.46) })
        .map(([k, v]) => [k, parseTraceBuffer(v, k, k + '.ab1')])
    );
    const al = alignAllReads(cores, parseFastaReference(fa(ref)));
    const vr = callVariants(al, Object.keys(cores).map(S), settings);
    expect(vr.events.length).toBeGreaterThanOrEqual(3);
    for (const e of vr.events) {
      expect(e.k).toBe(K);
      expect(Math.abs(e.bp - (POS + 1))).toBeLessThanOrEqual(2);
    }
    const deletedFrac = vr.events.filter((e) => e.sampleId.startsWith('d')).map((e) => e.frac);
    const normalFrac = vr.events.filter((e) => e.sampleId.startsWith('n')).map((e) => e.frac);
    for (const f of deletedFrac) expect(f).toBeGreaterThan(0.45);   // deleted allele is the major one
    for (const f of normalFrac) expect(f).toBeLessThan(0.45);       // deleted allele is the minor one
    expect(vr.sites.filter((s) => s.type === 'DEL').length).toBe(1);
  });
});

describe('VCF export', () => {
  const vcfRecords = (txt: string) =>
    txt.split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split('\t'));

  it('every REF equals the reference at POS (deletion is anchored on the preceding base)', () => {
    const mut = ref.slice(0, 300) + ref.slice(303); // 3 bp deletion of ref idx 300..302
    const cores = load({ a: mut.slice(150, 440), b: mut.slice(160, 450) });
    const al = alignAllReads(cores, parseFastaReference(fa(ref)));
    const vr = callVariants(al, ['a', 'b'].map(S), settings);
    const vcf = generateVcfContent({
      variantResult: vr, samples: ['a', 'b'].map(S), reads: al.reads, chromName: 'ref', hasRef: true, refLength: ref.length,
    });
    const recs = vcfRecords(vcf);
    expect(recs.length).toBeGreaterThan(0);
    for (const r of recs) {
      const pos = Number(r[1]);
      expect(ref.slice(pos - 1, pos - 1 + r[3].length)).toBe(r[3]);
    }
    const del = recs.find((r) => r[7].includes('TYPE=DEL'))!;
    expect(del[1]).toBe('300');          // anchor base = ref idx 299 -> 1-based 300; first deleted base is 301
    expect(del[3]).toBe(ref.slice(299, 303));
    expect(del[4]).toBe(ref[299]);
    expect(Number(/DP=(\d+)/.exec(del[7])![1])).toBeGreaterThan(0); // INFO used to be all zeros
  });
  it('contig length is omitted when POS lies outside the declared length (genomic coordinates)', () => {
    const cores = load({ a: ref.slice(150, 450), b: ref.slice(160, 460) });
    const al = alignAllReads(cores, parseFastaReference(fa(ref)));
    const vr = callVariants(al, ['a', 'b'].map(S), settings);
    const fake = { ...vr, sites: [{ pos: 211329, ref: 'A', alt: 'G', type: 'SNP', readsCount: 2, differCount: 1, multiCount: 0, maxRatio: 0, callsSummary: '', ratios: {}, minorAlleles: {}, genotypes: {} }] } as any;
    const txt = generateVcfContent({ variantResult: fake, samples: ['a', 'b'].map(S), reads: al.reads, chromName: 'chr10.2', hasRef: true, refLength: 377 });
    expect(txt).toContain('##contig=<ID=chr10.2>');
    expect(txt).not.toContain('length=377');
  });
});

describe('VCF export: INS sequence, GT with sample ploidy, no BC', () => {
  const recs = (txt: string) => txt.split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split('\t'));
  const make = (cores: any, samples: any[]) => {
    const al = alignAllReads(cores, parseFastaReference(fa(ref)));
    const vr = callVariants(al, samples, settings);
    return generateVcfContent({ variantResult: vr, samples, reads: al.reads, chromName: 'ref', hasRef: true, refLength: ref.length });
  };
  const hap = (pos: number, r: string, a: string) => ref.slice(0, pos - 1) + a + ref.slice(pos - 1 + r.length);
  const S3 = (id: string, ploidy = 3) => ({ ...S(id), ploidy });

  it('2 bp insertion is written with its real sequence; applying it to the reference gives the mutant', () => {
    const mut = ref.slice(0, 301) + 'GT' + ref.slice(301);
    const txt = make(load({ a: mut.slice(150, 440), b: mut.slice(160, 450) }), [S3('a'), S3('b')]);
    const r = recs(txt).find((x) => x[7].includes('TYPE=INS'))!;
    expect(r[4]).not.toContain('<');
    expect(hap(Number(r[1]), r[3], r[4])).toBe(mut);
    expect(txt).not.toContain('BC');
    expect(r[8]).toBe('GT:AF');
    expect(r.slice(9).map((c) => c.split(':')[0])).toEqual(['1/1/1', '1/1/1']); // homozygous insertion, triploid
  });

  it('insertion inside a homopolymer is left-aligned and still rebuilds the mutant', () => {
    const r2 = ref.slice(0, 296) + 'GTTTTC' + ref.slice(302);
    const mut = r2.slice(0, 299) + 'T' + r2.slice(299);
    const cores = load({ a: mut.slice(150, 440), b: mut.slice(160, 450) });
    const al = alignAllReads(cores, parseFastaReference(fa(r2)));
    const vr = callVariants(al, [S('a'), S('b')], settings);
    const txt = generateVcfContent({ variantResult: vr, samples: [S('a'), S('b')], reads: al.reads, chromName: 'ref', hasRef: true, refLength: r2.length });
    const r = recs(txt).find((x) => x[7].includes('TYPE=INS'))!;
    expect(Number(r[1])).toBe(297);                       // anchored on the G before the T run
    expect(r2.slice(0, Number(r[1]) - 1) + r[4] + r2.slice(Number(r[1]) - 1 + r[3].length)).toBe(mut);
  });

  it('mixed insertion seen from both sides: one record, real sequence, fractions ~1/3 and ~1/2 -> 0/0/1 and 0/1/1', () => {
    const K = 3, POS = 300, ins = 'ACG';
    const normal = ref;
    const insAllele = ref.slice(0, POS) + ins + ref.slice(POS);
    const mkN = (from: number, to: number, f: number) => {          // normal allele major, 33 % insertion allele underneath
      const sec: Record<number, [string, number]> = {};
      for (let i = from; i < to; i++) if (i >= POS && insAllele[i] !== normal[i]) sec[i - from] = [insAllele[i], f];
      return makeAb1(normal.slice(from, to), sec);
    };
    const mkI = (from: number, to: number, f: number) => {          // insertion allele major, 46 % normal underneath
      const sec: Record<number, [string, number]> = {};
      for (let i = from; i < to; i++) if (i >= POS && insAllele[i] !== normal[i]) sec[i - from] = [normal[i], f];
      return makeAb1(insAllele.slice(from, to), sec);
    };
    const cores = Object.fromEntries(
      Object.entries({ n1: mkN(150, 450, 0.33), n2: mkN(155, 455, 0.33), i1: mkI(150, 455, 0.46), i2: mkI(152, 457, 0.46) })
        .map(([k, v]) => [k, parseTraceBuffer(v, k, k + '.ab1')])
    );
    const samples = Object.keys(cores).map((k) => S3(k));
    const al = alignAllReads(cores, parseFastaReference(fa(ref)));
    const vr = callVariants(al, samples, settings);
    const txt = generateVcfContent({ variantResult: vr, samples, reads: al.reads, chromName: 'ref', hasRef: true, refLength: ref.length });
    const rows = recs(txt).filter((x) => x[7].includes('INS') || x[4].length > x[3].length);
    expect(rows.length).toBe(1);
    const r = rows[0];
    expect(r[4]).not.toContain('<');
    expect(ref.slice(0, Number(r[1]) - 1) + r[4] + ref.slice(Number(r[1]) - 1 + r[3].length)).toBe(insAllele);
    const gt = r.slice(9).map((c) => c.split(':')[0]);
    expect(gt.slice(0, 2)).toEqual(['0/0/1', '0/0/1']);  // insertion is the minor allele (~1/3)
    expect(gt.slice(2)).toEqual(['0/1/1', '0/1/1']);     // insertion is the major allele (~1/2)
  });

  it('deletion also reconstructs the mutant (left-aligned, anchored)', () => {
    const mut = ref.slice(0, 300) + ref.slice(303);
    const txt = make(load({ a: mut.slice(150, 440), b: mut.slice(160, 450) }), [S3('a'), S3('b')]);
    const r = recs(txt).find((x) => x[7].includes('TYPE=DEL'))!;
    expect(hap(Number(r[1]), r[3], r[4])).toBe(mut);
  });

  it('triploid genotypes from signal ratio x ploidy; ploidy 2 and 4 samples use their own ploidy; no data => missing', () => {
    const r0 = ref[300];
    const a0 = r0 === 'A' ? 'G' : 'A';
    const base = (b: string) => ref.slice(0, 300) + b + ref.slice(301);
    const sl = (s: string) => s.slice(150, 450);
    const mk = (b: string, sec?: [string, number]) => parseTraceBuffer(makeAb1(sl(base(b)), sec ? { 150: sec } : {}), 'x', 'x.ab1');
    const cores: any = {
      p0: mk(r0),                    // 0 % alt
      p1: mk(r0, [a0, 0.33]),        // 33 % alt
      p2: mk(a0, [r0, 0.33]),        // 67 % alt
      p3: mk(a0),                    // 100 % alt
      d2: mk(r0, [a0, 0.5]),         // ploidy 2, 50 %
      q4: mk(r0, [a0, 0.5]),         // ploidy 4, 50 %
      x: parseTraceBuffer(makeAb1(ref.slice(0, 200)), 'x', 'x.ab1'), // does not cover the site
    };
    const samples = [S3('p0'), S3('p1'), S3('p2'), S3('p3'), S3('d2', 2), S3('q4', 4), S3('x')];
    const al = alignAllReads(cores, parseFastaReference(fa(ref)));
    const vr = callVariants(al, samples, settings);
    const txt = generateVcfContent({ variantResult: vr, samples, reads: al.reads, chromName: 'ref', hasRef: true, refLength: ref.length });
    const row = recs(txt).find((x) => x[1] === '301')!;
    const gt = row.slice(9).map((c) => c.split(':')[0]);
    expect(gt).toEqual(['0/0/0', '0/0/1', '0/1/1', '1/1/1', '0/1', '0/0/1/1', '././.']);
    const afs = row.slice(9, 13).map((c) => Number(c.split(':')[1]));
    expect(afs[0]).toBeLessThan(0.05);
    expect(afs[1]).toBeGreaterThan(0.28); expect(afs[1]).toBeLessThan(0.38);
    expect(afs[3]).toBeGreaterThan(0.95);
  });

  it('SNP + deletion at one site (MIX): multi-allelic record whose alleles rebuild both mutants', () => {
    const del = ref.slice(0, 300) + ref.slice(301);
    const snp = ref.slice(0, 300) + (ref[300] === 'A' ? 'G' : 'A') + ref.slice(301);
    const txt = make(
      load({ d1: del.slice(150, 440), d2: del.slice(160, 450), s1: snp.slice(150, 450), s2: snp.slice(160, 450) }),
      ['d1', 'd2', 's1', 's2'].map((i) => S3(i))
    );
    const r = recs(txt).find((x) => x[7].includes('TYPE=MIX'))!;
    const haps = new Set(r[4].split(',').map((a) => hap(Number(r[1]), r[3], a)));
    expect(haps.has(del)).toBe(true);
    expect(haps.has(snp)).toBe(true);
    for (const c of r.slice(9)) expect(c.split(':')[0].split('/').length).toBe(3);
  });
});

describe('de novo SNV calling when CTRL is homozygous REF with background noise', () => {
  const vcfRecs = (txt: string) =>
    txt.split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split('\t'));

  it('calls heterozygous SNV in non-CTRL sample even when primary base p1 equals REF and CTRL has different-channel noise', () => {
    const r0 = ref[300];
    const others = [...'ACGT'].filter((b) => b !== r0);
    const trueAlt = others[0];
    const noiseBase = others[1];
    const sl = ref.slice(150, 450);

    // CTRL has 7% noise in noiseBase (0% trueAlt); Sample has 38% trueAlt (p1 still r0)
    const cores = {
      ctl: parseTraceBuffer(makeAb1(sl, { 150: [noiseBase, 0.07] }), 'ctl', 'ctl.ab1'),
      mut: parseTraceBuffer(makeAb1(sl, { 150: [trueAlt, 0.62] }), 'mut', 'mut.ab1'), // 0.62 / 1.62 ~= 38.3%
    };
    const samples = [
      { ...S('ctl'), ctl: true, ploidy: 2 },
      { ...S('mut'), ctl: false, ploidy: 2 },
    ];
    const al = alignAllReads(cores, parseFastaReference(fa(ref)));
    const vr = callVariants(al, samples, settings);

    const site = vr.sites.find((s) => s.pos === 301);
    expect(site).toBeDefined();
    expect(site?.type).toBe('SNP');
    expect(site?.ref).toBe(r0);
    expect(site?.alt).toBe(trueAlt);
    expect(site!.ratios.mut).toBeGreaterThan(30);
    expect(site!.ratios.ctl).toBeLessThan(5);

    const vcf = generateVcfContent({
      variantResult: vr,
      samples,
      reads: al.reads,
      chromName: 'ref',
      hasRef: true,
      refLength: ref.length,
    });
    const rec = vcfRecs(vcf).find((r) => r[1] === '301')!;
    expect(rec[3]).toBe(r0);
    expect(rec[4]).toBe(trueAlt);
    expect(rec.slice(9).map((c) => c.split(':')[0])).toEqual(['0/0', '0/1']);
  });

  it('computes 100% allele ratio (not NaN) on homozygous de novo SNV when CTRL is homozygous REF with noise', () => {
    const r0 = ref[300];
    const others = [...'ACGT'].filter((b) => b !== r0);
    const trueAlt = others[0];
    const noiseBase = others[1];
    const mutSeq = ref.slice(0, 300) + trueAlt + ref.slice(301);

    const cores = {
      ctl: parseTraceBuffer(makeAb1(ref.slice(150, 450), { 150: [noiseBase, 0.08] }), 'ctl', 'ctl.ab1'),
      mut: parseTraceBuffer(makeAb1(mutSeq.slice(150, 450)), 'mut', 'mut.ab1'),
    };
    const samples = [
      { ...S('ctl'), ctl: true, ploidy: 2 },
      { ...S('mut'), ctl: false, ploidy: 2 },
    ];
    const al = alignAllReads(cores, parseFastaReference(fa(ref)));
    const vr = callVariants(al, samples, settings);
    const site = vr.sites.find((s) => s.pos === 301)!;
    expect(site.alt).toBe(trueAlt);
    expect(site.ratios.mut).toBeGreaterThan(98);

    const vcf = generateVcfContent({
      variantResult: vr,
      samples,
      reads: al.reads,
      chromName: 'ref',
      hasRef: true,
      refLength: ref.length,
    });
    const rec = vcfRecs(vcf).find((r) => r[1] === '301')!;
    expect(rec.slice(9).map((c) => c.split(':')[0])).toEqual(['0/0', '1/1']);
  });

  it('captures both non-REF alleles at a triallelic mixed site across samples', () => {
    const r0 = ref[300];
    const others = [...'ACGT'].filter((b) => b !== r0);
    const alt1 = others[0];
    const alt2 = others[1];
    const sl = ref.slice(150, 450);

    const cores = {
      ctl: parseTraceBuffer(makeAb1(sl), 'ctl', 'ctl.ab1'),
      s1: parseTraceBuffer(makeAb1(sl, { 150: [alt1, 0.7] }), 's1', 's1.ab1'), // ~41% alt1
      s2: parseTraceBuffer(makeAb1(sl, { 150: [alt2, 0.7] }), 's2', 's2.ab1'), // ~41% alt2
    };
    const samples = [
      { ...S('ctl'), ctl: true, ploidy: 2 },
      { ...S('s1'), ctl: false, ploidy: 2 },
      { ...S('s2'), ctl: false, ploidy: 2 },
    ];
    const al = alignAllReads(cores, parseFastaReference(fa(ref)));
    const vr = callVariants(al, samples, settings);
    const site = vr.sites.find((s) => s.pos === 301)!;
    expect(site.alt.split('/').sort()).toEqual([alt1, alt2].sort());

    const vcf = generateVcfContent({
      variantResult: vr,
      samples,
      reads: al.reads,
      chromName: 'ref',
      hasRef: true,
      refLength: ref.length,
    });
    const rec = vcfRecs(vcf).find((r) => r[1] === '301')!;
    const vcfAlts = rec[4].split(',');
    const idx1 = vcfAlts.indexOf(alt1) + 1;
    const idx2 = vcfAlts.indexOf(alt2) + 1;
    expect(rec.slice(9).map((c) => c.split(':')[0])).toEqual([
      '0/0',
      `0/${idx1}`,
      `0/${idx2}`,
    ]);
  });
});

describe('BaseLetterMode display resolution (Major, Major/Minor, REF/ALT, Off)', () => {
  it('resolves Major, Major/Minor, and REF/ALT (or Cons/ALT) correctly when minor allele is stronger or weaker than REF', () => {
    // At bIdx=0, p1='A' (strongest, sig=800) and minor='C' (sig=400), while REF/Cons='C'
    const fakeRead: any = {
      p1: ['A'],
      coord: [100],
      sig: {
        A: new Float32Array([800]),
        C: new Float32Array([400]),
        G: new Float32Array([10]),
        T: new Float32Array([5]),
      },
    };
    expect(resolveBaseCallPair(fakeRead, 0, 2, settings, 'major', 'C')).toEqual({
      majorBase: 'A',
      minorBase: null,
      isIns: false,
    });
    expect(resolveBaseCallPair(fakeRead, 0, 2, settings, 'mirror', 'C')).toEqual({
      majorBase: 'A',
      minorBase: 'C',
      isIns: false,
    });
    // REF/ALT puts REF ('C') first and strongest non-REF ('A') second
    expect(resolveBaseCallPair(fakeRead, 0, 2, settings, 'ref_alt', 'C')).toEqual({
      majorBase: 'C',
      minorBase: 'A',
      isIns: false,
    });
    expect(resolveBaseCallPair(fakeRead, 0, 2, settings, 'off', 'C')).toEqual({
      majorBase: 'A',
      minorBase: null,
      isIns: false,
    });
  });

  it('uses actual peak signal intensity (rd.sig) rather than PBAS p1 when p1 calls the minor peak', () => {
    const fakeRead: any = {
      p1: ['A'],
      coord: [144],
      sig: {
        A: new Float32Array([310]),
        C: new Float32Array([10]),
        G: new Float32Array([5]),
        T: new Float32Array([690]),
      },
    };
    expect(resolveBaseCallPair(fakeRead, 0, 3, settings, 'major', 'A')).toEqual({
      majorBase: 'T',
      minorBase: null,
      isIns: false,
    });
    expect(resolveBaseCallPair(fakeRead, 0, 3, settings, 'mirror', 'A')).toEqual({
      majorBase: 'T',
      minorBase: 'A',
      isIns: false,
    });
    expect(resolveBaseCallPair(fakeRead, 0, 3, settings, 'ref_alt', 'A')).toEqual({
      majorBase: 'A',
      minorBase: 'T',
      isIns: false,
    });
  });
});
