import { useEffect, useState } from 'react';
import { Check, ExternalLink, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { useData } from '../data/DataProvider';
import { getEndpoint, probeEndpoint, setEndpoint, resolveEndpoint, SAME_ORIGIN } from '../lib/api';
import { Badge, Panel, fmt, dateShort } from '../components/ui';
import type { RouterState } from '../router';

const VIEW_NOTES: Array<{ view: string; used: string; note: string }> = [
  { view: 'blueprint', used: 'Blueprint explorer, coverage engine', note: 'The `data.blueprints` collection used by the explorer, plus top-level `blueprint_coverage` (backend validator) and `freshness`.' },
  { view: 'subtopics', used: 'The matcher’s bank index', note: 'One row per subtopic × type × marks × difficulty with `eligible`, `raw_rows`, `excluded_rows`, plus `subtopic_conflicts`.' },
  { view: 'summary', used: 'Chapters in the bank', note: 'Chapter-level totals; no type or marks detail.' },
  { view: 'bankstats', used: 'Bank integrity panel', note: 'Raw versions, logical questions, review flags per subject.' },
  { view: 'slotbank', used: 'Slot-level inventory', note: 'Question-family slots with usable/family/bad-status counts.' },
  { view: 'grid', used: 'Inventory policy lookup', note: '`floor_target`, `depth_target`, `per_paper`, shortfalls.' },
  { view: 'inventory', used: 'Inventory depth gaps', note: 'Per-cell targets and deficits. Truncated at the row limit — the payload says so itself.' },
  { view: 'capacity', used: 'Per-type depth targets', note: 'Papers supported per type/marks; `is_binding` flags the constraint.' },
  { view: 'readiness', used: 'Not used for coverage', note: 'Composite readiness scores. Kept out of the coverage engine to avoid a second, contradictory truth.' },
  { view: 'cognitive', used: 'Cognitive spread chart', note: 'Eligible inventory by canonical cognitive level, with a `cognitive_summary`.' },
  { view: 'actions', used: 'Not used for coverage', note: 'Top-50 recommended actions with severity; the gap engine computes its own.' },
  { view: 'classes', used: 'Scope picker', note: 'Class × subject rollups.' },
];

export function Settings({ router }: { router: RouterState }) {
  const { eligibility, generatedAt, bankLastUpdated, views, load } = useData();
  const [endpoint, setEndpointState] = useState(getEndpoint());
  const [probe, setProbe] = useState<{ ok: boolean; message: string; latencyMs: number } | null>(null);
  // A single-file build has no origin and no proxy: probing would only throw CORS noise.
  const isFile = typeof window !== 'undefined' && window.location.protocol === 'file:';
  const [testing, setTesting] = useState(false);
  const [saved, setSaved] = useState(false);

  const [transport, setTransport] = useState<string>('resolving…');
  useEffect(() => {
    void (async () => {
      if (isFile) { setProbe(null); return; }
      const resolved = await resolveEndpoint();
      setTransport(resolved === SAME_ORIGIN ? 'same-origin proxy (/api/coverage)' : resolved);
      setProbe(await probeEndpoint(resolved === SAME_ORIGIN ? `${window.location.origin}/api/coverage` : resolved));
    })();
  }, []);

  async function test() {
    setTesting(true);
    setProbe(await probeEndpoint(endpoint));
    setTesting(false);
  }

  return (
    <div className="page stack">
      <header>
        <h1 className="t-title">Settings & data contract</h1>
        <p className="t-sm" style={{ maxWidth: '78ch' }}>
          What this frontend reads, what it verified against the live workflow, and where the backend and the older
          documentation disagree.
        </p>
      </header>

      <Panel title="Backend endpoint" help="The webhook the app talks to. Requests are GET with ?view=… — POST is not registered on this workflow.">
        <div className="stack" style={{ gap: 12 }}>
          <div className="row wrap" style={{ gap: 8, alignItems: 'flex-end' }}>
            <div className="field grow">
              <label htmlFor="endpoint">Webhook URL</label>
              <input id="endpoint" className="input" value={endpoint} onChange={(e) => setEndpointState(e.target.value)} spellCheck={false} style={{ width: '100%' }} />
            </div>
            <button
              className="btn"
              onClick={() => {
                setEndpoint(endpoint);
                setSaved(true);
                void load({ force: true });
                setTimeout(() => setSaved(false), 2500);
              }}
              type="button"
            >
              <Check size={14} /> {saved ? 'Saved' : 'Save & reload'}
            </button>
            <button
              className="btn"
              onClick={() => {
                setEndpoint(null);
                setEndpointState(getEndpoint());
              }}
              type="button"
            >
              Reset to default
            </button>
            <button className="btn" onClick={test} disabled={testing} type="button">
              <RefreshCw size={14} className={testing ? 'spin' : undefined} /> Test
            </button>
          </div>
          {probe && (
            <div className={`banner ${probe.ok ? 'banner-info' : 'banner-bad'}`}>
              {probe.ok ? <Wifi size={14} style={{ marginTop: 2 }} /> : <WifiOff size={14} style={{ marginTop: 2 }} />}
              <span className="t-xs">
                {probe.ok ? 'Reachable' : 'Unreachable'} · {probe.message} · {probe.latencyMs} ms
              </span>
            </div>
          )}
          <dl className="dl">
            <dt>Transport in use</dt><dd className="t-mono">{transport}</dd>
            <dt>Method</dt><dd className="t-mono">GET {endpoint}?view=&lt;view&gt;</dd>
            <dt>Credentials</dt><dd className="t-mono">omit</dd>
            <dt>POST support</dt><dd><Badge tone="bad">404 — not registered</Badge></dd>
            <dt>CORS</dt>
            <dd>
              <strong>Not sent on the real GET response.</strong> Verified 2026-11-01 in Chromium from an{' '}
              <span className="t-mono">http://</span> origin and from <span className="t-mono">file://</span>: both blocked
              with “no Access-Control-Allow-Origin header”. Only <span className="t-mono">OPTIONS</span> and the error paths
              carry <span className="t-mono">Access-Control-Allow-Methods</span>. The Respond to Webhook node does declare{' '}
              <span className="t-mono">*</span>, so the header is being dropped before the browser sees it — n8n needs{' '}
              <span className="t-mono">N8N_CORS_ENABLED=true</span> (or a proxy that adds it).
            </dd>
            <dt>Timeout</dt><dd>60 s per view, one retry on timeout / network / 5xx</dd>
            <dt>Query filters</dt>
            <dd>
              <span className="t-mono">board</span>, <span className="t-mono">class</span>,{' '}
              <span className="t-mono">subject</span> (→ <span className="t-mono">subject_code</span>) and{' '}
              <span className="t-mono">chapter</span> are applied by the workflow. This app scopes in the browser instead, so
              changing scope costs no round-trip and the cached payload is reused.
            </dd>
            <dt>Unknown view</dt><dd>HTTP 200 with <span className="t-mono">data.error[0].message</span> — status alone is not trusted</dd>
          </dl>
        </div>
      </Panel>

      <Panel title="Views consumed" help="Each panel states which view feeds it so a failing panel can be traced to a single call.">
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>View</th>
                <th>Status</th>
                <th className="num">Rows</th>
                <th>Used for</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              {VIEW_NOTES.map((v) => {
                const st = views[v.view];
                return (
                  <tr key={v.view}>
                    <td className="t-mono">{v.view}</td>
                    <td>
                      {st?.status === 'ready' ? <Badge tone="ok">ready</Badge> : st?.status === 'error' ? <Badge tone="bad">error</Badge> : st?.status === 'loading' ? <Badge tone="warn">loading</Badge> : <Badge tone="neutral">{st?.status ?? 'n/a'}</Badge>}
                    </td>
                    <td className="num">{st?.rows != null ? fmt(st.rows) : '—'}{st?.truncated ? <Badge tone="warn"> truncated</Badge> : null}</td>
                    <td>{v.used}</td>
                    <td className="t-xs muted">{v.note}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title="Eligibility contract" help="As declared by the backend itself in view=lms.">
        <div className="stack" style={{ gap: 8 }}>
          <div className="row wrap" style={{ gap: 6 }}>
            {(eligibility?.usable_statuses ?? ['valid', 'approved', 'imported']).map((s) => (
              <Badge key={s} tone="accent">{s}</Badge>
            ))}
          </div>
          <p className="t-sm">{eligibility?.note ?? 'not reported by this endpoint'}</p>
          <p className="t-2xs muted">
            Raw inventory and eligible counts are always carried side by side in this app, so “exists but unusable” is never
            silently reported as coverage.
          </p>
        </div>
      </Panel>

      <Panel title="Known discrepancies between the documentation and the live workflow">
        <ol className="t-sm" style={{ margin: 0, paddingLeft: 20, display: 'grid', gap: 10 }}>
          <li>
            <strong>POST is not registered.</strong> The old frontend and the architecture note describe <span className="t-mono">POST {'{ view, _ts }'}</span>.
            The workflow answers <span className="t-mono">GET ?view=</span> only and returns a 404 for POST.
          </li>
          <li>
            <strong>The backend cannot read these blueprints.</strong> <span className="t-mono">blueprint_coverage[].validation</span> reports
            <span className="t-mono"> no_slots</span> for every record in the current capture because it expects <span className="t-mono">sections[].slots</span>, while the
            stored matrices use <span className="t-mono">source_rows[]</span>. This app reads <span className="t-mono">source_rows[]</span>; the
            backend's own coverage field is therefore unusable and is shown only as a diagnostic.
          </li>
          <li>
            <strong>V1 ids are not all resolved.</strong> The docs describe V1 as legacy (chapter_code, topic, subtopic) path matching.
            Every V1 source row in the current capture carries a <span className="t-mono">subtopic_id</span>, but some ids do not resolve
            against the current bank. This app exact-matches ids, records the format on each requirement, and leaves unresolved rows
            unresolved rather than silently treating them as zero coverage.
          </li>
          <li>
            <strong>Identity lives in <span className="t-mono">rules.import</span>, not in the blueprint columns.</strong> Board, class, subject
            code, academic year and source file are in <span className="t-mono">rules.import</span>; the record itself only has
            <span className="t-mono"> subject_id</span>. Class is a number there and a string everywhere else.
          </li>
          <li>
            <strong><span className="t-mono">target_quota</span> is not a requirement.</strong> It is constant 12 across the current blueprint
            capture, contradicting the backend inventory policy (1M:15, 2M:8, 3M:5, 4M:3, 5M:3). Exported verbatim, never used as a required quantity;
            the inventory layer carries its own verified targets.
          </li>
          <li>
            <strong><span className="t-mono">rules.subtopic_targets</span> does not exist</strong> in the current blueprint capture. Rules contain
            <span className="t-mono"> import</span>, <span className="t-mono">rows</span> and (v2 only) <span className="t-mono">internal_choice_groups</span>.
          </li>
          <li>
            <strong>Difficulty is not a blueprint dimension.</strong> No source row has a difficulty field; difficulty only exists in the bank
            and inventory layers. Coverage is not computed against it, and no gap claims a difficulty requirement.
          </li>
          <li>
            <strong>The workflow exposes more views than the old documentation lists.</strong> The documentation mentions
            <span className="t-mono">db_probe</span>, <span className="t-mono">summary</span> and <span className="t-mono">blueprints</span>;
            the current unknown-view response lists the actual view names. This app consumes only its registered read-only views
            and does not call the workflow’s mutating refresh view.
          </li>
          <li>
            <strong>Per-question records are not embedded offline.</strong> The live <span className="t-mono">questions</span> view returns
            question ids and stems for the Question Explorer. A standalone <span className="t-mono">file://</span> build does not embed those
            per-question rows, so it reports that limitation instead of rendering fake question rows.
          </li>
        </ol>
      </Panel>

      <Panel title="Backend changes worth making" help="Documented, not applied — this frontend works against the current contract.">
        <ol className="t-sm" style={{ margin: 0, paddingLeft: 20, display: 'grid', gap: 10 }}>
          <li>
            Teach the blueprint validator to accept <span className="t-mono">source_rows[]</span> (or add a projection from source_rows to slots) so
            <span className="t-mono"> blueprint_coverage.validation.ok</span> stops being false for every stored blueprint.
          </li>
          <li>
            Honour <span className="t-mono">subject_code</span> (and ideally <span className="t-mono">chapter_code</span>) as query filters so
            <span className="t-mono"> subtopics</span> and <span className="t-mono">inventory</span> need not be fetched in full or truncated.
            <span className="t-mono"> inventory</span> currently truncates at 8 000 rows and says so in <span className="t-mono">scope_tiles.note_truncated</span>.
          </li>
          <li>
            Add a view that returns <em>per blueprint requirement</em> the eligible-bank count for (subtopic_id, question_type, marks) so the join
            happens in SQL rather than in the browser. The matching rule is already unambiguous.
          </li>
          <li>
            Expose question-level rows (id, type, marks, status, subtopic_id, answer-present) behind a paginated view if an individual-question
            table is wanted.
          </li>
          <li>
            Move board / class / subject_code / academic_year onto the blueprint record rather than <span className="t-mono">rules.import</span>, and
            normalise <span className="t-mono">class</span> to a string everywhere.
          </li>
          <li>
            Fix or remove <span className="t-mono">health</span>, <span className="t-mono">meta</span>, <span className="t-mono">refresh</span> and
            <span className="t-mono"> all</span> (all return “Workflow execution failed”), and stop advertising <span className="t-mono">db_probe</span>.
          </li>
        </ol>
      </Panel>

      <Panel title="Freshness">
        <dl className="dl">
          <dt>Data generated at</dt><dd>{dateShort(generatedAt)}</dd>
          <dt>Bank last updated</dt><dd>{dateShort(bankLastUpdated)} <span className="muted">(null from <span className="t-mono">freshness</span> — the backend does not report it)</span></dd>
        </dl>
      </Panel>

      <p className="t-2xs muted">
        <a href={router.href('overview')}>Back to overview</a> · endpoint: <span className="t-mono">{getEndpoint()}</span>{' '}
        <a href={getEndpoint()} target="_blank" rel="noreferrer">open raw <ExternalLink size={10} style={{ verticalAlign: 'middle' }} /></a>
      </p>
    </div>
  );
}
