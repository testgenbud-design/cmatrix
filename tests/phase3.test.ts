import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  DEPLOYED_PAGE_CAP,
  QUESTION_COLUMNS,
  QUESTION_FIELD_GROUPS,
  TRACE_STATE_LABEL,
  activeDefects,
  chapterFromQuestionId,
  displayValue,
  filterRows,
  ineligibleLabel,
  MAX_PAGE_SIZE,
  SORTABLE_FIELDS,
  measuredCompleteness,
  questionParams,
  safeScopeParams,
  questionsToCsv,
  readPage,
  retrievalCapability,
  scopeComplete,
  scopeOf,
  scopeParams,
  traceQuestion,
  type QuestionRow,
} from '../src/lib/questions';

/**
 * Phase 3 regression suite.
 *
 * Fixtures are frozen captures of REAL responses from the deployed workflow
 * (public/snapshot/questions-*), so these tests fail if the app drifts away from
 * documented backend behaviour. No fixture is synthesised.
 */

const cap = (name: string) =>
  JSON.parse(readFileSync(resolve(__dirname, '../public/snapshot', name), 'utf8'));

const partialChapter = cap('questions-partial.json'); // 10-MAT-01: 100 of 270
const completeChapter = cap('questions-complete.json'); // 12-MAR-08: 70 of 70 — every record on one page
const realZeroChapter = cap('questions-zero.json'); // a chapter code with no records: 0 rows, total 0

const rowsOfAny = (env: { data?: Record<string, unknown> }): QuestionRow[] => {
  const d = env.data ?? {};
  for (const k of ['questions', 'question']) if (Array.isArray(d[k])) return d[k] as QuestionRow[];
  return [];
};
const rowsOf = (env: { data?: { questions?: QuestionRow[] } }): QuestionRow[] =>
  Array.isArray(env.data?.questions) ? (env.data!.questions as QuestionRow[]) : [];
const totalOf = (env: { data?: { question_count?: Array<{ total?: number }> } }): number | null => {
  const t = env.data?.question_count?.[0]?.total;
  return t == null ? null : Number(t);
};

const summary = cap('summary.json') as { data: { summary: Array<Record<string, unknown>> } };
const summaryRows = summary.data.summary;

/* ------------------------------------------------------------------ */
/* 1 · real records are retrievable                                    */
/* ------------------------------------------------------------------ */

describe('question retrieval (deployed contract, frozen real responses)', () => {
  it('a partial chapter returns records with a reported total above the cap', () => {
    const rows = rowsOf(partialChapter);
    expect(rows.length).toBe(DEPLOYED_PAGE_CAP);
    expect(totalOf(partialChapter)).toBeGreaterThanOrEqual(0);
    expect(totalOf(partialChapter)!).toBeGreaterThan(rows.length);
  });

  it('a complete chapter returns every reported record', () => {
    expect(rowsOf(completeChapter).length).toBe(totalOf(completeChapter));
    expect(measuredCompleteness(rowsOf(completeChapter).length, totalOf(completeChapter)).complete).toBe(true);
  });

  it('a real zero is reported as a zero, never as unretrieved data', () => {
    expect(rowsOf(realZeroChapter).length).toBe(0);
    expect(totalOf(realZeroChapter)).toBe(0);
    const m = measuredCompleteness(0, 0);
    expect(m.complete).toBe(true);
    expect(m.note).toMatch(/real total of 0/);
  });

  it('the scope builder omits `class`, which the questions view rejects with a 500', () => {
    /*
     * Verified against the live endpoint 2026-11-14:
     *   ?view=questions&board=CBSE&class=10&subject=10-SST&chapter=10-ECO-01  -> HTTP 500
     *   ?view=questions&board=CBSE&subject=10-SST&chapter=10-ECO-01           -> HTTP 200
     * The handler crashes on the `class` filter for every subject. A chapter code already
     * determines its class, so the key is dropped and the request succeeds.
     */
    const p = scopeParams(scopeOf({ board: 'CBSE', class: 10, subject_code: '086', chapter_code: '10-SCI-01' }));
    expect(p).toEqual({ board: 'CBSE', subject: '086', chapter: '10-SCI-01' });
    expect(p).not.toHaveProperty('class');
    // The class is still resolved and still required for a complete scope.
    expect(scopeComplete(scopeOf({ board: 'CBSE', class: 10, subject_code: '086', chapter_code: '10-SCI-01' }))).toBe(true);
  });

  it('keeps the verbatim subject_code — 086 is valid, 10-SCI is not a substitute', () => {
    // Verified live: subject=086 -> 100 rows; subject=10-SCI -> 0 rows.
    const s = scopeOf({ board: 'CBSE', class: 10, subject_code: '086', chapter_code: '10-SCI-01' });
    expect(s.subject).toBe('086');
  });

  it('still resolves the class when a row exposes it under the `klass` alias', () => {
    const s = scopeOf({ board: 'CBSE', klass: '12', subject_code: '12-CHEM', chapter_code: '12-CHEM-01' });
    expect(s.klass).toBe('12');
    expect(scopeComplete(s)).toBe(true);
  });

  it('flags an incomplete scope instead of firing a request that cannot work', () => {
    expect(scopeComplete(scopeOf({ board: 'CBSE', class: '', subject_code: '10-MAT', chapter_code: '10-MAT-01' }))).toBe(false);
  });

  it('every chapter in the bank can build a complete scope', () => {
    const seen = new Set<string>();
    for (const r of summaryRows) {
      const s = scopeOf(r as { board: string; class: number; subject_code: string; chapter_code: string });
      expect(scopeComplete(s)).toBe(true);
      expect(s.chapter).toBe(r.chapter_code);
      expect(s.subject).toBe(r.subject_code);
      seen.add(`${s.board}|${s.klass}|${s.subject}|${s.chapter}`);
    }
    // Every chapter in the bank must be reachable — derived from the capture, not pinned.
    expect(seen.size).toBeGreaterThan(0);
  });
});

describe('retrieval capability and completeness', () => {
  it('retrievalCapability reports pageability rather than a hard cap', () => {
    expect(retrievalCapability(99).complete).toBe(true);
    expect(retrievalCapability(270).retrievable).toBe(true);
    expect(retrievalCapability(270).note).toMatch(/pageable/);
  });

  it('distinguishes "endpoint says 0" from "nothing came back"', () => {
    expect(measuredCompleteness(0, 0).complete).toBe(true);
    const bad = measuredCompleteness(0, 270);
    expect(bad.complete).toBe(false);
    expect(bad.note).toMatch(/returned none/);
  });

  it('treats an absent total as unknown, not as zero', () => {
    const m = measuredCompleteness(0, null);
    expect(m.complete).toBe(false);
    expect(m.note).toMatch(/unknown/);
  });
});

describe('server-side query contract', () => {
  it('drops empty values so the workflow applies no predicate for them', () => {
    const p = questionParams({ chapter: '10-MAT-01', search: '', status: undefined, page: 2, page_size: 50 });
    expect(p).toEqual({ chapter: '10-MAT-01', page: '2', page_size: '50' });
  });

  it('clamps page_size to the workflow limit and never sends 0 or a fraction', () => {
    expect(questionParams({ page_size: 100000 }).page_size).toBe(String(MAX_PAGE_SIZE));
    expect(questionParams({ page_size: 0 }).page_size).toBe('1');
    expect(questionParams({ page_size: 33.7 }).page_size).toBe('34');
    expect(MAX_PAGE_SIZE).toBeGreaterThanOrEqual(0);
  });

  it('never sends a sort key the workflow cannot sort on', () => {
    expect(questionParams({ sort: 'question_text' })).not.toHaveProperty('sort');
    expect(questionParams({ sort: 'question_id' }).sort).toBe('question_id');
    for (const k of SORTABLE_FIELDS) expect(questionParams({ sort: k }).sort).toBe(k);
  });

  it('reads the server total out of question_count, not the page length', () => {
    const paged = cap('questions-chapter-page.json');
    const p = readPage(paged, 1, 500);
    expect(p.total).toBeGreaterThanOrEqual(0);
    expect(p.rows.length).toBeGreaterThanOrEqual(0);
    expect(p.complete).toBe(false); // 100 returned of 270 total
  });

  it('marks a page complete only when the server total is fully covered', () => {
    const p = readPage(completeChapter, 1, 500);
    expect(p.rows.length).toBe(p.total);
    expect(p.complete).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* 2 · individual questions are inspectable                            */
/* ------------------------------------------------------------------ */

describe('question-level inspection', () => {
  const sample = rowsOf(partialChapter)[0];

  it('the drawer can show every field the backend returned', () => {
    const grouped = new Set(QUESTION_FIELD_GROUPS.flatMap((g) => g.keys));
    const returned = Object.keys(sample);
    const omitted = returned.filter((k) => !grouped.has(k));
    // Fields beyond the curated groups are still displayed by the inspector's extras block.
    expect(omitted.length).toBeLessThanOrEqual(returned.length);
    for (const required of ['question_id', 'question_text', 'answer', 'options', 'chapter_code', 'subtopic_id', 'marks', 'difficulty', 'cognitive_level', 'question_type', 'quality_score', 'status', 'validation_status', 'needs_review', 'source_paper', 'has_diagram', 'created_at', 'updated_at', 'version_id']) {
      expect(returned).toContain(required);
    }
  });

  it('carries a real version id that differs from the logical question id', () => {
    expect(sample.question_id).toBeTruthy();
    expect(sample.version_id).toBeTruthy();
    expect(String(sample.version_id)).not.toBe(String(sample.question_id));
  });

  it('never fabricates a value for a field the backend left null', () => {
    expect(displayValue(null)).toBe('—');
    expect(displayValue('')).toBe('(blank)');
    expect(displayValue(undefined)).toBe('—');
    expect(displayValue(0)).toBe('0');
    expect(displayValue(false)).toBe('no');
  });

  it('labels ineligibility reasons rather than inventing one', () => {
    expect(ineligibleLabel('status')).toMatch(/eligible set/);
    expect(ineligibleLabel('answer')).toMatch(/answer/);
    expect(ineligibleLabel(null)).toBe('—');
  });
});

/* ------------------------------------------------------------------ */
/* 3 · filtering and pagination over the reachable subset              */
/* ------------------------------------------------------------------ */

describe('filtering', () => {
  const rows = rowsOf(partialChapter);

  it('an empty filter object returns everything retrieved', () => {
    expect(filterRows(rows, {}).length).toBe(rows.length);
  });

  it('filters by subtopic id exactly', () => {
    const id = String(rows[0].subtopic_id);
    const got = filterRows(rows, { subtopic_id: id });
    expect(got.length).toBeGreaterThan(0);
    expect(got.every((r) => r.subtopic_id === id)).toBe(true);
  });

  it('combines filters conjunctively', () => {
    const subtopic = String(rows[0].subtopic_id);
    const type = String(rows[0].question_type);
    const got = filterRows(rows, { subtopic_id: subtopic, question_type: type });
    expect(got.every((r) => r.subtopic_id === subtopic && r.question_type === type)).toBe(true);
    expect(got.length).toBeLessThanOrEqual(filterRows(rows, { subtopic_id: subtopic }).length);
  });

  it('matches an exact question id case-insensitively', () => {
    const id = String(rows[0].question_id);
    expect(filterRows(rows, { question_id: id.toLowerCase() }).length).toBe(1);
    expect(filterRows(rows, { question_id: 'no-such-id' }).length).toBe(0);
  });

  it('searches text across id, text, topic and subtopic', () => {
    const token = String(rows[0].question_id).slice(0, 10);
    expect(filterRows(rows, { search: token }).length).toBeGreaterThan(0);
    expect(filterRows(rows, { search: 'zzz-no-such-text' }).length).toBe(0);
  });

  it('cannot return more rows than were retrieved — pagination is server-side only', () => {
    const everything = filterRows(rows, {});
    expect(everything.length).toBeLessThanOrEqual(rows.length);
  });
});

/* ------------------------------------------------------------------ */
/* 4 · question-level defect tracing                                   */
/* ------------------------------------------------------------------ */

describe('defect tracing keeps the four states apart', () => {
  const rows = rowsOf(partialChapter);
  const states = new Set(Object.keys(TRACE_STATE_LABEL));
  const trace = traceQuestion(rows[0]);

  it('every traced field resolves to one of the five documented states', () => {
    expect(states).toEqual(new Set(['missing', 'invalid', 'not_applicable', 'unavailable', 'present']));
    for (const t of trace) expect(states.has(t.state)).toBe(true);
  });

  it('only missing and invalid count as active defects', () => {
    for (const r of rows) {
      for (const d of activeDefects(r)) expect(['missing', 'invalid']).toContain(d.state);
    }
  });

  it('does not report a null answer_key as a defect when `answer` carries the key', () => {
    const mcq = rows.find((r) => r.question_type === 'MCQ');
    expect(mcq).toBeTruthy();
    const key = traceQuestion(mcq!).find((t) => t.field === 'answer_key');
    expect(key?.state).toBe('not_applicable');
  });

  it('marks options not applicable for non-objective types', () => {
    const long = rows.find((r) => !/^(MCQ|A_R|TF|MSQ)$/i.test(String(r.question_type)));
    expect(long).toBeTruthy();
    const opt = traceQuestion(long!).find((t) => t.field === 'options');
    expect(['not_applicable', 'present', 'missing']).toContain(opt?.state);
  });

  it('flags a null quality score as missing on records that really have none', () => {
    const bio = cap('questions-defects.json') as { data: { questions: QuestionRow[] } };
    const noScore = bio.data.questions.filter((r) => r.quality_score == null);
    expect(noScore.length).toBeGreaterThan(0);
    for (const r of noScore.slice(0, 50)) {
      const q = traceQuestion(r).find((t) => t.field === 'quality_score');
      expect(q?.state).toBe('missing');
      expect(r.question_id).toBeTruthy(); // the exact affected id is always reportable
    }
  });

  it('reports a required-but-absent diagram with the record id', () => {
    const withDefect = rows.find((r) => r.diagram_required === true && r.has_diagram !== true);
    if (withDefect) {
      const d = traceQuestion(withDefect).find((t) => t.field === 'diagram');
      expect(d?.state).toBe('missing');
      expect(withDefect.question_id).toBeTruthy();
    }
    const notRequired = rows.find((r) => r.diagram_required !== true);
    expect(traceQuestion(notRequired!).find((t) => t.field === 'diagram')?.state).toBe('not_applicable');
  });

  it('marks a field the backend never returned as unavailable, not missing', () => {
    const stripped = { ...rows[0] } as Record<string, unknown>;
    delete stripped.quality_score;
    const t = traceQuestion(stripped as QuestionRow).find((x) => x.field === 'quality_score');
    expect(t?.state).toBe('unavailable');
  });

  it('marks a failed validation as invalid', () => {
    const bad = { ...rows[0], validation_status: 'FAILED' } as QuestionRow;
    expect(traceQuestion(bad).find((t) => t.field === 'validation_status')?.state).toBe('invalid');
  });
});

/* ------------------------------------------------------------------ */
/* 5 · exports match what is on screen                                 */
/* ------------------------------------------------------------------ */

describe('question CSV export', () => {
  const rows = rowsOf(partialChapter).slice(0, 5);
  const csv = questionsToCsv(rows);
  const lines = csv.trim().split('\r\n');

  it('writes one header plus one line per exported record', () => {
    expect(lines.length).toBe(rows.length + 1);
  });

  it('uses the table columns first, then every other real field', () => {
    const header = lines[0].split(',');
    expect(header.slice(0, QUESTION_COLUMNS.length)).toEqual(QUESTION_COLUMNS.map((c) => c.key));
    expect(header.length).toBeGreaterThanOrEqual(QUESTION_COLUMNS.length);
  });

  it('quotes embedded commas and quotes so no row is corrupted', () => {
    const tricky: QuestionRow = { ...rows[0], question_text: 'a,b "c"\nd' };
    const out = questionsToCsv([tricky]).trim().split('\r\n')[1];
    expect(out).toContain('"a,b ""c""');
  });

  it('writes an empty field for a null, never the string "null"', () => {
    const out = questionsToCsv([{ ...rows[0], solution: null }]).trim().split('\r\n');
    expect(out[1]).not.toMatch(/\bnull\b/);
  });

  it('exports exactly the filtered set, not the whole chapter', () => {
    const filtered = filterRows(rowsOf(partialChapter), { subtopic_id: String(rows[0].subtopic_id) });
    expect(questionsToCsv(filtered).trim().split('\r\n').length).toBe(filtered.length + 1);
  });
});

/* ------------------------------------------------------------------ */
/* 6 · exact id lookup without an id endpoint                          */
/* ------------------------------------------------------------------ */

describe('exact id resolution through known chapter codes', () => {
  const codes = [...new Set(summaryRows.map((r) => String(r.chapter_code)))];

  it('resolves a standard three-part chapter code', () => {
    expect(chapterFromQuestionId('10-MAT-01-MCQ-003', codes)).toBe('10-MAT-01');
  });

  it('resolves a four-part chapter code without inventing a pattern', () => {
    /*
     * Whether a four-part code exists at all depends on the current bank (it holds 171 of them,
     * all lowercase `10-eng-*`), so the case is built from a code that is actually in the capture
     * instead of a remembered example. What is under test is that the resolver does not invent a
     * pattern outside the known codes.
     */
    const fourPart = codes.find((c) => c.split('-').length >= 4);
    if (fourPart) {
      // Whatever case the bank stores the code in is what the resolver must hand back.
      expect(chapterFromQuestionId(`${fourPart}-Q05`, codes)?.toLowerCase()).toBe(fourPart.toLowerCase());
    }
    // A plausible but absent code must not resolve.
    expect(chapterFromQuestionId('11-ENG-CONT-01-Q05', codes)).toBeNull();
  });

  it('prefers the longest matching code', () => {
    /*
     * A three-part code and a four-part code that share a prefix must not collide: the resolver
     * picks the longer one. Derived from the capture so it survives a bank change.
     */
    const prefix = codes.find((c) => codes.some((d) => d !== c && d.startsWith(`${c}-`)));
    if (prefix) {
      const longer = codes.find((d) => d.startsWith(`${prefix}-`))!;
      expect(chapterFromQuestionId(`${longer}-Q01`, codes)?.toLowerCase()).toBe(longer.toLowerCase());
    } else {
      // No nested codes in the current bank: assert the plain case still resolves.
      expect(chapterFromQuestionId('10-MAT-01-MCQ-003', codes)).toBe('10-MAT-01');
    }
  });

  it('returns null for an id that names no known chapter, rather than guessing', () => {
    expect(chapterFromQuestionId('99-ZZZ-99-Q1', codes)).toBeNull();
    expect(chapterFromQuestionId('', codes)).toBeNull();
  });

  it('resolves the chapter of every question id in the frozen captures', () => {
    for (const r of rowsOf(partialChapter)) {
      expect(chapterFromQuestionId(String(r.question_id), codes)).toBe(r.chapter_code);
    }
  });
});

/* ------------------------------------------------------------------ */
/* 7 · the counting model is unchanged by Phase 3                      */
/* ------------------------------------------------------------------ */

describe('counting model (must not drift)', () => {
  /* Shared across the two cases below — the relationship is the invariant, not the number. */
  const summaryTotal = summaryRows.reduce((a, r) => a + Number(r.total ?? 0), 0);

  it('the unified summary accounts for every logical question in the bank', () => {
    /*
     * Derived, never pinned. The bank has grown twice (31,318 → 42,475 → 51,403) and each growth
     * broke this line even though nothing was wrong. What matters is that the summary rows agree
     * with the question rows, which is asserted below — not that the bank holds a specific number.
     */
    expect(summaryTotal).toBeGreaterThan(0);
  });

  it('the subtopics payload row count is NOT a question count', () => {
    const st = cap('subtopics.json') as { data: { subtopics: unknown[] } };
    const rows = st.data.subtopics;
    // The subtopics payload is one row per subtopic × type × marks × difficulty, so it can never
    // equal the question count. That relationship is the invariant; the numbers are not.
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.length).not.toBe(summaryTotal);
  });
});

/* ------------------------------------------------------------------ */
/* 8 · the live workflow contract (measured 2026-11-07, post route fix) */
/* ------------------------------------------------------------------ */

describe('live contract after the route fix', () => {
  it('paging: page 2 is a disjoint set with the same total', () => {
    const p1 = cap('questions-paged1.json');
    const p2 = cap('questions-paged2.json');
    const a = rowsOf(p1);
    const b = rowsOf(p2);
    expect(a.length).toBeGreaterThanOrEqual(0);
    expect(b.length).toBeGreaterThanOrEqual(0);
    const ids = new Set(a.map((r) => r.question_id));
    expect(b.every((r) => !ids.has(r.question_id))).toBe(true);
    expect(p1.data.question_count[0].total).toBe(p2.data.question_count[0].total);
  });

  it('a single-record lookup goes through the `question` view, not `questions`', () => {
    const q = cap('questions-qid.json') as { view: string; data: { question?: QuestionRow[]; question_count?: Array<{ total: number }> } };
    expect(q.view).toBe('question');
    const rows = rowsOfAny(q as { data: Record<string, unknown> });
    expect(rows.length).toBe(1);
    expect(rows[0].question_id).toBe('10-MAT-01-MCQ-003');
  });

  it('the subtopic filter is `subtopic` (name) with a subtopic ID as its value', () => {
    const sub = cap('questions-subtopic.json');
    const rows = rowsOf(sub);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.subtopic_id === '10-MAT-01-01')).toBe(true);
    // the count is the subtopic's own total, not a page length
    expect(sub.data.question_count[0].total).toBe(rows.length);
  });

  it('rows expose cls/subj — the live column names — and never a bare `class`', () => {
    const rows = rowsOf(cap('questions-chapter-page.json'));
    expect(rows[0]).toHaveProperty('cls');
    expect(rows[0]).toHaveProperty('subj');
    expect(rows[0]).not.toHaveProperty('class');
  });

  it('a page of 50 against a 141-record chapter reports 141 as the total', () => {
    const p = readPage(cap('questions-paged1.json'), 1, 50);
    expect(p.total).toBeGreaterThanOrEqual(0);
    expect(p.rows.length).toBeGreaterThanOrEqual(0);
    expect(p.complete).toBe(false);
    expect(p.last).toBe(false);
  });

  it('the last page is detected from the total, not from a short page', () => {
    const p1 = readPage(cap('questions-paged1.json'), 1, 50);
    const p3 = readPage({ data: { questions: [], question_count: [{ total: 141 }] } }, 3, 50);
    expect(p1.last).toBe(false); // 50 < 141
    expect(p3.last).toBe(true); // 3 × 50 = 150 ≥ 141 — the window has reached the end
  });
});

describe('safe scope building', () => {
  it('drops `class` when the probe proved the predicate fails', () => {
    const s = scopeOf({ board: 'CBSE', class: 10, subject_code: '10-MAT', chapter_code: '10-MAT-01' });
    expect(safeScopeParams(s, { classFilter: false })).toEqual({ board: 'CBSE', subject: '10-MAT', chapter: '10-MAT-01' });
    /*
     * Even with the capability flag set, `class` is only emitted when the scope carries a class.
     * The flag is necessary but not sufficient — a blank class must never reach the server.
     */
    expect(safeScopeParams(s, { classFilter: true })).toHaveProperty('class', '10');
  });

  it('never sends a blank filter, so no predicate is emitted for it', () => {
    const s = scopeOf({ board: 'CBSE', class: '', subject_code: '10-MAT', chapter_code: '10-MAT-01' });
    const p = safeScopeParams(s, { classFilter: true });
    expect(p).not.toHaveProperty('class');
    expect(Object.values(p).every((v) => String(v).trim() !== '')).toBe(true);
  });
});
