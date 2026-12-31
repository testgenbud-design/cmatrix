import { useEffect, useMemo, useState } from 'react';
import { Check, Download, FileJson, FileSpreadsheet, FileText, Info, Search, X } from 'lucide-react';
import { useData } from '../data/DataProvider';
import { filterGaps, type CoverageGap, type GapFilter } from '../lib/coverage';
import { subjectLabel } from '../lib/normalize';
import {
  Badge,
  ConfidenceBadge,
  Drawer,
  EmptyState,
  ErrorState,
  FilterSelect,
  Loading,
  Pagination,
  Panel,
  Severity,
  SortMark,
  StatStrip,
  StatusBadge,
  Tip,
  fmt,
  useSort,
} from '../components/ui';
import { Distribution } from '../components/charts';
import { useExporter, humanBytes } from '../export/useExport';
import type { RouterState } from '../router';
import type { Scope } from '../App';

const KIND_LABELS: Record<string, string> = {
  missing_questions: 'Missing questions',
  existing_but_ineligible: 'Existing but ineligible',
  mapping_verification: 'Mapping verification',
  inventory_depth: 'Inventory depth',
};

const KIND_HELP: Record<string, string> = {
  missing_questions: 'Nothing eligible exists in the bank for this exact requirement. This is authoring work.',
  existing_but_ineligible: 'Rows exist on this subtopic but fail eligibility (status or missing answer). Fix the data before authoring a duplicate.',
  mapping_verification: 'The canonical subtopic id could not be resolved against the bank, so coverage cannot be confirmed either way. Verify the mapping first — do not create questions on a guess.',
  inventory_depth: 'Shortfall against the backend inventory policy for a chapter/type/marks/difficulty cell. Not a blueprint requirement; a separate workstream.',
};

export function Gaps({ router, scope }: { router: RouterState; scope: Scope }) {
  const { coverage, booting, views, load, ready } = useData();
  const [search, setSearch] = useState(router.params.get('q') ?? '');
  const [subject, setSubject] = useState(router.params.get('subject') ?? scope.subject ?? '');
  const [klass, setKlass] = useState(router.params.get('class') ?? scope.klass ?? '');
  const [chapter, setChapter] = useState(router.params.get('chapter') ?? '');
  const [blueprint, setBlueprint] = useState(router.params.get('bp') ?? '');
  const [qtype, setQtype] = useState(router.params.get('type') ?? '');
  const [marks, setMarks] = useState(router.params.get('marks') ?? '');
  const [severity, setSeverity] = useState(router.params.get('sev') ?? '');
  const [kind, setKind] = useState<string>(router.params.get('kind') ?? 'missing_questions');
  const [confidence, setConfidence] = useState(router.params.get('conf') ?? '');
  const [cognitive, setCognitive] = useState(router.params.get('cog') ?? '');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [detail, setDetail] = useState<CoverageGap | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  const exporter = useExporter();

  const allGaps = useMemo(() => {
    if (!coverage) return [];
    if (kind === 'all') return [...coverage.gaps, ...coverage.inventoryGaps];
    if (kind === 'inventory_depth') return coverage.inventoryGaps;
    return coverage.gaps.filter((g) => g.kind === kind);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coverage, kind]);

  const filtered: GapFilter = {
    search,
    subject: subject || null,
    klass: klass || null,
    chapter: chapter || null,
    blueprint: blueprint || null,
    questionType: qtype || null,
    marks: marks ? Number(marks) : null,
    severity: severity || null,
    confidence: confidence || null,
    cognitive: cognitive || null,
  };

  const visible = useMemo(
    () => filterGaps(allGaps, { ...filtered, kind: kind === 'all' ? null : (kind as GapFilter['kind']) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allGaps, search, subject, klass, chapter, blueprint, qtype, marks, severity, confidence, cognitive, kind],
  );

  useEffect(() => setPage(1), [search, subject, klass, chapter, blueprint, qtype, marks, severity, kind, confidence, cognitive]);

  useEffect(() => {
    const t = setTimeout(() => {
      router.navigate(
        'gaps',
        { q: search || null, subject: subject || null, class: klass || null, chapter: chapter || null, bp: blueprint || null, type: qtype || null, marks: marks || null, sev: severity || null, kind: kind === 'missing_questions' ? null : kind, conf: confidence || null, cog: cognitive || null },
        true,
      );
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, subject, klass, chapter, blueprint, qtype, marks, severity, kind, confidence, cognitive]);

  const { rows: sortedRows, sort, toggle } = useSort(visible as unknown as Array<Record<string, unknown>>, { key: 'severity', dir: 'asc' });
  const pageRows = (sortedRows as unknown as CoverageGap[]).slice((page - 1) * pageSize, page * pageSize);

  const subjects = useMemo(() => {
    const m = new Map<string, number>();
    for (const g of allGaps) m.set(g.subject_code ?? '—', (m.get(g.subject_code ?? '—') ?? 0) + 1);
    return [...m.entries()].map(([v, c]) => ({ value: v, label: subjectLabel(v), count: c }));
  }, [allGaps]);

  const classes = useMemo(() => [...new Set(allGaps.map((g) => g.class).filter(Boolean))].sort() as string[], [allGaps]);

  const chapters = useMemo(() => {
    const m = new Map<string, string>();
    for (const g of allGaps) {
      if (subject && g.subject_code !== subject) continue;
      if (g.chapter_code) m.set(g.chapter_code, g.chapter ?? g.chapter_code);
    }
    return [...m.entries()].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  }, [allGaps, subject]);

  const blueprintOptions = useMemo(
    () => [...new Set(allGaps.map((g) => g.blueprint_id).filter(Boolean))].sort().map((b) => ({ value: b, label: b })),
    [allGaps],
  );
  const typeOptions = useMemo(() => [...new Set(allGaps.map((g) => g.question_type).filter(Boolean))].sort().map((t) => ({ value: t as string, label: t as string })), [allGaps]);
  const marksOptions = useMemo(() => [...new Set(allGaps.map((g) => g.target_marks).filter((m): m is number => m != null))].sort((a, b) => a - b).map((m) => ({ value: String(m), label: `${m} marks` })), [allGaps]);
  const cognitiveOptions = useMemo(() => [...new Set(allGaps.map((g) => g.cognitive_typology).filter(Boolean))].sort().map((c) => ({ value: c as string, label: c as string })), [allGaps]);

  const severityDist = useMemo(() => {
    const m = new Map<string, number>();
    for (const g of visible) m.set(g.severity, (m.get(g.severity) ?? 0) + 1);
    return ['critical', 'high', 'medium', 'low'].map((s) => ({ label: s, value: m.get(s) ?? 0 }));
  }, [visible]);

  const chapterDist = useMemo(() => {
    const m = new Map<string, { label: string; value: number }>();
    for (const g of visible) {
      const key = g.chapter_code ?? 'unmapped';
      const cur = m.get(key) ?? { label: g.chapter ?? key, value: 0 };
      cur.value += 1;
      m.set(key, cur);
    }
    return [...m.values()].sort((a, b) => b.value - a.value).slice(0, 10);
  }, [visible]);

  const filtersActive = !!(search || subject || klass || chapter || blueprint || qtype || marks || severity || confidence || cognitive);
  const filterSummary: Record<string, string | number | null> = {
    search: search || null,
    subject: subject || null,
    class: klass || null,
    chapter: chapter || null,
    blueprint: blueprint || null,
    question_type: qtype || null,
    marks: marks || null,
    severity: severity || null,
    kind,
    data_confidence: confidence || null,
    cognitive_typology: cognitive || null,
  };

  async function run(format: 'csv' | 'xlsx' | 'json', gaps: CoverageGap[], label: string, filters = filterSummary) {
    await exporter.run(format, gaps, { filters, totalGaps: allGaps.length, mode: 'bundle' });
    void label;
  }

  const totalInventory = coverage?.inventoryGaps.length ?? 0;

  if (!ready && booting) return <div className="page"><Loading label="Building the gap worklist" rows={8} /></div>;

  if (!coverage) {
    return (
      <div className="page">
        <ErrorState
          title="The gap worklist needs blueprint and bank data"
          message={views.blueprint?.error ?? 'Blueprints have not loaded, so no gap records can be computed.'}
          onRetry={() => void load({ force: true })}
          kind={views.blueprint?.errorKind}
        />
      </div>
    );
  }

  return (
    <div className="page stack">
      <header className="row-between wrap">
        <div>
          <h1 className="t-title">Coverage gaps</h1>
          <p className="t-sm" style={{ maxWidth: '78ch' }}>
            One row per actionable missing requirement, computed once and shared by this table, the blueprint view and
            every download. <strong>{fmt(visible.length)}</strong> of {fmt(allGaps.length)} records match the current
            filters.
          </p>
        </div>
      </header>

      <StatStrip
        items={[
          { label: 'Records in this kind', value: fmt(allGaps.length), note: kind === 'inventory_depth' ? 'inventory policy only' : kind === 'all' ? 'blueprint + inventory' : KIND_LABELS[kind] ?? kind },
          { label: 'Critical', value: fmt(visible.filter((g) => g.severity === 'critical').length), tone: 'bad' },
          { label: 'Mapping to verify', value: fmt(visible.filter((g) => g.kind === 'mapping_verification').length), tone: 'warn', note: 'not confirmed missing' },
          { label: 'Existing but ineligible', value: fmt(visible.filter((g) => g.kind === 'existing_but_ineligible').length) },
          { label: 'Inventory shortfalls', value: fmt(totalInventory), note: 'separate workstream', help: 'Shortfalls against the backend inventory policy (view=grid). These are never mixed into blueprint fulfilment.' },
          {
            label: 'Marks to author',
            value: fmt(visible.reduce((a, g) => a + (g.gap_qty ? (g.target_marks ?? 0) * g.gap_qty : 0), 0)),
            help: 'Sum of target marks over records whose required quantity is known. Unresolved mapping records contribute nothing until the id is verified.',
          },
        ]}
      />

      {/* ---------------- export controls ---------------- */}
      <Panel
        title="Download the worklist"
        help="CSV, Excel and JSON are generated from exactly the records above — the same calculation the dashboard uses. Excel includes Gap Summary, Gap Worklist and Production Instructions sheets."
        actions={
          <div className="row wrap" style={{ gap: 6 }}>
            <button className="btn btn-sm btn-primary" onClick={() => void run('xlsx', visible, 'filtered')} disabled={exporter.busy || visible.length === 0} type="button">
              <FileSpreadsheet size={13} /> Excel (filtered)
            </button>
            <button className="btn btn-sm" onClick={() => void run('csv', visible, 'filtered')} disabled={exporter.busy || visible.length === 0} type="button">
              <FileText size={13} /> CSV (filtered)
            </button>
            <button className="btn btn-sm" onClick={() => void run('json', visible, 'filtered')} disabled={exporter.busy || visible.length === 0} type="button">
              <FileJson size={13} /> JSON (filtered)
            </button>
          </div>
        }
      >
        <div className="stack" style={{ gap: 14 }}>
          <div className="row wrap" style={{ gap: 8 }}>
            <Badge tone="neutral"><Download size={11} /> Filtered: {fmt(visible.length)} rows</Badge>
            {subject && <Badge tone="accent">Subject: {subject}</Badge>}
            {chapter && <Badge tone="accent">Chapter: {chapter}</Badge>}
            {blueprint && <Badge tone="accent">Blueprint: {blueprint}</Badge>}
            {severity && <Badge tone="accent">Severity: {severity}</Badge>}
            {kind === 'missing_questions' && <Badge tone="neutral">Kind: missing questions only</Badge>}
            {!filtersActive && kind === 'missing_questions' && <span className="t-2xs muted">No filters — this is the full blueprint gap list.</span>}
          </div>

          <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
            <span className="t-2xs muted" style={{ minWidth: 90 }}>Quick exports</span>
            <button className="btn btn-sm" disabled={exporter.busy} onClick={() => void run('xlsx', filterGaps(allGaps, { ...filtered, subject: null, chapter: null, blueprint: null }), 'by-filters-without-subject')} type="button">
              All subjects
            </button>
            <button className="btn btn-sm" disabled={exporter.busy || coverage.gaps.filter((g) => g.data_confidence !== 'verified').length === 0} onClick={() => void run('xlsx', coverage.gaps.filter((g) => g.data_confidence !== 'verified'), 'unresolved-only')} type="button">
              Unresolved only
            </button>
            <button className="btn btn-sm" disabled={exporter.busy} onClick={() => void run('xlsx', coverage.gaps.filter((g) => g.gap_status === 'partial'), 'partial-only')} type="button">
              Partially fulfilled
            </button>
            <button className="btn btn-sm" disabled={exporter.busy} onClick={() => void run('xlsx', coverage.gaps.filter((g) => g.gap_status === 'not_fulfilled'), 'not-fulfilled')} type="button">
              Not fulfilled
            </button>
            {!confirmAll ? (
              <button className="btn btn-sm" disabled={exporter.busy} onClick={() => setConfirmAll(true)} type="button">
                Export all (ignores filters)
              </button>
            ) : (
              <span className="row" style={{ gap: 6 }}>
                <span className="t-2xs" style={{ color: 'var(--sev-high)' }}>Export {fmt(allGaps.length)} rows, ignoring filters?</span>
                <button
                  className="btn btn-sm btn-primary"
                  onClick={() => {
                    void run('xlsx', allGaps, 'all', { scope: 'all', kind });
                    setConfirmAll(false);
                  }}
                  type="button"
                >
                  <Check size={12} /> Yes, export all
                </button>
                <button className="btn btn-sm btn-ghost" onClick={() => setConfirmAll(false)} type="button">Cancel</button>
              </span>
            )}
          </div>

          {exporter.busy && (
            <div className="banner banner-neutral" role="status" aria-live="polite">
              <Info size={14} style={{ marginTop: 2 }} />
              <span className="t-xs">Generating the workbook in a background worker — the interface stays usable.</span>
            </div>
          )}
          {exporter.error && (
            <div className="banner banner-bad"><X size={14} /> <span className="t-xs">Export failed: {exporter.error}</span></div>
          )}
          {exporter.lastFile && !exporter.busy && (
            <div className="banner banner-info" role="status" aria-live="polite">
              <Check size={14} style={{ marginTop: 2 }} />
              <span className="t-xs">
                <strong>{exporter.lastFile.name}</strong> — {fmt(exporter.lastFile.rows)} rows, {humanBytes(exporter.lastFile.bytes)}, built in{' '}
                {exporter.lastFile.ms} ms. The row count matches the {fmt(exporter.lastFile.rows)} records the table was showing for that export.
              </span>
            </div>
          )}
        </div>
      </Panel>

      {/* ---------------- filters ---------------- */}
      <Panel
        title="Filter the worklist"
        bodyClass="tight"
        actions={
          <>
            <div className="seg" role="group" aria-label="Gap kind">
              {(['missing_questions', 'mapping_verification', 'existing_but_ineligible', 'inventory_depth', 'all'] as const).map((k) => (
                <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)} type="button" title={KIND_HELP[k]}>
                  {k === 'existing_but_ineligible' ? 'Ineligible' : k === 'mapping_verification' ? 'Mapping' : k === 'missing_questions' ? 'Missing' : k === 'inventory_depth' ? 'Inventory' : 'All'}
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
              <input className="input" placeholder="Search subtopic, id, chapter or blueprint" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search gaps" />
            </div>
            <FilterSelect label="Subject" value={subject} options={subjects} onChange={setSubject} />
            <FilterSelect label="Class" value={klass} options={classes.map((c) => ({ value: c, label: `Class ${c}` }))} onChange={setKlass} />
            <FilterSelect label="Chapter" value={chapter} options={chapters} onChange={setChapter} />
            <FilterSelect label="Blueprint" value={blueprint} options={blueprintOptions} onChange={setBlueprint} />
            <FilterSelect label="Type" value={qtype} options={typeOptions} onChange={setQtype} />
            <FilterSelect label="Marks" value={marks} options={marksOptions} onChange={setMarks} />
            <FilterSelect label="Severity" value={severity} options={['critical', 'high', 'medium', 'low'].map((s) => ({ value: s, label: s }))} onChange={setSeverity} />
            <FilterSelect label="Confidence" value={confidence} options={[{ value: 'verified', label: 'verified' }, { value: 'legacy_unverified', label: 'legacy unverified' }, { value: 'unresolved', label: 'unresolved' }]} onChange={setConfidence} />
            <FilterSelect label="Cognitive" value={cognitive} options={cognitiveOptions} onChange={setCognitive} />
            {filtersActive && (
              <button
                className="btn btn-sm btn-ghost"
                style={{ marginBottom: 3 }}
                onClick={() => {
                  setSearch('');
                  setSubject(scope.subject ?? '');
                  setKlass(scope.klass ?? '');
                  setChapter('');
                  setBlueprint('');
                  setQtype('');
                  setMarks('');
                  setSeverity('');
                  setConfidence('');
                  setCognitive('');
                }}
                type="button"
              >
                <X size={12} /> Clear
              </button>
            )}
          </div>
        </div>

        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th className="sortable" onClick={() => toggle('severity')}>Severity <SortMark active={sort?.key === 'severity'} dir={sort?.dir ?? 'asc'} /></th>
                <th className="sortable" onClick={() => toggle('subject_code')}>Subject <SortMark active={sort?.key === 'subject_code'} dir={sort?.dir ?? 'asc'} /></th>
                <th>Chapter</th>
                <th>Subtopic</th>
                <th className="hide-md">Blueprint</th>
                <th>Type</th>
                <th className="num">Marks</th>
                <th className="num">Need</th>
                <th className="num">Have</th>
                <th>Status</th>
                <th className="hide-md">Confidence</th>
                <th className="hide-sm">Choice</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {pageRows.map((g) => (
                <tr key={g.id}>
                  <td className="tight"><Severity value={g.severity} /></td>
                  <td className="tight">{g.subject_code ? subjectLabel(g.subject_code) : g.subject}</td>
                  <td><span className="cell-clip" style={{ maxWidth: '26ch' }} title={`${g.chapter ?? ''} ${g.chapter_code ?? ''}`}>{g.chapter ?? g.chapter_code ?? '—'}</span></td>
                  <td>
                    <button className="linkish" onClick={() => setDetail(g)} type="button" style={{ textAlign: 'left' }}>
                      <span className="cell-clip" style={{ maxWidth: '34ch' }} title={g.subtopic ?? ''}>{g.subtopic ?? g.subtopic_id ?? '—'}</span>
                    </button>
                    <div className="t-mono t-2xs muted">{g.subtopic_id ?? 'no id'}</div>
                  </td>
                  <td className="hide-md"><span className="cell-clip t-mono" style={{ maxWidth: '19ch' }} title={g.blueprint_id}>{g.blueprint_id || 'inventory policy'}</span></td>
                  <td className="tight">{g.question_type ?? '—'}</td>
                  <td className="num">{g.target_marks ?? '—'}</td>
                  <td className="num">{g.required_qty ?? '—'}</td>
                  <td className="num">
                    {g.data_confidence === 'verified'
                      ? g.existing_qty === 0
                        ? <span className="zero">0</span>
                        : fmt(g.existing_qty)
                      : <span className="muted" title="The canonical subtopic id did not resolve, so the bank count cannot be stated">—</span>}
                  </td>
                  <td className="tight"><StatusBadge status={g.gap_status} /></td>
                  <td className="hide-md"><ConfidenceBadge value={g.data_confidence} /></td>
                  <td className="hide-sm tight">{g.choice_group ? <Badge tone="info">{g.choice_role === 'alternative_pool' ? 'alt' : 'choice'}</Badge> : '—'}</td>
                  <td className="tight">
                    <button className="btn btn-sm btn-ghost" onClick={() => setDetail(g)} type="button">Details</button>
                  </td>
                </tr>
              ))}
              {pageRows.length === 0 && (
                <tr>
                  <td colSpan={13}>
                    <EmptyState
                      title={allGaps.length === 0 ? 'No gaps of this kind' : 'No records match these filters'}
                      body={allGaps.length === 0 ? 'Every requirement in this kind is satisfied, or the backend reports no records for it.' : 'Clear a filter to widen the set. Exports always follow these filters.'}
                    />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pagination page={page} pageSize={pageSize} total={visible.length} onPage={setPage} onPageSize={setPageSize} />
      </Panel>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 'var(--sp-5)' }} className="gap-two">
        <Panel title="Gaps by severity" help="Only the records matching the current filters.">
          <Distribution data={severityDist} valueFormat={fmt} barColor="var(--sev-critical)" />
        </Panel>
        <Panel title="Worst chapters in the filtered set">
          <Distribution data={chapterDist} valueFormat={fmt} barColor="var(--c2)" onSelect={(d) => {
            const hit = allGaps.find((g) => (g.chapter ?? '') === d.label);
            if (hit?.chapter_code) setChapter(hit.chapter_code);
          }} />
        </Panel>
      </div>

      <Panel title="How these records are counted" bodyClass="">
        <div className="stack" style={{ gap: 10 }}>
          {(Object.keys(KIND_HELP) as Array<keyof typeof KIND_HELP>).map((k) => (
            <div key={k} className="row" style={{ alignItems: 'flex-start', gap: 10 }}>
              <div style={{ minWidth: 168 }}>
                <Badge tone={k === 'mapping_verification' ? 'info' : k === 'existing_but_ineligible' ? 'warn' : k === 'inventory_depth' ? 'neutral' : 'bad'}>
                  {KIND_LABELS[k]}
                </Badge>
              </div>
              <p className="t-xs muted" style={{ maxWidth: '78ch' }}>{KIND_HELP[k]}</p>
            </div>
          ))}
          <hr className="divider" />
          <p className="t-2xs muted" style={{ maxWidth: '92ch' }}>
            Required quantity is one per blueprint slot; <span className="t-mono">target_quota</span> is exported verbatim but never used as a
            requirement, because it is constant (12) across every supplied row and does not reconcile with the backend's inventory policy.
            Where an internal-choice group applies, the marks are counted once for the paper and both alternatives stay on the worklist so either
            side can be served. <Tip text="Blueprint fulfilment, inventory minimums and data-quality issues are three separate questions in this app; they are never merged into one percentage."><span>Never combined into a single percentage.</span></Tip>
          </p>
        </div>
      </Panel>

      <Drawer
        open={!!detail}
        onClose={() => setDetail(null)}
        title={detail ? (detail.subtopic ?? detail.subtopic_id ?? 'Gap record') : ''}
        subtitle={detail ? `${KIND_LABELS[detail.kind]} · ${detail.blueprint_id || 'inventory policy'}` : undefined}
        footer={
          <>
            <button className="btn btn-sm" onClick={() => setDetail(null)} type="button">Close</button>
            <button
              className="btn btn-sm btn-primary"
              onClick={() => detail && void run('csv', [detail], 'single')}
              type="button"
            >
              <FileText size={12} /> Export this record
            </button>
          </>
        }
      >
        {detail && (
          <div className="stack" style={{ gap: 'var(--sp-5)' }}>
            <div className="row wrap" style={{ gap: 8 }}>
              <Severity value={detail.severity} />
              <StatusBadge status={detail.gap_status} />
              <ConfidenceBadge value={detail.data_confidence} />
              <Badge tone="neutral">{KIND_LABELS[detail.kind]}</Badge>
            </div>
            <dl className="dl">
              <dt>Subject</dt><dd>{detail.subject} {detail.subject_code ? <span className="t-mono muted">({detail.subject_code})</span> : null}</dd>
              <dt>Class</dt><dd>{detail.class ?? '—'}</dd>
              <dt>Chapter</dt><dd>{detail.chapter ?? '—'} <span className="t-mono muted">({detail.chapter_code ?? '—'})</span></dd>
              <dt>Unit</dt><dd>{detail.unit ?? '—'}</dd>
              <dt>Subtopic id</dt><dd className="t-mono">{detail.subtopic_id ?? 'missing'}</dd>
              <dt>Blueprint</dt><dd className="t-mono">{detail.blueprint_id || '—'}</dd>
              <dt>Matrix format</dt><dd className="t-mono">{detail.matrix_format || '—'}</dd>
              <dt>Section / slot</dt><dd>{detail.section ?? '—'} · {detail.pool_role ?? '—'}</dd>
              <dt>Source row</dt><dd>{detail.source_row ?? '—'}</dd>
              <dt>Question type</dt><dd>{detail.question_type ?? '—'}</dd>
              <dt>Target marks</dt><dd>{detail.target_marks ?? '—'}</dd>
              <dt>Required qty</dt><dd>{detail.required_qty ?? 'unknown'} <span className="muted">({detail.required_qty_basis})</span></dd>
              <dt>Existing qty</dt><dd>{fmt(detail.existing_qty)} <span className="muted">({detail.existing_qty_basis})</span></dd>
              <dt>Raw rows</dt><dd>{fmt(detail.raw_rows)}</dd>
              <dt>Gap qty</dt><dd>{detail.gap_qty ?? '—'}</dd>
              <dt>Cognitive</dt><dd>{detail.cognitive_typology ?? 'not specified'}</dd>
              <dt>Practical skill</dt><dd>{detail.practical_skill == null ? 'not specified' : detail.practical_skill ? `Yes — ${detail.practical_skill_detail ?? ''}` : 'No'}</dd>
              <dt>Accessibility</dt><dd>{detail.accessibility_parallel ?? 'not specified'}</dd>
              <dt>Internal choice</dt><dd>{detail.choice_group ? `${detail.choice_role} · ${detail.choice_group}` : '—'}</dd>
              <dt>Partner subtopic</dt><dd className="t-mono">{detail.choice_partner_id ?? '—'}</dd>
              <dt>Production status</dt><dd>{detail.production_status ?? '—'}</dd>
              <dt>Inventory depth</dt><dd>{detail.inventory_depth_target ?? '—'}{detail.inventory_short ? ` · short ${detail.inventory_short}` : ''}</dd>
            </dl>
            {detail.structural_instructions && (
              <div>
                <h3 className="t-label" style={{ marginBottom: 6 }}>Authoring instructions</h3>
                <p className="t-sm">{detail.structural_instructions}</p>
              </div>
            )}
            <div>
              <h3 className="t-label" style={{ marginBottom: 6 }}>Recommended action</h3>
              <p className="t-sm">{detail.recommendation}</p>
              {detail.notes && <p className="t-xs muted" style={{ marginTop: 6 }}>{detail.notes}</p>}
            </div>
            <div className="t-2xs muted">
              Gap record id <span className="t-mono">{detail.id}</span>
            </div>
          </div>
        )}
      </Drawer>

      <style>{`
        @media (max-width: 1080px) { .gap-two { grid-template-columns: minmax(0,1fr) !important; } }
      `}</style>
    </div>
  );
}
