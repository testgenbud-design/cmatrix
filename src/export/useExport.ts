import { useCallback, useEffect, useRef, useState } from 'react';
import type { CoverageGap } from '../lib/coverage';
import type { ExportResponse } from './worker';
import type { ExportFormat } from './runExport';
import { runExport } from './runExport';
import { getEndpoint } from '../lib/api';

export interface ExportState {
  busy: boolean;
  lastFile: { name: string; bytes: number; ms: number; rows: number; at: string } | null;
  error: string | null;
  /** 'worker' = off the main thread · 'inline' = no worker available */
  mode: 'worker' | 'inline';
}

interface Job {
  resolve: (r: ExportResponse) => void;
  rows: number;
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 8000);
}

/**
 * Thin wrapper over the export pipeline.
 *
 * A module worker is used when the browser allows it; a single-file build opened
 * from file:// cannot load one, so the same code runs inline instead. Either way
 * the records are the ones the caller passed in — no second calculation.
 */
export function useExporter() {
  const workerRef = useRef<Worker | null>(null);
  const workerBroken = useRef(false);
  const jobs = useRef(new Map<string, Job>());
  const [state, setState] = useState<ExportState>({ busy: false, lastFile: null, error: null, mode: 'worker' });

  useEffect(() => {
    // file:// cannot resolve a module worker URL; also guard browsers that throw.
    if (window.location.protocol === 'file:') {
      workerBroken.current = true;
      setState((s) => ({ ...s, mode: 'inline' }));
      return;
    }
    try {
      const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<ExportResponse>) => {
        const res = e.data;
        const job = jobs.current.get(res.id);
        jobs.current.delete(res.id);
        if (!res.ok || !res.blob) {
          setState((s) => ({ ...s, busy: jobs.current.size > 0, error: res.error ?? 'Export failed' }));
          job?.resolve(res);
          return;
        }
        download(res.blob, res.filename ?? 'export');
        setState({
          busy: jobs.current.size > 0,
          error: null,
          mode: 'worker',
          lastFile: { name: res.filename ?? 'export', bytes: res.blob.size, ms: res.ms, rows: job?.rows ?? 0, at: new Date().toISOString() },
        });
        job?.resolve(res);
      };
      w.onerror = () => {
        workerBroken.current = true;
        setState((s) => ({ ...s, mode: 'inline' }));
      };
      workerRef.current = w;
      return () => w.terminate();
    } catch {
      workerBroken.current = true;
      setState((s) => ({ ...s, mode: 'inline' }));
    }
  }, []);

  const run = useCallback(
    async (
      format: ExportFormat,
      gaps: CoverageGap[],
      meta: { filters: Record<string, string | number | null | undefined>; totalGaps: number; mode?: 'worklist' | 'bundle' },
    ): Promise<ExportResponse> => {
      const id = `${format}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const exportMeta = {
        generatedAt: new Date().toISOString(),
        filters: meta.filters,
        source: getEndpoint(),
        totalGaps: meta.totalGaps,
        exported: gaps.length,
      };
      const mode = meta.mode ?? 'bundle';
      setState((s) => ({ ...s, busy: true, error: null }));

      if (!workerBroken.current && workerRef.current) {
        return new Promise<ExportResponse>((resolve) => {
          jobs.current.set(id, { resolve, rows: gaps.length });
          workerRef.current?.postMessage({ id, format, mode, gaps, meta: exportMeta });
        });
      }

      // Inline path (single-file / no worker). Yield once so the busy state paints.
      await new Promise((r) => setTimeout(r, 0));
      try {
        const out = await runExport(format, mode, gaps, exportMeta);
        download(out.blob, out.filename);
        setState({
          busy: false,
          error: null,
          mode: 'inline',
          lastFile: { name: out.filename, bytes: out.blob.size, ms: out.ms, rows: gaps.length, at: new Date().toISOString() },
        });
        return { id, ok: true, blob: out.blob, filename: out.filename, ms: out.ms };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setState((s) => ({ ...s, busy: false, error: message, mode: 'inline' }));
        return { id, ok: false, error: message, ms: 0 };
      }
    },
    [],
  );

  return { ...state, run };
}

export function humanBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}
