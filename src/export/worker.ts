/// <reference lib="webworker" />
/**
 * Export worker. Generation never blocks the UI: the main thread posts the
 * exact gap records currently on screen and the format, and receives a Blob.
 * All the work lives in runExport.ts so the inline fallback behaves identically.
 */
import type { CoverageGap } from '../lib/coverage';
import { runExport, type ExportFormat } from './runExport';
import type { ExportMeta } from './buildCsv';

export type { ExportFormat } from './runExport';

export interface ExportRequest {
  id: string;
  format: ExportFormat;
  mode: 'worklist' | 'bundle';
  gaps: CoverageGap[];
  meta: ExportMeta;
}

export interface ExportResponse {
  id: string;
  ok: boolean;
  blob?: Blob;
  filename?: string;
  error?: string;
  ms: number;
}

self.onmessage = async (e: MessageEvent<ExportRequest>) => {
  const req = e.data;
  try {
    const out = await runExport(req.format, req.mode, req.gaps, req.meta);
    (self as unknown as Worker).postMessage({ id: req.id, ok: true, blob: out.blob, filename: out.filename, ms: out.ms } satisfies ExportResponse);
  } catch (err) {
    (self as unknown as Worker).postMessage({
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      ms: 0,
    } satisfies ExportResponse);
  }
};
