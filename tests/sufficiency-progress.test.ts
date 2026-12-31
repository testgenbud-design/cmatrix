import { describe, expect, it } from 'vitest';
import {
  clearProgressRecord,
  progressDelta,
  readProgressRecord,
  sameProgressTotals,
  writeProgressRecord,
  type ProgressRecord,
  type ProgressStorage,
} from '../src/lib/progress';

class MemoryStorage implements ProgressStorage {
  private values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}

const measurement = (approved: number, deficit: number, gaps: number, stamp = 'live-1') => ({
  approved,
  required: 100,
  deficit,
  gaps,
  stamp,
  measuredAt: '2026-11-01T00:00:00.000Z',
});

describe('sufficiency progress measurements', () => {
  it('keeps inventory, requirement, deficit, and gap-cell deltas distinct', () => {
    const previous = measurement(10, 20, 4);
    const current = { ...measurement(13, 15, 4), required: 102 };
    expect(progressDelta(previous, current)).toEqual({ approved: 3, required: 2, deficit: -5, gaps: 0 });
    expect(sameProgressTotals(previous, current)).toBe(false);
  });

  it('persists a previous measurement and clears it on reset', () => {
    const storage = new MemoryStorage();
    const record: ProgressRecord = {
      current: measurement(13, 15, 4, 'live-2'),
      previous: measurement(10, 20, 4, 'live-1'),
      delta: { approved: 3, required: 0, deficit: -5, gaps: 0 },
    };
    writeProgressRecord(storage, 'subject:11:11-BIO', record);
    expect(readProgressRecord(storage, 'subject:11:11-BIO')).toEqual(record);
    clearProgressRecord(storage, 'subject:11:11-BIO');
    expect(readProgressRecord(storage, 'subject:11:11-BIO')).toBeNull();
  });

  it('ignores malformed storage instead of breaking the report', () => {
    const storage = new MemoryStorage();
    storage.setItem('mytst.sufficiency.progress.v1:bank:all', '{not json');
    expect(readProgressRecord(storage, 'bank:all')).toBeNull();
  });
});
