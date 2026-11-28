import { Ab1Core } from '../types/sanger';
import { parseAbifBuffer } from './abifParser';
import { parseScfBuffer } from './scfParser';

/** Detects the container by magic bytes (not by extension) and parses ABIF (.ab1/.abi) or SCF. */
export function parseTraceBuffer(buffer: ArrayBuffer, id: string, fileName: string): Ab1Core {
  const u8 = new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength));
  const magic = String.fromCharCode(...u8);
  if (magic === 'ABIF') return parseAbifBuffer(buffer, id, fileName);
  if (magic === '.scf') return parseScfBuffer(buffer, id, fileName);
  throw new Error(`Unrecognized trace file format in ${fileName} (expected ABIF or SCF)`);
}
