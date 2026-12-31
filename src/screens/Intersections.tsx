import { useMemo, useState } from 'react';
import {
  Badge,
  EmptyState,
  FilterSelect,
  Loading,
  Panel,
  SortMark,
  StatStrip,
  Tip,
  fmt,
  useSort,
} from '../components/ui';
import { useData } from '../data/DataProvider';
import { subjectLabel } from '../lib/normalize';
import { INTERSECTIONS, intersect, verifyAgainstMarginals, type IntersectDimension } from '../lib/intersections';
import type { RouterState } from '../router';
import { ArrowUpRight, CircleCheck, TriangleAlert } from 'lucide-react';

const DIM_LABEL: Record<IntersectDimension, string> = {
  difficulty: 'Difficulty',
  question_type: 'Question type',
  cognitive: 'Cognitive level',
  subtopic_id: 'Subtopic',
  marks: 'Marks',
};

/**
 * Exact intersection explorer.
 *
 * The multidimensional `subtopics` rows are grouped by the requested dimensions in SQL, which
 * means a cell is an exact joint count — not a product of two marginals. The distinction
 * matters: 45 analytical MCQs is a fact, whereas "45 application questions × 30% MCQ" is an
 * assumption. This screen only ever shows the former, and where the data cannot supply a
 * joint count the cell is left out instead of being estimated.
 */
export function Intersections({ router }: { router: RouterState }) {
  const { dataset, booting } = useData();
  const [dimKey, setDimKey] = useState(router.params.get('dims') ?? 'difficulty,question_type');
  const [chapter, setChapter] = useState(router.params.get('chapter') ?? '');
  const [page, setPage] = useState(1);

  const dims = useMemo(
    () => dimKey.split(',').filter(Boolean) as IntersectDimension[],
    [dimKey],
  );

  const cells = useMemo(
    () => (chapter ? dataset.cells.filter((c) => c.chapter_code === chapter) : dataset.cells),
    [dataset.cells, chapter],
  );

  const result = useMemo(() => intersect(cells, dims), [cells, dims]);
  const verify = useMemo(
    () => (dims.length >= 2 ? verifyAgainstMarginals(cells, dims) : { ok: true, problems: [] }),
    [cells, dims],
  );

  const chapters = useMemo(() => {
    const seen = new Map<string, number>();
    for (const c of dataset.cells) seen.set(c.chapter_code, (seen.get(c.chapter_code) ?? 0) + c.raw_rows);
    return [...seen.entries()]
      .sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))
      .map(([code, n]) => ({ value: code, label: code, count: n }));
  }, [dataset.cells]);

  const { rows: sorted, sort, toggle } = useSort(
    result.cells.map((c) => ({ ...c.key, current: c.current, eligible: c.eligible, _total: c.current })),
    { key: '_total', dir: 'desc' },
  );

  const PER = 50;
  const shown = sorted.slice(0, page * PER);

  if (booting) return <Loading label="Grouping exact intersections" />;

  return (
    <div className="page">
      <StatStrip
        items={[
          { label: 'Cells returned', value: fmt(result.total === 0 ? 0 : sorted.length), note: 'non-empty joint groups only' },
          { label: 'Questions in scope', value: fmt(result.total), note: chapter || 'whole bank' },
          {
            label: 'Eligible in scope',
            value: result.total === 0 ? '—' : fmt(result.eligible),
            note: result.total === 0 ? 'no rows' : `${((result.eligible / result.total) * 100).toFixed(1)}% of scope`,
          },
          { label: 'Dimensions', value: String(dims.length), note: dims.map((d) => DIM_LABEL[d]).join(' × ') },
          {
            label: 'Marginal check',
            value: result.total === 0 ? '—' : verify.ok ? 'consistent' : `${verify.problems.length} mismatch`,
            tone: result.total === 0 ? 'default' : verify.ok ? 'ok' : 'bad',
            note: 'cells re-summed against the row total',
            help: 'Each joint cell is added back up per dimension and compared with the chapter total. A mismatch would mean the grouping is not a partition.',
          },
        ]}
      />

      <Panel
        title="Choose the intersection"
        help="These are the groupings the backend can return exactly. Anything not in this list has no exact joint count in the current payload."
      >
        <div className="row wrap" style={{ gap: 8 }}>
          {INTERSECTIONS.map((i) => {
            const key = i.dims.join(',');
            const active = key === dimKey;
            return (
              <button
                key={key}
                type="button"
                className={`btn btn-sm${active ? ' btn-primary' : ''}`}
                onClick={() => {
                  setDimKey(key);
                  setPage(1);
                }}
                title={i.why}
              >
                {i.label}
              </button>
            );
          })}
        </div>
        <div className="row wrap" style={{ gap: 12, marginTop: 14 }}>
          <FilterSelect
            label="Chapter"
            value={chapter}
            options={chapters}
            onChange={(v) => {
              setChapter(v);
              setPage(1);
            }}
            anyLabel="Whole bank"
          />
          <div className="field">
            <span className="muted t-2xs" style={{ maxWidth: '60ch' }}>
              {INTERSECTIONS.find((i) => i.dims.join(',') === dimKey)?.why ?? 'A custom combination of dimensions.'}
            </span>
          </div>
        </div>
      </Panel>

      <Panel
        title={`Exact cells — ${dims.map((d) => DIM_LABEL[d]).join(' × ')}`}
        help="One row per observed combination. Empty combinations are omitted because the database does not report them as zero."
        actions={
          result.total === 0 ? null : verify.ok ? (
            <Badge tone="ok">
              <CircleCheck size={11} /> marginals agree
            </Badge>
          ) : (
            <Tip text={verify.problems.slice(0, 4).join(' · ')}>
              <Badge tone="bad">
                <TriangleAlert size={11} /> {verify.problems.length} mismatch
              </Badge>
            </Tip>
          )
        }
      >
        {result.total === 0 ? (
          <EmptyState
            title="This combination has no data"
            body="No row in the multidimensional payload carries all of these dimensions at once. Nothing is estimated to fill the gap."
          />
        ) : (
          <>
            <div className="table-wrap">
              <table className="table data">
                <thead>
                  <tr>
                    {dims.map((d) => (
                      <th key={d}>{DIM_LABEL[d]}</th>
                    ))}
                    <th className="t-num">
                      <button className="th-sort" type="button" onClick={() => toggle('_total')}>
                        Questions <SortMark active={sort?.key === '_total'} dir={sort?.dir ?? 'desc'} />
                      </button>
                    </th>
                    <th className="t-num">Eligible</th>
                    <th className="t-num">Share</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r, i) => (
                    <tr key={i}>
                      {dims.map((d) => (
                        <td key={d} className="t-xs">
                          {String((r as Record<string, unknown>)[d] ?? '') || <span className="muted">not recorded</span>}
                        </td>
                      ))}
                      <td className="t-num">{fmt(r.current)}</td>
                      <td className="t-num">{fmt(r.eligible)}</td>
                      <td className="t-num t-2xs muted">{((r.current / (result.total || 1)) * 100).toFixed(1)}%</td>
                      <td className="t-right">
                        {chapter ? (
                          <a className="btn btn-xs btn-ghost" href={router.href('bank', { chapter })}>
                            Questions <ArrowUpRight size={12} />
                          </a>
                        ) : (
                          <span className="t-2xs muted">pick a chapter to drill</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {sorted.length > shown.length && (
              <div className="row" style={{ justifyContent: 'center', marginTop: 12 }}>
                <button className="btn btn-sm" type="button" onClick={() => setPage((p) => p + 1)}>
                  Show {Math.min(PER, sorted.length - shown.length)} more
                </button>
              </div>
            )}
          </>
        )}
      </Panel>
    </div>
  );
}

/** Database Diagnostics: what each view actually returned, and what that means. */
export function Diagnostics({ router }: { router: RouterState }) {
  const { views, dataset, booting, dataSource, snapshot, transport, reloadView, load } = useData();

  const rows = useMemo(
    () =>
      Object.entries(views).map(([name, v]) => ({
        name,
        status: v.status,
        rows: v.rows ?? (Array.isArray(v.data) ? v.data.length : null),
        declared: v.declared ?? null,
        truncated: v.truncated ?? false,
        error: v.error,
        loadedAt: v.loadedAt ?? null,
      })),
    [views],
  );

  const { rows: sorted, sort, toggle } = useSort(rows, { key: 'name', dir: 'asc' });

  if (booting) return <Loading label="Probing the backend views" />;

  const failing = rows.filter((r) => r.status === 'error');
  const truncated = rows.filter((r) => r.truncated);

  return (
    <div className="page">
      <StatStrip
        items={[
          { label: 'Views probed', value: fmt(rows.length) },
          { label: 'Answered', value: fmt(rows.filter((r) => r.status === 'ready').length), tone: 'ok' },
          { label: 'Failed', value: fmt(failing.length), tone: failing.length ? 'bad' : 'ok', note: failing.map((f) => f.name).join(', ') || 'none' },
          { label: 'Truncated', value: fmt(truncated.length), tone: truncated.length ? 'warn' : 'ok', note: 'absence not asserted from these' },
          { label: 'Data source', value: dataSource, note: dataSource === 'live' ? 'endpoint answered' : 'capture in use' },
          {
            label: 'Snapshot',
            value: snapshot?.generated_at ? new Date(snapshot.generated_at).toISOString().slice(0, 10) : 'none',
            note: snapshot?.endpoint ?? '',
          },
        ]}
      />

      {transport && (!transport.reachable || transport.corsBlocked) && (
        <Panel title="Transport">
          <div className="t-xs">
            <div>
              <strong>Endpoint:</strong> <span className="t-mono">{transport.url}</span>
            </div>
            <div>
              <strong>Reachable:</strong> {transport.reachable ? 'yes' : 'no'} · <strong>CORS-blocked:</strong>{' '}
              {transport.corsBlocked ? 'yes' : 'no'}
            </div>
            <p className="t-2xs muted" style={{ marginTop: 6 }}>
              The backend answered but the browser could not read it. Requests must go through the local proxy
              (<span className="t-mono">node scripts/serve.mjs 5173</span>) or n8n must send{' '}
              <span className="t-mono">Access-Control-Allow-Origin</span>.
            </p>
          </div>
        </Panel>
      )}

      <Panel
        title="View health"
        help="Every registered view the app requests, with the row count it actually returned. A failed view leaves its panels empty — it is never filled with snapshot data silently."
        actions={
          <button className="btn btn-sm" type="button" onClick={() => void load({ force: true })}>
            Re-run all views
          </button>
        }
      >
        <div className="table-wrap">
          <table className="table data">
            <thead>
              <tr>
                <th>
                  <button className="th-sort" type="button" onClick={() => toggle('name')}>
                    View <SortMark active={sort?.key === 'name'} dir={sort?.dir ?? 'asc'} />
                  </button>
                </th>
                <th>Status</th>
                <th className="t-num">Rows</th>
                <th className="t-num">Declared</th>
                <th>Truncated</th>
                <th>Error</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {sorted.map((r) => (
                <tr key={r.name}>
                  <td className="t-mono t-xs">{r.name}</td>
                  <td>
                    <Badge tone={r.status === 'ready' ? 'ok' : r.status === 'error' ? 'bad' : 'neutral'}>{r.status}</Badge>
                  </td>
                  <td className="t-num">{r.rows == null ? <span className="muted">—</span> : fmt(r.rows)}</td>
                  <td className="t-num">{r.declared == null ? <span className="muted">—</span> : fmt(r.declared)}</td>
                  <td>{r.truncated ? <Badge tone="warn">yes</Badge> : <span className="muted t-2xs">no</span>}</td>
                  <td className="t-2xs muted" style={{ maxWidth: 380 }}>
                    {r.error ?? ''}
                  </td>
                  <td className="t-right">
                    <button className="btn btn-xs btn-ghost" type="button" onClick={() => void reloadView(r.name)}>
                      Retry
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel
        title="What the app can and cannot prove from this data"
        help="Written down so a number is never mistaken for something the payload does not support."
      >
        <div className="table-wrap">
          <table className="table data">
            <thead>
              <tr>
                <th>Claim</th>
                <th>Status</th>
                <th>Evidence</th>
              </tr>
            </thead>
            <tbody>
              {[
                {
                  claim: 'Exact joint counts across difficulty × type × cognitive × subtopic × marks',
                  ok: dataset.cells.length > 0,
                  evidence: `${fmt(dataset.cells.length)} multidimensional rows from the subtopics view`,
                },
                {
                  claim: 'Chapter master reconciled against the bank',
                  ok: views.chapters?.status === 'ready',
                  evidence: `${fmt(dataset.master.stats.master_rows)} master rows, ${fmt(dataset.master.stats.bank_chapters)} bank codes`,
                },
                {
                  claim: 'Why each ineligible question is ineligible',
                  ok: views.status_breakdown?.status === 'ready',
                  evidence: datasets(dataset.statusVocab.blocking),
                },
                {
                  claim: 'Duplicate texts',
                  ok: views.duplicates?.status === 'ready',
                  evidence: `${fmt(dataset.duplicates.groups.length)} groups — heuristic, not a proof of duplication`,
                },
                {
                  claim: 'Per-question data (individual rows from the question view)',
                  ok: views.questions?.status === 'ready',
                  evidence:
                    views.questions?.status === 'ready'
                      ? 'question view answered'
                      : 'the question view returns no rows — per-question drill-down is unavailable, not empty',
                },
                {
                  claim: 'Blueprint slot fulfilment',
                  ok: views.blueprint?.status === 'ready',
                  evidence: 'kept separate from classification coverage everywhere in the app',
                },
              ].map((c) => (
                <tr key={c.claim}>
                  <td className="t-xs">{c.claim}</td>
                  <td>
                    {c.ok ? <Badge tone="ok">supported</Badge> : <Badge tone="bad">not available</Badge>}
                  </td>
                  <td className="t-2xs muted">{c.evidence}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title="Datasets in memory" help="Row counts as held by the app right now.">
        <div className="table-wrap">
          <table className="table data">
            <thead>
              <tr>
                <th>Dataset</th>
                <th className="t-num">Rows</th>
              </tr>
            </thead>
            <tbody>
              {[
                ['summary rows', views.summary],
                ['subtopic cells', views.subtopics],
                ['status rows', views.status_breakdown],
                ['data-quality rows', views.data_quality],
                ['chapter master rows', views.chapters],
                ['duplicate groups', views.duplicates],
              ].map(([label, v]) => {
                const st = v as { status?: string; rows?: number; data?: unknown } | undefined;
                return (
                  <tr key={label as string}>
                    <td className="t-xs">{label as string}</td>
                    <td className="t-num">
                      {st?.status === 'ready' ? fmt(st.rows ?? (Array.isArray(st.data) ? st.data.length : 0)) : <span className="muted">unavailable</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>

      <p className="t-2xs muted">
        Read-only surface. Nothing on this page writes to the database —{' '}
        <a href={router.href('settings')}>the API contract</a> lists every view and its shape.
      </p>
    </div>
  );
}

function datasets(blocking: string[]): string {
  return blocking.length ? `blocking statuses: ${blocking.join(', ')}` : 'no status falls entirely outside the rule';
}
