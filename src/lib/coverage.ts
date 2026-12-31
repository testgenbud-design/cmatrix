/**
 * Coverage engine.
 *
 * This module is the ONLY place that decides what counts as covered. The
 * dashboard, the coverage tables, CSV, XLSX and JSON exports all read the
 * same `CoverageResult` so that the number on screen and the number in the
 * downloaded workbook cannot disagree.
 *
 * ---------------------------------------------------------------------------
 * MATCHING RULES — established from the live data, not from the old docs
 * ---------------------------------------------------------------------------
 * 1. Blueprint requirement -> question bank is matched by `subtopic_id`
 *    (exact, canonical, no fuzzy fallback) for BOTH matrix formats. The old
 *    documentation says V1 is path-matched on (chapter_code, topic, subtopic),
 *    but the current matrices carry explicit ids and some ids do not resolve
 *    against the bank. Path matching is not used; unresolved ids stay visible
 *    as unverified references. The matrix format is recorded on every gap record.
 *
 * 2. `subtopic_id` presence does NOT imply the id is authoritative in the
 *    bank: ids resolve at wildly different rates per subject (see
 *    docs/DISCREPANCIES.md). Resolution is therefore measured per requirement
 *    and exposed as `mapping_status` + `data_confidence`. Nothing is silently
 *    "assumed fine".
 *
 * 3. When an id does not resolve but the chapter does, the requirement is
 *    still reportable (name, chapter, bank chapter volume) but its bank count
 *    is NOT counted as fulfilment — it is reference-only, flagged
 *    `legacy_unverified`. This is what keeps a naming-convention mismatch from
 *    being reported as "you have zero questions everywhere" or, worse, as
 *    "fulfilled because the chapter has questions".
 *
 * 4. Eligibility comes from the backend (`view=lms` eligibility contract:
 *    status in valid/approved/imported AND a non-empty answer). Raw rows and
 *    eligible rows are always carried side by side so an "exists but
 *    ineligible" gap is distinguishable from a "nothing exists" gap.
 *
 * 5. Internal choice: for an `EXACTLY_ONE` group the student answers one of
 *    two alternatives. The paper therefore needs BOTH alternatives to exist
 *    (so either can be served), but the paper consumes ONE slot of marks.
 *    Compulsory marks and choice marks are counted separately; an alternative
 *    is never added as a second compulsory slot. Raw source rows remain the
 *    source-accounting unit; explicitly declared embedded alternatives become
 *    derived requirements for bank/worklist checks, while a
 *    `ChoiceGroupAnalysis` owns the single paper-mark accounting.
 *
 * 6. `target_quota` is NOT used as a required quantity. Evidence: it is
 *    constant 12 across the current blueprint capture for every question type
 *    and mark value, and it does not reconcile with the
 *    backend's own inventory policy (1M:15, 2M:8, 3M:5, 4M:3, 5M:3) or with
 *    `view=capacity.depth_target`. It is surfaced as "unverified metadata"
 *    and the verified inventory floor is sourced from `view=grid` /
 *    `view=capacity` under its own column and its own report section.
 */

import type {
  ActionRow,
  BlueprintSourceRow,
  CapacityRow,
  GridRow,
  InventoryRow,
  SubtopicConflict,
  SubtopicRow,
} from '../types';
import { num, numOrNull, str, strOrNull, subjectLabel } from './normalize';
import type { ParsedBlueprint, ParsedInternalChoice } from './normalize';

/* ------------------------------------------------------------------ */
/* Result vocabulary                                                    */
/* ------------------------------------------------------------------ */

export type MappingStatus =
  | 'exact_id' // required subtopic_id exists in the bank
  | 'id_missing_chapter_ok' // id absent, chapter present -> unverified reference only
  | 'chapter_missing' // neither id nor chapter present
  | 'no_id'; // requirement carries no subtopic_id

export type RequirementStatus =
  | 'fulfilled'
  | 'partial'
  | 'not_fulfilled'
  | 'unresolved'
  | 'not_applicable';

export type GapReason =
  | 'no_questions' // nothing in the bank for this subtopic
  | 'no_questions_of_type' // subtopic has questions, none of the required type
  | 'no_questions_at_marks' // right type, right subtopic, no question worth the required marks
  | 'exists_but_ineligible' // rows exist but fail the eligibility rules
  | 'unmapped_subtopic' // canonical id unresolved -> cannot verify
  | 'unmapped_chapter' // chapter itself not in the bank
  | 'choice_alternative_missing'; // one side of an internal choice has nothing

export type DataConfidence = 'verified' | 'legacy_unverified' | 'unresolved';

export type GapKind =
  | 'missing_questions'
  | 'existing_but_ineligible'
  | 'mapping_verification'
  | 'inventory_depth';

export interface ChoiceGroupAnalysis {
  internal_choice_id: string;
  blueprint_id: string;
  section: string | null;
  question_type: string | null;
  target_marks: number | null;
  selection_rule: string | null;
  /** Marks the paper spends on this group (counted once). */
  consumed_marks: number;
  /** Compulsory slot marks included in `consumed_marks`. */
  compulsory_marks: number;
  /** Marks of the alternative(s) — not additive. */
  alternative_marks: number;
  requirements: string[]; // requirement keys in the group
  alternative_ids: string[];
  /** null when unanswerable */
  satisfied: boolean | null;
  /** True when every alternative can be served from the bank. */
  all_alternatives_available: boolean | null;
  /** Per-alternative resolution, so a missing side is named rather than assumed. */
  alternative_availability: Array<{ id: string; inBank: boolean; known: boolean }>;
  note: string;
}

export interface RequirementAnalysis {
  /** Stable identity used by the UI, filters and exports. */
  key: string;
  blueprint_id: string;
  blueprint_format: 'v1' | 'v2' | 'v3' | 'unknown';
  matrix_format: string;
  source_row: number | null;
  section: string | null;
  unit_id: string | null;
  unit_name: string | null;
  chapter_no: number | null;
  chapter_code: string | null;
  chapter_name: string | null;
  subtopic_id: string | null;
  subtopic_name: string | null;
  pool_role: string | null;
  question_type: string | null;
  target_marks: number | null;
  /** Raw, unverified metadata. Never used as a required quantity. */
  target_quota: number | null;
  cognitive_typology: string | null;
  practical_skill: boolean | null;
  practical_skill_detail: string | null;
  accessibility_parallel: string | null;
  structural_instructions: string | null;
  production_status: string | null;
  authored_count: number | null;
  chapter_master_sync: boolean | null;

  mapping_status: MappingStatus;
  data_confidence: DataConfidence;
  /** Eligible questions on this subtopic id (any type / marks). */
  bank_eligible_subtopic: number;
  /** Eligible questions on this subtopic id of the required type. */
  bank_eligible_type: number;
  /** Eligible questions on this subtopic id, required type AND required marks. */
  bank_eligible_exact: number;
  /** Reference-only count when the id is unresolved but the chapter resolves. */
  bank_chapter_eligible: number | null;
  bank_raw_rows: number;
  bank_unusable_rows: number;

  /** Which bank figure the status was decided on. */
  matched_on: 'exact_type_marks' | 'exact_type' | 'exact_subtopic' | 'chapter_reference' | 'none';
  status: RequirementStatus;
  gap_reason: GapReason | null;
  /** Questions still needed to satisfy this requirement, when computable. */
  gap_qty: number | null;
  /** 1 for a compulsory slot; null when the need cannot be quantified. */
  required_qty: number | null;
  required_qty_basis: 'blueprint_slot' | 'choice_alternative' | 'unverified_quota' | 'unknown';

  /** Inventory depth target from the backend's own policy (separate concept). */
  inventory_depth_target: number | null;
  inventory_eligible_exact: number | null;
  inventory_short: number | null;

  choice_group: string | null;
  choice_role: 'compulsory_primary' | 'alternative_pool' | 'none';
  choice_partner_id: string | null;
  choice_alternative_flag: string | null;
  /** Paper accounting for this row: an alternative row has zero paper marks. */
  paper_slot: boolean;
  paper_marks: number;
  /** True when this requirement was materialized from an explicit choice declaration. */
  derived_from_choice: boolean;

  severity: 'critical' | 'high' | 'medium' | 'low' | 'none';
  notes: string[];
  /** Untouched source row so no field is lost. */
  source: BlueprintSourceRow;
}

export interface BlueprintReport {
  blueprint: ParsedBlueprint;
  /** Identity resolved from where the data actually holds it. */
  identity: {
    blueprint_id: string;
    board: string | null;
    klass: string | null;
    subject_code: string | null;
    subject_name: string | null;
    subject_display: string;
    academic_year: string | null;
    source_file: string | null;
    subject_id: number | string | null;
    identity_source: string;
  };
  requirements: RequirementAnalysis[];
  choices: ChoiceGroupAnalysis[];
  totals: {
    rows: number;
    compulsory_slots: number;
    alternative_slots: number;
    effective_target_marks: number | null;
    computed_marks: number;
    compulsory_marks: number;
    choice_marks: number;
    type_distribution: Record<string, number>;
    section_distribution: Record<string, { source_rows: number; slots: number; marks: number }>;
    quota_marks_sum: number | null;
  };
  fulfilment: {
    requirements: number;
    fulfilled: number;
    partial: number;
    not_fulfilled: number;
    unresolved: number;
    not_applicable: number;
    /** fulfilled / (requirements - unresolved - not_applicable) or null */
    fulfilment_pct: number | null;
    bank_covered_rows: number;
  };
  diagnostics: {
    unmapped_rows: number;
    chapter_missing_rows: number;
    zero_count_rows: number;
    /** Bank-side conflicts recorded by the API for ids used here. */
    id_conflicts: Array<{ subtopic_id: string; n: number; kind: string; sample: string | null }>;
    notes: string[];
    /** From view=blueprint blueprint_coverage, when available. */
    backend_validation: { ok: boolean | null; errors: string[]; warnings: string[]; status?: string } | null;
  };
}

export interface CoverageGap {
  /** Deterministic id: stable across refreshes, safe for de-duplication. */
  id: string;
  kind: GapKind;
  subject: string;
  subject_code: string | null;
  class: string | null;
  board: string | null;
  chapter_code: string | null;
  chapter: string | null;
  topic: string | null;
  subtopic_id: string | null;
  subtopic: string | null;
  blueprint_id: string;
  matrix_format: string;
  section: string | null;
  unit: string | null;
  pool_role: string | null;
  source_row: number | null;
  question_type: string | null;
  target_marks: number | null;
  target_quota_raw: number | null;
  required_qty: number | null;
  required_qty_basis: string | null;
  existing_qty: number;
  existing_qty_basis: string;
  raw_rows: number;
  gap_qty: number | null;
  cognitive_typology: string | null;
  practical_skill: boolean | null;
  practical_skill_detail: string | null;
  accessibility_parallel: string | null;
  structural_instructions: string | null;
  production_status: string | null;
  authored_count: number | null;
  choice_group: string | null;
  choice_role: string;
  choice_partner_id: string | null;
  gap_status: RequirementStatus;
  gap_reason: GapReason | null;
  mapping_status: MappingStatus;
  data_confidence: DataConfidence;
  severity: 'critical' | 'high' | 'medium' | 'low';
  inventory_depth_target: number | null;
  inventory_short: number | null;
  recommendation: string;
  notes: string;
}

export interface CoverageResult {
  bankFingerprint: string;
  reports: BlueprintReport[];
  gaps: CoverageGap[];
  inventoryGaps: CoverageGap[];
  summary: CoverageSummary;
  builtAt: string;
}

export interface CoverageSummary {
  blueprints: number;
  requirements: number;
  fulfilled: number;
  partial: number;
  notFulfilled: number;
  unresolved: number;
  notApplicable: number;
  fulfilmentPct: number | null;
  gapCount: number;
  criticalGaps: number;
  highGaps: number;
  unmappedRequirements: number;
  zeroCoverageRequirements: number;
  subtopicsRequired: number;
  subtopicsMissing: number;
  marksAtRisk: number;
  bySubject: SubjectCoverage[];
}

export interface SubjectCoverage {
  subject_code: string | null;
  subject_display: string;
  klass: string | null;
  blueprints: string[];
  requirements: number;
  fulfilled: number;
  partial: number;
  notFulfilled: number;
  unresolved: number;
  gaps: number;
  inventoryGaps: number;
  fulfilmentPct: number | null;
}

/* ------------------------------------------------------------------ */
/* Bank index                                                          */
/* ------------------------------------------------------------------ */

export interface BankCell {
  subtopic_id: string;
  chapter_code: string;
  chapter: string;
  subject_code: string | null;
  topic: string | null;
  subtopic: string | null;
  question_type: string | null;
  marks: number | null;
  difficulty: string | null;
  cognitive: string | null;
  eligible: number;
  raw_rows: number;
  excluded_rows: number;
}

export interface BankIndex {
  bySubtopic: Map<
    string,
    {
      id: string;
      eligible: number;
      raw: number;
      byType: Map<string, number>;
      byTypeMarks: Map<string, number>;
      chapter_code: string;
      chapter: string;
      subject_code: string | null;
      topic: string | null;
      subtopic: string | null;
    }
  >;
  byChapter: Map<string, { chapter: string; eligible: number; raw: number; subtopics: Set<string>; subject_code: string | null }>;
  chapters: Set<string>;
  conflicts: Map<string, Array<{ kind: string; n: number; sample: string | null }>>;
  fingerprint: string;
  totals: { eligible: number; raw: number; subtopics: number; chapters: number };
}

const typeMarksKey = (id: string, qt: string, marks: number | null) => `${id}|${qt}|${marks ?? ''}`;

export function buildBankIndex(rows: SubtopicRow[], conflicts: SubtopicConflict[] = []): BankIndex {
  const bySubtopic: BankIndex['bySubtopic'] = new Map();
  const byChapter: BankIndex['byChapter'] = new Map();
  let eligibleTotal = 0;
  let rawTotal = 0;

  for (const r of rows) {
    const id = str(r.subtopic_id);
    const eligible = num(r.eligible);
    const raw = num(r.raw_rows);
    eligibleTotal += eligible;
    rawTotal += raw;
    const chapterCode = str(r.chapter_code);

    if (chapterCode) {
      const c = byChapter.get(chapterCode);
      if (c) {
        c.eligible += eligible;
        c.raw += raw;
        if (id) c.subtopics.add(id);
      } else {
        byChapter.set(chapterCode, {
          chapter: str(r.chapter),
          eligible,
          raw,
          subtopics: new Set(id ? [id] : []),
          subject_code: strOrNull(r.subject_code),
        });
      }
    }
    if (!id) continue;
    let entry = bySubtopic.get(id);
    if (!entry) {
      entry = {
        id,
        eligible: 0,
        raw: 0,
        byType: new Map(),
        byTypeMarks: new Map(),
        chapter_code: chapterCode,
        chapter: str(r.chapter),
        subject_code: strOrNull(r.subject_code),
        topic: strOrNull(r.topic),
        subtopic: strOrNull(r.subtopic),
      };
      bySubtopic.set(id, entry);
    }
    entry.eligible += eligible;
    entry.raw += raw;
    if (r.question_type) {
      const qt = str(r.question_type);
      entry.byType.set(qt, (entry.byType.get(qt) ?? 0) + eligible);
      const m = numOrNull(r.marks);
      const k = typeMarksKey(id, qt, m);
      entry.byTypeMarks.set(k, (entry.byTypeMarks.get(k) ?? 0) + eligible);
    }
  }

  const conflictMap: BankIndex['conflicts'] = new Map();
  for (const c of conflicts) {
    const id = str(c.subtopic_id);
    if (!id) continue;
    const list = conflictMap.get(id) ?? [];
    list.push({ kind: str(c.kind), n: num(c.n), sample: strOrNull(c.sample) });
    conflictMap.set(id, list);
  }

  return {
    bySubtopic,
    byChapter,
    chapters: new Set(byChapter.keys()),
    conflicts: conflictMap,
    fingerprint: `${rows.length}:${bySubtopic.size}:${eligibleTotal}:${rawTotal}`,
    totals: { eligible: eligibleTotal, raw: rawTotal, subtopics: bySubtopic.size, chapters: byChapter.size },
  };
}

/* ------------------------------------------------------------------ */
/* Inventory / capacity lookups (separate concept from blueprint)       */
/* ------------------------------------------------------------------ */

export interface InventoryLookup {
  depthByCell: Map<string, number>;
  eligibleByCell: Map<string, number>;
  shortByCell: Map<string, number>;
  capacityByType: Map<string, number>;
}

const cellKey = (subject: string | null, chapter: string | null, qt: string | null, marks: number | null) =>
  `${subject ?? ''}|${chapter ?? ''}|${qt ?? ''}|${marks ?? ''}`;

export function buildInventoryLookup(grid: GridRow[], inventory: InventoryRow[], capacity: CapacityRow[]): InventoryLookup {
  const depthByCell = new Map<string, number>();
  const eligibleByCell = new Map<string, number>();
  const shortByCell = new Map<string, number>();
  for (const g of grid) {
    const k = cellKey(strOrNull(g.subject_code), str(g.chapter_code), strOrNull(g.question_type), numOrNull(g.marks));
    depthByCell.set(k, Math.max(depthByCell.get(k) ?? 0, num(g.depth_target)));
  }
  for (const i of inventory) {
    const k = cellKey(strOrNull(i.subject_code), str(i.chapter_code), strOrNull(i.question_type), numOrNull(i.marks));
    eligibleByCell.set(k, (eligibleByCell.get(k) ?? 0) + num(i.eligible));
    shortByCell.set(k, (shortByCell.get(k) ?? 0) + num(i.deficit));
    if (!depthByCell.has(k)) depthByCell.set(k, num(i.target));
  }
  const capacityByType = new Map<string, number>();
  for (const c of capacity) {
    const k = `${strOrNull(c.subject_code) ?? ''}|${strOrNull(c.question_type) ?? ''}|${numOrNull(c.marks) ?? ''}`;
    capacityByType.set(k, Math.max(capacityByType.get(k) ?? 0, num(c.depth_target) * num(c.per_paper)));
  }
  return { depthByCell, eligibleByCell, shortByCell, capacityByType };
}

/* ------------------------------------------------------------------ */
/* Blueprint identity + report                                         */
/* ------------------------------------------------------------------ */

const SUBJECT_NAMES: Record<string, string> = {
  MAT: 'Mathematics',
  PHY: 'Physics',
  BIO: 'Biology',
  CHE: 'Chemistry',
  CHEM: 'Chemistry',
  SCI: 'Science',
  ENG: 'English',
  HIN: 'Hindi',
  MAR: 'Marathi',
};

function resolveIdentity(bp: ParsedBlueprint, bank: BankIndex) {
  const meta = (bp.import_meta ?? {}) as Record<string, unknown>;
  const id = bp.blueprint_id;
  const parts = id.split('-');
  const sources: string[] = [];

  let board: string | null = strOrNull(meta.board);
  if (board) sources.push('rules.import.board');
  if (!board && /CBSE/i.test(id)) {
    board = 'CBSE';
    sources.push('blueprint_id');
  }

  let klass: string | null = strOrNull(meta.class_number);
  if (klass) sources.push('rules.import.class_number');
  if (!klass) {
    const m = /(?:^|-)(9|10|11|12)(?:-|$)/.exec(id);
    if (m) {
      klass = m[1];
      sources.push('blueprint_id');
    }
  }

  let subjectCode: string | null = strOrNull(meta.subject_code);
  if (subjectCode) sources.push('rules.import.subject_code');
  if (!subjectCode && klass) {
    // Derive from the bank: the required ids/chapters carry their own subject code.
    const candidates = new Map<string, number>();
    for (const r of bp.rows) {
      const ch = str(r.chapter_code);
      const sub = bank.byChapter.get(ch)?.subject_code;
      if (sub) candidates.set(sub, (candidates.get(sub) ?? 0) + 1);
      const idPrefix = str(r.subtopic_id);
      const hit = bank.bySubtopic.get(idPrefix);
      if (hit?.subject_code) candidates.set(hit.subject_code, (candidates.get(hit.subject_code) ?? 0) + 1);
    }
    if (candidates.size) {
      subjectCode = [...candidates.entries()].sort((a, b) => b[1] - a[1])[0][0];
      sources.push('bank chapter/subtopic join');
    }
  }
  const subjectName = strOrNull(meta.subject);
  return {
    blueprint_id: id,
    board,
    klass,
    subject_code: subjectCode,
    subject_name: subjectName,
    subject_display: subjectName
      ? `${subjectName}${klass ? ` · Class ${klass}` : ''}`
      : subjectLabel(subjectCode) !== subjectCode
        ? subjectLabel(subjectCode)
        : id,
    academic_year: strOrNull(meta.academic_year),
    source_file: strOrNull(meta.source_file),
    subject_id: bp.subject_id,
    identity_source: sources.join(', ') || 'unresolved',
  };
}

export interface BackendValidation {
  blueprint_id: string;
  validation?: { ok?: boolean; errors?: Array<{ code?: string; message?: string }>; warnings?: Array<{ code?: string; message?: string }> };
  status?: string;
  totals?: { marks?: number; slots?: number };
}

function analyseChoiceGroups(
  bp: ParsedBlueprint,
  requirements: RequirementAnalysis[],
  bank: BankIndex,
): ChoiceGroupAnalysis[] {
  return bp.internal_choices.map<ChoiceGroupAnalysis>((c: ParsedInternalChoice) => {
    const inGroup = requirements.filter((r) => r.choice_group === c.internal_choice_id);
    const alternatives = c.alternative_ids;
    // Availability is a *bank* question: an alternative that is not one of this
    // blueprint's own rows still has to exist so the paper can serve either side.
    const availability = alternatives.map((id) => ({
      id,
      inBank: (bank.bySubtopic.get(id)?.eligible ?? 0) > 0,
      known: bank.bySubtopic.has(id),
    }));
    const known = inGroup.filter((r) => r.status !== 'unresolved');
    const satisfied =
      known.length === 0 ? null : inGroup.some((r) => r.status === 'fulfilled' || r.status === 'partial') ? true : false;
    const allAvail = alternatives.length === 0 ? null : availability.every((a) => a.inBank);
    const compulsory = inGroup.filter((r) => r.choice_role === 'compulsory_primary');
    const altPool = inGroup.filter((r) => r.choice_role === 'alternative_pool');
    const marks = numOrNull(c.target_marks) ?? compulsory[0]?.target_marks ?? inGroup[0]?.target_marks ?? null;
    const note =
      c.selection_rule && c.selection_rule !== 'EXACTLY_ONE'
        ? `Selection rule ${c.selection_rule}: the alternative is embedded in the same source row, so the paper still spends ${marks ?? '?'} marks here once.`
        : `One complete option is answered. The paper spends ${marks ?? '?'} marks once; every listed alternative remains on the bank/worklist so either side can be served.`;
    return {
      internal_choice_id: c.internal_choice_id,
      blueprint_id: bp.blueprint_id,
      section: c.section,
      question_type: c.question_type,
      target_marks: c.target_marks,
      selection_rule: c.selection_rule,
      consumed_marks: inGroup.length ? marks ?? 0 : 0,
      compulsory_marks: inGroup.length ? marks ?? 0 : 0,
      alternative_marks: altPool.reduce((a, r) => a + (numOrNull(r.target_marks) ?? 0), 0),
      requirements: inGroup.map((r) => r.key),
      alternative_ids: alternatives,
      satisfied,
      all_alternatives_available: allAvail,
      alternative_availability: availability,
      note,
    };
  });
}

export function analyseBlueprint(
  bp: ParsedBlueprint,
  bank: BankIndex,
  inventory: InventoryLookup,
  backend?: BackendValidation | null,
): BlueprintReport {
  const identity = resolveIdentity(bp, bank);
  const altIds = new Set(bp.internal_choices.flatMap((c) => c.alternative_ids));
  const choicesById = new Map(bp.internal_choices.map((c) => [c.internal_choice_id, c]));
  interface RequirementEntry {
    row: BlueprintSourceRow;
    rowIndex: number;
    choiceId: string | null;
    alternativeId?: string;
    derived: boolean;
  }
  const entries: RequirementEntry[] = [];
  const pendingEmbedded: RequirementEntry[] = [];
  const represented = new Map<string, Set<string>>();
  const choiceIdForRow = (row: BlueprintSourceRow, index: number) =>
    bp.row_choice_groups[index] ?? strOrNull(row.internal_choice_id);
  const markRepresented = (choiceId: string, id: string) => {
    const ids = represented.get(choiceId) ?? new Set<string>();
    ids.add(id);
    represented.set(choiceId, ids);
  };

  /*
   * Keep raw rows for source accounting, but materialize explicitly declared
   * alternatives as requirements when an embedded parent row has no id of its
   * own. Raw rows with ids are retained first; pending embedded rows are filled
   * in afterwards so a second raw alternative is never duplicated.
   */
  for (let index = 0; index < bp.rows.length; index += 1) {
    const row = bp.rows[index];
    const choiceId = choiceIdForRow(row, index);
    const id = strOrNull(row.subtopic_id);
    const alternatives = choiceId ? choicesById.get(choiceId)?.alternative_ids ?? [] : [];
    if (choiceId && !id && alternatives.length) {
      pendingEmbedded.push({ row, rowIndex: index, choiceId, derived: false });
      continue;
    }
    entries.push({ row, rowIndex: index, choiceId, derived: false });
    if (choiceId && id) markRepresented(choiceId, id);
  }
  const addAlternative = (base: RequirementEntry, choiceId: string, id: string) => {
    const ids = represented.get(choiceId) ?? new Set<string>();
    if (ids.has(id)) return;
    ids.add(id);
    represented.set(choiceId, ids);
    entries.push({ row: base.row, rowIndex: base.rowIndex, choiceId, alternativeId: id, derived: true });
  };
  for (const base of pendingEmbedded) {
    for (const id of choicesById.get(base.choiceId ?? '')?.alternative_ids ?? []) {
      if (base.choiceId) addAlternative(base, base.choiceId, id);
    }
  }
  // A group can declare alternatives even when its source row already has an
  // id. Add only the missing ids; never infer additional rows from prose.
  for (const choice of choicesById.values()) {
    const base =
      entries.find((entry) => entry.choiceId === choice.internal_choice_id) ??
      pendingEmbedded.find((entry) => entry.choiceId === choice.internal_choice_id);
    if (!base?.choiceId) continue;
    for (const id of choice.alternative_ids) addAlternative(base, base.choiceId, id);
  }
  entries.sort((a, b) => a.rowIndex - b.rowIndex || Number(a.derived) - Number(b.derived));

  const choiceRows = new Map<string, number[]>();
  entries.forEach((entry, index) => {
    if (!entry.choiceId) return;
    choiceRows.set(entry.choiceId, [...(choiceRows.get(entry.choiceId) ?? []), index]);
  });
  // One representative entry owns the paper slot for each choice group. Prefer
  // a raw, non-alternative row; for an embedded parent, the first explicitly
  // declared alternative is the slot owner and the others add no paper marks.
  const primaryChoiceRow = new Map<string, number>();
  for (const [choiceId, indexes] of choiceRows) {
    const isAlternative = (index: number) => {
      const flag = str(entries[index].row.choice_alternative).toUpperCase();
      return ['ALTERNATIVE', 'ALTERNATE', 'ALT', 'B', 'OPTION_B'].includes(flag);
    };
    const rawIndexes = indexes.filter((index) => !entries[index].derived);
    const primary = rawIndexes.find((index) => !isAlternative(index)) ?? rawIndexes[0] ?? indexes[0];
    primaryChoiceRow.set(choiceId, primary);
  }

  const requirements = entries.map<RequirementAnalysis>((entry, idx) => {
    const row = entry.row;
    const notes: string[] = [];
    const subtopicId = entry.alternativeId ?? strOrNull(row.subtopic_id);
    const chapterCode = strOrNull(row.chapter_code);
    const qt = strOrNull(row.question_type);
    const marks = numOrNull(row.target_marks);

    // ---- mapping -----------------------------------------------------
    let mapping: MappingStatus = 'no_id';
    let confidence: DataConfidence = 'unresolved';
    const sub = subtopicId ? bank.bySubtopic.get(subtopicId) : undefined;
    const chapter = chapterCode ? bank.byChapter.get(chapterCode) : undefined;
    if (subtopicId && sub) {
      mapping = 'exact_id';
      confidence = 'verified';
    } else if (!subtopicId) {
      mapping = 'no_id';
      confidence = 'unresolved';
      notes.push('Requirement has no subtopic_id — cannot be matched by canonical id.');
    } else if (chapter) {
      mapping = 'id_missing_chapter_ok';
      confidence = 'legacy_unverified';
      notes.push(
        'subtopic_id not found in the bank, but the chapter is. Counted as unverified reference only; the id needs canonical mapping.',
      );
    } else {
      mapping = 'chapter_missing';
      confidence = 'unresolved';
      notes.push('Neither the subtopic_id nor the chapter exists in the bank.');
    }

    const bankEligibleSubtopic = sub?.eligible ?? 0;
    const bankEligibleType = sub && qt ? (sub.byType.get(qt) ?? 0) : 0;
    const bankEligibleExact = sub && qt ? (sub.byTypeMarks.get(typeMarksKey(subtopicId!, qt, marks)) ?? 0) : 0;
    const bankRaw = sub?.raw ?? 0;
    const bankUnusable = Math.max(0, bankRaw - bankEligibleSubtopic);

    // ---- status ------------------------------------------------------
    let status: RequirementStatus = 'unresolved';
    let gapReason: GapReason | null = null;
    let matchedOn: RequirementAnalysis['matched_on'] = 'none';
    let gapQty: number | null = null;

    if (mapping === 'exact_id') {
      if (bankEligibleExact > 0) {
        status = 'fulfilled';
        matchedOn = 'exact_type_marks';
      } else if (bankEligibleType > 0) {
        status = 'partial';
        matchedOn = 'exact_type';
        gapReason = 'no_questions_at_marks';
        gapQty = 1;
        notes.push(
          `Bank has ${bankEligibleType} eligible ${qt} question(s) on this subtopic but none worth ${m(marks)}.`,
        );
      } else if (bankEligibleSubtopic > 0) {
        status = 'partial';
        matchedOn = 'exact_subtopic';
        gapReason = 'no_questions_of_type';
        gapQty = 1;
        notes.push(
          `Bank has ${bankEligibleSubtopic} eligible question(s) on this subtopic but none of type ${qt ?? 'required'}.`,
        );
      } else if (bankRaw > 0) {
        status = 'not_fulfilled';
        matchedOn = 'exact_subtopic';
        gapReason = 'exists_but_ineligible';
        gapQty = 1;
        notes.push(`${bankRaw} row(s) exist on this subtopic but none pass the eligibility rules.`);
      } else {
        status = 'not_fulfilled';
        matchedOn = 'exact_subtopic';
        gapReason = 'no_questions';
        gapQty = 1;
      }
    } else if (mapping === 'id_missing_chapter_ok') {
      status = 'unresolved';
      gapReason = 'unmapped_subtopic';
      matchedOn = 'chapter_reference';
    } else if (mapping === 'chapter_missing') {
      status = 'unresolved';
      gapReason = 'unmapped_chapter';
    } else {
      status = 'unresolved';
      gapReason = 'unmapped_subtopic';
    }

    // ---- internal choice --------------------------------------------
    const choiceId = entry.choiceId;
    let choiceRole: RequirementAnalysis['choice_role'] = 'none';
    let choicePartner: string | null = null;
    let paperSlot = true;
    let paperMarks = marks ?? 0;
    if (choiceId) {
      const group = choicesById.get(choiceId);
      const isPrimary = primaryChoiceRow.get(choiceId) === idx;
      choiceRole = isPrimary ? 'compulsory_primary' : 'alternative_pool';
      paperSlot = isPrimary;
      const groupMarks = numOrNull(group?.target_marks) ?? (isPrimary ? marks : null);
      paperMarks = isPrimary ? groupMarks ?? marks ?? 0 : 0;
      choicePartner = (group?.alternative_ids ?? []).filter((id) => id !== subtopicId).join(' | ') || null;
      if (choiceRole === 'compulsory_primary') {
        notes.push('One side of an internal choice: the group consumes these paper marks once.');
      } else {
        notes.push('Alternative of an internal choice: retained for bank availability and the worklist, but adds no paper marks.');
      }
    } else if (subtopicId && altIds.has(subtopicId)) {
      notes.push('Subtopic appears as an alternative inside an internal_choice_group.');
    }
    if (entry.derived) {
      notes.push('Materialized from the explicit alternative ID declaration on this choice row; it adds no paper slot or marks.');
    }

    // ---- inventory (separate concept, never folded into status) -----
    const cell = cellKey(identity.subject_code, chapterCode, qt, marks);
    const depthTarget = inventory.depthByCell.get(cell) ?? inventory.capacityByType.get(`${identity.subject_code ?? ''}|${qt ?? ''}|${marks ?? ''}`) ?? null;
    const invEligible = inventory.eligibleByCell.get(cell) ?? null;
    const invShort = inventory.shortByCell.get(cell) ?? null;

    // ---- severity ----------------------------------------------------
    // Severity describes how urgently the finding needs action *of its kind*.
    // An unresolved id is a mapping task, not a proven missing question, so it
    // is never painted as critical — that would overstate the authoring load.
    let severity: RequirementAnalysis['severity'] = 'none';
    if (status === 'not_fulfilled') severity = gapReason === 'exists_but_ineligible' ? 'high' : 'critical';
    else if (status === 'partial') severity = 'medium';
    else if (status === 'unresolved') severity = mapping === 'chapter_missing' ? 'high' : 'medium';
    else if (status === 'fulfilled') severity = 'none';

    const key = `${bp.blueprint_id}#${row.source_row ?? `i${idx}`}#${subtopicId ?? 'noid'}#${qt ?? 'noq'}#${marks ?? 'nom'}`;

    return {
      key,
      blueprint_id: bp.blueprint_id,
      blueprint_format: bp.format_version,
      matrix_format: bp.matrix_format,
      source_row: numOrNull(row.source_row),
      section: strOrNull(row.section_mapping),
      unit_id: strOrNull(row.unit_id),
      unit_name: strOrNull(row.unit_name),
      chapter_no: numOrNull(row.chapter_no),
      chapter_code: chapterCode,
      chapter_name: strOrNull(row.chapter_name),
      subtopic_id: subtopicId,
      subtopic_name: entry.alternativeId ? null : strOrNull(row.subtopic_name),
      pool_role: strOrNull(row.pool_role),
      question_type: qt,
      target_marks: marks,
      target_quota: numOrNull(row.target_quota),
      cognitive_typology: strOrNull(row.cognitive_typology),
      practical_skill: row.practical_skill == null ? null : Boolean(row.practical_skill),
      practical_skill_detail: strOrNull(row.practical_skill_detail),
      accessibility_parallel: strOrNull(row.accessibility_parallel),
      structural_instructions: strOrNull(row.structural_rule_and_subpart_breakdown),
      production_status: strOrNull(row.production_status),
      authored_count: numOrNull(row.authored_count),
      chapter_master_sync: row.chapter_master_sync == null ? null : Boolean(row.chapter_master_sync),
      mapping_status: mapping,
      data_confidence: confidence,
      bank_eligible_subtopic: bankEligibleSubtopic,
      bank_eligible_type: bankEligibleType,
      bank_eligible_exact: bankEligibleExact,
      bank_chapter_eligible: chapter ? chapter.eligible : null,
      bank_raw_rows: bankRaw,
      bank_unusable_rows: bankUnusable,
      matched_on: matchedOn,
      status,
      gap_reason: gapReason,
      gap_qty: gapQty,
      required_qty: status === 'fulfilled' ? 0 : status === 'unresolved' ? null : 1,
      required_qty_basis: status === 'unresolved' ? 'unknown' : choiceRole === 'alternative_pool' ? 'choice_alternative' : 'blueprint_slot',
      inventory_depth_target: depthTarget,
      inventory_eligible_exact: invEligible,
      inventory_short: invShort,
      choice_group: choiceId,
      choice_role: choiceRole,
      choice_partner_id: choicePartner,
      choice_alternative_flag: entry.derived ? 'ALTERNATIVE' : strOrNull(row.choice_alternative),
      paper_slot: paperSlot,
      paper_marks: paperMarks,
      derived_from_choice: entry.derived,
      severity,
      notes,
      source: row,
    };
  });

  const choices = analyseChoiceGroups(bp, requirements, bank);

  // ---- totals --------------------------------------------------------
  const sectionDistribution: Record<string, { source_rows: number; slots: number; marks: number }> = {};
  const typeDistribution: Record<string, number> = {};
  let computedMarks = 0;
  let compulsoryMarks = 0;
  let choiceMarks = 0;
  let quotaMarksSum = 0;
  let quotaSeen = 0;
  // Source-row counts and unverified quota metadata belong to the raw matrix,
  // not to the derived alternatives materialized for bank/worklist checks.
  for (const row of bp.rows) {
    const sec = strOrNull(row.section_mapping) ?? 'Unsectioned';
    if (!sectionDistribution[sec]) sectionDistribution[sec] = { source_rows: 0, slots: 0, marks: 0 };
    sectionDistribution[sec].source_rows += 1;
    const quota = numOrNull(row.target_quota);
    if (quota != null) {
      quotaSeen += 1;
      quotaMarksSum += quota;
    }
  }
  for (const r of requirements) {
    const rawMarks = num(r.target_marks);
    // `paper_marks` is zero for an alternative source row. Thus two rows in
    // one choice group contribute one paper slot and one group target, while
    // both rows remain in requirements and in the worklist.
    computedMarks += r.paper_marks;
    if (r.paper_slot) compulsoryMarks += r.paper_marks;
    if (r.choice_role === 'alternative_pool') choiceMarks += rawMarks;
    const sec = r.section ?? 'Unsectioned';
    if (!sectionDistribution[sec]) sectionDistribution[sec] = { source_rows: 0, slots: 0, marks: 0 };
    if (r.paper_slot) {
      sectionDistribution[sec].slots += 1;
      sectionDistribution[sec].marks += r.paper_marks;
    }
    const qt = r.question_type ?? 'Unspecified';
    typeDistribution[qt] = (typeDistribution[qt] ?? 0) + 1;
  }

  const counts = requirements.reduce(
    (acc, r) => {
      acc[r.status] = (acc[r.status] ?? 0) + 1;
      return acc;
    },
    {} as Record<RequirementStatus, number>,
  );
  const considered = requirements.length - (counts.unresolved ?? 0) - (counts.not_applicable ?? 0);
  const fulfilmentPct = considered > 0 ? Math.round((((counts.fulfilled ?? 0) / considered) * 100 + Number.EPSILON) * 10) / 10 : null;

  const usedIds = requirements.map((r) => r.subtopic_id).filter((x): x is string => !!x);
  const idConflicts = usedIds
    .flatMap((id) => (bank.conflicts.get(id) ?? []).map((c) => ({ subtopic_id: id, n: c.n, kind: c.kind, sample: c.sample })))
    .slice(0, 50);

  const diagnostics: BlueprintReport['diagnostics'] = {
    unmapped_rows: requirements.filter((r) => r.mapping_status === 'id_missing_chapter_ok' || r.mapping_status === 'no_id').length,
    chapter_missing_rows: requirements.filter((r) => r.mapping_status === 'chapter_missing').length,
    // Only *verified* zero counts. An unresolved id says nothing about the
    // bank, so counting it here would turn a mapping problem into a fake
    // "33 subtopics have no questions" finding.
    zero_count_rows: requirements.filter((r) => r.data_confidence === 'verified' && r.bank_eligible_subtopic === 0).length,
    id_conflicts: idConflicts,
    notes: [...bp.warnings],
    backend_validation: backend
      ? {
          ok: backend.validation?.ok ?? null,
          errors: (backend.validation?.errors ?? []).map((e) => e.message ?? e.code ?? '').filter(Boolean),
          warnings: (backend.validation?.warnings ?? []).map((w) => w.message ?? w.code ?? '').filter(Boolean),
          status: backend.status,
        }
      : null,
  };
  if (quotaSeen < bp.rows.length) {
    diagnostics.notes.push(`target_quota present on ${quotaSeen}/${bp.rows.length} source rows.`);
  }
  if (bp.format_version === 'v1') {
    diagnostics.notes.push(
      'Matrix format mytst-blueprint-v1: matched by subtopic_id like v2 (evidence in docs/DISCREPANCIES.md); the backend cannot parse v1 into slots.',
    );
  }

  return {
    blueprint: bp,
    identity,
    requirements,
    choices,
    totals: {
      rows: bp.rows.length,
      compulsory_slots: requirements.filter((r) => r.paper_slot).length,
      alternative_slots: requirements.filter((r) => r.choice_role === 'alternative_pool').length,
      effective_target_marks: bp.effective_target_marks,
      computed_marks: computedMarks,
      compulsory_marks: compulsoryMarks,
      choice_marks: choiceMarks,
      type_distribution: typeDistribution,
      section_distribution: sectionDistribution,
      quota_marks_sum: quotaSeen ? quotaMarksSum : null,
    },
    fulfilment: {
      requirements: requirements.length,
      fulfilled: counts.fulfilled ?? 0,
      partial: counts.partial ?? 0,
      not_fulfilled: counts.not_fulfilled ?? 0,
      unresolved: counts.unresolved ?? 0,
      not_applicable: counts.not_applicable ?? 0,
      fulfilment_pct: fulfilmentPct,
      bank_covered_rows: requirements.filter((r) => r.bank_eligible_subtopic > 0).length,
    },
    diagnostics,
  };
}

/* ------------------------------------------------------------------ */
/* Gap records                                                          */
/* ------------------------------------------------------------------ */

const m = (n: number | null | undefined) => `${n ?? '?'} mark${n === 1 ? '' : 's'}`;

function recommendationFor(r: RequirementAnalysis, kind: GapKind): string {
  switch (kind) {
    case 'mapping_verification':
      return r.mapping_status === 'chapter_missing'
        ? 'Chapter and subtopic are absent from the bank — confirm the chapter master mapping, then author against the blueprint row.'
        : 'Verify the canonical subtopic_id for this row (the chapter exists, the id does not) before producing questions.';
    case 'existing_but_ineligible':
      return 'Rows exist but fail eligibility — fix status/answer metadata or replace the question.';
    case 'inventory_depth':
      return 'Raise the cell to the inventory depth policy — author additional variants in this chapter/type/marks band.';
    default:
      if (r.gap_reason === 'no_questions_of_type')
        return `Author a ${r.question_type ?? 'required-type'} question worth ${m(r.target_marks)}.`;
      if (r.gap_reason === 'no_questions_at_marks')
        return `Author a ${m(r.target_marks)} question (the bank has the type but not at this mark value).`;
      return `Author a ${r.question_type ?? 'question'} worth ${m(r.target_marks)} on this subtopic.`;
  }
}

const gapId = (parts: Array<string | number | null | undefined>) =>
  parts.map((p) => (p == null ? '' : String(p).replace(/\s+/g, '_'))).join('~');

/** Convert one blueprint report's actionable requirements into gap records. */
export function gapsFromReport(report: BlueprintReport): CoverageGap[] {
  const out: CoverageGap[] = [];
  const seen = new Set<string>();
  for (const r of report.requirements) {
    if (r.status === 'fulfilled') continue;

    let kind: GapKind;
    if (r.status === 'unresolved') kind = 'mapping_verification';
    else if (r.gap_reason === 'exists_but_ineligible') kind = 'existing_but_ineligible';
    else kind = 'missing_questions';

    // Two distinct blueprint rows that describe the same requirement (same
    // subtopic + type + marks + section + choice group) are one work item.
    const dedupe = gapId([r.blueprint_id, r.subtopic_id, r.question_type, r.target_marks, r.section, r.choice_group, kind]);
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);

    const severity: CoverageGap['severity'] =
      r.severity === 'none' ? 'low' : (r.severity as CoverageGap['severity']);

    out.push({
      id: gapId([kind, report.blueprint.blueprint_id, r.source_row ?? '-', r.subtopic_id, r.question_type, r.target_marks, r.choice_group]),
      kind,
      subject: report.identity.subject_display,
      subject_code: report.identity.subject_code,
      class: report.identity.klass,
      board: report.identity.board,
      chapter_code: r.chapter_code,
      chapter: r.chapter_name,
      topic: r.unit_name,
      subtopic_id: r.subtopic_id,
      subtopic: r.subtopic_name,
      blueprint_id: report.blueprint.blueprint_id,
      matrix_format: r.matrix_format,
      section: r.section,
      unit: r.unit_name,
      pool_role: r.pool_role,
      source_row: r.source_row,
      question_type: r.question_type,
      target_marks: r.target_marks,
      target_quota_raw: r.target_quota,
      required_qty: r.required_qty,
      required_qty_basis: r.required_qty_basis,
      existing_qty: r.bank_eligible_subtopic,
      existing_qty_basis:
        r.mapping_status === 'exact_id'
          ? r.matched_on === 'exact_type_marks'
            ? 'eligible · exact subtopic+type+marks'
            : r.matched_on === 'exact_type'
              ? 'eligible · exact subtopic+type'
              : 'eligible · exact subtopic (any type)'
          : 'unverified — id not in bank',
      raw_rows: r.bank_raw_rows,
      gap_qty: r.gap_qty,
      cognitive_typology: r.cognitive_typology,
      practical_skill: r.practical_skill,
      practical_skill_detail: r.practical_skill_detail,
      accessibility_parallel: r.accessibility_parallel,
      structural_instructions: r.structural_instructions,
      production_status: r.production_status,
      authored_count: r.authored_count,
      choice_group: r.choice_group,
      choice_role: r.choice_role,
      choice_partner_id: r.choice_partner_id,
      gap_status: r.status,
      gap_reason: r.gap_reason,
      mapping_status: r.mapping_status,
      data_confidence: r.data_confidence,
      severity,
      inventory_depth_target: r.inventory_depth_target,
      inventory_short: r.inventory_short,
      recommendation: recommendationFor(r, kind),
      notes: r.notes.join(' '),
    });
  }
  return out;
}

/** Inventory-depth gaps: the backend's own policy, a different question. */
export function inventoryGapsFromLookup(inventory: InventoryLookup, limit = 5000): CoverageGap[] {
  const out: CoverageGap[] = [];
  for (const [key, short] of inventory.shortByCell) {
    if (short <= 0) continue;
    const [subject, chapter, qt, marks] = key.split('|');
    const depth = inventory.depthByCell.get(key) ?? null;
    const eligible = inventory.eligibleByCell.get(key) ?? 0;
    out.push({
      id: gapId(['inventory_depth', subject, chapter, qt, marks]),
      kind: 'inventory_depth',
      subject: subjectLabel(subject),
      subject_code: subject || null,
      class: /^(\d+)-/.exec(subject)?.[1] ?? null,
      board: 'CBSE',
      chapter_code: chapter || null,
      chapter: null,
      topic: null,
      subtopic_id: null,
      subtopic: null,
      blueprint_id: '',
      matrix_format: '',
      section: null,
      unit: null,
      pool_role: null,
      source_row: null,
      question_type: qt || null,
      target_marks: marks === '' ? null : numOrNull(marks),
      target_quota_raw: null,
      required_qty: depth,
      required_qty_basis: 'inventory_policy',
      existing_qty: eligible,
      existing_qty_basis: 'eligible · inventory cell',
      raw_rows: eligible,
      gap_qty: short,
      cognitive_typology: null,
      practical_skill: null,
      practical_skill_detail: null,
      accessibility_parallel: null,
      structural_instructions: null,
      production_status: null,
      authored_count: null,
      choice_group: null,
      choice_role: 'none',
      choice_partner_id: null,
      gap_status: 'not_fulfilled',
      gap_reason: 'no_questions',
      mapping_status: 'exact_id',
      data_confidence: 'verified',
      severity: eligible === 0 ? 'high' : 'medium',
      inventory_depth_target: depth,
      inventory_short: short,
      recommendation: recommendationFor({} as RequirementAnalysis, 'inventory_depth'),
      notes: 'Inventory policy (view=grid / view=inventory); not a blueprint requirement.',
    });
    if (out.length >= limit) break;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Top-level build                                                     */
/* ------------------------------------------------------------------ */

export function computeCoverage(args: {
  blueprintReports: BlueprintReport[];
  inventory: InventoryLookup;
  includeInventoryGaps?: boolean;
  builtAt?: string;
  bankFingerprint?: string;
}): CoverageResult {
  const { blueprintReports, inventory } = args;
  const gaps = blueprintReports.flatMap(gapsFromReport).sort(sortGaps);
  const inventoryGaps = args.includeInventoryGaps === false ? [] : inventoryGapsFromLookup(inventory).sort(sortGaps);

  const bySubjectMap = new Map<string, SubjectCoverage>();
  for (const rep of blueprintReports) {
    const key = `${rep.identity.subject_code ?? rep.blueprint.blueprint_id}`;
    let s = bySubjectMap.get(key);
    if (!s) {
      s = {
        subject_code: rep.identity.subject_code,
        subject_display: rep.identity.subject_display,
        klass: rep.identity.klass,
        blueprints: [],
        requirements: 0,
        fulfilled: 0,
        partial: 0,
        notFulfilled: 0,
        unresolved: 0,
        gaps: 0,
        inventoryGaps: 0,
        fulfilmentPct: null,
      };
      bySubjectMap.set(key, s);
    }
    s.blueprints.push(rep.blueprint.blueprint_id);
    s.requirements += rep.fulfilment.requirements;
    s.fulfilled += rep.fulfilment.fulfilled;
    s.partial += rep.fulfilment.partial;
    s.notFulfilled += rep.fulfilment.not_fulfilled;
    s.unresolved += rep.fulfilment.unresolved;
    s.gaps += gaps.filter((g) => g.blueprint_id === rep.blueprint.blueprint_id).length;
  }
  for (const g of inventoryGaps) {
    const hit = [...bySubjectMap.values()].find((s) => s.subject_code && s.subject_code === g.subject_code);
    if (hit) hit.inventoryGaps += 1;
  }
  const bySubject = [...bySubjectMap.values()].map((s) => {
    const considered = s.requirements - s.unresolved;
    return { ...s, fulfilmentPct: considered > 0 ? Math.round((s.fulfilled / considered) * 1000) / 10 : null };
  });

  const requirements = blueprintReports.flatMap((r) => r.requirements);
  const marksAtRisk = blueprintReports.reduce((total, report) => {
    const byKey = new Map(report.requirements.map((r) => [r.key, r]));
    let marks = 0;
    for (const r of report.requirements) {
      if (r.choice_group) continue;
      if (r.status === 'not_fulfilled' || r.status === 'partial') marks += num(r.paper_marks);
    }
    for (const choice of report.choices) {
      const atRisk = choice.requirements.length
        ? choice.requirements.some((key) => {
            const r = byKey.get(key);
            return r?.status === 'not_fulfilled' || r?.status === 'partial';
          })
        : choice.all_alternatives_available === false;
      if (atRisk) marks += num(choice.consumed_marks);
    }
    return total + marks;
  }, 0);
  const summary: CoverageSummary = {
    blueprints: blueprintReports.length,
    requirements: requirements.length,
    fulfilled: requirements.filter((r) => r.status === 'fulfilled').length,
    partial: requirements.filter((r) => r.status === 'partial').length,
    notFulfilled: requirements.filter((r) => r.status === 'not_fulfilled').length,
    unresolved: requirements.filter((r) => r.status === 'unresolved').length,
    notApplicable: requirements.filter((r) => r.status === 'not_applicable').length,
    fulfilmentPct: null,
    gapCount: gaps.length,
    criticalGaps: gaps.filter((g) => g.severity === 'critical').length,
    highGaps: gaps.filter((g) => g.severity === 'high').length,
    unmappedRequirements: requirements.filter((r) => r.status === 'unresolved').length,
    zeroCoverageRequirements: requirements.filter((r) => r.data_confidence === 'verified' && r.bank_eligible_subtopic === 0).length,
    subtopicsRequired: new Set(requirements.map((r) => r.subtopic_id).filter(Boolean)).size,
    subtopicsMissing: new Set(
      requirements
        .filter((r) => r.data_confidence === 'verified' && r.bank_eligible_subtopic === 0)
        .map((r) => r.subtopic_id)
        .filter(Boolean),
    ).size,
    marksAtRisk,
    bySubject: bySubject.sort((a, b) => b.gaps - a.gaps),
  };
  const considered = summary.requirements - summary.unresolved - summary.notApplicable;
  summary.fulfilmentPct = considered > 0 ? Math.round((summary.fulfilled / considered) * 1000) / 10 : null;

  return {
    bankFingerprint: args.bankFingerprint ?? '',
    reports: blueprintReports,
    gaps,
    inventoryGaps,
    summary,
    builtAt: args.builtAt ?? new Date().toISOString(),
  };
}

/* ------------------------------------------------------------------ */
/* Sorting + filtering helpers used by UI and exports                  */
/* ------------------------------------------------------------------ */

const SEVERITY_ORDER: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };

export function sortGaps(a: CoverageGap, b: CoverageGap): number {
  const s = (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9);
  if (s !== 0) return s;
  const sub = (a.subject_code ?? '').localeCompare(b.subject_code ?? '');
  if (sub !== 0) return sub;
  const ch = (a.chapter_code ?? '').localeCompare(b.chapter_code ?? '');
  if (ch !== 0) return ch;
  return (a.subtopic_id ?? '').localeCompare(b.subtopic_id ?? '');
}

export interface GapFilter {
  search?: string;
  subject?: string | null;
  klass?: string | null;
  chapter?: string | null;
  blueprint?: string | null;
  questionType?: string | null;
  marks?: number | null;
  severity?: string | null;
  kind?: GapKind | 'all' | null;
  confidence?: string | null;
  status?: string | null;
  cognitive?: string | null;
  productionStatus?: string | null;
}

export function filterGaps(gaps: CoverageGap[], f: GapFilter): CoverageGap[] {
  const q = (f.search ?? '').trim().toLowerCase();
  return gaps.filter((g) => {
    if (f.subject && g.subject_code !== f.subject) return false;
    if (f.klass && g.class !== f.klass) return false;
    if (f.chapter && g.chapter_code !== f.chapter) return false;
    if (f.blueprint && g.blueprint_id !== f.blueprint) return false;
    if (f.questionType && g.question_type !== f.questionType) return false;
    if (f.marks != null && g.target_marks !== f.marks) return false;
    if (f.severity && g.severity !== f.severity) return false;
    if (f.kind && f.kind !== 'all' && g.kind !== f.kind) return false;
    if (f.confidence && g.data_confidence !== f.confidence) return false;
    if (f.status && g.gap_status !== f.status) return false;
    if (f.cognitive && g.cognitive_typology !== f.cognitive) return false;
    if (f.productionStatus && g.production_status !== f.productionStatus) return false;
    if (q) {
      const hay = [
        g.subject,
        g.subject_code,
        g.chapter,
        g.chapter_code,
        g.subtopic,
        g.subtopic_id,
        g.blueprint_id,
        g.question_type,
        g.section,
        g.unit,
        g.gap_reason,
        g.recommendation,
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

/** Aggregate gap records into the "Gap Summary" sheet rows. */
export interface GapSummaryRow {
  subject: string;
  class: string | null;
  chapter_code: string | null;
  chapter: string | null;
  blueprint_id: string;
  items: number;
  missingMarks: number;
  subtopics: number;
  critical: number;
  high: number;
  medium: number;
  low: number;
  severity: string;
}

export function summariseGaps(gaps: CoverageGap[]): GapSummaryRow[] {
  const map = new Map<string, GapSummaryRow>();
  for (const g of gaps) {
    const key = `${g.subject_code}|${g.chapter_code}|${g.blueprint_id}|${g.kind}`;
    let row = map.get(key);
    if (!row) {
      row = {
        subject: g.subject,
        class: g.class,
        chapter_code: g.chapter_code,
        chapter: g.chapter,
        blueprint_id: g.blueprint_id || '(none — inventory policy)',
        items: 0,
        missingMarks: 0,
        subtopics: 0,
        critical: 0,
        high: 0,
        medium: 0,
        low: 0,
        severity: 'low',
      };
      map.set(key, row);
    }
    row.items += 1;
    row.missingMarks += num(g.target_marks) * (g.gap_qty ?? 1);
    row[g.severity] += 1;
  }
  for (const row of map.values()) {
    row.severity = row.critical > 0 ? 'critical' : row.high > 0 ? 'high' : row.medium > 0 ? 'medium' : 'low';
    row.subtopics = new Set(gaps.filter((g) => g.chapter_code === row.chapter_code && g.blueprint_id === row.blueprint_id && g.subtopic_id).map((g) => g.subtopic_id)).size;
  }
  return [...map.values()].sort((a, b) => b.items - a.items);
}

/** Cross-check: the number shown must equal the number exportable. */
export function reconcile(gaps: CoverageGap[], shown: CoverageGap[]): { shown: number; exported: number; equal: boolean } {
  return { shown: shown.length, exported: gaps.length, equal: shown.length === gaps.length };
}

export function actionRowsToGaps(actions: ActionRow[]): Array<{ label: string; count: number }> {
  const m = new Map<string, number>();
  for (const a of actions) m.set(a.severity || 'unset', (m.get(a.severity || 'unset') ?? 0) + 1);
  return [...m.entries()].map(([label, count]) => ({ label, count }));
}
