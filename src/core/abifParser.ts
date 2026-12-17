import { Ab1Core, BaseChar } from '../types/sanger';

interface DirEntry {
  tagName: string;
  tagNumber: number;
  elementType: number;
  elementSize: number;
  numElements: number;
  dataOffset: number;
}

const DYE_ORDER_DEFAULT: ('A' | 'C' | 'G' | 'T')[] = ['G', 'A', 'T', 'C'];

export function medianOfArray(arr: ArrayLike<number>): number {
  const valid: number[] = [];
  for (let i = 0; i < arr.length; i++) {
    if (Number.isFinite(arr[i])) valid.push(arr[i]);
  }
  if (valid.length === 0) return 0;
  valid.sort((a, b) => a - b);
  const mid = Math.floor(valid.length / 2);
  return valid.length % 2 === 0 ? (valid[mid - 1] + valid[mid]) / 2 : valid[mid];
}

export function parseAbifBuffer(
  buffer: ArrayBuffer,
  id: string,
  fileName: string
): Ab1Core {
  const view = new DataView(buffer);
  if (buffer.byteLength < 128) {
    throw new Error(`File too small (${buffer.byteLength} bytes)`);
  }

  const magic = String.fromCharCode(
    view.getUint8(0),
    view.getUint8(1),
    view.getUint8(2),
    view.getUint8(3)
  );
  if (magic !== 'ABIF') {
    throw new Error(`Invalid ABIF header in ${fileName}`);
  }

  const assertBounds = (offset: number, bytes: number, label: string) => {
    if (offset < 0 || bytes < 0 || offset + bytes > buffer.byteLength) {
      throw new Error(`Corrupted ABIF (${fileName}): ${label} out of bounds`);
    }
  };

  const numElements = view.getInt32(18, false);
  const dataOffset = view.getInt32(26, false);
  assertBounds(dataOffset, numElements * 28, 'directory');

  const entries = new Map<string, DirEntry>();
  for (let i = 0; i < numElements; i++) {
    const offset = dataOffset + i * 28;
    const tagName = String.fromCharCode(
      view.getUint8(offset),
      view.getUint8(offset + 1),
      view.getUint8(offset + 2),
      view.getUint8(offset + 3)
    );
    const tagNumber = view.getInt32(offset + 4, false);
    const elementType = view.getInt16(offset + 8, false);
    const elementSize = view.getInt16(offset + 10, false);
    const count = view.getInt32(offset + 12, false);
    const itemOffset =
      count * elementSize <= 4 ? offset + 20 : view.getInt32(offset + 20, false);

    if (count > 0 && elementSize > 0) {
      assertBounds(itemOffset, count * elementSize, `${tagName}_${tagNumber}`);
    }

    entries.set(`${tagName}_${tagNumber}`, {
      tagName,
      tagNumber,
      elementType,
      elementSize,
      numElements: count,
      dataOffset: itemOffset,
    });
  }

  let dyeOrder = DYE_ORDER_DEFAULT;
  const fwoEntry = entries.get('FWO__1');
  if (fwoEntry && fwoEntry.numElements >= 4) {
    const chars = [0, 1, 2, 3].map((k) =>
      String.fromCharCode(view.getUint8(fwoEntry.dataOffset + k)).toUpperCase()
    ) as ('A' | 'C' | 'G' | 'T')[];
    if (chars.every((c) => ['A', 'C', 'G', 'T'].includes(c))) {
      dyeOrder = chars;
    }
  }

  const rawChannels: Record<'A' | 'C' | 'G' | 'T', Float32Array> = {
    A: new Float32Array(0),
    C: new Float32Array(0),
    G: new Float32Array(0),
    T: new Float32Array(0),
  };

  for (let ch = 0; ch < 4; ch++) {
    const entry = entries.get(`DATA_${9 + ch}`);
    if (!entry) throw new Error(`Missing trace channel DATA_${9 + ch}`);
    const arr = new Float32Array(entry.numElements);
    for (let k = 0; k < entry.numElements; k++) {
      arr[k] = view.getInt16(entry.dataOffset + k * 2, false);
    }
    rawChannels[dyeOrder[ch]] = arr;
  }

  const readBaseString = (tagKey: string): BaseChar[] => {
    const entry = entries.get(tagKey);
    if (!entry) return [];
    const res: BaseChar[] = new Array(entry.numElements);
    for (let k = 0; k < entry.numElements; k++) {
      const ch = String.fromCharCode(view.getUint8(entry.dataOffset + k)).toUpperCase();
      res[k] = (['A', 'C', 'G', 'T'].includes(ch) ? ch : 'N') as BaseChar;
    }
    return res;
  };

  // Keep PBAS / PLOC / PCON from the SAME record set (1 = original calls, 2 = edited calls),
  // otherwise base calls and peak positions can be mismatched.
  const baseSet = entries.has('PBAS_1') ? 1 : 2;
  let p1 = readBaseString(`PBAS_${baseSet}`);
  let p2 = readBaseString(`PBAS_${baseSet === 1 ? 2 : 1}`);

  const plocEntry = entries.get(`PLOC_${baseSet}`) || entries.get('PLOC_1') || entries.get('PLOC_2');
  if (!plocEntry) throw new Error('Missing peak location tag (PLOC)');

  const rawPk = new Float64Array(plocEntry.numElements);
  for (let k = 0; k < plocEntry.numElements; k++) {
    rawPk[k] = view.getUint16(plocEntry.dataOffset + k * 2, false);
  }

  const pconEntry = entries.get(`PCON_${baseSet}`) || entries.get('PCON_1') || entries.get('PCON_2');
  let qualRaw: Uint8Array | undefined;
  if (pconEntry && pconEntry.numElements > 0) {
    qualRaw = new Uint8Array(pconEntry.numElements);
    for (let k = 0; k < pconEntry.numElements; k++) {
      qualRaw[k] = view.getUint8(pconEntry.dataOffset + k);
    }
  }

  const n = Math.min(p1.length, rawPk.length);
  if (n < 20) throw new Error(`Too few base calls (${n})`);

  p1 = p1.slice(0, n);
  const qual = qualRaw && qualRaw.length >= n ? qualRaw.slice(0, n) : undefined;
  p2 = p2.length >= n ? p2.slice(0, n) : [...p2, ...Array(n - p2.length).fill('N')];

  const peakPos = monotonizePeakPos(rawPk, n);

  const sig = computeOwnPeakSignal(rawChannels, peakPos);

  const s1 = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    s1[i] = Math.max(sig.A[i], sig.C[i], sig.G[i], sig.T[i]);
  }
  const s1med = medianOfArray(s1);

  return {
    id,
    fileName,
    p1,
    p2,
    trace: rawChannels,
    peakPos,
    sig,
    s1,
    s1med,
    qual,
  };
}

/**
 * Port of R's own_peak_signal():
 * Searches for true local maxima (tr[i] >= tr[i-1] && tr[i] >= tr[i+1])
 * independently within each dye channel's +/- 0.5 base-cell window.
 */
/**
 * When a channel has no true local maximum inside a base's window, its value at the window centre
 * is just the tail/shoulder of a neighbouring peak. Counting it inflates the "secondary" signal
 * (false SNP/MIX calls next to closely spaced peaks). 'tail' keeps the legacy behaviour.
 */
export const peakSignalConfig = { noMaxFallback: 'zero' as 'zero' | 'tail' };

export function computeOwnPeakSignal(
  trace: { A: Float32Array; C: Float32Array; G: Float32Array; T: Float32Array },
  peakPos: Float64Array
): { A: Float32Array; C: Float32Array; G: Float32Array; T: Float32Array } {
  const n = peakPos.length;
  const nt = trace.A.length;

  const diffs: number[] = [];
  for (let i = 1; i < n; i++) {
    diffs.push(peakPos[i] - peakPos[i - 1]);
  }
  const medianStep = diffs.length > 0 ? medianOfArray(diffs) : 10;
  const halfWin = Math.max(2, Math.round(medianStep * 0.5));

  const channels: ('A' | 'C' | 'G' | 'T')[] = ['A', 'C', 'G', 'T'];
  const out = {
    A: new Float32Array(n),
    C: new Float32Array(n),
    G: new Float32Array(n),
    T: new Float32Array(n),
  };

  for (const ch of channels) {
    const tr = trace[ch];
    const sigArr = out[ch];

    for (let i = 0; i < n; i++) {
      const centerIdx = Math.round(peakPos[i]);
      const lo = Math.max(1, centerIdx - halfWin);
      const hi = Math.min(nt - 2, centerIdx + halfWin);

      let bestLocalMax = -Infinity;
      let foundLocalMax = false;

      for (let t = lo; t <= hi; t++) {
        if (tr[t] >= tr[t - 1] && tr[t] >= tr[t + 1]) {
          if (tr[t] > bestLocalMax) {
            bestLocalMax = tr[t];
            foundLocalMax = true;
          }
        }
      }

      if (foundLocalMax) {
        sigArr[i] = Math.max(0, bestLocalMax);
      } else if (peakSignalConfig.noMaxFallback === 'tail') {
        const safeCenter = Math.max(0, Math.min(nt - 1, centerIdx));
        sigArr[i] = Math.max(0, tr[safeCenter]);
      } else {
        sigArr[i] = 0;
      }
    }
  }
  return out;
}

export function monotonizePeakPos(rawPk: Float64Array, n: number): Float64Array {
  const peakPos = new Float64Array(n);
  let runningMax = -Infinity;
  for (let i = 0; i < n; i++) {
    const val = Number.isFinite(rawPk[i]) ? rawPk[i] : runningMax;
    if (val > runningMax) runningMax = val;
    peakPos[i] = runningMax + (i + 1) * 1e-6;
  }
  return peakPos;
}

