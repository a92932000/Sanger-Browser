import { AlignedRead, NO_COORD, VariantResult } from '../types/sanger';

export interface DbDatasetNode {
  id: string;
  name: string;
  ab1Count: number;
  getAb1Files: () => Promise<File[]>;
}

export interface DbRegionNode {
  id: string;
  speciesName: string;
  regionName: string;
  refFileName: string | null;
  getRefFile: () => Promise<File | null>;
  getRefFiles?: () => Promise<File[]>;
  datasets: DbDatasetNode[];
}

export async function mergeFastaFiles(
  files: File[]
): Promise<{ rawText: string; fileName: string } | null> {
  const valid = files.filter((f) => f && f.size > 0);
  if (valid.length === 0) return null;
  const parts: string[] = [];
  for (const f of valid) {
    const txt = (await f.text()).trim();
    if (!txt) continue;
    parts.push(txt.startsWith('>') ? txt : `>${f.name}\n${txt}`);
  }
  if (parts.length === 0) return null;
  const fileName =
    valid.length === 1 ? valid[0].name : `${valid[0].name} (+${valid.length - 1})`;
  return { rawText: parts.join('\n'), fileName };
}

export interface DbSpeciesNode {
  name: string;
  regions: DbRegionNode[];
}

export interface LocalDbTree {
  rootName: string;
  species: DbSpeciesNode[];
  sourceMode: 'fs-api' | 'webkitdirectory';
}

const AB1_RE = /\.(ab1|abi|scf)$/i;
const FASTA_RE = /\.(fa|fasta|fna)$/i;
const PREFERRED_REF_RE = /^reference\.(fa|fasta)$/i;

export async function scanDirectoryHandleToDb(
  rootHandle: FileSystemDirectoryHandle
): Promise<LocalDbTree> {
  const speciesList: DbSpeciesNode[] = [];

  for await (const [spName, spHandle] of (rootHandle as any).entries()) {
    if (spHandle.kind !== 'directory' || spName.startsWith('.')) continue;

    const regions: DbRegionNode[] = [];
    for await (const [regName, regHandle] of spHandle.entries()) {
      if (regHandle.kind !== 'directory' || regName.startsWith('.')) continue;

      const refHandles: { name: string; handle: FileSystemFileHandle }[] = [];
      const datasets: DbDatasetNode[] = [];

      for await (const [childName, childHandle] of regHandle.entries()) {
        if (childName.startsWith('.')) continue;

        if (childHandle.kind === 'file' && FASTA_RE.test(childName)) {
          refHandles.push({ name: childName, handle: childHandle });
        } else if (childHandle.kind === 'directory') {
          const ab1Handles: FileSystemFileHandle[] = [];
          const collectAb1 = async (dirH: any) => {
            for await (const [fn, fh] of dirH.entries()) {
              if (fn.startsWith('.')) continue;
              if (fh.kind === 'file' && AB1_RE.test(fn)) {
                ab1Handles.push(fh);
              } else if (fh.kind === 'directory') {
                await collectAb1(fh);
              }
            }
          };
          await collectAb1(childHandle);

          if (ab1Handles.length > 0) {
            datasets.push({
              id: `${spName}/${regName}/${childName}`,
              name: childName,
              ab1Count: ab1Handles.length,
              getAb1Files: async () => {
                const files: File[] = [];
                for (const h of ab1Handles) {
                  files.push(await h.getFile());
                }
                return files;
              },
            });
          }
        }
      }

      datasets.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      refHandles.sort((a, b) => {
        const aPref = PREFERRED_REF_RE.test(a.name) ? 0 : 1;
        const bPref = PREFERRED_REF_RE.test(b.name) ? 0 : 1;
        if (aPref !== bPref) return aPref - bPref;
        return a.name.localeCompare(b.name, undefined, { numeric: true });
      });
      if (datasets.length > 0 || refHandles.length > 0) {
        const primaryRef = refHandles[0]?.handle ?? null;
        const primaryName =
          refHandles.length > 1
            ? `${refHandles[0].name} (+${refHandles.length - 1})`
            : refHandles[0]?.name ?? null;
        regions.push({
          id: `${spName}/${regName}`,
          speciesName: spName,
          regionName: regName,
          refFileName: primaryName,
          getRefFile: async () => (primaryRef ? await primaryRef.getFile() : null),
          getRefFiles: async () => Promise.all(refHandles.map((r) => r.handle.getFile())),
          datasets,
        });
      }
    }

    regions.sort((a, b) => a.regionName.localeCompare(b.regionName, undefined, { numeric: true }));
    if (regions.length > 0) {
      speciesList.push({ name: spName, regions });
    }
  }

  speciesList.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  return {
    rootName: rootHandle.name,
    species: speciesList,
    sourceMode: 'fs-api',
  };
}

export function buildDbFromFileList(fileList: FileList): LocalDbTree {
  const files = Array.from(fileList);
  const rootName =
    files[0]?.webkitRelativePath?.split('/')[0] || 'Local_Database';

  const spMap = new Map<
    string,
    Map<
      string,
      {
        refFile: File | null;
        dsMap: Map<string, File[]>;
      }
    >
  >();

  for (const f of files) {
    const rel = f.webkitRelativePath || f.name;
    const parts = rel.split('/').filter(Boolean);
    if (parts.length < 4) continue;
    const spName = parts[1];
    const regName = parts[2];
    if (spName.startsWith('.') || regName.startsWith('.')) continue;

    if (!spMap.has(spName)) spMap.set(spName, new Map());
    const regMap = spMap.get(spName)!;
    if (!regMap.has(regName)) {
      regMap.set(regName, { refFile: null, dsMap: new Map() });
    }
    const regEntry = regMap.get(regName)!;

    if (parts.length === 4 && FASTA_RE.test(parts[3])) {
      if (!regEntry.refFile || PREFERRED_REF_RE.test(parts[3])) {
        regEntry.refFile = f;
      }
    } else if (parts.length >= 5 && AB1_RE.test(f.name)) {
      const dsName = parts[3];
      if (!regEntry.dsMap.has(dsName)) regEntry.dsMap.set(dsName, []);
      regEntry.dsMap.get(dsName)!.push(f);
    }
  }

  const species: DbSpeciesNode[] = [];
  for (const [spName, regMap] of spMap.entries()) {
    const regions: DbRegionNode[] = [];
    for (const [regName, entry] of regMap.entries()) {
      const datasets: DbDatasetNode[] = [];
      for (const [dsName, ab1s] of entry.dsMap.entries()) {
        datasets.push({
          id: `${spName}/${regName}/${dsName}`,
          name: dsName,
          ab1Count: ab1s.length,
          getAb1Files: async () => ab1s,
        });
      }
      datasets.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      if (datasets.length > 0 || entry.refFile) {
        const rf = entry.refFile;
        regions.push({
          id: `${spName}/${regName}`,
          speciesName: spName,
          regionName: regName,
          refFileName: rf ? rf.name : null,
          getRefFile: async () => rf,
          datasets,
        });
      }
    }
    regions.sort((a, b) => a.regionName.localeCompare(b.regionName, undefined, { numeric: true }));
    if (regions.length > 0) species.push({ name: spName, regions });
  }

  species.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  return { rootName, species, sourceMode: 'webkitdirectory' };
}

const IDB_NAME = 'sanger_browser_db_handles';
const STORE_NAME = 'handles';

export async function saveSavedDbHandle(handle: FileSystemDirectoryHandle): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  return new Promise((resolve) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE_NAME);
    };
    req.onsuccess = () => {
      const tx = req.result.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(handle, 'primary_db');
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    };
    req.onerror = () => resolve();
  });
}

export async function loadSavedDbHandle(): Promise<FileSystemDirectoryHandle | null> {
  if (typeof indexedDB === 'undefined') return null;
  return new Promise((resolve) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE_NAME);
    };
    req.onsuccess = () => {
      const tx = req.result.transaction(STORE_NAME, 'readonly');
      const getReq = tx.objectStore(STORE_NAME).get('primary_db');
      getReq.onsuccess = () => resolve((getReq.result as FileSystemDirectoryHandle) || null);
      getReq.onerror = () => resolve(null);
    };
    req.onerror = () => resolve(null);
  });
}

type VcfAllele =
  | { kind: 'SNP'; base: string }
  | { kind: 'DEL'; n: number }
  | { kind: 'INS'; seq: string | null; n: number };

/**
 * VCF 4.2 export.
 *
 * - Deletions are anchored on the base BEFORE the deleted bases (POS = anchor, REF = anchor + deleted).
 * - Insertions carry the real inserted sequence read from the traces (ALT = anchor + inserted). Only partial
 *   insertions inferred from a signal shift (no sequence available) stay symbolic (<INS>, SVLEN).
 * - Single-allele indels are left-aligned (bcftools-norm convention).
 * - Genotypes use each sample's ploidy: dosage = round(allele fraction x ploidy), written unphased
 *   (e.g. 0/0/1, 0/1/1, 1/1/1 for a triploid). Unknown allele fractions give a missing genotype.
 */
export function generateVcfContent(params: {
  variantResult: VariantResult;
  samples: { id: string; name: string; use: boolean; ploidy?: number }[];
  reads: Record<string, AlignedRead>;
  chromName: string;
  hasRef: boolean;
  refLength?: number;
}): string {
  const { variantResult: vr, samples, reads, chromName, hasRef, refLength } = params;
  const activeSamples = samples.filter((s) => s.use && reads[s.id]?.ok);
  const contig = (chromName || (hasRef ? 'Reference' : 'Consensus')).replace(/\s+/g, '_');
  const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');

  // Coordinates are genomic (e.g. chr10.2:211120-211496 -> POS 211329). Declaring the length of the
  // extracted region (377) as the contig length would put every POS outside the contig.
  const maxPos = vr.sites.reduce((m, st) => Math.max(m, st.pos), 0);
  const contigLenOk = !!refLength && maxPos <= refLength;

  const lines: string[] = [
    '##fileformat=VCFv4.2',
    `##fileDate=${today}`,
    '##source=SangerBrowserWeb',
    `##reference=${hasRef ? contig : 'Consensus'}`,
    contigLenOk ? `##contig=<ID=${contig},length=${refLength}>` : `##contig=<ID=${contig}>`,
    '##ALT=<ID=INS,Description="Insertion of unknown sequence (partial indel inferred from a signal shift)">',
    '##INFO=<ID=TYPE,Number=1,Type=String,Description="Variant classification (SNP, DEL, INS, MIX)">',
    '##INFO=<ID=DP,Number=1,Type=Integer,Description="Number of reads (samples) covering the position">',
    '##INFO=<ID=NDIFF,Number=1,Type=Integer,Description="Number of samples differing from reference/consensus">',
    '##INFO=<ID=NMULTI,Number=1,Type=Integer,Description="Number of samples with a mixed (multi-peak) signal">',
    '##INFO=<ID=MAXAF,Number=1,Type=Float,Description="Maximum non-reference allele ratio (0-1)">',
    '##INFO=<ID=SVTYPE,Number=1,Type=String,Description="Type of structural variant (symbolic ALT only)">',
    '##INFO=<ID=SVLEN,Number=.,Type=Integer,Description="Length of the symbolic insertion(s)">',
    '##INFO=<ID=IMPRECISE,Number=0,Type=Flag,Description="Sequence of the insertion is unknown">',
    '##FORMAT=<ID=GT,Number=1,Type=String,Description="Genotype, unphased; allele dosage = round(AF x sample ploidy). Missing when the allele fraction could not be measured">',
    '##FORMAT=<ID=AF,Number=A,Type=Float,Description="Fraction of the signal carried by each ALT allele (0-1)">',
  ];

  const sampleCols = activeSamples.map((s) => s.name.replace(/\s+/g, '_'));
  lines.push(
    ['#CHROM', 'POS', 'ID', 'REF', 'ALT', 'QUAL', 'FILTER', 'INFO', 'FORMAT', ...sampleCols].join('\t')
  );

  const refBase = (coord: number): string => {
    const b = vr.cons[coord - vr.cmin];
    return b && /^[ACGT]$/i.test(b) ? b.toUpperCase() : 'N';
  };
  const refSpan = (from: number, to: number): string => {
    let out = '';
    for (let c = from; c <= to; c++) out += refBase(c);
    return out;
  };

  for (const rawSite of vr.sites) {
    const site = rawSite as any;
    const P: number = site.pos;
    const idx = P - vr.cmin;
    const ref0 = refBase(P);

    // ---- 1. which alleles occur at this site
    const alleles: VcfAllele[] = [];
    const addAllele = (a: VcfAllele) => {
      const dup = alleles.some(
        (x) =>
          x.kind === a.kind &&
          ((x.kind === 'SNP' && a.kind === 'SNP' && x.base === a.base) ||
            (x.kind === 'DEL' && a.kind === 'DEL' && x.n === a.n) ||
            (x.kind === 'INS' && a.kind === 'INS' && x.seq === a.seq && x.n === a.n))
      );
      if (!dup) alleles.push(a);
    };

    for (const tok of String(site.alt || '').split('/').map((t: string) => t.trim())) {
      if (/^[ACGT]$/i.test(tok)) {
        if (tok.toUpperCase() !== ref0) addAllele({ kind: 'SNP', base: tok.toUpperCase() });
      } else if (tok === '-') {
        addAllele({ kind: 'DEL', n: 1 });
      } else {
        const d = /^del\s+(\d+)\s*bp/i.exec(tok);
        const i = /^ins\s+(\d+)\s*bp/i.exec(tok);
        if (d) addAllele({ kind: 'DEL', n: parseInt(d[1], 10) });
        else if (i) addAllele({ kind: 'INS', seq: null, n: parseInt(i[1], 10) });
      }
    }

    // inserted sequences actually present in the reads (anchor = base at coordinate P)
    const insSeqOf = new Map<string, string>(); // sampleId -> inserted sequence
    for (const s of activeSamples) {
      if (vr.insMatrix[s.id]?.[idx] !== 1) continue;
      const rd = reads[s.id];
      const at = rd.coord.indexOf(P);
      if (at < 0) continue;
      let seq = '';
      for (let i = at + 1; i < rd.coord.length && rd.coord[i] === NO_COORD; i++) {
        const b = String(rd.p1[i]).toUpperCase();
        seq += /^[ACGT]$/.test(b) ? b : 'N';
      }
      if (seq) insSeqOf.set(s.id, seq);
    }
    for (const seq of new Set(insSeqOf.values())) addAllele({ kind: 'INS', seq, n: seq.length });
    // a sequenced insertion supersedes a symbolic one of the same length
    for (let k = alleles.length - 1; k >= 0; k--) {
      const a = alleles[k];
      if (a.kind === 'INS' && a.seq === null && alleles.some((x) => x.kind === 'INS' && x.seq !== null && x.n === a.n)) {
        alleles.splice(k, 1);
      }
    }
    if (alleles.length === 0) alleles.push({ kind: 'SNP', base: 'N' });

    // ---- 2. REF / ALT strings over a common span
    const delAlleles = alleles.filter((a): a is Extract<VcfAllele, { kind: 'DEL' }> => a.kind === 'DEL');
    const maxDel = delAlleles.reduce((m, a) => Math.max(m, a.n), 0);
    let S = delAlleles.length > 0 ? Math.max(1, P - 1) : P; // deletions need the preceding anchor base (clamp to 1-based VCF POS)
    const E = P + Math.max(maxDel, 1) - 1;
    let refStr = refSpan(S, E);
    let altStrs = alleles.map((a) => {
      if (a.kind === 'SNP') return refSpan(S, P - 1) + a.base + refSpan(P + 1, E);
      if (a.kind === 'DEL') return refSpan(S, P - 1) + refSpan(P + a.n, E);
      if (a.seq === null) return '<INS>';
      return refSpan(S, P) + a.seq + refSpan(P + 1, E);
    });

    // ---- 3. left-align a single real indel (bcftools norm convention)
    const lone = altStrs.length === 1 && alleles[0].kind !== 'SNP' && altStrs[0] !== '<INS>';
    if (lone) {
      let pos = S;
      let r = refStr;
      let a = altStrs[0];
      for (;;) {
        if (pos - 1 < vr.cmin) break;
        if (r.length === 0 || a.length === 0) break;
        if (r[r.length - 1] !== a[a.length - 1] || r[r.length - 1] === 'N') break;
        const prev = refBase(pos - 1);
        r = prev + r.slice(0, -1);
        a = prev + a.slice(0, -1);
        pos -= 1;
      }
      S = pos;
      refStr = r;
      altStrs = [a];
    }

    // ---- 4. per-sample allele fractions -> genotype with the sample's ploidy
    const symbolicLens = alleles
      .filter((a): a is Extract<VcfAllele, { kind: 'INS' }> => a.kind === 'INS' && a.seq === null)
      .map((a) => a.n);
    const snpIdx = alleles.map((a, k) => (a.kind === 'SNP' ? k : -1)).filter((k) => k >= 0);

    const formatFields = activeSamples.map((s) => {
      const ploidy = Math.max(1, Math.round(s.ploidy ?? 2));
      const missingGt = Array(ploidy).fill('.').join('/');
      const called = vr.baseMatrix[s.id]?.[idx] || '';
      const ratio = site.ratios?.[s.id];
      const hasRatio = ratio !== undefined && Number.isFinite(ratio);
      // Same tolerance (12 bp) as the event grouping in the variant caller: the breakpoint of a mixed indel
      // moves by a few bases between samples when the indel sits in a repeat.
      const evFor = (k: number) =>
        (vr.events || [])
          .filter((e) => e.sampleId === s.id && e.k === k && Math.abs(e.bp - P) <= 12)
          .sort((x, y) => Math.abs(x.bp - P) - Math.abs(y.bp - P))[0];

      const fr: (number | null)[] = alleles.map(() => 0);
      alleles.forEach((a, k) => {
        if (a.kind === 'DEL') {
          const ev = evFor(a.n);
          // explicit deletion in the called bases and no competing allele detected -> the deletion carries
          // (almost) all of the signal; with a competing allele the measured fraction is used
          fr[k] = ev ? ev.frac : called === '-' ? 1 : 0;
        } else if (a.kind === 'INS') {
          const ev = evFor(-a.n);
          const own = insSeqOf.get(s.id);
          if (ev) fr[k] = ev.frac;
          else if (own !== undefined && (a.seq === own || (a.seq === null && a.n === own.length))) fr[k] = 1;
          else fr[k] = 0;
        }
      });
      if (snpIdx.length > 0) {
        if (hasRatio) {
          const byCall = snpIdx.find((k) => (alleles[k] as any).base === called);
          const byMinor = snpIdx.find((k) => (alleles[k] as any).base === site.minorAlleles?.[s.id]);
          fr[byCall ?? byMinor ?? snpIdx[0]] = ratio / 100;
        } else if (called && called !== ref0) {
          const k = snpIdx.find((q) => (alleles[q] as any).base === called);
          if (k !== undefined) fr[k] = 1;
        }
      }

      const noData = !called && !hasRatio && fr.every((x) => x === 0);
      if (noData || fr.some((x) => x === null)) {
        const afMiss = alleles.map((_, k) => (fr[k] === null ? '.' : String(+(fr[k] as number).toFixed(3))));
        return `${missingGt}:${noData ? alleles.map(() => '.').join(',') : afMiss.join(',')}`;
      }
      let f = (fr as number[]).map((x) => Math.min(1, Math.max(0, x)));
      const sum = f.reduce((x, y) => x + y, 0);
      if (sum > 1) f = f.map((x) => x / sum);
      const raw = f.map((x) => x * ploidy);
      const dose = raw.map((x) => Math.round(x));
      let tot = dose.reduce((x, y) => x + y, 0);
      while (tot > ploidy) {
        // drop the dose whose rounding went up the most
        let w = -1, worst = -Infinity;
        dose.forEach((d, k) => { if (d > 0 && d - raw[k] > worst) { worst = d - raw[k]; w = k; } });
        dose[w]--; tot--;
      }
      const gt: number[] = [];
      for (let q = 0; q < ploidy - tot; q++) gt.push(0);
      dose.forEach((d, k) => { for (let q = 0; q < d; q++) gt.push(k + 1); });
      return `${gt.join('/')}:${f.map((x) => +x.toFixed(3)).join(',')}`;
    });

    const rawMaxMaf = Number(site.maxRatio ?? site.maxMaf ?? site.max_maf ?? 0);
    const infoParts = [
      `TYPE=${site.type || 'SNP'}`,
      `DP=${Number(site.readsCount ?? site.cov ?? 0)}`,
      `NDIFF=${Number(site.differCount ?? site.nDiff ?? 0)}`,
      `NMULTI=${Number(site.multiCount ?? site.nMulti ?? 0)}`,
      `MAXAF=${Number.isFinite(rawMaxMaf) ? +(rawMaxMaf / 100).toFixed(3) : 0}`,
    ];
    if (symbolicLens.length > 0) infoParts.push('SVTYPE=INS', `SVLEN=${symbolicLens.join(',')}`, 'IMPRECISE');

    lines.push(
      [contig, String(S), '.', refStr, altStrs.join(','), '.', 'PASS', infoParts.join(';'), 'GT:AF', ...formatFields].join('\t')
    );
  }

  return lines.join('\n') + '\n';
}


import { FlatDatabaseDataset } from '../types/sanger';

export function flattenLocalDbTree(tree: LocalDbTree): FlatDatabaseDataset[] {
  const flat: FlatDatabaseDataset[] = [];
  for (const sp of tree.species) {
    for (const reg of sp.regions) {
      for (const ds of reg.datasets) {
        flat.push({
          id: ds.id,
          speciesName: sp.name,
          regionName: reg.regionName,
          datasetName: ds.name,
          ab1Count: ds.ab1Count,
          refFileName: reg.refFileName,
          getAb1Files: ds.getAb1Files,
          getRefFile: reg.getRefFile,
        });
      }
    }
  }
  return flat;
}

/**
 * 自適應掃描器：同時支援
 * - 3 層架構：Root / Species / Region / Dataset / *.ab1 (Reference 在 Region 層)
 * - 2 層架構：Root / Region / Dataset / *.ab1 (如 demo_file/chr10_0.21Mb/250826，Reference 在 Region 層)
 * 完全採用 Lazy Loading，掃描階段不讀取任何 AB1 ArrayBuffer。
 */
export async function scanAdaptiveDirectoryHandleToDb(
  rootHandle: FileSystemDirectoryHandle
): Promise<LocalDbTree> {
  const standardTree = await scanDirectoryHandleToDb(rootHandle);
  if (standardTree.species.length > 0) {
    return standardTree;
  }

  // Fallback to 2-tier scan: Root (as Species) -> Region -> Dataset
  const regions: DbRegionNode[] = [];
  for await (const [regName, regHandle] of (rootHandle as any).entries()) {
    if (regHandle.kind !== 'directory' || regName.startsWith('.')) continue;

    const refHandles: { name: string; handle: FileSystemFileHandle }[] = [];
    const datasets: DbDatasetNode[] = [];

    for await (const [childName, childHandle] of regHandle.entries()) {
      if (childName.startsWith('.')) continue;

      if (childHandle.kind === 'file' && FASTA_RE.test(childName)) {
        refHandles.push({ name: childName, handle: childHandle });
      } else if (childHandle.kind === 'directory') {
        const ab1Handles: FileSystemFileHandle[] = [];
        const collectAb1 = async (dirH: any) => {
          for await (const [fn, fh] of dirH.entries()) {
            if (fn.startsWith('.')) continue;
            if (fh.kind === 'file' && AB1_RE.test(fn)) {
              ab1Handles.push(fh);
            } else if (fh.kind === 'directory') {
              await collectAb1(fh);
            }
          }
        };
        await collectAb1(childHandle);

        if (ab1Handles.length > 0) {
          datasets.push({
            id: `${rootHandle.name}/${regName}/${childName}`,
            name: childName,
            ab1Count: ab1Handles.length,
            getAb1Files: async () => {
              const files: File[] = [];
              for (const h of ab1Handles) {
                files.push(await h.getFile());
              }
              return files;
            },
          });
        }
      }
    }

    datasets.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    refHandles.sort((a, b) => {
      const aPref = PREFERRED_REF_RE.test(a.name) ? 0 : 1;
      const bPref = PREFERRED_REF_RE.test(b.name) ? 0 : 1;
      if (aPref !== bPref) return aPref - bPref;
      return a.name.localeCompare(b.name, undefined, { numeric: true });
    });
    if (datasets.length > 0 || refHandles.length > 0) {
      const primaryRef = refHandles[0]?.handle ?? null;
      const primaryName =
        refHandles.length > 1
          ? `${refHandles[0].name} (+${refHandles.length - 1})`
          : refHandles[0]?.name ?? null;
      regions.push({
        id: `${rootHandle.name}/${regName}`,
        speciesName: rootHandle.name,
        regionName: regName,
        refFileName: primaryName,
        getRefFile: async () => (primaryRef ? await primaryRef.getFile() : null),
        getRefFiles: async () => Promise.all(refHandles.map((r) => r.handle.getFile())),
        datasets,
      });
    }
  }

  regions.sort((a, b) => a.regionName.localeCompare(b.regionName, undefined, { numeric: true }));
  return {
    rootName: rootHandle.name,
    species: regions.length > 0 ? [{ name: rootHandle.name, regions }] : [],
    sourceMode: 'fs-api',
  };
}
