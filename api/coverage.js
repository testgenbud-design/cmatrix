import { coverageUpstreamUrl, gzipResponse, jsonResponse, requestNoCache } from '../lib/vercel-api.mjs';

/** Same-origin proxy for the n8n coverage webhook. */
async function fetchCoverage(request) {
  if (request.method !== 'GET') {
    return jsonResponse(405, { error: { code: 'method_not_allowed', message: 'GET only' } });
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 180_000);
  try {
    const noCache = requestNoCache(request);
    const upstream = await fetch(coverageUpstreamUrl(request), {
      method: 'GET',
      headers: {
        accept: 'application/json',
        ...(noCache ? { 'cache-control': 'no-cache', pragma: 'no-cache' } : {}),
      },
      cache: 'no-store',
      signal: controller.signal,
    });
    const body = Buffer.from(await upstream.arrayBuffer());
    return gzipResponse(body, {
      status: upstream.status,
      headers: {
        'content-type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
        'x-upstream-status': String(upstream.status),
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return jsonResponse(502, { error: { code: 'upstream_unreachable', message } });
  } finally {
    clearTimeout(timer);
  }
}

export default { fetch: fetchCoverage };
