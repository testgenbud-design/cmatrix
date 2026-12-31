#!/usr/bin/env node
/**
 * Chapter-wise question inventory: type × difficulty × cognitive level.
 *
 *   node scripts/export-chapter-inventory.mjs [outDir]
 *
 * Reads the same cell aggregate the coverage engine runs on, so every count here reconciles exactly
 * with the sufficiency report. No inference, no imputation: a combination with no questions is
 * reported as 0, and the status split is carried alongside every total so "approved" can never be
 * mistaken for "exists".
 *
 * Grain of the source: class + subject + chapter + topic + subtopic + type + marks + cognitive +
 * difficulty. This export rolls up to the grains below, which is what the inventory question asks
 * for ("how many hard MCQs does this chapter have, and at what cognitive level").
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import ExcelJS from 'exceljs';

const OUT = process.argv[2] ?? '/home/user/exports';
mkdirSync(OUT, { recursive: true });

const { attributeGaps, formatAttribution, formatUndecided, sequenceGaps, typeBatches, classifyRemedy } = await import('../src/lib/sufficiency.ts');

const agg = JSON.parse(readFileSync('public/snapshot/cellAggregate.json', 'utf8'));

/*
 * The sufficiency report — targets, deficits and applicability. Loaded once here so the summary
 * sheets can carry the numbers the reader actually came for: what is required, what is missing.
 * Written by `npx vite-node scripts/report-sufficiency.mjs`.
 */
const { DEFAULT_POLICY: POLICY } = await import('../src/lib/policy.ts');
const EXPECTED_POLICY_VERSION = POLICY.version;
const SUFFICIENCY_PATH = 'data/sufficiency-report.json';
const sufficiency = JSON.parse(readFileSync(SUFFICIENCY_PATH, 'utf8'));
if (sufficiency.policy_version !== EXPECTED_POLICY_VERSION) {
  throw new Error(
    `sufficiency report is policy v${sufficiency.policy_version}, expected v${EXPECTED_POLICY_VERSION} — re-run scripts/report-sufficiency.mjs`,
  );
}

/** chapter_code -> chapter sufficiency, for joining targets onto inventory rows. */
const suffByChapter = new Map();
for (const subj of sufficiency.subjects) for (const ch of subj.chapters) suffByChapter.set(ch.chapter_code, ch);

/** chapter_code -> subject sufficiency totals. */
const suffBySubject = new Map();
for (const subj of sufficiency.subjects) suffBySubject.set(`${subj.class}/${subj.subject_code}`, subj.totals);
const exclusions = JSON.parse(readFileSync('data/excluded-questions.json', 'utf8'));
const cells = agg.cells;

/* ------------------------------- vocabularies ------------------------------- */

const TYPES = [
  ['MCQ', 'MCQ'],
  ['A_R', 'Assertion–Reason'],
  ['VSA', 'Very Short Answer'],
  ['SA', 'Short Answer'],
  ['LA', 'Long Answer'],
  ['C_S', 'Case-Based'],
];
const TYPE_LABEL = Object.fromEntries(TYPES);
const typeOrder = (t) => {
  const i = TYPES.findIndex(([c]) => c === t);
  return i < 0 ? 99 : i;
};

const DIFFS = [
  ['easy', 'Easy'],
  ['medium', 'Medium'],
  ['hard', 'Hard'],
];
const DIFF_LABEL = Object.fromEntries(DIFFS);
const DIFF_ORDER = { easy: 0, medium: 1, hard: 2 };
const diffOrder = (d) => Math.max(0, DIFFS.findIndex(([c]) => c === d));

const COGS = [
  ['und', 'Understanding'],
  ['appl', 'Applying'],
  ['anl', 'Analysing'],
];
const COG_LABEL = Object.fromEntries(COGS);
const cogOrder = (c) => Math.max(0, COGS.findIndex(([x]) => x === c));

const normDiff = (d) => {
  const s = String(d ?? '').trim().toLowerCase();
  return DIFF_LABEL[s] ? s : 'unknown';
};
const normCog = (c) => {
  const s = String(c ?? '').trim().toLowerCase();
  return COG_LABEL[s] ? s : 'unknown';
};
const normType = (t) => (TYPE_LABEL[t] ? t : 'other');

/* --------------------------------- rollups --------------------------------- */

const blank = () => ({
  total: 0,
  approved: 0,
  staged: 0,
  eligible: 0,
  cells: 0,
  marks: {},
});

const add = (o, c) => {
  o.total += c.total;
  o.approved += c.approved;
  o.staged += c.staged;
  o.eligible += c.eligible ?? 0;
  o.cells += 1;
  const m = String(Number(c.marks));
  o.marks[m] = (o.marks[m] ?? 0) + c.total;
};

const chapters = new Map(); // chapter_code -> record
const subjects = new Map(); // class/subject -> record
const chapterType = new Map(); // key -> {chapter, type, total, approved, byDiff, byCog}
const chapterTypeDiff = new Map();
const chapterTypeCog = new Map();
const fullCross = new Map();

const chapterKey = (c) => c.chapter_code;
const subjectKey = (s) => `${s.class}/${s.subject_code}`;

for (const c of cells) {
  const type = normType(c.question_type);
  const diff = normDiff(c.difficulty);
  const cog = normCog(c.cognitive);

  /* chapter */
  const ck = chapterKey(c);
  let ch = chapters.get(ck);
  if (!ch) {
    ch = {
      class: c.class,
      subject_code: c.subject_code,
      chapter_code: c.chapter_code,
      chapter: c.chapter,
      ...blank(),
      byType: {},
      byDiff: {},
      byCog: {},
      topics: new Set(),
      subtopics: new Set(),
    };
    chapters.set(ck, ch);
  }
  add(ch, c);
  ch.topics.add(c.topic ?? '');
  ch.subtopics.add(c.subtopic_id ?? '');
  (ch.byType[type] ??= blank());
  add(ch.byType[type], c);
  (ch.byDiff[diff] ??= blank());
  add(ch.byDiff[diff], c);
  (ch.byCog[cog] ??= blank());
  add(ch.byCog[cog], c);

  /* subject */
  const sk = subjectKey(c);
  let su = subjects.get(sk);
  if (!su) {
    su = { class: c.class, subject_code: c.subject_code, ...blank(), byType: {}, byDiff: {}, byCog: {}, chapters: new Set() };
    subjects.set(sk, su);
  }
  add(su, c);
  su.chapters.add(c.chapter_code);
  (su.byType[type] ??= blank());
  add(su.byType[type], c);
  (su.byDiff[diff] ??= blank());
  add(su.byDiff[diff], c);
  (su.byCog[cog] ??= blank());
  add(su.byCog[cog], c);

  /* chapter × type */
  const ctKey = `${ck}|${type}`;
  let ct = chapterType.get(ctKey);
  if (!ct) {
    ct = { chapter_code: ck, chapter: c.chapter, class: c.class, subject_code: c.subject_code, type, ...blank(), byDiff: {}, byCog: {} };
    chapterType.set(ctKey, ct);
  }
  add(ct, c);
  (ct.byDiff[diff] ??= blank());
  add(ct.byDiff[diff], c);
  (ct.byCog[cog] ??= blank());
  add(ct.byCog[cog], c);

  /* chapter × type × difficulty */
  const ctdKey = `${ck}|${type}|${diff}`;
  let ctd = chapterTypeDiff.get(ctdKey);
  if (!ctd) {
    ctd = { chapter_code: ck, chapter: c.chapter, class: c.class, subject_code: c.subject_code, type, diff, ...blank() };
    chapterTypeDiff.set(ctdKey, ctd);
  }
  add(ctd, c);

  /* chapter × type × cognitive */
  const ctcKey = `${ck}|${type}|${cog}`;
  let ctc = chapterTypeCog.get(ctcKey);
  if (!ctc) {
    ctc = { chapter_code: ck, chapter: c.chapter, class: c.class, subject_code: c.subject_code, type, cog, ...blank() };
    chapterTypeCog.set(ctcKey, ctc);
  }
  add(ctc, c);

  /* full cross */
  const fKey = `${ck}|${type}|${diff}|${cog}`;
  let f = fullCross.get(fKey);
  if (!f) {
    f = {
      class: c.class,
      subject_code: c.subject_code,
      chapter_code: ck,
      chapter: c.chapter,
      type,
      diff,
      cog,
      ...blank(),
      topic: c.topic,
      subtopic: c.subtopic,
      subtopic_id: c.subtopic_id,
    };
    fullCross.set(fKey, f);
  }
  add(f, c);
}

/* -------------------------------- integrity -------------------------------- */

const sumCells = (m, fn) => [...m.values()].reduce((a, x) => a + fn(x), 0);
const T = {
  rows_read: agg.integrity.rows_read,
  cell_total: agg.integrity.cell_total,
  excluded: agg.exclusions?.rows ?? exclusions.counts.total,
  chapters: chapters.size,
  subjects: subjects.size,
  byChapter: sumCells(chapters, (c) => c.total),
  bySubject: sumCells(subjects, (c) => c.total),
  fullCross: sumCells(fullCross, (c) => c.total),
  ctDiff: sumCells(chapterTypeDiff, (c) => c.total),
  ctCog: sumCells(chapterTypeCog, (c) => c.total),
};
if (T.byChapter !== T.cell_total || T.fullCross !== T.cell_total || T.ctDiff !== T.cell_total || T.ctCog !== T.cell_total || T.bySubject !== T.cell_total) {
  throw new Error(`integrity failure: ${JSON.stringify(T)}`);
}
console.log(`integrity OK — every rollup sums to ${T.cell_total.toLocaleString()} (bank ${T.rows_read.toLocaleString()} − ${T.excluded} excluded)`);

/* --------------------------------- sorting --------------------------------- */

const chapterList = [...chapters.values()].sort(
  (a, b) =>
    String(a.class).localeCompare(String(b.class)) ||
    a.subject_code.localeCompare(b.subject_code) ||
    a.chapter_code.localeCompare(b.chapter_code),
);
const subjectList = [...subjects.values()].sort(
  (a, b) => String(a.class).localeCompare(String(b.class)) || a.subject_code.localeCompare(b.subject_code),
);
const ctList = [...chapterType.values()].sort(
  (a, b) =>
    String(a.class).localeCompare(String(b.class)) ||
    a.subject_code.localeCompare(b.subject_code) ||
    a.chapter_code.localeCompare(b.chapter_code) ||
    typeOrder(a.type) - typeOrder(b.type),
);

/* ----------------------------------- CSV ----------------------------------- */

const csvEscape = (v) => {
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const toCsv = (header, rows) =>
  [header, ...rows.map((r) => header.map((h) => r[h]))].map((r) => r.map(csvEscape).join(',')).join('\r\n');

/* 1. Chapter × type × difficulty — the direct answer to "how many hard MCQs in this chapter" */
const h1 = ['class', 'subject_code', 'chapter_code', 'chapter', 'question_type', 'difficulty', 'questions', 'approved', 'staged'];
const r1 = [];
for (const ct of ctList) {
  for (const [d] of DIFFS) {
    const b = ct.byDiff[d];
    if (!b || b.total === 0) continue; // keep the CSV compact; the workbook carries explicit zeros
    r1.push({
      class: ct.class,
      subject_code: ct.subject_code,
      chapter_code: ct.chapter_code,
      chapter: ct.chapter,
      question_type: TYPE_LABEL[ct.type],
      difficulty: DIFF_LABEL[d],
      questions: b.total,
      approved: b.approved,
      staged: b.staged,
    });
  }
}
writeFileSync(join(OUT, 'chapter-type-difficulty.csv'), toCsv(h1, r1));

/* 2. Chapter × type × cognitive */
const h2 = ['class', 'subject_code', 'chapter_code', 'chapter', 'question_type', 'cognitive_level', 'questions', 'approved', 'staged'];
const r2 = [];
for (const ct of ctList) {
  for (const [g] of COGS) {
    const b = ct.byCog[g];
    if (!b || b.total === 0) continue;
    r2.push({
      class: ct.class,
      subject_code: ct.subject_code,
      chapter_code: ct.chapter_code,
      chapter: ct.chapter,
      question_type: TYPE_LABEL[ct.type],
      cognitive_level: COG_LABEL[g],
      questions: b.total,
      approved: b.approved,
      staged: b.staged,
    });
  }
}
writeFileSync(join(OUT, 'chapter-type-cognitive.csv'), toCsv(h2, r2));

/* 3. Chapter summary */
const h3 = [
  'class', 'subject_code', 'chapter_code', 'chapter', 'topics', 'subtopics', 'questions', 'approved', 'staged', 'eligible',
  ...TYPES.map(([c]) => TYPE_LABEL[c]),
  ...DIFFS.map(([c]) => DIFF_LABEL[c]),
  ...COGS.map(([c]) => COG_LABEL[c]),
];
const r3 = chapterList.map((c) => {
  const row = {
    class: c.class, subject_code: c.subject_code, chapter_code: c.chapter_code, chapter: c.chapter,
    topics: [...c.topics].filter(Boolean).length, subtopics: [...c.subtopics].filter(Boolean).length,
    questions: c.total, approved: c.approved, staged: c.staged, eligible: c.eligible,
  };
  for (const [code, label] of TYPES) row[label] = c.byType[code]?.total ?? 0;
  for (const [code, label] of DIFFS) row[label] = c.byDiff[code]?.total ?? 0;
  for (const [code, label] of COGS) row[label] = c.byCog[code]?.total ?? 0;
  return row;
});
writeFileSync(join(OUT, 'chapter-summary.csv'), toCsv(h3, r3));

/* 4. Full cross */
const h4 = ['class', 'subject_code', 'chapter_code', 'chapter', 'topic', 'subtopic_id', 'subtopic', 'question_type', 'difficulty', 'cognitive_level', 'marks', 'questions', 'approved', 'staged'];
const r4 = [...fullCross.values()]
  .sort((a, b) => a.chapter_code.localeCompare(b.chapter_code) || typeOrder(a.type) - typeOrder(b.type) || diffOrder(a.diff) - diffOrder(b.diff) || cogOrder(a.cog) - cogOrder(b.cog))
  .map((f) => ({
    class: f.class, subject_code: f.subject_code, chapter_code: f.chapter_code, chapter: f.chapter,
    topic: f.topic, subtopic_id: f.subtopic_id, subtopic: f.subtopic,
    question_type: TYPE_LABEL[f.type], difficulty: DIFF_LABEL[f.diff], cognitive_level: COG_LABEL[f.cog],
    marks: Object.entries(f.marks).map(([m, n]) => `${m}m×${n}`).join(' '),
    questions: f.total, approved: f.approved, staged: f.staged,
  }));
writeFileSync(join(OUT, 'chapter-type-difficulty-cognitive-full.csv'), toCsv(h4, r4));

console.log(`CSVs — ${r1.length} type×difficulty · ${r2.length} type×cognitive · ${r3.length} chapters · ${r4.length} full rows`);

/* --------------------------------- workbook -------------------------------- */

const wb = new ExcelJS.Workbook();
wb.creator = 'myTST Coverage Matrix';
wb.created = new Date();

const INK = 'FF1A1A1A';
const MUTED = 'FF6B6B6B';
const RULE = 'FFD8D8D8';
const HEAD_FILL = 'FF1F2937';
const BAND = 'FFF7F7F8';

function styleSheet(ws, { title, subtitle, freezeRow }) {
  ws.views = [{ state: 'frozen', xSplit: 0, ySplit: freezeRow, showGridLines: false }];
  ws.getRow(1).height = 6;
  const t = ws.getRow(2);
  t.getCell(1).value = title;
  t.getCell(1).font = { size: 14, bold: true, color: { argb: INK } };
  t.height = 22;
  const s = ws.getRow(3);
  s.getCell(1).value = subtitle;
  s.getCell(1).font = { size: 9, color: { argb: MUTED } };
  s.height = 14;
  ws.getRow(4).height = 6;
}

function writeTable(ws, header, rows, startRow) {
  const hr = ws.getRow(startRow);
  header.forEach((h, i) => {
    const cell = hr.getCell(i + 1);
    cell.value = h;
    cell.font = { bold: true, size: 9, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEAD_FILL } };
    cell.alignment = { vertical: 'middle', wrapText: true, horizontal: typeof h === 'string' && h.length > 12 ? 'left' : 'center' };
    cell.border = { bottom: { style: 'thin', color: { argb: RULE } } };
  });
  hr.height = 26;
  rows.forEach((r, ri) => {
    const row = ws.getRow(startRow + 1 + ri);
    header.forEach((h, i) => {
      const v = r[h] ?? r[header[i]];
      const cell = row.getCell(i + 1);
      cell.value = typeof v === 'number' ? v : v ?? '';
      cell.font = { size: 9, color: { argb: INK } };
      cell.alignment = { vertical: 'middle', horizontal: typeof v === 'number' ? 'right' : 'left' };
      cell.border = { bottom: { style: 'hair', color: { argb: RULE } } };
      if (ri % 2 === 1) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BAND } };
      if (typeof v === 'number') cell.numFmt = '#,##0';
    });
  });
  return startRow + 1 + rows.length;
}

/* --- Read Me --- */
{
  const ws = wb.addWorksheet('Read Me', { views: [{ showGridLines: false }] });
  ws.columns = [{ width: 3 }, { width: 34 }, { width: 96 }];
  ws.getRow(2).getCell(2).value = 'Chapter-wise question inventory';
  ws.getRow(2).getCell(2).font = { size: 16, bold: true, color: { argb: INK } };
  ws.getRow(3).getCell(2).value = `type × difficulty × cognitive level · generated ${new Date().toISOString().slice(0, 10)}`;
  ws.getRow(3).getCell(2).font = { size: 10, color: { argb: MUTED } };

  const facts = [
    ['Chapters', T.chapters.toLocaleString()],
    ['Subjects', T.subjects.toLocaleString()],
    ['Questions counted', T.cell_total.toLocaleString()],
    ['Quarantined and excluded', `${T.excluded} (see data/excluded-questions.json)`],
    ['Bank total', `${T.rows_read.toLocaleString()} = ${T.cell_total.toLocaleString()} counted + ${T.excluded} excluded`],
    ['Question types', '6 — MCQ, Assertion–Reason, VSA, SA, LA, Case-Based'],
    ['Difficulty levels', '3 — Easy, Medium, Hard'],
    ['Cognitive levels', '3 — Understanding (und), Applying (appl), Analysing (anl)'],
  ];
  let r = 5;
  for (const [k, v] of facts) {
    ws.getRow(r).getCell(2).value = k;
    ws.getRow(r).getCell(2).font = { size: 9, bold: true, color: { argb: MUTED } };
    ws.getRow(r).getCell(3).value = v;
    ws.getRow(r).getCell(3).font = { size: 10, color: { argb: INK } };
    r += 1;
  }

  r += 1;
  const sheets = [
    ['Subject Summary', 'One row per class/subject. Question counts by type, difficulty and cognitive level.'],
    ['Chapter Summary', 'One row per chapter: totals, status split, and counts by type, difficulty and cognitive level.'],
    ['Type × Difficulty', 'Chapter × question type, split Easy / Medium / Hard. Answers "how many hard MCQs does this chapter have".'],
    ['Type × Cognitive', 'Chapter × question type, split Understanding / Applying / Analysing.'],
    ['Difficulty × Cognitive', 'Chapter × difficulty × cognitive level — the reasoning-demand profile of each chapter.'],
    ['Full Cross', 'Every observed chapter × type × difficulty × cognitive combination, with marks. Nothing rolled up.'],
  ];
  ws.getRow(r).getCell(2).value = 'Sheets';
  ws.getRow(r).getCell(2).font = { size: 11, bold: true, color: { argb: INK } };
  r += 1;
  for (const [name, desc] of sheets) {
    ws.getRow(r).getCell(2).value = name;
    ws.getRow(r).getCell(2).font = { size: 9, bold: true, color: { argb: INK } };
    ws.getRow(r).getCell(3).value = desc;
    ws.getRow(r).getCell(3).font = { size: 9, color: { argb: MUTED } };
    ws.getRow(r).getCell(3).alignment = { wrapText: true, vertical: 'top' };
    r += 1;
  }

  r += 1;
  const notes = [
    '"Questions" is everything held in the bank for that combination — approved and staged together. The Approved and Staged columns are carried so the two are never confused.',
    'A combination with no questions is shown as 0, not omitted. An empty cell would be ambiguous; 0 is a fact.',
    'Counts come from public/snapshot/cellAggregate.json, rebuilt from the live bank. Every roll-up in this workbook was asserted to sum to the same total before the file was written.',
    `The ${T.excluded} quarantined rows (one-mark rows previously stored as Case-Based) are excluded from every figure here, consistent with the coverage analysis.`,
    'Difficulty and cognitive level are as recorded in the bank. A blank or unrecognised value would appear as "unknown"; none do in the current bank.',
  ];
  ws.getRow(r).getCell(2).value = 'Notes';
  ws.getRow(r).getCell(2).font = { size: 11, bold: true, color: { argb: INK } };
  r += 1;
  for (const n of notes) {
    const cell = ws.getRow(r).getCell(2);
    cell.value = '•  ' + n;
    cell.font = { size: 9, color: { argb: MUTED } };
    cell.alignment = { wrapText: true, vertical: 'top' };
    ws.mergeCells(r, 2, r, 3);
    ws.getRow(r).height = 26;
    r += 1;
  }
}

/* --- Subject Summary --- */
{
  const ws = wb.addWorksheet('Subject Summary');
  const header = [
    'Class', 'Subject', 'Chapters', 'Questions', 'Approved', 'Staged',
    'Target', 'Deficit', 'Chapters meeting',
    'Unassessed formats', 'Questions in them', 'Unassessed share',
    ...TYPES.map(([, l]) => l), ...DIFFS.map(([, l]) => l), ...COGS.map(([, l]) => l),
  ];
  const rows = subjectList.map((s) => {
    const st = suffBySubject.get(`${s.class}/${s.subject_code}`);
    const row = {
      Class: s.class, Subject: s.subject_code, Chapters: s.chapters.size,
      Questions: s.total, Approved: s.approved, Staged: s.staged,
      Target: st?.required ?? 0,
      Deficit: st?.remaining_deficit ?? 0,
      'Chapters meeting': st ? `${st.chapters_meeting}/${st.chapters}` : '—',
      /*
       * Out-of-spec formats the bank holds but the floor does not describe. Shown as a number so a
       * reader cannot mistake "no deficit" for "fully assessed" — these cells carry no target and
       * were never judged.
       */
      'Unassessed formats': st?.unassessed_cells ?? 0,
      'Questions in them': st?.unassessed_questions ?? 0,
      'Unassessed share': st && st.cells > 0
        ? `${((st.unassessed_cells / st.cells) * 100).toFixed(1)}%`
        : '0.0%',
    };
    for (const [code, label] of TYPES) row[label] = s.byType[code]?.total ?? 0;
    for (const [code, label] of DIFFS) row[label] = s.byDiff[code]?.total ?? 0;
    for (const [code, label] of COGS) row[label] = s.byCog[code]?.total ?? 0;
    return row;
  });
  // totals row
  const tot = {
    Class: '', Subject: 'ALL SUBJECTS', Chapters: T.chapters, Questions: T.cell_total,
    Approved: sumCells(subjects, (s) => s.approved), Staged: sumCells(subjects, (s) => s.staged),
    Target: sufficiency.totals.required,
    Deficit: sufficiency.totals.remaining_deficit,
    'Chapters meeting': `${sufficiency.totals.chapters_meeting}/${sufficiency.totals.chapters}`,
  };
  for (const [code, label] of TYPES) tot[label] = sumCells(subjects, (s) => s.byType[code]?.total ?? 0);
  for (const [code, label] of DIFFS) tot[label] = sumCells(subjects, (s) => s.byDiff[code]?.total ?? 0);
  for (const [code, label] of COGS) tot[label] = sumCells(subjects, (s) => s.byCog[code]?.total ?? 0);
  rows.push(tot);

  const end = writeTable(ws, header, rows, 6);
  const last = ws.getRow(end - 1);
  last.font = { bold: true, size: 9 };
  last.eachCell((c) => {
    c.font = { bold: true, size: 9, color: { argb: INK } };
    c.border = { top: { style: 'thin', color: { argb: INK } } };
  });
  styleSheet(ws, {
    title: 'Subject summary — question inventory by type, difficulty, cognitive level',
    subtitle: `${subjectList.length} subjects · ${T.chapters} chapters · ${T.cell_total.toLocaleString()} questions counted`,
    freezeRow: 6,
  });
  ws.columns = header.map((h, i) => ({ width: i === 0 ? 7 : i === 1 ? 13 : Math.max(9, Math.min(15, h.length + 3)) }));
}

/* --- Chapter Summary --- */
{
  const ws = wb.addWorksheet('Chapter Summary');
  const header = [
    'Class', 'Subject', 'Chapter code', 'Chapter', 'Topics', 'Subtopics',
    'Questions', 'Approved', 'Staged',
    'Target', 'Deficit', 'Gap cells', 'Meets floor',
    'WHICH TYPES (gap attribution)', 'UNJUDGED (target not defined)',
    ...TYPES.map(([, l]) => l), ...DIFFS.map(([, l]) => l), ...COGS.map(([, l]) => l),
  ];
  const rows = chapterList.map((c) => {
    const sc = suffByChapter.get(c.chapter_code);
    const row = {
      Class: c.class, Subject: c.subject_code, 'Chapter code': c.chapter_code, Chapter: c.chapter,
      Topics: [...c.topics].filter(Boolean).length, Subtopics: [...c.subtopics].filter(Boolean).length,
      Questions: c.total, Approved: c.approved, Staged: c.staged,
      Target: sc?.required ?? 0,
      Deficit: sc?.remaining_deficit ?? 0,
      'Gap cells': sc?.cells_deficit ?? 0,
      'Meets floor': sc ? (sc.meets_minimum ? 'Yes' : 'No') : '—',
      'WHICH TYPES (gap attribution)': sc ? formatAttribution(attributeGaps(sc)) : '—',
      'UNJUDGED (target not defined)': sc ? formatUndecided(attributeGaps(sc)) : '—',
    };
    for (const [code, label] of TYPES) row[label] = c.byType[code]?.total ?? 0;
    for (const [code, label] of DIFFS) row[label] = c.byDiff[code]?.total ?? 0;
    for (const [code, label] of COGS) row[label] = c.byCog[code]?.total ?? 0;
    return row;
  });
  writeTable(ws, header, rows, 6);
  styleSheet(ws, {
    title: 'Chapter summary — one row per chapter',
    subtitle: `${rows.length} chapters · counts by question type, difficulty and cognitive level`,
    freezeRow: 6,
  });
  ws.columns = header.map((h, i) => ({ width: i === 3 ? 42 : i === 2 ? 18 : i === 1 ? 12 : Math.max(9, Math.min(14, h.length + 3)) }));
  ws.autoFilter = { from: { row: 6, column: 1 }, to: { row: 6 + rows.length, column: header.length } };
}

/* --- Type × Difficulty --- */
{
  const ws = wb.addWorksheet('Type × Difficulty');
  const header = [
    'Class', 'Subject', 'Chapter', 'Type',
    ...DIFFS.map(([, l]) => l), 'Total', 'Approved',
  ];
  const rows = [];
  for (const ct of ctList) {
    const row = {
      Class: ct.class, Subject: ct.subject_code, Chapter: `${ct.chapter_code} · ${ct.chapter}`,
      Type: TYPE_LABEL[ct.type],
    };
    for (const [d, label] of DIFFS) row[label] = ct.byDiff[d]?.total ?? 0;
    row.Total = ct.total;
    row.Approved = ct.approved;
    rows.push(row);
  }
  writeTable(ws, header, rows, 6);
  styleSheet(ws, {
    title: 'Chapter × question type, split by difficulty',
    subtitle: `"How many hard MCQs does this chapter hold?" — ${rows.length} chapter/type combinations. Zeros are shown, not omitted.`,
    freezeRow: 6,
  });
  ws.columns = [{ width: 7 }, { width: 12 }, { width: 46 }, { width: 19 }, { width: 9 }, { width: 10 }, { width: 8 }, { width: 9 }, { width: 10 }];
  ws.autoFilter = { from: { row: 6, column: 1 }, to: { row: 6 + rows.length, column: header.length } };
}

/* --- Type × Cognitive --- */
{
  const ws = wb.addWorksheet('Type × Cognitive');
  const header = ['Class', 'Subject', 'Chapter', 'Type', ...COGS.map(([, l]) => l), 'Total', 'Approved'];
  const rows = [];
  for (const ct of ctList) {
    const row = {
      Class: ct.class, Subject: ct.subject_code, Chapter: `${ct.chapter_code} · ${ct.chapter}`,
      Type: TYPE_LABEL[ct.type],
    };
    for (const [g, label] of COGS) row[label] = ct.byCog[g]?.total ?? 0;
    row.Total = ct.total;
    row.Approved = ct.approved;
    rows.push(row);
  }
  writeTable(ws, header, rows, 6);
  styleSheet(ws, {
    title: 'Chapter × question type, split by cognitive level',
    subtitle: `${rows.length} chapter/type combinations · Understanding / Applying / Analysing`,
    freezeRow: 6,
  });
  ws.columns = [{ width: 7 }, { width: 12 }, { width: 46 }, { width: 19 }, { width: 15 }, { width: 11 }, { width: 12 }, { width: 8 }, { width: 10 }];
  ws.autoFilter = { from: { row: 6, column: 1 }, to: { row: 6 + rows.length, column: header.length } };
}

/* --- Difficulty × Cognitive --- */
{
  const ws = wb.addWorksheet('Difficulty × Cognitive');
  const map = new Map();
  for (const c of cells) {
    const k = `${c.chapter_code}|${normDiff(c.difficulty)}|${normCog(c.cognitive)}`;
    let o = map.get(k);
    if (!o) {
      o = { class: c.class, subject_code: c.subject_code, chapter_code: c.chapter_code, chapter: c.chapter, diff: normDiff(c.difficulty), cog: normCog(c.cognitive), total: 0, approved: 0 };
      map.set(k, o);
    }
    o.total += c.total;
    o.approved += c.approved;
  }
  const header = ['Class', 'Subject', 'Chapter', 'Difficulty', ...COGS.map(([, l]) => l), 'Total', 'Approved'];
  const keys = [...map.values()].sort(
    (a, b) => a.chapter_code.localeCompare(b.chapter_code) || diffOrder(a.diff) - diffOrder(b.diff),
  );
  const byChapterDiff = new Map();
  for (const o of keys) {
    const k = `${o.chapter_code}|${o.diff}`;
    let rec = byChapterDiff.get(k);
    if (!rec) {
      rec = { Class: o.class, Subject: o.subject_code, Chapter: `${o.chapter_code} · ${o.chapter}`, Difficulty: DIFF_LABEL[o.diff], Total: 0, Approved: 0 };
      for (const [, l] of COGS) rec[l] = 0;
      byChapterDiff.set(k, rec);
    }
    rec[COG_LABEL[o.cog]] = o.total;
    rec.Total += o.total;
    rec.Approved += o.approved;
  }
  const rows = [...byChapterDiff.values()];
  writeTable(ws, header, rows, 6);
  styleSheet(ws, {
    title: 'Chapter × difficulty × cognitive level',
    subtitle: `${rows.length} rows · the reasoning-demand profile of each chapter`,
    freezeRow: 6,
  });
  ws.columns = [{ width: 7 }, { width: 12 }, { width: 46 }, { width: 11 }, { width: 15 }, { width: 11 }, { width: 12 }, { width: 8 }, { width: 10 }];
  ws.autoFilter = { from: { row: 6, column: 1 }, to: { row: 6 + rows.length, column: header.length } };
}

/* --- Full Cross --- */
{
  const ws = wb.addWorksheet('Full Cross');
  const header = ['Class', 'Subject', 'Chapter', 'Topic', 'Subtopic', 'Type', 'Difficulty', 'Cognitive', 'Marks', 'Questions', 'Approved', 'Staged'];
  const rows = [...fullCross.values()]
    .sort(
      (a, b) =>
        a.chapter_code.localeCompare(b.chapter_code) ||
        typeOrder(a.type) - typeOrder(b.type) ||
        diffOrder(a.diff) - diffOrder(b.diff) ||
        cogOrder(a.cog) - cogOrder(b.cog),
    )
    .map((f) => ({
      Class: f.class,
      Subject: f.subject_code,
      Chapter: f.chapter_code,
      Topic: f.topic ?? '',
      Subtopic: f.subtopic ?? '',
      Type: TYPE_LABEL[f.type],
      Difficulty: DIFF_LABEL[f.diff],
      Cognitive: COG_LABEL[f.cog],
      Marks: Object.entries(f.marks).map(([m, n]) => `${m}m×${n}`).join(', '),
      Questions: f.total,
      Approved: f.approved,
      Staged: f.staged,
    }));
  writeTable(ws, header, rows, 6);
  styleSheet(ws, {
    title: 'Full cross — every observed combination, nothing rolled up',
    subtitle: `${rows.length} rows · chapter × topic × subtopic × type × difficulty × cognitive × marks`,
    freezeRow: 6,
  });
  ws.columns = [{ width: 7 }, { width: 12 }, { width: 18 }, { width: 34 }, { width: 34 }, { width: 19 }, { width: 10 }, { width: 14 }, { width: 18 }, { width: 10 }, { width: 10 }, { width: 9 }];
  ws.autoFilter = { from: { row: 6, column: 1 }, to: { row: 6 + rows.length, column: header.length } };
}

const path = join(OUT, 'Chapter_Inventory_All_Subjects.xlsx');
await wb.xlsx.writeFile(path);
console.log(`written ${path}`);

/* ------------------------------ markdown digest ----------------------------- */

const L = [];
L.push('# Chapter-wise question inventory — type × difficulty × cognitive level\n');
L.push(`${T.subjects} subjects · ${T.chapters} chapters · **${T.cell_total.toLocaleString()} questions counted** (${T.excluded} quarantined rows excluded)\n`);

L.push('## By subject\n');
L.push('| Class | Subject | Chapters | Questions | Approved | ' + TYPES.map(([, l]) => l).join(' | ') + ' | Easy | Medium | Hard | Und | Appl | Anl |');
L.push('|---|---|---:|---:|---:|' + TYPES.map(() => '---:').join('|') + '|---:|---:|---:|---:|---:|---:|');
for (const s of subjectList) {
  L.push(
    `| ${s.class} | ${s.subject_code} | ${s.chapters.size} | ${s.total.toLocaleString()} | ${s.approved.toLocaleString()} | ` +
      TYPES.map(([c]) => (s.byType[c]?.total ?? 0).toLocaleString()).join(' | ') +
      ' | ' + DIFFS.map(([c]) => (s.byDiff[c]?.total ?? 0).toLocaleString()).join(' | ') +
      ' | ' + COGS.map(([c]) => (s.byCog[c]?.total ?? 0).toLocaleString()).join(' | ') + ' |',
  );
}
L.push('');

/* per-type totals across the whole bank, split by difficulty */
L.push('## By question type — difficulty profile\n');
L.push('| Type | Total | Easy | Medium | Hard | % hard |');
L.push('|---|---:|---:|---:|---:|---:|');
for (const [code, label] of TYPES) {
  const recs = ctList.filter((x) => x.type === code);
  const t = recs.reduce((a, x) => a + x.total, 0);
  const e = recs.reduce((a, x) => a + (x.byDiff.easy?.total ?? 0), 0);
  const m = recs.reduce((a, x) => a + (x.byDiff.medium?.total ?? 0), 0);
  const h = recs.reduce((a, x) => a + (x.byDiff.hard?.total ?? 0), 0);
  L.push(`| **${label}** \`${code}\` | ${t.toLocaleString()} | ${e.toLocaleString()} | ${m.toLocaleString()} | ${h.toLocaleString()} | ${((h / t) * 100).toFixed(0)}% |`);
}
L.push('');

L.push('## By question type — cognitive profile\n');
L.push('| Type | Total | Understanding | Applying | Analysing |');
L.push('|---|---:|---:|---:|---:|');
for (const [code, label] of TYPES) {
  const recs = ctList.filter((x) => x.type === code);
  const t = recs.reduce((a, x) => a + x.total, 0);
  const u = recs.reduce((a, x) => a + (x.byCog.und?.total ?? 0), 0);
  const ap = recs.reduce((a, x) => a + (x.byCog.appl?.total ?? 0), 0);
  const an = recs.reduce((a, x) => a + (x.byCog.anl?.total ?? 0), 0);
  L.push(`| **${label}** \`${code}\` | ${t.toLocaleString()} | ${u.toLocaleString()} | ${ap.toLocaleString()} | ${an.toLocaleString()} |`);
}
L.push('');
L.push(`Full data: \`Chapter_Inventory_All_Subjects.xlsx\` (6 sheets) and 4 CSVs in \`${OUT}\`.\n`);

writeFileSync(join(OUT, 'chapter-inventory.md'), L.join('\n'));
console.log(`written ${join(OUT, 'chapter-inventory.md')}`);

/* ---------------------------------------------------------------------------------
 * Additional coverage dimensions required by the specification.
 *
 * These are tracked INDEPENDENTLY of the inventory floor. None of them is a multiplier:
 * the floor is counted once per type × difficulty, and these dimensions identify
 * distribution gaps inside that inventory.
 * ------------------------------------------------------------------------------- */

/* 5. Applicability status per chapter × type × difficulty — the four required states. */
{
  const STATE_LABEL = {
    applicable: 'Applicable',
    not_applicable: 'Not Applicable',
    pending_review: 'Pending Review',
    target_not_defined: 'Target Not Defined',
  };
  const rows = [];
  for (const s of sufficiency.subjects) {
    for (const ch of s.chapters) {
      for (const g of [...ch.gaps, ...ch.pending, ...ch.not_applicable, ...ch.target_undefined]) {
        rows.push({
          class: g.class,
          subject_code: g.subject_code,
          chapter_code: g.chapter_code,
          chapter: g.chapter ?? '',
          question_type: TYPE_LABEL[g.question_type] ?? g.question_type,
          marks: g.marks,
          difficulty: DIFF_LABEL[g.difficulty] ?? g.difficulty,
          applicability: STATE_LABEL[g.state] ?? g.state,
          per_paper: g.exam_requirement ?? '',
          required: g.required ?? '',
          approved: g.approved,
          staged: g.staged,
          deficit: g.remaining_deficit ?? '',
          cognitive_present: Object.keys(g.cognitive_distribution ?? {})
            .map((c) => COG_LABEL[c] ?? c)
            .join(', ') || 'none',
          evidence_tier: g.evidence_tier,
          reason: g.evidence_reason,
        });
      }
    }
  }
  const h = ['class', 'subject_code', 'chapter_code', 'chapter', 'question_type', 'marks', 'difficulty', 'applicability', 'per_paper', 'required', 'approved', 'staged', 'deficit', 'cognitive_present', 'evidence_tier', 'reason'];
  writeFileSync(join(OUT, 'applicability-status.csv'), toCsv(h, rows));

  /* workbook sheet */
  const ws = wb.addWorksheet('Applicability');
  const header = ['Class', 'Subject', 'Chapter', 'Type', 'Marks', 'Difficulty', 'Status', 'Per paper', 'Required', 'Approved', 'Staged', 'Deficit', 'Cognitive present', 'Evidence'];
  const wrows = rows.map((r) => ({
    Class: r.class, Subject: r.subject_code, Chapter: `${r.chapter_code} · ${r.chapter}`,
    Type: r.question_type, Marks: r.marks, Difficulty: r.difficulty, Status: r.applicability,
    'Per paper': r.per_paper === '' ? '—' : r.per_paper,
    Required: r.required === '' ? '—' : r.required,
    Approved: r.approved, Staged: r.staged,
    Deficit: r.deficit === '' ? '—' : r.deficit,
    'Cognitive present': r.cognitive_present, Evidence: r.evidence_tier,
  }));
  writeTable(ws, header, wrows, 6);
  styleSheet(ws, {
    title: 'Applicability status — every evaluated combination',
    subtitle: `${wrows.length} rows · Applicable / Not Applicable / Pending Review / Target Not Defined · Not Applicable is excluded from all deficit arithmetic`,
    freezeRow: 6,
  });
  ws.columns = [{ width: 7 }, { width: 12 }, { width: 44 }, { width: 19 }, { width: 8 }, { width: 10 }, { width: 18 }, { width: 9 }, { width: 9 }, { width: 9 }, { width: 8 }, { width: 8 }, { width: 22 }, { width: 18 }];
  ws.autoFilter = { from: { row: 6, column: 1 }, to: { row: 6 + wrows.length, column: header.length } };
  console.log(`applicability rows: ${rows.length}`);
}

/* 6. Marks distribution per chapter × type, from the bank. */
{
  const map = new Map();
  for (const c of cells) {
    const k = `${c.chapter_code}|${c.question_type}|${Number(c.marks)}`;
    const o = map.get(k) ?? {
      class: c.class, subject_code: c.subject_code, chapter_code: c.chapter_code, chapter: c.chapter,
      type: normType(c.question_type), marks: Number(c.marks), total: 0, approved: 0,
    };
    o.total += c.total;
    o.approved += c.approved;
    map.set(k, o);
  }
  const rows = [...map.values()].sort(
    (a, b) => a.chapter_code.localeCompare(b.chapter_code) || typeOrder(a.type) - typeOrder(b.type) || a.marks - b.marks,
  );
  const h = ['class', 'subject_code', 'chapter_code', 'chapter', 'question_type', 'marks', 'questions', 'approved'];
  writeFileSync(
    join(OUT, 'marks-distribution.csv'),
    toCsv(h, rows.map((r) => ({ ...r, question_type: TYPE_LABEL[r.type] }))),
  );

  const ws = wb.addWorksheet('Marks Distribution');
  const header = ['Class', 'Subject', 'Chapter', 'Type', 'Marks', 'Questions', 'Approved'];
  writeTable(ws, header, rows.map((r) => ({
    Class: r.class, Subject: r.subject_code, Chapter: `${r.chapter_code} · ${r.chapter}`,
    Type: TYPE_LABEL[r.type], Marks: r.marks, Questions: r.total, Approved: r.approved,
  })), 6);
  styleSheet(ws, {
    title: 'Marks distribution — chapter × type × marks',
    subtitle: `${rows.length} rows · how each format's inventory is spread across marks values`,
    freezeRow: 6,
  });
  ws.columns = [{ width: 7 }, { width: 12 }, { width: 46 }, { width: 19 }, { width: 8 }, { width: 11 }, { width: 10 }];
  ws.autoFilter = { from: { row: 6, column: 1 }, to: { row: 6 + rows.length, column: header.length } };
  console.log(`marks distribution rows: ${rows.length}`);
}

/* 7. Topic / subtopic coverage with canonical Subtopic IDs. */
{
  const map = new Map();
  for (const c of cells) {
    const sid = c.subtopic_id ?? '';
    const k = `${c.chapter_code}|${sid || '(none)'}`;
    const o = map.get(k) ?? {
      class: c.class, subject_code: c.subject_code, chapter_code: c.chapter_code, chapter: c.chapter,
      topic: c.topic ?? '', subtopic_id: sid, subtopic: c.subtopic ?? '',
      total: 0, approved: 0, types: new Set(), diffs: new Set(),
    };
    o.total += c.total;
    o.approved += c.approved;
    if (c.question_type) o.types.add(c.question_type);
    if (c.difficulty) o.diffs.add(c.difficulty);
    map.set(k, o);
  }
  const rows = [...map.values()].sort(
    (a, b) => a.chapter_code.localeCompare(b.chapter_code) || a.subtopic_id.localeCompare(b.subtopic_id),
  );
  const h = ['class', 'subject_code', 'chapter_code', 'chapter', 'topic', 'subtopic_id', 'subtopic', 'questions', 'approved', 'question_types', 'difficulty_levels'];
  writeFileSync(
    join(OUT, 'subtopic-coverage.csv'),
    toCsv(h, rows.map((r) => ({
      ...r,
      question_types: [...r.types].sort().join(' '),
      difficulty_levels: [...r.diffs].sort().join(' '),
    }))),
  );

  /* Flag subtopics that hold no approved question — distribution gaps, never new demand. */
  const empty = rows.filter((r) => r.approved === 0);
  const ws = wb.addWorksheet('Subtopic Coverage');
  const header = ['Class', 'Subject', 'Chapter', 'Topic', 'Subtopic ID', 'Subtopic', 'Questions', 'Approved', 'Types present', 'Difficulties present', 'Status'];
  writeTable(ws, header, rows.map((r) => ({
    Class: r.class, Subject: r.subject_code, Chapter: `${r.chapter_code} · ${r.chapter}`,
    Topic: r.topic, 'Subtopic ID': r.subtopic_id || '—', Subtopic: r.subtopic || '—',
    Questions: r.total, Approved: r.approved,
    'Types present': [...r.types].sort().join(', '),
    'Difficulties present': [...r.diffs].sort().join(', '),
    Status: r.approved === 0 ? 'No approved questions' : 'Populated',
  })), 6);
  styleSheet(ws, {
    title: 'Topic and subtopic coverage — canonical Subtopic IDs',
    subtitle: `${rows.length} subtopics · ${empty.length} hold no approved question · identifiers come from the database, never generated`,
    freezeRow: 6,
  });
  ws.columns = [{ width: 7 }, { width: 12 }, { width: 40 }, { width: 30 }, { width: 20 }, { width: 38 }, { width: 10 }, { width: 10 }, { width: 24 }, { width: 20 }, { width: 20 }];
  ws.autoFilter = { from: { row: 6, column: 1 }, to: { row: 6 + rows.length, column: header.length } };
  console.log(`subtopics: ${rows.length} (${empty.length} with no approved question)`);
}

/* Re-write the workbook now the extra sheets exist (the earlier write is superseded). */
await wb.xlsx.writeFile(path);
console.log(`re-written ${path} with ${wb.worksheets.length} sheets`);

/* ---------------------------------------------------------------------------------
 * GAP SHEETS — the deficits themselves, which is what the reader opens the file for.
 * ------------------------------------------------------------------------------- */

const STATE_LABEL = {
  applicable: 'Applicable',
  not_applicable: 'Not Applicable',
  pending_review: 'Pending Review',
  target_not_defined: 'Target Not Defined',
};

const allCells = [];
for (const subj of sufficiency.subjects) {
  for (const ch of subj.chapters) {
    for (const [bucket, arr] of [
      ['deficit', ch.gaps],
      ['met', ch.gaps],
      ['pending', ch.pending],
      ['not_applicable', ch.not_applicable],
      ['target_not_defined', ch.target_undefined],
    ]) {
      for (const g of arr) {
        if (bucket === 'met' && (g.remaining_deficit ?? 0) > 0) continue;
        if (bucket === 'deficit' && (g.remaining_deficit ?? 0) <= 0) continue;
        allCells.push({ ...g, bucket });
      }
    }
  }
}

const deficits = allCells.filter((g) => g.bucket === 'deficit');

/* 8. Gaps — every cell that is short, one row each. */
{
  const h = [
    'priority', 'class', 'subject_code', 'chapter_code', 'chapter', 'question_type', 'marks',
    'difficulty', 'per_paper', 'target', 'approved', 'staged', 'deficit', 'pipeline_deficit',
    'cognitive_present', 'evidence_tier', 'reason', 'gap_id',
  ];
  const rows = deficits
    .sort((a, b) => a.priority.localeCompare(b.priority) || b.deficit - a.deficit)
    .map((g) => ({
      priority: g.priority,
      class: g.class,
      subject_code: g.subject_code,
      chapter_code: g.chapter_code,
      chapter: g.chapter ?? '',
      question_type: TYPE_LABEL[g.question_type] ?? g.question_type,
      marks: g.marks,
      difficulty: DIFF_LABEL[g.difficulty] ?? g.difficulty,
      per_paper: g.exam_requirement ?? '',
      target: g.required ?? '',
      approved: g.approved,
      staged: g.staged,
      deficit: g.remaining_deficit,
      pipeline_deficit: g.pipeline_deficit,
      cognitive_present: Object.keys(g.cognitive_distribution ?? {}).map((c) => COG_LABEL[c] ?? c).join(', ') || 'none',
      evidence_tier: g.evidence_tier,
      reason: g.evidence_reason,
      gap_id: g.gap_id,
    }));
  writeFileSync(join(OUT, 'gaps.csv'), toCsv(h, rows));

  const ws = wb.addWorksheet('Gaps');
  const header = ['Priority', 'Class', 'Subject', 'Chapter', 'Type', 'Marks', 'Difficulty', 'Per paper', 'Target', 'Approved', 'Staged', 'Deficit', 'Pipeline', 'Cognitive present', 'Evidence', 'Reason'];
  writeTable(ws, header, rows.map((r) => ({
    Priority: r.priority, Class: r.class, Subject: r.subject_code,
    Chapter: `${r.chapter_code} · ${r.chapter}`, Type: r.question_type, Marks: r.marks,
    Difficulty: r.difficulty, 'Per paper': r.per_paper, Target: r.target,
    Approved: r.approved, Staged: r.staged, Deficit: r.deficit, Pipeline: r.pipeline_deficit,
    'Cognitive present': r.cognitive_present, Evidence: r.evidence_tier, Reason: r.reason,
  })), 6);
  styleSheet(ws, {
    title: 'Gaps — every combination short of its minimum inventory',
    subtitle: `${rows.length} gap cells · total deficit ${deficits.reduce((a, g) => a + (g.remaining_deficit ?? 0), 0).toLocaleString()} questions · Deficit = MAX(0, Target − Approved); staged never counts`,
    freezeRow: 6,
  });
  ws.columns = [{ width: 8 }, { width: 7 }, { width: 12 }, { width: 42 }, { width: 18 }, { width: 8 }, { width: 10 }, { width: 9 }, { width: 8 }, { width: 9 }, { width: 8 }, { width: 9 }, { width: 8 }, { width: 20 }, { width: 17 }, { width: 60 }];
  ws.autoFilter = { from: { row: 6, column: 1 }, to: { row: 6 + rows.length, column: header.length } };
  console.log(`gap rows: ${rows.length}, total deficit ${deficits.reduce((a, g) => a + (g.remaining_deficit ?? 0), 0)}`);
}

/* 9. Gap Summary by chapter — one row per chapter, gaps rolled up. */
{
  const byChapter = new Map();
  for (const g of deficits) {
    const o = byChapter.get(g.chapter_code) ?? {
      class: g.class, subject_code: g.subject_code, chapter_code: g.chapter_code,
      chapter: g.chapter ?? '', cells: 0, deficit: 0, p1: 0, types: new Set(), diffs: new Set(),
    };
    o.cells += 1;
    o.deficit += g.remaining_deficit ?? 0;
    if (g.priority === 'P1') o.p1 += 1;
    o.types.add(g.question_type);
    o.diffs.add(g.difficulty);
    byChapter.set(g.chapter_code, o);
  }
  const rows = [...byChapter.values()].sort((a, b) => b.deficit - a.deficit);
  const h = ['class', 'subject_code', 'chapter_code', 'chapter', 'gap_cells', 'p1_cells', 'deficit', 'types_short', 'difficulties_short'];
  writeFileSync(join(OUT, 'gap-summary.csv'), toCsv(h, rows.map((r) => ({
    ...r, types_short: [...r.types].sort().join(' '), difficulties_short: [...r.diffs].sort().join(' '),
  }))));

  const ws = wb.addWorksheet('Gap Summary');
  const header = ['Class', 'Subject', 'Chapter', 'Gap cells', 'P1 cells', 'Deficit', 'Types short', 'Difficulties short'];
  writeTable(ws, header, rows.map((r) => ({
    Class: r.class, Subject: r.subject_code, Chapter: `${r.chapter_code} · ${r.chapter}`,
    'Gap cells': r.cells, 'P1 cells': r.p1, Deficit: r.deficit,
    'Types short': [...r.types].map((t) => TYPE_LABEL[t] ?? t).sort().join(', '),
    'Difficulties short': [...r.diffs].map((d) => DIFF_LABEL[d] ?? d).sort().join(', '),
  })), 6);
  styleSheet(ws, {
    title: 'Gap summary by chapter — worst first',
    subtitle: `${rows.length} chapters with at least one gap · sorted by deficit descending`,
    freezeRow: 6,
  });
  ws.columns = [{ width: 7 }, { width: 12 }, { width: 46 }, { width: 10 }, { width: 9 }, { width: 10 }, { width: 46 }, { width: 26 }];
  ws.autoFilter = { from: { row: 6, column: 1 }, to: { row: 6 + rows.length, column: header.length } };
}

/* 9b. Gap Attribution — the explicit "which format is short" sheet.
   Every row is one actionable unit: chapter × question type × marks × difficulty.
   No chapter-level totals here on purpose: a total cannot tell you what to generate. */
{
  const short = deficits
    .filter((g) => (g.remaining_deficit ?? 0) > 0)
    .sort(
      (a, b) =>
        String(a.chapter_code).localeCompare(String(b.chapter_code)) ||
        a.marks - b.marks ||
        String(a.question_type).localeCompare(String(b.question_type)) ||
        (DIFF_ORDER[a.difficulty] ?? 9) - (DIFF_ORDER[b.difficulty] ?? 9),
    );

  const rowsOut = short.map((g) => ({
    Class: g.class,
    Subject: g.subject_code,
    'Chapter code': g.chapter_code,
    Chapter: g.chapter ?? '',
    'Question type': TYPE_LABEL[g.question_type] ?? g.question_type,
    'Type code': g.question_type,
    Marks: g.marks,
    Difficulty: DIFF_LABEL[g.difficulty] ?? g.difficulty,
    'Questions missing': g.remaining_deficit,
    Priority: g.priority ?? '',
    'Gap id': g.gap_id ?? '',
    'Generate exactly (prompt line)':
      `${g.remaining_deficit} × ${TYPE_LABEL[g.question_type] ?? g.question_type} · ${g.marks} mark · ` +
      `${(DIFF_LABEL[g.difficulty] ?? g.difficulty).toLowerCase()} · ${g.chapter_code} (${g.subject_code}, class ${g.class})`,
  }));

  const ws = wb.addWorksheet('Gap Attribution');
  writeTable(ws, ['Class', 'Subject', 'Chapter code', 'Chapter', 'Question type', 'Type code', 'Marks',
    'Difficulty', 'Questions missing', 'Priority', 'Gap id', 'Generate exactly (prompt line)'], rowsOut, 6);

  const totalMissing = short.reduce((a, g) => a + g.remaining_deficit, 0);
  const byType = new Map();
  for (const g of short) {
    const k = `${g.question_type}|${g.marks}`;
    byType.set(k, (byType.get(k) ?? 0) + g.remaining_deficit);
  }
  const summary = [...byType.entries()]
    .map(([k, n]) => {
      const [t, m] = k.split('|');
      return { t, m: Number(m), n };
    })
    .sort((a, b) => b.n - a.n)
    .map((x) => `${TYPE_LABEL[x.t] ?? x.t} ${x.m}m: ${x.n}`)
    .join(' · ');

  styleSheet(ws, {
    title: 'Gap attribution — every gap names its question type, marks and difficulty',
    subtitle:
      `${rowsOut.length} actionable rows · ${totalMissing} questions missing in total · ` +
      `${new Set(short.map((g) => g.chapter_code)).size} chapters affected   |   ${summary}`,
    freezeRow: 6,
  });
  ws.columns = [{ width: 7 }, { width: 12 }, { width: 13 }, { width: 44 }, { width: 22 }, { width: 10 },
    { width: 7 }, { width: 11 }, { width: 17 }, { width: 9 }, { width: 30 }, { width: 78 }];
  ws.autoFilter = { from: { row: 6, column: 1 }, to: { row: 6 + rowsOut.length, column: 12 } };
}

/* 9c. Type Batches — how much of the deficit one generation pass clears.
   Batching by format matters because 41% of the whole deficit sits in a single one (A_R 1m).
   This sheet answers "what do I generate first, as one coherent job?" without a policy change. */
{
  const batches = typeBatches(deficits);
  const total = batches.reduce((a, b) => a + b.questions, 0);
  const ws = wb.addWorksheet('Type Batches');
  writeTable(ws, ['Pass', 'Question type', 'Marks', 'Questions to generate', 'Gap cells', 'Share of deficit'],
    batches.map((b, i) => ({
      Pass: i + 1,
      'Question type': TYPE_LABEL[b.question_type] ?? b.question_type,
      Marks: b.marks,
      'Questions to generate': b.questions,
      'Gap cells': b.cells,
      'Share of deficit': `${b.share_pct}%`,
    })), 6);
  const top = batches[0];
  styleSheet(ws, {
    title: 'Type batches — one generation pass per format, largest first',
    subtitle:
      `${batches.length} batches · ${total} questions missing · pass 1 (${TYPE_LABEL[top?.question_type] ?? '—'} ` +
      `${top?.marks ?? ''}m) alone clears ${top?.share_pct ?? 0}% of the whole deficit`,
    freezeRow: 6,
  });
  ws.columns = [{ width: 7 }, { width: 24 }, { width: 8 }, { width: 22 }, { width: 11 }, { width: 17 }];
}

/* 9d. Remedy — is this subject short of content, or short of the right mix?
   Rebalancing and authoring are different jobs with different costs; mixing them in one queue hides
   that distinction. Derived only from approved vs required, both already published. */
{
  const remedies = sufficiency.subjects.map((sub) => classifyRemedy(sub));
  const ws = wb.addWorksheet('Remedy Plan');
  writeTable(ws, ['Class', 'Subject', 'Remedy', 'Deficit', 'Approved', 'Required', 'Surplus',
    'Dominant format', 'Dominant share', 'Why'],
    remedies.map((r) => {
      const sub = sufficiency.subjects.find((x) => x.subject_code === r.subject_code);
      return {
        Class: sub?.class ?? '',
        Subject: r.subject_code,
        Remedy: r.remedy === 'author_new_questions' ? 'AUTHOR NEW QUESTIONS'
          : r.remedy === 'rebalance_format_mix' ? 'REBALANCE FORMAT MIX' : 'NONE — meets floor',
        Deficit: sub?.totals.remaining_deficit ?? 0,
        Approved: sub?.totals.approved ?? 0,
        Required: sub?.totals.required ?? 0,
        Surplus: r.surplus,
        'Dominant format': r.dominant_type ? `${r.dominant_type} (${r.dominant_share_pct}%)` : '—',
        'Dominant share': `${r.dominant_share_pct}%`,
        Why: r.reason,
      };
    }), 6);
  const authoring = remedies.filter((r) => r.remedy === 'author_new_questions');
  styleSheet(ws, {
    title: 'Remedy plan — rebalance vs author',
    subtitle:
      `${authoring.length} subject(s) need questions authored (${authoring.map((r) => r.subject_code).join(', ') || 'none'}) · ` +
      `the rest are distribution problems, not missing content`,
    freezeRow: 6,
  });
  ws.columns = [{ width: 7 }, { width: 12 }, { width: 26 }, { width: 9 }, { width: 10 }, { width: 10 },
    { width: 9 }, { width: 20 }, { width: 15 }, { width: 90 }];
}

/* 10. Generation Plan — what to generate, in priority order. */
{
  const h = [
    'priority', 'class', 'subject_code', 'chapter_code', 'chapter', 'question_type', 'marks',
    'difficulty', 'questions_to_generate', 'cognitive_mix_needed', 'gap_id',
  ];
  const rows = sequenceGaps(deficits)
    .map((g) => {
      const present = g.cognitive_distribution ?? {};
      const missing = ['und', 'appl', 'anl'].filter((c) => (present[c] ?? 0) === 0);
      return {
        priority: g.priority,
        class: g.class,
        subject_code: g.subject_code,
        chapter_code: g.chapter_code,
        chapter: g.chapter ?? '',
        question_type: TYPE_LABEL[g.question_type] ?? g.question_type,
        marks: g.marks,
        difficulty: DIFF_LABEL[g.difficulty] ?? g.difficulty,
        questions_to_generate: g.remaining_deficit,
        cognitive_mix_needed: missing.length ? missing.map((c) => COG_LABEL[c] ?? c).join(', ') : 'all levels present',
        gap_id: g.gap_id,
      };
    });
  writeFileSync(join(OUT, 'generation-plan.csv'), toCsv(h, rows));

  const ws = wb.addWorksheet('Generation Plan');
  const header = ['Priority', 'Class', 'Subject', 'Chapter', 'Type', 'Marks', 'Difficulty', 'Generate', 'Cognitive mix needed'];
  writeTable(ws, header, rows.map((r) => ({
    Priority: r.priority, Class: r.class, Subject: r.subject_code,
    Chapter: `${r.chapter_code} · ${r.chapter}`, Type: r.question_type, Marks: r.marks,
    Difficulty: r.difficulty, Generate: r.questions_to_generate, 'Cognitive mix needed': r.cognitive_mix_needed,
  })), 6);
  styleSheet(ws, {
    title: 'Generation plan — exact question counts by cell',
    subtitle: `${rows.length} cells · ${rows.reduce((a, r) => a + r.questions_to_generate, 0).toLocaleString()} questions in total · "Cognitive mix needed" is distribution guidance, not extra demand`,
    freezeRow: 6,
  });
  ws.columns = [{ width: 8 }, { width: 7 }, { width: 12 }, { width: 46 }, { width: 18 }, { width: 8 }, { width: 10 }, { width: 10 }, { width: 30 }];
  ws.autoFilter = { from: { row: 6, column: 1 }, to: { row: 6 + rows.length, column: header.length } };
}

/* 11. All combinations — every evaluated cell with its applicability state. */
{
  const rows = allCells
    .sort((a, b) => a.chapter_code.localeCompare(b.chapter_code) || a.question_type.localeCompare(b.question_type) || a.marks - b.marks || String(a.difficulty).localeCompare(String(b.difficulty)))
    .map((g) => ({
      state: STATE_LABEL[g.state] ?? g.state,
      class: g.class,
      subject_code: g.subject_code,
      chapter_code: g.chapter_code,
      chapter: g.chapter ?? '',
      question_type: TYPE_LABEL[g.question_type] ?? g.question_type,
      marks: g.marks,
      difficulty: DIFF_LABEL[g.difficulty] ?? g.difficulty,
      target: g.required ?? '',
      approved: g.approved,
      staged: g.staged,
      deficit: g.remaining_deficit ?? '',
      outcome: g.bucket === 'met' ? 'Met' : g.bucket === 'deficit' ? 'Deficit' : STATE_LABEL[g.state] ?? g.state,
      reason: g.evidence_reason,
    }));
  const h = ['state', 'outcome', 'class', 'subject_code', 'chapter_code', 'chapter', 'question_type', 'marks', 'difficulty', 'target', 'approved', 'staged', 'deficit', 'reason'];
  writeFileSync(join(OUT, 'all-combinations.csv'), toCsv(h, rows));

  const ws = wb.addWorksheet('All Combinations');
  const header = ['Outcome', 'Class', 'Subject', 'Chapter', 'Type', 'Marks', 'Difficulty', 'Target', 'Approved', 'Staged', 'Deficit'];
  writeTable(ws, header, rows.map((r) => ({
    Outcome: r.outcome, Class: r.class, Subject: r.subject_code,
    Chapter: `${r.chapter_code} · ${r.chapter}`, Type: r.question_type, Marks: r.marks,
    Difficulty: r.difficulty, Target: r.target === '' ? '—' : r.target,
    Approved: r.approved, Staged: r.staged, Deficit: r.deficit === '' ? '—' : r.deficit,
  })), 6);
  styleSheet(ws, {
    title: 'All evaluated combinations — the full applicability picture',
    subtitle: `${rows.length} rows · Met / Deficit / Pending Review / Not Applicable / Target Not Defined`,
    freezeRow: 6,
  });
  ws.columns = [{ width: 20 }, { width: 7 }, { width: 12 }, { width: 44 }, { width: 18 }, { width: 8 }, { width: 10 }, { width: 8 }, { width: 9 }, { width: 8 }, { width: 8 }];
  ws.autoFilter = { from: { row: 6, column: 1 }, to: { row: 6 + rows.length, column: header.length } };
}

await wb.xlsx.writeFile(path);
console.log(`final workbook: ${wb.worksheets.length} sheets -> ${path}`);
