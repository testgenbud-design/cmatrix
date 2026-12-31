/**
 * Test fixtures built from the real shapes captured on 2026-11-01.
 * Deliberately small, so each assertion is about semantics, not volume.
 */

import type { RawBlueprint, SubtopicRow } from '../src/types';

export function row(over: Partial<SubtopicRow> = {}): SubtopicRow {
  return {
    board: 'CBSE',
    class: '11',
    subject_code: '11-BIO',
    chapter_code: '11-BIO-02',
    chapter: 'Biological Classification',
    topic: 'Five Kingdom',
    subtopic: 'Five Kingdom Classification',
    subtopic_id: '11-BIO-02-01',
    question_type: 'MCQ',
    marks: 1,
    difficulty: 'easy',
    cognitive: 'und',
    eligible: 0,
    raw_rows: 0,
    excluded_rows: 0,
    ...over,
  };
}

export function blueprint(over: Partial<RawBlueprint> = {}): RawBlueprint {
  const matrix = {
    format: 'mytst-blueprint-v2',
    effective_target_marks: 70,
    internal_choice_groups: [],
    source_rows: [
      {
        unit_id: 'Unit I: Diversity',
        unit_name: 'Diversity of Living Organisms',
        chapter_no: 2,
        chapter_code: '11-BIO-02',
        chapter_name: 'Biological Classification',
        subtopic_id: '11-BIO-02-01',
        subtopic_name: 'Five Kingdom Classification',
        source_row: 2,
        pool_role: 'Core Exam Slot (Q1)',
        section_mapping: 'Section A',
        question_type: 'MCQ',
        target_marks: 1,
        target_quota: 12,
        authored_count: 0,
        production_status: 'Pending',
        cognitive_typology: 'UND',
        practical_skill: false,
        accessibility_parallel: 'No',
        chapter_master_sync: true,
        choice_alternative: null,
        internal_choice_id: null,
        structural_rule_and_subpart_breakdown: 'Single correct choice (1M)',
      },
    ],
  };
  return {
    blueprint_id: 'BP-TEST-11-BIO',
    schema_version: 'blueprint-import-v1',
    subject_id: 16301,
    matrix: JSON.stringify(matrix),
    chapter_pool: JSON.stringify({ units: [], internal_choice_groups: [] }),
    rules: JSON.stringify({
      import: { board: 'CBSE', class_number: 11, subject_code: '11-BIO', academic_year: '2026', effective_target_marks: 70 },
      rows: [],
      internal_choice_groups: [],
    }),
    ...over,
  };
}

/** A source row with an internal-choice alternative embedded, as the API sends it. */
export function choiceRow(id: string, subtopic: string, altId: string, marks = 5) {
  return {
    unit_id: 'Unit IV',
    unit_name: 'Genetics',
    chapter_code: '11-BIO-04',
    chapter_name: 'Animal Kingdom / Biological Classification',
    subtopic_id: subtopic,
    subtopic_name: 'Chordata OR Whittaker',
    source_row: 32,
    pool_role: 'Core Exam Slot (Q31)',
    section_mapping: 'Section E',
    question_type: 'LA',
    target_marks: marks,
    target_quota: 12,
    authored_count: 0,
    production_status: 'Pending',
    cognitive_typology: 'ANL',
    practical_skill: false,
    accessibility_parallel: 'No (Mandatory)',
    chapter_master_sync: false,
    choice_alternative: 'EMBEDDED',
    internal_choice_id: id,
    structural_rule_and_subpart_breakdown: '3 subparts (2+2+1)',
  };
}

export function blueprintWithChoice(): RawBlueprint {
  const matrix = {
    format: 'mytst-blueprint-v2',
    effective_target_marks: 5,
    internal_choice_groups: [
      {
        target_marks: 5,
        question_type: 'LA',
        selection_rule: 'EMBEDDED_OR_WITHIN_SOURCE_ROW',
        section_mapping: 'Section E',
        internal_choice_id: 'ID_11-BIO-04-03_OR_ID_11-BIO-02-02',
        catalog_master_sync: false,
        embedded_source_row: {
          source_row: 32,
          subtopic_id: '11-BIO-04-03',
          chapter_code: '11-BIO-04',
          chapter_name: 'Animal Kingdom / Biological Classification',
          subtopic_name: 'Chordata OR Whittaker',
        },
      },
    ],
    source_rows: [choiceRow('ID_11-BIO-04-03_OR_ID_11-BIO-02-02', '11-BIO-04-03', '11-BIO-02-02')],
  };
  return {
    blueprint_id: 'BP-CHOICE',
    schema_version: 'blueprint-import-v1',
    subject_id: 1,
    matrix: JSON.stringify(matrix),
    chapter_pool: JSON.stringify({ units: [] }),
    rules: JSON.stringify({ import: { class_number: 11, subject_code: '11-BIO' } }),
  };
}
