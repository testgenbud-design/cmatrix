import { describe, expect, it, vi } from 'vitest';
import coverageHandler from '../api/coverage.js';
import healthHandler from '../api/healthz.js';
import { gzipResponse } from '../lib/vercel-api.mjs';
import { decodeResponseText } from '../src/lib/api.ts';

async function decode(response) {
  const bytes = new Uint8Array(await response.arrayBuffer());
  expect(bytes[0]).toBe(0x1f);
  expect(bytes[1]).toBe(0x8b);
  expect(response.headers.get('x-mytst-encoding')).toBe('gzip');
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}

describe('Vercel API transport', () => {
  it('streams a gzip response that round-trips as JSON', async () => {
    const response = gzipResponse({ ok: true, rows: Array.from({ length: 1000 }, (_, i) => i) });
    expect(response.body).toBeInstanceOf(ReadableStream);
    expect(JSON.parse(await decode(response))).toMatchObject({ ok: true });
  });

  it('lets the frontend decoder read the streamed representation', async () => {
    const response = gzipResponse({ aggregate: { cells: [] }, evidence: {} });
    const text = await decodeResponseText(response);
    expect(JSON.parse(text)).toEqual({ aggregate: { cells: [] }, evidence: {} });
  });

  it('proxies coverage with the original query and decodes the gzip body', async () => {
    const upstream = vi.fn(async () => new Response(JSON.stringify({ data: { summary: [{ total: 2 }] } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }));
    vi.stubGlobal('fetch', upstream);
    try {
      const response = await coverageHandler.fetch(new Request('https://app.test/api/coverage?view=summary&board=CBSE'));
      expect(upstream).toHaveBeenCalledOnce();
      expect(String(upstream.mock.calls[0][0])).toBe('https://n8n.mytst.cloud/webhook/mytst-coverage?view=summary&board=CBSE');
      expect(JSON.parse(await decode(response)).data.summary[0].total).toBe(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('exposes a JSON health check for Vercel', async () => {
    const response = await healthHandler.fetch(new Request('https://app.test/healthz'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, runtime: 'vercel' });
  });

  it('rejects non-GET requests without calling upstream', async () => {
    const response = await coverageHandler.fetch(new Request('https://app.test/api/coverage', { method: 'POST' }));
    expect(response.status).toBe(405);
    expect(await response.json()).toMatchObject({ error: { code: 'method_not_allowed' } });
  });
});
