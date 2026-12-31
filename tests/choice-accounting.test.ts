import { describe, expect, it } from 'vitest';
import {
  analyseBlueprint,
  buildBankIndex,
  buildInventoryLookup,
  computeCoverage,
  gapsFromReport,
} from '../src/lib/coverage';
import { parseBlueprint } from '../src/lib/normalize';
import { blueprintWithChoice, row } from './fixtures';

const emptyInventory = buildInventoryLookup([], [], []);
const A = '11-BIO-04-03';
const B = '11-BIO-02-02';
const C = '11-BIO-09-03';

function bank(ids: string[], eligible = 1) {
  return buildBankIndex(
    ids.map((subtopic_id) =>
      row({
        subtopic_id,
        chapter_code: subtopic_id === A ? '11-BIO-04' : '11-BIO-02',
        question_type: 'LA',
        marks: 4,
        eligible,
        raw_rows: eligible,
      }),
    ),
  );
}

function pairedRaw() {
  const raw = blueprintWithChoice();
  const matrix = JSON.parse(raw.matrix as string);
  const first = {
    ...matrix.source_rows[0],
    target_marks: 4,
    internal_choice_id: 'IC-PAIR',
    choice_alternative: 'EMBEDDED',
  };
  matrix.source_rows = [
    first,
    {
      ...first,
      source_row: 33,
      subtopic_id: B,
      chapter_code: '11-BIO-02',
      chapter_name: 'Biological Classification',
    },
  ];
  matrix.internal_choice_groups = [
    {
      internal_choice_id: 'IC-PAIR',
      target_marks: 4,
      question_type: 'LA',
      section_mapping: 'Section E',
      selection_rule: 'EXACTLY_ONE',
    },
  ];
  matrix.effective_target_marks = 8;
  return { raw: { ...raw, matrix: JSON.stringify(matrix) }, matrix };
}

describe('choice-aware paper accounting', () => {
  it('counts two EMBEDDED rows with one non-_OR_ choice id once, retaining both alternatives', () => {
    const { raw } = pairedRaw();
    const parsed = parseBlueprint(raw);
    expect(parsed.row_choice_groups).toEqual(['IC-PAIR', 'IC-PAIR']);
    expect(parsed.internal_choices).toHaveLength(1);
    expect(parsed.internal_choices[0].alternative_ids).toEqual([A, B]);
    expect(parsed.internal_choices[0].alternative_ids).not.toContain('IC-PAIR');

    const report = analyseBlueprint(parsed, bank([A, B]), emptyInventory, null);
    expect(report.totals).toMatchObject({
      rows: 2,
      compulsory_slots: 1,
      alternative_slots: 1,
      effective_target_marks: 8, // declared target is preserved and compared, not rewritten
      computed_marks: 4,
      compulsory_marks: 4,
      choice_marks: 4,
    });
    expect(report.totals.section_distribution['Section E']).toEqual({ source_rows: 2, slots: 1, marks: 4 });
    expect(report.requirements.map((r) => [r.choice_role, r.paper_slot, r.paper_marks])).toEqual([
      ['compulsory_primary', true, 4],
      ['alternative_pool', false, 0],
    ]);
    expect(report.choices).toHaveLength(1);
    expect(report.choices[0]).toMatchObject({ consumed_marks: 4, compulsory_marks: 4, alternative_marks: 4 });
    expect(report.choices[0].alternative_availability.map((a) => [a.id, a.inBank])).toEqual([
      [A, true],
      [B, true],
    ]);
    expect(report.choices[0].requirements).toHaveLength(2);
  });

  it('keeps both unsatisfied alternatives on the worklist without adding paper marks', () => {
    const { raw } = pairedRaw();
    const report = analyseBlueprint(parseBlueprint(raw), bank([A, B], 0), emptyInventory, null);
    const gaps = gapsFromReport(report);
    expect(gaps.map((g) => g.subtopic_id).sort()).toEqual([A, B].sort());
    expect(report.totals.computed_marks).toBe(4);
    expect(report.totals.compulsory_slots).toBe(1);
  });

  it('uses explicit alternatives and never mistakes a non-_OR_ group id for a subtopic', () => {
    const { raw, matrix } = pairedRaw();
    matrix.source_rows = [matrix.source_rows[0]];
    matrix.internal_choice_groups = [
      {
        internal_choice_id: 'IC-EXPLICIT',
        target_marks: 4,
        question_type: 'LA',
        section_mapping: 'Section E',
        selection_rule: 'EXACTLY_ONE',
        alternatives: [{ subtopic_id: B }, { subtopic_id: C }],
      },
    ];
    matrix.source_rows[0].internal_choice_id = 'IC-EXPLICIT';
    matrix.effective_target_marks = 4;
    const parsed = parseBlueprint({ ...raw, matrix: JSON.stringify(matrix) });
    expect(parsed.internal_choices[0].alternative_ids).toEqual(expect.arrayContaining([A, B, C]));
    expect(parsed.internal_choices[0].alternative_ids).not.toContain('IC-EXPLICIT');
    const report = analyseBlueprint(parsed, bank([A, B, C]), emptyInventory, null);
    expect(report.totals.computed_marks).toBe(4);
    expect(report.choices[0].all_alternatives_available).toBe(true);
  });

  it('derives an absent effective target by counting the choice group once', () => {
    const { raw, matrix } = pairedRaw();
    delete matrix.effective_target_marks;
    const parsed = parseBlueprint({ ...raw, matrix: JSON.stringify(matrix) });
    expect(parsed.effective_target_marks).toBe(4);
    expect(parsed.warnings.join(' ')).toMatch(/counting each internal-choice group once/);
    const report = analyseBlueprint(parsed, bank([A, B]), emptyInventory, null);
    expect(report.totals.computed_marks).toBe(4);
    expect(report.totals.effective_target_marks).toBe(4);
  });

  it('recognises only explicit legacy A/B paired roles', () => {
    const raw = blueprintWithChoice();
    const matrix = JSON.parse(raw.matrix as string);
    matrix.format = 'mytst-blueprint-v1';
    matrix.internal_choice_groups = [];
    delete matrix.effective_target_marks;
    const base = matrix.source_rows[0];
    matrix.source_rows = [
      { ...base, source_row: 31, pool_role: 'Core Exam Slot (Q31-A)', subtopic_id: A, target_marks: 5, internal_choice_id: null, choice_alternative: null },
      { ...base, source_row: 32, pool_role: 'Paired Choice Slot (Q31-B)', subtopic_id: B, target_marks: 5, internal_choice_id: null, choice_alternative: null },
    ];
    const parsed = parseBlueprint({ ...raw, matrix: JSON.stringify(matrix) });
    expect(parsed.internal_choices).toHaveLength(1);
    expect(parsed.internal_choices[0].internal_choice_id).toBe('legacy:Q31');
    expect(parsed.internal_choices[0].alternative_ids).toEqual([A, B]);
    expect(parsed.effective_target_marks).toBe(5);
    const report = analyseBlueprint(parsed, bank([A, B]), emptyInventory, null);
    expect(report.totals).toMatchObject({ rows: 2, compulsory_slots: 1, computed_marks: 5 });

    // Same marks and section alone are not evidence of a choice group.
    matrix.source_rows[0].pool_role = 'Core Exam Slot (Q31)';
    matrix.source_rows[1].pool_role = 'Core Exam Slot (Q32)';
    const ordinary = parseBlueprint({ ...raw, matrix: JSON.stringify(matrix) });
    expect(ordinary.internal_choices).toHaveLength(0);
    expect(ordinary.effective_target_marks).toBe(10);
  });

  it('materializes explicitly declared v3 embedded alternatives without adding paper marks', () => {
    const raw = blueprintWithChoice();
    const matrix = JSON.parse(raw.matrix as string);
    const parent = {
      ...matrix.source_rows[0],
      source_row: 32,
      subtopic_id: null,
      subtopic_name: 'Name A OR Name B',
      internal_choice_id: 'IC-EMBEDDED',
      choice_alternative: 'EMBEDDED',
      target_marks: 5,
      section_mapping: 'Section E',
      question_type: 'LA',
      structural_rule_and_subpart_breakdown: `Internal choice (attempt either option). Alternative subtopic IDs: ${A} OR ${B}.`,
    };
    matrix.source_rows = [parent];
    matrix.internal_choice_groups = [
      {
        internal_choice_id: 'IC-EMBEDDED',
        target_marks: 5,
        question_type: 'LA',
        section_mapping: 'Section E',
        selection_rule: 'ONE_COMPLETE_PARENT_QUESTION',
        parent_source_row: { source_row: 32, subtopic_id: null, subtopic_name: 'Name A OR Name B' },
      },
    ];
    matrix.effective_target_marks = 9; // declared target is preserved, not rewritten to computed marks
    const parsed = parseBlueprint({ ...raw, matrix: JSON.stringify(matrix) });
    expect(parsed.internal_choices[0].alternative_ids).toEqual([A, B]);
    const report = analyseBlueprint(parsed, bank([A, B], 0), emptyInventory, null);
    expect(report.totals).toMatchObject({
      rows: 1,
      compulsory_slots: 1,
      alternative_slots: 1,
      effective_target_marks: 9,
      computed_marks: 5,
      compulsory_marks: 5,
    });
    expect(report.totals.section_distribution['Section E']).toEqual({ source_rows: 1, slots: 1, marks: 5 });
    expect(report.requirements).toHaveLength(2);
    expect(report.requirements.map((r) => [r.subtopic_id, r.paper_slot, r.paper_marks, r.derived_from_choice])).toEqual([
      [A, true, 5, true],
      [B, false, 0, true],
    ]);
    expect(report.choices[0].alternative_availability.map((a) => [a.id, a.known, a.inBank])).toEqual([
      [A, true, false],
      [B, true, false],
    ]);
    expect(gapsFromReport(report).map((g) => g.subtopic_id).sort()).toEqual([A, B].sort());
    expect(computeCoverage({ blueprintReports: [report], inventory: emptyInventory }).summary.marksAtRisk).toBe(5);

    delete matrix.effective_target_marks;
    const fallback = parseBlueprint({ ...raw, matrix: JSON.stringify(matrix) });
    expect(fallback.effective_target_marks).toBe(5);
    expect(analyseBlueprint(fallback, bank([A, B]), emptyInventory, null).totals.computed_marks).toBe(5);
  });

  it('does not invent alternatives from an OR-containing subtopic name alone', () => {
    const raw = blueprintWithChoice();
    const matrix = JSON.parse(raw.matrix as string);
    matrix.source_rows = [
      {
        ...matrix.source_rows[0],
        subtopic_id: null,
        subtopic_name: 'Name A OR Name B',
        internal_choice_id: 'IC-NO-ID-EVIDENCE',
        choice_alternative: 'EMBEDDED',
        structural_rule_and_subpart_breakdown: 'Internal choice (attempt either option).',
      },
    ];
    matrix.internal_choice_groups = [
      { internal_choice_id: 'IC-NO-ID-EVIDENCE', target_marks: 4, question_type: 'LA', section_mapping: 'Section E' },
    ];
    const parsed = parseBlueprint({ ...raw, matrix: JSON.stringify(matrix) });
    expect(parsed.internal_choices[0].alternative_ids).toEqual([]);
    const report = analyseBlueprint(parsed, bank([A, B]), emptyInventory, null);
    expect(report.requirements).toHaveLength(1);
    expect(report.requirements[0].subtopic_id).toBeNull();
    expect(report.totals.computed_marks).toBe(4);
  });
});
