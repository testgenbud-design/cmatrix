import { useMemo, useState } from 'react';
import {
  Badge,
  Bar,
  EmptyState,
  FilterSelect,
  Pagination,
  Panel,
  StatStrip,
  Tip,
  fmt,
  pct,
  useSort,
  SortMark,
} from '../components/ui';
import { useData } from '../data/DataProvider';
import { cognitiveLabel, type ChapterCoverage, type DimensionRow } from '../lib/dimensions';
import { STATE_LABEL, type TargetState } from '../lib/targets';
import { subjectLabel } from '../lib/normalize';
import type { RouterState } from '../router';
import { ChevronRight, Search } from 'lucide-react';
export function stateTone(state: TargetState): 'ok' | 'warn' | 'neutral' | 'bad' {
  if (state === 'met') return 'ok';
  if (state === 'not_met') return 'warn';
  if (state === 'not_applicable') return 'neutral';
  return 'neutral';
}
export function StateBadge({ state }: { state: TargetState }) {
  return <Badge tone={stateTone(state)}>{STATE_LABEL[state]}</Badge>;
}
/** A coverage cell that drills into the question list for its own category. */
export function DrillCell({
  row,
  chapter,
  router,
  suffix,
}: {
  row: DimensionRow;
  chapter: string;
  router: RouterState;
  suffix?: string;
}) {
  const params: Record<string, string | number> = { chapter, ...row.filter };
  const href = router.href('bank', params);
  return (
    <a className="drill" href={href} title={`Open the ${row.current} question${row.current === 1 ? '' : 's'} in ${row.category}`}>
      <span className="t-num">{fmt(row.current)}</span>
      {suffix && <span className="t-2xs muted">{suffix}</span>}
    </a>
  );
}
/**
 * Name the single worst gap cell for a chapter — type, marks and difficulty.
 *
 * A bare "largest gap" number tells the reader a chapter is short but not what to write. This
 * returns the format itself so the table answers the only question that matters: short of what?
 */
function largestGapCell(c: ChapterCoverage): string {
  let best: { label: string; deficit: number } | null = null;
  for (const row of c.question_type) {
    const deficit = row.evaluation.gap ?? 0;
    if (deficit <= 0) continue;
    const marks = typeof row.filter?.marks === 'string' ? row.filter.marks : undefined;
    const label = marks ? `${row.category} ${marks}m` : row.category;
    if (!best || deficit > best.deficit) best = { label, deficit: deficit };
  }
  return best ? `short: ${best.label} (${best.deficit})` : 'unattributed';
}

export function Chapters({ router }: { router: RouterState }) {
  const { dataset, bank, generatedAt } = useData();
  const [subject, setSubject] = useState<string>(router.params.get('subject') ?? '');
  const [query, setQuery] = useState('');
  const [state, setState] = useState<string>('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const subjects = useMemo(() => {
    const seen = new Map<string, number>();
    for (const c of dataset.coverage) {
      const code = c.subject_code ?? '';
      if (!code) continue;
      seen.set(code, (seen.get(code) ?? 0) + 1);
    }
    return [...seen.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([code, n]) => ({ value: code, label: subjectLabel(code), count: n }));
  }, [dataset.coverage]);
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return dataset.coverage.filter((c) => {
      if (subject && c.subject_code !== subject) return false;
      if (q) {
        const hay = `${c.chapter_code} ${c.chapter ?? ''} ${c.subject_code ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (state === 'empty' && !c.empty) return false;
      if (state === 'complete' && (c.empty || c.rollup.not_met > 0 || c.rollup.configured === 0)) return false;
      if (state === 'incomplete' && (c.empty || c.rollup.not_met === 0)) return false;
      if (state === 'difficulty' && !c.difficulty.some((d) => d.evaluation.state === 'not_met')) return false;
      return true;
    });
  }, [dataset.coverage, subject, query, state]);
  const { sort: sortMaybe, toggle } = useSort<Record<string, unknown>>([], { key: 'gapSort', dir: 'desc' });
  const sort = sortMaybe ?? { key: 'gapSort', dir: 'desc' as const };
  const ordered = useMemo(() => {
    const value = (c: ChapterCoverage): number | string => {
      switch (sort.key) {
        case 'total':
          return c.total;
        case 'easy':
          return c.difficulty.find((d) => d.category === 'easy')?.current ?? 0;
        case 'medium':
          return c.difficulty.find((d) => d.category === 'medium')?.current ?? 0;
        case 'hard':
          return c.difficulty.find((d) => d.category === 'hard')?.current ?? 0;
        case 'met':
          return c.rollup.met;
        case 'not_met':
          return c.rollup.not_met;
        case 'chapter':
          return c.chapter ?? '';
        case 'code':
          return c.chapter_code;
        default:
          return c.empty ? Number.MAX_SAFE_INTEGER : c.rollup.worst_gap + c.rollup.not_met * 100;
      }
    };
    return [...rows].sort((a, b) => {
      const av = value(a);
      const bv = value(b);
      const cmp = typeof av === 'string' ? String(av).localeCompare(String(bv)) : Number(av) - Number(bv);
      return sort.dir === 'asc' ? cmp : -cmp;
    });
  }, [rows, sort]);
  const pageRows = useMemo(() => ordered.slice((page - 1) * pageSize, page * pageSize), [ordered, page, pageSize]);
  const scope = dataset.summary;
  const subjectRows = scope;
  return (
    <div className="stack" style={{ gap: 'var(--sp-5)' }}>
      <div className="page-head">
        <div>
          <h1 className="t-title">Chapters</h1>
          <p className="t-sm muted" style={{ maxWidth: '82ch' }}>
            Every chapter in the canonical chapter master, including chapters with no questions. Counts cover all
            questions regardless of approval status; eligibility is shown beside the total, never applied as a filter.
          </p>
        </div>
      </div>
      <StatStrip
        items={[
          { label: 'Chapters', value: fmt(scope.chapters), note: scope.chapters_empty ? `${fmt(scope.chapters_empty)} with zero questions` : 'all have at least one question' },
          { label: 'Questions (all statuses)', value: fmt(scope.questions), note: `${fmt(scope.eligible)} eligible` },
          { label: 'Chapters meeting every target', value: fmt(scope.chapters_complete), tone: 'ok' },
          { label: 'Chapters below target', value: fmt(scope.chapters_incomplete), tone: 'warn' },
          { label: 'Open gaps', value: fmt(scope.gaps), note: 'see Coverage gaps' },
        ]}
      />
      <Panel title="Filter chapters" help="Filters apply to the chapter list only; totals in the strip describe the whole dataset.">
        <div className="filters">
                    <FilterSelect label="Subject" value={subject} options={subjects} onChange={(v) => { setSubject(v); setPage(1); }} />
          <FilterSelect
            label="Coverage state"
            value={state}
            anyLabel="All chapters"
            options={[
              { value: 'incomplete', label: 'Below target' },
              { value: 'complete', label: 'Meeting every target' },
              { value: 'difficulty', label: 'Difficulty gap' },
              { value: 'empty', label: 'Zero questions' },
            ]}
            onChange={(v) => { setState(v); setPage(1); }}
          />
          <div className="field field-wide">
            <label htmlFor="chapter-q">Search</label>
            <div className="search">
              <Search size={14} />
              <input
                id="chapter-q"
                className="input input-sm"
                value={query}
                placeholder="chapter name or code"
                onChange={(e) => { setQuery(e.target.value); setPage(1); }}
              />
            </div>
          </div>
        </div>
      </Panel>
      <Panel
        title={`Chapter list (${ordered.length})`}
        help="Click a count to open exactly those questions. Click a row to open the chapter overview."
        bodyClass="flush"
      >
        {ordered.length === 0 ? (
          <EmptyState title="No chapters match" body="Clear the filters to see the full chapter master." icon={<Search size={16} />} />
        ) : (
          <>
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th className="sortable" onClick={() => toggle('chapter')}>
                      Chapter <SortMark active={sort.key === 'chapter'} dir={sort.dir} />
                    </th>
                    <th className="sortable" onClick={() => toggle('code')}>
                      Code <SortMark active={sort.key === 'code'} dir={sort.dir} />
                    </th>
                    <th className="num sortable" onClick={() => toggle('total')}>
                      Questions <SortMark active={sort.key === 'total'} dir={sort.dir} />
                    </th>
                    <th className="num sortable" onClick={() => toggle('easy')}>
                      Easy <SortMark active={sort.key === 'easy'} dir={sort.dir} />
                    </th>
                    <th className="num sortable" onClick={() => toggle('medium')}>
                      Medium <SortMark active={sort.key === 'medium'} dir={sort.dir} />
                    </th>
                    <th className="num sortable" onClick={() => toggle('hard')}>
                      Hard <SortMark active={sort.key === 'hard'} dir={sort.dir} />
                    </th>
                    <th>Targets</th>
                    <th className="num sortable" onClick={() => toggle('gapSort')}>
                      Largest gap <SortMark active={sort.key === 'gapSort'} dir={sort.dir} />
                      <div className="t-2xs muted" style={{ fontWeight: 400 }}>short of which type</div>
                    </th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((c) => (
                    <tr key={c.chapter_code} className={c.empty ? 'row-empty' : undefined}>
                      <td>
                        <a className="linkish" href={router.href('chapter', { chapter: c.chapter_code })}>
                          {c.chapter ?? c.chapter_code}
                        </a>
                        <div className="t-2xs muted">{c.subject_code ? subjectLabel(c.subject_code) : 'unknown subject'}</div>
                      </td>
                      <td className="t-mono t-2xs">{c.chapter_code}</td>
                      <td className="num">{c.empty ? <Badge tone="bad">0</Badge> : fmt(c.total)}</td>
                      {(['easy', 'medium', 'hard'] as const).map((d) => {
                        const row = c.difficulty.find((x) => x.category === d);
                        return (
                          <td className="num" key={d}>
                            {row ? <DrillCell row={row} chapter={c.chapter_code} router={router} /> : <span className="muted">—</span>}
                          </td>
                        );
                      })}
                      <td>
                        <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                          <Badge tone={c.rollup.not_met > 0 ? 'warn' : 'ok'}>
                            {c.rollup.met}/{c.rollup.configured} met
                          </Badge>
                          {c.rollup.unconfigured > 0 && <Badge tone="neutral">{c.rollup.unconfigured} unconfigured</Badge>}
                          {c.empty && <Badge tone="bad">no questions</Badge>}
                        </div>
                      </td>
                      <td className="num">
                        {c.rollup.worst_gap > 0 ? (
                          <>
                            <span className="t-num">{fmt(c.rollup.worst_gap)}</span>
                            <div className="t-2xs muted" style={{ fontWeight: 400 }} title="Largest single gap cell, named">
                              {largestGapCell(c)}
                            </div>
                          </>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td>
                        <a className="btn btn-sm btn-ghost btn-icon" href={router.href('chapter', { chapter: c.chapter_code })} aria-label={`Open ${c.chapter_code}`}>
                          <ChevronRight size={15} />
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={page} pageSize={pageSize} total={ordered.length} onPage={setPage} onPageSize={(n) => { setPageSize(n); setPage(1); }} />
          </>
        )}
      </Panel>
      <Panel title="How these numbers are made" help="Stated so no figure on this screen is mysterious.">
        <div className="kv">
          <div className="kv-row">
            <div className="kv-k">Counting unit</div>
            <div className="kv-v">{dataset.targets.counting.note}</div>
          </div>
          <div className="kv-row">
            <div className="kv-k">Status handling</div>
            <div className="kv-v">
              Every status is counted. Approval, rejection and staging are metadata; they never hide a question and never
              remove it from coverage.
            </div>
          </div>
          <div className="kv-row">
            <div className="kv-k">Targets in force</div>
            <div className="kv-v">
              difficulty {dataset.targets.difficulty.target ?? 'unconfigured'} · question type{' '}
              {dataset.targets.question_type.target ?? 'unconfigured'} · cognitive{' '}
              {dataset.targets.cognitive.target ?? 'unconfigured'} · type × cognitive{' '}
              {dataset.targets.pair.target ?? 'unconfigured'} · subtopic {dataset.targets.subtopic.target ?? 'unconfigured'}{' '}
              <a className="linkish" href="#/targets">
                change
              </a>
            </div>
          </div>
          <div className="kv-row">
            <div className="kv-k">Data as of</div>
            <div className="kv-v">{generatedAt ? new Date(generatedAt).toLocaleString() : 'unknown'}</div>
          </div>
        </div>
        <p className="t-2xs muted" style={{ marginTop: 8 }}>
          {fmt(bank.summary.length)} chapter rows in the bank summary feed the chapter universe; {fmt(bank.subtopics.length)}{' '}
          metadata cells feed the classifications.
        </p>
      </Panel>
    </div>
  );
}
/* ------------------------------------------------------------------ */
/* Small shared pieces used by the chapter detail screen              */
/* ------------------------------------------------------------------ */
export function TargetBar({ current, target, pctValue }: { current: number; target: number | null; pctValue: number | null }) {
  return (
    <div className="target-bar">
      <Bar value={current} max={Math.max(target ?? current, 1)} tone={target == null ? undefined : current >= target ? undefined : 'warn'} />
      <span className="t-2xs muted nowrap">{target == null ? 'no target' : pct(pctValue)}</span>
    </div>
  );
}
export function CognitiveName({ code }: { code: string }) {
  return (
    <span className="row" style={{ gap: 6 }}>
      <span>{cognitiveLabel(code)}</span>
      <span className="t-2xs muted t-mono">{code}</span>
    </span>
  );
}
export { Tip };
