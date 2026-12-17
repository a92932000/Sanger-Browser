export interface VectorDrawContext {
  readonly isVector: boolean;
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;

  save(): void;
  restore(): void;
  scale(x: number, y: number): void;
  translate(x: number, y: number): void;
  rotate(rad: number): void;

  beginPath(): void;
  rect(x: number, y: number, w: number, h: number): void;
  clip(): void;

  fillRect(x: number, y: number, w: number, h: number): void;
  strokeRect(x: number, y: number, w: number, h: number): void;

  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  stroke(): void;

  measureText(text: string): { width: number };
  fillText(text: string, x: number, y: number): void;
}

function parseColor(col: string): { r: number; g: number; b: number; a: number } {
  const c = (col || '#000000').trim();
  if (c.startsWith('#')) {
    const h = c.slice(1);
    if (h.length === 3) {
      return {
        r: parseInt(h[0] + h[0], 16) / 255,
        g: parseInt(h[1] + h[1], 16) / 255,
        b: parseInt(h[2] + h[2], 16) / 255,
        a: 1,
      };
    }
    const r = parseInt(h.slice(0, 2), 16) / 255;
    const g = parseInt(h.slice(2, 4), 16) / 255;
    const b = parseInt(h.slice(4, 6), 16) / 255;
    const a = h.length >= 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return { r, g, b, a };
  }
  const m = c.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
  if (m) {
    return {
      r: Number(m[1]) / 255,
      g: Number(m[2]) / 255,
      b: Number(m[3]) / 255,
      a: m[4] !== undefined ? Number(m[4]) : 1,
    };
  }
  return { r: 0, g: 0, b: 0, a: 1 };
}

function parseFont(fontStr: string): { sizePx: number; bold: boolean } {
  const sizeMatch = fontStr.match(/([\d.]+)px/i);
  const sizePx = sizeMatch ? Number(sizeMatch[1]) : 12;
  const bold = /\bbold\b|\b[6-9]00\b/i.test(fontStr);
  return { sizePx, bold };
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapePdfText(str: string): string {
  return str
    .replace(/[^\x20-\x7E]/g, '?')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(') .replace(/\)/g, '\\)');
}

interface StateSnapshot {
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  tx: number;
  ty: number;
  rot: number;
  sx: number;
  sy: number;
  clipId?: string;
  pdfClipped?: boolean;
}

/**
 * 純向量 SVG 繪圖記錄器
 */
export class SvgVectorContext implements VectorDrawContext {
  readonly isVector = true;
  fillStyle = '#000000';
  strokeStyle = '#000000';
  lineWidth = 1;
  font = '12px sans-serif';
  textAlign: CanvasTextAlign = 'left';
  textBaseline: CanvasTextBaseline = 'alphabetic';

  private width: number;
  private height: number;
  private defs: string[] = [];
  private elements: string[] = [];
  private stack: StateSnapshot[] = [];
  private tx = 0;
  private ty = 0;
  private rot = 0;
  private sx = 1;
  private sy = 1;
  private clipId: string | undefined = undefined;
  private clipSeq = 0;

  private pathOps: { type: 'M' | 'L' | 'R'; x: number; y: number; w?: number; h?: number }[] = [];
  private measureCtx: CanvasRenderingContext2D | null = null;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    if (typeof document !== 'undefined') {
      const c = document.createElement('canvas');
      this.measureCtx = c.getContext('2d');
    }
  }

  save(): void {
    this.stack.push({
      fillStyle: this.fillStyle,
      strokeStyle: this.strokeStyle,
      lineWidth: this.lineWidth,
      font: this.font,
      textAlign: this.textAlign,
      textBaseline: this.textBaseline,
      tx: this.tx,
      ty: this.ty,
      rot: this.rot,
      sx: this.sx,
      sy: this.sy,
      clipId: this.clipId,
    });
  }

  restore(): void {
    const s = this.stack.pop();
    if (!s) return;
    this.fillStyle = s.fillStyle;
    this.strokeStyle = s.strokeStyle;
    this.lineWidth = s.lineWidth;
    this.font = s.font;
    this.textAlign = s.textAlign;
    this.textBaseline = s.textBaseline;
    this.tx = s.tx;
    this.ty = s.ty;
    this.rot = s.rot;
    this.sx = s.sx;
    this.sy = s.sy;
    this.clipId = s.clipId;
  }

  scale(x: number, y: number): void {
    this.sx *= x;
    this.sy *= y;
  }

  translate(x: number, y: number): void {
    this.tx += x * this.sx;
    this.ty += y * this.sy;
  }

  rotate(rad: number): void {
    this.rot += rad;
  }

  beginPath(): void {
    this.pathOps = [];
  }

  rect(x: number, y: number, w: number, h: number): void {
    this.pathOps.push({ type: 'R', x, y, w, h });
  }

  clip(): void {
    const r = this.pathOps.find((op) => op.type === 'R');
    if (!r) return;
    this.clipSeq += 1;
    const id = `clip_${this.clipSeq}`;
    const cx = (this.tx + r.x * this.sx).toFixed(2);
    const cy = (this.ty + r.y * this.sy).toFixed(2);
    const cw = ((r.w || 0) * this.sx).toFixed(2);
    const ch = ((r.h || 0) * this.sy).toFixed(2);
    this.defs.push(`<clipPath id="${id}"><rect x="${cx}" y="${cy}" width="${cw}" height="${ch}"/></clipPath>`);
    this.clipId = id;
  }

  private transformAttr(localX = 0, localY = 0): string {
    const gx = this.tx + localX * this.sx;
    const gy = this.ty + localY * this.sy;
    if (Math.abs(this.rot) > 1e-6) {
      const deg = ((this.rot * 180) / Math.PI).toFixed(3);
      return ` transform="translate(${gx.toFixed(2)},${gy.toFixed(2)}) rotate(${deg})"`;
    }
    return '';
  }

  private clipAttr(): string {
    return this.clipId ? ` clip-path="url(#${this.clipId})"` : '';
  }

  fillRect(x: number, y: number, w: number, h: number): void {
    const rawFill = typeof this.fillStyle === 'string' && this.fillStyle.length > 0 ? this.fillStyle : '#000000';
    const c = parseColor(rawFill);
    const fillHex = rawFill.startsWith('rgba')
      ? `rgb(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)})`
      : rawFill;
    const opAttr = c.a < 0.999 ? ` fill-opacity="${c.a.toFixed(3)}"` : '';
    const gx = (this.tx + x * this.sx).toFixed(2);
    const gy = (this.ty + y * this.sy).toFixed(2);
    const gw = (w * this.sx).toFixed(2);
    const gh = (h * this.sy).toFixed(2);
    this.elements.push(
      `<rect x="${gx}" y="${gy}" width="${gw}" height="${gh}" fill="${escapeXml(fillHex)}"${opAttr}${this.clipAttr()}/>`
    );
  }

  strokeRect(x: number, y: number, w: number, h: number): void {
    const strokeCol =
      typeof this.strokeStyle === 'string' && this.strokeStyle.length > 0
        ? this.strokeStyle
        : '#000000';
    const gx = (this.tx + x * this.sx).toFixed(2);
    const gy = (this.ty + y * this.sy).toFixed(2);
    const gw = (w * this.sx).toFixed(2);
    const gh = (h * this.sy).toFixed(2);
    this.elements.push(
      `<rect x="${gx}" y="${gy}" width="${gw}" height="${gh}" fill="none" stroke="${escapeXml(
        strokeCol
      )}" stroke-width="${(this.lineWidth * this.sx).toFixed(2)}"${this.clipAttr()}/>`
    );
  }

  moveTo(x: number, y: number): void {
    this.pathOps.push({ type: 'M', x, y });
  }

  lineTo(x: number, y: number): void {
    this.pathOps.push({ type: 'L', x, y });
  }

  stroke(): void {
    if (this.pathOps.length < 2) return;
    const strokeCol =
      typeof this.strokeStyle === 'string' && this.strokeStyle.length > 0
        ? this.strokeStyle
        : '#000000';
    const dParts: string[] = [];
    for (const op of this.pathOps) {
      const gx = (this.tx + op.x * this.sx).toFixed(2);
      const gy = (this.ty + op.y * this.sy).toFixed(2);
      if (op.type === 'M') dParts.push(`M${gx} ${gy}`);
      else if (op.type === 'L') dParts.push(`L${gx} ${gy}`);
    }
    if (dParts.length < 2) return;
    this.elements.push(
      `<path d="${dParts.join(' ')}" fill="none" stroke="${escapeXml(
        strokeCol
      )}" stroke-width="${(this.lineWidth * this.sx).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round"${this.clipAttr()}/>`
    );
  }

  measureText(text: string): { width: number } {
    if (this.measureCtx) {
      this.measureCtx.font = this.font;
      return { width: this.measureCtx.measureText(text).width };
    }
    const { sizePx } = parseFont(this.font);
    return { width: text.length * sizePx * 0.6 };
  }

  fillText(text: string, x: number, y: number): void {
    if (!text) return;
    const fillCol =
      typeof this.fillStyle === 'string' && this.fillStyle.length > 0 ? this.fillStyle : '#000000';
    const { sizePx, bold } = parseFont(this.font);
    const scaledSize = +(sizePx * this.sy).toFixed(2);
    const anchor =
      this.textAlign === 'center' ? 'middle' : this.textAlign === 'right' ? 'end' : 'start';

    let yOffset = 0;
    if (this.textBaseline === 'middle') yOffset = scaledSize * 0.35;
    else if (this.textBaseline === 'top' || this.textBaseline === 'hanging') yOffset = scaledSize * 0.85;

    const weightAttr = bold ? ' font-weight="bold"' : '';
    const tf = this.transformAttr(x, y);

    if (tf) {
      this.elements.push(
        `<text x="0" y="${yOffset.toFixed(2)}" font-family="Arial, Helvetica, sans-serif" font-size="${scaledSize}"${weightAttr} fill="${escapeXml(
          fillCol
        )}" text-anchor="${anchor}"${tf}${this.clipAttr()}>${escapeXml(text)}</text>`
      );
    } else {
      const gx = (this.tx + x * this.sx).toFixed(2);
      const gy = (this.ty + y * this.sy + yOffset).toFixed(2);
      this.elements.push(
        `<text x="${gx}" y="${gy}" font-family="Arial, Helvetica, sans-serif" font-size="${scaledSize}"${weightAttr} fill="${escapeXml(
          fillCol
        )}" text-anchor="${anchor}"${this.clipAttr()}>${escapeXml(text)}</text>`
      );
    }
  }

  toSvgString(): string {
    const defsBlock = this.defs.length ? `<defs>${this.defs.join('\n')}</defs>\n` : '';
    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${this.width}" height="${this.height}" viewBox="0 0 ${this.width} ${this.height}">
${defsBlock}${this.elements.join('\n')}
</svg>`;
  }
}

/**
 * 純向量 PDF 1.4 繪圖記錄器（可直接於 Illustrator / Inkscape 編輯向量路徑與文字）
 */
export class PdfVectorContext implements VectorDrawContext {
  readonly isVector = true;
  fillStyle = '#000000';
  strokeStyle = '#000000';
  lineWidth = 1;
  font = '12px sans-serif';
  textAlign: CanvasTextAlign = 'left';
  textBaseline: CanvasTextBaseline = 'alphabetic';

  private widthPx: number;
  private heightPx: number;
  private ptScale = 0.75; // 1 CSS px (96 dpi) = 0.75 pt (72 dpi)
  private cmds: string[] = [];
  private stack: StateSnapshot[] = [];
  private tx = 0;
  private ty = 0;
  private rot = 0;
  private sx = 1;
  private sy = 1;
  private pdfClipped = false;
  private pathOps: { type: 'M' | 'L' | 'R'; x: number; y: number; w?: number; h?: number }[] = [];
  private measureCtx: CanvasRenderingContext2D | null = null;

  constructor(widthPx: number, heightPx: number) {
    this.widthPx = widthPx;
    this.heightPx = heightPx;
    if (typeof document !== 'undefined') {
      const c = document.createElement('canvas');
      this.measureCtx = c.getContext('2d');
    }
    this.cmds.push('1 J 1 j'); // round line cap & join
  }

  private toPdfX(px: number): number {
    return +(px * this.ptScale).toFixed(3);
  }

  private toPdfY(py: number): number {
    return +((this.heightPx - py) * this.ptScale).toFixed(3);
  }

  save(): void {
    this.stack.push({
      fillStyle: this.fillStyle,
      strokeStyle: this.strokeStyle,
      lineWidth: this.lineWidth,
      font: this.font,
      textAlign: this.textAlign,
      textBaseline: this.textBaseline,
      tx: this.tx,
      ty: this.ty,
      rot: this.rot,
      sx: this.sx,
      sy: this.sy,
      pdfClipped: this.pdfClipped,
    });
    this.cmds.push('q');
  }

  restore(): void {
    const s = this.stack.pop();
    if (!s) return;
    this.fillStyle = s.fillStyle;
    this.strokeStyle = s.strokeStyle;
    this.lineWidth = s.lineWidth;
    this.font = s.font;
    this.textAlign = s.textAlign;
    this.textBaseline = s.textBaseline;
    this.tx = s.tx;
    this.ty = s.ty;
    this.rot = s.rot;
    this.sx = s.sx;
    this.sy = s.sy;
    this.pdfClipped = Boolean(s.pdfClipped);
    this.cmds.push('Q');
  }

  scale(x: number, y: number): void {
    this.sx *= x;
    this.sy *= y;
  }

  translate(x: number, y: number): void {
    this.tx += x * this.sx;
    this.ty += y * this.sy;
  }

  rotate(rad: number): void {
    this.rot += rad;
  }

  beginPath(): void {
    this.pathOps = [];
  }

  rect(x: number, y: number, w: number, h: number): void {
    this.pathOps.push({ type: 'R', x, y, w, h });
  }

  clip(): void {
    const r = this.pathOps.find((op) => op.type === 'R');
    if (!r) return;
    const gx = this.tx + r.x * this.sx;
    const gy = this.ty + r.y * this.sy;
    const gw = (r.w || 0) * this.sx;
    const gh = (r.h || 0) * this.sy;
    const px = this.toPdfX(gx);
    const py = this.toPdfY(gy + gh);
    const pw = +(gw * this.ptScale).toFixed(3);
    const ph = +(gh * this.ptScale).toFixed(3);
    this.cmds.push(`${px} ${py} ${pw} ${ph} re W n`);
    this.pdfClipped = true;
  }

  fillRect(x: number, y: number, w: number, h: number): void {
    const c = parseColor(this.fillStyle);
    const gx = this.tx + x * this.sx;
    const gy = this.ty + y * this.sy;
    const gw = w * this.sx;
    const gh = h * this.sy;
    const px = this.toPdfX(gx);
    const py = this.toPdfY(gy + gh);
    const pw = +(gw * this.ptScale).toFixed(3);
    const ph = +(gh * this.ptScale).toFixed(3);

    if (c.a < 0.999) {
      // 與白底預混合，確保所有 PDF 檢視器與 Illustrator 色彩完全一致
      const r = +(c.r * c.a + (1 - c.a)).toFixed(3);
      const g = +(c.g * c.a + (1 - c.a)).toFixed(3);
      const b = +(c.b * c.a + (1 - c.a)).toFixed(3);
      this.cmds.push(`${r} ${g} ${b} rg ${px} ${py} ${pw} ${ph} re f`);
    } else {
      this.cmds.push(
        `${c.r.toFixed(3)} ${c.g.toFixed(3)} ${c.b.toFixed(3)} rg ${px} ${py} ${pw} ${ph} re f`
      );
    }
  }

  strokeRect(x: number, y: number, w: number, h: number): void {
    const c = parseColor(this.strokeStyle);
    const gx = this.tx + x * this.sx;
    const gy = this.ty + y * this.sy;
    const gw = w * this.sx;
    const gh = h * this.sy;
    const px = this.toPdfX(gx);
    const py = this.toPdfY(gy + gh);
    const pw = +(gw * this.ptScale).toFixed(3);
    const ph = +(gh * this.ptScale).toFixed(3);
    const lw = +(this.lineWidth * this.sx * this.ptScale).toFixed(3);
    this.cmds.push(
      `${c.r.toFixed(3)} ${c.g.toFixed(3)} ${c.b.toFixed(3)} RG ${lw} w ${px} ${py} ${pw} ${ph} re S`
    );
  }

  moveTo(x: number, y: number): void {
    this.pathOps.push({ type: 'M', x, y });
  }

  lineTo(x: number, y: number): void {
    this.pathOps.push({ type: 'L', x, y });
  }

  stroke(): void {
    if (this.pathOps.length < 2) return;
    const c = parseColor(this.strokeStyle);
    const lw = +(this.lineWidth * this.sx * this.ptScale).toFixed(3);
    const segs: string[] = [
      `${c.r.toFixed(3)} ${c.g.toFixed(3)} ${c.b.toFixed(3)} RG ${lw} w`,
    ];
    for (const op of this.pathOps) {
      const px = this.toPdfX(this.tx + op.x * this.sx);
      const py = this.toPdfY(this.ty + op.y * this.sy);
      if (op.type === 'M') segs.push(`${px} ${py} m`);
      else if (op.type === 'L') segs.push(`${px} ${py} l`);
    }
    segs.push('S');
    this.cmds.push(segs.join(' '));
  }

  measureText(text: string): { width: number } {
    if (this.measureCtx) {
      this.measureCtx.font = this.font;
      return { width: this.measureCtx.measureText(text).width };
    }
    const { sizePx } = parseFont(this.font);
    return { width: text.length * sizePx * 0.6 };
  }

  fillText(text: string, x: number, y: number): void {
    if (!text) return;
    const c = parseColor(this.fillStyle);
    const { sizePx, bold } = parseFont(this.font);
    const ptSize = +(sizePx * this.sy * this.ptScale).toFixed(2);
    const fontRef = bold ? '/F2' : '/F1';

    const textW = this.measureText(text).width * this.sx;
    let dx = 0;
    if (this.textAlign === 'center') dx = -textW / 2;
    else if (this.textAlign === 'right') dx = -textW;

    let dy = 0;
    if (this.textBaseline === 'middle') dy = sizePx * this.sy * 0.35;
    else if (this.textBaseline === 'top' || this.textBaseline === 'hanging')
      dy = sizePx * this.sy * 0.85;

    const escaped = escapePdfText(text);
    const colorCmd = `${c.r.toFixed(3)} ${c.g.toFixed(3)} ${c.b.toFixed(3)} rg`;

    if (Math.abs(this.rot) > 1e-6) {
      // PDF 座標 Y 軸向上，Canvas 順時針旋轉在 PDF 為逆向角度
      const theta = -this.rot;
      const cosT = Math.cos(theta).toFixed(5);
      const sinT = Math.sin(theta).toFixed(5);
      const mSinT = (-Math.sin(theta)).toFixed(5);
      const originX = this.toPdfX(this.tx + x * this.sx);
      const originY = this.toPdfY(this.ty + y * this.sy);
      const offX = +(dx * this.ptScale).toFixed(3);
      const offY = +(-dy * this.ptScale).toFixed(3);
      this.cmds.push(
        `BT ${colorCmd} ${fontRef} ${ptSize} Tf ${cosT} ${sinT} ${mSinT} ${cosT} ${originX} ${originY} Tm ${offX} ${offY} Td (${escaped}) Tj ET`
      );
    } else {
      const px = this.toPdfX(this.tx + (x + dx / this.sx) * this.sx);
      const py = this.toPdfY(this.ty + (y + dy / this.sy) * this.sy);
      this.cmds.push(
        `BT ${colorCmd} ${fontRef} ${ptSize} Tf 1 0 0 1 ${px} ${py} Tm (${escaped}) Tj ET`
      );
    }
  }

  toPdfBytes(): Uint8Array {
    const ptW = +(this.widthPx * this.ptScale).toFixed(2);
    const ptH = +(this.heightPx * this.ptScale).toFixed(2);
    const streamStr = this.cmds.join('\n') + '\n';

    const enc = new TextEncoder();
    const streamBytes = enc.encode(streamStr);

    const header = enc.encode('%PDF-1.4\n');
    const obj1 = enc.encode('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
    const obj2 = enc.encode('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');
    const obj3 = enc.encode(
      `3 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /MediaBox [0 0 ${ptW} ${ptH}] /Contents 6 0 R >>\nendobj\n`
    );
    const obj4 = enc.encode(
      '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n'
    );
    const obj5 = enc.encode(
      '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n'
    );
    const obj6Head = enc.encode(`6 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n`);
    const obj6Tail = enc.encode('endstream\nendobj\n');

    const offsets: number[] = [0];
    let cursor = header.length;
    offsets.push(cursor);
    cursor += obj1.length;
    offsets.push(cursor);
    cursor += obj2.length;
    offsets.push(cursor);
    cursor += obj3.length;
    offsets.push(cursor);
    cursor += obj4.length;
    offsets.push(cursor);
    cursor += obj5.length;
    offsets.push(cursor);
    cursor += obj6Head.length + streamBytes.length + obj6Tail.length;

    const xrefStart = cursor;
    let xref = `xref\n0 7\n0000000000 65535 f \n`;
    for (let i = 1; i <= 6; i++) {
      xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    const trailer = `trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;
    const xrefBytes = enc.encode(xref + trailer);

    const out = new Uint8Array(xrefStart + xrefBytes.length);
    let pos = 0;
    for (const part of [header, obj1, obj2, obj3, obj4, obj5, obj6Head, streamBytes, obj6Tail, xrefBytes]) {
      out.set(part, pos);
      pos += part.length;
    }
    return out;
  }
}

export function triggerTextDownload(content: string, mimeType: string, filename: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  if (typeof document !== 'undefined' && document.body) {
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } else {
    a.click();
  }
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function triggerBinaryDownload(bytes: Uint8Array, mimeType: string, filename: string) {
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  if (typeof document !== 'undefined' && document.body) {
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } else {
    a.click();
  }
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
