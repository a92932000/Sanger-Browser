// Test-only SCF encoder (v3 planar/delta-delta and v2 interleaved) following the Staden layout.
export function toScf(core: any, ver: '3.00' | '2.90'): ArrayBuffer {
  const ns = core.trace.A.length, nb = core.p1.length, ss = 2;
  const samplesLen = ns * 4 * ss, basesLen = nb * 12;
  const buf = new ArrayBuffer(128 + samplesLen + basesLen);
  const dv = new DataView(buf), u8 = new Uint8Array(buf);
  u8.set(new TextEncoder().encode('.scf'), 0);
  dv.setUint32(4, ns); dv.setUint32(8, 128); dv.setUint32(12, nb);
  dv.setUint32(24, 128 + samplesLen); dv.setUint32(32, 128 + samplesLen + basesLen);
  u8.set(new TextEncoder().encode(ver), 36); dv.setUint32(40, ss); dv.setUint32(44, 2);
  const ch = ['A', 'C', 'G', 'T'].map((k) => Int32Array.from(core.trace[k] as Float32Array, (x) => Math.max(0, Math.round(x))));
  const b = 128 + samplesLen;
  if (ver === '3.00') {
    ch.forEach((arr, c) => {
      const d = Int32Array.from(arr);
      for (let pass = 0; pass < 2; pass++) { const o = Int32Array.from(d); for (let i = 0; i < ns; i++) d[i] = (o[i] - (i ? o[i - 1] : 0)) & 0xffff; }
      for (let i = 0; i < ns; i++) dv.setUint16(128 + (c * ns + i) * 2, d[i]);
    });
    const pr: Record<string, number> = { A: 4, C: 5, G: 6, T: 7 };
    for (let i = 0; i < nb; i++) {
      dv.setUint32(b + i * 4, Math.round(core.peakPos[i]));
      for (const [k, idx] of Object.entries(pr)) dv.setUint8(b + idx * nb + i, core.p1[i] === k ? (core.qual?.[i] ?? 30) : 0);
      dv.setUint8(b + 8 * nb + i, core.p1[i].charCodeAt(0));
    }
  } else {
    for (let i = 0; i < ns; i++) for (let c = 0; c < 4; c++) dv.setUint16(128 + (i * 4 + c) * 2, ch[c][i]);
    const pi: Record<string, number> = { A: 0, C: 1, G: 2, T: 3 };
    for (let i = 0; i < nb; i++) {
      const o = b + i * 12;
      dv.setUint32(o, Math.round(core.peakPos[i]));
      for (const k of 'ACGT') dv.setUint8(o + 4 + pi[k], core.p1[i] === k ? (core.qual?.[i] ?? 30) : 0);
      dv.setUint8(o + 8, core.p1[i].charCodeAt(0));
    }
  }
  return buf;
}
