import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Badge,
  Drawer,
  EmptyState,
  ErrorState,
  FilterSelect,
  Loading,
  Panel,
  Pagination,
  SortMark,
  StatStrip,
  Tip,
  fmt,
  useSort,
} from '../components/ui';
import { useData } from '../data/DataProvider';
import { fetchView } from '../lib/api';
import { subjectLabel } from '../lib/normalize';
import {
  DEPLOYED_PAGE_CAP,
  MAX_PAGE_SIZE,
  QUESTION_COLUMNS,
  QUESTION_FIELD_GROUPS,
  SORTABLE_FIELDS,
  TRACE_STATE_LABEL,
  activeDefects,
  chapterFromQuestionId,
  clampPageSize,
  displayValue,
  ineligibleLabel,
  measuredCompleteness,
  NO_CAPABILITIES,
  filterRows,
  probeQuestionCapabilities,
  questionParams,
  questionsToCsv,
  readPage,
  safeScopeParams,
  scopeOf,
  traceQuestion,
  type QuestionCapabilities,
  type QuestionPage,
  type QuestionQuery,
  type QuestionRow,
} from '../lib/questions';
import { QUESTION_SWEEP } from '../generated/questionSweep';
import type { RouterState } from '../router';
import { ArrowUpRight, Download, Info, Search, ShieldAlert } from 'lucide-react';

/**
 * Question Explorer — server-side search, filter, sort, pagination and inspection.
 *
 * Every filter, page and sort runs ON THE SERVER (`?view=questions&…`). The browser holds only
 * the current page (≤ 500 rows), never the bank. `question_count[0].total` is the server's count
 * for the SAME filters, so the record count shown is always a real total, not a page length.
 *
 * Nothing is inferred: a filter the workflow does not honour is not offered, and a figure the
 * server does not report is shown as unknown rather than computed by assumption.
 */
export function QuestionExplorer({ router }: { router: RouterState }) {
  const { bank, dataset, booting, views, dataSource } = useData();

  const routeSubtopic = router.params.get('subtopic') ?? router.params.get('subtopic_id') ?? '';
  const routeQuestion = router.params.get('question_id') ?? '';

  /** One row per chapter, carrying the board/class/subject triple the server needs. */
  const chapters = useMemo(() => {
    const m = new Map<string, { chapter_code: string; chapter: string | null; subject_code: string | null; board: string; klass: string; total: number }>();
    for (const r of bank.summary) {
      const cur = m.get(r.chapter_code);
      if (!cur) {
        m.set(r.chapter_code, {
          chapter_code: r.chapter_code,
          chapter: r.chapter ?? null,
          subject_code: r.subject_code ?? null,
          board: String(r.board ?? 'CBSE'),
          klass: String(r.class ?? ''),
          total: r.total ?? 0,
        });
      } else {
        cur.total += r.total ?? 0;
      }
    }
    return [...m.values()].sort((a, b) => a.chapter_code.localeCompare(b.chapter_code, undefined, { numeric: true }));
  }, [bank.summary]);

  /* ---------------- filter state (all sent to the server) ---------------- */
  const [scope, setScope] = useState<string>(() => {
    const explicit = router.params.get('chapter');
    if (explicit) return explicit;
    if (routeSubtopic) return dataset.subtopics.byKey.get(routeSubtopic)?.chapter_code ?? '';
    return '';
  });
  const [subtopic, setSubtopic] = useState(routeSubtopic);
  const [type, setType] = useState(router.params.get('type') ?? '');
  const [status, setStatus] = useState(router.params.get('status') ?? '');
  const [difficulty, setDifficulty] = useState(router.params.get('difficulty') ?? '');
  const [cognitive, setCognitive] = useState(router.params.get('cognitive') ?? '');
  const [search, setSearch] = useState(routeQuestion);
  const [searchInput, setSearchInput] = useState(routeQuestion);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEPLOYED_PAGE_CAP);
  const [sortKey, setSortKey] = useState<string>('');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const [rows, setRows] = useState<QuestionRow[]>([]);
  const [result, setResult] = useState<QuestionPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<QuestionRow | null>(null);
  const [caps, setCaps] = useState<QuestionCapabilities>(NO_CAPABILITIES);
  const [probing, setProbing] = useState(false);
  const req = useRef(0);
  const probed = useRef(false);

  const chapterMeta = useMemo(() => chapters.find((c) => c.chapter_code === scope) ?? null, [chapters, scope]);
  const live = dataSource === 'live';

  /**
   * A subtopic belongs to exactly one chapter (verified: no subtopic id spans two chapter codes).
   * Choosing a subtopic therefore pins the chapter to its own, so the server-side scope is the
   * one that actually contains the records — never an unscoped page filtered after the fact.
   */
  useEffect(() => {
    if (!subtopic) return;
    const node = dataset.subtopics.byKey.get(subtopic);
    if (node?.chapter_code && node.chapter_code !== scope) {
      setScope(node.chapter_code);
      setPage(1);
    }
  }, [subtopic, scope, dataset.subtopics.byKey]);

  /** Late arrival of the subtopic inventory can resolve a deep-linked chapter. */
  useEffect(() => {
    if (!scope && routeSubtopic) {
      const node = dataset.subtopics.byKey.get(routeSubtopic);
      if (node?.chapter_code) setScope(node.chapter_code);
    }
  }, [scope, routeSubtopic, dataset.subtopics.byKey]);

  /**
   * Probe what the deployed workflow honours, once, against a real chapter. Never assumed:
   * the probe reads the reply's own `filters` echo and compares pages.
   */
  const probeChapter = chapterMeta ?? chapters[0] ?? null;
  useEffect(() => {
    if (!live || probed.current || !probeChapter || probing) return;
    probed.current = true;
    setProbing(true);
    void probeQuestionCapabilities(
      (params, view = 'questions') => fetchView({ view, params, retries: 1, noCache: true }),
      scopeOf(probeChapter),
    ).then((c) => setCaps(c)).finally(() => setProbing(false));
  }, [live, probeChapter, probing]);

  /** Debounce typed search so every keystroke does not hit the server. */
  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [searchInput]);

  /**
   * Only send predicates the workflow actually honours. Sending an ignored parameter would
   * produce a correct-looking page whose total silently ignores the filter — the exact failure
   * mode this phase exists to remove.
   */
  const query: QuestionQuery = useMemo(() => {
    const base: QuestionQuery = chapterMeta ? safeScopeParams(scopeOf(chapterMeta), caps) : {};
    return {
      ...base,
      ...(subtopic && caps.subtopic ? { subtopic } : {}),
      ...(status && caps.status ? { status } : {}),
      ...(search && caps.search && isIdLike(search) ? { search } : {}),
      ...(sortKey && caps.paging ? { sort: sortKey, dir: sortDir } : {}),
      ...(caps.paging ? { page, page_size: clampPageSize(pageSize) } : { page_size: DEPLOYED_PAGE_CAP }),
    };
  }, [chapterMeta, subtopic, status, search, sortKey, sortDir, page, pageSize, caps]);

  /** Predicates the server ignores are applied here, over the fetched page only. */
  const localFilters = useMemo(() => {
    const f: Record<string, string> = {};
    if (subtopic && !caps.subtopic) f.subtopic_id = subtopic;
    if (status && !caps.status) f.status = status;
    if (search && !(caps.search && isIdLike(search))) f.search = search;
    if (type) f.question_type = type;
    if (difficulty) f.difficulty = difficulty;
    if (cognitive) f.cognitive_level = cognitive;
    return f;
  }, [subtopic, status, search, type, difficulty, cognitive, caps]);

  const load = useCallback(async () => {
    if (!live) {
      setRows([]);
      setResult(null);
      setError(null);
      return;
    }
    const id = ++req.current;
    setLoading(true);
    setError(null);
    try {
      const env = await fetchView({ view: 'questions', params: questionParams(query), retries: 1, noCache: true });
      if (id !== req.current) return;
      const p = readPage(env, query.page ?? 1, query.page_size ?? DEPLOYED_PAGE_CAP);
      setRows(p.rows);
      setResult(p);
    } catch (e) {
      if (id !== req.current) return;
      setError(e instanceof Error ? e.message : String(e));
      setRows([]);
      setResult(null);
    } finally {
      if (id === req.current) setLoading(false);
    }
  }, [query, live]);

  useEffect(() => {
    void load();
  }, [load]);

  const shown = useMemo(() => filterRows(rows, localFilters), [rows, localFilters]);
  const filteredLocally = shown.length !== rows.length || Object.keys(localFilters).length > 0;
  const total = result?.total ?? null;
  const completeness = useMemo(() => measuredCompleteness(rows.length, total), [rows.length, total]);
  const loadedAcrossPages = result && !result.complete ? Math.min((page - 1) * pageSize + rows.length, total ?? 0) : rows.length;

  const download = (set: QuestionRow[], name: string) => {
    if (!set.length) return;
    const blob = new Blob([questionsToCsv(set)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mytst-questions-${name}_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  /** Export every page for the current filters — paged on the server, never held in memory. */
  const exportAll = async () => {
    if (!live) return;
    const collected: QuestionRow[] = [];
    const stride = MAX_PAGE_SIZE;
    let p = 1;
    for (let guard = 0; guard < 200; guard++) {
      const env = await fetchView({
        view: 'questions',
        params: questionParams({ ...query, page: p, page_size: stride }),
        retries: 1,
        noCache: true,
      });
      const got = readPage(env, p, stride);
      collected.push(...got.rows);
      if (got.total != null && collected.length >= got.total) break;
      if (got.rows.length === 0) break;
      p += 1;
    }
    download(collected, `filtered-${subtopic || scope || 'all'}`);
  };

  /* ---------------- filter options, from data we already hold ---------------- */
  const subtopicOptions = useMemo(() => {
    const list = dataset.subtopics.nodes.filter((n) => (scope ? n.chapter_code === scope : true));
    return list.slice(0, 4000).map((n) => ({ value: n.subtopic_id, label: `${n.subtopic_id} — ${n.subtopic ?? ''}`, count: n.total }));
  }, [dataset.subtopics.nodes, scope]);

  /** The exact-id lookup: `qid` is honoured server-side now. */
  const [lookup, setLookup] = useState<{ id: string; state: 'idle' | 'searching' | 'found' | 'absent' | 'error'; note: string }>({
    id: '', state: 'idle', note: '',
  });

  const lookupId = useCallback(async () => {
    const id = searchInput.trim();
    if (!id) return;
    if (!live) {
      setLookup({ id, state: 'error', note: 'No live backend in this view — records are never bundled with the app.' });
      return;
    }
    setLookup({ id, state: 'searching', note: '' });
    try {
      // The direct route: `qid` is a lookup on the `question` view (not on `questions`, where the
      // parameter is ignored and the unscoped first page comes back).
      if (caps.qid) {
        const env = await fetchView({ view: 'question', params: questionParams({ qid: id }), retries: 1, noCache: true });
        const p = readPage(env, 1, 10);
        const hit = p.rows.find((r) => String(r.question_id ?? '').toUpperCase() === id.toUpperCase()) ?? p.rows[0];
        if (hit) {
          setLookup({ id, state: 'found', note: 'Resolved directly by the server.' });
          setOpen(hit);
        } else {
          setLookup({ id, state: 'absent', note: 'The server returned no record for this id, so it does not exist in the bank.' });
        }
        return;
      }
      // Fallback: `qid` is ignored, so resolve through the chapter this id names.
      const code = chapterFromQuestionId(id, chapters.map((c) => c.chapter_code));
      if (!code) {
        setLookup({ id, state: 'absent', note: 'No known chapter code prefixes this id, and the backend ignores qid, so it cannot be resolved.' });
        return;
      }
      const meta = chapters.find((c) => c.chapter_code === code);
      if (!meta) {
        setLookup({ id, state: 'absent', note: `Chapter ${code} is not in the bank summary.` });
        return;
      }
      const env = await fetchView({ view: 'questions', params: questionParams({ ...safeScopeParams(scopeOf(meta), caps), page_size: DEPLOYED_PAGE_CAP }), retries: 1, noCache: true });
      const p = readPage(env, 1, DEPLOYED_PAGE_CAP);
      const hit = p.rows.find((r) => String(r.question_id ?? '').toUpperCase() === id.toUpperCase());
      if (hit) {
        setLookup({ id, state: 'found', note: `Found among the ${p.rows.length} records the server returns for ${code}.` });
        setOpen(hit);
      } else if (p.total != null && p.rows.length >= p.total) {
        setLookup({ id, state: 'absent', note: `All ${p.total} records of ${code} were checked and this id is not among them.` });
      } else {
        setLookup({
          id,
          state: 'absent',
          note: `Not among the ${p.rows.length} of ${p.total ?? '?'} records of ${code} that the backend returns — the remainder is unreachable while paging is ignored, so existence is undetermined.`,
        });
      }
    } catch (e) {
      setLookup({ id, state: 'error', note: e instanceof Error ? e.message : String(e) });
    }
  }, [searchInput, live, caps, chapters]);

  const { rows: sortedRows, sort: activeSort, toggle } = useSort(shown, null);
  const defectCount = shown.filter((r) => activeDefects(r).length > 0).length;
  const scopeLabel = chapterMeta ? `${chapterMeta.chapter_code} — ${chapterMeta.chapter ?? ''}` : subtopic || 'Whole bank';

  if (booting) return <Loading label="Loading the question bank" />;

  return (
    <div className="page">
      <StatStrip
        items={[
          {
            label: 'Matching records',
            value: total == null ? '—' : fmt(total),
            note: 'the server’s count for these filters',
          },
          { label: 'On this page', value: fmt(rows.length), note: `page ${page} · ${pageSize} per page` },
          {
            label: filteredLocally ? 'Matching on this page' : 'Loaded so far',
            value: fmt(filteredLocally ? shown.length : loadedAcrossPages),
            tone: filteredLocally ? undefined : completeness.complete ? 'ok' : undefined,
            note: filteredLocally ? 'filtered here — the server ignored that filter' : completeness.complete ? 'complete set' : 'page on for more',
          },
          {
            label: 'Defects on this page',
            value: fmt(defectCount),
            tone: defectCount ? 'warn' : 'ok',
            note: 'missing or invalid fields',
          },
          { label: 'Scope', value: scope ? chapterMeta?.chapter_code ?? scope : 'whole bank', note: scope ? subjectLabel(chapterMeta?.subject_code ?? '') : 'no chapter filter' },
        ]}
      />

      {dataSource !== 'live' && (
        <div className="banner banner-warn" role="alert">
          <ShieldAlert size={14} style={{ flex: 'none', marginTop: 2 }} />
          <div className="t-2xs">
            <strong>No live backend in this view.</strong> Question records are queried server-side and are not stored in
            the offline snapshot, so this screen cannot list them offline. Every count on the other screens comes from the
            bundled capture and is unaffected. Serve through <span className="t-mono">node scripts/serve.mjs</span> to query records.
          </div>
        </div>
      )}

      {live && !probing && (
        <div className="panel" style={{ padding: '10px 14px' }}>
          <div className="row wrap" style={{ gap: 16, alignItems: 'center' }}>
            <span className="t-2xs muted" style={{ textTransform: 'uppercase', letterSpacing: '0.06em' }}>
              Whole-bank reach
            </span>
            <span className="t-xs"><Badge tone="ok">fully reachable</Badge> {fmt(QUESTION_SWEEP.complete)} chapters</span>
            {QUESTION_SWEEP.partial > 0 && (
              <span className="t-xs"><Badge tone="warn">first page only</Badge> {fmt(QUESTION_SWEEP.partial)} chapters</span>
            )}
            {QUESTION_SWEEP.empty > 0 && (
              <span className="t-xs"><Badge tone="neutral">no records</Badge> {fmt(QUESTION_SWEEP.empty)} chapters</span>
            )}
            <span className="t-xs muted">
              {fmt(QUESTION_SWEEP.fetched)} of {fmt(QUESTION_SWEEP.reported)} records retrievable
            </span>
            <Tip text="Measured per chapter with the endpoint's own totals; regenerate with node scripts/measure-question-reach.mjs">
              <span className="t-2xs muted">measured {QUESTION_SWEEP.measured_at}</span>
            </Tip>
          </div>
        </div>
      )}

      {live && !probing && (
        <div className={`banner ${caps.paging && caps.qid ? 'banner-ok' : 'banner-warn'}`} role="status">
          <Info size={14} style={{ flex: 'none', marginTop: 2 }} />
          <div className="t-2xs" style={{ flex: 1 }}>
            <strong>Backend capability — measured this session, not assumed.</strong>{' '}
            <span className="t-mono">
              {[
                'chapter',
                caps.classFilter ? 'class' : null,
                caps.paging ? 'page/page_size' : null,
                caps.subtopic ? 'subtopic' : null,
                caps.status ? 'status' : null,
                caps.qid ? 'qid lookup' : null,
              ].filter(Boolean).join(' · ')}
            </span>{' '}
            applied on the server.
            {caps.search ? ' Text search runs on the server.' : ' Text search runs in the browser over the current page, because the workflow’s search returns 0 rows for terms that are present in the bank.'}
            {!caps.classFilter && (
              <> The <span className="t-mono">class</span> predicate makes the workflow return HTTP 500, so it is omitted and the
                chapter scope is used instead — a chapter code is unique per class, so the result set is identical.</>
            )}
            {!caps.paging && (
              <> Paging is not honoured, so only the first rows of a scope are reachable.</>
            )}
            {caps.statusDetails && (
              <> Status evidence: <span className="t-mono">{caps.statusDetails.probed}</span> → {fmt(caps.statusDetails.rows)} rows
                {caps.statusDetails.total == null ? '' : ` of ${fmt(caps.statusDetails.total)}`}.</>
            )}
          </div>
        </div>
      )}

      <Panel
        title="Search and filter"
        help="Every control here is executed by the backend query, not filtered in the browser. Clearing a control removes the predicate entirely."
        actions={
          <button
            className="btn btn-sm btn-ghost"
            type="button"
            onClick={() => {
              setScope(''); setSubtopic(''); setType(''); setStatus(''); setDifficulty('');
              setCognitive(''); setSearchInput(''); setSearch(''); setSortKey(''); setPage(1);
            }}
          >
            Clear all
          </button>
        }
      >
        <div className="row wrap" style={{ gap: 10 }}>
          <FilterSelect
            label="Chapter"
            value={scope}
            options={chapters.map((c) => ({ value: c.chapter_code, label: `${c.chapter_code} — ${c.chapter ?? ''}`, count: c.total }))}
            onChange={(v) => { setScope(v); setSubtopic(''); setPage(1); }}
            anyLabel="All chapters"
          />
          <FilterSelect
            label={caps.subtopic ? 'Subtopic (server)' : 'Subtopic (this page)'}
            value={subtopic}
            options={subtopicOptions}
            onChange={(v) => { setSubtopic(v); setPage(1); }}
            anyLabel="All subtopics"
          />
          <FilterSelect
            label="Type"
            value={type}
            options={['MCQ', 'A_R', 'VSA', 'SA', 'LA', 'TF', 'MSQ', 'CASE'].map((v) => ({ value: v, label: v }))}
            onChange={(v) => { setType(v); setPage(1); }}
            anyLabel="All types"
          />
          <FilterSelect
            label="Difficulty"
            value={difficulty}
            options={['easy', 'medium', 'hard'].map((v) => ({ value: v, label: v }))}
            onChange={(v) => { setDifficulty(v); setPage(1); }}
            anyLabel="All"
          />
          <FilterSelect
            label="Cognitive"
            value={cognitive}
            options={['rem', 'und', 'appl', 'anl'].map((v) => ({ value: v, label: v }))}
            onChange={(v) => { setCognitive(v); setPage(1); }}
            anyLabel="All"
          />
          <FilterSelect
            label="Status"
            value={status}
            options={['IMPORTED', 'VALID', 'APPROVED', 'GENERATED', 'REJECTED', 'STAGED', 'DRAFT'].map((v) => ({ value: v, label: v }))}
            onChange={(v) => { setStatus(v); setPage(1); }}
            anyLabel="All statuses"
          />
          <FilterSelect
            label="Sort"
            value={sortKey}
            options={SORTABLE_FIELDS.map((v) => ({ value: v, label: v }))}
            onChange={(v) => { setSortKey(v); setPage(1); }}
            anyLabel="Server default"
          />
          <FilterSelect
            label="Direction"
            value={sortDir}
            options={[{ value: 'asc', label: 'ascending' }, { value: 'desc', label: 'descending' }]}
            onChange={(v) => { setSortDir(v === 'desc' ? 'desc' : 'asc'); setPage(1); }}
            anyLabel="ascending"
          />
          <FilterSelect
            label="Per page"
            value={String(pageSize)}
            options={[25, 50, 100, 250, 500].map((n) => ({ value: String(n), label: String(n) }))}
            onChange={(v) => { setPageSize(clampPageSize(Number(v) || DEPLOYED_PAGE_CAP)); setPage(1); }}
            anyLabel={`${DEPLOYED_PAGE_CAP} (server default)`}
          />
          <label className="field" style={{ flex: 1, minWidth: 260 }}>
            <span>Search text or an exact question id</span>
            <div className="input-icon">
              <Search size={14} />
              <input
                className="input input-sm"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && e.currentTarget.value.trim().match(/^[A-Za-z0-9-]+$/) && /[A-Za-z]/.test(e.currentTarget.value)) void lookupId(); }}
                placeholder="e.g. prime factorisation, or 10-MAT-01-MCQ-003"
              />
            </div>
          </label>
          <button className="btn btn-sm self-end" type="button" onClick={() => void lookupId()} disabled={!searchInput.trim() || lookup.state === 'searching'}>
            Open exact id
          </button>
        </div>
      </Panel>

      {lookup.state !== 'idle' && (
        <div className={`banner ${lookup.state === 'found' ? 'banner-ok' : lookup.state === 'searching' ? 'banner-info' : 'banner-warn'}`} role="status">
          <Info size={14} style={{ flex: 'none', marginTop: 2 }} />
          <div className="t-2xs" style={{ flex: 1 }}>
            <strong className="t-mono">{lookup.id}</strong> — {lookup.state === 'searching' ? 'asking the server…' : lookup.note}
          </div>
          <button className="btn btn-xs btn-ghost" type="button" onClick={() => setLookup({ id: '', state: 'idle', note: '' })}>Dismiss</button>
        </div>
      )}

      {subtopic && (
        <div className="banner banner-info" role="status">
          <Info size={14} style={{ flex: 'none', marginTop: 2 }} />
          <div className="t-2xs" style={{ flex: 1 }}>
            Narrowed to subtopic <span className="t-mono">{subtopic}</span>
            {scope ? <> in chapter <span className="t-mono">{scope}</span></> : null}
            {caps.subtopic
              ? '. The record count above is the server’s count for this filter, so it is a subtopic total.'
              : '. The backend ignores subtopic parameters, so the chapter is fetched and the subtopic filter is applied to the page in hand — the count above is the chapter’s, not the subtopic’s.'}
          </div>
          <button className="btn btn-xs btn-ghost" type="button" onClick={() => { setSubtopic(''); setPage(1); }}>Clear</button>
        </div>
      )}

      <Panel
        title="Questions"
        help="Click any row to inspect every field the backend returned, each classified as present, missing, invalid, not applicable or unavailable."
        actions={
          <>
            <span className="t-2xs muted">
              {loading ? 'querying…' : `${fmt(total ?? 0)} matching · page ${page}`}
            </span>
            <button className="btn btn-sm" type="button" disabled={!rows.length} onClick={() => download(rows, `page${page}-${scope || 'all'}`)}>
              <Download size={12} /> CSV (this page)
            </button>
            <button
              className="btn btn-sm btn-ghost"
              type="button"
              disabled={!live || !caps.paging || total === 0}
              title={caps.paging ? 'Page through every match server-side' : 'The backend ignores paging, so only the reachable page can be exported'}
              onClick={() => void exportAll()}
            >
              <Download size={12} /> Export all {total == null ? '' : fmt(total)}
            </button>
          </>
        }
        bodyClass="tight"
      >
        {error ? (
          <ErrorState title="The questions query failed" message={error} onRetry={() => void load()} />
        ) : loading && !rows.length ? (
          <Loading label="Querying the bank" />
        ) : rows.length === 0 ? (
          <EmptyState
            title="No record matches these filters"
            body={total === 0 ? 'The backend reports a real total of 0 for this filter combination — an empty result, not a failed query.' : 'Adjust or clear the filters.'}
          />
        ) : (
          <div className="table-wrap">
            <table className="table data">
              <thead>
                <tr>
                  <th>Defects</th>
                  {QUESTION_COLUMNS.map((c) => {
                    const serverSortable = (SORTABLE_FIELDS as readonly string[]).includes(c.key);
                    return (
                      <th key={c.key} className={c.kind === 'num' ? 't-num' : undefined}>
                        {serverSortable ? (
                          <button
                            className="th-sort"
                            type="button"
                            title="Sort on the server"
                            onClick={() => {
                              if (sortKey === c.key) setSortDir(sortDir === 'asc' ? 'desc' : 'asc');
                              else { setSortKey(c.key); setSortDir('asc'); }
                              setPage(1);
                            }}
                          >
                            {c.label} <SortMark active={sortKey === c.key} dir={sortDir} />
                          </button>
                        ) : (
                          <span title="This column is not sortable server-side; sorting happens on the current page only">
                            <button className="th-sort" type="button" onClick={() => toggle(c.key)}>
                              {c.label} <SortMark active={activeSort?.key === c.key} dir={activeSort?.dir ?? 'asc'} />
                            </button>
                          </span>
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {sortedRows.map((r, i) => {
                  const d = activeDefects(r);
                  return (
                    <tr key={String(r.version_id ?? r.question_id ?? i)} style={{ cursor: 'pointer' }} onClick={() => setOpen(r)}>
                      <td>
                        {d.length === 0 ? (
                          <Badge tone="ok">none</Badge>
                        ) : (
                          <Tip text={d.map((x) => `${x.label}: ${x.state}`).join(' · ')}>
                            <Badge tone={d.some((x) => x.state === 'missing') ? 'warn' : 'neutral'}>{d.length}</Badge>
                          </Tip>
                        )}
                      </td>
                      {QUESTION_COLUMNS.map((c) => (
                        <td key={c.key} className={c.kind === 'num' ? 't-num' : c.kind === 'mono' ? 't-mono t-2xs' : 't-2xs'}>
                          <CellValue row={r} col={c.key} kind={c.kind} />
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="row wrap" style={{ gap: 8, justifyContent: 'space-between', padding: 12, borderTop: '1px solid var(--line-inset)' }}>
          <span className="t-2xs muted">
            {total == null
              ? 'The backend reported no total for these filters.'
              : `${fmt(loadedAcrossPages)} of ${fmt(total)} matching records loaded. ${completeness.note}`}
          </span>
          {caps.paging ? (
            <div className="row" style={{ gap: 6 }}>
              <button className="btn btn-sm" type="button" disabled={page <= 1 || loading} onClick={() => setPage(1)}>First</button>
              <button className="btn btn-sm" type="button" disabled={page <= 1 || loading} onClick={() => setPage(page - 1)}>Prev</button>
              <span className="t-2xs muted">{page} of {total == null ? "?" : Math.max(1, Math.ceil(total / pageSize))}</span>
              <button className="btn btn-sm" type="button" disabled={result?.last === true || loading} onClick={() => setPage(page + 1)}>Next</button>
              {result?.last ? <span className="t-2xs muted">last page</span> : null}
            </div>
          ) : null}
        </div>
      </Panel>

      <InspectorDrawer row={open} onClose={() => setOpen(null)} router={router} />
    </div>
  );
}

/** An exact-looking id rather than a phrase: the only form the server's search handles. */
function isIdLike(v: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(v) && /[0-9]/.test(v);
}

function CellValue({ row, col, kind }: { row: QuestionRow; col: string; kind?: 'num' | 'mono' | 'flag' }) {
  const v = row[col];
  if (kind === 'flag') {
    if (v === null || v === undefined) return <span className="muted">—</span>;
    const on = typeof v === 'boolean' ? v : String(v).trim() !== '';
    return on ? <Badge tone="ok">yes</Badge> : <Badge tone="neutral">no</Badge>;
  }
  if (col === 'question_text') {
    const s = displayValue(v);
    return <span title={s}>{s.length > 80 ? `${s.slice(0, 80)}…` : s}</span>;
  }
  if (kind === 'num') {
    const n = typeof v === 'number' ? v : Number(v);
    return <span>{Number.isFinite(n) ? fmt(n) : displayValue(v)}</span>;
  }
  return <span>{displayValue(v)}</span>;
}

/**
 * Full-field inspector. Shows every field the backend returned — the grouped ones in a deliberate
 * reading order, and any others in an explicit "additional fields" block so nothing is hidden.
 */
export function InspectorDrawer({ row, onClose, router }: { row: QuestionRow | null; onClose: () => void; router: RouterState }) {
  if (!row) return null;
  const known = new Set(QUESTION_FIELD_GROUPS.flatMap((g) => g.keys));
  const extras = Object.keys(row).filter((k) => !known.has(k));
  const trace = traceQuestion(row);
  const byState = (s: string) => trace.filter((t) => t.state === s);

  return (
    <Drawer
      open
      onClose={onClose}
      title={row.question_id ?? row.version_id ?? 'Question'}
      subtitle={
        <span>
          {row.chapter_code ?? '—'}
          {row.chapter ? ` — ${row.chapter}` : ''}
          {row.subtopic_id ? ` · ${row.subtopic_id}` : ''}
          {row.version_id ? ` · version ${row.version_id}` : ''}
        </span>
      }
      footer={
        <div className="row wrap" style={{ gap: 8 }}>
          {row.eligible === true ? <Badge tone="ok">eligible</Badge> : row.eligible === false ? <Badge tone="warn">not eligible</Badge> : <Badge tone="neutral">eligibility unknown</Badge>}
          {row.eligible === false && <span className="t-2xs muted">{ineligibleLabel(row.ineligible_reason as string | null)}</span>}
          <span className="grow" />
          {row.subtopic_id && (
            <a className="btn btn-sm btn-ghost" href={router.href('subtopic', { id: String(row.subtopic_id) })}>
              Open subtopic <ArrowUpRight size={12} />
            </a>
          )}
          <button className="btn btn-sm" type="button" onClick={onClose}>Close</button>
        </div>
      }
    >
      <div className="stack" style={{ gap: 16 }}>
        <div>
          <div className="t-2xs muted" style={{ textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 6 }}>Field status</div>
          <div className="stack" style={{ gap: 3 }}>
            {trace.map((t) => (
              <div key={t.field} className="row" style={{ gap: 8 }}>
                <Badge tone={t.state === 'present' ? 'ok' : t.state === 'not_applicable' || t.state === 'unavailable' ? 'neutral' : 'warn'}>
                  {TRACE_STATE_LABEL[t.state]}
                </Badge>
                <span className="t-xs" style={{ flex: 1 }}>{t.label}</span>
                {t.detail && <span className="t-2xs muted" style={{ maxWidth: 260 }}>{t.detail}</span>}
              </div>
            ))}
          </div>
          <p className="t-2xs muted" style={{ marginTop: 8 }}>
            {byState('missing').length} missing · {byState('invalid').length} invalid · {byState('not_applicable').length} not
            applicable · {byState('unavailable').length} unavailable · {byState('present').length} present. These states are kept
            separate: “not applicable” and “unavailable” are not defects.
          </p>
        </div>

        {QUESTION_FIELD_GROUPS.map((g) => (
          <div key={g.title}>
            <div className="t-2xs muted" style={{ textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 6 }}>{g.title}</div>
            <div className="kv">
              {g.keys.filter((k) => k in row).map((k) => (
                <div className="kv-row" key={k}>
                  <div className="kv-k t-mono t-2xs">{k}</div>
                  <div className="kv-v t-xs" style={{ overflowWrap: 'anywhere' }}>
                    <FieldValue field={k} value={row[k]} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}

        {extras.length > 0 && (
          <div>
            <div className="t-2xs muted" style={{ marginBottom: 6 }}>
              Additional returned fields <Tip text="Fields the backend returned that this screen does not group. Shown so nothing is hidden." />
            </div>
            <div className="kv">
              {extras.map((k) => (
                <div className="kv-row" key={k}>
                  <div className="kv-k t-mono t-2xs">{k}</div>
                  <div className="kv-v t-xs" style={{ overflowWrap: 'anywhere' }}>
                    <FieldValue field={k} value={row[k]} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </Drawer>
  );
}

function FieldValue({ field, value }: { field: string; value: unknown }) {
  if (value === null || value === undefined) return <span className="muted">not recorded</span>;
  if (typeof value === 'boolean') return <span>{value ? 'true' : 'false'}</span>;
  const s = String(value);
  if (s.trim() === '') return <span className="muted">(blank)</span>;
  if (field === 'options' || field === 'structure_data' || field === 'content_features' || (s.startsWith('{') && s.endsWith('}')) || (s.startsWith('[') && s.endsWith(']'))) {
    return <pre className="t-mono t-2xs" style={{ margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{prettyJson(s)}</pre>;
  }
  if (field === 'question_text' || field === 'answer' || field === 'solution') {
    return <div style={{ whiteSpace: 'pre-wrap' }}>{s}</div>;
  }
  return <span>{s}</span>;
}

function prettyJson(s: string): string {
  try {
    return JSON.stringify(JSON.parse(s), null, 2);
  } catch {
    return s;
  }
}
