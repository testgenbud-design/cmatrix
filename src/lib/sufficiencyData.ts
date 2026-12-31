/**
 * Loading the sufficiency substrate in the browser.
 *
 * Two artefacts are needed and they are different in kind:
 *
 *  - `cellAggregate.json` (8.4 MB raw / 312 KB gzipped) — every question in the bank folded into
 *    its dimensional cell. Fetched as gzip and inflated with DecompressionStream.
 *  - `blueprintEvidence.json` (470 KB) — applicability and prompt configuration harvested from the
 *    approved blueprints. Small enough to fetch plainly.
 *
 * Under `file://` there is no server to fetch from, so both come out of the embedded snapshot
 * bundle instead. Neither path is allowed to fail silently: a missing aggregate is reported as a
 * build problem, never papered over with an empty report (an empty report would render as "no
 * gaps", which is a lie).
 */
import type { CellAggregateFile, BlueprintEvidenceFile } from './sufficiency';
import { decodeResponseText } from './api';

const ROOT = 'snapshot';

async function inflate(buffer: ArrayBuffer): Promise<string> {
  const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}

async function fetchGzipJson<T>(name: string): Promise<T | null> {
  try {
    const res = await fetch(`${ROOT}/${name}.gz`, { cache: 'no-store' });
    if (!res.ok) return null;
    return JSON.parse(await inflate(await res.arrayBuffer())) as T;
  } catch {
    return null;
  }
}

async function fetchPlainJson<T>(name: string): Promise<T | null> {
  try {
    const res = await fetch(`${ROOT}/${name}.json`, { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function embeddedView<T>(view: string): Promise<T | null> {
  try {
    const mod = await import('../generated/embeddedSnapshot');
    const binary = atob(mod.EMBEDDED_GZIP_B64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    const parsed = JSON.parse(await new Response(stream).text()) as { views?: Record<string, unknown> };
    const raw = parsed.views?.[view];
    if (!raw) return null;
    // Embedded views are stored as the envelope the webhook returned; the aggregate was written
    // directly, so accept both shapes.
    const anyRaw = raw as { data?: unknown };
    return (anyRaw?.data ?? raw) as T;
  } catch {
    return null;
  }
}

export interface SufficiencyData {
  aggregate: CellAggregateFile;
  evidence: BlueprintEvidenceFile;
  /** Where each artefact came from, so the UI can label the numbers honestly. */
  origin: { aggregate: string; evidence: string };
  /** A fallback must be visible; never present captured data as a successful live refresh. */
  warning?: string;
}

let cache: SufficiencyData | null = null;
let loadRequestId = 0;

async function fetchLiveSufficiency(force: boolean): Promise<{
  aggregate: CellAggregateFile;
  evidence: BlueprintEvidenceFile;
}> {
  const res = await fetch('/api/sufficiency', {
    cache: 'no-store',
    headers: force ? { 'x-no-cache': '1' } : undefined,
  });
  if (!res.ok) throw new Error(`live sufficiency endpoint returned HTTP ${res.status}`);
  const payload = JSON.parse(await decodeResponseText(res)) as {
    aggregate?: CellAggregateFile;
    evidence?: BlueprintEvidenceFile;
  };
  if (!payload.aggregate || !Array.isArray(payload.aggregate.cells) || !payload.evidence) {
    throw new Error('live sufficiency endpoint returned an incomplete payload');
  }
  return { aggregate: payload.aggregate, evidence: payload.evidence };
}

export async function loadSufficiencyData({ force = false }: { force?: boolean } = {}): Promise<SufficiencyData> {
  if (!force && cache) return cache;
  const requestId = ++loadRequestId;

  /*
   * Under file:// the browser refuses every fetch to a sibling path, so attempting the network path
   * first would log three CORS errors before falling back. The single-file build is required to be
   * console-error free, so the protocol decides the strategy up front instead of discovering it by
   * failing.
   */
  const isFile = typeof window !== 'undefined' && window.location.protocol === 'file:';

  let aggregate: CellAggregateFile | null = null;
  let aggregateOrigin = 'embedded in this file';
  let evidence: BlueprintEvidenceFile | null = null;
  let evidenceOrigin = 'embedded in this file';
  let warning: string | undefined;

  if (!isFile) {
    try {
      const live = await fetchLiveSufficiency(force);
      aggregate = live.aggregate;
      evidence = live.evidence;
      aggregateOrigin = 'live workflow (refreshed)';
      evidenceOrigin = 'live workflow (refreshed)';
    } catch (error) {
      warning = `Live sufficiency refresh unavailable (${error instanceof Error ? error.message : String(error)}). Showing the last captured snapshot instead.`;
      aggregate = await fetchGzipJson<CellAggregateFile>('cellAggregate');
      aggregateOrigin = 'captured snapshot (gzip)';
      if (!aggregate) {
        aggregate = await fetchPlainJson<CellAggregateFile>('cellAggregate');
        aggregateOrigin = 'captured snapshot (plain)';
      }
      evidence = await fetchPlainJson<BlueprintEvidenceFile>('blueprintEvidence');
      evidenceOrigin = evidence ? 'captured snapshot' : 'unavailable';
    }
  }

  if (!aggregate) {
    aggregate = await embeddedView<CellAggregateFile>('cellAggregate');
    aggregateOrigin = isFile ? 'embedded in this offline file' : 'captured snapshot (embedded fallback)';
    if (!isFile) warning ||= 'Live or served data was unavailable; showing the captured offline snapshot instead.';
  }
  if (!evidence) {
    evidence = await embeddedView<BlueprintEvidenceFile>('blueprintEvidence');
    evidenceOrigin = 'captured snapshot (embedded fallback)';
  }

  if (!aggregate || !Array.isArray(aggregate.cells)) {
    throw new Error(
      'The question-level coverage aggregate is missing. Run `node scripts/build-cell-aggregate.mjs` — without it no sufficiency figure can be computed, and showing zero gaps instead would be false.',
    );
  }

  const data: SufficiencyData = {
    aggregate,
    evidence: evidence ?? {
      generated_at: '',
      blueprint_count: 0,
      chapters_with_evidence: 0,
      bank_chapters: 0,
      bank_chapters_with_evidence: 0,
      chapters: {},
    },
    origin: { aggregate: aggregateOrigin, evidence: evidence ? evidenceOrigin : 'unavailable' },
    warning,
  };
  // An older request may settle after a forced reload. It can return to its own caller, but it
  // must not overwrite the newer shared cache entry.
  if (requestId === loadRequestId) cache = data;
  return data;
}

/** Test seam: drop the cache so a test can load a different fixture. */
export function clearSufficiencyCache(): void {
  cache = null;
}
