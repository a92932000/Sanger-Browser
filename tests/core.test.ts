import { describe, it, expect } from 'vitest';
import { makeAb1, randSeq, rc } from './fixtures/simulate';
import { toScf } from './fixtures/scfWriter';
import { parseTraceBuffer } from '../src/core/traceFile';
import { alignAllReads, parseFastaReference } from '../src/core/aligner';
import { callVariants } from '../src/core/variantCaller';
import { NO_COORD } from '../src/types/sanger';
import { deduplicateIncomingFiles } from '../src/utils/fileDeduplicator';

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
