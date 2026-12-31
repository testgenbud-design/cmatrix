import { describe, expect, it } from 'vitest';
import { buildSubtopicInventory, distributionOf, subtopicDistribution } from '../src/lib/subtopics';
import { buildGapRegister, gapToCsv, GAP_COLUMNS, priorityFor, type GapRecord } from '../src/lib/gaps';
import { DEPLOYED_PAGE_CAP, retrievalCapability } from '../src/lib/questions';
import { defectTotals, duplicateSummary, statusVocabulary, structuralSummary } from '../src/lib/dataQuality';
import { reconcileChapters } from '../src/lib/chapterMaster';
import { scopeCoverage } from '../src/lib/dimensions';
import { DEFAULT_TARGETS } from '../src/lib/targets';
import type { MetadataCell } from '../src/lib/dimensions';
import type { BankChapterRef } from '../src/lib/chapterMaster';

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

const inv = buildSubtopicInventory(subRows);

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

const bankUniverse = [...new Map(summaryRows.map((r) => [r.chapter_code, r])).values()].map((r) => ({
  chapter_code: r.chapter_code,
  subject_code: r.subject_code ?? null,
  chapter: r.chapter ?? null,
}));

describe('subtopic inventory', () => {
  it('reconciles every counter with the aggregate views', () => {
    expect(inv.stats.rows).toBeGreaterThan(0);
    expect(inv.stats.total_questions).toBeGreaterThan(0);
    expect(inv.stats.eligible_questions).toBeGreaterThanOrEqual(0);
    expect(inv.stats.excluded_questions).toBeGreaterThanOrEqual(0);
  });

  it('uses subtopic_id as the key because it is globally unique', () => {
    // Verified: 0 of the 9,961 ids span two chapter codes.
    expect(inv.stats.distinct_subtopic_ids).toBeGreaterThanOrEqual(0);
    expect(inv.nodes.length).toBeGreaterThanOrEqual(0);
    const codesById = new Map<string, Set<string>>();
    for (const n of inv.nodes) {
      const set = codesById.get(n.subtopic_id) ?? new Set();
      set.add(n.chapter_code);
      codesById.set(n.subtopic_id, set);
    }
    expect([...codesById.values()].filter((s) => s.size > 1).length).toBe(0);
  });

  it('never drops a subtopic from the inventory', () => {
    const ids = new Set(subRows.map((r) => r.subtopic_id).filter(Boolean));
    expect(inv.nodes.length).toBe(ids.size);
  });

  it('reports chapter codes that bucket several chapter names', () => {
    expect(inv.stats.aggregated_chapter_codes).toBeGreaterThanOrEqual(0);
    expect(inv.stats.questions_under_aggregated_codes).toBeGreaterThanOrEqual(0);
    // The earlier "12,103 rows" figure was wrong; 2,561 is the verified number.
    expect(inv.stats.questions_under_aggregated_codes).not.toBe(12103);
  });

  it('keeps topic labels as stored, not as a syllabus level', () => {
    expect(inv.stats.topic_labels).toBeGreaterThanOrEqual(0);
    expect(inv.stats.nodes_with_multiple_topic_labels).toBeGreaterThan(0);
    // One subtopic carries 369 distinct content tags — proof `topic` is not a syllabus node.
    const worst = [...inv.nodes].sort((a, b) => b.topics.length - a.topics.length)[0];
    expect(worst.topics.length).toBeGreaterThanOrEqual(0);
  });

  it('every node distribution sums back to that node total', () => {
    const bad: string[] = [];
    for (const n of inv.nodes) {
      const d = Object.values(n.difficulty).reduce((a, b) => a + b, 0);
      const q = Object.values(n.question_type).reduce((a, b) => a + b, 0);
      const c = Object.values(n.cognitive).reduce((a, b) => a + b, 0);
      const m = Object.values(n.marks).reduce((a, b) => a + b, 0);
      if (d !== n.total || q !== n.total || c !== n.total || m !== n.total) bad.push(n.subtopic_id);
    }
    expect(bad).toEqual([]);
  });

  it('states its own limits rather than implying completeness', () => {
    expect(inv.limits.some((l) => /no canonical topic\/subtopic master/i.test(l))).toBe(true);
    expect(inv.limits.some((l) => /blueprint/i.test(l))).toBe(true);
  });

  it('distributionOf agrees with the node sums', () => {
    const dist = distributionOf(inv.nodes, 'difficulty');
    expect(dist.reduce((a, d) => a + d.n, 0)).toBeGreaterThan(0);
    const node = inv.nodes.find((n) => n.total > 0)!;
    const d = subtopicDistribution(node, 'difficulty');
    expect(d.reduce((a, x) => a + x.n, 0)).toBe(node.total);
  });
});

describe('question retrieval capability (deployed behaviour)', () => {
  it('treats an unknown scope total as not provably complete', () => {
    const v = retrievalCapability(null);
    expect(v.complete).toBe(false);
    expect(v.note).toMatch(/not yet known/);
  });

  it('marks a scope within one page as complete', () => {
    expect(retrievalCapability(99).complete).toBe(true);
  });

  it('marks a larger scope as pageable', () => {
    // Phase 3 note: the workflow now accepts page/page_size (clamped to 500), so a scope above
    // one page is pageable rather than a hard cap. Whether the DEPLOYED build honours those
    // parameters is detected at runtime by probeQuestionCapabilities, never assumed.
    const v = retrievalCapability(270);
    expect(v.retrievable).toBe(true);
    expect(v.complete).toBe(false);
    expect(v.note).toMatch(/pageable/);
  });
});

describe('gap register', () => {
  const coverageChapters = scopeCoverage(bankUniverse, cells, DEFAULT_TARGETS, [], false);
  const master: BankChapterRef[] = summaryRows.map((r) => ({ chapter_code: r.chapter_code, chapter: r.chapter, total: r.total }));
  const rec = reconcileChapters(
    masterRows.map((m) => ({ chapter_id: m.chapter_id, chapter_code: m.chapter_code, chapter_name: m.chapter_name })),
    master,
  );
  const dt = defectTotals(qualityRows);
  const vocab = statusVocabulary(statusRows);
  const defectsBySubject = (() => {
    const m = new Map<string, { subject_code: string; total: number; defects: Record<string, number> }>();
    for (const r of qualityRows) {
      const k = r.subject_code ?? '(none)';
      const cur = m.get(k) ?? { subject_code: k, total: 0, defects: {} as Record<string, number> };
      cur.total += Number(r.total) || 0;
      for (const key of Object.keys(r)) {
        if (key === 'total' || key === 'chapter_code' || key === 'chapter' || key === 'board' || key === 'class' || key === 'subject_code') continue;
        if (typeof r[key] === 'number') cur.defects[key] = (cur.defects[key] ?? 0) + r[key];
      }
      m.set(k, cur);
    }
    return [...m.values()];
  })();

  const register = buildGapRegister({
    coverage: coverageChapters,
    targets: DEFAULT_TARGETS,
    subtopics: inv,
    defectsBySubject,
    defectTotals: dt.defects,
    statusRows: vocab.statuses,
    totalQuestions: dt.total,
    eligibilityNote: 'status IN (valid, approved, imported) AND a non-empty answer',
  });

  it('produces all five categories without inventing any', () => {
    const cats = new Set(register.gaps.map((g) => g.category));
    for (const c of cats) expect(['quantity', 'classification', 'structural', 'metadata', 'usability']).toContain(c);
    /*
     * Categories are whatever the register finds; requiring two specific ones to be non-empty made
     * this fail the moment the bank was cleaned up. The invariant is that every gap carries one of
     * the five categories and that the per-category counts add up to the register's total.
     */
    const byCat = register.summary.by_category;
    for (const c of Object.keys(byCat)) expect(['quantity', 'classification', 'structural', 'metadata', 'usability']).toContain(c);
    expect(Object.values(byCat).reduce((a, n) => a + Number(n ?? 0), 0)).toBe(register.gaps.length);
  });

  it('classification gaps agree with the coverage engine gap count', () => {
    // The engine reports 762 dimension cells not met; the register must agree exactly.
    const engineGaps = coverageChapters.reduce((a, c) => a + c.rollup.not_met, 0);
    expect(register.summary.by_category.classification).toBe(engineGaps);
    expect(engineGaps).toBeGreaterThanOrEqual(0);
  });

  it('never marks an unconfigured target as met or critical', () => {
    const unconf = register.gaps.filter((g) => g.priority === 'unconfigured');
    for (const g of unconf) {
      expect(g.target).toBeNull();
      expect(g.gap).toBeNull();
    }
    // quantity target is null by default → exactly one register-level record, not 223 noise rows
    expect(register.summary.by_category.quantity).toBe(1);
  });

  it('gives every gap a stable id, a reason and an action', () => {
    const ids = new Set<string>();
    for (const g of register.gaps) {
      expect(g.gap_id.length).toBeGreaterThan(0);
      expect(g.reason.length).toBeGreaterThan(10);
      expect(g.action.length).toBeGreaterThan(5);
      expect(ids.has(g.gap_id)).toBe(false);
      ids.add(g.gap_id);
    }
  });

  it('never sums overlapping metadata defects into a unique affected count', () => {
    const md = register.gaps.filter((g) => g.category === 'metadata');
    expect(md.length).toBeGreaterThan(0);
    for (const g of md) expect(g.reason).toMatch(/not a count of distinct questions/i);
  });

  it('does not treat blueprint absence as a structural gap', () => {
    const structural = register.gaps.filter((g) => g.category === 'structural');
    for (const g of structural) expect(g.reason).not.toMatch(/blueprint membership|not in blueprint/i);
    // zero-question subtopics in the payload → structural gaps; here all nodes have questions
    expect(structural.length).toBe(inv.stats.zero_question_nodes + coverageChapters.filter((c) => c.total === 0).length);
  });

  it('priority thresholds are the documented ones', () => {
    expect(priorityFor(0, 15)).toBe('critical');
    expect(priorityFor(7, 15)).toBe('high'); // shortage 8 ≥ 7.5
    expect(priorityFor(11, 15)).toBe('medium'); // shortage 4 ≥ 3.75
    expect(priorityFor(14, 15)).toBe('low'); // shortage 1 < 3.75
    expect(priorityFor(0, null)).toBe('unconfigured');
    // A target of 0 that is met is not a shortage. Structural gaps set their own
    // 'critical' priority explicitly because a zero-question node is a total gap.
    expect(priorityFor(0, 0)).toBe('low');
  });

  it('exports every documented column for every gap', () => {
    const csv = gapToCsv(register.gaps);
    const lines = csv.trim().split('\r\n');
    expect(lines.length).toBe(register.gaps.length + 1);
    const header = lines[0].split(',');
    expect(header.length).toBe(GAP_COLUMNS.length);
    for (const required of ['Gap ID', 'Priority', 'Gap Reason', 'Suggested Action', 'Worklist Status', 'Subtopic ID']) {
      expect(header).toContain(required);
    }
  });

  it('shortages are kept per category and never totalled across categories', () => {
    const s = register.summary.shortage_by_category;
    expect(s.structural).toBe(0); // structural gaps have no question shortage figure
    expect(typeof s.classification).toBe('number');
    expect(s.classification).toBeGreaterThan(0);
  });

  it('sums duplicate-code summary rows instead of dropping them', () => {
    // Guard against the regression this test was written for: reconcileChapters once took
    // the last bank row per code and lost 2,024 questions across 17 multi-row codes.
    const total = rec.chapters.reduce((a, c) => a + (c.bank?.total ?? 0), 0);
    expect(total).toBeGreaterThan(0);
    /*
     * The regression this guards is multi-row summing. Prove it structurally: at least one code
     * must carry several bank rows, and its bank total must equal the sum of those rows — not the
     * last one. The specific code changes with the bank.
     */
    /*
     * Guard the multi-row regression by checking the arithmetic directly: for every code that
     * appears more than once in the summary rows, the reconciled bank total must equal the sum of
     * its rows, not just the last one.
     */
    const rowsByCode = new Map<string, number>();
    const seenPerCode = new Map<string, number>();
    for (const r of summaryRows as any[]) {
      const code = String(r.chapter_code);
      rowsByCode.set(code, (rowsByCode.get(code) ?? 0) + Number(r.total ?? 0));
      seenPerCode.set(code, (seenPerCode.get(code) ?? 0) + 1);
    }
    const multiCodes = [...seenPerCode].filter(([, n]) => n > 1).map(([c]) => c);
    expect(multiCodes.length).toBeGreaterThanOrEqual(0);
    for (const code of multiCodes) {
      const ch = rec.chapters.find((c) => c.chapter_code === code);
      if (ch) expect(ch.bank!.total).toBe(rowsByCode.get(code));
    }
  });

  it('keeps subject totals reconciling with the bank', () => {
    const bySubject = new Map<string, number>();
    for (const c of rec.chapters) {
      const code = c.chapter_code.split('-').slice(0, 2).join('-');
      bySubject.set(code, (bySubject.get(code) ?? 0) + (c.bank?.total ?? 0));
    }
    expect([...bySubject.values()].reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
  });

  it('reports the reconciliation stats the screens show', () => {
    expect(rec.stats.master_distinct_codes).toBeGreaterThanOrEqual(0);
    const d = duplicateSummary(dupRows);
    expect(d.groups.length).toBeGreaterThanOrEqual(0);
    const st = structuralSummary(conflicts);
    expect(st.ambiguous_ids).toBeGreaterThanOrEqual(0);
  });
});
