# 04 — Development Status

## 1. Completed & Production-Ready Modules (v1.0.10)
- **Core Bioinformatics Engine (`src/core/*`)**:
  - `abifParser.ts`, `scfParser.ts`, `traceFile.ts`: Complete binary parsing with bounds validation, unsigned 16-bit `PLOC` support, shared `monotonizePeakPos`, dye mapping, quality extraction, and local-maxima own-peak signal extraction.
  - `aligner.ts`: Complete Gotoh affine-gap Smith-Waterman aligner with empty-read guard, 11-mer windowing for references, multi-FASTA genomic coordinate parsing, two-pass alternate-haplotype left-alignment refinement for `DEL` and `INS` (`leftAlignDeletion`, `leftAlignInsertion`, `refineIndelAlignments`), and iterative anchor-free consensus assembly.
  - `variantCaller.ts`: Complete 5-stage masking with `keepMask` export, 1-bp deletion normalization fix, `collectIndelHaplotypes` (`DEL` & `INS`) for two-pass refinement, multi-control calibrated ploidy & mitotic recombination estimator (`2x`–`6x`, preserving LOH, `1:2 → 2:1` allele swaps via directed dye-odds projection, nested-ploidy exclusive ratio gating, BIC penalty, and Leave-One-Out outlier diagnostics), and consecutive deletion grouping.
- **State, Worker & Notification Bus (`src/store/*`, `src/workers/bio.worker.ts`, `src/utils/toast.ts`)**:
  - Dual-store separation (`analysisStore` vs `displayStore`, including persistent `letterMode` and `targetBaseWidthPx`), stateful worker core/alignment caching, delta-append ingestion, `(sessionId, requestId)` stale-response cancellation, and non-blocking `ToastContainer`.
- **Workspace, Project & Bookmark System (`WorkspaceHome.tsx`, `WorkspacePanel.tsx`, `CreateBookmarkModal.tsx`, `ViewAllWorkspaceItemsModal.tsx`, `projectStorage.ts`, `bookmarkStorage.ts`)**:
  - Startup `WorkspaceHome` with recursive dropzone, true directory picker (`Open Trace Folder`), non-destructive session recovery bar (`Restore` / `Dismiss`), and two-step deletion protection (`Remove?`).
  - Header-integrated `[☰]` drawer toggle, active project title, `✓ Auto-saved` status, and quick `⚑ Bookmark` button.
  - Portable `.sanger-project.json` export/import with actionable missing-file reconnection bar (`Reconnect Trace Folder` / `Select Missing Files`) and automatic project snapshotting prior to switching projects.
  - Portable `.sanger-bookmark.json` locus bookmarks with in-place title/note editing and optional locus coordinate updating.
- **Onboarding, Visualization & Export (`src/components/*`, `src/utils/vectorCanvas.ts`, `src/utils/localDbAndVcf.ts`)**:
  - `StartupWizardModal.tsx`: 4-step Setup Wizard (Source -> Data & Drag-and-Drop Staging -> Mandatory Ploidy -> Review & Confirm with CTRL check).
  - `OverviewBar.tsx`: Multi-color top variant ticks, directional pentagonal read bars (CTRL `#38BDF8` vs non-CTRL `#FDE047`), and single deep-red (`#DC2626`) non-CTRL diff markers.
  - `ChromatogramCanvas.tsx`, `SitePanelsView.tsx`, `HeatmapView.tsx`, `VariantsTabView.tsx`, `SamplesTabView.tsx`, `SettingTabView.tsx`, PNG/SVG/PDF 1.4 vector exporters, and VCF v4.2 exporter.

## 2. Build & Verification Status
- TypeScript (`tsc`) and Vite production bundle (`vite build`) pass with zero errors across all modules.
- Automated Vitest suite passes **58/58 tests** (`tests/core.test.ts` 28/28, `tests/ploidy.test.ts` 15/15, `tests/realdata.test.ts` 7/7, `tests/indelAlign.test.ts` 5/5, and `tests/svgExport.test.ts` 3/3).
- Root English `README.md` added with live GitHub Pages deployment URL (`https://a92932000.github.io/Sanger-Browser/`).
- Version maintained at `v1.0.10` ready for upstream push.

## Release v1.0.10 Milestone (Completed)
- **Multi-Control Ploidy, LOH & Mitotic Recombination Engine**: Upgraded `diagnosePloidyForRead` / `estimatePloidyForRead` with `keepMask` INDEL filtering, multi-control empirical calibration, LOH preservation, directed dye-odds projection for copy-neutral Mitotic Recombination (`MR`), nested-ploidy exclusive ratio gating (`2x ⊂ 4x`, `2x/3x ⊂ 6x`), Leave-One-Out (`LOO`) stability/outlier diagnostics, and an all-English cohort-wide **Ploidy Statistics & SNP Site Review** modal.
- **Multi-FASTA & Explicit CTRL Workflow**: Loaded and merged all region/folder FASTA references across Database and Folder modes, removed implicit first-sample CTRL defaulting, added Database dataset CTRL selection in `StartupWizardModal`, and added a missing-CTRL reminder banner plus live CTRL-change ploidy recomputation in `SamplesTabView`.
- **Cross-Tab UI Synchronization & Core Hardening**: Shared `letterMode` (default `Hetero`) between `Chromatogram` and `Site Panels`, shared `hmFilter` between `Site Panels` and `Heatmap` with top-row `Display variants: X / Y` badges, defaulted `Site Panels` to show all sites with a sticky left sample-label canvas, added `ResizeObserver` to `OverviewBar`, unified IndexedDB `db.close()` lifecycle (`idbHelper.ts`), deduplicated worker/canvas helpers, and fixed 1-bp deletion normalization, ABIF `Uint16` `PLOC` bounds, and 1-based VCF deletion clamping.
- **Two-Pass DEL/INS Left-Alignment & SVG Export Fix**: Added `collectIndelHaplotypes` + `refineIndelAlignments` so replicates carrying mixed/polyploid tandem-repeat deletions or insertions (such as `PC_FM_TC8` `TC4-1..3` `del 5bp` at `211329..211333`) align and render identically; unified `VAR_DARK: Record<VariantType, string>` (`MIX` key) across views, hardened `SvgVectorContext` against undefined style strings, routed `SitePanelsView` through `exportFigureWithRenderer` with `try/catch` toast reporting, and added root English `README.md` referencing `https://a92932000.github.io/Sanger-Browser/`.
- **Evidence-Prioritized `ALT` Calling, `BaseLetterMode` & `OverviewBar` Ratio-Switch Fix**: Updated Stage-5 `callVariants()` (`variantCaller.ts`) to prioritize non-`REF` alleles supported by actual variant evidence across any active sample rather than `CTRL`-only signal sums (recovering de novo heterozygous/homozygous SNVs when `CTRL` is homozygous `REF`, such as `chr03:1203053` `C>A` in `TC9_SNV`), synchronized `HeatmapView` `Base calls` mode with shared `letterMode`, expanded `BaseLetterMode` to 4 options (`Major`, `Major/Minor` default, `REF/ALT` ↔ `Cons/ALT`, `Off`) ranked by actual `rd.sig` peak intensities (`baseCallDisplay.ts`), and preserved `majorBase/minorBase` order in `OverviewBar.tsx` so allele-ratio-switch loci (`C/T` $\to$ `T/C`) are marked as divergent from `CTRL`.

## Release v1.0.9 Milestone (Completed)
- **4-Step Setup Wizard**: Added drag-and-drop `.ab1`/`.scf`/folder/multi-FASTA staging with `Staged files` reordering, mandatory ploidy step, and CTRL verification.
- **Overview Bar Contrast & Directionality**: Added directional pentagonal read bars (`CTRL` sky-blue vs `non-CTRL` yellow) and single deep-red (`#DC2626`) CTRL-diff markers while preserving multi-color top variant ticks.
- **Chromatogram Display Persistence & Uniform Trace Height**: Persisted `letterMode` (`off` / `major` / `mirror`) in `useDisplayStore`, locked trace height across `Major allele` and `Hetero REF/ALT`, and defaulted initial resolution to `targetBaseWidthPx = 18` px/bp.
- **Samples & Setting Tab Refinements**: Restored `Data Source Management` at top of `SamplesTabView`, auto-applied `Order` selection (`Custom (Manual)` default), left-aligned `Rename` tools, and removed redundant Section 4 visualization settings from `SettingTabView`.

## Release v1.0.8 Milestone (Completed)
- **UI Phases 1–4 & UX Phases A–C**: `WorkspaceHome`, collapsible `WorkspacePanel`, `.sanger-project.json` & `.sanger-bookmark.json` persistence, `CreateBookmarkModal`, `ViewAllWorkspaceItemsModal`, non-destructive IndexedDB recovery, recursive folder drag-and-drop/import, unified `AppHeader`, missing-file reconnection bar, non-blocking `ToastContainer`, and `formatDefaultProjectName()` timestamp project naming.
