import type { CoverageGap } from '../lib/coverage';
import { summariseGaps } from '../lib/coverage';
import { INSTRUCTION_COLUMNS, WORKLIST_COLUMNS, csvEscape, rowValues, type ColumnDef } from './columns';

export interface ExportMeta {
  generatedAt: string;
  filters: Record<string, string | number | null | undefined>;
  source: string;
  totalGaps: number;
  exported: number;
}

function table(gaps: CoverageGap[], cols: ColumnDef[]): string {
  const head = cols.map((c) => csvEscape(c.header)).join(',');
  const body = gaps.map((g) => rowValues(g, cols).map(csvEscape).join(','));
  return [head, ...body].join('\r\n');
}

/** One worklist table — the format a spreadsheet or a script can ingest. */
export function buildWorklistCsv(gaps: CoverageGap[], meta: ExportMeta): string {
  const lines: string[] = [];
  lines.push(`# MyTST Coverage Matrix — gap worklist`);
  lines.push(`# generated_at,${csvEscape(meta.generatedAt)}`);
  lines.push(`# source,${csvEscape(meta.source)}`);
  lines.push(`# exported_rows,${meta.exported}`);
  lines.push(`# filters,${csvEscape(JSON.stringify(meta.filters))}`);
  lines.push('');
  lines.push(table(gaps, WORKLIST_COLUMNS));
  return lines.join('\r\n');
}

/** Three blocks in one file: summary, worklist, production instructions. */
export function buildBundleCsv(gaps: CoverageGap[], meta: ExportMeta): string {
  const summary = summariseGaps(gaps);
  const summaryHead = ['Subject', 'Class', 'Chapter Code', 'Chapter', 'Blueprint', 'Gap Items', 'Missing Marks', 'Affected Subtopics', 'Critical', 'High', 'Medium', 'Low', 'Severity'].join(',');
  const summaryRows = summary.map((s) =>
    [s.subject, s.class, s.chapter_code, s.chapter, s.blueprint_id, s.items, s.missingMarks, s.subtopics, s.critical, s.high, s.medium, s.low, s.severity]
      .map(csvEscape)
      .join(','),
  );
  return [
    `# MyTST Coverage Matrix — gap report`,
    `# generated_at,${csvEscape(meta.generatedAt)}`,
    `# exported_rows,${meta.exported}`,
    `# filters,${csvEscape(JSON.stringify(meta.filters))}`,
    '',
    'GAP SUMMARY',
    summaryHead,
    ...summaryRows,
    '',
    'DETAILED GAP WORKLIST',
    table(gaps, WORKLIST_COLUMNS),
    '',
    'PRODUCTION INSTRUCTIONS',
    table(gaps, INSTRUCTION_COLUMNS),
  ].join('\r\n');
}
