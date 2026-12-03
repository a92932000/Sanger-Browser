# 01 — System Architecture

## 1. Dual-Store State Separation
To prevent expensive sequence alignment or variant calling during interactive panning, zooming, or sample renaming, state is strictly partitioned across two Zustand stores:
- **`useAnalysisStore` (`src/store/analysisStore.ts`)**: Holds parsed `Ab1Core` records, `AlignmentBundle`, `VariantResult`, `PrimerHit[]`, biological `SampleMeta` (`use`, `ctl`, `ploidy`), and `AnalysisSettings`. Mutations here trigger worker/pipeline recomputation.
- **`useDisplayStore` (`src/store/displayStore.ts`)**: Holds `workspaceView` (`'home' | 'analysis'`), `workspacePanelOpen`, `activeTab` (`'chromatogram' | 'sites' | 'heatmap' | 'variants' | 'samples' | 'setting'`), viewport (`center`, `span`), plot styling (`trackPx`, `gain`, `scale`, `lwd`, `gap`, font sizes), and UI-only sample ordering/selection. Mutations trigger 60fps canvas redraws with zero bioinformatics recomputation.

## 2. Web Worker Pipeline (`src/workers/bio.worker.ts`)
- Executes binary trace parsing (`parseTraceFile`), Gotoh alignment (`alignReads`), and 5-stage variant calling (`callVariants`) off the main thread.
- Maintains incremental `cores` and `alignment` caches for delta-append trace ingestion and enforces `(sessionId, requestId)` monotonically increasing tokens to discard stale worker responses.

## 3. Unified Vector Rendering Engine (`src/utils/vectorCanvas.ts`)
- **`VectorDrawContext` Interface**: Abstracts 2D drawing primitives (`moveTo`, `lineTo`, `stroke`, `fillRect`, `strokeRect`, `fillText`, `setLineDash`, `clip`, etc.) across three backends:
  1. **On-Screen HTML5 Canvas**: High-DPR screen rendering plus screen-only interactive overlays (red center-position triangle indicator at `layout.hdrH - 29` and hover signal tooltip).
  2. **`SvgVectorContext`**: Generates clean, editable XML `<svg>` vector files.
  3. **`PdfVectorContext`**: Generates raw PDF 1.4 vector streams without external dependencies or rasterization.

## 4. Client-Side Persistence Layers (IndexedDB & File System Access API)
- **Session Persistence (`sessionPersistence.ts`)**: Auto-saves active workspace state to IndexedDB (`sanger_browser_session_v1`) and surfaces a non-destructive recovery banner (`Restore` / `Start Fresh`) on `WorkspaceHome`.
- **Project & Bookmark Storage (`projectStorage.ts`, `bookmarkStorage.ts`)**: Stores recent project metadata and full self-contained `.sanger-bookmark.json` snapshots in IndexedDB (`sanger_browser_projects_v1`, `sanger_browser_bookmarks_v1`), supporting bidirectional navigation between `WorkspaceHome`, `WorkspacePanel`, and the active locus viewport.
- **Folder Note Sync (`noteStorage.ts`)**: Reads and writes `.sanger_notes.json` inside opened local trace directories via File System Access API, with `localStorage` fallback.
