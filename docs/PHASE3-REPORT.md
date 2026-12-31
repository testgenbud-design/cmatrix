# Phase 3 — Question-Level Retrieval, Inspection and Defect Tracing

**Report date:** 2026-11-07 · **App version:** 3.0.0 · **Previous phases:** 1, 1.2, 2 complete.

Everything below is either **IMPLEMENTED + TESTED**, **BLOCKED** on a backend dependency, or
**PROPOSED**. Nothing is described as done because a screen renders.

| # | Brief item | Status |
|---|---|---|
| 1 | Resolve `?view=questions` | **PARTIALLY IMPLEMENTED** — real records retrieve (chapter-scoped); unfiltered/paged/id lookup **BLOCKED** on workflow re-import |
| 2 | Reconcile question units vs version rows | **RESOLVED + TESTED** — the 23,654 figure was wrong; model documented |
| 3 | Canonical subtopic universe | **BLOCKED** (no master exists); endpoint **PROPOSED** — `docs/PROPOSAL-hierarchy-endpoint.md` |
| 4 | Question-level inspection | **IMPLEMENTED + TESTED** |
| 5 | Question-level metadata defect tracing | **IMPLEMENTED + TESTED** (reachable subset), exact ids |
| 6 | Search, filters, exports, server-side paging | **IMPLEMENTED** within reachable subset; whole-bank paging **BLOCKED** |
| 7 | Verify (not rebuild) the Gap Workbench | **VERIFIED** — no defects found |
| 8 | Testing and acceptance | 175 tests / 8 files; acceptance table in §9 |

---

## 1. Item 1 — `?view=questions`

### 1.1 What was actually wrong (measured, not assumed)

Previous phases reported "returns 0 rows, per-question retrieval unavailable". That was
**wrong about the cause**. Measured against the deployed workflow:

```
?view=questions&board=CBSE                                             → 0 rows
?view=questions&board=CBSE&class=10                                    → 0 rows
?view=questions&board=CBSE&class=10&subject=10-MAT                     → 0 rows
?view=questions&chapter=10-MAT-01                                      → 0 rows
?view=questions&board=CBSE&class=10&subject=10-MAT&chapter=10-MAT-01   → 100 rows ✔ total 270
?view=question&qid=47810                                               → 0 rows
```

The view works **only when all four scope keys are supplied**. The query builder in the deployed
workflow emits a predicate for every filter whether or not the parameter was supplied — with a
NULL parameter that predicate is unsatisfiable. That is one defect, not a broken view.

Two further traps found and corrected during implementation:

1. **`class` is mandatory on its own.** `subject` + `chapter` without `class` returns 0 rows.
2. **`subject` must be the summary view's own `subject_code`, verbatim.** It is not always a
   subject mnemonic: every `10-SCI` chapter carries `086`. Verified:
   `subject=086&chapter=10-SCI-01` → 100 rows; `subject=10-SCI` → 0 rows.
   A first attempt derived the subject from the chapter-code prefix (`12-CHE`) and produced 0
   rows for 12-CHEM chapters. **Reverted** — the summary value is used as stored.

### 1.2 What the app does now

- `QuestionExplorer` derives the four-key scope per chapter from `summary` (`scopeOf`), fetches
  that scope, and states completeness from the **endpoint's own `question_count`**, not from the
  summary view: `measuredCompleteness(returned, reportedTotal)`.
  - chapter total < 100 → `complete`
  - returned < reported → `PARTIAL`, with both numbers shown
  - reported 0 → a **real zero**, explicitly not "unavailable"
  - no rows but a positive reported total → **unavailable**, never "empty chapter"
  - returned == reported == 100 → `PARTIAL` (the cap may be hiding more; completeness is unprovable)
- Exact-id lookup: `?view=question&qid=` returns nothing, so the id is resolved **through the
  chapter it names** — the chapter code is matched against the known chapter codes (longest
  prefix wins, because `11-ENG-CONT-01` and `11-MAR-109-READ-01` are four-part). A hit opens the
  inspector; a miss in a fully-retrieved chapter is reported as **absent**; a miss in a partial
  chapter is reported as **undetermined**. Nothing is guessed from id text.
- Subtopic deep links (`#/question-explorer?subtopic=…`) resolve their chapter from the canonical
  subtopic inventory and narrow to that subtopic, with a banner stating that the set is *not* a
  subtopic total when the chapter is partial.
- Offline (`file://` or snapshot fallback) the screen says records cannot be fetched and never
  attempts a request that cannot succeed (0 console errors).

### 1.3 Still blocked — and exactly what unblocks it

`node scripts/verify-question-view.mjs` against the live endpoint:

```
1 · Unfiltered retrieval
  PASS  endpoint answers HTTP 200 with JSON
  PASS  no filters echoed back when none supplied
  FAIL  unfiltered call returns question rows — 0 rows, reported total 0
  2 passed, 1 failed — per-question retrieval is NOT available
```

**Per the brief, nothing is claimed fixed.** `?view=questions` is *not* marked complete.

**Backend dependency (named):** the corrected workflow
`workflow-upgrades/mytst-coverage-backend.inspection-patch.n8n.json` must be imported into n8n.
It already contains `pPage` / `pPageSize` (cap 500) / `pOffset` and `LIMIT … OFFSET`, plus the
conditional-predicate fix (`F = whereParts(null)` at line 1180). No credentials exist in this
environment, so the import is the owner's action:

1. n8n → *Workflows* → open **MyTST Coverage** → ⋯ → **Import from File**.
2. Select `mytst-coverage-backend.inspection-patch.n8n.json`.
3. **Save**, then **Activate** (the webhook must be live; the production URL must stay
   `https://n8n.mytst.cloud/webhook/mytst-coverage`).
4. `node scripts/verify-question-view.mjs` → expect 12/12 PASS.
5. `node scripts/trace-question-defects.mjs` → expect `records fetched 31318` instead of 18,999.

Until step 4 passes, the app labels the screen degraded, as it does today.

---

## 2. Item 2 — the counting model (RESOLVED)

**The "≈23,654 question units" statement in Phase 2 was my error and is withdrawn.**

```
logical questions  = 31,318   = version rows       (n_families = 0 → no family/version split)
  eligible         = 18,949
  excluded         = 12,369   (status outside the eligible set)
subtopics payload  = 23,654 rows   ← the row count of a GROUP BY, NOT a question count
```

Evidence (all reproducible from the captured payloads):

| Measure | Value | Source |
|---|---|---|
| `slotbank.n_questions` | 31,318 | `slotbank.json` |
| `slotbank.n_versions` | 31,318 | `slotbank.json` |
| `slotbank.n_families` | **0** | `slotbank.json` |
| `Σ subtopics.raw_rows` | **31,318** | `subtopics.json` |
| `slotbank.n_usable` = `inventory.eligible` | 18,949 | both |
| `Σ question_count.total` over all 223 chapters | **31,318** | live sweep (see §5) |
| `subtopics` rows with `rows = 1` | 20,963 of 23,654 | `subtopics.json` |

Because `n_families == 0`, **one stored row = one logical question = one version**. The extra
rows in the `subtopics` payload come from a stray NAME column in the GROUP BY: 234 `subtopic_id`s
carry more than one `subtopic` name (11,720 questions; `12-ENG-09-03` carries 369).

**Counting rules were not changed** — no figure on any screen depends on 23,654; it existed only
in prose. Coverage, eligibility and gap arithmetic were already on 31,318 and are untouched. The
claim was removed from 4 note strings and 2 documents (§7) and a regression test now pins the
model (`tests/phase3.test.ts` → *counting model must not drift*).

---

## 3. Item 3 — canonical subtopic universe (BLOCKED → PROPOSED)

No canonical master is reachable. Enumerated today: **9,961 subtopic ids that carry questions**.
A subtopic with zero questions produces zero rows in the `subtopics` GROUP BY and is therefore
**invisible, not zero** — the exact failure mode the brief forbids reporting as a zero.

Rejected substitutes, all of which would invent nodes:
`?view=topics` (6,921 content-tag rows, `total: 1` each), stored `topic` labels (equal to the
subtopic name on only 6,843 of the 23,654 grouping rows), blueprint membership, and id arithmetic.

**Deliverable:** `docs/PROPOSAL-hierarchy-endpoint.md` — schema, endpoint contract, response
shape, six mandatory implementation rules (optional filters, server-side paging, LEFT JOIN so
zero-question nodes survive, no synthesis, provenance field), the four states the UI will render,
and the acceptance checks. Nothing is simulated: if the master is absent the app keeps saying the
universe is unknown.

---

## 4. Items 4–6 — inspection, defect tracing, search/export

### 4.1 Inspection drawer

Opens on a real record and shows **all 44 returned fields**, grouped as Identifiers / Classification
/ Content / Quality & status / Assets / Provenance, plus an *Additional returned fields* block so
nothing is hidden. Each field carries a state:

| State | Meaning |
|---|---|
| `present` | a value is stored |
| `missing` | no value where one is required |
| `invalid` | a value exists but fails the rule (e.g. validation status `FAILED`) |
| `not_applicable` | the field does not apply to this record |
| `unavailable` | the backend did not return the column at all |

`not_applicable` and `unavailable` are **excluded** from defect counts — neither is a fault.

**A false-defect trap caught before it shipped:** the first version reported 90 of 100 MCQ rows
as "answer key missing". They were not: for MCQs the key is stored in `answer`, and the separate
`answer_key` column is null by design. Reporting it was manufacturing 8,000+ phantom defects.
Now `answer_key` is `not_applicable` when `answer` carries the key. Verified: 0 active defects in
`10-MAT-01`'s first 100 records, all fields `present`/`not_applicable`.

### 4.2 Question-level defect trace (real ids, real records)

`node scripts/trace-question-defects.mjs` sweeps every chapter with the full four-key scope,
classifies every returned record with the same rules as the app, and writes one row per
(question, field, state) for each defect:

```
chapters queried      223
records fetched       18999
defect rows written   8344  →  question-defect-trace.csv
by field/state        {"quality_score:missing":8312, "diagram:missing":32}
chapters PARTIAL      166  (their defects are lower bounds, never totals)
```

Every row carries `Chapter Code, Question ID, Version ID, Question Status, Subtopic ID, Field,
State, Detail` — e.g.

```
11-BIO-01,11-BIO-01-EXT-012-Q01,30260,GENERATED,11-BIO-01-EXT-012,quality_score,missing,no quality score stored
```

The script also emits `src/generated/questionSweep.ts`, a frozen measurement shown **on screen**
so a chapter-scoped view is never mistaken for whole-bank coverage.

### 4.3 Search, filters, export, pagination — stated honestly

| Capability | Reachable now |
|---|---|
| Search by text / id / topic / subtopic | ✅ over retrieved records |
| Filters: subtopic, type, difficulty, status, cognitive, defect type, exact id | ✅ combined conjunctively |
| Export CSV of the filtered set | ✅ 14 table columns + every other returned field, RFC-4180 quoting, empties for null |
| Server-side pagination over the whole bank | **BLOCKED** — the deployed endpoint ignores `page` / `page_size` |
| Whole-bank totals per filter | **BLOCKED** — `question_count` is per supplied scope |

The browser never loads the bank: it holds at most one chapter page (≤ 100 rows) at a time.

---

## 5. Independent reconciliation (acceptance criterion 4)

Summing the endpoint's own `question_count.total` across all 223 chapters:

```
Σ question_count.total = 31,318   =   Σ summary.total   =   31,318   ✔
chapters complete 57 · partial 166 · reporting zero 0
```

Three independent surfaces now agree on 31,318: `summary`, `subtopics.raw_rows`, and the question
view's own counts. That is the reconciliation the brief asks for and it is exact, not approximate.

---

## 6. Item 7 — Gap Workbench verification (verified, not rebuilt)

No code was changed in the gap engine this phase.

| Check | Result |
|---|---|
| Register size | 785 records — quantity 1, classification 762, structural 0, metadata 20, usability 2 |
| Priorities | 400 critical / 240 high / 84 medium / 60 low / 1 unconfigured (sums to 785) |
| Classification = exact intersection counts | register 762 = `Σ rollup.not_met` 762 ✔ |
| Categories not added together | each exported and totalled separately; the UI says so |
| Subtopic targets stay unconfigured | `targets.subtopic.rule` default `null` → `unconfigured`, never `critical`, never `met` |
| Export matches the screen | `CSV (785)` → 785 data rows + header ✔ |
| Page display | 65 rows + *Show 60 more* is a display step; the export carries all 785 and the screen says so |
| Structural gaps | 0 — consistent with 223 chapters all holding questions |
| Eligibility rule | untouched: `status IN ('valid','approved','imported') AND answer non-empty` |

---

## 7. Files changed in Phase 3

| File | Change |
|---|---|
| `src/lib/questions.ts` | Rewritten. Deployed-behaviour contract, `ChapterScope`, `scopeOf`/`scopeComplete`/`scopeParams`, `DEPLOYED_PAGE_CAP = 100`, `measuredCompleteness`, `retrievalCapability`, `filterRows`, `chapterFromQuestionId`, `traceQuestion`/`activeDefects`/`TRACE_STATE_LABEL`, `questionsToCsv`. `questionAvailability` removed (it encoded the wrong model) |
| `src/screens/QuestionExplorer.tsx` | Rewritten: chapter-scoped retrieval, complete/PARTIAL badges from the endpoint's own count, sweep panel, defect filter, exact-id lookup, full-field inspector drawer, subtopic deep-link narrowing, offline guard, CSV export |
| `src/screens/SubtopicDetail.tsx` | "retrieval unavailable" replaced with the real chapter-scoped path; states how complete the fetched set is |
| `src/lib/snapshot.ts` | `questions`/`question` are never captured, so they now short-circuit instead of fetching a file that cannot exist (removes 2 console errors under `file://`) |
| `src/generated/questionSweep.ts` | **New, generated** — 223 chapters / 57 complete / 166 partial / 18,999 of 31,318 reachable |
| `src/lib/subtopics.ts`, `src/screens/SubtopicExplorer.tsx`, `src/export/coverageReports.ts` | 4 note strings corrected: 23,654 is a GROUP BY row count, not a question count |
| `tests/phase2.test.ts` | `questionAvailability` tests replaced with `retrievalCapability`; cap-boundary test corrected (a total *equal* to the cap is not provably complete) |
| `tests/phase3.test.ts` | **New — 42 tests** across retrieval, completeness, inspection, filtering, tracing, export, id resolution, counting model |
| `public/snapshot/questions-{partial,complete,zero,defects}.json` | **New** — frozen real responses used as test fixtures (never synthesised) |
| `scripts/trace-question-defects.mjs` | **New** — sweep, defect CSV, sweep module generation |
| `docs/PROPOSAL-hierarchy-endpoint.md` | **New** — item 3 proposal |
| `docs/PHASE2-REPORT.md` | §2 corrected (the 23,654 paragraph and limitation 3 are disproven); limitations 1 and 6 rewritten |
| `docs/SUBTOPIC-IDENTITY.md` | §2a added proving 23,654 ≠ question count |
| `question-defect-trace.csv` | **New artifact** — 8,344 defect rows with exact question ids |
| `mytst-coverage-matrix.html` | Rebuilt, 3.43 MB |

---

## 8. Verification commands and results

```bash
npx tsc --noEmit                       # clean
npx vitest run                         # 175 passed / 8 files
npm run build && node scripts/serve.mjs 5174
node scripts/verify-question-view.mjs  # 2 passed, 1 failed  (BLOCKED, see §1.3)
node scripts/trace-question-defects.mjs# 223 chapters, 18,999 records, 8,344 defects
npm run build:single                   # 3.43 MB
```

- **19 routes** rendered live with **0 console errors** and 0 page errors
  (overview, chapters, chapter, gap-workbench, subtopics, subtopic, question-explorer, quality,
  intersections, reports, bank, gapreport, diagnostics, eligibility, targets, settings,
  chapter-explorer, approvals, blueprints).
- **Same 19 routes** under `file://` on the single-file build with **0 console errors**.
- Question Explorer, live: `10-MAT-01` → 270 reported, 100 reachable, `PARTIAL`; 100 table rows;
  inspector opens `10-MAT-01-MCQ-003` with all states; exact-id lookup finds it in the fetched set;
  `11-BIO-01` → 61 records with an active defect, filter returns 61, CSV exports 61 + header.
- `12-MAR-08` → 70 reported, 70 returned, badge `complete`.
- Gap Workbench: `CSV (785)` → 785 rows + header, category counts match the on-screen register.

---

## 9. Acceptance criteria

| # | Criterion | Verdict |
|---|---|---|
| 1 | Real question records retrievable | **PASS (scoped)** — 18,999 real records across 223 chapters; unfiltered retrieval still blocked |
| 2 | Individual questions inspectable | **PASS** — 44 fields, five-state trace |
| 3 | Pagination and filtering correct | **PASS (subset)** — filters conjunctive and exact; whole-bank paging **BLOCKED** |
| 4 | Counts reconcile with independent queries | **PASS** — 31,318 == 31,318 == 31,318 |
| 5 | Version vs logical-question counts distinguished | **PASS** — 31,318 logical = 31,318 versions, `n_families = 0` |
| 6 | Zero-question subtopics identifiable *if the master is available* | **BLOCKED** — no master; proposal delivered |
| 7 | Question-level defects traceable | **PASS (subset)** — 8,344 defects with exact ids |
| 8 | Question-level exports accurate | **PASS** — export equals the on-screen filtered set |
| 9 | Existing gap exports consistent | **PASS** — verified, unchanged |
| 10 | All existing screens and the offline snapshot still work | **PASS** — 19/19 routes live and `file://`, 0 errors |

---

## 10. Remaining backend dependencies

1. **Import `mytst-coverage-backend.inspection-patch.n8n.json`** (steps in §1.3). Unblocks
   criteria 1 (unfiltered), 3 (pagination), and whole-bank defect totals and counts.
2. **A canonical syllabus master + `?view=hierarchy`** (§3). Unblocks criterion 6.
3. **`?view=meta`, `?view=inspect`, `?view=coverage_now` fail** with *"Workflow execution
   failed"*; `?view=health` returns 500. Not used by the app; listed so they are not
   rediscovered as new.
4. **`?view=topics` cannot serve as a topic master** (content tags, `total: 1` each).

## 11. Known limitations (stated, not hidden)

- Defect counts are **lower bounds**: 166 of 223 chapters are partially retrieved, so an
  unreached record's defects are unknown, not zero. The UI and the CSV both say so.
- A chapter whose summary total is unknown is never labelled complete.
- Exact-id lookup cannot succeed for an id in the unreachable part of a partial chapter, and the
  screen says *undetermined* rather than *absent*.
- `quality_score` is missing on 8,312 of the 18,999 reachable records — a real finding, not a
  bug in the tracer; it matches `data_quality`'s independent metadata-defect count of 25,236
  across the whole bank.

---

## 12. Postscript — the workflow was re-imported (2026-11-07)

The inspection patch was imported by the owner. Measured immediately after:

| Capability | Before | After |
|---|---|---|
| Unfiltered retrieval | 0 rows | **100 rows, total 31,318** ✔ |
| Scope filters honoured | only with all four | **each applied independently** ✔ |
| `question_count` = filtered total | page length | **true count for the scope** ✔ |
| `page` / `page_size` | ignored | **still ignored** ✘ |
| `qid`, `subtopic`, `search`, `status` | ignored | **still ignored** ✘ |

`node scripts/verify-question-view.mjs` → **12 passed, 6 failed**.

**Cause of the remaining six (diagnosed, proven from the response's own `filters` echo):** the
Route node exports the nine optional parameters under hyphenated names (`route-page`, `route-qid`,
…) while Build Queries reads `ctrl.page`, `ctrl.qid`, … — so they never bind. A second defect was
found in the same pass: the `class` predicate referenced a non-existent `class` column instead of
the `cls` alias the SELECT list uses. Both are fixed in
`workflow-upgrades/mytst-coverage-backend.route-fix.n8n.json`; see
**`docs/WORKFLOW-ROUTE-FIX.md`**.

**Frontend changes made for the live contract, all shipped:**

1. `QuestionRow` reads `cls` / `subj` (the live names) as well as the legacy `class` /
   `subject_code`, so captures from either era render.
2. `probeQuestionCapabilities()` runs once per session against a real chapter and reads the
   reply's `filters` echo plus a page-2 comparison. Everything the app offers is gated on that
   measurement — **no parameter is assumed to work**, and the app upgrades itself when the route
   fix lands.
3. Server-side query contract added: `questionParams()` drops empty values (so no predicate is
   ever emitted for an absent filter), clamps `page_size` to 500, and refuses unknown sort keys.
4. `readPage()` reads the real total from `question_count[0].total`, and `measuredCompleteness()`
   compares loaded rows against it.
5. Filters the backend ignores are applied client-side and **labelled as such** on screen
   ("filtered here — the server ignored that filter"); choosing a subtopic also pins its chapter
   so the server-side scope is the one that contains the records.
6. `dataSource` no longer collapses to "snapshot" because one unrelated view (`duplicates`) 500s.
   That single bug had made the Explorer believe there was no live backend at all.
7. `scripts/trace-question-defects.mjs` replaced by `scripts/measure-question-reach.mjs`, which
   measures reach *and* capability and regenerates `src/generated/questionSweep.ts`.

**Verification after these changes:** `tsc` clean · **179 tests / 8 files** · Question Explorer
live: whole bank 31,318 matching / 100 reachable; `10-MAT-01` → 270 matching, 100 rows;
subtopic filter → 15 of 100 with the correct label; exact id `10-MAT-01-MCQ-003` opens with the
full field trace; "CSV (this page)" exports 100 rows + header; **19/19 routes render live** and
**19/19 under `file://`** with zero page errors.

**Still blocked:** whole-bank server-side paging, search, status filtering and `qid` lookup —
pending the route fix. Acceptance criteria 1, 3 and 6 remain "PASS (scoped)" / "BLOCKED" as in §9.

---

## 13. Final state — after the route fix was imported (2026-11-08)

The owner imported the route fix. Re-measured, capability by capability:

| Parameter | Honoured | Evidence |
|---|---|---|
| `board`, `subject`, `chapter` | **yes** | echoed; totals change |
| `page`, `page_size` | **yes** | 5 → 5 rows; disjoint page 2; clamp 500 |
| `sort`, `dir` | **yes** | `marks desc` → 5.00 first |
| `subtopic` (value = subtopic id) | **yes** | 31 rows, total 31 |
| `status`, `validation_status` | **yes** | every row matches |
| `qid` on `?view=question` | **yes** | exactly 1 record |
| `class` | **no — HTTP 500** | omitted by the app, chapter scope used instead |
| `search` | **no — inert** | 0 rows for terms present in the bank |
| `subtopic_id` | **no — ignored** | the builder reads `ctrl.subtopic` |

**Whole-bank reach is now complete: 31,318 of 31,318 records, 223 of 223 chapters**, and
`Σ question_count.total` = 31,318, agreeing with `summary` and `subtopics.raw_rows`.

**Whole-bank defect trace** (`question-defect-trace.csv`, exact ids): **12,618 defects** —
`quality_score:missing` on 12,369 records and `diagram:missing` on 249.

### Acceptance criteria, final

| # | Criterion | Verdict |
|---|---|---|
| 1 | Real question records retrievable | **PASS** — all 31,318, unfiltered and scoped |
| 2 | Individual questions inspectable | **PASS** — 44 fields, five-state trace, direct id lookup |
| 3 | Pagination and filtering correct | **PASS** — server-side paging, sort, status and subtopic; search is client-side because the server's is inert |
| 4 | Counts reconcile with independent queries | **PASS** — 31,318 = 31,318 = 31,318, and = Σ per-chapter totals |
| 5 | Version vs logical-question counts distinguished | **PASS** — 31,318 logical = 31,318 versions, `n_families = 0` |
| 6 | Zero-question subtopics identifiable *if the master is available* | **BLOCKED** — no canonical master; proposal delivered |
| 7 | Question-level defects traceable | **PASS** — 12,618 across the whole bank with exact ids |
| 8 | Question-level exports accurate | **PASS** — page and whole-filter-set exports, both equal to what is shown |
| 9 | Existing gap exports consistent | **PASS** — verified |
| 10 | All screens and the offline snapshot still work | **PASS** — 19/19 routes live and under `file://` |

**Remaining backend dependencies:** (a) the `class` predicate 500 and the inert `search`;
(b) a canonical syllabus master for criterion 6. Everything else is delivered and verified.
