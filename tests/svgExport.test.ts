import { describe, it, expect } from 'vitest';
import { VAR_COL, VariantType } from '../src/types/sanger';
import { VAR_DARK } from '../src/utils/canvasLayout';
import { PdfVectorContext, SvgVectorContext } from '../src/utils/vectorCanvas';

const ALL_TYPES: VariantType[] = ['SNP', 'DEL', 'INS', 'MIX'];

describe('SVG & Vector Export Resilience', () => {
  it('defines valid hex colours in VAR_DARK and VAR_COL for every VariantType', () => {
    for (const t of ALL_TYPES) {
      expect(VAR_DARK[t]).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(VAR_COL[t]).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
  });

  it('renders the Chromatogram variant legend (SNP/DEL/INS/MIX) to SVG and PDF without throwing', () => {
    const svg = new SvgVectorContext(600, 120);
    const pdf = new PdfVectorContext(600, 120);

    for (const ctx of [svg, pdf]) {
      let lx = 20;
      for (const key of ALL_TYPES) {
        ctx.fillStyle = VAR_COL[key];
        ctx.fillRect(lx, 10, 12, 12);
        ctx.strokeStyle = VAR_DARK[key];
        ctx.lineWidth = 1;
        ctx.strokeRect(lx, 10, 12, 12);
        ctx.fillStyle = '#333333';
        ctx.fillText(key, lx + 16, 16);
        lx += 55;
      }
    }

    const svgStr = svg.toSvgString();
    expect(svgStr).toContain('<svg ');
    expect(svgStr).toContain('</svg>');
    for (const key of ALL_TYPES) {
      expect(svgStr).toContain(`stroke="${VAR_DARK[key]}"`);
      expect(svgStr).toContain(`>${key}</text>`);
    }
    expect(pdf.toPdfBytes().byteLength).toBeGreaterThan(200);
  });

  it('gracefully falls back to #000000 when fillStyle or strokeStyle is undefined/empty', () => {
    const svg = new SvgVectorContext(200, 100);
    (svg as any).fillStyle = undefined;
    (svg as any).strokeStyle = undefined;

    expect(() => {
      svg.fillRect(5, 5, 20, 20);
      svg.strokeRect(5, 5, 20, 20);
      svg.beginPath();
      svg.moveTo(0, 0);
      svg.lineTo(50, 50);
      svg.stroke();
      svg.fillText('FallbackText', 10, 40);
    }).not.toThrow();

    const out = svg.toSvgString();
    expect(out).toContain('stroke="#000000"');
    expect(out).toContain('fill="#000000"');
    expect(out).toContain('>FallbackText</text>');
  });
});
