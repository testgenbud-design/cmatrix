/**
 * Snapshot fallback.
 *
 * If the live webhook cannot be reached from the browser (restricted network,
 * or a sandboxed preview with no network), the app loads the last captured
 * response set from /snapshot/ and flags it as SNAPSHOT DATA everywhere.
 * This is a degraded mode, never a silent substitute for live data.
 */

import type { ApiEnvelope } from '../types';
import { unwrapEnvelope } from './normalize';

const SNAPSHOT_ROOT = 'snapshot';

/**
 * The single-file HTML build carries its data inside the document (a file://
 * page has no server to fetch from). Loaded lazily so the normal build never
 * pays for it.
 */
let embeddedCache: Record<string, unknown> | null = null;

async function embedded(): Promise<{ manifest: SnapshotManifest; views: Record<string, unknown> } | null> {
  if (embeddedCache) return embeddedCache as { manifest: SnapshotManifest; views: Record<string, unknown> };
  try {
    const mod = await import('../generated/embeddedSnapshot');
    const binary = atob(mod.EMBEDDED_GZIP_B64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    const parsed = JSON.parse(await new Response(stream).text());
    embeddedCache = parsed;
    return parsed;
  } catch {
    return null;
  }
}

export async function hasEmbeddedSnapshot(): Promise<boolean> {
  return (await embedded()) != null;
}

export interface SnapshotManifest {
  generated_at: string;
  endpoint: string;
  views: Record<string, { bytes?: number; ms?: number; counts?: Record<string, number>; error?: string }>;
}

let manifestCache: SnapshotManifest | null = null;

export async function loadManifest(): Promise<SnapshotManifest | null> {
  if (manifestCache) return manifestCache;
  const emb = await embedded();
  if (emb?.manifest) {
    manifestCache = emb.manifest;
    return manifestCache;
  }
  try {
    const res = await fetch(`${SNAPSHOT_ROOT}/manifest.json`, { cache: 'no-store' });
    if (!res.ok) return null;
    manifestCache = (await res.json()) as SnapshotManifest;
    return manifestCache;
  } catch {
    return null;
  }
}

export async function loadSnapshotView(view: string): Promise<ApiEnvelope | null> {
  const emb = await embedded();
  if (emb?.views && view in emb.views) return unwrapEnvelope(emb.views[view]);
  // Individual question records are never captured: they are fetched per chapter at request
  // time. Asking for a file that cannot exist is a guaranteed console error under file://.
  if (view === 'questions' || view === 'question') return null;
  try {
    const res = await fetch(`${SNAPSHOT_ROOT}/${view}.json`, { cache: 'no-store' });
    if (!res.ok) return null;
    return unwrapEnvelope(await res.json());
  } catch {
    return null;
  }
}

export async function snapshotAvailable(): Promise<boolean> {
  const m = await loadManifest();
  return !!m && Object.keys(m.views ?? {}).length > 0;
}
