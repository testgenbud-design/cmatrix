/**
 * Blueprint revision approval — domain model and pure logic.
 *
 * Vocabulary used here is exactly the vocabulary in the product brief. Nothing
 * in this file invents a state, a product or an identifier:
 *
 *  · a *revision* is one immutable import of a blueprint (`blueprint_import_revisions`)
 *  · a *parent blueprint* is the mutable record (`public.blueprints`) — this layer
 *    never reads it and never lets it stand in for a revision
 *  · *approval* concerns the revision only; candidate readiness, upload validity
 *    and paper generation are three other things and stay separate
 *
 * Product identity comes from `academic_subject_key` (10-mat-s / 10-mat-b) and
 * never from a Blueprint-ID suffix such as 041 or 241.
 */

export type RevisionStatus = 'DRAFT' | 'APPROVED';

export interface BlueprintRevision {
  /** Immutable revision id — the only thing an approval may target. */
  revision_id: number;
  revision_label: string;
  /** Mutable parent blueprint identity, shown for context. */
  blueprint_id: string;
  board: string;
  class_level: number;
  academic_session: string;
  /** Revision-level planning identity: 10-mat-s / 10-mat-b. */
  academic_subject_key: string;
  /** Shared physical question-bank identity: 10-MAT. Never a product suffix. */
  bank_subject_code: string;
  /** Existing read-only Format lookup context, e.g. 10-mat-041. Not a product. */
  format_lookup_key: string | null;
  subject_label: string;
  content_hash: string;
  snapshot_source_row_count: number;
  snapshot_json_type: 'object' | 'array';
  /** The frozen snapshot. Read-only; never the mutable parent record. */
  blueprint_snapshot: BlueprintSnapshot;
  status: RevisionStatus;
  approved_at: string | null;
  approved_by: string | null;
  retired_at: string | null;
  created_by: string | null;
  created_at: string;
  /** Backend review flags, echoed verbatim. */
  immutable_snapshot_review: string | null;
  approval_review_status: string | null;
  /** Optional: canonicalisation used by the import pipeline, when it publishes one. */
  hash_canonicalisation: string | null;
}

export interface BlueprintSnapshot {
  format: string;
  effective_target_marks: number | null;
  source_rows: SnapshotRow[];
  internal_choice_groups?: Array<{ group_id: string; question_type?: string; marks?: number }>;
  [k: string]: unknown;
}

/** One authored demand row, exactly as frozen in the snapshot. */
export interface SnapshotRow {
  source_row: number;
  subtopic_id: string;
  subtopic_name?: string | null;
  chapter_code?: string | null;
  chapter_name?: string | null;
  unit_id?: string | null;
  question_type?: string | null;
  target_marks?: number | null;
  target_quota?: number | null;
  cognitive_typology?: string | null;
  internal_choice_id?: string | null;
  choice_alternative?: string | null;
  structural_rule_and_subpart_breakdown?: string | null;
  section_mapping?: string | null;
  practical_skill?: boolean | null;
  [k: string]: unknown;
}

/* ------------------------------------------------------------------ */
/* Identity                                                            */
/* ------------------------------------------------------------------ */

/**
 * The ONLY normalisation allowed on Blueprint↔Bank scalar joins.
 * Case and outer whitespace. No punctuation stripping, no segment joining.
 */
export function scalar(value: string | null | undefined): string {
  return String(value ?? '').trim().toLowerCase();
}

export function isBlank(value: string | null | undefined): boolean {
  return String(value ?? '').trim() === '';
}

/**
 * Guard against the classic mistake: deriving the product from the blueprint id.
 * Kept as a runtime assertion the UI calls before it trusts a key.
 */
export function isPlanningKey(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9]{1,2}-[a-z0-9]{2,8}-[a-z]$/i.test(value.trim());
}

/** A planning key is shown as-is; the UI never synthesises one. */
export function planningKeyOf(r: BlueprintRevision): string {
  return r.academic_subject_key;
}

/* ------------------------------------------------------------------ */
/* Snapshot integrity                                                  */
/* ------------------------------------------------------------------ */

export interface DuplicateChoiceCheck {
  /** Complete-parent Internal_Choice_IDs appearing more than once. */
  duplicates: Array<{ id: string; source_rows: number[] }>;
  ok: boolean;
  /** Distinct choice ids that are present. */
  distinct: string[];
}

/**
 * A complete Internal_Choice_ID is ONE parent demand. A duplicate complete-parent
 * id in a single snapshot means the authored structure is ambiguous, so approval
 * is blocked until the import is fixed. Alternatives (choice_alternative) are
 * NOT duplicates — they are the OR-branches of one parent.
 */
export function checkDuplicateChoiceIds(rows: SnapshotRow[]): DuplicateChoiceCheck {
  const seen = new Map<string, number[]>();
  for (const row of rows) {
    const id = scalar(row.internal_choice_id);
    if (!id) continue;
    const list = seen.get(id) ?? [];
    list.push(row.source_row);
    seen.set(id, list);
  }
  const duplicates = [...seen.entries()]
    .filter(([, list]) => list.length > 1)
    .map(([id, list]) => ({ id, source_rows: list.sort((a, b) => a - b) }));
  return { duplicates, ok: duplicates.length === 0, distinct: [...seen.keys()].sort() };
}

/* ------------------------------------------------------------------ */
/* Approval preconditions (the client-side mirror of the service)      */
/* ------------------------------------------------------------------ */

export type BlockerCode =
  | 'no_revision'
  | 'not_draft'
  | 'retired'
  | 'hash_mismatch'
  | 'row_count_mismatch'
  | 'duplicate_choice_id'
  | 'snapshot_missing'
  | 'not_authorised'
  | 'self_approval'
  | 'service_unavailable';

export interface Blocker {
  code: BlockerCode;
  message: string;
}

export interface ApprovalPrecheck {
  ok: boolean;
  blockers: Blocker[];
}

export interface ApprovalContext {
  /** Whether a governed approval service answered. */
  serviceAvailable: boolean;
  /** Whether the signed-in user may approve at all. */
  authorised: boolean;
  /** Whether the signed-in user is the uploader/creator of this revision. */
  isUploader: boolean;
  /** Source-row count the fixture/session expects, from the revision record itself. */
  expectedRowCount: number;
  /** Hash the reviewer is looking at when they opened the confirmation. */
  expectedHash: string;
}

/**
 * Every condition the governed service will re-check atomically. Shown in the UI
 * BEFORE enabling the confirm button, so a reviewer is never asked to confirm an
 * action that cannot succeed.
 */
export function precheckApproval(revision: BlueprintRevision | null, ctx: ApprovalContext): ApprovalPrecheck {
  const blockers: Blocker[] = [];
  if (!ctx.serviceAvailable) {
    blockers.push({ code: 'service_unavailable', message: 'Approval service unavailable — no direct database update is permitted.' });
  }
  if (!revision) {
    blockers.push({ code: 'no_revision', message: 'Select an immutable revision to review.' });
    return { ok: false, blockers };
  }
  if (!ctx.authorised) {
    blockers.push({ code: 'not_authorised', message: 'Only an authorised independent approver can approve a revision.' });
  } else if (ctx.isUploader) {
    blockers.push({
      code: 'self_approval',
      message: 'Separation of duties: the approval must be given by someone other than the uploader of this revision.',
    });
  }
  if (revision.status !== 'DRAFT') {
    blockers.push({ code: 'not_draft', message: `Revision is ${revision.status}. Only DRAFT can move to APPROVED.` });
  }
  if (revision.retired_at) {
    blockers.push({ code: 'retired', message: `Revision was retired on ${revision.retired_at}; retired history is read-only.` });
  }
  if (ctx.expectedHash !== revision.content_hash) {
    blockers.push({
      code: 'hash_mismatch',
      message: 'The content hash changed after this review was opened. Refresh and review the new state.',
    });
  }
  const rows = revision.blueprint_snapshot?.source_rows;
  if (!Array.isArray(rows) || rows.length === 0) {
    blockers.push({ code: 'snapshot_missing', message: 'The frozen snapshot has no source rows; approval is not possible.' });
  } else if (rows.length !== ctx.expectedRowCount) {
    blockers.push({
      code: 'row_count_mismatch',
      message: `Snapshot holds ${rows.length} source rows but the revision declares ${ctx.expectedRowCount}.`,
    });
  } else {
    const dup = checkDuplicateChoiceIds(rows);
    if (!dup.ok) {
      blockers.push({
        code: 'duplicate_choice_id',
        message: `Duplicate complete-parent Internal_Choice_ID: ${dup.duplicates.map((d) => d.id).join(', ')}.`,
      });
    }
  }
  return { ok: blockers.length === 0, blockers };
}

/* ------------------------------------------------------------------ */
/* Candidate readiness (downstream, never an approval input)           */
/* ------------------------------------------------------------------ */

export type ReadinessState = 'available' | 'missing' | 'not_evaluable' | 'not_evaluated';

export interface ReadinessRow {
  source_row: number;
  subtopic_id: string;
  internal_choice_id: string | null;
  question_type: string | null;
  target_marks: number | null;
  state: ReadinessState;
  /** Which half of the permitted OR matched. */
  matched_by: 'subtopic_id' | 'internal_choice_id' | null;
  eligible: number;
}

export interface ReadinessSummary {
  total: number;
  available: number;
  missing: number;
  not_evaluable: number;
  not_evaluated: number;
  gaps: ReadinessRow[];
  /** Coverage percentage over rows that could actually be evaluated. */
  availability_pct: number | null;
  evaluated_totals_available: boolean;
}

export function isReadinessGap(row: ReadinessRow): boolean {
  return row.state === 'missing' || row.state === 'not_evaluable';
}

export function summariseReadiness(rows: ReadinessRow[]): ReadinessSummary {
  const count = (s: ReadinessState) => rows.filter((r) => r.state === s).length;
  const available = count('available');
  const missing = count('missing');
  const notEvaluable = count('not_evaluable');
  const notEvaluated = count('not_evaluated');
  const evaluated = available + missing; // not_evaluable rows have no evidence either way
  return {
    total: rows.length,
    available,
    missing,
    not_evaluable: notEvaluable,
    not_evaluated: notEvaluated,
    gaps: rows.filter(isReadinessGap).sort((a, b) => a.source_row - b.source_row),
    availability_pct: evaluated > 0 ? (available / evaluated) * 100 : null,
    evaluated_totals_available: notEvaluated === 0,
  };
}

/* ------------------------------------------------------------------ */
/* Filters                                                            */
/* ------------------------------------------------------------------ */

export type StatusFilter = 'reviewable' | 'DRAFT' | 'APPROVED' | 'all';
export type RetirementFilter = 'not_retired' | 'retired' | 'all';

export interface RevisionFilters {
  board: string;
  classLevel: string;
  session: string;
  subjectKey: string;
  status: StatusFilter;
  retirement: RetirementFilter;
  query: string;
}

export const EMPTY_FILTERS: RevisionFilters = {
  board: '',
  classLevel: '',
  session: '',
  subjectKey: '',
  status: 'reviewable',
  retirement: 'not_retired',
  query: '',
};

export function filterRevisions(revs: BlueprintRevision[], f: RevisionFilters): BlueprintRevision[] {
  const q = f.query.trim().toLowerCase();
  return revs.filter((r) => {
    if (f.board && r.board !== f.board) return false;
    if (f.classLevel && String(r.class_level) !== f.classLevel) return false;
    if (f.session && r.academic_session !== f.session) return false;
    if (f.subjectKey && r.academic_subject_key !== f.subjectKey) return false;
    if (f.retirement === 'not_retired' && r.retired_at) return false;
    if (f.retirement === 'retired' && !r.retired_at) return false;
    // "reviewable" is the default landing view: DRAFT, not retired, not yet approved.
    if (f.status === 'reviewable' && (r.status !== 'DRAFT' || r.retired_at)) return false;
    if ((f.status === 'DRAFT' || f.status === 'APPROVED') && r.status !== f.status) return false;
    if (q) {
      const hay = [r.blueprint_id, r.revision_label, String(r.revision_id), r.academic_subject_key, r.subject_label, r.content_hash]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function sortRevisions(revs: BlueprintRevision[]): BlueprintRevision[] {
  // Reviewable first, then most recent revision, deterministic tie-break on id.
  const rank = (r: BlueprintRevision) => (r.retired_at ? 2 : r.status === 'DRAFT' ? 0 : 1);
  return [...revs].sort((a, b) => rank(a) - rank(b) || b.revision_id - a.revision_id);
}

/* ------------------------------------------------------------------ */
/* Formatting helpers                                                  */
/* ------------------------------------------------------------------ */

export function formatHash(hash: string): string {
  return hash.startsWith('md5:') ? hash.slice(4, 16) + '…' : hash.slice(0, 12) + '…';
}

export function shortHash(hash: string): string {
  return hash.replace(/^[a-z0-9]+:/i, '');
}

export type CoverageState =
  | 'reviewable'
  | 'approved_coverage_incomplete'
  | 'approved'
  | 'draft_coverage_incomplete'
  | 'retired';

/**
 * The combined chip is a *convenience*, never the basis of an approval: both
 * halves are shown separately next to it with their own wording.
 */
export function coverageStateOf(r: BlueprintRevision, readiness: ReadinessSummary | null): CoverageState {
  if (r.retired_at) return 'retired';
  const incomplete = readiness ? readiness.missing + readiness.not_evaluable > 0 : null;
  if (r.status === 'APPROVED') return incomplete ? 'approved_coverage_incomplete' : 'approved';
  return incomplete ? 'draft_coverage_incomplete' : 'reviewable';
}

export const COVERAGE_STATE_LABEL: Record<CoverageState, string> = {
  reviewable: 'Reviewable · no known gap',
  approved_coverage_incomplete: 'Approved · candidate gaps',
  approved: 'Approved · candidate-covered',
  draft_coverage_incomplete: 'Draft · candidate gaps',
  retired: 'Retired',
};
