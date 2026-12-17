export type BaseChar = 'A' | 'C' | 'G' | 'T' | 'N' | '-';
export type VariantType = 'SNP' | 'DEL' | 'INS' | 'MIX';

/** Sentinel for "this base has no reference/consensus coordinate" (i.e. an insertion).
 *  Deliberately far outside any real coordinate so it can never collide with -1/0/negative positions. */
export const NO_COORD = -2147483648;
export const isMapped = (c: number | null | undefined): c is number =>
  c !== null && c !== undefined && c !== NO_COORD && Number.isFinite(c);

export const BASES: ('A' | 'C' | 'G' | 'T')[] = ['A', 'C', 'G', 'T'];

export const BASE_COL: Record<string, string> = {
  A: '#2E9E3E',
  C: '#1F5FD6',
  G: '#222222',
  T: '#D62728',
  N: '#8E44AD',
  '-': '#888888',
};

export const BASE_FILL: Record<string, string> = {
  A: '#CDEBCB',
  C: '#C9D8F8',
  G: '#DCDCDC',
  T: '#F8CACA',
  '-': '#FFFFFF',
};

export const VAR_COL: Record<VariantType, string> = {
  SNP: '#FFE38A',
  DEL: '#F6B8C4',
  INS: '#D7C2F0',
  MIX: '#FFC38A',
};

export const VAR_DARK: Record<string, string> = {
  SNP: '#C99A00',
  DEL: '#C2185B',
  INS: '#7E4BB5',
  MIX: '#E07000',
  multi: '#3A7FC8',
};

export interface Ab1Core {
  id: string;
  fileName: string;
  p1: BaseChar[];
  p2: BaseChar[];
  trace: {
    A: Float32Array;
    C: Float32Array;
    G: Float32Array;
    T: Float32Array;
  };
  peakPos: Float64Array;
  sig: {
    A: Float32Array;
    C: Float32Array;
    G: Float32Array;
    T: Float32Array;
  };
  s1: Float32Array;
  s1med: number;
  /** Per-base Phred quality (ABIF PCON / SCF prob of called base); undefined if the file has none */
  qual?: Uint8Array;
}

export interface AlignedRead extends Ab1Core {
  ok: boolean;
  why?: string;
  flipped: boolean;
  /** 1-based global coordinate per base index (NO_COORD if the base is an insertion / unmapped) */
  coord: Int32Array;
  ident: number;
  ncol: number;
  /** Base-index range that is part of the real local alignment. Bases outside it have only
   *  extrapolated (collinear) coordinates, i.e. no alignment evidence. */
  alnStart: number;
  alnEnd: number;
}

export interface AlignmentBundle {
  reads: Record<string, AlignedRead>;
  refId: string | null;
  hasRef: boolean;
  chrom: string | null;
  refSeq: BaseChar[] | null;
  refStart: number;
}

export interface SampleMeta {
  id: string;
  file: string;
  /** Display name (changing this ONLY updates Display store, NEVER triggers variant re-call) */
  name: string;
  use: boolean;
  sel: boolean;
  ctl: boolean;
  ploidy: number;
  ploidyEst: number | null;
  relativePath?: string;
  contentHash?: string;
  missingFile?: boolean;
}

export interface AnalysisSettings {
  detectMixed: boolean;
  mafMode: 'auto' | 'custom';
  mafCut: number; // 0.05 .. 0.50 (matches R slider 0.05..0.5, default 0.2)
  trim5: number;  // default 40
  trim3: number;  // default 30
  minFrac: number; // default 0.1
  detectIndel: boolean;
  /** Inserted bases with Phred below this are ignored (default 20; only applies when the file has quality values) */
  minInsQual?: number;
}

export interface SiteFilter {
  min: number | null;
  max: number | null;
  list: string;
}

export interface VariantFilterState {
  draftMin: string;
  draftMax: string;
  draftList: string;
  min: number | null;
  max: number | null;
  list: number[];
}

export interface DisplaySettings {
  center: number;
  span: number;

  // Chromatogram settings
  showLetters: boolean;
  letterMode: 'off' | 'major' | 'mirror';
  targetBaseWidthPx: number;
  showVar: boolean;
  trackPx: number;
  gain: number;
  scale: 'each' | 'shared';
  lwd: number;
  gap: number;
  labelPt: number;
  basePt: number;

  // Site Panels settings
  stLetters: boolean;
  stLetterMode: 'off' | 'major' | 'mirror';
  stScale: 'cell' | 'site' | 'sample';
  stFlank: number;
  stPx: number;
  stW: number;
  stMax: number;
  stLabelPt: number;
  stBasePt: number;
  stLwd: number;
  stGap: number;
  fltSt: SiteFilter;

  // Heatmap settings
  mxType: 'maf' | 'bases';
  mafCols: 'variants' | 'window';
  diffOnly: boolean;
  spFilter: VariantFilterState;
  hmFilter: VariantFilterState;
  hmPx: number;
  cellPt: number;
  hmLabelPt: number;
  fltHm: SiteFilter;

  // Primer annotations visibility
  showAnnot: boolean;
}

export interface PrimerHit {
  queryIdx?: number;
  name: string;
  start: number;
  end: number;
  strand: '+' | '-';
  mismatches: number;
  colorIdx: number;
}

export interface IndelEvent {
  sampleId: string;
  sampleName: string;
  /** Breakpoint coordinate */
  bp: number;
  /** Leftmost coordinate of shifted stretch */
  lo: number;
  /** Rightmost coordinate of shifted stretch */
  hi: number;
  /** Shift size k (k > 0: deletion of k bp; k < 0: insertion of |k| bp) */
  k: number;
  /** Median secondary fraction in shifted region */
  frac: number;
}

export interface VariantSite {
  pos: number;
  ref: string;
  alt: string;
  type: VariantType;
  readsCount: number;
  differCount: number;
  multiCount: number;
  maxRatio: number;
  callsSummary: string;
  /** sampleId -> allele ratio % (0..100) */
  ratios: Record<string, number>;
  /** sampleId -> minor allele base at this site */
  minorAlleles: Record<string, string>;
  /** sampleId -> called base string across [cmin..cmax] */
  genotypes: Record<string, string>;
}

export interface VariantResult {
  cmin: number;
  cmax: number;
  L: number;
  chrom: string | null;
  hasRef: boolean;
  cons: (BaseChar | null)[];
  sites: VariantSite[];
  events: IndelEvent[];
  /** sampleId -> array of reliable base calls across [cmin..cmax] ('' if masked/unreliable, '-' if deleted) */
  baseMatrix: Record<string, string[]>;
  /** sampleId -> array of allele ratios across [cmin..cmax] */
  ratioMatrix: Record<string, Float32Array>;
  /** sampleId -> array of minor allele characters across [cmin..cmax] */
  minorMatrix: Record<string, string[]>;
  /** sampleId -> boolean array indicating insertion right after coordinate */
  insMatrix: Record<string, Uint8Array>;
  /** sampleId -> clean mask across [cmin..cmax] (1 = clean, 0 = masked by trim/INDEL/tail) */
  keepMask?: Record<string, Uint8Array>;
}

export type SourceMode = 'none' | 'local' | 'database';

export interface FastaSeqEntry {
  id: string;
  name: string;
  seq: string;
}

export interface FlatDatabaseDataset {
  id: string;
  speciesName: string;
  regionName: string;
  datasetName: string;
  ab1Count: number;
  refFileName: string | null;
  getAb1Files: () => Promise<File[]>;
  getRefFile: () => Promise<File | null>;
  getRefFiles?: () => Promise<File[]>;
  getDirHandle?: () => FileSystemDirectoryHandle | null;
}
