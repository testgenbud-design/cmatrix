/**
 * Why a question is not eligible.
 *
 * The workflow defines eligibility in one place (its own source, quoted verbatim in
 * `docs/ELIGIBILITY.md`):
 *
 *   USABLE_STATUSES = ['valid', 'approved', 'imported']
 *   HAS_ANSWER      = (answer IS NOT NULL AND trim(answer) <> '')
 *   USABLE          = (statusIn AND HAS_ANSWER)
 *
 * So a question is ineligible for exactly two reasons, and `summary` returns the
 * parts needed to separate them **per chapter**, exactly:
 *
 *   total − valid   → the stored status is outside the usable set   (status_blocked)
 *   valid − usable  → status is fine but no answer is stored        (answer_missing)
 *
 * Both columns are counted by the backend, so the decomposition is arithmetic on
 * reported numbers, never an estimate, and it always sums back to the ineligible
 * total (asserted in `reconciles`).
 *
 * WHAT THIS DELIBERATELY DOES NOT DO
 * It does not attribute ineligibility to `needs_review`, `diagrams_missing` or
 * `objective_options_missing`. Those are separate flags: `diagrams_missing` and
 * `objective_options_missing` count only rows that are already USABLE, so they
 * cannot be exclusion reasons at all; `needs_review` happens to coincide with the
 * ineligible set at subject level, but it is a flag, not part of the rule, and the
 * coincidence is reported as a cross-check rather than asserted as a cause.
 *
 * The individual status VALUES ('rejected', 'staged', …) are never returned by any
 * view — only the aggregate `valid` count — so the app can say "status outside
 * {valid, approved, imported}" but must not print a status label it has not seen.
 */

export interface EligibilityRow {
  chapter_code: string;
  subject_code: string | null;
  chapter: string | null;
  total: number;
  eligible: number;
  ineligible: number;
  /** Status not in (valid, approved, imported). */
  status_blocked: number;
  /** Status is usable but no answer is stored. */
  answer_missing: number;
  /** Status is usable and an answer exists. */
  ready: number;
  /** true when status_blocked + answer_missing === ineligible. */
  reconciles: boolean;
}

export interface EligibilityTotals {
  total: number;
  eligible: number;
  ineligible: number;
  status_blocked: number;
  answer_missing: number;
  chapters_affected: number;
  chapters_clean: number;
  /** Share of all questions blocked purely by status. */
  status_blocked_pct: number;
}

export interface EligibilityFlag {
  /** Flag name exactly as the backend returns it. */
  key: string;
  label: string;
  count: number;
  /** Which population the flag is counted over. */
  scope: 'usable' | 'all';
  means: string;
  /** Whether this flag can explain an ineligibility. */
  causesIneligibility: boolean;
}

export const ELIGIBILITY_RULE = {
  statuses: ['valid', 'approved', 'imported'],
  answer_required: true,
  /** Quoted from the workflow so the UI can never drift from the backend. */
  note:
    'A question is eligible when lower(trim(status)) is one of valid, approved, imported AND a non-empty answer is stored.',
} as const;

/**
 * Build the per-chapter decomposition from `summary` rows.
 * `summary` is one row per board × class × subject × chapter, so chapters are summed.
 */
export function buildEligibility(
  rows: Array<{
    chapter_code: string | null;
    subject_code?: string | null;
    chapter?: string | null;
    total?: number | null;
    valid?: number | null;
    usable?: number | null;
  }>,
): EligibilityRow[] {
  const byChapter = new Map<string, EligibilityRow>();
  for (const r of rows) {
    if (!r.chapter_code) continue;
    const cur =
      byChapter.get(r.chapter_code) ??
      ({
        chapter_code: r.chapter_code,
        subject_code: r.subject_code ?? null,
        chapter: r.chapter ?? null,
        total: 0,
        eligible: 0,
        ineligible: 0,
        status_blocked: 0,
        answer_missing: 0,
        ready: 0,
        reconciles: true,
      } satisfies EligibilityRow);
    const total = num(r.total);
    const valid = num(r.valid);
    const usable = num(r.usable);
    cur.total += total;
    cur.eligible += usable;
    cur.ready += usable;
    cur.status_blocked += Math.max(0, total - valid);
    cur.answer_missing += Math.max(0, valid - usable);
    byChapter.set(r.chapter_code, cur);
  }
  const out = [...byChapter.values()].map((r) => {
    const ineligible = Math.max(0, r.total - r.eligible);
    return { ...r, ineligible, reconciles: r.status_blocked + r.answer_missing === ineligible };
  });
  return out.sort((a, b) => b.ineligible - a.ineligible || a.chapter_code.localeCompare(b.chapter_code));
}

export function eligibilityTotals(rows: EligibilityRow[]): EligibilityTotals {
  const total = rows.reduce((a, r) => a + r.total, 0);
  const eligible = rows.reduce((a, r) => a + r.eligible, 0);
  const status_blocked = rows.reduce((a, r) => a + r.status_blocked, 0);
  const answer_missing = rows.reduce((a, r) => a + r.answer_missing, 0);
  return {
    total,
    eligible,
    ineligible: Math.max(0, total - eligible),
    status_blocked,
    answer_missing,
    chapters_affected: rows.filter((r) => r.ineligible > 0).length,
    chapters_clean: rows.filter((r) => r.ineligible === 0).length,
    status_blocked_pct: total > 0 ? Math.round((status_blocked / total) * 1000) / 10 : 0,
  };
}

/** One chapter's row, for the chapter overview. */
export function eligibilityFor(rows: EligibilityRow[], chapterCode: string): EligibilityRow | null {
  return rows.find((r) => r.chapter_code === chapterCode) ?? null;
}

/**
 * The other data-quality flags the backend reports, with an explicit statement of
 * whether each one can explain an ineligible question.
 */
export function eligibilityFlags(
  stats: Array<{
    missing_answer?: number | null;
    usable_status_but_no_answer?: number | null;
    needs_review?: number | null;
    objective_options_missing?: number | null;
    diagrams_missing?: number | null;
  }> | null,
  options?: { subject?: string; scopeStats?: Array<Record<string, unknown>> }
): EligibilityFlag[] {
  const src = stats ?? [];
  const sum = (k: keyof (typeof src)[number]) => src.reduce((a, r) => a + num(r[k]), 0);
  void options;
  return [
    {
      key: 'missing_answer',
      label: 'No answer stored',
      count: sum('missing_answer'),
      scope: 'all',
      means: 'answer IS NULL or empty. The second half of the eligibility rule.',
      causesIneligibility: true,
    },
    {
      key: 'usable_status_but_no_answer',
      label: 'Usable status but no answer',
      count: sum('usable_status_but_no_answer'),
      scope: 'all',
      means: 'Status already in the usable set, so the only thing blocking the question is its missing answer.',
      causesIneligibility: true,
    },
    {
      key: 'needs_review',
      label: 'Flagged needs_review',
      count: sum('needs_review'),
      scope: 'all',
      means:
        'The needs_review column is set. Flag only — it is not part of the eligibility rule, so it is reported beside the decomposition, not as one of its causes.',
      causesIneligibility: false,
    },
    {
      key: 'objective_options_missing',
      label: 'Objective question without options',
      count: sum('objective_options_missing'),
      scope: 'usable',
      means: 'Counted only over already-eligible rows, so it cannot explain an exclusion — it is a readiness defect on questions that otherwise count.',
      causesIneligibility: false,
    },
    {
      key: 'diagrams_missing',
      label: 'Diagram required but missing',
      count: sum('diagrams_missing'),
      scope: 'usable',
      means: 'Counted only over already-eligible rows. Those questions still count in coverage; the missing diagram is a production defect.',
      causesIneligibility: false,
    },
  ];
}

/** Cross-check: does the backend's needs_review count track the ineligible set? */
export function needsReviewCrossCheck(
  rows: EligibilityRow[],
  stats: Array<{ needs_review?: number | null; diagrams_missing?: number | null }> | null,
): { needs_review: number; ineligible: number; difference: number; explanation: string } {
  const needs = (stats ?? []).reduce((a, r) => a + num(r.needs_review), 0);
  const diag = (stats ?? []).reduce((a, r) => a + num(r.diagrams_missing), 0);
  const ineligible = rows.reduce((a, r) => a + r.ineligible, 0);
  const difference = needs - ineligible;
  return {
    needs_review: needs,
    ineligible,
    difference,
    explanation:
      difference === 0
        ? 'The needs_review flag and the ineligible set are the same size in this dataset.'
        : difference === diag
          ? `The needs_review flag exceeds the ineligible set by exactly the ${diag} eligible questions that are flagged for a missing diagram — the two sets are different, which is why the flag is not used as a cause.`
          : `The needs_review flag and the ineligible set differ by ${difference}; they are different populations and neither is derived from the other.`,
  };
}

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}
