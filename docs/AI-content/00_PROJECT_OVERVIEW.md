# 00 — Project Overview

## 1. Summary
**Sanger Browser (`sanger-browser-web`, v1.0.10)** is a client-side web application built with React, TypeScript, and Zustand for interactive Sanger sequencing chromatogram inspection, sequence alignment, polyploid/mixed-peak variant calling, multi-control calibrated ploidy & mitotic recombination inference, reproducible project & locus bookmark management, and publication-ready figure/VCF export.

## 2. Core Capabilities
- **Workspace Home & Collapsible Workspace Drawer**:
  - Dedicated `WorkspaceHome` launch screen supporting recursive file/folder drag-and-drop (`.sanger-project.json`, `.sanger-bookmark.json`, `.ab1`/`.abi`/`.scf` trace folders, `.fa`/`.fasta` references), true directory opening (`showDirectoryPicker` + `webkitdirectory` fallback), non-intrusive previous session restoration, and quick access to `Recent Bookmarks` and `Recent Projects`.
  - Header-anchored `[☰]` drawer toggle (`AppHeader.tsx`) with active project context, `✓ Auto-saved` indicator, and one-click `⚑ Bookmark` button. When collapsed, `WorkspacePanel` renders `null` so `ChromatogramCanvas` spans 100% viewport width.
- **4-Step Guided Setup Wizard (`StartupWizardModal.tsx`)**:
  - Guides users through **1. Source Selection** (with editable timestamped Project Name), **2. Data Selection & Drag-and-Drop Staging** (supporting `.ab1`/`.scf`, folders, multi-FASTA drag-and-drop, and explicit `CTRL` sample selection in both Local and Database modes), **3. Ploidy Configuration** (mandatory ploidy selection), and **4. Review & Confirm**.
- **Multi-Format Trace Parsing**: Magic-byte auto-detection supporting Applied Biosystems ABIF (`.ab1`, `.abi`, with strict bounds validation and unsigned 16-bit `PLOC` peak positions) and Staden SCF v2/v3 (`.scf`, including delta-delta decompression).
- **Reference-Guided & Anchor-Free Alignment**:
  - Aligns forward and reverse-complement reads against single or merged multi-FASTA references across Upload, Folder, and Database modes (`chr:start-end(strand)` header parsing) or builds an anchor-free de novo consensus when no FASTA reference is provided.
  - Performs **Two-Pass Alternate-Haplotype INDEL Left-Alignment** (`collectIndelHaplotypes` + `refineIndelAlignments`) for both `DEL` and `INS` variants (`bcftools norm` convention), ensuring identical mixed/polyploid repeat deletions or insertions align and render consistently across biological replicates.
- **Polyploid Variant Calling, Multi-Control Ploidy & Mitotic Recombination Inference**:
  - Calls `SNP`/`DEL`/`INS`/`MIX` variants and detects heterozygous/polyploid frameshift indels (`detectPartialIndels` across shifts $k \in [-10, 10]$, including 1-bp partial deletion normalization).
  - Performs **Multi-Control Calibrated Ploidy Estimation (`2x`–`6x`)** using INDEL-masked isolated SNPs (`keepMask`), directed allele-specific dye-odds projection, Control-anchored Loss of Heterozygosity (`LOH`) preservation, copy-neutral Mitotic Recombination (`MR` / `1:2 → 2:1` allele swap) detection, nested-ploidy exclusive ratio gating (`2x ⊂ 4x`, `2x/3x ⊂ 6x`), Leave-One-Out (`LOO`) stability & outlier diagnostics, and interactive cohort-wide SNP site selection.
- **Interactive Visualization & Vector Export**:
  - `OverviewBar` (ResizeObserver-backed DPI scaling, multi-color top variant ticks, directional pentagonal read bars with CTRL `#38BDF8` sky-blue vs non-CTRL `#FDE047` yellow fills, and single high-contrast deep-red `#DC2626` non-CTRL diff markers), `ChromatogramCanvas` & `SitePanelsView` (shared `letterMode` defaulting to `'mirror'` / `Hetero REF/ALT`, sticky left sample label column during horizontal scrolling in `SitePanelsView`, all-sites default `stMax = 0`), and `HeatmapView` (sharing `hmFilter` and displaying `Display variants: X / Y` count badges), backed by unified Canvas2D / SVG / PDF 1.4 vector rendering (`vectorCanvas.ts`) and VCF v4.2 export (`generateVcfContent`).
- **Local Data & Session Management**:
  - Accumulative local file/folder import with 3-tier SHA-256 deduplication, lazy-indexed 2/3-tier Local Sequence Database browser, `.sanger_notes.json` sync, `.sanger-project.json` export/import with actionable missing-file reconnection bar, `.sanger-bookmark.json` locus bookmarks with in-place editing/updating, and IndexedDB session recovery.

## 3. Repository Structure
```text
sanger-browser-web/
├── README.md                        # English project overview, quick start & GitHub Pages deployment URL
├── AGENTS.md                        # AI assistant operational rules & architectural invariants
├── docs/AI-content/                 # Structured project documentation
├── tests/                           # Vitest unit & golden real-data test suites (56 tests)
└── src/
    ├── App.tsx                      # Root controller: WorkspaceView routing, Worker lifecycle, project/bookmark/recovery handlers
    ├── styles.css                   # Design tokens, workspace layout, modal styles & toast stack
    ├── types/
    │   └── sanger.ts                # Core domain types, color palettes, NO_COORD sentinel
    ├── store/
    │   ├── analysisStore.ts         # Biological data, alignment, variant results, worker dispatchers
    │   └── displayStore.ts          # workspaceView, workspacePanelOpen, activeTab, viewport (center/span), letterMode, plot styling & filters
    ├── workers/
    │   └── bio.worker.ts            # Off-main-thread parser, aligner, ploidy estimator, variant caller
    ├── core/                        # Pure TS bioinformatics engine (DOM-free)
    │   ├── traceFile.ts             # Magic-byte router (ABIF vs SCF)
    │   ├── abifParser.ts            # ABIF binary directory parser & own-peak signal extractor
    │   ├── scfParser.ts             # Staden SCF v2/v3 parser
    │   ├── aligner.ts               # K-mer windowing + Gotoh affine-gap SW + two-pass DEL/INS left-alignment + consensus builder
    │   └── variantCaller.ts         # 5-stage masking, partial indel detector, haplotype collector, ploidy/MR & site classifier
    ├── utils/
    │   ├── baseCallDisplay.ts       # Shared hetero/major base-call resolver & label renderer
    │   ├── canvasLayout.ts          # Shared variant palettes, sample label formatter & text-width measurer
    │   ├── idbHelper.ts             # Shared IndexedDB connection lifecycle wrapper (auto db.close())
    │   ├── traceWarp.ts             # Monotonic piecewise-linear trace-to-genomic coordinate warper
    │   ├── vectorCanvas.ts          # Unified Canvas2D / SVG / PDF 1.4 vector drawing contexts
    │   ├── localDbAndVcf.ts         # Local DB scanner (2/3-tier, multi-FASTA merge), IndexedDB handle storage, VCF 4.2 generator
    │   ├── fileDeduplicator.ts      # 3-tier deduplication (relativePath -> name+size -> SHA-256)
    │   ├── sessionPersistence.ts    # IndexedDB active session snapshot & FileSystemHandle permission checker
    │   ├── projectStorage.ts        # .sanger-project.json serializer/exporter & IndexedDB recent_projects store
    │   ├── projectName.ts           # Local timestamp default project name generator (YYYY-MM-DD HH:mm:ss)
    │   ├── bookmarkStorage.ts       # .sanger-bookmark.json serializer/exporter & IndexedDB recent_bookmarks store
    │   ├── noteStorage.ts           # Bidirectional .sanger_notes.json + localStorage sample notes
    │   ├── storeBridge.ts           # Decoupled dispatcher bridge between modals/tabs and App worker
    │   └── toast.ts                 # Pub/sub non-blocking Toast notification dispatcher
    └── components/
        ├── WorkspaceHome.tsx        # Startup home: New/Open Project, Open Folder/Bookmark, Dropzone, Recent lists, Recovery bar
        ├── WorkspacePanel.tsx       # Collapsible left workspace drawer (compact 2-col grid, project summary, bookmarks/projects)
        ├── CreateBookmarkModal.tsx  # Modal for creating & editing/updating locus bookmarks
        ├── ViewAllWorkspaceItemsModal.tsx # Searchable full-list manager for saved projects & bookmarks
        ├── ToastContainer.tsx       # Bottom-right non-blocking toast stack
        ├── AppHeader.tsx            # Top bar: [☰] drawer toggle, project title, mode badge, auto-saved status, Ref/FASTA selector, nav, Bookmark CTA
        ├── StartupWizardModal.tsx   # 4-step onboarding modal (with explicit CTRL selection in Local & Database modes)
        ├── LocalDatabaseModal.tsx   # 3-column Species > Region > Dataset browser modal
        ├── OverviewBar.tsx          # Macro directional pentagonal read coverage & CTRL-diff overview canvas
        ├── ChromatogramCanvas.tsx   # Main multi-track trace viewer + shared letterMode + hover signal HUD + VCF/figure export
        ├── SitePanelsView.tsx       # Variant-centered multi-sample mini-trace matrix with sticky sample labels
        ├── HeatmapView.tsx          # Allele ratio (%) and base-call matrix heatmap
        ├── SamplesTabView.tsx       # Data source controls, ordering/renaming, CTRL reminder, Ploidy Statistics & SNP site review modal
        ├── SettingTabView.tsx       # Draft/Apply global bioinformatics analysis parameter editor
        └── ToolbarPopover.tsx       # Draggable settings popover & figure export dialog
```
