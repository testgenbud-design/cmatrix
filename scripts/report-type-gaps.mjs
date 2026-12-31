#!/usr/bin/env node
/**
 * Gap report by question type, across the six CBSE formats.
 *
 *   npx vite-node scripts/report-sufficiency.mjs   # writes /tmp/sufficiency.json
 *   node scripts/report-type-gaps.mjs              # writes type-gaps.json + type-gaps.md
 *
 * Answers one question per type: how much of the demand for this format is met, and in how many
 * chapters is it entirely absent. Quarantined rows (73) are already excluded from the substrate,
 * so nothing here counts them.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const sufficiency = JSON.parse(readFileSync('/tmp/sufficiency.json', 'utf8'));
const exclusions = JSON.parse(readFileSync('data/excluded-questions.json', 'utf8'));

const TYPES = [
  ['MCQ', 'MCQ'],
  ['A_R', 'Assertion–Reason'],
  ['VSA', 'Very Short Answer'],
  ['SA', 'Short Answer'],
  ['LA', 'Long Answer'],
  ['C_S', 'Case-Based'],
];

/** Fold every applicable gap cell into per-type totals. */
const agg = {};
for (const [code, label] of TYPES) {
  agg[code] = {
    code,
    label,
    required: 0,
    approved: 0,
    staged: 0,
    remaining_deficit: 0,
    pipeline_deficit: 0,
    gap_cells: 0,
    // chapter-level presence
    chapters_with_demand: new Set(),
    chapters_with_zero_approved: new Set(),
    chapters_meeting: new Set(),
    // marks distribution of the demand
    marksDemand: {},
    // cells that exist in the bank at all, by mark value
    absent_marks: new Set(),
  };
}

const perChapter = [];

for (const subj of sufficiency.subjects) {
  for (const ch of subj.chapters) {
    const rec = {
      class: ch.class,
      subject_code: ch.subject_code,
      chapter_code: ch.chapter_code,
      chapter: ch.chapter,
      byType: {},
    };

    // Walk every evaluated pair cell: gaps (deficit), pending, and not-applicable all describe demand.
    const allCells = [...ch.gaps, ...ch.pending];
    for (const cell of allCells) {
      const a = agg[cell.question_type];
      if (!a) continue;
      const t = (rec.byType[cell.question_type] ??= { required: 0, approved: 0, deficit: 0, cells: 0, marks: new Set() });
      a.required += cell.required ?? 0;
      a.approved += cell.approved ?? 0;
      a.staged += cell.staged ?? 0;
      a.remaining_deficit += cell.remaining_deficit ?? 0;
      a.pipeline_deficit += cell.pipeline_deficit ?? 0;
      a.chapters_with_demand.add(ch.chapter_code);

      const mk = String(cell.marks);
      a.marksDemand[mk] = (a.marksDemand[mk] ?? 0) + (cell.required ?? 0);

      t.required += cell.required ?? 0;
      t.approved += cell.approved ?? 0;
      t.deficit += cell.remaining_deficit ?? 0;
      t.cells += 1;
      t.marks.add(mk);
    }

    // Which types have NO demand at all in this chapter (not evaluated as applicable).
    for (const [code] of TYPES) {
      const t = rec.byType[code];
      if (!t) continue;
      if (t.approved === 0 && t.required > 0) agg[code].chapters_with_zero_approved.add(ch.chapter_code);
      if (t.deficit === 0 && t.required > 0) agg[code].chapters_meeting.add(ch.chapter_code);
    }
    if (Object.keys(rec.byType).length) perChapter.push(rec);
  }
}

// Bank presence per type, from the substrate.
const bank = JSON.parse(readFileSync('public/snapshot/cellAggregate.json', 'utf8'));
const bankByType = {};
for (const c of bank.cells) {
  const t = (bankByType[c.question_type] ??= { rows: 0, approved: 0, marks: new Set(), chapters: new Set() });
  t.rows += c.total;
  t.approved += c.approved;
  t.marks.add(String(Number(c.marks)));
  t.chapters.add(c.chapter_code);
}

const out = {
  generated_at: new Date().toISOString(),
  exclusions: { rows: exclusions.counts.total, counts: exclusions.counts },
  types: TYPES.map(([code, label]) => {
    const a = agg[code];
    const b = bankByType[code] ?? { rows: 0, approved: 0, marks: new Set(), chapters: new Set() };
    return {
      code,
      label,
      // demand side
      required: a.required,
      approved_against_demand: a.approved,
      remaining_deficit: a.remaining_deficit,
      pipeline_deficit: a.pipeline_deficit,
      chapters_with_demand: a.chapters_with_demand.size,
      chapters_with_zero_approved: a.chapters_with_zero_approved.size,
      chapters_meeting: a.chapters_meeting.size,
      marks_with_demand: Object.fromEntries(Object.entries(a.marksDemand).sort()),
      // supply side (the whole bank, not just demand cells)
      bank_rows: b.rows,
      bank_approved: b.approved,
      bank_chapters: b.chapters.size,
      bank_marks: [...b.marks].filter((m) => m !== 'NaN').sort((x, y) => Number(x) - Number(y)),
      absent: b.rows === 0,
    };
  }),
  per_chapter: perChapter.map((r) => ({
    ...r,
    byType: Object.fromEntries(
      Object.entries(r.byType).map(([k, v]) => [
        k,
        { required: v.required, approved: v.approved, deficit: v.deficit, cells: v.cells, marks: [...v.marks].sort((x, y) => Number(x) - Number(y)) },
      ]),
    ),
  })),
};

writeFileSync('type-gaps.json', JSON.stringify(out, null, 2));

/* ---------------- markdown ---------------- */
const L = [];
L.push('# Gap analysis by question type — the six CBSE formats\n');
L.push(`Generated ${out.generated_at.slice(0, 19).replace('T', ' ')} · policy v3 · **${exclusions.counts.total} quarantined rows excluded** (${exclusions.counts.MSQ} MSQ, ${exclusions.counts.MCQ} MCQ, ${exclusions.counts.REVIEW} review)\n`);
L.push('Every figure below counts the 73 set-aside rows as zero.\n');

L.push('## Summary\n');
L.push('| Type | Bank rows | Chapters holding it | Marks present | Required | Approved | Deficit | Chapters with zero approved |');
L.push('|---|---:|---:|---|---:|---:|---:|---:|');
for (const t of out.types) {
  const marks = t.absent ? '**none**' : t.bank_marks.join(', ');
  L.push(
    `| **${t.label}** \`${t.code}\` | ${t.bank_rows.toLocaleString()} | ${t.bank_chapters} | ${marks} | ${t.required.toLocaleString()} | ${t.approved_against_demand.toLocaleString()} | **${t.remaining_deficit.toLocaleString()}** | ${t.chapters_with_zero_approved}/${t.chapters_with_demand} |`,
  );
}
L.push('');

const absent = out.types.filter((t) => t.absent);
if (absent.length) {
  L.push('## Formats with no questions in the bank at all\n');
  for (const t of absent) {
    L.push(`- **${t.label}** (\`${t.code}\`) — 0 rows. Required demand: ${t.required.toLocaleString()} across ${t.chapters_with_demand} chapters.`);
  }
  L.push('');
} else {
  L.push('All six CBSE formats have at least one question in the bank.\n');
}

L.push('## Demand by mark value\n');
L.push('| Type | 1 mark | 2 | 3 | 4 | 5 | 6 | 7+ |');
L.push('|---|---:|---:|---:|---:|---:|---:|---:|');
for (const t of out.types) {
  const md = t.marks_with_demand;
  const get = (k) => (md[k] ? md[k].toLocaleString() : '·');
  const big = Object.entries(md)
    .filter(([k]) => Number(k) >= 7)
    .reduce((a, [, v]) => a + v, 0);
  L.push(`| ${t.label} | ${get('1')} | ${get('2')} | ${get('3')} | ${get('4')} | ${get('5')} | ${get('6')} | ${big ? big.toLocaleString() : '·'} |`);
}
L.push('');

writeFileSync('type-gaps.md', L.join('\n') + '\n');

/* ---------------- console ---------------- */
console.log('\nTYPE  bank_rows  chapters  required   approved   deficit  zero-approved');
for (const t of out.types) {
  console.log(
    `${t.code.padEnd(5)} ${String(t.bank_rows).padStart(10)} ${String(t.bank_chapters).padStart(9)} ${String(t.required).padStart(9)} ${String(t.approved_against_demand).padStart(10)} ${String(t.remaining_deficit).padStart(9)} ${String(t.chapters_with_zero_approved + '/' + t.chapters_with_demand).padStart(14)}`,
  );
}
console.log('\nwritten type-gaps.json + type-gaps.md');
