# 01 — System Architecture

## 1. Dual-Store State & Workspace View Architecture
To prevent expensive bioinformatics recalculations during UI interactions, state is partitioned into two Zustand stores:

1. **`useAnalysisStore` (`src/store/analysisStore.ts`)**:
   - Holds session identity (`sessionId`, `activeRequestId`, `sourceMode`), raw parsed traces (`cores`), `alignment`, `fastaEntries`, `samples`, `settings`, `ploidyIncludedCoords` (`number[] | null` for auto vs. manual cohort SNP selection), `variantResult` (including per-sample `keepMask`), and `primerHits`.
   - Mutations to biological parameters (`updateAnalysisSettings`, `updateSampleBio`, `setGlobalPloidy`, `hideSelectedSamples`, `showSelectedSamples`, `applyEstimatedPloidyAll`) all route through `dispatchOrComputeVariants` to offload `CALL_VARIANTS` to the Web Worker (falling back synchronously only if no worker is registered). Toggling `ctl` in `updateSampleBio` or modifying `setPloidyIncludedCoords` immediately recomputes control-calibrated `ploidyEst` across all samples using `variantResult.keepMask`.
   - Display-only sample mutations (`updateSampleDisplayOnly`, `reorderSamples`, `sortSamplesAZ`, `sortSamplesBySimilarity`, `trimCommonPrefixSuffix`, `findReplaceSampleNames`) mutate `samples` without invoking variant calling.

2. **`useDisplayStore` (`src/store/displayStore.ts`)**:
   - Holds top-level workspace routing (`workspaceView: 'home' | 'analysis'`, defaulting to `'home'`), left drawer visibility (`workspacePanelOpen: boolean`, defaulting to `false`), `activeTab` (`'chromatogram' | 'sites' | 'heatmap' | 'samples' | 'setting'`), viewport coordinates (`center`, `span`), shared base letter display mode (`letterMode: 'off' | 'major' | 'mirror'`, defaulting to `'mirror'` / `Hetero REF/ALT`), initial base resolution (`targetBaseWidthPx: 18`), plot dimensions (`trackPx`, `hmPx`, `stPx`, `stW`, `stMax: 0` for showing all variant sites by default), gain, line widths, font sizes, and shared variant site filter (`hmFilter`, shared across `SitePanelsView` and `HeatmapView`).
   - Sharing `letterMode` between `ChromatogramCanvas` and `SitePanelsView` and `hmFilter` between `SitePanelsView` and `HeatmapView` keeps visual inspection synchronized across tabs with zero worker traffic.

## 2. Project & Bookmark Persistence Lifecycle
Three isolated IndexedDB databases manage client-side persistence across reloads:
1. **`sanger_browser_session_v1` (`sessionPersistence.ts` + `idbHelper.ts`)**: Auto-saves the active workspace state on a 400 ms debounce using `openIdb` with deterministic `db.close()` cleanup, updating `lastSavedAt` only when the IndexedDB transaction succeeds (`boolean` return). On startup (`F5`), `App.tsx` loads this snapshot into `recoveredSnapshot` without forcing navigation, allowing `WorkspaceHome` to display a non-intrusive **Restore / Start Fresh** bar.
2. **`sanger_browser_projects_v1` (`projectStorage.ts`)**: Stores up to 15 `RecentProjectEntry` records containing the full `SangerProjectFileV1` JSON snapshot plus optional `FileSystemDirectoryHandle` / `FileSystemFileHandle` references for zero-click trace reloading.
3. **`sanger_browser_bookmarks_v1` (`bookmarkStorage.ts`)**: Stores up to 30 `RecentBookmarkEntry` records containing locus coordinates (`chrom`, `pos`, `span`, `activeTab`, `variantSummary`), user notes, and an embedded `projectSnapshot` (`SangerProjectFileV1`) so opening any bookmark from `WorkspaceHome` or `WorkspacePanel` restores the exact project context and jumps straight to the target locus.

## 3. Web Worker Pipeline & Session Caching (`src/workers/bio.worker.ts`)
All heavy binary parsing, sequence alignment, and variant calling run inside a dedicated module Web Worker (`bio.worker.ts`):

- **Stateful Worker Cache & Shared Post-Alignment Pipeline (`runAlignAndCall`)**: The worker retains `cachedSessionId`, `cachedCores`, and `cachedAlignment` in memory, funneling `PARSE_AND_ALIGN`, `APPEND_AND_ALIGN`, and `REALIGN_ONLY` through a unified `runAlignAndCall()` pipeline that executes first-pass `callVariants()`, collects left-aligned `DEL` and `INS` haplotypes (`collectIndelHaplotypes`), refines read alignments against alternate haplotypes in reference mode (`refineIndelAlignments`, running a second-pass `callVariants()` when coordinates change), builds per-read clean masks (`readMasks` from 5-stage `keepMask`), and runs multi-control calibrated `estimatePloidyForRead()` for every read.
  - `PARSE_AND_ALIGN`: Clears cache, parses incoming `ArrayBuffer`s (transferred zero-copy via `Transferable`), aligns all reads, estimates ploidy, and calls variants.
  - `APPEND_AND_ALIGN`: Parses only newly added files, merges into `cachedCores`, re-aligns combined reads, and returns only `addedCores` (`isDeltaCores: true`) to minimize structured-clone overhead.
  - `REALIGN_ONLY`: Re-runs `alignAllReads` and `callVariants` using `cachedCores` when the user switches FASTA reference entries, modifies `trim5`/`trim3`, or deletes samples (`keepIds`).
  - `CALL_VARIANTS`: Re-runs `callVariants` directly against `cachedAlignment` when ploidy, control flags (`ctl`), sample visibility (`use`), or variant thresholds (`mafMode`, `mafCut`, `detectMixed`, `detectIndel`, `minFrac`) change.
- **Stale-Result Protection**: `App.tsx` increments `activeRequestId` on every dispatch and ignores any `PROGRESS`, `COMPLETE`, or `VARIANTS_COMPLETE` message whose `(sessionId, requestId)` does not match the current store.

## 4. Decoupled Dispatch Bridge (`src/utils/storeBridge.ts`)
Child components (`StartupWizardModal`, `SamplesTabView`) do not hold direct references to the `Worker` instance. Instead, `App.tsx` registers two callbacks on mount:
- `registerWorkerDispatcher(...)` -> `dispatchAb1FilesToStore(...)`
- `registerVariantWorkerDispatcher(...)` -> invoked inside `analysisStore` actions.

## 5. Trace-to-Coordinate Warping (`src/utils/traceWarp.ts`)
Sanger trace samples are evenly spaced in time, whereas aligned bases have variable spacing and unmapped insertions (`NO_COORD`).
- `getReadWarp(rd)` builds a `WeakMap`-cached `WarpTable` (`ct: Float64Array`, `x: Float64Array`) from strictly monotonically increasing `(peakPos, coord)` anchors.
- Interior trace points are piecewise-linearly interpolated between mapped peaks; leading/trailing overhangs are linearly extrapolated using the median trace-steps-per-base slope.
- Deletion gaps clamp flanking trace boundaries (`gLo = cPrev + 0.62`, `gHi = cNext - 0.62`) to smoothly drop flanking peaks to baseline `yBot` and draw a dashed baseline connector across deleted bases.
- `getTraceWindow(ct, cLo, cHi)` uses binary search (`lower_bound` / `upper_bound`) to slice visible trace samples in $O(\log N)$ time.

## 6. Unified Vector Rendering (`src/utils/vectorCanvas.ts`)
All three graphical views (`ChromatogramCanvas`, `HeatmapView`, `SitePanelsView`) draw against the `VectorDrawContext` interface, which is implemented by:
- Native `CanvasRenderingContext2D` (screen rendering & high-DPI PNG export, plus screen-only interactive overlays such as the red center-position triangle at `layout.hdrH - 29` and hover signal HUD)
- `SvgVectorContext` (generates standalone XML `<svg>` with `<clipPath>`, rotated `<text>`, and null-safe CSS colour fallback matching `PdfVectorContext`)
- `PdfVectorContext` (generates raw PDF 1.4 byte streams with Type1 Helvetica/Helvetica-Bold fonts, transformation matrices `Tm`, and white-premixed alpha fills)
