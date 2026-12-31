#!/usr/bin/env node
/**
 * Build a real subject workbook from the live aggregate, for verification.
 *
 *   node scripts/make-workbook.mjs 10 10-MAT
 */
import { readFileSync, writeFileSync } from 'node:fs';

const cls = process.argv[2] ?? '10';
const subject = process.argv[3] ?? '10-MAT';

const aggregate = JSON.parse(readFileSync('public/snapshot/cellAggregate.json', 'utf8'));
const evidence = JSON.parse(readFileSync('public/snapshot/blueprintEvidence.json', 'utf8'));

const { buildSufficiencyReport } = await import('../src/lib/sufficiency.ts');
const { DEFAULT_POLICY } = await import('../src/lib/policy.ts');
const { buildChapterPrompts, subjectConfigFromEvidence } = await import('../src/lib/prompts.ts');
const { buildSubjectWorkbook, workbookFilename } = await import('../src/export/subjectWorkbook.ts');
const { subjectLabel } = await import('../src/lib/normalize.ts');

/** Same bare-name rule the app uses: "Physics · Class 11" -> "Physics". */
const bareName = subjectLabel(subject).split('·')[0].replace(/\([^)]*\)/g, '').trim() || subject;

const report = buildSufficiencyReport({ aggregate, evidence, policy: DEFAULT_POLICY });
const s = report.subjects.find((x) => x.class === cls && x.subject_code === subject);
if (!s) {
  console.error('not found. Available:', report.subjects.map((x) => `${x.class}/${x.subject_code}`).join(' '));
  process.exit(1);
}

const cfgEvidence = evidence.subject_config_by_bank_code?.[subject];
const config = subjectConfigFromEvidence(subject, cfgEvidence, {
  subject: bareName,
  class: cls,
  curriculum_scope: `NCERT ${bareName} prescribed syllabus for Class ${cls}.`,
});
console.log('prompt config: rules for', Object.keys(config.structural_rules).join(','), '· word limits', JSON.stringify(config.word_limits));
const prompts = new Map();
for (const c of s.chapters) {
  prompts.set(c.chapter_code, buildChapterPrompts(c.chapter_code, c.chapter, c.gaps, config));
}

const blob = await buildSubjectWorkbook({ subject: s, subjectName: bareName, policy: DEFAULT_POLICY, prompts });
const buf = Buffer.from(await blob.arrayBuffer());
const name = workbookFilename(s, bareName);
const outDir = process.env.WORKBOOK_OUT ?? '/tmp';
writeFileSync(`${outDir}/${name}`, buf);
console.log(`wrote ${outDir}/${name}  ${(buf.length / 1024).toFixed(1)} KB`);
console.log(`chapters ${s.chapters.length} · deficit ${s.totals.remaining_deficit} · gaps ${s.totals.combined_gaps}`);
const totalQuota = [...prompts.values()].reduce((a, b) => a + b.total_quota, 0);
console.log(`prompt quota total ${totalQuota}  (must equal deficit ${s.totals.remaining_deficit})`);

// Verify the workbook structurally.
const ExcelJS = (await import('exceljs')).default;
const wb = new ExcelJS.Workbook();
await wb.xlsx.load(buf);
console.log('\nsheets:', wb.worksheets.map((w) => `${w.name}(${w.rowCount}r)`).join(' · '));
const gp = wb.getWorksheet('Generation Prompts');
let longest = 0, rows = 0;
gp.eachRow((row, n) => {
  if (n < 5) return;
  const v = row.getCell(5).value;
  if (typeof v === 'string' && v.length > 200) {
    rows++;
    longest = Math.max(longest, v.length);
  }
});
console.log(`prompt rows ${rows} · longest prompt ${longest} chars (truncation check: expect > 3000)`);
