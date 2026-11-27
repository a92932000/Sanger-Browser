import { parseAb1Buffer } from '../core/abifParser';
import { alignAllReads, parseFastaReference } from '../core/aligner';
import { estimatePloidyForRead } from '../core/variantCaller';
import { Ab1Core } from '../types/sanger';

export type WorkerRequest =
  | {
      type: 'PARSE_AND_ALIGN';
      files: { id: string; name: string; buffer: ArrayBuffer }[];
      fastaText: string | null;
      trim5: number;
      trim3: number;
    }
  | {
      type: 'REALIGN_ONLY';
      cores: Record<string, Ab1Core>;
      fastaText: string | null;
      trim5: number;
      trim3: number;
    };

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;

  try {
    if (msg.type === 'PARSE_AND_ALIGN') {
      const cores: Record<string, Ab1Core> = {};
      const errors: string[] = [];

      msg.files.forEach((f, idx) => {
        try {
          cores[f.id] = parseAb1Buffer(f.buffer, f.id, f.name);
        } catch (err: any) {
          errors.push(`${f.name}: ${err?.message || 'Parse error'}`);
        }
        self.postMessage({
          type: 'PROGRESS',
          stage: 'Reading .ab1 files...',
          done: idx + 1,
          total: msg.files.length,
        });
      });

      const refParsed = msg.fastaText ? parseFastaReference(msg.fastaText) : null;
      const alignment = alignAllReads(cores, refParsed, (done, total) => {
        self.postMessage({
          type: 'PROGRESS',
          stage: 'Aligning reads...',
          done,
          total,
        });
      });

      const ploidyEstimates: Record<string, number | null> = {};
      for (const [id, rd] of Object.entries(alignment.reads)) {
        ploidyEstimates[id] = estimatePloidyForRead(rd, msg.trim5, msg.trim3);
      }

      self.postMessage({
        type: 'COMPLETE',
        cores,
        alignment,
        ploidyEstimates,
        errors,
      });
    } else if (msg.type === 'REALIGN_ONLY') {
      const refParsed = msg.fastaText ? parseFastaReference(msg.fastaText) : null;
      const alignment = alignAllReads(msg.cores, refParsed, (done, total) => {
        self.postMessage({
          type: 'PROGRESS',
          stage: 'Re-aligning with reference...',
          done,
          total,
        });
      });

      const ploidyEstimates: Record<string, number | null> = {};
      for (const [id, rd] of Object.entries(alignment.reads)) {
        ploidyEstimates[id] = estimatePloidyForRead(rd, msg.trim5, msg.trim3);
      }

      self.postMessage({
        type: 'COMPLETE',
        cores: msg.cores,
        alignment,
        ploidyEstimates,
        errors: [],
      });
    }
  } catch (err: any) {
    self.postMessage({
      type: 'ERROR',
      message: err?.message || 'Unknown worker error',
    });
  }
};
