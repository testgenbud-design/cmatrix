/**
 * Unified sufficiency engine (brief Part 3).
 *
 * Evaluates every dimension at once on the full dimensional key
 * `Class + Subject + Chapter + Type + Marks + Cognitive + Difficulty`
 * (topic and subtopic are carried through to the drill-down and the prompts; targets are
 * chapter-scoped because that is the only grain anyone has configured a policy at).
 *
 * Three separations this module refuses to collapse:
 *
 *  1. REQUIRED vs OBSERVED. `required` comes from policy. `approved`/`staged` come from the bank.
 *     A null requirement never becomes a zero requirement.
 *  2. APPROVED vs PIPELINE. `remaining_deficit` uses approved only. `pipeline_deficit` subtracts
 *     staged and is reported separately — never as the headline number.
 *  3. OBLIGATION vs UNKNOWN. Only `applicable` combinations produce a deficit. `pending_review`,
 *     `not_applicable` and `target_not_defined` produce none, and are counted separately so the
 *     UI can say how much of the picture is still undecided.
 */
import type { ApplicabilityState, ChapterEvidence, EvidenceTier } from './applicability';
import { checkStructure, classifyApplicability, combineState, gapId, pairKey } from './applicability';
import type {
  CognitiveCode,
  CoveragePolicy,
  Difficulty,
  QuestionType,
  ScopeSelector,
} from './policy';
import {
  COGNITIVE_CODES,
  DIFFICULTIES,
  candidateRecords,
  inventoryRequirement,
  resolveCognitiveDistribution,
  resolveCognitiveMinimum,
  resolveFloor,
  resolveMinimumInventory,
} from './policy';
import type { FormatMinimum, QuestionTypeStructure } from './policy';

/**
 * Resolve which marks values a question type is allowed to take.
 * `null` = unconstrained (no structural rule found).
 */
export function resolveStructure(
  policy: CoveragePolicy,
  key: ScopeSelector & { question_type: QuestionType },
): { rule: QuestionTypeStructure | null; allowed: number[] | null } {
  const candidates = candidateRecords(policy.question_type_structure ?? [], key);
  // Prefer a rule whose scope matches closest; candidateRecords already sorts by specificity.
  const rule = candidates[0] ?? null;
  return { rule, allowed: rule?.marks_allowed ?? null };
}

/** Resolve the per-chapter minimum holding for a specific format. */
export function resolveFormatMinimum(
  policy: CoveragePolicy,
  key: ScopeSelector & { question_type: QuestionType; marks: number },
): { rule: FormatMinimum | null; value: number | null } {
  const candidates = candidateRecords(policy.format_minimum ?? [], key);
  const rule = candidates[0] ?? null;
  return { rule, value: rule?.value ?? null };
}

/** One row of the bank aggregate, as written by scripts/build-cell-aggregate.mjs. */
export interface BankCell {
  class: string;
  subject_code: string;
  chapter_code: string;
  chapter: string | null;
  topic: string | null;
  subtopic_id: string | null;
  subtopic: string | null;
  question_type: string | null;
  marks: string | null;
  cognitive: string | null;
  difficulty: string | null;
  total: number;
  approved: number;
  staged: number;
  rejected: number;
  other: number;
  with_answer: number;
  eligible: number;
  statuses: Record<string, number>;
}

export interface CellAggregateFile {
  generated_at: string;
  source: string;
  /** Questions held back from all counting, with the file that lists them. */
  exclusions?: { file: string; rows: number };
  integrity: {
    rows_read: number;
    endpoint_reported: number;
    cell_total: number;
    approved: number;
    staged: number;
    rejected: number;
    other: number;
  };
  cells: BankCell[];
}

/** Blueprint evidence, as written by scripts/build-blueprint-evidence.mjs. */
export interface BlueprintPair {
  question_type: string;
  marks: number;
  quota: number;
  slot_rows: number;
  cognitive_quota: Record<CognitiveCode, number>;
  cognitive_share: Record<CognitiveCode, number | null>;
  cognitive_present: CognitiveCode[];
  subtopic_count: number;
  production_status: Record<string, number>;
}

export interface BlueprintChapter {
  chapter_code: string;
  chapter_name: string | null;
  blueprint_id: string;
  blueprint_schema: string;
  subject_id: number | null;
  paper_marks: number | null;
  pairs: Record<string, BlueprintPair>;
}

/** Prompt configuration harvested verbatim from the authored blueprint rows. */
export interface SubjectPromptEvidence {
  subject_code: string;
  blueprint_id: string;
  paper_marks: number | null;
  /** Keyed `TYPE|marks`. The authored assessment-design instruction for that pair. */
  structural_rules: Record<string, string[]>;
  /** Keyed `TYPE|marks`. Answer-side word limit, absent when the blueprint does not state one. */
  word_limits: Record<string, string>;
  marking_schemes: Record<string, string>;
}

export interface BlueprintEvidenceFile {
  generated_at: string;
  blueprint_count: number;
  chapters_with_evidence: number;
  bank_chapters: number;
  bank_chapters_with_evidence: number;
  chapters: Record<string, BlueprintChapter>;
  /** Keyed by the bank's own subject_code, so the app never needs its own alias table. */
  subject_config_by_bank_code?: Record<string, SubjectPromptEvidence>;
  aliases?: Record<string, { blueprint_subject: string; chapters_shared: number; matched_by?: string }>;
}

/**
 * A question set aside from coverage counting, with the reason and the type it is believed to be.
 * `format_evidence` marks rows that may still be cited as proof their format exists in the chapter.
 */
export interface ExcludedQuestion {
  question_id: string;
  chapter_code: string;
  subject_code: string;
  marks: number;
  stored_type: string;
  proposed_type: string;
  key_count: number;
  format_evidence: boolean;
  reason: string;
}

export interface ExclusionFile {
  generated_at: string;
  rationale: string;
  counts: Record<string, number>;
  questions: ExcludedQuestion[];
}

export type GapStatus = 'met' | 'deficit' | 'pending_review' | 'not_applicable' | 'target_not_defined';

/**
 * The requirement for one (chapter, type, marks, difficulty), summed across cognitive levels.
 *
 * The engine guarantees that the per-cognitive cell quotas sum to the pair requirement (see
 * `evaluateChapter`), so summing here is exact rather than approximate — a chapter that needs 15
 * MCQs at 1 mark reports 15, and one whose minimum safeguard pushes the split to 9 reports 9.
 * Summing `required` keeps the workbooks and the screen using literally the same arithmetic as the
 * engine, which is the only way a spreadsheet and a headline can be guaranteed to agree.
 */
export function pairRequired(cells: GapCell[]): number {
  return cells.reduce((a, c) => a + (c.required ?? 0), 0);
}

export type Priority = 'P1' | 'P2' | 'P3' | 'P4' | '—';

/** One evaluated combination. This is the row type of workbook Sheet 6. */
export interface GapCell {
  gap_id: string;
  class: string;
  subject_code: string;
  chapter_code: string;
  chapter: string | null;
  question_type: QuestionType;
  marks: number;
  /**
   * Null at this grain by design. The floor is counted once per type × difficulty; a cognitive
   * value here would reintroduce the per-cognitive multiplication the specification forbids.
   * Use {@link cognitive_distribution} for what the approved inventory actually contains.
   */
  cognitive: CognitiveCode | null;
  difficulty: Difficulty;

  /** Effective requirement for this exact cell. `null` means Target Not Defined. */
  required: number | null;
  /** Kept for workbook compatibility; equals the per-difficulty requirement. */
  floor_base: number | null;
  /** No longer used — the cognitive safeguard was removed with the multiplication. */
  cognitive_minimum: number | null;

  /** CEILING(paper_marks / marks) — how many a single paper needs. */
  exam_requirement: number | null;
  /** Requirement at this difficulty: CEILING(exam_requirement × reserve). */
  per_difficulty: number | null;
  /** Minimum inventory across all three tiers (per_difficulty × 3). */
  inventory_total: number | null;
  /** Which cognitive levels the approved questions at this cell occupy, and how many. */
  cognitive_distribution: Partial<Record<CognitiveCode, number>> | null;

  approved: number;
  staged: number;
  rejected: number;
  other: number;
  total: number;

  remaining_deficit: number | null;
  pipeline_deficit: number | null;

  /**
   * Was the split of the floor across cognitive levels taken from an approved distribution, or
   * from the provisional minimum safeguard? `false` means the *split* is Target Not Defined even
   * though the total requirement is real — the distinction the brief draws in Part 1.2.
   */
  distribution_defined: boolean;

  state: ApplicabilityState;
  status: GapStatus;
  evidence_tier: EvidenceTier;
  evidence_reason: string;
  target_source: string;
  distribution_source: string;

  priority: Priority;
  coverage_pct: number | null;
}

/** One (type, marks) pair inside a chapter, with the deficit attributed exactly once. */
export interface PairCoverage {
  pair_key: string;
  question_type: QuestionType;
  marks: number;
  required: number;
  floor_base: number;
  approved: number;
  staged: number;
  remaining_deficit: number;
  pipeline_deficit: number;
  /** Cognitive levels actually populated in this pair — distribution evidence, not a quota. */
  cognitive_levels: CognitiveCode[];
  /** Did an approved distribution set the cognitive split for this pair? */
  distribution_defined: boolean;
  evidence_tier: EvidenceTier;
}

export interface ChapterSufficiency {
  class: string;
  subject_code: string;
  chapter_code: string;
  chapter: string | null;
  blueprint_id: string | null;

  required: number;
  approved: number;
  staged: number;
  rejected: number;
  total: number;
  other: number;

  remaining_deficit: number;
  pipeline_deficit: number;

  /** Number of evaluated cells (any state). */
  cells: number;
  cells_met: number;
  cells_deficit: number;
  cells_pending: number;
  cells_not_applicable: number;
  cells_target_undefined: number;
  /**
   * Of `cells_target_undefined`, how many are out-of-spec formats (bank has them, the floor does
   * not describe them). Reported so the blind spot is a number on screen, not an absence.
   */
  cells_unassessed: number;
  /** Approved questions sitting in those out-of-spec formats. */
  unassessed_questions: number;

  /** Chapters are judged against the floor total for their applicable pairs. */
  meets_minimum: boolean;
  coverage_pct: number | null;

  /** Counts by dimension, for the subject page bullets. */
  type_gaps: number;
  cognitive_gaps: number;
  difficulty_gaps: number;
  combined_gaps: number;

  /** Which dimensions actually carry a deficit, for the subject page and the workbook. */
  type_gap_list: string[];
  cognitive_gap_list: string[];
  difficulty_gap_list: string[];

  /** Per (type, marks) roll-up — the grain the subject page and workbook Sheet 3 use. */
  pairs: PairCoverage[];
  gaps: GapCell[];
  pending: GapCell[];
  not_applicable: GapCell[];
  target_undefined: GapCell[];
}

export interface SubjectSufficiency {
  class: string;
  subject_code: string;
  chapters: ChapterSufficiency[];
  totals: {
    chapters: number;
    chapters_meeting: number;
    chapters_below: number;
    required: number;
    approved: number;
    staged: number;
    rejected: number;
    other: number;
    remaining_deficit: number;
    pipeline_deficit: number;
    combined_gaps: number;
    type_gaps: number;
    cognitive_gaps: number;
    difficulty_gaps: number;
    pending_reviews: number;
    target_undefined: number;
    not_applicable: number;
    /** Out-of-spec formats: held by the bank, absent from the floor. Never a deficit. */
    unassessed_cells: number;
    unassessed_questions: number;
    cells: number;
  };
}

export interface SufficiencyReport {
  generated_at: string;
  policy_version: number;
  subjects: SubjectSufficiency[];
  totals: SubjectSufficiency['totals'];
  /** Bank integrity, copied through so the UI can prove the numbers reconcile. */
  integrity: CellAggregateFile['integrity'];
}

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const normMarks = (v: unknown): number | null => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * Allocate an integer budget across weighted buckets so the parts sum to the whole, using largest
 * remainder. Deterministic: ties break by code order.
 */
export function allocateByWeights(
  total: number,
  codes: CognitiveCode[],
  weights: Record<CognitiveCode, number>,
): Record<CognitiveCode, number> {
  const out = { und: 0, appl: 0, anl: 0 } as Record<CognitiveCode, number>;
  if (total <= 0 || codes.length === 0) return out;
  const wsum = codes.reduce((a, c) => a + (weights[c] ?? 0), 0);
  const effective = wsum > 0 ? weights : Object.fromEntries(codes.map((c) => [c, 1])) as Record<CognitiveCode, number>;
  const esum = wsum > 0 ? wsum : codes.length;

  const raw = codes.map((c) => ({ c, exact: (total * (effective[c] ?? 0)) / esum }));
  let assigned = 0;
  for (const r of raw) {
    out[r.c] = Math.floor(r.exact);
    assigned += out[r.c];
  }
  const remainders = raw
    .map((r) => ({ c: r.c, frac: r.exact - Math.floor(r.exact) }))
    .sort((a, b) => b.frac - a.frac || COGNITIVE_CODES.indexOf(a.c) - COGNITIVE_CODES.indexOf(b.c));
  let left = total - assigned;
  for (let i = 0; left > 0 && i < remainders.length; i++, left--) out[remainders[i].c] += 1;
  // Guard against a weight of exactly 0 leaving `left` behind.
  for (let i = 0; left > 0; i = (i + 1) % remainders.length, left--) out[remainders[i].c] += 1;
  return out;
}

/** Indices the engine builds once and reuses across every chapter. */
export interface SufficiencyInput {
  aggregate: CellAggregateFile;
  evidence: BlueprintEvidenceFile;
  policy: CoveragePolicy;
}

interface ChapterIndex {
  klass: string;
  subject_code: string;
  chapter_code: string;
  chapter: string | null;
  /** cell lookup by `type|marks|cog|difficulty` */
  cells: Map<string, BankCell[]>;
  /** approved counts by `type|marks` */
  pairApproved: Map<string, number>;
  pairStaged: Map<string, number>;
  pairTotal: Map<string, number>;
  /** every (type|marks) pair present in the chapter, any status */
  pairs: Set<string>;
  /** cognitive levels present per pair */
  pairCognitive: Map<string, Set<CognitiveCode>>;
  /** approved/staged counts by `type|marks|difficulty` — the grain the floor is counted at */
  pairDiffApproved: Map<string, number>;
  pairDiffStaged: Map<string, number>;
  /** approved counts by `type|marks|difficulty|cognitive`, for the distribution analysis only */
  pairDiffCog: Map<string, number>;
  pairDiffStagedTotal: Map<string, number>;
  pairDiffRejected: Map<string, number>;
  pairDiffOther: Map<string, number>;
  pairDiffTotal: Map<string, number>;
  approved: number;
  staged: number;
  rejected: number;
  other: number;
  total: number;
}

const cellKey = (type: string, marks: number, cog: string, difficulty: string) =>
  `${type}|${marks}|${cog}|${difficulty}`;
const diffKey = (type: string, marks: number, difficulty: string) => `${type}|${marks}|${difficulty}`;

function indexChapters(aggregate: CellAggregateFile): Map<string, ChapterIndex> {
  const chapters = new Map<string, ChapterIndex>();
  for (const cell of aggregate.cells) {
    const type = String(cell.question_type ?? '').trim();
    const marks = normMarks(cell.marks);
    if (!type || marks == null) continue;

    let ch = chapters.get(cell.chapter_code);
    if (!ch) {
      ch = {
        klass: String(cell.class ?? ''),
        subject_code: String(cell.subject_code ?? ''),
        chapter_code: cell.chapter_code,
        chapter: cell.chapter,
        cells: new Map(),
        pairApproved: new Map(),
        pairStaged: new Map(),
        pairTotal: new Map(),
        pairs: new Set(),
        pairCognitive: new Map(),
        pairDiffApproved: new Map(),
        pairDiffStaged: new Map(),
        pairDiffCog: new Map(),
        pairDiffStagedTotal: new Map(),
        pairDiffRejected: new Map(),
        pairDiffOther: new Map(),
        pairDiffTotal: new Map(),
        approved: 0,
        staged: 0,
        rejected: 0,
        other: 0,
        total: 0,
      };
      chapters.set(cell.chapter_code, ch);
    }

    const pk = pairKey(type, marks);
    ch.pairs.add(pk);
    ch.pairApproved.set(pk, (ch.pairApproved.get(pk) ?? 0) + cell.approved);
    ch.pairStaged.set(pk, (ch.pairStaged.get(pk) ?? 0) + cell.staged);
    ch.pairTotal.set(pk, (ch.pairTotal.get(pk) ?? 0) + cell.total);
    ch.approved += cell.approved;
    ch.staged += cell.staged;
    ch.rejected += cell.rejected;
    ch.other += cell.other;
    ch.total += cell.total;

    const cog = String(cell.cognitive ?? '').trim().toLowerCase();
    if (cog) {
      if (!ch.pairCognitive.has(pk)) ch.pairCognitive.set(pk, new Set());
      ch.pairCognitive.get(pk)!.add(cog as CognitiveCode);
    }

    const diff = String(cell.difficulty ?? '').trim().toLowerCase();
    const dk = diffKey(type, marks, diff);
    ch.pairDiffApproved.set(dk, (ch.pairDiffApproved.get(dk) ?? 0) + cell.approved);
    ch.pairDiffStaged.set(dk, (ch.pairDiffStaged.get(dk) ?? 0) + cell.staged);
    ch.pairDiffRejected.set(dk, (ch.pairDiffRejected.get(dk) ?? 0) + cell.rejected);
    ch.pairDiffOther.set(dk, (ch.pairDiffOther.get(dk) ?? 0) + cell.other);
    ch.pairDiffTotal.set(dk, (ch.pairDiffTotal.get(dk) ?? 0) + cell.total);
    const dck = `${dk}|${cog || '(none)'}`;
    ch.pairDiffCog.set(dck, (ch.pairDiffCog.get(dck) ?? 0) + cell.approved);

    const ck = cellKey(type, marks, cog || '(none)', String(cell.difficulty ?? '').toLowerCase());
    const bucket = ch.cells.get(ck);
    if (bucket) bucket.push(cell);
    else ch.cells.set(ck, [cell]);
  }
  return chapters;
}

/** (type|marks) pairs in use across a whole subject — the exam-structure evidence tier. */
function subjectPairs(chapters: ChapterIndex[]): Set<string> {
  const out = new Set<string>();
  for (const ch of chapters) for (const p of ch.pairs) out.add(p);
  return out;
}

function evidenceFor(ch: ChapterIndex, bp: BlueprintChapter | null, subject: Set<string>): ChapterEvidence {
  const blueprint = new Set<string>(bp ? Object.keys(bp.pairs) : []);
  const bank = new Set<string>();
  for (const [pk, approved] of ch.pairApproved) if (approved > 0) bank.add(pk);
  const cognitiveByPair: Record<string, CognitiveCode[]> = {};
  if (bp) {
    for (const [pk, pair] of Object.entries(bp.pairs)) {
      if (pair.cognitive_present?.length) cognitiveByPair[pk] = [...pair.cognitive_present];
    }
  }
  return {
    blueprint,
    bank,
    subject,
    blueprint_id: bp?.blueprint_id ?? null,
    cognitiveByPair,
  } as ChapterEvidence & { cognitiveByPair: Record<string, CognitiveCode[]> };
}

function priorityFor(required: number | null, approved: number, deficit: number | null, pipeline: number | null): Priority {
  if (required == null || deficit == null) return '—';
  if (deficit === 0) return '—';
  if (approved === 0) return 'P1';
  const cov = required > 0 ? approved / required : 1;
  if (cov < 0.5) return 'P2';
  if (pipeline === 0) return 'P3';
  return 'P4';
}

/**
 * Evaluate one chapter. Exported so the acceptance tests can drive a single chapter in isolation
 * without building a whole report.
 */
export function evaluateChapter(
  ch: ChapterIndex,
  bp: BlueprintChapter | null,
  subject: Set<string>,
  policy: CoveragePolicy,
): ChapterSufficiency {
  const evidence = evidenceFor(ch, bp, subject);
  const evidenceWithCog = evidence as ChapterEvidence & { cognitiveByPair?: Record<string, CognitiveCode[]> };

  const gaps: GapCell[] = [];
  const pending: GapCell[] = [];
  const notApplicable: GapCell[] = [];
  const targetUndefined: GapCell[] = [];

  /*
   * Candidate pairs. We never enumerate the full 6 types × 21 mark values cartesian — that would
   * manufacture hundreds of pending rows per chapter from pure theory. A pair is only examined if
   * something in the world mentions it: the blueprint, the chapter's own bank, or the subject's
   * exam structure. Everything else is not a question anyone has asked.
   */
  const candidates = new Set<string>([...evidence.blueprint, ...ch.pairs, ...subject]);

  /** pair-level requirement: the minimum-inventory table total for the pair (3 tiers). */
  const pairRequirement = new Map<string, number>();
  /** cognitive levels actually populated per pair — distribution evidence, never a multiplier. */
  const pairCognitiveSeen = new Map<string, CognitiveCode[]>();

  for (const pk of candidates) {
    const [type, marksRaw] = pk.split('|');
    const marks = Number(marksRaw);
    const question_type = type as QuestionType;

    const baseKey: ScopeSelector = {
      class: ch.klass,
      subject: ch.subject_code,
      chapter: ch.chapter_code,
      question_type,
      marks,
    };

    /*
     * Structural validity is checked before evidence. A question type that cannot take this marks
     * value is not a coverage obligation no matter what the bank contains — otherwise 73 mislabelled
     * rows would mint 48 new obligations and 675 questions of demand.
     */
    const structure = resolveStructure(policy, { ...baseKey, question_type });
    const structural = checkStructure(structure, question_type, marks);

    if (!structural.allowed) {
      for (const difficulty of DIFFICULTIES) {
        {
          const cell = buildCell({
            ch, question_type, marks, cognitive: null, difficulty,
            required: null, floorBase: null, cognitiveMinimum: null,
            perDifficulty: null, examRequirement: null, inventoryTotal: null,
            state: 'not_applicable',
            status: 'not_applicable',
            tier: 'subject-blueprint',
            reason: structural.reason,
            targetSource: '—',
            distributionSource: 'Structurally invalid combination — no target can exist.',
            distributionDefined: true,
          });
          if (cell) notApplicable.push(cell);
        }
      }
      continue;
    }

    const verdict = classifyApplicability(policy, evidence, { ...baseKey, question_type, marks });

    /*
     * The governing model is the MINIMUM INVENTORY TABLE, counted once per type × difficulty.
     *
     * There is no multiplication by cognitive level and no multiplication by subtopic. The engine
     * previously split the marks floor across the valid cognitive levels, which produced the exact
     * arithmetic the specification forbids: a 15-question floor became 8 UND + 7 APPL, still 15 in
     * name but 15 per cognitive band in effect once generation was driven from the cells.
     *
     * Cognitive level is now DISTRIBUTION EVIDENCE: it tells you whether the inventory that exists
     * is spread across reasoning types, and it never raises the requirement.
     */
    /*
     * Applicability is the OUTER gate. A pair nobody has ruled on stays Pending Review and a pair an
     * expert excluded stays Not Applicable — neither is converted into "target not defined" merely
     * because the minimum inventory table has no row for it. Only an APPLICABLE pair can be short of
     * a target.
     */
    if (verdict.state !== 'applicable') {
      const state = verdict.state;
      for (const difficulty of DIFFICULTIES) {
        const cell = buildCell({
          ch, question_type, marks, cognitive: null, difficulty,
          required: null,
          floorBase: null,
          cognitiveMinimum: null,
          perDifficulty: null,
          examRequirement: null,
          inventoryTotal: null,
          state,
          status: statusOf(state),
          tier: verdict.tier,
          reason: verdict.reason,
          targetSource: '—',
          distributionSource: '—',
          distributionDefined: true,
        });
        if (!cell) continue;
        if (state === 'not_applicable') notApplicable.push(cell);
        else pending.push(cell);
      }
      continue;
    }

    const inv = resolveMinimumInventory(policy, { ...baseKey, question_type, marks });

    if (inv.value == null) {
      /*
       * No row in the minimum inventory table for this (type, marks). That is Target Not Defined —
       * deliberately not a deficit, and deliberately not a guess. A pair the bank happens to hold
       * but the examination pattern does not describe must not mint an obligation.
       */
      for (const difficulty of DIFFICULTIES) {
        const cell = buildCell({
          ch, question_type, marks, cognitive: null, difficulty,
          required: null,
          floorBase: null,
          cognitiveMinimum: null,
          perDifficulty: null,
          examRequirement: null,
          inventoryTotal: null,
          state: 'target_not_defined',
          status: 'target_not_defined',
          tier: 'none',
          reason: inv.explanation,
          targetSource: inv.explanation,
          distributionSource: '—',
          distributionDefined: true,
        });
        if (cell) targetUndefined.push(cell);
      }
      continue;
    }

    const math = inventoryRequirement(inv.record!)!;
    const cogsSeen = COGNITIVE_CODES.filter((c) =>
      DIFFICULTIES.some((d) => (ch.pairDiffCog.get(`${diffKey(question_type, marks, d)}|${c}`) ?? 0) > 0),
    );

    for (const difficulty of DIFFICULTIES) {
      const required = math.per_difficulty;
      const state = combineState(verdict.state, true);

      /*
       * Distribution statement for this tier. This is reporting, not arithmetic: it names which
       * cognitive levels the approved questions at this difficulty actually occupy.
       */
      const seen: string[] = [];
      for (const c of COGNITIVE_CODES) {
        const n = ch.pairDiffCog.get(`${diffKey(question_type, marks, difficulty)}|${c}`) ?? 0;
        if (n > 0) seen.push(`${c.toUpperCase()} ${n}`);
      }
      const distributionSource = seen.length
        ? `Distribution evidence (not a requirement): approved ${difficulty} questions are ${seen.join(', ')}.`
        : `No approved ${difficulty} questions exist yet, so there is no cognitive distribution to report.`;

      const cell = buildCell({
        ch, question_type, marks, cognitive: null, difficulty,
        required,
        floorBase: required,
        cognitiveMinimum: null,
        perDifficulty: math.per_difficulty,
        examRequirement: math.examination_requirement,
        inventoryTotal: math.total,
        state,
        status: statusOf(state),
        tier: verdict.tier,
        reason: verdict.reason,
        targetSource: inv.explanation,
        distributionSource,
        distributionDefined: true,
      });
      if (cell) gaps.push(cell);
    }

    /* The pair's requirement is the table total: 3 tiers × per-difficulty. */
    if (verdict.state === 'applicable') {
      pairRequirement.set(pk, math.total);
      pairCognitiveSeen.set(pk, cogsSeen);
    }
  }

  const all = [...gaps, ...pending, ...notApplicable, ...targetUndefined];

  /*
   * Totals. Requirements are summed at PAIR grain (see pairRequired), because the cognitive split
   * can exceed the floor by design and summing the cells would inflate the requirement. Approved
   * and staged are summed once from the bank, never per cognitive cell, so no question is counted
   * twice.
   */
  const requiredByPair = [...pairRequirement.entries()];
  const required = requiredByPair.reduce((a, [, v]) => a + v, 0);

  /*
   * Deficits are summed at CELL grain, not pair grain, and this is the central correctness rule of
   * the engine.
   *
   * A question only satisfies the cognitive level and difficulty it is actually classified at. A
   * chapter holding 30 approved MCQs that are all UND/easy has NOT satisfied a requirement for MCQs
   * at APPL or at hard — so a pair-level `max(0, required - approved)` would silently claim
   * sufficiency the bank does not have. Summing per-cell deficits answers the question the brief
   * actually asks: how many questions are missing, at the grain they are generated at.
   */
  const remaining = gaps.reduce((a, g) => a + (g.remaining_deficit ?? 0), 0);
  const pipeline = gaps.reduce((a, g) => a + (g.pipeline_deficit ?? 0), 0);
  const satisfied = gaps.reduce((a, g) => a + Math.min(g.approved, g.required ?? 0), 0);

  /*
   * Per-pair roll-up, so a deficit is attributed once and to the right dimension. Each pair row is
   * also the authoritative source for "how many questions of this type/marks does this chapter
   * still need" — the cell figures below are generation quotas within it.
   */
  const pairs: PairCoverage[] = requiredByPair
    .map(([pk, req]) => {
      const [type, marksRaw] = pk.split('|');
      const marks = Number(marksRaw);
      const approved = ch.pairApproved.get(pk) ?? 0;
      const staged = ch.pairStaged.get(pk) ?? 0;
      const chips = gaps.filter((g) => g.question_type === type && g.marks === marks);
      /*
       * The pair's deficit is the sum of its cells' deficits — not `required - approved`. The
       * difference matters: it is what stops a bank rich in one cognitive band from masking an
       * empty one. `approved` here is the pair total and is shown for context only.
       */
      const cellDeficit = chips.reduce((a, g) => a + (g.remaining_deficit ?? 0), 0);
      const cellPipeline = chips.reduce((a, g) => a + (g.pipeline_deficit ?? 0), 0);
      return {
        pair_key: pk,
        question_type: type as QuestionType,
        marks,
        required: req,
        floor_base: Math.max(0, ...chips.map((g) => g.floor_base ?? 0)),
        approved,
        staged,
        remaining_deficit: cellDeficit,
        pipeline_deficit: cellPipeline,
        cognitive_levels: pairCognitiveSeen.get(pk) ?? [],
        distribution_defined: chips.length > 0 ? chips.every((g) => g.distribution_defined) : false,
        evidence_tier: chips[0]?.evidence_tier ?? 'none',
      };
    })
    .sort((a, b) => a.question_type.localeCompare(b.question_type) || a.marks - b.marks);

  const deficits = gaps.filter((g) => (g.remaining_deficit ?? 0) > 0);
  const pairDeficits = pairs.filter((p) => p.remaining_deficit > 0);
  const typeGaps = new Set(pairDeficits.map((p) => p.question_type)).size;
  const cognitiveGaps = new Set(deficits.map((g) => g.cognitive)).size;
  const difficultyGaps = new Set(deficits.map((g) => g.difficulty)).size;

  return {
    class: ch.klass,
    subject_code: ch.subject_code,
    chapter_code: ch.chapter_code,
    chapter: ch.chapter,
    blueprint_id: bp?.blueprint_id ?? null,
    required,
    approved: ch.approved,
    staged: ch.staged,
    rejected: ch.rejected,
    other: ch.other,
    total: ch.total,
    remaining_deficit: remaining,
    pipeline_deficit: pipeline,
    cells: all.length,
    cells_met: gaps.filter((g) => g.status === 'met').length,
    cells_deficit: deficits.length,
    cells_pending: pending.length,
    cells_not_applicable: notApplicable.length,
    cells_target_undefined: targetUndefined.length,
    /* Formats the bank holds but the floor does not describe — counted, never judged a gap. */
    cells_unassessed: targetUndefined.filter((g) => isOutOfSpec(g, policy)).length,
    unassessed_questions: targetUndefined.filter((g) => isOutOfSpec(g, policy)).reduce((a, g) => a + g.approved, 0),
    meets_minimum: required > 0 ? remaining === 0 : false,
    coverage_pct: required > 0 ? Number(((satisfied / required) * 100).toFixed(1)) : null,
    type_gaps: typeGaps,
    cognitive_gaps: cognitiveGaps,
    difficulty_gaps: difficultyGaps,
    combined_gaps: deficits.length,
    type_gap_list: [...new Set(pairDeficits.map((p) => p.question_type))].sort(),
    cognitive_gap_list: cognitiveGapLevels(gaps),
    difficulty_gap_list: [...new Set(deficits.map((g) => g.difficulty))].sort(),
    pairs,
    gaps: gaps.sort(sortGaps),
    pending: pending.sort(sortGaps),
    not_applicable: notApplicable,
    target_undefined: targetUndefined.sort(sortGaps),
  };
}


/**
 * Is this cell an out-of-spec format — the bank holds it but the floor table has no row for it?
 *
 * Answered from the policy's own `out_of_spec_pairs`, so the set stays configurable rather than
 * being derived from a hardcoded list in two places. Never used to *create* a target: it only
 * decides how an already-unjudged cell is reported.
 */
export function isOutOfSpec(g: GapCell, policy: CoveragePolicy): boolean {
  const pairs = policy.out_of_spec?.out_of_spec_pairs ?? [];
  return pairs.some((p) => p.question_type === g.question_type && Number(p.marks) === Number(g.marks));
}

function statusOf(state: ApplicabilityState): GapStatus {
  switch (state) {
    case 'applicable':
      return 'met'; // corrected per-cell below by buildCell
    case 'pending_review':
      return 'pending_review';
    case 'not_applicable':
      return 'not_applicable';
    default:
      return 'target_not_defined';
  }
}

interface BuildArgs {
  ch: ChapterIndex;
  question_type: QuestionType;
  marks: number;
  /** always null: this grain is type × difficulty only */
  cognitive: null;
  difficulty: Difficulty;
  required: number | null;
  floorBase: number | null;
  cognitiveMinimum: number | null;
  perDifficulty: number | null;
  examRequirement: number | null;
  inventoryTotal: number | null;
  state: ApplicabilityState;
  status: GapStatus;
  tier: EvidenceTier;
  reason: string;
  targetSource: string;
  distributionSource: string;
  distributionDefined: boolean;
}

function buildCell(a: BuildArgs): GapCell | null {
  /*
   * Counts at the TYPE × DIFFICULTY grain — every cognitive level summed, because the requirement
   * is one holding per difficulty regardless of how the reasoning types are distributed inside it.
   * Rejected never counts toward coverage; staged is carried separately and never satisfies the
   * requirement.
   */
  const dk = diffKey(a.question_type, a.marks, a.difficulty);
  const approved = a.ch.pairDiffApproved.get(dk) ?? 0;
  const staged = a.ch.pairDiffStaged.get(dk) ?? 0;

  const rejected = a.ch.pairDiffRejected.get(dk) ?? 0;
  const other = a.ch.pairDiffOther.get(dk) ?? 0;
  const total = a.ch.pairDiffTotal.get(dk) ?? approved + staged + rejected + other;

  const cognitiveDistribution: Partial<Record<CognitiveCode, number>> = {};
  for (const cog of COGNITIVE_CODES) {
    const n = a.ch.pairDiffCog.get(`${dk}|${cog}`) ?? 0;
    if (n > 0) cognitiveDistribution[cog] = n;
  }

  const isObligation = a.state === 'applicable';
  const remaining = isObligation && a.required != null ? Math.max(0, a.required - approved) : null;
  const pipeline = isObligation && a.required != null ? Math.max(0, a.required - approved - staged) : null;

  const status: GapStatus =
    a.state !== 'applicable'
      ? a.status
      : remaining != null && remaining > 0
        ? 'deficit'
        : 'met';

  return {
    gap_id: gapId(a.ch.chapter_code, a.question_type, a.marks, null, a.difficulty),
    class: a.ch.klass,
    subject_code: a.ch.subject_code,
    chapter_code: a.ch.chapter_code,
    chapter: a.ch.chapter,
    question_type: a.question_type,
    marks: a.marks,
    cognitive: a.cognitive,
    exam_requirement: a.examRequirement,
    per_difficulty: a.perDifficulty,
    inventory_total: a.inventoryTotal,
    cognitive_distribution: Object.keys(cognitiveDistribution).length ? cognitiveDistribution : null,
    difficulty: a.difficulty,
    required: a.required,
    floor_base: a.floorBase,
    cognitive_minimum: a.cognitiveMinimum,
    approved,
    staged,
    rejected,
    other,
    total,
    remaining_deficit: remaining,
    pipeline_deficit: pipeline,
    distribution_defined: a.distributionDefined,
    state: a.state,
    status,
    evidence_tier: a.tier,
    evidence_reason: a.reason,
    target_source: a.targetSource,
    distribution_source: a.distributionSource,
    priority: priorityFor(a.required, approved, remaining, pipeline),
    coverage_pct: a.required != null && a.required > 0 ? Number(((approved / a.required) * 100).toFixed(1)) : null,
  };
}

const DIFF_ORDER: Record<string, number> = { easy: 0, medium: 1, hard: 2 };
/**
 * Order gaps so the largest type-batch clears first.
 *
 * Priority alone interleaves types, which is wrong for generation: a batch of A_R questions is a
 * different task from a batch of case studies, and 41% of the entire deficit sits in one format.
 * Batching by type means one pass clears the bulk of missing inventory.
 *
 * The type order is derived from the data — descending total deficit per type — not hardcoded, so
 * it stays correct as the bank changes. Within a type, worst cell first, then chapter.
 */
export function sequenceGaps(gaps: GapCell[]): GapCell[] {
  const byType = new Map<string, number>();
  for (const g of gaps) {
    byType.set(g.question_type, (byType.get(g.question_type) ?? 0) + (g.remaining_deficit ?? 0));
  }
  const typeRank = new Map(
    [...byType.entries()].sort((a, b) => b[1] - a[1]).map(([t], i) => [t, i]),
  );
  return [...gaps].sort(
    (a, b) =>
      (typeRank.get(a.question_type) ?? 99) - (typeRank.get(b.question_type) ?? 99) ||
      (b.remaining_deficit ?? 0) - (a.remaining_deficit ?? 0) ||
      a.chapter_code.localeCompare(b.chapter_code) ||
      DIFF_ORDER[a.difficulty] - DIFF_ORDER[b.difficulty],
  );
}

/** A type-batch summary: how much of the deficit one generation pass would clear. */
export interface TypeBatch {
  question_type: QuestionType;
  marks: number;
  questions: number;
  cells: number;
  share_pct: number;
}

/** Group sequenced gaps into type batches, largest first. */
export function typeBatches(gaps: GapCell[]): TypeBatch[] {
  const m = new Map<string, { question_type: QuestionType; marks: number; questions: number; cells: number }>();
  for (const g of gaps) {
    const k = `${g.question_type}|${g.marks}`;
    const row = m.get(k) ?? { question_type: g.question_type, marks: g.marks, questions: 0, cells: 0 };
    row.questions += g.remaining_deficit ?? 0;
    row.cells += 1;
    m.set(k, row);
  }
  const total = [...m.values()].reduce((a, r) => a + r.questions, 0);
  return [...m.values()]
    .sort((a, b) => b.questions - a.questions)
    .map((r) => ({ ...r, share_pct: total > 0 ? Number(((r.questions / total) * 100).toFixed(1)) : 0 }));
}



/**
 * Which cognitive levels are under-represented at a deficit cell.
 *
 * This is the "distribution gap within the inventory" the specification asks for: it never changes
 * a requirement, it names which canonical levels are absent from an inventory that is otherwise
 * short. Reported so the generation prompt can bias the batch; never summed into demand.
 */
function cognitiveGapLevels(deficits: GapCell[]): string[] {
  const out = new Set<string>();
  for (const g of deficits) {
    const present = g.cognitive_distribution ?? {};
    for (const c of COGNITIVE_CODES) if ((present[c] ?? 0) === 0) out.add(c);
  }
  return [...out].sort();
}

const COG_ORDER: Record<string, number> = { und: 0, appl: 1, anl: 2 };

export function sortGaps(a: GapCell, b: GapCell): number {
  const p = (x: Priority) => (x === 'P1' ? 0 : x === 'P2' ? 1 : x === 'P3' ? 2 : x === 'P4' ? 3 : 4);
  return (
    p(a.priority) - p(b.priority) ||
    (b.remaining_deficit ?? -1) - (a.remaining_deficit ?? -1) ||
    a.chapter_code.localeCompare(b.chapter_code) ||
    a.question_type.localeCompare(b.question_type) ||
    a.marks - b.marks ||
    DIFF_ORDER[a.difficulty] - DIFF_ORDER[b.difficulty]
  );
}

/** Build the whole report: every chapter, grouped into subjects, with class/subject totals. */
export function buildSufficiencyReport(input: SufficiencyInput): SufficiencyReport {
  const { aggregate, evidence, policy } = input;
  const chapters = indexChapters(aggregate);

  const bySubject = new Map<string, ChapterIndex[]>();
  for (const ch of chapters.values()) {
    const key = `${ch.klass}\u0001${ch.subject_code}`;
    if (!bySubject.has(key)) bySubject.set(key, []);
    bySubject.get(key)!.push(ch);
  }

  const subjects: SubjectSufficiency[] = [];
  for (const [key, chs] of [...bySubject.entries()].sort()) {
    const [klass, subject_code] = key.split('\u0001');
    const subject = subjectPairs(chs);
    const evaluated = chs
      .map((ch) => evaluateChapter(ch, evidence.chapters[ch.chapter_code] ?? null, subject, policy))
      .sort((a, b) => a.chapter_code.localeCompare(b.chapter_code));

    subjects.push({
      class: klass,
      subject_code,
      chapters: evaluated,
      totals: rollup(evaluated),
    });
  }

  const allChapters = subjects.flatMap((s) => s.chapters);

  return {
    generated_at: new Date().toISOString(),
    policy_version: policy.version,
    subjects,
    totals: rollup(allChapters),
    integrity: aggregate.integrity,
  };
}

export function rollup(chapters: ChapterSufficiency[]): SubjectSufficiency['totals'] {
  const acc = {
    chapters: chapters.length,
    chapters_meeting: 0,
    chapters_below: 0,
    required: 0,
    approved: 0,
    staged: 0,
    rejected: 0,
    other: 0,
    remaining_deficit: 0,
    pipeline_deficit: 0,
    combined_gaps: 0,
    type_gaps: 0,
    cognitive_gaps: 0,
    difficulty_gaps: 0,
    pending_reviews: 0,
    target_undefined: 0,
    not_applicable: 0,
    unassessed_cells: 0,
    unassessed_questions: 0,
    cells: 0,
  };
  const types = new Set<string>();
  const cogs = new Set<string>();
  const diffs = new Set<string>();
  for (const ch of chapters) {
    if (ch.meets_minimum) acc.chapters_meeting += 1;
    else if (ch.required > 0) acc.chapters_below += 1;
    acc.required += ch.required;
    acc.approved += ch.approved;
    acc.staged += ch.staged;
    acc.rejected += ch.rejected;
    acc.other += ch.other;
    acc.remaining_deficit += ch.remaining_deficit;
    acc.pipeline_deficit += ch.pipeline_deficit;
    acc.combined_gaps += ch.combined_gaps;
    acc.pending_reviews += ch.cells_pending;
    acc.target_undefined += ch.cells_target_undefined;
    acc.unassessed_cells += ch.cells_unassessed;
    acc.unassessed_questions += ch.unassessed_questions;
    acc.not_applicable += ch.cells_not_applicable;
    acc.cells += ch.cells;
    for (const g of ch.gaps) {
      if ((g.remaining_deficit ?? 0) > 0) {
        types.add(g.question_type);
        for (const c of Object.keys(g.cognitive_distribution ?? {})) cogs.add(c);
        diffs.add(g.difficulty);
      }
    }
  }
  acc.type_gaps = types.size;
  acc.cognitive_gaps = cogs.size;
  acc.difficulty_gaps = diffs.size;
  return acc;
}

/** Chapters of one subject that still need work, worst first — drives the drill-down list. */
export function worstChapters(chapters: ChapterSufficiency[], limit = 10): ChapterSufficiency[] {
  return [...chapters]
    .filter((c) => c.remaining_deficit > 0)
    .sort((a, b) => b.remaining_deficit - a.remaining_deficit)
    .slice(0, limit);
}

/* ------------------------------------------------------------------ gap attribution */

/**
 * One question-format line in a chapter's gap attribution.
 *
 * The reader's question is "this chapter is short — short of WHAT?". A bare deficit number cannot
 * answer it, and neither can a list of six type names: the actionable unit is type × marks ×
 * difficulty. This is that unit.
 */
export interface GapAttributionLine {
  question_type: QuestionType;
  marks: number;
  /** Difficulties at which this format is short, in canonical order. */
  difficulties: Difficulty[];
  /** Total questions missing across those difficulties. */
  deficit: number;
}

export interface GapAttribution {
  /** Formats that carry a real, applicable deficit, largest first. */
  lines: GapAttributionLine[];
  /** Formats examined but with no target configured — a decision, not a gap. */
  undecided: Array<{ question_type: QuestionType; marks: number; cells: number }>;
  /** Total deficit attributable to `lines`. Always equals the chapter's typed deficit. */
  attributed: number;
  /** True when the chapter is short but not one line could be produced. Should never happen. */
  ambiguous: boolean;
}

const DIFF_RANK: Record<string, number> = { easy: 0, medium: 1, hard: 2 };

/**
 * Attribute a chapter's deficit to specific question formats.
 *
 * Reads only the chapter's own evaluated cells: applicable deficits become `lines`, and
 * Target-Not-Defined cells become `undecided`. Nothing is inferred — a format appears in `lines`
 * only if a cell for it actually carries a deficit, and a format appears in `undecided` only if the
 * policy has no minimum-inventory row for it.
 */
export function attributeGaps(ch: ChapterSufficiency, limit = 0): GapAttribution {
  const byPair = new Map<string, GapAttributionLine>();

  for (const g of ch.gaps) {
    const deficit = g.remaining_deficit ?? 0;
    if (deficit <= 0) continue;
    const k = `${g.question_type}|${g.marks}`;
    const line = byPair.get(k) ?? {
      question_type: g.question_type,
      marks: g.marks,
      difficulties: [],
      deficit: 0,
    };
    if (!line.difficulties.includes(g.difficulty)) line.difficulties.push(g.difficulty);
    line.deficit += deficit;
    byPair.set(k, line);
  }

  const lines = [...byPair.values()]
    .map((l) => ({ ...l, difficulties: [...l.difficulties].sort((a, b) => DIFF_RANK[a] - DIFF_RANK[b]) }))
    .sort((a, b) => b.deficit - a.deficit || QUESTION_TYPES_ORDER(a.question_type) - QUESTION_TYPES_ORDER(b.question_type));

  const undecidedMap = new Map<string, { question_type: QuestionType; marks: number; cells: number }>();
  for (const g of ch.target_undefined) {
    const k = `${g.question_type}|${g.marks}`;
    const row = undecidedMap.get(k) ?? { question_type: g.question_type, marks: g.marks, cells: 0 };
    row.cells += 1;
    undecidedMap.set(k, row);
  }

  const attributed = lines.reduce((a, l) => a + l.deficit, 0);
  return {
    lines: limit > 0 ? lines.slice(0, limit) : lines,
    undecided: [...undecidedMap.values()].sort((a, b) => a.question_type.localeCompare(b.question_type) || a.marks - b.marks),
    attributed,
    ambiguous: ch.remaining_deficit > 0 && attributed === 0,
  };
}

/** Canonical type order, so attribution lists always read the same way. */
function QUESTION_TYPES_ORDER(t: QuestionType): number {
  const order: QuestionType[] = ['MCQ', 'A_R', 'VSA', 'SA', 'LA', 'C_S'];
  const i = order.indexOf(t);
  return i < 0 ? 99 : i;
}

const DIFF_SHORT: Record<string, string> = { easy: 'E', medium: 'M', hard: 'H' };

/** Compact, human label for one attribution line: `A_R 1m (E/M/H) 28`. */
export function formatAttributionLine(l: GapAttributionLine): string {
  const d = l.difficulties.map((x) => DIFF_SHORT[x] ?? x).join('/');
  return `${l.question_type} ${l.marks}m (${d}) ${l.deficit}`;
}

/**
 * One-cell summary of a chapter's gaps, for a table column or a workbook cell.
 * Returns an em dash when the chapter has no deficit, and names the ambiguity explicitly rather
 * than printing an empty string.
 */
export function formatAttribution(a: GapAttribution, limit = 3): string {
  if (a.lines.length === 0) return a.ambiguous ? 'AMBIGUOUS — deficit with no typed cells' : '—';
  const shown = a.lines.slice(0, limit).map(formatAttributionLine);
  const rest = a.lines.length - shown.length;
  return rest > 0 ? `${shown.join(' · ')} +${rest} more` : shown.join(' · ');
}

/** Human label for the formats a chapter holds no target for. */
export function formatUndecided(a: GapAttribution, limit = 6): string {
  if (a.undecided.length === 0) return '—';
  const shown = a.undecided.slice(0, limit).map((u) => `${u.question_type} ${u.marks}m`);
  const rest = a.undecided.length - shown.length;
  return rest > 0 ? `${shown.join(', ')} +${rest} more` : shown.join(', ');
}

/* ------------------------------------------------------------------ remedy classification */

/**
 * What kind of work actually closes a subject's gap.
 *
 * The distinction matters for sequencing. A subject with 2,316 approved against 1,953 required is
 * not short of content — it is short of one format, so the fix is rebalancing. A subject whose whole
 * bank is thinner than its floor needs questions written from scratch, which is a different,
 * slower job and must not be queued behind rebalancing work.
 */
export type Remedy = 'rebalance_format_mix' | 'author_new_questions' | 'none';

export interface SubjectRemedy {
  subject_code: string;
  remedy: Remedy;
  /** Plain-language reason, safe to print in a workbook subtitle. */
  reason: string;
  /** Approved surplus over requirement when positive — the signal that content is not missing. */
  surplus: number;
  /** True when the largest single format carries more than a third of the subject's deficit. */
  concentrated_in_one_type: boolean;
  dominant_type: QuestionType | null;
  dominant_share_pct: number;
}

/**
 * Classify how a subject's deficit should be closed.
 *
 * Rule, deliberately simple and explainable:
 *  - no deficit                    -> 'none'
 *  - approved >= required overall  -> 'rebalance_format_mix' (content exists, distribution is wrong)
 *  - approved <  required overall  -> 'author_new_questions' (the bank is genuinely thin)
 *
 * Nothing is inferred beyond the two numbers the report already publishes.
 */
export function classifyRemedy(subject: SubjectSufficiency): SubjectRemedy {
  const t = subject.totals;
  const surplus = t.approved - t.required;

  const byType = new Map<string, number>();
  for (const ch of subject.chapters) {
    for (const g of ch.gaps) {
      if ((g.remaining_deficit ?? 0) > 0) {
        byType.set(g.question_type, (byType.get(g.question_type) ?? 0) + (g.remaining_deficit ?? 0));
      }
    }
  }
  const ranked = [...byType.entries()].sort((a, b) => b[1] - a[1]);
  const deficit = t.remaining_deficit;
  const dominant = ranked[0];
  const dominantShare = deficit > 0 && dominant ? Number(((dominant[1] / deficit) * 100).toFixed(1)) : 0;

  const base = {
    subject_code: subject.subject_code,
    surplus,
    concentrated_in_one_type: dominantShare > 33,
    dominant_type: (dominant?.[0] as QuestionType) ?? null,
    dominant_share_pct: dominantShare,
  };

  if (deficit <= 0) {
    return { ...base, remedy: 'none', reason: 'Meets the minimum inventory floor.' };
  }
  if (surplus >= 0) {
    return {
      ...base,
      remedy: 'rebalance_format_mix',
      reason: `Holds ${t.approved} approved against ${t.required} required (+${surplus}), so content is not missing — ` +
        `the ${deficit} shortfall is distribution: ${dominant?.[0] ?? 'one format'} carries ${dominantShare}% of it.`,
    };
  }
  return {
    ...base,
    remedy: 'author_new_questions',
    reason: `Holds only ${t.approved} approved against ${t.required} required (${surplus}), so the bank itself is thin — ` +
      `${deficit} questions must be authored, not redistributed.`,
  };
}
