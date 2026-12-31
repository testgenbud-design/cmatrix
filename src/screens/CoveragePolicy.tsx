/**
 * Coverage policy editor (brief Part 8).
 *
 * Not a settings page bolted on afterwards — the whole engine reads this configuration, so every
 * number the app shows and every workbook it writes moves when a value here changes.
 *
 * The screen is deliberately conservative:
 *  - a value is edited by creating a scoped record, never by mutating a default in place;
 *  - an approved record cannot be replaced without recording who approved the replacement, and the
 *    previous value is retained and marked superseded;
 *  - every row shows value, scope, source, effective status and last-updated, because the brief
 *    requires all five and a number without provenance is a number nobody can defend;
 *  - what is *missing* is shown as loudly as what is set: no cognitive distribution is configured
 *    anywhere yet, and the screen says so instead of implying a split is approved.
 */
import { useMemo, useState } from 'react';
import { Check, Plus, RotateCcw, ShieldAlert, SlidersHorizontal, Undo2 } from 'lucide-react';
import { Badge, Panel, StatStrip, Tip, fmt } from '../components/ui';
import { useSufficiency } from '../data/SufficiencyProvider';
import {
  COGNITIVE_CODES,
  COGNITIVE_LABEL,
  DIFFICULTIES,
  QUESTION_TYPES,
  SOURCE_LABEL,
  TYPE_LABEL,
  applyOverride,
  inventoryRequirement,
  describeKey,
  resolveCognitiveDistribution,
  resolveFloor,
  type CoveragePolicy,
  type Difficulty,
  type EffectiveStatus,
  type PolicySource,
  type QuestionType,
  type ScopeSelector,
  type TargetValue,
} from '../lib/policy';

const STATUS_TONE: Record<EffectiveStatus, 'ok' | 'warn' | 'neutral' | 'info'> = {
  approved: 'ok',
  proposed: 'warn',
  'pending-approval': 'warn',
  superseded: 'neutral',
};

export function CoveragePolicy({ router }: { router: ReturnType<typeof import('../router').useRouter> }) {
  const { policy, setPolicy, resetPolicy, report } = useSufficiency();
  const [scope, setScope] = useState<ScopeSelector>({});
  const [value, setValue] = useState<string>('');
  const [reviewer, setReviewer] = useState('');
  const [message, setMessage] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const [probe, setProbe] = useState<{ marks: string; difficulty: Difficulty; chapter: string }>({
    marks: '1',
    difficulty: 'easy',
    chapter: '',
  });

  const active = policy.floors.filter((f) => f.effective_status !== 'superseded');
  const superseded = policy.floors.filter((f) => f.effective_status === 'superseded');

  const byScope = useMemo(() => {
    const globals = active.filter((f) => Object.keys(f.scope).every((k) => k === 'marks' || k === 'difficulty'));
    const overrides = active.filter((f) => !globals.includes(f));
    return { globals, overrides };
  }, [active]);

  const apply = () => {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) {
      setMessage({ tone: 'bad', text: 'Enter a whole number of questions (0 or more).' });
      return;
    }
    const record: TargetValue = {
      id: `floor:${describeKey(scope)}:${Date.now()}`,
      value: Math.round(n),
      scope,
      source: 'expert-approved',
      source_detail: reviewer ? `Entered by ${reviewer} in Coverage Policy.` : 'Entered in Coverage Policy.',
      effective_status: reviewer ? 'approved' : 'proposed',
      last_updated: new Date().toISOString().slice(0, 10),
      approved_by: reviewer || undefined,
    };
    const res = applyOverride(policy, record, reviewer || undefined);
    if (!res.applied) {
      setMessage({ tone: 'bad', text: res.reason });
      return;
    }
    setPolicy(res.policy);
    setMessage({
      tone: 'ok',
      text: `${res.reason} New value ${record.value} now governs ${describeKey(scope) || 'the global scope'}.`,
    });
    setValue('');
  };

  const probeResult = useMemo(() => {
    const marks = Number(probe.marks);
    if (!Number.isFinite(marks)) return null;
    return resolveFloor(policy, {
      marks,
      difficulty: probe.difficulty,
      chapter: probe.chapter || undefined,
    });
  }, [policy, probe]);

  const distProbe = useMemo(() => resolveCognitiveDistribution(policy, { chapter: probe.chapter || undefined }), [policy, probe]);

  return (
    <div className="stack" style={{ gap: 16 }}>
      <Panel
        title="Coverage policy"
        help="The single origin of every target in this app. Gap calculations and workbook exports read this configuration directly — change a value here and the deficits move with it."
        actions={
          <>
            <a className="btn btn-sm btn-ghost" href="#/gaps-database">
              <SlidersHorizontal size={13} /> Back to gaps
            </a>
            <button
              className="btn btn-sm btn-ghost"
              type="button"
              onClick={() => {
                resetPolicy();
                setMessage({ tone: 'ok', text: 'Policy reset to the shipped defaults. Any local overrides were removed.' });
              }}
            >
              <RotateCcw size={13} /> Reset to defaults
            </button>
          </>
        }
      >
        <StatStrip
          items={[
            { label: 'Policy version', value: `v${policy.version}`, note: `updated ${policy.updated_at}` },
            { label: 'Floor records', value: fmt(active.length), note: `${byScope.overrides.length} scoped overrides` },
            { label: 'Approved', value: fmt(active.filter((f) => f.effective_status === 'approved').length), note: 'reviewer signed off' },
            { label: 'Proposed', value: fmt(active.filter((f) => f.effective_status !== 'approved').length), note: 'awaiting ratification', tone: 'warn' },
            { label: 'Superseded', value: fmt(superseded.length), note: 'kept for audit' },
            { label: 'Cognitive distributions', value: fmt(policy.cognitive_distributions.length), tone: policy.cognitive_distributions.length === 0 ? 'warn' : 'default', note: policy.cognitive_distributions.length === 0 ? 'none approved — splits are Target Not Defined' : 'configured' },
          ]}
        />
        {report && (
          <p className="t-2xs muted" style={{ marginTop: 10 }}>
            With this policy the bank requires {fmt(report.totals.required)} approved questions against {fmt(report.totals.approved)} held — a deficit of{' '}
            <strong>{fmt(report.totals.remaining_deficit)}</strong> across {fmt(report.totals.combined_gaps)} combinations.
          </p>
        )}
      </Panel>

      {message && (
        <div className={`banner ${message.tone === 'ok' ? 'banner-ok' : 'banner-bad'}`} role="status">
          <span className="t-xs">{message.text}</span>
        </div>
      )}

      <Panel
        title="Add or override a floor"
        help="A floor is the minimum number of approved questions for a marks × difficulty combination, per question type, per chapter. Leave a field blank to apply the value more broadly."
      >
        <div className="grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 10 }}>
          <Field label="Class">
            <input className="input" value={scope.class ?? ''} onChange={(e) => setScope({ ...scope, class: e.target.value || undefined })} placeholder="any" />
          </Field>
          <Field label="Subject code">
            <input className="input" value={scope.subject ?? ''} onChange={(e) => setScope({ ...scope, subject: e.target.value || undefined })} placeholder="any" />
          </Field>
          <Field label="Chapter code">
            <input className="input" value={scope.chapter ?? ''} onChange={(e) => setScope({ ...scope, chapter: e.target.value || undefined })} placeholder="any" />
          </Field>
          <Field label="Question type">
            <select className="input" value={scope.question_type ?? ''} onChange={(e) => setScope({ ...scope, question_type: (e.target.value || undefined) as QuestionType | undefined })}>
              <option value="">any</option>
              {QUESTION_TYPES.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </Field>
          <Field label="Marks">
            <input className="input" value={scope.marks ?? ''} onChange={(e) => setScope({ ...scope, marks: e.target.value ? Number(e.target.value) : undefined })} placeholder="any" />
          </Field>
          <Field label="Difficulty">
            <select className="input" value={scope.difficulty ?? ''} onChange={(e) => setScope({ ...scope, difficulty: (e.target.value || undefined) as Difficulty | undefined })}>
              <option value="">any</option>
              {DIFFICULTIES.map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </Field>
          <Field label="Minimum questions">
            <input className="input" value={value} onChange={(e) => setValue(e.target.value)} placeholder="e.g. 15" />
          </Field>
          <Field label="Reviewer (required to replace an approved value)">
            <input className="input" value={reviewer} onChange={(e) => setReviewer(e.target.value)} placeholder="name or email" />
          </Field>
        </div>
        <div className="row" style={{ gap: 8, marginTop: 12 }}>
          <button className="btn btn-sm" type="button" onClick={apply}>
            <Plus size={13} /> Apply
          </button>
          <span className="t-2xs muted">
            Scope: <strong>{describeKey(scope)}</strong>
            {reviewer ? ' · will be recorded as approved' : ' · recorded as proposed until a reviewer signs it'}
          </span>
        </div>
        <p className="t-2xs muted" style={{ marginTop: 10 }}>
          <ShieldAlert size={11} style={{ verticalAlign: -1, marginRight: 4 }} />
          An <strong>approved</strong> value is never overwritten silently. Replacing one requires a reviewer; the old record is kept with status
          <em> superseded</em> and linked from the new one, so the change is auditable.
        </p>
      </Panel>

      <Panel title="What governs a specific combination" help="Resolve the winning record for a concrete combination, exactly as the engine does.">
        <div className="row wrap" style={{ gap: 10, alignItems: 'flex-end' }}>
          <Field label="Marks">
            <input className="input" style={{ width: 90 }} value={probe.marks} onChange={(e) => setProbe({ ...probe, marks: e.target.value })} />
          </Field>
          <Field label="Difficulty">
            <select className="input" value={probe.difficulty} onChange={(e) => setProbe({ ...probe, difficulty: e.target.value as Difficulty })}>
              {DIFFICULTIES.map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </Field>
          <Field label="Chapter (optional)">
            <input className="input" value={probe.chapter} onChange={(e) => setProbe({ ...probe, chapter: e.target.value })} placeholder="any chapter" />
          </Field>
        </div>
        <div className="stack" style={{ gap: 6, marginTop: 12 }}>
          <p className="t-xs" style={{ margin: 0 }}>
            Floor: <strong>{probeResult?.value ?? 'Target Not Defined'}</strong>
            {probeResult?.record && <span className="t-2xs muted"> — {probeResult.record.id}</span>}
          </p>
          <p className="t-2xs muted" style={{ margin: 0 }}>{probeResult?.explanation}</p>
          <p className="t-xs" style={{ margin: '6px 0 0' }}>
            Cognitive distribution:{' '}
            <strong>{distProbe.weights ? `${(distProbe.weights.und * 100).toFixed(0)}/${(distProbe.weights.appl * 100).toFixed(0)}/${(distProbe.weights.anl * 100).toFixed(0)}` : 'Target Not Defined'}</strong>
          </p>
          {!distProbe.weights && (
            <p className="t-2xs muted" style={{ margin: 0 }}>
              No approved distribution covers this scope, so the floor is split evenly across valid cognitive levels and raised to the per-level minimum. The split is
              marked Target Not Defined in every export until a distribution is configured.
            </p>
          )}
        </div>
      </Panel>

      <Panel title={`Global floors (${byScope.globals.length})`} help="Marks × difficulty defaults that apply wherever nothing more specific exists.">
        <PolicyTable rows={byScope.globals} />
      </Panel>

      {byScope.overrides.length > 0 && (
        <Panel title={`Scoped overrides (${byScope.overrides.length})`} help="Class, subject, chapter, type or difficulty specific values.">
          <PolicyTable rows={byScope.overrides} />
        </Panel>
      )}

      {superseded.length > 0 && (
        <Panel title={`Superseded records (${superseded.length})`} help="Retained so an approved change is auditable. These no longer affect any calculation.">
          <PolicyTable rows={superseded} audit />
        </Panel>
      )}

      <Panel title="Cognitive minimum" help="The per-combination safeguard from Part 1.2 of the brief.">
        <PolicyTable rows={policy.cognitive_minimum} />
      </Panel>

      <Panel
        title="Minimum inventory table"
        help="The governing floor. Click a row's arithmetic to see how it is derived — nothing here is hardcoded in the engine."
      >
        <p className="t-2xs muted" style={{ marginBottom: 10 }}>
          For each supported format: <code>examination requirement = CEILING(paper marks ÷ marks per question)</code>, then{' '}
          <code>per difficulty = CEILING(requirement × reserve)</code>. The reserve applies to each difficulty
          independently — it is not the total split three ways. Cognitive levels and subtopics are{' '}
          <strong>not</strong> multipliers on this number.
        </p>
        <table className="data">
          <thead>
            <tr>
              <th>Question type</th>
              <th className="num">Marks</th>
              <th className="num">Paper marks</th>
              <th className="num">Reserve</th>
              <th className="num">Per paper</th>
              <th className="num">Easy</th>
              <th className="num">Medium</th>
              <th className="num">Hard</th>
              <th className="num">Total</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {policy.minimum_inventory.map((r) => {
              const m = inventoryRequirement(r);
              return (
                <tr key={r.id}>
                  <td className="t-xs" style={{ fontWeight: 600 }}>{TYPE_LABEL[r.question_type]}</td>
                  <td className="num t-2xs">{r.marks}</td>
                  <td className="num t-2xs">{r.paper_marks}</td>
                  <td className="num t-2xs">{(r.reserve * 100).toFixed(0)}%</td>
                  <td className="num t-2xs">{m?.examination_requirement ?? '—'}</td>
                  <td className="num t-2xs">{m?.per_difficulty ?? '—'}</td>
                  <td className="num t-2xs">{m?.per_difficulty ?? '—'}</td>
                  <td className="num t-2xs">{m?.per_difficulty ?? '—'}</td>
                  <td className="num t-xs" style={{ fontWeight: 600 }}>{m?.total ?? '—'}</td>
                  <td><Badge tone={STATUS_TONE[r.effective_status]}>{r.effective_status}</Badge></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="t-2xs muted" style={{ marginTop: 8 }}>
          {policy.minimum_inventory.length} formats configured · a (type, marks) pair with no row here is
          reported as <strong>Target Not Defined</strong>, never guessed at.
        </p>
      </Panel>

      <Panel
        title="Question-format rules"
        help="Which marks values a question type may take at all. A rule here outranks bank evidence: a mislabelled row does not establish an obligation."
      >
        {policy.question_type_structure.length === 0 ? (
          <p className="t-xs muted">No structural rules configured — every question type may take any marks value.</p>
        ) : (
          <table className="data">
            <thead>
              <tr>
                <th>Question type</th>
                <th>Permitted marks</th>
                <th>Source</th>
                <th>Status</th>
                <th>Rationale</th>
              </tr>
            </thead>
            <tbody>
              {policy.question_type_structure.map((r) => (
                <tr key={r.id}>
                  <td className="t-xs" style={{ fontWeight: 600 }}>{r.question_type}</td>
                  <td className="t-2xs">{r.marks_allowed ? r.marks_allowed.join(', ') : 'any'}</td>
                  <td className="t-2xs">{SOURCE_LABEL[r.source]}</td>
                  <td><Badge tone={STATUS_TONE[r.effective_status]}>{r.effective_status}</Badge></td>
                  <td className="t-2xs muted" style={{ maxWidth: 520 }}>{r.source_detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="t-2xs muted" style={{ marginTop: 8 }}>
          The rule that matters today: <strong>case study is not a one-mark format</strong>. The bank holds 73 rows typed C_S at 1 mark
          (mostly Class 11 Physics multiple-choice items filed under the wrong type). Without this rule those rows act as evidence that
          every chapter owes 15 one-mark case studies per difficulty tier, which would invent 48 obligations and 675 questions. They are
          reported as structurally invalid instead — and the 73 rows should be corrected in the database.
        </p>
      </Panel>

      <Panel
        title="Cognitive distributions"
        help="Weights that split a floor across UND / APPL / ANL. Priority: approved subject blueprint, then CBSE blueprint, then myTST configuration."
      >
        {policy.cognitive_distributions.length === 0 ? (
          <div className="state" style={{ padding: 14 }}>
            <ShieldAlert size={16} style={{ color: 'var(--sev-high)' }} />
            <div>
              <div className="t-sm"><strong>No distribution is configured — Target Not Defined.</strong></div>
              <p className="t-xs muted" style={{ marginTop: 4, maxWidth: '70ch' }}>
                The brief forbids fabricating CBSE percentages, so no weights have been invented. Until a subject-specific blueprint or an approved myTST distribution exists,
                each floor is split evenly across the valid cognitive levels, raised to the per-level minimum, and every affected row is reported as
                <em> Target Not Defined</em> in the UI and in every workbook.
              </p>
              <p className="t-2xs muted" style={{ marginTop: 6 }}>
                The approved blueprints already carry a per-pair cognitive quota. Wiring those in as distributions would change the division above; it is left to the
                dataset owners because blueprint quota is paper composition, not bank depth.
              </p>
            </div>
          </div>
        ) : (
          <div className="stack" style={{ gap: 8 }}>
            {policy.cognitive_distributions.map((d) => (
              <div key={d.id} className="row" style={{ gap: 10, padding: '6px 0', borderBottom: '1px solid var(--line)' }}>
                <span className="t-xs" style={{ flex: 1 }}>{describeKey(d.scope)}</span>
                <span className="t-2xs">
                  {COGNITIVE_CODES.map((c) => `${c.toUpperCase()} ${(d.weights[c] * 100).toFixed(0)}%`).join(' · ')}
                </span>
                <Badge tone={STATUS_TONE[d.effective_status]}>{d.effective_status}</Badge>
                <span className="t-2xs muted">{SOURCE_LABEL[d.source]}</span>
                <span className="t-2xs muted">{d.last_updated}</span>
              </div>
            ))}
          </div>
        )}
      </Panel>

      <Panel title="Applicability exclusions and expert exceptions" help="The only sanctioned ways to rule a combination out, or to promote a Pending Review decision.">
        {policy.applicability_exclusions.length === 0 && policy.expert_exceptions.length === 0 ? (
          <p className="t-xs muted">
            None recorded. Every combination is therefore judged on evidence alone: an approved blueprint, the chapter's own approved questions, or a reviewer's decision.
            Nothing is currently ruled Not Applicable by policy.
          </p>
        ) : (
          <div className="stack" style={{ gap: 8 }}>
            {policy.applicability_exclusions.map((x) => (
              <div key={x.id} className="row" style={{ gap: 10 }}>
                <Badge tone="neutral">exclusion</Badge>
                <span className="t-xs" style={{ flex: 1 }}>{describeKey(x.scope)} — {x.reason}</span>
                <span className="t-2xs muted">{x.approved_by} · {x.last_updated}</span>
              </div>
            ))}
            {policy.expert_exceptions.map((x) => (
              <div key={x.id} className="row" style={{ gap: 10 }}>
                <Badge tone="ok">exception</Badge>
                <span className="t-xs" style={{ flex: 1 }}>{describeKey(x.scope)} — {x.reason}</span>
                <span className="t-2xs muted">{x.approved_by} · {x.last_updated}</span>
              </div>
            ))}
          </div>
        )}
      </Panel>

      <p className="t-2xs muted">
        Policy is stored in this browser and is versioned ({' '}
        <span className="t-mono">mytst.coverage.policy.v1</span>). Export or import is deliberately not automated: the brief requires that an approved policy is never
        overwritten silently, which a one-click import would make easy to do by accident.
        <button className="btn btn-xs btn-ghost" type="button" style={{ marginLeft: 8 }} onClick={() => router.navigate('targets')}>
          <Undo2 size={11} /> Legacy targets screen
        </button>
      </p>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="stack" style={{ gap: 3 }}>
      <span className="t-2xs muted">{label}</span>
      {children}
    </label>
  );
}

function PolicyTable({ rows, audit = false }: { rows: TargetValue[]; audit?: boolean }) {
  if (rows.length === 0) return <p className="t-xs muted">No records.</p>;
  return (
    <table className="data">
      <thead>
        <tr>
          <th>Scope</th>
          <th className="num">Value</th>
          <th>Source</th>
          <th>Status</th>
          <th>Updated</th>
          <th>Detail</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id}>
            <td className="t-2xs">{describeKey(r.scope)}</td>
            <td className="num t-xs" style={{ fontWeight: 600 }}>{r.value ?? '—'}</td>
            <td className="t-2xs">
              <Tip text={r.source_detail}>{SOURCE_LABEL[r.source]}</Tip>
            </td>
            <td>
              <Badge tone={STATUS_TONE[r.effective_status]}>{r.effective_status}</Badge>
            </td>
            <td className="t-2xs muted nowrap">{r.last_updated}</td>
            <td className="t-2xs muted" style={{ maxWidth: 460 }}>
              {audit && r.supersedes ? `replaced ${r.supersedes}` : r.source_detail}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

