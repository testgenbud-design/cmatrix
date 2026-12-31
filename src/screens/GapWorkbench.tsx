import { useMemo, useState } from 'react';
import {
  Badge,
  Bar,
  Drawer,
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
import { gapToCsv, GAP_COLUMNS, type GapCategory, type GapPriority, type GapRecord } from '../lib/gaps';
import type { RouterState } from '../router';
import { ArrowUpRight, Download, Info } from 'lucide-react';

const CATEGORY_LABEL: Record<GapCategory, string> = {
  quantity: 'Quantity',
  classification: 'Classification',
  structural: 'Structural',
  metadata: 'Metadata',
  usability: 'Usability',
};

const CATEGORY_HELP: Record<GapCategory, string> = {
  quantity: 'A chapter holds fewer questions than its configured minimum.',
  classification: 'An exact joint cell — chapter or subtopic × difficulty / type / cognitive — is below its target.',
  structural: 'A canonical chapter or subtopic holds zero questions. Blueprint absence is never counted here.',
  metadata: 'Existing questions lack a required metadata field. Counted per subject; overlaps are not summed.',
  usability: 'Questions exist but cannot be used: status outside the eligible set, no answer, no options, missing diagram.',
};

const PRIORITY_TONE: Record<GapPriority, 'bad' | 'warn' | 'neutral' | 'ok'> = {
  critical: 'bad',
  high: 'warn',
  medium: 'neutral',
  low: 'ok',
  unconfigured: 'neutral',
};

/**
 * Gap Workbench — the consolidated, exportable register of everything that needs doing.
 *
 * Priorities come from one documented rule (lib/gaps.ts): shortage relative to the
 * configured target. `unconfigured` is a priority in its own right — a dimension with no
 * target is never called critical and never called met.
 */
export function GapWorkbench({ router }: { router: RouterState }) {
  const { gapRegister, booting, dataset } = useData();
  const [category, setCategory] = useState<string>(router.params.get('category') ?? '');
  const [priority, setPriority] = useState<string>(router.params.get('priority') ?? '');
  const [subject, setSubject] = useState(router.params.get('subject') ?? '');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<GapRecord | null>(null);
  const [page, setPage] = useState(1);

  const all = gapRegister.gaps;

  const subjects = useMemo(() => {
    const m = new Map<string, number>();
    for (const g of all) {
      const c = g.subject_code ?? '';
      if (c) m.set(c, (m.get(c) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([c, n]) => ({ value: c, label: subjectLabel(c), count: n }));
  }, [all]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter((g) => {
      if (category && g.category !== category) return false;
      if (priority && g.priority !== priority) return false;
      if (subject && g.subject_code !== subject) return false;
      if (!q) return true;
      return (
        g.gap_id.toLowerCase().includes(q) ||
        (g.chapter_code ?? '').toLowerCase().includes(q) ||
        (g.chapter ?? '').toLowerCase().includes(q) ||
        (g.subtopic_id ?? '').toLowerCase().includes(q) ||
        (g.subtopic ?? '').toLowerCase().includes(q) ||
        (g.dimension ?? '').toLowerCase().includes(q) ||
        (g.category_value ?? '').toLowerCase().includes(q) ||
        g.reason.toLowerCase().includes(q)
      );
    });
  }, [all, category, priority, subject, query]);

  const { rows: sorted, sort, toggle } = useSort(rows, { key: 'priority', dir: 'asc' } as { key: string; dir: 'asc' | 'desc' });
  const PER = 60;
  const shown = sorted.slice(0, page * PER);

  const exportCsv = (set: GapRecord[], name: string) => {
    const blob = new Blob([gapToCsv(set)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mytst-gaps-${name}_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportJson = (set: GapRecord[], name: string) => {
    const payload = {
      generated_at: new Date().toISOString(),
      counting_rule:
        'Quantity and classification gaps use configured targets. Structural gaps are zero-question nodes. Metadata gaps are per-subject defect counts over existing questions. Usability gaps follow the unchanged eligibility rule.',
      note: 'Overlapping defect counts are not summed into a unique affected-question figure.',
      gaps: set,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mytst-gaps-${name}_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (booting) return <Loading label="Building the gap register" />;

  const s = gapRegister.summary;

  return (
    <div className="page">
      <StatStrip
        items={[
          { label: 'Gap records', value: fmt(s.total), note: 'all five categories' },
          { label: 'Critical', value: fmt(s.by_priority.critical), tone: s.by_priority.critical ? 'bad' : 'ok', note: 'shortage ≥ target' },
          { label: 'High', value: fmt(s.by_priority.high), tone: s.by_priority.high ? 'warn' : 'ok', note: 'shortage ≥ half target' },
          { label: 'Medium / low', value: `${fmt(s.by_priority.medium)} / ${fmt(s.by_priority.low)}` },
          {
            label: 'Unconfigured',
            value: fmt(s.by_priority.unconfigured),
            note: 'no target set — never scored as met or critical',
            help: 'A dimension with no configured target cannot be judged. It is listed as unconfigured and excluded from shortage totals.',
          },
          { label: 'Zero-question nodes', value: fmt(s.by_category.structural), tone: s.by_category.structural ? 'bad' : 'ok', note: 'structural gaps' },
        ]}
      />

      <Panel
        title="Gap categories"
        help="Each category is computed and exported separately. Their shortages are never added together, because they measure different things and overlap."
        actions={
          <>
            <button className="btn btn-sm" type="button" onClick={() => exportCsv(rows, category || 'all')} disabled={!rows.length}>
              <Download size={12} /> CSV ({fmt(rows.length)})
            </button>
            <button className="btn btn-sm btn-ghost" type="button" onClick={() => exportJson(rows, category || 'all')} disabled={!rows.length}>
              JSON
            </button>
          </>
        }
      >
        <div className="table-wrap">
          <table className="table data">
            <thead>
              <tr>
                <th>Category</th>
                <th className="t-num">Records</th>
                <th className="t-num">Shortage</th>
                <th>What it means</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {(Object.keys(CATEGORY_LABEL) as GapCategory[]).map((c) => (
                <tr key={c} style={{ cursor: 'pointer' }} onClick={() => { setCategory(category === c ? '' : c); setPage(1); }}>
                  <td>
                    <Badge tone={category === c ? 'ok' : 'neutral'}>{CATEGORY_LABEL[c]}</Badge>
                  </td>
                  <td className="t-num">{fmt(s.by_category[c])}</td>
                  <td className="t-num">
                    {c === 'structural' ? (
                      <Tip text="Structural gaps are counted in nodes, not question shortages, so no shortage figure is added to the total.">
                        <span className="muted">n/a</span>
                      </Tip>
                    ) : (
                      fmt(s.shortage_by_category[c])
                    )}
                  </td>
                  <td className="t-xs muted">{CATEGORY_HELP[c]}</td>
                  <td className="t-right">{category === c ? <Badge tone="ok">filtered</Badge> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="t-2xs muted" style={{ marginTop: 10 }}>
          <Info size={11} style={{ verticalAlign: -1 }} /> Shortages are per category. A missing question can appear in more than
          one category (e.g. a chapter with no questions is both structural and a quantity shortfall), so these figures must
          not be added together to produce a "total questions needed".
        </p>
      </Panel>

      <Panel
        title="Master gap register"
        help="Every actionable gap. Click a row for the full explanation, the matching records and the suggested action."
        actions={
          <>
            <FilterSelect label="Category" value={category} options={Object.entries(CATEGORY_LABEL).map(([v, l]) => ({ value: v, label: l, count: s.by_category[v as GapCategory] }))} onChange={(v) => { setCategory(v); setPage(1); }} anyLabel="All categories" />
            <FilterSelect label="Priority" value={priority} options={(['critical', 'high', 'medium', 'low', 'unconfigured'] as GapPriority[]).map((p) => ({ value: p, label: p, count: s.by_priority[p] }))} onChange={(v) => { setPriority(v); setPage(1); }} anyLabel="All priorities" />
            <FilterSelect label="Subject" value={subject} options={subjects} onChange={(v) => { setSubject(v); setPage(1); }} anyLabel="All subjects" />
          </>
        }
        bodyClass="tight"
      >
        <div style={{ padding: '10px 16px' }}>
          <input
            className="input input-sm"
            placeholder="Search gap id, chapter, subtopic, dimension or reason"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setPage(1); }}
          />
        </div>
        <div className="table-wrap">
          <table className="table data">
            <thead>
              <tr>
                <th>Priority</th>
                <th>Category</th>
                <th>
                  <button className="th-sort" type="button" onClick={() => toggle('chapter_code')}>
                    Chapter <SortMark active={sort?.key === 'chapter_code'} dir={sort?.dir ?? 'asc'} />
                  </button>
                </th>
                <th>Subtopic</th>
                <th>Dimension</th>
                <th className="t-num">
                  <button className="th-sort" type="button" onClick={() => toggle('current')}>
                    Current <SortMark active={sort?.key === 'current'} dir={sort?.dir ?? 'desc'} />
                  </button>
                </th>
                <th className="t-num">Target</th>
                <th className="t-num">
                  <button className="th-sort" type="button" onClick={() => toggle('gap')}>
                    Gap <SortMark active={sort?.key === 'gap'} dir={sort?.dir ?? 'desc'} />
                  </button>
                </th>
                <th>Action</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {shown.map((g) => (
                <tr key={g.gap_id} style={{ cursor: 'pointer' }} onClick={() => setOpen(g)}>
                  <td><Badge tone={PRIORITY_TONE[g.priority]}>{g.priority}</Badge></td>
                  <td className="t-2xs">{CATEGORY_LABEL[g.category]}</td>
                  <td className="t-2xs">
                    <div className="t-mono">{g.chapter_code ?? '—'}</div>
                    {g.chapter && <div className="muted" style={{ maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.chapter}</div>}
                  </td>
                  <td className="t-2xs">
                    {g.subtopic_id ? <span className="t-mono">{g.subtopic_id}</span> : <span className="muted">—</span>}
                    {g.subtopic && <div className="muted" style={{ maxWidth: 150, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.subtopic}</div>}
                  </td>
                  <td className="t-2xs">
                    <span className="t-mono">{g.dimension ?? '—'}</span>
                    {g.category_value && <span> = {g.category_value}</span>}
                  </td>
                  <td className="t-num">{fmt(g.current)}</td>
                  <td className="t-num">{g.target == null ? <span className="muted">—</span> : fmt(g.target)}</td>
                  <td className="t-num">{g.gap == null ? <span className="muted">—</span> : <strong>{fmt(g.gap)}</strong>}</td>
                  <td className="t-2xs muted" style={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={g.action}>
                    {g.action}
                  </td>
                  <td className="t-right">
                    <a
                      className="btn btn-xs btn-ghost"
                      href={router.href('question-explorer', g.drill)}
                      onClick={(e) => e.stopPropagation()}
                      title="Open the matching records"
                    >
                      Records <ArrowUpRight size={12} />
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rows.length === 0 && <EmptyState title="No gap matches these filters" body="Clear the filters to see the whole register." />}
        {sorted.length > shown.length && (
          <div className="row" style={{ justifyContent: 'center', padding: 12 }}>
            <button className="btn btn-sm" type="button" onClick={() => setPage((p) => p + 1)}>
              Show {Math.min(PER, sorted.length - shown.length)} more
            </button>
          </div>
        )}
      </Panel>

      <Panel title="Export worklists" help="Every export carries the reason, the suggested action and the worklist status, so it can be handed straight to the dataset team.">
        <div className="row wrap" style={{ gap: 8 }}>
          {[
            { label: 'Entire gap report', set: all, name: 'all' },
            { label: 'Zero-coverage nodes', set: all.filter((g) => g.category === 'structural'), name: 'structural' },
            { label: 'Metadata deficiencies', set: all.filter((g) => g.category === 'metadata'), name: 'metadata' },
            { label: 'Usability problems', set: all.filter((g) => g.category === 'usability'), name: 'usability' },
            { label: 'Quantity gaps', set: all.filter((g) => g.category === 'quantity'), name: 'quantity' },
            { label: 'Classification gaps', set: all.filter((g) => g.category === 'classification'), name: 'classification' },
            { label: 'Critical only', set: all.filter((g) => g.priority === 'critical'), name: 'critical' },
            { label: 'Dataset acquisition worklist', set: all.filter((g) => g.category !== 'metadata' && g.gap != null), name: 'acquisition' },
          ].map((x) => (
            <button key={x.name} className="btn btn-sm" type="button" disabled={!x.set.length} onClick={() => exportCsv(x.set, x.name)}>
              <Download size={12} /> {x.label} ({fmt(x.set.length)})
            </button>
          ))}
        </div>
        <p className="t-2xs muted" style={{ marginTop: 10 }}>
          {GAP_COLUMNS.length} columns per row, including gap id, coordinates, counts, priority, reason, action and worklist
          status. Worklist status is treated as <span className="t-mono">open</span> for every newly computed gap — a gap is only
          marked resolved after a refreshed database confirms the count.
        </p>
        <div className="row wrap" style={{ gap: 18, marginTop: 12 }}>
          <MiniStat label="Targets configured" value={`${dataset.targets.difficulty.target ?? 'none'} / ${dataset.targets.question_type.target ?? 'none'} / ${dataset.targets.cognitive.target ?? 'none'}`} />
          <MiniStat label="Unconfigured records" value={fmt(s.by_priority.unconfigured)} />
        </div>
      </Panel>

      <GapDrawer gap={open} onClose={() => setOpen(null)} router={router} />
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="t-2xs muted">{label}</div>
      <div className="t-num t-subhead">{value}</div>
    </div>
  );
}

function GapDrawer({ gap, onClose, router }: { gap: GapRecord | null; onClose: () => void; router: RouterState }) {
  if (!gap) return null;
  const shortagePct = gap.target ? Math.min(100, ((gap.current ?? 0) / gap.target) * 100) : 0;

  return (
    <Drawer
      open
      onClose={onClose}
      title={CATEGORY_LABEL[gap.category] + ' gap'}
      subtitle={<span className="t-mono">{gap.gap_id}</span>}
      footer={
        <div className="row wrap" style={{ gap: 8 }}>
          <Badge tone={PRIORITY_TONE[gap.priority]}>{gap.priority}</Badge>
          <Badge tone="neutral">worklist: {gap.worklist_status}</Badge>
          <span className="grow" />
          <a className="btn btn-sm btn-ghost" href={router.href('question-explorer', gap.drill)}>
            Open matching records <ArrowUpRight size={12} />
          </a>
          <button className="btn btn-sm" type="button" onClick={onClose}>Close</button>
        </div>
      }
    >
      <div className="stack" style={{ gap: 16 }}>
        <div>
          <div className="t-2xs muted" style={{ marginBottom: 6 }}>Where</div>
          <div className="kv">
            <Row k="Subject" v={gap.subject_code ? subjectLabel(gap.subject_code) : '—'} />
            <Row k="Chapter code" v={gap.chapter_code ?? '—'} mono />
            <Row k="Chapter" v={gap.chapter ?? '—'} />
            <Row k="Subtopic ID" v={gap.subtopic_id ?? '—'} mono />
            <Row k="Subtopic" v={gap.subtopic ?? '—'} />
            <Row k="Dimension" v={gap.dimension ?? '—'} mono />
            {gap.category_value && <Row k="Value" v={gap.category_value} mono />}
          </div>
        </div>

        <div>
          <div className="t-2xs muted" style={{ marginBottom: 6 }}>How short</div>
          <div className="kv">
            <Row k="Current" v={fmt(gap.current)} />
            <Row k="Required" v={gap.target == null ? 'no target configured' : fmt(gap.target)} />
            <Row k="Shortage" v={gap.gap == null ? 'cannot be computed' : fmt(gap.gap)} />
            <Row k="Coverage" v={gap.coverage_pct == null ? '—' : `${gap.coverage_pct}%`} />
            <Row k="Worklist status" v={gap.worklist_status} />
          </div>
          {gap.target != null && gap.target > 0 && (
            <div style={{ marginTop: 8 }}>
              <Bar value={gap.current} max={gap.target} tone={shortagePct < 50 ? 'bad' : shortagePct < 100 ? 'warn' : undefined} />
              <div className="t-2xs muted" style={{ marginTop: 4 }}>{shortagePct.toFixed(1)}% of the required count is present.</div>
            </div>
          )}
        </div>

        <div>
          <div className="t-2xs muted" style={{ marginBottom: 6 }}>Why this gap was identified</div>
          <p className="t-xs" style={{ lineHeight: 1.7 }}>{gap.reason}</p>
        </div>

        <div>
          <div className="t-2xs muted" style={{ marginBottom: 6 }}>Recommended dataset action</div>
          <p className="t-xs" style={{ lineHeight: 1.7 }}>{gap.action}</p>
        </div>

        {gap.category === 'metadata' && (
          <div className="banner banner-warn">
            <Info size={14} style={{ flex: 'none', marginTop: 2 }} />
            <div className="t-2xs">
              Metadata defects overlap. A question can be missing difficulty <em>and</em> quality score, so this count is
              per-defect over a subject — it is not a count of distinct questions needing attention, and it must not be
              added to other defect counts.
            </div>
          </div>
        )}
      </div>
    </Drawer>
  );
}

function Row({ k, v, mono }: { k: string; v: string; mono?: boolean }) {
  return (
    <div className="kv-row">
      <div className="kv-k t-2xs">{k}</div>
      <div className={`kv-v t-xs${mono ? ' t-mono' : ''}`}>{v}</div>
    </div>
  );
}
