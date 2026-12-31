/**
 * Applicability engine.
 *
 * The brief is emphatic (Part 2.2): a missing combination is NEVER evidence that a combination is
 * invalid. So this module separates two questions that are easy to conflate:
 *
 *   "is there evidence this combination belongs in the bank?"   -> {@link ApplicabilityState}
 *   "is there a number of questions it should hold?"           -> {@link PolicyState}
 *
 * A combination can be Applicable with no target (valid, but nobody has set a number) and can never
 * be judged Not Applicable from absence alone. Only three things can produce Not Applicable:
 *
 *   1. an assessment expert's recorded exclusion (policy.applicability_exclusions)
 *   2. the chapter's approved blueprint openly scoping the type to a different marks band
 *   3. nothing else. Absence never qualifies.
 *
 * Evidence hierarchy, strongest first, exactly as Part 2.2 orders it:
 *
 *   subject-blueprint  an authored exam plan uses this (type, marks) in this chapter
 *   bank-pattern       the chapter already holds approved questions of this (type, marks)
 *   subject-pattern    the subject's exam structure uses this (type, marks) somewhere
 *   none               no evidence -> Pending Review, never Not Applicable
 */
import type {
  ApplicabilityExclusion,
  CognitiveCode,
  CoveragePolicy,
  Difficulty,
  ExpertException,
  QuestionType,
  ScopeSelector,
} from './policy';
import { scopeMatches } from './policy';

export type ApplicabilityState = 'applicable' | 'not_applicable' | 'pending_review' | 'target_not_defined';

export const APPLICABILITY_LABEL: Record<ApplicabilityState, string> = {
  applicable: 'Applicable',
  not_applicable: 'Not Applicable',
  pending_review: 'Pending Review',
  target_not_defined: 'Target Not Defined',
};

export const APPLICABILITY_TONE: Record<ApplicabilityState, 'good' | 'bad' | 'warn' | 'neutral'> = {
  applicable: 'good',
  not_applicable: 'neutral',
  pending_review: 'warn',
  target_not_defined: 'warn',
};

export type EvidenceTier = 'subject-blueprint' | 'bank-pattern' | 'subject-pattern' | 'none';

export const EVIDENCE_LABEL: Record<EvidenceTier, string> = {
  'subject-blueprint': 'Approved subject blueprint',
  'bank-pattern': 'Existing approved questions in this chapter',
  'subject-pattern': 'Subject exam structure',
  none: 'No evidence found',
};

/** Everything the engine knows about one chapter's exam structure, precomputed. */
export interface ChapterEvidence {
  /** (type|marks) pairs the approved blueprint places in this chapter. */
  blueprint: Set<string>;
  /** (type|marks) pairs the chapter already holds approved questions for. */
  bank: Set<string>;
  /** (type|marks) pairs used anywhere in this subject (its exam structure). */
  subject: Set<string>;
  /** The blueprint id that supplied the chapter evidence, when there is one. */
  blueprint_id: string | null;
}

export const pairKey = (type: string, marks: number | string): string => `${type}|${Number(marks)}`;

/**
 * A structural violation: the question type does not take this marks value at all.
 *
 * This outranks every evidence tier. Evidence answers "does this combination occur?"; structure
 * answers "may it occur?". A mislabelled row in the bank is evidence that the row is mislabelled,
 * not that the assessment pattern has changed — so a structural rule must be able to reject bank
 * evidence outright, or the bank becomes self-justifying.
 */
export interface StructuralVerdict {
  allowed: boolean;
  reason: string;
  rule_id: string | null;
}

export function checkStructure(
  structure: { rule: { id: string; marks_allowed: number[] | null } | null; allowed: number[] | null },
  question_type: string,
  marks: number,
): StructuralVerdict {
  if (!structure.rule || structure.allowed == null) {
    return { allowed: true, reason: 'No structural rule restricts this question type.', rule_id: null };
  }
  if (structure.allowed.includes(marks)) {
    return {
      allowed: true,
      reason: `The examination pattern allows ${question_type} at ${marks} mark${marks === 1 ? '' : 's'}.`,
      rule_id: structure.rule.id,
    };
  }
  const list = structure.allowed.join(', ');
  return {
    allowed: false,
    reason: `${question_type} is a ${list}-mark format under the examination pattern, so a ${marks}-mark ${question_type} is structurally invalid. Rows in the bank at this combination are mislabelled and do not establish a coverage obligation.`,
    rule_id: structure.rule.id,
  };
}

export interface ApplicabilityVerdict {
  state: ApplicabilityState;
  /** Why. Printed in the workbook's Sheet 8 — this column is the audit trail. */
  reason: string;
  tier: EvidenceTier;
  /** The record that decided it, when a policy record did. */
  rule_id: string | null;
}

function findExclusion(
  exclusions: ApplicabilityExclusion[],
  key: ScopeSelector,
): ApplicabilityExclusion | null {
  let best: ApplicabilityExclusion | null = null;
  let bestScore = -1;
  for (const ex of exclusions) {
    if (!scopeMatches(ex.scope, key)) continue;
    const score = Object.values(ex.scope).filter((v) => v != null).length;
    if (score > bestScore) {
      best = ex;
      bestScore = score;
    }
  }
  return best;
}

function findException(exceptions: ExpertException[], key: ScopeSelector): ExpertException | null {
  let best: ExpertException | null = null;
  let bestScore = -1;
  for (const ex of exceptions) {
    if (!scopeMatches(ex.scope, key)) continue;
    const score = Object.values(ex.scope).filter((v) => v != null).length;
    if (score > bestScore) {
      best = ex;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Decide whether a (chapter × type × marks) combination is a real coverage obligation.
 *
 * Note the asymmetry: `not_applicable` requires positive evidence of unsuitability, while
 * `applicable` only needs positive evidence of suitability. Everything in between is Pending
 * Review, which is the honest answer when nobody has decided.
 */
export function classifyApplicability(
  policy: CoveragePolicy,
  evidence: ChapterEvidence,
  key: ScopeSelector & { question_type: QuestionType; marks: number },
  /**
   * Kept for callers that want to state the policy explicitly. The engine passes nothing, because
   * the subject tier is always Pending Review: subject-wide exam structure can raise a question
   * about a chapter, never answer it.
   */
  _opts: { subjectPatternIsEnough?: boolean } = {},
): ApplicabilityVerdict {
  const pk = pairKey(key.question_type, key.marks);

  // 1. An expert exclusion is the strongest possible statement and beats every other tier.
  const exclusion = findExclusion(policy.applicability_exclusions, key);
  if (exclusion) {
    return {
      state: 'not_applicable',
      reason: `Excluded by ${exclusion.approved_by}: ${exclusion.reason}`,
      tier: 'subject-blueprint',
      rule_id: exclusion.id,
    };
  }

  // 2. An expert exception promotes a combination that evidence alone would leave pending.
  const exception = findException(policy.expert_exceptions, key);
  if (exception) {
    return {
      state: 'applicable',
      reason: `Expert-approved by ${exception.approved_by}: ${exception.reason}`,
      tier: 'subject-blueprint',
      rule_id: exception.id,
    };
  }

  // 3. The chapter's own approved blueprint places this exact pair in this exact chapter.
  if (evidence.blueprint.has(pk)) {
    return {
      state: 'applicable',
      reason: `The approved blueprint${evidence.blueprint_id ? ` (${evidence.blueprint_id})` : ''} places ${key.question_type} ${key.marks}-mark questions in this chapter.`,
      tier: 'subject-blueprint',
      rule_id: null,
    };
  }

  // 4. The chapter already holds approved questions of this pair — the bank is its own evidence.
  if (evidence.bank.has(pk)) {
    return {
      state: 'applicable',
      reason: `This chapter already holds approved ${key.question_type} ${key.marks}-mark questions, so the format is in use here.`,
      tier: 'bank-pattern',
      rule_id: null,
    };
  }

  /*
   * 5. The subject's exam structure uses this pair. This is genuinely weaker: it says the format
   *    exists in the subject, not that this chapter should carry it. It promotes to Applicable
   *    only because the target still comes from policy — but the evidence column records that the
   *    proof is subject-level, so a reviewer can see the weaker basis and disagree.
   */
  if (evidence.subject.has(pk)) {
    /*
     * The subject's exam structure says the format is used somewhere in this subject. It says
     * nothing about THIS chapter: an approved blueprint for the chapter has already been checked
     * above and did not include the pair, and the chapter holds none of its own. So the honest
     * verdict is Pending Review — a reviewer decides whether the chapter should carry it.
     *
     * Treating this tier as Applicable would let one chapter's choices silently impose obligations
     * on every other chapter in the subject, which is precisely the "assume every combination"
     * failure the brief forbids (Part 2.2).
     */
    return {
      state: 'pending_review',
      reason: evidence.blueprint_id
        ? `The approved blueprint (${evidence.blueprint_id}) places no ${key.question_type} ${key.marks}-mark questions in this chapter, and the chapter holds none of its own. The format exists elsewhere in the subject, so applicability here must be decided by a reviewer — a blueprint omission is not proof of unsuitability.`
        : `This chapter has no approved blueprint and no ${key.question_type} ${key.marks}-mark questions of its own. The format exists in the subject's exam structure, but whether this chapter should carry it must be decided by a reviewer — exam structure alone is not a chapter-level obligation.`,
      tier: 'subject-pattern',
      rule_id: null,
    };
  }

  // 6. Nothing. This is the case the brief warns about: it must stay undecided.
  return {
    state: 'pending_review',
    reason: `No blueprint, bank or exam-structure evidence covers ${key.question_type} ${key.marks}-mark questions in this chapter. Applicability must be established before a target is set — absence is not proof of unsuitability.`,
    tier: 'none',
    rule_id: null,
  };
}

/**
 * Combine applicability with the availability of a numerical target.
 *
 * The brief treats these as separate states and so do we:
 *   applicable + target   -> `applicable`
 *   applicable + no target-> `target_not_defined` (valid, but configuration required)
 *   pending               -> `pending_review`
 *   not applicable        -> `not_applicable`
 */
export function combineState(applicable: ApplicabilityState, hasTarget: boolean): ApplicabilityState {
  if (applicable === 'not_applicable') return 'not_applicable';
  if (applicable === 'pending_review') return 'pending_review';
  return hasTarget ? 'applicable' : 'target_not_defined';
}

/** Does this state create a deficit obligation? Only one state does. */
export function isObligation(state: ApplicabilityState): boolean {
  return state === 'applicable';
}

/**
 * Difficulty is never excluded per se — every applicable pair is examined at easy, medium and hard
 * unless an exclusion names the difficulty. This helper documents that default so callers do not
 * accidentally re-invent it.
 */
export function difficultyApplies(
  policy: CoveragePolicy,
  key: ScopeSelector & { difficulty: Difficulty },
): boolean {
  const exclusion = findExclusion(policy.applicability_exclusions, key);
  return !exclusion;
}

/** Which cognitive levels a pair can carry, given the blueprint's own quota split. */
export function cognitiveLevelsFor(
  evidence: ChapterEvidence & { cognitiveByPair?: Record<string, CognitiveCode[]> },
  type: string,
  marks: number,
): CognitiveCode[] | null {
  const stated = evidence.cognitiveByPair?.[pairKey(type, marks)];
  return stated && stated.length > 0 ? stated : null;
}

/** Stable identifier for a gap row, used verbatim in workbooks and prompts. */
export function gapId(
  chapter_code: string,
  type: string,
  marks: number,
  cognitive: CognitiveCode | null,
  difficulty: Difficulty,
): string {
  /*
   * The id grain is TYPE × DIFFICULTY. `cognitive` is accepted only so existing callers keep
   * compiling; it is never part of the id, because a requirement is no longer per cognitive level.
   */
  void cognitive;
  return `${chapter_code}·${type}·${marks}m·${difficulty.slice(0, 3).toUpperCase()}`;
}
