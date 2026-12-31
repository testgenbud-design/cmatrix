/**
 * Gaps screen — the deficit worklist for the minimum inventory floor.
 *
 * Built on the sufficiency report, so every number here is the same number the engine reports and
 * the same number the workbooks export. The screen answers three questions in order:
 *
 *   1. How big is the problem?     stat strip, bank-wide
 *   2. Where is it worst?          per-type and per-chapter roll-ups
 *   3. What exactly do I generate? the cell list, filterable, exportable
 *
 * Deliberately NOT shown as a gap: Pending Review, Not Applicable and Target Not Defined. Those are
 * three different kinds of "no target", and collapsing them into a deficit is the mistake the
 * specification warns about.
 */
import { useMemo, useState } from 'react';
import { Download, Search } from 'lucide-react';
import { Badge, EmptyState, FilterSelect, Pagination, Panel, StatStrip, fmt } from '../components/ui';
import { useSufficiency } from '../data/SufficiencyProvider';
import { COGNITIVE_SHORT, DIFFICULTIES, QUESTION_TYPES, TYPE_LABEL, type Difficulty, type QuestionType } from '../lib/policy';
import { sequenceGaps, typeBatches, type GapCell } from '../lib/sufficiency';
import type { RouterState } from '../router';
import { subjectLabel } from '../lib/normalize';
import { downloadCsv } from '../lib/download';

const PRIORITY_TONE: Record<string, 'bad' | 'warn' | 'neutral' | 'ok'> = {
  P1: 'bad',
  P2: 'warn',
  P3: 'neutral',
  P4: 'neutral',
  '—': 'ok',
};

export function GapsInventory({ router }: { router: RouterState }) {
  const { report, loading, error } = useSufficiency();
  const [subject, setSubject] = useState(router.params.get('subject') ?? '');
  const [type, setType] = useState(router.params.get('type') ?? '');
  const [difficulty, setDifficulty] = useState(router.params.get('difficulty') ?? '');
  const [priority, setPriority] = useState(router.params.get('priority') ?? '');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  /* Every deficit cell, flattened across the whole bank. */
  const all = useMemo(() => {
    if (!report) return [];
    const out: GapCell[] = [];
    for (const s of report.subjects) {
      for (const c of s.chapters) {
        for (const g of c.gaps) if ((g.remaining_deficit ?? 0) > 0) out.push(g);
      }
    }
    return out;
  }, [report]);

  const subjects = useMemo(
    () => [...new Set(all.map((g) => g.subject_code))].sort().map((v) => ({ value: v, label: subjectLabel(v) })),
    [all],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter((g) => {
      if (subject && g.subject_code !== subject) return false;
      if (type && g.question_type !== type) return false;
      if (difficulty && g.difficulty !== difficulty) return false;
      if (priority && g.priority !== priority) return false;
      if (q) {
        const hay = `${g.chapter_code} ${g.chapter ?? ''} ${g.question_type} ${g.gap_id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [all, subject, type, difficulty, priority, query]);

  const sorted = useMemo(
    () =>
      [...filtered].sort(
        (a, b) =>
          a.priority.localeCompare(b.priority) ||
          (b.remaining_deficit ?? 0) - (a.remaining_deficit ?? 0) ||
          a.chapter_code.localeCompare(b.chapter_code),
      ),
    [filtered],
  );

  const totals = useMemo(() => {
    const deficit = sorted.reduce((a, g) => a + (g.remaining_deficit ?? 0), 0);
    const chapters = new Set(sorted.map((g) => g.chapter_code)).size;
    const subjectsN = new Set(sorted.map((g) => g.subject_code)).size;
    return { deficit, chapters, subjects: subjectsN, cells: sorted.length };
  }, [sorted]);

  /* Per-type roll-up of the current filter. */
  const byType = useMemo(() => {
    const m = new Map<string, { cells: number; deficit: number; chapters: Set<string> }>();
    for (const g of sorted) {
      const o = m.get(g.question_type) ?? { cells: 0, deficit: 0, chapters: new Set<string>() };
      o.cells += 1;
      o.deficit += g.remaining_deficit ?? 0;
      o.chapters.add(g.chapter_code);
      m.set(g.question_type, o);
    }
    return QUESTION_TYPES.filter((t) => m.has(t)).map((t) => ({ type: t, ...m.get(t)! }));
  }, [sorted]);

  /* Worst chapters under the current filter. */
  const byChapter = useMemo(() => {
    const m = new Map<string, {
      chapter_code: string; chapter: string | null; subject: string;
      deficit: number; cells: number; byType: Map<string, number>;
    }>();
    for (const g of sorted) {
      const o = m.get(g.chapter_code) ?? {
        chapter_code: g.chapter_code,
        chapter: g.chapter,
        subject: g.subject_code,
        deficit: 0,
        cells: 0,
        byType: new Map<string, number>(),
      };
      o.deficit += g.remaining_deficit ?? 0;
      o.cells += 1;
      o.byType.set(g.question_type, (o.byType.get(g.question_type) ?? 0) + (g.remaining_deficit ?? 0));
      m.set(g.chapter_code, o);
    }
    return [...m.values()].sort((a, b) => b.deficit - a.deficit).slice(0, 12);
  }, [sorted]);

  /* One pass per question format — the unit a generation batch is actually run in. */
  const batches = useMemo(() => typeBatches(sorted), [sorted]);

  const sequenced = useMemo(() => sequenceGaps(sorted), [sorted]);
  const pageRows = sequenced.slice((page - 1) * pageSize, page * pageSize);

  function exportCsv() {
    const header = [
      'priority', 'class', 'subject_code', 'chapter_code', 'chapter', 'question_type', 'marks',
      'difficulty', 'per_paper', 'target', 'approved', 'staged', 'deficit', 'pipeline_deficit',
      'cognitive_present', 'evidence_tier', 'gap_id',
    ];
    const rows = sorted.map((g) => ({
      priority: g.priority,
      class: g.class,
      subject_code: g.subject_code,
      chapter_code: g.chapter_code,
      chapter: g.chapter ?? '',
      question_type: g.question_type,
      marks: g.marks,
      difficulty: g.difficulty,
      per_paper: g.exam_requirement ?? '',
      target: g.required ?? '',
      approved: g.approved,
      staged: g.staged,
      deficit: g.remaining_deficit ?? '',
      pipeline_deficit: g.pipeline_deficit ?? '',
      cognitive_present: Object.keys(g.cognitive_distribution ?? {}).join(' '),
      evidence_tier: g.evidence_tier,
      gap_id: g.gap_id,
    }));
    downloadCsv(
      'mytst-gaps.csv',
      [header, ...rows.map((r) => header.map((k) => (r as Record<string, unknown>)[k]))],
    );
  }

  if (loading) return <Panel title="Gaps"><p className="t-xs muted">Loading the coverage substrate…</p></Panel>;
  if (error) return <Panel title="Gaps"><EmptyState title="Could not load" body={error} /></Panel>;
  if (!report) return <Panel title="Gaps"><EmptyState title="No report" body="The sufficiency report is empty." /></Panel>;

  return (
    <div className="stack">
      <StatStrip
        items={[
          { label: 'Gap cells', value: fmt(totals.cells), help: 'Type × difficulty combinations short of the minimum inventory' },
          { label: 'Questions to generate', value: fmt(totals.deficit), help: 'Sum of MAX(0, target − approved) across the filtered cells' },
          { label: 'Chapters affected', value: fmt(totals.chapters) },
          { label: 'Subjects affected', value: fmt(totals.subjects) },
          {
            label: 'Unassessed formats',
            value: fmt(report?.totals?.unassessed_cells ?? 0),
            help:
              'Cells whose (type, marks) format the floor table does not describe — the bank holds them, ' +
              'so they get no target and are never judged a gap. Shown so the blind spot is visible.',
            tone: 'default' as const,
          },
          {
            label: 'Questions in them',
            value: fmt(report?.totals?.unassessed_questions ?? 0),
            help: 'Approved questions sitting in those out-of-spec formats.',
            tone: 'default' as const,
          },
        ]}
      />

      <Panel
        title="Gaps by question type"
        help="The minimum inventory floor is counted once per type × difficulty. Staged questions never count toward approved coverage."
      >
        {byType.length === 0 ? (
          <EmptyState title="No gaps under this filter" body="Widen the filters above." />
        ) : (
          <table className="data">
            <thead>
              <tr>
                <th>Question type</th>
                <th className="num">Gap cells</th>
                <th className="num">Chapters</th>
                <th className="num">Questions to generate</th>
                <th className="num">Share</th>
              </tr>
            </thead>
            <tbody>
              {byType.map((r) => (
                <tr key={r.type}>
                  <td className="t-xs" style={{ fontWeight: 600 }}>{TYPE_LABEL[r.type as QuestionType]}</td>
                  <td className="num t-xs">{r.cells}</td>
                  <td className="num t-xs">{r.chapters.size}</td>
                  <td className="num t-xs" style={{ fontWeight: 600 }}>{fmt(r.deficit)}</td>
                  <td className="num t-xs muted">{totals.deficit ? `${((r.deficit / totals.deficit) * 100).toFixed(0)}%` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>

      <Panel
        title="Generation passes"
        help="The same gaps, batched by question type. One pass is one coherent writing job — batch by format rather than jumping between them."
      >
        <table className="data">
          <thead>
            <tr>
              <th className="num">Pass</th>
              <th>Type</th>
              <th className="num">Marks</th>
              <th className="num">Questions</th>
              <th className="num">Gap cells</th>
              <th className="num">Share</th>
            </tr>
          </thead>
          <tbody>
            {batches.map((b, i) => (
              <tr key={`${b.question_type}-${b.marks}`}>
                <td className="num t-xs">{i + 1}</td>
                <td className="t-xs">{TYPE_LABEL[b.question_type] ?? b.question_type}</td>
                <td className="num t-xs">{b.marks}</td>
                <td className="num t-xs" style={{ fontWeight: 600 }}>{fmt(b.questions)}</td>
                <td className="num t-xs">{fmt(b.cells)}</td>
                <td className="num t-xs">{b.share_pct}%</td>
              </tr>
            ))}
          </tbody>
        </table>
        {batches.length > 1 && (
          <p className="t-2xs muted" style={{ marginTop: 8 }}>
            Pass 1 alone clears {batches[0].share_pct}% of the deficit under the current filter.
          </p>
        )}
      </Panel>

      <Panel title="Worst chapters" help="Ranked by questions to generate under the current filter. Click through to the chapter.">
        <table className="data">
          <thead>
            <tr>
              <th>Chapter</th>
              <th>Short by type (marks · difficulty)</th>
              <th className="num">Gap cells</th>
              <th className="num">Questions to generate</th>
            </tr>
          </thead>
          <tbody>
            {byChapter.map((r) => (
              <tr key={r.chapter_code} style={{ cursor: 'pointer' }}>
                <td className="t-xs">
                  <span className="t-mono t-2xs muted">{r.chapter_code}</span>{' '}
                  {r.chapter ?? ''}
                </td>
                <td className="t-2xs">
                  {[...r.byType.entries()]
                    .sort((a, b) => b[1] - a[1])
                    .map(([t, n]) => (
                      <div key={t}>
                        <span className="t-mono" style={{ fontWeight: 600 }}>{t}</span>{' '}
                        <span className="muted">{fmt(n)}</span>
                      </div>
                    ))}
                </td>
                <td className="num t-xs">{r.cells}</td>
                <td className="num t-xs" style={{ fontWeight: 600 }}>{fmt(r.deficit)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>

      <Panel
        title={`Gap cells (${fmt(sorted.length)})`}
        actions={
          <button type="button" className="btn btn-xs" onClick={exportCsv}>
            <Download size={12} /> CSV
          </button>
        }
      >
        <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
          <FilterSelect label="Subject" value={subject} onChange={(v) => { setSubject(v); setPage(1); }} options={[{ value: '', label: 'All subjects' }, ...subjects]} />
          <FilterSelect label="Type" value={type} onChange={(v) => { setType(v); setPage(1); }} options={[{ value: '', label: 'All types' }, ...QUESTION_TYPES.map((t) => ({ value: t, label: t }))]} />
          <FilterSelect label="Difficulty" value={difficulty} onChange={(v) => { setDifficulty(v); setPage(1); }} options={[{ value: '', label: 'All levels' }, ...DIFFICULTIES.map((d) => ({ value: d, label: d }))]} />
          <FilterSelect label="Priority" value={priority} onChange={(v) => { setPriority(v); setPage(1); }} options={[{ value: '', label: 'All' }, ...['P1', 'P2', 'P3', 'P4'].map((p) => ({ value: p, label: p }))]} />
          <label className="row" style={{ gap: 6, alignItems: 'center' }}>
            <Search size={12} className="muted" />
            <input
              className="input input-sm"
              placeholder="search chapter or id"
              value={query}
              onChange={(e) => { setQuery(e.target.value); setPage(1); }}
            />
          </label>
        </div>

        {sorted.length === 0 ? (
          <EmptyState title="No gap cells" body="No applicable combination under the current filters is short of its target." />
        ) : (
          <>
            <table className="data">
              <thead>
                <tr>
                  <th>Priority</th>
                  <th>Chapter</th>
                  <th>Type</th>
                  <th className="num">Marks</th>
                  <th>Difficulty</th>
                  <th className="num" title="CEILING(20 / marks) — how many one paper needs">Per paper</th>
                  <th className="num">Target</th>
                  <th className="num">Approved</th>
                  <th className="num">Staged</th>
                  <th className="num">Deficit</th>
                  <th>Cognitive present</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((g) => (
                  <tr key={g.gap_id}>
                    <td><Badge tone={PRIORITY_TONE[g.priority] ?? 'neutral'}>{g.priority}</Badge></td>
                    <td className="t-2xs">
                      <span className="t-mono muted">{g.chapter_code}</span>
                    </td>
                    <td className="t-2xs" style={{ fontWeight: 600 }}>{g.question_type}</td>
                    <td className="num t-2xs">{g.marks}</td>
                    <td className="t-2xs" style={{ textTransform: 'capitalize' }}>{g.difficulty as Difficulty}</td>
                    <td className="num t-2xs muted">{g.exam_requirement ?? '—'}</td>
                    <td className="num t-2xs">{g.required ?? '—'}</td>
                    <td className="num t-2xs">{g.approved}</td>
                    <td className="num t-2xs">{g.staged}</td>
                    <td className="num t-2xs" style={{ fontWeight: 600, color: 'var(--sev-critical)' }}>{g.remaining_deficit ?? 0}</td>
                    <td className="t-2xs muted">
                      {Object.entries(g.cognitive_distribution ?? {})
                        .map(([c, n]) => `${COGNITIVE_SHORT[c as 'und' | 'appl' | 'anl']} ${n}`)
                        .join(', ') || 'none'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pagination page={page} pageSize={pageSize} total={sorted.length} onPage={setPage} onPageSize={setPageSize} />
          </>
        )}
      </Panel>
    </div>
  );
}
