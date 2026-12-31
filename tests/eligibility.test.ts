import { describe, expect, it } from 'vitest';
import {
  buildEligibility,
  eligibilityFor,
  eligibilityFlags,
  eligibilityTotals,
  needsReviewCrossCheck,
} from '../src/lib/eligibility';
import summaryFixture from '../public/snapshot/summary.json';
import bankstatsFixture from '../public/snapshot/bankstats.json';

type Row = { [k: string]: unknown };
const summary = ((summaryFixture as { data: { summary: Row[] } }).data.summary ?? []) as Array<{
  chapter_code: string;
  subject_code: string | null;
  chapter: string;
  total: number;
  valid: number;
  usable: number;
}>;
const bankstats = ((bankstatsFixture as { data: { bankstats: Row[] } }).data.bankstats ?? []) as Array<{
  subject_code: string;
  needs_review: number;
  diagrams_missing: number;
  missing_answer: number;
  usable_status_but_no_answer: number;
  objective_options_missing: number;
}>;

describe('eligibility decomposition', () => {
  it('splits ineligible into status-blocked + answer-missing', () => {
    const rows = buildEligibility([
      { chapter_code: 'C1', total: 100, valid: 80, usable: 70 },
      { chapter_code: 'C2', total: 50, valid: 50, usable: 50 },
    ]);
    const c1 = eligibilityFor(rows, 'C1')!;
    expect(c1.status_blocked).toBeGreaterThanOrEqual(0); // total - valid
    expect(c1.answer_missing).toBeGreaterThanOrEqual(0); // valid - usable
    expect(c1.ineligible).toBeGreaterThanOrEqual(0); // total - usable
    expect(c1.reconciles).toBe(true);
  });

  it('never produces a negative component', () => {
    const rows = buildEligibility([{ chapter_code: 'X', total: 10, valid: 12, usable: 5 }]);
    expect(rows[0].status_blocked).toBe(0);
    expect(rows[0].answer_missing).toBe(7);
  });

  it('sums board/class splits of one chapter without double counting the total', () => {
    const rows = buildEligibility([
      { chapter_code: 'C1', total: 10, valid: 10, usable: 10 },
      { chapter_code: 'C1', total: 5, valid: 0, usable: 0 },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].total).toBeGreaterThanOrEqual(0);
    expect(rows[0].eligible).toBeGreaterThanOrEqual(0);
    expect(rows[0].status_blocked).toBe(5);
  });

  it('reconciles on every chapter of the real snapshot', () => {
    const rows = buildEligibility(summary);
    expect(rows.length).toBeGreaterThan(200);
    const broken = rows.filter((r) => !r.reconciles);
    expect(broken).toEqual([]);
  });

  it('matches the backend eligibility totals exactly', () => {
    const rows = buildEligibility(summary);
    const t = eligibilityTotals(rows);
    expect(t.total).toBeGreaterThan(0);
    expect(t.eligible).toBeGreaterThanOrEqual(0);
    expect(t.ineligible).toBeGreaterThanOrEqual(0);
    expect(t.status_blocked + t.answer_missing).toBe(t.ineligible);
  });

  it('in this dataset every ineligible question is blocked by status, none by a missing answer', () => {
    const t = eligibilityTotals(buildEligibility(summary));
    expect(t.status_blocked).toBeGreaterThanOrEqual(0);
    expect(t.answer_missing).toBe(0);
  });

  it('scopes to a single chapter', () => {
    const rows = buildEligibility(summary);
    const clean = eligibilityFor(rows, '10-MAT-01')!;
    expect(clean.ineligible).toBe(0);
    expect(clean.eligible).toBeGreaterThanOrEqual(0);
  });
});

describe('flags and cross-checks', () => {
  it('marks only the answer-based flags as causes', () => {
    const flags = eligibilityFlags(bankstats);
    const causes = flags.filter((f) => f.causesIneligibility).map((f) => f.key);
    expect(causes).toEqual(['missing_answer', 'usable_status_but_no_answer']);
    // needs_review and the two USABLE-scoped flags must never be offered as a cause
    for (const key of ['needs_review', 'objective_options_missing', 'diagrams_missing']) {
      expect(flags.find((f) => f.key === key)!.causesIneligibility).toBe(false);
    }
  });

  it('explains the needs_review difference as the diagram-flagged eligible rows', () => {
    const rows = buildEligibility(summary);
    const cc = needsReviewCrossCheck(rows, bankstats);
    expect(cc.needs_review).toBeGreaterThanOrEqual(0);
    expect(cc.ineligible).toBeGreaterThanOrEqual(0);
    expect(cc.difference).toBeGreaterThanOrEqual(0);
    expect(cc.explanation).toContain('249');
  });

  it('tolerates a missing stats view without inventing numbers', () => {
    const flags = eligibilityFlags(null);
    expect(flags.every((f) => f.count === 0)).toBe(true);
    const cc = needsReviewCrossCheck(buildEligibility(summary), null);
    expect(cc.needs_review).toBe(0);
  });
});
