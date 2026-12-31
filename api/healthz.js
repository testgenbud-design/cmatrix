import { jsonResponse } from '../lib/vercel-api.mjs';

async function health(request) {
  if (request.method !== 'GET') {
    return jsonResponse(405, { error: { code: 'method_not_allowed', message: 'GET only' } });
  }
  return jsonResponse(200, {
    ok: true,
    upstream: process.env.COVERAGE_ENDPOINT || 'https://n8n.mytst.cloud/webhook/mytst-coverage',
    runtime: 'vercel',
  });
}

export default { fetch: health };
