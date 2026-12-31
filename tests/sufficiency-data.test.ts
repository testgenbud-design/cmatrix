import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSufficiencyCache, loadSufficiencyData } from '../src/lib/sufficiencyData';

const aggregate = (generated_at: string) => ({
  generated_at,
  cells: [{ chapter_code: '11-TST-01', approved: 2, staged: 1 }],
  integrity: { rows_read: 3, cell_total: 3, approved: 2, staged: 1 },
});
const evidence = (generated_at: string) => ({
  generated_at,
  blueprint_count: 1,
  chapters: {},
  subjects: {},
  subject_config_by_bank_code: {},
  aliases: {},
});
const livePayload = (stamp: string) => ({ aggregate: aggregate(stamp), evidence: evidence(stamp) });

beforeEach(() => {
  clearSufficiencyCache();
  vi.stubGlobal('window', { location: { protocol: 'http:', origin: 'http://app.test' } });
});

afterEach(() => {
  clearSufficiencyCache();
  vi.unstubAllGlobals();
});

describe('sufficiency substrate freshness', () => {
  it('uses the module cache normally but bypasses it for an explicit reload', async () => {
    let stamp = 1;
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(livePayload(`live-${stamp}`)), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetchMock);

    const first = await loadSufficiencyData();
    expect(first.origin.aggregate).toBe('live workflow (refreshed)');
    await loadSufficiencyData();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    stamp = 2;
    const refreshed = await loadSufficiencyData({ force: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(refreshed.aggregate.generated_at).toBe('live-2');
  });

  it('does not let an older request repopulate the cache after a forced reload', async () => {
    let resolveOlder!: (response: Response) => void;
    let resolveNewer!: (response: Response) => void;
    const fetchMock = vi.fn(() => new Promise<Response>((resolve) => {
      if (fetchMock.mock.calls.length === 1) resolveOlder = resolve;
      else resolveNewer = resolve;
    }));
    vi.stubGlobal('fetch', fetchMock);

    const older = loadSufficiencyData();
    const newer = loadSufficiencyData({ force: true });
    resolveNewer(new Response(JSON.stringify(livePayload('live-new')), { status: 200 }));
    await newer;
    resolveOlder(new Response(JSON.stringify(livePayload('live-old')), { status: 200 }));
    await older;

    const cached = await loadSufficiencyData();
    expect(cached.aggregate.generated_at).toBe('live-new');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('labels captured data when a forced live refresh fails', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/sufficiency') return new Response('unavailable', { status: 502 });
      if (url.endsWith('/cellAggregate.gz')) return new Response('not found', { status: 404 });
      if (url.endsWith('/cellAggregate.json')) {
        return new Response(JSON.stringify(aggregate('captured')), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('/blueprintEvidence.json')) {
        return new Response(JSON.stringify(evidence('captured')), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      throw new Error(`unexpected request ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const data = await loadSufficiencyData({ force: true });
    expect(data.aggregate.generated_at).toBe('captured');
    expect(data.origin.aggregate).toBe('captured snapshot (plain)');
    expect(data.origin.evidence).toBe('captured snapshot');
    expect(data.warning).toContain('Live sufficiency refresh unavailable');
    expect(data.warning).toContain('captured snapshot');
  });
});
