import { Badge, Panel, StatStrip, fmt, pct } from './ui';
import { ELIGIBILITY_RULE, type EligibilityFlag, type EligibilityRow, type EligibilityTotals } from '../lib/eligibility';
import type { RouterState } from '../router';

/**
 * "Why are these questions ineligible?"
 *
 * Two views of the same rule: the exact arithmetic decomposition (status vs answer),
 * and the other backend flags with an explicit statement of whether each one can
 * explain an exclusion. Nothing here is inferred — every number is a backend count.
 */
export function EligibilitySection({
  totals,
  rows,
  flags,
  crossCheck,
  router,
  chapterCode,
  compact = false,
}: {
  totals: EligibilityTotals;
  rows: EligibilityRow[];
  flags: EligibilityFlag[];
  crossCheck: { needs_review: number; ineligible: number; difference: number; explanation: string };
  router?: RouterState;
  chapterCode?: string;
  compact?: boolean;
}) {
  const chapter = chapterCode ? rows.find((r) => r.chapter_code === chapterCode) ?? null : null;
  const shown = chapter
    ? {
        total: chapter.total,
        eligible: chapter.eligible,
        ineligible: chapter.ineligible,
        status_blocked: chapter.status_blocked,
        answer_missing: chapter.answer_missing,
        chapters_affected: chapter.ineligible > 0 ? 1 : 0,
        chapters_clean: chapter.ineligible === 0 ? 1 : 0,
        status_blocked_pct: chapter.total ? Math.round((chapter.status_blocked / chapter.total) * 1000) / 10 : 0,
      }
    : totals;

  const worst = rows.filter((r) => r.ineligible > 0).slice(0, 12);
  const ruleOk = chapter ? chapter.reconciles : rows.every((r) => r.reconciles);

  return (
    <Panel
      title={chapter ? 'Why are questions in this chapter ineligible?' : 'Why are questions ineligible?'}
      help={ELIGIBILITY_RULE.note}
      actions={
        <div className="row" style={{ gap: 8 }}>
          {chapter && router && shown.ineligible > 0 && (
            <a className="btn btn-sm" href={router.href('bank', { chapter: chapter.chapter_code, elig: 'none' })}>
              Open the {fmt(shown.ineligible)} ineligible cells
            </a>
          )}
          {!chapter && (
            <a className="btn btn-sm btn-ghost" href="#/eligibility">
              All chapters
            </a>
          )}
          <Badge tone={ruleOk ? 'ok' : 'warn'}>
            {ruleOk ? 'reconciles ✓' : 'does not reconcile'}
          </Badge>
        </div>
      }
    >
      <StatStrip
        items={[
          { label: 'Questions', value: fmt(shown.total), note: 'all statuses' },
          {
            label: 'Eligible',
            value: fmt(shown.eligible),
            tone: 'ok',
            note: `status ∈ {${ELIGIBILITY_RULE.statuses.join(', ')}} and an answer is present`,
          },
          {
            label: 'Ineligible',
            value: fmt(shown.ineligible),
            tone: shown.ineligible ? 'warn' : 'default',
            note: shown.total ? pct((shown.ineligible / shown.total) * 100) + ' of questions' : '—',
          },
          {
            label: 'Blocked by status',
            value: fmt(shown.status_blocked),
            tone: shown.status_blocked ? 'warn' : 'default',
            help: 'total − valid. The stored status is outside the usable set, so these questions cannot count however good they are.',
          },
          {
            label: 'Blocked by missing answer',
            value: fmt(shown.answer_missing),
            tone: shown.answer_missing ? 'warn' : 'default',
            help: 'valid − usable. The status is fine; the answer column is empty.',
          },
        ]}
      />

      <div className="elig-bar" role="img" aria-label="Eligibility split">
        <span className="seg-ok" style={{ flexGrow: Math.max(shown.eligible, 0.0001) }} title={`${fmt(shown.eligible)} eligible`} />
        <span
          className="seg-status"
          style={{ flexGrow: Math.max(shown.status_blocked, 0.0001) }}
          title={`${fmt(shown.status_blocked)} blocked by status`}
        />
        <span
          className="seg-answer"
          style={{ flexGrow: Math.max(shown.answer_missing, 0.0001) }}
          title={`${fmt(shown.answer_missing)} blocked by a missing answer`}
        />
      </div>
      <div className="row wrap" style={{ gap: 14, marginTop: 6 }}>
        <LegendKey className="seg-ok" label="Eligible" value={shown.eligible} />
        <LegendKey className="seg-status" label="Status outside the usable set" value={shown.status_blocked} />
        <LegendKey className="seg-answer" label="No answer stored" value={shown.answer_missing} />
      </div>

      <div className="formula">
        <span className="t-mono">ineligible</span> = ({fmt(shown.total)} total − {fmt(shown.eligible)} eligible) ={' '}
        <span className="t-mono">
          {fmt(shown.status_blocked)} status-blocked + {fmt(shown.answer_missing)} missing-answer
        </span>
        {ruleOk ? <span className="muted"> ✓</span> : <Badge tone="warn">does not add up</Badge>}
      </div>

      <div className="rule-note">
        <span className="t-2xs">
          <strong>Rule, verbatim from the workflow.</strong> <span className="t-mono">USABLE_STATUSES = ['valid',
          'approved', 'imported']</span> · <span className="t-mono">HAS_ANSWER = (answer IS NOT NULL AND trim(answer) &lt;&gt;
          '')</span> · <span className="t-mono">USABLE = statusIn AND HAS_ANSWER</span> — so a question is ineligible for
          exactly one of two reasons, and both are counted by the backend.
        </span>
      </div>

      <div className="elig-grid">
        <div>
          <div className="t-subhead-sm">Other flags the API reports</div>
          <table className="data">
            <thead>
              <tr>
                <th>Flag</th>
                <th className="num">Count</th>
                <th>Counted over</th>
                <th>Can it explain an exclusion?</th>
              </tr>
            </thead>
            <tbody>
              {flags.map((f) => (
                <tr key={f.key}>
                  <td>
                    <span className="t-xs">{f.label}</span>
                    <div className="t-2xs muted t-mono">{f.key}</div>
                  </td>
                  <td className="num t-num">{fmt(f.count)}</td>
                  <td className="t-2xs muted">{f.scope === 'usable' ? 'eligible questions only' : 'all questions'}</td>
                  <td>
                    {f.causesIneligibility ? (
                      <Badge tone="warn">yes — part of the rule</Badge>
                    ) : (
                      <Badge tone="neutral">no — separate defect</Badge>
                    )}
                    <div className="t-2xs muted" style={{ marginTop: 3, maxWidth: '46ch' }}>
                      {f.means}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="t-2xs muted" style={{ marginTop: 8 }}>
            {crossCheck.explanation}
          </p>
        </div>

        {!compact && (
          <div>
            <div className="t-subhead-sm">Chapters with the most ineligible questions</div>
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Chapter</th>
                    <th className="num">Ineligible</th>
                    <th className="num">Status</th>
                    <th className="num">No answer</th>
                    <th className="num">Share</th>
                  </tr>
                </thead>
                <tbody>
                  {worst.map((r) => (
                    <tr key={r.chapter_code}>
                      <td>
                        <a className="linkish t-xs" href={`#/chapter?chapter=${r.chapter_code}`}>
                          {r.chapter ?? r.chapter_code}
                        </a>
                        <div className="t-2xs muted t-mono">{r.chapter_code}</div>
                      </td>
                      <td className="num">
                        {router ? (
                          <a className="drill" href={router.href('bank', { chapter: r.chapter_code, elig: 'none' })}>
                            {fmt(r.ineligible)}
                          </a>
                        ) : (
                          fmt(r.ineligible)
                        )}
                      </td>
                      <td className="num t-num">{fmt(r.status_blocked)}</td>
                      <td className="num t-num">{r.answer_missing ? fmt(r.answer_missing) : <span className="muted">0</span>}</td>
                      <td className="num">{r.total ? pct((r.ineligible / r.total) * 100) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!router && (
              <p className="t-2xs muted" style={{ marginTop: 6 }}>
                Click a number on the chapter's inventory to open the ineligible rows themselves.
              </p>
            )}
          </div>
        )}
      </div>

      <p className="t-2xs muted" style={{ marginTop: 'var(--sp-4)', maxWidth: '92ch' }}>
        <strong>What is still not known.</strong> The individual status values are not returned — no view exposes a
        per-question or per-status count — so the app can say a question's status falls outside{' '}
        <span className="t-mono">{'{'}{ELIGIBILITY_RULE.statuses.join(', ')}{'}'}</span> but cannot say whether it is
        rejected, staged or something else. That needs <span className="t-mono">status</span> added to the GROUP BY of the
        summary query (<span className="t-mono">docs/BACKEND-CHANGES.md</span> §9.4).
      </p>
    </Panel>
  );
}

function LegendKey({ className, label, value }: { className: string; label: string; value: number }) {
  return (
    <span className="row" style={{ gap: 6 }}>
      <span className={`dot ${className}`} />
      <span className="t-2xs muted">
        {label} <strong style={{ color: 'var(--ink)' }}>{fmt(value)}</strong>
      </span>
    </span>
  );
}
