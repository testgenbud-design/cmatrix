import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Badge,
  Chevron,
  Drawer,
  EmptyState,
  FilterSelect,
  Panel,
  StatStrip,
  Tip,
  dateShort,
  fmt,
  pct,
} from '../components/ui';
import { isAuthorisedApprover, useRevisions } from '../data/RevisionProvider';
import {
  COVERAGE_STATE_LABEL,
  coverageStateOf,
  formatHash,
  isPlanningKey,
  precheckApproval,
  shortHash,
  type BlueprintRevision,
  type ReadinessRow,
  type ReadinessSummary,
  type SnapshotRow,
} from '../lib/revision';
import { REVISION_FIXTURE_AT } from '../generated/revisionFixture';
import { setRevisionServiceBase } from '../lib/revisionService';
import type { RouterState } from '../router';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ClipboardCheck,
  Database,
  FileLock2,
  History,
  Lock,
  RefreshCw,
  ShieldCheck,
  UserX,
} from 'lucide-react';

/* ------------------------------------------------------------------ */
/* Small building blocks                                               */
/* ------------------------------------------------------------------ */

function ProductBadge({ r }: { r: BlueprintRevision }) {
  // The planning key is shown verbatim. It is never derived from the blueprint id.
  return (
    <span className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
      <Badge tone="neutral">{r.subject_label || 'product not supplied'}</Badge>
      <span className="t-mono t-2xs" title="Revision-level Blueprint planning identity">
        {r.academic_subject_key || '—'}
      </span>
    </span>
  );
}

function CoverageChip({ r, readiness }: { r: BlueprintRevision; readiness: ReadinessSummary | null }) {
  // Never claim "no known gap" from an index that has not loaded: absence of
  // evidence is not evidence of coverage.
  if (!readiness) {
    return <Badge tone="neutral">{r.status} · readiness not loaded</Badge>;
  }
  const state = coverageStateOf(r, readiness);
  const tone: 'neutral' | 'warn' | 'ok' =
    state === 'retired' || state === 'approved' || state === 'reviewable' ? (state === 'retired' ? 'neutral' : 'ok') : 'warn';
  return <Badge tone={tone}>{COVERAGE_STATE_LABEL[state]}</Badge>;
}

function ReviewStatusBadge({ r }: { r: BlueprintRevision }) {
  if (r.retired_at) return <Badge tone="neutral">Retired</Badge>;
  if (r.status === 'APPROVED') return <Badge tone="ok">Approved</Badge>;
  return <Badge tone="warn">Draft</Badge>;
}

function KeyValue({ label, value, mono, help }: { label: string; value: ReactNode; mono?: boolean; help?: string }) {
  return (
    <div className="kv-row">
      <div className="kv-k">
        {help ? <Tip text={help}>{label}</Tip> : label}
      </div>
      <div className={`kv-v ${mono ? 't-mono' : ''}`}>{value}</div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Confirmation dialog                                                 */
/* ------------------------------------------------------------------ */

type ConfirmState = {
  open: boolean;
  hash: string;
  note: string;
  ack: boolean;
  submitting: boolean;
  error: { code: string; message: string } | null;
  result: { approved_at: string; approved_by: string; hash: string } | null;
};

const CLOSED_CONFIRM: ConfirmState = { open: false, hash: '', note: '', ack: false, submitting: false, error: null, result: null };

function ApprovalDialog({
  revision,
  authorised,
  serviceAvailable,
  isUploader,
  state,
  onChange,
  onConfirm,
  onClose,
}: {
  revision: BlueprintRevision;
  authorised: boolean;
  serviceAvailable: boolean;
  isUploader: boolean;
  state: ConfirmState;
  onChange: (patch: Partial<ConfirmState>) => void;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const precheck = precheckApproval(revision, {
    serviceAvailable,
    authorised,
    isUploader,
    expectedRowCount: revision.blueprint_snapshot.source_rows.length,
    expectedHash: state.hash,
  });
  const canSubmit = precheck.ok && state.ack && !state.submitting;

  return (
    <Drawer
      open={state.open}
      onClose={state.result ? onClose : onClose}
      title="Approve this immutable revision"
      subtitle={`${revision.revision_label} · revision ${revision.revision_id}`}
      footer={
        state.result ? (
          <div className="row-between" style={{ width: '100%' }}>
            <span className="t-xs">Recorded by the approval service.</span>
            <button className="btn btn-sm" type="button" onClick={onClose}>
              Close
            </button>
          </div>
        ) : (
          <div className="row-between" style={{ width: '100%', gap: 8 }}>
            <button className="btn btn-sm btn-ghost" type="button" onClick={onClose}>
              Cancel — leave unchanged
            </button>
            <button
              className="btn btn-sm btn-primary"
              type="button"
              disabled={!canSubmit}
              onClick={onConfirm}
              data-testid="confirm-approval"
            >
              {state.submitting ? 'Submitting…' : `Approve revision ${revision.revision_id}`}
            </button>
          </div>
        )
      }
    >
      {state.result ? (
        <div className="stack" style={{ gap: 14 }}>
          <div className="banner banner-ok" role="status">
            <CheckCircle2 size={14} style={{ marginTop: 2 }} />
            <div>
              <strong className="t-xs">Revision {revision.revision_id} is now APPROVED.</strong>
              <p className="t-2xs" style={{ marginTop: 3 }}>
                Revision is eligible for immutable Blueprint resolution. Separate candidate readiness review is still
                required before live paper generation.
              </p>
            </div>
          </div>
          <div className="kv">
            <KeyValue label="Revision ID" value={String(revision.revision_id)} mono />
            <KeyValue label="Revision label" value={revision.revision_label} mono />
            <KeyValue label="Approved at" value={dateShort(state.result.approved_at)} />
            <KeyValue label="Approved by" value={state.result.approved_by} mono />
            <KeyValue label="Content hash" value={<span className="t-mono t-2xs">{state.result.hash}</span>} />
          </div>
        </div>
      ) : (
        <div className="stack" style={{ gap: 14 }}>
          <div className="banner banner-warn" role="alert">
            <ShieldCheck size={14} style={{ flex: 'none', marginTop: 2 }} />
            <div>
              <strong className="t-xs">You are approving one frozen revision, not the Blueprint and not “the latest”.</strong>
              <p className="t-2xs" style={{ marginTop: 3 }}>
                This authorises the immutable snapshot below as a planning authority. It does not generate papers, select
                questions, or change the question bank.
              </p>
            </div>
          </div>

          <div className="kv">
            <KeyValue label="Revision ID" value={String(revision.revision_id)} mono />
            <KeyValue label="Revision label" value={revision.revision_label} mono />
            <KeyValue label="Blueprint ID" value={revision.blueprint_id} mono />
            <KeyValue label="Planning key" value={revision.academic_subject_key} mono help="Revision-level planning identity. Never derived from the Blueprint ID suffix." />
            <KeyValue label="Shared Bank" value={revision.bank_subject_code} mono />
            <KeyValue
              label="Board / class / session"
              value={`${revision.board || '—'} / ${revision.class_level || 'not supplied'} / ${revision.academic_session || '—'}`}
            />
            <KeyValue label="Content hash" value={<span className="t-mono t-2xs">{revision.content_hash}</span>} />
            <KeyValue label="Snapshot rows" value={`${revision.blueprint_snapshot.source_rows.length} source rows`} />
          </div>

          <label className="check-row">
            <input
              type="checkbox"
              checked={state.ack}
              onChange={(e) => onChange({ ack: e.target.checked })}
              data-testid="ack-immutable"
            />
            <span className="t-xs">
              I have reviewed revision <strong>{revision.revision_id} / {revision.revision_label}</strong> and confirm I am
              approving <strong>this frozen revision</strong> ({shortHash(revision.content_hash)}).
            </span>
          </label>

          <div className="field">
            <label htmlFor="approval-note">Review note (optional, recorded by the service)</label>
            <textarea
              id="approval-note"
              className="input"
              rows={2}
              value={state.note}
              onChange={(e) => onChange({ note: e.target.value })}
              placeholder="What did you check before approving?"
            />
          </div>

          <div>
            <div className="t-2xs muted" style={{ marginBottom: 5 }}>
              The governed service re-checks all of this atomically before it changes any state:
            </div>
            <ul className="checklist">
              {(() => {
                // Every tick is derived from the same precheck that gates the
                // button, so a failed condition can never render as satisfied.
                const codes = new Set(precheck.blockers.map((b) => b.code));
                const items: Array<[string, boolean]> = [
                  ['authenticated user is an authorised independent approver', !codes.has('not_authorised') && !codes.has('self_approval')],
                  ['target is this revision ID, not a parent Blueprint', true],
                  ['current state is DRAFT and not retired', !codes.has('not_draft') && !codes.has('retired')],
                  ['submitted hash equals the stored immutable hash', !codes.has('hash_mismatch')],
                  [
                    `frozen snapshot retains ${revision.snapshot_source_row_count} source rows`,
                    !codes.has('row_count_mismatch') && !codes.has('snapshot_missing'),
                  ],
                  ['no duplicate complete-parent Internal_Choice_ID', !codes.has('duplicate_choice_id')],
                  ['transition is exactly DRAFT → APPROVED', true],
                ];
                return items.map(([label, ok], i) => (
                  <li key={i} className={ok ? 'ok' : 'no'}>
                    {ok ? <CheckCircle2 size={12} /> : <Ban size={12} />}
                    <span>{label}</span>
                  </li>
                ));
              })()}
            </ul>
          </div>

          {!serviceAvailable && (
            <div className="banner banner-bad" role="alert">
              <Database size={14} style={{ flex: 'none', marginTop: 2 }} />
              <div>
                <strong className="t-xs">Approval service unavailable — no direct database update is permitted.</strong>
                <p className="t-2xs" style={{ marginTop: 3 }}>
                  Point the UI at your governed approval endpoint in Settings, or keep this screen as a read-only review.
                </p>
              </div>
            </div>
          )}

          {precheck.blockers.length > 0 && serviceAvailable && (
            <ul className="blocker-list">
              {precheck.blockers.map((b) => (
                <li key={b.code}>
                  <AlertTriangle size={12} /> {b.message}
                </li>
              ))}
            </ul>
          )}

          {state.error && (
            <div className="banner banner-bad" role="alert">
              <Ban size={14} style={{ flex: 'none', marginTop: 2 }} />
              <div>
                <strong className="t-xs">Not approved — {state.error.code}</strong>
                <p className="t-2xs" style={{ marginTop: 3 }}>
                  {state.error.message} The revision was not changed. Refresh and review the current state.
                </p>
              </div>
            </div>
          )}
        </div>
      )}
    </Drawer>
  );
}

/* ------------------------------------------------------------------ */
/* Detail panel                                                        */
/* ------------------------------------------------------------------ */

function DetailPanel({ revision, router }: { revision: BlueprintRevision; router: RouterState }) {
  const rev = useRevisions();
  const [showAllRows, setShowAllRows] = useState(false);
  const dup = rev.duplicateChoice(revision);
  const snapshotRows = revision.blueprint_snapshot.source_rows ?? [];
  const readiness = rev.readiness;
  const rowsToShow = showAllRows ? snapshotRows : snapshotRows.slice(0, 12);
  const readinessByRow = useMemo(() => {
    const m = new Map<number, ReadinessRow>();
    for (const r of rev.readinessRows) m.set(r.source_row, r);
    return m;
  }, [rev.readinessRows]);
  const gaps = readiness?.gaps ?? [];

  return (
    <div className="stack" style={{ gap: 'var(--sp-4)' }}>
      <Panel
        title="Immutable revision"
        help="Read from the revision record. The mutable parent Blueprint is never read in its place."
        actions={<ReviewStatusBadge r={revision} />}
      >
        <div className="kv">
          <KeyValue label="Revision ID" value={String(revision.revision_id)} mono help="Immutable revision identity — the only valid approval target." />
          <KeyValue label="Revision label" value={revision.revision_label} mono />
          <KeyValue label="Blueprint ID" value={revision.blueprint_id} mono help="Mutable parent. Shown for context only." />
          <KeyValue label="Product" value={<ProductBadge r={revision} />} />
          <KeyValue label="Planning key" value={revision.academic_subject_key} mono help="One per product. 10-mat-s and 10-mat-b are distinct products sharing one bank." />
          <KeyValue label="Shared Bank" value={revision.bank_subject_code} mono help="The single persisted subject code both products serve from." />
          <KeyValue label="Format lookup" value={revision.format_lookup_key ?? '—'} mono help="Existing read-only Format Catalogue context. Not a product identity." />
          <KeyValue label="Board / class / session" value={`${revision.board} / ${revision.class_level} / ${revision.academic_session}`} />
          <KeyValue
            label="Content hash"
            value={<span className="t-mono t-2xs">{revision.content_hash}</span>}
            help="Frozen blueprint_content_hash of this revision."
          />
          <KeyValue label="Hash canonicalisation" value={revision.hash_canonicalisation ?? 'not published by the import pipeline'} />
          <KeyValue label="Snapshot" value={`${revision.snapshot_json_type} · ${snapshotRows.length} source rows`} />
          <KeyValue label="Retired" value={revision.retired_at ? dateShort(revision.retired_at) : 'no'} />
          <KeyValue label="Approval status" value={revision.status} mono />
          <KeyValue label="Approved at" value={revision.approved_at ? dateShort(revision.approved_at) : '—'} />
          <KeyValue label="Approved by" value={revision.approved_by ?? '—'} mono />
          <KeyValue label="Uploaded by" value={revision.created_by ?? '—'} mono />
          <KeyValue label="Backend review" value={revision.immutable_snapshot_review ?? '—'} mono />
          <KeyValue label="Review status" value={revision.approval_review_status ?? '—'} mono />
        </div>
        <div className="row wrap" style={{ gap: 8, marginTop: 12 }}>
          <Badge tone={snapshotRows.length === revision.snapshot_source_row_count ? 'ok' : 'bad'}>
            {snapshotRows.length === revision.snapshot_source_row_count
              ? `snapshot row count matches (${snapshotRows.length})`
              : `row count mismatch: ${snapshotRows.length} vs ${revision.snapshot_source_row_count}`}
          </Badge>
          <Badge tone={dup.ok ? 'ok' : 'bad'}>
            {dup.ok ? `no duplicate choice ids (${dup.distinct.length} groups)` : `${dup.duplicates.length} duplicate choice id(s)`}
          </Badge>
          {!isPlanningKey(revision.academic_subject_key) && <Badge tone="bad">planning key missing or malformed</Badge>}
        </div>
      </Panel>

      <Panel
        title="Authored demand rows"
        help="Every row of the frozen snapshot in source order. This is the authored structure, not the bank."
        actions={
          snapshotRows.length > 12 ? (
            <button className="btn btn-sm btn-ghost" type="button" onClick={() => setShowAllRows((v) => !v)}>
              {showAllRows ? 'Show first 12' : `Show all ${snapshotRows.length}`}
            </button>
          ) : null
        }
      >
        <div className="table-wrap">
          <table className="data dense">
            <thead>
              <tr>
                <th className="num">Src</th>
                <th>Subtopic_ID</th>
                <th>Internal_Choice_ID</th>
                <th>Type</th>
                <th className="num">Marks</th>
                <th>Cognitive</th>
                <th>Structure rule</th>
              </tr>
            </thead>
            <tbody>
              {rowsToShow.map((row: SnapshotRow) => (
                <tr key={`${row.source_row}-${row.subtopic_id}`}>
                  <td className="num t-xs">{row.source_row}</td>
                  <td className="t-mono t-xs">{row.subtopic_id}</td>
                  <td className="t-mono t-xs">{row.internal_choice_id ?? <span className="muted">—</span>}</td>
                  <td className="t-xs">{row.question_type}</td>
                  <td className="num t-xs">{row.target_marks}</td>
                  <td className="t-xs">{row.cognitive_typology}</td>
                  <td className="t-2xs muted" title={String(row.structural_rule_and_subpart_breakdown ?? '')}>
                    {String(row.structural_rule_and_subpart_breakdown ?? '—').slice(0, 90)}
                    {String(row.structural_rule_and_subpart_breakdown ?? '').length > 90 ? '…' : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="t-2xs muted" style={{ marginTop: 8 }}>
          Repeated Subtopic_ID rows are independent authored demands and are kept. A complete Internal_Choice_ID is one
          parent demand and is never split into inferred alternatives.
        </p>
      </Panel>

      <Panel
        title="Candidate readiness"
        help="Downstream evidence from the shared question bank. Never an approval input: a valid upload may still have no candidates."
        actions={
          readiness ? (
            <Badge tone={gaps.length === 0 ? 'ok' : 'warn'}>
              {readiness.available}/{readiness.total} rows served
            </Badge>
          ) : null
        }
      >
        {!readiness ? (
          <EmptyState
            title="Bank index not loaded"
            body="Candidate readiness needs the question-bank index. It does not affect the approval decision."
            icon={<Database size={16} />}
          />
        ) : (
          <div className="stack" style={{ gap: 12 }}>
            <div className="t-2xs muted">{rev.readinessVerdict?.note}</div>
            {gaps.length > 0 && (
              <div className="banner banner-warn" role="status">
                <AlertTriangle size={14} style={{ flex: 'none', marginTop: 2 }} />
                <div>
                  <strong className="t-xs">
                    {gaps.length} downstream strict-identity {gaps.length === 1 ? 'gap' : 'gaps'} — candidate readiness, not
                    upload validity.
                  </strong>
                  <p className="t-2xs" style={{ marginTop: 3 }}>
                    The revision uploaded and validated correctly. These rows have no question in the bank under the
                    permitted scalar rule, so live paper generation would need candidates authored. Approval does not
                    resolve or hide them.
                  </p>
                </div>
              </div>
            )}
            <div className="table-wrap">
              <table className="data dense">
                <thead>
                  <tr>
                    <th className="num">Src</th>
                    <th>Subtopic_ID</th>
                    <th>Type / marks</th>
                    <th>Candidate</th>
                    <th>Evidence</th>
                  </tr>
                </thead>
                <tbody>
                  {rev.readinessRows
                    .filter((r) => r.state !== 'available')
                    .sort((a, b) => a.source_row - b.source_row)
                    .map((r) => (
                      <tr key={r.source_row}>
                        <td className="num t-xs">{r.source_row}</td>
                        <td className="t-mono t-xs">{r.subtopic_id}</td>
                        <td className="t-xs">
                          {r.question_type} · {r.target_marks}M
                        </td>
                        <td>
                          <Badge tone={r.state === 'missing' ? 'warn' : 'neutral'}>
                            {r.state === 'missing' ? 'no candidate' : r.state === 'not_evaluable' ? 'not evaluable' : 'not evaluated'}
                          </Badge>
                        </td>
                        <td className="t-2xs muted">
                          {r.state === 'missing'
                            ? 'no bank row under the scalar rule'
                            : r.state === 'not_evaluable'
                              ? 'subtopic exists but every question is ineligible'
                              : 'chapter absent from the bank index'}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            {rev.readinessRows.every((r) => r.state === 'available') && (
              <div className="row" style={{ gap: 8 }}>
                <CheckCircle2 size={14} style={{ color: 'var(--ok)' }} />
                <span className="t-xs">
                  Every authored demand row has a candidate in the shared bank. Full quality, structure, uniqueness and
                  capacity gates still apply before paper generation.
                </span>
              </div>
            )}
            <div className="row-between t-2xs muted">
              <span>
                Availability {readiness.availability_pct == null ? '—' : pct(readiness.availability_pct)} over{' '}
                {readiness.available + readiness.missing} evaluated rows
                {readiness.not_evaluable > 0 ? ` · ${readiness.not_evaluable} not evaluable` : ''}
                {readiness.not_evaluated > 0 ? ` · ${readiness.not_evaluated} not evaluated` : ''}
              </span>
              <a className="linkish" href={router.href('bank', { subject: revision.bank_subject_code ? undefined : undefined })}>
                Inspect the bank
              </a>
            </div>
          </div>
        )}
      </Panel>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Screen                                                              */
/* ------------------------------------------------------------------ */

export function Revisions({ router }: { router: RouterState }) {
  const rev = useRevisions();
  const authorised = isAuthorisedApprover(rev.session);
  const [confirm, setConfirm] = useState<ConfirmState>(CLOSED_CONFIRM);
  const [serviceDraft, setServiceDraft] = useState(rev.serviceBase);

  useEffect(() => {
    setServiceDraft(rev.serviceBase);
  }, [rev.serviceBase]);

  // Deep link: ?rev=16 selects a revision, so a reviewer can send a colleague
  // the exact revision they are looking at.
  const selectedParam = router.params.get('rev');
  useEffect(() => {
    if (!selectedParam) return;
    const id = Number(selectedParam);
    if (Number.isFinite(id) && rev.revisions.some((r) => r.revision_id === id)) rev.select(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedParam, rev.revisions.length]);

  const selectRevision = (r: BlueprintRevision) => {
    rev.select(r.revision_id);
    router.setParam('rev', r.revision_id);
  };

  const openConfirm = (r: BlueprintRevision) => {
    setConfirm({ ...CLOSED_CONFIRM, open: true, hash: r.content_hash });
  };

  const submit = async () => {
    setConfirm((c) => ({ ...c, submitting: true, error: null }));
    try {
      const res = await rev.approve({ expected_content_hash: confirm.hash, note: confirm.note || undefined });
      setConfirm((c) => ({
        ...c,
        submitting: false,
        result: { approved_at: res.approved_at, approved_by: res.approved_by, hash: res.revision.content_hash || confirm.hash },
      }));
    } catch (err) {
      const e = err as { code?: string; message?: string };
      setConfirm((c) => ({ ...c, submitting: false, error: { code: e.code ?? 'UNKNOWN', message: e.message ?? String(err) } }));
    }
  };

  const reviewable = rev.revisions.filter((r) => r.status === 'DRAFT' && !r.retired_at).length;
  const approved = rev.revisions.filter((r) => r.status === 'APPROVED').length;
  const retired = rev.revisions.filter((r) => r.retired_at).length;
  const isUploader = !!rev.selected?.created_by && rev.selected.created_by === rev.session?.user_id;

  const boards = useMemo(() => uniq(rev.revisions.map((r) => r.board)), [rev.revisions]);
  const classes = useMemo(() => uniq(rev.revisions.map((r) => String(r.class_level))), [rev.revisions]);
  const sessions = useMemo(() => uniq(rev.revisions.map((r) => r.academic_session)), [rev.revisions]);
  const keys = useMemo(() => uniq(rev.revisions.map((r) => r.academic_subject_key)), [rev.revisions]);

  return (
    <div className="stack" style={{ gap: 'var(--sp-5)' }}>
      <div className="page-head">
        <div>
          <h1 className="t-title">Blueprint revision approvals</h1>
          <p className="t-sm muted" style={{ maxWidth: '78ch' }}>
            Review one immutable imported revision and approve it as a planning authority. Approval is not upload
            validation, not candidate coverage and not paper generation — the three are shown separately below.
          </p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn btn-sm" type="button" onClick={() => void rev.reload()} disabled={rev.busy}>
            <RefreshCw size={13} /> {rev.busy ? 'Loading…' : 'Reload'}
          </button>
        </div>
      </div>

      {/* transport / authorisation state --------------------------------- */}
      {rev.source === 'fixture' && (
        <div className="banner banner-warn" role="alert">
          <Database size={14} style={{ flex: 'none', marginTop: 2 }} />
          <div>
            <strong className="t-xs">
              REVIEW FIXTURE · Approval service unavailable — no direct database update is permitted.
            </strong>
            <p className="t-2xs" style={{ marginTop: 3 }}>
              {rev.serviceReason} The two records below are the verified read-only review fixture for this task (captured{' '}
              {dateShort(REVISION_FIXTURE_AT)}), not live approval data. Everything on this screen is read-only
              until a governed approval service answers at{' '}
              <span className="t-mono">{rev.serviceBase}</span>.
            </p>
            <div className="row wrap" style={{ gap: 6, marginTop: 8 }}>
              <input
                className="input input-sm"
                style={{ minWidth: 300 }}
                value={serviceDraft}
                onChange={(e) => setServiceDraft(e.target.value)}
                aria-label="Approval service base URL"
              />
              <button className="btn btn-sm" type="button" onClick={() => void rev.setServiceBase(serviceDraft)}>
                Connect
              </button>
              <button
                className="btn btn-sm btn-ghost"
                type="button"
                onClick={() => {
                  setRevisionServiceBase(null);
                  void rev.setServiceBase(null);
                }}
              >
                Reset to /api/blueprint-revisions
              </button>
            </div>
          </div>
        </div>
      )}

      {rev.source === 'service' && !authorised && (
        <div className="banner banner-warn" role="status">
          <UserX size={14} style={{ flex: 'none', marginTop: 2 }} />
          <div>
            <strong className="t-xs">Read-only for your account.</strong>
            <p className="t-2xs" style={{ marginTop: 3 }}>
              You can inspect revisions and histories, but approval requires an authorised independent approver. Signed in
              as <span className="t-mono">{rev.session?.user_id}</span> ({rev.session?.roles.join(', ') || 'no roles'}).
            </p>
          </div>
        </div>
      )}

      <StatStrip
        items={[
          { label: 'Revisions in scope', value: fmt(rev.revisions.length) },
          { label: 'Reviewable drafts', value: fmt(reviewable), note: 'not retired, not yet approved' },
          { label: 'Approved', value: fmt(approved) },
          { label: 'Retired', value: fmt(retired) },
          {
            label: 'Approval service',
            value: rev.source === 'service' ? 'connected' : 'unavailable',
            tone: rev.source === 'service' ? 'ok' : 'warn',
            note: rev.source === 'service' ? rev.serviceBase : 'read-only review',
          },
        ]}
      />

      {/* filters -------------------------------------------------------- */}
      <Panel title="Filter revisions" help="Default view prioritises reviewable DRAFT revisions; approved and retired history stays inspectable.">
        <div className="filters">
          <FilterSelect label="Board" value={rev.filters.board} options={boards} onChange={(v) => rev.setFilters({ board: v })} />
          <FilterSelect label="Class" value={rev.filters.classLevel} options={classes} onChange={(v) => rev.setFilters({ classLevel: v })} />
          <FilterSelect label="Session" value={rev.filters.session} options={sessions} onChange={(v) => rev.setFilters({ session: v })} />
          <FilterSelect
            label="academic_subject_key"
            value={rev.filters.subjectKey}
            options={keys}
            onChange={(v) => rev.setFilters({ subjectKey: v })}
          />
          <FilterSelect
            label="Revision status"
            value={rev.filters.status === 'reviewable' ? '' : rev.filters.status}
            anyLabel="Reviewable (default)"
            options={[
              { value: 'DRAFT', label: 'DRAFT' },
              { value: 'APPROVED', label: 'APPROVED' },
              { value: 'all', label: 'All statuses' },
            ]}
            onChange={(v) => rev.setFilters({ status: (v || 'reviewable') as typeof rev.filters.status })}
          />
          <FilterSelect
            label="Retirement"
            value={rev.filters.retirement === 'not_retired' ? '' : rev.filters.retirement}
            anyLabel="Not retired"
            options={[
              { value: 'retired', label: 'Retired only' },
              { value: 'all', label: 'All records' },
            ]}
            onChange={(v) => rev.setFilters({ retirement: (v || 'not_retired') as typeof rev.filters.retirement })}
          />
          <div className="field" style={{ minWidth: 220 }}>
            <label htmlFor="rev-q">Search</label>
            <input
              id="rev-q"
              className="input input-sm"
              value={rev.filters.query}
              placeholder="revision id, label, blueprint, hash"
              onChange={(e) => rev.setFilters({ query: e.target.value })}
            />
          </div>
          <button className="btn btn-sm btn-ghost" type="button" onClick={rev.resetFilters}>
            Reset
          </button>
        </div>
      </Panel>

      <div className="rev-layout">
        {/* revision list ------------------------------------------------ */}
        <Panel title={`Revisions (${rev.filtered.length})`} bodyClass="flush">
          {rev.filtered.length === 0 ? (
            <EmptyState
              title="No revisions match these filters"
              body="Reset the status filter to include approved or retired history."
              icon={<History size={16} />}
            />
          ) : (
            <ul className="rev-list">
              {rev.filtered.map((r) => {
                const readiness = rev.readinessFor(r);
                const active = rev.selected?.revision_id === r.revision_id;
                return (
                  <li key={r.revision_id}>
                    <button
                      type="button"
                      className={`rev-card ${active ? 'is-active' : ''}`}
                      onClick={() => selectRevision(r)}
                      data-testid={`revision-${r.revision_id}`}
                    >
                      <div className="row-between">
                        <span className="row" style={{ gap: 6 }}>
                          <span className="rev-id">#{r.revision_id}</span>
                          <span className="t-mono t-xs">{r.revision_label}</span>
                        </span>
                        <ReviewStatusBadge r={r} />
                      </div>
                      <ProductBadge r={r} />
                      <div className="t-mono t-2xs muted">{r.blueprint_id}</div>
                      <div className="rev-meta">
                        <span>
                          {r.board} · {r.class_level ? `class ${r.class_level}` : 'class not supplied'} · {r.academic_session}
                        </span>
                        <span className="t-mono">bank {r.bank_subject_code}</span>
                        <span>{r.snapshot_source_row_count} rows</span>
                        <CoverageChip r={r} readiness={readiness} />
                      </div>
                      <div className="row-between t-2xs muted">
                        <span className="t-mono" title={r.content_hash}>
                          {formatHash(r.content_hash)}
                        </span>
                        <span>
                          {r.approved_at ? `approved ${dateShort(r.approved_at)}` : r.retired_at ? `retired ${dateShort(r.retired_at)}` : 'awaiting review'}
                        </span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>

        {/* detail ------------------------------------------------------- */}
        <div className="stack" style={{ gap: 'var(--sp-4)' }}>
          {!rev.selected ? (
            <Panel title="Pre-approval review">
              <EmptyState
                title="Select a revision"
                body="Choosing a row on the left loads its immutable snapshot for review. Selecting never approves anything."
                icon={<FileLock2 size={16} />}
              />
            </Panel>
          ) : (
            <>
              <div className="approve-bar">
                <div style={{ minWidth: 0 }}>
                  <div className="t-xs">
                    <strong>Revision {rev.selected.revision_id}</strong> · {rev.selected.revision_label} ·{' '}
                    <span className="t-mono">{rev.selected.academic_subject_key}</span>
                  </div>
                  <div className="t-2xs muted">
                    {rev.selected.status === 'APPROVED'
                      ? `Approved ${dateShort(rev.selected.approved_at)} by ${rev.selected.approved_by ?? 'unknown'}.`
                      : rev.selected.retired_at
                        ? 'Retired — history is read-only.'
                        : 'DRAFT — awaiting an independent approver.'}
                  </div>
                </div>
                <div className="grow" />
                {authorised ? (
                  <button
                    className="btn btn-sm btn-primary"
                    type="button"
                    disabled={
                      !isAuthorisedApprover(rev.session) ||
                      rev.source !== 'service' ||
                      rev.selected.status !== 'DRAFT' ||
                      !!rev.selected.retired_at ||
                      isUploader
                    }
                    onClick={() => openConfirm(rev.selected!)}
                    data-testid="approve-button"
                    title={
                      rev.source !== 'service'
                        ? 'Approval service unavailable — no direct database update is permitted.'
                        : isUploader
                          ? 'Separation of duties: you uploaded this revision.'
                          : undefined
                    }
                  >
                    <ShieldCheck size={13} /> Approve immutable revision
                  </button>
                ) : (
                  <span className="row t-2xs muted" style={{ gap: 6 }}>
                    <Lock size={12} /> Approve unavailable for your account
                  </span>
                )}
              </div>

              {rev.selected.retired_at && (
                <div className="banner banner-warn">
                  <Ban size={14} style={{ flex: 'none', marginTop: 2 }} />
                  <div className="t-xs">
                    This revision is retired. It stays fully readable for audit, but nothing on it can be approved.
                  </div>
                </div>
              )}
              {rev.selected.status === 'APPROVED' && (
                <div className="banner banner-ok" role="status">
                  <CheckCircle2 size={14} style={{ flex: 'none', marginTop: 2 }} />
                  <div>
                    <strong className="t-xs">Already approved — no re-approval.</strong>
                    <p className="t-2xs" style={{ marginTop: 3 }}>
                      Recorded {dateShort(rev.selected.approved_at)} by{' '}
                      <span className="t-mono">{rev.selected.approved_by ?? 'unknown'}</span>. A second approval would need a
                      new revision, not another click here.
                    </p>
                  </div>
                </div>
              )}

              <DetailPanel revision={rev.selected} router={router} />
            </>
          )}
        </div>
      </div>

      {/* audit trail ---------------------------------------------------- */}
      <Panel title="Approval activity in this session" help="Client-side record of what this screen attempted. The authoritative audit lives in the governed service.">
        {rev.log.length === 0 ? (
          <div className="t-xs muted">Nothing attempted in this session. Opening the review panel changes nothing.</div>
        ) : (
          <div className="table-wrap">
            <table className="data dense">
              <thead>
                <tr>
                  <th>When</th>
                  <th className="num">Revision</th>
                  <th>Label</th>
                  <th>Planning key</th>
                  <th>Outcome</th>
                  <th>Detail</th>
                </tr>
              </thead>
              <tbody>
                {rev.log.map((e, i) => (
                  <tr key={i}>
                    <td className="t-xs">{dateShort(e.at)}</td>
                    <td className="num t-xs">{e.revision_id}</td>
                    <td className="t-mono t-xs">{e.revision_label}</td>
                    <td className="t-mono t-xs">{e.academic_subject_key}</td>
                    <td>
                      <Badge tone={e.outcome === 'approved' ? 'ok' : e.outcome === 'blocked_locally' ? 'warn' : 'bad'}>
                        {e.outcome}
                      </Badge>
                    </td>
                    <td className="t-2xs muted">
                      {e.code ? `${e.code} — ` : ''}
                      {e.message}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* guardrails ----------------------------------------------------- */}
      <Panel title="What this action does not do" help="Scope guardrail, read from the product contract.">
        <div className="guard-grid">
          {[
            ['Does not touch the question bank', 'No question rows, eligibility flags or taxonomy are written.'],
            ['Does not change the parent Blueprint', 'Only the immutable revision moves DRAFT → APPROVED.'],
            ['Does not infer product identity', 'Planning keys come from the record, never from 041 / 241.'],
            ['Does not create mappings', 'No crosswalk table, virtual subject or duplicate bank partition.'],
            ['Does not select questions', 'Candidate readiness stays a separate, downstream review.'],
            ['Does not render papers', 'No generation, delivery or usage accounting is triggered.'],
          ].map(([title, body]) => (
            <div key={title} className="guard">
              <div className="row" style={{ gap: 6 }}>
                <ClipboardCheck size={13} />
                <strong className="t-xs">{title}</strong>
              </div>
              <p className="t-2xs muted" style={{ marginTop: 2 }}>
                {body}
              </p>
            </div>
          ))}
        </div>
      </Panel>

      {rev.selected && confirm.open && (
        <ApprovalDialog
          revision={rev.selected}
          authorised={authorised}
          serviceAvailable={rev.source === 'service'}
          isUploader={isUploader}
          state={confirm}
          onChange={(patch) => setConfirm((c) => ({ ...c, ...patch }))}
          onConfirm={() => void submit()}
          onClose={() => setConfirm(CLOSED_CONFIRM)}
        />
      )}
    </div>
  );
}

function uniq(values: string[]): Array<{ value: string; label: string }> {
  return [...new Set(values.filter(Boolean))].sort().map((v) => ({ value: v, label: v }));
}
