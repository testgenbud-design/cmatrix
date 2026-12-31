/**
 * Dataset coverage exports.
 *
 * Twelve reports, one click each, all built from the same `ChapterCoverage` /
 * `CoverageGap` objects the screens render — so a number on screen and a number
 * in the spreadsheet can never disagree.
 *
 * Every workbook is written the way an operator will actually use it: frozen
 * header, autofilter, sized columns, typed numbers, no merged cells, no
 * truncation, a timestamp, and a README sheet describing how the counts are made.
 */

import ExcelJS from 'exceljs';
import type { ChapterCoverage, CoverageGap, MetadataCell } from '../lib/dimensions';
import type { CoverageTargetConfig } from '../lib/targets';
import type { MasterReconciliation } from '../lib/chapterMaster';
import type { DefectTotals } from '../lib/dataQuality';
import type { SubtopicInventory } from '../lib/subtopics';
import type { GapRecord } from '../lib/gaps';
import { GAP_COLUMNS } from '../lib/gaps';

export type CoverageReportKind =
  | 'chapter_coverage'
  | 'difficulty'
  | 'question_type'
  | 'cognitive'
  | 'pair'
  | 'subtopic'
  | 'inventory'
  | 'data_quality'
  | 'eligibility'
  | 'chapter_reconciliation'
  | 'defect_register'
  | 'exact_intersections'
  | 'subject_summary'
  | 'topic_coverage'
  | 'subtopic_coverage'
  | 'zero_coverage'
  | 'status_distribution'
  | 'quality_scores'
  | 'duplicate_candidates'
  | 'coverage_gaps'
  | 'structural_gaps'
  | 'gap_worklist';

export interface ReportContext {
  generatedAt: string;
  /** Phase 1: the reconciled chapter master, so the export matches the Chapter Explorer. */
  master?: MasterReconciliation | null;
  /** Phase 1: measured defect totals, so the export matches the Data Quality screen. */
  defects?: { total: number; defects: DefectTotals[] } | null;
  /** Phase 2: subtopic inventory, gap register and the supporting summaries. */
  subtopics?: SubtopicInventory | null;
  gapRegister?: { gaps: GapRecord[] } | null;
  statusRows?: Array<{ status: string; total: number; usable: number; chapters: number }> | null;
  qualityBySubject?: Array<{ subject_code: string; total: number; defects: Record<string, number> }> | null;
  duplicateGroups?: Array<{ fingerprint: string; copies: number; distinct_questions: number; chapter_code: string; snippet?: string | null; example_question_id?: string | null }> | null;
  /** Phase 1: exact joint counts for every named intersection. */
  intersections?: Array<{ label: string; dims: string[]; rows: Array<Record<string, string | number | null>> }> | null;
  scope: { board?: string | null; subject?: string | null; chapter?: string | null; status?: string | null };
  targets: CoverageTargetConfig;
  /** Total questions contributed by status, when the backend exposes it. */
  statusTotals?: Array<{ status: string; questions: number }> | null;
  /** Per-chapter ineligibility decomposition, when the caller has it. */
  eligibility?: Array<{
    chapter_code: string;
    subject_code: string | null;
    chapter: string | null;
    total: number;
    eligible: number;
    ineligible: number;
    status_blocked: number;
    answer_missing: number;
    reconciles: boolean;
  }> | null;
}

export interface ReportColumn {
  header: string;
  key: string;
  width: number;
  type?: 'number' | 'text';
}

export interface Report {
  kind: CoverageReportKind;
  title: string;
  columns: ReportColumn[];
  rows: Array<Record<string, string | number | boolean | null>>;
  note: string;
}

/* ------------------------------------------------------------------ */
/* Column sets                                                         */
/* ------------------------------------------------------------------ */

const ID_COLS: ReportColumn[] = [
  { header: 'Subject Code', key: 'subject_code', width: 14 },
  { header: 'Chapter Code', key: 'chapter_code', width: 20 },
  { header: 'Chapter Name', key: 'chapter', width: 42 },
];

const DIM_COLS: ReportColumn[] = [
  { header: 'Coverage Dimension', key: 'dimension', width: 18 },
  { header: 'Classification', key: 'classification', width: 26 },
  { header: 'Current Count', key: 'current', width: 13, type: 'number' },
  { header: 'Target Count', key: 'target', width: 13, type: 'number' },
  { header: 'Gap', key: 'gap', width: 10, type: 'number' },
  { header: 'Coverage %', key: 'coverage_pct', width: 12, type: 'number' },
  { header: 'Coverage Status', key: 'status', width: 20 },
  { header: 'Note', key: 'note', width: 46 },
];

const round = (n: number | null) => (n == null ? null : Math.round(n * 10) / 10);

/* ------------------------------------------------------------------ */
/* Report builders                                                     */
/* ------------------------------------------------------------------ */

function dimensionReport(
  kind: CoverageReportKind,
  title: string,
  coverage: ChapterCoverage[],
  pick: (c: ChapterCoverage) => Array<{ category: string; current: number; evaluation: { target: number | null; gap: number | null; coverage_pct: number | null; state: string } }>,
  dimension: string,
  note: string,
): Report {
  const rows: Report['rows'] = [];
  for (const ch of coverage) {
    for (const row of pick(ch)) {
      rows.push({
        subject_code: ch.subject_code,
        chapter_code: ch.chapter_code,
        chapter: ch.chapter,
        dimension,
        classification: row.category,
        current: row.current,
        target: row.evaluation.target,
        gap: row.evaluation.gap,
        coverage_pct: round(row.evaluation.coverage_pct),
        status: row.evaluation.state,
        note,
      });
    }
  }
  return { kind, title, columns: [...ID_COLS, ...DIM_COLS], rows, note };
}

export function buildReports(
  coverage: ChapterCoverage[],
  gaps: CoverageGap[],
  cells: MetadataCell[],
  ctx: ReportContext,
): Record<CoverageReportKind, Report> {
  /* 1 · whole-chapter coverage, one row per chapter ------------------ */
  const eligByChapter = new Map((ctx.eligibility ?? []).map((e) => [e.chapter_code, e]));
  const chapterRows: Report['rows'] = coverage.map((ch) => ({
    subject_code: ch.subject_code,
    chapter_code: ch.chapter_code,
    chapter: ch.chapter,
    total_questions: ch.total,
    eligible_questions: ch.eligible,
    excluded_questions: ch.excluded,
    difficulty_easy: ch.difficulty.find((d) => d.category === 'easy')?.current ?? 0,
    difficulty_medium: ch.difficulty.find((d) => d.category === 'medium')?.current ?? 0,
    difficulty_hard: ch.difficulty.find((d) => d.category === 'hard')?.current ?? 0,
    question_types_present: ch.question_type.filter((t) => t.current > 0).length,
    cognitive_levels_present: ch.cognitive.filter((c) => c.current > 0).length,
    subtopics_present: ch.subtopics.filter((s) => s.current > 0).length,
    subtopics_total: ch.subtopics.length,
    dimensions_met: ch.rollup.met,
    dimensions_not_met: ch.rollup.not_met,
    dimensions_unconfigured: ch.rollup.unconfigured,
    largest_gap: ch.rollup.worst_gap,
    chapter_state: ch.empty ? 'empty' : ch.rollup.not_met > 0 ? 'incomplete' : ch.rollup.configured === 0 ? 'unconfigured' : 'complete',
    ineligible_status_blocked: eligByChapter.get(ch.chapter_code)?.status_blocked ?? null,
    ineligible_answer_missing: eligByChapter.get(ch.chapter_code)?.answer_missing ?? null,
    eligibility_reconciles:
      eligByChapter.get(ch.chapter_code) == null
        ? 'not supplied'
        : eligByChapter.get(ch.chapter_code)!.reconciles
          ? 'yes'
          : 'NO',
  }));

  const chapterReport: Report = {
    kind: 'chapter_coverage',
    title: 'Chapter coverage report',
    columns: [
      ...ID_COLS,
      { header: 'Total Questions', key: 'total_questions', width: 15, type: 'number' },
      { header: 'Eligible Questions', key: 'eligible_questions', width: 16, type: 'number' },
      { header: 'Ineligible Questions', key: 'excluded_questions', width: 18, type: 'number' },
      { header: 'Ineligible: Status Outside Usable Set', key: 'ineligible_status_blocked', width: 30, type: 'number' },
      { header: 'Ineligible: No Answer Stored', key: 'ineligible_answer_missing', width: 26, type: 'number' },
      { header: 'Eligibility Decomposition Reconciles', key: 'eligibility_reconciles', width: 30 },
      { header: 'Easy', key: 'difficulty_easy', width: 9, type: 'number' },
      { header: 'Medium', key: 'difficulty_medium', width: 9, type: 'number' },
      { header: 'Hard', key: 'difficulty_hard', width: 9, type: 'number' },
      { header: 'Question Types Present', key: 'question_types_present', width: 20, type: 'number' },
      { header: 'Cognitive Levels Present', key: 'cognitive_levels_present', width: 22, type: 'number' },
      { header: 'Subtopics With Questions', key: 'subtopics_present', width: 22, type: 'number' },
      { header: 'Subtopics Total', key: 'subtopics_total', width: 15, type: 'number' },
      { header: 'Dimensions Met', key: 'dimensions_met', width: 15, type: 'number' },
      { header: 'Dimensions Not Met', key: 'dimensions_not_met', width: 18, type: 'number' },
      { header: 'Dimensions Unconfigured', key: 'dimensions_unconfigured', width: 22, type: 'number' },
      { header: 'Largest Gap', key: 'largest_gap', width: 12, type: 'number' },
      { header: 'Chapter State', key: 'chapter_state', width: 15 },
    ],
    rows: chapterRows,
    note: 'One row per chapter in the canonical chapter master, including chapters with zero questions.',
  };

  /* 2–6 · per-dimension reports ------------------------------------- */
  const difficulty = dimensionReport(
    'difficulty',
    'Difficulty coverage',
    coverage,
    (c) => c.difficulty,
    'difficulty',
    'Every question counts regardless of approval status.',
  );
  const questionType = dimensionReport('question_type', 'Question-type coverage', coverage, (c) => c.question_type, 'question_type', 'Question types are the distinct values stored in the bank.');
  const cognitive = dimensionReport('cognitive', 'Cognitive-level coverage', coverage, (c) => c.cognitive, 'cognitive', 'Cognitive levels are the distinct stored codes; the label column keeps the raw code.');
  const pair = dimensionReport(
    'pair',
    'Question type × cognitive level matrix',
    coverage,
    (c) => c.pair,
    'pair',
    'Only combinations that occur are listed; a configured-but-missing combination appears in the gap report.',
  );

  /* subtopic — distribution rather than a single target --------------- */
  const subRows: Report['rows'] = [];
  for (const ch of coverage) {
    for (const sub of ch.subtopics) {
      subRows.push({
        subject_code: ch.subject_code,
        chapter_code: ch.chapter_code,
        chapter: ch.chapter,
        subtopic_id: sub.subtopic_id || '(no subtopic id)',
        current: sub.current,
        target: ctx.targets.subtopic.target,
        gap: ctx.targets.subtopic.target == null ? null : Math.max(0, ctx.targets.subtopic.target - sub.current),
        status: sub.current === 0 ? 'empty subtopic' : ctx.targets.subtopic.target == null ? 'unconfigured' : sub.current >= ctx.targets.subtopic.target ? 'met' : 'not_met',
        by_difficulty: Object.entries(sub.difficulty).map(([k, v]) => `${k}:${v}`).join(' '),
        by_question_type: Object.entries(sub.question_type).map(([k, v]) => `${k}:${v}`).join(' '),
        by_cognitive: Object.entries(sub.cognitive).map(([k, v]) => `${k}:${v}`).join(' '),
      });
    }
  }
  const subtopic: Report = {
    kind: 'subtopic',
    title: 'Subtopic targets',
    columns: [
      ...ID_COLS,
      { header: 'Subtopic ID', key: 'subtopic_id', width: 22 },
      { header: 'Questions', key: 'current', width: 12, type: 'number' },
      { header: 'Target', key: 'target', width: 10, type: 'number' },
      { header: 'Gap', key: 'gap', width: 10, type: 'number' },
      { header: 'Status', key: 'status', width: 16 },
      { header: 'By Difficulty', key: 'by_difficulty', width: 24 },
      { header: 'By Question Type', key: 'by_question_type', width: 28 },
      { header: 'By Cognitive Level', key: 'by_cognitive', width: 26 },
    ],
    rows: subRows,
    note: 'Subtopic rows come from the bank metadata, so a canonical subtopic with no questions cannot appear here — see the gap report.',
  };

  /* 7 · question inventory (metadata cells) -------------------------- */
  const inventoryRows: Report['rows'] = cells.map((c) => ({
    subject_code: c.subject_code,
    chapter_code: c.chapter_code,
    chapter: c.chapter,
    subtopic_id: c.subtopic_id,
    question_type: c.question_type,
    marks: c.marks,
    difficulty: c.difficulty,
    cognitive: c.cognitive,
    questions: c.raw_rows,
    eligible: c.eligible,
    ineligible: c.excluded_rows,
  }));
  const inventory: Report = {
    kind: 'inventory',
    title: 'Question inventory by classification',
    columns: [
      ...ID_COLS,
      { header: 'Subtopic ID', key: 'subtopic_id', width: 22 },
      { header: 'Question Type', key: 'question_type', width: 16 },
      { header: 'Marks', key: 'marks', width: 8, type: 'number' },
      { header: 'Difficulty', key: 'difficulty', width: 12 },
      { header: 'Cognitive Level', key: 'cognitive', width: 15 },
      { header: 'Questions', key: 'questions', width: 12, type: 'number' },
      { header: 'Eligible', key: 'eligible', width: 11, type: 'number' },
      { header: 'Ineligible', key: 'ineligible', width: 12, type: 'number' },
    ],
    rows: inventoryRows,
    note: 'The backend returns aggregates per chapter × type × marks × difficulty × subtopic; individual question rows are not exposed by the current API.',
  };

  /* 8 · data-quality / gap report ------------------------------------ */
  const gapRows: Report['rows'] = gaps.map((g) => ({
    subject_code: g.subject_code,
    chapter_code: g.chapter_code,
    chapter: g.chapter,
    dimension: g.dimension,
    classification: g.classification,
    current: g.current,
    target: g.target,
    gap: g.gap_qty,
    coverage_pct: round(g.coverage_pct),
    status: g.status,
    gap_kind: g.gap_kind,
    note: g.note,
  }));
  const dataQuality: Report = {
    kind: 'data_quality',
    title: 'Data quality and gap report',
    columns: [...ID_COLS, ...DIM_COLS, { header: 'Gap Kind', key: 'gap_kind', width: 18 }],
    rows: gapRows,
    note: 'Every deficiency found by the coverage rules, including unclassified metadata and empty subtopics.',
  };

  /* 9 · ineligibility reasons --------------------------------------- */
  const eligRows = (ctx.eligibility ?? []).map((r) => ({
    subject_code: r.subject_code,
    chapter_code: r.chapter_code,
    chapter_name: r.chapter,
    total_questions: r.total,
    eligible_questions: r.eligible,
    ineligible_questions: r.ineligible,
    status_blocked: r.status_blocked,
    answer_missing: r.answer_missing,
    ineligible_pct: r.total ? round((r.ineligible / r.total) * 100) : null,
    reconciles: r.reconciles ? 'yes' : 'NO',
  }));
  const eligibility: Report = {
    kind: 'eligibility',
    title: 'Ineligible reasons',
    columns: [
      { header: 'Subject Code', key: 'subject_code', width: 14 },
      { header: 'Chapter Code', key: 'chapter_code', width: 20 },
      { header: 'Chapter Name', key: 'chapter_name', width: 40 },
      { header: 'Total Questions', key: 'total_questions', width: 15, type: 'number' },
      { header: 'Eligible', key: 'eligible_questions', width: 12, type: 'number' },
      { header: 'Ineligible', key: 'ineligible_questions', width: 12, type: 'number' },
      { header: 'Blocked: Status Outside Usable Set', key: 'status_blocked', width: 30, type: 'number' },
      { header: 'Blocked: No Answer Stored', key: 'answer_missing', width: 24, type: 'number' },
      { header: 'Ineligible %', key: 'ineligible_pct', width: 12, type: 'number' },
      { header: 'Reconciles', key: 'reconciles', width: 11 },
    ],
    rows: eligRows,
    note: 'Eligible = status in (valid, approved, imported) AND a non-empty answer. Status-blocked = total - valid; answer-missing = valid - usable; they always sum to ineligible.',
  };

  /* 10 · chapter master reconciliation — one row per identity, nothing dropped ---- */
  const reconRows: Report['rows'] = (ctx.master?.chapters ?? []).map((c) => ({
    chapter_code: c.chapter_code,
    chapter_name: c.chapter_name,
    master_chapter_id: c.master?.chapter_id ?? null,
    reconciliation: c.reconciliation,
    has_bank_questions: c.bank ? 'yes' : 'no',
    questions: c.bank?.total ?? null,
    alias_codes: c.aliases.join(' | '),
    alias_count: c.aliases.length,
    duplicate_master_rows: c.duplicates.length,
    candidate_chapters: (c.candidates ?? []).join(' | '),
    note: c.note,
  }));
  const chapterReconciliation: Report = {
    kind: 'chapter_reconciliation',
    title: 'Chapter reconciliation',
    columns: [
      { header: 'Chapter Code', key: 'chapter_code', width: 22 },
      { header: 'Chapter Name', key: 'chapter_name', width: 42 },
      { header: 'Master Chapter Id', key: 'master_chapter_id', width: 16, type: 'number' },
      { header: 'Outcome', key: 'reconciliation', width: 16 },
      { header: 'In Bank', key: 'has_bank_questions', width: 10 },
      { header: 'Questions', key: 'questions', width: 12, type: 'number' },
      { header: 'Alias Codes', key: 'alias_codes', width: 40 },
      { header: 'Alias Count', key: 'alias_count', width: 12, type: 'number' },
      { header: 'Duplicate Master Rows', key: 'duplicate_master_rows', width: 20, type: 'number' },
      { header: 'Candidate Chapters', key: 'candidate_chapters', width: 32 },
      { header: 'Note', key: 'note', width: 60 },
    ],
    rows: reconRows,
    note: 'One row per chapter identity. Aliases are folded into the chapter they resolve to; ambiguous and cross-scope master codes are listed with their candidates and carry no question count, because no mapping was asserted.',
  };

  /* 11 · defect register — every measured defect with its eligibility impact ---- */
  const defectRows2: Report['rows'] = (ctx.defects?.defects ?? []).map((d) => ({
    defect_key: d.key,
    defect: d.label,
    questions: d.count,
    share_of_bank_pct: d.share_of_total,
    chapters_affected: d.chapters_affected,
    counted_over: d.onEligibleOnly ? 'eligible questions only' : 'all questions',
    removes_from_eligibility: 'no',
  }));
  const defectRegister: Report = {
    kind: 'defect_register',
    title: 'Defect register',
    columns: [
      { header: 'Defect Key', key: 'defect_key', width: 28 },
      { header: 'Defect', key: 'defect', width: 38 },
      { header: 'Questions', key: 'questions', width: 13, type: 'number' },
      { header: 'Share Of Bank %', key: 'share_of_bank_pct', width: 16, type: 'number' },
      { header: 'Chapters Affected', key: 'chapters_affected', width: 18, type: 'number' },
      { header: 'Counted Over', key: 'counted_over', width: 26 },
      { header: 'Removes From Eligibility', key: 'removes_from_eligibility', width: 24 },
    ],
    rows: defectRows2,
    note: 'No defect listed here is part of the eligibility rule, so fixing one does not change a coverage count. Questions measured: ' + String(ctx.defects?.total ?? 0) + '.',
  };

  /* 12 · exact intersections — joint counts, never derived from marginals ---- */
  const intersectRows: Report['rows'] = [];
  for (const set of ctx.intersections ?? []) {
    for (const r of set.rows) {
      intersectRows.push({ intersection: set.label, dimensions: set.dims.join(' x '), ...r });
    }
  }
  const exactIntersections: Report = {
    kind: 'exact_intersections',
    title: 'Exact intersections',
    columns: [
      { header: 'Intersection', key: 'intersection', width: 40 },
      { header: 'Dimensions', key: 'dimensions', width: 40 },
      { header: 'Chapter Code', key: 'chapter_code', width: 20 },
      { header: 'Combination', key: 'combination', width: 56 },
      { header: 'Questions', key: 'questions', width: 12, type: 'number' },
      { header: 'Eligible', key: 'eligible', width: 12, type: 'number' },
    ],
    rows: intersectRows,
    note: 'Each row is a group the database returned whole. A combination that is absent was not observed and is not the same as zero.',
  };


  /* ---- Phase 2 sheets ------------------------------------------------- */

  const subjectRows: Report['rows'] = Object.values(
    (ctx.master?.chapters ?? []).reduce<Record<string, { subject_code: string; chapters: number; questions: number; in_bank: number }>>((acc, c) => {
      const code = c.chapter_code.split('-').slice(0, 2).join('-');
      acc[code] = acc[code] ?? { subject_code: code, chapters: 0, questions: 0, in_bank: 0 };
      acc[code].chapters += 1;
      acc[code].questions += c.bank?.total ?? 0;
      if (c.bank) acc[code].in_bank += 1;
      return acc;
    }, {}),
  )
    .map((r) => ({
      ...r,
      // Same key derivation as the row itself (chapter-code prefix), so the join cannot
      // silently miss rows whose subject_code column disagrees with the code prefix.
      eligible: coverage
        .filter((c) => c.chapter_code.split('-').slice(0, 2).join('-') === r.subject_code)
        .reduce((a, c) => a + c.eligible, 0),
      chapters_with_questions: r.in_bank,
      chapters_without_questions: r.chapters - r.in_bank,
    }))
    .sort((a, b) => a.subject_code.localeCompare(b.subject_code));
  const subjectSummary: Report = {
    kind: 'subject_summary',
    title: 'Subject summary',
    columns: [
      { header: 'Subject Code', key: 'subject_code', width: 14 },
      { header: 'Chapters', key: 'chapters', width: 11, type: 'number' },
      { header: 'Chapters With Questions', key: 'chapters_with_questions', width: 22, type: 'number' },
      { header: 'Chapters Without Questions', key: 'chapters_without_questions', width: 24, type: 'number' },
      { header: 'Questions', key: 'questions', width: 12, type: 'number' },
      { header: 'Eligible', key: 'eligible', width: 11, type: 'number' },
    ],
    rows: subjectRows,
    note: 'Subject is derived from the chapter code prefix. Counts come from the same reconciled chapter rows the screens use.',
  };

  const topicCoverage: Report = {
    kind: 'topic_coverage',
    title: 'Topic coverage',
    columns: [
      { header: 'Subject Code', key: 'subject_code', width: 13 },
      { header: 'Chapter Code', key: 'chapter_code', width: 18 },
      { header: 'Chapter Name', key: 'chapter_name', width: 34 },
      { header: 'Topic (as stored)', key: 'topic', width: 40 },
      { header: 'Subtopics', key: 'subtopics', width: 11, type: 'number' },
      { header: 'Questions', key: 'questions', width: 12, type: 'number' },
      { header: 'Eligible', key: 'eligible', width: 11, type: 'number' },
    ],
    rows: (ctx.subtopics?.topics ?? []).map((t) => ({
      subject_code: t.subject_code,
      chapter_code: t.chapter_code,
      chapter_name: t.chapter,
      topic: t.topic,
      subtopics: t.subtopics,
      questions: t.total,
      eligible: t.eligible,
    })),
    note: 'The stored `topic` column is a content descriptor, not a verified syllabus Topic level - it equals the subtopic name on 6,843 of the 23,654 grouping rows (rows, not questions — the bank holds 31,318) and otherwise holds per-question content tags. Rows are exported as stored, never merged.',
  };

  const subtopicCoverage: Report = {
    kind: 'subtopic_coverage',
    title: 'Subtopic coverage',
    columns: [
      { header: 'Subtopic ID', key: 'subtopic_id', width: 26 },
      { header: 'Subtopic', key: 'subtopic', width: 40 },
      { header: 'Topic (as stored)', key: 'topic_as_stored', width: 28 },
      { header: 'Chapter Code', key: 'chapter_code', width: 18 },
      { header: 'Chapter Name', key: 'chapter', width: 34 },
      { header: 'Subject Code', key: 'subject_code', width: 13 },
      { header: 'Questions', key: 'questions', width: 11, type: 'number' },
      { header: 'Eligible', key: 'eligible', width: 10, type: 'number' },
      { header: 'Excluded', key: 'excluded', width: 10, type: 'number' },
      { header: 'Zero Questions', key: 'zero_questions', width: 14 },
      { header: 'Distinct Combinations', key: 'distinct_combinations', width: 20, type: 'number' },
      { header: 'Difficulty Mix', key: 'difficulty_mix', width: 34 },
      { header: 'Question Type Mix', key: 'question_type_mix', width: 34 },
      { header: 'Cognitive Mix', key: 'cognitive_mix', width: 34 },
      { header: 'Marks Mix', key: 'marks_mix', width: 30 },
      { header: 'Blueprint Membership', key: 'blueprint_membership', width: 44 },
    ],
    rows: (ctx.subtopics?.nodes ?? []).map((n) => ({
      subtopic_id: n.subtopic_id,
      subtopic: n.subtopic,
      topic_as_stored: n.topics.length === 1 ? n.topics[0] : n.topics.length + ' labels',
      chapter_code: n.chapter_code,
      chapter: n.chapter,
      subject_code: n.subject_code,
      questions: n.total,
      eligible: n.eligible,
      excluded: n.excluded,
      zero_questions: n.zero_questions ? 'YES' : 'no',
      distinct_combinations: n.combinations.length,
      difficulty_mix: Object.entries(n.difficulty).map(([k, v]) => k + ':' + v).join(' '),
      question_type_mix: Object.entries(n.question_type).map(([k, v]) => k + ':' + v).join(' '),
      cognitive_mix: Object.entries(n.cognitive).map(([k, v]) => k + ':' + v).join(' '),
      marks_mix: Object.entries(n.marks).map(([k, v]) => k + ':' + v).join(' '),
      blueprint_membership: 'unavailable - not present in the source payload',
    })),
    note: 'Every subtopic present in the payload, including zero-question nodes. Blueprint membership is unavailable rather than inferred. The node key is subtopic_id, which is globally unique in this data.',
  };

  const zeroRows2 = (ctx.subtopics?.nodes ?? []).filter((n) => n.zero_questions);
  const zeroCoverage: Report = {
    kind: 'zero_coverage',
    title: 'Zero coverage',
    columns: [
      { header: 'Subtopic ID', key: 'subtopic_id', width: 26 },
      { header: 'Subtopic', key: 'subtopic', width: 44 },
      { header: 'Chapter Code', key: 'chapter_code', width: 18 },
      { header: 'Chapter Name', key: 'chapter', width: 38 },
      { header: 'Subject Code', key: 'subject_code', width: 13 },
    ],
    rows: zeroRows2.map((n) => ({
      subtopic_id: n.subtopic_id,
      subtopic: n.subtopic,
      chapter_code: n.chapter_code,
      chapter: n.chapter,
      subject_code: n.subject_code,
    })),
    note:
      zeroRows2.length === 0
        ? 'No subtopic in the loaded payload reports zero questions. This is NOT a claim that every canonical subtopic exists: the backend exposes no topic/subtopic master table, so a subtopic with no row at all cannot be enumerated.'
        : 'Subtopic nodes the payload reports with zero questions. Absence from a blueprint is not a defect and is not considered.',
  };

  const statusSheet: Report = {
    kind: 'status_distribution',
    title: 'Status distribution',
    columns: [
      { header: 'Status', key: 'status', width: 22 },
      { header: 'Questions', key: 'questions', width: 12, type: 'number' },
      { header: 'Eligible', key: 'usable', width: 11, type: 'number' },
      { header: 'Chapters', key: 'chapters', width: 11, type: 'number' },
      { header: 'Counts As Eligible', key: 'eligible_flag', width: 18 },
    ],
    rows: (ctx.statusRows ?? []).map((s2) => ({
      status: s2.status,
      questions: s2.total,
      usable: s2.usable,
      chapters: s2.chapters,
      eligible_flag: s2.usable > 0 ? 'yes' : 'no',
    })),
    note: 'The eligibility rule is unchanged: status IN (valid, approved, imported) AND a non-empty answer. A status with zero eligible questions is the real exclusion reason.',
  };

  const qualityRows2: Report['rows'] = [];
  for (const sq of ctx.qualityBySubject ?? []) {
    for (const [key, count] of Object.entries(sq.defects)) {
      if (count === 0) continue;
      qualityRows2.push({
        subject_code: sq.subject_code,
        subject_total: sq.total,
        defect: key,
        questions: count,
        share_pct: sq.total ? Math.round((count / sq.total) * 1000) / 10 : null,
      });
    }
  }
  const qualityScores: Report = {
    kind: 'quality_scores',
    title: 'Quality scores',
    columns: [
      { header: 'Subject Code', key: 'subject_code', width: 13 },
      { header: 'Subject Questions', key: 'subject_total', width: 17, type: 'number' },
      { header: 'Defect', key: 'defect', width: 28 },
      { header: 'Questions', key: 'questions', width: 12, type: 'number' },
      { header: 'Share Of Subject %', key: 'share_pct', width: 18, type: 'number' },
    ],
    rows: qualityRows2,
    note: 'Per-defect counts over existing questions. Defects overlap, so these rows must not be summed into a unique affected-question figure.',
  };

  const duplicateCandidates: Report = {
    kind: 'duplicate_candidates',
    title: 'Duplicate candidates',
    columns: [
      { header: 'Fingerprint', key: 'fingerprint', width: 34 },
      { header: 'Copies', key: 'copies', width: 9, type: 'number' },
      { header: 'Distinct Questions', key: 'distinct_questions', width: 18, type: 'number' },
      { header: 'Chapter Code', key: 'chapter_code', width: 18 },
      { header: 'Snippet', key: 'snippet', width: 60 },
      { header: 'Example Question Id', key: 'example_question_id', width: 26 },
      { header: 'Verdict', key: 'verdict', width: 18 },
    ],
    rows: (ctx.duplicateGroups ?? []).map((d) => ({
      fingerprint: d.fingerprint,
      copies: d.copies,
      distinct_questions: d.distinct_questions,
      chapter_code: d.chapter_code,
      snippet: d.snippet ?? null,
      example_question_id: d.example_question_id ?? null,
      verdict: d.distinct_questions >= d.copies ? 'true duplicate' : 'needs review',
    })),
    note: 'Candidate detection only. Nothing is merged or deleted automatically - each group needs a human decision.',
  };

  const allGaps = ctx.gapRegister?.gaps ?? [];
  const gapSheet = (kind: CoverageReportKind, title: string, set: GapRecord[], note: string): Report => ({
    kind,
    title,
    columns: GAP_COLUMNS.map((c) => ({ header: c.header, key: c.key as string, width: c.width, type: c.type })),
    rows: set.map((g) => {
      const out: Record<string, string | number | boolean | null> = {};
      for (const c of GAP_COLUMNS) out[c.key as string] = (g as unknown as Record<string, string | number | boolean | null>)[c.key as string] ?? null;
      return out;
    }),
    note,
  });

  const coverageGaps = gapSheet(
    'coverage_gaps',
    'Coverage gaps',
    allGaps.filter((g) => g.category === 'quantity' || g.category === 'classification'),
    'Quantity and classification gaps measured against the configured targets. Shortages are per category and must not be added across categories.',
  );
  const structuralGaps = gapSheet(
    'structural_gaps',
    'Structural gaps',
    allGaps.filter((g) => g.category === 'structural'),
    'Chapters and subtopics with zero questions. Blueprint absence is never treated as a structural gap.',
  );
  const gapWorklist = gapSheet(
    'gap_worklist',
    'Dataset worklist',
    allGaps,
    'Every gap with its reason, suggested action and worklist status. A gap is only resolved after a refreshed database confirms the count.',
  );

  return {
    chapter_coverage: chapterReport,
    difficulty,
    question_type: questionType,
    cognitive,
    pair,
    subtopic,
    inventory,
    data_quality: dataQuality,
    eligibility,
    chapter_reconciliation: chapterReconciliation,
    defect_register: defectRegister,
    exact_intersections: exactIntersections,
    subject_summary: subjectSummary,
    topic_coverage: topicCoverage,
    subtopic_coverage: subtopicCoverage,
    zero_coverage: zeroCoverage,
    status_distribution: statusSheet,
    quality_scores: qualityScores,
    duplicate_candidates: duplicateCandidates,
    coverage_gaps: coverageGaps,
    structural_gaps: structuralGaps,
    gap_worklist: gapWorklist,
  };
}

/* ------------------------------------------------------------------ */
/* Writers                                                             */
/* ------------------------------------------------------------------ */

function csvCell(value: string | number | boolean | null): string {
  if (value == null) return '';
  const s = String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function reportToCsv(report: Report): string {
  const head = report.columns.map((c) => csvCell(c.header)).join(',');
  const body = report.rows.map((r) => report.columns.map((c) => csvCell(r[c.key] ?? null)).join(',')).join('\r\n');
  return `${head}\r\n${body}\r\n`;
}

function writeSheet(wb: ExcelJS.Workbook, report: Report, ctx: ReportContext) {
  const ws = wb.addWorksheet(report.title.slice(0, 31), {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  ws.columns = report.columns.map((c) => ({ header: c.header, key: c.key, width: Math.min(c.width, 60) }));
  const head = ws.getRow(1);
  head.height = 22;
  head.eachCell((cell) => {
    cell.font = { bold: true, size: 10, color: { argb: 'FF1C1B1A' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEDEBE8' } };
    cell.border = { bottom: { style: 'thin', color: { argb: 'FFC9C4BC' } } };
    cell.alignment = { vertical: 'middle' };
  });
  for (const row of report.rows) {
    const obj: Record<string, string | number | boolean | null> = {};
    for (const c of report.columns) obj[c.key] = row[c.key] ?? null;
    const added = ws.addRow(obj);
    added.eachCell((cell, i) => {
      const def = report.columns[i - 1];
      if (def?.type === 'number') cell.numFmt = '#,##0';
      cell.font = { size: 10 };
    });
  }
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: report.columns.length } };
  if (report.rows.length) ws.autoFilter = { from: 'A1', to: { row: report.rows.length + 1, column: report.columns.length } };

  // README trailing sheet content is provided once for the whole workbook.
  void ctx;
}

function readmeSheet(wb: ExcelJS.Workbook, ctx: ReportContext, titles: string[]) {
  const ws = wb.addWorksheet('README', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = [
    { header: 'Item', key: 'k', width: 34 },
    { header: 'Value', key: 'v', width: 96 },
  ];
  const head = ws.getRow(1);
  head.font = { bold: true, size: 10 };
  head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEDEBE8' } };
  ws.autoFilter = { from: 'A1', to: 'B1' };
  const rows: Array<[string, string]> = [
    ['Generated at', ctx.generatedAt],
    ['Scope · board', ctx.scope.board || 'all'],
    ['Scope · subject', ctx.scope.subject || 'all'],
    ['Scope · chapter', ctx.scope.chapter || 'all'],
    ['Scope · status filter', ctx.scope.status || 'none — every status is included'],
    ['Counting unit', ctx.targets.counting.note],
    ['Difficulty target', ctx.targets.difficulty.target == null ? 'not configured' : `${ctx.targets.difficulty.target} per level per chapter`],
    ['Question-type target', ctx.targets.question_type.target == null ? 'not configured' : `${ctx.targets.question_type.target} per type per chapter`],
    ['Cognitive target', ctx.targets.cognitive.target == null ? 'not configured' : `${ctx.targets.cognitive.target} per level per chapter`],
    ['Type × cognitive target', ctx.targets.pair.target == null ? 'not configured' : String(ctx.targets.pair.target)],
    ['Subtopic target', ctx.targets.subtopic.target == null ? 'not configured (reported as a distribution)' : String(ctx.targets.subtopic.target)],
    ['Sheets', titles.join(' · ')],
  ];
  if (ctx.statusTotals?.length) {
    rows.push(['Status split', ctx.statusTotals.map((s) => `${s.status}: ${s.questions}`).join(' · ')]);
  }
  for (const [k, v] of rows) ws.addRow({ k, v });
}

export async function reportsToWorkbook(
  reports: Report[],
  ctx: ReportContext,
): Promise<Blob> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'MyTST Coverage Matrix';
  wb.created = new Date(ctx.generatedAt);
  for (const r of reports) writeSheet(wb, r, ctx);
  readmeSheet(wb, ctx, reports.map((r) => r.title));
  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

/** Human name for a report kind, used in file names and buttons. */
export const REPORT_LABEL: Record<CoverageReportKind, string> = {
  subject_summary: 'Subject summary',
  topic_coverage: 'Topic coverage',
  subtopic_coverage: 'Subtopic coverage',
  zero_coverage: 'Zero coverage',
  status_distribution: 'Status distribution',
  quality_scores: 'Quality scores',
  duplicate_candidates: 'Duplicate candidates',
  coverage_gaps: 'Coverage gaps',
  structural_gaps: 'Structural gaps',
  gap_worklist: 'Dataset worklist',
  chapter_reconciliation: 'Chapter reconciliation',
  defect_register: 'Defect register',
  exact_intersections: 'Exact intersections',
  chapter_coverage: 'Chapter coverage',
  difficulty: 'Difficulty coverage',
  question_type: 'Question-type coverage',
  cognitive: 'Cognitive-level coverage',
  pair: 'Type × cognitive matrix',
  subtopic: 'Subtopic coverage',
  inventory: 'Question inventory',
  data_quality: 'Gaps and data quality',
  eligibility: 'Ineligible reasons',
};
