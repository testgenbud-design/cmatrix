import { useMemo, useState } from 'react';
import {
  Badge,
  Bar,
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
import { distributionOf, type SubtopicNode } from '../lib/subtopics';
import type { RouterState } from '../router';
import { ArrowUpRight, Info, Search, TriangleAlert } from 'lucide-react';

/**
 * Subtopic Explorer — the primary unit of question-bank inspection.
 *
 * Three independent structures are shown as three separate things and never merged:
 *   syllabus hierarchy (this screen) · question bank (counts here) · blueprint (never
 *   inferred — the payload carries no blueprint column, so membership reads
 *   "unavailable" rather than being guessed from syllabus membership).
 *
 * A subtopic with zero questions stays visible as an explicit gap.
 */
export function SubtopicExplorer({ router }: { router: RouterState }) {
  const { dataset, booting } = useData();
  const inv = dataset.subtopics;

  const [subject, setSubject] = useState(router.params.get('subject') ?? '');
  const [chapter, setChapter] = useState(router.params.get('chapter') ?? '');
  const [topic, setTopic] = useState(router.params.get('topic') ?? '');
  const [dimension, setDimension] = useState<'difficulty' | 'question_type' | 'cognitive' | 'marks'>('difficulty');
  const [query, setQuery] = useState(router.params.get('q') ?? '');
  const [zeroOnly, setZeroOnly] = useState(router.params.get('zero') === '1');
  const [page, setPage] = useState(1);

  const subjects = useMemo(() => {
    const m = new Map<string, number>();
    for (const n of inv.nodes) {
      const c = n.subject_code ?? '';
      if (c) m.set(c, (m.get(c) ?? 0) + n.total);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([c, n]) => ({ value: c, label: subjectLabel(c), count: n }));
  }, [inv.nodes]);

  const chapters = useMemo(() => {
    const m = new Map<string, number>();
    for (const n of inv.nodes) {
      if (subject && n.subject_code !== subject) continue;
      m.set(n.chapter_code, (m.get(n.chapter_code) ?? 0) + n.total);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true })).map(([c, n]) => ({ value: c, label: c, count: n }));
  }, [inv.nodes, subject]);

  const topics = useMemo(() => {
    const list = inv.topics.filter((t) => (!subject || t.subject_code === subject) && (!chapter || t.chapter_code === chapter));
    return list.slice(0, 800).map((t) => ({ value: t.key, label: t.topic, count: t.total }));
  }, [inv.topics, subject, chapter]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return inv.nodes.filter((n) => {
      if (subject && n.subject_code !== subject) return false;
      if (chapter && n.chapter_code !== chapter) return false;
      if (topic && `${n.chapter_code}||${n.topic ?? '(no topic recorded)'}` !== topic) return false;
      if (zeroOnly && !n.zero_questions) return false;
      if (!q) return true;
      return (
        n.subtopic_id.toLowerCase().includes(q) ||
        (n.subtopic ?? '').toLowerCase().includes(q) ||
        (n.topic ?? '').toLowerCase().includes(q) ||
        n.chapter_code.toLowerCase().includes(q) ||
        (n.chapter ?? '').toLowerCase().includes(q)
      );
    });
  }, [inv.nodes, subject, chapter, topic, zeroOnly, query]);

  const { rows: sorted, sort, toggle } = useSort(
    rows.map((n) => ({ ...n, _total: n.total, _dim: n[dimension] ? Object.entries(n[dimension]).sort((a, b) => b[1] - a[1])[0]?.[0] ?? '' : '' })),
    { key: '_total', dir: 'desc' },
  );

  const scopedDistribution = useMemo(() => distributionOf(rows, dimension), [rows, dimension]);
  const maxDist = Math.max(1, ...scopedDistribution.map((d) => d.n));

  const PER = 50;
  const shown = sorted.slice(0, page * PER);

  if (booting) return <Loading label="Building the subtopic inventory" />;

  if (!inv.nodes.length) {
    return (
      <div className="page">
        <EmptyState
          title="The subtopics payload did not load"
          body="Subtopics are only listed from real rows. Nothing is synthesised to fill this screen."
        />
      </div>
    );
  }

  return (
    <div className="page">
      <StatStrip
        items={[
          { label: 'Subtopic nodes', value: fmt(inv.stats.subtopic_nodes), note: `${fmt(inv.stats.distinct_subtopic_ids)} distinct ids` },
          {
            label: 'Stored topic labels',
            value: fmt(inv.stats.topic_labels),
            note: 'content descriptors, not a syllabus level',
            help: 'The topic column equals the subtopic name on most rows and otherwise holds per-question content tags. It is not a verified syllabus Topic level, so it is shown as stored and never used to claim a hierarchy step.',
          },
          { label: 'Chapters', value: fmt(inv.stats.chapters), note: `${fmt(inv.stats.subjects)} subjects` },
          { label: 'Questions', value: fmt(inv.stats.total_questions), tone: 'ok', note: `${fmt(inv.stats.eligible_questions)} eligible` },
          { label: 'Excluded', value: fmt(inv.stats.excluded_questions), note: 'outside the eligibility rule' },
          {
            label: 'Zero-question subtopics',
            value: fmt(inv.stats.zero_question_nodes),
            tone: inv.stats.zero_question_nodes > 0 ? 'bad' : 'ok',
            note: 'explicit coverage gaps',
            help: 'Subtopic nodes the payload reports with zero question rows. They stay visible rather than being filtered out.',
          },
          {
            label: 'Codes bucketing >1 chapter name',
            value: fmt(inv.stats.aggregated_chapter_codes),
            tone: inv.stats.aggregated_chapter_codes > 0 ? 'warn' : 'ok',
            note: `${fmt(inv.stats.questions_under_aggregated_codes)} questions`,
            help: 'Chapter codes that group several printed lessons. The code is the identity; the extra names are surfaced, never merged away.',
          },
        ]}
      />

      <Panel
        title="Filters"
        help="Filters are applied to the subtopic inventory, which is built from exact joint rows — so every count is the database's own."
        actions={
          <button className={`btn btn-sm${zeroOnly ? ' btn-primary' : ''}`} type="button" onClick={() => { setZeroOnly((v) => !v); setPage(1); }}>
            {zeroOnly ? 'Showing zero-question only' : `Show only zero-question (${inv.stats.zero_question_nodes})`}
          </button>
        }
      >
        <div className="row wrap" style={{ gap: 10 }}>
          <FilterSelect label="Subject" value={subject} options={subjects} onChange={(v) => { setSubject(v); setChapter(''); setTopic(''); setPage(1); }} anyLabel="All subjects" />
          <FilterSelect label="Chapter" value={chapter} options={chapters} onChange={(v) => { setChapter(v); setTopic(''); setPage(1); }} anyLabel="All chapters" />
          <FilterSelect label="Topic label (as stored)" value={topic} options={topics} onChange={(v) => { setTopic(v); setPage(1); }} anyLabel="All topic labels" />
          <FilterSelect
            label="Distribution"
            value={dimension}
            options={[
              { value: 'difficulty', label: 'Difficulty' },
              { value: 'question_type', label: 'Question type' },
              { value: 'cognitive', label: 'Cognitive level' },
              { value: 'marks', label: 'Marks' },
            ]}
            onChange={(v) => setDimension(v as typeof dimension)}
            anyLabel="Difficulty"
          />
          <label className="field" style={{ flex: 1, minWidth: 220 }}>
            <span>Search</span>
            <div className="input-icon">
              <Search size={14} />
              <input className="input input-sm" value={query} placeholder="subtopic name, id, topic or chapter" onChange={(e) => { setQuery(e.target.value); setPage(1); }} />
            </div>
          </label>
        </div>
        <div className="t-2xs muted" style={{ marginTop: 8 }}>
          {fmt(rows.length)} of {fmt(inv.nodes.length)} subtopic nodes in scope
        </div>
      </Panel>

      <Panel title={`Distribution across the current scope — ${dimension.replace('_', ' ')}`} help="Exact counts summed from the joint rows of every subtopic in scope.">
        {scopedDistribution.length === 0 ? (
          <EmptyState title="No subtopics in scope" body="Clear the filters to see the whole inventory." />
        ) : (
          <div className="stack" style={{ gap: 6 }}>
            {scopedDistribution.map((d) => (
              <div key={d.value} className="row" style={{ gap: 10 }}>
                <span className="t-xs t-mono" style={{ width: 190, flex: 'none', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={d.value}>
                  {d.value}
                </span>
                <div style={{ flex: 1 }}>
                  <Bar value={d.n} max={maxDist} />
                </div>
                <span className="t-num t-xs" style={{ width: 76, textAlign: 'right' }}>{fmt(d.n)}</span>
                <span className="t-2xs muted t-num" style={{ width: 52, textAlign: 'right' }}>{d.share}%</span>
              </div>
            ))}
          </div>
        )}
      </Panel>

      <Panel
        title="Subtopic inventory"
        help="Every subtopic node, with its parent topic and chapter. Click a row for the full detail page."
        bodyClass="tight"
      >
        <div className="table-wrap">
          <table className="table data">
            <thead>
              <tr>
                <th>
                  <button className="th-sort" type="button" onClick={() => toggle('subtopic_id')}>
                    Subtopic ID <SortMark active={sort?.key === 'subtopic_id'} dir={sort?.dir ?? 'asc'} />
                  </button>
                </th>
                <th>Subtopic</th>
                <th>Topic label (stored)</th>
                <th>Chapter</th>
                <th className="t-num">
                  <button className="th-sort" type="button" onClick={() => toggle('_total')}>
                    Questions <SortMark active={sort?.key === '_total'} dir={sort?.dir ?? 'desc'} />
                  </button>
                </th>
                <th className="t-num">Eligible</th>
                <th className="t-num">Excluded</th>
                <th>{dimension === 'question_type' ? 'Type' : dimension === 'cognitive' ? 'Cognitive' : dimension === 'marks' ? 'Marks' : 'Difficulty'}</th>
                <th>Blueprint</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {shown.map((n) => (
                <tr key={n.key}>
                  <td className="t-mono t-2xs nowrap">{n.subtopic_id}</td>
                  <td className="t-xs" style={{ maxWidth: 240 }}>
                    {n.subtopic ?? <span className="muted">no name stored</span>}
                  </td>
                  <td className="t-xs" style={{ maxWidth: 180 }}>
                    {n.topics.length === 1 ? (
                      n.topics[0]
                    ) : (
                      <>
                        <span>{n.topic ?? '—'}</span>
                        <Tip text={`The topic column is a content descriptor. This subtopic carries ${n.topics.length} distinct stored values, e.g. ${n.topics.slice(0, 4).join(' · ')} — it is not a syllabus topic.`}>
                          <Badge tone="neutral">{n.topics.length} labels</Badge>
                        </Tip>
                      </>
                    )}
                  </td>
                  <td className="t-2xs">
                    <div className="t-mono">{n.chapter_code}</div>
                    {n.chapter && <div className="muted">{n.chapter}</div>}
                    {n.chapter_code_aggregates && (
                      <Tip text={`Chapter code ${n.chapter_code} carries ${n.chapter_names.length} chapter names: ${n.chapter_names.join(' · ')}`}>
                        <Badge tone="warn">code buckets {n.chapter_names.length} names</Badge>
                      </Tip>
                    )}
                  </td>
                  <td className="t-num">
                    {n.zero_questions ? <Badge tone="bad">0</Badge> : fmt(n.total)}
                  </td>
                  <td className="t-num">{fmt(n.eligible)}</td>
                  <td className="t-num">{fmt(n.excluded)}</td>
                  <td className="t-2xs">
                    <DimBar bag={n[dimension]} max={n.total} />
                  </td>
                  <td className="t-2xs">
                    <Tip text="Blueprint membership is not stored in the subtopics payload. It is never inferred from syllabus membership.">
                      <Badge tone="neutral">unavailable</Badge>
                    </Tip>
                  </td>
                  <td className="t-right">
                    <a className="btn btn-xs btn-ghost" href={router.href('subtopic', { id: n.subtopic_id })}>
                      Open <ArrowUpRight size={12} />
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rows.length === 0 && <EmptyState title="No subtopic matches" body="Nothing is hidden by default — loosen the filters." />}
        {sorted.length > shown.length && (
          <div className="row" style={{ justifyContent: 'center', padding: 12 }}>
            <button className="btn btn-sm" type="button" onClick={() => setPage((p) => p + 1)}>
              Show {Math.min(PER, sorted.length - shown.length)} more
            </button>
          </div>
        )}
      </Panel>

      <Panel title="Codes that bucket several chapter names" help="A representation issue at chapter level, reported rather than repaired. Question-level attribution is unaffected: subtopic ids stay unique.">
        {inv.chapter_aggregations.length === 0 ? (
          <EmptyState title="No chapter code carries more than one name" body="Every chapter code maps to a single chapter name in this payload." />
        ) : (
          <div className="table-wrap">
            <table className="table data">
              <thead>
                <tr>
                  <th>Chapter code</th>
                  <th className="t-num">Names</th>
                  <th className="t-num">Subtopics</th>
                  <th className="t-num">Questions</th>
                  <th>Kind</th>
                  <th>Names</th>
                </tr>
              </thead>
              <tbody>
                {inv.chapter_aggregations.map((c) => (
                  <tr key={c.chapter_code}>
                    <td className="t-mono t-xs">{c.chapter_code}</td>
                    <td className="t-num">{c.names.length}</td>
                    <td className="t-num">{fmt(c.subtopics)}</td>
                    <td className="t-num">{fmt(c.questions)}</td>
                    <td>
                      {c.label_variants_only ? (
                        <Badge tone="warn">label variants</Badge>
                      ) : (
                        <Badge tone="bad">bundles several lessons</Badge>
                      )}
                    </td>
                    <td className="t-2xs" style={{ maxWidth: 420 }}>
                      {c.names.slice(0, 4).join(' · ')}
                      {c.names.length > 4 && <span className="muted"> +{c.names.length - 4} more</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel title="The hierarchy this data actually supports" help="Stated explicitly so no level is claimed that the payload cannot verify.">
        <div className="row wrap" style={{ gap: 6, alignItems: 'center' }}>
          {['Subject', 'Chapter', 'Subtopic', 'Question'].map((lvl, i) => (
            <span key={lvl} className="row" style={{ gap: 6 }}>
              {i > 0 && <span className="muted t-xs">→</span>}
              <Badge tone="ok">{lvl}</Badge>
            </span>
          ))}
          <span className="muted t-xs">→</span>
          <Tip text="The topic column is a content descriptor, not a verified syllabus Topic level. It equals the subtopic name on 6,843 of the 23,654 GROUP BY rows of the subtopics payload — rows, not questions — and otherwise holds per-question content tags (one subtopic carries 369 of them). The bank itself holds 31,318 questions.">
            <Badge tone="warn">Topic — not verifiable</Badge>
          </Tip>
        </div>
        <p className="t-2xs muted" style={{ marginTop: 10, maxWidth: '80ch' }}>
          Subject, chapter and subtopic are directly identified in the data. A <em>topic</em> level between chapter and
          subtopic cannot be asserted: the stored <span className="t-mono">topic</span> column behaves as a content tag,
          not as a syllabus node. {fmt(inv.stats.nodes_with_multiple_topic_labels)} subtopics carry more than one stored
          label. Nothing is invented to fill the missing level.
        </p>
      </Panel>

      <Panel title="What this screen can and cannot prove" help="Written down so a number is never read as more than the payload supports.">
        <ul className="t-xs" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.8, color: 'var(--ink-2)' }}>
          {inv.limits.map((l) => (
            <li key={l}>{l}</li>
          ))}
          <li>
            Blueprint membership is shown as <strong>unavailable</strong>, not as “outside scope”, because the payload
            carries no blueprint column and inferring it from syllabus membership is explicitly forbidden.
          </li>
        </ul>
        <div className="banner banner-warn" style={{ marginTop: 12 }}>
          <Info size={14} style={{ flex: 'none', marginTop: 2 }} />
          <div className="t-2xs">
            No canonical topic/subtopic master table is exposed by the backend, so a subtopic that has <em>no row at all</em>{' '}
            cannot be listed. Only subtopics present in the payload — including any with a zero count — appear here. See{' '}
            <span className="t-mono">docs/SUBTOPIC-IDENTITY.md</span> §4.
          </div>
        </div>
      </Panel>
    </div>
  );
}

function DimBar({ bag, max }: { bag: Record<string, number>; max: number }) {
  const entries = Object.entries(bag).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  if (!entries.length) return <span className="muted">—</span>;
  const top = entries[0];
  return (
    <span title={entries.map(([k, v]) => `${k}: ${v}`).join(' · ')}>
      <span className="t-mono">{top[0]}</span> <span className="muted">({fmt(top[1])})</span>
      {entries.length > 1 && <span className="muted"> +{entries.length - 1}</span>}
      <div style={{ marginTop: 3 }}>
        <Bar value={top[1]} max={max || 1} />
      </div>
    </span>
  );
}

export { TriangleAlert };
export type { SubtopicNode };
