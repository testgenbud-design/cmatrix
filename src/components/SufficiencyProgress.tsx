import { useEffect, useMemo, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { useSufficiency } from '../data/SufficiencyProvider';
import { subjectLabel } from '../lib/normalize';
import {
  clearProgressRecord,
  progressDelta,
  readProgressRecord,
  sameProgressTotals,
  writeProgressRecord,
  type ProgressDelta,
  type ProgressMeasurement,
  type ProgressRecord,
  type ProgressStorage,
  type ProgressTotals,
} from '../lib/progress';
import { Badge, Panel, dateShort, fmt } from './ui';
import biologyAudit from '../data/biologyUploadAudit.json';

const LIVE_ORIGIN = 'live workflow (refreshed)';

function browserStorage(): ProgressStorage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function Metric({
  label,
  value,
  previous,
  delta,
  goodWhen,
}: {
  label: string;
  value: number;
  previous?: number | null;
  delta?: number | null;
  goodWhen: 'up' | 'down' | 'neutral';
}) {
  const tone: 'neutral' | 'ok' | 'warn' | 'info' =
    delta == null || delta === 0
      ? 'neutral'
      : goodWhen === 'neutral'
        ? 'info'
        : (goodWhen === 'down' ? delta < 0 : delta > 0)
          ? 'ok'
          : 'warn';
  return (
    <div style={{ flex: '1 1 150px', minWidth: 140 }}>
      <div className="t-2xs muted">{label}</div>
      <div className="row" style={{ gap: 8, alignItems: 'baseline', marginTop: 2 }}>
        <strong className="t-num" style={{ fontSize: 22 }}>{fmt(value)}</strong>
        {previous != null && <span className="t-2xs muted">was {fmt(previous)}</span>}
      </div>
      {delta != null && (
        <Badge tone={tone}>
          {delta === 0 ? 'No change' : `${delta < 0 ? '↓' : '↑'} ${fmt(Math.abs(delta))}`}
        </Badge>
      )}
    </div>
  );
}

function BiologyUploadAudit({ subject }: { subject?: string | null }) {
  if (subject !== biologyAudit.subject_code) return null;
  return (
    <div
      style={{
        marginTop: 14,
        padding: 12,
        border: '1px solid var(--line)',
        borderRadius: 8,
        background: 'var(--bg-2)',
      }}
    >
      <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
        <strong className="t-xs">Existing Class 11 Biology GAP upload audit</strong>
        <Badge tone="info">counterfactual</Badge>
      </div>
      <div className="row wrap" style={{ gap: 10, marginTop: 8 }}>
        <span className="t-xs">{fmt(biologyAudit.gap_labelled_questions)} uploads already counted</span>
        <span className="t-xs">
          Approved inventory {fmt(biologyAudit.approved_without)} → <strong>{fmt(biologyAudit.approved_with)}</strong>{' '}
          <Badge tone="ok">↑ {fmt(biologyAudit.gap_labelled_questions)}</Badge>
        </span>
        <span className="t-xs">
          Approved deficit {fmt(biologyAudit.deficit_without)} → <strong>{fmt(biologyAudit.deficit_with)}</strong>{' '}
          <Badge tone="ok">↓ {fmt(biologyAudit.deficit_reduction)}</Badge>
        </span>
        <span className="t-xs">
          Combined gaps {fmt(biologyAudit.gap_cells_without)} → <strong>{fmt(biologyAudit.gap_cells_with)}</strong>{' '}
          <Badge tone="neutral">{fmt(biologyAudit.gap_cells_closed)} closed</Badge>
        </span>
      </div>
      <p className="t-2xs muted" style={{ marginTop: 8, marginBottom: 0 }}>
        {biologyAudit.note} Required also changes in this comparison ({fmt(biologyAudit.required_without)} → {fmt(biologyAudit.required_with)}).
        Source: {biologyAudit.source_report}.
      </p>
    </div>
  );
}

/**
 * A visible, honest progress panel. It measures successive live aggregate builds, not uploads
 * directly. The first build establishes a baseline; later builds show the actual before/after
 * numbers. The Biology audit is separate and explicitly counterfactual.
 */
export function SufficiencyProgress({ subject, klass }: { subject?: string | null; klass?: string | null }) {
  const { report, aggregate, origin, policy } = useSufficiency();
  const scopeKey = subject ? `subject:${klass ?? ''}:${subject}` : 'bank:all';
  const storage = browserStorage();
  const [view, setView] = useState<{ scopeKey: string; record: ProgressRecord } | null>(null);

  const totals = useMemo<ProgressTotals | null>(() => {
    if (!report) return null;
    if (subject) {
      const selected = report.subjects.find((s) => s.subject_code === subject && (!klass || s.class === klass));
      if (!selected) return null;
      const t = selected.totals;
      return { approved: t.approved, required: t.required, deficit: t.remaining_deficit, gaps: t.combined_gaps };
    }
    const t = report.totals;
    return { approved: t.approved, required: t.required, deficit: t.remaining_deficit, gaps: t.combined_gaps };
  }, [report, subject, klass]);

  const stamp = aggregate?.generated_at ? `${aggregate.generated_at}|policy:${policy.version}` : null;
  const isLive = origin?.aggregate === LIVE_ORIGIN && Boolean(stamp);

  useEffect(() => {
    if (!totals || !isLive || !stamp) {
      setView(null);
      return;
    }
    const current: ProgressMeasurement = { ...totals, stamp, measuredAt: new Date().toISOString() };
    const existing = readProgressRecord(storage, scopeKey);
    // A component remount or a cached report is not a new live measurement.
    if (existing && existing.current.stamp === current.stamp && sameProgressTotals(existing.current, current)) {
      setView({ scopeKey, record: existing });
      return;
    }
    const previous = existing?.current ?? null;
    const record: ProgressRecord = {
      current,
      previous,
      delta: previous ? progressDelta(previous, current) : null,
    };
    writeProgressRecord(storage, scopeKey, record);
    setView({ scopeKey, record });
    // Primitive dependencies prevent a new report object with identical values from resetting the baseline.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey, stamp, isLive, totals?.approved, totals?.required, totals?.deficit, totals?.gaps]);

  if (!report || !totals) return null;

  const activeRecord =
    view?.scopeKey === scopeKey && view.record.current.stamp === stamp && sameProgressTotals(view.record.current, totals)
      ? view.record
      : null;
  const previous = activeRecord?.previous ?? null;
  const delta: ProgressDelta | null = activeRecord?.delta ?? null;
  const hasDelta = delta != null && (delta.approved !== 0 || delta.required !== 0 || delta.deficit !== 0 || delta.gaps !== 0);
  const scopeName = subject ? subjectLabel(subject) : 'All subjects';
  const sourceDescription =
    origin?.aggregate === 'embedded in this offline file'
      ? 'the embedded offline snapshot'
      : origin?.aggregate
        ? `the ${origin.aggregate}`
        : 'captured data';

  const reset = () => {
    if (!totals || !stamp) return;
    clearProgressRecord(storage, scopeKey);
    const current: ProgressMeasurement = { ...totals, stamp, measuredAt: new Date().toISOString() };
    const record: ProgressRecord = { current, previous: null, delta: null };
    writeProgressRecord(storage, scopeKey, record);
    setView({ scopeKey, record });
  };

  return (
    <Panel
      title="Upload progress"
      help="Measured from successive successful live sufficiency builds in this browser. Approved inventory, required questions, approved deficit, and gap cells are separate measurements."
      actions={
        isLive ? (
          <button className="btn btn-sm btn-ghost" type="button" onClick={reset}>
            <RotateCcw size={13} /> Reset baseline
          </button>
        ) : undefined
      }
    >
      <div className="row wrap" style={{ gap: 18, alignItems: 'flex-start' }}>
        <Metric label="Approved inventory" value={totals.approved} previous={previous?.approved} delta={delta?.approved} goodWhen="up" />
        <Metric label="Required" value={totals.required} previous={previous?.required} delta={delta?.required} goodWhen="neutral" />
        <Metric label="Approved deficit" value={totals.deficit} previous={previous?.deficit} delta={delta?.deficit} goodWhen="down" />
        <Metric label="Combined gap cells" value={totals.gaps} previous={previous?.gaps} delta={delta?.gaps} goodWhen="down" />
      </div>
      <div className="row wrap" style={{ gap: 8, marginTop: 10 }}>
        <Badge tone="neutral">{scopeName}</Badge>
        {isLive ? <Badge tone="ok">live build</Badge> : <Badge tone="warn">offline / captured</Badge>}
      </div>
      <p className="t-2xs muted" style={{ marginTop: 8, marginBottom: 0 }}>
        {!isLive ? (
          <>Live before/after tracking is unavailable here. The figures shown are from {sourceDescription}. Use the hosted app with its proxy to measure new uploads.</>
        ) : !activeRecord ? (
          <>Saving the first live baseline…</>
        ) : !previous ? (
          <>Baseline saved{activeRecord.current.measuredAt ? ` at ${dateShort(activeRecord.current.measuredAt)}` : ''}. Upload questions, then choose Refresh; the next live build will show the change here.</>
        ) : !hasDelta ? (
          <>No measurable change in this live refresh. New rows must be approved and the live build must complete before these figures can move.</>
        ) : (
          <>Compared with {dateShort(previous.measuredAt)}. A lower deficit and a lower gap-cell count are shown independently: filling part of a cell reduces deficit without closing the cell.</>
        )}
        {!storage && isLive ? ' Browser storage is unavailable, so this baseline will last only for this page session.' : ''}
      </p>
      <BiologyUploadAudit subject={subject} />
    </Panel>
  );
}
