/**
 * Capture the live workflow responses into public/snapshot/.
 *
 * These files are a *read-only fallback*: if the browser cannot reach the n8n
 * webhook (a restricted corporate network, or a sandboxed preview iframe with
 * no network), the app falls back to this capture and says so loudly at the
 * top of every screen. It is never used silently in place of live data.
 *
 *   node scripts/build-snapshot.mjs
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const ENDPOINT = process.env.COVERAGE_ENDPOINT || 'https://n8n.mytst.cloud/webhook/mytst-coverage';
const VIEWS = [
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
  'blueprint',
  'status_breakdown',
  'chapters',
  'data_quality',
  'duplicates',
  /*
   * `questions` is what per-question retrieval availability is judged from, so the offline build
   * must capture a real page of it — otherwise an opened-as-file copy reports "1 view failed:
   * questions" while every other panel works. A single page is enough: the capture exists to prove
   * the endpoint answers, not to mirror 51k rows into the HTML.
   */
  'questions',
];
const OUT = join(process.cwd(), 'public', 'snapshot');

async function get(view) {
  /* Cap the questions page so the capture stays small; the endpoint answers by default with
     a full first page, which is all the availability check needs. */
  const extra = view === 'questions' ? '&page_size=200' : '';
  const url = `${ENDPOINT}?view=${view}${extra}`;
  const started = Date.now();
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  const text = await res.text();
  if (!res.ok) throw new Error(`${view}: HTTP ${res.status}`);
  const json = JSON.parse(text);
  return { json, ms: Date.now() - started, bytes: text.length };
}

await mkdir(OUT, { recursive: true });
const manifest = { generated_at: new Date().toISOString(), endpoint: ENDPOINT, views: {} };

for (const view of VIEWS) {
  try {
    const { json, ms, bytes } = await get(view);
    await writeFile(join(OUT, `${view}.json`), JSON.stringify(json));
    const counts = json?.counts ?? (Array.isArray(json) ? json[0]?.counts : undefined) ?? {};
    manifest.views[view] = { bytes, ms, counts };
    console.log(`ok   ${view.padEnd(11)} ${(bytes / 1024).toFixed(0)} KB in ${ms} ms`);
  } catch (err) {
    manifest.views[view] = { error: String(err) };
    console.error(`FAIL ${view}: ${err}`);
  }
}

await writeFile(join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(`\nmanifest written to ${join(OUT, 'manifest.json')}`);
