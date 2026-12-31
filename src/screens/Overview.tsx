import { useMemo, useState } from 'react';
import { ArrowRight, BookOpen, Download, FileSpreadsheet, ShieldAlert, SlidersHorizontal, TriangleAlert } from 'lucide-react';
import { useData } from '../data/DataProvider';
import { filterGaps, type CoverageGap } from '../lib/coverage';
import { subjectLabel } from '../lib/normalize';
import { Distribution, STATUS_COLORS, STATUS_LABELS, StackedBar, StatusRows } from '../components/charts';
import {
  Bar,
  Badge,
  EmptyState,
  ErrorState,
  Loading,
  Panel,
  Severity,
  StatStrip,
  Tip,
  dateShort,
  fmt,
  pct,
} from '../components/ui';
import { EligibilitySection } from '../components/Eligibility';
import { useSufficiency } from '../data/SufficiencyProvider';
import type { RouterState } from '../router';
import type { Scope } from '../App';

export function Overview({ router, scope }: { router: RouterState; scope: Scope }) {
  const { bank, views, coverage, dataset, booting, fatal, load, eligibility, generatedAt, bankLastUpdated, ready } = useData();
  const { report: sufficiency } = useSufficiency();
  const [drill, setDrill] = useState<'gapKind' | 'subject' | 'type'>('gapKind');

  const scopedSummary = useMemo(
    () => bank.summary.filter((r) => (scope.subject ? r.subject_code === scope.subject : true) && (scope.klass ? String(r.class) === scope.klass : true)),
    [bank.summary, scope],
  );

  const totals = useMemo(() => {
    const total = scopedSummary.reduce((a, r) => a + (r.total ?? 0), 0);
    const withAnswer = scopedSummary.reduce((a, r) => a + (r.with_answer ?? 0), 0);
    const usable = scopedSummary.reduce((a, r) => a + (r.usable ?? 0), 0);
    const chapters = new Set(scopedSummary.map((r) => r.chapter_code)).size;
    return { total, withAnswer, usable, chapters, unusable: Math.max(0, total - usable) };
  }, [scopedSummary]);

  const bankstats = useMemo(
    () => bank.bankstats.filter((r) => (scope.subject ? r.subject_code === scope.subject : true) && (scope.klass ? String(r.class) === scope.klass : true)),
    [bank.bankstats, scope],
  );

  const reviewCount = bankstats.reduce((a, r) => a + (r.needs_review ?? 0), 0);
  const missingAnswer = bankstats.reduce((a, r) => a + (r.missing_answer ?? 0), 0);

  const scopedGaps = useMemo<CoverageGap[]>(() => {
    if (!coverage) return [];
    return filterGaps(coverage.gaps, { subject: scope.subject, klass: scope.klass });
  }, [coverage, scope]);

  const scopedReports = useMemo(
    () =>
      (coverage?.reports ?? []).filter(
        (r) => (scope.subject ? r.identity.subject_code === scope.subject : true) && (scope.klass ? r.identity.klass === scope.klass : true),
      ),
    [coverage, scope],
  );

  const requirements = scopedReports.flatMap((r) => r.requirements);
  const considered = requirements.filter((r) => r.status !== 'unresolved' && r.status !== 'not_applicable');
  const fulfilment = considered.length
    ? Math.round((considered.filter((r) => r.status === 'fulfilled').length / considered.length) * 1000) / 10
    : null;
  const unresolved = requirements.filter((r) => r.status === 'unresolved').length;

  const subjectDist = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of bank.summary) m.set(r.subject_code ?? 'unknown', (m.get(r.subject_code ?? 'unknown') ?? 0) + (r.usable ?? 0));
    return [...m.entries()]
      .map(([k, v]) => ({ label: subjectLabel(k), value: v, href: k }))
      .sort((a, b) => b.value - a.value);
  }, [bank.summary]);

  const chapterDist = useMemo(() => {
    const m = new Map<string, { label: string; value: number; code: string }>();
    for (const r of bank.summary) {
      const cur = m.get(r.chapter_code) ?? { label: r.chapter, value: 0, code: r.chapter_code };
      cur.value += r.usable ?? 0;
      m.set(r.chapter_code, cur);
    }
    return [...m.values()]
      .filter((x) => x.value === 0 || scope.subject)
      .sort((a, b) => a.value - b.value)
      .slice(0, 12)
      .map((x) => ({ label: x.label, value: x.value }));
  }, [bank.summary, scope.subject]);

  const typeDist = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of bank.capacity) {
      if (scope.subject && c.subject_code !== scope.subject) continue;
      if (scope.klass && String(c.class) !== scope.klass) continue;
      m.set(c.question_type, (m.get(c.question_type) ?? 0) + (c.usable ?? 0));
    }
    return [...m.entries()].map(([k, v]) => ({ label: k, value: v })).sort((a, b) => b.value - a.value);
  }, [bank.capacity, scope]);

  const inventoryBySubject = useMemo(() => {
    const m = new Map<string, number>();
    for (const g of coverage?.inventoryGaps ?? []) {
      if (scope.subject && g.subject_code !== scope.subject) continue;
      if (scope.klass && g.class !== scope.klass) continue;
      m.set(g.subject_code ?? 'unknown', (m.get(g.subject_code ?? 'unknown') ?? 0) + 1);
    }
    return [...m.entries()].map(([k, v]) => ({ label: subjectLabel(k), value: v, href: k })).sort((a, b) => b.value - a.value);
  }, [coverage, scope]);

  const gapKindDist = useMemo(() => {
    const m = new Map<string, number>();
    for (const g of scopedGaps) m.set(g.kind, (m.get(g.kind) ?? 0) + 1);
    const labels: Record<string, string> = {
      missing_questions: 'Missing questions',
      existing_but_ineligible: 'Existing but ineligible',
      mapping_verification: 'Needs mapping verification',
      inventory_depth: 'Inventory depth shortfall',
    };
    for (const g of coverage?.inventoryGaps ?? []) {
      if (scope.subject && g.subject_code !== scope.subject) continue;
      if (scope.klass && g.class !== scope.klass) continue;
      m.set('inventory_depth', (m.get('inventory_depth') ?? 0) + 1);
    }
    return [...m.entries()].map(([k, v]) => ({ label: labels[k] ?? k, value: v })).sort((a, b) => b.value - a.value);
  }, [scopedGaps, coverage, scope]);

  const severitySegments = [
    { key: 'critical', label: 'Critical', value: scopedGaps.filter((g) => g.severity === 'critical').length, color: 'var(--sev-critical)' },
    { key: 'high', label: 'High', value: scopedGaps.filter((g) => g.severity === 'high').length, color: 'var(--sev-high)' },
    { key: 'medium', label: 'Medium', value: scopedGaps.filter((g) => g.severity === 'medium').length, color: 'var(--sev-medium)' },
    { key: 'low', label: 'Low', value: scopedGaps.filter((g) => g.severity === 'low').length, color: 'var(--sev-low)' },
  ];

  const sectionRows = useMemo(() => {
    const sections = new Map<string, { label: string; total: number; counts: Record<string, number> }>();
    for (const r of requirements) {
      const key = r.section ?? 'Unsectioned';
      const row = sections.get(key) ?? { label: key, total: 0, counts: {} };
      row.total += 1;
      row.counts[r.status] = (row.counts[r.status] ?? 0) + 1;
      sections.set(key, row);
    }
    return [...sections.values()].sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
  }, [requirements]);

  const worstBlueprints = [...scopedReports]
    .filter((r) => r.fulfilment.fulfilment_pct != null)
    .sort((a, b) => (a.fulfilment.fulfilment_pct ?? 0) - (b.fulfilment.fulfilment_pct ?? 0))
    .slice(0, 6);

  /* ---- classification coverage (all statuses, all chapters) ---------- */
  const cls = dataset.summary;
  const worstChapters = useMemo(
    () =>
      [...dataset.coverage]
        .filter((c) => !c.empty && c.rollup.not_met > 0)
        .sort((a, b) => (b.rollup.worst_gap ?? 0) - (a.rollup.worst_gap ?? 0) || a.total - b.total)
        .slice(0, 8),
    [dataset.coverage],
  );
  const emptyChapters = useMemo(() => dataset.coverage.filter((c) => c.empty), [dataset.coverage]);
  const gapKindTotals = useMemo(() => {
    const m = new Map<string, number>();
    for (const g of dataset.gaps) m.set(g.gap_kind, (m.get(g.gap_kind) ?? 0) + 1);
    const labels: Record<string, string> = {
      empty_chapter: 'Chapter with zero questions',
      sparse_chapter: 'Chapter below minimum total',
      difficulty: 'Difficulty below target',
      question_type: 'Question type below target',
      cognitive: 'Cognitive level below target',
      pair: 'Type × cognitive below target',
      subtopic_empty: 'Subtopic with no questions',
      unclassified: 'Unclassified metadata',
    };
    return [...m.entries()].map(([k, v]) => ({ label: labels[k] ?? k, value: v })).sort((a, b) => b.value - a.value);
  }, [dataset.gaps]);
  const difficultyTotals = useMemo(() => {
    const m = new Map<string, { current: number; target: number | null; met: number; short: number }>();
    for (const ch of dataset.coverage) {
      for (const d of ch.difficulty) {
        const cur = m.get(d.category) ?? { current: 0, target: d.evaluation.target, met: 0, short: 0 };
        cur.current += d.current;
        if (d.evaluation.state === 'met') cur.met += 1;
        if (d.evaluation.state === 'not_met') cur.short += 1;
        m.set(d.category, cur);
      }
    }
    return [...m.entries()];
  }, [dataset.coverage]);

  if (!ready && booting) {
    return (
      <div className="page stack">
        <Loading label="Reading the question bank and blueprints" rows={6} />
      </div>
    );
  }

  if (fatal && !coverage) {
    return (
      <div className="page">
        <ErrorState
          title="The coverage backend did not answer"
          message={fatal.message}
          onRetry={() => void load({ force: true })}
          kind={fatal.kind}
        />
      </div>
    );
  }

  return (
    <div className="page stack">
      <header className="stack" style={{ gap: 6 }}>
        <h1 className="t-title">Question bank coverage</h1>
        <p className="t-sm muted" style={{ maxWidth: '84ch' }}>
          Every question in the bank, whatever its approval status, classified by chapter. Start from a chapter to see
          its difficulty, question-type, cognitive-level and subtopic coverage, then follow any number into the exact
          questions behind it. Generated {dateShort(generatedAt)} from{' '}
          <span className="t-mono">{bankLastUpdated ?? 'unknown bank timestamp'}</span>.
          {scope.subject || scope.klass ? (
            <>
              {' '}
              The blueprint panels below are scoped to{' '}
              <strong>{scope.subject ? subjectLabel(scope.subject) : `Class ${scope.klass}`}</strong>.{' '}
              <a href={router.href('overview')}>Clear scope</a>
            </>
          ) : null}
        </p>
      </header>

      <StatStrip
        items={[
          { label: 'Questions (all statuses)', value: fmt(cls.questions), note: `${fmt(cls.eligible)} eligible · rejected and staged included` },
          { label: 'Chapters', value: fmt(cls.chapters), note: cls.chapters_empty ? `${fmt(cls.chapters_empty)} with zero questions` : 'every chapter holds questions' },
          { label: 'Chapters meeting every target', value: fmt(cls.chapters_complete), tone: 'ok', help: 'A chapter is complete only when difficulty, question-type and cognitive targets (where configured) are all met.' },
          { label: 'Chapters below target', value: fmt(cls.chapters_incomplete), tone: 'warn' },
          { label: 'Classification gaps', value: fmt(cls.gaps), note: 'see the gap report', tone: cls.gaps ? 'warn' : 'ok' },
          { label: 'Dimensions unconfigured', value: fmt(cls.dimension_unconfigured), note: 'never scored as zero', help: 'Dimensions with no target configured are reported as unconfigured, not as gaps.' },
        ]}
      />

      <div className="ov-grid-2">
        <Panel
          title="Where to start"
          help="The inspection path. Each step is a real screen; no metric is a dead end."
        >
          <div className="stack" style={{ gap: 10 }}>
            <a className="cta-row" href="#/chapters">
              <span className="cta-icon"><BookOpen size={15} /></span>
              <span>
                <strong className="t-sm">Chapters</strong>
                <span className="t-2xs muted" style={{ display: 'block' }}>
                  All {fmt(cls.chapters)} chapters including zero-question ones, with Easy / Medium / Hard and targets.
                </span>
              </span>
              <ArrowRight size={13} />
            </a>
            <a className="cta-row" href="#/gapreport">
              <span className="cta-icon"><TriangleAlert size={15} /></span>
              <span>
                <strong className="t-sm">Coverage gap report</strong>
                <span className="t-2xs muted" style={{ display: 'block' }}>
                  {fmt(cls.gaps)} gaps by dimension and classification, each one clickable through to its questions.
                </span>
              </span>
              <ArrowRight size={13} />
            </a>
            <a className="cta-row" href="#/reports">
              <span className="cta-icon"><FileSpreadsheet size={15} /></span>
              <span>
                <strong className="t-sm">Reports</strong>
                <span className="t-2xs muted" style={{ display: 'block' }}>
                  Nine CSV / Excel reports — chapter coverage, each dimension, the matrix, the inventory, data quality and ineligibility reasons.
                </span>
              </span>
              <ArrowRight size={13} />
            </a>
            <a className="cta-row" href="#/targets">
              <span className="cta-icon"><SlidersHorizontal size={15} /></span>
              <span>
                <strong className="t-sm">Targets</strong>
                <span className="t-2xs muted" style={{ display: 'block' }}>
                  Difficulty, type, cognitive, type × cognitive and subtopic targets in one place. {fmt(cls.dimension_unconfigured)} currently
                  unconfigured.
                </span>
              </span>
              <ArrowRight size={13} />
            </a>
          </div>
        </Panel>

        <Panel
          title="Difficulty coverage across the bank"
          help="Totals per level, and how many chapters meet the configured target per level."
        >
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Level</th>
                  <th className="num">Questions</th>
                  <th className="num">Target</th>
                  <th className="num">Chapters met</th>
                  <th className="num">Chapters short</th>
                </tr>
              </thead>
              <tbody>
                {difficultyTotals.map(([level, v]) => (
                  <tr key={level}>
                    <td className="strong">{level}</td>
                    <td className="num">
                      <a className="drill" href={`#/bank?difficulty=${encodeURIComponent(level)}`}>
                        {fmt(v.current)}
                      </a>
                    </td>
                    <td className="num">{v.target ?? <span className="muted">not configured</span>}</td>
                    <td className="num">{fmt(v.met)}</td>
                    <td className="num">{v.short ? <Badge tone="warn">{fmt(v.short)}</Badge> : '0'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>

      <EligibilitySection
        totals={dataset.eligibilityTotals}
        rows={dataset.eligibility}
        flags={dataset.eligibilityFlags}
        crossCheck={dataset.needsReviewCrossCheck}
        router={router}
      />

      <div className="ov-grid-2">
        <Panel
          title="Chapters furthest from their targets"
          help="Ranked by the largest single dimension shortfall, so a chapter with a big total cannot hide one critical classification gap."
          actions={
            <a className="btn btn-sm btn-ghost" href="#/chapters">
              All chapters
            </a>
          }
        >
          {worstChapters.length === 0 ? (
            <EmptyState title="Every chapter meets its configured targets" body="Nothing to fix at chapter level. Individual cells may still be thin — open a chapter to inspect." />
          ) : (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Chapter</th>
                    <th className="num">Questions</th>
                    <th className="num">Dimensions met</th>
                    <th className="num">Largest gap</th>
                  </tr>
                </thead>
                <tbody>
                  {worstChapters.map((c) => (
                    <tr key={c.chapter_code}>
                      <td>
                        <a className="linkish t-xs" href={`#/chapter?chapter=${c.chapter_code}`}>
                          {c.chapter ?? c.chapter_code}
                        </a>
                        <div className="t-2xs muted t-mono">{c.chapter_code}</div>
                      </td>
                      <td className="num">
                        <a className="drill" href={`#/bank?chapter=${c.chapter_code}`}>
                          {fmt(c.total)}
                        </a>
                      </td>
                      <td className="num">
                        {fmt(c.rollup.met)}/{fmt(c.rollup.met + c.rollup.not_met)}
                      </td>
                      <td className="num">
                        <strong className="t-num">{fmt(c.rollup.worst_gap ?? 0)}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        {/*
          Part 7 of the upgrade keeps a dedicated Gaps in Database section on the Overview, and
          deliberately does not clutter it with individual combinations. It shows the classes with
          their counts and hands off to the drill-down, where combination detail belongs.
        */}
        <Panel
          title="Gaps in Database"
          help="Quantitative sufficiency computed from every question in the bank, at the grain questions are generated: chapter × type × marks × cognitive × difficulty. Class → Subject to drill in."
          actions={
            <a className="btn btn-sm btn-ghost" href="#/gaps-database">
              Open drill-down <ArrowRight size={12} />
            </a>
          }
        >
          {!sufficiency ? (
            <p className="t-xs muted">Sufficiency is still computing…</p>
          ) : (
            <>
              <StatStrip
                items={[
                  { label: 'Approved deficit', value: fmt(sufficiency.totals.remaining_deficit), tone: 'bad', note: 'questions to generate', help: 'Questions missing in total, summed per cell. This is the number that falls as uploads arrive.' },
                  { label: 'Required', value: fmt(sufficiency.totals.required), note: 'sum of applicable floors' },
                  { label: 'Combined gaps', value: fmt(sufficiency.totals.combined_gaps), tone: 'warn', note: 'dimensional cells below target', help: 'A count of cells still short — not of missing questions. A cell closes only when its whole shortfall is filled, so this moves much more slowly than the Approved deficit.' },
                  { label: 'Chapters below floor', value: fmt(sufficiency.totals.chapters_below), note: `of ${fmt(sufficiency.totals.chapters)} chapters` },
                  { label: 'Pending review', value: fmt(sufficiency.totals.pending_reviews), note: 'applicability undecided', tone: 'warn' },
                ]}
              />
              <div className="stack" style={{ gap: 2, marginTop: 12 }}>
                {['10', '11', '12'].map((klass) => {
                  const subs = sufficiency.subjects.filter((s) => s.class === klass);
                  if (subs.length === 0) return null;
                  const deficit = subs.reduce((a, s) => a + s.totals.remaining_deficit, 0);
                  const chapters = subs.reduce((a, s) => a + s.totals.chapters, 0);
                  return (
                    <div key={klass}>
                      <div className="row" style={{ gap: 8, padding: '8px 2px 4px', borderBottom: '1px solid var(--line)' }}>
                        <strong className="t-xs">Class {klass}</strong>
                        <span className="t-2xs muted">
                          {subs.length} subject{subs.length === 1 ? '' : 's'} · {chapters} chapters
                        </span>
                        <span className="grow" />
                        <span className="t-2xs muted">deficit</span>
                        <strong className="t-xs" style={{ color: deficit > 0 ? 'var(--sev-critical)' : 'var(--ok)' }}>{fmt(deficit)}</strong>
                      </div>
                      <div className="row wrap" style={{ gap: 6, padding: '8px 2px' }}>
                        {subs
                          .sort((a, b) => b.totals.remaining_deficit - a.totals.remaining_deficit)
                          .map((s) => (
                            <a
                              key={s.subject_code}
                              className="btn btn-xs btn-ghost"
                              href={`#/gaps-database?class=${encodeURIComponent(s.class)}&subject=${encodeURIComponent(s.subject_code)}`}
                            >
                              {subjectLabel(s.subject_code).split('·')[0].trim()}
                              <span className="t-2xs muted" style={{ marginLeft: 5 }}>{fmt(s.totals.remaining_deficit)}</span>
                            </a>
                          ))}
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="t-2xs muted" style={{ marginTop: 8 }}>
                {fmt(sufficiency.totals.not_applicable)} combinations are Not Applicable and never counted as gaps.{' '}
                {fmt(sufficiency.totals.target_undefined)} are applicable with no target configured (Target Not Defined).
              </p>
            </>
          )}
        </Panel>

        <Panel
          title="Gaps by kind"
          help="Counts of every rule that failed. Classification gaps only — blueprint fulfilment is measured separately, below."
        >
          {gapKindTotals.length === 0 ? (
            <EmptyState title="No classification gaps recorded" />
          ) : (
            <Distribution data={gapKindTotals} onSelect={() => router.navigate('gapreport')} />
          )}
          {emptyChapters.length > 0 && (
            <div className="banner banner-warn" style={{ marginTop: 12 }}>
              <TriangleAlert size={14} style={{ marginTop: 2 }} />
              <div className="t-xs">
                {fmt(emptyChapters.length)} chapter{emptyChapters.length === 1 ? '' : 's'} hold no questions at all and are kept visible:{' '}
                {emptyChapters.slice(0, 4).map((c, i) => (
                  <span key={c.chapter_code}>
                    {i > 0 ? ', ' : ''}
                    <a className="linkish" href={`#/chapter?chapter=${c.chapter_code}`}>
                      {c.chapter ?? c.chapter_code}
                    </a>
                  </span>
                ))}
                {emptyChapters.length > 4 ? ` and ${emptyChapters.length - 4} more` : ''}.
              </div>
            </div>
          )}
        </Panel>
      </div>

      <Panel
        title="Blueprint fulfilment (a separate measure)"
        help="The panels below use the blueprint engine, unchanged. They answer “is every authored blueprint slot served?”, which is not the same question as classification coverage above."
        actions={
          <a className="btn btn-sm btn-ghost" href={router.href('gaps')}>
            Blueprint worklist
          </a>
        }
      >
        <StatStrip
          items={[
            { label: 'Blueprints in scope', value: fmt(scopedReports.length), note: `${fmt(requirements.length)} requirements` },
            {
              label: 'Fulfilment',
              value: fulfilment == null ? '—' : pct(fulfilment),
              note: `${fmt(considered.length)} measurable · ${fmt(unresolved)} unresolved`,
              help: 'Fulfilled requirements ÷ measurable requirements. Unresolved requirements (canonical id not in the bank) are excluded from the denominator and reported separately — they are not counted as failures.',
              tone: fulfilment == null ? 'default' : fulfilment < 25 ? 'bad' : fulfilment < 60 ? 'warn' : 'ok',
            },
            {
              label: 'Blueprint gaps',
              value: fmt(scopedGaps.length),
              note: `${fmt(scopedGaps.filter((g) => g.severity === 'critical').length)} critical`,
              tone: scopedGaps.length ? 'bad' : 'ok',
            },
          ]}
        />
      </Panel>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.35fr) minmax(0, 1fr)', gap: 'var(--sp-5)', alignItems: 'start' }} className="ov-grid">
        <Panel
          title="What needs work"
          help="Four different problems, kept separate: nothing in the bank, rows present but ineligible, an unresolvable canonical id, and a shortfall against the backend inventory policy."
          actions={
            <div className="seg" role="group" aria-label="Breakdown">
              <button aria-pressed={drill === 'gapKind'} onClick={() => setDrill('gapKind')} type="button">
                By cause
              </button>
              <button aria-pressed={drill === 'subject'} onClick={() => setDrill('subject')} type="button">
                By subject
              </button>
              <button aria-pressed={drill === 'type'} onClick={() => setDrill('type')} type="button">
                Bank by type
              </button>
            </div>
          }
        >
          {drill === 'gapKind' && <Distribution data={gapKindDist} onSelect={() => router.navigate('gaps')} />}
          {drill === 'subject' && (
            <div className="stack" style={{ gap: 14 }}>
              <Distribution data={subjectDist} onSelect={(d) => router.setParam('subject', d.href)} />
              <div>
                <div className="t-2xs muted" style={{ marginBottom: 6 }}>
                  Inventory-policy shortfalls by subject (a separate workstream, not blueprint coverage)
                </div>
                <Distribution
                  data={inventoryBySubject}
                  barColor="var(--c8)"
                  onSelect={(d) => router.setParam('subject', d.href)}
                />
              </div>
            </div>
          )}
          {drill === 'type' && <Distribution data={typeDist} />}
          <div style={{ marginTop: 'var(--sp-5)' }}>
            <StackedBar
              segments={severitySegments}
              label={`${fmt(scopedGaps.length)} blueprint gap records by severity (inventory shortfalls are not severity-scored)`}
            />
          </div>
          <div className="row" style={{ marginTop: 'var(--sp-4)' }}>
            <a className="btn btn-sm" href={router.href('gaps')}>
              Open the gap worklist <ArrowRight size={13} />
            </a>
          </div>
        </Panel>

        <Panel
          title="Blueprint fulfilment by section"
          help="One bar per examination section, split by requirement status. Sections with unresolved requirements are visible rather than silently dropped."
        >
          {sectionRows.length ? (
            <StatusRows
              rows={sectionRows}
              statuses={(['fulfilled', 'partial', 'not_fulfilled', 'unresolved'] as const).map((k) => ({
                key: k,
                label: STATUS_LABELS[k],
                color: STATUS_COLORS[k],
              }))}
            />
          ) : (
            <EmptyState title="No requirements in this scope" body="Change the scope selector to see blueprint fulfilment." />
          )}
        </Panel>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.35fr) minmax(0, 1fr)', gap: 'var(--sp-5)', alignItems: 'start' }} className="ov-grid">
        <Panel
          title="Weakest chapters by eligible inventory"
          help="Chapters with the fewest usable questions in the current scope. A zero means nothing eligible exists, which is the first thing to act on."
          actions={
            chapterDist.every((d) => d.value === 0) ? (
              <Badge tone="bad">every chapter in scope has 0 eligible</Badge>
            ) : null
          }
        >
          <Distribution
            data={chapterDist}
            barColor="var(--c2)"
            valueFormat={(n) => fmt(n)}
            onSelect={(d) => {
              const row = bank.summary.find((r) => r.chapter === d.label);
              if (row) router.setParam('chapter', row.chapter_code);
            }}
          />
        </Panel>

        <Panel
          title="Blueprints furthest from fulfilment"
          actions={
            <a className="btn btn-sm btn-ghost" href={router.href('blueprints')}>
              All blueprints
            </a>
          }
        >
          {worstBlueprints.length === 0 ? (
            <EmptyState title="No measurable blueprints" body="Every blueprint in scope has unresolved identifiers; see the mapping warnings on each blueprint." icon={<ShieldAlert size={16} />} />
          ) : (
            <div className="stack" style={{ gap: 12 }}>
              {worstBlueprints.map((r) => (
                <div key={r.blueprint.blueprint_id}>
                  <div className="row-between" style={{ marginBottom: 4 }}>
                    <a className="t-xs linkish truncate" href={router.href('blueprints', { bp: r.blueprint.blueprint_id })} style={{ maxWidth: '70%' }}>
                      {r.blueprint.blueprint_id}
                    </a>
                    <span className="t-2xs muted nowrap">
                      {fmt(r.fulfilment.fulfilled)}/{fmt(r.fulfilment.requirements - r.fulfilment.unresolved)} ·{' '}
                      {r.fulfilment.fulfilment_pct == null ? '—' : pct(r.fulfilment.fulfilment_pct)}
                    </span>
                  </div>
                  <Bar
                    value={r.fulfilment.fulfilled}
                    max={Math.max(1, r.fulfilment.requirements - r.fulfilment.unresolved)}
                    tone={(r.fulfilment.fulfilment_pct ?? 0) < 25 ? 'bad' : (r.fulfilment.fulfilment_pct ?? 0) < 60 ? 'warn' : undefined}
                  />
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>

      <Panel
        title="Gap worklist export"
        help="CSV, Excel and JSON generated from exactly the same records the dashboard is counting."
        actions={
          <>
            <a className="btn btn-sm" href={router.href('gaps')}>
              <Download size={13} /> Open export controls
            </a>
          </>
        }
      >
        <div className="row wrap" style={{ gap: 'var(--sp-6)' }}>
          <div>
            <div className="t-2xs muted">Records ready</div>
            <div className="t-num-lg">{fmt(scopedGaps.length)}</div>
          </div>
          <div>
            <div className="t-2xs muted">Critical</div>
            <div className="t-num-lg" style={{ color: 'var(--sev-critical)' }}>{fmt(scopedGaps.filter((g) => g.severity === 'critical').length)}</div>
          </div>
          <div>
            <div className="t-2xs muted">Subjects affected</div>
            <div className="t-num-lg">{fmt(new Set(scopedGaps.map((g) => g.subject_code)).size)}</div>
          </div>
          <div>
            <div className="t-2xs muted">Marks at risk</div>
            <div className="t-num-lg">{fmt(scopedGaps.reduce((a, g) => a + (g.target_marks ?? 0) * (g.gap_qty ?? 1), 0))}</div>
          </div>
          <div className="grow" />
          <div className="t-xs muted" style={{ maxWidth: '38ch' }}>
            <Tip text="The worklist carries ids, blueprint references, source row numbers, internal-choice relationships and structural instructions.">
              <span>The Excel export includes a Gap Summary, a Gap Worklist and Production Instructions sheet.</span>
            </Tip>
          </div>
        </div>
      </Panel>

      <Panel title="Bank integrity" help="Counts from the backend's own bank statistics. These are data-quality signals, not coverage results.">
        {views.bankstats?.status === 'error' ? (
          <ErrorState message={views.bankstats.error ?? 'unavailable'} onRetry={() => void load({ force: true })} />
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Subject</th>
                  <th>Class</th>
                  <th className="num">Raw versions</th>
                  <th className="num">Logical questions</th>
                  <th className="num">Eligible</th>
                  <th className="num">Needs review</th>
                  <th className="num">Missing answer</th>
                  <th className="num">Diagram gaps</th>
                  <th>Last updated</th>
                </tr>
              </thead>
              <tbody>
                {bankstats.map((r) => (
                  <tr key={`${r.subject_code}-${r.class}`}>
                    <td>
                      <span className="strong">{subjectLabel(r.subject_code)}</span>
                    </td>
                    <td>{r.class ?? '—'}</td>
                    <td className="num">{fmt(r.raw_versions)}</td>
                    <td className="num">{fmt(r.logical_questions)}</td>
                    <td className="num">
                      {r.eligible_questions === 0 ? <span className="zero">{fmt(0)}</span> : fmt(r.eligible_questions)}
                    </td>
                    <td className="num">{r.needs_review ? <Badge tone="warn">{fmt(r.needs_review)}</Badge> : '0'}</td>
                    <td className="num">{fmt(r.missing_answer)}</td>
                    <td className="num">{fmt(r.diagrams_missing)}</td>
                    <td className="tight">{dateShort(r.last_updated)}</td>
                  </tr>
                ))}
                {bankstats.length === 0 && (
                  <tr>
                    <td colSpan={9}>
                      <EmptyState title="No bank statistics in this scope" />
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <style>{`
        @media (max-width: 1080px) {
          .ov-grid { grid-template-columns: minmax(0, 1fr) !important; }
        }
      `}</style>
    </div>
  );
}

export function SeverityLegend() {
  return (
    <div className="legend">
      {(['critical', 'high', 'medium', 'low'] as const).map((s) => (
        <span className="legend-item" key={s}>
          <Severity value={s} />
        </span>
      ))}
    </div>
  );
}
