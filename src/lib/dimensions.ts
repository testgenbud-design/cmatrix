/**
 * Classification coverage.
 *
 * This module answers the brief's §3 questions for one chapter (or a whole
 * scope): how many questions exist per difficulty / question type / cognitive
 * level / type×cognitive cell / subtopic, against the configured targets.
 *
 * It counts questions from ALL statuses. Status is metadata, never a filter
 * unless the user asks for one.
 *
 * WHAT THIS IS NOT
 * It is not the blueprint fulfilment engine (`lib/coverage.ts`). That one asks
 * "is every authored blueprint slot served?" and stays exactly as it was. The
 * two are shown side by side and never merged into one percentage.
 */

import { evaluate, rollup, type CoverageTargetConfig, type Rollup, type TargetEvaluation } from './targets';

/**
 * A row from the API's pairwise view: does chapter X hold type T at cognitive C?
 * `present: null` means the API itself could not decide.
 */
export interface PairPresenceRow {
  chapter_code: string;
  question_type: string;
  cognitive: string;
  present: boolean | null;
}

/** One cell of the bank metadata grid: chapter × type × marks × difficulty. */
export interface MetadataCell {
  chapter_code: string;
  subject_code: string | null;
  chapter: string | null;
  question_type: string | null;
  marks: number | null;
  difficulty: string | null;
  cognitive: string | null;
  subtopic_id: string | null;
  /** Every question in the cell, all statuses together. */
  raw_rows: number;
  /** Questions that pass the backend's eligibility rule — metadata, not a filter. */
  eligible: number;
  excluded_rows: number;
}

export interface DimensionRow {
  category: string;
  current: number;
  evaluation: TargetEvaluation;
  /** Keys that drill into the question list for this category. */
  filter: Record<string, string>;
}

export interface ChapterCoverage {
  chapter_code: string;
  subject_code: string | null;
  chapter: string | null;
  total: number;
  eligible: number;
  excluded: number;
  difficulty: DimensionRow[];
  question_type: DimensionRow[];
  cognitive: DimensionRow[];
  /**
   * type × cognitive cells. Includes combinations that exist elsewhere in the scope
   * but are absent here (as 0), so absence is visible rather than implied.
   * `observed: false` marks a cell that only exists because of the scope vocabulary.
   */
  pair: Array<
    DimensionRow & {
      question_type: string;
      cognitive: string;
      observed: boolean;
      /** observed = proven present, absent = proven not present, unknown = cannot be proven. */
      presence: 'observed' | 'absent' | 'unknown';
    }
  >;
  subtopics: Array<{ subtopic_id: string; current: number; difficulty: Record<string, number>; question_type: Record<string, number>; cognitive: Record<string, number> }>;
  /** Dimensions with no target configured in this chapter's data. */
  unconfigured: number;
  rollup: Rollup;
  /** True when the chapter has zero questions. Such chapters stay in every list. */
  empty: boolean;
}

const DIFFICULTY_ORDER = ['easy', 'medium', 'hard'];
const COG_LABELS: Record<string, string> = {
  und: 'Understanding',
  app: 'Application',
  appl: 'Application',
  anl: 'Analysis',
  ana: 'Analysis',
  ana_ly: 'Analysis',
  rem: 'Remembering',
  eva: 'Evaluation',
  cre: 'Creation',
  hots: 'HOTS',
};

export function cognitiveLabel(code: string | null | undefined): string {
  if (!code) return 'unclassified';
  const key = String(code).trim().toLowerCase();
  return COG_LABELS[key] ?? code;
}

function orderCategories(values: string[], preferred: string[]): string[] {
  const present = new Set(values);
  const head = preferred.filter((v) => present.has(v));
  const tail = [...present].filter((v) => !preferred.includes(v)).sort();
  return [...head, ...tail];
}

/** Category values in this chapter plus those that exist elsewhere in the scope. */
function unionCategories(present: Iterable<string>, additional: string[] | undefined): string[] {
  const out = new Set<string>();
  for (const v of present) if (v) out.add(v);
  for (const v of additional ?? []) if (v) out.add(v);
  return [...out];
}

/** Distinct category values present in the data — never a hardcoded list. */
export function distinctCategories(cells: MetadataCell[], key: 'question_type' | 'cognitive' | 'difficulty'): string[] {
  const values = new Set<string>();
  for (const c of cells) {
    const v = c[key];
    if (v != null && String(v).trim() !== '') values.add(String(v));
  }
  return [...values].sort();
}

/**
 * Build coverage for one chapter.
 *
 * @param cells   metadata cells for THIS chapter only
 * @param targets central configuration
 */
export function chapterCoverage(
  chapter: { chapter_code: string; subject_code: string | null; chapter: string | null },
  cells: MetadataCell[],
  targets: CoverageTargetConfig,
  /**
   * Categories that exist elsewhere in the data. Passing them in means a chapter
   * that is missing a question type or cognitive level shows an explicit zero row
   * instead of silently omitting the dimension — "missing" and "does not exist"
   * are different answers.
   */
  scopeCategories: {
    difficulty?: string[];
    question_type?: string[];
    cognitive?: string[];
    /**
     * type × cognitive presence, from the API's pairwise view. Absence is only
     * asserted when `pairPresenceComplete` is true — a truncated or sampled view
     * must never be read as proof that a combination does not exist.
     */
    pairPresence?: Array<{ question_type: string; cognitive: string; present: boolean | null }>;
    pairPresenceComplete?: boolean;
  } = {},
): ChapterCoverage {
  const total = cells.reduce((a, c) => a + c.raw_rows, 0);
  const eligible = cells.reduce((a, c) => a + c.eligible, 0);
  const excluded = cells.reduce((a, c) => a + c.excluded_rows, 0);

  const group = <K extends keyof MetadataCell>(key: K) => {
    const m = new Map<string, MetadataCell[]>();
    for (const c of cells) {
      const raw = c[key];
      const k = raw == null || String(raw).trim() === '' ? '' : String(raw);
      const list = m.get(k) ?? [];
      list.push(c);
      m.set(k, list);
    }
    return m;
  };

  const sum = (list: MetadataCell[], field: 'raw_rows' | 'eligible' | 'excluded_rows' = 'raw_rows') =>
    list.reduce((a, c) => a + c[field], 0);

  /* ---- difficulty ------------------------------------------------- */
  const diffGroup = group('difficulty');
  const difficultyValues = orderCategories(
    unionCategories(diffGroup.keys(), scopeCategories.difficulty),
    DIFFICULTY_ORDER,
  );
  const difficulty: DimensionRow[] = difficultyValues.map((d) => ({
    category: d,
    current: sum(diffGroup.get(d) ?? []),
    evaluation: evaluate(sum(diffGroup.get(d) ?? []), targets.difficulty, d),
    filter: { difficulty: d },
  }));
  const unlabelledDifficulty = sum(diffGroup.get('') ?? []);
  if (unlabelledDifficulty > 0) {
    difficulty.push({
      category: 'unclassified',
      current: unlabelledDifficulty,
      evaluation: evaluate(unlabelledDifficulty, targets.difficulty, 'unclassified'),
      filter: { difficulty: '__missing' },
    });
  }

  /* ---- question type ---------------------------------------------- */
  const typeGroup = group('question_type');
  const question_type: DimensionRow[] = orderCategories(
    unionCategories(typeGroup.keys(), scopeCategories.question_type),
    [],
  )
    .map((t) => ({
      category: t,
      current: sum(typeGroup.get(t) ?? []),
      evaluation: evaluate(sum(typeGroup.get(t) ?? []), targets.question_type, t),
      filter: { type: t },
    }));
  if (sum(typeGroup.get('') ?? []) > 0) {
    question_type.push({
      category: 'unclassified',
      current: sum(typeGroup.get('') ?? []),
      evaluation: evaluate(sum(typeGroup.get('') ?? []), targets.question_type, 'unclassified'),
      filter: { type: '__missing' },
    });
  }

  /* ---- cognitive --------------------------------------------------- */
  const cogGroup = group('cognitive');
  const cognitive: DimensionRow[] = orderCategories(
    unionCategories(cogGroup.keys(), scopeCategories.cognitive),
    [],
  )
    .map((c) => ({
      category: c,
      current: sum(cogGroup.get(c) ?? []),
      evaluation: evaluate(sum(cogGroup.get(c) ?? []), targets.cognitive, c),
      filter: { cog: c },
    }));
  if (sum(cogGroup.get('') ?? []) > 0) {
    cognitive.push({
      category: 'unclassified',
      current: sum(cogGroup.get('') ?? []),
      evaluation: evaluate(sum(cogGroup.get('') ?? []), targets.cognitive, 'unclassified'),
      filter: { cog: '__missing' },
    });
  }

  /* ---- type × cognitive ------------------------------------------- */
  const pairMap = new Map<string, { qt: string; cg: string; n: number }>();
  for (const c of cells) {
    const qt = c.question_type ?? '';
    const cg = c.cognitive ?? '';
    const k = `${qt}\u0001${cg}`;
    const cur = pairMap.get(k) ?? { qt, cg, n: 0 };
    cur.n += c.raw_rows;
    pairMap.set(k, cur);
  }
  // Combinations that exist elsewhere in the scope but not here: shown as 0 so a
  // missing combination is visible and scoreable, not silently absent.
  for (const qt of unionCategories(typeGroup.keys(), scopeCategories.question_type)) {
    for (const cg of unionCategories(cogGroup.keys(), scopeCategories.cognitive)) {
      const k = `${qt}\u0001${cg}`;
      if (!pairMap.has(k)) pairMap.set(k, { qt, cg, n: 0 });
    }
  }
  /**
   * Does the chapter hold questions of type T at cognitive level C, however many?
   * The API's pairwise view does not cross type with cognitive (it returns one
   * dimension at a time), so existence can be proven but the count inside a cell
   * cannot be derived. Proven-exists + unknown count is reported as a presence cell
   * with no number, never as an invented zero.
   */
  const pairPresence = scopeCategories.pairPresence ?? [];
  const presence = new Map<string, boolean | null>();
  for (const row of pairPresence) {
    presence.set(`${row.question_type}\u0001${row.cognitive}`, row.present);
  }
  const cellFor = (qt: string, cg: string, n: number, observed: boolean) => {
    const known = presence.get(`${qt}\u0001${cg}`);
    const state: 'observed' | 'absent' | 'unknown' =
      n > 0 || known === true
        ? 'observed'
        : known === false && scopeCategories.pairPresenceComplete
          ? 'absent'
          : 'unknown';
    return {
      category: `${qt || 'unclassified'} × ${cognitiveLabel(cg)}`,
      current: n,
      evaluation: evaluate(n, targets.pair, `${qt}|${cg}`),
      // Presence-only drill: the API cannot count inside a type × cognitive cell, so
      // the link opens the cells of that type that are proven to carry that level.
      filter: { type: qt || '__missing', cog: cg || '__missing', pair: '1' },
      question_type: qt,
      cognitive: cg,
      observed,
      presence: state,
    };
  };
  const pair: ChapterCoverage['pair'] = [...pairMap.values()]
    .filter((p) => p.n > 0 || (p.qt && p.cg))
    .sort((a, b) => a.qt.localeCompare(b.qt) || a.cg.localeCompare(b.cg))
    .map((p) => cellFor(p.qt, p.cg, p.n, true));

  /* ---- subtopics --------------------------------------------------- */
  const subMap = new Map<string, { difficulty: Record<string, number>; question_type: Record<string, number>; cognitive: Record<string, number>; n: number }>();
  for (const c of cells) {
    const id = c.subtopic_id ?? '';
    const entry =
      subMap.get(id) ?? { difficulty: {}, question_type: {}, cognitive: {}, n: 0 };
    entry.n += c.raw_rows;
    if (c.difficulty) entry.difficulty[c.difficulty] = (entry.difficulty[c.difficulty] ?? 0) + c.raw_rows;
    if (c.question_type) entry.question_type[c.question_type] = (entry.question_type[c.question_type] ?? 0) + c.raw_rows;
    if (c.cognitive) entry.cognitive[c.cognitive] = (entry.cognitive[c.cognitive] ?? 0) + c.raw_rows;
    subMap.set(id, entry);
  }
  const subtopics = [...subMap.entries()]
    .map(([id, v]) => ({ subtopic_id: id, current: v.n, difficulty: v.difficulty, question_type: v.question_type, cognitive: v.cognitive }))
    .sort((a, b) => a.subtopic_id.localeCompare(b.subtopic_id));

  const allEvals = [...difficulty, ...question_type, ...cognitive].map((d) => d.evaluation);
  const chaptersRollup = rollup(allEvals);

  return {
    chapter_code: chapter.chapter_code,
    subject_code: chapter.subject_code,
    chapter: chapter.chapter,
    total,
    eligible,
    excluded,
    difficulty,
    question_type,
    cognitive,
    pair,
    subtopics,
    unconfigured: chaptersRollup.unconfigured,
    rollup: chaptersRollup,
    empty: total === 0,
  };
}

/** Build coverage for every chapter in a scope, including empty ones. */
export function scopeCoverage(
  chapters: Array<{ chapter_code: string; subject_code: string | null; chapter: string | null }>,
  cells: MetadataCell[],
  targets: CoverageTargetConfig,
  /** Optional type × cognitive presence rows (see PairPresenceRow). */
  pairPresenceRows: PairPresenceRow[] = [],
  /**
   * True only when the presence rows cover the whole bank. When the source view is
   * truncated, "no row" means "not observed", never "does not exist".
   */
  pairPresenceComplete = false,
): ChapterCoverage[] {
  const byChapter = new Map<string, MetadataCell[]>();
  for (const c of cells) {
    const list = byChapter.get(c.chapter_code) ?? [];
    list.push(c);
    byChapter.set(c.chapter_code, list);
  }
  // Vocabulary actually present in the data — the source for explicit zero rows.
  const pairByChapter = new Map<string, PairPresenceRow[]>();
  for (const r of pairPresenceRows) {
    const list = pairByChapter.get(r.chapter_code) ?? [];
    list.push(r);
    pairByChapter.set(r.chapter_code, list);
  }
  const scopeCategories = {
    difficulty: distinctCategories(cells, 'difficulty'),
    question_type: distinctCategories(cells, 'question_type'),
    cognitive: distinctCategories(cells, 'cognitive'),
    pairPresence: pairPresenceRows.filter((r) => r.present === true),
    pairPresenceComplete,
  };
  return chapters.map((ch) =>
    chapterCoverage(ch, byChapter.get(ch.chapter_code) ?? [], targets, {
      ...scopeCategories,
      pairPresence: pairByChapter.get(ch.chapter_code) ?? [],
    }),
  );
}

/* ------------------------------------------------------------------ */
/* Gap detection                                                       */
/* ------------------------------------------------------------------ */

export type GapKind =
  | 'empty_chapter'
  | 'sparse_chapter'
  | 'difficulty'
  | 'question_type'
  | 'cognitive'
  | 'pair'
  | 'subtopic_empty'
  | 'unclassified';

export interface CoverageGap {
  gap_kind: GapKind;
  subject_code: string | null;
  chapter_code: string;
  chapter: string | null;
  dimension: 'difficulty' | 'question_type' | 'cognitive' | 'pair' | 'subtopic' | 'chapter';
  classification: string;
  current: number;
  target: number | null;
  gap_qty: number | null;
  coverage_pct: number | null;
  status: 'met' | 'not_met' | 'unconfigured' | 'not_applicable';
  note: string;
}

/**
 * Every deficiency the brief names, in one list — this is what the export
 * writes and what the gap screen renders.
 */
export function detectGaps(coverage: ChapterCoverage[], targets: CoverageTargetConfig): CoverageGap[] {
  const out: CoverageGap[] = [];
  const push = (g: Omit<CoverageGap, 'gap_kind'> & { gap_kind: GapKind }) => out.push(g);

  for (const ch of coverage) {
    const base = { subject_code: ch.subject_code, chapter_code: ch.chapter_code, chapter: ch.chapter };

    if (ch.empty) {
      push({
        ...base,
        gap_kind: 'empty_chapter',
        dimension: 'chapter',
        classification: 'all questions',
        current: 0,
        target: null,
        gap_qty: null,
        coverage_pct: 0,
        status: 'not_met',
        note: 'The chapter is in the canonical chapter master but has no questions at all.',
      });
    } else if (targets.chapter.minimum_total != null && ch.total < targets.chapter.minimum_total) {
      push({
        ...base,
        gap_kind: 'sparse_chapter',
        dimension: 'chapter',
        classification: 'all questions',
        current: ch.total,
        target: targets.chapter.minimum_total,
        gap_qty: targets.chapter.minimum_total - ch.total,
        coverage_pct: (ch.total / targets.chapter.minimum_total) * 100,
        status: 'not_met',
        note: 'Chapter total is below the configured minimum.',
      });
    }

    const dims: Array<[CoverageGap['dimension'], DimensionRow[]]> = [
      ['difficulty', ch.difficulty],
      ['question_type', ch.question_type],
      ['cognitive', ch.cognitive],
    ];
    for (const [dimension, rows] of dims) {
      for (const row of rows) {
        if (row.evaluation.state === 'met' || row.evaluation.state === 'not_applicable') continue;
        const kind: GapKind =
          row.category === 'unclassified'
            ? 'unclassified'
            : dimension === 'difficulty'
              ? 'difficulty'
              : dimension === 'question_type'
                ? 'question_type'
                : 'cognitive';
        push({
          ...base,
          gap_kind: kind,
          dimension,
          classification: row.category,
          current: row.current,
          target: row.evaluation.target,
          gap_qty: row.evaluation.gap,
          coverage_pct: row.evaluation.coverage_pct,
          status: row.evaluation.state,
          note:
            row.evaluation.state === 'unconfigured'
              ? 'No target configured for this dimension — reported, not scored.'
              : row.category === 'unclassified'
                ? 'Questions carry no value for this dimension; the data needs classifying.'
                : 'Below the configured target.',
        });
      }
    }

    for (const cell of ch.pair) {
      if (cell.evaluation.state !== 'not_met') continue;
      push({
        ...base,
        gap_kind: 'pair',
        dimension: 'pair',
        classification: cell.category,
        current: cell.current,
        target: cell.evaluation.target,
        gap_qty: cell.evaluation.gap,
        coverage_pct: cell.evaluation.coverage_pct,
        status: cell.evaluation.state,
        note: 'Question-type × cognitive-level combination below target.',
      });
    }

    for (const sub of ch.subtopics) {
      if (sub.current > 0) continue;
      push({
        ...base,
        gap_kind: 'subtopic_empty',
        dimension: 'subtopic',
        classification: sub.subtopic_id || '(no subtopic id)',
        current: 0,
        target: targets.subtopic.target,
        gap_qty: targets.subtopic.target,
        coverage_pct: targets.subtopic.target ? 0 : null,
        status: targets.subtopic.target == null ? 'unconfigured' : 'not_met',
        note: 'A canonical subtopic of this chapter holds no questions.',
      });
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Scope roll-up (never lets one chapter hide another)                 */
/* ------------------------------------------------------------------ */
export interface ScopeSummary {
  chapters: number;
  chapters_empty: number;
  chapters_complete: number;
  chapters_incomplete: number;
  chapters_unconfigured: number;
  questions: number;
  eligible: number;
  dimension_met: number;
  dimension_not_met: number;
  dimension_unconfigured: number;
  gaps: number;
}

export function summariseScope(coverage: ChapterCoverage[], gaps: CoverageGap[]): ScopeSummary {
  const chaptersComplete = coverage.filter((c) => !c.empty && c.rollup.not_met === 0 && c.rollup.configured > 0).length;
  return {
    chapters: coverage.length,
    chapters_empty: coverage.filter((c) => c.empty).length,
    chapters_complete: chaptersComplete,
    chapters_incomplete: coverage.filter((c) => !c.empty && c.rollup.not_met > 0).length,
    chapters_unconfigured: coverage.filter((c) => c.rollup.configured === 0).length,
    questions: coverage.reduce((a, c) => a + c.total, 0),
    eligible: coverage.reduce((a, c) => a + c.eligible, 0),
    dimension_met: coverage.reduce((a, c) => a + c.rollup.met, 0),
    dimension_not_met: coverage.reduce((a, c) => a + c.rollup.not_met, 0),
    dimension_unconfigured: coverage.reduce((a, c) => a + c.rollup.unconfigured, 0),
    gaps: gaps.length,
  };
}
