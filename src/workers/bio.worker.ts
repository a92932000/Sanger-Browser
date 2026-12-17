import { parseTraceBuffer as parseAb1Buffer } from '../core/traceFile';
import {
  alignAllReads,
  parseFastaReference,
  refineIndelAlignments,
} from '../core/aligner';
import {
  callVariants,
  collectIndelHaplotypes,
  estimatePloidyForRead,
} from '../core/variantCaller';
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

function runAlignAndCall(
  sessionId: string,
  requestId: number,
  stage: string,
  fastaText: string | null | undefined,
  samplesMeta: any[],
  settings: any,
  newCores: Record<string, Ab1Core>,
  isDeltaCores: boolean,
  errors: string[]
) {
  const refParsed = fastaText ? parseFastaReference(fastaText) : null;
  let alignment = alignAllReads(cachedCores, refParsed, (done, total) => {
    self.postMessage({ type: 'PROGRESS', sessionId, requestId, stage, done, total });
  });

  let variantResult = callVariants(alignment, samplesMeta, settings);
  const indels = collectIndelHaplotypes(variantResult, alignment);
  if (alignment.hasRef && indels.length > 0) {
    const refined = refineIndelAlignments(alignment, indels);
    if (refined.changed.length > 0) {
      alignment = refined.bundle;
      variantResult = callVariants(alignment, samplesMeta, settings);
    }
  }
  cachedAlignment = alignment;

  const expectedPloidy = samplesMeta[0]?.ploidy;
  const controlReads = samplesMeta
    .filter((s) => s.ctl)
    .map((s) => alignment.reads[s.id])
    .filter((rd) => rd && rd.ok);
  const readMasks: Record<string, Uint8Array> = {};
  for (const [id, rd] of Object.entries(alignment.reads)) {
    const colMask = variantResult.keepMask?.[id];
    if (colMask && rd.ok) {
      const rm = new Uint8Array(rd.p1.length);
      for (let i = 0; i < rd.coord.length; i++) {
        const c = rd.coord[i];
        if (c >= variantResult.cmin && c <= variantResult.cmax) {
          rm[i] = colMask[c - variantResult.cmin];
        }
      }
      readMasks[id] = rm;
    }
  }

  const ploidyEstimates: Record<string, number | null> = {};
  for (const [id, rd] of Object.entries(alignment.reads)) {
    ploidyEstimates[id] = estimatePloidyForRead(
      rd,
      settings.trim5,
      settings.trim3,
      0.15,
      expectedPloidy,
      readMasks[id],
      controlReads,
      readMasks
    );
  }

  const hydratedSamples = samplesMeta.map((s) => ({
    ...s,
    ploidyEst: ploidyEstimates[s.id] ?? s.ploidyEst,
  }));

  self.postMessage({
    type: 'COMPLETE',
    sessionId,
    requestId,
    newCores,
    isDeltaCores,
    alignment,
    ploidyEstimates,
    variantResult,
    errors,
  });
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

      runAlignAndCall(
        sessionId,
        requestId,
        'Aligning reads...',
        msg.fastaText,
        msg.samplesMeta,
        msg.settings,
        cachedCores,
        false,
        errors
      );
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

      runAlignAndCall(
        sessionId,
        requestId,
        'Aligning combined reads...',
        msg.fastaText,
        msg.samplesMeta,
        msg.settings,
        addedCores,
        true,
        errors
      );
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

      runAlignAndCall(
        sessionId,
        requestId,
        'Re-aligning sequences...',
        msg.fastaText,
        msg.samplesMeta,
        msg.settings,
        {},
        true,
        []
      );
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
