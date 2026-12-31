/**
 * Sufficiency screens (brief Part 7).
 *
 *   #/gaps-database                 Class -> Subject tree, retained "Gaps in Database" section
 *   #/gaps-database?class=11&subject=11-PHY
 *                                   Subject page: counts, deficits, dimension gaps, workbook
 *   ...&chapter=11-PHY-03           Chapter drill-down: missing combinations + their prompts
 *
 * The overview deliberately does NOT list individual combinations — only classes and subjects with
 * their counts. Combination-level detail lives two clicks in, where it is useful.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Layers,
  Loader2,
  TriangleAlert,
} from 'lucide-react';
import { Badge, Panel, StatStrip, Tip, fmt, pct, EmptyState, ErrorState, Loading } from '../components/ui';
import { useSufficiency } from '../data/SufficiencyProvider';
import { useRouter } from '../router';
import { subjectLabel } from '../lib/normalize';
import { APPLICABILITY_LABEL, EVIDENCE_LABEL } from '../lib/applicability';
import { COGNITIVE_LABEL, COGNITIVE_SHORT, TYPE_LABEL, describeKey, type QuestionType } from '../lib/policy';
import type { ChapterSufficiency, GapCell, SubjectSufficiency } from '../lib/sufficiency';
import { buildChapterPrompts, subjectConfigFromEvidence, type ChapterPromptBundle } from '../lib/prompts';
import { buildSubjectWorkbook, workbookFilename } from '../export/subjectWorkbook';
import { downloadBlob } from '../lib/download';

/* ------------------------------------------------------------------ shared bits */

/**
 * The bare subject word. `subjectLabel` returns e.g. "Physics · Class 11", and these screens already
 * live inside a Class heading, so the suffix is dropped to avoid "Class 11 · Physics · Class 11".
 */
function subjectName(code: string): string {
  return subjectLabel(code).split('·')[0].replace(/\([^)]*\)/g, '').trim() || code;
}

function StateBadge({ state }: { state: string }) {
  const tone = state === 'applicable' ? 'ok' : state === 'not_applicable' ? 'neutral' : 'warn';
  return <Badge tone={tone}>{APPLICABILITY_LABEL[state as keyof typeof APPLICABILITY_LABEL] ?? state}</Badge>;
}

function PriorityBadge({ p }: { p: string }) {
  if (p === '—') return <span className="muted">—</span>;
  const tone = p === 'P1' ? 'bad' : p === 'P2' ? 'warn' : 'neutral';
  return <Badge tone={tone as 'bad' | 'warn' | 'neutral'}>{p}</Badge>;
}

/** Small horizontal meter: approved against target. */
function Meter({ approved, required }: { approved: number; required: number | null }) {
  if (required == null) return <span className="t-2xs muted">no target</span>;
  const pctVal = required === 0 ? 100 : Math.min(100, (approved / required) * 100);
  const tone = pctVal >= 100 ? 'var(--ok)' : pctVal >= 50 ? 'var(--sev-high)' : 'var(--sev-critical)';
  return (
    <div className="row" style={{ gap: 6, alignItems: 'center', minWidth: 96 }}>
      <div style={{ flex: 1, height: 6, background: 'var(--line)', borderRadius: 3, overflow: 'hidden' }}>
        <div style={{ width: `${pctVal}%`, height: '100%', background: tone }} />
      </div>
      <span className="t-2xs muted nowrap">{pct(pctVal)}</span>
    </div>
  );
}

/* ------------------------------------------------------------------ class → subject tree */

export function GapsInDatabase({ router }: { router: ReturnType<typeof useRouter> }) {
  const { report, loading, error, origin, reload } = useSufficiency();
  const klass = router.params.get('class');
  const subject = router.params.get('subject');
  const chapter = router.params.get('chapter');

  if (loading) return <Loading label="Computing sufficiency from the question bank" rows={6} />;
  if (error) return <ErrorState title="Sufficiency data unavailable" message={error} onRetry={reload} />;
  if (!report) return <EmptyState title="No data" body="The coverage aggregate has not been built." />;

  if (klass && subject) {
    const s = report.subjects.find((x) => x.class === klass && x.subject_code === subject);
    if (!s) {
      return (
        <EmptyState
          title="Subject not found"
          body={`No subject ${subject} in class ${klass}.`}
          action={<a className="btn btn-sm" href="#/gaps-database">Back to all subjects</a>}
        />
      );
    }
    if (chapter) return <ChapterDrill subject={s} chapterCode={chapter} router={router} />;
    return <SubjectPage subject={s} router={router} origin={origin} />;
  }

  return <ClassTree report={report} origin={origin} />;
}

function ClassTree({ report, origin }: { report: NonNullable<ReturnType<typeof useSufficiency>['report']>; origin: { aggregate: string; evidence: string } | null }) {
  const classes = useMemo(() => {
    const byClass = new Map<string, SubjectSufficiency[]>();
    for (const s of report.subjects) {
      if (!byClass.has(s.class)) byClass.set(s.class, []);
      byClass.get(s.class)!.push(s);
    }
    return [...byClass.entries()].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));
  }, [report]);

  const t = report.totals;

  return (
    <div className="stack" style={{ gap: 16 }}>
      <Panel
        title="Gaps in Database"
        help="Every figure here is computed from the full question bank, at the grain questions are actually generated: chapter × type × marks × cognitive level × difficulty. Only combinations judged Applicable create a deficit."
        actions={
          <a className="btn btn-sm btn-ghost" href="#/targets">
            <Layers size={13} /> Coverage policy
          </a>
        }
      >
        <StatStrip
          items={[
            { label: 'Chapters', value: fmt(t.chapters), note: `${t.chapters_meeting} meeting floor · ${t.chapters_below} below` },
            { label: 'Approved questions', value: fmt(t.approved), note: 'usable inventory' },
            { label: 'Required', value: fmt(t.required), note: 'sum of applicable floors', help: 'Requirements are summed at pair grain, then split across cognitive levels. The split may legitimately exceed the floor when the per-level minimum demands it.' },
            { label: 'Approved deficit', value: fmt(t.remaining_deficit), tone: 'bad', note: 'questions to generate', help: 'How many questions are missing in total, summed cell by cell at the grain chapter × type × marks × difficulty. Surplus in one cell never offsets a shortfall in another, so a chapter can hold more approved questions than its requirement and still show a deficit.' },
            { label: 'Combined gaps', value: fmt(t.combined_gaps), note: 'applicable cells below target', tone: 'warn', help: 'A count of cells still below target — not a count of missing questions. A cell leaves this list only when its entire shortfall is filled, so a small upload lowers the Approved deficit while this number stays put. Divide the deficit by this count for the average questions each open cell still needs.' },
            { label: 'Pending review', value: fmt(t.pending_reviews), note: 'applicability undecided', tone: 'warn', help: 'Combinations with no blueprint, bank or exam-structure evidence. Excluded from deficits until a reviewer rules on them.' },
          ]}
        />
        <p className="t-2xs muted" style={{ marginTop: 10 }}>
          Aggregate {origin?.aggregate ?? 'unknown'} · blueprint evidence {origin?.evidence ?? 'unknown'} · {fmt(report.integrity.cell_total)} question rows folded into cells ·
          approved {fmt(report.integrity.approved)} + staged {fmt(report.integrity.staged)} = {fmt(report.integrity.cell_total)}.
        </p>
      </Panel>

      {classes.map(([klass, subjects]) => {
        const clsTotals = subjects.reduce(
          (a, s) => ({
            deficit: a.deficit + s.totals.remaining_deficit,
            chapters: a.chapters + s.totals.chapters,
            below: a.below + s.totals.chapters_below,
            approved: a.approved + s.totals.approved,
            pending: a.pending + s.totals.pending_reviews,
          }),
          { deficit: 0, chapters: 0, below: 0, approved: 0, pending: 0 },
        );
        return (
          <Panel
            key={klass}
            title={`Class ${klass}`}
            aside={
              <div className="t-2xs muted">
                {subjects.length} subject{subjects.length === 1 ? '' : 's'} · {fmt(clsTotals.chapters)} chapters · {fmt(clsTotals.approved)} approved ·{' '}
                <strong style={{ color: 'var(--sev-critical)' }}>{fmt(clsTotals.deficit)}</strong> deficit
              </div>
            }
          >
            <div className="stack" style={{ gap: 2 }}>
              {subjects
                .sort((a, b) => b.totals.remaining_deficit - a.totals.remaining_deficit)
                .map((s) => (
                  <a
                    key={s.subject_code}
                    href={`#/gaps-database?class=${encodeURIComponent(s.class)}&subject=${encodeURIComponent(s.subject_code)}`}
                    className="row"
                    style={{
                      gap: 12,
                      padding: '9px 4px',
                      borderBottom: '1px solid var(--line)',
                      textDecoration: 'none',
                      color: 'inherit',
                      alignItems: 'center',
                    }}
                  >
                    <BookOpen size={14} style={{ flex: 'none', color: 'var(--ink-3)' }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="t-xs" style={{ fontWeight: 550 }}>
                        {subjectName(s.subject_code)}
                      </div>
                      <div className="t-2xs muted">
                        {s.totals.chapters} chapters · {s.totals.chapters_meeting} at floor · {s.totals.chapters_below} below ·{' '}
                        {fmt(s.totals.pending_reviews)} pending
                      </div>
                    </div>
                    <div className="t-2xs muted nowrap" style={{ textAlign: 'right' }}>
                      {fmt(s.totals.approved)} approved / {fmt(s.totals.required)} req
                    </div>
                    <div className="t-xs nowrap" style={{ minWidth: 78, textAlign: 'right', color: s.totals.remaining_deficit > 0 ? 'var(--sev-critical)' : 'var(--ok)', fontWeight: 600 }}>
                      {fmt(s.totals.remaining_deficit)}
                    </div>
                    <ChevronRight size={14} style={{ color: 'var(--ink-3)', flex: 'none' }} />
                  </a>
                ))}
            </div>
          </Panel>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ subject page */

function SubjectPage({
  subject,
  router,
  origin,
}: {
  subject: SubjectSufficiency;
  router: ReturnType<typeof useRouter>;
  origin: { aggregate: string; evidence: string } | null;
}) {
  const { policy, evidence } = useSufficiency();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const t = subject.totals;

  const prompts = useMemo<Map<string, ChapterPromptBundle>>(() => {
    const cfgEvidence = evidence?.subject_config_by_bank_code?.[subject.subject_code];
    const config = subjectConfigFromEvidence(subject.subject_code, cfgEvidence, {
      subject: subjectName(subject.subject_code),
      class: subject.class,
      curriculum_scope: `NCERT ${subjectName(subject.subject_code)} prescribed syllabus for Class ${subject.class}.`,
    });
    const out = new Map<string, ChapterPromptBundle>();
    for (const c of subject.chapters) {
      out.set(c.chapter_code, buildChapterPrompts(c.chapter_code, c.chapter, c.gaps, config));
    }
    return out;
  }, [subject, evidence]);

  const download = useCallback(async () => {
    setBusy(true);
    setErr(null);
    try {
      const blob = await buildSubjectWorkbook({
        subject,
        subjectName: subjectName(subject.subject_code),
        policy,
        prompts,
      });
      downloadBlob(blob, workbookFilename(subject, subjectName(subject.subject_code)));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [subject, policy, prompts]);

  const typeGaps = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of subject.chapters) for (const p of c.pairs) if (p.remaining_deficit > 0) m.set(p.question_type, (m.get(p.question_type) ?? 0) + p.remaining_deficit);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [subject]);

  const cogGaps = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of subject.chapters) for (const g of c.gaps) if ((g.remaining_deficit ?? 0) > 0) { const k = Object.keys(g.cognitive_distribution ?? {}).sort().join('+') || 'none'; m.set(k, (m.get(k) ?? 0) + (g.remaining_deficit ?? 0)); }
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [subject]);

  const diffGaps = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of subject.chapters) for (const g of c.gaps) if ((g.remaining_deficit ?? 0) > 0) m.set(g.difficulty, (m.get(g.difficulty) ?? 0) + (g.remaining_deficit ?? 0));
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [subject]);

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row wrap" style={{ gap: 10, alignItems: 'center' }}>
        <a className="btn btn-sm btn-ghost" href="#/gaps-database">
          <ArrowLeft size={13} /> Classes
        </a>
        <h2 className="t-subhead" style={{ margin: 0 }}>
          Class {subject.class} · {subjectName(subject.subject_code)}
        </h2>
        <span className="grow" />
        <button className="btn btn-sm" type="button" onClick={() => void download()} disabled={busy}>
          {busy ? <Loader2 size={13} className="spin" /> : <FileSpreadsheet size={13} />}
          {busy ? 'Building workbook…' : 'Download Subject Workbook'}
        </button>
      </div>
      {err && <div className="banner banner-bad t-xs">{err}</div>}

      <StatStrip
        items={[
          { label: 'Chapters', value: fmt(t.chapters), note: 'in this subject' },
          { label: 'Meeting minimum', value: fmt(t.chapters_meeting), tone: t.chapters_meeting > 0 ? 'ok' : 'default', note: 'floor fully satisfied' },
          { label: 'Below minimum', value: fmt(t.chapters_below), tone: t.chapters_below > 0 ? 'bad' : 'ok', note: 'need generation' },
          { label: 'Approved deficit', value: fmt(t.remaining_deficit), tone: 'bad', note: 'questions to generate', help: 'Questions missing in this subject, summed per cell. Uploading into a short cell lowers this immediately.' },
          { label: 'Combined gaps', value: fmt(t.combined_gaps), tone: 'warn', note: 'dimensional cells', help: 'Cells still below target — not missing questions. A cell closes only when its whole shortfall is filled, so this falls much more slowly than the deficit as questions arrive.' },
          { label: 'Pending reviews', value: fmt(t.pending_reviews), tone: t.pending_reviews > 0 ? 'warn' : 'default', note: 'applicability undecided' },
        ]}
      />

      <div className="grid-2" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(260px,1fr))', gap: 16 }}>
        <Panel title="Question-type gaps" help="Deficit in approved questions, summed per question type.">
          {typeGaps.length === 0 ? (
            <p className="t-xs muted">No question-type deficit.</p>
          ) : (
            <div className="stack" style={{ gap: 6 }}>
              {typeGaps.map(([type, n]) => (
                <div className="row" key={type} style={{ gap: 8 }}>
                  <span className="t-xs" style={{ flex: 1 }}>{TYPE_LABEL[type as QuestionType] ?? type}</span>
                  <span className="t-xs" style={{ fontWeight: 600, color: 'var(--sev-critical)' }}>{fmt(n)}</span>
                </div>
              ))}
            </div>
          )}
        </Panel>
        <Panel title="Cognitive typology gaps" help="Deficit per cognitive level. A deficit here means the level is under-represented at some specific type × marks × difficulty combination.">
          {cogGaps.length === 0 ? (
            <p className="t-xs muted">No cognitive deficit.</p>
          ) : (
            <div className="stack" style={{ gap: 6 }}>
              {cogGaps.map(([c, n]) => (
                <div className="row" key={c} style={{ gap: 8 }}>
                  <span className="t-xs" style={{ flex: 1 }}>{COGNITIVE_LABEL[c as 'und' | 'appl' | 'anl']}</span>
                  <span className="t-xs" style={{ fontWeight: 600, color: 'var(--sev-critical)' }}>{fmt(n)}</span>
                </div>
              ))}
            </div>
          )}
        </Panel>
        <Panel title="Difficulty gaps" help="Deficit per difficulty tier.">
          {diffGaps.length === 0 ? (
            <p className="t-xs muted">No difficulty deficit.</p>
          ) : (
            <div className="stack" style={{ gap: 6 }}>
              {diffGaps.map(([d, n]) => (
                <div className="row" key={d} style={{ gap: 8 }}>
                  <span className="t-xs" style={{ flex: 1, textTransform: 'capitalize' }}>{d}</span>
                  <span className="t-xs" style={{ fontWeight: 600, color: 'var(--sev-critical)' }}>{fmt(n)}</span>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>

      <Panel title="Chapters" help="Select a chapter to see exactly which combinations are missing and read their generation prompts.">
        <table className="data">
          <thead>
            <tr>
              <th style={{ width: '26%' }}>Chapter</th>
              <th className="num">Required</th>
              <th className="num">Approved</th>
              <th className="num">Staged</th>
              <th className="num">Deficit</th>
              <th style={{ width: 130 }}>Coverage</th>
              <th className="num">Gaps</th>
              <th className="num">Pending</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {subject.chapters.map((c) => (
              <tr key={c.chapter_code}>
                <td>
                  <div className="t-xs" style={{ fontWeight: 520 }}>{c.chapter ?? c.chapter_code}</div>
                  <div className="t-2xs t-mono muted">{c.chapter_code}</div>
                </td>
                <td className="num">{fmt(c.required)}</td>
                <td className="num">{fmt(c.approved)}</td>
                <td className="num">{fmt(c.staged)}</td>
                <td className="num" style={{ fontWeight: 600, color: c.remaining_deficit > 0 ? 'var(--sev-critical)' : 'var(--ok)' }}>
                  {fmt(c.remaining_deficit)}
                </td>
                <td><Meter approved={Math.min(c.approved, c.required)} required={c.required} /></td>
                <td className="num">{fmt(c.combined_gaps)}</td>
                <td className="num">
                  {c.cells_pending > 0 ? <Badge tone="warn">{c.cells_pending}</Badge> : <span className="muted">—</span>}
                </td>
                <td>
                  <Badge tone={c.required === 0 ? 'neutral' : c.meets_minimum ? 'ok' : 'bad'}>
                    {c.required === 0 ? 'No obligation' : c.meets_minimum ? 'At floor' : 'Below floor'}
                  </Badge>
                </td>
                <td style={{ textAlign: 'right' }}>
                  <a
                    className="btn btn-xs btn-ghost"
                    href={`#/gaps-database?class=${encodeURIComponent(subject.class)}&subject=${encodeURIComponent(subject.subject_code)}&chapter=${encodeURIComponent(c.chapter_code)}`}
                  >
                    Drill down <ChevronRight size={12} />
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="t-2xs muted" style={{ marginTop: 8 }}>
          {origin?.aggregate ? `Aggregate: ${origin.aggregate}. ` : ''}Deficits are summed per dimensional cell, so a chapter rich in one cognitive band cannot mask an empty one.
        </p>
      </Panel>
    </div>
  );
}

/* ------------------------------------------------------------------ chapter drill-down */

function ChapterDrill({
  subject,
  chapterCode,
  router,
}: {
  subject: SubjectSufficiency;
  chapterCode: string;
  router: ReturnType<typeof useRouter>;
}) {
  const { evidence } = useSufficiency();
  const chapter = subject.chapters.find((c) => c.chapter_code === chapterCode);
  const [tab, setTab] = useState<'gaps' | 'pending' | 'undefined' | 'na' | 'prompts'>('gaps');
  const [openPrompt, setOpenPrompt] = useState<string | null>(null);

  const config = useMemo(() => {
    const cfgEvidence = evidence?.subject_config_by_bank_code?.[subject.subject_code];
    return subjectConfigFromEvidence(subject.subject_code, cfgEvidence, {
      subject: subjectName(subject.subject_code),
      class: subject.class,
      curriculum_scope: `NCERT ${subjectName(subject.subject_code)} prescribed syllabus for Class ${subject.class}.`,
    });
  }, [subject, evidence]);

  const bundle = useMemo(
    () => (chapter ? buildChapterPrompts(chapter.chapter_code, chapter.chapter, chapter.gaps, config) : null),
    [chapter, config],
  );

  if (!chapter) {
    return <EmptyState title="Chapter not found" body={`No chapter ${chapterCode} in ${subject.subject_code}.`} />;
  }

  const backHref = `#/gaps-database?class=${encodeURIComponent(subject.class)}&subject=${encodeURIComponent(subject.subject_code)}`;

  const rows: Array<{ key: string; label: string; items: GapCell[] }> = [
    { key: 'gaps', label: `Gaps (${chapter.gaps.filter((g) => (g.remaining_deficit ?? 0) > 0).length})`, items: chapter.gaps.filter((g) => (g.remaining_deficit ?? 0) > 0) },
    { key: 'pending', label: `Pending review (${chapter.pending.length})`, items: chapter.pending },
    { key: 'undefined', label: `Target not defined (${chapter.target_undefined.length})`, items: chapter.target_undefined },
    { key: 'na', label: `Not applicable (${chapter.not_applicable.length})`, items: chapter.not_applicable },
  ];
  const active = rows.find((r) => r.key === tab);

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row wrap" style={{ gap: 10, alignItems: 'center' }}>
        <a className="btn btn-sm btn-ghost" href={backHref}>
          <ArrowLeft size={13} /> {subjectName(subject.subject_code)}
        </a>
        <h2 className="t-subhead" style={{ margin: 0 }}>{chapter.chapter ?? chapter.chapter_code}</h2>
        <span className="t-2xs t-mono muted">{chapter.chapter_code}</span>
        {chapter.blueprint_id && <Badge tone="neutral">{chapter.blueprint_id}</Badge>}
      </div>

      <StatStrip
        items={[
          { label: 'Required', value: fmt(chapter.required), note: 'applicable obligation' },
          { label: 'Approved', value: fmt(chapter.approved), note: `${fmt(chapter.staged)} staged` },
          { label: 'Deficit', value: fmt(chapter.remaining_deficit), tone: chapter.remaining_deficit > 0 ? 'bad' : 'ok', help: 'Questions still missing in this chapter, summed cell by cell. This is the number an upload moves.' },
          { label: 'Pipeline deficit', value: fmt(chapter.pipeline_deficit), note: 'after staged is approved', help: 'max(0, required − approved − staged). Shown separately and never used as the approved-coverage metric.' },
          { label: 'Gaps', value: fmt(chapter.combined_gaps), tone: 'warn', note: `${chapter.cells_met} cells met${chapter.combined_gaps > 0 ? ` · ~${(chapter.remaining_deficit / chapter.combined_gaps).toFixed(1)} questions each` : ''}`, help: 'Cells still below target — not a count of missing questions. A cell closes only when every question it is short by arrives, so this falls far more slowly than the deficit. The average is the deficit divided by the open cells: uploading fewer than that per cell lowers the deficit but leaves this count unchanged.' },
          { label: 'Coverage', value: pct(chapter.coverage_pct), note: 'approved against required' },
        ]}
      />

      <Panel
        title="Combinations"
        help="Each row is one exact generation target: chapter × question type × marks × cognitive level × difficulty. Only Applicable rows carry a deficit."
        actions={
          <button className="btn btn-sm btn-ghost" type="button" onClick={() => setTab('prompts')}>
            <FileSpreadsheet size={13} /> Prompts ({bundle?.prompts.length ?? 0})
          </button>
        }
      >
        <div className="row wrap" style={{ gap: 6, marginBottom: 10 }}>
          {[...rows.map((r) => ({ key: r.key, label: r.label })), { key: 'prompts', label: `Generation prompts (${bundle?.prompts.length ?? 0})` }].map((r) => (
            <button
              key={r.key}
              type="button"
              className={`btn btn-xs ${tab === r.key ? '' : 'btn-ghost'}`}
              onClick={() => setTab(r.key as typeof tab)}
            >
              {r.label}
            </button>
          ))}
        </div>

        {tab === 'prompts' ? (
          bundle && bundle.prompts.length > 0 ? (
            <div className="stack" style={{ gap: 8 }}>
              <p className="t-2xs muted">
                {bundle.prompts.length} prompts · {bundle.total_quota} questions requested in total — equal to the chapter deficit of {chapter.remaining_deficit}. Each prompt requests the exact deficit for its own combination.
              </p>
              {bundle.prompts.map((p) => (
                <div key={p.gap_id} style={{ border: '1px solid var(--line)', borderRadius: 8 }}>
                  <button
                    type="button"
                    className="row"
                    style={{ width: '100%', gap: 10, padding: '8px 10px', background: 'none', border: 0, cursor: 'pointer', textAlign: 'left' }}
                    onClick={() => setOpenPrompt(openPrompt === p.gap_id ? null : p.gap_id)}
                  >
                    <ChevronRight size={13} style={{ transform: openPrompt === p.gap_id ? 'rotate(90deg)' : 'none', transition: 'transform .15s' }} />
                    <span className="t-2xs t-mono" style={{ flex: 1 }}>{p.gap_id}</span>
                    <Badge tone="neutral">{p.quota} questions</Badge>
                    <button
                      type="button"
                      className="btn btn-xs btn-ghost"
                      onClick={(e) => {
                        e.stopPropagation();
                        void navigator.clipboard?.writeText(p.text);
                      }}
                    >
                      Copy
                    </button>
                  </button>
                  {openPrompt === p.gap_id && (
                    <pre
                      className="t-2xs"
                      style={{ margin: 0, padding: 12, maxHeight: 420, overflow: 'auto', background: 'var(--surface-2)', borderTop: '1px solid var(--line)', whiteSpace: 'pre-wrap', fontFamily: 'var(--font-mono)' }}
                    >
                      {p.text}
                    </pre>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <EmptyState title="No prompts" body="This chapter has no approved deficit, so no generation prompt is owed." />
          )
        ) : active && active.items.length > 0 ? (
          <table className="data">
            <thead>
              <tr>
                <th>Gap ID</th>
                <th>Type</th>
                <th className="num">Marks</th>
                <th title="Cognitive levels present in the approved inventory — distribution evidence, not a quota">Cog. mix</th>
                <th>Difficulty</th>
                <th className="num" title="CEILING(20 / marks) — how many one paper needs">Per paper</th>
                <th className="num">Target</th>
                <th className="num">Approved</th>
                <th className="num">Staged</th>
                <th className="num">Deficit</th>
                <th>Evidence</th>
                <th>Priority</th>
              </tr>
            </thead>
            <tbody>
              {active.items.map((g) => (
                <tr key={g.gap_id + g.state}>
                  <td className="t-2xs t-mono">{g.gap_id}</td>
                  <td className="t-2xs">{g.question_type}</td>
                  <td className="num t-2xs">{g.marks}</td>
                  <td className="t-2xs">{Object.keys(g.cognitive_distribution ?? {}).map((c) => COGNITIVE_SHORT[c as 'und'|'appl'|'anl']).join('/') || '—'}</td>
                  <td className="t-2xs" style={{ textTransform: 'capitalize' }}>{g.difficulty}</td>
                  <td className="num t-2xs">{g.exam_requirement ?? '—'}</td>
                  <td className="num t-2xs">{g.required ?? '—'}</td>
                  <td className="num t-2xs">{g.approved}</td>
                  <td className="num t-2xs">{g.staged}</td>
                  <td className="num t-2xs" style={{ fontWeight: 600, color: (g.remaining_deficit ?? 0) > 0 ? 'var(--sev-critical)' : undefined }}>
                    {g.remaining_deficit ?? '—'}
                  </td>
                  <td className="t-2xs">
                    <Tip text={g.evidence_reason}>
                      <span>{EVIDENCE_LABEL[g.evidence_tier]}</span>
                    </Tip>
                  </td>
                  <td><PriorityBadge p={g.priority} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <EmptyState
            title={tab === 'gaps' ? 'No open gaps in this chapter' : `No ${tab} combinations`}
            body={
              tab === 'pending'
                ? 'Every combination evaluated for this chapter has applicability evidence.'
                : tab === 'na'
                  ? 'No combination has been ruled out.'
                  : tab === 'undefined'
                    ? 'Every applicable combination has a configured target.'
                    : 'This chapter satisfies every applicable floor.'
            }
          />
        )}
      </Panel>

      {active && active.items.length > 0 && (
        <Panel title="Why these are classified this way">
          <div className="stack" style={{ gap: 10 }}>
            {[...new Set(active.items.map((g) => g.evidence_reason))].slice(0, 6).map((reason) => (
              <p key={reason} className="t-2xs" style={{ margin: 0 }}>
                <TriangleAlert size={11} style={{ marginRight: 6, verticalAlign: -1, color: 'var(--ink-3)' }} />
                {reason}
              </p>
            ))}
            {[...new Set(active.items.map((g) => g.distribution_source))].slice(0, 3).map((src) => (
              <p key={src} className="t-2xs muted" style={{ margin: 0 }}>{src}</p>
            ))}
          </div>
        </Panel>
      )}
    </div>
  );
}
