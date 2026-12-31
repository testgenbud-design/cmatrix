import { gzipSync } from 'node:zlib';

/**
 * Return a gzip body as a Web Stream. Vercel's response limit has an exception for
 * streamed responses; compression also keeps the ordinary body comfortably small.
 * The custom header is intentional: some proxies remove Content-Encoding, while the
 * frontend's decoder recognizes these bytes through x-mytst-encoding or gzip magic.
 */
export function gzipResponse(value, { status = 200, headers = {} } = {}) {
  const raw = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value));
  const compressed = gzipSync(raw, { level: 6 });
  const chunkSize = 64 * 1024;
  const body = new ReadableStream({
    start(controller) {
      for (let offset = 0; offset < compressed.length; offset += chunkSize) {
        controller.enqueue(compressed.subarray(offset, Math.min(offset + chunkSize, compressed.length)));
      }
      controller.close();
    },
  });
  return new Response(body, {
    status,
    headers: {
      'content-type': 'application/octet-stream',
      'x-mytst-encoding': 'gzip',
      'cache-control': 'no-store',
      ...headers,
    },
  });
}

export function jsonResponse(status, value, headers = {}) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...headers,
    },
  });
}

export function coverageUpstreamUrl(request) {
  const endpoint = new URL(process.env.COVERAGE_ENDPOINT || 'https://n8n.mytst.cloud/webhook/mytst-coverage');
  const incoming = new URL(request.url);
  endpoint.search = incoming.search;
  return endpoint;
}

export function requestNoCache(request) {
  return request.headers.get('x-no-cache') === '1'
    || (request.headers.get('cache-control') || '').includes('no-cache');
}
