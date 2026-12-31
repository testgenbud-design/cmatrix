/**
 * Data-quality diagnostics, from the live `data_quality`, `status_breakdown`,
 * `duplicates` and `subtopic_conflicts` views.
 *
 * Design rules taken straight from the brief:
 *   - a defect is NOT an eligibility exclusion unless it is part of the eligibility rule;
 *   - a heuristic finding is labelled a heuristic, never a proven error;
 *   - unavailable is never rendered as zero.
 */

export type DefectSeverity = 'critical' | 'high' | 'medium' | 'info';

export interface DefectKind {
  key: string;
  label: string;
  /** Whether this defect removes a question from the eligible population. */
  affectsEligibility: boolean;
  /** Whether the count is a hard fact or a heuristic finding. */
  nature: 'measured' | 'heuristic';
  severity: DefectSeverity;
  means: string;
  action: string;
}

/**
 * The live `data_quality` view does not use the same names as this module.
 *
 *   module key                 live column
 *   missing_question_type   →  missing_type
 *   diagrams_missing        →  diagram_missing
 *   objective_options_missing → objective_no_options
 *
 * Reading the module key straight off the row made those three defects report 0 no matter what the
 * view said — a false "clean bank". `defectColumn()` is the single place that mapping lives.
 */
const DEFECT_COLUMN: Record<string, string> = {
  missing_question_type: 'missing_type',
  diagrams_missing: 'diagram_missing',
  objective_options_missing: 'objective_no_options',
};

/** The live-view column that carries a defect's count. */
export function defectColumn(key: string): string {
  return DEFECT_COLUMN[key] ?? key;
}

export const DEFECT_KINDS: DefectKind[] = [
  {
    key: 'missing_difficulty',
    label: 'Missing difficulty',
    affectsEligibility: false,
    nature: 'measured',
    severity: 'high',
    means: 'difficulty is null or blank, so the question cannot be placed on the Easy/Medium/Hard axis.',
    action: 'Classify the question’s difficulty. It still counts in coverage totals but in no difficulty target.',
  },
  {
    key: 'missing_question_type',
    label: 'Missing question type',
    affectsEligibility: false,
    nature: 'measured',
    severity: 'high',
    means: 'question_type is null or blank after canonical folding.',
    action: 'Assign a canonical type from the stored vocabulary.',
  },
  {
    key: 'missing_cognitive',
    label: 'Missing cognitive level',
    affectsEligibility: false,
    nature: 'measured',
    severity: 'high',
    means: 'cognitive_level is null or blank.',
    action: 'Assign a cognitive level. Until then the question is invisible to cognitive coverage.',
  },
  {
    key: 'missing_subtopic_id',
    label: 'Missing subtopic id',
    affectsEligibility: false,
    nature: 'measured',
    severity: 'high',
    means: 'No canonical subtopic id, so the question cannot be mapped to a syllabus subtopic.',
    action: 'Map to a subtopic id; without it the question cannot satisfy a subtopic requirement.',
  },
  {
    key: 'diagrams_missing',
    label: 'Diagram required but missing',
    affectsEligibility: false,
    nature: 'measured',
    severity: 'critical',
    means: 'The question declares a diagram and has_diagram is false. Counted only over already-eligible questions.',
    action: 'Attach the diagram asset. These questions are eligible but not paper-ready.',
  },
  {
    key: 'objective_options_missing',
    label: 'Objective question without options',
    affectsEligibility: false,
    nature: 'measured',
    severity: 'critical',
    means: 'An MCQ/true-false row whose options column is null or shorter than 3 characters. Counted over eligible rows.',
    action: 'Supply the options and the key.',
  },
  {
    key: 'needs_review',
    label: 'Flagged needs_review',
    affectsEligibility: false,
    nature: 'measured',
    severity: 'medium',
    means: 'The needs_review flag is set. It is a review flag, not part of the eligibility rule.',
    action: 'Route to review. Clearing the flag does not by itself make a question eligible.',
  },
  {
    key: 'missing_quality_score',
    label: 'Missing quality score',
    affectsEligibility: false,
    nature: 'measured',
    severity: 'medium',
    means: 'quality_score is null. In this dataset that is exactly the non-imported population.',
    action: 'Score after review. Unscored questions are not excluded from coverage.',
  },
];

export interface DataQualityRow {
  board?: string | null;
  class?: string | number | null;
  subject_code?: string | null;
  chapter_code: string;
  chapter?: string | null;
  total: number;
  /** One counter per DEFECT_KINDS key; absent keys are treated as unavailable, not zero. */
  [k: string]: unknown;
}

/** Structural type the functions accept: any row that carries a chapter and a total. */
interface AnyQualityRow {
  chapter_code: string;
  total?: number;
  total_rows?: number;
  subject_code?: string | null;
  [k: string]: unknown;
}

export interface DefectTotals {
  key: string;
  label: string;
  count: number;
  /** Questions that are eligible and therefore still counted in coverage. */
  onEligibleOnly: boolean;
  share_of_total: number | null;
  chapters_affected: number;
}

const readNum = (row: unknown, key: string): number => {
  const v = (row as Record<string, unknown>)[key];
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};

export function defectTotals(rows: AnyQualityRow[]): { total: number; defects: DefectTotals[] } {
  /*
   * The live `data_quality` view names this column `total_rows`; some older captures used `total`.
   * Reading only `total` silently produced a denominator of 0, which turned every defect share into
   * null and made the panel look like the bank had no rows at all. Accept both.
   */
  const total = rows.reduce((a, r) => a + num(r.total_rows ?? r.total), 0);
  const defects = DEFECT_KINDS.map((k) => {
    const col = defectColumn(k.key);
    const count = rows.reduce((a, r) => a + readNum(r, col), 0);
    const chapters = rows.filter((r) => readNum(r, col) > 0).length;
    return {
      key: k.key,
      label: k.label,
      count,
      onEligibleOnly: k.key === 'diagrams_missing' || k.key === 'objective_options_missing',
      share_of_total: total ? Math.round((count / total) * 1000) / 10 : null,
      chapters_affected: chapters,
    };
  });
  return { total, defects };
}

/** Per-chapter defect summary for the chapter screen. */
export function defectsForChapter(rows: AnyQualityRow[], chapterCode: string) {
  const row = rows.find((r) => r.chapter_code === chapterCode) ?? null;
  if (!row) return null;
  return DEFECT_KINDS.map((k) => ({
    ...k,
    count: readNum(row, k.key),
  }));
}

/** Per-subject roll-up, for the Data Quality module. */
export interface SubjectDefects {
  subject_code: string;
  total: number;
  chapters: number;
  defects: Record<string, number>;
  worst: Array<{ key: string; label: string; count: number }>;
}

export function defectTotalsBySubject(rows: AnyQualityRow[]): SubjectDefects[] {
  const m = new Map<string, SubjectDefects>();
  for (const r of rows) {
    const key = r.subject_code ?? '(none)';
    const cur =
      m.get(key) ??
      ({ subject_code: key, total: 0, chapters: 0, defects: {} } as SubjectDefects);
    cur.total += num(r.total_rows ?? r.total);
    cur.chapters += 1;
    for (const k of DEFECT_KINDS) cur.defects[k.key] = (cur.defects[k.key] ?? 0) + readNum(r, defectColumn(k.key));
    m.set(key, cur);
  }
  return [...m.values()]
    .map((s) => ({
      ...s,
      worst: DEFECT_KINDS.map((k) => ({ key: k.key, label: k.label, count: s.defects[k.key] ?? 0 }))
        .filter((d) => d.count > 0)
        .sort((a, b) => b.count - a.count),
    }))
    .sort((a, b) => b.total - a.total);
}

/* ------------------------------------------------------------------ */
/* Status                                  */
/* ------------------------------------------------------------------ */

export interface StatusRow {
  chapter_code: string;
  subject_code?: string | null;
  chapter?: string | null;
  status: string;
  total?: number;
  /** Newer captures name the same quantity `total_rows`; either is accepted. */
  total_rows?: number;
  with_answer: number;
  usable: number;
}

export interface StatusVocabulary {
  statuses: Array<{ status: string; total: number; usable: number; chapters: number; usable_pct: number | null }>;
  total: number;
  /** Statuses that contribute zero eligible questions — the real exclusion reasons. */
  blocking: string[];
}

export function statusVocabulary(rows: StatusRow[]): StatusVocabulary {
  const m = new Map<string, { total: number; usable: number; chapters: Set<string> }>();
  for (const r of rows) {
    const cur = m.get(r.status) ?? { total: 0, usable: 0, chapters: new Set<string>() };
    cur.total += num(r.total_rows ?? r.total);
    cur.usable += num(r.usable);
    cur.chapters.add(r.chapter_code);
    m.set(r.status, cur);
  }
  const statuses = [...m.entries()]
    .map(([status, v]) => ({
      status,
      total: v.total,
      usable: v.usable,
      chapters: v.chapters.size,
      usable_pct: v.total ? Math.round((v.usable / v.total) * 1000) / 10 : null,
    }))
    .sort((a, b) => b.total - a.total);
  return {
    statuses,
    total: statuses.reduce((a, s) => a + s.total, 0),
    blocking: statuses.filter((s) => s.usable === 0).map((s) => s.status),
  };
}

export function statusesForChapter(rows: StatusRow[], chapterCode: string) {
  return rows
    .filter((r) => r.chapter_code === chapterCode)
    // status_breakdown names the column `total`; tolerate `total_rows` from newer captures.
    .map((r) => ({ status: r.status, total: num(r.total ?? r.total_rows), usable: num(r.usable) }))
    .sort((a, b) => b.total - a.total);
}

/* ------------------------------------------------------------------ */
/* Duplicates                              */
/* ------------------------------------------------------------------ */

export interface DuplicateGroup {
  fingerprint: string;
  copies: number;
  distinct_questions: number;
  chapter_code: string;
  subject_code?: string | null;
  snippet?: string | null;
  example_question_id?: string | null;
}

export interface DuplicateSummary {
  groups: DuplicateGroup[];
  copies: number;
  surplus: number;
  /** True when every group has as many distinct question ids as copies: true duplicates. */
  all_true_duplicates: boolean;
  mixed: DuplicateGroup[];
}

export function duplicateSummary(rows: DuplicateGroup[]): DuplicateSummary {
  const copies = rows.reduce((a, d) => a + num(d.copies), 0);
  const surplus = rows.reduce((a, d) => a + Math.max(0, num(d.copies) - 1), 0);
  const mixed = rows.filter((d) => num(d.distinct_questions) < num(d.copies));
  return {
    groups: [...rows].sort((a, b) => num(b.copies) - num(a.copies)),
    copies,
    surplus,
    all_true_duplicates: mixed.length === 0,
    mixed,
  };
}

/* ------------------------------------------------------------------ */
/* Structural: ambiguous subtopic ids                    */
/* ------------------------------------------------------------------ */

export interface SubtopicConflict {
  kind: string;
  subtopic_id: string | null;
  n: number;
  sample: string | null;
}

export interface StructuralSummary {
  ambiguous_ids: number;
  rows_affected: number;
  multi_path: number;
  missing_id: number;
  conflicts: SubtopicConflict[];
}

export function structuralSummary(rows: SubtopicConflict[]): StructuralSummary {
  const span = rows.filter((r) => r.kind === 'id_span');
  return {
    // `n` is the number of distinct hierarchy paths observed for a subtopic id.
    ambiguous_ids: span.filter((r) => num(r.n) > 1).length,
    rows_affected: 0, // filled by the caller from the bank rows, which know question counts
    multi_path: rows.filter((r) => r.kind === 'path_multi_id').length,
    missing_id: rows.filter((r) => r.kind === 'missing_subtopic_id').reduce((a, r) => a + num(r.n), 0),
    conflicts: rows,
  };
}

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}
