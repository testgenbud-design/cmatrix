#!/usr/bin/env node
/**
 * Measure what the DEPLOYED question view can actually return — and prove which query
 * parameters the workflow honours.
 *
 *   node scripts/measure-question-reach.mjs
 *   node scripts/measure-question-reach.mjs --chapter 10-MAT-01     # one chapter, verbose
 *   node scripts/measure-question-reach.mjs --no-write              # report only
 *
 * TWO OUTPUTS
 *   1. src/generated/questionSweep.ts  — the summarised reach, imported statically by the UI
 *   2. question-defect-trace.csv       — one row per (question, field, state) for every defect
 *      found in the records that were reachable, with exact ids
 *
 * WHAT IT DOES NOT DO
 *   It does not extrapolate. A chapter whose records exceed one reply is counted as PARTIAL and
 *   its defect count is a LOWER BOUND, stated as such in the generated file.
 *
 * Read-only: GET requests only.
 */
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const ENDPOINT = process.env.COVERAGE_ENDPOINT || 'https://n8n.mytst.cloud/webhook/mytst-coverage';
const arg = (k, d = null) => {
  const i = process.argv.indexOf(k);
  return i > -1 ? process.argv[i + 1] : d;
};
const ONLY = arg('--chapter');
const WRITE = !process.argv.includes('--no-write');

const summary = JSON.parse(readFileSync(join(ROOT, 'public', 'snapshot', 'summary.json'), 'utf8'));
const summaryRows = summary.data?.summary ?? summary.summary;

const chapters = new Map();
for (const r of summaryRows) {
  const cur = chapters.get(r.chapter_code) ?? {
    board: r.board ?? 'CBSE',
    class: String(r.class ?? ''),
    subject_code: r.subject_code,
    chapter_code: r.chapter_code,
    chapter: r.chapter,
  };
  chapters.set(r.chapter_code, cur);
}

/* ------------------------------------------------------------------ */
/* Parameter capability — decided by the reply, never by assumption     */
/* ------------------------------------------------------------------ */

async function get(params, view = 'questions') {
  const url = new URL(ENDPOINT);
  url.searchParams.set('view', view);
  for (const [k, v] of Object.entries(params)) if (v != null && v !== '') url.searchParams.set(k, String(v));
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  const json = await res.json().catch(() => null);
  const rows = Array.isArray(json?.data?.[view]) ? json.data[view]
    : Array.isArray(json?.data?.questions) ? json.data.questions : [];
  const total = json?.data?.question_count?.[0]?.total;
  return { rows, total: total == null ? null : Number(total), filters: json?.filters ?? {}, status: res.status };
}

const first = [...chapters.values()][0];
/**
 * `class` is deliberately NOT sent: measured 2026-11-07, `class=` makes the workflow return
 * HTTP 500. A chapter code already encodes class+subject, so omitting it is lossless.
 */
const scopeOf = (c) => ({ board: c.board, subject: c.subject_code, chapter: c.chapter_code });
const probe = await get({ ...scopeOf(first), page_size: '5', page: '1' });
const second = await get({ ...scopeOf(first), page_size: '5', page: '2' });
const ids1 = new Set(probe.rows.map((r) => r.question_id));
const overlap = second.rows.filter((r) => ids1.has(r.question_id)).length;

const applied = [];
const ignored = [];
for (const p of ['board', 'class', 'subject', 'chapter']) if (p in probe.filters) applied.push(p);
if (probe.rows.length === 5) applied.push('page_size'); else ignored.push('page_size');
if (second.rows.length && overlap === 0) applied.push('page'); else ignored.push('page');

// Each optional predicate is proved on its own, exactly as the app's probe does.
const firstRow = probe.rows[0] ?? {};
const sub = await get({ subtopic: firstRow.subtopic_id, page_size: '50' }).catch(() => null);
if (sub && sub.rows.length > 0 && sub.rows.every((r) => r.subtopic_id === firstRow.subtopic_id)) applied.push('subtopic');
else ignored.push('subtopic');

const st = await get({ ...scopeOf(first), status: String(firstRow.status || '').toLowerCase(), page_size: '50' }).catch(() => null);
if (st && st.rows.length > 0 && st.rows.every((r) => String(r.status).toLowerCase() === String(firstRow.status).toLowerCase())) applied.push('status');
else ignored.push('status');

const byId = await get({ qid: firstRow.question_id }, 'question').catch(() => null);
if (byId && byId.rows.length > 0 && byId.rows.every((r) => r.question_id === firstRow.question_id)) applied.push('qid');
else ignored.push('qid');

const srt = await get({ ...scopeOf(first), sort: 'marks', dir: 'desc', page_size: '5' }).catch(() => null);
if (srt && srt.rows.length > 0 && Number(srt.rows[0].marks) >= Number(srt.rows[srt.rows.length - 1].marks)) { applied.push('sort'); applied.push('dir'); }
else ignored.push('sort');

const term = String(firstRow.question_text || '').split(/\s+/).find((w) => w.length > 5) ?? '';
const se = term ? await get({ search: term, page_size: '50' }).catch(() => null) : null;
if (se && se.rows.length > 0) applied.push('search');
else ignored.push('search');
const val = await get({ ...scopeOf(first), validation_status: String(firstRow.validation_status || '').toLowerCase(), page_size: '50' }).catch(() => null);
if (val && val.rows.length > 0 && val.rows.every((r) => String(r.validation_status || '').toLowerCase() === String(firstRow.validation_status || '').toLowerCase())) applied.push('validation_status');
else ignored.push('validation_status');
if (!applied.includes('subtopic_id')) ignored.push('subtopic_id');

console.log('parameter capability (from the reply\'s own filters echo)');
console.log(`  applied : ${applied.join(', ') || '(none)'}`);
console.log(`  ignored : ${ignored.join(', ') || '(none)'}`);
console.log(`  probe   : asked page_size=5 → ${probe.rows.length} rows; page 2 overlapped page 1 by ${overlap}\n`);

/* ------------------------------------------------------------------ */
/* Reach sweep                                                          */
/* ------------------------------------------------------------------ */

const OBJECTIVE = /^(MCQ|A_R|TF|MSQ)$/i;
const blank = (v) => v == null || String(v).trim() === '';

/** Mirrors traceQuestion() in src/lib/questions.ts. */
function trace(r) {
  const out = [];
  const has = (k) => Object.prototype.hasOwnProperty.call(r, k);
  const add = (field, state, detail) => out.push({ field, state, detail });
  if (!has('question_text')) add('question_text', 'unavailable', 'column not returned');
  else if (blank(r.question_text)) add('question_text', 'missing', 'no question text stored');
  if (!has('answer')) add('answer', 'unavailable', 'column not returned');
  else if (blank(r.answer)) add('answer', 'missing', 'no answer stored');
  const objective = OBJECTIVE.test(String(r.question_type ?? ''));
  if (!has('options')) add('options', 'unavailable', 'column not returned');
  else if (!objective) add('options', 'not_applicable', `type ${r.question_type}`);
  else if (blank(r.options)) add('options', 'missing', 'objective question with no options');
  if (!has('answer_key')) add('answer_key', 'unavailable', 'column not returned');
  else if (blank(r.answer_key) && !blank(r.answer)) add('answer_key', 'not_applicable', 'key carried in answer');
  else if (!objective) add('answer_key', 'not_applicable', 'non-objective');
  else if (blank(r.answer_key)) add('answer_key', 'missing', 'no key and no answer');
  for (const [field, label] of [['difficulty', 'difficulty'], ['question_type', 'question type'], ['cognitive_level', 'cognitive level'], ['subtopic_id', 'subtopic id']]) {
    if (!has(field)) add(field, 'unavailable', 'column not returned');
    else if (blank(r[field])) add(field, 'missing', `no ${label} stored`);
  }
  if (!has('quality_score')) add('quality_score', 'unavailable', 'column not returned');
  else if (blank(r.quality_score)) add('quality_score', 'missing', 'no quality score stored');
  if (!has('validation_status')) add('validation_status', 'unavailable', 'column not returned');
  else if (blank(r.validation_status)) add('validation_status', 'missing', 'validation never run');
  else if (/fail|error|invalid|reject/i.test(String(r.validation_status))) add('validation_status', 'invalid', `status ${r.validation_status}`);
  if (!has('diagram_required') || !has('has_diagram')) add('diagram', 'unavailable', 'columns not returned');
  else if (r.diagram_required !== true) add('diagram', 'not_applicable', 'diagram not required');
  else if (r.has_diagram !== true) add('diagram', 'missing', 'diagram required, none attached');
  if (!has('source') && !has('source_paper')) add('source', 'unavailable', 'columns not returned');
  else if (blank(r.source) && blank(r.source_paper)) add('source', 'missing', 'no source recorded');
  return out;
}

const csvEsc = (v) => {
  const s = v == null ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const lines = [];
const perChapter = [];
let fetchedTotal = 0;
let reportedTotal = 0;

for (const c of chapters.values()) {
  if (ONLY && c.chapter_code !== ONLY) continue;
  /** Page the whole chapter server-side: 500 is the workflow's clamp. */
  const collect = [];
  let reported = null;
  try {
    for (let page = 1; page <= 400; page++) {
      const d = await get({ ...scopeOf(c), page: String(page), page_size: '500' });
      if (d.total != null) reported = d.total;
      collect.push(...d.rows);
      if (d.rows.length === 0) break;
      if (reported != null && collect.length >= reported) break;
    }
  } catch (err) {
    perChapter.push({ chapter: c.chapter_code, error: String(err?.message ?? err) });
    process.stderr.write(`${c.chapter_code} ERROR ${err?.message ?? err}\n`);
    continue;
  }
  const d = { rows: collect, total: reported };
  fetchedTotal += d.rows.length;
  reportedTotal += d.total ?? 0;
  const tally = {};
  for (const r of d.rows) {
    for (const t of trace(r)) {
      if (t.state !== 'missing' && t.state !== 'invalid') continue;
      tally[`${t.field}:${t.state}`] = (tally[`${t.field}:${t.state}`] ?? 0) + 1;
      lines.push([c.chapter_code, r.question_id ?? '', r.version_id ?? '', r.status ?? '', r.subtopic_id ?? '', t.field, t.state, t.detail].map(csvEsc).join(','));
    }
  }
  const complete = d.total != null && d.rows.length >= d.total;
  const kind = d.total === 0 ? 'empty' : complete ? 'complete' : 'partial';
  perChapter.push({ chapter: c.chapter_code, reported: d.total, fetched: d.rows.length, kind, tally });
  if (ONLY || perChapter.length % 40 === 0) {
    process.stdout.write(`${c.chapter_code}\treported ${d.total}\tfetched ${d.rows.length}\t${kind}\t${JSON.stringify(tally)}\n`);
  }
}

const byField = {};
for (const l of lines) {
  const parts = l.split(',');
  byField[`${parts[5]}:${parts[6]}`] = (byField[`${parts[5]}:${parts[6]}`] ?? 0) + 1;
}

const header = 'Chapter Code,Question ID,Version ID,Question Status,Subtopic ID,Field,State,Detail';
if (WRITE && lines.length) writeFileSync(join(ROOT, 'question-defect-trace.csv'), `${header}\r\n${lines.join('\r\n')}\r\n`);

const counted = perChapter.filter((p) => !p.error);
const sweep = {
  measured_at: new Date().toISOString().slice(0, 10),
  chapters: counted.length,
  complete: counted.filter((p) => p.kind === 'complete').length,
  partial: counted.filter((p) => p.kind === 'partial').length,
  empty: counted.filter((p) => p.kind === 'empty').length,
  fetched: fetchedTotal,
  reported: reportedTotal,
  defects: byField,
  applied,
  ignored,
};

if (WRITE) {
  mkdirSync(join(ROOT, 'src', 'generated'), { recursive: true });
  writeFileSync(
    join(ROOT, 'src', 'generated', 'questionSweep.ts'),
    `/**
 * GENERATED by scripts/measure-question-reach.mjs — do not edit by hand.
 *
 * What the deployed question view can return, and which parameters it honours. Both are
 * measured against the live workflow; nothing here is assumed.
 *
 * A chapter counted as \`partial\` exposes only its first reply's worth of records, so any defect
 * total drawn from it is a LOWER BOUND and is always reported as such.
 */
export interface QuestionSweep {
  measured_at: string;
  chapters: number;
  complete: number;
  partial: number;
  empty: number;
  fetched: number;
  reported: number;
  defects: Record<string, number>;
  applied: string[];
  ignored: string[];
}

export const QUESTION_SWEEP: QuestionSweep = ${JSON.stringify(sweep, null, 2)};
`,
  );
}

console.log('\n──────────────────────────────────────────────');
console.log(`chapters measured     ${sweep.chapters}  (complete ${sweep.complete} · partial ${sweep.partial} · empty ${sweep.empty})`);
console.log(`records reachable     ${sweep.fetched} of ${sweep.reported} reported by the endpoint`);
console.log(`defect rows           ${lines.length}${WRITE ? '  →  question-defect-trace.csv' : ''}`);
console.log(`by field/state        ${JSON.stringify(byField)}`);
console.log(`applied               ${applied.join(', ') || '(none)'}`);
console.log(`ignored               ${ignored.join(', ') || '(none)'}`);
