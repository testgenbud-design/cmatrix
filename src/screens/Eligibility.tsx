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
import { EligibilitySection } from '../components/Eligibility';
import { useData } from '../data/DataProvider';
import { ELIGIBILITY_RULE, type EligibilityRow } from '../lib/eligibility';
import { subjectLabel } from '../lib/normalize';
import { downloadCsv } from '../lib/download';
import type { RouterState } from '../router';

/**
 * Ineligibility by chapter, in full.
 *
 * Answers one question — why a stored question does not count — from backend counts
 * only, and links into the cells behind each chapter's number.
 */
export function Eligibility({ router }: { router: RouterState }) {
  const { dataset } = useData();
  const [subject, setSubject] = useState(router.params.get('subject') ?? '');
  const [scope, setScope] = useState(router.params.get('scope') ?? 'affected');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  const subjects = useMemo(
    () => [...new Set(dataset.eligibility.map((r) => r.subject_code ?? '').filter(Boolean))].sort().map((v) => ({ value: v, label: subjectLabel(v) })),
    [dataset.eligibility],
  );

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return dataset.eligibility.filter((r) => {
      if (subject && r.subject_code !== subject) return false;
      if (scope === 'affected' && r.ineligible === 0) return false;
      if (scope === 'all_ineligible' && r.ineligible !== r.total) return false;
      if (q && !`${r.chapter ?? ''} ${r.chapter_code}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [dataset.eligibility, subject, scope, query]);

  const { rows: sorted, sort, toggle } = useSort<Record<string, unknown>>(
    rows as unknown as Array<Record<string, unknown>>,
    { key: 'ineligible', dir: 'desc' },
  );
  const pageRows = sorted.slice((page - 1) * pageSize, page * pageSize) as unknown as EligibilityRow[];

  const totals = useMemo(() => {
    const total = rows.reduce((a, r) => a + r.total, 0);
    const ineligible = rows.reduce((a, r) => a + r.ineligible, 0);
    return {
      chapters: rows.length,
      total,
      ineligible,
      status_blocked: rows.reduce((a, r) => a + r.status_blocked, 0),
      answer_missing: rows.reduce((a, r) => a + r.answer_missing, 0),
      fully: rows.filter((r) => r.total > 0 && r.ineligible === r.total).length,
    };
  }, [rows]);

  function exportCsv() {
    const header = [
      'Subject Code',
      'Chapter Code',
      'Chapter Name',
      'Total Questions',
      'Eligible',
      'Ineligible',
      'Blocked: status outside usable set',
      'Blocked: no answer stored',
      'Eligibility Rule',
      'Reconciles',
      'Ineligible %',
    ];
    const body = (sorted as unknown as EligibilityRow[]).map((r) => [
      r.subject_code ?? '',
      r.chapter_code,
      r.chapter ?? '',
      r.total,
      r.eligible,
      r.ineligible,
      r.status_blocked,
      r.answer_missing,
      `status IN (${ELIGIBILITY_RULE.statuses.join('/')}) AND answer present`,
      r.reconciles ? 'yes' : 'NO',
      r.total ? Math.round((r.ineligible / r.total) * 1000) / 10 : 0,
    ]);
    downloadCsv('mytst-ineligible-reasons-by-chapter', [header, ...(body as Array<Array<string | number>>)]);
  }

  return (
    <div className="stack" style={{ gap: 'var(--sp-5)' }}>
      <div className="page-head">
        <div>
          <h1 className="t-title">Why questions are ineligible</h1>
          <p className="t-sm muted" style={{ maxWidth: '86ch' }}>
            An ineligible question is still stored, still counted in coverage and still visible — it simply does not pass
            the backend's eligibility rule. The rule has exactly two halves, and the backend reports the counts needed to
            separate them per chapter, so this page can say which half blocked each chapter rather than guessing.
          </p>
        </div>
        <button className="btn btn-sm" type="button" onClick={exportCsv}>
          <Download size={13} /> Export (CSV)
        </button>
      </div>

      <StatStrip
        items={[
          { label: 'Chapters in view', value: fmt(totals.chapters) },
          { label: 'Questions', value: fmt(totals.total) },
          { label: 'Ineligible', value: fmt(totals.ineligible), tone: totals.ineligible ? 'warn' : 'ok', note: totals.total ? pct((totals.ineligible / totals.total) * 100) : '—' },
          { label: 'Blocked by status', value: fmt(totals.status_blocked), note: 'outside {valid, approved, imported}' },
          { label: 'Blocked by missing answer', value: fmt(totals.answer_missing) },
          { label: 'Chapters 100% ineligible', value: fmt(totals.fully), tone: totals.fully ? 'warn' : 'default' },
        ]}
      />

      <EligibilitySection
        totals={dataset.eligibilityTotals}
        rows={dataset.eligibility}
        flags={dataset.eligibilityFlags}
        crossCheck={dataset.needsReviewCrossCheck}
        router={router}
        compact
      />

      <Panel title="Filter chapters">
        <div className="filters">
          <div className="field field-wide">
            <label htmlFor="elig-q">Search</label>
            <div className="search">
              <Search size={14} />
              <input
                id="elig-q"
                className="input input-sm"
                value={query}
                placeholder="chapter name or code"
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(1);
                }}
              />
            </div>
          </div>
          <FilterSelect label="Subject" value={subject} options={subjects} onChange={(v) => { setSubject(v); setPage(1); }} />
          <FilterSelect
            label="Show"
            value={scope}
            anyLabel="Every chapter"
            options={[
              { value: 'affected', label: 'Only chapters with ineligible questions' },
              { value: 'all_ineligible', label: 'Only fully ineligible chapters' },
            ]}
            onChange={(v) => { setScope(v); setPage(1); }}
          />
        </div>
      </Panel>

      <Panel title={`Chapters (${fmt(rows.length)})`} bodyClass="flush">
        {rows.length === 0 ? (
          <EmptyState title="No chapters match" body="Every question in this scope passes the eligibility rule." />
        ) : (
          <>
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th className="sortable" onClick={() => toggle('chapter_code')}>
                      Chapter <SortMark active={sort?.key === 'chapter_code'} dir={sort?.dir ?? 'asc'} />
                    </th>
                    <th className="num sortable" onClick={() => toggle('total')}>
                      Questions <SortMark active={sort?.key === 'total'} dir={sort?.dir ?? 'asc'} />
                    </th>
                    <th className="num">Eligible</th>
                    <th className="num sortable" onClick={() => toggle('ineligible')}>
                      Ineligible <SortMark active={sort?.key === 'ineligible'} dir={sort?.dir ?? 'asc'} />
                    </th>
                    <th className="num">By status</th>
                    <th className="num">By missing answer</th>
                    <th className="num">Share</th>
                    <th>Reason</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((r) => {
                    const reason =
                      r.answer_missing === 0 && r.status_blocked > 0
                        ? 'status only'
                        : r.status_blocked === 0 && r.answer_missing > 0
                          ? 'missing answer only'
                          : 'both';
                    return (
                      <tr key={r.chapter_code} className={r.total > 0 && r.ineligible === r.total ? 'row-empty' : undefined}>
                        <td>
                          <a className="linkish t-xs" href={`#/chapter?chapter=${r.chapter_code}`}>
                            {r.chapter ?? r.chapter_code}
                          </a>
                          <div className="t-2xs muted t-mono">{r.chapter_code}</div>
                        </td>
                        <td className="num t-num">{fmt(r.total)}</td>
                        <td className="num t-num">{fmt(r.eligible)}</td>
                        <td className="num">
                          <strong className="t-num">{fmt(r.ineligible)}</strong>
                        </td>
                        <td className="num t-num">{fmt(r.status_blocked)}</td>
                        <td className="num t-num">{r.answer_missing ? fmt(r.answer_missing) : <span className="muted">0</span>}</td>
                        <td className="num">{r.total ? pct((r.ineligible / r.total) * 100) : '—'}</td>
                        <td>
                          <Badge tone={r.ineligible === 0 ? 'ok' : 'warn'}>{r.ineligible === 0 ? 'eligible' : reason}</Badge>
                        </td>
                        <td className="tight">
                          <a className="btn btn-sm btn-ghost" href={router.href('bank', { chapter: r.chapter_code, elig: 'none' })}>
                            Cells
                          </a>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination page={page} pageSize={pageSize} total={rows.length} onPage={setPage} onPageSize={(n) => { setPageSize(n); setPage(1); }} />
          </>
        )}
      </Panel>
    </div>
  );
}
