import { join } from 'node:path';
import { gzipResponse, jsonResponse, requestNoCache } from '../lib/vercel-api.mjs';

const TTL = Number(process.env.LIVE_SUFFICIENCY_TTL || 900) * 1000;
let cached = null;
let pending = null;
let pendingForce = false;
let refreshModule = null;

async function getRefresh() {
  if (!refreshModule) {
    // Vercel includes project files at process.cwd(); local execution uses the same layout.
    const root = process.cwd();
    process.env.MYTST_ROOT = root;
    process.env.MYTST_EXCLUSIONS = join(root, 'scripts', 'excluded-questions.json');
    refreshModule = await import('../scripts/refresh-live-sufficiency.mjs');
  }
  return refreshModule.refreshLiveSufficiency;
}

async function build() {
  const refresh = await getRefresh();
  const value = await refresh({
    endpoint: process.env.COVERAGE_ENDPOINT || 'https://n8n.mytst.cloud/webhook/mytst-coverage',
    exclusionsPath: join(process.cwd(), 'scripts', 'excluded-questions.json'),
    onProgress: (message) => console.log(`[sufficiency] ${message}`),
  });
  const payload = { ...value, generated_at: new Date().toISOString() };
  cached = { at: Date.now(), value: payload };
  return payload;
}

function getPayload(force) {
  if (!force && cached && Date.now() - cached.at < TTL) return Promise.resolve(cached.value);
  // Coalesce ordinary requests, but never let a forced refresh join an older build.
  if (pending && (!force || pendingForce)) return pending;
  const previous = pending || Promise.resolve();
  const run = previous.catch(() => undefined).then(build);
  pending = run;
  pendingForce = force;
  return run.finally(() => {
    if (pending === run) {
      pending = null;
      pendingForce = false;
    }
  });
}

async function fetchSufficiency(request) {
  if (request.method !== 'GET') {
    return jsonResponse(405, { error: { code: 'method_not_allowed', message: 'GET only' } });
  }
  const started = Date.now();
  const query = new URL(request.url);
  const force = requestNoCache(request) || query.searchParams.get('refresh') === '1';
  try {
    const payload = await getPayload(force);
    return gzipResponse(payload, {
      headers: {
        'x-sufficiency-source': 'live-workflow',
        'x-sufficiency-build-ms': String(Date.now() - started),
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[sufficiency] FAIL ${message}`);
    return jsonResponse(502, { error: { code: 'live_sufficiency_unavailable', message } });
  }
}

/** Live aggregate + blueprint evidence for the frontend's Gaps in Database screens. */
export default { fetch: fetchSufficiency };
