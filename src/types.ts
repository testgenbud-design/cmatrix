/**
 * Domain types.
 *
 * Everything here is derived from the *actual* n8n responses captured on
 * 2026-11-01 (see /data/views/*.json and docs/API-CONTRACT.md). Optionality
 * reflects reality: the backend omits fields, returns `null`, or (for
 * blueprint sub-objects) returns JSON-encoded strings.
 */

export type View =
  // Phase 1 inspection views
  | 'status_breakdown'
  | 'chapters'
  | 'data_quality'
  | 'duplicates'
  | 'questions'
  | 'question'
  | 'summary'
  | 'classes'
  | 'bankstats'
  | 'slotbank'
  | 'subtopics'
  | 'inventory'
  | 'readiness'
  | 'capacity'
  | 'actions'
  | 'cognitive'
  | 'grid'
  | 'weakest'
  | 'blueprints'
  | 'blueprint';

export type Severity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

/* ------------------------------------------------------------------ */
/* Raw API envelope                                                     */
/* ------------------------------------------------------------------ */

export interface ApiEnvelope {
  view?: string;
  filters?: Record<string, unknown>;
  counts?: Record<string, number>;
  data?: Record<string, unknown>;
  generated_at?: string;
  /** Only on view=blueprint */
  blueprint_coverage?: unknown[];
  freshness?: { bank_last_updated: string | null; generated_at?: string };
  /** Only on view=lms */
  contract?: string;
  api_version?: string;
  eligibility?: { usable_statuses: string[]; note: string };
  warnings?: string[];
  /** n8n error passthrough */
  message?: string;
  code?: string;
}

/* ------------------------------------------------------------------ */
/* Question-bank rows (verified field sets)                             */
/* ------------------------------------------------------------------ */

export interface SummaryRow {
  board: string | null;
  class: string | number | null;
  subject_code: string | null;
  chapter_code: string;
  chapter: string;
  total: number;
  with_answer: number;
  unused: number;
  valid: number;
  usable: number;
}

export interface BankStatRow {
  board: string | null;
  class: string | number | null;
  subject_code: string | null;
  raw_versions: number;
  logical_questions: number;
  families: number;
  eligible_versions: number;
  eligible_questions: number;
  missing_answer: number;
  usable_status_but_no_answer: number;
  needs_review: number;
  objective_options_missing: number;
  diagrams_missing: number;
  last_updated: string | null;
}

export interface SubtopicRow {
  board: string | null;
  class: string | number | null;
  subject_code: string | null;
  chapter_code: string;
  chapter: string;
  topic: string | null;
  subtopic: string | null;
  subtopic_id: string | null;
  question_type: string | null;
  marks: string | number | null;
  difficulty: string | null;
  cognitive: string | null;
  eligible: number;
  raw_rows: number;
  excluded_rows: number;
}

export interface SubtopicConflict {
  kind: string;
  subtopic_id: string;
  n: number;
  sample: string | null;
}

export interface InventoryRow {
  board: string | null;
  class: string | number | null;
  subject_code: string | null;
  chapter_code: string;
  chapter: string;
  question_type: string | null;
  marks: string | number | null;
  difficulty: string | null;
  target: number;
  eligible: number;
  raw_rows: number;
  deficit: number;
  coverage_pct: string | number | null;
  status: string;
}

export interface InventoryChapterRollup {
  board: string | null;
  class: string | number | null;
  subject_code: string | null;
  chapter_code: string;
  chapter: string;
  eligible: number;
  raw: number;
  cats_meeting: number;
  cats_below: number;
  cats_no_target: number;
  deficit: number;
  target_total: number;
  satisfied_units: number;
  meets: boolean;
  readiness_pct: number;
  supports_20?: Record<string, boolean>;
}

export interface InventoryPolicy {
  reference_marks: number;
  by_marks: Record<string, { approx: number; easy: number; medium: number; hard: number } | number>;
  note: string;
}

export interface InventorySummary {
  policy: InventoryPolicy | null;
  scope: {
    total_raw: number;
    total_eligible: number;
    chapters_meeting: number;
    chapters_below: number;
    total_deficit: number;
    inventory_readiness_pct: number;
    categories_meeting: number;
    categories_below: number;
    categories_no_target: number;
    truncated: boolean;
    note_truncated?: string;
  } | null;
  chapters: InventoryChapterRollup[];
}

export interface ReadinessRow {
  lvl: string;
  board: string | null;
  class: string | number | null;
  stream: string | null;
  subject_code: string | null;
  chapters: number;
  total: number;
  with_answer: number;
  usable: number;
  unused_usable: number;
  ideal_healthy: number;
  ideal_strong: number;
  coverage_pct: string | null;
  capacity_papers: number;
  tier: string;
  cells_total: number;
  cells_met: number;
  cells_any: number;
  zero_cells: number;
  curriculum_pct: string | null;
  types_score: string | null;
  marks_score: string | null;
  difficulty_score: string | null;
  rotation_score: string | null;
  readiness: string | null;
  pct_easy: string | null;
  pct_medium: string | null;
  pct_hard: string | null;
}

export interface CapacityRow {
  board: string | null;
  class: string | number | null;
  subject_code: string | null;
  stream: string | null;
  question_type: string;
  marks: number;
  per_paper: number;
  usable: number;
  unused: number;
  depth_target: number;
  needed_for_healthy: number;
  papers_supported: number;
  is_binding: boolean;
  short_for_healthy: number;
}

export interface ActionRow {
  kind: string;
  level: string;
  board: string | null;
  class: string | number | null;
  subject_code: string | null;
  stream: string | null;
  chapter_code: string | null;
  chapter: string | null;
  question_type: string | null;
  marks: string | number | null;
  difficulty: string | null;
  usable: number;
  unused: number;
  needed: number;
  gap: number;
  severity: string;
  recommendation: string | null;
}

export interface CognitiveRow {
  board: string | null;
  class: string | number | null;
  subject_code: string | null;
  chapter_code: string;
  chapter: string;
  topic: string | null;
  subtopic: string | null;
  question_type: string | null;
  marks: string | number | null;
  difficulty_norm: string | null;
  cognitive: string | null;
  eligible: number;
  versions: number;
  excluded_rows: number;
}

export interface CognitiveSummary {
  levels: string[];
  matrix: Array<{
    question_type: string;
    levels: Record<string, number>;
    total: number;
    pct: Record<string, number>;
  }>;
  unclassified_total: number;
  noncanonical_labels: Record<string, number>;
  eligible_total: number;
  note: string;
}

export interface SlotbankRow {
  board: string | null;
  class: string | number | null;
  subject_code: string | null;
  chapter_code: string;
  chapter: string;
  question_type: string | null;
  marks: string | number | null;
  difficulty_norm: string | null;
  cognitive: string | null;
  structure: string | null;
  diagram_ok: boolean | null;
  n_versions: number;
  n_usable: number;
  n_questions: number;
  n_families: number;
  n_bad_status: number;
  n_no_answer: number;
  n_review: number;
  sample_ids: string[] | string | null;
}

export interface GridRow {
  board: string | null;
  class: string | number | null;
  subject_code: string | null;
  stream: string | null;
  chapter_code: string;
  chapter: string;
  question_type: string;
  marks: number;
  difficulty: string | null;
  usable: number;
  unused: number;
  floor_target: number;
  depth_target: number;
  per_paper: number;
  short_by_floor: number;
  short_by_depth: number;
}

export interface ClassRow {
  board: string | null;
  class: string | number | null;
  subject_code: string | null;
  stream: string | null;
  chapters: number;
  total: number;
  with_answer: number;
  valid: number;
  unused: number;
  usable: number;
  unused_usable: number;
  pct_usable: string | number | null;
}

/* ------------------------------------------------------------------ */
/* Blueprints                                                           */
/* ------------------------------------------------------------------ */

export interface BlueprintSourceRow {
  /** Preserved verbatim from the API; extra/undocumented fields survive. */
  unit_id?: string | null;
  unit_name?: string | null;
  chapter_no?: number | null;
  chapter_code?: string | null;
  chapter_name?: string | null;
  subtopic_id?: string | null;
  subtopic_name?: string | null;
  source_row?: number | null;
  pool_role?: string | null;
  section_mapping?: string | null;
  question_type?: string | null;
  target_marks?: number | null;
  target_quota?: number | null;
  authored_count?: number | null;
  production_status?: string | null;
  cognitive_typology?: string | null;
  practical_skill?: boolean | null;
  practical_skill_detail?: string | null;
  accessibility_parallel?: string | null;
  chapter_master_sync?: boolean | null;
  choice_alternative?: string | null;
  internal_choice_id?: string | null;
  structural_rule_and_subpart_breakdown?: string | null;
  [k: string]: unknown;
}

export interface InternalChoiceGroup {
  internal_choice_id: string;
  target_marks?: number | null;
  question_type?: string | null;
  section_mapping?: string | null;
  selection_rule?: string | null;
  catalog_master_sync?: boolean | null;
  chapter_master_sync?: boolean | null;
  /** Observed as an object; the API has also been documented as returning an array. */
  embedded_source_row?: Partial<BlueprintSourceRow> | Partial<BlueprintSourceRow>[] | null;
  alternatives?: Array<Partial<BlueprintSourceRow> | string> | null;
  [k: string]: unknown;
}

export interface BlueprintMatrix {
  format: string;
  source_rows: BlueprintSourceRow[];
  effective_target_marks?: number | null;
  internal_choice_groups?: InternalChoiceGroup[] | null;
}

export interface ChapterPoolSubtopic {
  subtopic_id: string;
  subtopic_name?: string | null;
  target_marks?: number | null;
}

export interface ChapterPoolUnit {
  unit_id?: string | null;
  unit_name?: string | null;
  chapter_no?: number | null;
  chapter_code?: string | null;
  chapter_name?: string | null;
  chapter_master_sync?: boolean | null;
  internal_choice_id?: string | null;
  choice_alternative?: string | null;
  subtopics?: ChapterPoolSubtopic[] | null;
  [k: string]: unknown;
}

export interface ChapterPool {
  units?: ChapterPoolUnit[] | null;
  internal_choice_groups?: InternalChoiceGroup[] | null;
}

export interface RawBlueprint {
  blueprint_id: string;
  schema_version?: string | null;
  subject_id?: number | string | null;
  matrix?: string | BlueprintMatrix | null;
  chapter_pool?: string | ChapterPool | null;
  rules?: string | Record<string, unknown> | null;
}

export interface BlueprintImportMeta {
  board?: string | null;
  subject?: string | null;
  subject_code?: string | null;
  class_number?: number | string | null;
  academic_year?: string | null;
  source_file?: string | null;
  uploaded_by?: string | null;
  upload_log_id?: string | number | null;
  effective_target_marks?: number | null;
  [k: string]: unknown;
}

/* ------------------------------------------------------------------ */
/* Phase 1 inspection views                                            */
/* ------------------------------------------------------------------ */

/** ?view=status_breakdown — one row per chapter × status. */
export interface StatusBreakdownRow {
  board: string | null;
  cls?: string | null;
  class?: string | number | null;
  subj?: string | null;
  subject_code?: string | null;
  chapter_code: string;
  chapter: string | null;
  status: string;
  total: number;
  with_answer: number;
  usable: number;
}

/** ?view=chapters — the canonical chapter master. */
export interface ChapterMasterRow {
  chapter_id: number | string | null;
  chapter_code: string;
  chapter_name: string | null;
  subject_id?: number | string | null;
}

/** ?view=data_quality — per-chapter defect counters. */
export interface DataQualityApiRow {
  board: string | null;
  cls?: string | null;
  class?: string | number | null;
  subj?: string | null;
  subject_code?: string | null;
  chapter_code: string;
  chapter: string | null;
  total: number;
  missing_difficulty: number | null;
  missing_question_type: number | null;
  missing_cognitive: number | null;
  missing_subtopic_id: number | null;
  objective_options_missing: number | null;
  diagrams_missing: number | null;
  needs_review: number | null;
  missing_quality_score: number | null;
  /** Counter bag keyed by DEFECT_KINDS — lets new backend counters flow through untouched. */
  [k: string]: unknown;
}

/** ?view=duplicates — candidate duplicate groups (exact normalised text). */
export interface DuplicateApiRow {
  fingerprint: string;
  copies: number;
  distinct_questions: number;
  chapter_code: string;
  subject_code?: string | null;
  snippet?: string | null;
  example_question_id?: string | null;
}
