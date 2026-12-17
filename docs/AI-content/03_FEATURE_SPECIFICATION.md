# 03 — Feature Specification

## 1. 4-Step Guided Setup Wizard (`src/components/StartupWizardModal.tsx`)
- **Step 1 — Source Selection & Project Naming**:
  - Choose between **Local Files Mode** and **Database Mode**, and toggle **Replace Current Session** vs **Append to Current Session**.
  - Provides an editable **Project Name** input with a **Use Current Time** reset button, defaulting to `formatDefaultProjectName()` (`src/utils/projectName.ts`, local format `YYYY-MM-DD HH:mm:ss`) so new projects never collide when reopening bookmarks.
- **Step 2 — Data Selection, Drag-and-Drop Staging & Explicit CTRL Selection**:
  - Supports dragging and dropping `.ab1`/`.abi`/`.scf` trace files, entire directories, and multiple `.fa`/`.fasta`/`.fna` reference files directly onto the dropzone.
  - Displays an interactive **Staged files** list with drag-and-drop row reordering, per-file removal, and 3-tier SHA-256 deduplication (`src/utils/fileDeduplicator.ts`).
  - In **Database Mode**, selecting a dataset previews its `.ab1` files with per-sample `CTRL` checkboxes (no sample is implicitly defaulted to `CTRL`), requiring at least one `CTRL` sample when $\ge 2$ files are present and merging all region FASTA files via `getRefFiles()` / `mergeFastaFiles()`.
- **Step 3 — Ploidy Configuration**:
  - Requires explicit sample ploidy selection (`2x` Diploid, `3x` Triploid, `4x` Tetraploid, `6x` Hexaploid, or custom integer) prior to running variant calling.
- **Step 4 — Review & Confirm**:
  - Summarizes staged trace count, active FASTA reference, resolved project name, and target ploidy, and prompts/verifies Control (`CTRL`) sample designation before launching Web Worker alignment and syncing project name to `App.tsx`.

## 2. Trace File Ingestion & Deduplication
- **ABIF Parser (`src/core/abifParser.ts`)**:
  - Validates directory and tag byte boundaries against `buffer.byteLength`, reads binary directory entries (`DATA_9`..`DATA_12`), dye order (`FWO__1`, defaulting to `G,A,T,C`), base calls (`PBAS_1`/`PBAS_2`), unsigned 16-bit peak locations (`PLOC_1`/`PLOC_2` via `getUint16`), and Phred qualities (`PCON_1`/`PCON_2`).
  - Enforces monotonically non-decreasing `peakPos` via shared `monotonizePeakPos(rawPk, n)` (`runningMax + (i + 1) * 1e-6`).
  - `computeOwnPeakSignal()` locates true local maxima (`tr[t] >= tr[t-1] && tr[t] >= tr[t+1]`) within $\pm 0.5 \times \text{medianStep}$ of each peak; channels lacking a local maximum default to `0` (`peakSignalConfig.noMaxFallback = 'zero'`) to avoid shoulder-peak false positives.
- **SCF Parser (`src/core/scfParser.ts`)**:
  - Validates `samplesOff >= 128 && basesOff >= 128`, supports Staden SCF v2 (interleaved absolute samples) and v3 (planar 1- or 2-byte samples decoded via two passes of first-order delta-delta integration), and shares `monotonizePeakPos`.
- **3-Tier File Deduplication (`src/utils/fileDeduplicator.ts`)**:
  1. Exact `relativePath` match -> skip.
  2. Same filename + same byte size -> confirm via full-file `SHA-256` (`crypto.subtle.digest`, with deterministic 64-bit FNV-1a fallback in non-secure HTTP contexts).
  3. Automatically appends ` (2)`, ` (3)`, etc. to `displayName` when distinct files share a base name.

## 3. Sequence Alignment (`src/core/aligner.ts`)
- **FASTA Header Parsing**: Extracts `chrom`, `start`, and orientation from `>chr:start-end(+/-)` headers; automatically reverse-complements minus-strand references.
- **K-mer Windowing + Gotoh Local Alignment**:
  - For subjects $> 4000\text{ bp}$, seeds 11-mers (step 3) into `2000 bp` bins to narrow the alignment window before running Gotoh affine-gap Smith-Waterman (`MATCH=2`, `MISMATCH=-3`, `GAP_OPEN=-8`, `GAP_EXT=-3`).
  - Evaluates both forward and reverse-complement orientations; requires `ncol >= 35` and `ident >= 0.72`.
  - Extrapolates collinear overhangs outside `[alnStart, alnEnd]` for display continuity while excluding extrapolated bases from variant calling.
- **Two-Pass Alternate-Haplotype `DEL` & `INS` Left-Alignment (`leftAlignDeletion`, `leftAlignInsertion`, `refineIndelAlignments`)**:
  - In reference-guided mode (`hasRef === true`), after pass-1 `callVariants`, `collectIndelHaplotypes()` normalizes detected `DEL` and `INS` alleles to their leftmost reference coordinates (`bcftools norm` convention).
  - `refineIndelAlignments()` re-evaluates each oriented read against both the wild-type reference slice and left-aligned alternate haplotype slices (with `altToRef` coordinate mapping and support for multiple non-overlapping indels), adopting the alternate alignment when `score(ALT) - score(REF) >= minScoreDelta` (default `0`). When any read updates, pass-2 `callVariants()` refreshes variant sites, frameshift breakpoints, `keepMask`, and VCF coordinates so Chromatogram, Site Panels, Heatmap, and VCF agree.
- **Anchor-Free Consensus Mode**:
  - Selects the highest-scoring read (`validBases * s1med`) as the initial anchor and iteratively aligns remaining reads, extending the consensus array left/right and rebasing coordinates so the leftmost column starts at `1`.

## 4. Variant Calling & Ploidy Estimation (`src/core/variantCaller.ts`)
- **Ploidy Estimation & Diagnostics (`diagnosePloidyForRead` / `estimatePloidyForRead`)**:
  - **INDEL-Masked Isolated SNPs**: Filters clean unmasked positions (`keepMask === 1`, `s1 >= 0.3 * medS1`, flanking neighbors `< 0.12`) for both samples and WT controls.
  - **Multi-Control Calibration & LOH Preservation**: Establishes per-SNP empirical WT reference distributions ($\mu_{\text{ctl}}$ median, $\sigma_c = \max(0.025, 1.4826 \times \text{MAD})$, excluding unstable sites with $\text{MAD} > 0.06$) and retains **Loss of Heterozygosity (`LOH`: Het in CTRL $\to$ Hom in sample)** sites as direct evidence for copy-loss ($M < N$) or mitotic recombination.
  - **Directed Dye-Odds & Mitotic Recombination (`MR`) Model**: Projects expected directed minor-allele signal fractions $f(d', M) = \frac{d'(N - d_0)\mu_{\text{ctl}}}{(M - d')d_0(1 - \mu_{\text{ctl}}) + d'(N - d_0)\mu_{\text{ctl}}} \in [0, 1]$ across copy-loss, copy-gain, and copy-neutral **Mitotic Recombination** ($d' \in \{d_0 - 1, d_0, d_0 + 1\}$, capturing copy-neutral LOH and `1:2 → 2:1` major/minor allele swaps under dye bias).
  - **Nested-Ploidy Gate, BIC Penalty & LOO Stability**: Requires $\ge 2$ independent SNPs and $\ge 25\%$ weighted support on exclusive ratios for nested ploidies (`2x ⊂ 4x`, `2x/3x ⊂ 6x`), applies BIC complexity penalties, enforces `MIN_ACCURACY = 0.60` and Stage-3 margin discrimination, and computes exact **Leave-One-Out (Jackknife)** stability (`looStability`) and studentized residual outlier flags (`outlierCoords`).
- **5-Stage Variant Pipeline (`callVariants`)**:
  1. **End & Intensity Trimming**: Applies strand-aware `trim5`/`trim3`, restricts to `[alnStart, alnEnd]`, filters peaks `< minFrac * s1med`, and filters low-Phred insertions (`minInsQual = 20`, raised to `30` inside homopolymers).
  2. **Unstable Start/End Masking**: Requires 10-bp sliding windows with $\ge 80\%$ major-base agreement and clean low-noise runs (`cleanRuns`).
  3. **Partial Indel Detection (`detectPartialIndels`)**: Scans 24-bp windows across shifts $k \in [-10, 10] \setminus \{0\}$ to detect secondary frameshifted traces (`bestPf >= 0.8`, `bestPf - secondPf >= 0.3`), normalizes bidirectional events (`normalizeEvents`, including 1-bp deletions `c - prev >= 2`), and masks downstream scrambled bases.
  4. **Noisy Tail Masking**: Trims broad overlapping secondary peaks at read 3' ends.
  5. **Allele Ratio, Evidence-Prioritized `ALT` Selection & `keepMask` Export**: Prioritizes non-`REF` channels backed by actual above-cutoff or primary-call variant evidence in any active sample (falling back to `CTRL`/all-sample signal sums only on background columns, with per-sample `sampleAlt` override on triallelic sites) so de novo mutations when `CTRL` is homozygous `REF` (e.g., `chr03:1203053` `C>A` in `TC9_SNV`) are reliably called; computes `ALT / (REF + ALT) * 100`, classifies sites as `SNP`, `DEL`, `INS`, or `MIX`, and outputs per-sample `keepMask` arrays.

## 5. Visualization & Export Tools
- **Overview Bar (`OverviewBar.tsx`)**:
  - Renders multi-color vertical variant type ticks (`SNP`, `DEL`, `INS`, `MIX`) in the top lane.
  - Renders directional pentagonal read coverage bars (flat tail, pointed `3'` arrowhead tip) with high-contrast **CTRL** sky-blue (`#38BDF8`) vs **non-CTRL** yellow (`#FDE047`) fills.
  - Highlights every CTRL-divergent locus or frameshift interval inside non-CTRL read bars with a single uniform high-contrast deep-red (`#DC2626`) marker.
- **Chromatogram, Site Panels & Heatmap Views (`ChromatogramCanvas.tsx`, `SitePanelsView.tsx`, `HeatmapView.tsx`)**:
  - `ChromatogramCanvas` renders variant highlights, non-overlapping INDEL tags (`hdrH = 96`), coordinate axis, Reference/Consensus row, `Found` primer hit lane, frameshift region shading, 4-color trace curves, clean deletion gap connectors (`±0.62 bp`), and base letters (italicized for insertions).
  - **Shared Base Letters (`Hetero` Default)**: `ChromatogramCanvas`, `SitePanelsView`, and `HeatmapView` (`Base calls` mode) share `useDisplayStore.letterMode` (defaulting to `'mirror'` / `Hetero REF/ALT`), rendering heterozygous calls (`C/A`) and preserving them under `Differences only` with uniform trace height across modes.
  - **Shared Variant Filter, Count Badges & Sticky Site Labels**: `SitePanelsView` and `HeatmapView` share `useDisplayStore.hmFilter`, display a top-row `Display variants: X / Y` badge, and `SitePanelsView` defaults to showing all variant sites (`stMax = 0`) with a `position: sticky; left: 0` sample label canvas for horizontal scrolling (while keeping full single-canvas vector/raster export unchanged).
  - **Auto-Resolution**: Initializes `span` from container width using `targetBaseWidthPx = 18` px/bp.
  - **Unified Palette Typing & Resilient Figure Export**: `VAR_DARK` in `canvasLayout.ts` is strictly typed as `Record<VariantType, string>` (`SNP`, `DEL`, `INS`, `MIX`) and shared across `ChromatogramCanvas`, `SitePanelsView`, and `OverviewBar`. `ChromatogramCanvas`, `SitePanelsView`, and `HeatmapView` all export PNG/SVG/PDF via `exportFigureWithRenderer()`, which wraps vector/raster rendering in `try/catch` with `showToast()` error reporting while `SvgVectorContext` enforces null-safe colour fallbacks.
  - Screen-only red triangle overlay marks `center` position (`layout.hdrH - 29`); hover tooltip displays sample name, coordinate, called base, Phred Q, and raw/percentage `A/C/G/T` intensities.
- **Samples & Setting Tabs (`SamplesTabView.tsx`, `SettingTabView.tsx`)**:
  - `SamplesTabView.tsx` includes a warning banner when no `CTRL` sample is checked, **Data Source Management**, auto-applying `Order` selector, `Rename` tools, and `Ploidy` actions (**`Ploidy Statistics`** cohort-wide summary + per-site LOO/LOH/Swap/Outlier review modal with manual SNP toggling & chromatogram jump links, and **`Apply Est. to All`**).
  - `SettingTabView.tsx` manages global bioinformatics analysis parameters.
- **Primer / Sequence Search (`analysisStore.searchPrimers`) & VCF v4.2 Export (`localDbAndVcf.ts`)**:
  - Primer search supports `N` wildcards, mismatch tolerance, and forward/both-strand scanning.
  - Left-aligned VCF v4.2 export (`bcftools norm` convention) outputs polyploid genotypes (`GT:AF`) with dosage overflow correction.

## 6. Workspace Management, Projects & Bookmarks
- **Workspace Home (`WorkspaceHome.tsx`)**:
  - Default entry screen on app startup. Displays a non-intrusive **Previous Session Available** bar (`Restore` / `Start Fresh`) when an IndexedDB snapshot exists; choosing `Start Fresh` dismisses the banner without erasing IndexedDB data.
  - Supports recursive folder and multi-file drag-and-drop (`webkitGetAsEntry`) accepting `.sanger-project.json`, `.sanger-bookmark.json`, `.ab1`/`.abi`/`.scf` trace files, and `.fa`/`.fasta` references.
  - Displays visually prioritized **Recent Bookmarks** and **Recent Projects** lists with **View All** management modals (`ViewAllWorkspaceItemsModal.tsx`).
- **Collapsible Workspace Panel (`WorkspacePanel.tsx`)**:
  - Docked on the left edge of the analysis workspace (`collapsed` by default). Expands to provide inline project renaming, **Save Project (.json)**, **+ Bookmark Current Locus**, quick-switch lists for recent bookmarks/projects, and a summary of active samples and reference sequences.
- **Project Serialization & Reconnection (`projectStorage.ts` & `App.tsx`)**:
  - Exports `.sanger-project.json` containing FASTA reference text, analysis/display settings, sample metadata (`use`, `ctl`, `ploidy`, custom display names), and sample notes.
  - Automatically resolves trace waveforms from bundled dropped files or persisted `FileSystemFileHandle`s; if file handles are unavailable or revoked, loads project metadata/notes into `SamplesTabView` with `missingFile: true` placeholders and an actionable reconnection bar.
- **Locus Bookmarks & Bidirectional Navigation (`bookmarkStorage.ts` & `CreateBookmarkModal.tsx`)**:
  - Captures exact genomic/consensus locus (`chrom`, `pos`, `span`, `activeTab`, nearby variant summary), observation notes, and an embedded `projectSnapshot`.
