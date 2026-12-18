# 05 — Architectural & Algorithmic Decision Log

## DL-01: Dual-Store Isolation (`analysisStore` vs `displayStore`)
- **Decision**: Separate biological data/settings from viewport, styling, `letterMode`, and display-only sample metadata (`name`, `sel`, row order).
- **Rationale**: Re-running Gotoh alignment or 5-stage variant calling on every pan, zoom, gain tweak, tab switch, or sample rename caused noticeable UI lag. Isolating display state guarantees 60fps canvas redraws without worker roundtrips.

## DL-02: Sentinel Value `NO_COORD = -2147483648` for Insertions
- **Decision**: Represent unmapped/inserted bases in `Int32Array` using `-2147483648` instead of `-1` or `0`.
- **Rationale**: During anchor-free consensus assembly, left-extending reads temporarily produce coordinates `<= 0` before final coordinate rebasing, and custom FASTA coordinates can start at `1`.

## DL-03: Zero Fallback for Missing Local Maxima in `computeOwnPeakSignal`
- **Decision**: Set `peakSignalConfig.noMaxFallback = 'zero'` so channels without a true local maximum inside a base's $\pm 0.5\text{ step}$ window record `0` rather than sampling the trace value at the window center.
- **Rationale**: Prevents shoulder-peak false positives next to closely spaced peaks.

## DL-04: Piecewise-Linear Monotonic Trace Warping (`traceWarp.ts`)
- **Decision**: Build warp tables strictly from monotonically increasing `(peakPos, coord)` mapped anchors and extrapolate overhangs using median step slope.
- **Rationale**: Prevents `NO_COORD` insertion peaks from breaking binary search monotonicity.

## DL-05: Custom Zero-Dependency Vector Contexts (`SvgVectorContext` & `PdfVectorContext`)
- **Decision**: Implement a custom `VectorDrawContext` abstraction outputting both SVG XML and raw PDF 1.4 binary streams instead of rasterizing canvases into PDFs.
- **Rationale**: Produces publication-ready vector figures with zero external PDF library dependencies.

## DL-06: Bidirectional Partial-Indel Normalization (`normalizeEvents`)
- **Decision**: Normalize mixed-trace frameshift events regardless of whether primary basecalls follow wild-type (`k > 0`) or mutant (`k < 0`) alleles, suppressing downstream echo hits within `100 bp`.
- **Rationale**: Accurately locates frameshift breakpoints in polyploid/heterozygous mixtures regardless of dominant peak allele.

## DL-07: Home-First Startup & Non-Destructive Recovery
- **Decision**: Always launch into `WorkspaceHome` (`workspaceView = 'home'`) and show a non-intrusive recovery bar whose `Dismiss` button hides the prompt without deleting IndexedDB session data.
- **Rationale**: Prevents disorienting jumps into stale analyses while preserving user data if they change their mind.

## DL-08: Self-Contained `.sanger-bookmark.json` Snapshots
- **Decision**: Embed `projectSnapshot` inside each `SangerBookmarkFileV1` record.
- **Rationale**: Enables single-file sharing and cross-project bookmark jumping even when the target project is not currently open.

## DL-09: Non-Blocking Toast Notifications (`ToastContainer`)
- **Decision**: Replace blocking `window.alert()` calls for export confirmations, duplicate skips, and recoverable parse/file warnings with auto-dismissing bottom-right toasts.
- **Rationale**: Keeps the analysis workflow fluid without modal interruptions while still surfacing clear status feedback.

## DL-10: Auto-Snapshot Before Project Switch & Two-Step Deletion Guard
- **Decision**: Automatically snapshot the active project into IndexedDB `recent_projects` before switching to another project, and require a two-step `✕` -> `Remove?` click to delete saved projects or bookmarks.
- **Rationale**: Eliminates silent data loss from accidental project switching or misclicks on delete icons.

## DL-11: Header-Anchored Workspace Drawer Toggle (`[☰]`)
- **Decision**: Place the Workspace drawer toggle, active project name, auto-save status, and quick `⚑ Bookmark` CTA in `AppHeader`, and return `null` from `WorkspacePanel` when collapsed.
- **Rationale**: Reclaims 100% horizontal viewport width for `ChromatogramCanvas` when the drawer is closed while keeping workspace context and bookmarking one click away.

## DL-12: System Timestamp Default Project Naming (`formatDefaultProjectName`)
- **Decision**: Default new projects in `StartupWizardModal`, `App.tsx`, and `projectStorage.ts` to the local system date and time (`YYYY-MM-DD HH:mm:ss`) rather than a static `Untitled Project` string, while allowing custom input in Wizard Step 1.
- **Rationale**: Creating multiple unnamed projects with identical titles caused ambiguous project identification and unexpected behavior when reopening saved bookmarks across sessions.

## DL-13: Single Deep-Red Diff Highlighting Inside Non-CTRL Overview Bars
- **Decision**: Render multi-color variant type ticks (`SNP`/`DEL`/`INS`/`MIX`) in the top overview lane, while highlighting all CTRL-divergent loci inside non-CTRL directional pentagonal read bars with a single high-contrast deep red (`#DC2626`) against yellow (`#FDE047`) bars and sky-blue (`#38BDF8`) CTRL bars.
- **Rationale**: Maximizes visual contrast on thin horizontal read bars so users can immediately distinguish control vs sample tracks, sequencing direction, and mutated regions at amplicon scale.

## DL-14: Persistent `letterMode` & Uniform Trace Height Across `Major allele` and `Hetero REF/ALT`
- **Decision**: Store `letterMode` (`'off' | 'major' | 'mirror'`) and `setLetterMode` in `useDisplayStore`, and keep `letterSpace = basePx + 4` identical in both `major` and `mirror` (`Hetero REF/ALT`) modes.
- **Rationale**: Prevents vertical compression of chromatogram peaks when toggling heterozygous base display and preserves user display preferences across navigation tabs.

## DL-15: Mandatory Ploidy & CTRL Verification in 4-Step Setup Wizard
- **Decision**: Split onboarding into 4 explicit steps (Source -> Data Staging -> Ploidy -> Confirm with CTRL warning/selection) with drag-and-drop support for files, folders, and multiple FASTAs.
- **Rationale**: Ensures polyploid allele-fraction thresholds (`mafMode = 'auto'`) and control-allele orientation (`ctl`) are accurately configured before running variant calling.

## DL-16: Multi-Control Calibration, LOH Preservation & Directed Dye-Odds Mitotic Recombination Model
- **Decision**: Run ploidy estimation *after* `callVariants()` using per-sample `keepMask` (excluding INDEL frameshift and noisy tail regions), anchor on WT Control heterozygous SNPs using directed minor-allele fractions $f = \frac{S(A_{\text{min}})}{S(A_{\text{maj}}) + S(A_{\text{min}})} \in [0, 1]$ with closed-form dye-odds projection, preserve Loss-of-Heterozygosity (`LOH`) sites, evaluate copy-neutral Mitotic Recombination ($M = N_{\text{MR}}$), gate nested ploidies (`2x ⊂ 4x`, `2x/3x ⊂ 6x`) on $\ge 2$ sites and $\ge 25\%$ exclusive-ratio support, and compute exact Leave-One-Out (`LOO`) stability & outlier flags.
- **Rationale**: Unfolded scalar MAF discarding homozygous sites misclassified `3x` controls with single `1/6` artifacts as `6x`, lost statistical power on `3x → 2x` deletions exhibiting LOH, and failed to recognize `3x` mitotic recombination samples containing simultaneous copy-neutral LOH and `1:2 → 2:1` major/minor allele swaps under dye bias.

## DL-17: Explicit CTRL Sample Selection Without Implicit First-Sample Defaulting
- **Decision**: Default `ctl` to `false` across all ingestion modes unless explicitly checked by the user in `StartupWizardModal` (including a dedicated CTRL selection list for Database datasets) or `SamplesTabView` (which displays a non-blocking reminder banner when no CTRL is checked and recomputes ploidy estimates immediately whenever `ctl` changes).
- **Rationale**: Alphabetically first `.ab1` files in lab folders or database datasets are frequently mutant lines rather than wild-type controls; implicit first-sample CTRL assignment silently inverted REF/ALT polarity and control-calibrated ploidy baselines.

## DL-18: Sticky Left Sample-Label Overlay Canvas in `SitePanelsView`
- **Decision**: Render a synchronized `position: sticky; left: 0` `labelCanvasRef` of width `labelW` inside a flex container alongside the full `SitePanelsView` canvas while defaulting `stMax` to `0` (all sites).
- **Rationale**: Keeps sample names continuously visible when horizontally scrolling across dozens of variant panels on screen without altering the single-context `VectorDrawContext` layout used for PNG/SVG/PDF figure export.

## DL-19: Two-Pass Alternate-Haplotype Left-Alignment for `DEL` and `INS`
- **Decision**: After pass-1 `callVariants()` in `bio.worker.ts` (`runAlignAndCall`), collect left-aligned `DEL` and `INS` candidate haplotypes (`collectIndelHaplotypes`), re-align each oriented read in reference mode against both the wild-type reference slice and alternate haplotype slices (`refineIndelAlignments`), adopt the alternate coordinate map whenever `score(ALT) - score(REF) >= 0`, and re-run pass-2 `callVariants()` when any read changes.
- **Rationale**: In mixed/polyploid Sanger traces (e.g., `1:1` WT + deletion or insertion inside a tandem repeat such as `TAAGT|TAAGT` in `PC_FM_TC8`), chimeric downstream primary basecalls break exact Smith-Waterman tie-breaking, causing biological replicates (`TC4-1`, `TC4-2`, `TC4-3`) to place gaps at different offsets or remain ungapped. Evaluating the explicit alternate haplotype guarantees left-aligned coordinate consistency across Chromatogram, Site Panels, Heatmap, and VCF while leaving WT-dominant reads (`ALT < REF`) untouched.

## DL-20: Strict `Record<VariantType, string>` Palette Typing & Resilient SVG Export
- **Decision**: Type `VAR_DARK` in `canvasLayout.ts` as `Record<VariantType, string>` (single source of truth across `ChromatogramCanvas`, `SitePanelsView`, and `OverviewBar`), add null-safe CSS colour fallbacks in `SvgVectorContext` (`fillRect`, `strokeRect`, `stroke`, `fillText`), attach temporary download `<a>` elements to `document.body`, and wrap `exportFigureWithRenderer` in `try/catch` reporting errors via `showToast()`.
- **Rationale**: A key mismatch (`MIXED` instead of `MIX`) passed `undefined` into `SvgVectorContext.strokeRect`, throwing inside `escapeXml()` while Canvas2D and `PdfVectorContext` silently tolerated it. Compile-time `VariantType` key checking plus runtime `SvgVectorContext` guards and toast error surfacing prevent silent export failures.

## DL-21: Evidence-Prioritized `ALT` Channel Selection in `callVariants` Stage 5
- **Decision**: Select column `altB` in `callVariants()` Stage 5 by prioritizing non-`REF` bases backed by above-cutoff or primary-call variant evidence in **any** active sample (`evidCount`, `evidFracSum`, `ctlEvidCount` tie-break), falling back to `CTRL` (or all-sample) raw signal sums only when no sample carries variant evidence, while permitting per-sample `sampleAlt` overrides at multiallelic sites and syncing `HeatmapView` `Base calls` with `letterMode === 'mirror'`.
- **Rationale**: Summing raw intensities exclusively across `CTRL` samples caused homozygous-`REF` `CTRL` background noise (e.g., `T = 7%` in `WL` at `chr03:1203053` in `TC9_SNV`) to lock `altB = 'T'`, completely hiding a genuine `C/A` (`31%` F / `49%` R) de novo SNV in `TC9` whenever `C` remained marginally taller than `A`. Prioritizing genuine above-cutoff evidence recovers de novo heterozygous, homozygous (`100%` instead of `NaN`), and triallelic SNVs without allowing sub-threshold dye crosstalk across many WT samples to outvote a heterozygous `CTRL`.

## DL-22: Signal-Ranked `BaseLetterMode` (`Major`, `Major/Minor`, `REF/ALT` ↔ `Cons/ALT`, `Off`) & Order-Preserving `OverviewBar` Genotype Comparison
- **Decision**: Rank `A/C/G/T` in `resolveBaseCallPair()` (`baseCallDisplay.ts`) by actual `rd.sig` own-peak intensity instead of `PBAS` `p1`, expose 4 ordered `BaseLetterMode` options (`Major`, `Major/Minor` default, `REF/ALT` / `Cons/ALT`, `Off`) across `ChromatogramCanvas`, `SitePanelsView`, and `HeatmapView`, and compare genotypes in `OverviewBar.tsx` as `${majorBase}/${minorBase}` without alphabetical `.sort()`.
- **Rationale**: `PBAS` `p1` can occasionally call the shorter peak at heterozygous sites (e.g., calling `A` when `T` has 69% signal), inverting `Major/Minor` display, and alphabetical `.sort()` collapsed `C/T` (`CTRL`) and `T/C` (allele-ratio-switched `TC8`) into identical strings, hiding mitotic-recombination ratio switches in `OverviewBar`.
