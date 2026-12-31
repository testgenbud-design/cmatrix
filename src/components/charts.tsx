/**
 * Charts that answer a question rather than decorate one.
 *
 * - `Distribution`   : ranked bar list, the default for categorical counts.
 * - `StackedBar`     : one row per group, part-to-whole with a real total.
 * - `CoverageRamp`   : fulfilment for one blueprint across its sections.
 * No pie charts, no donuts, no sparklines.
 */

import type { ReactNode } from 'react';

export interface Datum {
  label: string;
  value: number;
  /** Optional second figure shown after the value (e.g. "of 33"). */
  note?: string;
  color?: string;
  href?: string;
}

const PALETTE = ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)', 'var(--c5)', 'var(--c6)', 'var(--c7)', 'var(--c8)'];

export function Distribution({
  data,
  max: maxOverride,
  barColor,
  valueFormat = (n) => n.toLocaleString('en-IN'),
  onSelect,
  dense,
}: {
  data: Datum[];
  max?: number;
  barColor?: string;
  valueFormat?: (n: number) => string;
  onSelect?: (d: Datum) => void;
  dense?: boolean;
}) {
  const max = maxOverride ?? Math.max(1, ...data.map((d) => d.value));
  return (
    <div className="dist" style={dense ? { gap: 5 } : undefined}>
      {data.map((d, i) => {
        const content = (
          <>
            <span className="name" title={d.label}>
              {d.label}
            </span>
            <span className="bar" aria-hidden>
              <span
                style={{
                  width: `${max > 0 ? Math.max(d.value > 0 ? 1.5 : 0, (d.value / max) * 100) : 0}%`,
                  background: d.color ?? barColor ?? PALETTE[i % PALETTE.length],
                }}
              />
            </span>
            <span className="val">
              {valueFormat(d.value)}
              {d.note && <span className="muted" style={{ fontWeight: 400 }}> {d.note}</span>}
            </span>
          </>
        );
        return onSelect ? (
          <button
            key={d.label}
            className="dist-row"
            style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', textAlign: 'left', font: 'inherit' }}
            onClick={() => onSelect(d)}
            type="button"
          >
            {content}
          </button>
        ) : (
          <div className="dist-row" key={d.label}>
            {content}
          </div>
        );
      })}
      {data.length === 0 && <div className="t-xs muted">No data for this scope.</div>}
    </div>
  );
}

export interface StackSegment {
  key: string;
  label: string;
  value: number;
  color: string;
}

export function StackedBar({
  segments,
  height = 10,
  showLegend = true,
  label,
}: {
  segments: StackSegment[];
  height?: number;
  showLegend?: boolean;
  label?: ReactNode;
}) {
  const total = segments.reduce((a, s) => a + s.value, 0);
  return (
    <div className="stack" style={{ gap: 8 }}>
      {label && <div className="t-xs muted">{label}</div>}
      <div style={{ display: 'flex', height, borderRadius: 999, overflow: 'hidden', background: 'var(--surface-3)' }} role="img" aria-label={segments.map((s) => `${s.label}: ${s.value}`).join(', ')}>
        {total > 0 &&
          segments.map((s) =>
            s.value > 0 ? (
              <span
                key={s.key}
                title={`${s.label}: ${s.value}`}
                style={{ width: `${(s.value / total) * 100}%`, background: s.color, minWidth: s.value > 0 ? 2 : 0 }}
              />
            ) : null,
          )}
      </div>
      {showLegend && (
        <div className="legend">
          {segments.map((s) => (
            <span className="legend-item" key={s.key}>
              <span className="legend-swatch" style={{ background: s.color }} />
              {s.label}
              <span className="muted" style={{ fontVariantNumeric: 'tabular-nums' }}>
                {s.value.toLocaleString('en-IN')}
              </span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Horizontal 100% stacked rows: one row per section, segments by status.
 */
export function StatusRows({
  rows,
  statuses,
}: {
  rows: Array<{ label: string; total: number; counts: Record<string, number> }>;
  statuses: Array<{ key: string; label: string; color: string }>;
}) {
  return (
    <div className="stack" style={{ gap: 10 }}>
      {rows.map((r) => (
        <div key={r.label}>
          <div className="row-between" style={{ marginBottom: 4 }}>
            <span className="t-xs" style={{ color: 'var(--ink-2)', fontWeight: 500 }}>
              {r.label}
            </span>
            <span className="t-2xs muted">{r.total.toLocaleString('en-IN')}</span>
          </div>
          <div style={{ display: 'flex', height: 8, borderRadius: 999, overflow: 'hidden', background: 'var(--surface-3)' }}>
            {statuses.map((s) =>
              (r.counts[s.key] ?? 0) > 0 ? (
                <span
                  key={s.key}
                  title={`${s.label}: ${r.counts[s.key]}`}
                  style={{ width: `${((r.counts[s.key] ?? 0) / Math.max(1, r.total)) * 100}%`, background: s.color }}
                />
              ) : null,
            )}
          </div>
        </div>
      ))}
      <div className="legend" style={{ marginTop: 2 }}>
        {statuses.map((s) => (
          <span className="legend-item" key={s.key}>
            <span className="legend-swatch" style={{ background: s.color }} />
            {s.label}
          </span>
        ))}
      </div>
    </div>
  );
}

export const STATUS_COLORS = {
  fulfilled: 'var(--c1)',
  partial: 'var(--c5)',
  not_fulfilled: 'var(--c7)',
  unresolved: 'var(--c8)',
  not_applicable: 'var(--line-strong)',
};

export const STATUS_LABELS: Record<string, string> = {
  fulfilled: 'Fulfilled',
  partial: 'Partial',
  not_fulfilled: 'Not fulfilled',
  unresolved: 'Unresolved',
  not_applicable: 'Not applicable',
};
