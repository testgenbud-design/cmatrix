#!/usr/bin/env node
/**
 * Human-readable summary of the sufficiency report, plus a JSON artefact for the app.
 *
 *   node scripts/report-sufficiency.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';

const aggregate = JSON.parse(readFileSync('public/snapshot/cellAggregate.json', 'utf8'));
const evidence = JSON.parse(readFileSync('public/snapshot/blueprintEvidence.json', 'utf8'));

const { buildSufficiencyReport } = await import('../src/lib/sufficiency.ts');
const { DEFAULT_POLICY } = await import('../src/lib/policy.ts');

const report = buildSufficiencyReport({ aggregate, evidence, policy: DEFAULT_POLICY });

console.log(`\nINTEGRITY  rows ${report.integrity.rows_read} · cells ${report.integrity.cell_total} · approved ${report.integrity.approved} · staged ${report.integrity.staged}`);
const t = report.totals;
console.log(`\nBANK  ${t.chapters} chapters · required ${t.required} · approved ${t.approved} · deficit ${t.remaining_deficit}`);
console.log(`      chapters meeting ${t.chapters_meeting} / below ${t.chapters_below}`);
console.log(`      combined gaps ${t.combined_gaps} · pending ${t.pending_reviews} · NA ${t.not_applicable} · target-undefined ${t.target_undefined}`);
console.log(`      cells evaluated ${t.cells}`);

console.log('\nPER SUBJECT');
for (const s of report.subjects) {
  const x = s.totals;
  console.log(
    `  C${String(s.class).padEnd(2)} ${s.subject_code.padEnd(10)} ch ${String(x.chapters).padStart(2)}  ` +
      `meet ${String(x.chapters_meeting).padStart(2)}  below ${String(x.chapters_below).padStart(2)}  ` +
      `req ${String(x.required).padStart(6)}  appr ${String(x.approved).padStart(5)}  def ${String(x.remaining_deficit).padStart(5)}  ` +
      `pending ${String(x.pending_reviews).padStart(4)}  tnd ${String(x.target_undefined).padStart(4)}`,
  );
}

const biggest = report.subjects
  .flatMap((s) => s.chapters.map((c) => ({ s: `${s.class}/${s.subject_code}`, c })))
  .sort((a, b) => b.c.remaining_deficit - a.c.remaining_deficit)
  .slice(0, 8);
console.log('\nWORST CHAPTERS');
for (const { s, c } of biggest) {
  console.log(`  ${s.padEnd(14)} ${c.chapter_code.padEnd(18)} req ${String(c.required).padStart(4)} appr ${String(c.approved).padStart(3)} def ${String(c.remaining_deficit).padStart(4)}  cells met ${c.cells_met}/${c.cells_deficit} pend ${c.cells_pending}`);
}

const sample = biggest[0]?.c;
if (sample) {
  console.log(`\nSAMPLE GAPS  ${sample.chapter_code} (${sample.chapter ?? ''})`);
  for (const g of sample.gaps.filter((g) => g.remaining_deficit > 0).slice(0, 6)) {
    console.log(
      `  ${g.gap_id.padEnd(34)} ${String(g.priority).padEnd(3)} req ${String(g.required).padStart(3)} appr ${String(g.approved).padStart(3)} ` +
        `stg ${String(g.staged).padStart(3)} def ${String(g.remaining_deficit).padStart(3)} pipe ${String(g.pipeline_deficit).padStart(3)} · ${g.evidence_tier}`,
    );
  }
  console.log(`  sample not-applicable: ${sample.not_applicable.length}, pending: ${sample.pending.length}`);
}

writeFileSync('/tmp/sufficiency.json', JSON.stringify(report));
console.log('\nwritten /tmp/sufficiency.json');
