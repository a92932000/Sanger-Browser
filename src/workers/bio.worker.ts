import { parseTraceBuffer as parseAb1Buffer } from '../core/traceFile';
import { alignAllReads, parseFastaReference } from '../core/aligner';
import { callVariants, estimatePloidyForRead } from '../core/variantCaller';
import { Ab1Core, AlignmentBundle, AnalysisSettings, SampleMeta } from '../types/sanger';

export type WorkerRequest =
  | {
      type: 'PARSE_AND_ALIGN';
      sessionId: string;
      requestId: number;
      files: { id: string; name: string; buffer: ArrayBuffer }[];
      fastaText: string | null;
      settings: AnalysisSettings;
      samplesMeta: SampleMeta[];
    }
  | {
      type: 'APPEND_AND_ALIGN';
      sessionId: string;
      requestId: number;
      files: { id: string; name: string; buffer: ArrayBuffer }[];
      fallbackCores?: Record<string, Ab1Core>;
      fastaText: string | null;
      settings: AnalysisSettings;
      samplesMeta: SampleMeta[];
    }
  | {
      type: 'REALIGN_ONLY';
      sessionId: string;
      requestId: number;
      keepIds?: string[];
      fallbackCores?: Record<string, Ab1Core>;
      fastaText: string | null;
      settings: AnalysisSettings;
      samplesMeta: SampleMeta[];
    }
  | {
      type: 'CALL_VARIANTS';
      sessionId: string;
      requestId: number;
      fallbackAlignment?: AlignmentBundle | null;
      settings: AnalysisSettings;
      samplesMeta: SampleMeta[];
    };

// Stateful worker cache bound to current sessionId to avoid redundant Structured Clone transfers
let cachedSessionId = '';
let cachedCores: Record<string, Ab1Core> = {};
let cachedAlignment: AlignmentBundle | null = null;

function ensureSessionCache(sessionId: string, fallbackCores?: Record<string, Ab1Core>) {
  if (cachedSessionId !== sessionId) {
    cachedSessionId = sessionId;
    cachedCores = fallbackCores ? { ...fallbackCores } : {};
    cachedAlignment = null;
  } else if (Object.keys(cachedCores).length === 0 && fallbackCores) {
    cachedCores = { ...fallbackCores };
  }
}

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;
  const { sessionId, requestId } = msg;

  try {
    if (msg.type === 'PARSE_AND_ALIGN') {
      cachedSessionId = sessionId;
      cachedCores = {};
      cachedAlignment = null;
      const errors: string[] = [];

      msg.files.forEach((f, idx) => {
        try {
          cachedCores[f.id] = parseAb1Buffer(f.buffer, f.id, f.name);
        } catch (err: any) {
          errors.push(`${f.name}: ${err?.message || 'Parse error'}`);
        }
        self.postMessage({
          type: 'PROGRESS',
          sessionId,
          requestId,
          stage: 'Parsing .ab1 files...',
          done: idx + 1,
          total: msg.files.length,
        });
      });

      const refParsed = msg.fastaText ? parseFastaReference(msg.fastaText) : null;
      const alignment = alignAllReads(cachedCores, refParsed, (done, total) => {
        self.postMessage({
          type: 'PROGRESS',
          sessionId,
          requestId,
          stage: 'Aligning reads...',
          done,
          total,
        });
      });
      cachedAlignment = alignment;

      const ploidyEstimates: Record<string, number | null> = {};
      for (const [id, rd] of Object.entries(alignment.reads)) {
        ploidyEstimates[id] = estimatePloidyForRead(rd, msg.settings.trim5, msg.settings.trim3);
      }

      const hydratedSamples = msg.samplesMeta.map((s) => ({
        ...s,
        ploidyEst: ploidyEstimates[s.id] ?? s.ploidyEst,
      }));
      const variantResult = callVariants(alignment, hydratedSamples, msg.settings);

      self.postMessage({
        type: 'COMPLETE',
        sessionId,
        requestId,
        newCores: cachedCores,
        isDeltaCores: false,
        alignment,
        ploidyEstimates,
        variantResult,
        errors,
      });
    } else if (msg.type === 'APPEND_AND_ALIGN') {
      ensureSessionCache(sessionId, msg.fallbackCores);
      const addedCores: Record<string, Ab1Core> = {};
      const errors: string[] = [];

      msg.files.forEach((f, idx) => {
        try {
          const parsed = parseAb1Buffer(f.buffer, f.id, f.name);
          cachedCores[f.id] = parsed;
          addedCores[f.id] = parsed;
        } catch (err: any) {
          errors.push(`${f.name}: ${err?.message || 'Parse error'}`);
        }
        self.postMessage({
          type: 'PROGRESS',
          sessionId,
          requestId,
          stage: 'Parsing newly added .ab1 files...',
          done: idx + 1,
          total: msg.files.length,
        });
      });

      const refParsed = msg.fastaText ? parseFastaReference(msg.fastaText) : null;
      const alignment = alignAllReads(cachedCores, refParsed, (done, total) => {
        self.postMessage({
          type: 'PROGRESS',
          sessionId,
          requestId,
          stage: 'Aligning combined reads...',
          done,
          total,
        });
      });
      cachedAlignment = alignment;

      const ploidyEstimates: Record<string, number | null> = {};
      for (const [id, rd] of Object.entries(alignment.reads)) {
        ploidyEstimates[id] = estimatePloidyForRead(rd, msg.settings.trim5, msg.settings.trim3);
      }

      const hydratedSamples = msg.samplesMeta.map((s) => ({
        ...s,
        ploidyEst: ploidyEstimates[s.id] ?? s.ploidyEst,
      }));
      const variantResult = callVariants(alignment, hydratedSamples, msg.settings);

      self.postMessage({
        type: 'COMPLETE',
        sessionId,
        requestId,
        newCores: addedCores,
        isDeltaCores: true,
        alignment,
        ploidyEstimates,
        variantResult,
        errors,
      });
    } else if (msg.type === 'REALIGN_ONLY') {
      ensureSessionCache(sessionId, msg.fallbackCores);

      if (msg.keepIds) {
        const keepSet = new Set(msg.keepIds);
        for (const id of Object.keys(cachedCores)) {
          if (!keepSet.has(id)) {
            delete cachedCores[id];
          }
        }
      }

      const refParsed = msg.fastaText ? parseFastaReference(msg.fastaText) : null;
      const alignment = alignAllReads(cachedCores, refParsed, (done, total) => {
        self.postMessage({
          type: 'PROGRESS',
          sessionId,
          requestId,
          stage: 'Re-aligning sequences...',
          done,
          total,
        });
      });
      cachedAlignment = alignment;

      const ploidyEstimates: Record<string, number | null> = {};
      for (const [id, rd] of Object.entries(alignment.reads)) {
        ploidyEstimates[id] = estimatePloidyForRead(rd, msg.settings.trim5, msg.settings.trim3);
      }

      const hydratedSamples = msg.samplesMeta.map((s) => ({
        ...s,
        ploidyEst: ploidyEstimates[s.id] ?? s.ploidyEst,
      }));
      const variantResult = callVariants(alignment, hydratedSamples, msg.settings);

      self.postMessage({
        type: 'COMPLETE',
        sessionId,
        requestId,
        newCores: {},
        isDeltaCores: true,
        alignment,
        ploidyEstimates,
        variantResult,
        errors: [],
      });
    } else if (msg.type === 'CALL_VARIANTS') {
      const targetAlign =
        cachedSessionId === sessionId && cachedAlignment
          ? cachedAlignment
          : msg.fallbackAlignment || null;

      if (!targetAlign) {
        self.postMessage({
          type: 'VARIANTS_COMPLETE',
          sessionId,
          requestId,
          variantResult: null,
        });
        return;
      }

      cachedSessionId = sessionId;
      cachedAlignment = targetAlign;
      const variantResult = callVariants(targetAlign, msg.samplesMeta, msg.settings);

      self.postMessage({
        type: 'VARIANTS_COMPLETE',
        sessionId,
        requestId,
        variantResult,
      });
    }
  } catch (err: any) {
    self.postMessage({
      type: 'ERROR',
      sessionId,
      requestId,
      message: err?.message || 'Unknown worker error',
    });
  }
};
