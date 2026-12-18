# 07 — Changelog

## v1.0.10 (2026-12-17) — Multi-Control Ploidy/LOH/Mitotic Recombination Engine, Multi-FASTA Ingestion & Cross-Tab UI Unification
- **Multi-Control Ploidy, LOH & Mitotic Recombination Inference (`variantCaller.ts`, `bio.worker.ts`, `analysisStore.ts`)**:
  - Exported per-sample 5-stage `keepMask` from `callVariants()` and passed sample + control masks into `diagnosePloidyForRead` / `estimatePloidyForRead` so downstream INDEL frameshift regions are excluded from isolated SNP selection.
  - Implemented **Multi-Control Calibration** ($\mu_{\text{ctl}}$ median, robust $\sigma_c$ from MAD, unstable WT site filtering) and preserved **Loss of Heterozygosity (`LOH`: Het in CTRL $\to$ Hom in sample)** sites as direct evidence for copy-loss ($M < N$) and mitotic recombination.
  - Added **Directed Allele-Specific Dye-Odds Projection** in $[0, 1]$ and a copy-neutral **Mitotic Recombination (`MR`)** sub-model ($d' \in \{d_0 - 1, d_0, d_0 + 1\}$) to accurately call `3x` MR samples exhibiting simultaneous LOH and `1:2 → 2:1` major/minor allele swaps even under strong dye bias.
  - Added **Nested-Ploidy Exclusive Ratio Gating** (`2x ⊂ 4x`, `2x/3x ⊂ 6x` requiring $\ge 2$ sites and $\ge 25\%$ exclusive ratio support), BIC complexity scaling, `MIN_ACCURACY = 0.60`, Stage-3 margin discrimination, and exact **Leave-One-Out (`LOO`)** stability & studentized outlier flagging.
  - Recomputed all sample ploidy estimates automatically whenever `CTRL` assignments or manual SNP site selections (`ploidyIncludedCoords`) change.
- **Cohort-Wide Ploidy Statistics & SNP Review Modal (`SamplesTabView.tsx`)**:
  - Added an all-English **Ploidy Estimation Statistics & SNP Site Review** modal (accessible via the toolbar `Ploidy Statistics` button or any row's `Est.` link) featuring an all-samples summary table (`Set`, `Est.`, `MR` badge, `Conf.`, `LOO Stab.`, `SNPs / LOH / swap / out` badges, `2x`–`6x` Accuracy & Log-Likelihood) and per-site diagnostics with `Exclude Outliers`, `Reset to Auto`, manual site checkboxes, and one-click jump to `Chromatogram`.
- **Multi-FASTA Reference Loading & Explicit CTRL Workflow (`localDbAndVcf.ts`, `App.tsx`, `StartupWizardModal.tsx`, `SamplesTabView.tsx`)**:
  - Collected and merged all `.fa`/`.fasta`/`.fna` reference files (`getRefFiles` + `mergeFastaFiles`) in both 2/3-tier Database Mode and Folder Mode.
  - Removed implicit first-sample `CTRL` defaulting; added interactive dataset `CTRL` selection in `StartupWizardModal` Database Mode and a missing-`CTRL` reminder banner in `SamplesTabView`.
- **Cross-Tab UI Synchronization & Core Bug Fixes (`ChromatogramCanvas.tsx`, `SitePanelsView.tsx`, `HeatmapView.tsx`, `OverviewBar.tsx`, `abifParser.ts`, `scfParser.ts`, `aligner.ts`, `idbHelper.ts`, `canvasLayout.ts`, `styles.css`)**:
  - Shared `letterMode` between `Chromatogram` and `Site Panels` with `'mirror'` (`Hetero`) as the default; shared `hmFilter` (`Filter variants`) between `Site Panels` and `Heatmap` with top-row `Display variants: X / Y` badges.
  - Defaulted `Site Panels` to show all variant sites (`stMax = 0`) and added a horizontally aligned `position: sticky; left: 0` sample-label overlay canvas for scrolling wide matrices without altering PNG/SVG/PDF export output.
  - Fixed 1-bp deletion normalization (`c - prev >= 2`) in `variantCaller.ts`, ABIF directory/tag bounds validation and unsigned `getUint16` `PLOC` reading in `abifParser.ts`, SCF offset bounds in `scfParser.ts`, empty-read guard in `aligner.ts`, and 1-based VCF deletion clamping (`Math.max(1, P - 1)`) in `localDbAndVcf.ts`.
  - Offloaded `hideSelectedSamples`, `showSelectedSamples`, and `applyEstimatedPloidyAll` to the Web Worker, centralized IndexedDB connection closing via `idbHelper.ts`, deduplicated `bio.worker.ts` (`runAlignAndCall`) and canvas layout helpers (`canvasLayout.ts`), added `ResizeObserver` to `OverviewBar.tsx`, `Escape` dismissal to `ToolbarPopover.tsx`, and `.btn-secondary` / `.view-toolbar` / `.status-banner` tokens to `styles.css`.
  - **Two-Pass `DEL` & `INS` Left-Alignment Refinement (`aligner.ts`, `variantCaller.ts`, `bio.worker.ts`)**: Added `leftAlignDeletion`, `leftAlignInsertion`, `collectIndelHaplotypes`, and `refineIndelAlignments` (`score(ALT) - score(REF) >= 0`) so biological replicates carrying mixed/polyploid repeat deletions or insertions (such as `PC_FM_TC8` `TC4-1..3` at `211329..211333`) align, call, and render at identical left-aligned coordinates while keeping WT-dominant tracks gap-free.
  - **SVG Figure Export Fix & Hardening (`canvasLayout.ts`, `vectorCanvas.ts`, `ToolbarPopover.tsx`, `SitePanelsView.tsx`, `sanger.ts`)**: Fixed `VAR_DARK` key mismatch (`MIXED` $\to$ `MIX`, typed as `Record<VariantType, string>` and shared across views), added null-safe CSS colour guards in `SvgVectorContext`, attached download anchors to `document.body`, unified `SitePanelsView` figure export onto `exportFigureWithRenderer`, and surfaced any export error via `showToast()`.
  - **Evidence-Prioritized `ALT` Calling & `Heatmap` Hetero Sync (`variantCaller.ts`, `HeatmapView.tsx`)**: Updated Stage-5 `callVariants()` to prioritize non-`REF` channels backed by genuine above-cutoff or primary-call variant evidence in any active sample (with `sampleAlt` support for multiallelic sites and fallback to `CTRL`/all-sample sums on background columns), recovering de novo heterozygous/homozygous SNVs when `CTRL` is homozygous `REF` (such as `chr03:1203053` `C>A` in `TC9_SNV`). Synchronized `HeatmapView` `Base calls` mode with shared `letterMode === 'mirror'` so heterozygous calls (`C/A`) render cleanly and remain highlighted under `Differences only`.
  - **Signal-Ranked `BaseLetterMode` & `OverviewBar` Ratio-Switch Fix (`baseCallDisplay.ts`, `OverviewBar.tsx`, `ChromatogramCanvas.tsx`, `SitePanelsView.tsx`, `HeatmapView.tsx`)**: Expanded `BaseLetterMode` to 4 ordered options (`Major`, `Major/Minor` default, `REF/ALT` dynamically switching to `Cons/ALT` on Consensus axis, `Off`), ranked `Major/Minor` by actual `rd.sig` peak intensities rather than `PBAS` `p1`, and preserved `majorBase/minorBase` order in `OverviewBar.tsx` so allele-ratio-switched loci (`C/T` $\to$ `T/C`) are highlighted as divergent from `CTRL`.
  - **Repository Documentation (`README.md`)**: Added an all-English root `README.md` featuring the live GitHub Pages URL (`https://a92932000.github.io/Sanger-Browser/`), privacy architecture, quick start, workflow, format matrix, deployment guide, and documentation index.
  - Added 15 unit tests in `tests/ploidy.test.ts`, 5 INDEL left-alignment tests in `tests/indelAlign.test.ts`, 3 vector export resilience tests in `tests/svgExport.test.ts`, 5 de novo/triallelic SNV & `BaseLetterMode` tests in `tests/core.test.ts`, and `PC_FM_TC8` + `TC9_SNV` (`chr03:1203053`) golden tests in `tests/realdata.test.ts` (58/58 total tests passing).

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
