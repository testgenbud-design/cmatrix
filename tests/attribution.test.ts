import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { attributeGaps, formatAttribution, formatUndecided } from '../src/lib/sufficiency';
import { buildSufficiencyReport } from '../src/lib/sufficiency';
import { DEFAULT_POLICY } from '../src/lib/policy';

const aggregate = JSON.parse(readFileSync('public/snapshot/cellAggregate.json', 'utf8'));
const evidence = JSON.parse(readFileSync('public/snapshot/blueprintEvidence.json', 'utf8'));
const report = buildSufficiencyReport({ aggregate, evidence, policy: DEFAULT_POLICY });

const allChapters = report.subjects.flatMap((s) => s.chapters);

describe('gap attribution — every deficit names its question type', () => {
  it('no chapter carries a deficit it cannot attribute to a type', () => {
    const ambiguous = allChapters
      .filter((c) => c.remaining_deficit > 0)
      .filter((c) => attributeGaps(c).ambiguous)
      .map((c) => c.chapter_code);
    expect(ambiguous).toEqual([]);
  });

  it('attribution sums back to the chapter deficit for every chapter', () => {
    const mismatched = allChapters
      .filter((c) => c.remaining_deficit > 0)
      .map((c) => ({ code: c.chapter_code, ch: c, a: attributeGaps(c) }))
      .filter(({ ch, a }) => a.attributed !== ch.remaining_deficit)
      .map(({ code, ch, a }) => `${code}: chapter=${ch.remaining_deficit} attributed=${a.attributed}`);
    expect(mismatched).toEqual([]);
  });

  it('every attribution line names a canonical type and a real mark value', () => {
    const canonical = new Set(['MCQ', 'A_R', 'VSA', 'SA', 'LA', 'C_S']);
    const marks = new Set([1, 2, 3, 4, 5]);
    const bad: string[] = [];
    for (const ch of allChapters) {
      for (const line of attributeGaps(ch).lines) {
        if (!canonical.has(line.question_type)) bad.push(`${ch.chapter_code}: type ${line.question_type}`);
        if (!marks.has(line.marks)) bad.push(`${ch.chapter_code}: marks ${line.marks}`);
        expect(line.difficulties.length).toBeGreaterThan(0);
      }
    }
    expect(bad).toEqual([]);
  });

  it('lines are ordered largest deficit first', () => {
    for (const ch of allChapters) {
      const d = attributeGaps(ch).lines.map((l) => l.deficit);
      expect(d).toEqual([...d].sort((a, b) => b - a));
    }
  });

  it('a chapter with no deficit renders an em dash, never a bogus type', () => {
    const champ = allChapters.find((c) => c.remaining_deficit === 0);
    if (!champ) return;
    expect(formatAttribution(attributeGaps(champ))).toBe('—');
  });

  it('the formatted summary always leads with a type code', () => {
    const short = allChapters.filter((c) => c.remaining_deficit > 0).slice(0, 40);
    expect(short.length).toBeGreaterThan(0);
    for (const ch of short) {
      expect(formatAttribution(attributeGaps(ch))).toMatch(/^(MCQ|A_R|VSA|SA|LA|C_S) /);
    }
  });

  it('undecided formats are reported, never folded into the deficit', () => {
    for (const ch of allChapters) {
      const a = attributeGaps(ch);
      const undecidedDeficit = a.undecided.reduce((x, u) => x + u.cells, 0);
      if (undecidedDeficit === 0) continue;
      // undecided cells must not inflate the attributed total beyond real gap cells
      expect(a.attributed).toBeLessThanOrEqual(ch.remaining_deficit);
      expect(formatUndecided(a)).not.toBe('');
    }
  });
});

describe('approval state — staged is never counted as approved', () => {
  it('staged rows remain separate from approved rows, whatever the live bank contains', () => {
    // The capture may contain newly generated rows. Assert the accounting
    // invariant, not a stale assumption that the live bank has zero staged rows.
    const staged = aggregate.cells.reduce((a: number, c: any) => a + (c.staged ?? 0), 0);
    const approved = aggregate.cells.reduce((a: number, c: any) => a + (c.approved ?? 0), 0);
    const fromReportApproved = report.subjects.reduce((a, s) => a + (s.totals.approved ?? 0), 0);
    const fromReportStaged = report.subjects.reduce((a, s) => a + (s.totals.staged ?? 0), 0);
    expect(fromReportApproved).toBe(approved);
    expect(fromReportStaged).toBe(staged);
  });

  it('report staged totals agree with the aggregate', () => {
    const fromAggregate = aggregate.cells.reduce((a: number, c: any) => a + (c.staged ?? 0), 0);
    const fromReport = report.subjects.reduce((a, s) => a + (s.totals.staged ?? 0), 0);
    expect(fromReport).toBe(fromAggregate);
  });

  it('approved totals use the aggregate approved class, not generated rows', () => {
    const approvedClass = aggregate.cells.reduce((a: number, c: any) => a + (c.approved ?? 0), 0);
    const approved = report.subjects.reduce((a, s) => a + (s.totals.approved ?? 0), 0);
    expect(approved).toBe(approvedClass);
  });
});
