import { useMemo, useState } from 'react';
import { Download, FileSpreadsheet } from 'lucide-react';
import { Badge, Panel, StatStrip, fmt } from '../components/ui';
import { useData } from '../data/DataProvider';
import { buildReports, reportToCsv, reportsToWorkbook, REPORT_LABEL, type CoverageReportKind, type ReportContext } from '../export/coverageReports';
import { downloadBlob } from '../lib/download';
import { subjectLabel } from '../lib/normalize';
import { INTERSECTIONS, intersect } from '../lib/intersections';

const KINDS: CoverageReportKind[] = [
  'subject_summary',
  'topic_coverage',
  'subtopic_coverage',
  'chapter_coverage',
  'difficulty',
  'question_type',
  'cognitive',
  'pair',
  'subtopic',
  'inventory',
  'data_quality',
  'eligibility',
  'chapter_reconciliation',
  'defect_register',
  'exact_intersections',
  'zero_coverage',
  'status_distribution',
  'quality_scores',
  'duplicate_candidates',
  'coverage_gaps',
  'structural_gaps',
  'gap_worklist',
];

const BLURB: Record<CoverageReportKind, string> = {
  chapter_coverage: 'One row per chapter: totals, difficulty counts, subtopic counts, dimensions met and the largest single gap.',
  difficulty: 'Easy / Medium / Hard per chapter, with target, gap, percentage and status.',
  question_type: 'Every question type that occurs in the data, per chapter, against its configured target.',
  cognitive: 'Every stored cognitive code, per chapter, against its configured target.',
  pair: 'The question type × cognitive level matrix, one row per combination that occurs.',
  subtopic: 'Per-chapter subtopic target table: question count and difficulty / type / cognitive distribution against the configured subtopic target.',
  inventory: 'The full classification inventory: chapter × subtopic × type × marks × difficulty with question counts.',
  data_quality: 'Every gap the rules found, including zero-question chapters, empty subtopics and unclassified metadata.',
  eligibility: 'Why questions are ineligible: per chapter, the status-blocked and missing-answer components, which always sum to the ineligible total.',
  subject_summary: 'One row per subject: chapter counts, questions and eligible questions, with how many chapters hold no questions at all.',
  topic_coverage: 'Topic labels as stored, rolled up per chapter. The column is a content descriptor, not a verified syllabus level — documented in the sheet note.',
  subtopic_coverage: 'Every subtopic node with its distributions, zero-question flag and blueprint membership (unavailable, never inferred).',
  zero_coverage: 'Subtopic nodes the payload reports with zero questions — the explicit coverage gaps.',
  status_distribution: 'Every stored status with its question count, eligible count and chapter count.',
  quality_scores: 'Per-defect counts per subject. Overlapping defects are never summed into a unique affected figure.',
  duplicate_candidates: 'Candidate duplicate groups with the verdict. Detection only — nothing is merged or deleted.',
  coverage_gaps: 'Quantity and classification gaps against the configured targets.',
  structural_gaps: 'Zero-question chapters and subtopics. Blueprint absence is never counted here.',
  gap_worklist: 'The full dataset worklist: every gap with its reason, action and worklist status.',
  chapter_reconciliation:
    'The reconciled chapter master: one row per identity with its outcome, alias codes, duplicate rows and — for ambiguous codes — the candidates it was NOT mapped to.',
  defect_register:
    'Every measured defect with its question count, the population it was counted over, and an explicit statement that none of them changes the eligibility rule.',
  exact_intersections:
    'Joint counts from every named intersection, per chapter. A combination the database did not report is absent, never zero.',
};

export function Reports() {
  const { dataset, bank, generatedAt, gapRegister } = useData();
  const [subject, setSubject] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const coverage = useMemo(
    () => (subject ? dataset.coverage.filter((c) => c.subject_code === subject) : dataset.coverage),
    [dataset.coverage, subject],
  );
  const cells = useMemo(
    () => (subject ? dataset.cells.filter((c) => c.subject_code === subject) : dataset.cells),
    [dataset.cells, subject],
  );

  const eligibility = useMemo(
    () => (subject ? dataset.eligibility.filter((e) => e.subject_code === subject) : dataset.eligibility),
    [dataset.eligibility, subject],
  );

  // Phase 1 exports reuse the exact objects the screens render, so the spreadsheet and
  // the screen cannot disagree. Every named intersection is exported for every chapter.
  const intersectionsForExport = useMemo(() => {
    const scopedChapters = [...new Set(cells.map((c) => c.chapter_code))];
    return INTERSECTIONS.map((def) => {
      const rows: Array<Record<string, string | number | null>> = [];
      for (const code of scopedChapters) {
        const result = intersect(
          cells.filter((c) => c.chapter_code === code),
          def.dims,
        );
        for (const cell of result.cells) {
          rows.push({
            chapter_code: code,
            combination: def.dims.map((d) => `${d}=${cell.key[d] ?? ''}`).join(' · '),
            questions: cell.current,
            eligible: cell.eligible,
          });
        }
      }
      return { label: def.label, dims: def.dims as string[], rows };
    });
  }, [cells]);

  const ctx: ReportContext = {
    generatedAt: generatedAt ?? new Date().toISOString(),
    scope: { subject: subject || null },
    targets: dataset.targets,
    eligibility,
    master: dataset.master,
    defects: dataset.defects,
    intersections: intersectionsForExport,
    subtopics: dataset.subtopics,
    gapRegister,
    statusRows: dataset.statusVocab.statuses,
    qualityBySubject: dataset.defectsBySubject,
    duplicateGroups: dataset.duplicates.groups,
  };

  const reports = useMemo(
    () => buildReports(coverage, dataset.gaps.filter((g) => !subject || g.subject_code === subject), cells, ctx),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [coverage, cells, dataset.gaps, dataset.targets, dataset.master, dataset.defects, dataset.subtopics, dataset.statusVocab, dataset.defectsBySubject, dataset.duplicates, gapRegister, subject, generatedAt, eligibility, intersectionsForExport],
  );

  const subjects = useMemo(
    () => [...new Map(bank.summary.map((r) => [r.subject_code ?? '', r.subject_code ?? ''])).values()].filter(Boolean).sort(),
    [bank.summary],
  );

  async function download(kind: CoverageReportKind | 'all') {
    setBusy(kind);
    setDone(null);
    try {
      const chosen = kind === 'all' ? KINDS.map((k) => reports[k]) : [reports[kind]];
      const blob = await reportsToWorkbook(chosen, ctx);
      const name = kind === 'all' ? 'mytst-coverage-complete' : `mytst-coverage-${kind.replace(/_/g, '-')}`;
      const stamp = new Date(ctx.generatedAt).toISOString().slice(0, 19).replace(/[:T]/g, '-');
      downloadBlob(blob, `${name}_${stamp}.xlsx`);
      setDone(`${chosen.length} sheet${chosen.length === 1 ? '' : 's'} · ${fmt(chosen.reduce((a, r) => a + r.rows.length, 0))} rows`);
    } finally {
      setBusy(null);
    }
  }

  function downloadCsvOf(kind: CoverageReportKind) {
    const rep = reports[kind];
    const blob = new Blob([reportToCsv(rep)], { type: 'text/csv;charset=utf-8' });
    const stamp = new Date(ctx.generatedAt).toISOString().slice(0, 19).replace(/[:T]/g, '-');
    downloadBlob(blob, `mytst-coverage-${kind.replace(/_/g, '-')}_${stamp}.csv`);
  }

  const totalRows = KINDS.reduce((a, k) => a + reports[k].rows.length, 0);

  return (
    <div className="stack" style={{ gap: 'var(--sp-5)' }}>
      <div className="page-head">
        <div>
          <h1 className="t-title">Coverage reports</h1>
          <p className="t-sm muted" style={{ maxWidth: '82ch' }}>
            {KINDS.length} reports built from the same objects the screens render. Each workbook has a frozen header, an
            autofilter, sized columns and a README sheet describing how the counts are made and which targets were in
            force.
          </p>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <select className="select select-sm" value={subject} onChange={(e) => setSubject(e.target.value)} aria-label="Scope">
            <option value="">All subjects</option>
            {subjects.map((s) => (
              <option key={s} value={s}>
                {subjectLabel(s)}
              </option>
            ))}
          </select>
          <button className="btn btn-sm btn-primary" type="button" disabled={!!busy} onClick={() => void download('all')}>
            <FileSpreadsheet size={13} /> {busy === 'all' ? 'Building…' : `Complete workbook (${KINDS.length} sheets)`}
          </button>
        </div>
      </div>

      <StatStrip
        items={[
          { label: 'Reports', value: fmt(KINDS.length) },
          { label: 'Rows across all reports', value: fmt(totalRows) },
          { label: 'Chapters in scope', value: fmt(coverage.length) },
          { label: 'Classification cells', value: fmt(cells.length) },
          { label: 'Gaps', value: fmt(reports.data_quality.rows.length), tone: 'warn' },
        ]}
      />

      {done && (
        <div className="banner banner-ok" role="status">
          <Download size={14} style={{ marginTop: 2 }} />
          <div className="t-xs">Workbook downloaded — {done}.</div>
        </div>
      )}

      <div className="report-grid">
        {KINDS.map((kind) => {
          const rep = reports[kind];
          return (
            <Panel
              key={kind}
              title={REPORT_LABEL[kind]}
              actions={<Badge tone="neutral">{fmt(rep.rows.length)} rows</Badge>}
            >
              <p className="t-xs muted" style={{ minHeight: 44 }}>
                {BLURB[kind]}
              </p>
              <p className="t-2xs muted" style={{ marginBottom: 10 }}>
                {rep.columns.length} columns · {rep.note}
              </p>
              <div className="row wrap" style={{ gap: 6 }}>
                <button className="btn btn-sm" type="button" disabled={!!busy} onClick={() => void download(kind)}>
                  <FileSpreadsheet size={12} /> {busy === kind ? 'Building…' : 'Excel'}
                </button>
                <button className="btn btn-sm btn-ghost" type="button" onClick={() => downloadCsvOf(kind)}>
                  <Download size={12} /> CSV
                </button>
              </div>
            </Panel>
          );
        })}
      </div>

      <Panel title="Targets in force for these reports" help="Exports record the target values that produced them, so a spreadsheet is self-describing.">
        <div className="kv">
          {[
            ['Difficulty', dataset.targets.difficulty],
            ['Question type', dataset.targets.question_type],
            ['Cognitive level', dataset.targets.cognitive],
            ['Type × cognitive', dataset.targets.pair],
            ['Subtopic', dataset.targets.subtopic],
          ].map(([label, rule]) => {
            const r = rule as { target: number | null; source: string };
            return (
              <div className="kv-row" key={String(label)}>
                <div className="kv-k">{label as string}</div>
                <div className="kv-v">
                  {r.target == null ? <Badge tone="neutral">not configured</Badge> : <strong>{r.target}</strong>}{' '}
                  <span className="t-2xs muted">{r.source}</span>
                </div>
              </div>
            );
          })}
        </div>
        <div style={{ marginTop: 10 }}>
          <a className="btn btn-sm btn-ghost" href="#/targets">
            Change targets
          </a>
        </div>
      </Panel>
    </div>
  );
}
