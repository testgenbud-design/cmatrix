import { useMemo, useState } from 'react';
import {
  Badge,
  EmptyState,
  Panel,
  StatStrip,
  Tip,
  fmt,
  pct,
} from '../components/ui';
import { useData } from '../data/DataProvider';
import { cognitiveLabel, type ChapterCoverage, type DimensionRow } from '../lib/dimensions';
import { STATE_LABEL, type TargetState } from '../lib/targets';
import { subjectLabel } from '../lib/normalize';
import { EligibilitySection } from '../components/Eligibility';
import type { RouterState } from '../router';
import { ArrowLeft, Download, ExternalLink, TriangleAlert } from 'lucide-react';

type Tab = 'overview' | 'difficulty' | 'type' | 'cognitive' | 'matrix' | 'subtopics';

const TABS: Array<{ key: Tab; label: string }> = [
  { key: 'overview', label: 'Overview' },
  { key: 'difficulty', label: 'Difficulty' },
  { key: 'type', label: 'Question type' },
  { key: 'cognitive', label: 'Cognitive level' },
  { key: 'matrix', label: 'Type × cognitive' },
  { key: 'subtopics', label: 'Subtopics' },
];

function tone(state: TargetState): 'ok' | 'warn' | 'neutral' {
  return state === 'met' ? 'ok' : state === 'not_met' ? 'warn' : 'neutral';
}

/** Count that links to exactly those questions. */
function Drill({ chapter, row, router, children }: { chapter: string; row: DimensionRow; router: RouterState; children?: React.ReactNode }) {
  return (
    <a className="drill" href={router.href('bank', { chapter, ...row.filter })} title={`Open ${row.current} question(s) in ${row.category}`}>
      {children ?? fmt(row.current)}
    </a>
  );
}

function DimensionTable({
  rows,
  chapter,
  router,
  label,
  rename,
}: {
  rows: DimensionRow[];
  chapter: string;
  router: RouterState;
  label: string;
  rename?: (c: string) => string;
}) {
  return (
    <div className="table-wrap">
      <table className="data">
        <thead>
          <tr>
            <th>{label}</th>
            <th className="num">Questions</th>
            <th className="num">Target</th>
            <th className="num">Gap</th>
            <th className="num">Coverage</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.category}>
              <td>
                {rename ? rename(r.category) : r.category}
                {r.category === 'unclassified' && (
                  <div className="t-2xs muted">questions stored without a value for this dimension</div>
                )}
              </td>
              <td className="num">
                <Drill chapter={chapter} row={r} router={router} />
              </td>
              <td className="num">{r.evaluation.target ?? <span className="muted">—</span>}</td>
              <td className="num">{r.evaluation.gap == null ? <span className="muted">—</span> : fmt(r.evaluation.gap)}</td>
              <td className="num">{r.evaluation.coverage_pct == null ? <span className="muted">—</span> : pct(r.evaluation.coverage_pct)}</td>
              <td>
                <Badge tone={tone(r.evaluation.state)}>{STATE_LABEL[r.evaluation.state]}</Badge>
              </td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={6} className="muted t-sm">
                This chapter has no questions, so no classification exists for it.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export function Chapter({ router }: { router: RouterState }) {
  const { dataset } = useData();
  const code = router.params.get('chapter') ?? '';
  const [tab, setTab] = useState<Tab>((router.params.get('tab') as Tab) ?? 'overview');
  const coverage: ChapterCoverage | undefined = dataset.byChapter.get(code);

  const types = useMemo(() => {
    if (!coverage) return [] as string[];
    return [...new Set(coverage.pair.map((p) => p.question_type))].sort();
  }, [coverage]);

  const cogs = useMemo(() => {
    if (!coverage) return [] as string[];
    return [...new Set(coverage.pair.map((p) => p.cognitive))].sort();
  }, [coverage]);

  if (!coverage) {
    return (
      <div className="stack" style={{ gap: 'var(--sp-5)' }}>
        <Panel title="Chapter not found">
          <EmptyState
            title={`No chapter “${code}”`}
            body="The chapter code is not in the canonical chapter master for the current data."
            icon={<ExternalLink size={16} />}
          />
          <div style={{ marginTop: 12 }}>
            <a className="btn btn-sm" href="#/chapters">
              <ArrowLeft size={13} /> Back to chapters
            </a>
          </div>
        </Panel>
      </div>
    );
  }

  const effectiveTargets = dataset.targets;
  const chapterGaps = dataset.gaps.filter((g) => g.chapter_code === code);

  return (
    <div className="stack" style={{ gap: 'var(--sp-5)' }}>
      <div className="page-head">
        <div style={{ minWidth: 0 }}>
          <div className="row t-2xs muted" style={{ gap: 6 }}>
            <a className="linkish" href="#/chapters">
              Chapters
            </a>
            <span>/</span>
            <a className="linkish" href={`#/chapters?subject=${coverage.subject_code ?? ''}`}>
              {coverage.subject_code ? subjectLabel(coverage.subject_code) : 'subject unknown'}
            </a>
            <span>/</span>
            <span>{coverage.chapter_code}</span>
          </div>
          <h1 className="t-title" style={{ marginTop: 4 }}>
            {coverage.chapter ?? coverage.chapter_code}
          </h1>
          <p className="t-sm muted">
            <span className="t-mono">{coverage.chapter_code}</span> · every question in this chapter, all statuses
            included.
          </p>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <a className="btn btn-sm" href={router.href('bank', { chapter: coverage.chapter_code })}>
            Open question inventory <ExternalLink size={12} />
          </a>
          <a className="btn btn-sm btn-ghost" href={`#/reports?chapter=${coverage.chapter_code}`}>
            <Download size={13} /> Export this chapter
          </a>
        </div>
      </div>

      {coverage.empty && (
        <div className="banner banner-bad" role="status">
          <strong className="t-xs">
            This chapter is in the canonical chapter master but holds no questions at all.
          </strong>
          <p className="t-2xs" style={{ marginTop: 3 }}>
            It stays in every list and every export precisely so the gap is impossible to miss.
          </p>
        </div>
      )}

      {coverage.total > 0 && coverage.eligible === 0 && (
        <div className="banner banner-warn" role="status">
          <TriangleAlert size={14} style={{ marginTop: 2 }} />
          <div className="t-xs">
            <strong>Every question in this chapter is ineligible.</strong> The classification targets below are met, but
            none of these {fmt(coverage.total)} questions passes the eligibility rule, so the chapter cannot serve a paper
            yet. See <a className="linkish" href="#/eligibility">why questions are ineligible</a>.
          </div>
        </div>
      )}

      <StatStrip
        items={[
          { label: 'Questions (all statuses)', value: fmt(coverage.total) },
          { label: 'Eligible', value: fmt(coverage.eligible), note: `${fmt(coverage.excluded)} ineligible` },
          {
            label: 'Subtopics with questions',
            value: `${fmt(coverage.subtopics.filter((s) => s.current > 0).length)}/${fmt(coverage.subtopics.length)}`,
            note: coverage.subtopics.some((s) => s.current === 0) ? 'some subtopics are empty' : 'all subtopics populated',
          },
          {
            label: 'Targets met',
            value: `${coverage.rollup.met}/${coverage.rollup.configured}`,
            // Green here means "every configured target is met", which says nothing about
            // eligibility. A chapter whose questions are all ineligible must not read as
            // healthy, so the tone follows eligibility too.
            tone: coverage.rollup.not_met > 0 || coverage.eligible === 0 ? 'warn' : 'ok',
            note:
              coverage.eligible === 0 && coverage.total > 0
                ? 'but none of these questions is eligible'
                : coverage.rollup.unconfigured
                  ? `${coverage.rollup.unconfigured} unconfigured`
                  : undefined,
          },
          { label: 'Largest single gap', value: fmt(coverage.rollup.worst_gap), tone: coverage.rollup.worst_gap > 0 ? 'warn' : 'ok' },
        ]}
      />

      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            className={`tab ${tab === t.key ? 'is-active' : ''}`}
            onClick={() => setTab(t.key)}
            data-testid={`tab-${t.key}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="stack" style={{ gap: 'var(--sp-4)' }}>
          <Panel title="A. Chapter overview" help="A summary of everything stored for this chapter, by status and by classification.">
            <div className="ov-grid-2">
              <div>
                <div className="t-subhead-sm">Questions by status</div>
                <StatusBreakdown coverage={coverage} />
              </div>
              <div>
                <div className="t-subhead-sm">Questions by difficulty</div>
                <MiniDistribution rows={coverage.difficulty} chapter={coverage.chapter_code} router={router} />
                <div className="t-subhead-sm" style={{ marginTop: 14 }}>
                  Questions by cognitive level
                </div>
                <MiniDistribution rows={coverage.cognitive} chapter={coverage.chapter_code} router={router} rename={(c) => `${cognitiveLabel(c)} (${c})`} />
              </div>
            </div>
          </Panel>

          <div className="ov-grid-2">
            <Panel title="Questions by question type">
              <MiniDistribution rows={coverage.question_type} chapter={coverage.chapter_code} router={router} />
            </Panel>
            <Panel title="Questions by subtopic">
              <MiniDistribution
                rows={coverage.subtopics.map((s) => ({
                  category: s.subtopic_id || '(no subtopic id)',
                  current: s.current,
                  filter: { subtopic: s.subtopic_id || '__missing' },
                  evaluation: { current: s.current, target: null, gap: null, coverage_pct: null, state: 'unconfigured' as TargetState },
                }))}
                chapter={coverage.chapter_code}
                router={router}
                showStatus={false}
              />
            </Panel>
          </div>

          <EligibilitySection
            totals={dataset.eligibilityTotals}
            rows={dataset.eligibility}
            flags={dataset.eligibilityFlags}
            crossCheck={dataset.needsReviewCrossCheck}
            router={router}
            chapterCode={coverage.chapter_code}
            compact
          />

          <Panel
            title="Missing and invalid metadata"
            help="Questions whose classification fields are empty or unusable. This is a data-quality signal, separate from coverage targets."
          >
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Metadata</th>
                    <th className="num">Questions affected</th>
                    <th>Effect</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    ['Difficulty', coverage.difficulty.find((d) => d.category === 'unclassified')?.current ?? 0, 'excluded from the difficulty coverage targets'],
                    ['Question type', coverage.question_type.find((d) => d.category === 'unclassified')?.current ?? 0, 'excluded from the question-type targets'],
                    ['Cognitive level', coverage.cognitive.find((d) => d.category === 'unclassified')?.current ?? 0, 'excluded from the cognitive targets'],
                    ['Subtopic id', coverage.subtopics.find((s) => !s.subtopic_id)?.current ?? 0, 'cannot be mapped to a canonical subtopic'],
                  ].map(([label, count, effect]) => (
                    <tr key={String(label)}>
                      <td>{label}</td>
                      <td className="num">{count === 0 ? <span className="muted">0</span> : <Badge tone="warn">{fmt(Number(count))}</Badge>}</td>
                      <td className="t-xs muted">{effect}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>

          <Panel
            title="Question-level inspection — what this chapter's data can and cannot show"
            help="The dependency table for §2C. Stated here, in the chapter, because this is where a user would expect to open a question."
          >
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Requested view</th>
                    <th>Status in this dataset</th>
                    <th>Dependency</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    ['Individual question text, options, answer key, solution', 'Not available', 'A question-level endpoint is required: no view in the workflow returns individual question records.'],
                    ['Question / version / subpart identifiers', 'Not available', 'Same endpoint; ids must not be synthesised from classification cells.'],
                    ['Quality score, validation status, needs_review per question', 'Not available', 'bankstats reports these as counts per subject only.'],
                    ['Source paper, board, year, times used, NCERT keywords, learning outcome', 'Not referenced by any workflow query', 'Confirm the columns exist, then expose them in the same endpoint.'],
                    ['Difficulty / type / cognitive / subtopic / marks per question group', 'Available', 'subtopics view — the counts on this page are exact, per chapter × subtopic × type × marks × difficulty.'],
                    ['Chapter and subject vocabulary, including empty chapters', 'Available', 'summary view plus the subtopic mapping; zero-question chapters stay listed.'],
                  ].map(([what, status, dep]) => (
                    <tr key={what}>
                      <td className="t-xs">{what}</td>
                      <td>
                        <Badge tone={status === 'Available' ? 'ok' : 'neutral'}>{status}</Badge>
                      </td>
                      <td className="t-2xs muted">{dep}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="t-2xs muted" style={{ marginTop: 8 }}>
              Nothing here is estimated. A classification cell with no questions is shown as 0; a field that does not
              exist is shown as not available, never as a placeholder value.
            </p>
          </Panel>

          <Panel title={`Gaps in this chapter (${chapterGaps.length})`} actions={<a className="btn btn-sm btn-ghost" href={`#/gapreport?chapter=${coverage.chapter_code}`}>Open gap report</a>}>
            {chapterGaps.length === 0 ? (
              <EmptyState title="No gaps recorded" body="Every configured target for this chapter is met." icon={<ExternalLink size={16} />} />
            ) : (
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Dimension</th>
                      <th>Classification</th>
                      <th className="num">Current</th>
                      <th className="num">Target</th>
                      <th className="num">Gap</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {chapterGaps.slice(0, 40).map((g, i) => (
                      <tr key={`${g.dimension}-${g.classification}-${i}`}>
                        <td className="t-xs">{g.dimension}</td>
                        <td className="t-xs">{g.classification}</td>
                        <td className="num">{fmt(g.current)}</td>
                        <td className="num">{g.target ?? <span className="muted">—</span>}</td>
                        <td className="num">{g.gap_qty == null ? <span className="muted">—</span> : fmt(g.gap_qty)}</td>
                        <td>
                          <Badge tone={tone(g.status)}>{STATE_LABEL[g.status]}</Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {chapterGaps.length > 40 && (
              <p className="t-2xs muted" style={{ marginTop: 8 }}>
                Showing the first 40 of {chapterGaps.length}. The gap report and the export carry all of them.
              </p>
            )}
          </Panel>
        </div>
      )}

      {tab === 'difficulty' && (
        <Panel
          title="Difficulty coverage"
          help={`Target: ${effectiveTargets.difficulty.target ?? 'not configured'} questions per difficulty level in this chapter.`}
          actions={<span className="t-2xs muted">{effectiveTargets.difficulty.source}</span>}
        >
          <DimensionTable rows={coverage.difficulty} chapter={coverage.chapter_code} router={router} label="Difficulty" />
          <p className="t-2xs muted" style={{ marginTop: 8 }}>
            A chapter is difficulty-complete only when Easy, Medium and Hard each reach the target. Click any count to open
            exactly those questions.
          </p>
        </Panel>
      )}

      {tab === 'type' && (
        <Panel title="Question-type coverage" help="Question types are the distinct values stored in the bank — not a fixed list.">
          <DimensionTable rows={coverage.question_type} chapter={coverage.chapter_code} router={router} label="Question type" />
          <p className="t-2xs muted" style={{ marginTop: 8 }}>
            {coverage.question_type.length} distinct question type{coverage.question_type.length === 1 ? '' : 's'} occur in
            this chapter. A type that exists in the bank but never in this chapter is a real gap; it appears in the gap
            report for chapters where the type exists elsewhere in the scope.
          </p>
        </Panel>
      )}

      {tab === 'cognitive' && (
        <Panel title="Cognitive-level coverage" help="Cognitive levels are the stored codes; the label is derived and the raw code is always shown.">
          <DimensionTable
            rows={coverage.cognitive}
            chapter={coverage.chapter_code}
            router={router}
            label="Cognitive level"
            rename={(c) => (c === 'unclassified' ? c : `${cognitiveLabel(c)} · ${c}`)}
          />
        </Panel>
      )}

      {tab === 'matrix' && (
        <Panel
          title="Question type × cognitive level"
          help="Counts per cell from the canonical stored classifications. A dash, a bullet, a question mark and a zero are four different answers, and are never rendered as one another."
        >
          <MatrixTable coverage={coverage} types={types} cogs={cogs} router={router} />
          <div className="row wrap" style={{ gap: 12, marginTop: 10 }}>
            <Badge tone="warn">below target</Badge>
            <Badge tone="ok">target met</Badge>
            <Badge tone="neutral">no target configured</Badge>
            <span className="t-2xs muted">
              • the combination exists but the API does not return its count · 0 proven absent · ? not observed · —
              combination outside this chapter&rsquo;s vocabulary
            </span>
          </div>
        </Panel>
      )}

      {tab === 'subtopics' && (
        <Panel title="Subtopic coverage" help="Every subtopic the bank knows for this chapter, with its classification distribution.">
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Subtopic ID</th>
                  <th className="num">Questions</th>
                  <th>Difficulty</th>
                  <th>Question type</th>
                  <th>Cognitive level</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {coverage.subtopics.map((s) => (
                  <tr key={s.subtopic_id || 'none'} className={s.current === 0 ? 'row-empty' : undefined}>
                    <td className="t-mono t-xs">{s.subtopic_id || <span className="muted">(no subtopic id)</span>}</td>
                    <td className="num">
                      <a className="drill" href={router.href('bank', { chapter: coverage.chapter_code, subtopic: s.subtopic_id || '__missing' })}>
                        {fmt(s.current)}
                      </a>
                    </td>
                    <td className="t-2xs">{distLine(s.difficulty)}</td>
                    <td className="t-2xs">{distLine(s.question_type)}</td>
                    <td className="t-2xs">{distLine(s.cognitive, cognitiveLabel)}</td>
                    <td>
                      {s.current === 0 ? (
                        <Badge tone="warn">no questions</Badge>
                      ) : Object.keys(s.difficulty).length < 3 ? (
                        <Badge tone="neutral">{3 - Object.keys(s.difficulty).length} difficulty level(s) missing</Badge>
                      ) : null}
                    </td>
                  </tr>
                ))}
                {coverage.subtopics.length === 0 && (
                  <tr>
                    <td colSpan={6} className="muted t-sm">
                      The bank exposes no subtopic breakdown for this chapter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="t-2xs muted" style={{ marginTop: 8 }}>
            A chapter with many questions concentrated in one subtopic is not fully covered; empty subtopics are flagged
            individually rather than averaged away.
          </p>
        </Panel>
      )}

      <div className="row-between">
        <a className="btn btn-sm btn-ghost" href="#/chapters">
          <ArrowLeft size={13} /> All chapters
        </a>
        <span className="t-2xs muted">
          <Tip text="Counts come from the same engine that writes the exports, so the screen and the spreadsheet always agree.">
            <span>Counts are computed identically for screen and export.</span>
          </Tip>
        </span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */

function StatusBreakdown({ coverage }: { coverage: ChapterCoverage }) {
  return (
    <div className="table-wrap">
      <table className="data dense">
        <thead>
          <tr>
            <th>Status</th>
            <th className="num">Questions</th>
            <th>Note</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>All statuses</td>
            <td className="num">{fmt(coverage.total)}</td>
            <td className="t-2xs muted">what the chapter actually holds</td>
          </tr>
          <tr>
            <td>Eligible (backend rule)</td>
            <td className="num">{fmt(coverage.eligible)}</td>
            <td className="t-2xs muted">status in (valid, approved, imported) and a non-empty answer is stored</td>
          </tr>
          <tr>
            <td>Ineligible</td>
            <td className="num">{fmt(coverage.excluded)}</td>
            <td className="t-2xs muted">counted in coverage, shown for transparency, never hidden</td>
          </tr>
        </tbody>
      </table>
      <p className="t-2xs muted" style={{ marginTop: 8 }}>
        <span className="t-mono">summary</span> splits total / valid / usable per chapter, which separates the two halves of
        the eligibility rule exactly — see the eligibility panel below. The individual status <em>labels</em> are still
        not returned; that needs <span className="t-mono">status</span> in the summary GROUP BY (
        <span className="t-mono">docs/BACKEND-CHANGES.md</span> §9.4).
      </p>
    </div>
  );
}

function MiniDistribution({
  rows,
  chapter,
  router,
  rename,
  showStatus = true,
}: {
  rows: DimensionRow[];
  chapter: string;
  router: RouterState;
  rename?: (c: string) => string;
  showStatus?: boolean;
}) {
  const max = Math.max(1, ...rows.map((r) => r.current));
  if (rows.length === 0) return <p className="t-sm muted">No data.</p>;
  return (
    <div className="mini-dist">
      {rows.map((r) => (
        <div key={r.category} className="mini-dist-row">
          <a className="name linkish" href={router.href('bank', { chapter, ...r.filter })}>
            {rename ? rename(r.category) : r.category || 'unclassified'}
          </a>
          <span className="bar">
            <span style={{ width: `${(r.current / max) * 100}%` }} />
          </span>
          <span className="val t-num">{fmt(r.current)}</span>
          {showStatus && (
            <span className="t-2xs muted nowrap" style={{ minWidth: 62, textAlign: 'right' }}>
              {r.evaluation.target == null ? (
                <span title="No target is configured for this dimension, so nothing is scored.">unconfigured</span>
              ) : r.evaluation.state === 'met' ? (
                `of ${r.evaluation.target} ✓`
              ) : (
                <span style={{ color: 'var(--warn)' }} title={`${r.evaluation.gap} short of the configured target`}>
                  of {r.evaluation.target} · −{r.evaluation.gap}
                </span>
              )}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

function MatrixTable({
  coverage,
  types,
  cogs,
  router,
}: {
  coverage: ChapterCoverage;
  types: string[];
  cogs: string[];
  router: RouterState;
}) {
  const cell = (t: string, c: string) =>
    coverage.pair.find((p) => p.question_type === t && p.cognitive === c);
  const totalsByType = (t: string) =>
    coverage.pair.filter((p) => p.question_type === t).reduce((a, p) => a + p.current, 0);
  const totalsByCog = (c: string) =>
    coverage.pair.filter((p) => p.cognitive === c).reduce((a, p) => a + p.current, 0);

  return (
    <div className="table-wrap">
      <table className="data matrix">
        <thead>
          <tr>
            <th>Question type</th>
            {cogs.map((c) => (
              <th key={c} className="num">
                {cognitiveLabel(c)}
                <div className="t-2xs muted t-mono">{c}</div>
              </th>
            ))}
            <th className="num">Row total</th>
          </tr>
        </thead>
        <tbody>
          {types.map((t) => (
            <tr key={t}>
              <td className="t-mono">{t}</td>
              {cogs.map((c) => {
                const found = cell(t, c);
                if (!found) {
                  return (
                    <td key={c} className="num cell-empty" title="This combination does not occur in this chapter">
                      —
                    </td>
                  );
                }
                if (found.current === 0) {
                  const why = found.presence;
                  return (
                    <td key={c} className="num cell-empty">
                      <a
                        className="drill"
                        href={router.href('bank', { chapter: coverage.chapter_code, ...found.filter })}
                        title={
                          why === 'observed'
                            ? `Questions of type ${t} at ${cognitiveLabel(c)} exist in this chapter, but the API does not return that count — it never crosses type with cognitive level.`
                            : why === 'absent'
                              ? `No question of type ${t} at ${cognitiveLabel(c)} in this chapter.`
                              : 'Not observed in the pairwise view, and the count for this cell is not returned by the API.'
                        }
                      >
                        {why === 'observed' ? '•' : why === 'absent' ? '0' : '?'}
                      </a>
                    </td>
                  );
                }
                const st = found.evaluation.state;
                return (
                  <td key={c} className={`num cell-${st}`}>
                    <a
                      className="drill"
                      href={router.href('bank', { chapter: coverage.chapter_code, ...found.filter })}
                      title={`Open ${found.current} question(s) in ${found.category}`}
                    >
                      {fmt(found.current)}
                      <span className="t-2xs muted">
                        {found.evaluation.target == null ? '' : ` / ${found.evaluation.target}`}
                      </span>
                    </a>
                  </td>
                );
              })}
              <td className="num t-num">{fmt(totalsByType(t))}</td>
            </tr>
          ))}
          <tr>
            <td className="muted">Column total</td>
            {cogs.map((c) => (
              <td key={c} className="num t-num">
                {fmt(totalsByCog(c))}
              </td>
            ))}
            <td className="num t-num">{fmt(coverage.total)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function distLine(map: Record<string, number>, label?: (k: string) => string): string {
  const entries = Object.entries(map).sort((a, b) => b[1] - a[1]);
  if (entries.length === 0) return '—';
  return entries.map(([k, v]) => `${label ? label(k) : k} ${v}`).join(' · ');
}
