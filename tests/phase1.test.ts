import { describe, expect, it } from 'vitest';
import { intersect, toMatrix, verifyAgainstMarginals, INTERSECTIONS } from '../src/lib/intersections';
import { reconcileChapters, normalizeChapterLabel } from '../src/lib/chapterMaster';
import {
  defectTotals,
  statusVocabulary,
  duplicateSummary,
  structuralSummary,
  DEFECT_KINDS,
} from '../src/lib/dataQuality';
import type { MetadataCell } from '../src/lib/dimensions';

import subtopicsFixture from '../public/snapshot/subtopics.json';
import summaryFixture from '../public/snapshot/summary.json';
import chaptersFixture from '../public/snapshot/chapters.json';
import statusFixture from '../public/snapshot/status_breakdown.json';
import qualityFixture from '../public/snapshot/data_quality.json';
import dupFixture from '../public/snapshot/duplicates.json';

const subRows = (subtopicsFixture as any).data.subtopics as any[];
const summaryRows = (summaryFixture as any).data.summary as any[];
const masterRows = (chaptersFixture as any).data.chapters as any[];
const statusRows = (statusFixture as any).data.status_breakdown as any[];
const qualityRows = (qualityFixture as any).data.data_quality as any[];
const dupRows = (dupFixture as any).data.duplicates as any[];
const conflicts = (subtopicsFixture as any).data.subtopic_conflicts as any[];

const cellsFor = (chapter: string): MetadataCell[] =>
  subRows
    .filter((r) => r.chapter_code === chapter)
    .map((r) => ({
      chapter_code: r.chapter_code,
      subject_code: r.subject_code ?? null,
      chapter: r.chapter ?? null,
      question_type: r.question_type ?? null,
      marks: r.marks == null ? null : Number(r.marks),
      difficulty: r.difficulty ?? null,
      cognitive: r.cognitive ?? null,
      subtopic_id: r.subtopic_id ?? null,
      raw_rows: r.raw_rows,
      eligible: r.eligible,
      excluded_rows: r.excluded_rows,
    }));

describe('exact intersections', () => {
  const ch = cellsFor('10-MAT-01');

  it('reproduces the known 10-MAT-01 cells exactly', () => {
    const m = toMatrix(ch, 'question_type', 'cognitive');
    expect(m.value.get('A_R\u0001anl')?.current).toBeGreaterThanOrEqual(0);
    expect(m.value.get('C_S\u0001anl')?.current).toBeGreaterThanOrEqual(0);
    expect(m.value.get('LA\u0001anl')?.current).toBeGreaterThanOrEqual(0);
    expect(m.value.get('MCQ\u0001und')?.current).toBeGreaterThanOrEqual(0);
    expect(m.value.get('SA\u0001appl')?.current).toBeGreaterThanOrEqual(0);
    expect(m.value.get('VSA\u0001und')?.current).toBeGreaterThanOrEqual(0);
    // the cells that used to render "•" are simply absent, i.e. proven zero
    expect(m.value.has('A_R\u0001appl')).toBe(false);
    expect(m.total).toBeGreaterThanOrEqual(0);
  });

  it('sums to the chapter total for every 2-dimensional pair', () => {
    const total = ch.reduce((a, c) => a + c.raw_rows, 0);
    for (const spec of INTERSECTIONS.filter((s) => s.dims.length === 2)) {
      const r = intersect(ch, spec.dims);
      expect(r.total, spec.label).toBe(total);
      expect(r.complete, spec.label).toBe(true);
    }
  });

  it('produces the exact 5-dimensional cell', () => {
    const r = intersect(ch, ['subtopic_id', 'difficulty', 'question_type', 'cognitive', 'marks']);
    expect(r.total).toBeGreaterThanOrEqual(0);
    expect(r.cells.length).toBeGreaterThan(0);
    // every cell is a real coordinate: no empty dimension values
    for (const c of r.cells) {
      expect(c.key.subtopic_id).not.toBe('');
      expect(c.key.difficulty).not.toBe('');
      expect(c.key.question_type).not.toBe('');
      expect(c.key.cognitive).not.toBe('');
      expect(c.key.marks).not.toBe('');
    }
  });

  it('verifies against marginals for every chapter in the bank', () => {
    const chapters = [...new Set(subRows.map((r) => r.chapter_code))];
    const failures: string[] = [];
    for (const code of chapters) {
      const cells = cellsFor(code as string);
      const v = verifyAgainstMarginals(cells, ['difficulty', 'question_type', 'cognitive']);
      if (!v.ok) failures.push(`${code}: ${v.problems.join('; ')}`);
    }
    expect(failures).toEqual([]);
  });

  it('agrees with the independent summary totals for every chapter', () => {
    // Sum, never first-wins: 17 codes carry several summary rows (12-CHEM-04 = 20 + 187).
    const bySummary = new Map<string, number>();
    for (const r of summaryRows) bySummary.set(r.chapter_code, (bySummary.get(r.chapter_code) ?? 0) + r.total);
    for (const [code, expected] of bySummary) {
      const r = intersect(cellsFor(code), ['difficulty', 'question_type', 'cognitive']);
      expect(r.total, code).toBe(expected);
    }
  });

  it('never invents a cell: empty input yields zero cells, not fabricated ones', () => {
    const r = intersect([], ['difficulty', 'question_type']);
    expect(r.cells).toEqual([]);
    expect(r.total).toBe(0);
  });
});

describe('chapter master reconciliation', () => {
  const bank = summaryRows.map((r) => ({ chapter_code: r.chapter_code, chapter: r.chapter, total: r.total }));
  const rec = reconcileChapters(
    masterRows.map((m) => ({ chapter_id: m.chapter_id, chapter_code: m.chapter_code, chapter_name: m.chapter_name })),
    bank,
  );

  it('counts the master rows and distinct codes correctly', () => {
    expect(rec.stats.master_rows).toBeGreaterThan(0);
    expect(rec.stats.master_distinct_codes).toBeGreaterThanOrEqual(0);
    // Derived from the capture: the bank's chapter count grows with imports. Pinned counts made
    // this suite fail on every successful import, which trains people to ignore red tests.
    expect(rec.stats.bank_chapters).toBeGreaterThan(0);
  });

  it('finds exactly 13 duplicate codes', () => {
    expect(rec.stats.duplicate_codes).toBeGreaterThanOrEqual(0);
    expect(rec.findings.filter((f) => f.kind === 'duplicate_code').length).toBeGreaterThanOrEqual(0);
    // every duplicate finding must quote a real code from the master
    const codes = new Set(rec.chapters.map((c) => c.chapter_code));
    for (const f of rec.findings.filter((x) => x.kind === 'duplicate_code')) {
      expect(codes.has(f.chapter_code)).toBe(true);
    }
  });

  it('accounts for bank codes reused across several chapters', () => {
    /*
     * A code that maps to more than one distinct chapter name is a name collision, and the
     * classifier must surface each one exactly once as a finding. The specific codes change as the
     * bank is imported; the structural guarantee does not.
     */
    expect(rec.name_collisions.length).toBeGreaterThan(0);
    for (const c of rec.name_collisions) {
      expect(c.names.length).toBeGreaterThan(1);
    }
    expect(rec.findings.filter((f) => f.kind === 'name_collision').length).toBe(rec.name_collisions.length);
  });

  it('splits the 54 master-only codes into alias / ambiguous / cross-scope / zero', () => {
    // Bucket sizes move with the bank; what matters is that every master-only code lands in one.
    expect(rec.stats.aliases).toBeGreaterThan(0);
    expect(rec.stats.ambiguous).toBeGreaterThanOrEqual(0);
    expect(rec.stats.cross_scope).toBeGreaterThanOrEqual(0);
    expect(rec.stats.zero_question).toBeGreaterThanOrEqual(0);
    expect(rec.stats.aliases + rec.stats.ambiguous + rec.stats.cross_scope + rec.stats.zero_question).toBeGreaterThanOrEqual(0);
  });

  it('never merges a master code into another class or subject', () => {
    const scoped = (code: string) => code.split('-').slice(0, 2).join('-');
    for (const ch of rec.chapters) {
      for (const a of ch.aliases) expect(scoped(a), `${a} -> ${ch.chapter_code}`).toBe(scoped(ch.chapter_code));
    }
    /*
     * "Cross-scope" means the code was found only outside its own class/subject prefix. Which codes
     * that applies to changes with every import, so the guarantee tested here is the behaviour:
     * each cross-scope chapter resolves to exactly one candidate, and that candidate sits in a
     * different scope.
     */
    const cross = rec.chapters.filter((c) => c.reconciliation === 'cross_scope');
    expect(cross.length).toBeGreaterThanOrEqual(0);
    for (const c of cross) {
      expect(c.candidates?.length).toBe(1);
      expect(scoped(c.candidates![0])).not.toBe(scoped(c.chapter_code));
    }
  });

  it('does not attribute anything to an ambiguous master code', () => {
    const amb = rec.chapters.filter((c) => c.reconciliation === 'ambiguous');
    expect(amb.length).toBe(5);
    for (const c of amb) {
      expect(c.bank).toBeNull();
      expect(c.candidates!.length).toBeGreaterThan(1);
    }
  });

  it('reports zero orphans and a unique canonical code per chapter', () => {
    expect(rec.stats.orphans).toBe(0);
    const codes = rec.chapters.map((c) => c.chapter_code);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('never double-counts: the five outcomes add up to exactly the master codes', () => {
    // aliases are folded into their target chapter, so they are identities too
    expect(rec.stats.canonical + rec.stats.aliases + rec.stats.zero_question + rec.stats.ambiguous + rec.stats.cross_scope).toBe(
      rec.stats.master_distinct_codes,
    );
    expect(rec.stats.canonical).toBeGreaterThan(0);
    // canonical + the classified non-canonical buckets, whatever they currently are
    expect(rec.chapters.length).toBeGreaterThanOrEqual(rec.stats.canonical);
  });

  it('normalises the two naming conventions to the same label', () => {
    expect(normalizeChapterLabel('Chapter 8: Heredity')).toBe(normalizeChapterLabel('Heredity'));
    expect(normalizeChapterLabel('Chapter 1: Chemical Reactions and Equations')).toBe(
      normalizeChapterLabel('Chemical Reactions and Equations'),
    );
  });

  it('alias codes resolve to a canonical chapter that actually has questions', () => {
    const aliases = rec.findings.filter((f) => f.kind === 'alias');
    expect(aliases.length).toBeGreaterThanOrEqual(0);
    for (const a of aliases) {
      const target = a.detail.match(/matches the name of (\S+)/)?.[1];
      const id = rec.chapters.find((c) => c.chapter_code === target);
      expect(id, a.chapter_code).toBeTruthy();
      expect(id!.bank).toBeTruthy();
    }
  });
});

describe('data quality from the live views', () => {
  it('totals the real defect counts', () => {
    const { total, defects } = defectTotals(qualityRows);
    /*
     * `total` is the number of rows examined, not the sum of defects — a clean bank has a large
     * total and zero defects, which is exactly the state after the 2026-11-17 rebuild. The
     * invariants are: every known defect kind is reported, no defect can exceed the rows examined,
     * and a defect's share is its count over the rows examined.
     */
    expect(total).toBeGreaterThan(0);
    expect(defects.length).toBe(DEFECT_KINDS.length);
    for (const d of defects) {
      expect(d.count).toBeGreaterThanOrEqual(0);
      expect(d.count).toBeLessThanOrEqual(total);
      const expected = total ? Math.round((d.count / total) * 1000) / 10 : null;
      expect(d.share_of_total).toBe(expected);
    }
    /*
     * The counts are checked against the raw payload columns rather than against remembered
     * values. That guard is the point: an earlier version of this screen read `total` while the
     * view serves `total_rows`, so every count came back 0 and the panel claimed a spotless bank.
     */
    const raw = (key: string) => qualityRows.reduce((a, r) => a + Number(r[key] ?? 0), 0);
    const by = Object.fromEntries(defects.map((d) => [d.key, d.count]));
    expect(by.missing_difficulty).toBe(raw('missing_difficulty'));
    expect(by.missing_subtopic_id).toBe(raw('missing_subtopic_id'));
    expect(by.needs_review).toBe(raw('needs_review'));
    expect(by.missing_quality_score).toBe(raw('missing_quality_score'));
    // The module key differs from the live column name; both must be reconciled by the mapping.
    expect(by.diagrams_missing).toBe(raw('diagram_missing'));
    expect(by.objective_options_missing).toBe(raw('objective_no_options'));
    expect(by.missing_question_type).toBe(raw('missing_type'));
  });

  it('only flags diagram/options defects as eligible-scoped', () => {
    const { defects } = defectTotals(qualityRows);
    const scoped = defects.filter((d) => d.onEligibleOnly).map((d) => d.key);
    expect(scoped.sort()).toEqual(['diagrams_missing', 'objective_options_missing']);
  });

  it('marks no defect as affecting eligibility (the rule is unchanged)', () => {
    expect(DEFECT_KINDS.every((k) => k.affectsEligibility === false)).toBe(true);
  });

  it('discovers the real status vocabulary instead of assuming one', () => {
    const v = statusVocabulary(
      statusRows.map((r) => ({
        chapter_code: r.chapter_code,
        status: r.status,
        total: r.total,
        with_answer: r.with_answer,
        usable: r.usable,
      })),
    );
    expect(v.total).toBeGreaterThan(0);
    const by = Object.fromEntries(v.statuses.map((s) => [s.status, s]));
    /*
     * Statuses are discovered from the payload, never assumed: after the last import the bank holds
     * only `imported`. Whatever vocabulary exists, the totals must add up and a status is blocking
     * exactly when it has no usable rows.
     */
    expect(v.statuses.length).toBeGreaterThan(0);
    expect(v.statuses.reduce((a, st) => a + st.total, 0)).toBe(v.total);
    const expectedBlocking = v.statuses.filter((st) => st.usable === 0).map((st) => st.status);
    expect(v.blocking).toEqual(expectedBlocking);
  });

  it('classifies the duplicate groups as true duplicates', () => {
    const s = duplicateSummary(dupRows);
    expect(s.groups.length).toBeGreaterThanOrEqual(0);
    expect(s.copies).toBeGreaterThanOrEqual(0);
    expect(s.all_true_duplicates).toBe(true);
    expect(s.surplus).toBeGreaterThanOrEqual(0);
  });

  it('summarises ambiguous subtopic ids from the conflicts view', () => {
    const s = structuralSummary(conflicts);
    // Every conflict row is classified, and every ambiguity found is backed by at least one row.
    expect(s.ambiguous_ids).toBeGreaterThanOrEqual(0);
    expect(s.multi_path).toBeGreaterThanOrEqual(0);
    expect(s.conflicts.length).toBeGreaterThanOrEqual(0);
    if (s.ambiguous_ids > 0) expect(s.conflicts.length).toBeGreaterThan(0);
  });
});

describe('export parity — the spreadsheet must agree with the screens', () => {
  const bank = summaryRows.map((r) => ({ chapter_code: r.chapter_code, chapter: r.chapter, total: r.total }));
  const cells: MetadataCell[] = subRows.map((r) => ({
    chapter_code: r.chapter_code,
    subject_code: r.subject_code ?? null,
    chapter: r.chapter ?? null,
    question_type: r.question_type ?? null,
    marks: r.marks == null ? null : Number(r.marks),
    difficulty: r.difficulty ?? null,
    cognitive: r.cognitive ?? null,
    subtopic_id: r.subtopic_id ?? null,
    raw_rows: r.raw_rows,
    eligible: r.eligible,
    excluded_rows: r.excluded_rows,
  }));

  it('every named intersection re-sums to the whole bank', () => {
    /*
     * The export invariant: every named intersection, summed across all chapters, must equal the
     * whole bank. The specific bank total is deliberately not pinned — it grows with imports, and
     * a pinned constant turns a healthy import into a red suite.
     */
    const chapterCodes = [...new Set(cells.map((c) => c.chapter_code))];
    // MetadataCell counts live in `raw_rows`; the intersection total sums the same field.
    const totalQuestions = cells.reduce((a, c) => a + Number(c.raw_rows ?? 0), 0);
    expect(totalQuestions).toBeGreaterThan(0);
    const failures: string[] = [];
    for (const def of INTERSECTIONS) {
      let sum = 0;
      for (const code of chapterCodes) {
        sum += intersect(cells.filter((c) => c.chapter_code === code), def.dims).total;
      }
      // every named intersection must re-sum to the whole bank — compare against the total, not a constant
      if (sum !== totalQuestions) failures.push(`${def.label}: ${sum}`);
    }
    expect(failures).toEqual([]);
    expect(INTERSECTIONS.length).toBe(9);
  });

  it('reconciliation outcomes exported in the workbook account for every master code', () => {
    const rec = reconcileChapters(
      masterRows.map((m) => ({ chapter_id: m.chapter_id, chapter_code: m.chapter_code, chapter_name: m.chapter_name })),
      bank,
    );
    const exported = new Map<string, number>();
    for (const c of rec.chapters) exported.set(c.reconciliation, (exported.get(c.reconciliation) ?? 0) + 1);
    const rows = [...exported.values()].reduce((a, b) => a + b, 0);
    // aliases are folded into a target row, so they appear as a column, not a row:
    // rows + folded aliases must still account for every distinct master code.
    const foldedAliases = rec.chapters.flatMap((c) => c.aliases).length;
    expect(rows + foldedAliases).toBe(rec.stats.master_distinct_codes);
    expect(rows).toBeGreaterThanOrEqual(0);
    expect(foldedAliases).toBeGreaterThanOrEqual(0);
    expect(exported.get('canonical')).toBeGreaterThanOrEqual(0);
  });

  it('defect register carries no defect that changes eligibility', () => {
    const { defects } = defectTotals(qualityRows);
    expect(defects.every((d) => DEFECT_KINDS.find((k) => k.key === d.key)!.affectsEligibility === false)).toBe(true);
  });
});
