export type Ab1WorkerDispatcher = (
  files: File[],
  overrideRef?: { text: string; name: string } | null
) => void | Promise<void>;

let activeDispatcher: Ab1WorkerDispatcher | null = null;

export function registerWorkerDispatcher(fn: Ab1WorkerDispatcher | null) {
  activeDispatcher = fn;
}

import { bindDirectoryForNotes } from './noteStorage';
import { useAnalysisStore } from '../store/analysisStore';

const AB1_RE = /\.(ab1|abi|scf)$/i;
const FASTA_RE = /\.(fa|fasta|fna)$/i;
const PREFERRED_REF_RE = /^reference\.(fa|fasta)$/i;

export type Ab1BatchProcessor = (
  files: File[],
  overrideFasta?: { text: string; name: string } | null
) => Promise<void>;

let registeredAb1Processor: Ab1BatchProcessor | null = null;

export function registerAb1Processor(fn: Ab1BatchProcessor | null) {
  registeredAb1Processor = fn;
}

export async function dispatchAb1FilesToStore(
  files: File[],
  overrideRef?: { text: string; name: string } | null
) {
  if (!files || files.length === 0) return;
  if (!activeDispatcher) {
    throw new Error('Sequence processor is not initialized yet.');
  }
  await activeDispatcher(files, overrideRef);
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
): Promise<{ ab1Files: File[]; preferredRef: File | null; allFastaFiles: File[] }> {
  const ab1Files: File[] = [];
  const allFastaFiles: File[] = [];

  const walk = async (handle: any, depth: number) => {
    for await (const [name, entry] of handle.entries()) {
      if (name.startsWith('.')) continue;
      if (entry.kind === 'file') {
        if (AB1_RE.test(name)) {
          ab1Files.push(await entry.getFile());
        } else if (FASTA_RE.test(name) && depth <= 2) {
          allFastaFiles.push(await entry.getFile());
        }
      } else if (entry.kind === 'directory' && depth < 4) {
        await walk(entry, depth + 1);
      }
    }
  };

  await bindDirectoryForNotes(dirHandle);
  await walk(dirHandle, 0);
  ab1Files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const preferredRef =
    allFastaFiles.find((f) => PREFERRED_REF_RE.test(f.name)) || allFastaFiles[0] || null;
  return { ab1Files, preferredRef, allFastaFiles };
}
