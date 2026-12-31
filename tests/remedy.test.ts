import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { sequenceGaps, typeBatches, classifyRemedy, isOutOfSpec } from '../src/lib/sufficiency';
import { buildSufficiencyReport } from '../src/lib/sufficiency';
import { DEFAULT_POLICY } from '../src/lib/policy';

const aggregate = JSON.parse(readFileSync('public/snapshot/cellAggregate.json', 'utf8'));
const evidence = JSON.parse(readFileSync('public/snapshot/blueprintEvidence.json', 'utf8'));
const report = buildSufficiencyReport({ aggregate, evidence, policy: DEFAULT_POLICY });

const allGaps = report.subjects.flatMap((s) =>
  s.chapters.flatMap((c) => c.gaps.filter((g) => (g.remaining_deficit ?? 0) > 0)),
);

describe('out-of-spec formats are visible, never targeted', () => {
  it('every out-of-spec pair is absent from the floor table', () => {
    const floor = new Set(
      DEFAULT_POLICY.minimum_inventory.map((r: any) => `${r.question_type}|${r.marks}`),
    );
    for (const p of DEFAULT_POLICY.out_of_spec.out_of_spec_pairs) {
      expect(floor.has(`${p.question_type}|${p.marks}`)).toBe(false);
    }
  });

  it('out-of-spec pairs are never counted as deficit', () => {
    const outOfSpec = new Set(
      DEFAULT_POLICY.out_of_spec.out_of_spec_pairs.map((p) => `${p.question_type}|${p.marks}`),
    );
    const offending = allGaps.filter((g) => outOfSpec.has(`${g.question_type}|${g.marks}`));
    expect(offending).toEqual([]);
  });

  it('unassessed totals are reported at subject level', () => {
    const total = report.subjects.reduce((a, s) => a + s.totals.unassessed_cells, 0);
    expect(total).toBeGreaterThan(0);
    const questions = report.subjects.reduce((a, s) => a + s.totals.unassessed_questions, 0);
    expect(questions).toBeGreaterThan(0);
  });

  it('isOutOfSpec agrees with the policy list', () => {
    const p = DEFAULT_POLICY.out_of_spec.out_of_spec_pairs[0];
    const fake = { question_type: p.question_type, marks: p.marks } as any;
    expect(isOutOfSpec(fake, DEFAULT_POLICY)).toBe(true);
    const inFloor = { question_type: 'MCQ', marks: 1 } as any;
    expect(isOutOfSpec(inFloor, DEFAULT_POLICY)).toBe(false);
  });

  it('the policy version reflects the new structure', () => {
    expect(DEFAULT_POLICY.version).toBe(4);
    expect(DEFAULT_POLICY.out_of_spec.state).toBe('report_only');
  });
});

describe('type-first generation sequencing', () => {
  it('sequencing preserves every gap exactly once', () => {
    const seq = sequenceGaps(allGaps);
    expect(seq.length).toBe(allGaps.length);
    expect(new Set(seq.map((g) => g.gap_id)).size).toBe(new Set(allGaps.map((g) => g.gap_id)).size);
    const sum = seq.reduce((a, g) => a + (g.remaining_deficit ?? 0), 0);
    const orig = allGaps.reduce((a, g) => a + (g.remaining_deficit ?? 0), 0);
    expect(sum).toBe(orig);
  });

  it('sequenced gaps are grouped: each type appears as one contiguous run', () => {
    const seq = sequenceGaps(allGaps);
    const seen = new Set<string>();
    let prev: string | null = null;
    for (const g of seq) {
      if (g.question_type !== prev) {
        expect(seen.has(g.question_type)).toBe(false);
        seen.add(g.question_type);
        prev = g.question_type;
      }
    }
  });

  it('the largest batch comes first', () => {
    const batches = typeBatches(allGaps);
    expect(batches.length).toBeGreaterThan(1);
    for (let i = 1; i < batches.length; i++) {
      expect(batches[i - 1].questions).toBeGreaterThanOrEqual(batches[i].questions);
    }
  });

  it('batch shares sum to about 100%', () => {
    const batches = typeBatches(allGaps);
    const share = batches.reduce((a, b) => a + b.share_pct, 0);
    expect(share).toBeGreaterThan(99);
    expect(share).toBeLessThan(101);
  });

  it('batch totals equal the whole deficit', () => {
    const batches = typeBatches(allGaps);
    const total = batches.reduce((a, b) => a + b.questions, 0);
    const deficit = report.subjects.reduce((a, s) => a + s.totals.remaining_deficit, 0);
    expect(total).toBe(deficit);
  });
});

describe('remedy classification', () => {
  it('a subject meeting the floor needs no remedy', () => {
    const meeting = report.subjects.filter((s) => s.totals.remaining_deficit === 0);
    expect(meeting.length).toBeGreaterThan(0);
    for (const s of meeting) expect(classifyRemedy(s).remedy).toBe('none');
  });

  it('a subject with a surplus is a rebalance, not authoring', () => {
    for (const s of report.subjects) {
      const r = classifyRemedy(s);
      if (r.remedy !== 'rebalance_format_mix') continue;
      expect(s.totals.approved).toBeGreaterThanOrEqual(s.totals.required);
      expect(r.surplus).toBeGreaterThanOrEqual(0);
    }
  });

  it('a subject with a shortfall in the bank itself is flagged for authoring', () => {
    for (const s of report.subjects) {
      const r = classifyRemedy(s);
      if (r.remedy !== 'author_new_questions') continue;
      expect(s.totals.approved).toBeLessThan(s.totals.required);
      expect(r.surplus).toBeLessThan(0);
    }
  });

  it('every reason string names the numbers that produced it', () => {
    for (const s of report.subjects) {
      const r = classifyRemedy(s);
      if (r.remedy === 'none') continue;
      expect(r.reason).toMatch(/\d/);
    }
  });

  it('the dominant type, when reported, is a canonical question type', () => {
    const canonical = new Set(['MCQ', 'A_R', 'VSA', 'SA', 'LA', 'C_S']);
    for (const s of report.subjects) {
      const r = classifyRemedy(s);
      if (r.dominant_type) expect(canonical.has(r.dominant_type)).toBe(true);
      expect(r.dominant_share_pct).toBeGreaterThanOrEqual(0);
      expect(r.dominant_share_pct).toBeLessThanOrEqual(100);
    }
  });
});
