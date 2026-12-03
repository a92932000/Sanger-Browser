# 02 — Core Data Models

## 1. Trace & Alignment Types (`src/types/sanger.ts`)
- **`NO_COORD = -2147483648` (`INT32_MIN`)**: Sentinel coordinate marking unmapped/inserted bases inside `Int32Array` coordinate maps without colliding with `<= 0` pre-rebase coordinates or `1`-based FASTA coordinates.
- **`Ab1Core`**: Parsed trace channels (`A`, `C`, `G`, `T` as `Float32Array`), basecalls (`p1`, `p2`), Phred qualities (`qual`), peak indices (`peakPos`), own-peak signal arrays (`sig`), and file metadata.
- **`AlignedRead`**: Sample read mapped onto reference/consensus coordinates (`coord: Int32Array`), reverse-complement flag (`rc`), trimmed bounds (`alnStart`, `alnEnd`), and estimated ploidy (`estPloidy`).
- **`AlignmentBundle`**: Global coordinate span (`cmin`, `cmax`, `L`), reference/consensus sequence (`cons`), `chrom`, `hasRef`, and `reads: Record<string, AlignedRead>`.

## 2. Variant & Indel Models (`src/types/sanger.ts`)
- **`VariantType`**: `'SNP' | 'DEL' | 'INS' | 'MIX'`.
- **`VariantSite`**:
  - `pos: number` (1-based reference/consensus coordinate)
  - `ref: string`, `alt: string` (e.g., `del 5bp`, `ins 2bp`, or IUPAC/allele strings)
  - `type: VariantType`
  - `readsCount`, `differCount`, `multiCount`, `maxRatio`, `callsSummary`
  - `ratios: Record<string, number>`, `minorAlleles: Record<string, string>`, `genotypes: Record<string, string>`
- **`IndelEvent`**: Normalized partial-indel frameshift event (`sampleId`, `sampleName`, `bp`, `lo`, `hi`, `k`, `frac`).
- **`VariantResult`**: `cmin`, `cmax`, `L`, `chrom`, `hasRef`, `cons`, `sites: VariantSite[]`, `events: IndelEvent[]`, and per-sample matrices (`baseMatrix`, `ratioMatrix`, `minorMatrix`, `insMatrix`).

## 3. Navigation & Workspace Models
- **`ActiveTab`**: `'chromatogram' | 'sites' | 'heatmap' | 'variants' | 'samples' | 'setting'`.
- **`SangerProjectFileV1` (`.sanger-project.json`)**: Portable project definition containing `version: 1`, `projectName`, `createdAt`, `updatedAt`, `globalPloidy`, `fastaText`, `fastaName`, `settings`, `viewport` (`center`, `span`, `activeTab`), `samples` (with `fileName`, `name`, `use`, `ctl`, `ploidy`, `note`), and `primerHits`.
- **`SangerBookmarkFileV1` (`.sanger-bookmark.json`)**: Locus bookmark containing `version: 1`, `id`, `title`, `notes`, `createdAt`, `locus` (`chrom`, `pos`, `span`, `activeTab`, `variantSummary`), and `projectSnapshot: SangerProjectFileV1`.
