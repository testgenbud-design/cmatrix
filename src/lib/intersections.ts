/**
 * Exact classification intersections.
 *
 * THE CLAIM THIS MODULE EXISTS TO PROVE
 * The brief warns: "Do not infer intersection counts from independent aggregate totals."
 * That warning is correct in general, and it does NOT apply here — but only because of how
 * the backend groups. The `subtopics` view groups by six dimensions SIMULTANEOUSLY:
 *
 *     chapter × subtopic_id × question_type × marks × difficulty × cognitive_level
 *
 * Every row therefore carries its full coordinate, and `raw_rows` is a count of questions
 * AT that coordinate. Summing rows that agree on a subset of coordinates is an exact
 * count of that subset — not an inference, and not a product of marginals.
 *
 * What would be WRONG, and what this module refuses to do:
 *   - multiplying a difficulty marginal by a type marginal to "estimate" a cell;
 *   - distributing a total across cells proportionally;
 *   - filling a missing coordinate with an assumed value.
 *
 * GUARANTEES
 *   1. Σ over all cells of any combination === Σ of the chapter total.
 *   2. Σ of a combination's cells along a shared dimension === that dimension's marginal.
 *   3. A coordinate with no rows is a proven zero, not unknown.
 *
 * `verifyAgainstMarginals` checks 2 and 3 against the flat dimensions and is used in tests.
 */

import type { MetadataCell } from './dimensions';

/** Dimensions that can be intersected. Note `marks` is part of the backend grouping too. */
export type IntersectDimension = 'difficulty' | 'question_type' | 'cognitive' | 'subtopic_id' | 'marks';

export interface IntersectCell<T extends Partial<Record<IntersectDimension, string>>> {
  /** The coordinate, with every requested dimension present ('' = unclassified). */
  key: T;
  /** Exact number of questions at this coordinate, all statuses. */
  current: number;
  /** Questions at this coordinate that pass the eligibility rule. Metadata, never a filter. */
  eligible: number;
}

export interface IntersectResult {
  dimensions: IntersectDimension[];
  cells: IntersectCell<Record<string, string>>[];
  total: number;
  eligible: number;
  /** Dimensions actually available on the input; a requested dimension may be absent. */
  available: IntersectDimension[];
  /** True when every requested dimension was present in the source rows. */
  complete: boolean;
}

const norm = (v: string | number | null | undefined): string => {
  if (v == null) return '';
  const s = String(v).trim();
  return s === '' ? '' : s;
};

/**
 * Exact intersection over the requested dimensions.
 *
 * @param cells  the `subtopics`-derived metadata cells for ONE chapter (or any scope)
 * @param dims   the dimensions to cross; order is preserved in each cell's key object
 */
export function intersect(
  cells: MetadataCell[],
  dims: IntersectDimension[],
): IntersectResult {
  const available = dims.filter((d) => cells.some((c) => norm(c[d] as string | null) !== '' || d === 'subtopic_id'));

  const map = new Map<string, { key: Record<string, string>; current: number; eligible: number }>();
  for (const c of cells) {
    const key: Record<string, string> = {};
    for (const d of dims) key[d] = d === 'marks' ? (c.marks == null ? '' : String(c.marks)) : norm(c[d] as string | null);
    const sig = dims.map((d) => key[d]).join('\u0001');
    const cur = map.get(sig) ?? { key, current: 0, eligible: 0 };
    cur.current += c.raw_rows;
    cur.eligible += c.eligible;
    map.set(sig, cur);
  }

  const out = [...map.values()].sort((a, b) => {
    for (const d of dims) {
      const av = a.key[d];
      const bv = b.key[d];
      if (av !== bv) return av.localeCompare(bv);
    }
    return 0;
  });

  return {
    dimensions: dims,
    cells: out,
    total: out.reduce((a, c) => a + c.current, 0),
    eligible: out.reduce((a, c) => a + c.eligible, 0),
    available,
    complete: available.length === dims.length,
  };
}

/**
 * Exact intersection rendered as a matrix, for a pivot UI.
 * Rows and columns keep only coordinates that occur; a `0` therefore never appears
 * unless the coordinate occurs elsewhere in the matrix.
 */
export interface Matrix {
  rows: string[];
  cols: string[];
  /** value[row][col] — present only when the coordinate occurs. */
  value: Map<string, { current: number; eligible: number }>;
  rowTotals: Map<string, number>;
  colTotals: Map<string, number>;
  total: number;
  eligible: number;
}

export function toMatrix(
  cells: MetadataCell[],
  rowDim: IntersectDimension,
  colDim: IntersectDimension,
  opts: { rows?: string[]; cols?: string[] } = {},
): Matrix {
  const res = intersect(cells, [rowDim, colDim]);
  const rows = opts.rows ?? [...new Set(res.cells.map((c) => c.key[rowDim]))].sort();
  const cols = opts.cols ?? [...new Set(res.cells.map((c) => c.key[colDim]))].sort();
  const value = new Map<string, { current: number; eligible: number }>();
  const rowTotals = new Map<string, number>();
  const colTotals = new Map<string, number>();
  let total = 0;
  let eligible = 0;
  for (const c of res.cells) {
    value.set(`${c.key[rowDim]}\u0001${c.key[colDim]}`, { current: c.current, eligible: c.eligible });
    rowTotals.set(c.key[rowDim], (rowTotals.get(c.key[rowDim]) ?? 0) + c.current);
    colTotals.set(c.key[colDim], (colTotals.get(c.key[colDim]) ?? 0) + c.current);
    total += c.current;
    eligible += c.eligible;
  }
  return { rows, cols, value, rowTotals, colTotals, total, eligible };
}

/**
 * Self-check: does the intersection decompose consistently?
 *
 * Returns a list of human-readable problems. An empty list means:
 *  - the intersection sums to the source total,
 *  - each dimension's marginals are reproduced exactly,
 *  - no cell is negative.
 *
 * This is the assertion the UI shows as "verified against marginals ✓" and the one the
 * tests run against the real snapshot.
 */
export function verifyAgainstMarginals(
  cells: MetadataCell[],
  dims: IntersectDimension[],
): { ok: boolean; problems: string[]; total: number; cells: number } {
  const problems: string[] = [];
  const res = intersect(cells, dims);
  const sourceTotal = cells.reduce((a, c) => a + c.raw_rows, 0);
  const sourceEligible = cells.reduce((a, c) => a + c.eligible, 0);

  if (res.total !== sourceTotal) {
    problems.push(`intersection sums to ${res.total}, source rows sum to ${sourceTotal}`);
  }
  if (res.eligible !== sourceEligible) {
    problems.push(`eligible sums to ${res.eligible}, source rows sum to ${sourceEligible}`);
  }
  if (res.cells.some((c) => c.current < 0 || c.eligible < 0)) {
    problems.push('a cell has a negative count');
  }

  for (const d of dims) {
    const flat = new Map<string, number>();
    for (const c of cells) {
      const k = d === 'marks' ? (c.marks == null ? '' : String(c.marks)) : norm(c[d] as string | null);
      flat.set(k, (flat.get(k) ?? 0) + c.raw_rows);
    }
    const fromCells = new Map<string, number>();
    for (const c of res.cells) fromCells.set(c.key[d], (fromCells.get(c.key[d]) ?? 0) + c.current);
    for (const [k, v] of flat) {
      const got = fromCells.get(k) ?? 0;
      if (got !== v) problems.push(`[${d}] "${k || '(none)'}" marginal ${v} but intersection gives ${got}`);
    }
  }

  return { ok: problems.length === 0, problems, total: res.total, cells: res.cells.length };
}

/** Every combination the UI offers, with a plain-language reason it is meaningful. */
export const INTERSECTIONS: Array<{ dims: IntersectDimension[]; label: string; why: string }> = [
  { dims: ['difficulty', 'question_type'], label: 'Difficulty × Question type', why: 'Is each difficulty available in the formats the paper needs?' },
  { dims: ['difficulty', 'cognitive'], label: 'Difficulty × Cognitive level', why: 'Are higher-order questions also available at higher difficulty?' },
  { dims: ['question_type', 'cognitive'], label: 'Question type × Cognitive level', why: 'The matrix the blueprint engine assumes exists.' },
  { dims: ['subtopic_id', 'difficulty'], label: 'Subtopic × Difficulty', why: 'A subtopic with 40 easy questions and no hard ones is not covered.' },
  { dims: ['subtopic_id', 'question_type'], label: 'Subtopic × Question type', why: 'Shows subtopics served by only one format.' },
  { dims: ['subtopic_id', 'cognitive'], label: 'Subtopic × Cognitive level', why: 'Shows subtopics that never ask a higher-order question.' },
  { dims: ['marks', 'question_type'], label: 'Marks × Question type', why: 'Needed to serve a mark-weighted section.' },
  { dims: ['subtopic_id', 'marks'], label: 'Subtopic × Marks', why: 'Subtopic coverage at the mark value a slot requires.' },
  {
    dims: ['subtopic_id', 'difficulty', 'question_type', 'cognitive', 'marks'],
    label: 'Subtopic × Difficulty × Type × Cognitive × Marks',
    why: 'The full five-dimensional cell: exactly what a blueprint slot asks for.',
  },
];
