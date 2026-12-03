# 05 — Architectural & Algorithmic Decision Log

## DL-01: Dual-Store Isolation (`analysisStore` vs `displayStore`)
- **Decision**: Separate biological data/settings from viewport, styling, and display-only sample metadata (`name`, `sel`, row order).
- **Rationale**: Prevents re-running Gotoh alignment or 5-stage variant calling on pan, zoom, gain adjustment, or sample rename, ensuring 60fps canvas responsiveness.

## DL-02: Sentinel Value `NO_COORD = -2147483648` for Insertions
- **Decision**: Represent unmapped/inserted bases in `Int32Array` using `INT32_MIN` (`-2147483648`) instead of `-1` or `0`.
- **Rationale**: Avoids collisions with temporary `<= 0` coordinates during anchor-free left extension or `1`-based custom FASTA coordinates.

## DL-03: Zero Fallback for Missing Local Maxima in `computeOwnPeakSignal`
- **Decision**: Set `peakSignalConfig.noMaxFallback = 'zero'` so channels lacking a local maximum inside a base's $\pm 0.5\text{ step}$ window record `0` rather than sampling the window center.
- **Rationale**: Prevents adjacent peak shoulders from inflating minor allele ratios and triggering false-positive SNP/MIX calls.

## DL-04: Piecewise-Linear Monotonic Trace Warping & Deletion Boundary Clamping
- **Decision**: Build warp tables strictly from monotonically increasing `(peakPos, coord)` anchors (`traceWarp.ts`) and terminate trace segments cleanly to baseline `yBot` at `gLo = cPrev + 0.62` and `gHi = cNext - 0.62` with a dashed baseline indicator across deleted bases.
- **Rationale**: Prevents horizontal trace folding at insertions and eliminates diagonal straight-line stretching across multi-base deletions while preserving complete bell-shaped flanking peaks.

## DL-05: Custom Zero-Dependency Vector Contexts (`SvgVectorContext` & `PdfVectorContext`)
- **Decision**: Implement a custom `VectorDrawContext` abstraction outputting both SVG XML and raw PDF 1.4 binary streams, while keeping interactive overlays (such as the red center-position triangle) strictly in the screen `CanvasRenderingContext2D` pass.
- **Rationale**: Delivers publication-ready editable vector figures without heavy PDF dependencies or UI cursor artifacts in exported files.

## DL-06: Bidirectional Partial-Indel Normalization (`normalizeEvents`)
- **Decision**: Normalize mixed-trace frameshift events regardless of whether primary basecalls follow the wild-type (`k > 0`) or mutant (`k < 0`) allele, and suppress downstream echo hits within `100 bp`.
- **Rationale**: Ensures consistent indel breakpoint and length reporting across polyploid dosage ratios (e.g., 2:1 vs 1:2 in triploids).

## DL-07: Home-First Startup & Non-Destructive Session Recovery
- **Decision**: Initialize `displayStore.workspaceView` to `'home'` on startup and surface any existing IndexedDB session via a dismissible recovery banner (`Restore` / `Start Fresh`).
- **Rationale**: Allows immediate access to `WorkspaceHome`, recent projects, and bookmarks without forcing users into stale sessions or destructive resets.

## DL-08: Self-Contained Project Snapshot Inside `.sanger-bookmark.json`
- **Decision**: Embed `projectSnapshot: SangerProjectFileV1` inside every `SangerBookmarkFileV1` record.
- **Rationale**: Guarantees standalone `.sanger-bookmark.json` files reproduce exact reference FASTA, ploidy, trimming, and sample metadata before jumping to `locus.pos`.

## DL-09: Layered Chromatogram Header (`hdrH = 96`) & Restored Variants Tab
- **Decision**: Allocate dedicated vertical lanes in `ChromatogramCanvas` (`y = 26` for coordinate ticks, `y = 58` for italic INDEL tags, `y = 67` for the center triangle, `y = 68+` for variant highlights and Reference sequence) and restore `VariantsTabView` alongside universal `Export VCF` buttons.
- **Rationale**: Eliminates visual overlap between coordinate tick numbers and `del X bp` labels while restoring one-click CSV/VCF variant table inspection.
