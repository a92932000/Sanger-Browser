// Golden-result test on real trace files. Skipped automatically when the files are not present.
// Put the files in tests/data/ (or set SANGER_TEST_DATA=/path).
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { parseTraceBuffer } from '../src/core/traceFile';
import { alignAllReads, parseFastaReference } from '../src/core/aligner';
import { callVariants } from '../src/core/variantCaller';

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

describe.skipIf(!have)('real data (chr10 amplicons)', () => {
  it("trim5=0 (read start included) still reports every true site; extra calls stay in the unresolved start", () => {
    const trueB = [14386675, 14386850, 14386964, 14387094, 14387116, 14387160];
    const got = callWith('chr10_2_13_3Mb.fasta', /13_3Mb_R\.ab1$/, { trim5: 0 });
    for (const p of trueB) expect(got).toContain(p);
    // anything else must lie in the unresolved ends (first/last ~120 bp of the amplicon), never mid-read
    for (const p of got.filter((x) => !trueB.includes(x))) expect(p < 14386570 || p > 14387300).toBe(true);
  });
  it('Set A (0.21Mb, ref axis): 9 SNP + 5bp indel', () => {
    expect(call('chr10_0_21Mb.fasta', /0_21Mb.*\.ab1$/)).toEqual([
      '211241:SNP','211243:SNP','211256:SNP','211260:SNP','211266:SNP','211281:SNP','211303:SNP','211312:SNP','211320:SNP','211329:DEL','211388:DEL']);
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
