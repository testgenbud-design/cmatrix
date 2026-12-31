/**
 * Small, persistent before/after measurements for the sufficiency dashboard.
 *
 * A live report is a snapshot, not an upload event.  These helpers deliberately store the
 * previous snapshot in the browser so a refresh can show movement without inventing a delta
 * when the workflow has not changed.
 */

export interface ProgressTotals {
  approved: number;
  required: number;
  deficit: number;
  gaps: number;
}

export interface ProgressMeasurement extends ProgressTotals {
  /** Aggregate build + policy version, used to avoid counting a mount as a refresh. */
  stamp: string;
  measuredAt: string;
}

export interface ProgressDelta {
  approved: number;
  required: number;
  deficit: number;
  gaps: number;
}

export interface ProgressRecord {
  current: ProgressMeasurement;
  previous: ProgressMeasurement | null;
  delta: ProgressDelta | null;
}

export interface ProgressStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const PREFIX = 'mytst.sufficiency.progress.v1';

export function progressStorageKey(scopeKey: string): string {
  return `${PREFIX}:${scopeKey}`;
}

/** Positive values mean an increase; negative values mean a decrease. */
export function progressDelta(previous: ProgressTotals, current: ProgressTotals): ProgressDelta {
  return {
    approved: current.approved - previous.approved,
    required: current.required - previous.required,
    deficit: current.deficit - previous.deficit,
    gaps: current.gaps - previous.gaps,
  };
}

export function sameProgressTotals(a: ProgressTotals, b: ProgressTotals): boolean {
  return a.approved === b.approved && a.required === b.required && a.deficit === b.deficit && a.gaps === b.gaps;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isMeasurement(value: unknown): value is ProgressMeasurement {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<ProgressMeasurement>;
  return (
    typeof candidate.stamp === 'string' &&
    typeof candidate.measuredAt === 'string' &&
    isFiniteNumber(candidate.approved) &&
    isFiniteNumber(candidate.required) &&
    isFiniteNumber(candidate.deficit) &&
    isFiniteNumber(candidate.gaps)
  );
}

function isRecord(value: unknown): value is ProgressRecord {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<ProgressRecord>;
  if (!isMeasurement(candidate.current)) return false;
  if (candidate.previous != null && !isMeasurement(candidate.previous)) return false;
  if (candidate.delta != null) {
    const delta = candidate.delta as Partial<ProgressDelta>;
    if (!isFiniteNumber(delta.approved) || !isFiniteNumber(delta.required) || !isFiniteNumber(delta.deficit) || !isFiniteNumber(delta.gaps)) {
      return false;
    }
  }
  return true;
}

/** Malformed or unavailable browser storage must never break the dashboard. */
export function readProgressRecord(storage: ProgressStorage | null, scopeKey: string): ProgressRecord | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(progressStorageKey(scopeKey));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function writeProgressRecord(storage: ProgressStorage | null, scopeKey: string, record: ProgressRecord): void {
  if (!storage) return;
  try {
    storage.setItem(progressStorageKey(scopeKey), JSON.stringify(record));
  } catch {
    // Private browsing and some file:// contexts can disable storage. The in-memory panel still works.
  }
}

export function clearProgressRecord(storage: ProgressStorage | null, scopeKey: string): void {
  if (!storage) return;
  try {
    storage.removeItem(progressStorageKey(scopeKey));
  } catch {
    // See writeProgressRecord: storage is an enhancement, not a requirement for rendering.
  }
}
