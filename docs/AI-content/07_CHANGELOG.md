# 07 — Changelog

## v1.0.9 (2026-12-03) — Visualization Refinement, Variants Tab Restoration & Sample Table Layout
- **Chromatogram Header & Center Indicator (`ChromatogramCanvas.tsx`)**:
  - Restored the screen-only red center-position triangle (`#D62728`) in the `CanvasRenderingContext2D` render pass (`tipY = layout.hdrH - 29`) without polluting `VectorDrawContext` exports.
  - Increased header height to `hdrH = 96` and separated coordinate ticks (`y = 26`), italic INDEL labels (`y = 58`), center indicator (`y = 67`), and variant column highlights (`y = 68+`) to eliminate label collisions.
- **Deletion Gap Rendering (`ChromatogramCanvas.tsx`, `SitePanelsView.tsx`)**:
  - Added cohort-aware deletion gap boundary clamping (`gLo = cPrev + 0.62`, `gHi = cNext - 0.62`) that smoothly drops flanking peaks to baseline `yBot` and renders a dashed baseline marker across deleted coordinates.
- **Variants Tab & Universal VCF Export (`VariantsTabView.tsx`, `App.tsx`, `ChromatogramCanvas.tsx`, `SitePanelsView.tsx`, `HeatmapView.tsx`)**:
  - Restored the **Variants** tab (`activeTab === 'variants'`) with interactive coordinate-jumping variant table, **Export Variants CSV**, **Export Base calls CSV**, and **Export VCF**.
  - Added **Export VCF** buttons to the **Chromatogram**, **Site Panels**, and **Heatmap** toolbars.
- **Sample Table Column Reordering (`SamplesTabView.tsx`)**:
  - Restored the `⠿` drag-handle icon in the `#` column and restored the original `File` column.
  - Removed the `MeanQ` column.
  - Reordered columns to `⠿ #` → `Show` → `Ctrl` → `File` → `Ploidy` → `Est.` → `Strand` → `Display name` → `Note`.

## v1.0.7 — Workspace Home, Projects, Bookmarks & Mixed-Indel Consistency
- Added `WorkspaceHome`, collapsible `WorkspacePanel`, `.sanger-project.json` serialization with missing-trace reconnection, and self-contained `.sanger-bookmark.json` locus snapshots.
- Standardized bidirectional partial-indel normalization (`normalizeEvents`) and left-aligned polyploid VCF v4.2 output (`generateVcfContent`).

## v1.0.4 – v1.0.6 — Vector Export Engine & Signal HUD
- Implemented `SvgVectorContext` and `PdfVectorContext` for resolution-independent figure export.
- Added signal hover tooltip HUD in `ChromatogramCanvas` and folder-synced `.sanger_notes.json` annotations.
