# 03 — Feature Specification

## 1. Trace File Ingestion & Deduplication
- **ABIF Parser (`src/core/abifParser.ts`)**:
  - Reads binary directory entries (`DATA_9`..`DATA_12`), dye order (`FWO__1`, defaulting to `G,A,T,C`), base calls (`PBAS_1`/`PBAS_2`), peak locations (`PLOC_1`/`PLOC_2`), and Phred qualities (`PCON_1`/`PCON_2`).
  - Enforces monotonically non-decreasing `peakPos` (`runningMax + (i + 1) * 1e-6`).
  - `computeOwnPeakSignal()` locates true local maxima (`tr[t] >= tr[t-1] && tr[t] >= tr[t+1]`) within $\pm 0.5 	imes 	ext{medianStep}$ of each peak; channels lacking a local maximum default to `0` (`peakSignalConfig.noMaxFallback = 'zero'`) to avoid shoulder-peak false positives.
- **SCF Parser (`src/core/scfParser.ts`)**:
  - Supports Staden SCF v2 (interleaved absolute samples) and v3 (planar 1- or 2-byte samples decoded via two passes of first-order delta-delta integration).
- **3-Tier File Deduplication (`src/utils/fileDeduplicator.ts`)**:
  1. Exact `relativePath` match -> skip.
  2. Same filename + same byte size -> confirm via full-file `SHA-256` (`crypto.subtle.digest`, with deterministic 64-bit FNV-1a fallback in non-secure HTTP contexts).
  3. Automatically appends ` (2)`, ` (3)`, etc. to `displayName` when distinct files share a base name.

## 2. Sequence Alignment (`src/core/aligner.ts`)
- **FASTA Header Parsing**: Extracts `chrom`, `start`, and orientation from `>chr:start-end(+/-)` headers; automatically reverse-complements minus-strand references.
- **K-mer Windowing + Gotoh Local Alignment**:
  - For subjects $> 4000	ext{ bp}$, seeds 11-mers (step 3) into `2000 bp` bins to narrow the alignment window before running Gotoh affine-gap Smith-Waterman (`MATCH=2`, `MISMATCH=-3`, `GAP_OPEN=-8`, `GAP_EXT=-3`).
  - Evaluates both forward and reverse-complement orientations; requires `ncol >= 35` and `ident >= 0.72`.
  - Extrapolates collinear overhangs outside `[alnStart, alnEnd]` for display continuity while excluding extrapolated bases from variant calling.
- **Anchor-Free Consensus Mode**:
  - Selects the highest-scoring read (`validBases * s1med`) as the initial anchor and iteratively aligns remaining reads, extending the consensus array left/right and rebasing coordinates so the leftmost column starts at `1`.

## 3. Variant Calling & Ploidy Estimation (`src/core/variantCaller.ts`)
- **Ploidy Estimation (`estimatePloidyForRead`)**:
  - Filters high-confidence isolated secondary peaks (`s1 >= 0.3 * medS1`, neighbors `< 0.12`, minor ratio $\ge 0.15$) and scores fit against expected allele fractions $j/n$ for $n \in \{2..6\}$ within $\pm 0.07$ tolerance.
- **5-Stage Variant Pipeline (`callVariants`)**:
  1. **End & Intensity Trimming**: Applies strand-aware `trim5`/`trim3`, restricts to `[alnStart, alnEnd]`, filters peaks `< minFrac * s1med`, and filters low-Phred insertions (`minInsQual = 20`, raised to `30` inside homopolymers).
  2. **Unstable Start/End Masking**: Requires 10-bp sliding windows with $\ge 80\%$ major-base agreement and clean low-noise runs (`cleanRuns`).
  3. **Partial Indel Detection (`detectPartialIndels`)**: Scans 24-bp windows across shifts $k \in [-10, 10] \setminus \{0\}$ to detect secondary frameshifted traces (`bestPf >= 0.8`, `bestPf - secondPf >= 0.3`), normalizes bidirectional events (`normalizeEvents`), and masks downstream scrambled bases.
  4. **Noisy Tail Masking**: Trims broad overlapping secondary peaks at read 3' ends.
  5. **Allele Ratio & Site Classification**: Computes `ALT / (REF + ALT) * 100` using control samples (`ctl`) to pick the primary non-REF channel. Classifies sites as `SNP`, `DEL` (merging consecutive `-` into `del Nbp`), `INS`, or `MIX`, and merges putative partial indels within `12 bp`.

## 4. Visualization & Export Tools
- **Chromatogram View (`ChromatogramCanvas.tsx`)**:
  - Renders variant highlights, non-overlapping INDEL tags, coordinate axis, Reference/Consensus row, `Found` primer hit lane, frameshift region shading, 4-color trace curves, and base letters (italicized for insertions).
  - Screen-only red triangle overlay marks `center` position; hover tooltip displays sample name, coordinate, called base, Phred Q, and raw/percentage `A/C/G/T` intensities.
- **Primer / Sequence Search (`analysisStore.searchPrimers`)**:
  - Accepts FASTA or whitespace/delimiter-separated `name seq` inputs, supports `N` wildcards, configurable mismatch tolerance, and forward/both-strand scanning.
- **VCF v4.2 Export (`generateVcfContent` in `src/utils/localDbAndVcf.ts`)**:
  - Left-aligns single-allele indels (`bcftools norm` convention), anchors deletions on `P - 1`, outputs sequenced insertions (`ALT = anchor + seq`) or symbolic `<INS>` with `SVTYPE=INS;SVLEN=...;IMPRECISE`, and computes unphased polyploid genotypes (`GT:AF`) via `round(AF * ploidy)` with dosage overflow correction.

## 5. Workspace Management, Projects & Bookmarks
- **Workspace Home (`WorkspaceHome.tsx`)**:
  - Default entry screen on app startup. Displays a non-intrusive **Previous Session Available** bar (`Restore` / `Start Fresh`) when an IndexedDB snapshot exists; choosing `Start Fresh` dismisses the banner without erasing IndexedDB data.
  - Supports recursive folder and multi-file drag-and-drop (`webkitGetAsEntry`) accepting `.sanger-project.json`, `.sanger-bookmark.json`, `.ab1`/`.abi`/`.scf` trace files, and `.fa`/`.fasta` references.
  - Displays visually prioritized **Recent Bookmarks** and **Recent Projects** lists with **View All** management modals (`ViewAllWorkspaceItemsModal.tsx`).
- **Collapsible Workspace Panel (`WorkspacePanel.tsx`)**:
  - Docked on the left edge of the analysis workspace (`collapsed` by default). Expands to provide inline project renaming, **Save Project (.json)**, **+ Bookmark Current Locus**, quick-switch lists for recent bookmarks/projects, and a summary of active samples and reference sequences.
- **Project Serialization & Reconnection (`projectStorage.ts` & `App.tsx`)**:
  - Exports `.sanger-project.json` containing FASTA reference text, analysis/display settings, sample metadata (`use`, `ctl`, `ploidy`, custom display names), and sample notes.
  - When re-opening a project, automatically resolves trace waveforms from bundled dropped files or persisted `FileSystemFileHandle`s; if file handles are unavailable or revoked, loads project metadata/notes into `SamplesTabView` with `missingFile: true` placeholders so re-selecting original trace files restores waveforms while preserving all custom sample settings.
- **Locus Bookmarks & Bidirectional Navigation (`bookmarkStorage.ts` & `CreateBookmarkModal.tsx`)**:
  - Captures exact genomic/consensus locus (`chrom`, `pos`, `span`, `activeTab`, nearby variant summary), observation notes, and an embedded `projectSnapshot`.
  - Selecting a bookmark from `WorkspaceHome`, `WorkspacePanel`, or `ViewAllWorkspaceItemsModal` jumps directly to the locus if the project is already active, or automatically loads the bookmark's project context and centers the viewport on the saved coordinate.

### Setup Wizard Project Naming (v1.0.8)
- **Editable Project Name (Step 1)**: `StartupWizardModal` provides a **Project Name** input field with a **Use Current Time** reset button.
- **Auto-Timestamp Fallback**: Uses `formatDefaultProjectName()` (`src/utils/projectName.ts`, local format `YYYY-MM-DD HH:mm:ss`) whenever the user leaves the name unchanged or blank, and as the fallback in `projectStorage.ts`.
- **Confirmation & Sync**: Step 3 (Confirmation) displays the resolved project name; clicking **Start Analysis** syncs it to `App.tsx` via `onProjectNameChange` so bookmarks remain uniquely associated with their originating project.
