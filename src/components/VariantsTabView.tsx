import React from 'react';
import { useAnalysisStore } from '../store/analysisStore';
import { useDisplayStore } from '../store/displayStore';
import { VAR_COL } from '../types/sanger';
import { generateVcfContent } from '../utils/localDbAndVcf';

function csvEscape(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function triggerDownload(content: string, filename: string, mime = 'text/csv;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export const VariantsTabView: React.FC = () => {
  const alignment = useAnalysisStore((s) => s.alignment);
  const samples = useAnalysisStore((s) => s.samples);
  const variantResult = useAnalysisStore((s) => s.variantResult);
  const setViewport = useDisplayStore((s) => s.setViewport);
  const setActiveTab = useDisplayStore((s) => s.setActiveTab);

  if (!alignment || !variantResult) {
    return <div className="info-box">Load sequencing files to inspect detected variants.</div>;
  }

  const activeSamples = samples.filter((s) => s.use && alignment.reads[s.id]?.ok);
  const sites = variantResult.sites;
  const prefix = (alignment.chrom || 'SangerBrowser').replace(/[^a-zA-Z0-9._-]+/g, '_');

  const handleExportVariantsCsv = () => {
    const headers = [
      ...(alignment.chrom ? ['chrom'] : []),
      'pos',
      'ref',
      'alt',
      'type',
      'reads',
      'differ',
      'multi_allelic',
      'max_allele_ratio_pct',
      'calls',
    ];
    const rows = sites.map((site) => [
      ...(alignment.chrom ? [alignment.chrom] : []),
      site.pos,
      site.ref,
      site.alt,
      site.type,
      site.readsCount,
      site.differCount,
      site.multiCount,
      Number.isFinite(site.maxRatio) ? site.maxRatio.toFixed(1) : '',
      site.callsSummary,
    ]);
    const csv = [headers, ...rows].map((r) => r.map(csvEscape).join(',')).join('\n') + '\n';
    triggerDownload(csv, `${prefix}_variants.csv`);
  };

  const handleExportBaseCallsCsv = () => {
    const coords = Array.from({ length: variantResult.L }, (_, i) => variantResult.cmin + i);
    const headers = ['Sample', ...coords];
    const rows = activeSamples.map((s) => {
      const calls = variantResult.baseMatrix[s.id] || [];
      return [s.name, ...coords.map((_, i) => calls[i] ?? '')];
    });
    const csv = [headers, ...rows].map((r) => r.map(csvEscape).join(',')).join('\n') + '\n';
    triggerDownload(csv, `${prefix}_basecalls.csv`);
  };

  const handleExportVcf = () => {
    const vcfText = generateVcfContent({
      variantResult,
      samples,
      reads: alignment.reads,
      chromName: alignment.chrom || (alignment.hasRef ? 'Reference' : 'Consensus'),
      hasRef: Boolean(alignment.hasRef),
      refLength: alignment.refSeq?.length,
    });
    triggerDownload(vcfText, `${prefix}_variants.vcf`, 'text/plain;charset=utf-8');
  };

  return (
    <div style={{ paddingTop: 6 }}>
      <div className="small-note" style={{ marginBottom: 8 }}>
        {sites.length} variant site(s). Click any row to jump to that coordinate in Chromatogram.
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
        <button type="button" className="btn-secondary" onClick={handleExportVariantsCsv}>
          Export Variants CSV
        </button>
        <button type="button" className="btn-secondary" onClick={handleExportBaseCallsCsv}>
          Export Base calls CSV
        </button>
        <button
          type="button"
          className="btn-primary"
          onClick={handleExportVcf}
          title="Export detected variants in standard VCF v4.2 format"
        >
          Export VCF
        </button>
      </div>

      {sites.length === 0 ? (
        <div className="info-box">No variant sites detected under current thresholds.</div>
      ) : (
        <div style={{ overflowX: 'auto', border: '1px solid #CBD5E1', borderRadius: 6 }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>{alignment.chrom ? `Position (${alignment.chrom})` : 'Position'}</th>
                <th>Ref</th>
                <th>Alt</th>
                <th>Type</th>
                <th>Reads</th>
                <th>Differ</th>
                <th>Multi-allelic</th>
                <th>Max allele ratio %</th>
                <th style={{ textAlign: 'left' }}>Calls</th>
              </tr>
            </thead>
            <tbody>
              {sites.map((site) => (
                <tr
                  key={site.pos}
                  onClick={() => {
                    setViewport(site.pos);
                    setActiveTab('chromatogram');
                  }}
                  style={{ cursor: 'pointer' }}
                  title={`Click to inspect position ${site.pos} in Chromatogram`}
                >
                  <td style={{ fontWeight: 600 }}>{site.pos}</td>
                  <td style={{ fontFamily: 'monospace', fontWeight: 700 }}>{site.ref}</td>
                  <td style={{ fontFamily: 'monospace', fontWeight: 700 }}>{site.alt}</td>
                  <td>
                    <span
                      className="chip"
                      style={{ backgroundColor: VAR_COL[site.type] || '#E2E8F0' }}
                    >
                      {site.type}
                    </span>
                  </td>
                  <td>{site.readsCount}</td>
                  <td>{site.differCount}</td>
                  <td>{site.multiCount}</td>
                  <td>{Number.isFinite(site.maxRatio) ? `${site.maxRatio.toFixed(1)}%` : '—'}</td>
                  <td style={{ textAlign: 'left', fontFamily: 'monospace' }}>{site.callsSummary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
