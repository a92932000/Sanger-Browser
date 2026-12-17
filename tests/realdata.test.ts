// Golden-result test on real trace files. Skipped automatically when the files are not present.
// Put the files in tests/data/ (or set SANGER_TEST_DATA=/path).
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { parseTraceBuffer } from '../src/core/traceFile';
import { alignAllReads, parseFastaReference, refineIndelAlignments } from '../src/core/aligner';
import { callVariants, collectIndelHaplotypes, diagnosePloidyForRead } from '../src/core/variantCaller';
import { NO_COORD } from '../src/types/sanger';
import { generateVcfContent } from '../src/utils/localDbAndVcf';

const D = process.env.SANGER_TEST_DATA || path.join(__dirname, 'data');
const have = fs.existsSync(D) && fs.readdirSync(D).some((f) => f.endsWith('.ab1'));
const settings: any = { detectMixed: true, mafMode: 'auto', mafCut: 0.2, trim5: 40, trim3: 30, minFrac: 0.1, detectIndel: true };

function call(fasta: string | null, rx: RegExp) {
  const files = fs.readdirSync(D).filter((f) => rx.test(f));
  const cores: any = {};
  for (const f of files) { const b = fs.readFileSync(path.join(D, f)); cores[f] = parseTraceBuffer(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, f, f); }
  const ref = fasta ? parseFastaReference(fs.readFileSync(path.join(D, fasta), 'utf8')) : null;
  const S = files.map((f, i) => ({ id: f, file: f, name: f, use: true, sel: false, ctl: i === 0, ploidy: 3, ploidyEst: null } as any));
  return callVariants(alignAllReads(cores, ref), S, settings).sites.map((s) => `${s.pos}:${s.type}`);
}

function callWith(fasta: string | null, rx: RegExp, over: any) {
  const files = fs.readdirSync(D).filter((f) => rx.test(f));
  const cores: any = {};
  for (const f of files) { const b = fs.readFileSync(path.join(D, f)); cores[f] = parseTraceBuffer(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, f, f); }
  const ref = fasta ? parseFastaReference(fs.readFileSync(path.join(D, fasta), 'utf8')) : null;
  const S = files.map((f, i) => ({ id: f, file: f, name: f, use: true, sel: false, ctl: i === 0, ploidy: 3, ploidyEst: null } as any));
  return callVariants(alignAllReads(cores, ref), S, { ...settings, ...over }).sites.map((s) => s.pos);
}

describe.skipIf(!have)('real data VCF (Set A, reference axis)', () => {
  it('DEL is anchored on 211328, every REF matches the FASTA, all 7 samples carry the deletion AF', () => {
    const faTxt = fs.readFileSync(path.join(D, 'chr10_0_21Mb.fasta'), 'utf8');
    const seq = faTxt.split('\n').filter((l) => l && !l.startsWith('>')).join('').toUpperCase();
    const files = fs.readdirSync(D).filter((f) => /0_21Mb.*\.ab1$/.test(f));
    const cores: any = {};
    for (const f of files) { const b = fs.readFileSync(path.join(D, f)); cores[f] = parseTraceBuffer(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, f, f); }
    const al = alignAllReads(cores, parseFastaReference(faTxt));
    const S = files.map((f, i) => ({ id: f, file: f, name: f, use: true, sel: false, ctl: i === 0, ploidy: 3, ploidyEst: null } as any));
    const vr = callVariants(al, S, settings);
    const vcf = generateVcfContent({ variantResult: vr, samples: S, reads: al.reads, chromName: 'chr10.2', hasRef: true, refLength: seq.length });
    const recs = vcf.split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split('\t'));
    for (const r of recs) expect(seq.slice(Number(r[1]) - 211120, Number(r[1]) - 211120 + r[3].length)).toBe(r[3]);
    const del = recs.find((r) => r[7].includes('TYPE=DEL'))!;
    expect(del.slice(1, 5)).toEqual(['211328', '.', 'CTAAGT', 'C']);
    const afs = del.slice(9).map((x) => x.split(':')[1]);
    expect(afs.every((a) => a !== '.')).toBe(true);
    expect(vcf).not.toContain('length=377');
    // triploid genotypes (3 alleles per sample), no BC field
    const gts = (pos: string) => recs.find((r) => r[1] === pos)!.slice(9).map((c) => c.split(':')[0]);
    for (const r of recs) for (const c of r.slice(9)) expect(c.split(':')[0].split('/').length).toBe(3);
    expect(vcf).not.toContain('BC');
    expect(recs[0][8]).toBe('GT:AF');
    const names = vcf.split('\n').find((l) => l.startsWith('#CHROM'))!.split('\t').slice(9);
    const g241 = gts('211241'); // C>T : parent 65 % alt, type-1 samples ~99 % alt
    expect(g241[names.findIndex((n) => n.startsWith('Mother'))]).toBe('0/1/1');
    expect(g241[names.findIndex((n) => n.includes('representative'))]).toBe('1/1/1');
    const gDel = gts('211328'); // 5 bp deletion: parent and type 2 ~1/3, type 1 ~1/2
    expect(gDel[names.findIndex((n) => n.startsWith('Mother'))]).toBe('0/0/1');
    expect(gDel[names.findIndex((n) => n.includes('representative'))]).toBe('0/1/1');
  });
});

describe.skipIf(!have)('real data (chr10 amplicons)', () => {
  it("trim5=0 (read start included) still reports every true site; extra calls stay in the unresolved start", () => {
    const trueB = [14386675, 14386850, 14386964, 14387094, 14387116, 14387160];
    const got = callWith('chr10_2_13_3Mb.fasta', /13_3Mb_R\.ab1$/, { trim5: 0 });
    for (const p of trueB) expect(got).toContain(p);
    // anything else must lie in the unresolved ends (first/last ~120 bp of the amplicon), never mid-read
    for (const p of got.filter((x) => !trueB.includes(x))) expect(p < 14386570 || p > 14387300).toBe(true);
  });
  it('Set A (0.21Mb, ref axis): 9 SNP + one 5bp deletion (no echo event)', () => {
    expect(call('chr10_0_21Mb.fasta', /0_21Mb.*\.ab1$/)).toEqual([
      '211241:SNP','211243:SNP','211256:SNP','211260:SNP','211266:SNP','211281:SNP','211303:SNP','211312:SNP','211320:SNP','211329:DEL']);
  });
  it('Set A consensus axis agrees with the reference axis (offset 211116) for the 9 SNPs', () => {
    const free = call(null, /0_21Mb.*\.ab1$/).filter((x) => x.endsWith('SNP')).map((x) => parseInt(x) + 211116);
    expect(free.slice(0, 9)).toEqual([211241,211243,211256,211260,211266,211281,211303,211312,211320]);
  });
  it('Set B (13.3Mb): only the 6 real sites, no peak-shoulder false positives', () => {
    expect(call('chr10_2_13_3Mb.fasta', /13_3Mb_R\.ab1$/)).toEqual([
      '14386675:SNP','14386850:SNP','14386964:SNP','14387094:SNP','14387116:SNP','14387160:SNP']);
  });
});

const haveTc8 = fs.existsSync(path.join(D, 'PC_FM_TC8'));
describe.skipIf(!haveTc8)('real data ploidy & mitotic recombination (PC_FM_TC8)', () => {
  it('identifies WT 3x, deletion 2x (TC4-1..3), and mitotic recombination 3x (TC8-1, TC8-3)', () => {
    const dir = path.join(D, 'PC_FM_TC8');
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.ab1')).sort();
    const cores: any = {};
    for (const f of files) {
      const b = fs.readFileSync(path.join(dir, f));
      cores[f] = parseTraceBuffer(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, f, f);
    }
    const ref = parseFastaReference(fs.readFileSync(path.join(dir, 'REF_PC_chr10.fasta'), 'utf8'));
    const S = files.map((f) => ({ id: f, file: f, name: f, use: true, sel: false, ctl: f.includes('_PC_'), ploidy: 3, ploidyEst: null } as any));
    let al = alignAllReads(cores, ref);
    let vr = callVariants(al, S, settings);
    const indels = collectIndelHaplotypes(vr, al);
    if (al.hasRef && indels.length > 0) {
      const r = refineIndelAlignments(al, indels);
      if (r.changed.length > 0) {
        al = r.bundle;
        vr = callVariants(al, S, settings);
      }
    }

    // Check left-aligned 5-bp DEL gaps across all 6 samples in 211320..211345
    const gapsInWindow = (f: string) => {
      const rd = al.reads[f];
      const out: string[] = [];
      let prev = NaN;
      for (let i = rd.alnStart; i <= rd.alnEnd; i++) {
        const c = rd.coord[i];
        if (c === NO_COORD) continue;
        if (Number.isFinite(prev) && c - prev > 1 && prev >= 211320 && c <= 211345) {
          out.push(`${prev + 1}..${c - 1}`);
        }
        prev = c;
      }
      return out;
    };

    expect(gapsInWindow('0.21_TC4-1_chr10_0.21Mb_F.ab1')).toEqual(['211329..211333']);
    expect(gapsInWindow('0.21_TC4-2_chr10_0.21Mb_F.ab1')).toEqual(['211329..211333']);
    expect(gapsInWindow('0.21_TC4-3_chr10_0.21Mb_F.ab1')).toEqual(['211329..211333']);
    expect(gapsInWindow('0.21_PC_chr10_0.21Mb_F.ab1')).toEqual([]);
    expect(gapsInWindow('0.21_TC8-1_chr10_0.21Mb_F.ab1')).toEqual([]);
    expect(gapsInWindow('0.21_TC8-3_chr10_0.21Mb_F.ab1')).toEqual([]);

    for (const tc4 of [
      '0.21_TC4-1_chr10_0.21Mb_F.ab1',
      '0.21_TC4-2_chr10_0.21Mb_F.ab1',
      '0.21_TC4-3_chr10_0.21Mb_F.ab1',
    ]) {
      const ev = vr.events.find((e) => e.sampleId === tc4);
      expect(ev?.bp).toBe(211329);
    }
    const readMasks: Record<string, Uint8Array> = {};
    for (const f of files) {
      const rd = al.reads[f];
      const cm = vr.keepMask?.[f];
      if (rd && rd.ok && cm) {
        const rm = new Uint8Array(rd.p1.length);
        for (let i = 0; i < rd.coord.length; i++) {
          const c = rd.coord[i];
          if (c >= vr.cmin && c <= vr.cmax) rm[i] = cm[c - vr.cmin];
        }
        readMasks[f] = rm;
      }
    }
    const ctlRd = al.reads['0.21_PC_chr10_0.21Mb_F.ab1'];
    const diagOf = (f: string) =>
      diagnosePloidyForRead(al.reads[f], {
        expectedPloidy: 3,
        cleanMask: readMasks[f],
        controlReads: [ctlRd],
        controlMasks: readMasks,
      });

    expect(diagOf('0.21_PC_chr10_0.21Mb_F.ab1').estimatedPloidy).toBe(3);
    expect(diagOf('0.21_TC4-1_chr10_0.21Mb_F.ab1').estimatedPloidy).toBe(2);
    expect(diagOf('0.21_TC4-2_chr10_0.21Mb_F.ab1').estimatedPloidy).toBe(2);
    expect(diagOf('0.21_TC4-3_chr10_0.21Mb_F.ab1').estimatedPloidy).toBe(2);

    const tc8_1 = diagOf('0.21_TC8-1_chr10_0.21Mb_F.ab1');
    expect(tc8_1.estimatedPloidy).toBe(3);
    expect(tc8_1.isMitoticRecomb).toBe(true);

    const tc8_3 = diagOf('0.21_TC8-3_chr10_0.21Mb_F.ab1');
    expect(tc8_3.estimatedPloidy).toBe(3);
    expect(tc8_3.isMitoticRecomb).toBe(true);
  });
});

const haveTc9 = fs.existsSync(path.join(D, 'chr03_1203053', 'TC9_SNV'));
describe.skipIf(!haveTc9)('real data de novo SNV with homozygous CTRL (chr03_1203053/TC9_SNV)', () => {
  it('calls chr03:1203053 C>A heterozygous SNV in TC9 F/R while WL CTRL F/R remains homozygous C', () => {
    const dir = path.join(D, 'chr03_1203053', 'TC9_SNV');
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.ab1')).sort();
    const cores: any = {};
    for (const f of files) {
      const b = fs.readFileSync(path.join(dir, f));
      cores[f] = parseTraceBuffer(
        b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer,
        f,
        f
      );
    }
    const ref = parseFastaReference(fs.readFileSync(path.join(dir, 'reference.fasta'), 'utf8'));
    const al = alignAllReads(cores, ref);

    for (const ploidy of [2, 3]) {
      const S = files.map((f) => ({
        id: f,
        file: f,
        name: f,
        use: true,
        sel: false,
        ctl: f.startsWith('WL'),
        ploidy,
        ploidyEst: null,
      } as any));

      const vr = callVariants(al, S, settings);
      const site = vr.sites.find((s) => s.pos === 1203053);
      expect(site).toBeDefined();
      expect(site?.type).toBe('SNP');
      expect(site?.ref).toBe('C');
      expect(site?.alt).toBe('A');
      expect(site?.multiCount).toBe(2);

      for (const f of files) {
        const r = site!.ratios[f];
        if (f.startsWith('TC9')) {
          expect(r).toBeGreaterThan(28);
          expect(r).toBeLessThan(55);
        } else {
          expect(r).toBeLessThan(10);
        }
      }

      if (ploidy === 2) {
        const vcf = generateVcfContent({
          variantResult: vr,
          samples: S,
          reads: al.reads,
          chromName: 'chr03',
          hasRef: true,
        });
        const rec = vcf
          .split('\n')
          .filter((l) => l && !l.startsWith('#'))
          .map((l) => l.split('\t'))
          .find((r) => r[1] === '1203053')!;
        expect(rec.slice(1, 5)).toEqual(['1203053', '.', 'C', 'A']);
        const gts = rec.slice(9).map((c) => c.split(':')[0]);
        files.forEach((f, idx) => {
          expect(gts[idx]).toBe(f.startsWith('TC9') ? '0/1' : '0/0');
        });
      }
    }
  });
});
