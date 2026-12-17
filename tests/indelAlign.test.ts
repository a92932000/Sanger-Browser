import { describe, it, expect } from 'vitest';
import { makeAb1, randSeq, rc } from './fixtures/simulate';
import { parseTraceBuffer } from '../src/core/traceFile';
import {
  alignAllReads,
  leftAlignDeletion,
  leftAlignInsertion,
  parseFastaReference,
  refineIndelAlignments,
} from '../src/core/aligner';
import { callVariants, collectIndelHaplotypes } from '../src/core/variantCaller';
import { BaseChar, NO_COORD } from '../src/types/sanger';
import { generateVcfContent } from '../src/utils/localDbAndVcf';

const S = (id: string, ctl = false, ploidy = 3) =>
  ({ id, file: id, name: id, use: true, sel: false, ctl, ploidy, ploidyEst: null } as any);

const settings: any = {
  detectMixed: true,
  mafMode: 'auto',
  mafCut: 0.2,
  trim5: 40,
  trim3: 30,
  minFrac: 0.1,
  detectIndel: true,
};

const fa = (seq: string, header = 'chrTest:1001-1700') =>
  `>${header}\n${seq.match(/.{1,60}/g)!.join('\n')}\n`;

function gapsOfRead(coord: Int32Array, alnStart: number, alnEnd: number): string[] {
  const out: string[] = [];
  let prev = NaN;
  for (let i = alnStart; i <= alnEnd; i++) {
    const c = coord[i];
    if (c === NO_COORD) continue;
    if (Number.isFinite(prev) && c - prev > 1) {
      out.push(`${prev + 1}..${c - 1}`);
    }
    prev = c;
  }
  return out;
}

function insAnchorsOfRead(coord: Int32Array, alnStart: number, alnEnd: number): string[] {
  const out: string[] = [];
  let anchor = NaN;
  let run = 0;
  for (let i = alnStart; i <= alnEnd + 1; i++) {
    const c = i <= alnEnd ? coord[i] : 0;
    if (i <= alnEnd && c === NO_COORD) {
      run++;
    } else {
      if (run > 0 && Number.isFinite(anchor)) {
        out.push(`${anchor}+${run}`);
      }
      run = 0;
      if (i <= alnEnd) anchor = c;
    }
  }
  return out;
}

describe('leftAlignDeletion & leftAlignInsertion primitives', () => {
  it('left-aligns deletions across tandem repeats and homopolymers', () => {
    // 1-based coords starting at 100: 100=C, 101..105=TAAGT, 106..110=TAAGT, 111=A
    const seq = 'CTAAGTTAAGTA'.split('') as BaseChar[];
    expect(leftAlignDeletion(seq, 100, 106, 5)).toEqual({ pos: 101, len: 5 });
    expect(leftAlignDeletion(seq, 100, 103, 5)).toEqual({ pos: 101, len: 5 });
  });

  it('left-aligns insertions across tandem repeats and homopolymers to the preceding anchor base', () => {
    // 1-based coords starting at 100: 100=C, 101..105=TAAGT, 106=A
    const seq = 'CTAAGTA'.split('') as BaseChar[];
    const ins = 'TAAGT'.split('') as BaseChar[];
    expect(leftAlignInsertion(seq, 100, 105, ins)).toEqual({
      pos: 100,
      seq: ['T', 'A', 'A', 'G', 'T'],
    });
    // Rotated insertion placed mid-repeat (after 103 'A': inserting 'GTTAA' yields C TAAGT TAAGT A)
    expect(leftAlignInsertion(seq, 100, 103, 'GTTAA'.split('') as BaseChar[])).toEqual({
      pos: 100,
      seq: ['T', 'A', 'A', 'G', 'T'],
    });
  });
});

describe('Two-pass alternate-haplotype DEL & INS left-alignment', () => {
  const base = randSeq(700, 11);

  it('left-aligns tandem-repeat DEL across forward, reverse-complement, and mixed chimeric reads while keeping WT untouched', () => {
    // Embed C | TAAGT | TAAGT | AGAAGGT at 0-based index 299 (1-based genomic 1300 = C, 1301..1305 = first TAAGT)
    const refStr = base.slice(0, 299) + 'CTAAGTTAAGTAGAAGGT' + base.slice(317);
    const delStr = base.slice(0, 299) + 'CTAAGTAGAAGGT' + base.slice(317);
    // Chimeric 5-bp-deleted basecalls mimicking 1:1 WT+DEL mixture (like TC4-1):
    // 'CTAAGT' + chimeric 'AAAG' (instead of 'AGAA') + 'GGT' = 13 bp (same 5-bp net deletion, scrambles SW gap to 1310..1314)
    const chimeric = base.slice(0, 299) + 'CTAAGTAAAGGGT' + base.slice(317);

    const mk = (s: string, id: string, withWtSec = false) => {
      const sec: Record<number, [string, number]> = {};
      if (withWtSec) {
        // Superimpose the WT allele (shifted by +5 bp downstream of index 305) as 46% secondary signal
        for (let i = 150; i < 445; i++) {
          if (i >= 305 && s[i] && refStr[i] && s[i] !== refStr[i]) {
            sec[i - 150] = [refStr[i], 0.46];
          }
        }
      }
      return parseTraceBuffer(
        makeAb1(s.slice(150, 445), sec, { withPcon: true }),
        id,
        `${id}.ab1`
      );
    };

    const cores = {
      wt: mk(refStr, 'wt'),
      delFwd: mk(delStr, 'delFwd', true),
      delRev: parseTraceBuffer(
        makeAb1(rc(delStr.slice(150, 450)), {}, { withPcon: true }),
        'delRev',
        'delRev.ab1'
      ),
      delChim: mk(chimeric, 'delChim', true),
    };
    const samples = [S('wt', true), S('delFwd'), S('delRev'), S('delChim')];

    const al1 = alignAllReads(cores, parseFastaReference(fa(refStr)));
    const wtBefore = Int32Array.from(al1.reads.wt.coord);
    const vr1 = callVariants(al1, samples, settings);
    const indels = collectIndelHaplotypes(vr1, al1);

    expect(indels).toEqual([{ kind: 'DEL', pos: 1301, len: 5 }]);

    const refined = refineIndelAlignments(al1, indels);
    const al2 = refined.bundle;

    // WT read stays byte-identical
    expect(Array.from(al2.reads.wt.coord)).toEqual(Array.from(wtBefore));
    // Reverse orientation preserved
    expect(al2.reads.delRev.flipped).toBe(true);

    // Every deletion carrier has the exact left-aligned 5-bp gap 1301..1305
    for (const id of ['delFwd', 'delRev', 'delChim']) {
      const rd = al2.reads[id];
      expect(gapsOfRead(rd.coord, rd.alnStart, rd.alnEnd)).toContain('1301..1305');
    }
  });

  it('left-aligns tandem-repeat INS across forward, reverse-complement, and mixed reads and agrees with VCF', () => {
    // 0-based 299 -> genomic 1300 = C, 1301..1305 = TAAGT; mutant inserts a second TAAGT -> left-aligned anchor = 1300
    const refStr = base.slice(0, 299) + 'CTAAGTAGAAGGT' + base.slice(312);
    const insStr = base.slice(0, 299) + 'CTAAGTTAAGTAGAAGGT' + base.slice(312);
    // Chimeric +5bp insertion read where mixed peak calls right after the second repeat unit would displace raw SW insertion
    const insChimStr = base.slice(0, 299) + 'CTAAGTTAAGTAAAAGGT' + base.slice(312);

    const mkInsWithWtSec = (s: string, id: string) => {
      const sec: Record<number, [string, number]> = {};
      for (let i = 150; i < 445; i++) {
        if (i >= 305 && s[i] && refStr[i] && s[i] !== refStr[i]) {
          sec[i - 150] = [refStr[i], 0.45];
        }
      }
      return parseTraceBuffer(
        makeAb1(s.slice(150, 445), sec, { withPcon: true }),
        id,
        `${id}.ab1`
      );
    };

    const cores = {
      wt: parseTraceBuffer(
        makeAb1(refStr.slice(150, 440), {}, { withPcon: true }),
        'wt',
        'wt.ab1'
      ),
      insFwd: parseTraceBuffer(
        makeAb1(insStr.slice(150, 445), {}, { withPcon: true }),
        'insFwd',
        'insFwd.ab1'
      ),
      insRev: parseTraceBuffer(
        makeAb1(rc(insStr.slice(155, 450)), {}, { withPcon: true }),
        'insRev',
        'insRev.ab1'
      ),
      insChim: mkInsWithWtSec(insChimStr, 'insChim'),
    };
    const samples = [S('wt', true), S('insFwd'), S('insRev'), S('insChim')];

    let al = alignAllReads(cores, parseFastaReference(fa(refStr)));
    const wtBefore = Int32Array.from(al.reads.wt.coord);
    let vr = callVariants(al, samples, settings);
    const indels = collectIndelHaplotypes(vr, al);

    expect(indels).toEqual([
      { kind: 'INS', pos: 1300, seq: ['T', 'A', 'A', 'G', 'T'] },
    ]);

    const refined = refineIndelAlignments(al, indels);
    if (refined.changed.length > 0) {
      al = refined.bundle;
      vr = callVariants(al, samples, settings);
    }

    expect(Array.from(al.reads.wt.coord)).toEqual(Array.from(wtBefore));
    expect(al.reads.insRev.flipped).toBe(true);
    expect(insAnchorsOfRead(al.reads.insFwd.coord, al.reads.insFwd.alnStart, al.reads.insFwd.alnEnd)).toEqual(['1300+5']);
    expect(insAnchorsOfRead(al.reads.insRev.coord, al.reads.insRev.alnStart, al.reads.insRev.alnEnd)).toEqual(['1300+5']);
    expect(insAnchorsOfRead(al.reads.insChim.coord, al.reads.insChim.alnStart, al.reads.insChim.alnEnd)).toEqual(['1300+5']);

    const insSites = vr.sites.filter((s) => s.type === 'INS');
    expect(insSites.map((s) => s.pos)).toEqual([1300]);

    const vcf = generateVcfContent({
      variantResult: vr,
      samples,
      reads: al.reads,
      chromName: 'chrTest',
      hasRef: true,
    });
    const rec = vcf
      .split('\n')
      .filter((l) => l && !l.startsWith('#'))
      .map((l) => l.split('\t'))
      .find((r) => r[7].includes('TYPE=INS'))!;
    expect(rec.slice(1, 5)).toEqual(['1300', '.', 'C', 'CTAAGT']);
  });

  it('honours minScoreDelta and leaves anchor-free consensus alignments untouched', () => {
    const refStr = base.slice(0, 299) + 'CTAAGTTAAGTAGAAGGT' + base.slice(317);
    const delStr = base.slice(0, 299) + 'CTAAGTAGAAGGT' + base.slice(317);
    const cores = {
      wt: parseTraceBuffer(makeAb1(refStr.slice(150, 440)), 'wt', 'wt.ab1'),
      del: parseTraceBuffer(makeAb1(delStr.slice(150, 435)), 'del', 'del.ab1'),
    };

    // High minScoreDelta rejects adoption
    const alRef = alignAllReads(cores, parseFastaReference(fa(refStr)));
    const blocked = refineIndelAlignments(
      alRef,
      [{ kind: 'DEL', pos: 1301, len: 5 }],
      { minScoreDelta: 10_000 }
    );
    expect(blocked.changed).toEqual([]);

    // Consensus mode (hasRef = false) is a strict no-op
    const alFree = alignAllReads(cores, null);
    const freeRes = refineIndelAlignments(alFree, [{ kind: 'DEL', pos: 151, len: 5 }]);
    expect(freeRes.changed).toEqual([]);
    expect(freeRes.bundle).toBe(alFree);
  });
});
