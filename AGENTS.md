# AGENTS.md — Sanger Browser Web AI Collaboration Guide

## 1. Project Identity & Mission
- **Project**: `sanger-browser-web` (Sanger Browser)
- **Purpose**: A zero-backend, client-side web application for visualizing Sanger sequencing trace files (`.ab1`, `.abi`, `.scf`), performing local pairwise/anchor-free sequence alignment, estimating sample ploidy, calling multi-allelic SNPs and partial frameshift indels, managing reproducible `.sanger-project.json` workspaces & `.sanger-bookmark.json` locus bookmarks, and exporting publication-grade vector figures (SVG/PDF) and VCF v4.2 files.
- **Privacy & Execution Model**: 100% local browser execution. No sequencing traces, FASTA references, projects, bookmarks, or notes are ever uploaded to external servers.

## 2. Mandatory Context Reading Order
Before modifying any code, AI agents MUST read the files in `docs/AI-content/` in this order:
1. `docs/AI-content/00_PROJECT_OVERVIEW.md` — Tech stack, directory layout, core user journeys.
2. `docs/AI-content/01_ARCHITECTURE.md` — Two-store isolation (`analysisStore` vs `displayStore`), Workspace Home/Analysis routing, Web Worker caching & request cancellation, rendering pipeline, and non-blocking Toast notification bus.
3. `docs/AI-content/02_DATA_MODELS.md` — Exact TypeScript interfaces (`Ab1Core`, `AlignedRead`, `VariantResult`, `SampleMeta`, `DisplaySettings`, `SangerProjectFileV1`, `SangerBookmarkFileV1`), `NO_COORD` sentinel convention.
4. `docs/AI-content/03_FEATURE_SPECIFICATION.md` — Detailed bioinformatics algorithms, Workspace/Project/Bookmark flows, UI views, export formats, persistence rules.
5. `docs/AI-content/04_DEVELOPMENT_STATUS.md` & `docs/AI-content/06_KNOWN_ISSUES.md` — Current capabilities, edge cases, and technical constraints.

## 3. Architectural Invariants (DO NOT VIOLATE)
1. **Strict Separation of Biological vs. Display State**:
   - Biological state (`cores`, `alignment`, `samples` bio flags `use`/`ctl`/`ploidy`, `settings`) lives in `src/store/analysisStore.ts`.
   - Display & workspace navigation state (`workspaceView`, `workspacePanelOpen`, `center`, `span`, `activeTab`, zoom/gain/colors/filters, `SampleMeta.name`, `SampleMeta.sel`) lives in `src/store/displayStore.ts` or uses `updateSampleDisplayOnly()`.
   - **Rule**: Changing display names, row order, viewport pan/zoom, workspace panel visibility, or visual filters MUST NEVER trigger `callVariants()` or `alignAllReads()`.
2. **Startup Home-First & Non-Destructive Recovery**:
   - `displayStore.workspaceView` MUST initialize to `'home'` on app startup. Never auto-navigate directly into an old analysis view without explicit user action (`Restore`, `New Project`, `Open Project`, or selecting a bookmark/project).
   - Dismissing the previous session recovery prompt (`Dismiss`) MUST NOT delete the saved session record from IndexedDB.
3. **Coordinate Sentinel (`NO_COORD = -2147483648`)**:
   - In `AlignedRead.coord` (`Int32Array`), inserted bases relative to the reference/consensus are marked with `NO_COORD` (`-2147483648`), NEVER `0` or `-1`. Always use `isMapped(c)` from `src/types/sanger.ts`.
4. **Worker Stale-Request Guard**:
   - Every async bioinformatics job (`PARSE_AND_ALIGN`, `APPEND_AND_ALIGN`, `REALIGN_ONLY`, `CALL_VARIANTS`) must carry `(sessionId, requestId)` generated via `nextRequestId()`. Worker responses whose `sessionId` or `requestId` does not match the current store state MUST be silently discarded.
5. **Vector Export Parity**:
   - `ChromatogramCanvas`, `HeatmapView`, and `SitePanelsView` render through the `VectorDrawContext` abstraction (`src/utils/vectorCanvas.ts`) so screen `<canvas>`, `.svg`, and `.pdf` outputs share identical layout math. Do not draw DOM overlays inside `renderWithContext()`.
6. **Non-Blocking Feedback & No Server Dependencies**:
   - Use `showToast()` (`src/utils/toast.ts`) for transient status, export confirmations, and recoverable errors rather than blocking `window.alert()`.
   - Keep all file I/O on browser File APIs, File System Access API (`showDirectoryPicker` / `showOpenFilePicker` / `showSaveFilePicker` with `<input>` and `<a download>` fallbacks), IndexedDB, and `localStorage`.

## 4. Coding Conventions
- **TypeScript**: Strict typing; use typed arrays (`Float32Array`, `Float64Array`, `Int32Array`, `Uint8Array`) for trace channels, peak positions, coordinates, and variant matrices.
- **Bioinformatics Core (`src/core/*`)**: Pure TypeScript modules free of React/DOM dependencies so they execute cleanly inside `src/workers/bio.worker.ts`.
- **UI Modals & Tokens**: Reuse `.ws-modal-*` classes in `src/styles.css` and support `Escape` key dismissal.

- **Unique Default Project Naming**: New projects MUST default to `formatDefaultProjectName()` (`YYYY-MM-DD HH:mm:ss` in `src/utils/projectName.ts`) rather than static `Untitled Project` strings so bookmark-to-project resolution remains unambiguous.
