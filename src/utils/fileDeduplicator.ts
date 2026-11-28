import { SampleMeta } from '../types/sanger';

export interface IncomingAb1Candidate {
  file: File;
  relativePath?: string;
  handle?: FileSystemFileHandle;
}

export interface DeduplicatedFileItem {
  file: File;
  displayName: string;
  relativePath: string;
  contentHash: string;
  handle?: FileSystemFileHandle;
}

export interface DeduplicationResult {
  accepted: DeduplicatedFileItem[];
  skippedDuplicateCount: number;
  skippedMessages: string[];
}

export async function computeFullFileSha256(buffer: ArrayBuffer): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    const bytes = new Uint8Array(digest);
    let hex = '';
    for (let i = 0; i < bytes.length; i++) {
      hex += bytes[i].toString(16).padStart(2, '0');
    }
    return hex;
  }
  // Fallback deterministic 64-bit FNV-1a for non-secure contexts
  const view = new Uint8Array(buffer);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < view.length; i++) {
    h1 ^= view[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= view[i] + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

export async function deduplicateIncomingFiles(
  candidates: IncomingAb1Candidate[],
  existingSamples: SampleMeta[],
  existingFileSizes: Record<string, number>
): Promise<DeduplicationResult> {
  const accepted: DeduplicatedFileItem[] = [];
  const skippedMessages: string[] = [];
  let skippedDuplicateCount = 0;

  const knownPaths = new Set<string>();
  const knownByName = new Map<string, { size?: number; hash?: string }[]>();
  const usedDisplayNames = new Set<string>();

  for (const s of existingSamples) {
    if (s.relativePath) knownPaths.add(s.relativePath);
    usedDisplayNames.add(s.name);
    const list = knownByName.get(s.file) || [];
    list.push({ size: existingFileSizes[s.id], hash: s.contentHash });
    knownByName.set(s.file, list);
  }

  for (const cand of candidates) {
    const f = cand.file;
    const relPath =
      cand.relativePath ||
      (f as any).webkitRelativePath ||
      '';

    // Tier 1: Exact same relative path -> treat as identical file
    if (relPath && knownPaths.has(relPath)) {
      skippedDuplicateCount++;
      skippedMessages.push(`Skipped duplicate path: ${relPath}`);
      continue;
    }

    const sameNameRecords = knownByName.get(f.name) || [];
    let isDuplicateContent = false;
    let computedHash = '';

    // Tier 2 & 3: same name AND same size, then confirm by full SHA-256.
    // Hash is always computed for accepted files so later re-adds can be matched by content.
    // If the existing sample has no stored hash (older sessions), name+size equality is accepted.
    const sizeMatches = sameNameRecords.filter((rec) => rec.size === undefined || rec.size === f.size);
    computedHash = await computeFullFileSha256(await f.arrayBuffer());
    for (const rec of sizeMatches) {
      if (rec.hash ? rec.hash === computedHash : rec.size !== undefined) {
        isDuplicateContent = true;
        break;
      }
    }

    if (isDuplicateContent) {
      skippedDuplicateCount++;
      skippedMessages.push(`Skipped identical content (SHA-256 match): ${f.name}`);
      continue;
    }

    // Generate unique display name if another sample already uses the same base name
    const baseName = f.name.replace(/\.(ab1|abi|scf)$/i, '');
    let candidateName = baseName;
    let suffix = 2;
    while (usedDisplayNames.has(candidateName)) {
      candidateName = `${baseName} (${suffix})`;
      suffix++;
    }
    usedDisplayNames.add(candidateName);

    if (relPath) knownPaths.add(relPath);
    sameNameRecords.push({ size: f.size, hash: computedHash || undefined });
    knownByName.set(f.name, sameNameRecords);

    accepted.push({
      file: f,
      displayName: candidateName,
      relativePath: relPath,
      contentHash: computedHash,
      handle: cand.handle,
    });
  }

  return {
    accepted,
    skippedDuplicateCount,
    skippedMessages,
  };
}
