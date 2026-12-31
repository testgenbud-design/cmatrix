/**
 * Coverage targets — ONE place.
 *
 * Nothing anywhere in the UI may hardcode 15 (or any other target). Screens read
 * this module, the coverage engine reads this module, and every export reads this
 * module, so a number shown on screen and a number written to a spreadsheet can
 * never disagree.
 *
 * Three ideas are kept apart on purpose (they were three before this redesign and
 * stay three):
 *
 *  1. coverage target      — how many questions a classification should hold.
 *                            Configurable here; may legitimately be UNCONFIGURED.
 *  2. blueprint fulfilment — how many authored blueprint slots are served.
 *                            Belongs to the coverage engine, untouched here.
 *  3. data quality         — missing / invalid metadata. A defect, not a target.
 *
 * A dimension with no configured target is reported as `unconfigured` and is
 * NEVER scored as zero, never rendered as a gap of 0, and never folded into an
 * average.
 */

export type Dimension = 'difficulty' | 'question_type' | 'cognitive' | 'subtopic' | 'pair';

export type TargetState = 'met' | 'not_met' | 'unconfigured' | 'not_applicable';

export interface TargetRule {
  /** Questions required per chapter for this category. `null` = not configured. */
  target: number | null;
  /** Human explanation of where the number came from. */
  source: string;
  /** Categories for which this dimension is intentionally inapplicable. */
  notApplicable?: string[];
}

export interface CoverageTargetConfig {
  version: number;
  updated_at: string;
  /** At least 15 per difficulty level, per chapter (the brief's initial target). */
  difficulty: TargetRule;
  question_type: TargetRule;
  cognitive: TargetRule;
  /** Cell of the type × cognitive matrix. */
  pair: TargetRule;
  subtopic: TargetRule;
  /** Thresholds for the chapter-level roll-up wording. */
  chapter: {
    /** A chapter below this many questions in total is called out as sparse. */
    minimum_total: number | null;
  };
  /** How counts are made. Shown in the UI so the numbers are never mysterious. */
  counting: {
    unit: 'question';
    excludes_subparts: true;
    includes_statuses: string;
    note: string;
  };
}

export const DEFAULT_TARGETS: CoverageTargetConfig = {
  version: 1,
  updated_at: '2026-11-05',
  difficulty: {
    target: 15,
    source: 'Initial programme target: 15 questions per difficulty level per chapter.',
  },
  question_type: {
    target: 10,
    source:
      'Provisional: 10 per question type per chapter. Not yet ratified by the dataset owners — change it here once it is.',
  },
  cognitive: {
    target: 6,
    source: 'Provisional: 6 per cognitive level per chapter. Not yet ratified — change it here once it is.',
  },
  pair: {
    target: null,
    source: 'No target is configured for individual question-type × cognitive-level cells.',
  },
  subtopic: {
    target: null,
    source:
      'No numeric target is configured per subtopic. Subtopic coverage is reported as a distribution, and a subtopic with zero questions is flagged as such.',
  },
  chapter: { minimum_total: null },
  counting: {
    unit: 'question',
    excludes_subparts: true,
    includes_statuses: 'all',
    note:
      'Every question stored in the bank counts, regardless of approval status. A multipart question counts once: its subparts are children, never extra units.',
  },
};

const STORAGE_KEY = 'mytst.coverageTargets';

export function loadTargets(): CoverageTargetConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_TARGETS;
    const parsed = JSON.parse(raw) as Partial<CoverageTargetConfig>;
    return mergeTargets(parsed);
  } catch {
    return DEFAULT_TARGETS;
  }
}

export function saveTargets(cfg: CoverageTargetConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    /* storage disabled — the session keeps the in-memory value */
  }
}

export function resetTargets(): CoverageTargetConfig {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
  return DEFAULT_TARGETS;
}

function mergeTargets(partial: Partial<CoverageTargetConfig>): CoverageTargetConfig {
  const rule = (key: Dimension | 'chapter'): TargetRule =>
    key === 'chapter'
      ? { target: null, source: DEFAULT_TARGETS.chapter.minimum_total == null ? '' : '' }
      : { ...DEFAULT_TARGETS[key as Dimension], ...(partial[key as Dimension] ?? {}) };
  return {
    ...DEFAULT_TARGETS,
    ...partial,
    difficulty: rule('difficulty') as TargetRule,
    question_type: rule('question_type') as TargetRule,
    cognitive: rule('cognitive') as TargetRule,
    pair: rule('pair') as TargetRule,
    subtopic: rule('subtopic') as TargetRule,
    chapter: { ...DEFAULT_TARGETS.chapter, ...(partial.chapter ?? {}) },
    counting: { ...DEFAULT_TARGETS.counting, ...(partial.counting ?? {}) },
  };
}

/* ------------------------------------------------------------------ */
/* Evaluation                                                          */
/* ------------------------------------------------------------------ */

export interface TargetEvaluation {
  current: number;
  target: number | null;
  gap: number | null;
  coverage_pct: number | null;
  state: TargetState;
}

export function evaluate(current: number, rule: TargetRule, category?: string): TargetEvaluation {
  if (category && rule.notApplicable?.includes(category)) {
    return { current, target: null, gap: null, coverage_pct: null, state: 'not_applicable' };
  }
  if (rule.target == null) {
    return { current, target: null, gap: null, coverage_pct: null, state: 'unconfigured' };
  }
  const target = rule.target;
  const gap = Math.max(0, target - current);
  return {
    current,
    target,
    gap,
    coverage_pct: target > 0 ? Math.min(100, (current / target) * 100) : null,
    state: gap === 0 ? 'met' : 'not_met',
  };
}

export const STATE_LABEL: Record<TargetState, string> = {
  met: 'Target met',
  not_met: 'Target not met',
  unconfigured: 'Target not configured',
  not_applicable: 'Not applicable',
};

/**
 * Roll-up of a set of evaluations.
 *
 * `configured_met / configured_total` is the only percentage offered, and the
 * `unconfigured` count is always reported next to it — a chapter can never look
 * complete because most of its dimensions have no target.
 */
export interface Rollup {
  met: number;
  not_met: number;
  unconfigured: number;
  not_applicable: number;
  configured: number;
  pct: number | null;
  worst_gap: number;
}

export function rollup(evals: TargetEvaluation[]): Rollup {
  const met = evals.filter((e) => e.state === 'met').length;
  const notMet = evals.filter((e) => e.state === 'not_met').length;
  const unconfigured = evals.filter((e) => e.state === 'unconfigured').length;
  const notApplicable = evals.filter((e) => e.state === 'not_applicable').length;
  const configured = met + notMet;
  return {
    met,
    not_met: notMet,
    unconfigured,
    not_applicable: notApplicable,
    configured,
    pct: configured > 0 ? (met / configured) * 100 : null,
    worst_gap: Math.max(0, ...evals.map((e) => e.gap ?? 0)),
  };
}
