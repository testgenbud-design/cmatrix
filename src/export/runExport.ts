/**
 * The export pipeline, with no worker and no DOM: given records + a format it
 * returns a blob and a filename. The worker uses it, and so does the inline
 * fallback used when workers are unavailable (a single-file build opened from
 * file://, or a browser that refuses module workers).
 */

import type { CoverageGap } from '../lib/coverage';
import { buildBundleCsv, buildWorklistCsv, type ExportMeta } from './buildCsv';
import { buildXlsx } from './buildXlsx';

export type ExportFormat = 'csv' | 'xlsx' | 'json';

export interface ExportOutcome {
  blob: Blob;
  filename: string;
  ms: number;
}

export function exportFilename(format: ExportFormat, meta: ExportMeta, mode: string): string {
  const stamp = meta.generatedAt.replace(/[:.]/g, '-').slice(0, 19);
  const scope = meta.filters.blueprint
    ? String(meta.filters.blueprint)
    : meta.filters.subject
      ? String(meta.filters.subject)
      : meta.filters.scope
        ? String(meta.filters.scope)
        : 'all';
  return `mytst-coverage-gaps_${scope}_${mode}_${stamp}.${format}`;
}

export async function runExport(
  format: ExportFormat,
  mode: 'worklist' | 'bundle',
  gaps: CoverageGap[],
  meta: ExportMeta,
): Promise<ExportOutcome> {
  const started = performance.now();
  let blob: Blob;
  if (format === 'csv') {
    const text = mode === 'bundle' ? buildBundleCsv(gaps, meta) : buildWorklistCsv(gaps, meta);
    blob = new Blob(['\uFEFF' + text], { type: 'text/csv;charset=utf-8' });
  } else if (format === 'json') {
    blob = new Blob(
      [
        JSON.stringify(
          {
            report: 'mytst-coverage-gaps',
            generated_at: meta.generatedAt,
            source: meta.source,
            filters: meta.filters,
            total_gaps: meta.totalGaps,
            exported: gaps.length,
            gaps,
          },
          null,
          2,
        ),
      ],
      { type: 'application/json' },
    );
  } else {
    blob = await buildXlsx(gaps, meta);
  }
  return { blob, filename: exportFilename(format, meta, mode), ms: Math.round(performance.now() - started) };
}
