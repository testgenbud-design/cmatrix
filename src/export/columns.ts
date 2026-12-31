/**
 * Export column definitions.
 *
 * One definition drives CSV, XLSX and the on-screen "what will export"
 * preview, so the three cannot drift. Values stay machine-readable: ids,
 * codes and quantities are exported as themselves, never as display labels.
 */

import type { CoverageGap } from '../lib/coverage';
import { num } from '../lib/normalize';

export type ColumnType = 'text' | 'number' | 'boolean' | 'date';

export interface ColumnDef {
  key: string;
  header: string;
  width: number;
  type: ColumnType;
  /** Exported to CSV/XLSX */
  value: (g: CoverageGap) => string | number | boolean | null;
  /** Extra explanation surfaced as a tooltip in the UI */
  help?: string;
}

const b = (v: boolean | null): string | null => (v == null ? null : v ? 'Yes' : 'No');

export const WORKLIST_COLUMNS: ColumnDef[] = [
  { key: 'kind', header: 'Gap Kind', width: 22, type: 'text', value: (g) => g.kind, help: 'missing_questions | existing_but_ineligible | mapping_verification | inventory_depth' },
  { key: 'severity', header: 'Severity', width: 11, type: 'text', value: (g) => g.severity },
  { key: 'board', header: 'Board', width: 8, type: 'text', value: (g) => g.board },
  { key: 'class', header: 'Class', width: 7, type: 'text', value: (g) => g.class },
  { key: 'subject_code', header: 'Subject Code', width: 15, type: 'text', value: (g) => g.subject_code },
  { key: 'subject', header: 'Subject', width: 26, type: 'text', value: (g) => g.subject },
  { key: 'chapter_code', header: 'Chapter Code', width: 15, type: 'text', value: (g) => g.chapter_code },
  { key: 'chapter', header: 'Chapter', width: 38, type: 'text', value: (g) => g.chapter },
  { key: 'unit', header: 'Unit', width: 30, type: 'text', value: (g) => g.unit },
  { key: 'subtopic_id', header: 'Subtopic ID', width: 22, type: 'text', value: (g) => g.subtopic_id, help: 'Canonical subtopic id as supplied by the blueprint' },
  { key: 'subtopic', header: 'Subtopic', width: 60, type: 'text', value: (g) => g.subtopic },
  { key: 'blueprint_id', header: 'Blueprint ID', width: 28, type: 'text', value: (g) => g.blueprint_id || null },
  { key: 'matrix_format', header: 'Matrix Format', width: 20, type: 'text', value: (g) => g.matrix_format || null },
  { key: 'section', header: 'Section', width: 11, type: 'text', value: (g) => g.section },
  { key: 'pool_role', header: 'Pool / Slot', width: 22, type: 'text', value: (g) => g.pool_role },
  { key: 'source_row', header: 'Source Row', width: 11, type: 'number', value: (g) => g.source_row, help: 'Row number in the original blueprint matrix' },
  { key: 'question_type', header: 'Question Type', width: 14, type: 'text', value: (g) => g.question_type },
  { key: 'target_marks', header: 'Target Marks', width: 12, type: 'number', value: (g) => g.target_marks },
  { key: 'required_qty', header: 'Required Qty', width: 13, type: 'number', value: (g) => g.required_qty, help: '1 per blueprint slot. Blank when the requirement cannot be quantified (unresolved mapping).' },
  { key: 'required_qty_basis', header: 'Qty Basis', width: 20, type: 'text', value: (g) => g.required_qty_basis },
  { key: 'existing_qty', header: 'Existing Qty', width: 13, type: 'number', value: (g) => g.existing_qty },
  { key: 'existing_qty_basis', header: 'Existing Qty Basis', width: 40, type: 'text', value: (g) => g.existing_qty_basis, help: 'Which bank figure the count came from' },
  { key: 'raw_rows', header: 'Existing Raw Rows', width: 17, type: 'number', value: (g) => g.raw_rows },
  { key: 'gap_qty', header: 'Gap Qty', width: 9, type: 'number', value: (g) => g.gap_qty },
  { key: 'target_quota_raw', header: 'Target Quota (raw)', width: 17, type: 'number', value: (g) => g.target_quota_raw, help: 'As supplied. Semantics unverified — NOT used as a required quantity.' },
  { key: 'cognitive_typology', header: 'Cognitive Typology', width: 20, type: 'text', value: (g) => g.cognitive_typology, help: 'Blueprint cognitive code (UND/APP/ANL…)' },
  { key: 'practical_skill', header: 'Practical Skill', width: 15, type: 'text', value: (g) => b(g.practical_skill) },
  { key: 'practical_skill_detail', header: 'Practical Skill Detail', width: 30, type: 'text', value: (g) => g.practical_skill_detail },
  { key: 'accessibility_parallel', header: 'Accessibility Parallel', width: 22, type: 'text', value: (g) => g.accessibility_parallel },
  { key: 'structural_instructions', header: 'Structural Instructions', width: 70, type: 'text', value: (g) => g.structural_instructions, help: 'Subpart breakdown / structural rule from the blueprint row' },
  { key: 'choice_group', header: 'Internal Choice Group', width: 40, type: 'text', value: (g) => g.choice_group },
  { key: 'choice_role', header: 'Choice Role', width: 18, type: 'text', value: (g) => g.choice_role, help: 'compulsory_primary = paper spends these marks; alternative_pool = must exist but is not additional marks' },
  { key: 'choice_partner_id', header: 'Choice Partner', width: 24, type: 'text', value: (g) => g.choice_partner_id },
  { key: 'gap_status', header: 'Gap Status', width: 16, type: 'text', value: (g) => g.gap_status },
  { key: 'gap_reason', header: 'Gap Reason', width: 24, type: 'text', value: (g) => g.gap_reason },
  { key: 'mapping_status', header: 'Mapping Status', width: 24, type: 'text', value: (g) => g.mapping_status },
  { key: 'data_confidence', header: 'Data Confidence', width: 18, type: 'text', value: (g) => g.data_confidence },
  { key: 'inventory_depth_target', header: 'Inventory Depth Target', width: 20, type: 'number', value: (g) => g.inventory_depth_target, help: 'Backend inventory policy (view=grid) — a different question from blueprint fulfilment' },
  { key: 'inventory_short', header: 'Inventory Short By', width: 18, type: 'number', value: (g) => g.inventory_short },
  { key: 'production_status', header: 'Production Status', width: 18, type: 'text', value: (g) => g.production_status },
  { key: 'authored_count', header: 'Authored Count', width: 16, type: 'number', value: (g) => g.authored_count, help: 'As supplied by the blueprint row; semantics unverified' },
  { key: 'recommendation', header: 'Recommended Action', width: 70, type: 'text', value: (g) => g.recommendation },
  { key: 'notes', header: 'Notes', width: 60, type: 'text', value: (g) => g.notes },
  { key: 'gap_id', header: 'Gap Record ID', width: 46, type: 'text', value: (g) => g.id, help: 'Stable identifier for this gap record' },
];

export const INSTRUCTION_COLUMNS: ColumnDef[] = [
  { key: 'blueprint_id', header: 'Blueprint ID', width: 28, type: 'text', value: (g) => g.blueprint_id || null },
  { key: 'subject', header: 'Subject', width: 24, type: 'text', value: (g) => g.subject },
  { key: 'class', header: 'Class', width: 7, type: 'text', value: (g) => g.class },
  { key: 'chapter', header: 'Chapter', width: 34, type: 'text', value: (g) => g.chapter },
  { key: 'subtopic_id', header: 'Subtopic ID', width: 20, type: 'text', value: (g) => g.subtopic_id },
  { key: 'subtopic', header: 'Subtopic (authoring brief)', width: 60, type: 'text', value: (g) => g.subtopic },
  { key: 'question_type', header: 'Generate Question Type', width: 18, type: 'text', value: (g) => g.question_type },
  { key: 'target_marks', header: 'Marks', width: 8, type: 'number', value: (g) => g.target_marks },
  { key: 'count', header: 'How Many', width: 10, type: 'number', value: (g) => g.gap_qty },
  { key: 'cognitive_typology', header: 'Cognitive Level', width: 16, type: 'text', value: (g) => g.cognitive_typology },
  { key: 'practical_skill', header: 'Practical Skill', width: 14, type: 'text', value: (g) => b(g.practical_skill) },
  { key: 'practical_skill_detail', header: 'Practical Detail', width: 26, type: 'text', value: (g) => g.practical_skill_detail },
  { key: 'accessibility_parallel', header: 'Accessibility Requirement', width: 22, type: 'text', value: (g) => g.accessibility_parallel },
  { key: 'structural_instructions', header: 'Structural Rule / Subparts', width: 80, type: 'text', value: (g) => g.structural_instructions },
  { key: 'choice_group', header: 'Internal Choice Group', width: 38, type: 'text', value: (g) => g.choice_group },
  { key: 'choice_role', header: 'Choice Role', width: 18, type: 'text', value: (g) => g.choice_role },
  { key: 'choice_note', header: 'Choice Relationship', width: 46, type: 'text', value: (g) => (g.choice_group ? `${g.choice_role} · partner: ${g.choice_partner_id ?? 'n/a'}` : null) },
  { key: 'existing_qty', header: 'Existing Eligible', width: 15, type: 'number', value: (g) => g.existing_qty },
  { key: 'reason', header: 'Why It Is Missing', width: 46, type: 'text', value: (g) => `${g.gap_reason ?? ''} — ${g.recommendation}` },
  { key: 'source_row', header: 'Blueprint Source Row', width: 19, type: 'number', value: (g) => g.source_row, help: 'Trace back to the original blueprint spreadsheet row' },
  { key: 'gap_id', header: 'Gap Record ID', width: 44, type: 'text', value: (g) => g.id },
];

export function rowValues(g: CoverageGap, cols: ColumnDef[]): Array<string | number | boolean | null> {
  return cols.map((c) => {
    const v = c.value(g);
    if (v == null) return null;
    if (c.type === 'number') return typeof v === 'number' ? v : num(v, 0);
    return v;
  });
}

export function csvEscape(v: string | number | boolean | null): string {
  if (v == null) return '';
  const s = String(v);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}
