/**
 * Acceptance tests for the coverage upgrade (brief Part 9).
 *
 * Each of the ten scenarios the brief names is constructed as a synthetic chapter whose bank cells
 * and blueprint evidence are stated explicitly, so the expected answer can be computed by hand and
 * asserted exactly. After the ten scenarios the suite checks the invariants against the REAL bank.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  allocateByWeights,
  buildSufficiencyReport,
  evaluateChapter,
  pairRequired,
  type BankCell,
  type BlueprintChapter,
  type CellAggregateFile,
  type BlueprintEvidenceFile,
  type GapCell,
} from '../src/lib/sufficiency';
import { DEFAULT_POLICY, applyOverride, inventoryRequirement, resolveFloor, resolveCognitiveDistribution, type CoveragePolicy } from '../src/lib/policy';
import { classifyApplicability, combineState } from '../src/lib/applicability';
import {
  IMPORTER_COLUMNS,
  buildChapterPrompts,
  subjectConfigFromEvidence,
  DEFAULT_PROMPT_CONFIG,
} from '../src/lib/prompts';

/* ------------------------------------------------------------------ helpers */

function cell(p: Partial<BankCell> & { approved?: number; staged?: number }): BankCell {
  const approved = p.approved ?? 0;
  const staged = p.staged ?? 0;
  return {
    class: p.class ?? '11',
    subject_code: p.subject_code ?? '11-TST',
    chapter_code: p.chapter_code ?? '11-TST-01',
    chapter: p.chapter ?? 'Test Chapter',
    topic: p.topic ?? 'T',
    subtopic_id: p.subtopic_id ?? '11-TST-01-01',
    subtopic: p.subtopic ?? 'S',
    question_type: p.question_type ?? 'MCQ',
    marks: p.marks ?? '1.00',
    cognitive: p.cognitive ?? 'und',
    difficulty: p.difficulty ?? 'easy',
    total: approved + staged + (p.rejected ?? 0) + (p.other ?? 0),
    approved,
    staged,
    rejected: p.rejected ?? 0,
    other: p.other ?? 0,
    with_answer: approved + staged,
    eligible: approved,
    statuses: {},
  };
}

function aggregate(cells: BankCell[]): CellAggregateFile {
  return {
    generated_at: '2026-11-14T00:00:00Z',
    source: 'test',
    integrity: {
      rows_read: cells.reduce((a, c) => a + c.total, 0),
      endpoint_reported: cells.reduce((a, c) => a + c.total, 0),
      cell_total: cells.reduce((a, c) => a + c.total, 0),
      approved: cells.reduce((a, c) => a + c.approved, 0),
      staged: cells.reduce((a, c) => a + c.staged, 0),
      rejected: cells.reduce((a, c) => a + c.rejected, 0),
      other: cells.reduce((a, c) => a + c.other, 0),
    },
    cells,
  };
}

/** Seed all nine cells (3 cognitive × 3 difficulty) of one pair at `n` approved. */
function filled(n: number, over: Partial<BankCell> = {}): BankCell[] {
  return (['und', 'appl', 'anl'] as const).flatMap((cog) =>
    (['easy', 'medium', 'hard'] as const).map((d) => cell({ ...over, cognitive: cog, difficulty: d, approved: n })),
  );
}

function blueprint(chapter_code: string, pairs: Array<[string, number, Partial<{ und: number; appl: number; anl: number }>]>): BlueprintEvidenceFile {
  const p: Record<string, unknown> = {};
  for (const [type, marks, cog] of pairs) {
    p[`${type}|${marks}`] = {
      question_type: type,
      marks,
      quota: 10,
      slot_rows: 1,
      cognitive_quota: { und: cog.und ?? 0, appl: cog.appl ?? 0, anl: cog.anl ?? 0 },
      cognitive_share: { und: null, appl: null, anl: null },
      cognitive_present: Object.entries(cog)
        .filter(([, v]) => (v ?? 0) > 0)
        .map(([k]) => k),
      subtopic_count: 1,
      production_status: {},
    };
  }
  return {
    generated_at: '2026-11-14T00:00:00Z',
    blueprint_count: 1,
    chapters_with_evidence: 1,
    bank_chapters: 1,
    bank_chapters_with_evidence: 1,
    chapters: {
      [chapter_code]: {
        chapter_code,
        chapter_name: 'Test Chapter',
        blueprint_id: 'BP-TEST',
        blueprint_schema: 'test',
        subject_id: 1,
        paper_marks: 80,
        pairs: p as BlueprintChapter['pairs'],
      },
    },
  };
}

function run(cells: BankCell[], ev: BlueprintEvidenceFile, policy: CoveragePolicy = DEFAULT_POLICY) {
  /*
   * Chapters are discovered from the bank aggregate, so a scenario with no questions at all still
   * needs the chapter to exist. A zero-question cell is the honest way to represent "this chapter
   * exists and holds nothing" — it contributes 0 to every count.
   */
  const seed =
    cells.length > 0
      ? cells
      : [cell({ chapter_code: Object.keys(ev.chapters)[0] ?? '11-TST-01', approved: 0, staged: 0 })];
  return buildSufficiencyReport({ aggregate: aggregate(seed), evidence: ev, policy });
}


/* ------------------------------------------------------------------ Part 9 scenarios */

describe('Part 9 acceptance scenarios', () => {
  /*
   * 1. A chapter with complete coverage.
   *    Every applicable cell at or above its target => zero deficit, chapter counted as meeting.
   */
  it('1. complete chapter reports zero deficit and counts as meeting the floor', () => {
    /*
     * One pair (MCQ, 1 mark). The minimum inventory table gives CEILING(20/1)=20 per paper and a
     * 50% reserve, so each difficulty tier needs 10 and the chapter owes 30 — counted ONCE per
     * type × difficulty, not multiplied by the three cognitive levels. 30 approved, all tier
     * requirements met.
     */
    const rep = run(filled(10), blueprint('11-TST-01', [['MCQ', 1, { und: 1, appl: 1, anl: 1 }]]));
    const ch = rep.subjects[0].chapters[0];
    expect(ch.required).toBe(30);
    expect(ch.gaps).toHaveLength(3); // one per difficulty — no cognitive dimension
    expect(ch.gaps.every((g) => g.required === 10)).toBe(true);
    expect(ch.remaining_deficit).toBe(0);
    expect(ch.meets_minimum).toBe(true);
    expect(ch.combined_gaps).toBe(0);
    expect(ch.coverage_pct).toBe(100);
  });

  /*
   * 2. A chapter with zero approved questions.
   *    Every applicable cell is a deficit equal to its full target; nothing is satisfied.
   */
  it('2. zero-approved chapter reports a deficit equal to the full requirement', () => {
    const rep = run([], blueprint('11-TST-01', [['MCQ', 1, { und: 1, appl: 1, anl: 1 }]]));
    const ch = rep.subjects[0].chapters[0];
    expect(ch.approved).toBe(0);
    expect(ch.remaining_deficit).toBe(ch.required);
    expect(ch.required).toBeGreaterThan(0);
    for (const g of ch.gaps) expect(g.approved).toBe(0);
    expect(ch.gaps.every((g) => g.priority === 'P1')).toBe(true);
  });

  /*
   * 3. A chapter with only staged questions.
   *    Approved deficit stays at the full requirement, pipeline deficit drops — and the two are
   *    never conflated.
   */
  it('3. staged-only chapter keeps the approved deficit but reduces the pipeline deficit', () => {
    /*
     * Each difficulty tier needs 10. Each holds 3 staged and nothing approved — 9 staged in total
     * across the 3 tiers.
     */
    const rep = run((['und', 'appl', 'anl'] as const).flatMap((cog) => (['easy', 'medium', 'hard'] as const).map((d) => cell({ cognitive: cog, difficulty: d, staged: 1 }))), blueprint('11-TST-01', [['MCQ', 1, { und: 1, appl: 1, anl: 1 }]]));
    const ch = rep.subjects[0].chapters[0];
    expect(ch.approved).toBe(0);
    expect(ch.staged).toBe(9);
    expect(ch.required).toBe(30);
    expect(ch.remaining_deficit).toBe(30); // staged work never reduces the approved deficit
    expect(ch.pipeline_deficit).toBe(21); // 30 - 0 approved - 9 staged
    expect(ch.pipeline_deficit).toBeLessThan(ch.remaining_deficit);
    expect(ch.meets_minimum).toBe(false);
  });

  /*
   * 4. A chapter missing one question type.
   *    The missing type carries a deficit; the present type does not.
   */
  it('4. a missing question type produces a deficit only for that type', () => {
    // Blueprint carries MCQ|1 and SA|3; the bank only holds MCQ.
    const cells: BankCell[] = [];
    for (const cog of ['und', 'appl', 'anl'] as const) {
      for (const d of ['easy', 'medium', 'hard'] as const) {
        cells.push(cell({ question_type: 'MCQ', marks: '1.00', cognitive: cog, difficulty: d, approved: 5 }));
      }
    }
    const rep = run(
      cells,
      blueprint('11-TST-01', [
        ['MCQ', 1, { und: 1, appl: 1, anl: 1 }],
        ['SA', 3, { und: 1, appl: 1, anl: 1 }],
      ]),
    );
    const ch = rep.subjects[0].chapters[0];
    const sa = ch.pairs.find((p) => p.question_type === 'SA');
    const mcq = ch.pairs.find((p) => p.question_type === 'MCQ');
    expect(sa!.remaining_deficit).toBe(sa!.required);
    expect(sa!.approved).toBe(0);
    expect(mcq!.remaining_deficit).toBe(0);
    expect(ch.type_gap_list).toContain('SA');
    expect(ch.type_gap_list).not.toContain('MCQ');
  });

  /*
   * 5. A chapter missing one cognitive category.
   *    The blueprint says ANL is valid but the bank has none, so exactly the ANL cells are short —
   *    even though the chapter's total question count is high. This is the test that proves
   *    individual-dimension sufficiency cannot stand in for combined coverage.
   */
  it('5. a missing cognitive level is reported as a distribution gap, never as extra demand', () => {
    /*
     * The specification is explicit: do not multiply the minimum inventory by the number of
     * cognitive levels. A chapter holding 60 approved MCQs — 30 UND and 30 APPL, none ANL — has
     * fully met its 30-question floor. The missing ANL band is a DISTRIBUTION gap that must be
     * reported so the next generation batch can address it, and it must add ZERO to the
     * requirement or the deficit.
     */
    const cells: BankCell[] = [];
    for (const cog of ['und', 'appl'] as const) {
      for (const d of ['easy', 'medium', 'hard'] as const) {
        cells.push(cell({ cognitive: cog, difficulty: d, approved: 10 }));
      }
    }
    const rep = run(cells, blueprint('11-TST-01', [['MCQ', 1, { und: 1, appl: 1, anl: 1 }]]));
    const ch = rep.subjects[0].chapters[0];
    expect(ch.required).toBe(30);
    expect(ch.remaining_deficit).toBe(0); // the floor is met — cognitive spread is not a quota
    expect(ch.cognitive_gap_list).toContain('anl'); // but the distribution gap is visible
    expect(ch.cognitive_gap_list).not.toContain('und');
    // The evidence for the gap is the recorded distribution, at the type × difficulty grain.
    const easy = ch.gaps.find((g) => g.difficulty === 'easy')!;
    expect(easy.cognitive_distribution).toEqual({ und: 10, appl: 10 });
  });

  /*
   * 6. A chapter with only Easy questions, no Hard.
   *    Hard cells are deficits; easy cells are not.
   */
  it('6. an easy-only chapter is deficient specifically at medium and hard', () => {
    const cells: BankCell[] = [];
    for (const cog of ['und', 'appl', 'anl'] as const) {
      cells.push(cell({ cognitive: cog, difficulty: 'easy', approved: 9 }));
    }
    const rep = run(cells, blueprint('11-TST-01', [['MCQ', 1, { und: 1, appl: 1, anl: 1 }]]));
    const ch = rep.subjects[0].chapters[0];
    const hard = ch.gaps.filter((g) => g.difficulty === 'hard');
    const easy = ch.gaps.filter((g) => g.difficulty === 'easy');
    expect(easy.every((g) => g.remaining_deficit === 0)).toBe(true);
    expect(hard.every((g) => (g.remaining_deficit ?? 0) > 0)).toBe(true);
    expect(ch.difficulty_gap_list).toEqual(expect.arrayContaining(['medium', 'hard']));
  });

  /*
   * 7. Sufficient individual dimensions but deficient combined coverage.
   *    Every type is present, every difficulty is present, every cognitive level is present — but
   *    no single question sits at (ANL, hard), so that exact cell is empty. A dimension-by-dimension
   *    audit would call this chapter complete. The combined key does not.
   */
  it('7. individually sufficient dimensions cannot hide an empty combined cell', () => {
    const cells: BankCell[] = [
      // plenty of UND and APPL at every difficulty
      ...(['easy', 'medium', 'hard'] as const).flatMap((d) =>
        (['und', 'appl'] as const).map((cog) => cell({ cognitive: cog, difficulty: d, approved: 20 })),
      ),
      // ANL exists, but only at easy/medium — never at hard
      cell({ cognitive: 'anl', difficulty: 'easy', approved: 20 }),
      cell({ cognitive: 'anl', difficulty: 'medium', approved: 20 }),
    ];
    const rep = run(cells, blueprint('11-TST-01', [['MCQ', 1, { und: 1, appl: 1, anl: 1 }]]));
    const ch = rep.subjects[0].chapters[0];
    /*
     * The floor is type × difficulty, so the hard tier is satisfied numerically (40 approved
     * against 10). The empty (ANL, hard) combination is a DISTRIBUTION gap: visible in the recorded
     * distribution, zero effect on the requirement — which is exactly what the spec dictates.
     */
    const hard = ch.gaps.find((g) => g.difficulty === 'hard')!;
    expect(hard.required).toBe(10);
    expect(hard.remaining_deficit).toBe(0);
    expect(hard.cognitive_distribution).toEqual({ und: 20, appl: 20 }); // no ANL at hard
    expect(ch.cognitive_gap_list).toContain('anl');
    expect(ch.required).toBe(30); // 3 tiers × 10, NOT 9 cells × 5
  });

  /*
   * 8. A chapter with genuinely inapplicable cognitive combinations.
   *    The blueprint allocates no ANL quota to this pair; the level must be Not Applicable with NO
   *    deficit, and must not inflate the missing-question count.
   */
  it('8. blueprint-unsupported cognitive combinations are Not Applicable and create no gap', () => {
    /*
     * The blueprint allocates no ANL quota to this pair. Under the type × difficulty model the
     * applicable grain has no cognitive dimension at all, so there is exactly one cell per
     * difficulty — and no ANL obligation can arise in the first place. The check is that the
     * excluded level does not inflate demand: 10 per tier is the requirement whatever the
     * blueprint's cognitive mix.
     */
    const cells: BankCell[] = (['easy', 'medium', 'hard'] as const).flatMap((d) => [
      cell({ cognitive: 'und', difficulty: d, approved: 8 }),
      cell({ cognitive: 'appl', difficulty: d, approved: 2 }),
    ]);
    const rep = run(cells, blueprint('11-TST-01', [['MCQ', 1, { und: 1, appl: 1 }]]));
    const ch = rep.subjects[0].chapters[0];
    expect(ch.gaps).toHaveLength(3);
    expect(ch.required).toBe(30);
    expect(ch.combined_gaps).toBe(0);
    expect(ch.remaining_deficit).toBe(0);
    // The unsupported level creates no obligation and no demand.
    expect(ch.gaps.every((g) => (g.cognitive_distribution ?? {}).anl === undefined)).toBe(true);
  });

  /*
   * 9. A chapter with pending applicability decisions.
   *    Nothing in the world mentions (C_S, 5 marks) for this chapter and the subject exam structure
   *    does not use it either, so it must NOT become a gap and must NOT become Not Applicable.
   */
  it('9. undecided combinations stay Pending Review and never become false gaps', () => {
    /*
     * Chapter 02 holds one C_S 5-mark question, so the subject exam structure contains C_S|5. That
     * is enough to make C_S|5 a live question for chapter 01 — but chapter 01 has no blueprint and no
     * C_S questions of its own, so the format is only "possible here". It must be Pending Review:
     * an obligation nobody has established, and emphatically not a gap and not Not Applicable.
     */
    const cells: BankCell[] = [
      cell({ chapter_code: '11-TST-01', question_type: 'MCQ', marks: '1.00', cognitive: 'und', difficulty: 'easy', approved: 1 }),
      cell({ chapter_code: '11-TST-02', question_type: 'C_S', marks: '5.00', cognitive: 'und', difficulty: 'easy', approved: 1 }),
    ];
    const ev = blueprint('11-TST-99', [['MCQ', 1, { und: 1 }]]); // blueprint for an unrelated chapter
    const rep = run(cells, ev);
    const ch1 = rep.subjects[0].chapters.find((c) => c.chapter_code === '11-TST-01')!;

    const cs = ch1.pending.filter((g) => g.question_type === 'C_S');
    expect(cs.length).toBeGreaterThan(0);
    expect(cs.every((g) => g.state === 'pending_review')).toBe(true);
    expect(cs.every((g) => g.remaining_deficit === null)).toBe(true);
    // Pending review must not create a deficit in the chapter totals.
    expect(ch1.gaps.filter((g) => g.question_type === 'C_S')).toHaveLength(0);
    expect(ch1.pairs.some((p) => p.question_type === 'C_S')).toBe(false);
    // And it must never be written off as Not Applicable.
    expect(ch1.not_applicable.filter((g) => g.question_type === 'C_S')).toHaveLength(0);
  });

  /*
   * 10. A subject containing multiple chapters with different coverage requirements.
   *     The subject roll-up must equal the sum of its chapters, and each chapter must use its own
   *     blueprint requirements.
   */
  it('10. a multi-chapter subject keeps per-chapter requirements and rolls up exactly', () => {
    const cells: BankCell[] = [
      // chapter 1: MCQ|1 only, fully covered
      ...(['und', 'appl', 'anl'] as const).flatMap((cog) =>
        (['easy', 'medium', 'hard'] as const).map((d) => cell({ chapter_code: '11-TST-01', cognitive: cog, difficulty: d, approved: 5 })),
      ),
      // chapter 2 exists in the bank and holds nothing at all
      cell({ chapter_code: '11-TST-02', question_type: 'MCQ', marks: '1.00', cognitive: 'und', difficulty: 'easy', approved: 0 }),
    ];
    const ev: BlueprintEvidenceFile = blueprint('11-TST-01', [['MCQ', 1, { und: 1, appl: 1, anl: 1 }]]);
    ev.chapters['11-TST-02'] = {
      ...ev.chapters['11-TST-01'],
      chapter_code: '11-TST-02',
      blueprint_id: 'BP-TEST-2',
      pairs: {
        'SA|3': {
          question_type: 'SA',
          marks: 3,
          quota: 10,
          slot_rows: 1,
          cognitive_quota: { und: 5, appl: 5, anl: 0 },
          cognitive_share: { und: 0.5, appl: 0.5, anl: 0 },
          cognitive_present: ['und', 'appl'],
          subtopic_count: 1,
          production_status: {},
        },
      } as BlueprintChapter['pairs'],
    };

    const rep = run(cells, ev);
    const s = rep.subjects[0];
    expect(s.chapters).toHaveLength(2);
    const c1 = s.chapters.find((c) => c.chapter_code === '11-TST-01')!;
    const c2 = s.chapters.find((c) => c.chapter_code === '11-TST-02')!;

    expect(c1.remaining_deficit).toBe(0);
    expect(c2.remaining_deficit).toBeGreaterThan(0);
    // Different requirements, different shapes:
    expect(c1.pairs.map((p) => p.pair_key)).toEqual(['MCQ|1']);
    expect(c2.pairs.map((p) => p.pair_key)).toEqual(['SA|3']);

    // Roll-up identical to the sum of chapters — no rounding, no double count.
    expect(s.totals.remaining_deficit).toBe(c1.remaining_deficit + c2.remaining_deficit);
    expect(s.totals.required).toBe(c1.required + c2.required);
    expect(s.totals.approved).toBe(c1.approved + c2.approved);
    expect(s.totals.combined_gaps).toBe(c1.combined_gaps + c2.combined_gaps);
  });
});

/* ------------------------------------------------------------------ engine rules */

describe('deficit arithmetic', () => {
  it('remaining = max(0, required − approved) and pipeline subtracts staged separately', () => {
    const cells = [cell({ approved: 1, staged: 1 })];
    const rep = run(cells, blueprint('11-TST-01', [['MCQ', 1, { und: 1 }]]));
    // The easy tier of a 1-mark format: CEILING(20/1)=20, ×50% reserve = 10.
    const g = rep.subjects[0].chapters[0].gaps.find((x) => x.difficulty === 'easy')!;
    expect(g.required).toBe(10);
    expect(g.approved).toBe(1);
    expect(g.staged).toBe(1);
    expect(g.remaining_deficit).toBe(9);
    expect(g.pipeline_deficit).toBe(8);
  });

  it('never reports a negative deficit when the bank exceeds the target', () => {
    const rep = run(filled(99), blueprint('11-TST-01', [['MCQ', 1, { und: 1, appl: 1, anl: 1 }]]));
    const ch = rep.subjects[0].chapters[0];
    expect(ch.remaining_deficit).toBe(0);
    expect(ch.gaps.every((g) => (g.remaining_deficit ?? 0) >= 0)).toBe(true);
    expect(ch.coverage_pct).toBe(100);
  });

  it('rejected questions never count as usable inventory', () => {
    const cells: BankCell[] = (['und', 'appl', 'anl'] as const).flatMap((cog) =>
      (['easy', 'medium', 'hard'] as const).map((d) => cell({ cognitive: cog, difficulty: d, rejected: 10 })),
    );
    const rep = run(cells, blueprint('11-TST-01', [['MCQ', 1, { und: 1, appl: 1, anl: 1 }]]));
    const ch = rep.subjects[0].chapters[0];
    expect(ch.rejected).toBe(90);
    expect(ch.approved).toBe(0);
    expect(ch.remaining_deficit).toBe(ch.required);
    expect(ch.required).toBe(30); // 3 tiers × 10; rejected inventory satisfies none of it
  });

  it('a target that is not configured never becomes a deficit of zero', () => {
    // Empty cognitive minimum and floors scoped to marks 1-5 only: marks 9 has no record.
    const policy: CoveragePolicy = { ...DEFAULT_POLICY, floors: [] };
    const res = resolveFloor(policy, { marks: 3, difficulty: 'easy' });
    expect(res.value).toBeNull();
    expect(res.explanation).toContain('Target Not Defined');

    const rep = run([], blueprint('11-TST-01', [['SA', 9, { und: 1 }]]), policy);
    const ch = rep.subjects[0].chapters[0];
    expect(ch.remaining_deficit).toBe(0);
    expect(ch.cells_target_undefined).toBeGreaterThan(0);
    expect(ch.target_undefined.every((g) => g.required === null && g.remaining_deficit === null)).toBe(true);
  });

  it('the requirement is counted once per type × difficulty, never per cognitive level', () => {
    /*
     * The specification's central arithmetic rule. A 3-mark Short Answer format needs
     * CEILING(20/3)=7 per paper and CEILING(7×0.5)=4 at each difficulty — 12 for the chapter, no
     * matter how many cognitive levels the chapter's questions span. Three levels must NOT turn 4
     * into 12 at a single difficulty.
     */
    const rep = run([], blueprint('11-TST-01', [['SA', 3, { und: 1, appl: 1, anl: 1 }]]));
    const ch = rep.subjects[0].chapters[0];
    expect(ch.gaps).toHaveLength(3); // one cell per difficulty, not nine
    expect(ch.gaps.every((g) => g.required === 4)).toBe(true);
    expect(ch.required).toBe(12); // 4 × 3 tiers — NOT 4 × 3 levels × 3 tiers
    /* A single-level blueprint does not change the arithmetic either. */
    const rep2 = run([], blueprint('11-TST-01', [['SA', 3, { und: 1 }]]));
    expect(rep2.subjects[0].chapters[0].required).toBe(12);
  });

  it('every row of the minimum inventory table matches CEILING(20/marks) at a 50% reserve', () => {
    /* The table the specification gives, checked against the formula it gives. */
    const expected: Array<[string, number, number]> = [
      ['MCQ', 1, 10],
      ['A_R', 1, 10],
      ['VSA', 2, 5],
      ['SA', 3, 4],
      ['LA', 5, 2],
      ['C_S', 4, 3],
    ];
    for (const [type, marks, perDifficulty] of expected) {
      const row = DEFAULT_POLICY.minimum_inventory.find(
        (r) => r.question_type === type && r.marks === marks,
      );
      expect(row, `${type} ${marks} missing from the table`).toBeDefined();
      const math = inventoryRequirement(row!)!;
      expect(math.per_difficulty).toBe(perDifficulty);
      expect(math.total).toBe(perDifficulty * 3);
      expect(math.examination_requirement).toBe(Math.ceil(20 / marks));
    }
  });

  it('allocateByWeights always sums to the total and is deterministic', () => {
    for (const total of [1, 2, 3, 4, 7, 15, 100]) {
      const a = allocateByWeights(total, ['und', 'appl', 'anl'], { und: 0.5, appl: 0.3, anl: 0.2 });
      expect(a.und + a.appl + a.anl).toBe(total);
    }
    const b1 = allocateByWeights(10, ['und', 'appl'], { und: 1, appl: 1, anl: 0 });
    const b2 = allocateByWeights(10, ['und', 'appl'], { und: 1, appl: 1, anl: 0 });
    expect(b1).toEqual(b2);
    expect(b1.anl).toBe(0);
  });
});

/* ------------------------------------------------------------------ applicability */

describe('applicability evidence hierarchy', () => {
  const base = { class: '11', subject: 'S', chapter: 'C', question_type: 'MCQ' as const, marks: 1 };

  it('a missing combination is never classified Not Applicable', () => {
    const v = classifyApplicability(
      DEFAULT_POLICY,
      { blueprint: new Set(), bank: new Set(), subject: new Set(), blueprint_id: null },
      base,
    );
    expect(v.state).toBe('pending_review');
    expect(v.reason).toMatch(/absence is not proof/i);
  });

  it('blueprint evidence outranks bank evidence in the reported tier', () => {
    const v = classifyApplicability(
      DEFAULT_POLICY,
      { blueprint: new Set(['MCQ|1']), bank: new Set(['MCQ|1']), subject: new Set(['MCQ|1']), blueprint_id: 'BP-1' },
      base,
    );
    expect(v.state).toBe('applicable');
    expect(v.tier).toBe('subject-blueprint');
  });

  it('an expert exclusion beats blueprint evidence', () => {
    const policy: CoveragePolicy = {
      ...DEFAULT_POLICY,
      applicability_exclusions: [
        {
          id: 'ex1',
          scope: { chapter: 'C', question_type: 'MCQ', marks: 1 },
          state: 'not_applicable',
          reason: 'Board does not examine MCQ at 1 mark in this chapter.',
          source: 'expert-approved',
          approved_by: 'Assessment committee',
          last_updated: '2026-01-01',
        },
      ],
    };
    const v = classifyApplicability(policy, { blueprint: new Set(['MCQ|1']), bank: new Set(), subject: new Set(), blueprint_id: 'BP' }, base);
    expect(v.state).toBe('not_applicable');
    expect(v.reason).toContain('Assessment committee');
  });

  it('an expert exception promotes a pending combination', () => {
    const policy: CoveragePolicy = {
      ...DEFAULT_POLICY,
      expert_exceptions: [
        { id: 'ok1', scope: { chapter: 'C', question_type: 'MCQ', marks: 1 }, state: 'applicable', reason: 'Curriculum requires it.', approved_by: 'HoD', last_updated: '2026-01-01' },
      ],
    };
    const v = classifyApplicability(policy, { blueprint: new Set(), bank: new Set(), subject: new Set(), blueprint_id: null }, base);
    expect(v.state).toBe('applicable');
    expect(v.reason).toContain('HoD');
  });

  it('subject-level evidence alone is not enough for a chapter with no blueprint and no precedent', () => {
    const v = classifyApplicability(
      DEFAULT_POLICY,
      { blueprint: new Set(), bank: new Set(), subject: new Set(['MCQ|1']), blueprint_id: null },
      base,
      { subjectPatternIsEnough: false },
    );
    expect(v.state).toBe('pending_review');
  });

  it('combineState keeps Target Not Defined distinct from Applicable', () => {
    expect(combineState('applicable', true)).toBe('applicable');
    expect(combineState('applicable', false)).toBe('target_not_defined');
    expect(combineState('pending_review', true)).toBe('pending_review');
    expect(combineState('not_applicable', true)).toBe('not_applicable');
  });
});

/* ------------------------------------------------------------------ policy */

describe('coverage policy', () => {
  it('the brief baseline floors are present as proposed, not approved', () => {
    const one = DEFAULT_POLICY.floors.filter((f) => f.scope.marks === 1);
    expect(one).toHaveLength(3);
    expect(one.every((f) => f.value === 15)).toBe(true);
    expect(one.every((f) => f.effective_status === 'proposed')).toBe(true);
    expect(one[0].source_detail).toContain('Configurable, not a CBSE rule');
  });

  it('every policy record carries value, scope, source and last-updated', () => {
    for (const f of [...DEFAULT_POLICY.floors, ...DEFAULT_POLICY.cognitive_minimum]) {
      expect(f).toHaveProperty('value');
      expect(f).toHaveProperty('scope');
      expect(f.source).toBeTruthy();
      expect(f.last_updated).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(f.effective_status).toBeTruthy();
    }
  });

  it('an approved floor cannot be silently overwritten', () => {
    const policy: CoveragePolicy = {
      ...DEFAULT_POLICY,
      floors: [{ id: 'a', value: 20, scope: { chapter: 'C', marks: 1, difficulty: 'easy' }, source: 'expert-approved', source_detail: 'committee', effective_status: 'approved', last_updated: '2026-01-01' }],
    };
    const res = applyOverride(policy, { id: 'new', value: 5, scope: { chapter: 'C', marks: 1, difficulty: 'easy' }, source: 'mytst-config', source_detail: 'someone', effective_status: 'proposed', last_updated: '2026-02-02' });
    expect(res.applied).toBe(false);
    expect(res.reason).toContain('already governs this scope');
    expect(res.policy.floors[0].value).toBe(20);
  });

  it('an approved floor is superseded with a reviewer, and the old value is retained', () => {
    const policy: CoveragePolicy = {
      ...DEFAULT_POLICY,
      floors: [{ id: 'a', value: 20, scope: { chapter: 'C', marks: 1, difficulty: 'easy' }, source: 'expert-approved', source_detail: 'committee', effective_status: 'approved', last_updated: '2026-01-01' }],
    };
    const res = applyOverride(
      policy,
      { id: 'new', value: 5, scope: { chapter: 'C', marks: 1, difficulty: 'easy' }, source: 'mytst-config', source_detail: 'revision', effective_status: 'approved', last_updated: '2026-02-02' },
      'reviewer@mytst',
    );
    expect(res.applied).toBe(true);
    expect(res.policy.floors).toHaveLength(2);
    expect(res.policy.floors.find((f) => f.id === 'a')!.effective_status).toBe('superseded');
    const latest = res.policy.floors.find((f) => f.supersedes === 'a')!;
    expect(latest.value).toBe(5);
    // Resolution now returns the new value, not the superseded one.
    expect(resolveFloor(res.policy, { chapter: 'C', marks: 1, difficulty: 'easy' }).value).toBe(5);
  });

  it('a chapter override beats the global floor and says so', () => {
    const policy: CoveragePolicy = {
      ...DEFAULT_POLICY,
      floors: [
        ...DEFAULT_POLICY.floors,
        { id: 'ch', value: 40, scope: { chapter: 'C', marks: 1, difficulty: 'easy' }, source: 'expert-approved', source_detail: 'chapter committee', effective_status: 'approved', last_updated: '2026-02-01' },
      ],
    };
    const res = resolveFloor(policy, { chapter: 'C', marks: 1, difficulty: 'easy' });
    expect(res.value).toBe(40);
    expect(res.explanation).toContain('Assessment expert approval');
    // A different chapter still gets the global value.
    expect(resolveFloor(policy, { chapter: 'D', marks: 1, difficulty: 'easy' }).value).toBe(15);
  });

  it('no cognitive distribution is configured, so the split reports Target Not Defined', () => {
    expect(resolveCognitiveDistribution(DEFAULT_POLICY, { subject: 'S' }).weights).toBeNull();
  });

  it('a configured distribution is returned and weighted', () => {
    const policy: CoveragePolicy = {
      ...DEFAULT_POLICY,
      cognitive_distributions: [
        {
          id: 'dist-1',
          scope: { subject: '11-PHY' },
          weights: { und: 0.3, appl: 0.4, anl: 0.3 },
          source: 'subject-blueprint',
          source_detail: 'BP-11-PHY',
          effective_status: 'approved',
          last_updated: '2026-02-01',
        },
      ],
    };
    const r = resolveCognitiveDistribution(policy, { subject: '11-PHY', marks: 1 });
    expect(r.weights).toEqual({ und: 0.3, appl: 0.4, anl: 0.3 });
    expect(r.record?.id).toBe('dist-1');
  });
});

/* ------------------------------------------------------------------ prompts */

describe('generation prompt engine', () => {
  const mkCell = (over: Partial<GapCell> = {}): GapCell => ({
    gap_id: '11-TST-01·SA·3m·MED',
    class: '11',
    subject_code: '11-TST',
    chapter_code: '11-TST-01',
    chapter: 'Test Chapter',
    question_type: 'SA',
    marks: 3,
    cognitive: null,
    difficulty: 'medium',
    required: 4,
    floor_base: 4,
    cognitive_minimum: null,
    exam_requirement: 7,
    per_difficulty: 4,
    inventory_total: 12,
    cognitive_distribution: { appl: 1 },
    approved: 1,
    staged: 0,
    rejected: 0,
    other: 0,
    total: 1,
    remaining_deficit: 3,
    pipeline_deficit: 3,
    distribution_defined: false,
    state: 'applicable',
    status: 'deficit',
    evidence_tier: 'subject-blueprint',
    evidence_reason: 'blueprint places SA 3-mark in this chapter',
    target_source: 'myTST configuration · proposed',
    distribution_source: 'Minimum safeguard 3 per level.',
    priority: 'P2',
    coverage_pct: 25,
    ...over,
  });

  it('requests exactly the deficit, never a fixed six', () => {
    const bundle = buildChapterPrompts('11-TST-01', 'Test Chapter', [mkCell()], DEFAULT_PROMPT_CONFIG);
    expect(bundle.prompts).toHaveLength(1);
    expect(bundle.prompts[0].quota).toBe(3);
    expect(bundle.prompts[0].text).toContain('Produce exactly **3** questions');
    expect(bundle.prompts[0].text).toContain('EXACT number of questions required: 3');
    expect(bundle.prompts[0].text).not.toContain('six');

    const seven = buildChapterPrompts('c', 'n', [mkCell({ remaining_deficit: 7 })], DEFAULT_PROMPT_CONFIG);
    expect(seven.prompts[0].quota).toBe(7);
    expect(seven.prompts[0].text).toContain('Produce exactly **7** questions');
  });

  it('omits non-deficit cells entirely', () => {
    const bundle = buildChapterPrompts('c', 'n', [mkCell({ remaining_deficit: 0 })], DEFAULT_PROMPT_CONFIG);
    expect(bundle.prompts).toHaveLength(0);
    expect(bundle.total_quota).toBe(0);
  });

  it('quotes the canonical 29-column importer contract verbatim and in order', () => {
    expect(IMPORTER_COLUMNS).toHaveLength(29);
    expect(IMPORTER_COLUMNS[0]).toBe('Question ID');
    expect(IMPORTER_COLUMNS[28]).toBe('Internal Choice ID');
    const text = buildChapterPrompts('c', 'n', [mkCell()], DEFAULT_PROMPT_CONFIG).prompts[0].text;
    for (const col of IMPORTER_COLUMNS) expect(text).toContain(col);
    // Order preserved
    // The numbered contract block lists the columns in order; assert against that block only,
    // because the field rules below legitimately mention some column names again.
    const numbered = text
      .slice(text.indexOf('Field rules:') > -1 ? text.indexOf('1. Question ID') : 0, text.indexOf('Field rules:'))
      .split('\n')
      .filter((l) => /^\d+\. /.test(l.trim()))
      .map((l) => l.trim().replace(/^\d+\.\s*/, ''));
    expect(numbered).toEqual([...IMPORTER_COLUMNS]);
  });

  it('names the canonical lowercase cognitive codes and warns against APP/APPL drift', () => {
    const text = buildChapterPrompts('c', 'n', [mkCell()], DEFAULT_PROMPT_CONFIG).prompts[0].text;
    expect(text).toContain('und');
    expect(text).toContain('appl');
    expect(text).toContain('anl');
    expect(text).toContain('Do not emit');
    expect(text).toContain('APP');
  });

  it('asks for a cognitive mix across the batch, not a quota per level', () => {
    /*
     * The spec forbids multiplying the floor by cognitive levels, so the prompt must not present
     * APP as its own cell target. It states the mix to spread across the batch instead.
     */
    const text = buildChapterPrompts('c', 'n', [mkCell()], DEFAULT_PROMPT_CONFIG).prompts[0].text;
    expect(text).toContain('Cognitive coverage across the batch');
    expect(text).toContain('distribution requirement spread ACROSS');
    // The existing inventory is stated so the batch can fill the missing levels.
    expect(text).toMatch(/APPL 1/);
  });

  it('gives different wording per difficulty tier', () => {
    const easy = buildChapterPrompts('c', 'n', [mkCell({ difficulty: 'easy' })], DEFAULT_PROMPT_CONFIG).prompts[0].text;
    const hard = buildChapterPrompts('c', 'n', [mkCell({ difficulty: 'hard' })], DEFAULT_PROMPT_CONFIG).prompts[0].text;
    expect(easy).toContain('Foundational recall');
    expect(hard).toContain('Higher-order thinking');
    expect(easy).not.toBe(hard);
    // Hard must explicitly forbid faking difficulty with language.
    expect(hard).toContain('Do not achieve difficulty by adding uncommon vocabulary');
  });

  it('states the recorded cognitive distribution rather than a single assigned level', () => {
    const empty = buildChapterPrompts('c', 'n', [mkCell({ cognitive_distribution: null })], DEFAULT_PROMPT_CONFIG).prompts[0].text;
    const populated = buildChapterPrompts('c', 'n', [mkCell({ cognitive_distribution: { appl: 1 } })], DEFAULT_PROMPT_CONFIG).prompts[0].text;
    // Nothing approved yet -> every level is missing.
    expect(empty).toContain('every level is missing');
    // Something approved -> the missing levels are named as the priority.
    expect(populated).toMatch(/prioritise the 2 missing levels/);
  });

  it('reports missing subject configuration instead of inventing a word limit', () => {
    const text = buildChapterPrompts('c', 'n', [mkCell()], DEFAULT_PROMPT_CONFIG).prompts[0].text;
    expect(text).toContain('Word limit: Not configured for this subject');
    expect(text).toContain('Do not invent a limit');
  });

  it('uses the authored blueprint rule and word limit when they exist', () => {
    const cfg = subjectConfigFromEvidence('11-ENG', {
      blueprint_id: 'BP-11-ENG',
      paper_marks: 80,
      structural_rules: { 'SA|3': ['Write one classified advertisement of up to 50 words. Marking: Format 1M, Content 1M, Expression 1M.'] },
      word_limits: { 'SA|3': '50 words' },
      marking_schemes: {},
    }, { subject: 'English', class: '11' });
    const text = buildChapterPrompts('11-ENG-01', 'n', [mkCell()], cfg).prompts[0].text;
    expect(text).toContain('Word limit: 50 words');
    expect(text).toContain('classified advertisement');
    expect(text).toContain('80-mark paper');
  });

  it('never truncates the prompt', () => {
    const bundle = buildChapterPrompts('c', 'n', [mkCell()], DEFAULT_PROMPT_CONFIG);
    expect(bundle.prompts[0].text.length).toBeGreaterThan(3000);
    expect(bundle.prompts[0].text.trimEnd().endsWith('Generate exactly 3 questions.')).toBe(true);
  });
});

/* ------------------------------------------------------------------ structural rules */

describe('structural validity of question formats', () => {
  /*
   * The case this exists for: the bank holds 73 rows typed C_S at 1 mark (largely Class 11 Physics
   * MCQs filed under the wrong type). Without a structural rule those rows are "evidence" that
   * every chapter owes 15 one-mark case studies per difficulty tier — 48 invented obligations and
   * 675 invented questions.
   */
  it('one-mark case-based questions are structurally impossible, whatever the bank contains', () => {
    const cells: BankCell[] = [
      cell({ question_type: 'C_S', marks: '1.00', cognitive: 'und', difficulty: 'easy', approved: 6 }),
      cell({ question_type: 'MCQ', marks: '1.00', cognitive: 'und', difficulty: 'easy', approved: 6 }),
    ];
    const rep = run(cells, blueprint('11-TST-01', [['MCQ', 1, { und: 1 }]]));
    const ch = rep.subjects[0].chapters[0];

    // The mislabelled rows create no obligation at all.
    expect(ch.pairs.some((p) => p.question_type === 'C_S')).toBe(false);
    expect(ch.gaps.filter((g) => g.question_type === 'C_S')).toHaveLength(0);
    // The whole deficit is attributable to the legitimate MCQ pair, not to the mislabelled rows.
    const mcq = ch.pairs.find((p) => p.pair_key === 'MCQ|1')!;
    expect(ch.remaining_deficit).toBe(mcq.remaining_deficit);
    expect(mcq.required).toBe(30); // 3 tiers × 10 for a 1-mark MCQ

    // And they are recorded as structurally invalid, not as "pending" or "no evidence".
    const cs = ch.not_applicable.filter((g) => g.question_type === 'C_S');
    expect(cs.length).toBeGreaterThan(0);
    expect(cs.every((g) => g.required === null)).toBe(true);
    expect(cs[0].evidence_reason).toMatch(/structurally invalid|C_S is a/i);
  });

  it('a case study at a real marks value is unaffected', () => {
    const cells: BankCell[] = [cell({ question_type: 'C_S', marks: '4.00', cognitive: 'und', difficulty: 'easy', approved: 0 })];
    const rep = run(cells, blueprint('11-TST-01', [['C_S', 4, { und: 1 }]]));
    const ch = rep.subjects[0].chapters[0];
    expect(ch.pairs.some((p) => p.question_type === 'C_S')).toBe(true);
    expect(ch.gaps.some((g) => g.question_type === 'C_S')).toBe(true);
  });

  it('the structural rule is policy data, not code, and can be overridden', () => {
    const rule = DEFAULT_POLICY.question_type_structure.find((r) => r.question_type === 'C_S')!;
    expect(rule.marks_allowed).not.toContain(1);
    // A reviewer who decides 1-mark case studies are valid can say so without a code change.
    const policy: CoveragePolicy = {
      ...DEFAULT_POLICY,
      question_type_structure: [
        ...DEFAULT_POLICY.question_type_structure.filter((r) => r.id !== 'structure:C_S'),
        { ...rule, marks_allowed: [1, 2, 3, 4, 5], effective_status: 'approved', last_updated: '2026-12-01' },
      ],
    };
    const cells: BankCell[] = [cell({ question_type: 'C_S', marks: '1.00', cognitive: 'und', difficulty: 'easy', approved: 0 })];
    const rep = run(cells, blueprint('11-TST-01', [['C_S', 1, { und: 1 }]]), policy);
    const ch = rep.subjects[0].chapters[0];
    /*
     * The structural rule no longer blocks it, so the pair is examined. It is still NOT a deficit —
     * the minimum inventory table has no 1-mark case-study row, so it lands in Target Not Defined.
     * That is the correct separation of concerns: structure says "this format may exist", the
     * inventory table says "this is how many are owed".
     */
    expect(ch.not_applicable.some((g) => g.question_type === 'C_S')).toBe(false);
    expect(ch.target_undefined.some((g) => g.question_type === 'C_S')).toBe(true);
    expect(ch.gaps.some((g) => g.question_type === 'C_S')).toBe(false);
  });

  it('the minimum inventory table governs: one-mark MCQ requires 10 at each difficulty tier', () => {
    const rep = run([], blueprint('11-TST-01', [['MCQ', 1, { und: 1, appl: 1, anl: 1 }]]));
    const ch = rep.subjects[0].chapters[0];
    const mcq = ch.pairs.find((p) => p.pair_key === 'MCQ|1')!;
    /*
     * 20 per paper (CEILING(20/1)) at a 50% reserve gives 10 per difficulty, 30 for the chapter.
     * The older marks-based floor table (15 per tier) is retained in the policy for audit but no
     * longer governs sufficiency — the inventory table does.
     */
    expect(mcq.required).toBe(30);
    for (const g of ch.gaps.filter((x) => x.question_type === 'MCQ')) {
      expect(g.required).toBe(10);
      expect(g.per_difficulty).toBe(10);
      expect(g.exam_requirement).toBe(20);
      expect(g.inventory_total).toBe(30);
    }
  });

  it('a pair with no row in the inventory table is Target Not Defined, never a guess', () => {
    /* VSA at 4 marks is a real pair in the bank but is not in the specification's table. */
    const cells: BankCell[] = [cell({ question_type: 'VSA', marks: '4.00', approved: 3 })];
    const rep = run(cells, blueprint('11-TST-01', [['VSA', 4, { und: 1 }]]));
    const ch = rep.subjects[0].chapters[0];
    expect(ch.target_undefined.some((g) => g.question_type === 'VSA')).toBe(true);
    expect(ch.gaps.some((g) => g.question_type === 'VSA')).toBe(false);
    expect(ch.required).toBe(0);
  });

  it('no per-chapter format minimum is configured by default', () => {
    expect(DEFAULT_POLICY.format_minimum).toEqual([]);
  });
});

/* ------------------------------------------------------------------ real bank invariants */

describe('real bank invariants', () => {
  const aggregateReal: CellAggregateFile = JSON.parse(readFileSync('public/snapshot/cellAggregate.json', 'utf8'));
  const evidenceReal: BlueprintEvidenceFile = JSON.parse(readFileSync('public/snapshot/blueprintEvidence.json', 'utf8'));
  const report = buildSufficiencyReport({ aggregate: aggregateReal, evidence: evidenceReal, policy: DEFAULT_POLICY });
  const chapters = report.subjects.flatMap((s) => s.chapters);
  const excludedRows = JSON.parse(readFileSync('data/excluded-questions.json', 'utf8')).counts.total as number;

  it('the aggregate reconciles with the endpoint row count', () => {
    // The substrate deliberately omits quarantined rows, so cells + exclusions = rows read.
    // Derived from the file rather than pinned, so a bank update does not fail an invariant test.
    const rowsRead = aggregateReal.integrity.rows_read;
    expect(rowsRead).toBeGreaterThan(0);
    expect(aggregateReal.integrity.cell_total + excludedRows).toBe(rowsRead);
    expect(aggregateReal.exclusions?.rows).toBe(excludedRows);
    expect(report.integrity.rows_read).toBe(rowsRead);
    expect(report.integrity.approved + report.integrity.staged + report.integrity.rejected + report.integrity.other).toBe(rowsRead - excludedRows);
  });

  it('every bank question is counted exactly once across status classes', () => {
    const sum = aggregateReal.cells.reduce((a, c) => a + c.total, 0);
    expect(sum).toBe(aggregateReal.integrity.rows_read - excludedRows);
    expect(report.totals.approved).toBe(aggregateReal.integrity.approved);
    expect(report.totals.staged).toBe(aggregateReal.integrity.staged);
  });

  it('every subject in the substrate is analysed — none silently dropped', () => {
    /*
     * Chapter discovery once read summary.json, which omits Class 10 Social Science (10-SST, 19
     * chapters). The analysis still looked complete. This test asserts that every subject present in
     * the substrate produces a subject in the report, so a missing subject is a failure rather than
     * a quiet undercount.
     */
    const inAggregate = new Set(aggregateReal.cells.map((c) => c.subject_code));
    const inReport = new Set(report.subjects.map((s) => s.subject_code));
    expect(inAggregate.size).toBeGreaterThan(0);
    for (const sc of inAggregate) {
      expect(inReport.has(sc), `subject ${sc} is in the bank but missing from the report`).toBe(true);
    }
  });

  it('every chapter in the substrate is analysed', () => {
    const inAggregate = new Set(aggregateReal.cells.map((c) => c.chapter_code));
    const inReport = new Set(chapters.map((c) => c.chapter_code));
    const missing = [...inAggregate].filter((c) => !inReport.has(c));
    expect(missing, `chapters missing from the report: ${missing.slice(0, 5).join(', ')}`).toEqual([]);
  });

  it('all six CBSE question formats are analysed, none skipped', () => {
    // A format that exists in the CBSE paper must appear in the demand model even if the bank holds
    // no rows of that type yet — otherwise "no rows" is indistinguishable from "not analysed".
    const analysed = new Set(
      chapters.flatMap((c) => [...c.gaps, ...c.pending].map((cell) => cell.question_type)),
    );
    for (const t of ['MCQ', 'A_R', 'VSA', 'SA', 'LA', 'C_S']) {
      expect(analysed.has(t as never), `format ${t} missing from the analysis`).toBe(true);
    }
  });

  it('quarantined questions contribute to no cell', () => {
    const excluded = JSON.parse(readFileSync('data/excluded-questions.json', 'utf8')) as {
      questions: { question_id: string }[];
    };
    const ids = new Set(excluded.questions.map((q) => q.question_id));
    expect(ids.size).toBe(excludedRows);
    // The substrate is aggregated, so verify by total: the bank rows read exceed the cell total by
    // exactly the quarantined count, and nothing else is missing.
    expect(aggregateReal.integrity.rows_read - aggregateReal.integrity.cell_total).toBe(excludedRows);
  });

  it('chapter deficits sum exactly to the bank deficit', () => {
    expect(chapters.reduce((a, c) => a + c.remaining_deficit, 0)).toBe(report.totals.remaining_deficit);
  });

  it('pair deficits sum exactly to their chapter deficit', () => {
    for (const c of chapters) {
      expect(c.pairs.reduce((a, p) => a + p.remaining_deficit, 0)).toBe(c.remaining_deficit);
    }
  });

  it('no non-applicable cell carries a deficit', () => {
    for (const c of chapters) {
      for (const g of [...c.pending, ...c.not_applicable, ...c.target_undefined]) {
        expect(g.remaining_deficit).toBeNull();
      }
    }
  });

  it('a deficit never exceeds its target', () => {
    for (const c of chapters) {
      for (const g of c.gaps) {
        if (g.required != null) expect(g.remaining_deficit ?? 0).toBeLessThanOrEqual(g.required);
      }
    }
  });

  it('a chapter claiming to meet its floor has no open gap', () => {
    for (const c of chapters) {
      if (c.meets_minimum) expect(c.gaps.filter((g) => (g.remaining_deficit ?? 0) > 0)).toHaveLength(0);
    }
  });

  it('every deficit cell produces exactly one prompt and the quotas equal the deficit', () => {
    for (const s of report.subjects) {
      for (const c of s.chapters) {
        const bundle = buildChapterPrompts(c.chapter_code, c.chapter, c.gaps, DEFAULT_PROMPT_CONFIG);
        expect(bundle.total_quota).toBe(c.remaining_deficit);
        expect(bundle.prompts).toHaveLength(c.gaps.filter((g) => (g.remaining_deficit ?? 0) > 0).length);
        for (const p of bundle.prompts) expect(p.quota).toBeGreaterThan(0);
      }
    }
  });

  it('reports chapters with no blueprint evidence as pending, never as not applicable', () => {
    const withoutBlueprint = chapters.filter((c) => c.blueprint_id == null);
    expect(withoutBlueprint.length).toBeGreaterThan(0);
    // A chapter with no blueprint must still never have Not Applicable cells derived from absence.
    for (const c of withoutBlueprint) {
      for (const g of c.not_applicable) {
        // The only sanctioned source is a blueprint that states levels, or an expert exclusion —
        // never the mere absence of a blueprint.
        expect(g.evidence_tier).not.toBe('none');
      }
    }
  });
});

describe('pairRequired', () => {
  it('is the larger of the floor and the cognitive split', () => {
    const mk = (floor: number, split: number[]): GapCell[] =>
      split.map((r, i) => ({ floor_base: floor, required: r, cognitive: ['und', 'appl', 'anl'][i] }) as unknown as GapCell);
    expect(pairRequired(mk(15, [5, 5, 5]))).toBe(15);
    expect(pairRequired(mk(6, [3, 3, 3]))).toBe(9);
    expect(pairRequired([])).toBe(0);
  });
});
