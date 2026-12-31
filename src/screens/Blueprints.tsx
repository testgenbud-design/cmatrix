import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Download, Filter, Info, Link2Off, Search } from 'lucide-react';
import { useData } from '../data/DataProvider';
import { subjectLabel } from '../lib/normalize';
import type { BlueprintReport, RequirementAnalysis } from '../lib/coverage';
import {
  Badge,
  Bar,
  ConfidenceBadge,
  Drawer,
  EmptyState,
  FilterSelect,
  Loading,
  Panel,
  Severity,
  StatStrip,
  StatusBadge,
  Tip,
  fmt,
  pct,
} from '../components/ui';
import { Distribution } from '../components/charts';
import type { RouterState } from '../router';
import type { Scope } from '../App';
import { downloadCsv } from '../lib/download';

/* ------------------------------------------------------------------ */
/* Hierarchy build                                                     */
/* ------------------------------------------------------------------ */

interface TreeNode {
  key: string;
  level: 'unit' | 'chapter' | 'subtopic' | 'requirement';
  label: string;
  code?: string | null;
  children: TreeNode[];
  requirements: RequirementAnalysis[];
}

function buildTree(report: BlueprintReport): TreeNode[] {
  const units = new Map<string, { node: TreeNode; chapters: Map<string, { node: TreeNode; subs: Map<string, TreeNode> }> }>();

  for (const r of report.requirements) {
    const unitKey = r.unit_id ?? r.unit_name ?? 'No unit';
    let unit = units.get(unitKey);
    if (!unit) {
      unit = {
        node: { key: `u:${unitKey}`, level: 'unit', label: r.unit_name ?? unitKey, code: r.unit_id, children: [], requirements: [] },
        chapters: new Map(),
      };
      units.set(unitKey, unit);
    }
    const chapterKey = r.chapter_code ?? r.chapter_name ?? 'No chapter';
    let chapter = unit.chapters.get(chapterKey);
    if (!chapter) {
      chapter = {
        node: {
          key: `c:${unitKey}:${chapterKey}`,
          level: 'chapter',
          label: r.chapter_name ?? chapterKey,
          code: r.chapter_code,
          children: [],
          requirements: [],
        },
        subs: new Map(),
      };
      unit.chapters.set(chapterKey, chapter);
      unit.node.children.push(chapter.node);
    }
    const subKey = `${r.subtopic_id ?? r.subtopic_name ?? 'no-id'}`;
    let sub = chapter.subs.get(subKey);
    if (!sub) {
      sub = {
        key: `s:${unitKey}:${chapterKey}:${subKey}`,
        level: 'subtopic',
        label: r.subtopic_name ?? r.subtopic_id ?? 'Unnamed subtopic',
        code: r.subtopic_id,
        children: [],
        requirements: [],
      };
      chapter.subs.set(subKey, sub);
      chapter.node.children.push(sub);
    }
    sub.children.push({
      key: r.key,
      level: 'requirement',
      label: `${r.question_type ?? '—'} · ${r.target_marks ?? '—'}M${r.section ? ` · ${r.section}` : ''}`,
      code: r.pool_role,
      children: [],
      requirements: [r],
    });
    sub.requirements.push(r);
    chapter.node.requirements.push(r);
    unit.node.requirements.push(r);
  }
  return [...units.values()].map((u) => u.node);
}

/* ------------------------------------------------------------------ */
/* Screen                                                              */
/* ------------------------------------------------------------------ */

export function Blueprints({ router, scope }: { router: RouterState; scope: Scope }) {
  const { coverage, blueprints, booting, ready } = useData();
  const [selected, setSelected] = useState<string | null>(router.params.get('bp'));
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [detail, setDetail] = useState<RequirementAnalysis | null>(null);

  const reports = useMemo(
    () =>
      (coverage?.reports ?? []).filter(
        (r) => (scope.subject ? r.identity.subject_code === scope.subject : true) && (scope.klass ? r.identity.klass === scope.klass : true),
      ),
    [coverage, scope],
  );

  useEffect(() => {
    if (!selected && reports.length) {
      const first = reports[0].blueprint.blueprint_id;
      setSelected(first);
    }
    if (selected && !reports.some((r) => r.blueprint.blueprint_id === selected) && reports.length) {
      setSelected(reports[0].blueprint.blueprint_id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reports, selected]);

  useEffect(() => {
    if (selected) router.navigate('blueprints', { bp: selected }, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  const report = reports.find((r) => r.blueprint.blueprint_id === selected) ?? null;
  const tree = useMemo(() => (report ? buildTree(report) : []), [report]);
  const allUnverified = !!report && report.requirements.length > 0 && report.requirements.every((r) => r.data_confidence !== 'verified');
  /** When every id is unresolved the banner says it once, so leaves stay bare. */
  const suppressLeafUnverified = allUnverified;

  // Default expansion: units and chapters open, subtopics closed.
  useEffect(() => {
    if (!report) return;
    const next = new Set<string>();
    for (const u of buildTree(report)) {
      next.add(u.key);
      for (const c of u.children) next.add(c.key);
    }
    setExpanded(next);
    setCollapsed(new Set());
  }, [report?.blueprint.blueprint_id]); // eslint-disable-line react-hooks/exhaustive-deps

  const matches = (r: RequirementAnalysis) => {
    if (statusFilter && r.status !== statusFilter) return false;
    if (search) {
      const q = search.toLowerCase();
      const hay = `${r.subtopic_name} ${r.subtopic_id} ${r.chapter_name} ${r.chapter_code} ${r.question_type} ${r.section} ${r.unit_name} ${r.pool_role}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  };

  const visibleTree = useMemo(() => {
    if (!search && !statusFilter) return tree;
    // Keep ancestors whose subtree contains a match.
    const filterNodes = (nodes: TreeNode[]): TreeNode[] =>
      nodes
        .map((n) => {
          if (n.level === 'requirement') return matches(n.requirements[0]) ? n : null;
          const kids = filterNodes(n.children);
          if (kids.length === 0) return null;
          return { ...n, children: kids, requirements: kids.flatMap((k) => k.requirements) };
        })
        .filter((n): n is TreeNode => n !== null);
    return filterNodes(tree);
  }, [tree, search, statusFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (key: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const isOpen = (n: TreeNode) => expanded.has(n.key) && !collapsed.has(n.key);

  function expandAll() {
    const all = new Set<string>();
    const walk = (nodes: TreeNode[]) => {
      for (const n of nodes) {
        if (n.children.length) all.add(n.key);
        walk(n.children);
      }
    };
    walk(visibleTree);
    setExpanded(all);
    setCollapsed(new Set());
  }

  function collapseAll() {
    setExpanded(new Set());
  }

  function exportRequirements() {
    if (!report) return;
    const header = [
      'Blueprint ID', 'Matrix Format', 'Unit', 'Chapter Code', 'Chapter', 'Subtopic ID', 'Subtopic', 'Section',
      'Question Type', 'Target Marks', 'Cognitive', 'Status', 'Gap Reason', 'Mapping', 'Confidence',
      'Bank Eligible (subtopic)', 'Bank Eligible (type)', 'Bank Eligible (type+marks)', 'Existing Basis',
      'Internal Choice Group', 'Choice Role', 'Source Row',
    ];
    const rows = report.requirements.map((r) => [
      r.blueprint_id, r.matrix_format, r.unit_name, r.chapter_code, r.chapter_name, r.subtopic_id, r.subtopic_name,
      r.section, r.question_type, r.target_marks, r.cognitive_typology, r.status, r.gap_reason, r.mapping_status,
      r.data_confidence, r.bank_eligible_subtopic, r.bank_eligible_type, r.bank_eligible_exact, r.matched_on,
      r.choice_group, r.choice_role, r.source_row,
    ]);
    downloadCsv(`mytst-blueprint-${report.blueprint.blueprint_id}`, [header, ...rows]);
  }

  if (!ready && booting && !blueprints.length) return <div className="page"><Loading label="Loading blueprints" rows={6} /></div>;

  if (!blueprints.length) {
    return (
      <div className="page">
        <EmptyState
          title="No blueprints returned"
          body="The backend answered but supplied zero blueprint records. Nothing is being substituted."
        />
      </div>
    );
  }

  return (
    <div className="page stack">
      <header className="row-between wrap">
        <div>
          <h1 className="t-title">Blueprint explorer</h1>
          <p className="t-sm" style={{ maxWidth: '76ch' }}>
            Every stored blueprint, rendered from whatever the backend returns — nothing is hardcoded. Requirements
            are matched to the bank by canonical subtopic id, so a subtopic with zero questions stays visible and
            countable. Internal-choice alternatives are shown as alternatives, never as extra compulsory slots.
          </p>
        </div>
        <button className="btn" onClick={exportRequirements} disabled={!report} type="button">
          <Download size={14} /> Export requirements
        </button>
      </header>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(240px, 300px) minmax(0, 1fr)', gap: 'var(--sp-5)', alignItems: 'start' }} className="bp-grid">
        <Panel title={`Blueprints (${reports.length})`} bodyClass="tight">
          <div className="stack" style={{ gap: 0, maxHeight: '68vh', overflow: 'auto' }}>
            {reports.map((r) => {
              const pctv = r.fulfilment.fulfilment_pct;
              const rowsTotal = r.fulfilment.requirements - r.fulfilment.unresolved;
              return (
                <button
                  key={r.blueprint.blueprint_id}
                  onClick={() => setSelected(r.blueprint.blueprint_id)}
                  type="button"
                  style={{
                    display: 'block',
                    width: '100%',
                    textAlign: 'left',
                    padding: '10px 12px',
                    border: 0,
                    borderBottom: '1px solid var(--line-inset)',
                    background: selected === r.blueprint.blueprint_id ? 'var(--accent-tint)' : 'transparent',
                    cursor: 'pointer',
                    font: 'inherit',
                  }}
                >
                  <div className="row-between" style={{ gap: 8 }}>
                    <span className="t-xs strong truncate" style={{ maxWidth: '62%' }} title={r.blueprint.blueprint_id}>
                      {r.blueprint.blueprint_id}
                    </span>
                    <span className="t-2xs t-mono muted nowrap">{r.blueprint.format_version}</span>
                  </div>
                  <div className="t-2xs muted" style={{ marginTop: 2 }}>
                    {r.identity.subject_display}
                  </div>
                  <div className="row" style={{ gap: 6, marginTop: 6 }}>
                    <Bar value={r.fulfilment.fulfilled} max={Math.max(1, rowsTotal)} tone={(pctv ?? 0) < 25 ? 'bad' : (pctv ?? 0) < 60 ? 'warn' : undefined} />
                    <span className="t-2xs muted nowrap" style={{ minWidth: 42, textAlign: 'right' }}>
                      {pctv == null ? '—' : pct(pctv, 0)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </Panel>

        <div className="stack">
          {!report ? (
            <Panel>
              <EmptyState title="Select a blueprint" />
            </Panel>
          ) : (
            <>
              <StatStrip
                items={[
                  { label: 'Effective target marks', value: fmt(report.totals.effective_target_marks), note: report.totals.computed_marks !== report.totals.effective_target_marks ? `paper marks total ${fmt(report.totals.computed_marks)}` : 'matches paper total', help: 'From matrix.effective_target_marks, falling back to rules.import.effective_target_marks, then ordinary rows plus one mark value per choice group.' },
                  { label: 'Source rows', value: fmt(report.totals.rows), note: `${fmt(report.totals.compulsory_slots)} paper slots · ${fmt(report.totals.alternative_slots)} alternative rows` },
                  {
                    label: 'Requirements fulfilled',
                    value: report.fulfilment.fulfilment_pct == null ? '—' : `${fmt(report.fulfilment.fulfilled)}/${fmt(report.fulfilment.requirements - report.fulfilment.unresolved)}`,
                    note: report.fulfilment.fulfilment_pct == null ? `all ${fmt(report.fulfilment.unresolved)} unresolved` : `${fmt(report.fulfilment.unresolved)} unresolved · ${pct(report.fulfilment.fulfilment_pct, 0)}`,
                    tone: report.fulfilment.fulfilment_pct == null ? 'warn' : (report.fulfilment.fulfilment_pct ?? 0) < 25 ? 'bad' : undefined,
                  },
                  {
                    label: 'Verified zero coverage',
                    value: fmt(report.diagnostics.zero_count_rows),
                    tone: report.diagnostics.zero_count_rows ? 'bad' : 'ok',
                    note: report.diagnostics.unmapped_rows ? `${fmt(report.diagnostics.unmapped_rows)} more unverifiable` : 'kept visible, never dropped',
                    help: 'Counts only requirements whose canonical id resolved against the bank. Unresolved ids are reported separately — they are not evidence of missing questions.',
                  },
                  { label: 'Internal choice groups', value: fmt(report.choices.length), note: `${fmt(report.totals.choice_marks)} alternative-row marks; paper total counted once` },
                  { label: 'Needs mapping verification', value: fmt(report.diagnostics.unmapped_rows + report.diagnostics.chapter_missing_rows), tone: report.diagnostics.unmapped_rows ? 'warn' : 'default' },
                ]}
              />

              <Panel
                title={report.blueprint.blueprint_id}
                aside={
                  <div className="chip-row" style={{ marginTop: 5 }}>
                    <Badge tone="accent">matrix {report.blueprint.matrix_format}</Badge>
                    <Badge tone="neutral">import schema {report.blueprint.schema_version ?? '—'}</Badge>
                    {report.identity.board && <Badge tone="neutral">{report.identity.board}</Badge>}
                    {report.identity.klass && <Badge tone="neutral">Class {report.identity.klass}</Badge>}
                    {report.identity.academic_year && <Badge tone="neutral">AY {report.identity.academic_year}</Badge>}
                    <span className="t-2xs muted">identity from {report.identity.identity_source}</span>
                  </div>
                }
                actions={
                  <>
                    <div className="search" style={{ minWidth: 200 }}>
                      <Search size={13} />
                      <input className="input" placeholder="Filter requirements" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Filter requirements" />
                    </div>
                    <FilterSelect
                      label=""
                      value={statusFilter}
                      onChange={setStatusFilter}
                      anyLabel="All statuses"
                      options={[
                        { value: 'fulfilled', label: 'Fulfilled' },
                        { value: 'partial', label: 'Partial' },
                        { value: 'not_fulfilled', label: 'Not fulfilled' },
                        { value: 'unresolved', label: 'Unresolved' },
                      ]}
                    />
                    <button className="btn btn-sm" onClick={expanded.size > 2 ? collapseAll : expandAll} type="button">
                      {expanded.size > 2 ? 'Collapse all' : 'Expand all'}
                    </button>
                  </>
                }
                bodyClass="tight"
              >
                {allUnverified && (
                  <div className="panel-body" style={{ paddingBottom: 0 }}>
                    <div className="banner banner-neutral" style={{ marginBottom: 10 }}>
                      <Info size={14} style={{ marginTop: 2, flex: 'none' }} />
                      <div>
                        <div className="t-xs" style={{ fontWeight: 600 }}>
                          None of these {report.requirements.length} subtopic ids resolve against the bank
                        </div>
                        <p className="t-2xs" style={{ marginTop: 2 }}>
                          The chapters exist, so this is a naming-convention mismatch between the blueprint ids and the
                          bank ids — not {report.requirements.length} missing subtopics. Everything below is marked
                          unresolved rather than counted as zero coverage. Fixing the id mapping is the first task for
                          this blueprint.
                        </p>
                      </div>
                    </div>
                  </div>
                )}
                <div className="tree">
                  <div className="tree-row head">
                    <span>Unit → Chapter → Subtopic → Requirement</span>
                    <span className="num">Paper slots</span>
                    <span className="num">Paper mks</span>
                    <span className="num hide-sm">Bank</span>
                    <span className="num">Gap</span>
                    <span className="hide-md">Status</span>
                    <span className="hide-md">Coverage</span>
                  </div>
                  {visibleTree.map((node) => (
                    <TreeRows
                      key={node.key}
                      node={node}
                      isOpen={isOpen}
                      toggle={toggle}
                      onSelect={setDetail}
                      depth={0}
                      suppressUnverified={suppressLeafUnverified}
                    />
                  ))}
                  {visibleTree.length === 0 && (
                    <EmptyState title="No requirements match this filter" action={<button className="btn btn-sm" onClick={() => { setSearch(''); setStatusFilter(''); }} type="button">Clear filters</button>} />
                  )}
                </div>
              </Panel>

              {report.choices.length > 0 && (
                <Panel
                  title="Internal-choice groups"
                  help="A group makes the paper spend its marks once while requiring more than one subtopic to exist. Both sides are shown so neither is counted as a second compulsory slot."
                >
                  <div className="table-wrap">
                    <table className="data">
                      <thead>
                        <tr>
                          <th>Group</th>
                          <th>Section</th>
                          <th>Type</th>
                          <th className="num">Marks (once)</th>
                          <th>Selection rule</th>
                          <th>Alternatives</th>
                          <th>Bank availability</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.choices.map((c) => (
                          <tr key={c.internal_choice_id}>
                            <td className="t-mono" style={{ maxWidth: 220 }}><span className="cell-clip" title={c.internal_choice_id}>{c.internal_choice_id}</span></td>
                            <td className="tight">{c.section ?? '—'}</td>
                            <td className="tight">{c.question_type ?? '—'}</td>
                            <td className="num">{c.consumed_marks}</td>
                            <td className="tight"><Badge tone="info">{c.selection_rule ?? 'unstated'}</Badge></td>
                            <td className="t-mono" style={{ maxWidth: 260 }}><span className="cell-clip" title={c.alternative_ids.join(' | ')}>{c.alternative_ids.join(' | ')}</span></td>
                            <td>
                              {c.all_alternatives_available == null ? (
                                <Badge tone="neutral">unknown</Badge>
                              ) : c.all_alternatives_available ? (
                                <Badge tone="ok">both sides present</Badge>
                              ) : (
                                <Badge tone="bad">a side is missing</Badge>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="panel-body" style={{ paddingTop: 0 }}>
                    <p className="t-2xs muted">{report.choices[0]?.note}</p>
                  </div>
                </Panel>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 'var(--sp-5)' }} className="bp-two">
                <Panel title="Requirements by question type">
                  <Distribution
                    data={Object.entries(report.totals.type_distribution).map(([label, value]) => ({ label, value }))}
                    valueFormat={fmt}
                  />
                </Panel>
                <Panel title="Requirements by section · paper accounting">
                  <div className="table-wrap">
                    <table className="data">
                      <thead>
                        <tr>
                          <th>Section</th>
                          <th className="num">Source rows</th>
                          <th className="num">Paper slots</th>
                          <th className="num">Paper marks</th>
                        </tr>
                      </thead>
                      <tbody>
                        {Object.entries(report.totals.section_distribution)
                          .sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))
                          .map(([sec, v]) => (
                            <tr key={sec}>
                              <td>{sec}</td>
                              <td className="num">{fmt(v.source_rows)}</td>
                              <td className="num">{fmt(v.slots)}</td>
                              <td className="num">{fmt(v.marks)}</td>
                            </tr>
                          ))}
                        <tr className="total-row">
                          <td>Total</td>
                          <td className="num">{fmt(report.totals.rows)}</td>
                          <td className="num">{fmt(report.totals.compulsory_slots)}</td>
                          <td className="num">{fmt(report.totals.computed_marks)}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </Panel>
              </div>

              <Panel
                title="Data quality and backend notes"
                help="What the source data itself says is uncertain. Anything the matcher could not prove is listed here rather than hidden in a percentage."
              >
                <div className="stack" style={{ gap: 12 }}>
                  <div className="row wrap" style={{ gap: 8 }}>
                    <Badge tone={report.diagnostics.unmapped_rows ? 'warn' : 'ok'}>
                      <Link2Off size={11} /> {fmt(report.diagnostics.unmapped_rows)} ids not in the bank
                    </Badge>
                    <Badge tone={report.diagnostics.chapter_missing_rows ? 'bad' : 'ok'}>
                      {fmt(report.diagnostics.chapter_missing_rows)} chapters missing
                    </Badge>
                    <Badge tone={report.diagnostics.zero_count_rows ? 'bad' : 'ok'}>
                      {fmt(report.diagnostics.zero_count_rows)} zero-coverage subtopics
                    </Badge>
                    <Badge tone="neutral">{fmt(report.diagnostics.id_conflicts.length)} id conflicts</Badge>
                    {report.diagnostics.backend_validation && (
                      <Badge tone={report.diagnostics.backend_validation.ok ? 'ok' : 'info'}>
                        backend validator: {report.diagnostics.backend_validation.ok ? 'ok' : (report.diagnostics.backend_validation.status ?? 'not ok')}
                      </Badge>
                    )}
                  </div>

                  {report.diagnostics.backend_validation && !report.diagnostics.backend_validation.ok && (
                    <div className="banner banner-info">
                      <Info size={14} style={{ flex: 'none', marginTop: 2 }} />
                      <div>
                        <div className="t-xs" style={{ fontWeight: 600 }}>
                          The backend's own blueprints validator cannot parse this matrix
                        </div>
                        <ul className="t-2xs" style={{ margin: '4px 0 0', paddingLeft: 16 }}>
                          {report.diagnostics.backend_validation.errors.map((e) => (
                            <li key={e}>{e}</li>
                          ))}
                        </ul>
                        <p className="t-2xs" style={{ marginTop: 4 }}>
                          It expects <span className="t-mono">sections[].slots</span> (or <span className="t-mono">slots[]</span>), while the stored
                          data is <span className="t-mono">source_rows[]</span>. This app reads <span className="t-mono">source_rows[]</span> directly, so
                          blueprint coverage here is unaffected — but publishing through the backend will be blocked until the contract is reconciled.
                        </p>
                      </div>
                    </div>
                  )}

                  {report.diagnostics.notes.length > 0 && (
                    <ul className="t-xs" style={{ margin: 0, paddingLeft: 18, color: 'var(--ink-2)' }}>
                      {report.diagnostics.notes.map((n, i) => (
                        <li key={i} style={{ marginBottom: 3 }}>{n}</li>
                      ))}
                    </ul>
                  )}

                  {report.diagnostics.id_conflicts.length > 0 && (
                    <div className="table-wrap" style={{ maxHeight: 180 }}>
                      <table className="data">
                        <thead>
                          <tr>
                            <th>Subtopic ID</th>
                            <th>Conflict</th>
                            <th className="num">Rows</th>
                            <th>Sample span</th>
                          </tr>
                        </thead>
                        <tbody>
                          {report.diagnostics.id_conflicts.map((c) => (
                            <tr key={c.subtopic_id}>
                              <td className="t-mono">{c.subtopic_id}</td>
                              <td>{c.kind}</td>
                              <td className="num">{fmt(c.n)}</td>
                              <td className="t-mono">{c.sample ?? '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </Panel>
            </>
          )}
        </div>
      </div>

      <Drawer
        open={!!detail}
        onClose={() => setDetail(null)}
        title={detail ? `${detail.question_type ?? '—'} · ${detail.target_marks ?? '—'} marks` : ''}
        subtitle={detail?.subtopic_name ?? undefined}
        footer={
          <>
            <button className="btn btn-sm" onClick={() => setDetail(null)} type="button">Close</button>
            <a className="btn btn-sm btn-primary" href={router.href('gaps', { q: detail?.subtopic_id ?? '' })}>Find in gap worklist</a>
          </>
        }
      >
        {detail && <RequirementDetail r={detail} />}
      </Drawer>

      <style>{`
        @media (max-width: 1080px) {
          .bp-grid { grid-template-columns: minmax(0,1fr) !important; }
          .bp-two { grid-template-columns: minmax(0,1fr) !important; }
        }
      `}</style>
    </div>
  );
}

function TreeRows({
  node,
  isOpen,
  toggle,
  onSelect,
  depth,
  suppressUnverified = false,
}: {
  node: TreeNode;
  isOpen: (n: TreeNode) => boolean;
  toggle: (k: string) => void;
  onSelect: (r: RequirementAnalysis) => void;
  depth: number;
  suppressUnverified?: boolean;
}) {
  const open = isOpen(node);
  const reqs = node.requirements;
  const gaps = reqs.filter((r) => r.status !== 'fulfilled');
  const paperSlots = reqs.filter((r) => r.paper_slot).length;
  const marks = reqs.reduce((a, r) => a + r.paper_marks, 0);
  const bank = reqs.reduce((a, r) => a + r.bank_eligible_subtopic, 0);
  const verified = reqs.filter((r) => r.data_confidence === 'verified');
  const allZero = verified.length > 0 && verified.length === reqs.length && reqs.every((r) => r.bank_eligible_subtopic === 0);
  const anyUnresolved = reqs.some((r) => r.status === 'unresolved');
  const verifiedCount = reqs.filter((r) => r.data_confidence === 'verified').length;
  const hasChildren = node.children.length > 0;
  const cls = [
    'tree-row',
    `lvl-${node.level}`,
    allZero && node.level !== 'requirement' ? 'is-zero' : '',
    anyUnresolved && !allZero ? 'is-unresolved' : '',
  ]
    .filter(Boolean)
    .join(' ');

  if (node.level === 'requirement') {
    const r = node.requirements[0];
    return (
      <div className={cls} onClick={() => onSelect(r)} style={{ cursor: 'pointer' }} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onSelect(r)}>
        <span className="tree-name">
          <span className="label">
            <span className="t-mono">{node.label}</span>
            {r.pool_role && <span className="tree-ref"> · row {r.source_row ?? '—'}</span>}
          </span>
          {r.choice_group && <Badge tone="info">{r.choice_role === 'alternative_pool' ? 'choice · alternative' : 'choice'}</Badge>}
        </span>
        <span className="num">{r.paper_slot ? 1 : 0}</span>
        <span className="num">{r.paper_slot ? r.paper_marks : 'alt'}</span>
        <span className="num hide-sm">{r.data_confidence === 'verified' ? fmt(r.bank_eligible_subtopic) : '—'}</span>
        <span className="num">{r.status === 'fulfilled' ? '0' : '1'}</span>
        <span className="hide-md"><StatusBadge status={r.status} /></span>
        <span className="hide-md">
          <div className="meter">
            <Bar value={r.status === 'fulfilled' ? 1 : 0} max={1} tone={r.status === 'fulfilled' ? undefined : 'bad'} />
            <span className="t-2xs muted nowrap">
              {r.status === 'fulfilled' ? `bank has ${r.bank_eligible_exact}` : r.status === 'unresolved' ? 'id unresolved' : `missing · ${r.gap_reason ?? ''}`}
            </span>
          </div>
        </span>
      </div>
    );
  }

  return (
    <>
      <div className={cls} onClick={() => hasChildren && toggle(node.key)} style={{ cursor: hasChildren ? 'pointer' : 'default' }}>
        <span className="tree-name">
          <button
            className="toggle"
            onClick={(e) => {
              e.stopPropagation();
              if (hasChildren) toggle(node.key);
            }}
            aria-label={open ? 'Collapse' : 'Expand'}
            aria-expanded={open}
            type="button"
            disabled={!hasChildren}
          >
            {hasChildren ? open ? <ChevronDown size={13} /> : <ChevronRight size={13} /> : <span style={{ width: 13 }} />}
          </button>
          <span className="label" title={node.label}>{node.label}</span>
          {node.code && node.level !== 'unit' && <span className="t-2xs t-mono muted nowrap">{node.code}</span>}
          {allZero && <Badge tone="bad">0 in bank</Badge>}
          {!allZero && verified.length === 0 && reqs.length > 0 && !suppressUnverified && <Badge tone="neutral">unverified</Badge>}
        </span>
        <span className="num">{paperSlots}</span>
        <span className="num">{marks}</span>
        <span className="num hide-sm">{verifiedCount ? fmt(bank) : '—'}</span>
        <span className="num">{gaps.length || '—'}</span>
        <span className="hide-md">
          {node.level === 'unit' || node.level === 'chapter' ? (
            verifiedCount === 0 ? (
              suppressUnverified ? null : <Badge tone="neutral">no verified ids</Badge>
            ) : anyUnresolved ? (
              <Badge tone="info">partial data</Badge>
            ) : gaps.length ? (
              <Badge tone="bad">{gaps.length} open</Badge>
            ) : (
              <Badge tone="ok">covered</Badge>
            )
          ) : null}
        </span>
        <span className="hide-md" />
      </div>
      {open &&
        node.children.map((child) => (
          <TreeRows key={child.key} node={child} isOpen={isOpen} toggle={toggle} onSelect={onSelect} depth={depth + 1} suppressUnverified={suppressUnverified} />
        ))}
    </>
  );
}

function RequirementDetail({ r }: { r: RequirementAnalysis }) {
  return (
    <div className="stack" style={{ gap: 'var(--sp-5)' }}>
      <div className="row wrap" style={{ gap: 8 }}>
        <StatusBadge status={r.status} />
        <Severity value={r.severity} />
        <ConfidenceBadge value={r.data_confidence} />
        {r.choice_group && <Badge tone="info">{r.choice_role}</Badge>}
      </div>

      <dl className="dl">
        <dt>Blueprint</dt><dd className="t-mono">{r.blueprint_id}</dd>
        <dt>Matrix format</dt><dd className="t-mono">{r.matrix_format}</dd>
        <dt>Source row</dt><dd>{r.source_row ?? '—'}</dd>
        <dt>Section / slot</dt><dd>{r.section ?? '—'} · {r.pool_role ?? '—'}</dd>
        <dt>Unit</dt><dd>{r.unit_name ?? '—'}</dd>
        <dt>Chapter</dt><dd>{r.chapter_name ?? '—'} <span className="t-mono muted">({r.chapter_code ?? '—'})</span></dd>
        <dt>Subtopic id</dt><dd className="t-mono">{r.subtopic_id ?? 'missing'}</dd>
        <dt>Subtopic</dt><dd>{r.subtopic_name ?? '—'}</dd>
        <dt>Question type</dt><dd>{r.question_type ?? '—'}</dd>
        <dt>Target marks</dt><dd>{r.target_marks ?? '—'}</dd>
        <dt>Paper accounting</dt><dd>{r.paper_slot ? `${r.paper_marks} paper marks · one paper slot` : 'alternative row · zero additional paper marks'}</dd>
        <dt>Cognitive typology</dt><dd>{r.cognitive_typology ?? 'not specified'}</dd>
        <dt>Practical skill</dt><dd>{r.practical_skill == null ? 'not specified' : r.practical_skill ? `Yes — ${r.practical_skill_detail ?? ''}` : 'No'}</dd>
        <dt>Accessibility</dt><dd>{r.accessibility_parallel ?? 'not specified'}</dd>
        <dt>Authored count</dt>
        <dd>
          {r.authored_count ?? '—'} <Tip text="Supplied by the blueprint row. The backend does not document how it is maintained; it is shown as-is and is not used to compute coverage." />
        </dd>
        <dt>Production status</dt><dd>{r.production_status ?? '—'}</dd>
        <dt>Target quota (raw)</dt>
        <dd>
          {r.target_quota ?? '—'} <Tip text="Exported verbatim. Constant 12 across every supplied row, which does not match the backend inventory policy — so it is not treated as a required quantity." />
        </dd>
        <dt>Chapter master sync</dt><dd>{r.chapter_master_sync == null ? '—' : r.chapter_master_sync ? 'true' : 'false'}</dd>
      </dl>

      <div>
        <h3 className="t-label" style={{ marginBottom: 6 }}>Bank coverage</h3>
        <dl className="dl">
          <dt>Matching</dt><dd className="t-mono">{r.mapping_status}</dd>
          <dt>Decided on</dt><dd className="t-mono">{r.matched_on}</dd>
          <dt>Eligible on subtopic</dt><dd>{fmt(r.bank_eligible_subtopic)}</dd>
          <dt>Eligible of required type</dt><dd>{fmt(r.bank_eligible_type)}</dd>
          <dt>Eligible at required marks</dt><dd>{fmt(r.bank_eligible_exact)}</dd>
          <dt>Raw rows on subtopic</dt><dd>{fmt(r.bank_raw_rows)}</dd>
          <dt>Ineligible rows</dt><dd>{fmt(r.bank_unusable_rows)}</dd>
          <dt>Chapter eligible (reference)</dt><dd>{r.bank_chapter_eligible == null ? '—' : fmt(r.bank_chapter_eligible)}</dd>
        </dl>
      </div>

      <div>
        <h3 className="t-label" style={{ marginBottom: 6 }}>Inventory policy (separate question)</h3>
        <dl className="dl">
          <dt>Depth target</dt><dd>{r.inventory_depth_target ?? 'not set'}</dd>
          <dt>Eligible in cell</dt><dd>{r.inventory_eligible_exact == null ? '—' : fmt(r.inventory_eligible_exact)}</dd>
          <dt>Short by</dt><dd>{r.inventory_short == null ? '—' : fmt(r.inventory_short)}</dd>
        </dl>
      </div>

      {r.structural_instructions && (
        <div>
          <h3 className="t-label" style={{ marginBottom: 6 }}>Structural rule / subparts</h3>
          <p className="t-sm">{r.structural_instructions}</p>
        </div>
      )}

      {r.notes.length > 0 && (
        <div>
          <h3 className="t-label" style={{ marginBottom: 6 }}>Matcher notes</h3>
          <ul className="t-xs" style={{ margin: 0, paddingLeft: 18, color: 'var(--ink-2)' }}>
            {r.notes.map((n, i) => (
              <li key={i} style={{ marginBottom: 4 }}>{n}</li>
            ))}
          </ul>
        </div>
      )}

      <details>
        <summary className="t-xs" style={{ cursor: 'pointer', color: 'var(--ink-2)' }}>Raw source row (preserved verbatim)</summary>
        <pre className="t-mono" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', background: 'var(--surface-2)', padding: 10, borderRadius: 6, marginTop: 8, fontSize: 11 }}>
          {JSON.stringify(r.source, null, 2)}
        </pre>
      </details>
    </div>
  );
}
