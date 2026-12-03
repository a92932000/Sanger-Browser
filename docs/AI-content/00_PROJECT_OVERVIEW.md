# 00 — Project Overview

## 1. Purpose & Scope
**SangerBrowser Web (`sanger-browser-web`, v1.0.9)** is a zero-backend, client-side Sanger sequencing trace viewer, multiple-sequence aligner, polyploid variant caller, and publication-grade figure/VCF exporter ported from R/Shiny (`app.v1.0.3.R`) to TypeScript, React 18, Zustand, and HTML5 Canvas/SVG/PDF vector rendering.

## 2. Core Capabilities
- **Trace Ingestion**: Parses binary `.ab1` / `.abi` (ABIF) and `.scf` (SCF v2/v3) chromatograms directly in the browser via a dedicated Web Worker (`bio.worker.ts`), with local file, directory (`showDirectoryPicker` / `webkitdirectory`), and adaptive local database loading.
- **Alignment & Consensus**: Gotoh affine-gap Smith-Waterman alignment against optional reference FASTA (with genomic coordinate parsing) or iterative anchor-free de novo consensus assembly.
- **Polyploid & Frameshift Variant Calling**: 5-stage quality/homopolymer/frameshift masking, automated ploidy estimation (`2x`–`6x`), bidirectional partial-indel deconvolution, consecutive deletion grouping, and polyploid genotype dosage inference.
- **Interactive Visualization & Vector Export**:
  - **Chromatogram View**: Multi-track 4-channel traces with piecewise-linear trace warping, clean deletion gap termination (`±0.62 bp` baseline drop + dashed gap marker), non-overlapping INDEL tags (`hdrH = 96`), screen-only red center-position triangle, primer hit lanes, and signal hover HUD.
  - **Site Panels View**: Grid of per-variant × per-sample zoomed trace panels with synchronized deletion gap rendering and shared/per-site/per-sample scaling.
  - **Heatmap View**: Interactive allele-ratio `%` heatmap and called-genotype matrix across detected variants or genomic windows.
  - **Variants View**: Sortable/clickable variant summary table with one-click coordinate jump and **Export Variants CSV**, **Export Base calls CSV**, and **Export VCF (v4.2)**.
  - **Samples View**: Drag-and-drop sample reordering, genotype similarity/A→Z/reverse sorting, batch rename (`Trim prefix/suffix`, `Find & Replace`, `Reset`), ploidy/control configuration, and folder-synced `.sanger_notes.json` annotations.
  - **Setting View**: Staged parameter editing with selective pipeline re-execution.
- **Workspace, Projects & Bookmarks**: Home-first workspace (`WorkspaceHome`), collapsible workspace drawer (`WorkspacePanel`), portable `.sanger-project.json` project save/restore with missing-trace reconnection, and self-contained `.sanger-bookmark.json` locus snapshots.

## 3. Repository Structure
```text
sanger-browser-web/
├── docs/AI-content/
│   ├── 00_PROJECT_OVERVIEW.md
│   ├── 01_ARCHITECTURE.md
│   ├── 02_DATA_MODELS.md
│   ├── 03_FEATURE_SPECIFICATION.md
│   ├── 04_DEVELOPMENT_STATUS.md
│   ├── 05_DECISION_LOG.md
│   └── 07_CHANGELOG.md
├── src/
│   ├── components/
│   │   ├── AppHeader.tsx
│   │   ├── ChromatogramCanvas.tsx
│   │   ├── CreateBookmarkModal.tsx
│   │   ├── HeatmapView.tsx
│   │   ├── LocalDatabaseModal.tsx
│   │   ├── OverviewBar.tsx
│   │   ├── SamplesTabView.tsx
│   │   ├── SettingTabView.tsx
│   │   ├── SitePanelsView.tsx
│   │   ├── StartupWizardModal.tsx
│   │   ├── ToastContainer.tsx
│   │   ├── ToolbarPopover.tsx
│   │   ├── VariantsTabView.tsx
│   │   ├── ViewAllWorkspaceItemsModal.tsx
│   │   ├── WorkspaceHome.tsx
│   │   └── WorkspacePanel.tsx
│   ├── core/
│   │   ├── abifParser.ts
│   │   ├── aligner.ts
│   │   ├── scfParser.ts
│   │   ├── traceFile.ts
│   │   ├── traceWarp.ts
│   │   └── variantCaller.ts
│   ├── store/
│   │   ├── analysisStore.ts
│   │   └── displayStore.ts
│   ├── types/
│   │   └── sanger.ts
│   ├── utils/
│   │   ├── bookmarkStorage.ts
│   │   ├── localDbAndVcf.ts
│   │   ├── noteStorage.ts
│   │   ├── projectStorage.ts
│   │   ├── sessionPersistence.ts
│   │   └── vectorCanvas.ts
│   ├── workers/
│   │   └── bio.worker.ts
│   ├── App.tsx
│   ├── main.tsx
│   └── styles.css
└── package.json
```
