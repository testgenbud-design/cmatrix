/**
 * Production server: serves dist/ and proxies /api/coverage to the n8n webhook.
 *
 * This is the recommended deployment because the n8n webhook sends no
 * Access-Control-Allow-Origin header, so a browser refuses to read its response
 * from any other origin. Serving the app and proxying the webhook from the same
 * origin removes the problem completely — no third party, no credentials, no
 * changes to the workflow.
 *
 *   node scripts/serve.mjs [port]           # default 5173
 *   COVERAGE_ENDPOINT=http://… node …       # point at another workflow URL
 *
 * Optional shared cache (recommended — the big views are built on every request):
 *   REDIS_URL=redis://127.0.0.1:6379 node scripts/serve.mjs 5173
 *   CACHE_TTL=600                           # seconds, default 600
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { request as httpsRequest } from 'node:https';
import { request as httpRequest } from 'node:http';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { refreshLiveSufficiency } from './refresh-live-sufficiency.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.argv[2] || process.env.PORT || 5173);
const ROOT = join(HERE, '..', 'dist');
const UPSTREAM = new URL(process.env.COVERAGE_ENDPOINT || 'https://n8n.mytst.cloud/webhook/mytst-coverage');
const TTL = Number(process.env.CACHE_TTL || 600) * 1000;
// One-way shift: while the live webhook is serving, the app can also refresh the
// bundled fallback capture, so the offline build is never older than the data.
const SNAPSHOT_ENABLED = process.env.SNAPSHOT_REFRESH !== 'off';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

/* ------------------------------------------------------------------ cache --
 * In-process Map always; Redis when REDIS_URL is set, so several instances
 * share one upstream call instead of each rebuilding the payload.
 * ------------------------------------------------------------------------- */
const mem = new Map();

let redis = null;
if (process.env.REDIS_URL) {
  try {
    const { createClient } = await import('redis');
    redis = createClient({ url: process.env.REDIS_URL });
    redis.on('error', (e) => console.error('[cache] redis:', e.message));
    await redis.connect();
    console.log(`[cache] redis connected ${process.env.REDIS_URL}`);
  } catch (err) {
    console.error('[cache] redis unavailable, using memory only:', err.message);
    redis = null;
  }
}

async function cacheGet(key) {
  if (redis) {
    try {
      const hit = await redis.get(key);
      if (hit) return JSON.parse(hit);
    } catch {
      /* fall through to memory */
    }
  }
  const hit = mem.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.value;
  return null;
}

async function cacheSet(key, value, ttlMs) {
  mem.set(key, { at: Date.now(), value });
  if (redis) {
    try {
      await redis.set(key, JSON.stringify(value), { PX: ttlMs });
    } catch {
      /* non-fatal */
    }
  }
  // keep the in-process map from growing without bound
  if (mem.size > 64) mem.delete(mem.keys().next().value);
}

/* ------------------------------------------------------------------ live sufficiency --
 * The browser's Gaps in Database and Inventory gaps screens need the same full question-level
 * substrate as the offline report. Build it from fresh workflow responses on demand, rather than
 * treating a checked-in snapshot as live. A short cache avoids rebuilding for every screen mount;
 * an explicit refresh bypasses it and coalesces concurrent builds.
 * ------------------------------------------------------------------------- */
// A full bank rebuild takes minutes. Reuse a completed live substrate for a useful interval;
// explicit Refresh still passes force=true and bypasses this cache.
const LIVE_SUFFICIENCY_TTL = Number(process.env.LIVE_SUFFICIENCY_TTL || 900) * 1000;
let liveSufficiency = null;
let liveSufficiencyPromise = null;
let liveSufficiencyPromiseForce = false;

async function buildLiveSufficiency() {
  const value = await refreshLiveSufficiency({
    endpoint: UPSTREAM.toString(),
    onProgress: (message) => console.log(`[sufficiency] ${message}`),
  });
  const payload = { ...value, generated_at: new Date().toISOString() };
  liveSufficiency = { at: Date.now(), value: payload };
  return payload;
}

function startLiveSufficiency(previous, force) {
  // Builds are serialized. A forced request queued behind an older build gets a new build after
  // that older request settles; it never merely joins the older response.
  const run = (previous ? previous.catch(() => undefined) : Promise.resolve()).then(buildLiveSufficiency);
  const tracked = run.finally(() => {
    if (liveSufficiencyPromise === tracked) {
      liveSufficiencyPromise = null;
      liveSufficiencyPromiseForce = false;
    }
  });
  liveSufficiencyPromise = tracked;
  liveSufficiencyPromiseForce = force;
  return tracked;
}

async function getLiveSufficiency(force = false) {
  if (!force && liveSufficiency && Date.now() - liveSufficiency.at < LIVE_SUFFICIENCY_TTL) {
    return liveSufficiency.value;
  }
  if (liveSufficiencyPromise) {
    if (!force || liveSufficiencyPromiseForce) return liveSufficiencyPromise;
    return startLiveSufficiency(liveSufficiencyPromise, true);
  }
  return startLiveSufficiency(null, force);
}

async function liveSufficiencyHandler(req, res) {
  const started = Date.now();
  const force = req.headers['x-no-cache'] === '1'
    || String(req.headers['cache-control'] || '').includes('no-cache')
    || new URL(req.url || '/', 'http://local').searchParams.get('refresh') === '1';
  try {
    const payload = await getLiveSufficiency(force);
    const raw = Buffer.from(JSON.stringify(payload));
    const gzip = String(req.headers['accept-encoding'] || '').includes('gzip');
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      ...(gzip ? { 'content-encoding': 'gzip' } : {}),
      'cache-control': 'no-store',
      'x-sufficiency-source': 'live-workflow',
      'x-sufficiency-build-ms': String(Date.now() - started),
    });
    res.end(gzip ? gzipSync(raw) : raw);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[sufficiency] FAIL ${message}`);
    res.writeHead(502, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ error: { code: 'live_sufficiency_unavailable', message } }));
  }
}

/**
 * Offline capture upkeep. The single-file build embeds a capture of the views;
 * refreshing it from the server costs nothing because the payload is already in
 * the cache, and it is the only way a double-clickable file can carry fresh
 * numbers. Runs in the background; never blocks a request.
 */
const SNAPSHOT_VIEWS = ['summary', 'classes', 'bankstats', 'subtopics', 'inventory', 'readiness', 'capacity', 'actions', 'grid', 'cognitive', 'slotbank', 'blueprint', 'status_breakdown', 'chapters', 'data_quality', 'duplicates'];
let snapshotBusy = false;

async function refreshSnapshot() {
  if (!SNAPSHOT_ENABLED || snapshotBusy) return;
  snapshotBusy = true;
  const started = Date.now();
  const views = {};
  let ok = 0;
  for (const view of SNAPSHOT_VIEWS) {
    const key = `cov:${createHash('sha1').update(`/api/coverage?view=${view}`).digest('hex')}`;
    let hit = await cacheGet(key);
    if (!hit) {
      try {
        const upstream = await upstreamGet(`/api/coverage?view=${view}`);
        if (upstream.status !== 200) continue;
        hit = { status: 200, body: upstream.body.toString('base64') };
        await cacheSet(key, hit, TTL);
      } catch {
        continue;
      }
    }
    try {
      views[view] = JSON.parse(Buffer.from(hit.body, 'base64').toString('utf8'));
      ok++;
    } catch {
      /* skip a malformed view rather than write a broken capture */
    }
  }
  if (ok < 6) {
    snapshotBusy = false;
    console.log(`[snapshot] skipped — only ${ok}/${SNAPSHOT_VIEWS.length} views available`);
    return;
  }
  const out = { generated_at: new Date().toISOString(), endpoint: UPSTREAM.toString(), views };
  try {
    const { mkdir, writeFile } = await import('node:fs/promises');
    await mkdir(join(ROOT, 'snapshot'), { recursive: true });
    await writeFile(join(ROOT, 'snapshot', 'capture.json'), JSON.stringify(out));
    console.log(`[snapshot] captured ${ok} views in ${Date.now() - started}ms → dist/snapshot/capture.json`);
  } catch (err) {
    console.log('[snapshot] could not write capture:', err.message);
  }
  snapshotBusy = false;
}

/* ------------------------------------------------------------------ proxy -- */
const inFlight = new Map();

function upstreamGet(pathAndQuery, timeoutMs = 180_000, noCache = false) {
  const mod = UPSTREAM.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const target = new URL(UPSTREAM);
    const q = pathAndQuery.indexOf('?');
    if (q >= 0) target.search = pathAndQuery.slice(q);
    const req = mod(
      target,
      {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'mytst-coverage-matrix/1.0',
          ...(noCache ? { 'Cache-Control': 'no-cache', Pragma: 'no-cache' } : {}),
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 502, headers: res.headers, body: Buffer.concat(chunks) }),
        );
      },
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`upstream timeout after ${Math.round(timeoutMs / 1000)}s`)));
    req.on('error', reject);
    req.end();
  });
}

async function proxy(req, res) {
  const started = Date.now();
  const key = `cov:${createHash('sha1').update(req.url).digest('hex')}`;
  const bypassCache = req.headers['x-no-cache'] === '1'
    || String(req.headers['cache-control'] || '').includes('no-cache');

  const cached = bypassCache ? null : await cacheGet(key);
  if (cached) {
    res.writeHead(cached.status, {
      ...cached.headers,
      'content-type': 'application/json; charset=utf-8',
      'x-cache': 'hit',
      'cache-control': 'no-store',
    });
    res.end(Buffer.from(cached.body, 'base64'));
    console.log(`[proxy] HIT  ${req.url} ${Date.now() - started}ms`);
    return;
  }

  // Collapse concurrent identical requests (the first paint asks for several), but never let an
  // explicit refresh join an older request that may already contain stale upstream data.
  const startRequest = () => {
    const request = upstreamGet(req.url, 180_000, bypassCache);
    inFlight.set(key, request);
    return request;
  };
  const pending = bypassCache ? startRequest() : (inFlight.get(key) ?? startRequest());

  try {
    const upstream = await pending;
    const type = String(upstream.headers['content-type'] || 'application/json');
    // An older request may finish after a forced refresh. Do not let it overwrite the newer cache entry.
    if (upstream.status === 200 && type.includes('json') && inFlight.get(key) === pending) {
      await cacheSet(key, { status: upstream.status, body: upstream.body.toString('base64') }, TTL);
    }
    res.writeHead(upstream.status, {
      'content-type': type,
      'x-cache': bypassCache ? 'bypass' : 'miss',
      'x-upstream-ms': String(Date.now() - started),
      'cache-control': 'no-store',
    });
    res.end(upstream.body);
    console.log(`[proxy] MISS ${req.url} ${upstream.status} ${upstream.body.length}B ${Date.now() - started}ms`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.writeHead(502, { 'content-type': 'application/json; charset=utf-8', 'x-cache': 'error' });
    res.end(JSON.stringify({ error: { code: 'upstream_unreachable', message } }));
    console.error(`[proxy] FAIL ${req.url} ${message}`);
  } finally {
    if (inFlight.get(key) === pending) inFlight.delete(key);
  }
}

/* ------------------------------------------------------------------ app --- */
async function serveStatic(req, res) {
  let pathname = decodeURIComponent((req.url || '/').split('?')[0]);
  if (pathname === '/') pathname = '/index.html';
  let file = join(ROOT, pathname.replace(/^\/+/, ''));
  if (!file.startsWith(ROOT)) {
    res.writeHead(403).end('forbidden');
    return;
  }
  try {
    const s = await stat(file);
    if (s.isDirectory()) file = join(file, 'index.html');
  } catch {
    file = join(ROOT, 'index.html'); // SPA fallback
  }
  try {
    const body = await readFile(file);
    const ext = extname(file);
    res.writeHead(200, {
      'content-type': TYPES[ext] || 'application/octet-stream',
      'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
    });
    res.end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('not found — run `npm run build` first');
  }
}

const server = createServer((req, res) => {
  if ((req.url || '').startsWith('/api/sufficiency')) return void liveSufficiencyHandler(req, res);
  if ((req.url || '').startsWith('/api/coverage')) return void proxy(req, res);
  if ((req.url || '') === '/healthz') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, upstream: UPSTREAM.toString(), cache: redis ? 'redis+memory' : 'memory' }));
  }
  return void serveStatic(req, res);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Coverage Matrix on http://localhost:${PORT}`);
  console.log(`  static  : ${ROOT}`);
  console.log(`  upstream: ${UPSTREAM} (proxied at /api/coverage)`);
  console.log(`  cache   : ${redis ? 'redis + memory' : 'memory'} · ${TTL / 1000}s`);
});

// Refresh the offline capture shortly after boot, then on the cache cycle.
setTimeout(() => void refreshSnapshot(), 4000);
setInterval(() => void refreshSnapshot(), Math.max(TTL, 60_000));
