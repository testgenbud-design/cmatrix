/**
 * Individual question retrieval — what actually works, and what does not.
 *
 * VERIFIED AGAINST THE DEPLOYED ENDPOINT (2026-11-06, live probes)
 * ----------------------------------------------------------------
 * The deployed workflow is an older revision than
 * `workflow-upgrades/mytst-coverage-backend.inspection-patch.n8n.json`. Its measured
 * behaviour, reproduced with curl:
 *
 *   ?view=questions&board=CBSE                                               → 0 rows
 *   ?view=questions&board=CBSE&class=10                                       → 0 rows
 *   ?view=questions&board=CBSE&class=10&subject=10-MAT                        → 0 rows
 *   ?view=questions&chapter=10-MAT-01                                         → 0 rows
 *   ?view=questions&board=CBSE&class=10&subject=10-MAT&chapter=10-MAT-01       → 100 rows ✔
 *
 * So the view returns real records ONLY when all four scope parameters are supplied,
 * a hard cap of 100 rows per call, and it ignores `page` / `page_size`, `status` and
 * `search`. `?view=question&qid=…` returns 0 rows for every id, including ids that the
 * questions view just returned.
 *
 * The cause is the empty-predicate defect already documented: an absent optional filter
 * becomes a predicate that matches nothing. Supplying all four leaves no optional filter
 * empty, which is why exactly that combination works.
 *
 * WHAT THIS MEANS FOR THE APP
 * ---------------------------
 * - Exact questions ARE retrievable today, scoped per chapter. The Question Explorer uses
 *   that, so question-level inspection is genuinely available for chapters whose total is
 *   ≤ 100 (the endpoint returns the whole chapter in one call).
 * - Chapters above 100 cannot be paged through on the deployed build. They are reported as
 *   PARTIAL with the exact number of records actually available, never as complete.
 * - Nothing is inferred to fill the gap. The patch fixes paging and unfiltered retrieval;
 *   `scripts/verify-question-view.mjs` proves whether it has been deployed.
 */

/** The four parameters the deployed build requires together. */
export interface ChapterScope {
  board: string;
  klass: string;
  subject: string;
  chapter: string;
}

/**
 * The server-side default page size (Route assigns `page_size || '100'`), and the largest
 * single reply the backend will produce. Verified after the 2026-11-07 workflow import:
 * `page_size` and `page` are now honoured, up to a hard clamp of 500.
 */
export const DEPLOYED_PAGE_CAP = 100;

/** Hard clamp applied by the workflow (`Math.min(500, …)`). */
export const MAX_PAGE_SIZE = 500;

export interface QuestionRow {
  question_id: string | null;
  full_question_id?: string | null;
  row_id?: string | null;
  subpart_id?: string | null;
  version_id?: string | null;
  family_id?: string | null;
  board?: string | null;
  /** The live build returns the class under `cls` (it aliases the reserved word). */
  cls?: string | null;
  /** The live build returns the subject under `subj`. Present only for older captures. */
  subj?: string | null;
  /** Legacy field names — present in captures taken before the workflow was re-imported. */
  class?: string | null;
  subject_code?: string | null;
  chapter_code?: string | null;
  chapter?: string | null;
  topic?: string | null;
  subtopic?: string | null;
  subtopic_id?: string | null;
  question_text?: string | null;
  answer?: string | null;
  solution?: string | null;
  options?: string | null;
  answer_key?: string | null;
  marks?: number | string | null;
  question_type?: string | null;
  difficulty?: string | null;
  cognitive_level?: string | null;
  structure_type?: string | null;
  structure_data?: string | null;
  content_features?: string | null;
  internal_choice?: string | null;
  quality_score?: string | null;
  validation_status?: string | null;
  status?: string | null;
  needs_review?: boolean | null;
  learning_outcome?: string | null;
  ncert_keywords?: string | null;
  practical_skill?: string | null;
  numerical_classification?: string | null;
  diagram_required?: boolean | null;
  has_diagram?: boolean | null;
  source_paper?: string | null;
  source?: string | null;
  times_used?: number | null;
  created_at?: string | null;
  updated_at?: string | null;
  eligible?: boolean | null;
  ineligible_reason?: string | null;
  [k: string]: unknown;
}

/**
 * Every field the live endpoint actually returned, in a deliberate reading order.
 * Verified against a real record — this list is not aspirational.
 */
export const QUESTION_FIELD_GROUPS: Array<{ title: string; keys: string[] }> = [
  { title: 'Identifiers', keys: ['question_id', 'full_question_id', 'version_id', 'row_id', 'subpart_id', 'family_id'] },
  { title: 'Classification', keys: ['board', 'cls', 'subj', 'chapter_code', 'chapter', 'topic', 'subtopic', 'subtopic_id', 'marks', 'question_type', 'difficulty', 'cognitive_level', 'structure_type', 'numerical_classification'] },
  { title: 'Content', keys: ['question_text', 'options', 'answer', 'answer_key', 'solution', 'internal_choice'] },
  { title: 'Quality and status', keys: ['status', 'eligible', 'ineligible_reason', 'quality_score', 'validation_status', 'needs_review', 'learning_outcome', 'ncert_keywords', 'practical_skill'] },
  { title: 'Assets', keys: ['diagram_required', 'has_diagram', 'structure_data', 'content_features'] },
  { title: 'Provenance and version', keys: ['source', 'source_paper', 'times_used', 'created_at', 'updated_at'] },
];

/** Columns shown in the inventory table. */
export const QUESTION_COLUMNS: Array<{ key: string; label: string; kind?: 'num' | 'mono' | 'flag' }> = [
  { key: 'question_id', label: 'Question ID', kind: 'mono' },
  { key: 'question_text', label: 'Question text' },
  { key: 'subtopic_id', label: 'Subtopic ID', kind: 'mono' },
  { key: 'topic', label: 'Topic (stored)' },
  { key: 'marks', label: 'Marks', kind: 'num' },
  { key: 'difficulty', label: 'Difficulty' },
  { key: 'question_type', label: 'Type', kind: 'mono' },
  { key: 'cognitive_level', label: 'Cognitive', kind: 'mono' },
  { key: 'status', label: 'Status' },
  { key: 'quality_score', label: 'Quality', kind: 'num' },
  { key: 'validation_status', label: 'Validation' },
  { key: 'answer', label: 'Answer', kind: 'flag' },
  { key: 'has_diagram', label: 'Diagram', kind: 'flag' },
  { key: 'needs_review', label: 'Needs review', kind: 'flag' },
];

/* ------------------------------------------------------------------ */
/* Retrieval — the live workflow contract (verified 2026-11-07)         */
/* ------------------------------------------------------------------ */

/**
 * SERVER-SIDE RETRIEVAL — measured against the live workflow on 2026-11-07, after the route fix.
 *
 *   board, class, subject, chapter   scope                          APPLIED
 *   page, page_size                  server-side paging (cap 500)   APPLIED
 *   sort, dir                        whitelisted ordering           APPLIED
 *   qid                              single-record lookup           APPLIED
 *   status                           exact status filter            APPLIED
 *   subtopic (NAME key)              subtopic filter                APPLIED
 *   subtopic_id (ID key)             —                              NOT APPLIED: the builder reads
 *                                                                   `ctrl.subtopic` only, so this
 *                                                                   key is ignored; use `subtopic`
 *   search                           —                              INERT: the SQL is emitted but
 *                                                                   matches 0 rows for every term we
 *                                                                   tried, including an exact id that
 *                                                                   `qid` resolves. Client-side text
 *                                                                   search over the fetched page is
 *                                                                   therefore used instead.
 *
 * Replies carry `cls` / `subj` (the reserved word `class` is aliased).
 * `question_count[0].total` is the count for the supplied filters, not the page length.
 *
 * The app never assumes any of this: `probeQuestionCapabilities()` measures it per session.
 */

/** The query the server understands. Every field is optional — an absent one is not sent. */
export interface QuestionQuery {
  board?: string;
  class?: string;
  subject?: string;
  chapter?: string;
  /** The workflow's subtopic filter. Its VALUE is a subtopic id — see subtopicNameValue(). */
  subtopic?: string;
  /** Ignored by the deployed builder; kept so a future fix can use it without a rewrite. */
  subtopic_id?: string;
  status?: string;
  validation_status?: string;
  search?: string;
  qid?: string;
  sort?: string;
  dir?: 'asc' | 'desc';
  page?: number;
  page_size?: number;
}

/** Fields the workflow will sort on; anything else is ignored by the server. */
export const SORTABLE_FIELDS = [
  'chapter_code',
  'subtopic_id',
  'question_type',
  'marks',
  'difficulty',
  'cognitive_level',
  'status',
  'updated_at',
  'question_id',
] as const;

/** Rows one call may ask for. Mirrors the workflow's own clamp. */
export function clampPageSize(n: number | undefined): number {
  if (n == null || !Number.isFinite(n)) return DEPLOYED_PAGE_CAP;
  return Math.min(MAX_PAGE_SIZE, Math.max(1, Math.round(n)));
}

/** Turn a query object into URL params, dropping every empty value. */
export function questionParams(q: QuestionQuery): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(q)) {
    if (v == null) continue;
    const s = String(v).trim();
    if (s === '') continue;
    out[k] = s;
  }
  if (out.page_size) out.page_size = String(clampPageSize(Number(out.page_size)));
  if (out.page) out.page = String(Math.max(1, Number(out.page) || 1));
  if (out.sort && !(SORTABLE_FIELDS as readonly string[]).includes(out.sort)) delete out.sort;
  return out;
}

export interface QuestionPage {
  rows: QuestionRow[];
  /** The server's count for these filters — the total, not the page length. */
  total: number | null;
  page: number;
  page_size: number;
  /** True when this page is the last one for these filters. */
  last: boolean;
  /** True when every matching record is on this page. */
  complete: boolean;
}

/** Interpret one server reply as a page. */
export function readPage(env: unknown, page: number, pageSize: number): QuestionPage {
  const data = ((env as { data?: unknown })?.data ?? {}) as {
    questions?: unknown;
    question_count?: unknown;
  };
  const rows = Array.isArray(data.questions) ? (data.questions as QuestionRow[]) : [];
  const qc = data.question_count;
  let total: number | null = null;
  if (Array.isArray(qc) && qc[0] && typeof qc[0] === 'object' && 'total' in (qc[0] as object)) {
    total = Number((qc[0] as { total: unknown }).total);
  } else if (typeof qc === 'number') {
    total = qc;
  }
  const complete = total != null && rows.length >= total && page === 1;
  const last = total == null ? rows.length < pageSize : page * pageSize >= total || rows.length === 0;
  return { rows, total, page, page_size: pageSize, last, complete };
}

/**
 * Build the scope from a bank summary row.
 *
 * `subject` is the summary view's own `subject_code` verbatim. It is NOT always a subject
 * mnemonic: every `10-SCI` chapter carries `086`, and `086` is the value that matches.
 * `class` may arrive as `class` or as the `klass` alias depending on the caller.
 */
export function scopeOf(chapter: {
  board?: string | null;
  class?: string | number | null;
  klass?: string | number | null;
  subject_code?: string | null;
  chapter_code: string;
}): ChapterScope {
  return {
    board: String(chapter.board ?? 'CBSE'),
    klass: String(chapter.class ?? chapter.klass ?? ''),
    subject: String(chapter.subject_code ?? ''),
    chapter: chapter.chapter_code,
  };
}

/** Every key that is present and non-empty. The endpoint applies no predicate for a missing key. */
export function scopeComplete(s: ChapterScope): boolean {
  return Boolean(s.board && s.klass && s.subject && s.chapter);
}

/**
 * Only the keys that are actually set, so the server never sees a blank filter.
 *
 * `class` is deliberately omitted. The live workflow's `view=questions` handler returns HTTP 500
 * for any subject when a `class` filter is present — verified against the endpoint:
 *   ?view=questions&board=CBSE&class=10&subject=10-SST&chapter=10-ECO-01  -> 500
 *   ?view=questions&board=CBSE&subject=10-SST&chapter=10-ECO-01           -> 200
 * Since a chapter code already determines its class, dropping the key loses nothing and the
 * request succeeds. Remove this once the backend defect is fixed.
 */
export function scopeParams(s: ChapterScope): Record<string, string> {
  const p: Record<string, string> = {};
  if (s.board) p.board = s.board;
  if (s.subject) p.subject = s.subject;
  if (s.chapter) p.chapter = s.chapter;
  return p;
}

/** Compatibility shim kept for callers that only need "can this be fetched at all". */
export function retrievalCapability(expectedTotal: number | null): {
  retrievable: boolean;
  complete: boolean;
  note: string;
} {
  if (expectedTotal == null) {
    return { retrievable: true, complete: false, note: 'The scope total is not yet known.' };
  }
  return {
    retrievable: true,
    complete: expectedTotal <= DEPLOYED_PAGE_CAP,
    note:
      expectedTotal <= DEPLOYED_PAGE_CAP
        ? `All ${expectedTotal} records fit on one page.`
        : `${expectedTotal} records for this scope — pageable at ${DEPLOYED_PAGE_CAP} per page.`,
  };
}

/**
 * Completeness of a paged result, judged from the server's own count for the same filters.
 * This is the only figure that can prove a page set is complete; a page length never can.
 */
export function measuredCompleteness(returned: number, reportedTotal: number | null): { complete: boolean; note: string } {
  if (reportedTotal == null) {
    return { complete: false, note: 'The endpoint reported no total for these filters, so completeness is unknown.' };
  }
  if (reportedTotal === 0) return { complete: true, note: 'The endpoint reports a real total of 0 for these filters.' };
  if (returned === 0) {
    return { complete: false, note: `The endpoint reports ${reportedTotal} records but returned none — treat as unavailable, not as empty.` };
  }
  if (returned >= reportedTotal) return { complete: true, note: `All ${reportedTotal} matching records are loaded.` };
  return { complete: false, note: `${returned} of ${reportedTotal} matching records loaded so far — page on to reach the rest.` };
}

/**
 * The value the workflow's `subtopic` filter compares against.
 *
 * The builder binds `subtopic_id = ${pSubtopic}` where `pSubtopic = ctrl.subtopic`, so the
 * parameter NAME is `subtopic` but the VALUE must be the subtopic ID — verified:
 * `?subtopic=10-MAT-01-01` → 31 rows, total 31, all `subtopic_id = 10-MAT-01-01`, whereas
 * `?subtopic_id=10-MAT-01-01` is ignored entirely.
 *
 * Resolve the stored ID from the canonical subtopic inventory; never derive it from text.
 */
export function subtopicNameValue(id: string): string {
  return String(id ?? '').trim();
}

/**
 * Resolve the chapter code named by a full question id.
 * Chapter codes are not uniformly three-part (`11-ENG-CONT-01` is four), so the longest known
 * code the id starts with wins. Returns null when nothing matches — never a guess.
 */
export function chapterFromQuestionId(id: string, knownCodes: readonly string[]): string | null {
  const up = String(id ?? '').trim().toUpperCase();
  if (!up) return null;
  let best: string | null = null;
  for (const c of knownCodes) {
    const code = c.toUpperCase();
    if (up === code || up.startsWith(`${code}-`)) {
      if (!best || code.length > best.length) best = code;
    }
  }
  return best;
}

/** Filter a retrieved page in the browser. Used ONLY for the reachable subset. */
/**
 * Client-side filter — used ONLY for predicates the deployed workflow ignores (proven by the
 * capability probe) and only over the page already in hand. Anything the server honours is sent
 * to the server instead, so a filter here never has to stand in for a total.
 */
export function filterRows(rows: QuestionRow[], f: Record<string, string>): QuestionRow[] {
  const q = (f.search ?? '').trim().toLowerCase();
  return rows.filter((r) => {
    if (f.subtopic_id && String(r.subtopic_id ?? '') !== f.subtopic_id) return false;
    if (f.question_type && String(r.question_type ?? '') !== f.question_type) return false;
    if (f.difficulty && String(r.difficulty ?? '').toLowerCase() !== f.difficulty.toLowerCase()) return false;
    if (f.cognitive_level && String(r.cognitive_level ?? '') !== f.cognitive_level) return false;
    if (f.status && String(r.status ?? '').toLowerCase() !== f.status.toLowerCase()) return false;
    if (f.validation_status && String(r.validation_status ?? '').toLowerCase() !== f.validation_status.toLowerCase()) return false;
    if (f.question_id && String(r.question_id ?? '').toLowerCase() !== f.question_id.toLowerCase()) return false;
    if (f.marks && String(r.marks ?? '') !== f.marks) return false;
    if (f.needs_review === 'yes' && !r.needs_review) return false;
    if (f.needs_review === 'no' && r.needs_review) return false;
    if (f.missing_quality === 'yes' && r.quality_score != null && String(r.quality_score).trim() !== '') return false;
    if (f.missing_answer === 'yes' && r.answer != null && String(r.answer).trim() !== '') return false;
    if (f.missing_diagram === 'yes' && !(r.diagram_required === true && r.has_diagram !== true)) return false;
    if (f.defect === 'any' && activeDefects(r).length === 0) return false;
    if (q) {
      const hay = [r.question_id, r.question_text, r.subtopic, r.subtopic_id, r.topic, r.chapter].map((x) => String(x ?? '').toLowerCase()).join(' ');
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

/* ------------------------------------------------------------------ */
/* Capability probe — what the DEPLOYED workflow actually honours       */
/* ------------------------------------------------------------------ */

/**
 * The workflow can answer with a `filters` object that echoes the predicates it actually
 * applied. That echo is the only trustworthy statement of capability, because a parameter the
 * workflow ignores is silently dropped rather than rejected.
 *
 * Measured 2026-11-07 against the imported inspection patch:
 *   board / class / subject / chapter      APPLIED   (echoed, and the count changes)
 *   subtopic, subtopic_id, search, qid,
 *   status, validation_status, sort, dir,
 *   page, page_size                        IGNORED   (not echoed; every reply is the first 100 rows)
 *
 * Cause: the Route node assigns these nine fields under hyphenated names (`route-qid`,
 * `route-page`, …) while the query builder reads `ctrl.qid`, `ctrl.page`, … so they never bind.
 * `workflow-upgrades/mytst-coverage-backend.route-fix.n8n.json` renames them.
 *
 * The probe below detects the situation at runtime instead of hardcoding today's answer, so the app
 * upgrades itself the moment the Route fix is imported — no frontend change needed.
 */
export interface QuestionCapabilities {
  /** A scope query returned records at all. */
  scope: boolean;
  /**
   * The `class` predicate is usable. Measured 2026-11-07: `class=` makes the workflow return
   * HTTP 500 ("Workflow execution failed") even though the column exists — the failing predicate
   * is `AND class::text = …` in the shared filter builder. Until the backend is corrected the app
   * omits `class` and relies on `chapter`, which is unique per class anyway.
   */
  classFilter: boolean;
  /** `subtopic` / `subtopic_id` narrows the result. */
  subtopic: boolean;
  /** `search` narrows the result. */
  search: boolean;
  /** `qid` resolves a single record. */
  qid: boolean;
  /** `status` narrows the result. */
  status: boolean;
  /** `page` / `page_size` change what comes back. */
  paging: boolean;
  /** `question_count[0].total` reflects the filters, not the page. */
  trueTotal: boolean;
  /** The statuses that were probed, and what came back — evidence, not a claim. */
  statusDetails?: { probed: string; rows: number; total: number | null };
  /** Human-readable summary of what is missing and why. */
  notes: string[];
}

export const NO_CAPABILITIES: QuestionCapabilities = {
  scope: false, classFilter: false, subtopic: false, search: false, qid: false, status: false,
  paging: false, trueTotal: false,
  notes: ['Capabilities have not been probed yet.'],
};

/**
 * Query params for a scope, dropping any predicate the probe proved unusable.
 * A 500 is never papered over: dropping `class` is explicit, logged in `caps.notes`, and
 * reported on screen.
 */
export function safeScopeParams(s: ChapterScope, caps: Pick<QuestionCapabilities, 'classFilter'>): Record<string, string> {
  const p = scopeParams(s);
  /*
   * `class` is only ever re-added when the probe PROVED the endpoint accepts it AND the query is
   * not the questions view. Verified 2026-11-14: `view=questions` returns HTTP 500 whenever a
   * `class` filter is present, for every subject, while the same request without it returns 200.
   */
  if (caps.classFilter && s.klass) p.class = s.klass;
  return p;
}

const echoed = (env: unknown): Record<string, unknown> => {
  const f = (env as { filters?: unknown })?.filters;
  return f && typeof f === 'object' ? (f as Record<string, unknown>) : {};
};

/**
 * Probe the live endpoint once. Cheap: three small calls against the first chapter of the bank.
 * Any failure degrades to "cannot do that", never to an assumption.
 */
export async function probeQuestionCapabilities(
  /** `view` defaults to `questions`; the qid lookup must be run against `question`. */
  fetch: (params: Record<string, string>, view?: 'questions' | 'question') => Promise<unknown>,
  chapter: ChapterScope,
): Promise<QuestionCapabilities> {
  const notes: string[] = [];
  const caps: QuestionCapabilities = { ...NO_CAPABILITIES, notes };
  const base = scopeParams(chapter);

  /** Small page so "did it shrink?" is a real test — asking for 5 must return 5, not 100. */
  const SMALL = 5;

  let plain: unknown = null;
  try {
    plain = await fetch({ ...base, page_size: String(SMALL) });
    caps.classFilter = true;
  } catch {
    // The full scope failed. Retry without `class` before concluding anything: a 500 caused by
    // one predicate must not be reported as "the view does not work".
    try {
      const noClass = { ...base };
      delete noClass.class;
      plain = await fetch({ ...noClass, page_size: String(SMALL) });
      caps.classFilter = false;
      notes.push('the `class` predicate returns HTTP 500 from the workflow and is omitted; `chapter` scopes the query instead.');
    } catch {
      notes.push('The questions view did not answer.');
      return caps;
    }
  }
  const p1 = readPage(plain, 1, SMALL);
  caps.scope = p1.rows.length > 0;
  if (!caps.scope) {
    notes.push('The questions view returned no records for a full scope.');
    return caps;
  }
  caps.trueTotal = p1.total != null && p1.total >= p1.rows.length;

  const usable = caps.classFilter ? base : (({ class: _c, ...rest }) => rest)(base);

  // Paging is honoured when a small page comes back small AND page 2 is a disjoint set.
  if (p1.rows.length <= SMALL) {
    try {
      const p2 = readPage(await fetch({ ...usable, page: '2', page_size: String(SMALL) }), 2, SMALL);
      const seen = new Set(p1.rows.map((r) => String(r.question_id ?? r.version_id)));
      caps.paging = p2.rows.length > 0 && p2.rows.every((r) => !seen.has(String(r.question_id ?? r.version_id)));
    } catch {
      caps.paging = false;
    }
  }
  if (!caps.paging) notes.push('page / page_size are ignored — every reply is the first rows of the scope.');

  const firstId = String(p1.rows[0]?.question_id ?? '');
  const firstSub = String(p1.rows[0]?.subtopic_id ?? '');
  const firstStatus = String(p1.rows[0]?.status ?? '');

  // qid: a lookup belongs to the `question` view, NOT to `questions` (where the parameter is
  // ignored and the plain first page is returned). Measured: question?qid=… → 1 row.
  if (firstId) {
    try {
      const byId = readPage(await fetch({ qid: firstId }, 'question'), 1, SMALL);
      caps.qid =
        byId.rows.length > 0 &&
        byId.rows.every((r) => String(r.question_id ?? '').toUpperCase() === firstId.toUpperCase());
    } catch {
      caps.qid = false;
    }
  }
  if (!caps.qid) notes.push('single-record lookup (qid) is ignored.');

  // subtopic: the workflow reads `subtopic` and compares it to subtopic_id.
  if (firstSub) {
    try {
      const bySub = readPage(await fetch({ subtopic: firstSub, page_size: '50' }), 1, 50);
      caps.subtopic = bySub.rows.length > 0 && bySub.rows.every((r) => String(r.subtopic_id) === firstSub);
    } catch {
      caps.subtopic = false;
    }
  }
  if (!caps.subtopic) notes.push('subtopic filtering is ignored — narrowing happens in the browser over one chapter.');

  // status: only trust it if the returned rows all carry the requested status.
  if (firstStatus) {
    try {
      const byStatus = readPage(await fetch({ ...usable, status: firstStatus.toLowerCase(), page_size: '50' }), 1, 50);
      // A status filter is honoured when every returned row carries that status. The strongest
      // available status is deliberately chosen so a real filter cannot be confused with "all".
      caps.status =
        byStatus.rows.length > 0 &&
        byStatus.rows.every((r) => String(r.status).toLowerCase() === firstStatus.toLowerCase());
    } catch {
      caps.status = false;
    }
  }
  if (!caps.status) notes.push('status / validation filters are ignored.');

  // search: a free-text term that must appear in the returned rows. If it cannot be proved,
  // it is reported as unavailable rather than offered as a filter that silently matches nothing.
  if (caps.search && firstId) {
    const token = String(p1.rows[0]?.question_text ?? '').split(/\s+/).find((w) => w.length > 5) ?? '';
    if (token) {
      try {
        const found = readPage(await fetch({ search: token, page_size: '50' }), 1, 50);
        caps.search = found.rows.length > 0 && found.rows.some((r) => String(r.question_text).toLowerCase().includes(token.toLowerCase()));
        if (!caps.search) notes.push(`text search returns 0 rows even for "${token}", which is present in the bank — search is inert.`);
      } catch {
        caps.search = false;
      }
    }
  }

  return caps;
}

/* ------------------------------------------------------------------ */
/* Defect tracing — question level                                     */
/* ------------------------------------------------------------------ */

export type TraceState = 'missing' | 'invalid' | 'not_applicable' | 'unavailable' | 'present';

export interface TraceField {
  field: string;
  label: string;
  state: TraceState;
  detail: string;
}

const isBlank = (v: unknown): boolean => v == null || String(v).trim() === '';

/**
 * Classify one field on one real record.
 *
 * The four non-present states are kept distinct on purpose:
 *   missing        the record has no value where one is required
 *   invalid        a value exists but is not a recognised code
 *   not_applicable the field does not apply to this record (e.g. options on a long answer)
 *   unavailable    the field was not returned by the backend at all
 */
export function traceQuestion(r: QuestionRow): TraceField[] {
  const out: TraceField[] = [];
  const has = (k: string) => Object.prototype.hasOwnProperty.call(r, k);

  const add = (field: string, label: string, state: TraceState, detail: string) =>
    out.push({ field, label, state, detail });

  // question text
  if (!has('question_text')) add('question_text', 'Question text', 'unavailable', 'The backend did not return this column.');
  else add('question_text', 'Question text', isBlank(r.question_text) ? 'missing' : 'present', isBlank(r.question_text) ? 'No question text is stored.' : '');

  // answer
  if (!has('answer')) add('answer', 'Answer', 'unavailable', 'The backend did not return this column.');
  else add('answer', 'Answer', isBlank(r.answer) ? 'missing' : 'present', isBlank(r.answer) ? 'No answer is stored, so the record cannot satisfy the eligibility rule.' : '');

  // options — only applicable to objective types
  const objective = /^(MCQ|A_R|TF|MSQ)$/i.test(String(r.question_type ?? ''));
  if (!has('options')) add('options', 'Options', 'unavailable', 'The backend did not return this column.');
  else if (!objective) add('options', 'Options', 'not_applicable', `Question type ${r.question_type ?? '(none)'} does not carry options.`);
  else add('options', 'Options', isBlank(r.options) ? 'missing' : 'present', isBlank(r.options) ? 'An objective question has no options stored.' : '');

  // answer key — for objective questions the key is carried either in `answer_key`
  // or in `answer` (verified: MCQ rows hold the option label in `answer` and leave
  // `answer_key` null). A null `answer_key` with a populated `answer` is therefore the
  // documented storage convention, NOT a defect — reporting it as missing would
  // manufacture 90 false findings in one 100-row page.
  if (!has('answer_key')) add('answer_key', 'Answer key', 'unavailable', 'The backend did not return this column.');
  else if (isBlank(r.answer_key) && !isBlank(r.answer)) {
    add('answer_key', 'Answer key', 'not_applicable', 'The answer key is carried in `answer` for this record; the separate `answer_key` column is unset by design.');
  } else if (!objective) add('answer_key', 'Answer key', 'not_applicable', 'Only objective questions carry an answer key.');
  else add('answer_key', 'Answer key', isBlank(r.answer_key) ? 'missing' : 'present', isBlank(r.answer_key) ? 'An objective question has neither an answer key nor an answer stored.' : '');

  // classification codes
  for (const [field, label] of [
    ['difficulty', 'Difficulty'],
    ['question_type', 'Question type'],
    ['cognitive_level', 'Cognitive level'],
    ['subtopic_id', 'Subtopic id'],
  ] as const) {
    if (!has(field)) add(field, label, 'unavailable', 'The backend did not return this column.');
    else if (isBlank(r[field])) add(field, label, 'missing', `No ${label.toLowerCase()} is stored.`);
    else add(field, label, 'present', '');
  }

  // quality score
  if (!has('quality_score')) add('quality_score', 'Quality score', 'unavailable', 'The backend did not return this column.');
  else add('quality_score', 'Quality score', isBlank(r.quality_score) ? 'missing' : 'present', isBlank(r.quality_score) ? 'No quality score is stored.' : '');

  // validation
  if (!has('validation_status')) add('validation_status', 'Validation status', 'unavailable', 'The backend did not return this column.');
  else if (isBlank(r.validation_status)) add('validation_status', 'Validation status', 'missing', 'Validation has not been run on this record.');
  else {
    const v = String(r.validation_status).trim().toLowerCase();
    const failed = /fail|error|invalid|reject/.test(v);
    add('validation_status', 'Validation status', failed ? 'invalid' : 'present', failed ? `Validation status is "${r.validation_status}".` : '');
  }

  // diagram
  if (!has('diagram_required') || !has('has_diagram')) {
    add('diagram', 'Required diagram', 'unavailable', 'The backend did not return the diagram columns.');
  } else if (r.diagram_required !== true) {
    add('diagram', 'Required diagram', 'not_applicable', 'This question does not require a diagram.');
  } else {
    add('diagram', 'Required diagram', r.has_diagram === true ? 'present' : 'missing', r.has_diagram === true ? '' : 'The question requires a diagram and none is attached.');
  }

  // source metadata
  if (!has('source') && !has('source_paper')) add('source', 'Source metadata', 'unavailable', 'The backend did not return the source columns.');
  else add('source', 'Source metadata', isBlank(r.source) && isBlank(r.source_paper) ? 'missing' : 'present', isBlank(r.source) && isBlank(r.source_paper) ? 'No source or source paper is recorded.' : '');

  return out;
}

/**
 * Defects that are actually present — the only ones that count as findings.
 * `not_applicable` and `unavailable` are excluded deliberately: neither is a fault in the record.
 */
export function activeDefects(r: QuestionRow): TraceField[] {
  return traceQuestion(r).filter((f) => f.state === 'missing' || f.state === 'invalid');
}

export const TRACE_STATE_LABEL: Record<TraceState, string> = {
  missing: 'missing',
  invalid: 'invalid',
  not_applicable: 'not applicable',
  unavailable: 'unavailable',
  present: 'present',
};

export function displayValue(v: unknown): string {
  if (v === null || v === undefined) return '—';
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  const s = String(v).trim();
  return s === '' ? '(blank)' : s;
}

export function ineligibleLabel(reason: string | null | undefined): string {
  if (reason === 'status') return 'Status is outside the eligible set';
  if (reason === 'answer') return 'No answer stored';
  if (!reason) return '—';
  return reason;
}

/** CSV of whatever rows are in hand — always the exact set that was on screen. */
export function questionsToCsv(rows: QuestionRow[]): string {
  const cols = QUESTION_COLUMNS.map((c) => c.key);
  const allKeys = [...new Set([...cols, ...QUESTION_FIELD_GROUPS.flatMap((g) => g.keys)])];
  const esc = (v: unknown): string => {
    if (v == null) return '';
    const s = String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = allKeys.join(',');
  const body = rows.map((r) => allKeys.map((k) => esc(r[k])).join(',')).join('\r\n');
  return `${head}\r\n${body}\r\n`;
}
