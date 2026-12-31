import { useCallback, useEffect, useMemo, useState } from 'react';
import { DataProvider, useData } from './data/DataProvider';
import { Nav, ROUTES, type Route, Brand } from './components/Nav';
import { useRouter } from './router';
import { Overview } from './screens/Overview';
import { Inventory } from './screens/Inventory';
import { Blueprints } from './screens/Blueprints';
import { Gaps } from './screens/Gaps';
import { Settings } from './screens/Settings';
import { Revisions } from './screens/Revisions';
import { Chapters } from './screens/Chapters';
import { Chapter } from './screens/Chapter';
import { GapReport } from './screens/GapReport';
import { GapsInventory } from './screens/GapsInventory';
import { Eligibility } from './screens/Eligibility';
import { Reports } from './screens/Reports';
import { Targets } from './screens/Targets';
import { ChapterExplorer } from './screens/ChapterExplorer';
import { DataQuality } from './screens/DataQuality';
import { Intersections, Diagnostics } from './screens/Intersections';
import { QuestionExplorer } from './screens/QuestionExplorer';
import { SubtopicExplorer } from './screens/SubtopicExplorer';
import { SubtopicDetail } from './screens/SubtopicDetail';
import { GapWorkbench } from './screens/GapWorkbench';
import { GapsInDatabase } from './screens/Sufficiency';
import { CoveragePolicy } from './screens/CoveragePolicy';
import { SufficiencyProvider, useSufficiency } from './data/SufficiencyProvider';
import { SufficiencyProgress } from './components/SufficiencyProgress';
import { RevisionProvider } from './data/RevisionProvider';
import { subjectLabel } from './lib/normalize';
import { Badge, dateShort, relTime } from './components/ui';
import { AlertTriangle, WifiOff } from 'lucide-react';

export interface Scope {
  subject: string | null;
  klass: string | null;
}

const ROUTE_LABELS: Record<Route, string> = {
  overview: 'Overview',
  chapters: 'Chapters',
  chapter: 'Chapter',
  bank: 'Question inventory',
  gapreport: 'Coverage gaps',
  eligibility: 'Ineligible questions',
  blueprints: 'Blueprints',
  gaps: 'Blueprint worklist',
  reports: 'Reports',
  targets: 'Targets',
  approvals: 'Revision approvals',
  settings: 'Settings',
  'chapter-explorer': 'Chapter Explorer',
  quality: 'Data Quality & Metadata',
  intersections: 'Exact intersections',
  diagnostics: 'Database Diagnostics',
  'question-explorer': 'Question Explorer',
  subtopics: 'Subtopic Explorer',
  subtopic: 'Subtopic detail',
  'gap-workbench': 'Gap Workbench',
  'gaps-database': 'Gaps in Database',
  'coverage-policy': 'Coverage Policy',
  'gaps-inventory': 'Inventory gaps',
};

function useTheme() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('mytst.theme');
    if (saved === 'light' || saved === 'dark') return saved;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('mytst.theme', theme);
  }, [theme]);
  return { theme, toggle: () => setTheme((t) => (t === 'light' ? 'dark' : 'light')) };
}

function Scoped({ router }: { router: ReturnType<typeof useRouter> }) {
  const { bank, coverage, booting, views, lastRefresh, fatal, dataSource, snapshot, retryLive, load, transport } = useData();
  const isFile = window.location.protocol === 'file:';
  const [copied, setCopied] = useState<string | null>(null);
  const copy = (text: string, key: string) => {
    navigator.clipboard?.writeText(text).then(() => {
      setCopied(key);
      setTimeout(() => setCopied(null), 1600);
    }).catch(() => setCopied(null));
  };
  const { theme, toggle } = useTheme();
  const { reload: reloadSufficiency, warning: sufficiencyWarning, error: sufficiencyError } = useSufficiency();
  const [refreshing, setRefreshing] = useState(false);
  const refreshAll = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    // These are separate data products. Refresh both, but keep their errors and origins separate.
    await Promise.allSettled([retryLive(), reloadSufficiency()]);
    setRefreshing(false);
  }, [refreshing, retryLive, reloadSufficiency]);

  // Scope is a URL param, so a shared link carries the view *and* the slice.
  const subject = router.params.get('subject');
  const klass = router.params.get('class');
  const scope: Scope = { subject, klass };

  const scopeOptions = useMemo(() => {
    const seen = new Map<string, number>();
    for (const r of bank.summary) {
      const code = r.subject_code ?? '';
      if (!code) continue;
      seen.set(code, (seen.get(code) ?? 0) + 1);
    }
    const opts = [{ value: '', label: 'All subjects' }];
    for (const [code] of [...seen.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      opts.push({ value: code, label: subjectLabel(code) });
    }
    return opts;
  }, [bank.summary]);

  const setScope = useCallback(
    (v: string) => {
      router.setParam('subject', v || null);
    },
    [router],
  );

  const pageTitle = ROUTE_LABELS[router.route];
  const subjectName = subject ? subjectLabel(subject) : null;

  const errors = Object.entries(views).filter(([, v]) => v.status === 'error');

  useEffect(() => {
    document.title = `${pageTitle} · Coverage Matrix · MyTST`;
  }, [pageTitle]);

  return (
    <div className="app">
      <Nav
        route={router.route}
        scope={subject ?? ''}
        onScope={setScope}
        scopeOptions={scopeOptions}
        theme={theme}
        onTheme={toggle}
        onRefresh={refreshAll}
        refreshing={refreshing}
      />
      <div className="main">
        <header className="header">
          <div className="crumbs">
            <a href="#/overview">MyTST</a>
            <span className="sep">/</span>
            <a href="#/overview">Coverage Matrix</a>
            <span className="sep">/</span>
            {subjectName ? (
              <>
                <a href={router.href(router.route)}>{pageTitle}</a>
                <span className="sep">/</span>
                <strong>{subjectName}</strong>
              </>
            ) : (
              <strong>{pageTitle}</strong>
            )}
            {klass && <Badge tone="neutral">Class {klass}</Badge>}
          </div>
          <div className="grow" />
          {lastRefresh && (
            <span className="t-2xs muted nowrap" title={dateShort(lastRefresh)}>
              data {relTime(lastRefresh)}
            </span>
          )}
          <a className="btn btn-sm btn-ghost" href="#/settings">
            Data contract
          </a>
        </header>

        {(router.route === 'overview' || router.route === 'gaps-database') && (
          <div style={{ padding: '16px 32px 0' }}>
            <SufficiencyProgress subject={subject} klass={klass} />
          </div>
        )}

        {(sufficiencyWarning || sufficiencyError) && (
          <div style={{ padding: '10px 32px 0' }}>
            <div className="banner banner-warn" role="alert">
              <AlertTriangle size={14} style={{ flex: 'none', marginTop: 2 }} />
              <div>
                <strong className="t-xs">Sufficiency data is not fully live.</strong>
                <p className="t-2xs" style={{ marginTop: 3 }}>
                  {sufficiencyError ?? sufficiencyWarning}
                </p>
              </div>
              <div className="grow" />
              <button className="btn btn-sm" type="button" onClick={() => void reloadSufficiency()}>
                Retry sufficiency
              </button>
            </div>
          </div>
        )}

        {dataSource !== 'live' && dataSource !== 'none' && (
          <div style={{ padding: '10px 32px 0' }}>
            {isFile ? (
              <div className="banner banner-warn" role="alert">
                <WifiOff size={14} style={{ flex: 'none', marginTop: 2 }} />
                <div>
                  <strong className="t-xs">SNAPSHOT DATA — a saved file cannot query the live workflow.</strong>
                  <p className="t-2xs" style={{ marginTop: 3 }}>
                    This page was opened as a local file (<span className="t-mono">file://</span>), so the browser refuses every
                    call to <span className="t-mono">n8n.mytst.cloud</span>. Showing the capture taken {dateShort(snapshot?.generated_at)}.
                    To work from live data, run the app behind its small server —{' '}
                    <span className="t-mono">node scripts/serve.mjs 5173</span> — and open{' '}
                    <span className="t-mono">http://localhost:5173</span>.
                  </p>
                </div>
                <div className="grow" />
                <button
                  className="btn btn-sm"
                  type="button"
                  onClick={() => copy('cd mytst-coverage && npm run build && node scripts/serve.mjs 5173', 'file')}
                >
                  {copied === 'file' ? 'Copied' : 'Copy command'}
                </button>
              </div>
            ) : transport && transport.corsBlocked ? (
              <div className="banner banner-bad" role="alert">
                <AlertTriangle size={14} style={{ flex: 'none', marginTop: 2 }} />
                <div>
                  <strong className="t-xs">CORS blocked — the workflow answered, the browser threw the answer away.</strong>
                  <p className="t-2xs" style={{ marginTop: 3 }}>
                    <span className="t-mono">{transport.url}</span> responds, but its headers carry no{' '}
                    <span className="t-mono">Access-Control-Allow-Origin</span>, so a page on{' '}
                    <span className="t-mono">{window.location.origin}</span> may not read it. Two fixes, either works:
                    <br />
                    <strong>A · serve this app with its proxy</strong> — <span className="t-mono">node scripts/serve.mjs 5173</span> and open
                    <span className="t-mono"> http://localhost:5173</span>; requests go same-origin via <span className="t-mono">/api/coverage</span>.
                    <br />
                    <strong>B · let n8n send the header</strong> — keep the Respond to Webhook node's{' '}
                    <span className="t-mono">Access-Control-Allow-Origin: *</span> and set{' '}
                    <span className="t-mono">N8N_CORS_ENABLED=true</span> in the n8n environment, then restart n8n.
                  </p>
                  <p className="t-2xs" style={{ marginTop: 4 }}>
                    Until then: showing the capture taken {dateShort(snapshot?.generated_at)}.
                  </p>
                </div>
                <div className="grow" />
                <div className="stack" style={{ gap: 6 }}>
                  <button className="btn btn-sm" type="button" onClick={() => copy('N8N_CORS_ENABLED=true', 'env')}>
                    {copied === 'env' ? 'Copied' : 'Copy env fix'}
                  </button>
                  <button className="btn btn-sm btn-ghost" onClick={() => void retryLive()} type="button">
                    Retry live
                  </button>
                </div>
              </div>
            ) : transport && !transport.reachable ? (
              <div className="banner banner-bad" role="alert">
                <WifiOff size={14} style={{ flex: 'none', marginTop: 2 }} />
                <div>
                  <strong className="t-xs">The workflow did not answer at all.</strong>
                  <p className="t-2xs" style={{ marginTop: 3 }}>
                    Nothing came back from <span className="t-mono">{transport.url}</span> — not even an error. Check that the
                    workflow is <strong>Active</strong> in n8n, that the URL is reachable from this network, and that a firewall or
                    VPN is not blocking <span className="t-mono">n8n.mytst.cloud</span>. Showing the capture taken{' '}
                    {dateShort(snapshot?.generated_at)} meanwhile.
                  </p>
                </div>
                <div className="grow" />
                <button className="btn btn-sm" onClick={() => void retryLive()} type="button">
                  Retry live
                </button>
              </div>
            ) : (
              <div className="banner banner-warn" role="alert">
                <WifiOff size={14} style={{ flex: 'none', marginTop: 2 }} />
                <div>
                  <strong className="t-xs">
                    {dataSource === 'snapshot' ? 'SNAPSHOT DATA' : 'PARTIAL SNAPSHOT DATA'} — the live workflow could not be reached.
                  </strong>
                  <p className="t-2xs" style={{ marginTop: 3 }}>
                    Showing the capture taken {dateShort(snapshot?.generated_at)} from <span className="t-mono">{snapshot?.endpoint}</span>.
                    Every number below comes from that capture, not from the database now.
                  </p>
                </div>
                <div className="grow" />
                <button className="btn btn-sm" onClick={() => void retryLive()} type="button">
                  Retry live
                </button>
              </div>
            )}
          </div>
        )}

        {errors.length > 0 && (
          <div style={{ padding: '10px 32px 0' }}>
            <div className="banner banner-warn">
              <span className="t-xs">
                {errors.length} view{errors.length > 1 ? 's' : ''} failed: {errors.map(([k]) => k).join(', ')}. Panels that depend on them
                show their own error; everything else uses live data only.
              </span>
            </div>
          </div>
        )}

        {router.route === 'overview' && <Overview router={router} scope={scope} />}
        {router.route === 'chapters' && <Chapters router={router} />}
        {router.route === 'chapter' && <Chapter router={router} />}
        {router.route === 'bank' && <Inventory router={router} />}
        {router.route === 'gapreport' && <GapReport router={router} />}
        {router.route === 'gaps-inventory' && <GapsInventory router={router} />}
        {router.route === 'eligibility' && <Eligibility router={router} />}
        {router.route === 'reports' && <Reports />}
        {router.route === 'targets' && <Targets />}
        {router.route === 'blueprints' && <Blueprints router={router} scope={scope} />}
        {router.route === 'gaps' && <Gaps router={router} scope={scope} />}
        {router.route === 'approvals' && (
          <RevisionProvider>
            <Revisions router={router} />
          </RevisionProvider>
        )}
        {router.route === 'settings' && <Settings router={router} />}
        {router.route === 'chapter-explorer' && <ChapterExplorer router={router} />}
        {router.route === 'quality' && <DataQuality router={router} />}
        {router.route === 'intersections' && <Intersections router={router} />}
        {router.route === 'diagnostics' && <Diagnostics router={router} />}
        {router.route === 'question-explorer' && <QuestionExplorer router={router} />}
        {router.route === 'subtopics' && <SubtopicExplorer router={router} />}
        {router.route === 'subtopic' && <SubtopicDetail router={router} />}
        {router.route === 'gap-workbench' && <GapWorkbench router={router} />}
        {router.route === 'gaps-database' && <GapsInDatabase router={router} />}
        {router.route === 'coverage-policy' && <CoveragePolicy router={router} />}

        <footer style={{ padding: '0 32px 28px', color: 'var(--ink-3)' }} className="t-2xs">
          <div className="row wrap" style={{ gap: 12 }}>
            <Brand />
            <span className="grow" />
            <span>
              {booting ? 'loading…' : `${coverage?.summary.gapCount ?? 0} gap records computed from ${dataSource === 'live' ? 'live data' : 'captured snapshot data'}`}
            </span>
            <span>·</span>
            <span>{dataSource === 'live' ? 'Live backend' : dataSource === 'none' ? 'Not loaded' : 'Snapshot fallback in use'}</span>
            <span>·</span>
            <a href="#/settings">API contract</a>
          </div>
        </footer>
      </div>
      {/* hidden route list keeps the anchor set in one place for screen readers */}
      <div className="sr-only" aria-hidden>
        {ROUTES.map((r) => (
          <a key={r.key} href={r.href}>
            {r.label}
          </a>
        ))}
      </div>
      {fatal && coverage == null && (
        <div className="sr-only" role="status">
          {fatal.message}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const router = useRouter();
  return (
    <DataProvider>
      <SufficiencyProvider>
        <Scoped router={router} />
      </SufficiencyProvider>
    </DataProvider>
  );
}
