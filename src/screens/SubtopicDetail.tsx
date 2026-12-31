import { useMemo } from 'react';
import {
  Badge,
  Bar,
  EmptyState,
  Loading,
  Panel,
  StatStrip,
  Tip,
  fmt,
} from '../components/ui';
import { useData } from '../data/DataProvider';
import { subjectLabel } from '../lib/normalize';
import { subtopicDistribution } from '../lib/subtopics';
import { STATE_LABEL, type TargetState } from '../lib/targets';
import { retrievalCapability } from '../lib/questions';
import type { RouterState } from '../router';
import { ArrowUpRight, Info, ShieldAlert } from 'lucide-react';

/**
 * Subtopic detail — the complete inspection page for one syllabus node.
 *
 * Every number is a link to the corresponding filtered question inventory, so an
 * operator can always get from "this subtopic looks thin" to the actual records.
 */
export function SubtopicDetail({ router }: { router: RouterState }) {
  const { dataset, bank, booting } = useData();
  const id = router.params.get('id') ?? '';

  const node = dataset.subtopics.byKey.get(id) ?? null;
  /**
   * Retrieval is chapter-scoped on the deployed backend: a chapter with <= 100 records is
   * fully retrievable, larger ones are partial. Either way the drill-through link is real,
   * so it is always offered — the explorer states the completeness of what it fetched.
   */
  const chapterTotals = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of bank.summary) m.set(r.chapter_code, (m.get(r.chapter_code) ?? 0) + (r.total ?? 0));
    return m;
  }, [bank.summary]);
  const chapterScopeTotal = node ? chapterTotals.get(node.chapter_code) ?? null : null;
  const questionsAvailable = Boolean(node);
  const capability = retrievalCapability(chapterScopeTotal);

  /** Defects recorded for this chapter — the finest grain the data_quality view offers. */
  const chapterDefects = node ? dataset.defectsFor(node.chapter_code) : null;
  const chapterCoverage = node ? dataset.byChapter.get(node.chapter_code) ?? null : null;
  const statusRows = node ? dataset.statusesFor(node.chapter_code) : [];
  const eligibility = node ? dataset.eligibility.find((e) => e.chapter_code === node.chapter_code) ?? null : null;

  /** Exact joint cells for this subtopic, straight from the payload. */
  const cells = useMemo(
    () => (node ? dataset.cells.filter((c) => c.subtopic_id === node.subtopic_id) : []),
    [dataset.cells, node],
  );

  const targets = dataset.targets;

  if (booting) return <Loading label="Loading subtopic" />;
  if (!id) {
    return <div className="page"><EmptyState title="No subtopic selected" body="Open a subtopic from the Subtopic Explorer." /></div>;
  }
  if (!node) {
    return (
      <div className="page">
        <EmptyState
          title={`Subtopic ${id} is not in the loaded payload`}
          body="Only subtopics present in the subtopics payload can be shown. Nothing is synthesised for an unknown id — if this id exists only in a blueprint it is not a question-bank node."
          action={<a className="btn btn-sm" href="#/subtopics">Back to Subtopic Explorer</a>}
        />
      </div>
    );
  }

  const q = (params: Record<string, string>) => router.href('question-explorer', { subtopic: node.subtopic_id, ...params });

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="t-2xs muted" style={{ marginBottom: 4 }}>
            <a href="#/subtopics">Subtopic Explorer</a> / {subjectLabel(node.subject_code ?? '')} /{' '}
            <a href={router.href('chapter', { chapter: node.chapter_code })}>{node.chapter_code}</a>
          </div>
          <h1 className="t-title">{node.subtopic ?? node.subtopic_id}</h1>
          <p className="t-sm muted">
            <span className="t-mono">{node.subtopic_id}</span>
            {node.topic && <> · topic: {node.topic}</>}
            {node.chapter && <> · {node.chapter}</>}
          </p>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <a className="btn btn-sm" href={q({})}>
            All questions <ArrowUpRight size={12} />
          </a>
          <a className="btn btn-sm btn-ghost" href={router.href('intersections', { chapter: node.chapter_code })}>
            Exact intersections
          </a>
        </div>
      </div>

      <StatStrip
        items={[
          { label: 'Questions', value: node.zero_questions ? '0' : fmt(node.total), tone: node.zero_questions ? 'bad' : 'default', note: node.zero_questions ? 'COVERAGE GAP' : 'in this subtopic' },
          { label: 'Eligible', value: fmt(node.eligible), tone: node.eligible > 0 ? 'ok' : 'warn', note: `${node.total ? ((node.eligible / node.total) * 100).toFixed(1) : '0.0'}% of node` },
          { label: 'Excluded', value: fmt(node.excluded), note: 'outside the eligibility rule' },
          { label: 'Distinct combinations', value: fmt(node.combinations.length), note: 'difficulty × type × cognitive × marks' },
          {
            label: 'Blueprint membership',
            value: 'unavailable',
            note: 'not in this payload',
            help: 'The subtopics payload carries no blueprint column. Membership is never inferred from syllabus membership, and absence is never treated as a defect.',
          },
        ]}
      />

      {node.zero_questions && (
        <div className="banner banner-bad" role="alert">
          <ShieldAlert size={15} style={{ flex: 'none', marginTop: 2 }} />
          <div>
            <strong className="t-xs">This subtopic has zero questions.</strong>
            <p className="t-2xs" style={{ marginTop: 4 }}>
              It is a genuine coverage gap, not a missing record. It remains part of syllabus coverage regardless of whether
              it appears in the current examination blueprint.
            </p>
          </div>
        </div>
      )}

      {node.chapter_code_aggregates && (
        <div className="banner banner-warn">
          <Info size={14} style={{ flex: 'none', marginTop: 2 }} />
          <div className="t-2xs">
            Chapter code <span className="t-mono">{node.chapter_code}</span> carries {node.chapter_names.length} chapter names
            ({node.chapter_names.slice(0, 4).join(' · ')}
            {node.chapter_names.length > 4 ? ' …' : ''}). The code is the identity; the extra names are reported, never merged.
            Subtopic-level attribution is unaffected.
          </div>
        </div>
      )}

      <div className="report-grid">
        {(['difficulty', 'question_type', 'cognitive', 'marks'] as const).map((dim) => {
          const dist = subtopicDistribution(node, dim);
          const max = Math.max(1, ...dist.map((d) => d.n));
          return (
            <Panel key={dim} title={dim === 'question_type' ? 'Question types' : dim === 'cognitive' ? 'Cognitive levels' : dim[0].toUpperCase() + dim.slice(1)} help="Exact counts from the joint rows of this subtopic.">
              {dist.length === 0 ? (
                <EmptyState title="No rows" body="This node has no recorded values for this dimension." />
              ) : (
                <div className="stack" style={{ gap: 6 }}>
                  {dist.map((d) => (
                    <div key={d.value} className="row" style={{ gap: 8 }}>
                      <a className="t-xs t-mono" href={q({ [dim === 'cognitive' ? 'cognitive' : dim]: d.value })} style={{ width: 110, flex: 'none', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={d.value}>
                        {d.value}
                      </a>
                      <div style={{ flex: 1 }}><Bar value={d.n} max={max} /></div>
                      <span className="t-num t-xs" style={{ width: 64, textAlign: 'right' }}>{fmt(d.n)}</span>
                      <span className="t-2xs muted t-num" style={{ width: 46, textAlign: 'right' }}>{d.share}%</span>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          );
        })}
      </div>

      <Panel
        title="Exact classification intersections"
        help="Each row is a combination the database returned whole. Nothing here is the product of two marginals."
        bodyClass="tight"
      >
        {node.combinations.length === 0 ? (
          <EmptyState title="No combinations" body="This subtopic has no question rows." />
        ) : (
          <div className="table-wrap">
            <table className="table data">
              <thead>
                <tr>
                  <th>Difficulty</th>
                  <th>Question type</th>
                  <th>Cognitive</th>
                  <th>Marks</th>
                  <th className="t-num">Questions</th>
                  <th className="t-num">Eligible</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {node.combinations.map((c, i) => (
                  <tr key={i}>
                    <td className="t-xs">{c.difficulty ?? <span className="muted">not recorded</span>}</td>
                    <td className="t-xs t-mono">{c.question_type ?? <span className="muted">—</span>}</td>
                    <td className="t-xs t-mono">{c.cognitive ?? <span className="muted">—</span>}</td>
                    <td className="t-num">{c.marks ?? <span className="muted">—</span>}</td>
                    <td className="t-num">{fmt(c.n)}</td>
                    <td className="t-num">{fmt(c.eligible)}</td>
                    <td className="t-right">
                      <a
                        className="btn btn-xs btn-ghost"
                        href={q({
                          ...(c.difficulty ? { difficulty: c.difficulty } : {}),
                          ...(c.question_type ? { question_type: c.question_type } : {}),
                          ...(c.cognitive ? { cognitive: c.cognitive } : {}),
                          ...(c.marks ? { marks: c.marks } : {}),
                        })}
                      >
                        Questions
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <div className="report-grid">
        <Panel title="Status distribution" help="Read at chapter level: the status_breakdown view is aggregated per chapter, so these counts are not attributable to one subtopic. Shown with that caveat rather than split by guesswork.">
          {statusRows.length === 0 ? (
            <EmptyState title="No status rows for this chapter" body="status_breakdown returned nothing for this chapter code." />
          ) : (
            <div className="stack" style={{ gap: 6 }}>
              {statusRows.map((s) => (
                <div key={s.status} className="row" style={{ gap: 8 }}>
                  <span className="t-xs t-mono" style={{ width: 110, flex: 'none' }}>{s.status || '(blank)'}</span>
                  <span className="t-num t-xs" style={{ width: 64, textAlign: 'right' }}>{fmt(s.total)}</span>
                  <span className="grow" />
                  {s.usable > 0 ? <Badge tone="ok">eligible</Badge> : <Badge tone="warn">excluded</Badge>}
                </div>
              ))}
            </div>
          )}
          <p className="t-2xs muted" style={{ marginTop: 8 }}>
            Chapter-level, because status is not reported per subtopic. Total for the chapter:{' '}
            <strong>{fmt(statusRows.reduce((a, s) => a + s.total, 0))}</strong>.
          </p>
        </Panel>

        <Panel title="Metadata defects" help="Also chapter-level. The data_quality view counts defects per chapter, not per subtopic.">
          {!chapterDefects ? (
            <EmptyState title="No quality row for this chapter" body="The data_quality view returned nothing for this chapter code." />
          ) : (
            <div className="stack" style={{ gap: 5 }}>
              {chapterDefects.filter((d) => d.count > 0).length === 0 ? (
                <div className="t-xs muted">No defects recorded for this chapter.</div>
              ) : (
                chapterDefects
                  .filter((d) => d.count > 0)
                  .map((d) => (
                    <div key={d.key} className="row" style={{ gap: 8 }}>
                      <span className="t-xs" style={{ flex: 1 }}>{d.label}</span>
                      <span className="t-num t-xs">{fmt(d.count)}</span>
                      {d.affectsEligibility ? <Badge tone="bad">affects eligibility</Badge> : <Badge tone="neutral">no eligibility impact</Badge>}
                    </div>
                  ))
              )}
            </div>
          )}
        </Panel>
      </div>

      <Panel
        title="Configured targets and remaining gap"
        help="Targets come from the configured coverage rules, not from a blueprint. A target of “not configured” is shown as such — never treated as zero."
      >
        {!chapterCoverage ? (
          <EmptyState title="No coverage computation for this chapter" body="Coverage is computed per chapter from the classification cells." />
        ) : (
          <div className="table-wrap">
            <table className="table data">
              <thead>
                <tr>
                  <th>Dimension</th>
                  <th className="t-num">Current</th>
                  <th className="t-num">Target</th>
                  <th className="t-num">Gap</th>
                  <th>State</th>
                </tr>
              </thead>
              <tbody>
                {[
                  ...chapterCoverage.difficulty.map((d) => ({ dim: 'Difficulty', cat: d.category, ...d })),
                  ...chapterCoverage.question_type.map((d) => ({ dim: 'Question type', cat: d.category, ...d })),
                  ...chapterCoverage.cognitive.map((d) => ({ dim: 'Cognitive', cat: d.category, ...d })),
                ].map((r, i) => (
                  <tr key={`${r.dim}-${r.cat}-${i}`}>
                    <td className="t-xs">{r.dim}: <span className="t-mono">{r.cat}</span></td>
                    <td className="t-num">{fmt(r.current)}</td>
                    <td className="t-num">{r.evaluation.target == null ? <span className="muted">not configured</span> : fmt(r.evaluation.target)}</td>
                    <td className="t-num">{r.evaluation.gap == null ? <span className="muted">—</span> : fmt(Math.max(0, r.evaluation.gap))}</td>
                    <td>
                      <Badge tone={targetTone(r.evaluation.state)}>{STATE_LABEL[r.evaluation.state as TargetState] ?? r.evaluation.state}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="t-2xs muted" style={{ marginTop: 8 }}>
          These are <strong>chapter-level</strong> targets — the configured rule set has no per-subtopic target, so no
          subtopic-level target is invented here. Configure targets in <a href="#/targets">Targets</a>.
        </p>
      </Panel>

      <Panel
        title="Individual questions"
        help="Retrieval is per chapter on the deployed backend; the explorer states exactly how much of the chapter it could fetch."
        actions={
          questionsAvailable ? (
            <a className="btn btn-sm" href={q({})}>
              Open in Question Explorer <ArrowUpRight size={12} />
            </a>
          ) : null
        }
      >
        {questionsAvailable ? (
          <div className="t-xs">
            Individual records for this subtopic live in chapter{' '}
            <span className="t-mono">{node?.chapter_code}</span> ({chapterScopeTotal == null ? 'total unknown' : `${chapterScopeTotal.toLocaleString()} records in the chapter`}).
            {' '}The Question Explorer fetches that chapter and filters it to this subtopic. {capability.complete
              ? 'The whole chapter fits in one call, so the filtered set is complete.'
              : `The chapter exceeds the deployed cap of 100 rows per call, so the filtered set is only the reachable subset — reported as PARTIAL, never as a total.`}
          </div>
        ) : (
          <div className="banner banner-warn">
            <ShieldAlert size={14} style={{ flex: 'none', marginTop: 2 }} />
            <div className="t-2xs">
              <strong>Per-question retrieval is unavailable</strong> — the deployed <span className="t-mono">?view=questions</span>{' '}
              returns 0 rows. The counts above come from the aggregate views and are unaffected, but the individual records
              behind them cannot yet be listed. See <a href="#/questions">Question Explorer</a> for the fix.
            </div>
          </div>
        )}
      </Panel>

      <p className="t-2xs muted">
        Read-only. <Tip text="Every figure on this page is summed from exact joint rows in the subtopics payload."><span>Counting rule</span></Tip>:{' '}
        {fmt(cells.length)} joint rows for this subtopic sum to {fmt(node.total)} questions and {fmt(node.eligible)} eligible.{' '}
        Chapter-level figures (status, defects, targets) are labelled as such above.
      </p>
    </div>
  );
}

function targetTone(state: string): 'ok' | 'warn' | 'neutral' | 'bad' {
  if (state === 'met') return 'ok';
  if (state === 'not_met') return 'warn';
  return 'neutral';
}

export { eligibilityNoop };
function eligibilityNoop() {
  /* placeholder keeps the import list honest if eligibility is added later */
}
