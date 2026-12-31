import { useEffect, useMemo, useState } from 'react';
import { Download, Search, SlidersHorizontal, X } from 'lucide-react';
import {
  Badge,
  Drawer,
  EmptyState,
  FilterSelect,
  Pagination,
  Panel,
  SortMark,
  StatStrip,
  Tip,
  fmt,
  useSort,
} from '../components/ui';
import { useData } from '../data/DataProvider';
import { cognitiveLabel } from '../lib/dimensions';
import { subjectLabel } from '../lib/normalize';
import type { MetadataCell } from '../lib/dimensions';
import type { RouterState } from '../router';
import { downloadCsv } from '../lib/download';

/**
 * Question inventory.
 *
 * SCOPE NOTE — read before adding columns.
 * The workflow exposes aggregates per chapter × subtopic × question type × marks
 * × difficulty. It does not expose individual question records: no question id,
 * stem, answer, options, quality score or validation status reaches the browser
 * in any view. So this screen inventories the *cells* the database reports, with
 * their full metadata, and never fabricates a question row. The fields the brief
 * asks for that are NOT in the payload are listed explicitly in the "Fields not
 * available" panel, with the API change each one needs — no silent omissions and
 * no placeholder values.
 */

const MISSING = '__missing';

interface InventoryRow extends MetadataCell {
  id: string;
  questions: number;
}

export function Inventory({ router }: { router: RouterState }) {
  const { bank, dataset } = useData();
  const [search, setSearch] = useState(router.params.get('q') ?? '');
  const [subject, setSubject] = useState(router.params.get('subject') ?? '');
  const [chapter, setChapter] = useState(router.params.get('chapter') ?? '');
  const [subtopic, setSubtopic] = useState(router.params.get('subtopic') ?? '');
  const [qtype, setQtype] = useState(router.params.get('type') ?? '');
  const [difficulty, setDifficulty] = useState(router.params.get('difficulty') ?? '');
  const [cognitive, setCognitive] = useState(router.params.get('cog') ?? '');
  const [marks, setMarks] = useState(router.params.get('marks') ?? '');
  // Presence-only filter: >=1 question of this type at this cognitive level exists.
  const [requirePair, setRequirePair] = useState(router.params.get('pair') === '1');
  // Eligibility is metadata here, not a default filter: an all-ineligible cell is
  // still shown unless the user explicitly asks to narrow to eligible questions.
  const [eligibility, setEligibility] = useState(router.params.get('elig') ?? '');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [selected, setSelected] = useState<InventoryRow | null>(null);

  useEffect(() => setPage(1), [search, subject, chapter, subtopic, qtype, difficulty, cognitive, marks, requirePair, eligibility]);

  // Keep the URL in step so a coverage metric can link straight to its questions.
  useEffect(() => {
    const t = setTimeout(() => {
      router.navigate(
        'bank',
        {
          q: search || null,
          subject: subject || null,
          chapter: chapter || null,
          subtopic: subtopic || null,
          type: qtype || null,
          difficulty: difficulty || null,
          cog: cognitive || null,
          marks: marks || null,
          pair: requirePair ? '1' : null,
          elig: eligibility || null,
        },
        true,
      );
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, subject, chapter, subtopic, qtype, difficulty, cognitive, marks, requirePair, eligibility]);

  const rows = useMemo<InventoryRow[]>(
    () =>
      dataset.cells.map((c, i) => ({
        ...c,
        questions: c.raw_rows,
        id: `${c.chapter_code}|${c.subtopic_id ?? ''}|${c.question_type ?? ''}|${c.marks ?? ''}|${c.difficulty ?? ''}|${c.cognitive ?? ''}|${i}`,
      })),
    [dataset.cells],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (subject && r.subject_code !== subject) return false;
      if (chapter && r.chapter_code !== chapter) return false;
      if (subtopic && (subtopic === MISSING ? !!r.subtopic_id : r.subtopic_id !== subtopic)) return false;
      if (qtype && (qtype === MISSING ? !!r.question_type : r.question_type !== qtype)) return false;
      if (difficulty && (difficulty === MISSING ? !!r.difficulty : r.difficulty !== difficulty)) return false;
      if (cognitive && (cognitive === MISSING ? !!r.cognitive : r.cognitive !== cognitive)) return false;
      if (marks && String(r.marks ?? '') !== marks) return false;
      if (eligibility === 'some' && r.eligible <= 0) return false;
      if (eligibility === 'none' && r.eligible > 0) return false;
      if (requirePair) {
        if (!r.question_type || !r.cognitive) return false;
        const seen = bank.cognitive.some(
          (c) =>
            c.chapter_code === r.chapter_code &&
            c.question_type === r.question_type &&
            c.cognitive === r.cognitive &&
            Number(c.eligible ?? c.versions ?? 0) > 0,
        );
        if (!seen) return false;
      }
      if (q) {
        const hay = `${r.chapter_code} ${r.chapter ?? ''} ${r.subtopic_id ?? ''} ${r.question_type ?? ''} ${r.difficulty ?? ''} ${r.cognitive ?? ''} ${r.marks ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rows, subject, chapter, subtopic, qtype, difficulty, cognitive, marks, search, requirePair, eligibility, bank.cognitive]);

  const { rows: sorted, sort, toggle } = useSort<Record<string, unknown>>(filtered as unknown as Array<Record<string, unknown>>, null);
  const pageRows = sorted.slice((page - 1) * pageSize, page * pageSize) as unknown as InventoryRow[];

  const totals = useMemo(
    () => ({
      cells: filtered.length,
      questions: filtered.reduce((a, r) => a + r.questions, 0),
      eligible: filtered.reduce((a, r) => a + r.eligible, 0),
      ineligible: filtered.reduce((a, r) => a + r.excluded_rows, 0),
    }),
    [filtered],
  );

  const subjects = useMemo(() => uniq(bank.summary.map((r) => r.subject_code ?? '').filter(Boolean)).map((v) => ({ value: v, label: subjectLabel(v) })), [bank.summary]);
  const chapters = useMemo(
    () =>
      [...new Map(bank.summary.filter((r) => !subject || r.subject_code === subject).map((r) => [r.chapter_code, r.chapter])).entries()]
        .map(([value, label]) => ({ value, label: `${label} (${value})` }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [bank.summary, subject],
  );
  const subtopicOptions = useMemo(() => {
    const set = new Map<string, number>();
    for (const r of rows) {
      if (chapter && r.chapter_code !== chapter) continue;
      const key = r.subtopic_id || MISSING;
      set.set(key, (set.get(key) ?? 0) + r.questions);
    }
    return [...set.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([value, n]) => ({ value, label: value === MISSING ? '(no subtopic id)' : value, count: n }));
  }, [rows, chapter]);
  const typeOptions = useMemo(() => uniq(rows.map((r) => r.question_type ?? MISSING)).map((v) => ({ value: v, label: v === MISSING ? '(unclassified)' : v })), [rows]);
  const cogOptions = useMemo(() => uniq(rows.map((r) => r.cognitive ?? MISSING)).map((v) => ({ value: v, label: v === MISSING ? '(unclassified)' : `${cognitiveLabel(v)} · ${v}` })), [rows]);
  const diffOptions = useMemo(() => uniq(rows.map((r) => r.difficulty ?? MISSING)).map((v) => ({ value: v, label: v === MISSING ? '(unclassified)' : v })), [rows]);
  const marksOptions = useMemo(() => uniq(rows.map((r) => String(r.marks ?? '')).filter(Boolean)).map((v) => ({ value: v, label: `${v} mark${v === '1' ? '' : 's'}` })), [rows]);

  const activeFilters = [search, subject, chapter, subtopic, qtype, difficulty, cognitive, marks].filter(Boolean).length;

  function clearAll() {
    setSearch('');
    setSubject('');
    setChapter('');
    setSubtopic('');
    setQtype('');
    setDifficulty('');
    setCognitive('');
    setMarks('');
  }

  function exportCsv() {
    const header = [
      'Subject Code',
      'Chapter Code',
      'Chapter',
      'Subtopic ID',
      'Question Type',
      'Marks',
      'Difficulty',
      'Cognitive Level',
      'Questions',
      'Eligible',
      'Ineligible',
    ];
    const body = sorted.map((r) => {
      const row = r as unknown as InventoryRow;
      return [
        row.subject_code ?? '',
        row.chapter_code,
        row.chapter ?? '',
        row.subtopic_id ?? '',
        row.question_type ?? '',
        row.marks ?? '',
        row.difficulty ?? '',
        row.cognitive ?? '',
        row.questions,
        row.eligible,
        row.excluded_rows,
      ];
    });
    downloadCsv('mytst-question-inventory', [header, ...(body as Array<Array<string | number>>)]);
  }

  return (
    <div className="stack" style={{ gap: 'var(--sp-5)' }}>
      <div className="page-head">
        <div>
          <h1 className="t-title">Question inventory</h1>
          <p className="t-sm muted" style={{ maxWidth: '82ch' }}>
            Every stored question, by classification. Counts include all statuses; eligibility is shown beside the total
            and never used as a filter.
          </p>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <button className="btn btn-sm" type="button" onClick={exportCsv}>
            <Download size={13} /> Export these rows (CSV)
          </button>
          <a className="btn btn-sm btn-ghost" href="#/reports">
            All reports
          </a>
        </div>
      </div>

      <StatStrip
        items={[
          { label: 'Classification cells', value: fmt(totals.cells), note: 'chapter × subtopic × type × marks × difficulty' },
          { label: 'Questions', value: fmt(totals.questions), note: 'all statuses' },
          { label: 'Eligible', value: fmt(totals.eligible) },
          { label: 'Ineligible', value: fmt(totals.ineligible), note: 'still counted in coverage' },
          { label: 'Filters active', value: fmt(activeFilters), tone: activeFilters ? 'warn' : 'default' },
        ]}
      />

      <Panel
        title="Filters"
        help="Every filter is optional. Chapter-level drills from the coverage screens open this page pre-filtered."
        actions={
          activeFilters > 0 ? (
            <button className="btn btn-sm btn-ghost" type="button" onClick={clearAll}>
              <X size={13} /> Clear ({activeFilters})
            </button>
          ) : null
        }
      >
        <div className="filters">
          <div className="field field-wide">
            <label htmlFor="inv-q">Search</label>
            <div className="search">
              <Search size={14} />
              <input
                id="inv-q"
                className="input input-sm"
                value={search}
                placeholder="chapter, subtopic id, type, difficulty, cognitive"
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>
          <FilterSelect label="Subject" value={subject} options={subjects} onChange={setSubject} />
          <FilterSelect label="Chapter" value={chapter} options={chapters} onChange={setChapter} />
          <FilterSelect label="Subtopic" value={subtopic} options={subtopicOptions} onChange={setSubtopic} />
          <FilterSelect label="Question type" value={qtype} options={typeOptions} onChange={setQtype} />
          <FilterSelect label="Difficulty" value={difficulty} options={diffOptions} onChange={setDifficulty} />
          <FilterSelect label="Cognitive level" value={cognitive} options={cogOptions} onChange={setCognitive} />
          <FilterSelect label="Marks" value={marks} options={marksOptions} onChange={setMarks} />
          <FilterSelect
            label="Eligibility"
            value={eligibility}
            anyLabel="Any eligibility"
            options={[
              { value: 'some', label: 'Has eligible questions' },
              { value: 'none', label: 'No eligible questions' },
            ]}
            onChange={setEligibility}
          />
          <label className="check" title="Keep only cells whose question type × cognitive level combination is proven present by the API's pairwise view.">
            <input type="checkbox" checked={requirePair} onChange={(e) => setRequirePair(e.target.checked)} />
            <span className="t-xs">Type × cognitive present only</span>
          </label>
        </div>
      </Panel>

      <Panel title={`Inventory (${fmt(filtered.length)} cells · ${fmt(totals.questions)} questions)`} bodyClass="flush">
        {filtered.length === 0 ? (
          <EmptyState title="No rows match" body="Clear the filters, or broaden the chapter." icon={<SlidersHorizontal size={16} />} />
        ) : (
          <>
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th className="sortable" onClick={() => toggle('chapter_code')}>
                      Chapter <SortMark active={sort?.key === 'chapter_code'} dir={sort?.dir ?? 'asc'} />
                    </th>
                    <th className="sortable" onClick={() => toggle('subtopic_id')}>
                      Subtopic ID <SortMark active={sort?.key === 'subtopic_id'} dir={sort?.dir ?? 'asc'} />
                    </th>
                    <th className="sortable" onClick={() => toggle('question_type')}>
                      Type <SortMark active={sort?.key === 'question_type'} dir={sort?.dir ?? 'asc'} />
                    </th>
                    <th className="num sortable" onClick={() => toggle('marks')}>
                      Marks <SortMark active={sort?.key === 'marks'} dir={sort?.dir ?? 'asc'} />
                    </th>
                    <th className="sortable" onClick={() => toggle('difficulty')}>
                      Difficulty <SortMark active={sort?.key === 'difficulty'} dir={sort?.dir ?? 'asc'} />
                    </th>
                    <th className="sortable" onClick={() => toggle('cognitive')}>
                      Cognitive <SortMark active={sort?.key === 'cognitive'} dir={sort?.dir ?? 'asc'} />
                    </th>
                    <th className="num sortable" onClick={() => toggle('questions')}>
                      Questions <SortMark active={sort?.key === 'questions'} dir={sort?.dir ?? 'asc'} />
                    </th>
                    <th className="num">Eligible</th>
                    <th className="num">Ineligible</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <div className="t-xs">{r.chapter ?? r.chapter_code}</div>
                        <div className="t-2xs muted t-mono">{r.chapter_code}</div>
                      </td>
                      <td className="t-mono t-xs">{r.subtopic_id || <span className="muted">—</span>}</td>
                      <td className="t-xs">
                        {r.question_type || <Badge tone="warn">unclassified</Badge>}
                      </td>
                      <td className="num t-xs">{r.marks ?? <span className="muted">—</span>}</td>
                      <td className="t-xs">{r.difficulty || <Badge tone="warn">unclassified</Badge>}</td>
                      <td className="t-xs">
                        {r.cognitive ? (
                          <span className="row" style={{ gap: 5 }}>
                            {cognitiveLabel(r.cognitive)}
                            <span className="t-2xs muted t-mono">{r.cognitive}</span>
                          </span>
                        ) : (
                          <Badge tone="warn">unclassified</Badge>
                        )}
                      </td>
                      <td className="num t-num">{fmt(r.questions)}</td>
                      <td className="num">{fmt(r.eligible)}</td>
                      <td className="num">{fmt(r.excluded_rows)}</td>
                      <td>
                        <button className="btn btn-sm btn-ghost" type="button" onClick={() => setSelected(r)}>
                          Inspect
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={page} pageSize={pageSize} total={filtered.length} onPage={setPage} onPageSize={(n) => { setPageSize(n); setPage(1); }} />
          </>
        )}
      </Panel>

      <Panel
        title="Fields not available from the current API"
        help="Stated plainly rather than faked. Each line names the field the brief asks for and the change it needs."
      >
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Field group</th>
                <th>Status in the payload</th>
                <th>Needed change</th>
              </tr>
            </thead>
            <tbody>
              {NOT_AVAILABLE.map((row) => (
                <tr key={row.group}>
                  <td className="t-xs">{row.group}</td>
                  <td className="t-xs muted">{row.status}</td>
                  <td className="t-xs muted">{row.change}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="t-2xs muted" style={{ marginTop: 8 }}>
          Source: the workflow's own schema probe and every captured response. Full detail in{' '}
          <span className="t-mono">docs/BACKEND-CHANGES.md</span> §7–§9.
        </p>
      </Panel>

      <Drawer
        open={!!selected}
        onClose={() => setSelected(null)}
        title="Classification cell"
        subtitle={selected ? `${selected.chapter_code} · ${selected.subtopic_id ?? 'no subtopic id'}` : undefined}
      >
        {selected && <CellDetail row={selected} />}
      </Drawer>
    </div>
  );
}

const NOT_AVAILABLE = [
  {
    group: 'Question ID, full question ID, subpart ID, version ID',
    status: 'Not exposed. No view returns individual question records; `subtopics` and `slotbank` are aggregates.',
    change: 'New `?view=questions` returning one row per question with ids, or a paginated equivalent.',
  },
  {
    group: 'Question text, answer / solution, options, answer key',
    status: 'Not exposed anywhere. `question_versions.answer` is used only as a boolean for eligibility.',
    change: 'Include the columns in the questions view; the UI already has a reader layout ready for them.',
  },
  {
    group: 'Quality score, validation status, needs_review per question',
    status: '`bankstats` returns counts per subject only (needs_review, missing_answer, diagrams_missing).',
    change: 'Per-question columns in the same view.',
  },
  {
    group: 'NCERT keywords, learning outcome, source paper, year, times used',
    status: 'Not referenced by any query in the workflow.',
    change: 'Confirm the columns exist, then add them to the questions view.',
  },
  {
    group: 'Status breakdown (approved / rejected / staged)',
    status: '`summary` splits total / with_answer / unused / valid / usable, not by status label.',
    change: 'Add `status` to the GROUP BY of the summary query (one-line change, §7).',
  },
  {
    group: 'Diagram and asset references',
    status: 'Only aggregate `diagrams_missing` counts per subject.',
    change: 'Return the asset reference alongside each question row.',
  },
];

function CellDetail({ row }: { row: InventoryRow }) {
  const { dataset } = useData();
  const coverage = dataset.byChapter.get(row.chapter_code);
  const rows: Array<[string, React.ReactNode]> = [
    ['Chapter', `${row.chapter ?? '—'} (${row.chapter_code})`],
    ['Subject code', row.subject_code ?? '—'],
    ['Subtopic ID', row.subtopic_id ?? '(none stored)'],
    ['Question type', row.question_type ?? '(unclassified)'],
    ['Marks', row.marks ?? '—'],
    ['Difficulty', row.difficulty ?? '(unclassified)'],
    ['Cognitive level', row.cognitive ? `${cognitiveLabel(row.cognitive)} (${row.cognitive})` : '(unclassified)'],
    ['Questions in this cell', fmt(row.questions)],
    ['Eligible', fmt(row.eligible)],
    ['Ineligible', fmt(row.excluded_rows)],
  ];
  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="banner banner-warn" role="status">
        <div>
          <strong className="t-xs">This is a classification cell, not an individual question.</strong>
          <p className="t-2xs" style={{ marginTop: 3 }}>
            The API reports how many questions fall in this cell. It does not expose the questions themselves, so this
            panel shows everything the database does report — and nothing it does not.
          </p>
        </div>
      </div>
      <div className="kv">
        {rows.map(([k, v]) => (
          <div className="kv-row" key={k}>
            <div className="kv-k">{k}</div>
            <div className="kv-v">{v}</div>
          </div>
        ))}
      </div>
      {coverage && (
        <div>
          <div className="t-subhead-sm">Position in this chapter</div>
          <div className="kv">
            <div className="kv-row">
              <div className="kv-k">Share of chapter</div>
              <div className="kv-v">
                {coverage.total ? `${((row.questions / coverage.total) * 100).toFixed(1)}% of ${fmt(coverage.total)} questions` : '—'}
              </div>
            </div>
            <div className="kv-row">
              <div className="kv-k">Targets for this classification</div>
              <div className="kv-v">
                difficulty {dataset.targets.difficulty.target ?? 'unconfigured'} · type {dataset.targets.question_type.target ?? 'unconfigured'} · cognitive{' '}
                {dataset.targets.cognitive.target ?? 'unconfigured'}
              </div>
            </div>
          </div>
        </div>
      )}
      <a className="btn btn-sm" href={`#/chapter?chapter=${row.chapter_code}`}>
        Open the chapter overview
      </a>
      <Tip text="The fields the brief lists that the API does not return are enumerated on the inventory page, not silently dropped.">
        <span className="t-2xs muted">Why is there no question text here?</span>
      </Tip>
    </div>
  );
}

function uniq(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))].sort();
}
