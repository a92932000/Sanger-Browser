import { AlignedRead, VariantResult } from '../types/sanger';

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
  datasets: DbDatasetNode[];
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

      let chosenRefHandle: FileSystemFileHandle | null = null;
      let chosenRefName: string | null = null;
      const datasets: DbDatasetNode[] = [];

      for await (const [childName, childHandle] of regHandle.entries()) {
        if (childName.startsWith('.')) continue;

        if (childHandle.kind === 'file' && FASTA_RE.test(childName)) {
          if (!chosenRefHandle || PREFERRED_REF_RE.test(childName)) {
            chosenRefHandle = childHandle;
            chosenRefName = childName;
          }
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
      if (datasets.length > 0 || chosenRefHandle) {
        const refH = chosenRefHandle;
        regions.push({
          id: `${spName}/${regName}`,
          speciesName: spName,
          regionName: regName,
          refFileName: chosenRefName,
          getRefFile: async () => (refH ? await refH.getFile() : null),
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

export function generateVcfContent(params: {
  variantResult: VariantResult;
  samples: { id: string; name: string; use: boolean }[];
  reads: Record<string, AlignedRead>;
  chromName: string;
  hasRef: boolean;
  refLength?: number;
}): string {
  const { variantResult, samples, reads, chromName, hasRef, refLength } = params;
  const activeSamples = samples.filter((s) => s.use && reads[s.id]?.ok);
  const contig = (chromName || (hasRef ? 'Reference' : 'Consensus')).replace(/\s+/g, '_');
  const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');

  const lines: string[] = [
    '##fileformat=VCFv4.2',
    `##fileDate=${today}`,
    '##source=SangerBrowserWeb',
    `##reference=${hasRef ? contig : 'Consensus'}`,
    refLength
      ? `##contig=<ID=${contig},length=${refLength}>`
      : `##contig=<ID=${contig}>`,
    '##INFO=<ID=TYPE,Number=1,Type=String,Description="Variant classification (SNP, DEL, INS, MIX)">',
    '##INFO=<ID=DP,Number=1,Type=Integer,Description="Total read coverage at position">',
    '##INFO=<ID=NDIFF,Number=1,Type=Integer,Description="Number of samples differing from reference/consensus">',
    '##INFO=<ID=NMULTI,Number=1,Type=Integer,Description="Number of multi-allelic/mixed samples">',
    '##INFO=<ID=MAXAF,Number=1,Type=Float,Description="Maximum non-reference allele ratio (0-1)">',
    '##FORMAT=<ID=GT,Number=1,Type=String,Description="Inferred genotype (0/0, 0/1, 1/1)">',
    '##FORMAT=<ID=AF,Number=1,Type=Float,Description="Variant allele ratio (0-1)">',
    '##FORMAT=<ID=BC,Number=1,Type=String,Description="Called base or indel state">',
  ];

  const sampleCols = activeSamples.map((s) => s.name.replace(/\s+/g, '_'));
  lines.push(
    ['#CHROM', 'POS', 'ID', 'REF', 'ALT', 'QUAL', 'FILTER', 'INFO', 'FORMAT', ...sampleCols].join(
      '\t'
    )
  );

  for (const rawSite of variantResult.sites) {
    const site = rawSite as any;
    const pos: number = site.pos;
    const idx = pos - variantResult.cmin;

    let refAllele = String(site.ref || 'N').toUpperCase();
    if (refAllele === '.' || !refAllele) refAllele = 'N';

    let altAllele = String(site.alt || '.').trim();
    if (!altAllele || altAllele === '.') {
      altAllele = '<' + (site.type || 'VAR') + '>';
    } else if (/^del\s+/i.test(altAllele)) {
      const m = altAllele.match(/(\d+)/);
      const delLen = m ? parseInt(m[1], 10) : 1;
      const prevIdx = idx - 1;
      const prevBase =
        prevIdx >= 0 && prevIdx < variantResult.L ? variantResult.cons[prevIdx] : null;
      const anchorBase =
        prevBase && /^[ACGT]$/i.test(prevBase) ? prevBase.toUpperCase() : 'N';
      let deletedSeq = '';
      for (let k = 0; k < delLen; k++) {
        const b = variantResult.cons[idx + k];
        deletedSeq += b && /^[ACGT]$/i.test(b) ? b.toUpperCase() : 'N';
      }
      refAllele = anchorBase + deletedSeq;
      altAllele = anchorBase;
    } else if (/^ins\s+/i.test(altAllele)) {
      altAllele = `<INS:${altAllele.replace(/\s+/g, '_')}>`;
    } else {
      altAllele = altAllele
        .split('/')
        .map((a) => (a === '-' ? '<DEL>' : a.toUpperCase()))
        .join(',');
    }

    const rawMaxMaf = Number(site.maxMaf ?? site.max_maf ?? 0);
    const maxAf = Number.isFinite(rawMaxMaf) ? +(rawMaxMaf / 100).toFixed(3) : 0;
    const dp = Number(site.cov ?? 0);
    const nDiff = Number(site.nDiff ?? site.n_diff ?? 0);
    const nMulti = Number(site.nMulti ?? site.n_multi ?? 0);

    const info = [
      `TYPE=${site.type || 'SNP'}`,
      `DP=${dp}`,
      `NDIFF=${nDiff}`,
      `NMULTI=${nMulti}`,
      `MAXAF=${maxAf}`,
    ].join(';');

    const formatFields = activeSamples.map((s) => {
      const ratioPct = site.ratios?.[s.id];
      const baseCall =
        idx >= 0 && idx < variantResult.L
          ? variantResult.baseMatrix[s.id]?.[idx] || '.'
          : '.';

      if (ratioPct === undefined || !Number.isFinite(ratioPct)) {
        return `./.:.:${baseCall || '.'}`;
      }
      const af = +(ratioPct / 100).toFixed(3);
      let gt = '0/0';
      if (af >= 0.85) gt = '1/1';
      else if (af >= 0.15) gt = '0/1';
      return `${gt}:${af}:${baseCall || '.'}`;
    });

    lines.push(
      [
        contig,
        String(pos),
        '.',
        refAllele,
        altAllele,
        '.',
        'PASS',
        info,
        'GT:AF:BC',
        ...formatFields,
      ].join('\t')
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

    let chosenRefHandle: FileSystemFileHandle | null = null;
    let chosenRefName: string | null = null;
    const datasets: DbDatasetNode[] = [];

    for await (const [childName, childHandle] of regHandle.entries()) {
      if (childName.startsWith('.')) continue;

      if (childHandle.kind === 'file' && FASTA_RE.test(childName)) {
        if (!chosenRefHandle || PREFERRED_REF_RE.test(childName)) {
          chosenRefHandle = childHandle;
          chosenRefName = childName;
        }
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
    if (datasets.length > 0 || chosenRefHandle) {
      const refH = chosenRefHandle;
      regions.push({
        id: `${rootHandle.name}/${regName}`,
        speciesName: rootHandle.name,
        regionName: regName,
        refFileName: chosenRefName,
        getRefFile: async () => (refH ? await refH.getFile() : null),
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
