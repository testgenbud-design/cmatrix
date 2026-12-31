/**
 * XLSX generation with ExcelJS (maintained; avoids the known CVEs of the
 * unmaintained `xlsx` package). Produces a workbook a dataset operator can
 * work from directly: frozen header, autofilter, sized columns, typed cells,
 * and a README sheet that explains every column's provenance.
 */

import ExcelJS from 'exceljs';
import type { CoverageGap } from '../lib/coverage';
import { summariseGaps } from '../lib/coverage';
import { INSTRUCTION_COLUMNS, WORKLIST_COLUMNS, rowValues, type ColumnDef } from './columns';
import type { ExportMeta } from './buildCsv';

const SEVERITY_FILL: Record<string, string> = {
  critical: 'FFD9D3F7',
  high: 'FFFBEEE0',
  medium: 'FFFBF6DC',
  low: 'FFF0F0F0',
};

function headerStyle(row: ExcelJS.Row) {
  row.height = 22;
  row.eachCell((cell) => {
    cell.font = { bold: true, size: 10, color: { argb: 'FF1C1B1A' } };
    cell.alignment = { vertical: 'middle' };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEDEBE8' } };
    cell.border = { bottom: { style: 'thin', color: { argb: 'FFC9C4BC' } } };
  });
}

function addTable(
  ws: ExcelJS.Worksheet,
  gaps: CoverageGap[],
  cols: ColumnDef[],
  opts: { severityColumn?: string } = {},
) {
  ws.columns = cols.map((c) => ({ header: c.header, key: c.key, width: Math.min(c.width, 80) }));
  headerStyle(ws.getRow(1));
  for (const g of gaps) {
    const values = rowValues(g, cols);
    const obj: Record<string, string | number | boolean | null> = {};
    cols.forEach((c, i) => {
      obj[c.key] = values[i];
    });
    const row = ws.addRow(obj);
    row.eachCell((cell, colNumber) => {
      const def = cols[colNumber - 1];
      if (def?.type === 'number') cell.numFmt = '#,##0';
      cell.alignment = { vertical: 'top', wrapText: false };
      cell.font = { size: 10 };
    });
    if (opts.severityColumn) {
      const sev = String(obj[opts.severityColumn] ?? '');
      const fill = SEVERITY_FILL[sev];
      if (fill) {
        const idx = cols.findIndex((c) => c.key === opts.severityColumn) + 1;
        row.getCell(idx).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill } };
      }
    }
  }
  ws.views = [{ state: 'frozen', xSplit: 0, ySplit: 1 }];
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
}

export async function buildXlsx(gaps: CoverageGap[], meta: ExportMeta): Promise<Blob> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'MyTST Coverage Matrix';
  wb.created = new Date(meta.generatedAt);
  wb.title = 'Coverage gap worklist';

  /* ---- Sheet 1: Gap Summary ---- */
  const summary = summariseGaps(gaps);
  const s1 = wb.addWorksheet('Gap Summary', { views: [{ state: 'frozen', ySplit: 1 }] });
  s1.columns = [
    { header: 'Subject', key: 'subject', width: 28 },
    { header: 'Class', key: 'class', width: 8 },
    { header: 'Chapter Code', key: 'chapter_code', width: 16 },
    { header: 'Chapter', key: 'chapter', width: 42 },
    { header: 'Blueprint', key: 'blueprint_id', width: 30 },
    { header: 'Gap Items', key: 'items', width: 12 },
    { header: 'Missing Marks', key: 'missingMarks', width: 14 },
    { header: 'Affected Subtopics', key: 'subtopics', width: 18 },
    { header: 'Critical', key: 'critical', width: 10 },
    { header: 'High', key: 'high', width: 8 },
    { header: 'Medium', key: 'medium', width: 10 },
    { header: 'Low', key: 'low', width: 8 },
    { header: 'Severity', key: 'severity', width: 12 },
  ];
  headerStyle(s1.getRow(1));
  summary.forEach((r) => {
    const row = s1.addRow(r);
    row.eachCell((c) => {
      c.font = { size: 10 };
      if (typeof c.value === 'number') c.numFmt = '#,##0';
    });
  });
  s1.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 13 } };

  /* ---- Sheet 2: Detailed Gap Worklist ---- */
  const s2 = wb.addWorksheet('Gap Worklist');
  addTable(s2, gaps, WORKLIST_COLUMNS, { severityColumn: 'severity' });

  /* ---- Sheet 3: Production Instructions ---- */
  const s3 = wb.addWorksheet('Production Instructions');
  addTable(s3, gaps, INSTRUCTION_COLUMNS);

  /* ---- Sheet 4: Blueprint Fulfilment by subject ---- */
  const s4 = wb.addWorksheet('By Subject & Blueprint');
  s4.columns = [
    { header: 'Subject', key: 'subject', width: 30 },
    { header: 'Blueprint', key: 'blueprint', width: 32 },
    { header: 'Gap Items', key: 'items', width: 12 },
    { header: 'Critical', key: 'critical', width: 10 },
    { header: 'High', key: 'high', width: 8 },
    { header: 'Mapping Verification', key: 'mapping', width: 22 },
    { header: 'Ineligible Existing', key: 'ineligible', width: 18 },
  ];
  headerStyle(s4.getRow(1));
  const byBp = new Map<string, { subject: string; blueprint: string; items: number; critical: number; high: number; mapping: number; ineligible: number }>();
  for (const g of gaps) {
    const k = `${g.subject}|${g.blueprint_id || 'inventory policy'}`;
    const row = byBp.get(k) ?? { subject: g.subject, blueprint: g.blueprint_id || 'inventory policy', items: 0, critical: 0, high: 0, mapping: 0, ineligible: 0 };
    row.items += 1;
    if (g.severity === 'critical') row.critical += 1;
    if (g.severity === 'high') row.high += 1;
    if (g.kind === 'mapping_verification') row.mapping += 1;
    if (g.kind === 'existing_but_ineligible') row.ineligible += 1;
    byBp.set(k, row);
  }
  [...byBp.values()].sort((a, b) => b.items - a.items).forEach((r) => s4.addRow(r));
  s4.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 7 } };

  /* ---- Sheet 5: README / provenance ---- */
  const s5 = wb.addWorksheet('README');
  s5.columns = [{ width: 34 }, { width: 110 }];
  const lines: Array<[string, string]> = [
    ['Report', 'MyTST Coverage Matrix — coverage gap worklist'],
    ['Generated at', meta.generatedAt],
    ['Source', meta.source],
    ['Rows in this file', String(gaps.length)],
    ['Filters applied', JSON.stringify(meta.filters, null, 2)],
    ['', ''],
    ['Gap Kind', 'missing_questions = nothing eligible in the bank for this requirement · existing_but_ineligible = rows exist but fail eligibility · mapping_verification = the canonical subtopic_id could not be resolved, so coverage cannot be confirmed · inventory_depth = shortfall against the backend inventory policy (not a blueprint requirement)'],
    ['Required Qty', 'One per blueprint slot. Blank where the requirement cannot be quantified. target_quota from the source rows is exported verbatim but never used as a required quantity — its semantics are unverified.'],
    ['Existing Qty', 'Eligible questions on the exact subtopic_id (status in valid/approved/imported AND a non-empty answer). The "Existing Qty Basis" column states the granularity the number was read at.'],
    ['Internal choice', 'For an EXACTLY_ONE group the paper spends the marks once; every alternative still has to exist so either side can be served. "Choice Role" marks the compulsory side versus the alternative pool, so these are never summed as two compulsory slots.'],
    ['Matching', 'Exact subtopic_id matching against the question bank for both matrix formats (v1 and v2). Unresolved ids are reported as mapping work, never as confirmed missing questions.'],
    ['Traceability', 'Class, Subject Code, Chapter Code, Subtopic ID, Blueprint ID, Matrix Format and Source Row all identify the originating blueprint row.'],
  ];
  lines.forEach(([a, b], i) => {
    const row = s5.addRow([a, b]);
    row.getCell(1).font = { bold: i === 0, size: 10 };
    row.getCell(2).font = { size: 10 };
    row.getCell(2).alignment = { wrapText: true, vertical: 'top' };
    if (i === 0) row.height = 20;
  });

  const buffer = await wb.xlsx.writeBuffer();
  return new Blob([buffer as ArrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}
