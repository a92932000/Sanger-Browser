# Sanger Browser

[![Version](https://img.shields.io/badge/version-v1.0.10-2563eb)](https://github.com/a92932000/Sanger-Browser)
[![Deploy to GitHub Pages](https://github.com/a92932000/Sanger-Browser/actions/workflows/deploy.yml/badge.svg)](https://github.com/a92932000/Sanger-Browser/actions/workflows/deploy.yml)
[![Live Demo](https://img.shields.io/badge/Live_Demo-GitHub_Pages-16a34a)](https://a92932000.github.io/Sanger-Browser/)

**Sanger Browser** is a 100% client-side web application for interactive Sanger sequencing chromatogram inspection, reference-guided and de novo alignment, polyploid and mixed-peak SNP/INDEL calling, multi-control calibrated ploidy / Loss-of-Heterozygosity (LOH) / Mitotic Recombination (MR) inference, and publication-ready vector figure and VCF v4.2 export.

---

## Live Application

- **GitHub Pages Deployment**: **https://a92932000.github.io/Sanger-Browser/**

Automatically built and deployed from the `main` branch via GitHub Actions (`.github/workflows/deploy.yml`).

## Privacy & Client-Side Architecture

All trace parsing, Smith-Waterman sequence alignment, frameshift detection, ploidy inference, session persistence (IndexedDB), and figure/VCF generation run **entirely inside your browser** (offloaded to a dedicated Web Worker). **No `.ab1`/`.scf` traces, FASTA references, or project files are ever uploaded to an external server.**

---

## Key Features

- **Multi-Format Trace Parsing**
  - Automatic magic-byte detection for Applied Biosystems ABIF (`.ab1`, `.abi`) and Staden SCF v2/v3 (`.scf`), including Phred quality (`PCON`) extraction and true local-maxima own-peak signal quantification.
- **Reference-Guided & Anchor-Free Alignment**
  - Gotoh affine-gap Smith-Waterman local alignment (`MATCH=2`, `MISMATCH=-3`, `GAP_OPEN=-8`, `GAP_EXT=-3`) with automatic forward/reverse-complement orientation and 11-mer windowing for long references.
  - Supports genomic region FASTA headers (`>chr:start-end(+/-)`), multi-FASTA catalog merging across Upload, Folder, and Database modes, and anchor-free iterative consensus assembly when no reference is supplied.
  - **Two-Pass Alternate-Haplotype INDEL Left-Alignment**: Re-evaluates reads against left-aligned `DEL` and `INS` alternate haplotypes (`bcftools norm` convention) so biological replicates carrying mixed/heterozygous repeat deletions or insertions render and call at consistent left-aligned coordinates.
- **Polyploid Variant Calling & Frameshift Masking**
  - 5-stage pipeline combining strand-aware 5'/3' trimming, unstable end masking, bidirectional heterozygous/polyploid frameshift INDEL detection (`shifts k in [-10, 10]`), noisy 3'-tail masking, and control-guided `SNP` / `DEL` / `INS` / `MIX` site classification.
- **Multi-Control Calibrated Ploidy, LOH & Mitotic Recombination (`2x`–`6x`)**
  - Uses INDEL-masked isolated SNPs (`keepMask`) and wild-type `CTRL` replicates to calibrate per-site dye bias via closed-form directed allele-odds projection.
  - Preserves Loss-of-Heterozygosity (`LOH`) sites, detects copy-neutral Mitotic Recombination (`MR`, e.g., `1:2 -> 2:1` major/minor allele swaps), enforces nested-ploidy exclusive ratio gates (`2x` vs `4x`, `2x/3x` vs `6x`), and provides Leave-One-Out (`LOO`) stability and interactive cohort-wide SNP site review.
- **Interactive Multi-View Workspace**
  - **Overview Bar**: Macro amplicon coverage with multi-color variant ticks, directional pentagonal read bars (`CTRL` sky-blue vs `non-CTRL` yellow), and high-contrast deep-red (`#DC2626`) `CTRL`-divergent markers.
  - **Chromatogram**: Synchronized multi-track 4-color waveforms, heterozygous `REF/ALT` base-call labels, frameshift interval shading, primer/motif search lane, and hover signal intensity HUD.
  - **Site Panels**: Variant-centered mini-trace matrix across all active samples with a sticky sample-label column during horizontal scrolling.
  - **Heatmap**: Quantitative non-reference allele ratio (`%`) and base-call matrix with shared variant type filtering (`SNP`, `DEL`, `INS`, `MIX`).
  - **Samples & Setting**: Explicit `CTRL` assignment, batch renaming/reordering, cohort-wide **Ploidy Statistics & SNP Site Review**, per-sample notes (`.sanger_notes.json`), and global analysis parameter controls.
- **Projects, Locus Bookmarks & Publication Export**
  - Portable `.sanger-project.json` workspaces (with automatic IndexedDB recovery and missing-file reconnection) and self-contained `.sanger-bookmark.json` locus bookmarks.
  - Pure vector **SVG** and **PDF 1.4** figure export (editable paths and text in Illustrator / Inkscape), high-DPI **PNG** export, and left-aligned polyploid **VCF v4.2** (`GT:AF`) export.

---

## Quick Start

### Use Online
Open **https://a92932000.github.io/Sanger-Browser/** directly in any modern browser—no installation required.

### Run Locally

**Prerequisites**: Node.js `>= 20` and `npm`.

```bash
git clone https://github.com/a92932000/Sanger-Browser.git
cd Sanger-Browser
npm install

# Start Vite development server with HMR
npm run dev

# Type-check and build production static bundle into ./dist
npm run build

# Optional: serve ./dist via the bundled Fastify static server (http://localhost:3000, health check at /api/health)
npm start
```

### Run Automated Tests

```bash
# Run unit tests (parsers, aligner, DEL/INS left-alignment, ploidy/LOH/MR, SVG/PDF export, VCF)
npm test

# Optional: include golden real-data test suites by pointing SANGER_TEST_DATA to a trace fixture directory
SANGER_TEST_DATA=/path/to/trace_data npm test
```

---

## Typical Workflow

1. **Launch Setup Wizard** from Workspace Home (`New Project`) or drag-and-drop trace files/folders directly onto the Home dropzone.
2. **Choose Source & Stage Data**:
   - **Local Files Mode**: Drop `.ab1` / `.abi` / `.scf` files or entire folders, plus optional `.fa` / `.fasta` reference file(s).
   - **Database Mode**: Mount a local structured directory (`Species / Region / Dataset` or `Region / Dataset`) where region FASTA files are automatically merged.
3. **Designate Control (`CTRL`) & Ploidy**: Select one or more wild-type `CTRL` samples and set the expected background ploidy (e.g., `2x`, `3x`, `4x`).
4. **Explore & Review**:
   - Inspect traces and frameshifts in **Chromatogram**, compare all variant loci side-by-side in **Site Panels** and **Heatmap**, and review copy-number / LOH / MR diagnostics in **Samples -> Ploidy Statistics**.
5. **Save & Export**: Bookmark key loci (`Bookmark`), save portable `.sanger-project.json` snapshots, or export **PNG / SVG / PDF** figures and **VCF v4.2** variant calls.

---

## Supported Input & Output Formats

| Direction | Format | Extensions | Description |
|---|---|---|---|
| **Input** | ABIF Trace | `.ab1`, `.abi` | Applied Biosystems 4-channel capillary electrophoresis chromatogram |
| **Input** | Staden SCF | `.scf` | Staden Standard Chromatogram Format (v2.x & v3.x) |
| **Input** | Reference Sequence | `.fa`, `.fasta`, `.fna` | Single or multi-entry FASTA; supports `>chrom:start-end(+/-)` genomic coordinates |
| **Input / Output** | Sanger Project | `.sanger-project.json` | Portable workspace settings, FASTA reference, sample metadata, and notes |
| **Input / Output** | Locus Bookmark | `.sanger-bookmark.json` | Saved genomic viewport, observation notes, and embedded project snapshot |
| **Input / Output** | Sample Notes | `.sanger_notes.json` | Folder-level persistent sample annotations |
| **Output** | Vector / Raster Figures | `.svg`, `.pdf`, `.png` | Editable SVG & PDF 1.4 vector graphics and custom-DPI PNG figures |
| **Output** | Variant Call Format | `.vcf` | Left-aligned VCF v4.2 with polyploid `GT:AF` dosage genotypes |

---

## Browser Compatibility

- **Chromium-based browsers (Chrome, Edge, Brave, Opera)**: Full support including the File System Access API (`showDirectoryPicker`) for persistent Local Database folder handles and direct `.sanger_notes.json` folder syncing.
- **Firefox & Safari**: Full analysis, drag-and-drop, and export support via automatic `<input webkitdirectory>` and standard Blob download fallbacks.

---

## Deployment (GitHub Pages)

 Vite is configured with `base: './'` (`vite.config.ts`), allowing the production static bundle in `./dist` to run from any sub-path (including `https://a92932000.github.io/Sanger-Browser/`).

1. In your GitHub repository, open **Settings -> Pages**.
2. Under **Build and deployment -> Source**, select **GitHub Actions**.
3. Push to `main` (or trigger **Deploy to GitHub Pages** manually via `workflow_dispatch`); `.github/workflows/deploy.yml` builds `./dist` on Node 24 and publishes it to GitHub Pages.

---

## Repository Layout & Documentation

```text
Sanger-Browser/
├── .github/workflows/deploy.yml   # GitHub Pages CI/CD pipeline
├── server/index.js                # Optional Fastify static production server
├── src/
│   ├── core/                      # DOM-free bioinformatics engine (ABIF/SCF, aligner, caller/ploidy)
│   ├── workers/bio.worker.ts      # Stateful off-main-thread Web Worker pipeline
│   ├── store/                     # Zustand dual stores (analysisStore & displayStore)
│   ├── components/                # React views, canvases, modals, and workspace UI
│   ├── utils/                     # Vector SVG/PDF renderers, trace warping, VCF, IndexedDB storage
│   └── types/sanger.ts            # Domain data models, palettes, and NO_COORD sentinel
├── tests/                         # Vitest unit & golden real-data test suites
├── AGENTS.md                      # Architectural invariants & engineering guidelines
└── docs/AI-content/               # Detailed technical documentation
```

Detailed architectural and algorithmic specifications are maintained in [`docs/AI-content/`](./docs/AI-content/):
- [`00_PROJECT_OVERVIEW.md`](./docs/AI-content/00_PROJECT_OVERVIEW.md) — System capabilities & directory map
- [`01_ARCHITECTURE.md`](./docs/AI-content/01_ARCHITECTURE.md) — Dual-store state separation & Web Worker protocol
- [`02_DATA_MODELS.md`](./docs/AI-content/02_DATA_MODELS.md) — Binary trace structures, alignment bundles & variant matrices
- [`03_FEATURE_SPECIFICATION.md`](./docs/AI-content/03_FEATURE_SPECIFICATION.md) — Alignment, two-pass INDEL refinement, ploidy/MR & UI specs
- [`04_DEVELOPMENT_STATUS.md`](./docs/AI-content/04_DEVELOPMENT_STATUS.md) — Module readiness & verification status
- [`05_DECISION_LOG.md`](./docs/AI-content/05_DECISION_LOG.md) — Key algorithmic & UX design decisions
- [`07_CHANGELOG.md`](./docs/AI-content/07_CHANGELOG.md) — Version history

---

## Author

Developed and maintained by [@a92932000](https://github.com/a92932000).
