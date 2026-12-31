import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, Info, Loader2, X } from 'lucide-react';

/* ------------------------------------------------------------------ */
/* Small factual atoms                                                 */
/* ------------------------------------------------------------------ */

export function Badge({
  children,
  tone = 'neutral',
  title,
}: {
  children: ReactNode;
  tone?: 'neutral' | 'ok' | 'warn' | 'bad' | 'info' | 'accent';
  title?: string;
}) {
  return (
    <span className={`badge badge-${tone}`} title={title}>
      {children}
    </span>
  );
}

export const SEVERITY_TONE = {
  critical: 'bad',
  high: 'warn',
  medium: 'info',
  low: 'neutral',
} as const;

export function Severity({ value }: { value: string }) {
  const v = (value || 'low').toLowerCase();
  return <span className={`sev sev-${v}`}>{v}</span>;
}

export function StatusBadge({ status }: { status: string }) {
  const map: Record<string, { tone: 'ok' | 'warn' | 'bad' | 'neutral' | 'info' | 'accent'; label: string }> = {
    fulfilled: { tone: 'ok', label: 'Fulfilled' },
    partial: { tone: 'warn', label: 'Partial' },
    not_fulfilled: { tone: 'bad', label: 'Not fulfilled' },
    unresolved: { tone: 'info', label: 'Unresolved' },
    not_applicable: { tone: 'neutral', label: 'N/A' },
  };
  const m = map[status] ?? { tone: 'neutral' as const, label: status };
  return <Badge tone={m.tone}>{m.label}</Badge>;
}

export function ConfidenceBadge({ value }: { value: string }) {
  if (value === 'verified') return <Badge tone="ok">verified</Badge>;
  if (value === 'legacy_unverified') return <Badge tone="warn">legacy · unverified</Badge>;
  return <Badge tone="neutral">unresolved</Badge>;
}

export function Tip({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <span className="tip" data-tip={text} tabIndex={0} role="note" aria-label={text}>
      {children ?? <Info size={12} strokeWidth={2} aria-hidden />}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Loading / empty / error states                                      */
/* ------------------------------------------------------------------ */

export function EmptyState({
  title,
  body,
  icon,
  action,
}: {
  title: string;
  body?: string;
  icon?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="state state-center">
      <div className="state-icon">{icon ?? <Info size={16} strokeWidth={1.6} />}</div>
      <div>
        <div className="t-subhead">{title}</div>
        {body && <p className="t-sm muted" style={{ maxWidth: '52ch', marginTop: 4 }}>{body}</p>}
      </div>
      {action}
    </div>
  );
}

export function ErrorState({
  title = 'This view could not load',
  message,
  onRetry,
  kind,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
  kind?: string;
}) {
  return (
    <div className="state">
      <div className="state-icon" style={{ color: 'var(--bad)' }}>
        <AlertTriangle size={16} strokeWidth={1.8} />
      </div>
      <div>
        <div className="t-subhead">{title}</div>
        <p className="t-sm" style={{ maxWidth: '62ch', marginTop: 4 }}>{message}</p>
        {kind === 'network' && (
          <p className="t-xs muted" style={{ maxWidth: '62ch', marginTop: 6 }}>
            The app could not reach the n8n webhook. Check the network, or change the endpoint in Settings. No sample
            data is shown in place of live data.
          </p>
        )}
      </div>
      {onRetry && (
        <button className="btn" onClick={onRetry} type="button">
          Retry this view
        </button>
      )}
    </div>
  );
}

export function Loading({ label = 'Loading', rows = 4 }: { label?: string; rows?: number }) {
  return (
    <div className="panel-body stack" aria-busy="true" aria-live="polite">
      <div className="row" style={{ gap: 8 }}>
        <Loader2 size={14} className="spin" aria-hidden />
        <span className="t-xs muted">{label}</span>
      </div>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="skeleton" style={{ height: 12, width: `${92 - i * 11}%` }} />
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Panel                                                               */
/* ------------------------------------------------------------------ */

export function Panel({
  title,
  help,
  actions,
  children,
  bodyClass = '',
  aside,
}: {
  title?: ReactNode;
  help?: string;
  actions?: ReactNode;
  children: ReactNode;
  bodyClass?: string;
  aside?: ReactNode;
}) {
  return (
    <section className="panel">
      {(title || actions) && (
        <header className="panel-head">
          <div style={{ minWidth: 0 }}>
            <div className="row" style={{ gap: 6 }}>
              <h2 className="t-subhead">{title}</h2>
              {help && <Tip text={help} />}
            </div>
            {aside}
          </div>
          {actions && <div className="row wrap" style={{ gap: 8 }}>{actions}</div>}
        </header>
      )}
      <div className={`panel-body ${bodyClass}`}>{children}</div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Stat strip                                                          */
/* ------------------------------------------------------------------ */

export interface StatItem {
  label: string;
  value: ReactNode;
  note?: ReactNode;
  help?: string;
  tone?: 'default' | 'bad' | 'warn' | 'ok';
}

export function StatStrip({ items }: { items: StatItem[] }) {
  return (
    <div className="stats">
      {items.map((s) => (
        <div className="stat" key={s.label}>
          <div className="stat-label">
            {s.label}
            {s.help && <Tip text={s.help} />}
          </div>
          <div
            className="stat-value"
            style={
              s.tone === 'bad'
                ? { color: 'var(--sev-critical)' }
                : s.tone === 'warn'
                  ? { color: 'var(--sev-high)' }
                  : s.tone === 'ok'
                    ? { color: 'var(--ok)' }
                    : undefined
            }
          >
            {s.value}
          </div>
          {s.note && <div className="stat-note">{s.note}</div>}
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Drawer                                                              */
/* ------------------------------------------------------------------ */

export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    ref.current?.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <>
      <div className="drawer-scrim" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : 'Details'} ref={ref} tabIndex={-1}>
        <header className="drawer-head">
          <div style={{ minWidth: 0 }}>
            <div className="t-subhead">{title}</div>
            {subtitle && <div className="t-xs muted" style={{ marginTop: 3 }}>{subtitle}</div>}
          </div>
          <button className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Close" type="button">
            <X size={16} />
          </button>
        </header>
        <div className="drawer-body">{children}</div>
        {footer && <div className="drawer-foot">{footer}</div>}
      </aside>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Disclosure                                                          */
/* ------------------------------------------------------------------ */

export function Chevron({ open, size = 14 }: { open: boolean; size?: number }) {
  return open ? <ChevronDown size={size} strokeWidth={2} aria-hidden /> : <ChevronRight size={size} strokeWidth={2} aria-hidden />;
}

/* ------------------------------------------------------------------ */
/* Bars                                                                */
/* ------------------------------------------------------------------ */

export function Bar({ value, max, tone }: { value: number; max: number; tone?: 'warn' | 'bad' }) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return (
    <div className={`bar ${tone ?? ''}`} role="presentation">
      <span style={{ width: `${pct}%` }} />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Number formatting                                                   */
/* ------------------------------------------------------------------ */

const nf = new Intl.NumberFormat('en-IN');

export function fmt(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return '—';
  return nf.format(Math.round(n * 100) / 100);
}

export function pct(n: number | null | undefined, digits = 1): string {
  if (n == null || Number.isNaN(n)) return '—';
  return `${n.toFixed(digits)}%`;
}

export function dateShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export function relTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso).getTime();
  if (Number.isNaN(d)) return '—';
  const diff = Date.now() - d;
  const min = Math.round(diff / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

/* ------------------------------------------------------------------ */
/* Sortable table hook                                                 */
/* ------------------------------------------------------------------ */

export function useSort<T>(rows: T[], initial: { key: keyof T | string; dir: 'asc' | 'desc' } | null = null) {
  const [sort, setSort] = useState(initial);
  const sorted = useRef(rows);
  if (!sort) sorted.current = rows;
  else {
    const { key, dir } = sort;
    const sign = dir === 'asc' ? 1 : -1;
    sorted.current = [...rows].sort((a, b) => {
      const av = (a as Record<string, unknown>)[key as string];
      const bv = (b as Record<string, unknown>)[key as string];
      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * sign;
      return String(av ?? '').localeCompare(String(bv ?? ''), undefined, { numeric: true }) * sign;
    });
  }
  const toggle = (key: string) =>
    setSort((s) => (s?.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }));
  return { rows: sorted.current, sort, toggle };
}

export function SortMark({ active, dir }: { active: boolean; dir: 'asc' | 'desc' }) {
  if (!active) return null;
  return <span className="sort-mark">{dir === 'asc' ? '↑' : '↓'}</span>;
}

/* ------------------------------------------------------------------ */
/* Pagination                                                          */
/* ------------------------------------------------------------------ */

export function Pagination({
  page,
  pageSize,
  total,
  onPage,
  onPageSize,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (p: number) => void;
  onPageSize?: (n: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="row-between wrap" style={{ padding: '10px 12px', borderTop: '1px solid var(--line-inset)' }}>
      <div className="t-xs muted">
        {total === 0 ? 'No rows' : `${fmt((page - 1) * pageSize + 1)}–${fmt(Math.min(total, page * pageSize))} of ${fmt(total)}`}
      </div>
      <div className="row" style={{ gap: 6 }}>
        {onPageSize && (
          <select
            className="select select-sm"
            value={pageSize}
            onChange={(e) => {
              onPageSize(Number(e.target.value));
              onPage(1);
            }}
            aria-label="Rows per page"
          >
            {[25, 50, 100, 250, 500].map((n) => (
              <option key={n} value={n}>
                {n} / page
              </option>
            ))}
          </select>
        )}
        <button className="btn btn-sm" onClick={() => onPage(1)} disabled={page <= 1} type="button" aria-label="First page">
          First
        </button>
        <button className="btn btn-sm" onClick={() => onPage(page - 1)} disabled={page <= 1} type="button">
          Prev
        </button>
        <span className="t-xs muted nowrap">
          {page} / {pages}
        </span>
        <button className="btn btn-sm" onClick={() => onPage(page + 1)} disabled={page >= pages} type="button">
          Next
        </button>
        <button className="btn btn-sm" onClick={() => onPage(pages)} disabled={page >= pages} type="button" aria-label="Last page">
          Last
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Filter select                                                       */
/* ------------------------------------------------------------------ */

export function FilterSelect({
  label,
  value,
  options,
  onChange,
  anyLabel = 'All',
  id,
}: {
  label: string;
  value: string;
  options: Array<{ value: string; label: string; count?: number }>;
  onChange: (v: string) => void;
  anyLabel?: string;
  id?: string;
}) {
  const auto = useId();
  const selId = id ?? auto;
  return (
    <div className="field">
      <label htmlFor={selId}>{label}</label>
      <select id={selId} className="select select-sm" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{anyLabel}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
            {o.count != null ? ` (${o.count})` : ''}
          </option>
        ))}
      </select>
    </div>
  );
}
