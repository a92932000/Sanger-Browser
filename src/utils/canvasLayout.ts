import { AlignedRead, SampleMeta, VariantType } from '../types/sanger';

export const VAR_DARK: Record<VariantType, string> = {
  SNP: '#C99A00',
  DEL: '#C2185B',
  INS: '#7E4BB5',
  MIX: '#E07000',
};

export const ANNOT_PAL = [
  '#2B7BBA',
  '#D9822B',
  '#3C9D5A',
  '#A4469A',
  '#C0392B',
  '#16A085',
  '#7F8C8D',
  '#B7950B',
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
