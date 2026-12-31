/**
 * Candidate readiness for one immutable revision.
 *
 * This answers a different question from approval: "does the shared question
 * bank currently hold a question that serves each authored demand row?". It is
 * downstream evidence, never an approval input — a revision with zero candidates
 * is still a perfectly valid upload and may still be approved as a planning
 * authority.
 *
 * The only join permitted is the published scalar rule:
 *
 *   LOWER(BTRIM(blueprint.subtopic_id)) = LOWER(BTRIM(bank.subtopic_id))
 *   OR
 *   LOWER(BTRIM(nonblank blueprint.internal_choice_id))
 *     = LOWER(BTRIM(nonblank bank.internal_choice_id))
 *
 * `scalar()` performs case + outer-whitespace normalisation and nothing else.
 * No name matching, no child inference, no fuzzy match, no segment joining.
 */

import type { BankIndex } from './coverage';
import { scalar, isBlank } from './revision';
import type { BlueprintSnapshot, ReadinessRow, ReadinessSummary, SnapshotRow } from './revision';

/**
 * Two evidence sources exist in the API, and they are not equivalent:
 *
 *  · `subtopics` — dedicated `subtopic_id` column, one row per
 *    subtopic × type × marks × difficulty. This is real scalar identity.
 *  · `slotbank`  — a separate view with no `subtopic_id` column at all (its
 *    identifiers live inside `sample_ids`). Scalar identity cannot be read from
 *    it, so it is used ONLY to decide "no eligible question carries this row's
 *    type+marks" when the subtopics table covers the same scope.
 */
export type BankCoverageVerdict =
  | { kind: 'complete'; note: string }
  | { kind: 'subtopics_only'; note: string }
  | { kind: 'unknown'; note: string };

export function bankCoverageVerdict(args: {
  subtopicsRows: number;
  chaptersInBank: Set<string>;
  chaptersRequired: string[];
}): BankCoverageVerdict {
  const required = args.chaptersRequired.filter(Boolean);
  const covered = required.filter((c) => args.chaptersInBank.has(scalar(c))).length;
  if (args.subtopicsRows === 0) {
    return {
      kind: 'unknown',
      note: 'The subtopics view returned no rows, so candidate readiness cannot be evaluated. Approval is unaffected.',
    };
  }
  if (required.length > 0 && covered === 0) {
    return {
      kind: 'unknown',
      note: `The bank index covers none of this revision's ${required.length} chapters, so a "missing" verdict would be about the index, not the bank. Readiness is not evaluated.`,
    };
  }
  if (covered < required.length) {
    return {
      kind: 'subtopics_only',
      note: `The bank index covers ${covered} of ${required.length} chapters of this revision. Rows in the uncovered chapters cannot be judged either way.`,
    };
  }
  return { kind: 'complete', note: 'Every chapter of this revision is present in the bank index.' };
}

/**
 * Scalar-keyed view of the bank index.
 *
 * The coverage engine keeps ids exactly as the API returns them (its rules are
 * unchanged by this feature), so readiness builds its own case-folded lookup —
 * cached per index object, because the revision list asks for every revision.
 */
type ScalarLookup = Map<string, { eligible: number; raw: number }>;
const scalarCache = new WeakMap<BankIndex, ScalarLookup>();

function scalarIndex(bank: BankIndex): ScalarLookup {
  const hit = scalarCache.get(bank);
  if (hit) return hit;
  const map: ScalarLookup = new Map();
  for (const [id, cell] of bank.bySubtopic) {
    const key = scalar(id);
    const prev = map.get(key);
    if (prev) {
      prev.eligible += cell.eligible;
      prev.raw += cell.raw;
    } else {
      map.set(key, { eligible: cell.eligible, raw: cell.raw });
    }
  }
  scalarCache.set(bank, map);
  return map;
}

function subtopicKey(row: SnapshotRow): string {
  return scalar(row.subtopic_id);
}

/**
 * Compute one readiness row per authored demand row, in snapshot order.
 *
 * @param snapshot      frozen blueprint snapshot (read-only)
 * @param bank          index over the shared question bank (`?view=subtopics`)
 * @param bankChapters  chapter codes the bank index covers
 * @param choiceIdsInBank complete-parent internal_choice_ids known to the bank
 */
export function computeReadiness(args: {
  snapshot: BlueprintSnapshot | null | undefined;
  bank: BankIndex | null;
  bankChapters: Set<string>;
  choiceIdsInBank: Set<string>;
}): { rows: ReadinessRow[]; summary: ReadinessSummary; verdict: BankCoverageVerdict } {
  const snapshotRows = Array.isArray(args.snapshot?.source_rows) ? args.snapshot!.source_rows : [];
  const chaptersRequired = [...new Set(snapshotRows.map((r) => String(r.chapter_code ?? '')).filter(Boolean))];
  const verdict = bankCoverageVerdict({
    subtopicsRows: args.bank ? args.bank.totals.subtopics : 0,
    chaptersInBank: args.bankChapters,
    chaptersRequired,
  });

  const rows: ReadinessRow[] = snapshotRows.map((row) => {
    const base: ReadinessRow = {
      source_row: row.source_row,
      subtopic_id: row.subtopic_id,
      internal_choice_id: isBlank(row.internal_choice_id) ? null : String(row.internal_choice_id),
      question_type: row.question_type ?? null,
      target_marks: row.target_marks ?? null,
      state: 'not_evaluated',
      matched_by: null,
      eligible: 0,
    };

    if (verdict.kind === 'unknown' || !args.bank) return base;
    const chapter = scalar(row.chapter_code);
    if (chapter && !args.bankChapters.has(chapter)) return base;

    // Half 1 — subtopic identity.
    const hit = scalarIndex(args.bank).get(subtopicKey(row));
    if (hit && hit.eligible > 0) {
      return { ...base, state: 'available', matched_by: 'subtopic_id', eligible: hit.eligible };
    }

    // Half 2 — a non-blank complete-parent internal choice id.
    if (base.internal_choice_id && args.choiceIdsInBank.has(scalar(base.internal_choice_id))) {
      return { ...base, state: 'available', matched_by: 'internal_choice_id', eligible: 0 };
    }

    // If the subtopic exists but every question carrying it is ineligible, that is
    // an inventory fact worth keeping separate from "no such row at all".
    const existsButIneligible = hit && hit.eligible === 0 && hit.raw > 0;
    return {
      ...base,
      state: existsButIneligible ? 'not_evaluable' : 'missing',
      eligible: hit?.eligible ?? 0,
    };
  });

  const summary = ((): ReadinessSummary => {
    const count = (s: ReadinessRow['state']) => rows.filter((r) => r.state === s).length;
    const available = count('available');
    const missing = count('missing');
    const notEvaluable = count('not_evaluable');
    const notEvaluated = count('not_evaluated');
    const evaluated = available + missing;
    return {
      total: rows.length,
      available,
      missing,
      not_evaluable: notEvaluable,
      not_evaluated: notEvaluated,
      gaps: rows
        .filter((r) => r.state === 'missing' || r.state === 'not_evaluable')
        .sort((a, b) => a.source_row - b.source_row),
      availability_pct: evaluated > 0 ? (available / evaluated) * 100 : null,
      evaluated_totals_available: notEvaluated === 0,
    };
  })();

  return { rows, summary, verdict };
}
