/**
 * Central API layer.
 *
 * Verified facts about the live endpoint (2026-11-01):
 *  - It answers **GET only**. POST returns 404 with
 *    {"code":404,"message":"This webhook is not registered for POST requests..."}.
 *  - The query string carries the view: `?view=summary`.
 *  - `board` and `class` query params are honoured (echoed back in `filters`);
 *    `subject_code` is NOT (tested: passed through but ignored), so subject
 *    scoping is done client-side after fetch.
 *  - Unknown views return HTTP 200 with `data.error[0].message` listing the
 *    valid view names — never trust status alone.
 *  - CORS: investigated 2026-11-01 — the webhook sends **no**
 *    `Access-Control-Allow-Origin` header on the real `GET` response, so a
 *    browser blocks every cross-origin call (verified in Chromium from both an
 *    http:// and a file:// origin). n8n's own `OPTIONS`/`GET` handlers emit
 *    `Access-Control-Allow-Methods`/`-Headers` only. The "CORS verified" line in
 *    the old docs was wrong. Same-origin proxy or a CORS header is required.
 *
 * This module owns: URL building, timeout, abort, retry, response-shape
 * unwrapping, error taxonomy and a small in-memory + session cache.
 */

import type { ApiEnvelope, View } from '../types';
import { parseMaybeJson, unwrapEnvelope } from './normalize';

export const VIEWS = [
  'summary',
  'classes',
  'bankstats',
  'subtopics',
  'slotbank',
  'inventory',
  'readiness',
  'capacity',
  'actions',
  'cognitive',
  'grid',
  'weakest',
  'blueprints',
  'blueprint',
  // Phase 1: inspection views. Absent on an unpatched backend — they degrade, never throw.
  'status_breakdown',
  'chapters',
  'data_quality',
  'duplicates',
  // Phase 2: individual question retrieval. Requires the re-imported workflow.
  'questions',
  'question',
  'question_count',
  'coverage_now',
] as const;

export type ApiErrorKind = 'network' | 'timeout' | 'http' | 'invalid-json' | 'api' | 'unknown';

export class ApiError extends Error {
  kind: ApiErrorKind;
  status?: number;
  detail?: string;
  constructor(kind: ApiErrorKind, message: string, opts: { status?: number; detail?: string } = {}) {
    super(message);
    this.name = 'ApiError';
    this.kind = kind;
    this.status = opts.status;
    this.detail = opts.detail;
  }
}

const DEFAULT_ENDPOINT = 'https://n8n.mytst.cloud/webhook/mytst-coverage';

/** Marker returned by resolveEndpoint when the same-origin proxy is in use. */
export const SAME_ORIGIN = 'same-origin:/api/coverage';

/**
 * Decode a same-origin API response without relying on proxy content-encoding behavior.
 * Vercel functions can return gzip bytes with x-mytst-encoding; ordinary servers may use
 * Content-Encoding instead (which fetch has already decoded). Gzip magic bytes cover both.
 */
export async function decodeResponseText(res: Response): Promise<string> {
  const bytes = new Uint8Array(await res.arrayBuffer());
  const customEncoding = res.headers.get('x-mytst-encoding');
  const looksGzip = bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (customEncoding !== 'gzip' && !looksGzip) return new TextDecoder().decode(bytes);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}

let resolvedEndpoint: string | null = null;

/**
 * The configured endpoint may be unreachable from the browser (the n8n webhook
 * sends no CORS header). If this origin serves a `/api/coverage` proxy, use it:
 * same origin, no CORS, no snapshot fallback needed.
 */
export async function resolveEndpoint(force = false): Promise<string> {
  if (resolvedEndpoint && !force) return resolvedEndpoint;
  const direct = getEndpoint();
  // file:// has no origin to proxy through — probing would only log a failure.
  if (typeof window !== 'undefined' && window.location.protocol === 'file:') {
    resolvedEndpoint = direct;
    return direct;
  }
  try {
    const res = await fetch('/api/coverage?view=summary', { method: 'GET', headers: { Accept: 'application/json' } });
    if (res.ok) {
      const body = await decodeResponseText(res).then((text) => JSON.parse(text)).catch(() => null);
      if (body && typeof body === 'object') {
        resolvedEndpoint = SAME_ORIGIN;
        return SAME_ORIGIN;
      }
    }
  } catch {
    /* no proxy on this origin */
  }
  resolvedEndpoint = direct;
  return direct;
}

function effectiveEndpoint(): string {
  if (resolvedEndpoint === SAME_ORIGIN) return `${window.location.origin}/api/coverage`;
  return resolvedEndpoint ?? getEndpoint();
}

export function getEndpoint(): string {
  try {
    const saved = localStorage.getItem('mytst.endpoint');
    if (saved && /^https?:\/\//.test(saved)) return saved;
  } catch {
    /* ignore */
  }
  const env = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_COVERAGE_ENDPOINT;
  return env || DEFAULT_ENDPOINT;
}

export function setEndpoint(url: string | null) {
  resolvedEndpoint = null;
  transportVerdict = null;
  try {
    if (!url) localStorage.removeItem('mytst.endpoint');
    else localStorage.setItem('mytst.endpoint', url);
  } catch {
    /* ignore */
  }
}

/**
 * Distinguish "server is down" from "server answered but the browser refused the
 * response because it carries no CORS header". A `no-cors` request resolves with
 * an opaque response whenever the server answers at all, which is exactly the
 * signal we need — we never read its body.
 */
export type TransportVerdict = {
  url: string;
  reachable: boolean;
  corsBlocked: boolean;
  message: string;
  at: string;
};

let transportVerdict: TransportVerdict | null = null;

export function getTransportVerdict(): TransportVerdict | null {
  return transportVerdict;
}

export async function diagnoseTransport(): Promise<TransportVerdict> {
  const url = buildUrl({ view: 'summary' });
  const at = new Date().toISOString();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    await fetch(url, { method: 'GET', mode: 'no-cors', cache: 'no-store', signal: controller.signal });
    clearTimeout(timer);
    transportVerdict = {
      url,
      reachable: true,
      corsBlocked: true,
      message:
        'The webhook answered, but the browser dropped the response: it carries no Access-Control-Allow-Origin header.',
      at,
    };
  } catch {
    transportVerdict = {
      url,
      reachable: false,
      corsBlocked: false,
      message: 'The webhook could not be reached at all (DNS, network, firewall, or the workflow is inactive).',
      at,
    };
  }
  return transportVerdict;
}

export interface FetchOptions {
  view: View;
  board?: string | null;
  klass?: string | null;
  /** Extra passthrough params (e.g. filters the backend may learn to honour). */
  params?: Record<string, string | number | null | undefined>;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Skip cache (used by the refresh action). */
  noCache?: boolean;
  retries?: number;
}


/**
 * Views whose backend handler crashes when a `class` filter is supplied.
 *
 * Verified against the live workflow: `view=questions` returns HTTP 500 for ANY subject when
 * `class` is present, and 200 the moment it is removed —
 *   ?view=questions&board=CBSE&class=10&subject=10-SST&chapter=10-ECO-01  -> 500
 *   ?view=questions&board=CBSE&subject=10-SST&chapter=10-ECO-01           -> 200
 * The class is redundant anyway whenever a chapter or subject is supplied, so it is dropped rather
 * than failing the request. This is a workaround for a live backend defect, recorded here rather
 * than silently in a caller.
 */
const VIEWS_THAT_REJECT_CLASS = new Set(['questions']);

function shouldSendClass(view: string): boolean {
  return !VIEWS_THAT_REJECT_CLASS.has(view);
}

/** Raw cache: view+params+board+class -> { at, envelope } */
const cache = new Map<string, { at: number; envelope: ApiEnvelope }>();
const CACHE_TTL = 5 * 60 * 1000;

export function cacheKey(o: FetchOptions): string {
  const p = new URLSearchParams({ view: o.view });
  if (o.board) p.set('board', String(o.board));
  if (o.klass && shouldSendClass(o.view)) p.set('class', String(o.klass));
  for (const [k, v] of Object.entries(o.params || {})) if (v != null && v !== '') p.set(k, String(v));
  return p.toString();
}

export function clearApiCache() {
  cache.clear();
}

export function getCached(o: FetchOptions): ApiEnvelope | undefined {
  return cache.get(cacheKey(o))?.envelope;
}

/** Build the request URL for a view (exported for the endpoint self-test UI). */
export function buildUrl(o: FetchOptions, endpoint = effectiveEndpoint()): string {
  const url = new URL(endpoint);
  url.searchParams.set('view', o.view);
  if (o.board) url.searchParams.set('board', String(o.board));
  if (o.klass && shouldSendClass(o.view)) url.searchParams.set('class', String(o.klass));
  for (const [k, v] of Object.entries(o.params || {})) {
    if (v != null && v !== '') url.searchParams.set(k, String(v));
  }
  return url.toString();
}

async function once(o: FetchOptions, endpoint?: string): Promise<ApiEnvelope> {
  const controller = new AbortController();
  const timeout = o.timeoutMs ?? 45_000;
  const timer = setTimeout(() => controller.abort(new DOMException('timeout', 'TimeoutError')), timeout);
  const onExternalAbort = () => controller.abort();
  o.signal?.addEventListener('abort', onExternalAbort);
  const requestEndpoint = endpoint ?? effectiveEndpoint();
  const url = buildUrl(o, requestEndpoint);
  const sameOrigin = typeof window !== 'undefined' && new URL(url).origin === window.location.origin;
  const headers: Record<string, string> = { Accept: 'application/json' };
  // A custom header is safe only for the same-origin proxy. Adding it to a direct cross-origin
  // request would trigger a CORS preflight against a webhook that does not implement it.
  if (o.noCache && sameOrigin) headers['x-no-cache'] = '1';
  try {
    const res = await fetch(url, {
      method: 'GET',
      credentials: 'omit',
      headers,
      signal: controller.signal,
      cache: 'no-store',
    });
    const text = await decodeResponseText(res);
    if (!res.ok) {
      const kind: ApiErrorKind = res.status >= 500 ? 'http' : 'http';
      throw new ApiError(kind, `Backend returned HTTP ${res.status}`, {
        status: res.status,
        detail: text.slice(0, 400),
      });
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new ApiError('invalid-json', 'Backend returned a response that is not valid JSON', {
        detail: text.slice(0, 400),
      });
    }
    const envelope = unwrapEnvelope(json);
    // n8n reports unknown views / SQL failures as HTTP 200 with an error payload.
    const apiError = extractApiError(envelope);
    if (apiError) throw new ApiError('api', apiError, { detail: apiError });
    return envelope;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err instanceof DOMException && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      if (o.signal?.aborted) throw new ApiError('timeout', 'Request cancelled');
      throw new ApiError('timeout', `The backend did not respond within ${Math.round(timeout / 1000)}s`);
    }
    const msg = err instanceof Error ? err.message : String(err);
    if (/Failed to fetch|NetworkError|load failed/i.test(msg)) {
      throw new ApiError('network', 'Cannot reach the coverage backend (network or CORS failure)', { detail: msg });
    }
    throw new ApiError('unknown', msg);
  } finally {
    clearTimeout(timer);
    o.signal?.removeEventListener('abort', onExternalAbort);
  }
}

/**
 * A cross-origin call that no CORS rule allows fails the same way a dead host
 * does, but retrying it 24 times only makes the user wait. Once one view has
 * been diagnosed as CORS-blocked, later views fail immediately with the same
 * verdict — the banner already explains the fix.
 */
const CORS_HINT = 'Cross-origin response blocked: n8n sent no Access-Control-Allow-Origin (see the notice above)';

function extractApiError(envelope: ApiEnvelope): string | null {
  if (envelope.message) return String(envelope.message);
  const data = envelope.data || {};
  const errs = (data as Record<string, unknown>).error;
  if (Array.isArray(errs) && errs.length) {
    const first = errs[0] as Record<string, unknown>;
    return String(first?.message ?? JSON.stringify(first));
  }
  return null;
}

/** Fetch a view with timeout, one retry on transient failure, and a short cache. */
export async function fetchView(o: FetchOptions): Promise<ApiEnvelope> {
  const key = cacheKey(o);
  if (!o.noCache) {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL) return hit.envelope;
  }
  // A known CORS wall: do not spend another round-trip finding it again.
  if (transportVerdict?.corsBlocked && transportVerdict.reachable && resolvedEndpoint !== SAME_ORIGIN) {
    throw new ApiError('network', CORS_HINT, { detail: transportVerdict.url });
  }
  const retries = o.retries ?? 1;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const envelope = await once(o);
      cache.set(key, { at: Date.now(), envelope });
      return envelope;
    } catch (err) {
      lastErr = err;
      // A CORS rejection is deterministic: a retry cannot change the headers.
      const cors = err instanceof ApiError && err.kind === 'network' && /cors|cross-origin/i.test(err.message);
      const retriable =
        err instanceof ApiError && !cors && (err.kind === 'timeout' || err.kind === 'network' || (err.kind === 'http' && (err.status ?? 0) >= 500));
      if (!retriable || o.signal?.aborted || attempt === retries) break;
      await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
    }
  }
  throw lastErr;
}

/** Convenience: fetch a view and return the primary array of rows. */
export async function fetchRows<T>(o: FetchOptions & { key?: string }): Promise<T[]> {
  const env = await fetchView(o);
  const data = env.data || {};
  const key = o.key ?? o.view;
  const candidate = (data[key] as unknown) ?? parseMaybeJson(data[key]) ?? (data[o.view] as unknown);
  if (Array.isArray(candidate)) return candidate as T[];
  // Some views return a single object under the key.
  if (candidate && typeof candidate === 'object') return [candidate] as T[];
  return [];
}

/** Endpoint self-test used by Settings + the offline error state. */
export async function probeEndpoint(endpoint = getEndpoint()): Promise<{
  ok: boolean;
  status?: number;
  latencyMs: number;
  message: string;
}> {
  const started = performance.now();
  try {
    const env = await once({ view: 'summary', timeoutMs: 20_000, retries: 0, params: {} }, endpoint);
    const rows = (env.data?.summary as unknown[] | undefined)?.length ?? 0;
    return { ok: true, status: 200, latencyMs: Math.round(performance.now() - started), message: `Reachable — summary rows: ${rows}` };
  } catch (err) {
    const e = err as ApiError;
    return {
      ok: false,
      status: e.status,
      latencyMs: Math.round(performance.now() - started),
      message: e.message || String(err),
    };
  }
}
