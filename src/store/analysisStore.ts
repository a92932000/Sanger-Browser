import { create } from 'zustand';
import {
  Ab1Core,
  AlignmentBundle,
  AnalysisSettings,
  PrimerHit,
  SampleMeta,
  VariantResult,
} from '../types/sanger';
import { callVariants } from '../core/variantCaller';
import { revCompSeq } from '../core/aligner';

/**
 * ANALYSIS STORE:
 * Strictly isolated from Display state (sample labels, viewport center/span, plot heights/colors).
 * Editing sample display names, reordering display, or panning NEVER triggers callVariants().
 */
interface AnalysisState {
  globalPloidy: number | null;
  cores: Record<string, Ab1Core>;
  alignment: AlignmentBundle | null;
  fastaText: string | null;
  fastaName: string | null;
  samples: SampleMeta[];
  settings: AnalysisSettings;
  variantResult: VariantResult | null;
  primerHits: PrimerHit[];
  isProcessing: boolean;
  progressText: string;
  errors: string[];

  setGlobalPloidy: (p: number) => void;
  setProcessing: (flag: boolean, text?: string) => void;
  setIngestionResult: (
    cores: Record<string, Ab1Core>,
    alignment: AlignmentBundle,
    samples: SampleMeta[],
    errors: string[]
  ) => void;
  setFasta: (text: string | null, name: string | null) => void;
  updateAnalysisSettings: (partial: Partial<AnalysisSettings>) => void;

  // Sample bio actions (triggers variant re-call)
  updateSampleBio: (id: string, partial: Partial<Pick<SampleMeta, 'use' | 'ctl' | 'ploidy'>>) => void;
  hideSelectedSamples: () => void;
  showSelectedSamples: () => void;
  applyEstimatedPloidyAll: () => void;

  // Sample display-only actions (NEVER triggers variant re-call!)
  updateSampleDisplayOnly: (id: string, partial: Partial<Pick<SampleMeta, 'name' | 'sel'>>) => void;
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

export const useAnalysisStore = create<AnalysisState>((set, get) => ({
  globalPloidy: null,
  cores: {},
  alignment: null,
  refRecords: [],
  selectedRefIdx: 0,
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
  variantResult: null,
  primerHits: [],
  isProcessing: false,
  progressText: '',
  errors: [],

  setGlobalPloidy: (p) =>
    set((state) => {
      const updatedSamples = state.samples.map((s) => ({ ...s, ploidy: p }));
      const variantResult = state.alignment
        ? callVariants(state.alignment, updatedSamples, state.settings)
        : null;
      return { globalPloidy: p, samples: updatedSamples, variantResult };
    }),

  setProcessing: (flag, text = '') => set({ isProcessing: flag, progressText: text }),

  setIngestionResult: (cores, alignment, samples, errors) => {
    const settings = get().settings;
    const variantResult = callVariants(alignment, samples, settings);
    set({
      cores,
      alignment,
      samples,
      variantResult,
      errors,
      isProcessing: false,
      progressText: '',
    });
  },

  setFasta: (text, name) => set({ fastaText: text, fastaName: name }),

  updateAnalysisSettings: (partial) =>
    set((state) => {
      const nextSettings = { ...state.settings, ...partial };
      const variantResult = state.alignment
        ? callVariants(state.alignment, state.samples, nextSettings)
        : null;
      return { settings: nextSettings, variantResult };
    }),

  updateSampleBio: (id, partial) =>
    set((state) => {
      const nextSamples = state.samples.map((s) => (s.id === id ? { ...s, ...partial } : s));
      const variantResult = state.alignment
        ? callVariants(state.alignment, nextSamples, state.settings)
        : null;
      return { samples: nextSamples, variantResult };
    }),

  hideSelectedSamples: () =>
    set((state) => {
      const nextSamples = state.samples.map((s) => (s.sel ? { ...s, use: false } : s));
      const variantResult = state.alignment
        ? callVariants(state.alignment, nextSamples, state.settings)
        : null;
      return { samples: nextSamples, variantResult };
    }),

  showSelectedSamples: () =>
    set((state) => {
      const nextSamples = state.samples.map((s) => (s.sel ? { ...s, use: true } : s));
      const variantResult = state.alignment
        ? callVariants(state.alignment, nextSamples, state.settings)
        : null;
      return { samples: nextSamples, variantResult };
    }),

  applyEstimatedPloidyAll: () =>
    set((state) => {
      const nextSamples = state.samples.map((s) =>
        s.ploidyEst !== null ? { ...s, ploidy: s.ploidyEst } : s
      );
      const variantResult = state.alignment
        ? callVariants(state.alignment, nextSamples, state.settings)
        : null;
      return { samples: nextSamples, variantResult };
    }),

  // Display-only mutations: ZERO variant recomputation!
  reorderSamples: (fromIndex, toIndex) =>
    set((state) => {
      if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= state.samples.length || toIndex >= state.samples.length) {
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

      // Greedy nearest-neighbor ordering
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

    // 有 Reference FASTA 時搜尋 refSeq，否則搜尋 aligned reads 的共識序列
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
