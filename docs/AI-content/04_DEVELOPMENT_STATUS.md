# 04 — Development Status

## 1. Completed & Production-Ready Modules (v1.0.9)
- **Core Bioinformatics Engine (`src/core/*`)**:
  - `abifParser.ts`, `scfParser.ts`, `traceFile.ts`: Complete binary parsing, dye mapping, quality extraction, and local-maxima own-peak signal extraction.
  - `aligner.ts`: Complete Gotoh affine-gap Smith-Waterman aligner with 11-mer windowing for references, FASTA genomic coordinate parsing, and iterative anchor-free consensus assembly.
  - `variantCaller.ts`: Complete 5-stage masking, ploidy estimator (`2x`–`6x`), bidirectional partial frameshift indel detection/normalization, and consecutive deletion grouping.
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
- Deployed to `/var/www/html/sanger-browser` and tagged `v1.0.9` on `origin/main`.

## Release v1.0.9 Milestone (Completed)
- **4-Step Setup Wizard**: Added drag-and-drop `.ab1`/`.scf`/folder/multi-FASTA staging with `Staged files` reordering, mandatory ploidy step, and CTRL verification.
- **Overview Bar Contrast & Directionality**: Added directional pentagonal read bars (`CTRL` sky-blue vs `non-CTRL` yellow) and single deep-red (`#DC2626`) CTRL-diff markers while preserving multi-color top variant ticks.
- **Chromatogram Display Persistence & Uniform Trace Height**: Persisted `letterMode` (`off` / `major` / `mirror`) in `useDisplayStore`, locked trace height across `Major allele` and `Hetero REF/ALT`, and defaulted initial resolution to `targetBaseWidthPx = 18` px/bp.
- **Samples & Setting Tab Refinements**: Restored `Data Source Management` at top of `SamplesTabView`, auto-applied `Order` selection (`Custom (Manual)` default), left-aligned `Rename` tools, and removed redundant Section 4 visualization settings from `SettingTabView`.

## Release v1.0.8 Milestone (Completed)
- **UI Phases 1–4 & UX Phases A–C**: `WorkspaceHome`, collapsible `WorkspacePanel`, `.sanger-project.json` & `.sanger-bookmark.json` persistence, `CreateBookmarkModal`, `ViewAllWorkspaceItemsModal`, non-destructive IndexedDB recovery, recursive folder drag-and-drop/import, unified `AppHeader`, missing-file reconnection bar, non-blocking `ToastContainer`, and `formatDefaultProjectName()` timestamp project naming.
