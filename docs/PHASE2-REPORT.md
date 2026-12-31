# Phase 1 Completion · Subtopic-Centric Inspection · Phase 2 Gap Intelligence

**Status: implemented and verified against live PostgreSQL.** Read-only throughout. The
eligibility rule is unchanged. One backend dependency remains and is documented in §2.

| Check | Result |
|---|---|
| `npx tsc --noEmit` | clean |
| `npx vitest run` | **133 passed** (7 files) — was 110 |
| Workbook export | **23 sheets**, all parity checks pass |
| Routes | 20/20 render, 0 console/page errors |
| `file://` single-file build | verified, same figures as live |

---

## 1. Corrections to the previous report — read this first

Two figures in my earlier Phase 1 report were wrong. Both are now fixed and guarded by tests.

### 1a. "12,103 question rows" affected by reused chapter codes — **wrong**

| Measure | Earlier claim | Verified |
|---|---|---|
| Chapter codes with >1 chapter name | 17 | **17** ✔ |
| Summary rows under those codes | — | **104** |
| Questions under those codes | 12,103 ✘ | **2,561** |

Overstated by ~4.7×. Full detail in `docs/SUBTOPIC-IDENTITY.md`.

### 1b. `reconcileChapters` was silently dropping 2,024 questions

The same first-wins dedupe defect I fixed in `chapterUniverse` was **still present** in
`reconcileChapters`: `bankByCode.set(code, b)` kept only the last row per code. Caught by an
export parity check (Subject summary summed to 29,294 instead of 31,318), not by a screen
looking wrong. Now summed, with two regression tests.

---

## 2. Outstanding backend dependency — per-question retrieval

**Not resolved, and not worked around.** `?view=questions` returns
`{question_count: 1, questions: 0}` for every filter, including none.

The corrected JSON is written and correct (`QF` emits each predicate only when its parameter
is present). The **deployed n8n workflow is an older revision** — it does not even echo `qid`,
so `view=question&qid=…` ignores the id. I have no n8n credentials in this environment, so
re-import must be done by you.

A verification harness is provided:

```bash
node scripts/verify-question-view.mjs
```

It tests exactly what the brief asks: unfiltered retrieval, known-id lookup, subject/chapter/
subtopic filters, pagination (page 2 disjoint from page 1, stable total, page-size clamping),
and returned counts against the independent aggregate views. Current output:

```
2 passed, 1 failed  — per-question retrieval is NOT available
```

**CORRECTED IN PHASE 3 — see `docs/PHASE3-REPORT.md` §1.** The conclusion drawn here was
wrong on two counts, both established by measurement afterwards:

1. **The view is not wholly broken.** It returns real records whenever all four scope keys are
   supplied: `?view=questions&board=CBSE&class=10&subject=10-MAT&chapter=10-MAT-01` → 100 rows,
   44 fields, `question_count: [{total: 270}]`. It returns 0 rows for any subset because the
   query builder applies an unconditional predicate to every filter. Supplying the whole scope
   satisfies those predicates. The remaining defects are the 100-row cap and the ignored
   `page` / `page_size` / `status` / `search` / `qid` parameters, which the undeployed patch
   `mytst-coverage-backend.inspection-patch.n8n.json` already fixes.
2. **"Question units ≈ 23,654" is false.** 23,654 is the row count of the `subtopics` GROUP BY,
   not a unit count. `slotbank.n_versions == slotbank.n_questions == 31,318`, `n_families == 0`,
   and `subtopics.raw_rows` sums to exactly 31,318. There is **no family/version split**:
   31,318 logical questions = 31,318 version rows (18,949 eligible, 12,369 excluded). The
   Phase 2 figures were never computed from 23,654 — only this paragraph stated it.

The Question Explorer now retrieves real chapter-scoped records, marks each chapter complete
or PARTIAL from the endpoint's own count, and traces per-question defects. See Phase 3.

---

## 3. Phase 1.2 — Subtopic-centric inspection

### New screens

| Screen | Route | What it does |
|---|---|---|
| **Subtopic Explorer** | `#/subtopics` | All 9,961 subtopic nodes with parent chapter, distributions, zero-question flag, and reuse reporting |
| **Subtopic detail** | `#/subtopic?id=…` | Full node inspection: identity, distributions, exact intersections, status, defects, targets, drill-through |
| **Question Explorer** | `#/question-explorer` | Server-paginated inventory + full-field inspection drawer (live when the view is deployed) |
| **Gap Workbench** | `#/gap-workbench` | Consolidated gap register, priority, detail drawer, 8 worklist exports |

### New modules

- `src/lib/subtopics.ts` — `buildSubtopicInventory`, `subtopicDistribution`, `distributionOf`
- `src/lib/questions.ts` — availability logic, column/field maps, `displayValue`
- `src/lib/gaps.ts` — five gap categories, priority rule, `buildGapRegister`, `gapToCsv`

### Verified subtopic facts

```
rows                              23,654
distinct subtopic ids              9,961   ← globally unique
ids spanning >1 chapter code           0
topics (stored labels)             4,595
questions                          31,318  (= 18,949 eligible + 12,369 excluded)
```

Every node's difficulty / type / cognitive / marks distributions **sum back to its total**
(tested for all 9,961 nodes).

### The `topic` column is not a syllabus level

This is a substantive finding, corrected mid-implementation. `topic` equals the subtopic name
on 6,843 of 23,654 rows; on the rest it holds **per-question content tags** — subtopic
`12-ENG-09-03` carries **369 distinct values** ("25 per cent", "Alice author", "Alsace clock").

So the hierarchy the data actually supports is:

```
Subject → Chapter → Subtopic → Question
```

A Topic level between chapter and subtopic **cannot be asserted from this payload**. The UI
shows the column as "topic label (stored)" with that caveat, and the Subtopic Explorer has an
explicit panel stating which levels are verifiable and which are not. Nothing is invented to
fill the missing level.

### Zero-question subtopics and blueprint membership

- Every subtopic present in the payload is listed. **Zero-question nodes stay visible** and are
  counted (`zero_question_nodes`). Currently **0** — every payload node has questions.
- **Blueprint membership renders as "unavailable"**, not "outside scope". The payload carries no
  blueprint column, and the brief forbids inferring it from syllabus membership.
- **A limit that must not be papered over:** no canonical topic/subtopic master table is exposed
  by the backend (only `question_versions` and `public.chapters`). A subtopic with *no row at
  all* therefore cannot be enumerated. This is stated on-screen and in the `zero_coverage`
  sheet note, and the smallest sound fix is documented in `docs/SUBTOPIC-IDENTITY.md` §4.

### Chapter codes bucketing several names

17 codes; 2,561 questions; 12 bundle genuinely different lessons (`12-ENG-07`…`12-ENG-13` hold
all 20 CBSE class-12 English lessons), 5 are label variants. **Reported, never repaired** — no
code migrated, reassigned or split. Question-level attribution is unaffected because
`subtopic_id` remains unique.

---

## 4. Phase 2 — Gap Intelligence

**785 gap records**, all five categories populated. Built from the same objects the screens
render, so exports cannot drift.

| Category | Records | Shortage | Notes |
|---|---:|---:|---|
| Quantity | 1 | — | no chapter minimum configured → one register-level record, not 223 noise rows |
| Classification | 762 | 6,180 | **exactly matches** the coverage engine's `not_met` count |
| Structural | 0 | n/a | 0 zero-question chapters, 0 zero-question subtopics |
| Metadata | 20 | 25,236 | per-subject defect counts |
| Usability | 2 | 12,618 | `generated` status; 249 missing diagrams |

Priority distribution: **400 critical · 240 high · 84 medium · 60 low · 1 unconfigured**.

### Priority rule (documented, not arbitrary)

```
unconfigured  target is null          → never called critical, never called met
critical      shortage ≥ target
high          shortage ≥ target / 2
medium        shortage ≥ target / 4
low           smaller shortage
```
Structural gaps set `critical` explicitly — a zero-question node is a total gap, not an
arithmetic result.

### Two bugs I introduced and caught during implementation

1. **34,196 phantom gaps.** I first applied the per-chapter target (15 per difficulty) to every
   subtopic cell, demanding 15 questions for each of ~10,000 subtopics. The configured
   `targets.subtopic` is `null` — "no numeric target" — and I ignored it. Now a subtopic joint
   cell only produces a shortage when a subtopic target is explicitly configured. 34,196 → 785.
2. **223 identical "unconfigured" rows.** Collapsed into one register-level record.

### Overlap discipline

Metadata defects overlap (12,618 need review; 12,369 also lack a quality score — largely the
same `generated` questions). Rows are per-defect and say so; shortages are per category and the
UI states explicitly that they must not be added into a "total questions needed".

---

## 5. Exports

`#/reports` now builds **22 reports / 23 sheets**:

Subject summary · Topic coverage · Subtopic coverage · Chapter coverage · Difficulty ·
Question type · Cognitive · Type×cognitive · Subtopic targets · Question inventory ·
Data quality · Eligibility · Chapter reconciliation · Defect register · Exact intersections ·
Zero coverage · Status distribution · Quality scores · Duplicate candidates · Coverage gaps ·
Structural gaps · Dataset worklist · README

Every gap export carries: Gap ID, subject/chapter/topic/subtopic codes and names, category,
dimensions, current/target/gap, coverage %, priority, reason, suggested action, worklist status.

**Parity verified against the workbook:**
```
Subject summary questions    31,318  OK
Subject summary eligible     18,949  OK
Subtopic coverage            31,318  OK
Status distribution          31,318  OK
Exact intersections          9 sets, each 31,318  OK
Worklist priorities          400/240/84/60/1 = 785  OK
```

---

## 6. Files changed

**New:** `src/lib/subtopics.ts`, `src/lib/gaps.ts`, `src/lib/questions.ts`,
`src/screens/SubtopicExplorer.tsx`, `src/screens/SubtopicDetail.tsx`,
`src/screens/QuestionExplorer.tsx`, `src/screens/GapWorkbench.tsx`,
`tests/phase2.test.ts`, `scripts/verify-question-view.mjs`, `docs/SUBTOPIC-IDENTITY.md`,
this report.

**Modified:** `src/lib/chapterMaster.ts` (sum, not first-wins — 2,024-question fix),
`src/lib/api.ts` (+4 views), `src/data/DataProvider.tsx` (subtopic inventory, gap register,
question views), `src/export/coverageReports.ts` (+10 reports), `src/screens/Reports.tsx`,
`src/router.tsx`, `src/components/Nav.tsx`, `src/App.tsx`, snapshot scripts.

---

## 7. Limitations, stated plainly

1. **`?view=questions` still needs a workflow re-import**, but it is **partially usable without
   it**: full-scope requests return real records (capped at 100, no paging, no id lookup). The
   re-import is required for unfiltered retrieval, stable pagination, correct whole-bank totals
   and `?view=question&qid=`.
2. **No canonical topic/subtopic master table.** Subtopics with no rows cannot be enumerated;
   zero-question coverage at subtopic level is therefore "0 of the nodes we can see", not a
   whole-syllabus claim. Sheet notes say so.
3. ~~**Question units vs. version rows** (~23,654 vs 31,318)~~ — **RESOLVED in Phase 3 and this
   limitation is withdrawn.** There is no such distinction: 31,318 logical questions = 31,318
   version rows, `n_families == 0`. 23,654 was the row count of the `subtopics` GROUP BY.
4. **Status and metadata defects are chapter/subject-grained**, not subtopic-grained. Panels are
   labelled accordingly rather than split by guesswork.
5. **No per-subtopic target exists**, so subtopic-level classification gaps are dormant until
   one is configured. That is deliberate: inventing one would manufacture ~10,000 targets.
6. **Per-question defect tracing** now works over the reachable subset (Phase 3): each record
   is classified field by field as present / missing / invalid / not applicable / unavailable,
   with the exact question id. Whole-bank defect totals remain unreachable until (1) is fixed.
7. **Blueprint fulfilment untouched** — kept independent, as required.
