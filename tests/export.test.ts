/**
 * Export tests. These build the real CSV and XLSX byte streams and read them
 * back, so a regression in the export path fails here rather than in the
 * operator's spreadsheet.
 */

import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { analyseBlueprint, buildBankIndex, buildInventoryLookup, computeCoverage, gapsFromReport } from '../src/lib/coverage';
import { parseBlueprint } from '../src/lib/normalize';
import { buildBundleCsv, buildWorklistCsv } from '../src/export/buildCsv';
import { buildXlsx } from '../src/export/buildXlsx';
import { WORKLIST_COLUMNS, INSTRUCTION_COLUMNS, rowValues } from '../src/export/columns';
import { blueprint, blueprintWithChoice, row } from './fixtures';

const empty = buildInventoryLookup([], [], []);

function makeGaps() {
  const bank = buildBankIndex([
    row({ subtopic_id: '11-BIO-02-01', eligible: 0, raw_rows: 0 }),
    row({ subtopic_id: '11-BIO-02-02', eligible: 0, raw_rows: 12 }),
  ]);
  const bp = blueprint();
  const m = JSON.parse(bp.matrix as string);
  m.source_rows.push({
    ...m.source_rows[0],
    source_row: 3,
    subtopic_id: '11-BIO-02-02',
    subtopic_name: 'Alternation of Generations',
    question_type: 'SA',
    target_marks: 2,
    section_mapping: 'Section B',
    cognitive_typology: 'APP',
    practical_skill: true,
    practical_skill_detail: 'Specimen observation',
    structural_rule_and_subpart_breakdown: 'Two subparts (1+1)',
  });
  const report = analyseBlueprint(parseBlueprint({ ...bp, matrix: JSON.stringify(m) }), bank, empty, null);
  return { report, gaps: gapsFromReport(report) };
}

const meta = (n: number) => ({
  generatedAt: '2026-11-01T07:30:00.000Z',
  filters: { subject: '11-BIO', kind: 'missing_questions' },
  source: 'https://n8n.mytst.cloud/webhook/mytst-coverage',
  totalGaps: n,
  exported: n,
});

describe('CSV export', () => {
  it('writes a header and one line per gap', () => {
    const { gaps } = makeGaps();
    const csv = buildWorklistCsv(gaps, meta(gaps.length));
    const lines = csv.split('\r\n').filter((l) => l && !l.startsWith('#'));
    expect(lines[0]).toContain('Gap Kind');
    expect(lines[0]).toContain('Subtopic ID');
    expect(lines).toHaveLength(gaps.length + 1);
  });

  it('escapes commas and quotes', () => {
    const { gaps } = makeGaps();
    const g = { ...gaps[0], subtopic: 'Chordata, "diagnostic" characters' };
    const csv = buildWorklistCsv([g], meta(1));
    expect(csv).toContain('"Chordata, ""diagnostic"" characters"');
  });

  it('emits all three blocks in bundle mode', () => {
    const { gaps } = makeGaps();
    const csv = buildBundleCsv(gaps, meta(gaps.length));
    expect(csv).toContain('GAP SUMMARY');
    expect(csv).toContain('DETAILED GAP WORKLIST');
    expect(csv).toContain('PRODUCTION INSTRUCTIONS');
  });

  it('preserves identifiers and codes verbatim', () => {
    const { gaps } = makeGaps();
    const csv = buildWorklistCsv(gaps, meta(gaps.length));
    expect(csv).toContain('11-BIO-02-01');
    expect(csv).toContain('BP-TEST-11-BIO');
    expect(csv).toContain('11-BIO-02');
  });
});

describe('column definitions', () => {
  it('keeps machine-readable values, not display labels', () => {
    const { gaps } = makeGaps();
    const values = rowValues(gaps[0], WORKLIST_COLUMNS);
    const byHeader = Object.fromEntries(WORKLIST_COLUMNS.map((c, i) => [c.key, values[i]]));
    expect(byHeader.blueprint_id).toBe('BP-TEST-11-BIO');
    expect(byHeader.subtopic_id).toBe('11-BIO-02-01');
    expect(byHeader.target_marks).toBe(1);
    expect(byHeader.severity).toBe('critical');
    expect(typeof byHeader.gap_id).toBe('string');
  });

  it('does not export target_quota as a required quantity anywhere', () => {
    const quotaCol = WORKLIST_COLUMNS.find((c) => c.key === 'target_quota_raw');
    const reqCol = WORKLIST_COLUMNS.find((c) => c.key === 'required_qty');
    expect(quotaCol?.header).toContain('raw');
    expect(reqCol?.header).toBe('Required Qty');
  });

  it('carries the production fields the dataset team needs', () => {
    const keys = INSTRUCTION_COLUMNS.map((c) => c.key);
    for (const k of ['structural_instructions', 'cognitive_typology', 'practical_skill', 'choice_group', 'source_row', 'gap_id']) {
      expect(keys).toContain(k);
    }
  });
});

describe('XLSX export', () => {
  it('produces a readable workbook with the promised sheets and frozen headers', async () => {
    const { gaps } = makeGaps();
    const blob = await buildXlsx(gaps, meta(gaps.length));
    const buf = Buffer.from(await blob.arrayBuffer());
    expect(buf.length).toBeGreaterThan(3000);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);

    expect(wb.worksheets.map((w) => w.name)).toEqual([
      'Gap Summary',
      'Gap Worklist',
      'Production Instructions',
      'By Subject & Blueprint',
      'README',
    ]);

    const worklist = wb.getWorksheet('Gap Worklist')!;
    expect(worklist.views[0].state).toBe('frozen');
    expect((worklist.views[0] as { ySplit?: number }).ySplit).toBe(1);
    expect(worklist.autoFilter).toBeDefined();
    expect(worklist.rowCount).toBe(gaps.length + 1);
    expect(worklist.getRow(1).getCell(1).value).toBe('Gap Kind');
    expect(worklist.getRow(1).getCell(1).font?.bold).toBe(true);

    // Types survive: a numeric column comes back as a number.
    const headers = (worklist.getRow(1).values as unknown[]).slice(1) as string[];
    const marksIdx = headers.indexOf('Target Marks') + 1;
    expect(typeof worklist.getRow(2).getCell(marksIdx).value).toBe('number');
  });

  it('keeps long identifiers intact', async () => {
    const { report, gaps } = makeGaps();
    const longId = report.requirements[0].key;
    const blob = await buildXlsx([{ ...gaps[0], id: longId }], meta(1));
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(await blob.arrayBuffer()) as unknown as ArrayBuffer);
    const ws = wb.getWorksheet('Gap Worklist')!;
    const headers = (ws.getRow(1).values as unknown[]).slice(1) as string[];
    const idIdx = headers.indexOf('Gap Record ID') + 1;
    expect(ws.getRow(2).getCell(idIdx).value).toBe(longId);
  });

  it('carries internal-choice relationships into the workbook', async () => {
    const bank = buildBankIndex([row({ subtopic_id: '11-BIO-04-03', question_type: 'LA', marks: 5, eligible: 0 })]);
    const report = analyseBlueprint(parseBlueprint(blueprintWithChoice()), bank, empty, null);
    const gaps = gapsFromReport(report);
    const blob = await buildXlsx(gaps, meta(gaps.length));
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(await blob.arrayBuffer()) as unknown as ArrayBuffer);
    const ws = wb.getWorksheet('Gap Worklist')!;
    const headers = (ws.getRow(1).values as unknown[]).slice(1) as string[];
    const choiceIdx = headers.indexOf('Internal Choice Group') + 1;
    const roleIdx = headers.indexOf('Choice Role') + 1;
    expect(ws.getRow(2).getCell(choiceIdx).value).toBe('ID_11-BIO-04-03_OR_ID_11-BIO-02-02');
    expect(['compulsory_primary', 'alternative_pool']).toContain(ws.getRow(2).getCell(roleIdx).value);
  });

  it('states provenance and the filtered scope on the README sheet', async () => {
    const { gaps } = makeGaps();
    const blob = await buildXlsx(gaps, meta(gaps.length));
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(await blob.arrayBuffer()) as unknown as ArrayBuffer);
    const readme = wb.getWorksheet('README')!;
    const text = readme
      .getColumn(1)
      .values.concat(readme.getColumn(2).values)
      .filter(Boolean)
      .join(' ');
    expect(text).toContain('2026-11-01T07:30:00.000Z');
    expect(text).toContain('11-BIO');
  });
});

describe('export matches what the UI shows', () => {
  it('exports exactly the gap records the coverage engine produced', () => {
    const { report, gaps } = makeGaps();
    const result = computeCoverage({ blueprintReports: [report], inventory: empty });
    expect(result.gaps).toHaveLength(gaps.length);
    const csv = buildWorklistCsv(result.gaps, meta(result.gaps.length));
    const body = csv.split('\r\n').filter((l) => l && !l.startsWith('#')).slice(1);
    expect(body).toHaveLength(result.summary.gapCount);
  });
});
