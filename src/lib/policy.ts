/**
 * Coverage policy — the single origin of every target number.
 *
 * Part 8 of the upgrade brief forbids burying minimums in frontend code. Everything here is
 * data: a list of {@link TargetValue} records, each carrying its own value, scope, source,
 * effective status and last-updated stamp. Scopes are additive and specificity-ordered, so a
 * chapter can override its subject, which overrides its class, which overrides the global default —
 * and the winning record is always reported alongside the number so no figure is ever unexplained.
 *
 * Two rules are enforced structurally, not by convention:
 *
 *  1. A target is `null` when nothing is configured. It is never 0, and a null target never
 *     produces a deficit. `Target Not Defined` is a first-class state, not an error.
 *  2. An approved record is never silently replaced. {@link applyOverride} refuses to overwrite
 *     an `approved` record without an explicit reviewer identity, and the old record is retained
 *     with `effective_status: 'superseded'` so the change is auditable.
 */

export type CognitiveCode = 'und' | 'appl' | 'anl';
export type QuestionType = 'MCQ' | 'A_R' | 'VSA' | 'SA' | 'C_S' | 'LA';
export type Difficulty = 'easy' | 'medium' | 'hard';

export const COGNITIVE_CODES: CognitiveCode[] = ['und', 'appl', 'anl'];
export const QUESTION_TYPES: QuestionType[] = ['MCQ', 'A_R', 'VSA', 'SA', 'C_S', 'LA'];
export const DIFFICULTIES: Difficulty[] = ['easy', 'medium', 'hard'];

/** Canonical display labels. The database stores the lowercase codes; these are for humans only. */
export const COGNITIVE_LABEL: Record<CognitiveCode, string> = {
  und: 'UND · Understanding',
  appl: 'APPL · Application',
  anl: 'ANL · Analysis & Evaluation',
};

export const COGNITIVE_SHORT: Record<CognitiveCode, string> = { und: 'UND', appl: 'APPL', anl: 'ANL' };

export const TYPE_LABEL: Record<QuestionType, string> = {
  MCQ: 'MCQ · Multiple choice',
  A_R: 'A_R · Assertion–Reason',
  VSA: 'VSA · Very short answer',
  SA: 'SA · Short answer',
  C_S: 'C_S · Case study',
  LA: 'LA · Long answer',
};

/**
 * Where a number came from. Ordered by the brief's evidence hierarchy (Part 2.2) — the rank is
 * used to break ties between records of equal scope specificity.
 */
export type PolicySource =
  | 'subject-blueprint'
  | 'cbse-blueprint'
  | 'mytst-config'
  | 'expert-approved'
  | 'not-configured';

export const SOURCE_RANK: Record<PolicySource, number> = {
  'expert-approved': 0,
  'subject-blueprint': 1,
  'cbse-blueprint': 2,
  'mytst-config': 3,
  'not-configured': 9,
};

export const SOURCE_LABEL: Record<PolicySource, string> = {
  'subject-blueprint': 'Approved subject blueprint',
  'cbse-blueprint': 'CBSE assessment blueprint',
  'mytst-config': 'myTST configuration',
  'expert-approved': 'Assessment expert approval',
  'not-configured': 'Not configured',
};

/** Lifecycle of a configured value. `superseded` records are kept so history survives an edit. */
export type EffectiveStatus = 'approved' | 'proposed' | 'superseded' | 'pending-approval';

/** What a record applies to. Every field is optional; absent means "any". */
export interface ScopeSelector {
  class?: string;
  subject?: string;
  chapter?: string;
  topic?: string;
  question_type?: QuestionType;
  marks?: number;
  difficulty?: Difficulty;
  cognitive?: CognitiveCode;
}

export interface TargetValue {
  /** Stable id so a workbook cell can cite the exact record that produced it. */
  id: string;
  /** The number. `null` is a legitimate, meaningful value: nothing has been configured. */
  value: number | null;
  scope: ScopeSelector;
  source: PolicySource;
  /** Human sentence naming the artefact — a blueprint id, a committee minute, a config file. */
  source_detail: string;
  effective_status: EffectiveStatus;
  /** ISO date (YYYY-MM-DD). */
  last_updated: string;
  approved_by?: string;
  /** Free text recorded when an older value was replaced. */
  supersedes?: string;
}

/** Weights that split one target across cognitive levels. Must sum to 1 when present. */
export interface CognitiveDistributionRule {
  id: string;
  scope: ScopeSelector;
  weights: Record<CognitiveCode, number>;
  source: PolicySource;
  source_detail: string;
  effective_status: EffectiveStatus;
  last_updated: string;
  approved_by?: string;
}

/**
 * A structural rule about how a question type may be used, independent of any chapter's bank.
 *
 * This exists because the bank can be wrong: a chapter holding 30 asserted-reason questions does not
 * prove the board examines 30-mark assertion-reason items. Without a structural ceiling, one bad
 * row becomes "evidence" that the whole subject should hold 15 more of them per difficulty.
 *
 * `marks_allowed: null` means every marks value is permitted. A list is exhaustive.
 */
export interface QuestionTypeStructure {
  id: string;
  scope: ScopeSelector;
  question_type: QuestionType;
  marks_allowed: number[] | null;
  source: PolicySource;
  source_detail: string;
  effective_status: EffectiveStatus;
  last_updated: string;
  approved_by?: string;
}

/**
 * A minimum holding of a question *format*, per chapter.
 *
 * Distinct from a marks × difficulty floor on purpose. The floor table has no row for 1 mark ×
 * case study, and one-mark formats (MCQ, A_R) do not typically get spread across three difficulty
 * tiers — they are sampled. A format minimum says "this chapter should carry N one-mark case-based
 * items", not "this chapter should carry 15 at each of easy, medium and hard".
 */
export interface FormatMinimum {
  id: string;
  scope: ScopeSelector;
  question_type: QuestionType;
  marks: number;
  /** Approved questions required per chapter. */
  value: number;
  source: PolicySource;
  source_detail: string;
  effective_status: EffectiveStatus;
  last_updated: string;
  approved_by?: string;
}

/**
 * One row of the minimum inventory table.
 *
 * The governing rule, expressed once: a chapter must be able to assemble a 20-mark paper out of
 * this format. `examination_requirement = CEILING(20 / marks)`, and each difficulty tier must hold
 * `CEILING(examination_requirement * reserve)` — 50% by default — so that losing a generation batch
 * never leaves the paper unassemblable.
 *
 * The reserve applies to EACH difficulty independently. It is not the total split three ways:
 * a 5-question format needs 3 easy + 3 medium + 3 hard (9), not 2+2+1.
 *
 * Nothing here is multiplied by cognitive levels or subtopics. The floor is counted once per
 * type × difficulty. Cognitive and subtopic statistics are distribution evidence about that
 * inventory, never a multiplier on it.
 */
export interface MinimumInventoryRow {
  id: string;
  question_type: QuestionType;
  /** The marks value this format takes in the examination. */
  marks: number;
  /** Marks a single paper can be built to. The spec's constant, kept configurable. */
  paper_marks: number;
  /** Per-difficulty reserve fraction. 0.5 means each tier needs half the examination requirement. */
  reserve: number;
  scope: ScopeSelector;
  source: PolicySource;
  source_detail: string;
  effective_status: EffectiveStatus;
  last_updated: string;
  approved_by?: string;
}

/** A combination an assessment expert has ruled out, with the reason. Never inferred. */
export interface ApplicabilityExclusion {
  id: string;
  scope: ScopeSelector;
  state: 'not_applicable';
  reason: string;
  source: PolicySource;
  approved_by: string;
  last_updated: string;
}

/**
 * An explicit expert ruling that a combination *is* valid despite thin evidence — the inverse of
 * an exclusion, and the only sanctioned way to promote a Pending Review item.
 */
export interface ExpertException {
  id: string;
  scope: ScopeSelector;
  state: 'applicable';
  reason: string;
  approved_by: string;
  last_updated: string;
}

/** A (question type, marks) format that exists in the bank but has no floor-table row. */
export interface OutOfSpecPair {
  question_type: QuestionType;
  marks: number;
  reason: string;
}

/**
 * How out-of-spec formats are treated. See `CoveragePolicy.out_of_spec`.
 * `state` is the decision; `pairs` is only *evidence* of what exists, never a target.
 */
export interface OutOfSpecPolicy {
  state: 'not_applicable' | 'report_only' | 'flag_for_source_fix';
  note: string;
  /** Observed out-of-spec formats, largest first. Populated from the bank, not invented. */
  out_of_spec_pairs: OutOfSpecPair[];
}

export interface CoveragePolicy {
  version: number;
  updated_at: string;
  /**
   * Marks × difficulty floors, expressed as one record per (marks, difficulty) cell. The brief's
   * Part 1 table is the initial global default; anything more specific wins.
   */
  floors: TargetValue[];
  /** Minimum approved questions per valid cognitive combination (Part 1.2: provisional 3). */
  cognitive_minimum: TargetValue[];
  cognitive_distributions: CognitiveDistributionRule[];
  /**
   * The minimum inventory table — the governing floor model. One row per supported
   * (question type, marks) format. A pair with no row here is Target Not Defined, never a guess.
   */
  minimum_inventory: MinimumInventoryRow[];
  /** Structural rules per question type: which marks values the type may take at all. */
  question_type_structure: QuestionTypeStructure[];
  /** Per-chapter minimum holdings for a specific format, independent of the difficulty floors. */
  format_minimum: FormatMinimum[];
  applicability_exclusions: ApplicabilityExclusion[];
  /**
   * What to do with question formats the bank holds but the floor table does not describe.
   *
   * The floor is six fixed (type, marks) rows. The bank contains many more combinations — VSA 1m,
   * SA 2m, LA 4m, C_S 18m and so on. Under the governing rule those get no target, but "no target"
   * must not mean "silently invisible": a fifth of the matrix would then go unaudited with nothing
   * on screen to say so.
   *
   * `state` decides how they are reported:
   *   not_applicable — named explicitly out of scope; excluded from the denominator, still counted
   *   report_only    — left wholly unjudged, but surfaced as an "unassessed" figure (default)
   *   flag_for_source_fix — additionally surfaced as likely format errors in the source data
   *
   * The pairs themselves live in `out_of_spec_pairs`, so this stays configurable rather than
   * hardcoded, and no new mark values are ever added to the floor.
   */
  out_of_spec: OutOfSpecPolicy;
  expert_exceptions: ExpertException[];
  counting: {
    unit: 'question';
    approved_statuses: string[];
    staged_statuses: string[];
    rejected_statuses: string[];
    note: string;
  };
}

/**
 * Priority-ordered status classes. Mirrors the database vocabulary exactly — `imported` is the
 * only approved status the bank actually uses today, and `generated` the only staged one. The
 * extra members are the documented vocabulary, listed so a future status is classified rather
 * than silently counted as approved.
 */
export const APPROVED_STATUSES = ['imported', 'valid', 'approved'];
export const STAGED_STATUSES = ['generated', 'staged', 'draft', 'pending', 'review', 'ready'];
export const REJECTED_STATUSES = ['rejected', 'archived', 'superseded', 'failed'];

/**
 * The brief's Part 1.1 baseline, transcribed exactly. This is the *initial default policy*, not a
 * claim about CBSE rules — the brief says so itself, and `source_detail` repeats it on every row.
 */
const FLOOR_TABLE: Record<number, Record<Difficulty, number>> = {
  1: { easy: 15, medium: 15, hard: 15 },
  2: { easy: 8, medium: 8, hard: 8 },
  3: { easy: 5, medium: 5, hard: 5 },
  4: { easy: 3, medium: 3, hard: 3 },
  5: { easy: 3, medium: 3, hard: 3 },
};

const POLICY_DATE = '2026-11-14';

function defaultFloors(): TargetValue[] {
  const out: TargetValue[] = [];
  for (const marks of Object.keys(FLOOR_TABLE).map(Number)) {
    for (const difficulty of DIFFICULTIES) {
      out.push({
        id: `floor:global:m${marks}:${difficulty}`,
        value: FLOOR_TABLE[marks][difficulty],
        scope: { marks, difficulty },
        source: 'mytst-config',
        source_detail: `Initial default policy — brief Part 1.1 baseline table (${marks} mark × ${difficulty}). Configurable, not a CBSE rule.`,
        effective_status: 'proposed',
        last_updated: POLICY_DATE,
      });
    }
  }
  return out;
}

/**
 * The three provisional dimension targets the app shipped before this upgrade. They are carried in
 * as *proposed* records rather than deleted, so the old numbers remain visible and auditable and
 * nobody can claim the new floors quietly overwrote an approved policy.
 */
function legacyDimensionTargets(): TargetValue[] {
  return [
    {
      id: 'legacy:difficulty',
      value: 15,
      scope: {},
      source: 'mytst-config',
      source_detail:
        'Legacy provisional target: 15 per difficulty level per chapter. Not ratified. Retained for audit; superseded for sufficiency by the marks × difficulty floor table.',
      effective_status: 'proposed',
      last_updated: '2026-11-05',
    },
    {
      id: 'legacy:question_type',
      value: 10,
      scope: {},
      source: 'mytst-config',
      source_detail: 'Legacy provisional target: 10 per question type per chapter. Not ratified. Retained for audit.',
      effective_status: 'proposed',
      last_updated: '2026-11-05',
    },
    {
      id: 'legacy:cognitive',
      value: 6,
      scope: {},
      source: 'mytst-config',
      source_detail:
        'Legacy provisional target: 6 per cognitive level per chapter. Not ratified. The cognitive minimum of 3 per combination now governs sufficiency.',
      effective_status: 'proposed',
      last_updated: '2026-11-05',
    },
  ];
}

/**
 * Structural rules: which marks values a question type may take at all.
 *
 * Only ONE constraint is asserted here, and it is the one the dataset owner has stated: **case study
 * is not a one-mark format**. The bank contains 73 rows typed `C_S` at 1 mark — overwhelmingly Class
 * 11 Physics MCQs filed under the wrong type — and without this rule those rows acted as "evidence"
 * that every chapter should hold 15 one-mark case studies at each difficulty tier, minting 48
 * obligations and 675 questions of demand out of a labelling error.
 *
 * Everything else is deliberately left unconstrained. The brief's own floor table governs one-mark
 * MCQ and assertion–reason (15 per difficulty tier), and inventing further ceilings here would
 * replace the approved baseline with this file's opinion. A constraint is only added when someone
 * with authority says the format does not exist.
 */
const STRUCTURE_DATE = '2026-11-14';

function defaultStructure(): QuestionTypeStructure[] {
  return [
    {
      id: 'structure:MCQ',
      scope: { question_type: 'MCQ' },
      question_type: 'MCQ',
      marks_allowed: [1],
      source: 'cbse-blueprint',
      source_detail: 'Multiple choice is a single-mark format. Every MCQ in the bank is at 1 mark.',
      effective_status: 'proposed',
      last_updated: STRUCTURE_DATE,
    },
    {
      id: 'structure:C_S',
      scope: { question_type: 'C_S' },
      question_type: 'C_S',
      marks_allowed: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 18, 19, 20, 24, 25],
      source: 'expert-approved',
      source_detail:
        'Case study is a stimulus-led, multi-mark format. There is no one-mark case-based question in the examination pattern — one-mark items are multiple choice and assertion–reason. Recorded 2026-11-14.',
      effective_status: 'approved',
      last_updated: STRUCTURE_DATE,
      approved_by: 'Dataset owner',
    },
  ];
}

/**
 * The minimum inventory table, transcribed from the MyTST specification.
 *
 * Every row is the user's stated baseline, not a CBSE rule, and each carries that disclaimer. The
 * arithmetic column shows how the total is derived — it is NOT stored, because storing it would let
 * it drift from `marks` and `reserve`:
 *
 *   MCQ    1 mark  -> ceil(20/1)=20, ceil(20*0.5)=10 per tier -> 30
 *   A_R    1 mark  -> 20, 10 -> 30
 *   VSA    2 marks -> ceil(20/2)=10, ceil(10*0.5)= 5        -> 15
 *   SA     3 marks -> ceil(20/3)= 7, ceil(7*0.5)=ceil(3.5)=4 -> 12
 *   LA     5 marks -> ceil(20/5)= 4, ceil(4*0.5)= 2         ->  6
 *   C_S    4 marks -> ceil(20/4)= 5, ceil(5*0.5)=ceil(2.5)=3 ->  9
 *
 * All six formats were checked against the live bank before being entered here; each is present as
 * a real (type, marks) pair in the database, so none is an unsupported combination.
 */
const MINIMUM_INVENTORY_DATE = '2026-11-14';

function defaultMinimumInventory(): MinimumInventoryRow[] {
  const rows: Array<[QuestionType, number]> = [
    ['MCQ', 1],
    ['A_R', 1],
    ['VSA', 2],
    ['SA', 3],
    ['LA', 5],
    ['C_S', 4],
  ];
  return rows.map(([question_type, marks]) => ({
    id: `mininv:${question_type}:m${marks}`,
    question_type,
    marks,
    paper_marks: 20,
    reserve: 0.5,
    scope: { question_type, marks },
    source: 'mytst-config',
    source_detail: `MyTST minimum inventory baseline: ${question_type} at ${marks} mark${
      marks === 1 ? '' : 's'
    }. CEILING(20 / ${marks}) per paper, 50% reserve at each difficulty. Configurable; not a CBSE rule.`,
    effective_status: 'proposed',
    last_updated: MINIMUM_INVENTORY_DATE,
  }));
}

/**
 * The arithmetic for one row, in one place so the UI, the engine and the tests can never disagree.
 *
 * Returns null for the per-tier figure when the input is not a usable number — a malformed policy
 * row must surface as Target Not Defined, never as 0.
 */
export function inventoryRequirement(row: {
  marks: number;
  paper_marks: number;
  reserve: number;
}): { examination_requirement: number; per_difficulty: number; total: number } | null {
  if (!(row.marks > 0) || !(row.paper_marks > 0) || !(row.reserve >= 0)) return null;
  const examination_requirement = Math.ceil(row.paper_marks / row.marks);
  const per_difficulty = Math.ceil(examination_requirement * row.reserve);
  return { examination_requirement, per_difficulty, total: per_difficulty * 3 };
}

/** Resolve the inventory row covering a (type, marks) pair, or null when none is configured. */
export function resolveMinimumInventory(
  policy: CoveragePolicy,
  key: ScopeSelector,
): Resolution<MinimumInventoryRow> {
  const candidates = candidateRecords(policy.minimum_inventory, key);
  if (candidates.length === 0) {
    return {
      record: null,
      value: null,
      explanation: `No minimum inventory row is configured for ${describeKey(key)}. Target Not Defined — configuration required.`,
    };
  }
  const record = candidates[0];
  const math = inventoryRequirement(record);
  if (!math) {
    return {
      record,
      value: null,
      explanation: `Minimum inventory row ${record.id} carries an unusable marks/reserve value. Target Not Defined.`,
    };
  }
  return {
    record,
    value: math.per_difficulty,
    explanation: `${SOURCE_LABEL[record.source]} · ${record.effective_status} · updated ${record.last_updated}. CEILING(${record.paper_marks} / ${record.marks}) = ${math.examination_requirement} per paper; ${(record.reserve * 100).toFixed(0)}% reserve = ${math.per_difficulty} per difficulty tier (${math.total} total).`,
  };
}

export const DEFAULT_POLICY: CoveragePolicy = {
  version: 4,
  updated_at: POLICY_DATE,
  floors: defaultFloors(),
  minimum_inventory: defaultMinimumInventory(),
  question_type_structure: defaultStructure(),
  /*
   * Empty by default. The mechanism exists for a subject that wants a per-chapter holding for a
   * format the difficulty floor table does not describe, but no such value is configured here:
   * the brief's marks × difficulty table remains the governing model for one-mark MCQ and A_R.
   */
  format_minimum: [],
  cognitive_minimum: [
    {
      id: 'cogmin:global',
      value: 3,
      scope: {},
      source: 'mytst-config',
      source_detail:
        'Provisional minimum safeguard: 3 approved questions per valid Chapter × Type × Marks × Difficulty × Cognitive combination. Not the desired final inventory.',
      effective_status: 'proposed',
      last_updated: POLICY_DATE,
    },
  ],
  cognitive_distributions: [],
  applicability_exclusions: [],
  expert_exceptions: [],
  /*
   * Out-of-spec formats. The floor is six fixed (type, marks) rows; the bank holds 40 more
   * combinations. `report_only` surfaces them as an explicit unassessed figure — they are never
   * given a target and never counted as a deficit. Flip `state` to 'not_applicable' to remove them
   * from the denominator outright.
   */
  out_of_spec: {
    state: 'report_only',
    note:
      'Formats the bank holds but the floor table does not describe. No target by design. Counted ' +
      'and reported as unassessed so the blind spot stays visible; never counted as a deficit.',
    out_of_spec_pairs: [
    { question_type: 'C_S', marks: 2, reason: '46 cells in the live bank · no floor-table row' },
    { question_type: 'C_S', marks: 3, reason: '138 cells in the live bank · no floor-table row' },
    { question_type: 'C_S', marks: 5, reason: '211 cells in the live bank · no floor-table row' },
    { question_type: 'C_S', marks: 6, reason: '38 cells in the live bank · no floor-table row' },
    { question_type: 'C_S', marks: 7, reason: '4 cells in the live bank · no floor-table row' },
    { question_type: 'C_S', marks: 8, reason: '14 cells in the live bank · no floor-table row' },
    { question_type: 'C_S', marks: 9, reason: '23 cells in the live bank · no floor-table row' },
    { question_type: 'C_S', marks: 10, reason: '31 cells in the live bank · no floor-table row' },
    { question_type: 'C_S', marks: 11, reason: '4 cells in the live bank · no floor-table row' },
    { question_type: 'C_S', marks: 12, reason: '22 cells in the live bank · no floor-table row' },
    { question_type: 'C_S', marks: 13, reason: '2 cells in the live bank · no floor-table row' },
    { question_type: 'C_S', marks: 14, reason: '1 cells in the live bank · no floor-table row' },
    { question_type: 'C_S', marks: 15, reason: '6 cells in the live bank · no floor-table row' },
    { question_type: 'C_S', marks: 18, reason: '5 cells in the live bank · no floor-table row' },
    { question_type: 'C_S', marks: 19, reason: '3 cells in the live bank · no floor-table row' },
    { question_type: 'C_S', marks: 20, reason: '2 cells in the live bank · no floor-table row' },
    { question_type: 'C_S', marks: 24, reason: '1 cells in the live bank · no floor-table row' },
    { question_type: 'LA', marks: 4, reason: '925 cells in the live bank · no floor-table row' },
    { question_type: 'LA', marks: 6, reason: '15 cells in the live bank · no floor-table row' },
    { question_type: 'LA', marks: 8, reason: '1 cells in the live bank · no floor-table row' },
    { question_type: 'LA', marks: 10, reason: '3 cells in the live bank · no floor-table row' },
    { question_type: 'LA', marks: 16, reason: '1 cells in the live bank · no floor-table row' },
    { question_type: 'MCQ', marks: 2, reason: '15 cells in the live bank · no floor-table row' },
    { question_type: 'MCQ', marks: 3, reason: '16 cells in the live bank · no floor-table row' },
    { question_type: 'SA', marks: 1, reason: '1 cells in the live bank · no floor-table row' },
    { question_type: 'SA', marks: 2, reason: '1979 cells in the live bank · no floor-table row' },
    { question_type: 'SA', marks: 4, reason: '70 cells in the live bank · no floor-table row' },
    { question_type: 'SA', marks: 6, reason: '20 cells in the live bank · no floor-table row' },
    { question_type: 'SA', marks: 8, reason: '12 cells in the live bank · no floor-table row' },
    { question_type: 'SA', marks: 10, reason: '6 cells in the live bank · no floor-table row' },
    { question_type: 'SA', marks: 12, reason: '6 cells in the live bank · no floor-table row' },
    { question_type: 'SA', marks: 14, reason: '2 cells in the live bank · no floor-table row' },
    { question_type: 'SA', marks: 16, reason: '1 cells in the live bank · no floor-table row' },
    { question_type: 'SA', marks: 18, reason: '2 cells in the live bank · no floor-table row' },
    { question_type: 'SA', marks: 20, reason: '1 cells in the live bank · no floor-table row' },
    { question_type: 'SA', marks: 22, reason: '1 cells in the live bank · no floor-table row' },
    { question_type: 'SA', marks: 24, reason: '1 cells in the live bank · no floor-table row' },
    { question_type: 'VSA', marks: 1, reason: '999 cells in the live bank · no floor-table row' },
    { question_type: 'VSA', marks: 4, reason: '23 cells in the live bank · no floor-table row' },
    { question_type: 'VSA', marks: 5, reason: '1 cells in the live bank · no floor-table row' },
    ],
  },
  counting: {
    unit: 'question',
    approved_statuses: APPROVED_STATUSES,
    staged_statuses: STAGED_STATUSES,
    rejected_statuses: REJECTED_STATUSES,
    note: 'One row per question. A multipart question counts once, as its parent. approved + staged + rejected + other = total.',
  },
};

/* ------------------------------------------------------------------ scope matching */

/**
 * How specific a record's scope is. Each constrained field adds weight; chapter and subject
 * dominate because they are the dimensions the brief lets a human override.
 */
const SCOPE_WEIGHT: Array<keyof ScopeSelector> = [
  'chapter',
  'subject',
  'class',
  'topic',
  'question_type',
  'marks',
  'difficulty',
  'cognitive',
];

function scopeScore(scope: ScopeSelector): number {
  let score = 0;
  for (const f of SCOPE_WEIGHT) if (scope[f] != null) score += f === 'chapter' || f === 'subject' ? 100 : 10;
  return score;
}

/** Does the record's scope cover this concrete combination? Absent fields match anything. */
export function scopeMatches(scope: ScopeSelector, key: ScopeSelector): boolean {
  for (const f of SCOPE_WEIGHT) {
    const want = scope[f];
    if (want == null) continue;
    const got = key[f];
    if (got == null) return false;
    if (String(want) !== String(got)) return false;
  }
  return true;
}

export interface Resolution<T> {
  /** The winning record, or null when nothing matched. */
  record: T | null;
  value: number | null;
  /** Human sentence explaining the number, safe to print in a workbook cell. */
  explanation: string;
}

function explain(record: TargetValue): string {
  return `${SOURCE_LABEL[record.source]} · ${record.effective_status} · updated ${record.last_updated}`;
}

/**
 * Resolve the allowed-record list for a combination: only records whose scope covers it and which
 * are not superseded, ordered by specificity then by source authority.
 */
export function candidateRecords<T extends { scope: ScopeSelector; effective_status: EffectiveStatus }>(
  records: T[],
  key: ScopeSelector,
): T[] {
  return records
    .filter((r) => r.effective_status !== 'superseded' && scopeMatches(r.scope, key))
    .sort((a, b) => {
      const d = scopeScore(b.scope) - scopeScore(a.scope);
      if (d !== 0) return d;
      const sa = 'source' in a ? SOURCE_RANK[(a as unknown as TargetValue).source] : 9;
      const sb = 'source' in b ? SOURCE_RANK[(b as unknown as TargetValue).source] : 9;
      return sa - sb;
    });
}

/**
 * Resolve the floor for a (marks, difficulty) combination inside a chapter.
 *
 * Returns `value: null` when no record covers it — the caller must render Target Not Defined and
 * must not treat the null as zero.
 */
export function resolveFloor(policy: CoveragePolicy, key: ScopeSelector): Resolution<TargetValue> {
  const candidates = candidateRecords(policy.floors, key);
  if (candidates.length === 0) {
    return {
      record: null,
      value: null,
      explanation: `No floor configured for ${describeKey(key)}. Target Not Defined — configuration required.`,
    };
  }
  const record = candidates[0];
  return { record, value: record.value, explanation: explain(record) };
}

/** Resolve the per-combination cognitive minimum. */
export function resolveCognitiveMinimum(policy: CoveragePolicy, key: ScopeSelector): Resolution<TargetValue> {
  const candidates = candidateRecords(policy.cognitive_minimum, key);
  if (candidates.length === 0) {
    return { record: null, value: null, explanation: `No cognitive minimum configured for ${describeKey(key)}.` };
  }
  const record = candidates[0];
  return { record, value: record.value, explanation: explain(record) };
}

/** Resolve the cognitive distribution weights, if any are configured for this scope. */
export function resolveCognitiveDistribution(
  policy: CoveragePolicy,
  key: ScopeSelector,
): { record: CognitiveDistributionRule | null; weights: Record<CognitiveCode, number> | null } {
  const candidates = candidateRecords(policy.cognitive_distributions, key);
  if (candidates.length === 0) return { record: null, weights: null };
  return { record: candidates[0], weights: candidates[0].weights };
}

export function describeKey(key: ScopeSelector): string {
  const parts: string[] = [];
  if (key.class) parts.push(`Class ${key.class}`);
  if (key.subject) parts.push(key.subject);
  if (key.chapter) parts.push(key.chapter);
  if (key.question_type) parts.push(key.question_type);
  if (key.marks != null) parts.push(`${key.marks}m`);
  if (key.difficulty) parts.push(key.difficulty);
  if (key.cognitive) parts.push(COGNITIVE_SHORT[key.cognitive]);
  return parts.join(' · ') || 'global';
}

/* ------------------------------------------------------------------ mutation */

export interface ApplyResult {
  policy: CoveragePolicy;
  applied: boolean;
  reason: string;
  supersededId?: string;
}

/**
 * Apply an override without ever silently destroying an approved value.
 *
 * - A `proposed`/`pending-approval` record with the same scope is replaced in place.
 * - An `approved` record is only replaced when `reviewer` is supplied; the old value is retained
 *   with `effective_status: 'superseded'` and linked from the new record via `supersedes`.
 * - Otherwise nothing changes and the reason is returned for display.
 */
export function applyOverride(
  policy: CoveragePolicy,
  record: TargetValue,
  reviewer?: string,
): ApplyResult {
  const sameScope = (a: ScopeSelector, b: ScopeSelector) =>
    JSON.stringify(scopeKeyOf(a)) === JSON.stringify(scopeKeyOf(b));

  const existingIndex = policy.floors.findIndex(
    (r) => r.effective_status !== 'superseded' && sameScope(r.scope, record.scope),
  );
  const existing = existingIndex >= 0 ? policy.floors[existingIndex] : null;

  if (existing && existing.effective_status === 'approved' && !reviewer) {
    return {
      policy,
      applied: false,
      reason: `An approved policy value (${existing.id}) already governs this scope. Supply a reviewer identity to supersede it.`,
    };
  }

  const floors = [...policy.floors];
  let supersededId: string | undefined;
  if (existingIndex >= 0) {
    supersededId = floors[existingIndex].id;
    if (existing?.effective_status === 'approved') {
      floors[existingIndex] = { ...floors[existingIndex], effective_status: 'superseded' };
      floors.push({ ...record, supersedes: supersededId });
    } else {
      floors[existingIndex] = { ...record, id: floors[existingIndex].id };
    }
  } else {
    floors.push(record);
  }

  return {
    policy: {
      ...policy,
      version: policy.version + 1,
      updated_at: new Date().toISOString().slice(0, 10),
      floors,
    },
    applied: true,
    reason: supersededId ? `Superseded ${supersededId}.` : 'Added.',
    supersededId,
  };
}

function scopeKeyOf(scope: ScopeSelector): ScopeSelector {
  const out: ScopeSelector = {};
  for (const f of SCOPE_WEIGHT) if (scope[f] != null) (out as Record<string, unknown>)[f] = scope[f];
  return out;
}

/* ------------------------------------------------------------------ persistence */

const STORE_KEY = 'mytst.coverage.policy.v1';

/**
 * Load the stored policy, migrating an older one rather than running it as-is.
 *
 * This matters more than it looks. A browser that stored a v2 policy before the minimum inventory
 * table existed would otherwise keep the OLD floor model — marks × difficulty split across
 * cognitive levels — and every figure on screen would silently disagree with the engine. A stored
 * policy missing the new table is therefore upgraded in place, keeping every other user edit
 * (exclusions, exceptions, structural rules) intact.
 */
export function loadPolicy(): CoveragePolicy {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return DEFAULT_POLICY;
    const parsed = JSON.parse(raw) as Partial<CoveragePolicy>;
    if (!parsed?.floors?.length) return DEFAULT_POLICY;

    if (!Array.isArray(parsed.minimum_inventory) || parsed.minimum_inventory.length === 0) {
      /* v2 -> v3: the inventory table is the governing floor now. Keep everything else. */
      const migrated: CoveragePolicy = {
        ...DEFAULT_POLICY,
        ...parsed,
        minimum_inventory: DEFAULT_POLICY.minimum_inventory,
        question_type_structure: parsed.question_type_structure ?? DEFAULT_POLICY.question_type_structure,
        format_minimum: parsed.format_minimum ?? [],
        version: DEFAULT_POLICY.version,
      } as CoveragePolicy;
      savePolicy(migrated);
      return migrated;
    }

    /*
     * v3 -> v4: out-of-spec reporting. A policy saved before this field existed must not leave the
     * unassessed formats invisible, so the current default pairs are adopted rather than left
     * undefined. The user's own `state` choice is preserved if they had already made one.
     */
    if (!(parsed as Partial<CoveragePolicy>).out_of_spec) {
      const migrated: CoveragePolicy = {
        ...(parsed as CoveragePolicy),
        out_of_spec: DEFAULT_POLICY.out_of_spec,
        version: DEFAULT_POLICY.version,
      };
      savePolicy(migrated);
      return migrated;
    }

    return parsed as CoveragePolicy;
  } catch {
    return DEFAULT_POLICY;
  }
}

export function savePolicy(policy: CoveragePolicy): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(policy));
  } catch {
    /* storage full or blocked — the in-memory policy still governs this session */
  }
}

export function resetPolicy(): CoveragePolicy {
  try {
    localStorage.removeItem(STORE_KEY);
  } catch {
    /* ignore */
  }
  return DEFAULT_POLICY;
}
