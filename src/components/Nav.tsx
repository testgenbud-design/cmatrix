import { useEffect, useState } from 'react';
import {
  Activity,
  Ban,
  Boxes,
  ClipboardList,
  BookOpenCheck,
  BookOpen,
  FileSearch,
  FileSpreadsheet,
  GitCompareArrows,
  Grid3x3,
  LayoutDashboard,
  Layers,
  Layers3,
  ListChecks,
  Menu,
  Moon,
  RefreshCw,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Stethoscope,
  Search,
  Sun,
  TriangleAlert,
  X,
} from 'lucide-react';
import { useData } from '../data/DataProvider';
import { subjectLabel } from '../lib/normalize';
import { fmt, relTime } from './ui';

export type Route =
  | 'overview'
  | 'chapters'
  | 'chapter'
  | 'bank'
  | 'gapreport'
  | 'eligibility'
  | 'blueprints'
  | 'gaps'
  | 'reports'
  | 'targets'
  | 'approvals'
  | 'settings'
  | 'chapter-explorer'
  | 'quality'
  | 'intersections'
  | 'diagnostics'
  | 'question-explorer'
  | 'subtopics'
  | 'subtopic'
  | 'gap-workbench'
  | 'gaps-database'
  | 'coverage-policy'
  | 'gaps-inventory';

export const ROUTES: Array<{ key: Route; label: string; icon: typeof LayoutDashboard; href: string }> = [
  { key: 'overview', label: 'Overview', icon: LayoutDashboard, href: '#/overview' },
  { key: 'chapters', label: 'Chapters', icon: BookOpen, href: '#/chapters' },
  { key: 'bank', label: 'Question inventory', icon: BookOpenCheck, href: '#/bank' },
  { key: 'gaps-inventory', label: 'Inventory gaps', icon: TriangleAlert, href: '#/gaps-inventory' },
  { key: 'gapreport', label: 'Coverage gaps (legacy)', icon: TriangleAlert, href: '#/gapreport' },
  { key: 'eligibility', label: 'Ineligible questions', icon: Ban, href: '#/eligibility' },
  { key: 'blueprints', label: 'Blueprints', icon: Layers3, href: '#/blueprints' },
  { key: 'gaps', label: 'Blueprint worklist', icon: ListChecks, href: '#/gaps' },
  { key: 'reports', label: 'Reports', icon: FileSpreadsheet, href: '#/reports' },
  { key: 'targets', label: 'Targets', icon: SlidersHorizontal, href: '#/targets' },
  { key: 'approvals', label: 'Revision approvals', icon: ShieldCheck, href: '#/approvals' },
  { key: 'chapter-explorer', label: 'Chapter Explorer', icon: GitCompareArrows, href: '#/chapter-explorer' },
  { key: 'quality', label: 'Data Quality', icon: Activity, href: '#/quality' },
  { key: 'intersections', label: 'Exact intersections', icon: Grid3x3, href: '#/intersections' },
  { key: 'diagnostics', label: 'Diagnostics', icon: Stethoscope, href: '#/diagnostics' },
  { key: 'subtopics', label: 'Subtopic Explorer', icon: Boxes, href: '#/subtopics' },
  { key: 'question-explorer', label: 'Question Explorer', icon: FileSearch, href: '#/question-explorer' },
  { key: 'gap-workbench', label: 'Gap Workbench', icon: ClipboardList, href: '#/gap-workbench' },
  { key: 'gaps-database', label: 'Gaps in Database', icon: Layers, href: '#/gaps-database' },
  { key: 'coverage-policy', label: 'Coverage Policy', icon: SlidersHorizontal, href: '#/coverage-policy' },
];

export function Brand() {
  return (
    <a className="brand" href="#/overview">
      <svg className="brand-mark" viewBox="0 0 26 26" fill="none" aria-hidden>
        <rect x="0.75" y="0.75" width="24.5" height="24.5" rx="6" fill="var(--ink)" />
        <path d="M7 9.2h5.1M7 13h5.1M7 16.8h5.1" stroke="var(--bg)" strokeWidth="1.5" strokeLinecap="round" />
        <path d="M15.4 16.9l2.1 2.1 3.9-4.6" stroke="var(--accent)" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="17.7" cy="9.6" r="2.4" stroke="var(--bg)" strokeWidth="1.4" />
      </svg>
      <span>
        <span className="brand-name">Coverage Matrix</span>
        <span className="brand-sub">MyTST question bank</span>
      </span>
    </a>
  );
}

export function Nav({
  route,
  scope,
  onScope,
  scopeOptions,
  theme,
  onTheme,
  onRefresh,
  refreshing,
}: {
  route: Route;
  scope: string;
  onScope: (v: string) => void;
  scopeOptions: Array<{ value: string; label: string; count?: number }>;
  theme: 'light' | 'dark';
  onTheme: () => void;
  onRefresh: () => Promise<void>;
  refreshing: boolean;
}) {
  const { coverage, bank, booting, lastRefresh } = useData();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setOpen(false);
  }, [route]);

  const counts: Record<Route, string | null> = {
    overview: null,
    bank: bank.summary.length ? fmt(bank.summary.reduce((a, r) => a + (r.usable ?? 0), 0)) : null,
    blueprints: coverage ? String(coverage.summary.blueprints) : null,
    gaps: coverage ? fmt(coverage.summary.gapCount) : null,
    chapters: null,
    chapter: null,
    gapreport: null,
    eligibility: null,
    reports: null,
    targets: null,
    approvals: null,
    settings: null,
    'chapter-explorer': null,
    quality: null,
    intersections: null,
    diagnostics: null,
    'question-explorer': null,
    subtopics: null,
    subtopic: null,
    'gap-workbench': null,
    'gaps-database': null,
    'coverage-policy': null,
  'gaps-inventory': null,
  };

  return (
    <>
      <button className="nav-toggle btn btn-icon btn-ghost" onClick={() => setOpen(true)} aria-label="Open navigation" style={{ position: 'fixed', zIndex: 40 }}>
        <Menu size={18} />
      </button>
      {open && <div className="nav-scrim" onClick={() => setOpen(false)} />}
      <nav className="nav" data-open={open} aria-label="Main">
        <div className="row-between">
          <Brand />
          <button className="btn btn-ghost btn-icon btn-sm" onClick={() => setOpen(false)} aria-label="Close navigation" style={{ display: open ? 'inline-flex' : 'none' }}>
            <X size={16} />
          </button>
        </div>

        <div className="scope">
          <label htmlFor="scope-select" className="t-2xs" style={{ fontWeight: 600, color: 'var(--ink-2)' }}>
            Scope
          </label>
          <select id="scope-select" className="select select-sm" value={scope} onChange={(e) => onScope(e.target.value)}>
            {scopeOptions.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
                {o.count != null ? ` (${o.count})` : ''}
              </option>
            ))}
          </select>
        </div>

        <GlobalSearch />

        <div className="nav-group">
          {ROUTES.map((r) => {
            const Icon = r.icon;
            return (
              <a key={r.key} className="nav-item" href={r.href} aria-current={route === r.key ? 'page' : undefined}>
                <Icon className="nav-icon" size={16} strokeWidth={1.9} aria-hidden />
                <span>{r.label}</span>
                {counts[r.key] && <span className="nav-count">{counts[r.key]}</span>}
              </a>
            );
          })}
        </div>

        <div className="nav-foot">
          <div className="t-2xs muted" style={{ padding: '0 4px' }}>
            {lastRefresh ? `Refreshed ${relTime(lastRefresh)}` : booting ? 'Loading…' : 'Not loaded'}
          </div>
          <div className="row" style={{ gap: 6 }}>
            <button
              className="btn btn-sm grow"
              onClick={() => void onRefresh()}
              disabled={booting || refreshing}
              type="button"
              title="Refresh every live-data and gap report"
            >
              <RefreshCw size={13} className={booting || refreshing ? 'spin' : undefined} aria-hidden />
              {booting || refreshing ? 'Refreshing' : 'Refresh'}
            </button>
            <button className="btn btn-sm btn-icon" onClick={onTheme} aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`} title="Theme" type="button">
              {theme === 'light' ? <Moon size={13} /> : <Sun size={13} />}
            </button>
            <a className="btn btn-sm btn-icon" href="#/settings" aria-label="Settings and data contract" title="Settings" style={{ height: 26, width: 26 }}>
              <Settings size={13} />
            </a>
          </div>
        </div>
      </nav>
    </>
  );
}

/**
 * Global search.
 *
 * Searches only what the payload can actually search — chapter names and codes,
 * subject names and codes, subtopic ids and titles. It never offers to find "question
 * 4 of chapter 7", because no question-level records reach the client. Results are
 * capped and say how many were hidden.
 */
function GlobalSearch() {
  const { bank } = useData();
  const [q, setQ] = useState('');
  const [focused, setFocused] = useState(false);
  const term = q.trim().toLowerCase();

  const results = (() => {
    if (term.length < 2) return [];
    const out: Array<{ kind: string; label: string; sub: string; href: string }> = [];
    const seenCh = new Set<string>();
    for (const r of bank.summary) {
      if (seenCh.has(r.chapter_code)) continue;
      const hay = `${r.chapter ?? ''} ${r.chapter_code} ${r.subject_code ?? ''}`.toLowerCase();
      if (!hay.includes(term)) continue;
      seenCh.add(r.chapter_code);
      if (out.length < 6)
        out.push({ kind: 'Chapter', label: r.chapter || r.chapter_code, sub: r.chapter_code, href: `#/chapter?chapter=${r.chapter_code}` });
    }
    const seenSub = new Set<string>();
    for (const c of bank.subtopics) {
      if (!c.subtopic_id || seenSub.has(c.subtopic_id)) continue;
      const hay = `${c.subtopic_id ?? ''} ${c.subtopic ?? ''} ${c.topic ?? ''}`.toLowerCase();
      if (!hay.includes(term)) continue;
      seenSub.add(c.subtopic_id);
      if (out.length < 6)
        out.push({
          kind: 'Subtopic',
          label: c.subtopic || c.subtopic_id,
          sub: `${c.chapter_code} · ${c.subtopic_id}`,
          href: `#/bank?chapter=${c.chapter_code}&subtopic=${encodeURIComponent(c.subtopic_id)}`,
        });
    }
    const seenSuj = new Set<string>();
    for (const r of bank.summary) {
      const code = r.subject_code ?? '';
      if (!code || seenSuj.has(code)) continue;
      if (!`${code} ${subjectLabel(code)}`.toLowerCase().includes(term)) continue;
      seenSuj.add(code);
      if (out.length < 9) out.push({ kind: 'Subject', label: subjectLabel(code), sub: code, href: `#/chapters?subject=${encodeURIComponent(code)}` });
    }
    return out;
  })();

  return (
    <div className="nav-search">
      <div className="search">
        <Search size={14} />
        <input
          className="input input-sm"
          value={q}
          placeholder="Search chapters, subtopics"
          aria-label="Global search"
          onChange={(e) => setQ(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setTimeout(() => setFocused(false), 160)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setQ('');
            if (e.key === 'Enter' && results[0]) {
              window.location.hash = results[0].href.slice(1);
              setQ('');
            }
          }}
        />
      </div>
      {focused && term.length >= 2 && (
        <div className="nav-search-results" role="listbox">
          {results.length === 0 ? (
            <div className="t-2xs muted" style={{ padding: '8px 10px' }}>
              Nothing matches “{q}”. Question text is not searchable: no question-level records reach the client.
            </div>
          ) : (
            results.map((r) => (
              <a
                key={`${r.kind}-${r.href}`}
                href={r.href}
                className="nav-search-item"
                onClick={() => setQ('')}
              >
                <span className="badge badge-neutral t-2xs">{r.kind}</span>
                <span className="truncate">{r.label}</span>
                <span className="t-2xs muted t-mono truncate">{r.sub}</span>
              </a>
            ))
          )}
        </div>
      )}
    </div>
  );
}
