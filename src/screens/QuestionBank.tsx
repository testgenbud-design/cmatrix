import { useEffect, useMemo, useState } from 'react';
import { Download, Search, X } from 'lucide-react';
import { useData } from '../data/DataProvider';
import { cognitiveLabel, cognitiveSort, subjectLabel } from '../lib/normalize';
import {
  Badge,
  Bar,
  EmptyState,
  ErrorState,
  FilterSelect,
  Loading,
  Pagination,
  Panel,
  SortMark,
  StatStrip,
  StatusBadge,
  Tip,
  fmt,
  useSort,
} from '../components/ui';
import { Distribution } from '../components/charts';
import type { RouterState } from '../router';
import type { Scope } from '../App';
import { downloadCsv } from '../lib/download';

/**
 * The backend returns aggregate rows (chapter / subtopic / slotbank level),
 * not individual question records — no question ids, stems or answers exist in
 * any view. So this screen is an *inventory explorer*: it never fabricates
 * individual question rows. If a future view supplies question-level records,
 * the table below can switch on it, and until then the note says so plainly.
 */

type Level = 'chapter' | 'subtopic' | 'slot';

export function QuestionBank({ router, scope }: { router: RouterState; scope: Scope }) {
  const { bank, views, load } = useData();
  const [level, setLevel] = useState<Level>((router.params.get('level') as Level) || 'chapter');
  const [search, setSearch] = useState(router.params.get('q') ?? '');
  const [subject, setSubject] = useState(router.params.get('subject') ?? scope.subject ?? '');
  const [klass, setKlass] = useState(router.params.get('class') ?? scope.klass ?? '');
  const [chapter, setChapter] = useState(router.params.get('chapter') ?? '');
  const [qtype, setQtype] = useState(router.params.get('type') ?? '');
  const [marks, setMarks] = useState(router.params.get('marks') ?? '');
  const [difficulty, setDifficulty] = useState(router.params.get('difficulty') ?? '');
  const [cognitive, setCognitive] = useState(router.params.get('cognitive') ?? '');
  const [onlyGaps, setOnlyGaps] = useState(router.params.get('empty') === '1');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  useEffect(() => setPage(1), [level, search, subject, klass, chapter, qtype, marks, difficulty, cognitive, onlyGaps]);

  // Keep the URL in step (replace, so the back button is not spammed).
  useEffect(() => {
    const t = setTimeout(() => {
      router.navigate(
        'bank',
        {
          level,
          q: search || null,
          subject: subject || null,
          class: klass || null,
          chapter: chapter || null,
          type: qtype || null,
          marks: marks || null,
          difficulty: difficulty || null,
          cognitive: cognitive || null,
          empty: onlyGaps ? '1' : null,
        },
        true,
      );
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [level, search, subject, klass, chapter, qtype, marks, difficulty, cognitive, onlyGaps]);

  const subjects = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of bank.summary) m.set(r.subject_code ?? '—', (m.get(r.subject_code ?? '—') ?? 0) + (r.usable ?? 0));
    return [...m.entries()].map(([k, v]) => ({ value: k, label: subjectLabel(k), count: v })).sort((a, b) => a.label.localeCompare(b.label));
  }, [bank.summary]);

  const classes = useMemo(() => [...new Set(bank.summary.map((r) => String(r.class ?? '')).filter(Boolean))].sort(), [bank.summary]);

  const chapters = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of bank.summary) {
      if (subject && r.subject_code !== subject) continue;
      if (klass && String(r.class) !== klass) continue;
      m.set(r.chapter_code, r.chapter);
    }
    return [...m.entries()].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  }, [bank.summary, subject, klass]);

  const rowsChapter = useMemo(
    () =>
      bank.summary.filter((r) => {
        if (subject && r.subject_code !== subject) return false;
        if (klass && String(r.class) !== klass) return false;
        if (chapter && r.chapter_code !== chapter) return false;
        if (search) {
          const q = search.toLowerCase();
          if (!`${r.chapter} ${r.chapter_code} ${r.subject_code}`.toLowerCase().includes(q)) return false;
        }
        if (onlyGaps && (r.usable ?? 0) > 0) return false;
        return true;
      }),
    [bank.summary, subject, klass, chapter, search, onlyGaps],
  );

  const rowsSubtopic = useMemo(
    () =>
      bank.subtopics.filter((r) => {
        if (subject && r.subject_code !== subject) return false;
        if (klass && String(r.class) !== klass) return false;
        if (chapter && r.chapter_code !== chapter) return false;
        if (qtype && r.question_type !== qtype) return false;
        if (marks && String(r.marks) !== marks) return false;
        if (difficulty && r.difficulty !== difficulty) return false;
        if (cognitive && r.cognitive !== cognitive) return false;
        if (search) {
          const q = search.toLowerCase();
          const hay = `${r.chapter} ${r.topic} ${r.subtopic} ${r.subtopic_id} ${r.question_type}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        if (onlyGaps && (r.eligible ?? 0) > 0) return false;
        return true;
      }),
    [bank.subtopics, subject, klass, chapter, qtype, marks, difficulty, cognitive, search, onlyGaps],
  );

  const rowsSlot = useMemo(
    () =>
      bank.slotbank.filter((r) => {
        if (subject && r.subject_code !== subject) return false;
        if (klass && String(r.class) !== klass) return false;
        if (chapter && r.chapter_code !== chapter) return false;
        if (qtype && r.question_type !== qtype) return false;
        if (marks && String(r.marks) !== marks) return false;
        if (difficulty && r.difficulty_norm !== difficulty) return false;
        if (cognitive && r.cognitive !== cognitive) return false;
        if (search) {
          const q = search.toLowerCase();
          if (!`${r.chapter} ${r.chapter_code} ${r.question_type}`.toLowerCase().includes(q)) return false;
        }
        if (onlyGaps && (r.n_usable ?? 0) > 0) return false;
        return true;
      }),
    [bank.slotbank, subject, klass, chapter, qtype, marks, difficulty, cognitive, search, onlyGaps],
  );

  const active = level === 'chapter' ? rowsChapter : level === 'subtopic' ? rowsSubtopic : rowsSlot;
  const { rows: sorted, sort, toggle } = useSort(active as unknown as Array<Record<string, unknown>>, null);
  const pageRows = sorted.slice((page - 1) * pageSize, page * pageSize);

  const totals = useMemo(() => {
    const usable = active.reduce((a, r) => a + Number((r as { usable?: number; eligible?: number; n_usable?: number }).usable ?? (r as { eligible?: number }).eligible ?? (r as { n_usable?: number }).n_usable ?? 0), 0);
    return { rows: active.length, usable };
  }, [active]);

  const typeOptions = useMemo(
    () => [...new Set(bank.capacity.map((c) => c.question_type))].sort().map((t) => ({ value: t, label: t })),
    [bank.capacity],
  );
  const marksOptions = useMemo(
    () =>
      [...new Set(bank.capacity.map((c) => c.marks))].sort((a, b) => a - b).filter((m) => m != null).map((m) => ({ value: String(m), label: `${m} marks` })),
    [bank.capacity],
  );

  const state = views.subtopics;
  const loading = state?.status === 'loading' && bank.subtopics.length === 0;
  const failed = state?.status === 'error' && bank.subtopics.length === 0;

  function exportCurrent() {
    const header = level === 'chapter'
      ? ['Board', 'Class', 'Subject Code', 'Chapter Code', 'Chapter', 'Total', 'With Answer', 'Usable', 'Unused']
      : level === 'subtopic'
        ? ['Board', 'Class', 'Subject Code', 'Chapter Code', 'Chapter', 'Topic', 'Subtopic', 'Subtopic ID', 'Question Type', 'Marks', 'Difficulty', 'Cognitive', 'Eligible', 'Raw Rows', 'Excluded Rows']
        : ['Board', 'Class', 'Subject Code', 'Chapter Code', 'Chapter', 'Question Type', 'Marks', 'Difficulty', 'Cognitive', 'Versions', 'Usable', 'Questions', 'Families', 'Bad Status', 'No Answer', 'Needs Review'];
    const body = level === 'chapter'
      ? rowsChapter.map((r) => [r.board, r.class, r.subject_code, r.chapter_code, r.chapter, r.total, r.with_answer, r.usable, r.unused])
      : level === 'subtopic'
        ? rowsSubtopic.map((r) => [r.board, r.class, r.subject_code, r.chapter_code, r.chapter, r.topic, r.subtopic, r.subtopic_id, r.question_type, r.marks, r.difficulty, r.cognitive, r.eligible, r.raw_rows, r.excluded_rows])
        : rowsSlot.map((r) => [r.board, r.class, r.subject_code, r.chapter_code, r.chapter, r.question_type, r.marks, r.difficulty_norm, r.cognitive, r.n_versions, r.n_usable, r.n_questions, r.n_families, r.n_bad_status, r.n_no_answer, r.n_review]);
    downloadCsv(`mytst-bank-${level}`, [header, ...body]);
  }

  const cognitiveDist = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of rowsSubtopic) {
      const label = cognitiveLabel(r.cognitive);
      m.set(label, (m.get(label) ?? 0) + (r.eligible ?? 0));
    }
    return [...m.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => cognitiveSort(a.label, b.label));
  }, [rowsSubtopic]);

  return (
    <div className="page stack">
      <header className="row-between wrap">
        <div>
          <h1 className="t-title">Question bank</h1>
          <p className="t-sm" style={{ maxWidth: '74ch' }}>
            Inventory as the backend reports it: chapter totals, subtopic × type × marks cells, and question-family
            slots. This screen shows aggregates; individual question records are available through the Question
            Explorer when the live questions view responds. A standalone file does not embed those records.
          </p>
        </div>
        <button className="btn" onClick={exportCurrent} type="button">
          <Download size={14} /> Export this view
        </button>
      </header>

      <StatStrip
        items={[
          { label: 'Rows in view', value: fmt(totals.rows), note: level === 'chapter' ? 'chapters' : level === 'subtopic' ? 'subtopic cells' : 'question slots' },
          { label: 'Eligible questions', value: fmt(totals.usable), note: 'status valid/approved/imported + answer' },
          { label: 'Subjects', value: fmt(new Set(bank.summary.map((r) => r.subject_code)).size) },
          { label: 'Subtopic ids', value: fmt(new Set(bank.subtopics.map((s) => s.subtopic_id)).size) },
        ]}
      />

      <Panel
        title="Explore inventory"
        help="Filters apply to the table and to the CSV you export from it."
        bodyClass="tight"
        actions={
          <>
            <div className="seg" role="group" aria-label="Granularity">
              {(['chapter', 'subtopic', 'slot'] as const).map((l) => (
                <button key={l} aria-pressed={level === l} onClick={() => setLevel(l)} type="button">
                  {l === 'chapter' ? 'Chapters' : l === 'subtopic' ? 'Subtopics' : 'Slots'}
                </button>
              ))}
            </div>
          </>
        }
      >
        <div className="panel-body" style={{ borderBottom: '1px solid var(--line-inset)' }}>
          <div className="row wrap" style={{ gap: 10, alignItems: 'flex-end' }}>
            <div className="search">
              <Search size={14} />
              <input
                className="input"
                placeholder={level === 'chapter' ? 'Search chapters' : 'Search topic, subtopic or id'}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label="Search"
              />
            </div>
            <FilterSelect label="Subject" value={subject} options={subjects} onChange={setSubject} />
            <FilterSelect label="Class" value={klass} options={classes.map((c) => ({ value: c, label: `Class ${c}` }))} onChange={setKlass} />
            <FilterSelect label="Chapter" value={chapter} options={chapters} onChange={setChapter} />
            {level !== 'chapter' && <FilterSelect label="Type" value={qtype} options={typeOptions} onChange={setQtype} />}
            {level !== 'chapter' && <FilterSelect label="Marks" value={marks} options={marksOptions} onChange={setMarks} />}
            {level !== 'chapter' && (
              <FilterSelect
                label="Difficulty"
                value={difficulty}
                options={['easy', 'medium', 'hard'].map((d) => ({ value: d, label: d }))}
                onChange={setDifficulty}
              />
            )}
            <label className="checkbox" style={{ marginBottom: 6 }}>
              <input type="checkbox" checked={onlyGaps} onChange={(e) => setOnlyGaps(e.target.checked)} />
              Only zero-coverage
            </label>
            {(search || subject || klass || chapter || qtype || marks || difficulty || cognitive || onlyGaps) && (
              <button
                className="btn btn-sm btn-ghost"
                style={{ marginBottom: 3 }}
                onClick={() => {
                  setSearch('');
                  setSubject(scope.subject ?? '');
                  setKlass(scope.klass ?? '');
                  setChapter('');
                  setQtype('');
                  setMarks('');
                  setDifficulty('');
                  setCognitive('');
                  setOnlyGaps(false);
                }}
                type="button"
              >
                <X size={12} /> Clear filters
              </button>
            )}
          </div>
        </div>

        {loading && <Loading label="Loading subtopic inventory" />}
        {failed && <ErrorState message={state?.error ?? 'unavailable'} onRetry={() => void load({ force: true })} />}

        {!loading && !failed && (
          <>
            <div className="table-wrap">
              {level === 'chapter' && (
                <table className="data">
                  <thead>
                    <tr>
                      <th className="sortable" onClick={() => toggle('chapter')}>
                        Chapter <SortMark active={sort?.key === 'chapter'} dir={sort?.dir ?? 'asc'} />
                      </th>
                      <th className="sortable" onClick={() => toggle('subject_code')}>
                        Subject <SortMark active={sort?.key === 'subject_code'} dir={sort?.dir ?? 'asc'} />
                      </th>
                      <th>Code</th>
                      <th className="num sortable" onClick={() => toggle('total')}>
                        Rows <SortMark active={sort?.key === 'total'} dir={sort?.dir ?? 'asc'} />
                      </th>
                      <th className="num sortable" onClick={() => toggle('with_answer')}>
                        With answer <SortMark active={sort?.key === 'with_answer'} dir={sort?.dir ?? 'asc'} />
                      </th>
                      <th className="num sortable" onClick={() => toggle('usable')}>
                        Eligible <SortMark active={sort?.key === 'usable'} dir={sort?.dir ?? 'asc'} />
                      </th>
                      <th style={{ minWidth: 130 }}>Eligible share</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(pageRows as unknown as typeof rowsChapter).map((r) => (
                      <tr key={`${r.subject_code}-${r.chapter_code}`}>
                        <td>
                          <button className="linkish truncate" style={{ maxWidth: '42ch', display: 'block' }} onClick={() => { setChapter(r.chapter_code); setLevel('subtopic'); }} type="button">
                            {r.chapter}
                          </button>
                        </td>
                        <td className="tight">{subjectLabel(r.subject_code)}</td>
                        <td className="tight t-mono">{r.chapter_code}</td>
                        <td className="num">{fmt(r.total)}</td>
                        <td className="num">{fmt(r.with_answer)}</td>
                        <td className="num">{r.usable === 0 ? <span className="zero">0</span> : fmt(r.usable)}</td>
                        <td>
                          <div className="meter">
                            <Bar value={r.usable} max={Math.max(1, r.total)} tone={r.usable === 0 ? 'bad' : undefined} />
                            <span className="t-2xs muted nowrap">{r.total ? Math.round((r.usable / r.total) * 100) : 0}%</span>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {pageRows.length === 0 && (
                      <tr>
                        <td colSpan={7}>
                          <EmptyState title="No chapters match" body="Clear a filter or widen the scope." />
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              )}

              {level === 'subtopic' && (
                <table className="data">
                  <thead>
                    <tr>
                      <th className="sortable" onClick={() => toggle('subtopic')}>Subtopic</th>
                      <th>Chapter</th>
                      <th>Subtopic ID</th>
                      <th>Type</th>
                      <th className="num">Marks</th>
                      <th>Difficulty</th>
                      <th>Cognitive</th>
                      <th className="num sortable" onClick={() => toggle('eligible')}>
                        Eligible <SortMark active={sort?.key === 'eligible'} dir={sort?.dir ?? 'asc'} />
                      </th>
                      <th className="num">Raw</th>
                      <th className="num">Excluded</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(pageRows as unknown as typeof rowsSubtopic).map((r, i) => (
                      <tr key={`${r.subtopic_id}-${r.question_type}-${r.marks}-${i}`}>
                        <td>
                          <span className="cell-clip" title={r.subtopic ?? ''}>{r.subtopic ?? '—'}</span>
                        </td>
                        <td><span className="cell-clip" title={r.chapter}>{r.chapter}</span></td>
                        <td className="t-mono tight">{r.subtopic_id}</td>
                        <td className="tight">{r.question_type}</td>
                        <td className="num">{r.marks}</td>
                        <td className="tight">{r.difficulty}</td>
                        <td className="tight">{r.cognitive}</td>
                        <td className="num">{r.eligible === 0 ? <span className="zero">0</span> : fmt(r.eligible)}</td>
                        <td className="num">{fmt(r.raw_rows)}</td>
                        <td className="num">{fmt(r.excluded_rows)}</td>
                      </tr>
                    ))}
                    {pageRows.length === 0 && (
                      <tr>
                        <td colSpan={10}>
                          <EmptyState title="No subtopic cells match" body="This is often a real finding: the filter combination has no inventory." />
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              )}

              {level === 'slot' && (
                <table className="data">
                  <thead>
                    <tr>
                      <th>Chapter</th>
                      <th>Type</th>
                      <th className="num">Marks</th>
                      <th>Difficulty</th>
                      <th>Structural type</th>
                      <th className="num">Versions</th>
                      <th className="num sortable" onClick={() => toggle('n_usable')}>
                        Usable <SortMark active={sort?.key === 'n_usable'} dir={sort?.dir ?? 'asc'} />
                      </th>
                      <th className="num">Families</th>
                      <th className="num">Bad status</th>
                      <th className="num">No answer</th>
                      <th className="num">Review</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(pageRows as unknown as typeof rowsSlot).map((r, i) => (
                      <tr key={`${r.chapter_code}-${r.question_type}-${r.marks}-${r.difficulty_norm}-${i}`}>
                        <td><span className="cell-clip" title={r.chapter}>{r.chapter}</span></td>
                        <td className="tight">{r.question_type}</td>
                        <td className="num">{r.marks}</td>
                        <td className="tight">{r.difficulty_norm}</td>
                        <td className="tight">{r.structure ?? '—'}</td>
                        <td className="num">{fmt(r.n_versions)}</td>
                        <td className="num">{r.n_usable === 0 ? <span className="zero">0</span> : fmt(r.n_usable)}</td>
                        <td className="num">{fmt(r.n_families)}</td>
                        <td className="num">{r.n_bad_status ? <Badge tone="warn">{fmt(r.n_bad_status)}</Badge> : '0'}</td>
                        <td className="num">{fmt(r.n_no_answer)}</td>
                        <td className="num">{r.n_review ? <Badge tone="warn">{fmt(r.n_review)}</Badge> : '0'}</td>
                      </tr>
                    ))}
                    {pageRows.length === 0 && (
                      <tr>
                        <td colSpan={11}>
                          <EmptyState title="No slots match" />
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              )}
            </div>
            <Pagination page={page} pageSize={pageSize} total={active.length} onPage={setPage} onPageSize={setPageSize} />
          </>
        )}
      </Panel>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 'var(--sp-5)' }} className="qb-grid">
        <Panel title="Cognitive spread of eligible questions" help="From the backend cognitive view; 'unclassified' means the metadata is missing, not that the level is zero.">
          <Distribution data={cognitiveDist} valueFormat={fmt} />
        </Panel>
        <Panel
          title="Data-quality signals"
          help="Conflicts the backend reports for subtopic ids: the same id spanning several chapters or topics. These break exact matching and are why some blueprint requirements resolve as unverified."
        >
          {bank.conflicts.length === 0 ? (
            <EmptyState title="No id conflicts reported" />
          ) : (
            <div className="stack" style={{ gap: 10 }}>
              <div className="row-between">
                <span className="t-sm">{fmt(bank.conflicts.length)} conflicting subtopic ids</span>
                <Badge tone="warn">{fmt(bank.conflicts.reduce((a, c) => a + (c.n ?? 0), 0))} rows</Badge>
              </div>
              <div className="table-wrap" style={{ maxHeight: 260 }}>
                <table className="data">
                  <thead>
                    <tr>
                      <th>Subtopic ID</th>
                      <th>Kind</th>
                      <th className="num">Rows affected</th>
                      <th>Sample span</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bank.conflicts.slice(0, 60).map((c) => (
                      <tr key={`${c.subtopic_id}-${c.kind}`}>
                        <td className="t-mono">{c.subtopic_id}</td>
                        <td>{c.kind}</td>
                        <td className="num">{fmt(c.n)}</td>
                        <td className="t-mono">{c.sample ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="t-2xs muted">
                <Tip text="The blueprint matcher uses exact subtopic_id matching. Where an id spans multiple chapters the match is still exact, but the id may describe more than one chapter in the source data.">
                  <span>Why this matters for coverage →</span>
                </Tip>
              </div>
            </div>
          )}
        </Panel>
      </div>

      <style>{`
        @media (max-width: 1080px) { .qb-grid { grid-template-columns: minmax(0,1fr) !important; } }
      `}</style>
    </div>
  );
}
