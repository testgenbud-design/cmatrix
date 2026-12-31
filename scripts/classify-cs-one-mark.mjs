#!/usr/bin/env node
/**
 * Classify each of the 73 `C_S` × 1-mark rows as multi-select (MSQ) or single-correct (MCQ),
 * by counting how many options its stored answer names.
 *
 *   node scripts/classify-cs-one-mark.mjs
 *
 * Why the answer field and not the stem: the stem asks "which of the following...", which is
 * ambiguous by itself. The recorded answer is the only objective evidence of how many keys the
 * item actually has. Rows whose answer cannot be parsed are reported as `review`, and the generated
 * SQL deliberately leaves them untouched.
 */
import { mkdirSync, writeFileSync } from 'node:fs';

const ENDPOINT = process.env.COVERAGE_ENDPOINT || 'https://n8n.mytst.cloud/webhook/mytst-coverage';

async function fetchChapter(subject, chapter) {
  const out = [];
  for (let p = 1; p <= 40; p++) {
    const u = new URL(ENDPOINT);
    u.searchParams.set('view', 'questions');
    u.searchParams.set('subject', subject);
    u.searchParams.set('chapter', chapter);
    u.searchParams.set('page', String(p));
    u.searchParams.set('page_size', '500');
    const j = await (await fetch(u, { headers: { Accept: 'application/json' } })).json();
    const batch = j?.data?.questions ?? [];
    if (!batch.length) break;
    out.push(...batch);
    if (batch.length < 500) break;
  }
  return out;
}

const targets = [];
for (const [subject, chapters] of Object.entries({
  '11-PHY': Array.from({ length: 14 }, (_, i) => `11-PHY-${String(i + 1).padStart(2, '0')}`),
  '11-CHE': ['11-CHE-01', '11-CHE-06'],
  '11-HIN-302': ['11-HIN-302-CONT-12'],
})) {
  for (const c of chapters) {
    const rows = await fetchChapter(subject, c);
    for (const q of rows) {
      if (q.question_type === 'C_S' && Number(q.marks) === 1) targets.push(q);
    }
    process.stdout.write('.');
  }
}
console.log('');

/**
 * Count the option letters an answer names.
 * Handles "(a), (e)", "(a) and (c)", "a, c", "(i)-(c) (ii)-(a)" style matching pairs, and prose
 * answers that simply do not name options.
 */
function countKeys(answer) {
  const t = String(answer ?? '').replace(/^\[[^\]]*\]\s*/, '').trim();
  if (!t) return { n: 0, keys: [], kind: 'empty' };

  // Matching / assertion style answers are not option selections.
  if (/^\s*\(i\)\s*-/.test(t)) return { n: 0, keys: [], kind: 'matching' };

  const letters = new Set();
  for (const m of t.matchAll(/\(([a-fA-F])\)/g)) letters.add(m[1].toLowerCase());
  if (letters.size === 0) {
    // bare "a, c" form
    if (/^[a-fA-F](\s*[,;/]\s*[a-fA-F])+$/.test(t)) {
      for (const ch of t.match(/[a-fA-F]/g) ?? []) letters.add(ch.toLowerCase());
    }
  }
  if (letters.size === 0) return { n: 0, keys: [], kind: 'prose' };
  return { n: letters.size, keys: [...letters].sort(), kind: 'options' };
}

const rows = targets.map((q) => {
  const k = countKeys(q.answer);
  const type = k.kind === 'options' ? (k.n >= 2 ? 'MSQ' : 'MCQ') : 'REVIEW';
  return {
    question_id: q.question_id,
    version_id: q.version_id ?? q.row_id,
    chapter_code: q.chapter_code,
    subject: q.subj ?? q.subject_code,
    marks: q.marks,
    current_type: q.question_type,
    answer: String(q.answer ?? '').replace(/\s+/g, ' ').slice(0, 220),
    key_count: k.n,
    keys: k.keys.join(''),
    answer_kind: k.kind,
    proposed_type: type,
    question_text: String(q.question_text ?? q.question ?? '').replace(/\s+/g, ' ').slice(0, 300),
  };
});

const tally = {};
for (const r of rows) tally[r.proposed_type] = (tally[r.proposed_type] ?? 0) + 1;

const esc = (v) => {
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const header = ['question_id', 'version_id', 'chapter_code', 'subject', 'marks', 'current_type', 'proposed_type', 'key_count', 'keys', 'answer_kind', 'answer', 'question_text'];
writeFileSync(
  'cs-one-mark-classification.csv',
  [header, ...rows.map((r) => header.map((h) => r[h]))].map((r) => r.map(esc).join(',')).join('\r\n'),
);

console.log(`total          ${rows.length}`);
console.log(`MSQ (2+ keys)  ${tally.MSQ ?? 0}`);
console.log(`MCQ (1 key)    ${tally.MCQ ?? 0}`);
console.log(`REVIEW         ${tally.REVIEW ?? 0}`);
console.log('written cs-one-mark-classification.csv\n');

for (const r of rows) {
  console.log(`${r.proposed_type.padEnd(6)} ${String(r.key_count).padStart(2)} ${r.question_id.padEnd(30)} ${r.chapter_code.padEnd(12)} ans="${r.answer.slice(0, 60)}"`);
}

/* Persisted, not /tmp — the exclusion pipeline reads this file and must survive a session. */
mkdirSync('data', { recursive: true });
writeFileSync('data/cs-classification.json', JSON.stringify(rows, null, 2));
console.log('written data/cs-classification.json');
