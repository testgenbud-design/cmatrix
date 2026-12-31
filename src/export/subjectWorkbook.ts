/**
 * Downloadable subject workbook (brief Part 6) — 8 sheets, built with ExcelJS.
 *
 * The workbook is the primary deliverable, so it is held to the same standard as the screen:
 *
 *  - every record, never only the visible or paginated slice (the whole chapter list is written);
 *  - generation prompts written IN FULL, wrapped, with a generous row height — never truncated;
 *  - frozen headers and an autofilter on every sheet;
 *  - conditional formatting so a reader can see the problem without parsing columns;
 *  - a provenance line on Sheet 8 for every target, naming the policy record that produced it.
 *
 * The filename convention is fixed by the brief: `Class_10_Science_Database_Gap_Analysis.xlsx`.
 */
import ExcelJS from 'exceljs';
import type { SubjectSufficiency, ChapterSufficiency } from '../lib/sufficiency';
import { pairRequired } from '../lib/sufficiency';
import type { CoveragePolicy } from '../lib/policy';
import { COGNITIVE_LABEL, COGNITIVE_SHORT, DIFFICULTIES, SOURCE_LABEL, TYPE_LABEL } from '../lib/policy';
import { APPLICABILITY_LABEL, EVIDENCE_LABEL } from '../lib/applicability';
import type { ChapterPromptBundle } from '../lib/prompts';
import { IMPORTER_COLUMNS } from '../lib/prompts';

/**
 * Cognitive is no longer a cell dimension — the floor is type × difficulty. Where a sheet used to
 * print one cognitive code per row, it now prints the observed distribution instead, so the reader
 * keeps the information without the engine pretending it is a quota.
 */
function cognitiveMixSuffix(g: { cognitive_distribution?: Partial<Record<string, number>> | null }): string {
  const d = g.cognitive_distribution;
  if (!d) return ' none';
  const parts = Object.entries(d).filter(([, n]) => (n ?? 0) > 0);
  if (parts.length === 0) return ' none';
  return ' ' + parts.map(([c, n]) => `${String(c).toUpperCase()} ${n}`).join(', ');
}



const HEADER_FILL = 'FF1F2933';
const HEADER_TEXT = 'FFFFFFFF';
const BAND_FILL = 'FFF7F7F5';

const RED_FILL = 'FFF8D7D3';
const AMBER_FILL = 'FFFBEBC8';
const GREEN_FILL = 'FFD8EEDA';
const GREY_FILL = 'FFEDEDED';

/** Colour a deficit column red when positive, green when zero, grey when not applicable. */
function colourDeficit(row: ExcelJS.Row, col: number, value: number | null) {
  if (value == null) return;
  const cell = row.getCell(col);
  cell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: value > 0 ? RED_FILL : GREEN_FILL },
  };
}

function styleHeader(ws: ExcelJS.Worksheet, columns: Array<{ header: string; key: string; width: number }>) {
  ws.columns = columns.map((c) => ({ header: c.header, key: c.key, width: c.width }));
  const header = ws.getRow(1);
  header.height = 30;
  header.eachCell((cell) => {
    cell.font = { bold: true, size: 10, color: { argb: HEADER_TEXT } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } };
    cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
  });
  ws.views = [{ state: 'frozen', ySplit: 1 }];
}

function finish(ws: ExcelJS.Worksheet, banded = true) {
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columns.length } };
  if (banded) {
    for (let r = 2; r <= ws.rowCount; r += 2) {
      ws.getRow(r).eachCell((cell) => {
        if (!cell.fill || cell.fill.type !== 'pattern') {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BAND_FILL } };
        }
      });
    }
  }
  ws.eachRow((row, n) => {
    if (n === 1) return;
    row.eachCell((cell) => {
      cell.font = cell.font ?? { size: 10 };
      cell.alignment = { vertical: 'top', wrapText: false };
    });
  });
}

/**
 * `Class_10_Science_Database_Gap_Analysis.xlsx` — the convention the brief fixes.
 *
 * The label passed in often already carries a class suffix (the app renders "Physics · Class 11"),
 * so the bare subject word is extracted before composing the name. Otherwise the file arrives as
 * "Class_11_Physics_Class_11_…", which is both ugly and ambiguous when several classes are exported.
 */
export function workbookFilename(s: { class: string; subject_code: string }, subjectName: string): string {
  const cls = String(s.class || 'X').replace(/[^\w-]/g, '');
  const bare = (subjectName || s.subject_code)
    .split('·')[0]
    .replace(/\([^)]*\)/g, '')
    .trim();
  const subj = (bare || s.subject_code).replace(/[^\w-]+/g, '_').replace(/^_|_$/g, '');
  return `Class_${cls}_${subj}_Database_Gap_Analysis.xlsx`;
}

export interface WorkbookInput {
  subject: SubjectSufficiency;
  subjectName: string;
  policy: CoveragePolicy;
  prompts: Map<string, ChapterPromptBundle>;
  /** Chapter curriculum units from the blueprints, when available. */
  units?: Map<string, string>;
  generatedAt?: string;
}

/** Build the workbook. Returns a Blob ready to hand to downloadBlob(). */
export async function buildSubjectWorkbook(input: WorkbookInput): Promise<Blob> {
  const { subject, subjectName, policy, prompts } = input;
  const t = subject.totals;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'myTST Coverage Matrix';
  wb.created = new Date();
  wb.title = `Class ${subject.class} ${subjectName} — Database Gap Analysis`;

  /* ---------------------------------------------------------------- Sheet 1 */
  const overview = wb.addWorksheet('Subject Overview', { properties: { tabColor: { argb: 'FF1F2933' } } });
  overview.columns = [
    { key: 'k', width: 46 },
    { key: 'v', width: 22 },
    { key: 'note', width: 86 },
  ];
  const title = overview.getRow(1);
  title.getCell(1).value = `Class ${subject.class} ${subjectName} — Database Gap Analysis`;
  title.getCell(1).font = { bold: true, size: 15 };
  title.height = 24;
  overview.getRow(2).getCell(1).value = `Subject code ${subject.subject_code} · generated ${input.generatedAt ?? new Date().toISOString()} · policy v${policy.version}`;
  overview.getRow(2).getCell(1).font = { size: 9, italic: true, color: { argb: 'FF6B6B6B' } };

  let r = 4;
  const section = (label: string) => {
    const row = overview.getRow(r++);
    row.getCell(1).value = label;
    row.getCell(1).font = { bold: true, size: 11, color: { argb: 'FFFFFFFF' } };
    row.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } };
    row.getCell(2).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } };
    row.getCell(3).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } };
  };
  const line = (k: string, v: string | number, note = '', fill?: string) => {
    const row = overview.getRow(r++);
    row.getCell(1).value = k;
    row.getCell(2).value = v;
    row.getCell(3).value = note;
    row.getCell(3).alignment = { wrapText: true, vertical: 'top' };
    row.getCell(2).alignment = { horizontal: 'right' };
    if (fill) row.getCell(2).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill } };
  };

  section('Scope');
  line('Class', subject.class);
  line('Subject', subjectName);
  line('Subject code', subject.subject_code);
  line('Total chapters', t.chapters);

  section('Inventory');
  line('Total approved questions', t.approved, 'Approved statuses only. This is the usable inventory.');
  line('Total staged questions', t.staged, 'Pipeline inventory — not usable until approved.');
  line('Total rejected questions', t.rejected, 'Not usable.');
  line('Total questions (all statuses)', t.approved + t.staged + t.rejected + t.other);

  section('Sufficiency');
  line('Required inventory', t.required, 'Sum of the pair-level requirements across every applicable combination.');
  line('Approved inventory', t.approved);
  line('Remaining approved deficit', t.remaining_deficit, 'max(0, required − approved), summed per pair.', t.remaining_deficit > 0 ? RED_FILL : GREEN_FILL);
  line('Pipeline-adjusted deficit', t.pipeline_deficit, 'max(0, required − approved − staged). Shown separately — never the headline figure.', t.pipeline_deficit > 0 ? AMBER_FILL : GREEN_FILL);

  section('Chapter status');
  line('Chapters meeting minimum inventory', t.chapters_meeting, '', t.chapters_meeting > 0 ? GREEN_FILL : GREY_FILL);
  line('Chapters below minimum inventory', t.chapters_below, '', t.chapters_below > 0 ? RED_FILL : GREEN_FILL);

  section('Gaps');
  line('High-priority gaps (P1)', subject.chapters.reduce((a, c) => a + c.gaps.filter((g) => g.priority === 'P1').length, 0), 'No approved question at all in an applicable combination.');
  line('Combined dimensional gaps', t.combined_gaps, 'Applicable combinations with a positive approved deficit.');
  line('Question-type gaps', t.type_gaps);
  line('Cognitive typology gaps', t.cognitive_gaps);
  line('Difficulty gaps', t.difficulty_gaps);

  section('Decisions still open');
  line('Applicability items pending review', t.pending_reviews, 'No evidence either way. Excluded from deficits until decided.', t.pending_reviews > 0 ? AMBER_FILL : GREY_FILL);
  line('Combinations Target Not Defined', t.target_undefined, 'Applicable, but no numerical target configured. Excluded from deficits.');
  line('Combinations Not Applicable', t.not_applicable, 'Excluded by blueprint, expert ruling or bank evidence. Never counted as gaps.');

  section('How the numbers are made');
  line('Counting unit', 'one question', policy.counting.note);
  line('Approved statuses', policy.counting.approved_statuses.join(', '));
  line('Staged statuses', policy.counting.staged_statuses.join(', '));
  line('Rejected statuses', policy.counting.rejected_statuses.join(', '));

  /* ---------------------------------------------------------------- Sheet 2 */
  const chSheet = wb.addWorksheet('Chapter-wise Inventory');
  styleHeader(chSheet, [
    { header: 'Chapter Code', key: 'cc', width: 22 },
    { header: 'Chapter', key: 'ch', width: 46 },
    { header: 'Blueprint', key: 'bp', width: 22 },
    { header: 'Required', key: 'req', width: 11 },
    { header: 'Approved', key: 'appr', width: 11 },
    { header: 'Staged', key: 'stg', width: 10 },
    { header: 'Rejected', key: 'rej', width: 10 },
    { header: 'Deficit', key: 'def', width: 10 },
    { header: 'Pipeline Deficit', key: 'pdef', width: 15 },
    { header: 'Coverage %', key: 'cov', width: 12 },
    { header: 'Chapter Status', key: 'st', width: 20 },
    { header: 'Gap Cells', key: 'gc', width: 11 },
    { header: 'Pending Review', key: 'pr', width: 14 },
    { header: 'Target Not Defined', key: 'tnd', width: 18 },
    { header: 'Not Applicable', key: 'na', width: 15 },
  ]);
  for (const c of subject.chapters) {
    const row = chSheet.addRow({
      cc: c.chapter_code,
      ch: c.chapter,
      bp: c.blueprint_id,
      req: c.required,
      appr: c.approved,
      stg: c.staged,
      rej: c.rejected,
      def: c.remaining_deficit,
      pdef: c.pipeline_deficit,
      cov: c.coverage_pct,
      st: c.required === 0 ? 'No obligation' : c.meets_minimum ? 'Meets minimum' : 'Below minimum',
      gc: c.combined_gaps,
      pr: c.cells_pending,
      tnd: c.cells_target_undefined,
      na: c.cells_not_applicable,
    });
    colourDeficit(row, 8, c.required === 0 ? null : c.remaining_deficit);
    row.getCell(9).numFmt = '#,##0';
    row.getCell(10).numFmt = '0.0"%"';
  }
  finish(chSheet);

  /* ---------------------------------------------------------------- Sheet 3 */
  const typeSheet = wb.addWorksheet('Type & Marks Coverage');
  styleHeader(typeSheet, [
    { header: 'Chapter Code', key: 'cc', width: 22 },
    { header: 'Chapter', key: 'ch', width: 38 },
    { header: 'Question Type', key: 't', width: 10 },
    { header: 'Marks', key: 'm', width: 8 },
    { header: 'Required', key: 'req', width: 10 },
    { header: 'Approved', key: 'appr', width: 10 },
    { header: 'Staged', key: 'stg', width: 9 },
    { header: 'Deficit', key: 'def', width: 9 },
    { header: 'Pipeline Deficit', key: 'pdef', width: 15 },
    { header: 'Easy Req', key: 're', width: 10 },
    { header: 'Easy Approved', key: 'ae', width: 13 },
    { header: 'Medium Req', key: 'rm', width: 11 },
    { header: 'Medium Approved', key: 'am', width: 15 },
    { header: 'Hard Req', key: 'rh', width: 10 },
    { header: 'Hard Approved', key: 'ah', width: 13 },
    { header: 'Cognitive Levels', key: 'cog', width: 16 },
    { header: 'Distribution', key: 'dist', width: 20 },
    { header: 'Evidence', key: 'ev', width: 30 },
  ]);
  for (const c of subject.chapters) {
    for (const p of c.pairs) {
      const cells = c.gaps.filter((g) => g.question_type === p.question_type && g.marks === p.marks);
      const at = (d: string) => cells.filter((g) => g.difficulty === d);
      const sumReq = (d: string) => {
        const band = at(d);
        return band.length > 0 ? pairRequired(band) : 0;
      };
      const sumAppr = (d: string) => at(d).reduce((a, g) => a + g.approved, 0);
      const row = typeSheet.addRow({
        cc: c.chapter_code,
        ch: c.chapter,
        t: p.question_type,
        m: p.marks,
        req: p.required,
        appr: p.approved,
        stg: p.staged,
        def: p.remaining_deficit,
        pdef: p.pipeline_deficit,
        re: sumReq('easy'),
        ae: sumAppr('easy'),
        rm: sumReq('medium'),
        am: sumAppr('medium'),
        rh: sumReq('hard'),
        ah: sumAppr('hard'),
        cog: p.cognitive_levels.map((x) => COGNITIVE_SHORT[x]).join(', '),
        dist: p.distribution_defined ? 'Approved distribution' : 'Target Not Defined',
        ev: EVIDENCE_LABEL[p.evidence_tier],
      });
      colourDeficit(row, 8, p.remaining_deficit);
    }
  }
  finish(typeSheet);

  /* ---------------------------------------------------------------- Sheet 4 */
  const cogSheet = wb.addWorksheet('Cognitive Coverage');
  styleHeader(cogSheet, [
    { header: 'Chapter Code', key: 'cc', width: 22 },
    { header: 'Question Type', key: 't', width: 10 },
    { header: 'Marks', key: 'm', width: 8 },
    { header: 'Difficulty', key: 'd', width: 10 },
    { header: 'Cognitive Level', key: 'cog', width: 28 },
    { header: 'Target', key: 'req', width: 9 },
    { header: 'Approved', key: 'appr', width: 10 },
    { header: 'Staged', key: 'stg', width: 9 },
    { header: 'Deficit', key: 'def', width: 9 },
    { header: 'Coverage %', key: 'cov', width: 11 },
    { header: 'Applicability', key: 'app', width: 18 },
    { header: 'Distribution Source', key: 'ds', width: 62 },
  ]);
  for (const c of subject.chapters) {
    for (const g of [...c.gaps, ...c.target_undefined, ...c.pending, ...c.not_applicable]) {
      const row = cogSheet.addRow({
        cc: c.chapter_code,
        t: g.question_type,
        m: g.marks,
        d: g.difficulty,
        cog: g.cognitive ? COGNITIVE_LABEL[g.cognitive] : '—' + cognitiveMixSuffix(g),
        req: g.required,
        appr: g.approved,
        stg: g.staged,
        def: g.remaining_deficit,
        cov: g.coverage_pct,
        app: APPLICABILITY_LABEL[g.state],
        ds: g.distribution_source,
      });
      colourDeficit(row, 9, g.remaining_deficit);
      row.getCell(12).alignment = { wrapText: true, vertical: 'top' };
    }
  }
  finish(cogSheet);

  /* ---------------------------------------------------------------- Sheet 5 */
  const diffSheet = wb.addWorksheet('Difficulty Coverage');
  styleHeader(diffSheet, [
    { header: 'Chapter Code', key: 'cc', width: 22 },
    { header: 'Question Type', key: 't', width: 10 },
    { header: 'Marks', key: 'm', width: 8 },
    { header: 'Difficulty', key: 'd', width: 11 },
    { header: 'Target', key: 'req', width: 9 },
    { header: 'Approved', key: 'appr', width: 10 },
    { header: 'Staged', key: 'stg', width: 9 },
    { header: 'Deficit', key: 'def', width: 9 },
    { header: 'Pipeline Deficit', key: 'pdef', width: 15 },
    { header: 'Coverage %', key: 'cov', width: 11 },
  ]);
  for (const c of subject.chapters) {
    for (const p of c.pairs) {
      for (const d of DIFFICULTIES) {
        const band = c.gaps.filter((g) => g.question_type === p.question_type && g.marks === p.marks && g.difficulty === d);
        if (band.length === 0) continue;
        const req = pairRequired(band);
        const appr = band.reduce((a, g) => a + g.approved, 0);
        const stg = band.reduce((a, g) => a + g.staged, 0);
        const row = diffSheet.addRow({
          cc: c.chapter_code,
          t: p.question_type,
          m: p.marks,
          d,
          req,
          appr,
          stg,
          def: Math.max(0, req - appr),
          pdef: Math.max(0, req - appr - stg),
          cov: req > 0 ? Number(((Math.min(appr, req) / req) * 100).toFixed(1)) : null,
        });
        colourDeficit(row, 8, Math.max(0, req - appr));
      }
    }
  }
  finish(diffSheet);

  /* ---------------------------------------------------------------- Sheet 6 */
  const combined = wb.addWorksheet('Combined Coverage Matrix');
  styleHeader(combined, [
    { header: 'Gap ID', key: 'id', width: 40 },
    { header: 'Priority', key: 'p', width: 9 },
    { header: 'Chapter Code', key: 'cc', width: 20 },
    { header: 'Chapter', key: 'ch', width: 34 },
    { header: 'Question Type', key: 't', width: 9 },
    { header: 'Marks', key: 'm', width: 7 },
    { header: 'Cognitive Level', key: 'cog', width: 12 },
    { header: 'Difficulty', key: 'd', width: 10 },
    { header: 'Target', key: 'req', width: 8 },
    { header: 'Approved', key: 'appr', width: 10 },
    { header: 'Staged', key: 'stg', width: 8 },
    { header: 'Deficit', key: 'def', width: 8 },
    { header: 'Pipeline Deficit', key: 'pdef', width: 15 },
    { header: 'Applicability', key: 'app', width: 17 },
    { header: 'Status', key: 'st', width: 14 },
    { header: 'Evidence', key: 'ev', width: 26 },
    { header: 'Evidence Detail', key: 'evd', width: 70 },
  ]);
  const PRIORITY_FILL: Record<string, string> = { P1: 'FFEFC7C2', P2: 'FFF8D7D3', P3: 'FFFBEBC8', P4: 'FFF4F1E8' };
  for (const c of subject.chapters) {
    const rows = [...c.gaps, ...c.pending, ...c.target_undefined, ...c.not_applicable];
    for (const g of rows) {
      const row = combined.addRow({
        id: g.gap_id,
        p: g.priority,
        cc: g.chapter_code,
        ch: g.chapter,
        t: g.question_type,
        m: g.marks,
        cog: g.cognitive ? COGNITIVE_SHORT[g.cognitive] : '—',
        d: g.difficulty,
        req: g.required,
        appr: g.approved,
        stg: g.staged,
        def: g.remaining_deficit,
        pdef: g.pipeline_deficit,
        app: APPLICABILITY_LABEL[g.state],
        st: g.status,
        ev: EVIDENCE_LABEL[g.evidence_tier],
        evd: g.evidence_reason,
      });
      colourDeficit(row, 12, g.remaining_deficit);
      const fill = PRIORITY_FILL[g.priority];
      if (fill) row.getCell(2).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill } };
      row.getCell(17).alignment = { wrapText: true, vertical: 'top' };
    }
  }
  finish(combined);

  /* ---------------------------------------------------------------- Sheet 7 */
  const promptSheet = wb.addWorksheet('Generation Prompts');
  // A title/summary band above the table, then the real header row at row 4.
  promptSheet.getRow(1).getCell(1).value = 'Generation Prompts — complete, by chapter';
  promptSheet.getRow(1).getCell(1).font = { bold: true, size: 14 };
  promptSheet.getRow(2).getCell(1).value =
    'Every prompt below is the full text sent to the generation model. Each quota equals the exact approved deficit for that combination — nothing is rounded up.';
  promptSheet.getRow(2).getCell(1).font = { size: 9, italic: true, color: { argb: 'FF6B6B6B' } };

  promptSheet.columns = [
    { key: 'chap', width: 30 },
    { key: 'gap', width: 40 },
    { key: 'meta', width: 30 },
    { key: 'quota', width: 9 },
    { key: 'prompt', width: 150 },
  ];
  promptSheet.getRow(4).values = ['Chapter', 'Gap ID', 'Combination', 'Quota', 'Prompt (full text)'];
  promptSheet.getRow(4).eachCell((cell) => {
    cell.font = { bold: true, size: 10, color: { argb: HEADER_TEXT } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } };
    cell.alignment = { vertical: 'middle' };
  });
  promptSheet.views = [{ state: 'frozen', ySplit: 4 }];

  let pr = 5;
  for (const c of subject.chapters) {
    const bundle = prompts.get(c.chapter_code);
    if (!bundle || bundle.prompts.length === 0) continue;

    // Chapter banner
    const banner = promptSheet.getRow(pr++);
    banner.getCell(1).value = `${c.chapter_code} — ${c.chapter ?? ''}`;
    banner.getCell(2).value = `${bundle.prompts.length} prompt(s) · ${bundle.total_quota} question(s) requested · chapter deficit ${c.remaining_deficit}`;
    banner.getCell(1).font = { bold: true, size: 11 };
    banner.getCell(2).font = { size: 9, italic: true };
    banner.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: GREY_FILL } };
    banner.getCell(2).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: GREY_FILL } };

    for (const p of bundle.prompts) {
      const row = promptSheet.getRow(pr++);
      row.getCell(1).value = `${c.chapter_code}`;
      row.getCell(2).value = p.gap_id;
      row.getCell(3).value = `${TYPE_LABEL[p.question_type]} · ${p.marks}m · ${p.difficulty}`;
      row.getCell(4).value = p.quota;
      row.getCell(5).value = p.text;
      row.getCell(4).alignment = { horizontal: 'right', vertical: 'top' };
      row.getCell(5).alignment = { wrapText: true, vertical: 'top' };
      // Height sized to the wrapped prompt so nothing is hidden — estimated from length.
      row.height = Math.min(409, Math.max(60, Math.ceil(p.text.length / 150) * 13));
      row.getCell(5).font = { name: 'Consolas', size: 9 };
      row.getCell(2).font = { size: 9 };
      row.getCell(3).font = { size: 9 };
    }
  }
  promptSheet.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: 5 } };

  /* ---------------------------------------------------------------- Sheet 8 */
  const configSheet = wb.addWorksheet('Applicability & Targets');
  styleHeader(configSheet, [
    { header: 'Section', key: 's', width: 26 },
    { header: 'Class', key: 'cl', width: 8 },
    { header: 'Subject', key: 'su', width: 12 },
    { header: 'Chapter', key: 'ch', width: 20 },
    { header: 'Question Type', key: 't', width: 10 },
    { header: 'Marks', key: 'm', width: 7 },
    { header: 'Difficulty', key: 'd', width: 10 },
    { header: 'State', key: 'st', width: 18 },
    { header: 'Value / Reason', key: 'v', width: 22 },
    { header: 'Source', key: 'src', width: 26 },
    { header: 'Source Detail', key: 'sd', width: 70 },
    { header: 'Effective', key: 'es', width: 14 },
    { header: 'Last Updated', key: 'lu', width: 13 },
  ]);

  const blank = (o: Record<string, unknown>) =>
    configSheet.addRow({
      s: '', cl: '', su: '', ch: '', t: '', m: '', d: '', st: '', v: '', src: '', sd: '', es: '', lu: '',
      ...o,
    });

  // 1. Configured minimums, one row per policy record.
  for (const f of policy.floors) {
    blank({
      s: 'Configured minimum',
      cl: f.scope.class ?? '',
      su: f.scope.subject ?? '',
      ch: f.scope.chapter ?? '',
      t: f.scope.question_type ?? '',
      m: f.scope.marks ?? '',
      d: f.scope.difficulty ?? '',
      st: 'Minimum floor',
      v: f.value ?? 'Target Not Defined',
      src: SOURCE_LABEL[f.source],
      sd: f.source_detail,
      es: f.effective_status,
      lu: f.last_updated,
    });
  }
  for (const c of policy.cognitive_minimum) {
    blank({
      s: 'Cognitive minimum',
      st: 'Per valid combination',
      v: c.value ?? 'Target Not Defined',
      src: SOURCE_LABEL[c.source],
      sd: c.source_detail,
      es: c.effective_status,
      lu: c.last_updated,
    });
  }

  // 2. Cognitive distributions.
  if (policy.cognitive_distributions.length === 0) {
    blank({
      s: 'Cognitive distribution',
      st: 'Target Not Defined',
      v: 'No approved distribution',
      src: SOURCE_LABEL['not-configured'],
      sd: 'No subject-specific cognitive blueprint, CBSE blueprint or myTST distribution is configured. Cognitive splits in this workbook use the provisional minimum safeguard only and must be ratified.',
      es: 'pending-approval',
      lu: policy.updated_at,
    });
  } else {
    for (const d of policy.cognitive_distributions) {
      blank({
        s: 'Cognitive distribution',
        cl: d.scope.class ?? '',
        su: d.scope.subject ?? '',
        ch: d.scope.chapter ?? '',
        st: 'Distribution',
        v: `UND ${(d.weights.und * 100).toFixed(0)}% · APPL ${(d.weights.appl * 100).toFixed(0)}% · ANL ${(d.weights.anl * 100).toFixed(0)}%`,
        src: SOURCE_LABEL[d.source],
        sd: d.source_detail,
        es: d.effective_status,
        lu: d.last_updated,
      });
    }
  }

  // 3. Applicability state per combination actually evaluated.
  const seen = new Set<string>();
  for (const c of subject.chapters) {
    for (const g of [...c.gaps, ...c.pending, ...c.target_undefined, ...c.not_applicable]) {
      const key = `${g.chapter_code}|${g.question_type}|${g.marks}|${g.difficulty}|${g.state}`;
      if (seen.has(key)) continue;
      seen.add(key);
      blank({
        s:
          g.state === 'applicable'
            ? 'Applicable combination'
            : g.state === 'not_applicable'
              ? 'Not Applicable combination'
              : g.state === 'pending_review'
                ? 'Pending Review combination'
                : 'Target Not Defined combination',
        cl: g.class,
        su: g.subject_code,
        ch: g.chapter_code,
        t: g.question_type,
        m: g.marks,
        d: g.difficulty,
        st: APPLICABILITY_LABEL[g.state],
        v: g.required ?? '—',
        src: EVIDENCE_LABEL[g.evidence_tier],
        sd: g.evidence_reason,
        es: g.evidence_tier === 'none' ? 'pending-review' : 'evidenced',
        lu: policy.updated_at,
      });
    }
  }

  // 4. The importer contract, reproduced so the workbook is self-contained.
  for (const [i, col] of IMPORTER_COLUMNS.entries()) {
    blank({
      s: 'Importer contract',
      ch: `Column ${i + 1}`,
      st: 'Required column',
      v: col,
      src: 'Canonical 29-column importer schema',
      sd: 'Header names, order and spelling are contractual. Generated rows must match exactly.',
      es: 'authoritative',
      lu: policy.updated_at,
    });
  }

  finish(configSheet, false);

  /* ---------------------------------------------------------------- Sheet 9: gap prompts index */
  // A one-line index so an operator can jump from a Gap ID to its prompt sheet row.
  const index = wb.addWorksheet('Gap Index');
  styleHeader(index, [
    { header: 'Gap ID', key: 'id', width: 42 },
    { header: 'Chapter Code', key: 'cc', width: 22 },
    { header: 'Type', key: 't', width: 9 },
    { header: 'Marks', key: 'm', width: 7 },
    { header: 'Cognitive', key: 'c', width: 11 },
    { header: 'Difficulty', key: 'd', width: 10 },
    { header: 'Target', key: 'req', width: 8 },
    { header: 'Approved', key: 'ap', width: 10 },
    { header: 'Staged', key: 'st', width: 8 },
    { header: 'Quota', key: 'q', width: 8 },
    { header: 'Priority', key: 'p', width: 9 },
    { header: 'Importer Columns', key: 'ic', width: 18 },
  ]);
  for (const c of subject.chapters) {
    for (const g of c.gaps.filter((x) => (x.remaining_deficit ?? 0) > 0)) {
      const row = index.addRow({
        id: g.gap_id,
        cc: g.chapter_code,
        t: g.question_type,
        m: g.marks,
        c: g.cognitive ? COGNITIVE_SHORT[g.cognitive] : '—',
        d: g.difficulty,
        req: g.required,
        ap: g.approved,
        st: g.staged,
        q: g.remaining_deficit,
        p: g.priority,
        ic: IMPORTER_COLUMNS.length,
      });
      colourDeficit(row, 10, g.remaining_deficit);
    }
  }
  finish(index);

  const buffer = await wb.xlsx.writeBuffer();
  return new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

/** Convenience: the chapter's prompt bundle, or an empty one when nothing is owed. */
export function bundleFor(
  prompts: Map<string, ChapterPromptBundle>,
  chapter: ChapterSufficiency,
): ChapterPromptBundle {
  return prompts.get(chapter.chapter_code) ?? { chapter_code: chapter.chapter_code, chapter: chapter.chapter, total_quota: 0, prompts: [] };
}
