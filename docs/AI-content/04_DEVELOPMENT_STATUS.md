# 04 — Development Status

## 1. Completed & Verified Modules (v1.0.9)
- **Core Bioinformatics Engine (`src/core/*`)**:
  - `abifParser.ts`, `scfParser.ts`, `traceFile.ts`: Binary ABIF/SCF parsing, dye mapping, Phred quality extraction, and zero-fallback local-maxima peak signal measurement.
  - `aligner.ts`: Gotoh affine-gap Smith-Waterman aligner with 11-mer long-reference windowing, FASTA genomic coordinate parsing, and iterative anchor-free consensus assembly.
  - `traceWarp.ts`: Monotonic piecewise-linear trace warping with overhang slope extrapolation and deletion boundary clamping.
  - `variantCaller.ts`: 5-stage masking, ploidy estimator (`2x`–`6x`), bidirectional partial-indel detection/normalization (`normalizeEvents`), and consecutive deletion grouping.
- **UI Views & Interactive Tools (`src/components/*`)**:
  - `ChromatogramCanvas.tsx`: Full-width multi-track canvas with `hdrH = 96` layered header (non-overlapping coordinate ticks, `del X bp` labels, and screen-only red center triangle), clean deletion gap rendering (`±0.62 bp` smooth baseline drop + dashed gap line), signal hover HUD, and `Export VCF`.
  - `SitePanelsView.tsx` & `HeatmapView.tsx`: Synchronized deletion gap rendering, variant filtering, vector export (`PNG`/`SVG`/`PDF`), and `Export VCF`.
  - `VariantsTabView.tsx`: Restored Variants tab with interactive site jump table, **Export Variants CSV**, **Export Base calls CSV**, and **Export VCF**.
  - `SamplesTabView.tsx`: Updated column layout (`⠿ #`, `Show`, `Ctrl`, `File`, `Ploidy`, `Est.`, `Strand`, `Display name`, `Note`; `MeanQ` removed), drag-and-drop row reordering, similarity/A→Z/reverse sorting, batch rename, and `.sanger_notes.json` sync.
  - `SettingTabView.tsx`, `OverviewBar.tsx`, `AppHeader.tsx`, `StartupWizardModal.tsx`, `LocalDatabaseModal.tsx`.
  - `WorkspaceHome.tsx`, `WorkspacePanel.tsx`, `CreateBookmarkModal.tsx`, `ViewAllWorkspaceItemsModal.tsx`.
- **Persistence & Export (`src/utils/*`)**:
  - `vectorCanvas.ts`: Screen Canvas, SVG, and PDF 1.4 vector exporters.
  - `localDbAndVcf.ts`: VCF v4.2 generator with left-aligned indels and polyploid `GT:AF:BC` formatting.
  - `sessionPersistence.ts`, `projectStorage.ts`, `bookmarkStorage.ts`, `noteStorage.ts`.

## 2. Build & Deployment Status
- TypeScript compilation (`tsc`) and Vite production bundle (`vite build`) pass with zero errors.
- Deployed to `/var/www/html/sanger-browser`.
