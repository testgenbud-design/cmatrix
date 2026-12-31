/**
 * Normalization layer.
 *
 * Responsibilities:
 *  1. Unwrap every envelope shape the workflow has been seen to produce
 *     (bare array-wrapped, single object, `{view,filters,counts,data}`).
 *  2. Defensively read values: JSON-encoded strings, numeric strings, nulls,
 *     missing keys, boolean-as-string.
 *  3. Coerce row collections into typed rows without inventing values.
 *
 * Nothing here decides coverage — that is `coverage.ts`.
 */

import type {
  ApiEnvelope,
  BlueprintMatrix,
  BlueprintSourceRow,
  ChapterPool,
  InternalChoiceGroup,
  RawBlueprint,
} from '../types';

/* ------------------------------------------------------------------ */
/* Primitive coercion                                                   */
/* ------------------------------------------------------------------ */

export function parseMaybeJson<T = unknown>(value: unknown): T | null {
  if (value == null) return null;
  if (typeof value === 'object') return value as T;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^[[{]/.test(trimmed)) return null;
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    return null;
  }
}

export function num(value: unknown, fallback = 0): number {
  if (value == null || value === '') return fallback;
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback;
  if (typeof value === 'boolean') return value ? 1 : 0;
  const cleaned = String(value).replace(/[,%\s]/g, '').replace(/[^0-9.+-]/g, '');
  if (cleaned === '' || cleaned === '-' || cleaned === '+') return fallback;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : fallback;
}

export function numOrNull(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = num(value, Number.NaN);
  return Number.isFinite(n) ? n : null;
}

export function str(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

export function strOrNull(value: unknown): string | null {
  const s = str(value);
  return s === '' ? null : s;
}

export function boolOrNull(value: unknown): boolean | null {
  if (value == null || value === '') return null;
  if (typeof value === 'boolean') return value;
  const s = String(value).trim().toLowerCase();
  if (['true', 'yes', 'y', '1', 'mandatory', 'yes (mandatory)'].includes(s)) return true;
  if (['false', 'no', 'n', '0'].includes(s)) return false;
  return null;
}

/** `class` arrives as number (10) and as string ("10"). Normalize to string. */
export function classOf(row: Record<string, unknown>): string | null {
  const v = row.class ?? row.class_number;
  const s = str(v);
  return s === '' ? null : s;
}

export function isTimeLike(v: unknown): boolean {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(v);
}

/* ------------------------------------------------------------------ */
/* Envelope unwrapping                                                  */
/* ------------------------------------------------------------------ */

const LOOKS_LIKE_ENVELOPE = (o: unknown): o is ApiEnvelope =>
  !!o && typeof o === 'object' && !Array.isArray(o) && ('data' in (o as object) || 'view' in (o as object));

/**
 * Accepts:
 *   [ { view, filters, counts, data } ]        <- the submitted sample
 *   { view, filters, counts, data }
 *   { data: { ... } }
 *   { message: "Workflow execution failed" }
 * and always returns an envelope-shaped object.
 */
export function unwrapEnvelope(input: unknown): ApiEnvelope {
  let value = input;
  // Unwrap arrays (n8n commonly returns `[{...}]`).
  let guard = 0;
  while (Array.isArray(value) && guard++ < 5) {
    if (value.length === 0) return { data: {} };
    value = value[0];
  }
  const parsed = parseMaybeJson(value) ?? value;
  if (!LOOKS_LIKE_ENVELOPE(parsed)) {
    if (parsed && typeof parsed === 'object') {
      const o = parsed as Record<string, unknown>;
      if (typeof o.message === 'string') return { data: {}, message: o.message };
      return { data: o };
    }
    return { data: {} };
  }
  const env = parsed as ApiEnvelope;
  env.data = env.data && typeof env.data === 'object' && !Array.isArray(env.data) ? env.data : {};
  return env;
}

/** Read `data[key]`, tolerating a JSON string and a single-object wrapper. */
export function readCollection<T = Record<string, unknown>>(env: ApiEnvelope, key: string): T[] {
  const raw = (env.data || {})[key];
  const parsed = parseMaybeJson<unknown>(raw) ?? raw;
  if (Array.isArray(parsed)) return parsed as T[];
  if (parsed && typeof parsed === 'object') return [parsed as T];
  return [];
}

export function readObject<T>(env: ApiEnvelope, key: string): T | null {
  const raw = (env.data || {})[key] ?? (env as unknown as Record<string, unknown>)[key];
  const parsed = parseMaybeJson<T>(raw) ?? (raw as T);
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  if (Array.isArray(parsed) && parsed.length) return parsed[0] as T;
  return null;
}

/** `data.<key>.length` reported by the API, used to detect truncation. */
export function declaredCount(env: ApiEnvelope, key: string): number | null {
  const c = env.counts?.[key];
  return typeof c === 'number' ? c : null;
}

/**
 * Normalize the collection metadata kept beside a view's rows.
 *
 * The workflow's blueprint view is named `blueprint`, but its collection is
 * `data.blueprints` and its declared count is `counts.blueprints`. Keeping that
 * alias here prevents the explorer and diagnostics from reporting different
 * row counts (or a false truncation) for the same response.
 */
export function normalizeViewEnvelope(env: ApiEnvelope, view: string): {
  collectionKey: string;
  data: unknown;
  rows: number;
  declared: number | null;
  truncated: boolean;
} {
  const collectionKey = view === 'blueprint' ? 'blueprints' : view;
  const raw = (env.data || {})[collectionKey];
  const data = parseMaybeJson(raw) ?? raw ?? null;
  const rows = readCollection(env, collectionKey).length;
  const declared = declaredCount(env, collectionKey) ?? declaredCount(env, view);
  return { collectionKey, data, rows, declared, truncated: declared != null && rows < declared };
}

/* ------------------------------------------------------------------ */
/* Blueprint parsing                                                    */
/* ------------------------------------------------------------------ */

export interface ParsedInternalChoice {
  internal_choice_id: string;
  target_marks: number | null;
  question_type: string | null;
  section: string | null;
  selection_rule: string | null;
  /** Subtopic IDs on either side of the choice, never the choice id itself. */
  alternative_ids: string[];
  /** Source-row indexes which explicitly belong to this group. */
  row_indexes: number[];
  embedded_row: Partial<BlueprintSourceRow> | null;
  raw: InternalChoiceGroup;
}

export interface ParsedBlueprint {
  blueprint_id: string;
  /** Outer import/storage schema — NOT the matrix format. */
  schema_version: string | null;
  /** Inner `matrix.format` — mytst-blueprint-v1 | mytst-blueprint-v2 | unknown */
  matrix_format: string;
  format_version: 'v1' | 'v2' | 'v3' | 'unknown';
  subject_id: number | string | null;
  rows: BlueprintSourceRow[];
  internal_choices: ParsedInternalChoice[];
  /**
   * Choice id assigned to each source row, by row index. Usually this is just
   * `row.internal_choice_id`; the extra mapping lets legacy v1 blueprints keep
   * their source rows untouched while still describing an explicit A/B pair.
   */
  row_choice_groups: Array<string | null>;
  effective_target_marks: number | null;
  chapter_pool: ChapterPool | null;
  import_meta: Record<string, unknown> | null;
  rules: Record<string, unknown> | null;
  warnings: string[];
}

function uniqueIds(values: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const id = strOrNull(value);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function rowId(value: unknown): string | null {
  if (typeof value === 'string') return strOrNull(value);
  if (!value || typeof value !== 'object') return null;
  return strOrNull((value as Partial<BlueprintSourceRow>).subtopic_id);
}

/** Some embedded rows store `A OR B` in subtopic_id; expose the two explicit ids. */
function splitAlternativeId(value: string): string[] {
  return uniqueIds(value.split(/\s+OR\s+/i).map((part) => part.replace(/^ID_/, '').trim()));
}

/**
 * Read IDs only from an explicit alternative declaration. In particular, do
 * not infer alternatives from `subtopic_name` containing "OR": v3 parent rows
 * use that prose for display, while the canonical IDs are separately labelled
 * in structural_rule_and_subpart_breakdown.
 */
function explicitAlternativeIds(value: unknown): string[] {
  if (typeof value !== 'string') return [];
  const ids: string[] = [];
  const declaration = /(?:alternative\s+(?:subtopic\s+)?ids?|subtopic\s+ids?)\s*:\s*([^.\n;]+)/gi;
  for (const match of value.matchAll(declaration)) {
    const candidates = match[1].match(/[A-Za-z0-9_]+(?:-[A-Za-z0-9_]+)+/g) ?? [];
    for (const candidate of candidates) {
      const id = candidate.replace(/^ID_/, '');
      // Require an identifier-like token with a digit; this avoids turning
      // trailing prose in a labelled declaration into a subtopic ID.
      if (/\d/.test(id)) ids.push(id);
    }
  }
  return uniqueIds(ids);
}

function choiceRowIds(row: BlueprintSourceRow): string[] {
  return uniqueIds([
    ...relatedChoiceRowIds(row),
    ...explicitAlternativeIds(row.structural_rule_and_subpart_breakdown),
  ]);
}

/** Read every explicitly supplied alternative representation, without guessing. */
function relatedChoiceRowIds(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(relatedChoiceRowIds);
  if (typeof value === 'string') return splitAlternativeId(value);
  if (!value || typeof value !== 'object') return [];
  const row = value as Record<string, unknown>;
  const id = rowId(row);
  if (id) return splitAlternativeId(id);
  // Some producers wrap an alternative in { row: ... } or { subtopic: ... }.
  for (const key of ['row', 'source_row', 'alternative', 'subtopic']) {
    if (key in row) {
      const nested = relatedChoiceRowIds(row[key]);
      if (nested.length) return nested;
    }
  }
  return [];
}

function groupRelatedIds(group: InternalChoiceGroup): string[] {
  const raw = group as Record<string, unknown>;
  const parent = raw.parent_source_row;
  return uniqueIds([
    ...relatedChoiceRowIds(group.embedded_source_row),
    ...relatedChoiceRowIds(parent),
    ...relatedChoiceRowIds(group.alternatives),
    ...relatedChoiceRowIds(raw.alternative_ids),
    ...relatedChoiceRowIds(raw.alternative_subtopic_ids),
    ...explicitAlternativeIds(raw.structural_rule_and_subpart_breakdown),
    ...(parent && typeof parent === 'object'
      ? explicitAlternativeIds((parent as BlueprintSourceRow).structural_rule_and_subpart_breakdown)
      : []),
  ]);
}

/**
 * Recognise only an explicit paired-question label, such as Q31-A/Q31-B.
 * Equal marks, adjacent rows, and prose containing "option A/B" are deliberately
 * not evidence of a choice group.
 */
function pairedRole(role: unknown): { question: string; side: 'A' | 'B' } | null {
  const text = str(role);
  if (!text) return null;
  const match = /(?:^|[^A-Za-z0-9])Q\s*(\d+(?:\.\d+)?)\s*[-–—]\s*([AB])\b/i.exec(text);
  if (!match) return null;
  return { question: match[1], side: match[2].toUpperCase() as 'A' | 'B' };
}

/**
 * Add groups for legacy rows which explicitly name complementary A/B roles.
 * Existing choice ids win; if exactly one side has an id, the other side joins
 * it. If both sides have different ids, we leave the source data alone.
 */
function legacyPairedRowGroups(rows: BlueprintSourceRow[]): Map<number, string> {
  const candidates = new Map<string, Array<{ index: number; side: 'A' | 'B'; row: BlueprintSourceRow }>>();
  rows.forEach((row, index) => {
    const parsed = pairedRole(row.pool_role);
    if (!parsed) return;
    const key = parsed.question;
    const list = candidates.get(key) ?? [];
    list.push({ index, side: parsed.side, row });
    candidates.set(key, list);
  });
  const out = new Map<number, string>();
  for (const [question, list] of candidates) {
    // More than two rows is not safely inferable as a two-way choice.
    if (list.length !== 2 || list[0].side === list[1].side) continue;
    const [a, b] = list;
    const sectionA = strOrNull(a.row.section_mapping);
    const sectionB = strOrNull(b.row.section_mapping);
    if (sectionA !== sectionB) continue;
    const idA = strOrNull(a.row.internal_choice_id);
    const idB = strOrNull(b.row.internal_choice_id);
    if (idA && idB && idA !== idB) continue;
    const id = idA ?? idB ?? `legacy:Q${question}`;
    out.set(a.index, id);
    out.set(b.index, id);
  }
  return out;
}

function coerceInternalChoice(g: InternalChoiceGroup, warnings: string[]): ParsedInternalChoice {
  const id = str(g.internal_choice_id);
  // A non-`_OR_` id is a group identifier, not a subtopic id. Only split an
  // actual `_OR_` expression into alternative ids.
  const ids = id.includes('_OR_')
    ? id.split('_OR_').map((p) => p.replace(/^ID_/, '').trim()).filter(Boolean)
    : [];
  let embedded: Partial<BlueprintSourceRow> | null = null;
  const esr = g.embedded_source_row;
  if (Array.isArray(esr)) {
    if (esr.length > 1) warnings.push(`${id}: embedded_source_row is an array (${esr.length}) — using first entry for display`);
    embedded = (esr[0] as Partial<BlueprintSourceRow>) ?? null;
  } else if (esr && typeof esr === 'object') {
    embedded = esr as Partial<BlueprintSourceRow>;
  }
  return {
    internal_choice_id: id,
    target_marks: numOrNull(g.target_marks),
    question_type: strOrNull(g.question_type),
    section: strOrNull(g.section_mapping),
    selection_rule: strOrNull(g.selection_rule),
    alternative_ids: uniqueIds(ids),
    row_indexes: [],
    embedded_row: embedded,
    raw: g,
  };
}

export function parseBlueprint(raw: RawBlueprint): ParsedBlueprint {
  const warnings: string[] = [];
  const matrix = parseMaybeJson<BlueprintMatrix>(raw.matrix);
  const pool = parseMaybeJson<ChapterPool>(raw.chapter_pool);
  const rules = parseMaybeJson<Record<string, unknown>>(raw.rules);
  const importMeta = (rules?.import as Record<string, unknown> | undefined) ?? null;

  const matrixFormat = str(matrix?.format) || 'unknown';
  /*
   * Multiple matrix schemas are live simultaneously. v3 uses `source_rows`
   * rather than the older matrix shape, but its rows parse through the same
   * path. Keep the format label explicit instead of reporting a known schema
   * as 'unknown'.
   */
  const formatVersion =
    matrixFormat === 'mytst-blueprint-v1'
      ? 'v1'
      : matrixFormat === 'mytst-blueprint-v2'
        ? 'v2'
        : matrixFormat === 'mytst-blueprint-v3'
          ? 'v3'
          : 'unknown';
  if (!matrix) warnings.push('matrix missing or not valid JSON');
  else if (matrixFormat === 'unknown') warnings.push(`unrecognised matrix format "${matrixFormat}"`);

  const rows = Array.isArray(matrix?.source_rows) ? (matrix!.source_rows as BlueprintSourceRow[]) : [];
  if (matrix && rows.length === 0) warnings.push('matrix has no source_rows');

  // Internal choice groups: matrix first, then chapter_pool, then rules. Merge
  // by internal_choice_id so a group present in several places is one group.
  const sources: Array<{ where: string; list: InternalChoiceGroup[] }> = [];
  if (Array.isArray(matrix?.internal_choice_groups)) sources.push({ where: 'matrix', list: matrix!.internal_choice_groups! });
  if (Array.isArray(pool?.internal_choice_groups)) sources.push({ where: 'chapter_pool', list: pool!.internal_choice_groups! });
  const rulesGroups = rules?.internal_choice_groups;
  if (Array.isArray(rulesGroups)) sources.push({ where: 'rules', list: rulesGroups as InternalChoiceGroup[] });

  const choiceMap = new Map<string, ParsedInternalChoice>();
  for (const { list } of sources) {
    for (const g of list) {
      if (!g || typeof g !== 'object') continue;
      const parsed = coerceInternalChoice(g, warnings);
      if (!parsed.internal_choice_id) continue;
      const existing = choiceMap.get(parsed.internal_choice_id);
      if (!existing) {
        choiceMap.set(parsed.internal_choice_id, parsed);
      } else {
        // Keep the first (normally matrix) representation, but do not lose
        // alternatives supplied by another mirrored representation.
        existing.alternative_ids = uniqueIds([
          ...existing.alternative_ids,
          ...parsed.alternative_ids,
          ...groupRelatedIds(parsed.raw),
        ]);
        if (existing.target_marks == null && parsed.target_marks != null) existing.target_marks = parsed.target_marks;
        if (!existing.embedded_row && parsed.embedded_row) existing.embedded_row = parsed.embedded_row;
      }
    }
  }

  const rowChoiceGroups = rows.map((row) => strOrNull(row.internal_choice_id));
  for (const [index, choiceId] of legacyPairedRowGroups(rows)) {
    const existing = rowChoiceGroups[index];
    if (!existing) rowChoiceGroups[index] = choiceId;
  }

  // A row can reference a choice id without a separate group object. Derive a
  // minimal group from that row so the id is not mistaken for a subtopic id and
  // the paper total still counts the group once.
  for (const choice of choiceMap.values()) choice.row_indexes = [];
  for (let index = 0; index < rows.length; index++) {
    const choiceId = rowChoiceGroups[index];
    if (!choiceId) continue;
    let choice = choiceMap.get(choiceId);
    if (!choice) {
      const row = rows[index];
      choice = coerceInternalChoice(
        {
          internal_choice_id: choiceId,
          target_marks: row.target_marks,
          question_type: row.question_type,
          section_mapping: row.section_mapping,
          selection_rule: 'EXACTLY_ONE',
        },
        warnings,
      );
      choiceMap.set(choiceId, choice);
      warnings.push(`row ${row.source_row ?? index + 1} references ${choiceId} with no matching internal_choice_group; derived from source rows`);
    }
    choice.row_indexes.push(index);
  }

  const internal_choices = [...choiceMap.values()];
  const ruleRows = Array.isArray(rules?.rows) ? (rules.rows as BlueprintSourceRow[]) : [];
  for (const choice of internal_choices) {
    // Include explicit group alternatives and every source row in the group.
    // This is what makes non-`_OR_` ids useful without treating the id itself as
    // a bank subtopic. The labelled structural declaration is used only when
    // the row explicitly belongs to this choice group.
    choice.alternative_ids = uniqueIds([
      ...choice.alternative_ids,
      ...groupRelatedIds(choice.raw),
      ...choice.row_indexes.flatMap((index) => choiceRowIds(rows[index])),
      ...ruleRows
        .filter((row) => strOrNull(row.internal_choice_id) === choice.internal_choice_id)
        .flatMap(choiceRowIds),
    ]);
    if (choice.row_indexes.length === 0) {
      warnings.push(`${choice.internal_choice_id} is defined but no source row references it`);
    }
  }

  let effective = numOrNull(matrix?.effective_target_marks);
  if (effective == null) effective = numOrNull(importMeta?.effective_target_marks);
  if (effective == null && rows.length > 0) {
    // Last resort: sum ordinary rows, but count each referenced choice group
    // once. Raw source rows describe alternatives for the bank/worklist; they
    // are not additional marks on the paper.
    let derived = 0;
    const seen = new Set<string>();
    rows.forEach((row, index) => {
      const choiceId = rowChoiceGroups[index];
      if (!choiceId) {
        derived += num(row.target_marks);
        return;
      }
      if (seen.has(choiceId)) return;
      seen.add(choiceId);
      const choice = choiceMap.get(choiceId);
      const target = choice?.target_marks ?? numOrNull(row.target_marks);
      derived += target ?? 0;
      if (target == null) warnings.push(`${choiceId}: no target_marks on the group or first source row`);
    });
    effective = derived;
    warnings.push('effective_target_marks absent — derived by counting each internal-choice group once');
  }

  return {
    blueprint_id: str(raw.blueprint_id) || '(unnamed blueprint)',
    schema_version: strOrNull(raw.schema_version),
    matrix_format: matrixFormat,
    format_version: formatVersion,
    subject_id: raw.subject_id ?? null,
    rows,
    internal_choices,
    row_choice_groups: rowChoiceGroups,
    effective_target_marks: effective,
    chapter_pool: pool,
    import_meta: importMeta,
    rules,
    warnings,
  };
}

export function parseBlueprints(list: unknown): ParsedBlueprint[] {
  const arr = parseMaybeJson<unknown>(list) ?? list;
  if (!Array.isArray(arr)) return [];
  return arr
    .filter((b): b is RawBlueprint => !!b && typeof b === 'object')
    .map(parseBlueprint)
    .filter((b) => b.rows.length > 0 || b.warnings.length > 0 || b.internal_choices.length > 0);
}

/* ------------------------------------------------------------------ */
/* Human-facing helpers                                                 */
/* ------------------------------------------------------------------ */

/** Subject code -> display label, e.g. "11-BIO" -> "Class 11 Biology". */
export function subjectLabel(code: string | null, name?: string | null): string {
  if (!code) return name || 'Unscoped';
  const m = /^(\d+)-([A-Z]+)/.exec(code);
  const subjectNames: Record<string, string> = {
    MAT: 'Mathematics',
    PHY: 'Physics',
    BIO: 'Biology',
    CHE: 'Chemistry',
    CHEM: 'Chemistry',
    CHEMI: 'Chemistry',
    SCI: 'Science',
    ENG: 'English',
    HIN: 'Hindi',
    MAR: 'Marathi',
    SST: 'Social Science',
  };
  if (m) {
    const [, klass, abbr] = m;
    const full = subjectNames[abbr];
    const suffix = code.split('-').slice(2).join('-');
    return `${full ?? abbr}${suffix ? ` (${suffix})` : ''} · Class ${klass}`;
  }
  // CBSE numeric subject codes seen in the bank (e.g. "086" = Class 10 Science).
  const numeric: Record<string, string> = {
    '002': 'English',
    '030': 'Economics',
    '041': 'Mathematics',
    '042': 'Physics',
    '043': 'Chemistry',
    '044': 'Biology',
    '048': 'Physical Education',
    '055': 'Accountancy',
    '083': 'Computer Science',
    '086': 'Science',
    '087': 'Social Science',
    '109': 'Marathi',
    '241': 'Applied Mathematics',
    '301': 'English',
    '302': 'Hindi',
  };
  if (numeric[code]) return `${numeric[code]} (${code})`;
  if (/^\d{3}$/.test(code)) return `Subject ${code}`;
  return code;
}

/** Cognitive codes as they appear in the bank, in canonical Bloom order. */
export const COGNITIVE_LABELS: Record<string, string> = {
  rem: 'Remember',
  und: 'Understand',
  app: 'Apply',
  appl: 'Apply',
  anl: 'Analyze',
  ana: 'Analyze',
  eva: 'Evaluate',
  cre: 'Create',
};

const COGNITIVE_ORDER = ['Remember', 'Understand', 'Apply', 'Analyze', 'Evaluate', 'Create', 'unclassified'];

export function cognitiveLabel(code: string | null | undefined): string {
  if (!code) return 'unclassified';
  const key = String(code).trim().toLowerCase();
  return COGNITIVE_LABELS[key] ?? `${code} (unmapped)`;
}

export function cognitiveSort(a: string, b: string): number {
  const ia = COGNITIVE_ORDER.indexOf(a.replace(/ .*/, ''));
  const ib = COGNITIVE_ORDER.indexOf(b.replace(/ .*/, ''));
  return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
}

export function shortSubject(code: string | null): string {
  if (!code) return 'Unscoped';
  return code;
}
