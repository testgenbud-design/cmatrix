import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

/**
 * The single-file HTML works by embedding every captured view into
 * `src/generated/embeddedSnapshot.ts`. Nothing regenerates that module automatically, so a stale
 * copy ships silently and the app confidently displays old numbers — which is exactly what
 * happened: the shipped file showed 12,366 staged questions against a bank holding zero.
 *
 * This test fails the build when the embedded snapshot does not match the current aggregate.
 */

const aggregate = JSON.parse(readFileSync('public/snapshot/cellAggregate.json', 'utf8'));
const embeddedSource = readFileSync('src/generated/embeddedSnapshot.ts', 'utf8');

function embeddedViews(): Record<string, any> {
  const b64 = embeddedSource.match(/[A-Za-z0-9+/]{5000,}={0,2}/)?.[0];
  expect(b64, 'embeddedSnapshot.ts holds no base64 payload').toBeTruthy();
  return JSON.parse(gunzipSync(Buffer.from(b64!, 'base64')).toString('utf8')).views;
}

function unwrap(v: any) {
  if (v && typeof v === 'object' && 'data' in v && v.data && typeof v.data === 'object') return v.data;
  return v;
}

describe('embedded snapshot is current', () => {
  it('the embedded aggregate is stamped with the same generation time as the live one', () => {
    const emb = unwrap(embeddedViews().cellAggregate);
    expect(emb.generated_at).toBe(aggregate.generated_at);
  });

  it('the embedded aggregate holds the same number of cells', () => {
    const emb = unwrap(embeddedViews().cellAggregate);
    expect(emb.cells.length).toBe(aggregate.cells.length);
  });

  it('approved totals agree between embedded and live', () => {
    const sum = (cells: any[]) => cells.reduce((a, c) => a + (c.approved ?? 0), 0);
    expect(sum(unwrap(embeddedViews().cellAggregate).cells)).toBe(sum(aggregate.cells));
  });

  it('staged totals agree between embedded and live — the defect that shipped', () => {
    const sum = (cells: any[]) => cells.reduce((a, c) => a + (c.staged ?? 0), 0);
    const live = sum(aggregate.cells);
    expect(sum(unwrap(embeddedViews().cellAggregate).cells)).toBe(live);
  });

  it('10-SCI-01 MCQ easy shows what the bank actually holds', () => {
    const pick = (cells: any[]) =>
      cells
        .filter((c) => c.chapter_code === '10-SCI-01' && c.question_type === 'MCQ' && c.difficulty === 'easy')
        .reduce((a, c) => ({ approved: a.approved + (c.approved ?? 0), staged: a.staged + (c.staged ?? 0) }), { approved: 0, staged: 0 });
    expect(pick(unwrap(embeddedViews().cellAggregate).cells)).toEqual(pick(aggregate.cells));
  });
});
