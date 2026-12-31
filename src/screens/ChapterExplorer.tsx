import { useMemo, useState } from 'react';
import {
  Badge,
  Bar,
  EmptyState,
  ErrorState,
  FilterSelect,
  Loading,
  Panel,
  SortMark,
  StatStrip,
  Tip,
  fmt,
  useSort,
} from '../components/ui';
import { useData } from '../data/DataProvider';
import { subjectLabel } from '../lib/normalize';
import type { ChapterIdentity, Reconciliation } from '../lib/chapterMaster';
import type { RouterState } from '../router';
import { ArrowUpRight, Search, ShieldAlert } from 'lucide-react';

const RECON_LABEL: Record<Reconciliation, string> = {
  canonical: 'Matched by code',
  alias: 'Alias of this chapter',
  zero: 'Zero questions',
  ambiguous: 'Ambiguous name',
  cross_scope: 'Cross-scope name',
  duplicate_code: 'Duplicate code',
  orphan: 'Not in master',
};

const RECON_TONE: Record<Reconciliation, 'ok' | 'warn' | 'bad' | 'neutral'> = {
  canonical: 'ok',
  alias: 'neutral',
  zero: 'warn',
  ambiguous: 'bad',
  cross_scope: 'bad',
  duplicate_code: 'warn',
  orphan: 'bad',
};

/**
 * Chapter Explorer.
 *
 * Every number here is a real count from the bank. A chapter with no questions shows as
 * "no questions", never as 0% coverage, and a master code whose name matches several bank
 * chapters is listed as *ambiguous* with its candidates — nothing is attributed to it.
 */
export function ChapterExplorer({ router }: { router: RouterState }) {
  const { dataset, bank, booting, views, reloadView } = useData();
  const master = dataset.master;
  const [recon, setRecon] = useState<string>(router.params.get('recon') ?? '');
  const [subject, setSubject] = useState<string>(router.params.get('subject') ?? '');
  const [query, setQuery] = useState<string>(router.params.get('q') ?? '');
  const [onlyCollisions, setOnlyCollisions] = useState(router.params.get('collide') === '1');
  const [page, setPage] = useState(1);

  const masterView = views.chapters;

  /** Coverage figures are joined on the chapter code, which is the unit coverage is stored in. */
  const coverageByCode = useMemo(() => new Map(dataset.coverage.map((c) => [c.chapter_code, c])), [dataset.coverage]);
  const bankTotal = useMemo(() => new Map<string, number>(), []);
  for (const r of bank.summary) bankTotal.set(r.chapter_code, (bankTotal.get(r.chapter_code) ?? 0) + r.total);

  const collisionCodes = useMemo(() => new Set(master.name_collisions.map((c) => c.chapter_code)), [master]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return master.chapters.filter((c) => {
      if (recon && c.reconciliation !== recon) return false;
      if (onlyCollisions && !collisionCodes.has(c.chapter_code)) return false;
      // Subject lives in the code itself: <class>-<subject>-<n>. No separate field to trust.
      if (subject && (c.chapter_code.split('-')[1] ?? '') !== subject) return false;
      if (!q) return true;
      return (
        c.chapter_code.toLowerCase().includes(q) ||
        (c.chapter_name ?? '').toLowerCase().includes(q) ||
        c.aliases.some((a) => a.toLowerCase().includes(q))
      );
    });
  }, [master, recon, subject, query, onlyCollisions, collisionCodes]);

  const { rows: sorted, sort, toggle } = useSort(rows, { key: 'chapter_code', dir: 'asc' });

  const subjects = useMemo(() => {
    const seen = new Map<string, number>();
    for (const c of master.chapters) {
      const code = c.chapter_code.split('-')[1] ?? '';
      if (code) seen.set(code, (seen.get(code) ?? 0) + 1);
    }
    return [...seen.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([code, n]) => ({ value: code, label: subjectLabel(code), count: n }));
  }, [master]);

  const reconOptions = (Object.keys(RECON_LABEL) as Reconciliation[])
    .map((k) => ({ value: k, label: RECON_LABEL[k], count: master.chapters.filter((c) => c.reconciliation === k).length }))
    .filter((o) => o.count > 0);

  const PER = 30;
  const shown = sorted.slice(0, page * PER);

  if (booting) return <Loading label="Reconciling the chapter master" />;
  if (!masterView || masterView.status === 'error') {
    return (
      <div className="page">
        <ErrorState
          title="The chapter master view did not load"
          message={
            masterView?.error
              ? `${masterView.error}. Chapters are listed only from real master rows — nothing is inferred, so this screen stays empty rather than guessing.`
              : 'The chapters view has not answered yet.'
          }
          onRetry={() => void reloadView('chapters')}
        />
      </div>
    );
  }

  return (
    <div className="page">
      <StatStrip
        items={[
          { label: 'Master rows', value: fmt(master.stats.master_rows), note: `${fmt(master.stats.master_distinct_codes)} distinct codes` },
          { label: 'Bank chapters', value: fmt(master.stats.bank_chapters), note: 'codes the bank has questions under' },
          { label: 'Matched by code', value: fmt(master.stats.canonical), tone: 'ok', note: 'code present in both' },
          {
            label: 'Duplicate codes',
            value: fmt(master.stats.duplicate_codes),
            tone: 'warn',
            note: 'master rows sharing a code',
            help: 'Two master rows with the same chapter_code. The row whose name matches the bank is kept; the other is listed in Data Quality, never dropped.',
          },
          {
            label: 'Alias codes',
            value: fmt(master.stats.aliases),
            tone: 'warn',
            note: 'master-only, name matches one chapter',
            help: 'A master code with no questions of its own whose name matches exactly one bank chapter in the same class and subject.',
          },
          {
            label: 'Ambiguous',
            value: fmt(master.stats.ambiguous),
            tone: 'bad',
            note: 'name matches several chapters',
            help: 'The name matches more than one bank chapter, so no mapping is asserted and no count is attributed.',
          },
          {
            label: 'Zero questions',
            value: fmt(master.stats.zero_question),
            tone: 'bad',
            note: 'genuinely empty chapters',
          },
          { label: 'Orphans', value: fmt(master.stats.orphans), tone: master.stats.orphans ? 'bad' : 'ok', note: 'bank code absent from master' },
        ]}
      />

      <Panel
        title="Chapter codes the bank reuses"
        help="17 chapter codes carry more than one chapter name in the bank. A code-keyed join silently merges them, so they are listed instead."
        actions={
          <button className={`btn btn-sm${onlyCollisions ? ' btn-primary' : ''}`} type="button" onClick={() => setOnlyCollisions((v) => !v)}>
            {onlyCollisions ? 'Showing collisions only' : `Show only these ${master.name_collisions.length}`}
          </button>
        }
      >
        {master.name_collisions.length === 0 ? (
          <EmptyState title="No reused chapter codes" body="Every chapter code maps to a single chapter name in this dataset." />
        ) : (
          <div className="table-wrap">
            <table className="table data">
              <thead>
                <tr>
                  <th>Chapter code</th>
                  <th className="t-num">Names</th>
                  <th className="t-num">Questions</th>
                  <th>Names on that code</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {master.name_collisions.map((c) => (
                  <tr key={c.chapter_code}>
                    <td className="t-mono t-xs">{c.chapter_code}</td>
                    <td className="t-num">{c.names.length}</td>
                    <td className="t-num">{fmt(c.questions)}</td>
                    <td className="t-xs">
                      {c.names.slice(0, 3).join(' · ')}
                      {c.names.length > 3 && <span className="muted"> +{c.names.length - 3} more</span>}
                      {c.same_chapter && <Badge tone="warn">same chapter, two records</Badge>}
                    </td>
                    <td className="t-right">
                      <a className="btn btn-xs btn-ghost" href={router.href('chapter', { chapter: c.chapter_code })}>
                        Open <ArrowUpRight size={12} />
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel
        title="All chapter identities"
        help="One row per code that needs a decision. Where the master and the bank disagree, both sides are shown rather than one being chosen silently."
        actions={
          <>
            <FilterSelect label="Outcome" value={recon} options={reconOptions} onChange={setRecon} anyLabel="All outcomes" />
            <FilterSelect label="Subject" value={subject} options={subjects} onChange={setSubject} anyLabel="All subjects" />
          </>
        }
      >
        <div className="row wrap" style={{ gap: 8, marginBottom: 12 }}>
          <label className="field" style={{ minWidth: 240, flex: 1 }}>
            <span>Search</span>
            <div className="input-icon">
              <Search size={14} />
              <input
                className="input input-sm"
                value={query}
                placeholder="chapter name, code or alias"
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(1);
                }}
              />
            </div>
          </label>
          <span className="grow" />
          <span className="t-2xs muted self-end">
            {fmt(sorted.length)} of {fmt(master.chapters.length)} identities
          </span>
        </div>

        <div className="table-wrap">
          <table className="table data">
            <thead>
              <tr>
                <th>
                  <button className="th-sort" type="button" onClick={() => toggle('chapter_code')}>
                    Chapter code <SortMark active={sort?.key === 'chapter_code'} dir={sort?.dir ?? 'asc'} />
                  </button>
                </th>
                <th>
                  <button className="th-sort" type="button" onClick={() => toggle('chapter_name')}>
                    Chapter <SortMark active={sort?.key === 'chapter_name'} dir={sort?.dir ?? 'asc'} />
                  </button>
                </th>
                <th>Reconciliation</th>
                <th className="t-num">Questions</th>
                <th className="t-num">Eligible</th>
                <th>Notes</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {shown.map((c) => (
                <Row key={c.chapter_code} c={c} total={bankTotal.get(c.chapter_code)} eligible={coverageByCode.get(c.chapter_code)?.eligible} router={router} />
              ))}
            </tbody>
          </table>
        </div>
        {sorted.length === 0 && <EmptyState title="No chapter matches" body="Loosen the filters — no chapter is hidden from this list by default." />}
        {sorted.length > shown.length && (
          <div className="row" style={{ justifyContent: 'center', marginTop: 12 }}>
            <button className="btn btn-sm" type="button" onClick={() => setPage((p) => p + 1)}>
              Show {Math.min(PER, sorted.length - shown.length)} more
            </button>
          </div>
        )}
      </Panel>
    </div>
  );
}

function Row({
  c,
  total,
  eligible,
  router,
}: {
  c: ChapterIdentity;
  total: number | undefined;
  eligible: number | undefined;
  router: RouterState;
}) {
  const hasQuestions = (total ?? 0) > 0;
  return (
    <tr>
      <td className="t-mono t-xs nowrap">{c.chapter_code}</td>
      <td>
        <div className="t-xs">{c.chapter_name ?? <span className="muted">no name in either source</span>}</div>
        {c.aliases.length > 0 && (
          <div className="t-2xs muted" title={c.aliases.join(', ')}>
            + {c.aliases.length} alias code{c.aliases.length === 1 ? '' : 's'}: <span className="t-mono">{c.aliases.slice(0, 3).join(', ')}</span>
            {c.aliases.length > 3 && ` +${c.aliases.length - 3}`}
          </div>
        )}
      </td>
      <td>
        <Badge tone={RECON_TONE[c.reconciliation]}>{RECON_LABEL[c.reconciliation]}</Badge>
      </td>
      <td className="t-num">
        {total == null ? <span className="muted" title="This master code has no bank record at all">—</span> : fmt(total)}
      </td>
      <td className="t-num">{eligible == null ? <span className="muted">—</span> : fmt(eligible)}</td>
      <td className="t-xs muted" style={{ maxWidth: 380 }}>
        <span title={c.note}>{c.note}</span>
        {c.candidates && c.candidates.length > 0 && (
          <div className="t-2xs" style={{ marginTop: 2 }}>
            <ShieldAlert size={11} style={{ verticalAlign: -1 }} /> candidates:{' '}
            <span className="t-mono">{c.candidates.join(', ')}</span>
          </div>
        )}
        {c.duplicates.length > 0 && (
          <div className="t-2xs" style={{ marginTop: 2 }}>
            duplicate row{c.duplicates.length === 1 ? '' : 's'}:{' '}
            <span className="t-mono">{c.duplicates.map((d) => d.chapter_id).join(', ')}</span>
          </div>
        )}
      </td>
      <td className="t-right">
        {hasQuestions ? (
          <a className="btn btn-xs btn-ghost" href={router.href('chapter', { chapter: c.chapter_code })}>
            Open <ArrowUpRight size={12} />
          </a>
        ) : (
          <Tip text="No questions exist for this code, so there is no coverage page to open.">
            <span className="btn btn-xs btn-ghost is-disabled" aria-disabled>
              Empty
            </span>
          </Tip>
        )}
      </td>
    </tr>
  );
}

/** Small horizontal meter reused by Data Quality for defect density. */
export function Density({ value, max }: { value: number; max: number }) {
  return <Bar value={value} max={max || 1} />;
}
