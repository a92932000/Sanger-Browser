# 04 — Development Status

## 1. Completed & Production-Ready Modules
- **Core Bioinformatics Engine (`src/core/*`)**:
  - `abifParser.ts`, `scfParser.ts`, `traceFile.ts`: Complete binary parsing, dye mapping, quality extraction, and local-maxima own-peak signal extraction.
  - `aligner.ts`: Complete Gotoh affine-gap Smith-Waterman aligner with 11-mer windowing for references, FASTA genomic coordinate parsing, and iterative anchor-free consensus assembly.
  - `variantCaller.ts`: Complete 5-stage masking, ploidy estimator (`2x`–`6x`), bidirectional partial frameshift indel detection/normalization, and consecutive deletion grouping.
- **State, Worker & Notification Bus (`src/store/*`, `src/workers/bio.worker.ts`, `src/utils/toast.ts`)**:
  - Dual-store separation (`analysisStore` vs `displayStore`), stateful worker core/alignment caching, delta-append ingestion, `(sessionId, requestId)` stale-response cancellation, and non-blocking `ToastContainer`.
- **Workspace, Project & Bookmark System (`WorkspaceHome.tsx`, `WorkspacePanel.tsx`, `CreateBookmarkModal.tsx`, `ViewAllWorkspaceItemsModal.tsx`, `projectStorage.ts`, `bookmarkStorage.ts`)**:
  - Startup `WorkspaceHome` with recursive dropzone, true directory picker (`Open Trace Folder`), non-destructive session recovery bar (`Restore` / `Dismiss`), and two-step deletion protection (`Remove?`).
  - Header-integrated `[☰]` drawer toggle, active project title, `✓ Auto-saved` status, and quick `⚑ Bookmark` button.
  - Portable `.sanger-project.json` export/import with actionable missing-file reconnection bar (`Reconnect Trace Folder` / `Select Missing Files`) and automatic project snapshotting prior to switching projects.
  - Portable `.sanger-bookmark.json` locus bookmarks with in-place title/note editing and optional locus coordinate updating.
- **Visualization & Export (`src/components/*`, `src/utils/vectorCanvas.ts`, `src/utils/localDbAndVcf.ts`)**:
  - `OverviewBar`, `ChromatogramCanvas`, `SitePanelsView`, `HeatmapView`, `SamplesTabView`, `SettingTabView`, PNG/SVG/PDF 1.4 vector exporters, and VCF v4.2 exporter.

## 2. Build & Verification Status
- TypeScript (`tsc`) and Vite production bundle (`vite build`) pass with zero errors across UI Phases 1–4 and UX Audit Phases A–C.

## Release v1.0.8 Milestone (Completed)
- **UI Phases 1–4**: `WorkspaceHome`, collapsible `WorkspacePanel`, `.sanger-project.json` & `.sanger-bookmark.json` persistence, `CreateBookmarkModal`, `ViewAllWorkspaceItemsModal`, and non-destructive IndexedDB recovery.
- **UX Phases A–C**: Recursive folder drag-and-drop/import (ignoring `.sanger_notes.json`), cancel-wizard home preservation, unified `AppHeader` (`[☰]`, clickable project name, `✓ Auto-saved`, quick `⚑ Bookmark`), bookmark editing & locus update, missing-file one-click reconnection bar, auto-snapshot before project switch, two-click destructive confirmation, non-blocking `ToastContainer`, and modal keyboard/CSS standardization.
- **Setup Wizard Default Timestamp Project Naming**: Added `src/utils/projectName.ts` and Step 1 editable Project Name (`YYYY-MM-DD HH:mm:ss` default) in `StartupWizardModal.tsx` to eliminate duplicate `Untitled Project` bookmark collisions.
