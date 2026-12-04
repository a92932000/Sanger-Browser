# 07 — Changelog

## v1.0.9 (2026-12-04) — 4-Step Setup Wizard, Overview Contrast & Chromatogram Display Persistence
- **4-Step Setup Wizard (`StartupWizardModal.tsx`)**:
  - Upgraded onboarding to a 4-step workflow: **1. Source Selection** → **2. Data Selection & Drag-and-Drop Staging** (supporting `.ab1`/`.scf`, folders, and multi-FASTA drag-and-drop with `Staged files` list) → **3. Ploidy Configuration** (mandatory ploidy selection) → **4. Review & Confirm** (with CTRL sample check).
- **Overview Bar Visual Overhaul (`OverviewBar.tsx`)**:
  - Added directional pentagonal read bars (flat tail, pointed `3'` arrowhead tip) with high-contrast **CTRL** sky-blue (`#38BDF8`) vs **non-CTRL** yellow (`#FDE047`) fills.
  - Unified all CTRL-divergent markers inside non-CTRL read bars to a single high-contrast deep red (`#DC2626`), while retaining multi-color variant type ticks in the top lane.
- **Chromatogram Base Letters & Resolution (`ChromatogramCanvas.tsx`, `displayStore.ts`)**:
  - Persisted `letterMode` (`off` / `major` / `mirror`) and `setLetterMode` in `useDisplayStore` so `Hetero REF/ALT` and `Off` selections persist across tab switches.
  - Locked `letterSpace` and `traceH` in `Hetero REF/ALT` mode to match `Major allele`, eliminating trace peak height compression.
  - Set default initial base width to `targetBaseWidthPx = 18` px/bp with an interactive `Base width (px/bp)` control in Display Settings.
- **Samples & Setting Tab Refinements (`SamplesTabView.tsx`, `SettingTabView.tsx`)**:
  - Retained `Data Source Management` at the top of `SamplesTabView.tsx`, added `Custom (Manual)` default order with immediate `onChange` sorting (removing the redundant `Apply` button), and left-aligned the `Rename` toolbar next to `Order`.
  - Removed redundant Section 4 (`Display & Visualization`) from `SettingTabView.tsx`.

## v1.0.8 (2026-11-30) — Workspace UI Phases 1–4, UX Audit Phases A–C & Auto-Timestamp Project Naming
- **Workspace, Projects & Bookmarks (UI Phases 1–4)**:
  - Added `WorkspaceHome` launch screen with drag-and-drop ingestion, non-destructive IndexedDB recovery bar, and quick access to Recent Projects and Recent Bookmarks.
  - Added collapsible `WorkspacePanel` drawer, `CreateBookmarkModal`, `ViewAllWorkspaceItemsModal`, and portable `.sanger-project.json` / `.sanger-bookmark.json` persistence (`projectStorage.ts`, `bookmarkStorage.ts`).
- **UX Audit Improvements (UX Phases A–C)**:
  - Recursive folder ingestion via drag-and-drop and `Open Trace Folder` while ignoring `.sanger_notes.json`; cancelling the Setup Wizard from Home keeps users on `WorkspaceHome`.
  - Consolidated `AppHeader` with `[☰]` workspace toggle, clickable active project name, `✓ Auto-saved` indicator, and one-click `⚑ Bookmark` button; collapsed drawer reclaims 100% viewport width.
  - Added bookmark editing with optional current-locus update, missing-file one-click reconnection actions (`Reconnect Trace Folder` / `Select Missing Files`), auto-snapshot protection before switching projects, and two-click (`✕` -> `Remove?`) deletion guard.
  - Replaced blocking `alert()`/`confirm()` dialogs with non-blocking `ToastContainer` (`src/utils/toast.ts`) and standardized modal `Escape` handling, `autoFocus`, and CSS tokens.
- **Project Naming Improvement**:
  - Added `src/utils/projectName.ts` (`formatDefaultProjectName`, format `YYYY-MM-DD HH:mm:ss`) and editable **Project Name** input in `StartupWizardModal` Step 1 (with **Use Current Time** button and Step 3 confirmation) so unnamed new projects no longer collide when reopening bookmarks.

## Current Release — UX Audit Polish & Workflow Refinement (Phases A–C)
- **Navigation & Layout (`AppHeader.tsx`, `WorkspacePanel.tsx`, `styles.css`)**:
  - Added header-anchored `[☰]` workspace drawer toggle, clickable active project title, `✓ Auto-saved` indicator, and one-click `⚑ Bookmark` CTA; removed redundant header wizard/session buttons.
  - Collapsed `WorkspacePanel` completely (`return null`) when closed so `ChromatogramCanvas` spans 100% viewport width; reorganized drawer actions into a compact 2-column grid and replaced the read-only `Loaded Traces` list with a concise project summary and `Manage Samples` shortcut.
- **Safety, Recovery & Bookmark Editing (`App.tsx`, `CreateBookmarkModal.tsx`, `ViewAllWorkspaceItemsModal.tsx`, `WorkspaceHome.tsx`)**:
  - Fixed folder drag-and-drop JSON detection so dotfiles (`.sanger_notes.json`) and unrelated lab JSON files never block `.ab1`/`.scf` trace loading (`C-01`).
  - Implemented true recursive directory selection (`showDirectoryPicker` + `webkitdirectory` fallback) for `Open Trace Folder` (`C-02`).
  - Added two-step `✕` -> `Remove?` confirmation on project/bookmark deletion (`C-03`) and automatic IndexedDB snapshotting before switching projects (`M-05`).
  - Added in-place bookmark editing (`Edit Bookmark` mode) with optional locus coordinate update (`H-02`), `Escape` key dismissal (`M-04`), and automatic search reset in `ViewAllWorkspaceItemsModal` (`M-02`).
  - Added an actionable missing-file reconnection bar (`Reconnect Trace Folder` / `Select Missing Files`) when opening transferred projects (`H-03`).
- **Feedback & Design Consistency (`ToastContainer.tsx`, `toast.ts`, `styles.css`)**:
  - Replaced blocking `alert()` dialogs with a non-blocking toast notification stack (`M-03`) and unified modal design tokens (`.ws-modal-*`, `L-01`).

## Prior Release — Workspace, Project & Bookmark System (Phases 1–4)
- **Workspace Home & Collapsible Workspace Panel**:
  - Built `WorkspaceHome.tsx` with recursive file/folder dropzone, IndexedDB session recovery bar, and `Recent Bookmarks` / `Recent Projects` cards.
- **Portable `.sanger-project.json` & `.sanger-bookmark.json`**:
  - Implemented `projectStorage.ts`, `bookmarkStorage.ts`, `CreateBookmarkModal.tsx`, and `ViewAllWorkspaceItemsModal.tsx` with bidirectional cross-project locus navigation.

## Baseline Release — Core Bioinformatics & Visualization Engine
- Implemented ABIF/SCF binary parsers, K-mer + Gotoh local/consensus aligner, 5-stage polyploid & partial-indel variant caller, dual-store Zustand + Web Worker architecture, Canvas2D/SVG/PDF 1.4 vector exporters, and VCF v4.2 export.
