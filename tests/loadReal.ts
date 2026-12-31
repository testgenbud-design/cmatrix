/**
 * Smoke-run the sufficiency engine against the real bank aggregate.
 *
 *   npx vitest run tests/engine.smoke.test.ts   (assertions)  — or —
 *   node scripts/report-sufficiency.mjs          (human summary + JSON artefact)
 */
import { readFileSync } from 'node:fs';
import type { CellAggregateFile, BlueprintEvidenceFile } from '../src/lib/sufficiency';
import { buildSufficiencyReport, evaluateChapter } from '../src/lib/sufficiency';
import { DEFAULT_POLICY } from '../src/lib/policy';

export function loadReal(): { aggregate: CellAggregateFile; evidence: BlueprintEvidenceFile } {
  return {
    aggregate: JSON.parse(readFileSync('public/snapshot/cellAggregate.json', 'utf8')),
    evidence: JSON.parse(readFileSync('public/snapshot/blueprintEvidence.json', 'utf8')),
  };
}
