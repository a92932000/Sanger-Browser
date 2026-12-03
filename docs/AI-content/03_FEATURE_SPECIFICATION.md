# 03 — Feature Specification

## 1. Chromatogram View (`ChromatogramCanvas.tsx`)
- **Top Header Layout (`hdrH = 96`)**:
  - `y = 11`: Variant color legend (`SNP`, `DEL`, `INS`, `MIX`).
  - `y = 26` (ticks `y = 34..40`): Chromosome/Position label and coordinate axis ticks.
  - `y = 58`: Deduplicated, non-overlapping italic INDEL labels (`del X bp` / `ins X bp`).
  - `y = 67` (`layout.hdrH - 29`): Screen-only red center-position triangle (`#D62728`) marking `center` (omitted in PNG/SVG/PDF exports).
  - `y = 68+`: Variant column highlight bands covering the Reference/Consensus row (`y = 81`) and all active sample trace tracks.
- **Deletion Gap Rendering**:
  - Detects mapped coordinate jumps (`c - prevMappedCoord > 1.5`) as well as homozygous/cohort-aligned deletion events (`ev.k > 0`).
  - Terminates left-flanking peaks smoothly to the track baseline `yBot` at `gLo = cPrev + 0.62`, leaves the gap interior clean with a dashed baseline indicator (`#94A3B8`), and rises cleanly from `yBot` at `gHi = cNext - 0.62` (preventing diagonal trace stretching across deleted bases).
- **Toolbar & Exports**: Base letter display mode (`Major allele` / `All alleles` / `Off`), Variants toggle, `Display settings` popover (`Track height`, `Vertical zoom`, `Scaling: Per sample | Shared`, `Line width`, `Gap between tracks`, `Name size`, `Base letter size`), `Export` popover (`PNG`, `SVG`, `PDF`), and **Export VCF**.

## 2. Site Panels View (`SitePanelsView.tsx`)
- Displays zoomed flanking windows around each filtered variant site across active samples.
- Shares identical deletion gap boundary logic (`±0.62 bp` smooth baseline termination + dashed baseline indicator), `Display settings`, `Filter variants`, `Export` (`PNG`/`SVG`/`PDF`), and **Export VCF**.

## 3. Heatmap View (`HeatmapView.tsx`)
- Supports **Allele Ratio % (Heatmap)** (by detected variant sites or full genomic window) and **Called Genotypes** (`Highlight differences from REF only` toggle).
- Includes `Filter variants`, `Display settings`, `Export` (`PNG`/`SVG`/`PDF`), and **Export VCF**.

## 4. Variants View (`VariantsTabView.tsx`)
- Displays total detected variant count and an interactive table with columns: `Position`, `Ref`, `Alt`, `Type`, `Reads`, `Differ`, `Multi-allelic`, `Max allele ratio %`, and `Calls`.
- Clicking any row centers the viewport on `site.pos` and switches to the `Chromatogram` tab.
- Provides **Export Variants CSV**, **Export Base calls CSV**, and **Export VCF** (VCF v4.2 with left-aligned indels, anchor bases, `INFO` tags `TYPE/DP/NDIFF/NMULTI/MAXAF`, and polyploid `GT:AF:BC` genotypes).

## 5. Samples View (`SamplesTabView.tsx`)
- **Top Toolbar**: Left-aligned `Order` selector (`Order by similarity`, `Sort A→Z`, `Reverse order` + `Apply`) and `Rename` controls (`Trim prefix/suffix`, expandable `Find & Replace` with Regex support, `Reset`).
- **Sample Table Columns** (in exact left-to-right order):
  1. `⠿ #`: Drag-and-drop row reordering handle (`dragIdx` / `dragOverIdx`).
  2. `Show`: Master toggle + per-sample inclusion checkbox.
  3. `Ctrl`: Control sample selector defining the REF allele.
  4. `File`: Original `.ab1` / `.abi` / `.scf` trace file name.
  5. `Ploidy`: Editable integer copy number per genome.
  6. `Est.`: Automated ploidy estimate from secondary/primary peak ratios (`?` when evidence is insufficient).
  7. `Strand`: Alignment orientation (`+` or `-`).
  8. `Display name`: Editable sample label shown in plots and exports.
  9. `Note`: Inline annotation synced to `.sanger_notes.json` in the source directory.

## 6. Workspace, Projects & Bookmarks (`WorkspaceHome.tsx`, `WorkspacePanel.tsx`)
- **Home-First Startup**: Opens on `WorkspaceHome` with non-destructive IndexedDB recovery banner (`Restore` / `Start Fresh`), `+ New Project`, `Open Project`, `Open Bookmark`, drag-and-drop loader, and Recent Bookmarks / Recent Projects cards.
- **Missing-File Reconnection**: When opening a `.sanger-project.json` or `.sanger-bookmark.json` on another machine, preserves all sample metadata/notes and prompts to reconnect trace files or folders.
