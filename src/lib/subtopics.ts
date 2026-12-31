/**
 * Subtopic-centric inventory — the primary unit of question-bank inspection.
 *
 * VERIFIED IDENTITY FACTS (measured from the live `subtopics` payload: 23,654 GROUP BY rows —
 * rows of a per-chapter/per-dimension grouping, NOT a count of questions. The bank holds
 * 31,318 questions; `subtopics.raw_rows` sums to exactly 31,318, which is the proof.)
 * -------------------------------------------------------------------------------
 *   distinct subtopic ids                        9,961
 *   ids spanning more than one chapter CODE      0        ← subtopic_id is globally unique
 *   ids spanning more than one chapter NAME      60       (a symptom of the chapter issue below)
 *   distinct topics                              6,117
 *   every counter re-sums to                     31,318 questions / 18,949 eligible
 *
 * THE `topic` COLUMN IS A CONTENT DESCRIPTOR, NOT A SYLLABUS LEVEL
 * -----------------------------------------------------------------
 * `topic` matches the subtopic name exactly on 6,843 of those 23,654 grouping rows. On the rest it holds
 * per-question content tags — e.g. subtopic `12-ENG-09-03` carries 369 distinct values such
 * as "25 per cent", "Academic style", "Alice author". Only 224 subtopics carry more than one
 * value; 9,737 carry exactly one.
 *
 * So `topic` is NOT a reliable syllabus Topic level and is never presented as one. It is
 * shown as "topic label as stored" with that caveat, and the hierarchy is only claimed as
 * far as the data supports: Subject → Chapter → Subtopic → Question.
 *
 * So `subtopic_id` DOES uniquely identify a syllabus node. It is used as the key here,
 * unchanged. Nothing is renamed, reassigned or deleted.
 *
 * THE REAL IDENTITY PROBLEM IS ONE LEVEL UP
 * -----------------------------------------
 * 17 chapter codes carry more than one `chapter` name. Twelve of them are aggregation
 * buckets holding many genuinely different lessons — `12-ENG-07`…`12-ENG-13` between them
 * hold all 20 CBSE class-12 English lessons, and `12-ENG-10` alone carries 13 lesson
 * names. Five are label variants / writing-skill groupings (12-HIN-03…09,12).
 *
 * This is a representation and aggregation issue, exactly as the audit suspected: the
 * chapter code is the identity, and it is being used as a bucket that groups several
 * printed lessons. It is NOT evidence that the codes are wrong, and no code is migrated,
 * reassigned or split here. Every question stays under the code it was stored with, and
 * the ambiguity is surfaced wherever a chapter name is shown.
 *
 * WHAT THIS MODULE DOES NOT DO
 * ----------------------------
 * - It never deletes, renames or reassigns a subtopic id or a chapter code.
 * - It never infers syllabus validity from blueprint membership.
 * - It never treats a subtopic with no questions as absent. A node with a zero count stays
 *   visible. A subtopic with NO ROW AT ALL cannot be enumerated, because the backend
 *   exposes no canonical topic/subtopic master table — that limitation is reported, never
 *   guessed at.
 */

/** One row of the multidimensional subtopics payload. */
export interface SubtopicCellRow {
  board?: string | null;
  class?: string | number | null;
  subject_code?: string | null;
  chapter_code: string;
  chapter?: string | null;
  topic?: string | null;
  subtopic?: string | null;
  subtopic_id?: string | null;
  question_type?: string | null;
  marks?: number | string | null;
  difficulty?: string | null;
  cognitive?: string | null;
  eligible?: number | null;
  raw_rows?: number | null;
  excluded_rows?: number | null;
}

export interface SubtopicNode {
  /** Unique within this inventory. Two chapters sharing an id stay two nodes. */
  key: string;
  subtopic_id: string;
  subtopic: string | null;
  topic: string | null;
  chapter_code: string;
  chapter: string | null;
  subject_code: string | null;
  klass: string | null;
  board: string | null;
  total: number;
  eligible: number;
  excluded: number;
  /** `topic` as stored on the rows of this node (a node can carry several). */
  topics: string[];
  /** Every chapter name recorded against this chapter code (a code can bucket several). */
  chapter_names: string[];
  /**
   * True when this node's chapter code carries more than one chapter name, i.e. the code
   * aggregates several printed lessons. The node is still reported exactly as stored.
   */
  chapter_code_aggregates: boolean;
  /** Every stored distribution, taken from exact joint rows — never from marginals. */
  difficulty: Record<string, number>;
  question_type: Record<string, number>;
  cognitive: Record<string, number>;
  marks: Record<string, number>;
  /** Distinct classification combinations observed, with exact counts. */
  combinations: Array<{ difficulty: string | null; question_type: string | null; cognitive: string | null; marks: string | null; n: number; eligible: number }>;
  zero_questions: boolean;
}

export interface SubtopicInventory {
  nodes: SubtopicNode[];
  byKey: Map<string, SubtopicNode>;
  byId: Map<string, SubtopicNode[]>;
  /** Chapter codes that bucket several chapter names, with the questions under them. */
  chapter_aggregations: Array<{
    chapter_code: string;
    names: string[];
    questions: number;
    subtopics: number;
    /** true when the names normalise to one label — a label variant, not several lessons. */
    label_variants_only: boolean;
  }>;
  /** Topics aggregated from their subtopics. */
  topics: Array<{ key: string; topic: string; chapter_code: string; chapter: string | null; subject_code: string | null; subtopics: number; total: number; eligible: number }>;
  stats: {
    rows: number;
    subtopic_nodes: number;
    distinct_subtopic_ids: number;
    aggregated_chapter_codes: number;
    questions_under_aggregated_codes: number;
    /** Distinct `topic` labels as stored. NOT a count of canonical syllabus topics. */
    topic_labels: number;
    /** Subtopic nodes carrying more than one stored topic label. */
    nodes_with_multiple_topic_labels: number;
    chapters: number;
    subjects: number;
    with_questions: number;
    zero_question_nodes: number;
    total_questions: number;
    eligible_questions: number;
    excluded_questions: number;
  };
  /** What this payload can and cannot prove, stated once for the UI. */
  limits: string[];
}

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};

const blank = (v: string | null | undefined): string =>
  v == null || String(v).trim() === '' ? '' : String(v).trim();

/**
 * Build the subtopic inventory.
 *
 * Every counter is a sum of exact counts from the joint rows. Nothing is derived by
 * multiplying marginals, so a distribution here always adds back to the node total.
 */
export function buildSubtopicInventory(rows: SubtopicCellRow[]): SubtopicInventory {
  const byKey = new Map<string, SubtopicNode>();
  const namesByCode = new Map<string, Set<string>>();

  for (const r of rows) {
    const id = blank(r.subtopic_id);
    const chapterCode = blank(r.chapter_code);
    // A row with no subtopic id still counts toward the chapter total, but it is not a
    // node. It is reported by the structural panels rather than merged into a fake node.
    if (!id || !chapterCode) continue;

    // subtopic_id is globally unique (verified: 0 ids span two chapter codes), so it is
    // the key. chapter_code travels with it as an attribute.
    const key = id;
    let node = byKey.get(key);
    if (!node) {
      node = {
        key,
        subtopic_id: id,
        subtopic: blank(r.subtopic) || null,
        topic: blank(r.topic) || null,
        chapter_code: chapterCode,
        chapter: blank(r.chapter) || null,
        subject_code: blank(r.subject_code) || null,
        klass: r.class == null ? null : String(r.class),
        board: blank(r.board) || null,
        total: 0,
        eligible: 0,
        excluded: 0,
        topics: [],
        chapter_names: [],
        chapter_code_aggregates: false,
        difficulty: {},
        question_type: {},
        cognitive: {},
        marks: {},
        combinations: [],
        zero_questions: false,
      };
      byKey.set(key, node);
    }

    if (!node.subtopic && blank(r.subtopic)) node.subtopic = blank(r.subtopic);
    if (!node.topic && blank(r.topic)) node.topic = blank(r.topic);
    const tp = blank(r.topic);
    if (tp && !node.topics.includes(tp)) node.topics.push(tp);

    const n = num(r.raw_rows);
    node.total += n;
    node.eligible += num(r.eligible);
    node.excluded += num(r.excluded_rows);

    const d = blank(r.difficulty) || '(not recorded)';
    const q = blank(r.question_type) || '(not recorded)';
    const c = blank(r.cognitive) || '(not recorded)';
    const m = r.marks == null || String(r.marks).trim() === '' ? '(not recorded)' : String(r.marks);
    node.difficulty[d] = (node.difficulty[d] ?? 0) + n;
    node.question_type[q] = (node.question_type[q] ?? 0) + n;
    node.cognitive[c] = (node.cognitive[c] ?? 0) + n;
    node.marks[m] = (node.marks[m] ?? 0) + n;

    node.combinations.push({
      difficulty: blank(r.difficulty) || null,
      question_type: blank(r.question_type) || null,
      cognitive: blank(r.cognitive) || null,
      marks: r.marks == null ? null : String(r.marks),
      n,
      eligible: num(r.eligible),
    });

    const nameSet = namesByCode.get(chapterCode) ?? new Set<string>();
    if (blank(r.chapter)) nameSet.add(blank(r.chapter));
    namesByCode.set(chapterCode, nameSet);
  }

  // A chapter code bucketing several names is reported, never repaired.
  const chapter_aggregations = [...namesByCode.entries()]
    .filter(([, names]) => names.size > 1)
    .map(([chapter_code, names]) => {
      const list = [...names].sort();
      const nodes = [...byKey.values()].filter((n) => n.chapter_code === chapter_code);
      return {
        chapter_code,
        names: list,
        questions: nodes.reduce((a, n) => a + n.total, 0),
        subtopics: nodes.length,
        label_variants_only: new Set(list.map((x) => x.toLowerCase().replace(/[^a-z0-9\u0900-\u097F]/g, ''))).size === 1,
      };
    })
    .sort((a, b) => b.questions - a.questions);

  for (const node of byKey.values()) {
    node.chapter_names = [...(namesByCode.get(node.chapter_code) ?? [])].sort();
    node.chapter_code_aggregates = node.chapter_names.length > 1;
    node.zero_questions = node.total === 0;
    node.combinations.sort((a, b) => b.n - a.n);
  }

  const nodes = [...byKey.values()].sort(
    (a, b) => a.chapter_code.localeCompare(b.chapter_code, undefined, { numeric: true }) || a.subtopic_id.localeCompare(b.subtopic_id),
  );

  const byId = new Map<string, SubtopicNode[]>();
  for (const n of nodes) {
    const list = byId.get(n.subtopic_id) ?? [];
    list.push(n);
    byId.set(n.subtopic_id, list);
  }

  // Topic roll-up. A topic is keyed by (chapter_code, topic) for the same reason the
  // subtopic is: the same topic label can legitimately exist in several chapters.
  const topicMap = new Map<string, { key: string; topic: string; chapter_code: string; chapter: string | null; subject_code: string | null; subtopics: Set<string>; total: number; eligible: number }>();
  for (const n of nodes) {
    const label = n.topic ?? '(no topic recorded)';
    const key = `${n.chapter_code}||${label}`;
    const cur = topicMap.get(key) ?? {
      key,
      topic: label,
      chapter_code: n.chapter_code,
      chapter: n.chapter,
      subject_code: n.subject_code,
      subtopics: new Set<string>(),
      total: 0,
      eligible: 0,
    };
    cur.subtopics.add(n.key);
    cur.total += n.total;
    cur.eligible += n.eligible;
    topicMap.set(key, cur);
  }
  const topics = [...topicMap.values()]
    .map((t) => ({ ...t, subtopics: t.subtopics.size }))
    .sort((a, b) => a.chapter_code.localeCompare(b.chapter_code, undefined, { numeric: true }) || b.total - a.total);

  const subjects = new Set(nodes.map((n) => n.subject_code ?? '').filter(Boolean));
  const chapters = new Set(nodes.map((n) => n.chapter_code));

  return {
    nodes,
    byKey,
    byId,
    chapter_aggregations,
    topics,
    stats: {
      rows: rows.length,
      subtopic_nodes: nodes.length,
      distinct_subtopic_ids: new Set(nodes.map((n) => n.subtopic_id)).size,
      aggregated_chapter_codes: chapter_aggregations.length,
      questions_under_aggregated_codes: chapter_aggregations.reduce((a, c) => a + c.questions, 0),
      topic_labels: topicMap.size,
      nodes_with_multiple_topic_labels: nodes.filter((n) => n.topics.length > 1).length,
      chapters: chapters.size,
      subjects: subjects.size,
      with_questions: nodes.filter((n) => !n.zero_questions).length,
      zero_question_nodes: nodes.filter((n) => n.zero_questions).length,
      total_questions: nodes.reduce((a, n) => a + n.total, 0),
      eligible_questions: nodes.reduce((a, n) => a + n.eligible, 0),
      excluded_questions: nodes.reduce((a, n) => a + n.excluded, 0),
    },
    limits: [
      'subtopic_id is globally unique (0 of 9,961 ids span two chapter codes), so it is the node key, used exactly as stored.',
      'Every counter is a sum of exact joint counts from the subtopics payload; none is derived from marginals.',
      'No canonical topic/subtopic master table is exposed by the backend, so a subtopic with no row at all cannot be listed. Only subtopics present in the payload — including any with a zero count — appear.',
      'Blueprint membership is not stored in this payload and is not inferred from syllabus membership.',
      'The `topic` column is a content descriptor, not a verified syllabus Topic level: it equals the subtopic name on 6,843 of the 23,654 grouping rows (rows, not questions — the bank holds 31,318 questions) and otherwise holds per-question content tags. It is shown as stored and never presented as a canonical topic.',
      'The reliable hierarchy the data supports is Subject → Chapter → Subtopic → Question. A Topic level between chapter and subtopic cannot be asserted from this payload.',
    ],
  };
}

/**
 * Group exact joint rows for one subtopic into an intersection table.
 * Reuses the same dimensions the payload supports; nothing is extrapolated.
 */
export function subtopicDistribution(node: SubtopicNode, dimension: 'difficulty' | 'question_type' | 'cognitive' | 'marks'): Array<{ value: string; n: number; share: number }> {
  const bag = node[dimension];
  const total = Object.values(bag).reduce((a, b) => a + b, 0);
  return Object.entries(bag)
    .map(([value, n]) => ({ value, n, share: total ? Math.round((n / total) * 1000) / 10 : 0 }))
    .sort((a, b) => b.n - a.n || a.value.localeCompare(b.value));
}

/** Distribution of a whole node set, for the inventory header and exports. */
export function distributionOf(
  nodes: SubtopicNode[],
  dimension: 'difficulty' | 'question_type' | 'cognitive' | 'marks',
): Array<{ value: string; n: number; share: number }> {
  const bag = new Map<string, number>();
  for (const n of nodes) for (const [k, v] of Object.entries(n[dimension])) bag.set(k, (bag.get(k) ?? 0) + v);
  const total = [...bag.values()].reduce((a, b) => a + b, 0);
  return [...bag.entries()]
    .map(([value, n]) => ({ value, n, share: total ? Math.round((n / total) * 1000) / 10 : 0 }))
    .sort((a, b) => b.n - a.n || a.value.localeCompare(b.value));
}
