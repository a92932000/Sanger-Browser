import { AlignedRead, SampleMeta } from '../types/sanger';

export const VAR_DARK: Record<string, string> = {
  SNP: '#E6B800',
  DEL: '#DC2626',
  INS: '#9333EA',
  MIXED: '#EA580C',
};

export const ANNOT_PAL = [
  '#0EA5E9',
  '#8B5CF6',
  '#10B981',
  '#F59E0B',
  '#EC4899',
  '#14B8A6',
  '#6366F1',
];

export function formatSampleLabel(
  sample: Pick<SampleMeta, 'id' | 'name'>,
  reads?: Record<string, AlignedRead>
): string {
  return `${sample.name}${reads?.[sample.id]?.flipped ? ' (rc)' : ''}`;
}

let sharedMeasureCtx: CanvasRenderingContext2D | null = null;

export function measureMaxLabelWidth(
  samples: Pick<SampleMeta, 'id' | 'name'>[],
  reads: Record<string, AlignedRead> | undefined,
  fontPt: number,
  minWidth = 80,
  padding = 24
): number {
  if (typeof document === 'undefined') return minWidth;
  if (!sharedMeasureCtx) {
    sharedMeasureCtx = document.createElement('canvas').getContext('2d');
  }
  if (!sharedMeasureCtx) return minWidth;
  sharedMeasureCtx.font = `${fontPt}pt ui-sans-serif, system-ui, sans-serif`;
  let maxW = minWidth;
  for (const s of samples) {
    const w = sharedMeasureCtx.measureText(formatSampleLabel(s, reads)).width + padding;
    if (w > maxW) maxW = w;
  }
  return Math.ceil(maxW);
}
