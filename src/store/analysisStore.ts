import { create } from 'zustand';
import {
  Ab1Core,
  AlignmentBundle,
  AnalysisSettings,
  FastaSeqEntry,
  FlatDatabaseDataset,
  PrimerHit,
  SampleMeta,
  SourceMode,
  VariantResult,
} from '../types/sanger';
import { callVariants, diagnosePloidyForRead } from '../core/variantCaller';
import { revCompSeq } from '../core/aligner';

function computeStableSeqHash(seq: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const clean = seq.toUpperCase().replace(/[^A-Z-]/g, '');
  for (let i = 0; i < clean.length; i++) {
    const c = clean.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (
    (h1 >>> 0).toString(16).padStart(8, '0') +
    (h2 >>> 0).toString(16).padStart(4, '0').slice(0, 4)
  );
}

export function parseMultiFastaEntries(text: string): FastaSeqEntry[] {
  const entries: FastaSeqEntry[] = [];
  let curName = '';
  let curSeq: string[] = [];
  const flush = () => {
    if (!curName) return;
    const seq = curSeq.join('');
    const hash = computeStableSeqHash(seq);
    entries.push({
      id: `${curName}::${hash}`,
      name: curName,
      seq,
    });
  };
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('>')) {
      flush();
      curName = line.slice(1).trim().split(/\s+/)[0] || `Sequence_${entries.length + 1}`;
      curSeq = [];
    } else {
      curSeq.push(line.replace(/[^A-Za-z-]/g, ''));
    }
  }
  flush();
  return entries;
}

interface AnalysisState {
  // 1. Session State
  sessionId: string;
  activeRequestId: number;
  sourceMode: SourceMode;
  activeDatasetLabel: string;
  dbRootName: string | null;
  dbDatasets: FlatDatabaseDataset[];
  activeDatasetId: string | null;
  rawFastaText: string | null;
  recoveryBanner: string | null;

  // 2. Input Data State
  fastaEntries: FastaSeqEntry[];
  selectedFastaId: string | null;
  globalPloidy: number | null;
  cores: Record<string, Ab1Core>;
  alignment: AlignmentBundle | null;
  fastaText: string | null;
  fastaName: string | null;
  samples: SampleMeta[];

  // 3. Analysis State
  settings: AnalysisSettings;
  ploidyIncludedCoords: number[] | null;
  setPloidyIncludedCoords: (coords: number[] | null) => void;
  variantResult: VariantResult | null;
  primerHits: PrimerHit[];
  isProcessing: boolean;
  progressText: string;
  errors: string[];

  // Actions
  setSourceMode: (mode: SourceMode, datasetLabel?: string) => void;
  setDatabaseCatalog: (
    rootName: string | null,
    datasets: FlatDatabaseDataset[],
    activeId?: string | null
  ) => void;
  setActiveDatasetId: (id: string | null, label?: string) => void;
  setRawFastaText: (raw: string | null) => void;
  setRecoveryBanner: (msg: string | null) => void;
  setGlobalPloidy: (p: number) => void;
  setProcessing: (flag: boolean, text?: string) => void;
  nextRequestId: () => number;
  setIngestionResult: (
    incomingCores: Record<string, Ab1Core>,
    isDeltaCores: boolean,
    alignment: AlignmentBundle,
    samples: SampleMeta[],
    errors: string[],
    precomputedVariants?: VariantResult | null
  ) => void;
  setVariantResultOnly: (variantResult: VariantResult | null) => void;
  setFasta: (text: string | null, name: string | null) => void;
  setFastaCatalog: (
    entries: FastaSeqEntry[],
    selectedId: string | null,
    fileName: string | null
  ) => void;
  selectFastaEntryById: (id: string | null) => {
    fastaText: string | null;
    fastaName: string | null;
  };
  removeSamplesByIds: (ids: string[]) => Record<string, Ab1Core>;
  clearAllSamples: () => void;
  resetSession: () => void;
  updateAnalysisSettings: (partial: Partial<AnalysisSettings>) => void;

  // Sample bio actions (triggers variant re-call)
  updateSampleBio: (
    id: string,
    partial: Partial<Pick<SampleMeta, 'use' | 'ctl' | 'ploidy'>>
  ) => void;
  hideSelectedSamples: () => void;
  showSelectedSamples: () => void;
  applyEstimatedPloidyAll: () => void;

  // Sample display-only actions (NEVER triggers variant re-call)
  updateSampleDisplayOnly: (
    id: string,
    partial: Partial<Pick<SampleMeta, 'name' | 'sel'>>
  ) => void;
  reorderSamples: (fromIndex: number, toIndex: number) => void;
  selectAllSamples: (sel: boolean) => void;
  moveSelectedSamples: (dir: 'up' | 'down' | 'top' | 'bottom') => void;
  sortSamplesAZ: () => void;
  reverseSamplesOrder: () => void;
  sortSamplesBySimilarity: () => void;
  trimCommonPrefixSuffix: () => void;
  resetSampleNames: () => void;
  findReplaceSampleNames: (findStr: string, replStr: string, useRegex: boolean) => void;

  searchPrimers: (rawText: string, maxMismatch: number, bothStrands: boolean) => number;
  clearPrimers: () => void;
}


export type VariantWorkerDispatcher = (
  alignment: AlignmentBundle,
  samples: SampleMeta[],
  settings: AnalysisSettings
) => void;

let activeVariantDispatcher: VariantWorkerDispatcher | null = null;

export function registerVariantWorkerDispatcher(fn: VariantWorkerDispatcher | null) {
  activeVariantDispatcher = fn;
}

function dispatchOrComputeVariants(
  alignment: AlignmentBundle | null,
  samples: SampleMeta[],
  settings: AnalysisSettings,
  currentVariantResult: VariantResult | null
): VariantResult | null {
  if (!alignment) return null;
  if (activeVariantDispatcher) {
    activeVariantDispatcher(alignment, samples, settings);
    return currentVariantResult;
  }
  return callVariants(alignment, samples, settings);
}

export const useAnalysisStore = create<AnalysisState>((set, get) => ({
  sessionId: `sess_${Date.now()}`,
  activeRequestId: 0,
  sourceMode: 'none',
  activeDatasetLabel: '',
  dbRootName: null,
  dbDatasets: [],
  activeDatasetId: null,
  rawFastaText: null,
  recoveryBanner: null,

  fastaEntries: [],
  selectedFastaId: null,
  globalPloidy: 2,
  cores: {},
  alignment: null,
  fastaText: null,
  fastaName: null,
  samples: [],

  settings: {
    detectMixed: true,
    mafMode: 'auto',
    mafCut: 0.2,
    trim5: 40,
    trim3: 30,
    minFrac: 0.1,
    detectIndel: true,
  },
  ploidyIncludedCoords: null,
  setPloidyIncludedCoords: (coords) =>
    set((state) => {
      if (!state.alignment) return { ploidyIncludedCoords: coords };
      const controlReads = state.samples
        .filter((s) => s.ctl)
        .map((s) => state.alignment!.reads[s.id])
        .filter((rd) => rd && rd.ok);
      const expectedPloidy = state.globalPloidy ?? state.samples[0]?.ploidy ?? 3;
      const readMasks: Record<string, Uint8Array> = {};
      if (state.variantResult) {
        for (const s of state.samples) {
          const rd = state.alignment!.reads[s.id];
          const colMask = state.variantResult.keepMask?.[s.id];
          if (rd && rd.ok && colMask) {
            const rm = new Uint8Array(rd.p1.length);
            for (let i = 0; i < rd.coord.length; i++) {
              const c = rd.coord[i];
              if (c >= state.variantResult.cmin && c <= state.variantResult.cmax) {
                rm[i] = colMask[c - state.variantResult.cmin];
              }
            }
            readMasks[s.id] = rm;
          }
        }
      }
      const nextSamples = state.samples.map((s) => {
        const rd = state.alignment!.reads[s.id];
        if (!rd || !rd.ok) return s;
        const diag = diagnosePloidyForRead(rd, {
          t5: state.settings.trim5,
          t3: state.settings.trim3,
          expectedPloidy,
          cleanMask: readMasks[s.id],
          controlReads,
          controlMasks: readMasks,
          includedCoords: coords,
        });
        return { ...s, ploidyEst: diag.estimatedPloidy };
      });
      return { ploidyIncludedCoords: coords, samples: nextSamples };
    }),
  variantResult: null,
  primerHits: [],
  isProcessing: false,
  progressText: '',
  errors: [],

  setSourceMode: (sourceMode, datasetLabel = '') =>
    set({ sourceMode, activeDatasetLabel: datasetLabel }),

  setDatabaseCatalog: (dbRootName, dbDatasets, activeId = null) =>
    set({ dbRootName, dbDatasets, activeDatasetId: activeId }),

  setActiveDatasetId: (activeDatasetId, label) =>
    set((state) => ({
      activeDatasetId,
      activeDatasetLabel: label !== undefined ? label : state.activeDatasetLabel,
    })),

  setRawFastaText: (rawFastaText) => set({ rawFastaText }),

  setRecoveryBanner: (recoveryBanner) => set({ recoveryBanner }),

  setGlobalPloidy: (p) =>
    set((state) => {
      const updatedSamples = state.samples.map((s) => ({ ...s, ploidy: p }));
      const variantResult = dispatchOrComputeVariants(
        state.alignment,
        updatedSamples,
        state.settings,
        state.variantResult
      );
      return { globalPloidy: p, samples: updatedSamples, variantResult };
    }),

  setProcessing: (flag, text = '') => set({ isProcessing: flag, progressText: text }),

  nextRequestId: () => {
    const next = get().activeRequestId + 1;
    set({ activeRequestId: next });
    return next;
  },

  setIngestionResult: (
    incomingCores,
    isDeltaCores,
    alignment,
    samples,
    errors,
    precomputedVariants
  ) => {
    const state = get();
    const mergedCores = isDeltaCores
      ? { ...state.cores, ...incomingCores }
      : incomingCores;
    const variantResult =
      precomputedVariants !== undefined
        ? precomputedVariants
        : callVariants(alignment, samples, state.settings);
    set({
      cores: mergedCores,
      alignment,
      samples,
      variantResult,
      errors,
      isProcessing: false,
      progressText: '',
    });
  },

  setVariantResultOnly: (variantResult) =>
    set({
      variantResult,
      isProcessing: false,
      progressText: '',
    }),

  setFasta: (text, name) => set({ fastaText: text, fastaName: name }),

  setFastaCatalog: (entries, selectedId, fileName) => {
    const chosen = selectedId
      ? entries.find((e) => e.id === selectedId) || entries[0] || null
      : null;
    set({
      fastaEntries: entries,
      selectedFastaId: chosen ? chosen.id : null,
      fastaName: fileName,
      fastaText: chosen ? `>${chosen.name}\n${chosen.seq}\n` : null,
    });
  },

  selectFastaEntryById: (id) => {
    const state = get();
    if (!id) {
      set({ selectedFastaId: null, fastaText: null });
      return { fastaText: null, fastaName: null };
    }
    const found = state.fastaEntries.find((e) => e.id === id);
    if (!found) {
      set({ selectedFastaId: null, fastaText: null });
      return { fastaText: null, fastaName: null };
    }
    const nextText = `>${found.name}\n${found.seq}\n`;
    const nextName = state.fastaName || `${found.name}.fa`;
    set({ selectedFastaId: found.id, fastaText: nextText });
    return { fastaText: nextText, fastaName: nextName };
  },

  removeSamplesByIds: (ids) => {
    const idSet = new Set(ids);
    const state = get();
    const nextCores: Record<string, Ab1Core> = {};
    for (const [k, v] of Object.entries(state.cores)) {
      if (!idSet.has(k)) nextCores[k] = v;
    }
    const nextSamples = state.samples.filter((s) => !idSet.has(s.id));
    if (nextSamples.length === 0) {
      set({
        cores: {},
        samples: [],
        alignment: null,
        variantResult: null,
        primerHits: [],
      });
    } else {
      set({
        cores: nextCores,
        samples: nextSamples,
      });
    }
    return nextCores;
  },

  clearAllSamples: () =>
    set({
      cores: {},
      samples: [],
      alignment: null,
      variantResult: null,
      primerHits: [],
    }),

  resetSession: () =>
    set({
      sessionId: `sess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      activeRequestId: get().activeRequestId + 1,
      sourceMode: 'none',
      activeDatasetLabel: '',
      dbRootName: null,
      dbDatasets: [],
      activeDatasetId: null,
      rawFastaText: null,
      recoveryBanner: null,
      cores: {},
      alignment: null,
      fastaEntries: [],
      selectedFastaId: null,
      fastaText: null,
      fastaName: null,
      samples: [],
      variantResult: null,
      primerHits: [],
      isProcessing: false,
      progressText: '',
      errors: [],
    }),

  updateAnalysisSettings: (partial) =>
    set((state) => {
      const nextSettings = { ...state.settings, ...partial };
      const variantResult = dispatchOrComputeVariants(
        state.alignment,
        state.samples,
        nextSettings,
        state.variantResult
      );
      return { settings: nextSettings, variantResult };
    }),

  updateSampleBio: (id, partial) =>
    set((state) => {
      let nextSamples = state.samples.map((s) => (s.id === id ? { ...s, ...partial } : s));
      const variantResult = dispatchOrComputeVariants(
        state.alignment,
        nextSamples,
        state.settings,
        state.variantResult
      );
      if (partial.ctl !== undefined && state.alignment) {
        const controlReads = nextSamples
          .filter((s) => s.ctl)
          .map((s) => state.alignment!.reads[s.id])
          .filter((rd) => rd && rd.ok);
        const expectedPloidy = state.globalPloidy ?? nextSamples[0]?.ploidy ?? 3;
        const vr = variantResult ?? state.variantResult;
        const readMasks: Record<string, Uint8Array> = {};
        if (vr) {
          for (const s of nextSamples) {
            const rd = state.alignment!.reads[s.id];
            const colMask = vr.keepMask?.[s.id];
            if (rd && rd.ok && colMask) {
              const rm = new Uint8Array(rd.p1.length);
              for (let i = 0; i < rd.coord.length; i++) {
                const c = rd.coord[i];
                if (c >= vr.cmin && c <= vr.cmax) {
                  rm[i] = colMask[c - vr.cmin];
                }
              }
              readMasks[s.id] = rm;
            }
          }
        }
        nextSamples = nextSamples.map((s) => {
          const rd = state.alignment!.reads[s.id];
          if (!rd || !rd.ok) return s;
          const diag = diagnosePloidyForRead(rd, {
            t5: state.settings.trim5,
            t3: state.settings.trim3,
            expectedPloidy,
            cleanMask: readMasks[s.id],
            controlReads,
            controlMasks: readMasks,
            includedCoords: state.ploidyIncludedCoords,
          });
          return { ...s, ploidyEst: diag.estimatedPloidy };
        });
      }
      return { samples: nextSamples, variantResult };
    }),

  hideSelectedSamples: () =>
    set((state) => {
      const nextSamples = state.samples.map((s) => (s.sel ? { ...s, use: false } : s));
      if (!state.alignment) return { samples: nextSamples, variantResult: null };
      const variantResult = dispatchOrComputeVariants(
        state.alignment,
        nextSamples,
        state.settings,
        state.variantResult
      );
      return variantResult ? { samples: nextSamples, variantResult } : { samples: nextSamples };
    }),

  showSelectedSamples: () =>
    set((state) => {
      const nextSamples = state.samples.map((s) => (s.sel ? { ...s, use: true } : s));
      if (!state.alignment) return { samples: nextSamples, variantResult: null };
      const variantResult = dispatchOrComputeVariants(
        state.alignment,
        nextSamples,
        state.settings,
        state.variantResult
      );
      return variantResult ? { samples: nextSamples, variantResult } : { samples: nextSamples };
    }),

  applyEstimatedPloidyAll: () =>
    set((state) => {
      const nextSamples = state.samples.map((s) =>
        s.ploidyEst !== null ? { ...s, ploidy: s.ploidyEst } : s
      );
      if (!state.alignment) return { samples: nextSamples, variantResult: null };
      const variantResult = dispatchOrComputeVariants(
        state.alignment,
        nextSamples,
        state.settings,
        state.variantResult
      );
      return variantResult ? { samples: nextSamples, variantResult } : { samples: nextSamples };
    }),

  reorderSamples: (fromIndex, toIndex) =>
    set((state) => {
      if (
        fromIndex === toIndex ||
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= state.samples.length ||
        toIndex >= state.samples.length
      ) {
        return state;
      }
      const next = [...state.samples];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return { samples: next };
    }),

  updateSampleDisplayOnly: (id, partial) =>
    set((state) => ({
      samples: state.samples.map((s) => (s.id === id ? { ...s, ...partial } : s)),
    })),

  selectAllSamples: (sel) =>
    set((state) => ({
      samples: state.samples.map((s) => ({ ...s, sel })),
    })),

  moveSelectedSamples: (dir) =>
    set((state) => {
      const arr = [...state.samples];
      const n = arr.length;
      if (dir === 'top') {
        const picked = arr.filter((s) => s.sel);
        const rest = arr.filter((s) => !s.sel);
        return { samples: [...picked, ...rest] };
      }
      if (dir === 'bottom') {
        const picked = arr.filter((s) => s.sel);
        const rest = arr.filter((s) => !s.sel);
        return { samples: [...rest, ...picked] };
      }
      if (dir === 'up') {
        for (let i = 1; i < n; i++) {
          if (arr[i].sel && !arr[i - 1].sel) {
            [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]];
          }
        }
        return { samples: arr };
      }
      if (dir === 'down') {
        for (let i = n - 2; i >= 0; i--) {
          if (arr[i].sel && !arr[i + 1].sel) {
            [arr[i + 1], arr[i]] = [arr[i], arr[i + 1]];
          }
        }
        return { samples: arr };
      }
      return {};
    }),

  sortSamplesAZ: () =>
    set((state) => ({
      samples: [...state.samples].sort((a, b) => a.name.localeCompare(b.name)),
    })),

  reverseSamplesOrder: () =>
    set((state) => ({
      samples: [...state.samples].reverse(),
    })),

  sortSamplesBySimilarity: () =>
    set((state) => {
      const vRes = state.variantResult;
      if (!vRes || vRes.sites.length === 0) return {};
      const visible = state.samples.filter((s) => s.use);
      const hidden = state.samples.filter((s) => !s.use);
      if (visible.length <= 2) return { samples: [...visible, ...hidden] };

      const sitePositions = vRes.sites.map((s) => s.pos);
      const vecFor = (id: string) =>
        sitePositions.map((pos) => {
          const r = vRes.ratioMatrix[id]?.[pos - vRes.cmin];
          return Number.isFinite(r) ? r : 0;
        });

      const dist = (a: string, b: string) => {
        const va = vecFor(a);
        const vb = vecFor(b);
        let sum = 0;
        for (let i = 0; i < va.length; i++) sum += Math.abs(va[i] - vb[i]);
        return sum;
      };

      const ordered: SampleMeta[] = [visible[0]];
      const remaining = visible.slice(1);
      while (remaining.length > 0) {
        const lastId = ordered[ordered.length - 1].id;
        let bestIdx = 0;
        let bestD = Infinity;
        for (let i = 0; i < remaining.length; i++) {
          const d = dist(lastId, remaining[i].id);
          if (d < bestD) {
            bestD = d;
            bestIdx = i;
          }
        }
        ordered.push(remaining.splice(bestIdx, 1)[0]);
      }

      return { samples: [...ordered, ...hidden] };
    }),

  trimCommonPrefixSuffix: () =>
    set((state) => {
      const names = state.samples.map((s) => s.name);
      if (names.length < 2) return {};
      let pre = 0;
      const minLen = Math.min(...names.map((n) => n.length));
      while (pre < minLen - 1 && names.every((n) => n[pre] === names[0][pre])) {
        pre++;
      }
      let suf = 0;
      while (
        suf < minLen - pre - 1 &&
        names.every((n) => n[n.length - 1 - suf] === names[0][names[0].length - 1 - suf])
      ) {
        suf++;
      }
      return {
        samples: state.samples.map((s) => ({
          ...s,
          name: s.name.slice(pre, s.name.length - suf) || s.name,
        })),
      };
    }),

  resetSampleNames: () =>
    set((state) => ({
      samples: state.samples.map((s) => ({
        ...s,
        name: s.file.replace(/\.(ab1|abi|scf)$/i, ''),
      })),
    })),

  findReplaceSampleNames: (findStr, replStr, useRegex) =>
    set((state) => {
      if (!findStr) return {};
      try {
        const rx = useRegex ? new RegExp(findStr, 'g') : null;
        return {
          samples: state.samples.map((s) => ({
            ...s,
            name: rx ? s.name.replace(rx, replStr) : s.name.split(findStr).join(replStr),
          })),
        };
      } catch {
        return {};
      }
    }),

  searchPrimers: (rawText, maxMismatch, bothStrands) => {
    const alignment = get().alignment;
    const variantResult = get().variantResult;
    if (!alignment) return 0;

    const targetSeq =
      alignment.hasRef && alignment.refSeq && alignment.refSeq.length > 0
        ? alignment.refSeq
        : variantResult?.cons || alignment.refSeq;
    const targetStart =
      alignment.hasRef && alignment.refSeq && alignment.refSeq.length > 0
        ? alignment.refStart
        : variantResult?.cmin ?? alignment.refStart;

    if (!targetSeq || targetSeq.length === 0) return 0;

    const queries: { name: string; seq: string }[] = [];
    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    let curName = '';
    let curSeq = '';
    const flushFasta = () => {
      if (curName) {
        const clean = curSeq.toUpperCase().replace(/[^ACGTN]/g, '');
        if (clean.length >= 4) {
          queries.push({ name: curName, seq: clean });
        }
        curName = '';
        curSeq = '';
      }
    };

    for (const line of lines) {
      if (line.startsWith('>')) {
        flushFasta();
        curName = line.slice(1).trim() || `seq${queries.length + 1}`;
      } else if (curName && /^[ACGTNacgtn\s]+$/.test(line)) {
        curSeq += line.replace(/\s+/g, '');
      } else {
        flushFasta();
        const parts = line.split(/[\s,;:=]+/).filter(Boolean);
        if (parts.length >= 2) {
          const clean = parts[parts.length - 1].toUpperCase().replace(/[^ACGTN]/g, '');
          if (clean.length >= 4) {
            queries.push({ name: parts.slice(0, -1).join('_'), seq: clean });
          }
        } else if (parts.length === 1) {
          const clean = parts[0].toUpperCase().replace(/[^ACGTN]/g, '');
          if (clean.length >= 4) {
            queries.push({ name: `seq${queries.length + 1}`, seq: clean });
          }
        }
      }
    }
    flushFasta();

    const hits: PrimerHit[] = [];
    queries.forEach((q, qIdx) => {
      const strands: { strand: '+' | '-'; chars: string[] }[] = [
        { strand: '+', chars: q.seq.split('') },
      ];
      if (bothStrands) {
        strands.push({ strand: '-', chars: revCompSeq(q.seq.split('') as any) });
      }

      for (const st of strands) {
        const qLen = st.chars.length;
        if (qLen > targetSeq.length) continue;
        for (let i = 0; i <= targetSeq.length - qLen; i++) {
          let mm = 0;
          let valid = true;
          for (let j = 0; j < qLen; j++) {
            const tb = targetSeq[i + j];
            const qb = st.chars[j];
            if (!tb || tb === 'N' || tb === '-') {
              valid = false;
              break;
            }
            if (qb !== 'N' && tb !== qb) {
              mm++;
              if (mm > maxMismatch) {
                valid = false;
                break;
              }
            }
          }
          if (valid && mm <= maxMismatch) {
            hits.push({
              queryIdx: qIdx,
              colorIdx: qIdx,
              name: q.name,
              start: targetStart + i,
              end: targetStart + i + qLen - 1,
              strand: st.strand,
              mismatches: mm,
            });
          }
        }
      }
    });

    hits.sort((a, b) => a.start - b.start);
    set({ primerHits: hits });
    return hits.length;
  },

  clearPrimers: () => set({ primerHits: [] }),
}));
