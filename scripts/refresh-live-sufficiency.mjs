#!/usr/bin/env node
/**
 * Rebuild the sufficiency substrate from the current workflow without touching the workflow or the
 * checked-in offline snapshot.
 *
 * The two existing builders remain the source of truth for counting and applicability. They are
 * run with temporary capture/output paths so a browser refresh cannot leave a half-written snapshot
 * behind. No call is made to the workflow's destructive `refresh` view.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildCellAggregate } from './build-cell-aggregate.mjs';
import { buildBlueprintEvidence } from './build-blueprint-evidence.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
// Vercel includes project files at process.cwd(); local runs retain the repository-relative path.
const ROOT = process.env.MYTST_ROOT || join(HERE, '..');
const DEFAULT_ENDPOINT = 'https://n8n.mytst.cloud/webhook/mytst-coverage';

async function fetchCapture(endpoint, view) {
  const url = new URL(endpoint);
  url.searchParams.set('view', view);
  const res = await fetch(url, {
    headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
    cache: 'no-store',
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${view}: HTTP ${res.status}`);
  if (!text.trim()) throw new Error(`${view}: empty response`);
  // Validate before handing the capture to either builder. This fails loudly instead of producing
  // an empty report that looks like “no gaps”.
  JSON.parse(text);
  return text;
}

/**
 * @returns {Promise<{aggregate: object, evidence: object, source: string}>}
 */
export async function refreshLiveSufficiency({
  endpoint = process.env.COVERAGE_ENDPOINT || DEFAULT_ENDPOINT,
  exclusionsPath = process.env.MYTST_EXCLUSIONS || join(ROOT, 'data', 'excluded-questions.json'),
  onProgress = () => {},
} = {}) {
  const temporary = mkdtempSync(join(tmpdir(), 'mytst-live-sufficiency-'));
  try {
    onProgress('capturing live summary, readiness and blueprints');
    const [summary, readiness, blueprint] = await Promise.all([
      fetchCapture(endpoint, 'summary'),
      fetchCapture(endpoint, 'readiness'),
      fetchCapture(endpoint, 'blueprint'),
    ]);
    const summaryPath = join(temporary, 'summary.json');
    const readinessPath = join(temporary, 'readiness.json');
    const blueprintPath = join(temporary, 'blueprint.json');
    writeFileSync(summaryPath, summary);
    writeFileSync(readinessPath, readiness);
    writeFileSync(blueprintPath, blueprint);

    onProgress('aggregating every live question');
    await buildCellAggregate({
      endpoint,
      snapshotOut: temporary,
      summaryCapture: summaryPath,
      readinessCapture: readinessPath,
      exclusionsPath,
      fetchConcurrency: process.env.MYTST_FETCH_CONCURRENCY || 6,
    });
    onProgress('building live blueprint evidence');
    await buildBlueprintEvidence({
      endpoint,
      snapshotOut: temporary,
      aggregateCapture: join(temporary, 'cellAggregate.json'),
      blueprintCapture: blueprintPath,
    });

    const aggregate = JSON.parse(readFileSync(join(temporary, 'cellAggregate.json'), 'utf8'));
    const evidence = JSON.parse(readFileSync(join(temporary, 'blueprintEvidence.json'), 'utf8'));
    const integrity = aggregate.integrity;
    if (!Array.isArray(aggregate.cells) || aggregate.cells.length === 0 || !integrity?.rows_read) {
      throw new Error('Live aggregate is empty; refusing to replace the last good sufficiency report');
    }
    const excluded = Number(aggregate.exclusions?.rows) || 0;
    if (Number(integrity.cell_total) + excluded !== Number(integrity.rows_read)) {
      throw new Error(
        `Live aggregate integrity mismatch: ${integrity.cell_total} cells + ${excluded} exclusions != ${integrity.rows_read} rows read`,
      );
    }
    if (Number(integrity.endpoint_reported) !== Number(integrity.rows_read)) {
      throw new Error(
        `Live question total mismatch: readiness/workflow reported ${integrity.endpoint_reported}, but ${integrity.rows_read} rows were read`,
      );
    }
    if (!evidence || Number(evidence.blueprint_count) <= 0) {
      throw new Error('Live blueprint evidence is empty; refusing to replace the last good sufficiency report');
    }
    return { aggregate, evidence, source: endpoint };
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

// Also useful as a manual diagnostic command; it prints a small integrity summary, not the payload.
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const result = await refreshLiveSufficiency({ onProgress: (message) => console.log(message) });
  console.log(JSON.stringify({
    source: result.source,
    rows_read: result.aggregate.integrity?.rows_read,
    cell_total: result.aggregate.integrity?.cell_total,
    approved: result.aggregate.integrity?.approved,
    staged: result.aggregate.integrity?.staged,
    cells: result.aggregate.cells?.length,
    blueprints: result.evidence?.blueprint_count,
  }, null, 2));
}
