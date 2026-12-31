/**
 * Gap Intelligence — the five gap categories, kept strictly apart.
 *
 *   quantity    a classification holds fewer questions than its configured target
 *   classification  an exact joint cell (subtopic × difficulty × …) is short
 *   structural  a canonical node has no questions, or questions have no canonical node
 *   metadata    questions exist but lack a required metadata field
 *   usability   questions exist but cannot be used (status, answer, options, diagram)
 *
 * RULES THIS MODULE OBEYS
 * -----------------------
 * - Priority is computed from a documented rule, never assigned by judgement.
 *    Unconfigured targets are their own priority, never "critical" and never "met".
 * - Overlapping defect counts are NEVER summed into a "unique affected" figure.
 * - A target of `null` produces an `unconfigured` gap, not a zero gap.
 * - Blueprint absence is never a structural gap. There is no blueprint input here at all.
 * - Every gap carries the rule that produced it, so the worklist is auditable.
 */

import type { ChapterCoverage, DimensionRow } from './dimensions';
import type { CoverageTargetConfig } from './targets';
import type { SubtopicInventory, SubtopicNode } from './subtopics';
import { DEFECT_KINDS, type DefectTotals } from './dataQuality';

export type GapCategory = 'quantity' | 'classification' | 'structural' | 'metadata' | 'usability';

export type GapPriority = 'critical' | 'high' | 'medium' | 'low' | 'unconfigured';

export type WorklistStatus = 'open' | 'in_progress' | 'completed' | 'blocked';

export interface GapRecord {
  /** Stable id, derived from the gap's coordinates so it survives a refresh. */
  gap_id: string;
  category: GapCategory;
  subject_code: string | null;
  chapter_code: string | null;
  chapter: string | null;
  topic: string | null;
  subtopic: string | null;
  subtopic_id: string | null;
  dimension: string | null;
  category_value: string | null;
  difficulty: string | null;
  question_type: string | null;
  cognitive: string | null;
  marks: string | null;
  current: number;
  target: number | null;
  gap: number | null;
  coverage_pct: number | null;
  priority: GapPriority;
  /** The rule that produced this row — always shown, never inferred by the reader. */
  reason: string;
  action: string;
  worklist_status: WorklistStatus;
  /** Drill-through link parameters, so every gap leads to its records. */
  drill: Record<string, string>;
}

export interface GapSummary {
  total: number;
  by_category: Record<GapCategory, number>;
  by_priority: Record<GapPriority, number>;
  /** Sum of shortages *within* each category. Never added across categories. */
  shortage_by_category: Record<GapCategory, number>;
}

/* ------------------------------------------------------------------ */
/* Priority — one documented rule, applied everywhere                  */
/* ------------------------------------------------------------------ */

/**
 * Priority is a function of (target configured?, how far below target, how big the target is).
 * The thresholds are stated in the reason string so a reader can check them.
 *
 *   unconfigured  target is null → cannot be judged, so it is NOT called critical
 *   critical      needs at least a full target's worth of new questions (shortage ≥ target)
 *   high          shortage ≥ half the target
 *   medium        shortage ≥ a quarter of the target
 *   low           any smaller shortage
 *
 * For structural gaps (target 0 by definition) priority is critical: a node with no
 * questions is a total gap regardless of arithmetic.
 */
export function priorityFor(current: number, target: number | null): GapPriority {
  if (target == null) return 'unconfigured';
  const shortage = Math.max(0, target - current);
  if (shortage === 0) return 'low';
  if (target === 0) return 'critical';
  if (shortage >= target) return 'critical';
  if (shortage >= target / 2) return 'high';
  if (shortage >= target / 4) return 'medium';
  return 'low';
}

export function priorityExplanation(current: number, target: number | null): string {
  if (target == null) return 'No target is configured for this dimension, so no shortage can be computed. Reported as unconfigured, not as zero.';
  const shortage = Math.max(0, target - current);
  if (shortage === 0) return `Current ${current} meets the configured target of ${target}.`;
  const p = priorityFor(current, target);
  const band =
    p === 'critical' ? `shortage ≥ the target itself (${shortage} ≥ ${target})`
      : p === 'high' ? `shortage ≥ half the target (${shortage} ≥ ${(target / 2).toFixed(1)})`
        : p === 'medium' ? `shortage ≥ a quarter of the target (${shortage} ≥ ${(target / 4).toFixed(1)})`
          : `shortage is below a quarter of the target (${shortage} < ${(target / 4).toFixed(1)})`;
  return `Current ${current} against a target of ${target}: ${band} → ${p}.`;
}

const gapId = (parts: Array<string | null | undefined>): string =>
  parts
    .map((p) => (p == null ? '' : String(p).trim().replace(/\s+/g, '-').replace(/[^A-Za-z0-9\u0900-\u097F._-]/g, '')))
    .filter(Boolean)
    .join('|');

/* ------------------------------------------------------------------ */
/* 7.1 Quantity gaps                                                   */
/* ------------------------------------------------------------------ */

/** Whole-chapter quantity: total questions against the configured minimum. */
export function quantityGaps(coverage: ChapterCoverage[], targets: CoverageTargetConfig): GapRecord[] {
  const out: GapRecord[] = [];
  const target = targets.chapter.minimum_total;

  /*
   * When no chapter minimum is configured the shortage cannot be computed. Emitting one
   * 'unconfigured' row per chapter would bury the real register under 223 identical notes,
   * so a single register-level record states the situation once, and it is honest about
   * being a configuration gap rather than a data gap.
   */
  if (target == null) {
    if (coverage.length === 0) return out;
    const zeroChapters = coverage.filter((c) => c.total === 0);
    if (zeroChapters.length === 0) {
      out.push({
        gap_id: gapId(['quantity', 'unconfigured']),
        category: 'quantity',
        subject_code: null,
        chapter_code: null,
        chapter: null,
        topic: null,
        subtopic: null,
        subtopic_id: null,
        dimension: 'chapter minimum',
        category_value: null,
        difficulty: null,
        question_type: null,
        cognitive: null,
        marks: null,
        current: coverage.length,
        target: null,
        gap: null,
        coverage_pct: null,
        priority: 'unconfigured',
        reason:
          `No minimum chapter total is configured, so no quantity shortage can be computed for any of the ${coverage.length} chapters. ` +
          'This is a configuration gap, not a data gap — nothing is scored as met or critical.',
        action: 'Set a minimum chapter total in Targets if chapter-level quantity targets are wanted, or record that none is required.',
        worklist_status: 'blocked',
        drill: {},
      });
    }
    // Zero-question chapters are a real gap whether or not a target exists.
    for (const ch of zeroChapters) {
      out.push(zeroGap(ch));
    }
    return out;
  }

  for (const ch of coverage) {
    const current = ch.total;
    const gap = Math.max(0, target - current);
    if (gap === 0) continue;
    out.push({
      gap_id: gapId(['quantity', ch.chapter_code, 'total']),
      category: 'quantity',
      subject_code: ch.subject_code,
      chapter_code: ch.chapter_code,
      chapter: ch.chapter,
      topic: null,
      subtopic: null,
      subtopic_id: null,
      dimension: 'chapter total',
      category_value: null,
      difficulty: null,
      question_type: null,
      cognitive: null,
      marks: null,
      current,
      target,
      gap,
      coverage_pct: target ? Math.round((current / target) * 1000) / 10 : null,
      priority: current === 0 ? 'critical' : priorityFor(current, target),
      reason: current === 0 ? 'This chapter holds zero questions — a total coverage gap.' : priorityExplanation(current, target),
      action: current === 0 ? 'Author questions for this chapter, or confirm it is out of scope.' : `Add ${gap} question${gap === 1 ? '' : 's'} to reach the configured minimum of ${target}.`,
      worklist_status: 'open',
      drill: { chapter: ch.chapter_code },
    });
  }
  return out;
}

function zeroGap(ch: ChapterCoverage): GapRecord {
  return {
    gap_id: gapId(['quantity', ch.chapter_code, 'total']),
    category: 'quantity',
    subject_code: ch.subject_code,
    chapter_code: ch.chapter_code,
    chapter: ch.chapter,
    topic: null,
    subtopic: null,
    subtopic_id: null,
    dimension: 'chapter total',
    category_value: null,
    difficulty: null,
    question_type: null,
    cognitive: null,
    marks: null,
    current: 0,
    target: 0,
    gap: 0,
    coverage_pct: 0,
    priority: 'critical',
    reason: 'This chapter holds zero questions. Reported regardless of whether a target is configured.',
    action: 'Author an initial question set for this chapter, or record it as out of scope.',
    worklist_status: 'open',
    drill: { chapter: ch.chapter_code },
  };
}

/* ------------------------------------------------------------------ */
/* 7.2 Classification gaps                                             */
/* ------------------------------------------------------------------ */

const DIM_META: Array<{ key: keyof ChapterCoverage; rule: keyof CoverageTargetConfig; label: string; filter: string }> = [
  { key: 'difficulty', rule: 'difficulty', label: 'difficulty', filter: 'difficulty' },
  { key: 'question_type', rule: 'question_type', label: 'question_type', filter: 'question_type' },
  { key: 'cognitive', rule: 'cognitive', label: 'cognitive', filter: 'cognitive' },
];

export function classificationGaps(coverage: ChapterCoverage[], targets: CoverageTargetConfig): GapRecord[] {
  const out: GapRecord[] = [];
  for (const ch of coverage) {
    for (const dim of DIM_META) {
      const rule = targets[dim.rule] as { target: number | null };
      const rows = ch[dim.key] as DimensionRow[];
      for (const row of rows) {
        const target = rule.target;
        const current = row.current;
        const notApplicable = (rule as unknown as { notApplicable?: string[] }).notApplicable?.includes(row.category) ?? false;
        if (notApplicable) continue;
        if (target == null) {
          out.push({
            gap_id: gapId(['classification', ch.chapter_code, dim.label, row.category]),
            category: 'classification',
            subject_code: ch.subject_code,
            chapter_code: ch.chapter_code,
            chapter: ch.chapter,
            topic: null,
            subtopic: null,
            subtopic_id: null,
            dimension: dim.label,
            category_value: row.category,
            difficulty: dim.label === 'difficulty' ? row.category : null,
            question_type: dim.label === 'question_type' ? row.category : null,
            cognitive: dim.label === 'cognitive' ? row.category : null,
            marks: null,
            current,
            target: null,
            gap: null,
            coverage_pct: null,
            priority: 'unconfigured',
            reason: priorityExplanation(current, null),
            action: `Set a ${dim.label} target, or mark ${row.category} as not applicable.`,
            worklist_status: 'blocked',
            drill: { chapter: ch.chapter_code, [dim.filter]: row.category },
          });
          continue;
        }
        const gap = Math.max(0, target - current);
        if (gap === 0) continue;
        out.push({
          gap_id: gapId(['classification', ch.chapter_code, dim.label, row.category]),
          category: 'classification',
          subject_code: ch.subject_code,
          chapter_code: ch.chapter_code,
          chapter: ch.chapter,
          topic: null,
          subtopic: null,
          subtopic_id: null,
          dimension: dim.label,
          category_value: row.category,
          difficulty: dim.label === 'difficulty' ? row.category : null,
          question_type: dim.label === 'question_type' ? row.category : null,
          cognitive: dim.label === 'cognitive' ? row.category : null,
          marks: null,
          current,
          target,
          gap,
          coverage_pct: target ? Math.round((current / target) * 1000) / 10 : null,
          priority: priorityFor(current, target),
          reason: priorityExplanation(current, target),
          action: `Author ${gap} more ${row.category} question${gap === 1 ? '' : 's'} in ${ch.chapter_code}.`,
          worklist_status: 'open',
          drill: { chapter: ch.chapter_code, [dim.filter]: row.category },
        });
      }
    }

    /*
     * Subtopic × difficulty / type / cognitive.
     *
     * A per-chapter target is NOT a per-subtopic target. Applying 15-per-difficulty to every
     * subtopic would demand 15 questions for each of ~10,000 subtopics and manufacture tens of
     * thousands of phantom gaps. The configured rule for subtopics is `targets.subtopic`, and
     * its default is null — meaning "no numeric target", reported as unconfigured.
     *
     * So a subtopic joint cell only produces a shortage when a subtopic target is explicitly
     * configured. Otherwise it produces nothing here: the zero-question case is covered by
     * structural gaps, which need no target.
     */
    const subtopicTarget = targets.subtopic.target;
    if (subtopicTarget == null) continue;
    for (const sub of ch.subtopics) {
      for (const [dim, ruleKey, filterKey] of [
        ['difficulty', 'difficulty', 'difficulty'],
        ['question_type', 'question_type', 'question_type'],
        ['cognitive', 'cognitive', 'cognitive'],
      ] as const) {
        const rule = { target: subtopicTarget };
        const bag = sub[dim] ?? {};
        for (const [value, n] of Object.entries(bag)) {
          const gap = Math.max(0, rule.target - n);
          if (gap === 0) continue;
          out.push({
            gap_id: gapId(['classification', ch.chapter_code, sub.subtopic_id, dim, value]),
            category: 'classification',
            subject_code: ch.subject_code,
            chapter_code: ch.chapter_code,
            chapter: ch.chapter,
            topic: null,
            subtopic: null,
            subtopic_id: sub.subtopic_id,
            dimension: `subtopic × ${dim}`,
            category_value: value,
            difficulty: dim === 'difficulty' ? value : null,
            question_type: dim === 'question_type' ? value : null,
            cognitive: dim === 'cognitive' ? value : null,
            marks: null,
            current: n,
            target: rule.target,
            gap,
            coverage_pct: rule.target ? Math.round((n / rule.target) * 1000) / 10 : null,
            priority: priorityFor(n, rule.target),
            reason: `Exact joint count for ${sub.subtopic_id} × ${dim}=${value} is ${n}, against the configured per-subtopic target of ${rule.target}. ${priorityExplanation(n, rule.target)}`,
            action: `Add ${gap} ${value} question${gap === 1 ? '' : 's'} to subtopic ${sub.subtopic_id}.`,
            worklist_status: 'open',
            drill: { chapter: ch.chapter_code, subtopic: sub.subtopic_id, [filterKey]: value },
          });
        }
      }
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* 7.3 Structural gaps                                                 */
/* ------------------------------------------------------------------ */

export function structuralGaps(inv: SubtopicInventory, coverage: ChapterCoverage[]): GapRecord[] {
  const out: GapRecord[] = [];

  for (const ch of coverage) {
    if (ch.total > 0) continue;
    out.push({
      gap_id: gapId(['structural', 'chapter', ch.chapter_code]),
      category: 'structural',
      subject_code: ch.subject_code,
      chapter_code: ch.chapter_code,
      chapter: ch.chapter,
      topic: null,
      subtopic: null,
      subtopic_id: null,
      dimension: 'chapter',
      category_value: null,
      difficulty: null,
      question_type: null,
      cognitive: null,
      marks: null,
      current: 0,
      target: 0,
      gap: 0,
      coverage_pct: 0,
      priority: 'critical',
      reason: 'Canonical chapter with zero questions. Blueprint membership is irrelevant here: this is a syllabus-coverage gap.',
      action: 'Author an initial question set for this chapter, or record it as out of scope.',
      worklist_status: 'open',
      drill: { chapter: ch.chapter_code },
    });
  }

  for (const node of inv.nodes) {
    if (node.total > 0) continue;
    out.push(zeroSubtopicGap(node));
  }

  return out;
}

function zeroSubtopicGap(node: SubtopicNode): GapRecord {
  return {
    gap_id: gapId(['structural', 'subtopic', node.subtopic_id]),
    category: 'structural',
    subject_code: node.subject_code,
    chapter_code: node.chapter_code,
    chapter: node.chapter,
    topic: node.topics.length === 1 ? node.topics[0] : null,
    subtopic: node.subtopic,
    subtopic_id: node.subtopic_id,
    dimension: 'subtopic',
    category_value: null,
    difficulty: null,
    question_type: null,
    cognitive: null,
    marks: null,
    current: 0,
    target: 0,
    gap: 0,
    coverage_pct: 0,
    priority: 'critical',
    reason: 'Canonical subtopic with zero questions. This is a syllabus-coverage gap; absence from a blueprint is not a defect and is not considered here.',
    action: 'Author questions for this subtopic, or confirm it is outside the taught syllabus.',
    worklist_status: 'open',
    drill: { subtopic: node.subtopic_id },
  };
}

/* ------------------------------------------------------------------ */
/* 7.4 Metadata gaps                                                   */
/* ------------------------------------------------------------------ */

/**
 * Metadata defects are measured **per chapter** by the data_quality view, so each row
 * here is a chapter-level deficiency. They are never summed into a "unique affected
 * questions" figure, because a question can carry several defects and the data does not
 * give us the overlap.
 */
export function metadataGaps(bySubject: Array<{ subject_code: string; total: number; defects: Record<string, number> }>): GapRecord[] {
  const out: GapRecord[] = [];
  for (const s of bySubject) {
    for (const kind of DEFECT_KINDS) {
      const count = s.defects[kind.key] ?? 0;
      if (count === 0) continue;
      out.push({
        gap_id: gapId(['metadata', s.subject_code, kind.key]),
        category: 'metadata',
        subject_code: s.subject_code,
        chapter_code: null,
        chapter: null,
        topic: null,
        subtopic: null,
        subtopic_id: null,
        dimension: kind.key,
        category_value: null,
        difficulty: null,
        question_type: null,
        cognitive: null,
        marks: null,
        current: s.total - count,
        target: s.total,
        gap: count,
        coverage_pct: s.total ? Math.round(((s.total - count) / s.total) * 1000) / 10 : null,
        priority: s.total && count / s.total >= 0.5 ? 'high' : s.total && count / s.total >= 0.25 ? 'medium' : 'low',
        reason: `${count.toLocaleString()} of ${s.total.toLocaleString()} questions in ${s.subject_code} have ${kind.label.toLowerCase()}. Measured per subject; questions may carry several defects, so this is not a count of distinct questions.`,
        action: kind.action,
        worklist_status: 'open',
        drill: { subject: s.subject_code },
      });
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* 7.5 Usability gaps                                                  */
/* ------------------------------------------------------------------ */

export interface UsabilityInput {
  statusRows: Array<{ status: string; total: number; usable: number; chapters: number }>;
  defectTotals: DefectTotals[];
  totalQuestions: number;
  eligibilityNote: string;
}

export function usabilityGaps(input: UsabilityInput): GapRecord[] {
  const out: GapRecord[] = [];
  for (const s of input.statusRows) {
    if (s.usable > 0) continue;
    out.push({
      gap_id: gapId(['usability', 'status', s.status]),
      category: 'usability',
      subject_code: null,
      chapter_code: null,
      chapter: null,
      topic: null,
      subtopic: null,
      subtopic_id: null,
      dimension: 'status',
      category_value: s.status,
      difficulty: null,
      question_type: null,
      cognitive: null,
      marks: null,
      current: 0,
      target: s.total,
      gap: s.total,
      coverage_pct: 0,
      priority: s.total / Math.max(1, input.totalQuestions) >= 0.25 ? 'critical' : s.total / Math.max(1, input.totalQuestions) >= 0.1 ? 'high' : 'medium',
      reason: `${s.total.toLocaleString()} questions carry status "${s.status}" across ${s.chapters} chapters; none of them satisfies the eligibility rule (${input.eligibilityNote}).`,
      action: `Progress these ${s.total.toLocaleString()} records to an eligible status, or record why they stay excluded.`,
      worklist_status: 'open',
      drill: { status: s.status },
    });
  }
  for (const key of ['objective_options_missing', 'diagrams_missing']) {
    const d = input.defectTotals.find((x) => x.key === key);
    if (!d || d.count === 0) continue;
    out.push({
      gap_id: gapId(['usability', key]),
      category: 'usability',
      subject_code: null,
      chapter_code: null,
      chapter: null,
      topic: null,
      subtopic: null,
      subtopic_id: null,
      dimension: key,
      category_value: null,
      difficulty: null,
      question_type: null,
      cognitive: null,
      marks: null,
      current: 0,
      target: d.count,
      gap: d.count,
      coverage_pct: 0,
      priority: d.count >= 100 ? 'high' : 'medium',
      reason: `${d.count.toLocaleString()} questions are eligible but cannot be used as-is (${d.label.toLowerCase()}), counted over already-eligible questions only.`,
      action: key === 'diagrams_missing' ? 'Attach the missing diagram assets.' : 'Supply the options and the answer key.',
      worklist_status: 'open',
      drill: {},
    });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Assembling the register                                             */
/* ------------------------------------------------------------------ */

export function buildGapRegister(input: {
  coverage: ChapterCoverage[];
  targets: CoverageTargetConfig;
  subtopics: SubtopicInventory;
  defectsBySubject: Array<{ subject_code: string; total: number; defects: Record<string, number> }>;
  defectTotals: DefectTotals[];
  statusRows: Array<{ status: string; total: number; usable: number; chapters: number }>;
  totalQuestions: number;
  eligibilityNote: string;
}): { gaps: GapRecord[]; summary: GapSummary } {
  const gaps = [
    ...quantityGaps(input.coverage, input.targets),
    ...classificationGaps(input.coverage, input.targets),
    ...structuralGaps(input.subtopics, input.coverage),
    ...metadataGaps(input.defectsBySubject),
    ...usabilityGaps({
      statusRows: input.statusRows,
      defectTotals: input.defectTotals,
      totalQuestions: input.totalQuestions,
      eligibilityNote: input.eligibilityNote,
    }),
  ];

  const by_category: Record<GapCategory, number> = { quantity: 0, classification: 0, structural: 0, metadata: 0, usability: 0 };
  const by_priority: Record<GapPriority, number> = { critical: 0, high: 0, medium: 0, low: 0, unconfigured: 0 };
  const shortage_by_category: Record<GapCategory, number> = { quantity: 0, classification: 0, structural: 0, metadata: 0, usability: 0 };

  for (const g of gaps) {
    by_category[g.category]++;
    by_priority[g.priority]++;
    if (g.category !== 'structural') shortage_by_category[g.category] += g.gap ?? 0;
  }

  const ORDER: Record<GapPriority, number> = { critical: 0, high: 1, medium: 2, low: 3, unconfigured: 4 };
  gaps.sort((a, b) => ORDER[a.priority] - ORDER[b.priority] || (b.gap ?? 0) - (a.gap ?? 0) || a.gap_id.localeCompare(b.gap_id));

  return {
    gaps,
    summary: { total: gaps.length, by_category, by_priority, shortage_by_category },
  };
}

/** Columns for every gap export, so screen and spreadsheet cannot disagree. */
export const GAP_COLUMNS: Array<{ key: keyof GapRecord; header: string; width: number; type?: 'number' }> = [
  { key: 'gap_id', header: 'Gap ID', width: 42 },
  { key: 'subject_code', header: 'Subject Code', width: 12 },
  { key: 'chapter_code', header: 'Chapter Code', width: 18 },
  { key: 'chapter', header: 'Chapter Name', width: 34 },
  { key: 'topic', header: 'Topic', width: 26 },
  { key: 'subtopic', header: 'Subtopic', width: 30 },
  { key: 'subtopic_id', header: 'Subtopic ID', width: 24 },
  { key: 'category', header: 'Gap Category', width: 15 },
  { key: 'dimension', header: 'Dimension', width: 20 },
  { key: 'category_value', header: 'Dimension Value', width: 18 },
  { key: 'difficulty', header: 'Difficulty', width: 11 },
  { key: 'question_type', header: 'Question Type', width: 14 },
  { key: 'cognitive', header: 'Cognitive Level', width: 15 },
  { key: 'marks', header: 'Marks', width: 8 },
  { key: 'current', header: 'Current Count', width: 13, type: 'number' },
  { key: 'target', header: 'Target Count', width: 12, type: 'number' },
  { key: 'gap', header: 'Gap Count', width: 10, type: 'number' },
  { key: 'coverage_pct', header: 'Coverage %', width: 11, type: 'number' },
  { key: 'priority', header: 'Priority', width: 12 },
  { key: 'reason', header: 'Gap Reason', width: 60 },
  { key: 'action', header: 'Suggested Action', width: 50 },
  { key: 'worklist_status', header: 'Worklist Status', width: 15 },
];

export function gapToCsv(gaps: GapRecord[]): string {
  const cell = (v: unknown): string => {
    if (v == null) return '';
    const s = String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = GAP_COLUMNS.map((c) => c.header).join(',');
  const body = gaps.map((g) => GAP_COLUMNS.map((c) => cell(g[c.key])).join(',')).join('\r\n');
  return `${head}\r\n${body}\r\n`;
}
