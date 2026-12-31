import { useMemo, useState } from 'react';
import { Download, Search } from 'lucide-react';
import {
  Badge,
  EmptyState,
  FilterSelect,
  Pagination,
  Panel,
  SortMark,
  StatStrip,
  fmt,
  pct,
  useSort,
} from '../components/ui';
import { useData } from '../data/DataProvider';
import { STATE_LABEL, type TargetState } from '../lib/targets';
import type { CoverageGap, GapKind } from '../lib/dimensions';
import { subjectLabel } from '../lib/normalize';
import type { RouterState } from '../router';
import { downloadCsv } from '../lib/download';

const KIND_LABEL: Record<GapKind, string> = {
  empty_chapter: 'Chapter with zero questions',
  sparse_chapter: 'Chapter below minimum total',
  difficulty: 'Difficulty below target',
  question_type: 'Question type below target',
  cognitive: 'Cognitive level below target',
  pair: 'Type × cognitive below target',
  subtopic_empty: 'Subtopic with no questions',
  unclassified: 'Missing classification metadata',
};

function tone(state: TargetState): 'ok' | 'warn' | 'neutral' | 'bad' {
  return state === 'met' ? 'ok' : state === 'not_met' ? 'warn' : state === 'not_applicable' ? 'neutral' : 'neutral';
}

export function GapReport({ router }: { router: RouterState }) {
  const { dataset } = useData();
  const [subject, setSubject] = useState(router.params.get('subject') ?? '');
  const [chapter, setChapter] = useState(router.params.get('chapter') ?? '');
  const [kind, setKind] = useState(router.params.get('kind') ?? '');
  const [dimension, setDimension] = useState('');
  const [status, setStatus] = useState('not_met');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  const subjects = useMemo(
    () => uniq(dataset.coverage.map((c) => c.subject_code ?? '').filter(Boolean)).map((v) => ({ value: v, label: subjectLabel(v) })),
    [dataset.coverage],
  );
  const chapters = useMemo(
    () =>
      dataset.coverage
        .filter((c) => !subject || c.subject_code === subject)
        .map((c) => ({ value: c.chapter_code, label: `${c.chapter ?? c.chapter_code} (${c.chapter_code})` }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [dataset.coverage, subject],
  );

  const rows = useMemo<CoverageGap[]>(() => {
    const q = query.trim().toLowerCase();
    return dataset.gaps.filter((g) => {
      if (subject && g.subject_code !== subject) return false;
      if (chapter && g.chapter_code !== chapter) return false;
      if (kind && g.gap_kind !== kind) return false;
      if (dimension && g.dimension !== dimension) return false;
      if (status && g.status !== status) return false;
      if (q) {
        const hay = `${g.chapter ?? ''} ${g.chapter_code} ${g.classification} ${g.dimension} ${g.gap_kind}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [dataset.gaps, subject, chapter, kind, dimension, status, query]);

  const { rows: sorted, sort, toggle } = useSort<Record<string, unknown>>(rows as unknown as Array<Record<string, unknown>>, { key: 'gap_qty', dir: 'desc' });
  const pageRows = sorted.slice((page - 1) * pageSize, page * pageSize) as unknown as CoverageGap[];

  const byKind = useMemo(() => {
    const m = new Map<string, number>();
    for (const g of rows) m.set(g.gap_kind, (m.get(g.gap_kind) ?? 0) + 1);
    return m;
  }, [rows]);

  function exportCsv() {
    const header = [
      'Subject Code',
      'Chapter Code',
      'Chapter Name',
      'Coverage Dimension',
      'Classification',
      'Current Count',
      'Target Count',
      'Gap',
      'Coverage %',
      'Coverage Status',
      'Gap Kind',
      'Note',
    ];
    const body = sorted.map((raw) => {
      const g = raw as unknown as CoverageGap;
      return [
        g.subject_code ?? '',
        g.chapter_code,
        g.chapter ?? '',
        g.dimension,
        g.classification,
        g.current,
        g.target ?? '',
        g.gap_qty ?? '',
        g.coverage_pct == null ? '' : Math.round(g.coverage_pct * 10) / 10,
        g.status,
        g.gap_kind,
        g.note,
      ];
    });
    downloadCsv('mytst-coverage-gaps-by-classification', [header, ...(body as Array<Array<string | number>>)]);
  }

  return (
    <div className="stack" style={{ gap: 'var(--sp-5)' }}>
      <div className="page-head">
        <div>
          <h1 className="t-title">Coverage gap report</h1>
          <p className="t-sm muted" style={{ maxWidth: '82ch' }}>
            Every deficiency found by the coverage rules, across all chapters — zero-question chapters, difficulty
            shortfalls, missing types and cognitive levels, empty subtopics and unclassified metadata. These are
            classification gaps; blueprint fulfilment is a separate analysis and is not mixed in.
          </p>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <button className="btn btn-sm" type="button" onClick={exportCsv}>
            <Download size={13} /> Export these gaps (CSV)
          </button>
          <a className="btn btn-sm btn-ghost" href="#/reports">
            Excel reports
          </a>
        </div>
      </div>

      <StatStrip
        items={[
          { label: 'Gaps in this view', value: fmt(rows.length), note: `${fmt(dataset.gaps.length)} in the whole dataset` },
          { label: 'Zero-question chapters', value: fmt(byKind.get('empty_chapter') ?? 0), tone: (byKind.get('empty_chapter') ?? 0) > 0 ? 'bad' : 'ok' },
          { label: 'Difficulty shortfalls', value: fmt(byKind.get('difficulty') ?? 0) },
          { label: 'Type shortfalls', value: fmt(byKind.get('question_type') ?? 0) },
          { label: 'Cognitive shortfalls', value: fmt(byKind.get('cognitive') ?? 0) },
          { label: 'Empty subtopics', value: fmt(byKind.get('subtopic_empty') ?? 0) },
        ]}
      />

      <Panel title="Filter gaps">
        <div className="filters">
          <FilterSelect label="Subject" value={subject} options={subjects} onChange={(v) => { setSubject(v); setPage(1); }} />
          <FilterSelect label="Chapter" value={chapter} options={chapters} onChange={(v) => { setChapter(v); setPage(1); }} />
          <FilterSelect
            label="Gap kind"
            value={kind}
            options={Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label }))}
            onChange={(v) => { setKind(v); setPage(1); }}
          />
          <FilterSelect
            label="Dimension"
            value={dimension}
            options={[
              { value: 'difficulty', label: 'Difficulty' },
              { value: 'question_type', label: 'Question type' },
              { value: 'cognitive', label: 'Cognitive level' },
              { value: 'pair', label: 'Type × cognitive' },
              { value: 'subtopic', label: 'Subtopic' },
              { value: 'chapter', label: 'Chapter total' },
            ]}
            onChange={(v) => { setDimension(v); setPage(1); }}
          />
          <FilterSelect
            label="Status"
            value={status}
            anyLabel="All statuses"
            options={[
              { value: 'not_met', label: 'Target not met' },
              { value: 'unconfigured', label: 'Target not configured' },
            ]}
            onChange={(v) => { setStatus(v); setPage(1); }}
          />
          <div className="field field-wide">
            <label htmlFor="gap-q">Search</label>
            <div className="search">
              <Search size={14} />
              <input id="gap-q" className="input input-sm" value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} placeholder="chapter, classification" />
            </div>
          </div>
        </div>
      </Panel>

      <Panel title={`Gaps (${fmt(rows.length)})`} bodyClass="flush">
        {rows.length === 0 ? (
          <EmptyState title="No gaps match" body="Either this scope is fully covered or the filters exclude everything." icon={<Search size={16} />} />
        ) : (
          <>
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th className="sortable" onClick={() => toggle('chapter_code')}>
                      Chapter <SortMark active={sort?.key === 'chapter_code'} dir={sort?.dir ?? 'asc'} />
                    </th>
                    <th className="sortable" onClick={() => toggle('dimension')}>
                      Dimension <SortMark active={sort?.key === 'dimension'} dir={sort?.dir ?? 'asc'} />
                    </th>
                    <th>Classification</th>
                    <th className="num sortable" onClick={() => toggle('current')}>
                      Current <SortMark active={sort?.key === 'current'} dir={sort?.dir ?? 'asc'} />
                    </th>
                    <th className="num">Target</th>
                    <th className="num sortable" onClick={() => toggle('gap_qty')}>
                      Gap <SortMark active={sort?.key === 'gap_qty'} dir={sort?.dir ?? 'asc'} />
                    </th>
                    <th className="num">Coverage</th>
                    <th>Status</th>
                    <th>Kind</th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((g, i) => (
                    <tr key={`${g.chapter_code}-${g.dimension}-${g.classification}-${i}`} className={g.gap_kind === 'empty_chapter' ? 'row-empty' : undefined}>
                      <td>
                        <a className="linkish t-xs" href={`#/chapter?chapter=${g.chapter_code}`}>
                          {g.chapter ?? g.chapter_code}
                        </a>
                        <div className="t-2xs muted t-mono">{g.chapter_code}</div>
                      </td>
                      <td className="t-xs">{g.dimension}</td>
                      <td className="t-xs">{g.classification}</td>
                      <td className="num t-num">{fmt(g.current)}</td>
                      <td className="num">{g.target ?? <span className="muted">—</span>}</td>
                      <td className="num">{g.gap_qty == null ? <span className="muted">—</span> : <strong className="t-num">{fmt(g.gap_qty)}</strong>}</td>
                      <td className="num">{g.coverage_pct == null ? <span className="muted">—</span> : pct(g.coverage_pct)}</td>
                      <td>
                        <Badge tone={tone(g.status)}>{STATE_LABEL[g.status]}</Badge>
                      </td>
                      <td className="t-2xs muted">{KIND_LABEL[g.gap_kind]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={page} pageSize={pageSize} total={rows.length} onPage={setPage} onPageSize={(n) => { setPageSize(n); setPage(1); }} />
          </>
        )}
      </Panel>

      <Panel title="What this report cannot see" help="Honest scope statement, so the report is not mistaken for more than it is.">
        <ul className="bullet-list">
          <li>
            <strong>Duplicate questions.</strong> Duplicate detection needs question text and ids; the API returns neither.
          </li>
          <li>
            <strong>Per-question metadata defects.</strong> Missing difficulty / type / cognitive are reported where the
            aggregate shows them; individual question defects need the questions view.
          </li>
          <li>
            <strong>Question types that exist in the bank but not in a chapter.</strong> A type absent from a chapter has no
            row at all, so it appears as “0 of the type present in the scope” rather than as an invented target row.
          </li>
        </ul>
      </Panel>
    </div>
  );
}

function uniq(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))].sort();
}
