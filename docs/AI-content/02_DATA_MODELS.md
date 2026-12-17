# 02 — Data Models & Schemas

All primary domain types are defined in `src/types/sanger.ts`, with Project and Bookmark schemas defined in `src/utils/projectStorage.ts` and `src/utils/bookmarkStorage.ts`.

## 1. Constants & Coordinate Sentinel
- `NO_COORD = -2147483648` (`Int32` minimum): Marks inserted bases that have no reference/consensus coordinate.
- `isMapped(c)`: Type guard verifying `c !== null && c !== undefined && c !== NO_COORD && Number.isFinite(c)`.
- Color Palettes:
  - `BASE_COL`: `A: '#2E9E3E'`, `C: '#1F5FD6'`, `G: '#222222'`, `T: '#D62728'`, `N: '#8E44AD'`, `'-': '#888888'`
  - `VAR_COL`: `SNP: '#FFE38A'`, `DEL: '#F6B8C4'`, `INS: '#D7C2F0'`, `MIX: '#FFC38A'`
  - Overview Bar High-Contrast Palette (`OverviewBar.tsx`): CTRL bar `#38BDF8` (border `#0284C7`), non-CTRL bar `#FDE047` (border `#CA8A04`), non-CTRL CTRL-divergent locus marker `#DC2626`.

## 2. Core Sequencing & Alignment Interfaces

### `Ab1Core`
Parsed raw trace and basecall data from an ABIF or SCF file:
```typescript
interface Ab1Core {
  id: string;
  fileName: string;
  p1: BaseChar[];        // Primary base calls ('A'|'C'|'G'|'T'|'N'|'-')
  p2: BaseChar[];        // Secondary base calls (PBAS_2 in ABIF, copy of p1 in SCF)
  trace: { A: Float32Array; C: Float32Array; G: Float32Array; T: Float32Array };
  peakPos: Float64Array; // Strictly increasing trace indices of base peaks
  sig: { A: Float32Array; C: Float32Array; G: Float32Array; T: Float32Array }; // Own-peak local maxima
  s1: Float32Array;      // Max channel intensity per base call
  s1med: number;         // Median of s1 across read
  qual?: Uint8Array;     // Phred quality scores (ABIF PCON or SCF called-base prob)
}
```

### `AlignedRead` & `AlignmentBundle`
```typescript
interface AlignedRead extends Ab1Core {
  ok: boolean;
  why?: string;
  flipped: boolean;      // True if reverse-complemented during alignment
  coord: Int32Array;     // 1-based global coordinate per base index (NO_COORD for insertions)
  ident: number;         // Alignment identity (0..1)
  ncol: number;          // Number of aligned columns
  alnStart: number;      // First base index inside local SW alignment (before = extrapolated)
  alnEnd: number;        // Last base index inside local SW alignment (after = extrapolated)
}

interface AlignmentBundle {
  reads: Record<string, AlignedRead>;
  refId: string | null;  // Anchor sample ID when hasRef === false
  hasRef: boolean;
  chrom: string | null;  // Parsed from FASTA header ">chr:start-end(strand)"
  refSeq: BaseChar[] | null;
  refStart: number;      // 1-based genomic start coordinate
}
```

## 3. Sample, Display & Variant Calling Interfaces

### `SampleMeta`
```typescript
interface SampleMeta {
  id: string;
  file: string;
  name: string;          // Editable display name (display-only)
  use: boolean;          // Include in alignment, consensus, variant calling, and plots
  sel: boolean;          // Row selection checkbox for batch actions
  ctl: boolean;          // Control sample flag (defines REF/ALT channel selection)
  ploidy: number;        // Genome copy number (1..16, default 2)
  ploidyEst: number | null; // Auto-estimated ploidy (2..6) or null
  relativePath?: string;
  contentHash?: string;  // Full file SHA-256 (or 64-bit FNV-1a fallback)
  missingFile?: boolean; // True after restore/project load if FileSystemFileHandle is unavailable
}
```

### `DisplaySettings` (`src/types/sanger.ts`)
```typescript
interface DisplaySettings {
  center: number;
  span: number;
  showLetters: boolean;
  letterMode: 'off' | 'major' | 'mirror'; // Default 'mirror' (Hetero), shared by Chromatogram & Site Panels
  targetBaseWidthPx: number;              // Default 18 px/bp for initial auto-span
  showVar: boolean;
  trackPx: number;
  gain: number;
  scale: 'each' | 'shared';
  lwd: number;
  gap: number;
  labelPt: number;
  basePt: number;
  stLetters: boolean;
  stLetterMode: 'off' | 'major' | 'mirror';
  stScale: 'cell' | 'row' | 'shared';
  stFlank: number;
  stPx: number;
  stW: number;
  stMax: number;                          // Default 0 (display all variant sites)
  stLabelPt: number;
  stBasePt: number;
  stLwd: number;
  stGap: number;
  mxType: 'maf' | 'calls';
  mafCols: 'variants' | 'all';
  diffOnly: boolean;
  hmPx: number;
  cellPt: number;
  hmLabelPt: number;
  showAnnot: boolean;
}
```

### `AnalysisSettings`
```typescript
interface AnalysisSettings {
  detectMixed: boolean;  // Enable multi-allelic peak detection (default: true)
  mafMode: 'auto' | 'custom'; // 'auto' uses max(10%, 50% / ploidy)
  mafCut: number;        // Custom minor allele ratio 0.05..0.50 (default: 0.2)
  trim5: number;         // 5' read trim length in bp (default: 40)
  trim3: number;         // 3' read trim length in bp (default: 30)
  minFrac: number;       // Minimum peak intensity fraction of s1med (default: 0.1)
  detectIndel: boolean;  // Enable partial frameshift indel detection (default: true)
  minInsQual?: number;   // Minimum Phred quality for called insertions (default: 20; 30 in homopolymers)
}
```

### `VariantResult`, `VariantSite`, `IndelEvent` & Ploidy Diagnostics
```typescript
interface VariantResult {
  cmin: number;
  cmax: number;
  L: number;             // cmax - cmin + 1
  chrom: string | null;
  hasRef: boolean;
  cons: (BaseChar | null)[];
  sites: VariantSite[];
  events: IndelEvent[];
  baseMatrix: Record<string, string[]>;
  ratioMatrix: Record<string, Float32Array>;
  minorMatrix: Record<string, string[]>;
  insMatrix: Record<string, Uint8Array>;
  keepMask?: Record<string, Uint8Array>; // 1 = clean unmasked column, 0 = masked by trim/INDEL/tail
}

interface PloidyCandidateScore {
  ploidy: number;
  accuracy: number;
  informativeSNPs: number;
  likelihood: number;
  isMitoticRecomb?: boolean;
  exclusiveSupportCount?: number;
  exclusiveSupportRatio?: number;
  disqualifiedByNestedGate?: string;
}

interface PloidySnpDiagnostic {
  coord: number;
  mm: number;
  directedFreq?: number; // Directed WT minor-allele signal fraction in [0, 1]
  muCtl: number | null;
  sigmaCtl: number;
  weight: number;
  residualZ: number;
  looPloidy: number | null;
  looMarginDelta: number;
  isOutlier: boolean;
  isLoh?: boolean;       // Heterozygous in CTRL -> homozygous in sample
  isAlleleSwap?: boolean;// Major/minor allele dosage inversion vs CTRL (e.g. 1:2 -> 2:1)
}

interface PloidyDiagnosis {
  estimatedPloidy: number | null;
  isMitoticRecomb?: boolean;
  expectedPloidy: number;
  totalInformativeSNPs: number;
  lohCount?: number;
  swapCount?: number;
  usedCoords: number[];
  candidateCoords: number[];
  confidence: number;
  looStability: number;
  outlierCoords: number[];
  snpDetails: PloidySnpDiagnostic[];
  candidateScores: PloidyCandidateScore[];
}
```

## 4. Project & Bookmark File Schemas

### `SangerProjectFileV1` (`src/utils/projectStorage.ts`)
Serialized `.sanger-project.json` format for portable workspace export/import:
```typescript
interface SangerProjectFileV1 {
  format: 'sanger-browser-project';
  version: 1;
  projectId: string;
  projectName: string;
  createdAt: string;
  updatedAt: string;
  sourceMode: SourceMode;
  activeDatasetId: string | null;
  activeDatasetLabel: string;
  globalPloidy: number;
  reference: {
    fastaFileName: string | null;
    rawFastaText: string | null;
    selectedFastaId: string | null;
  };
  analysisSettings: AnalysisSettings;
  displaySettings: Partial<DisplaySettings>;
  samples: SangerProjectSampleSpec[];
  notes: Record<string, string>;
}
```

### `SangerBookmarkFileV1` (`src/utils/bookmarkStorage.ts`)
Serialized `.sanger-bookmark.json` format for locus-specific bookmarking and sharing:
```typescript
interface SangerBookmarkFileV1 {
  format: 'sanger-browser-bookmark';
  version: 1;
  bookmarkId: string;
  title: string;
  note: string;
  createdAt: string;
  projectId: string;
  projectName: string;
  locus: {
    chrom: string | null;
    pos: number;
    span: number;
    activeTab: ActiveTab;
    variantSummary: string | null;
  };
  projectSnapshot: SangerProjectFileV1;
}
```

## 5. Persistence Stores
- **IndexedDB (`sanger_browser_session_v1` / `session_state`)**: Stores `PersistedSessionRecord` (`savedAt`, `sourceMode`, `activeDatasetId`, `globalPloidy`, `settings`, `viewRange`, `fastaFileName`, `rawFastaText`, `selectedFastaId`, `samples` with `FileSystemFileHandle`, `dbRootHandle`, `localDirHandle`).
- **IndexedDB (`sanger_browser_projects_v1` / `recent_projects`)**: Stores up to 15 `RecentProjectEntry` records with `snapshot: SangerProjectFileV1`, `dirHandle`, and `fileHandles`.
- **IndexedDB (`sanger_browser_bookmarks_v1` / `recent_bookmarks`)**: Stores up to 30 `RecentBookmarkEntry` records with locus metadata and `snapshot: SangerBookmarkFileV1`.
- **IndexedDB (`sanger_browser_db_handles` / `handles`)**: Stores `primary_db` `FileSystemDirectoryHandle`.
- **Notes (`.sanger_notes.json` & `localStorage` key `sanger_browser_sample_notes_v1`)**: `Record<string, string>` mapping original filename (`SampleMeta.file`) to user annotation text.
