import React, { useEffect, useRef, useState } from 'react';
import {
  PdfVectorContext,
  SvgVectorContext,
  triggerBinaryDownload,
  triggerTextDownload,
  VectorDrawContext,
} from '../utils/vectorCanvas';
import { showToast } from '../utils/toast';

interface PopoverProps {
  buttonLabel: React.ReactNode;
  title: string;
  width?: number;
  children: React.ReactNode;
}

export const ToolbarPopover: React.FC<PopoverProps> = ({
  buttonLabel,
  title,
  width = 270,
  children,
}) => {
  const [open, setOpen] = useState(false);
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const boxRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    dragging: boolean;
    startMouseX: number;
    startMouseY: number;
    startOffX: number;
    startOffY: number;
  }>({
    dragging: false,
    startMouseX: 0,
    startMouseY: 0,
    startOffX: 0,
    startOffY: 0,
  });

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (dragStateRef.current.dragging) return;
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onMouseMove = (e: MouseEvent) => {
      if (!dragStateRef.current.dragging) return;
      const dx = e.clientX - dragStateRef.current.startMouseX;
      const dy = e.clientY - dragStateRef.current.startMouseY;
      setOffset({
        x: dragStateRef.current.startOffX + dx,
        y: dragStateRef.current.startOffY + dy,
      });
    };
    const onMouseUp = () => {
      if (dragStateRef.current.dragging) {
        dragStateRef.current.dragging = false;
      }
    };

    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [open]);

  const handleToggle = () => {
    setOpen((prev) => {
      if (!prev) setOffset({ x: 0, y: 0 });
      return !prev;
    });
  };

  const handleHeaderMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    dragStateRef.current = {
      dragging: true,
      startMouseX: e.clientX,
      startMouseY: e.clientY,
      startOffX: offset.x,
      startOffY: offset.y,
    };
  };

  return (
    <div ref={boxRef} style={{ position: 'relative', display: 'inline-block' }}>
      <button
        type="button"
        className="btn-secondary"
        title={title}
        onClick={handleToggle}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '4px 10px' }}
      >
        {buttonLabel}
      </button>
      {open && (
        <div
          ref={panelRef}
          style={{
            position: 'absolute',
            top: `calc(100% + 4px + ${offset.y}px)`,
            left: `${offset.x}px`,
            zIndex: 1200,
            width,
            background: '#FFFFFF',
            border: '1px solid #CBD5E1',
            borderRadius: 6,
            boxShadow: '0 10px 28px rgba(15, 23, 42, 0.18)',
            padding: 12,
            textAlign: 'left',
          }}
        >
          <div
            onMouseDown={handleHeaderMouseDown}
            title="Drag to move"
            style={{
              fontWeight: 700,
              fontSize: 13,
              color: '#1E293B',
              borderBottom: '1px solid #E2E8F0',
              paddingBottom: 6,
              marginBottom: 10,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              cursor: 'move',
              userSelect: 'none',
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span style={{ color: '#94A3B8', fontSize: 12 }}>⠿</span>
              <span>{title}</span>
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              style={{
                border: 'none',
                background: 'transparent',
                cursor: 'pointer',
                color: '#64748B',
                fontSize: 14,
              }}
            >
              ✕
            </button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12 }}>
            {children}
          </div>
        </div>
      )}
    </div>
  );
};

export interface ExportConfig {
  format: 'png' | 'pdf' | 'svg';
  sameSize: boolean;
  widthCm: number;
  heightCm: number;
  dpi: number;
}

export function exportFigureWithRenderer(
  cfg: ExportConfig,
  baseFilename: string,
  computeDimensions: () => { width: number; height: number },
  renderWithCtx: (ctx: VectorDrawContext, scaleFactor: number) => void
) {
  try {
    const { width, height } = computeDimensions();

    if (cfg.format === 'png') {
      const scaleFactor = cfg.dpi / 96;
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(width * scaleFactor);
      canvas.height = Math.round(height * scaleFactor);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        showToast('Figure export failed: unable to initialize 2D canvas.', 'error', 6000);
        return;
      }
      renderWithCtx(ctx as unknown as VectorDrawContext, scaleFactor);

      const link = document.createElement('a');
      link.download = `${baseFilename}.png`;
      link.href = canvas.toDataURL('image/png');
      if (typeof document !== 'undefined' && document.body) {
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      } else {
        link.click();
      }
      return;
    }

    if (cfg.format === 'svg') {
      const svgCtx = new SvgVectorContext(width, height);
      renderWithCtx(svgCtx, 1);
      triggerTextDownload(
        svgCtx.toSvgString(),
        'image/svg+xml;charset=utf-8',
        `${baseFilename}.svg`
      );
      return;
    }

    const pdfCtx = new PdfVectorContext(width, height);
    renderWithCtx(pdfCtx, 1);
    triggerBinaryDownload(pdfCtx.toPdfBytes(), 'application/pdf', `${baseFilename}.pdf`);
  } catch (err: any) {
    console.error('[exportFigureWithRenderer]', err);
    showToast(`Figure export failed: ${err?.message || err}`, 'error', 6000);
  }
}

interface ExportPopoverProps {
  defaultHeightCm: number;
  heightLabel?: string;
  allowWidth?: boolean;
  previewActive: boolean;
  onApplyPreview: (cfg: ExportConfig) => void;
  onResetPreview: () => void;
  onDownload: (cfg: ExportConfig) => void;
}

export const ExportPopover: React.FC<ExportPopoverProps> = ({
  defaultHeightCm,
  heightLabel = 'Height per sample (cm)',
  allowWidth = true,
  previewActive,
  onApplyPreview,
  onResetPreview,
  onDownload,
}) => {
  const [format, setFormat] = useState<'png' | 'pdf' | 'svg'>('png');
  const [sameSize, setSameSize] = useState(true);
  const [widthCm, setWidthCm] = useState(24);
  const [heightCm, setHeightCm] = useState(defaultHeightCm);
  const [dpi, setDpi] = useState(300);

  const currentCfg: ExportConfig = { format, sameSize, widthCm, heightCm, dpi };

  return (
    <ToolbarPopover
      buttonLabel={
        <>
          <span>⬇</span>
          <span>Export</span>
        </>
      }
      title="Export figure"
      width={260}
    >
      <label style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
        <span style={{ fontWeight: 600 }}>Format</span>
        <select
          value={format}
          onChange={(e) => setFormat(e.target.value as 'png' | 'pdf' | 'svg')}
          style={{ padding: '4px 6px' }}
        >
          <option value="png">png</option>
          <option value="pdf">pdf (vector)</option>
          <option value="svg">svg (vector)</option>
        </select>
      </label>

      <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
        <input
          type="checkbox"
          checked={sameSize}
          onChange={(e) => {
            setSameSize(e.target.checked);
            if (e.target.checked && previewActive) onResetPreview();
          }}
        />
        <span>Same size as on screen</span>
      </label>

      {!sameSize && (
        <div
          style={{
            background: '#F8FAFC',
            padding: 8,
            borderRadius: 4,
            border: '1px solid #E2E8F0',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          {allowWidth ? (
            <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <span>Width (cm)</span>
              <input
                type="number"
                min={5}
                max={400}
                step={0.5}
                value={widthCm}
                onChange={(e) => setWidthCm(Number(e.target.value) || 24)}
              />
            </label>
          ) : (
            <div style={{ color: '#64748B', fontSize: 11 }}>
              Width is automatic (no empty margin).
            </div>
          )}
          <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span>{heightLabel}</span>
            <input
              type="number"
              min={0.3}
              max={20}
              step={0.1}
              value={heightCm}
              onChange={(e) => setHeightCm(Number(e.target.value) || defaultHeightCm)}
            />
          </label>
          <div style={{ display: 'flex', gap: 6, marginTop: 2 }}>
            <button
              type="button"
              className="btn-secondary"
              style={{ flex: 1, fontSize: 11, padding: '3px 6px' }}
              onClick={() => onApplyPreview(currentCfg)}
            >
              Apply to screen
            </button>
            <button
              type="button"
              className="btn-secondary"
              style={{ fontSize: 11, padding: '3px 6px' }}
              onClick={onResetPreview}
            >
              Reset
            </button>
          </div>
        </div>
      )}

      {format === 'png' ? (
        <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={{ fontWeight: 600 }}>PNG resolution (dpi)</span>
          <input
            type="number"
            min={72}
            max={1200}
            step={10}
            value={dpi}
            onChange={(e) => setDpi(Number(e.target.value) || 300)}
          />
        </label>
      ) : (
        <div style={{ color: '#64748B', fontSize: 11 }}>
          Vector output: resolution-independent &amp; editable in Illustrator / Inkscape.
        </div>
      )}

      <button
        type="button"
        className="btn-primary"
        style={{ marginTop: 4, width: '100%' }}
        onClick={() => onDownload(currentCfg)}
      >
        Export figure
      </button>
    </ToolbarPopover>
  );
};
