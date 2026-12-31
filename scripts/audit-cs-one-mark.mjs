#!/usr/bin/env node
/**
 * Collect every question row typed C_S at 1 mark, with enough text to judge what it really is.
 *
 *   node scripts/audit-cs-one-mark.mjs
 *
 * Writes a CSV for inspection and prints a summary. Nothing is modified — this is evidence
 * gathering only, because a type change must be justified row by row before any UPDATE is run.
 */
import { writeFileSync } from 'node:fs';

const ENDPOINT = process.env.COVERAGE_ENDPOINT || 'https://n8n.mytst.cloud/webhook/mytst-coverage';

const CHAPTERS = [
  '11-CHE-01', '11-CHE-06', '11-HIN-302-CONT-12',
  '11-PHY-01', '11-PHY-02', '11-PHY-03', '11-PHY-04', '11-PHY-05', '11-PHY-06', '11-PHY-07',
  '11-PHY-08', '11-PHY-09', '11-PHY-10', '11-PHY-11', '11-PHY-12', '11-PHY-13', '11-PHY-14',
];

async function page(chapter, subject) {
  const rows = [];
  for (let p = 1; p <= 40; p++) {
    const url = new URL(ENDPOINT);
    url.searchParams.set('view', 'questions');
    url.searchParams.set('subject', subject);
    url.searchParams.set('chapter', chapter);
    url.searchParams.set('page', String(p));
    url.searchParams.set('page_size', '500');
    const j = await (await fetch(url, { headers: { Accept: 'application/json' } })).json();
    const batch = j?.data?.questions ?? [];
    if (batch.length === 0) break;
    rows.push(...batch);
    if (batch.length < 500) break;
  }
  return rows;
}

const out = [];
for (const chapter of CHAPTERS) {
  const subject = chapter.startsWith('11-PHY') ? '11-PHY' : chapter.startsWith('11-CHE') ? '11-CHE' : '11-HIN-302';
  const rows = await page(chapter, subject);
  for (const q of rows) {
    if (q.question_type !== 'C_S' || Number(q.marks) !== 1) continue;
    out.push(q);
  }
  process.stdout.write('.');
}
console.log('');

/** Classify from the text: does the stem invite more than one correct option? */
function judge(q) {
  const text = String(q.question_text ?? q.question ?? '');
  const opts = String(q.options ?? q.answer ?? '');
  const hay = `${text} ${opts}`;
  const multiCue = /which of the following (are|can|may|would|is\/are)|select all|choose (all|the) correct|one or more|are not|are correct|which (one|of the following) (is|are) (not )?(correct|incorrect|true|false)/i;
  const singleCue = /which one of the following|the correct option is|choose the correct option \(single\)/i;
  if (multiCue.test(hay) && !singleCue.test(hay)) return 'multi-select likely';
  if (singleCue.test(hay)) return 'single correct';
  return 'undetermined';
}

const judged = out.map((q) => ({ q, verdict: judge(q) }));

const tally = new Map();
for (const { verdict } of judged) tally.set(verdict, (tally.get(verdict) ?? 0) + 1);

const csv = [
  ['#', 'question_id', 'full_question_id', 'chapter_code', 'subject', 'marks', 'current_type', 'cognitive', 'difficulty', 'verdict', 'has_options', 'question_text'],
  ...judged.map(({ q, verdict }, i) => [
    i + 1,
    q.question_id ?? '',
    q.full_question_id ?? '',
    q.chapter_code ?? '',
    q.subject_code ?? q.subject ?? '',
    q.marks ?? '',
    q.question_type ?? '',
    q.cognitive_level ?? '',
    q.difficulty ?? '',
    verdict,
    q.options ? 'yes' : /[(]a[)]/i.test(String(q.question_text ?? q.question ?? '')) ? 'inline in stem' : 'no',
    String(q.question_text ?? q.question ?? '').replace(/\s+/g, ' ').slice(0, 400),
  ]),
];

const esc = (v) => {
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
writeFileSync('cs-one-mark-audit.csv', csv.map((r) => r.map(esc).join(',')).join('\r\n'));

console.log(`rows found: ${out.length}`);
console.log('verdicts:', JSON.stringify([...tally.entries()]));
console.log('written cs-one-mark-audit.csv');

console.log('\nfirst 12 rows:');
for (const { q, verdict } of judged.slice(0, 12)) {
  const t = String(q.question_text ?? q.question ?? '').replace(/\s+/g, ' ');
  console.log(`\n[${q.question_id}] ${q.chapter_code} ${q.marks}M cog=${q.cognitive_level} :: ${verdict}`);
  console.log('  ' + t.slice(0, 260));
}
