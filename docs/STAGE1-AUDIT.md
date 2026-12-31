# Stage 1 — Repository, Backend and Database Audit

**Date:** 6 November 2026
**Scope:** the actual repository at `/home/user/mytst-coverage`, the live n8n workflow, and the live
PostgreSQL-backed responses. Every number below was measured, not assumed.

> **Headline:** the backend patch was applied and the API is live. Five new views answer,
> and they change two things in the brief's assumptions — including one defect in the
> shipped frontend that this audit found and that I will fix in Phase 1.

---

## 1. Existing architecture summary

| Layer | Reality on disk |
| --- | --- |
| Frontend | React 18.3 + Vite 5.4, TypeScript 5.6, 11 240 lines across 13 screens, 11 lib modules, 7 export modules, 4 component modules |
| State | `DataProvider.tsx` — one context; live fetch → embedded snapshot fallback; `localStorage` for targets |
| Routing | `src/router.tsx`, 12 routes, hash-based, all filters in the URL |
| Engine | `lib/coverage.ts` (blueprint fulfilment, untouched), `lib/dimensions.ts` (classification coverage), `lib/targets.ts` (targets), `lib/eligibility.ts` (ineligibility) |
| Exports | ExcelJS (`buildXlsx.ts`), CSV (`buildCsv.ts`), web-worker path (`worker.ts`), 9-report workbook (`coverageReports.ts`) |
| Backend | n8n webhook → Postgres. Nodes: `Webhook → Route (Set) → Chapters Probe → Build Queries (Code) → Execute Queries → Assemble Response → Respond` |
| Data | 12 embedded views + a live webhook; snapshot fallback is labelled on every screen |

**Frontend pages (all live, verified rendering):** Overview, Chapters, Chapter (6 tabs), Question
inventory, Coverage gaps, Ineligible questions, Targets, Reports, Blueprints, Blueprint worklist,
Revision approvals, Settings.

**Backend endpoints currently used:** `summary`, `classes`, `bankstats`, `subtopics`,
`slotbank`, `inventory`, `readiness`, `capacity`, `actions`, `cognitive`, `grid`,
`weakest`, `blueprint`.

---

## 2. Database tables and columns (verified)

From the workflow's own `db_probe` / `Chapters Probe` and the live responses:

| Table | Status | Columns |
| --- | --- | --- |
| `public.question_versions` | **present, 31 318 rows** | `board, class, subject_code, chapter_code, chapter, topic, subtopic, subtopic_id, question_type, marks, difficulty, cognitive_level, answer, status, times_used, question_id, version_id, subpart_id, options, needs_review, diagram_required, has_diagram, updated_at, structure_type, validation_status, quality_score, family_id` (probed at runtime; `question_text` presence **unconfirmed**) |
| `public.chapters` | **present, 290 rows / 277 distinct codes** | `chapter_id, chapter_code, chapter_name, subject_id` |
| `public.subjects` | present (probed) | not yet exposed by any view |
| `public.blueprints` | present, 18 records | `blueprint_id, schema_version, subject_id, matrix, chapter_pool, rules` |
| `public.coverage_cells` / `coverage_requirements` | present (probed) | inventory policy tables |
| `public.normalize_chapter_label(text)` | referenced in docs | **not verified** — no view calls it |

---

## 3. Live backend capability matrix (just measured)

| View | Status | Rows | Notes |
| --- | --- | --- | --- |
| `summary` | ✅ live | 310 | unchanged, healthy |
| `status_breakdown` | ✅ **new, live** | 407 | per chapter × status |
| `data_quality` | ✅ **new, live** | 310 | per chapter, 9 defect counters |
| `chapters` | ✅ **new, live** | 290 | the canonical master |
| `duplicates` | ✅ **new, live** | 30 groups | text fingerprint |
| `questions` | ⚠️ **answers but returns 0 rows** | 0 | see §4 |
| `question` | ⚠️ same | 0 | |
| `pair` | ❌ **HTTP 200 with an empty body** | — | query fails silently inside n8n |
| `coverage_now` | ❌ 500 | — | |
| `inspect` | ❌ 500 | — | composite of the above |
| `health` / `meta` | ❌ 500 | — | pre-existing |

---

## 4. Finding 1 — the status vocabulary is now known, and it is not what anyone assumed

```json
{ "imported": 18949, "generated": 12369 }
```

Measured live, `?view=status_breakdown`, aggregated over 407 rows.
`10-SCI-07` (the chapter I used as the "ineligible" example): **315 rows, all status `generated`**.

Consequences, all favourable:

* The eligibility page can stop saying "status outside {valid, approved, imported}" and say
  **`generated`: 12 369 questions, none eligible** — the exact answer the brief asks for.
* Rejected / staged do not exist in this dataset. The vocabulary is discovered, never hardcoded.
* `generated` maps plausibly to the brief's "staged/pending review" bucket.

**This is the single largest honesty upgrade available**, and it needs no further backend change.

## 5. Finding 2 — `?view=questions` exists but returns 0 rows

It answers with a well-formed envelope and `{"question_count": 1, "questions": 0}` for **every**
filter tested — including no filter and a bare `?view=questions`. `bankstats` confirms
`logical_questions = 31 318`, so the table is not empty.

Interpretation: the endpoint is wired but its query returns nothing — most plausibly an alias
mismatch (`?view=questions` may be colliding with the `all` bundle's `questions` key, or the
`QF`/`LIMIT` clause resolves to something unsatisfiable in the deployed copy). It is **not** the
frontend and **not** a data problem.

**This blocks the entire §5 question-level surface**, which is the largest single item in the
brief. Until it returns rows I will not build a UI over it that pretends to work — but I will
build everything that sits around it (filters, exports, drawer contract, pagination) against a
clearly-labelled empty state so that the day it returns rows, the feature lights up.

## 6. Finding 3 — exact intersections are already available, and my matrix was wrong

I tested the claim that intersection counts cannot be derived from independent aggregates:

```
10-MAT-01 · 262 rows · Σ raw_rows = 270 = summary total ✓
(qt, cognitive) totals: A_R/anl 45 · C_S/anl 45 · LA/anl 45 · MCQ/und 45 · SA/appl 45 · VSA/und 45
difficulty × type × cognitive: 18 distinct triples, Σ = 270 ✓
row sums == type marginals ✓   col sums == cognitive marginals ✓
per-chapter: subtopics Σ == summary Σ for all 223 chapters ✓
```

The `subtopics` view groups by `chapter × subtopic × question_type × marks × difficulty ×
cognitive` **simultaneously**, so every intersection the brief lists — difficulty × type,
difficulty × cognitive, type × cognitive, subtopic × each, marks × type, and the full
5-dimensional cell — is an exact count, not an inference.

**Consequence:** my shipped matrix renders `•` and `?` in 12 of 18 cells of `10-MAT-01` while the
real numbers are sitting in the payload. That is a defect I introduced by wrongly assuming the
dimensions were reported independently. **Phase 1 rewrites the matrix to exact counts** and
retires the `•`/`?` legend entirely.

## 7. Finding 4 — the canonical chapter master reveals two data-quality problems

`public.chapters` has **290 rows but only 277 distinct `chapter_code`s**, and 54 codes have no
questions. Reconciling by name:

| Bucket | Count | Meaning |
| --- | --- | --- |
| Duplicate `chapter_code` pairs in the master | **13** | `10-SCI-01` appears twice: `"Chemical Reactions and Equations"` and `"Chapter 1: Chemical Reactions and Equations"` |
| Master-only codes that match a bank chapter **by name** | 36 | duplicate-code convention, e.g. `10-MAT-041-C01` *Real Numbers* alongside `10-MAT-01` *Real Numbers* |
| Master-only codes that match **nothing** | **18** | genuine zero-question chapters — `11-ENG-01` Unseen Passage, `11-HIN-302-05…11`, etc. |
| Bank codes missing from the master | **0** | no orphans — good |

So "zero-question chapters" is 18 (real), not 54 (which would be a 3× overstatement), and there is
a genuine master-hygiene defect to report: duplicated codes and two competing naming conventions.
A naive join on `chapter_code` would **double-count 13 chapters** and **mislabel 36**.

## 8. Finding 5 — data quality, measured live

| Defect | Count | Comment |
| --- | --- | --- |
| `missing_difficulty` | **0** | |
| `missing_question_type` | **0** | |
| `missing_cognitive` | **0** | |
| `missing_subtopic_id` | **0** | |
| `objective_options_missing` | **0** | |
| `diagrams_missing` | **249** | all in `12-MAT` (32) and `12-PHY` (217), all on **eligible** questions |
| `needs_review` | **12 618** | = 12 369 generated + 249 diagram-flagged eligible |
| `missing_quality_score` | **12 369** | exactly the `generated` population — quality score is only recorded on `imported` |

Quality-score scale is **not** assumed; the observed distribution is what the UI will show.

## 9. Finding 6 — duplicate candidates, measured

30 groups, 63 copies. Every group has `distinct_questions == copies`, so these are **true
duplicates, not the same question with several versions** — the raw-text fingerprint matched
distinct question IDs. Examples: 4 copies of *"Which one of the following statements is
incorrect?"* in `11-BIO-04`. These are review candidates only; nothing will be merged.

## 10. Finding 7 — structural conflicts already detected by the backend

`subtopic_conflicts` returns 300 rows: **298 `id_span`** (a `subtopic_id` appearing under more
than one topic/subtopic path), 1 `path_multi_id`, 1 `missing_subtopic_id`. 298 of 298 have `n > 1`
— i.e. **15230 question rows live under an ambiguous subtopic id**. Real structural finding,
already computed, currently unrendered.

## 11. Feature-by-feature capability matrix

Classification: **A** already supported · **B** partially · **C** frontend-only · **D** backend
change needed · **E** database change · **F** not feasible with current source data.

| Brief item | Class | Note |
| --- | --- | --- |
| 3.1 database-wide statistics incl. real statuses | **C** (+A) | `status_breakdown` is live; all counts available |
| 3.1 potential duplicate count | **C** | `duplicates` live |
| 3.2 distribution per subject/chapter/difficulty/type/cognitive/marks/status | **C/A** | all present |
| 3.2 distribution per topic / subtopic | **C/A** | `subtopics` carries `topic` |
| 3.2 source distribution, year distribution | **D** | no `source` / `year` column in any view |
| 3.3 completeness incl. quality score & validation | **C/A** | `data_quality` gives per-chapter null counts |
| 4.1 complete subtopic inventory incl. zero-question | **B/C** | bank subtopics exact; **no canonical subtopic master** (see §12) |
| 4.1 per-subtopic status counts | **C/A** | `status_breakdown` is chapter-level; subtopic × status needs **D** |
| 4.2 subtopic coverage matrix | **C/A** | exact from `subtopics` |
| 4.3 chapter metadata inspection | **C/A** | `data_quality` + vocabulary comparison |
| 5.1 question-level API | **D (blocked)** | endpoint exists, returns 0 rows |
| 5.2–5.5 question inventory / drawer / filters / search | **D (blocked)** | depends on 5.1 |
| 5.6 question export | **D (blocked)** | depends on 5.1 |
| 6.1 missing metadata audit by subject/chapter/topic/subtopic | **B** | chapter exact; topic/subtopic needs **D** |
| 6.2 quality-score distribution | **C/A** | only null-vs-present is available; **no score buckets** — see §12 |
| 6.3 validation inspection | **D** | `validation_status` exists as a column but no view counts by value |
| 6.4 duplicate detection | **A/C** | live, exact-text only (normalised); similarity = **F** without text |
| 6.5 suspicious classification | **C/A** | deterministic rules against real vocabulary |
| 7.1 quantity gaps | **A** | existing engine |
| 7.2 classification intersection gaps | **A** | proven exact (§6) — **fixes an existing defect** |
| 7.3 structural gaps | **C/A** | master vs bank, conflicts view, orphan check |
| 7.4 usability gaps | **C/A** | eligibility engine + `data_quality` |
| 7.5 blueprint gaps | **A** | untouched engine |
| 8.1–8.5 gap register / priority / detail / exports / worklist | **C** | engine exists; workbench + worklist status are new frontend + local storage |
| 9 expanded workbook | **C** | ExcelJS path exists; add sheets |
| 10 diagnostics | **C/A** | freshness, mode, counts, truncation all known |
| 11 schema explorer | **B/C** | column inventory available from `db_probe`; per-column null/distinct counts need **D** |
| 11 classification vocabulary explorer | **C/A** | exact from live data |
| 12 historical comparison | **D/E** | requires timestamped server-side snapshots — **not feasible** from the browser; proposal in §13 |
| PDF export | **F** | no PDF infrastructure; would add ~400 KB to the single-file build |

## 12. Missing source data (explicit, per the brief's final instruction)

| Missing | Impact | Smallest sound fix |
| --- | --- | --- |
| `question_text` reachable from a working view | blocks 5.2–5.5, duplicate similarity | fix `?view=questions` (returns 0 today); the column may or may not exist |
| `source`, `source_paper`, `year` | blocks 2 of the 12 distributions | add the columns to `question_versions`, or a `?view=sources` |
| `quality_score` **values** (buckets) | blocks 6.2 beyond null-vs-present | expose `quality_score` in a grouped view |
| `validation_status` **values** | blocks 6.3 | one `GROUP BY validation_status` view |
| per-subtopic **status** counts | blocks 4.1 completeness | add `status` to the `subtopics` GROUP BY (same fix as §4, one term) |
| topic-level **eligibility** | blocks topic metadata audit | add `eligible` to the `topics` view |
| canonical **subtopic master** | zero-question subtopics cannot be enumerated from the syllabus — **only from blueprint `source_rows`** | document, or create `public.subtopics` |
| historical snapshots | blocks §12 entirely | server-side dated snapshot table |

**On subtopics specifically:** the bank carries 9 961 distinct `subtopic_id`s; blueprints reference
464, of which **239 do not exist in the bank at all** — these are the only genuine
zero-question syllabus entries available anywhere in the data. So the app can show
"blueprint subtopics with zero questions" (exact) but must state that the bank has **no canonical
subtopic master**, and that the 9 961 ids are an observed vocabulary, not a syllabus.

## 13. Risks

1. **Live-only vs snapshot divergence.** The embedded snapshot predates `status_breakdown`,
   `chapters`, `data_quality`, `duplicates`. If the app reads them from the snapshot it will show
   different numbers from live. Mitigation: refresh the embedded snapshot as part of Phase 1, and
   label any view whose snapshot copy is absent.
2. **A broken view must not look like an empty database.** `pair` returns HTTP 200 with a
   zero-byte body; `questions` returns a valid envelope with 0 rows. Both would render as "0"
   without care. Mitigation: the client must distinguish *no data* from *no response* and say so.
3. **Double counting.** A naive `chapters` join double-counts 13 codes. Mitigation: reconcile by
   code **and** name, and report the reconciliation rather than silently picking one.
4. **Performance.** `subtopics` is 23 654 rows / ~24 MB uncompressed. It must stay a single
   cached fetch, with the new small views (`status_breakdown` 71 KB, `data_quality` 97 KB,
   `chapters` 31 KB) used for anything that can be answered from them.
5. **Read-only guarantee.** All new tracking (worklist status, notes) stays in `localStorage`,
   keyed separately from question data, exactly as targets are today.

## 14. Recommended sequence

**Phase 1 — complete visibility (highest value, no blockers)**
1. Fix the intersection engine: exact type × cognitive / difficulty × type / etc. from
   `subtopics`; delete the `•`/`?` path. *(corrects a shipped defect)*
2. Wire `status_breakdown` → named statuses everywhere (Overview, chapter, eligibility page,
   exports). Retire "status outside the usable set".
3. Wire `chapters` master with code+name reconciliation → true zero-question chapters (18),
   13 duplicate codes and 36 name-matched aliases surfaced as master-integrity findings.
4. Wire `data_quality` → per-chapter metadata audit.
5. Wire `duplicates` → candidate groups.
6. Refresh the embedded snapshot so file:// matches live.

**Phase 2 — gap intelligence**
7. Gap register (quantity + intersection + structural + usability), priority rules documented
   and configurable, gap detail, worklist with local status, exports + preview.
8. Expand the workbook to the 23 sheets that have real data behind them (not all 23 will — the
   sheet list will state which).

**Phase 3 — diagnostics**
9. Diagnostics page (freshness, mode, truncation, view health incl. the broken `pair`/`questions`).
10. Schema + vocabulary explorer from live data.
11. Historical comparison: blocked pending a server-side snapshot table; I will propose the table
    and the diff engine rather than faking it in the browser.

**Blocked, reported honestly:** §5 question-level surface (5.2–5.6), 6.3 validation inspection,
source/year distributions — each tied to the specific missing input in §12.

---

### Immediate next action

Phase 1, item 1: replace the inferred matrix with exact counts and verify `10-MAT-01`
returns `A_R×anl 45`, `MCQ×und 45`, `SA×appl 45` with **no** `•` or `?` cells.
