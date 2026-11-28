import { Ab1Core, BaseChar } from '../types/sanger';
import { computeOwnPeakSignal, medianOfArray } from './abifParser';

/**
 * Staden SCF reader (versions 2.xx and 3.xx).
 *
 * v3: header(128B) | samples (A[],C[],G[],T[] planar, big-endian, 1 or 2 bytes, delta-delta coded)
 *     | bases (peak_index[n] u32, prob_A[n], prob_C[n], prob_G[n], prob_T[n], base[n], spare x3)
 * v2: samples interleaved (A,C,G,T per sample, absolute values)
 *     | bases as 12-byte records {peak_index u32, prob_A,C,G,T u8, base char, spare[3]}
 */
export function parseScfBuffer(buffer: ArrayBuffer, id: string, fileName: string): Ab1Core {
  const view = new DataView(buffer);
  if (buffer.byteLength < 128) throw new Error(`File too small (${buffer.byteLength} bytes)`);

  const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  if (magic !== '.scf') throw new Error(`Invalid SCF header in ${fileName}`);

  const nSamples = view.getUint32(4, false);
  const samplesOff = view.getUint32(8, false);
  const nBases = view.getUint32(12, false);
  const basesOff = view.getUint32(24, false);
  const version = parseFloat(
    String.fromCharCode(view.getUint8(36), view.getUint8(37), view.getUint8(38), view.getUint8(39))
  );
  const sampleSize = view.getUint32(40, false);

  if (!Number.isFinite(version) || version < 2) throw new Error(`Unsupported SCF version in ${fileName}`);
  if (sampleSize !== 1 && sampleSize !== 2) throw new Error(`Unsupported SCF sample size ${sampleSize}`);
  if (nBases < 20) throw new Error(`Too few base calls (${nBases})`);
  if (nSamples < 1) throw new Error('SCF has no trace samples');

  const need = samplesOff + nSamples * 4 * sampleSize;
  if (need > buffer.byteLength) throw new Error('Truncated SCF file (trace data)');

  const chans: Float32Array[] = [0, 1, 2, 3].map(() => new Float32Array(nSamples));
  const readSample = (off: number) => (sampleSize === 2 ? view.getUint16(off, false) : view.getUint8(off));
  const mask = sampleSize === 2 ? 0xffff : 0xff;

  if (version >= 3) {
    for (let c = 0; c < 4; c++) {
      const base = samplesOff + c * nSamples * sampleSize;
      const tmp = new Int32Array(nSamples);
      for (let i = 0; i < nSamples; i++) tmp[i] = readSample(base + i * sampleSize);
      // undo two rounds of first-order differencing
      for (let pass = 0; pass < 2; pass++) {
        let prev = 0;
        for (let i = 0; i < nSamples; i++) {
          tmp[i] = (tmp[i] + prev) & mask;
          prev = tmp[i];
        }
      }
      for (let i = 0; i < nSamples; i++) chans[c][i] = tmp[i];
    }
  } else {
    for (let i = 0; i < nSamples; i++) {
      for (let c = 0; c < 4; c++) {
        chans[c][i] = readSample(samplesOff + (i * 4 + c) * sampleSize);
      }
    }
  }

  const p1: BaseChar[] = new Array(nBases);
  const rawPk = new Float64Array(nBases);
  const qual = new Uint8Array(nBases);
  const toBase = (ch: string): BaseChar => {
    const u = ch.toUpperCase();
    return (u === 'A' || u === 'C' || u === 'G' || u === 'T' ? u : 'N') as BaseChar;
  };
  const probIdx: Record<string, number> = { A: 0, C: 1, G: 2, T: 3 };

  if (version >= 3) {
    if (basesOff + nBases * 12 > buffer.byteLength) throw new Error('Truncated SCF file (base data)');
    const pkO = basesOff;
    // peak_index is u32[n] (4n bytes); then prob_A, prob_C, prob_G, prob_T, base, spare1..3 (n bytes each)
    const prO = [4, 5, 6, 7].map((k) => basesOff + k * nBases);
    const chO = basesOff + 8 * nBases;
    for (let i = 0; i < nBases; i++) {
      rawPk[i] = view.getUint32(pkO + i * 4, false);
      const b = toBase(String.fromCharCode(view.getUint8(chO + i)));
      p1[i] = b;
      qual[i] = b === 'N' ? 0 : view.getUint8(prO[probIdx[b]] + i);
    }
  } else {
    if (basesOff + nBases * 12 > buffer.byteLength) throw new Error('Truncated SCF file (base data)');
    for (let i = 0; i < nBases; i++) {
      const o = basesOff + i * 12;
      rawPk[i] = view.getUint32(o, false);
      const b = toBase(String.fromCharCode(view.getUint8(o + 8)));
      p1[i] = b;
      qual[i] = b === 'N' ? 0 : view.getUint8(o + 4 + probIdx[b]);
    }
  }

  const peakPos = new Float64Array(nBases);
  let runningMax = -Infinity;
  for (let i = 0; i < nBases; i++) {
    const val = Number.isFinite(rawPk[i]) ? rawPk[i] : runningMax;
    if (val > runningMax) runningMax = val;
    peakPos[i] = runningMax + (i + 1) * 1e-6;
  }

  const trace = { A: chans[0], C: chans[1], G: chans[2], T: chans[3] };
  const sig = computeOwnPeakSignal(trace, peakPos);
  const s1 = new Float32Array(nBases);
  for (let i = 0; i < nBases; i++) s1[i] = Math.max(sig.A[i], sig.C[i], sig.G[i], sig.T[i]);

  return {
    id,
    fileName,
    p1,
    p2: p1.slice(),
    trace,
    peakPos,
    sig,
    s1,
    s1med: medianOfArray(s1),
    qual,
  };
}
