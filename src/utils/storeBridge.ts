import { bindDirectoryForNotes } from './noteStorage';
import { useAnalysisStore } from '../store/analysisStore';
import { IncomingAb1Candidate } from './fileDeduplicator';

export interface DispatchBatchOptions {
  ctrlFlags?: boolean[];
  append?: boolean;
  overrideRef?: { text: string; name: string } | null;
  candidates?: IncomingAb1Candidate[];
  dirHandle?: FileSystemDirectoryHandle | null;
}

export type Ab1WorkerDispatcher = (
  files: File[],
  overrideRef?: { text: string; name: string } | null,
  options?: DispatchBatchOptions
) => void | Promise<void>;

let activeDispatcher: Ab1WorkerDispatcher | null = null;

export function registerWorkerDispatcher(fn: Ab1WorkerDispatcher | null) {
  activeDispatcher = fn;
}

const AB1_RE = /\.(ab1|abi|scf)$/i;
const FASTA_RE = /\.(fa|fasta|fna)$/i;
const PREFERRED_REF_RE = /^reference\.(fa|fasta)$/i;

export async function dispatchAb1FilesToStore(
  files: File[],
  overrideRef?: { text: string; name: string } | null,
  options?: DispatchBatchOptions
) {
  if (!files || files.length === 0) return;
  if (!activeDispatcher) {
    throw new Error('Sequence processor is not initialized yet.');
  }
  await activeDispatcher(files, overrideRef, options);
}

export async function dispatchReferenceFileToStore(
  file: File | null,
  realignFn?: (txt: string | null, name: string | null) => void
): Promise<void> {
  const state = useAnalysisStore.getState();
  if (!file) {
    state.setFasta(null, null);
    if (realignFn) realignFn(null, null);
    return;
  }
  const txt = await file.text();
  state.setFasta(txt, file.name);
  if (realignFn) realignFn(txt, file.name);
}

export async function collectFilesFromDirectoryHandle(
  dirHandle: FileSystemDirectoryHandle
): Promise<{
  ab1Files: File[];
  candidates: IncomingAb1Candidate[];
  preferredRef: File | null;
  allFastaFiles: File[];
}> {
  const ab1Files: File[] = [];
  const candidates: IncomingAb1Candidate[] = [];
  const allFastaFiles: File[] = [];

  const walk = async (handle: any, depth: number, prefix: string) => {
    for await (const [name, entry] of handle.entries()) {
      if (name.startsWith('.')) continue;
      const relPath = prefix ? `${prefix}/${name}` : `${dirHandle.name}/${name}`;
      if (entry.kind === 'file') {
        if (AB1_RE.test(name)) {
          const f = await entry.getFile();
          ab1Files.push(f);
          candidates.push({ file: f, relativePath: relPath, handle: entry });
        } else if (FASTA_RE.test(name) && depth <= 2) {
          allFastaFiles.push(await entry.getFile());
        }
      } else if (entry.kind === 'directory' && depth < 4) {
        await walk(entry, depth + 1, relPath);
      }
    }
  };

  await bindDirectoryForNotes(dirHandle);
  await walk(dirHandle, 0, dirHandle.name);
  ab1Files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  candidates.sort((a, b) => a.file.name.localeCompare(b.file.name, undefined, { numeric: true }));
  const preferredRef =
    allFastaFiles.find((f) => PREFERRED_REF_RE.test(f.name)) || allFastaFiles[0] || null;
  return { ab1Files, candidates, preferredRef, allFastaFiles };
}
