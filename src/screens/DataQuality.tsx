import { useMemo, useState } from 'react';
import {
  Badge,
  Bar,
  EmptyState,
  ErrorState,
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
import { DEFECT_KINDS, type DefectSeverity } from '../lib/dataQuality';
import type { RouterState } from '../router';
import { AlertTriangle, ArrowUpRight, Info } from 'lucide-react';

const SEV_TONE: Record<DefectSeverity, 'bad' | 'warn' | 'neutral' | 'ok'> = {
  critical: 'bad',
  high: 'warn',
  medium: 'neutral',
  info: 'neutral',
};

/**
 * Data Quality & Metadata.
 *
 * Four kinds of finding are kept apart on purpose, because collapsing them would change
 * what the numbers mean:
 *   1. measured defects inside each question row (missing difficulty, missing diagram, …)
 *   2. status vocabulary — why the 12,369 unusable questions are unusable
 *   3. duplicate candidates — a heuristic, so it is labelled as one
 *   4. structural findings — ambiguous subtopic ids and chapter-code collisions
 *
 * None of these changes the eligibility rule. Every panel says so where it matters.
 */
export function DataQuality({ router }: { router: RouterState }) {
  const { dataset, booting, views, reloadView } = useData();
  const [subject, setSubject] = useState('');
  const [kind, setKind] = useState('');

  const qualityView = views.data_quality;
  const dupView = views.duplicates;
  const statusView = views.status_breakdown;

  const defectRows = useMemo(() => {
    const bySubject = dataset.defectsBySubject.filter((s) => !subject || s.subject_code === subject);
    const byKey = new Map<string, number>();
    for (const s of bySubject) for (const [k, v] of Object.entries(s.defects)) byKey.set(k, (byKey.get(k) ?? 0) + v);
    const meta = new Map(DEFECT_KINDS.map((k) => [k.key, k]));
    const source = (subject ? [subject] : dataset.defectsBySubject.map((s) => s.subject_code));
    return dataset.defects.defects.map((d) => {
      // A key no returned row carries is NOT a measured zero — it is unmeasured.
      const measured = source.some((code) => {
        const s = dataset.defectsBySubject.find((x) => x.subject_code === code);
        return s != null && Object.prototype.hasOwnProperty.call(s.defects, d.key);
      });
      return { ...d, ...meta.get(d.key), scoped: byKey.get(d.key) ?? 0, measured };
    });
  }, [dataset, subject]);

  const scopedTotal = useMemo(
    () => dataset.defectsBySubject.filter((s) => !subject || s.subject_code === subject).reduce((a, s) => a + s.total, 0),
    [dataset, subject],
  );

  const subjects = useMemo(
    () => dataset.defectsBySubject.map((s) => ({ value: s.subject_code ?? '', label: subjectLabel(s.subject_code ?? ''), count: s.total })),
    [dataset],
  );

  const kinds = defectRows.map((d) => ({ value: d.key, label: d.label }));
  const visibleDefects = defectRows.filter((d) => !kind || d.key === kind);

  const maxDefect = Math.max(1, ...defectRows.map((d) => d.scoped));

  const vocab = dataset.statusVocab;
  const usableTotal = vocab.statuses.reduce((a, s) => a + s.usable, 0);
  const { rows: statusRows, sort: statusSort, toggle: toggleStatus } = useSort(
    [...vocab.statuses],
    { key: 'total', dir: 'desc' },
  );

  if (booting) return <Loading label="Reading data-quality views" />;

  const qualityUnavailable = !qualityView || qualityView.status === 'error';

  return (
    <div className="page">
      <StatStrip
        items={[
          {
            label: 'Questions measured',
            value: fmt(scopedTotal),
            note: subject ? subjectLabel(subject) : 'whole bank',
            help: 'The data_quality view reports one row per (chapter, subject) with the question count and every defect counter.',
          },
          {
            label: 'Eligible',
            value: fmt(usableTotal),
            tone: 'ok',
            note: 'from status_breakdown',
            help: 'Sum of the statuses the live eligibility rule accepts. This screen never redefines that rule.',
          },
          {
            label: 'Ineligible',
            value: fmt(vocab.total - usableTotal),
            tone: vocab.total - usableTotal > 0 ? 'warn' : 'ok',
            note: 'statuses outside the rule',
          },
          {
            label: 'Blocking statuses',
            value: vocab.blocking.length ? vocab.blocking.join(', ') : 'none',
            tone: vocab.blocking.length ? 'warn' : 'ok',
            note: 'why questions are excluded',
            help: 'Discovered from the data: every status holding questions that the eligibility rule rejects.',
          },
          {
            label: 'Duplicate groups',
            value: dupView?.status === 'ready' ? fmt(dataset.duplicates.groups.length) : 'unavailable',
            tone: dataset.duplicates.groups.length > 0 ? 'warn' : 'ok',
            note: dupView?.status === 'ready' ? `${fmt(dataset.duplicates.surplus)} surplus copies` : 'view did not answer',
          },
          {
            label: 'Ambiguous subtopic ids',
            value: fmt(dataset.structural.ambiguous_ids),
            tone: dataset.structural.ambiguous_ids > 0 ? 'warn' : 'ok',
            note: 'one id, several paths',
          },
        ]}
      />

      {qualityUnavailable && (
        <ErrorState
          title="The data-quality view did not answer"
          message={
            qualityView?.error
              ? `${qualityView.error}. Defect counts are not estimated: the panels below show nothing rather than a guessed zero.`
              : 'The data_quality view has not loaded. Defect counts are not estimated: nothing is shown rather than a guessed zero.'
          }
          onRetry={() => void reloadView('data_quality')}
        />
      )}

      <Panel
        title="Measured defects"
        help="Each row is a counter the backend returns per chapter. A question can carry several defects at once, so these do not add up to the question total."
        actions={
          <>
            <FilterSelect label="Subject" value={subject} options={subjects} onChange={setSubject} anyLabel="All subjects" />
            <FilterSelect label="Defect" value={kind} options={kinds} onChange={setKind} anyLabel="All defects" />
          </>
        }
      >
        {qualityUnavailable ? (
          <EmptyState title="No measurements available" body="The counts appear as soon as data_quality answers." />
        ) : (
          <div className="table-wrap">
            <table className="table data">
              <thead>
                <tr>
                  <th>Defect</th>
                  <th>Severity</th>
                  <th className="t-num">Questions</th>
                  <th style={{ width: 160 }}>Share of bank</th>
                  <th className="t-num">% of bank</th>
                  <th>What it means</th>
                  <th>Removes from eligibility?</th>
                </tr>
              </thead>
              <tbody>
                {visibleDefects.map((d) => (
                  <tr key={d.key}>
                    <td className="t-xs">
                      <div>{d.label}</div>
                      <div className="t-2xs muted t-mono">{d.key}</div>
                    </td>
                    <td>
                      <Badge tone={SEV_TONE[(d.severity ?? 'info') as DefectSeverity]}>{d.severity}</Badge>
                      {d.nature === 'heuristic' && (
                        <Tip text="This is a heuristic finding, not a proven error. It is labelled so nobody treats it as fact.">
                          <Badge tone="neutral">heuristic</Badge>
                        </Tip>
                      )}
                    </td>
                    <td className="t-num">
                      {d.measured ? (
                        fmt(d.scoped)
                      ) : (
                        <Tip text="No returned row carries this counter, so it was not measured. It is shown as unavailable, not as zero.">
                          <span className="muted">not reported</span>
                        </Tip>
                      )}
                    </td>
                    <td>
                      <Bar value={d.measured ? d.scoped : 0} max={maxDefect} tone={d.severity === 'critical' ? 'bad' : d.severity === 'high' ? 'warn' : undefined} />
                    </td>
                    <td className="t-num t-2xs muted">{d.measured ? `${((d.scoped / (scopedTotal || 1)) * 100).toFixed(1)}%` : '—'}</td>
                    <td className="t-xs muted" style={{ maxWidth: 330 }}>
                      {d.means}
                      <div style={{ marginTop: 3 }}>
                        <strong>Action:</strong> {d.action}
                      </div>
                    </td>
                    <td className="t-xs">
                      {d.affectsEligibility ? <Badge tone="bad">yes</Badge> : <Badge tone="ok">no</Badge>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="t-2xs muted" style={{ marginTop: 10 }}>
          <Info size={11} style={{ verticalAlign: -1 }} /> No defect on this page is part of the eligibility rule, so none of them
          changes a coverage percentage. Fixing them changes paper-readiness, not counts.
        </p>
      </Panel>

      <Panel
        title="Do the defect counters add up?"
        help="Two independent totals are compared. A gap is reported rather than smoothed: it means the counters and the eligibility rule count different populations."
      >
        <div className="table-wrap">
          <table className="table data">
            <thead>
              <tr>
                <th>Comparison</th>
                <th className="t-num">A</th>
                <th className="t-num">B</th>
                <th className="t-num">Difference</th>
                <th>Reading</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="t-xs">
                  Questions the data-quality view measures vs questions in status_breakdown
                </td>
                <td className="t-num">{fmt(dataset.defects.total)}</td>
                <td className="t-num">{fmt(vocab.total)}</td>
                <td className="t-num">{fmt(dataset.defects.total - vocab.total)}</td>
                <td className="t-xs muted">
                  {dataset.defects.total === vocab.total
                    ? 'The two views cover exactly the same population, so defect percentages are comparable with the eligibility figures.'
                    : 'The views cover different populations — percentages from the two are not interchangeable.'}
                </td>
              </tr>
              <tr>
                <td className="t-xs">Flagged needs_review vs questions the rule excludes</td>
                <td className="t-num">{fmt(dataset.needsReviewCrossCheck.needs_review)}</td>
                <td className="t-num">{fmt(dataset.needsReviewCrossCheck.ineligible)}</td>
                <td className="t-num">{fmt(dataset.needsReviewCrossCheck.difference)}</td>
                <td className="t-xs muted">{dataset.needsReviewCrossCheck.explanation}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel
        title="Status vocabulary"
        help="Read from status_breakdown, not hardcoded. This is the only place that explains why a question is not eligible."
      >
        {!statusView || statusView.status === 'error' ? (
          <EmptyState title="status_breakdown did not answer" body="Without it, no eligible / ineligible split is shown." />
        ) : (
          <div className="table-wrap">
            <table className="table data">
              <thead>
                <tr>
                  <th>
                    <button className="th-sort" type="button" onClick={() => toggleStatus('status')}>
                      Status <SortMark active={statusSort?.key === 'status'} dir={statusSort?.dir ?? 'asc'} />
                    </button>
                  </th>
                  <th className="t-num">
                    <button className="th-sort" type="button" onClick={() => toggleStatus('total')}>
                      Questions <SortMark active={statusSort?.key === 'total'} dir={statusSort?.dir ?? 'desc'} />
                    </button>
                  </th>
                  <th className="t-num">Chapters</th>
                  <th style={{ width: 180 }}>Share</th>
                  <th>Eligibility</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {statusRows.map((s) => (
                  <tr key={s.status}>
                    <td className="t-mono t-xs">{s.status || '(blank)'}</td>
                    <td className="t-num">{fmt(s.total)}</td>
                    <td className="t-num">{fmt(s.chapters)}</td>
                    <td>
                      <Bar value={s.total} max={vocab.total} tone={s.usable > 0 ? undefined : 'warn'} />
                    </td>
                    <td>{s.usable > 0 ? <Badge tone="ok">counts as eligible</Badge> : <Badge tone="warn">excluded by the rule</Badge>}</td>
                    <td className="t-right">
                      <a className="btn btn-xs btn-ghost" href={router.href('bank', { status: s.status })}>
                        Questions <ArrowUpRight size={12} />
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel
        title="Duplicate candidate groups"
        help="A heuristic: two questions are grouped when their normalised text agrees. Membership is shown so it can be checked, not trusted."
        actions={
          dupView?.status === 'ready' ? (
            <Badge tone={dataset.duplicates.all_true_duplicates ? 'warn' : 'neutral'}>
              {dataset.duplicates.all_true_duplicates ? 'every group is a true duplicate' : `${dataset.duplicates.mixed.length} groups need review`}
            </Badge>
          ) : null
        }
      >
        {!dupView || dupView.status === 'error' ? (
          <EmptyState title="The duplicates view did not answer" body="Duplicate counts are not estimated." />
        ) : dataset.duplicates.groups.length === 0 ? (
          <EmptyState title="No duplicate candidates" body="The backend returned no group in this capture." />
        ) : (
          <>
            <div className="row wrap" style={{ gap: 18, marginBottom: 12 }}>
              <Metric label="Groups" value={fmt(dataset.duplicates.groups.length)} />
              <Metric label="Copies in groups" value={fmt(dataset.duplicates.copies)} />
              <Metric label="Surplus copies" value={fmt(dataset.duplicates.surplus)} />
              <Metric label="Groups needing review" value={fmt(dataset.duplicates.mixed.length)} />
            </div>
            <div className="table-wrap">
              <table className="table data">
                <thead>
                  <tr>
                    <th>Group</th>
                    <th className="t-num">Copies</th>
                    <th>Question ids</th>
                    <th>Verdict</th>
                  </tr>
                </thead>
                <tbody>
                  {dataset.duplicates.groups.slice(0, 40).map((g, i) => (
                    <tr key={g.fingerprint || String(i)}>
                      <td className="t-mono t-2xs" style={{ maxWidth: 200, overflowWrap: 'anywhere' }}>
                        {g.fingerprint || `#${i + 1}`}
                      </td>
                      <td className="t-num">{fmt(g.copies)}</td>
                      <td className="t-2xs" style={{ maxWidth: 520 }}>
                        <div className="t-mono">{g.chapter_code}</div>
                        {g.snippet && <div className="muted" style={{ marginTop: 2 }}>{g.snippet}</div>}
                        {g.example_question_id && <div className="t-mono muted">e.g. {g.example_question_id}</div>}
                      </td>
                      <td>
                        {g.distinct_questions >= g.copies ? (
                          <Badge tone="warn">true duplicate</Badge>
                        ) : (
                          <Tip text={`${g.distinct_questions} distinct question ids for ${g.copies} copies — the text repeats but the rows differ.`}>
                            <Badge tone="neutral">review</Badge>
                          </Tip>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {dataset.duplicates.groups.length > 40 && (
              <p className="t-2xs muted" style={{ marginTop: 8 }}>
                Showing the first 40 of {fmt(dataset.duplicates.groups.length)} groups. The export contains all of them.
              </p>
            )}
          </>
        )}
      </Panel>

      <Panel
        title="Structural findings"
        help="Problems in the shape of the data rather than in a single question: one subtopic id reaching several syllabus paths, and one chapter code naming several chapters."
      >
        <div className="row wrap" style={{ gap: 18, marginBottom: 12 }}>
          <Metric label="Subtopic ids spanning >1 path" value={fmt(dataset.structural.ambiguous_ids)} />
          <Metric label="Paths holding several ids" value={fmt(dataset.structural.multi_path)} />
          <Metric label="Missing subtopic ids" value={fmt(dataset.structural.missing_id)} />
          <Metric label="Chapter codes reused" value={fmt(dataset.master.name_collisions.length)} />
          <Metric label="Chapter codes duplicated in master" value={fmt(dataset.master.stats.duplicate_codes)} />
        </div>

        {dataset.structural.ambiguous_ids > 0 && (
          <div className="banner banner-warn" style={{ marginBottom: 12 }}>
            <AlertTriangle size={14} style={{ flex: 'none', marginTop: 2 }} />
            <div>
              <strong className="t-xs">
                {fmt(dataset.structural.ambiguous_ids)} subtopic id{dataset.structural.ambiguous_ids === 1 ? '' : 's'} appear under more
                than one syllabus path.
              </strong>
              <p className="t-2xs" style={{ marginTop: 3 }}>
                Questions under such an id cannot be attributed to one subtopic without a mapping decision. They are counted in their
                chapter's totals and reported here instead of being assigned a home.
              </p>
            </div>
          </div>
        )}

        {dataset.master.name_collisions.length > 0 && (
          <div className="table-wrap">
            <table className="table data">
              <thead>
                <tr>
                  <th>Chapter code</th>
                  <th className="t-num">Names</th>
                  <th className="t-num">Questions</th>
                  <th>Same chapter?</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {dataset.master.name_collisions.map((c) => (
                  <tr key={c.chapter_code}>
                    <td className="t-mono t-xs">{c.chapter_code}</td>
                    <td className="t-num">{c.names.length}</td>
                    <td className="t-num">{fmt(c.questions)}</td>
                    <td>
                      {c.same_chapter ? (
                        <Badge tone="warn">one chapter, two records</Badge>
                      ) : (
                        <Badge tone="bad">different chapters merged</Badge>
                      )}
                    </td>
                    <td className="t-right">
                      <a className="btn btn-xs btn-ghost" href={router.href('chapters', { q: c.chapter_code, collide: '1' })}>
                        Chapter Explorer <ArrowUpRight size={12} />
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {dataset.structural.conflicts.length > 0 && (
          <div className="table-wrap" style={{ marginTop: 16 }}>
            <table className="table data">
              <thead>
                <tr>
                  <th>Kind</th>
                  <th>Subtopic id</th>
                  <th className="t-num">N</th>
                  <th>Sample</th>
                </tr>
              </thead>
              <tbody>
                {dataset.structural.conflicts.slice(0, 40).map((r, i) => (
                  <tr key={`${r.kind}-${r.subtopic_id}-${i}`}>
                    <td className="t-mono t-2xs">{r.kind}</td>
                    <td className="t-mono t-xs">{r.subtopic_id ?? <span className="muted">—</span>}</td>
                    <td className="t-num">{fmt(r.n)}</td>
                    <td className="t-2xs muted" style={{ maxWidth: 520 }}>
                      {r.sample ?? ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="t-2xs muted" style={{ marginTop: 8 }}>
              Showing {Math.min(40, dataset.structural.conflicts.length)} of {fmt(dataset.structural.conflicts.length)} findings.
            </p>
          </div>
        )}
      </Panel>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="t-2xs muted">{label}</div>
      <div className="t-num t-subhead">{value}</div>
    </div>
  );
}
