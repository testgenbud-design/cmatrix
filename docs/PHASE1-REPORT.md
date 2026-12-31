# Phase 1 — Implementation Report

**Scope authorised:** exact intersections · named statuses · chapter master reconciliation · data quality · duplicates · snapshot refresh (last).
Everything is read-only. No eligibility rule was changed. No data was invented, hidden or estimated.

---

## 1. Changed files

### New modules (`src/lib/`)

| File | Purpose |
|---|---|
| `intersections.ts` | Exact joint counts from the multidimensional `subtopics` payload. `intersect()`, `toMatrix()`, `verifyAgainstMarginals()`, and the 9 named intersections. Documents why a joint count cannot be inferred from marginals. |
| `chapterMaster.ts` | `reconcileChapters()`, `normalizeChapterLabel()`, `chapterScope()`, `pickCanonicalRow()`. Classifies every master code as `canonical \| alias \| zero \| ambiguous \| cross_scope \| duplicate_code \| orphan`. |
| `dataQuality.ts` | `DEFECT_KINDS` (8 measured defects), `defectTotals`, `defectTotalsBySubject`, `statusVocabulary`, `duplicateSummary`, `structuralSummary`. |

### New screens (`src/screens/`)

| File | Route |
|---|---|
| `ChapterExplorer.tsx` | `#/chapter-explorer` |
| `DataQuality.tsx` | `#/quality` |
| `Intersections.tsx` → `Intersections` + `Diagnostics` | `#/intersections`, `#/diagnostics` |

### Modified

| File | Change |
|---|---|
| `src/lib/api.ts` | 4 new view keys: `status_breakdown`, `chapters`, `data_quality`, `duplicates`. |
| `src/types.ts` | Row types for the 4 views; `DataQualityApiRow` with an index signature (untyped counter bag); `View` union +5. |
| `src/data/DataProvider.tsx` | Loads the 4 new views; builds `master`, `masterByCode`, `statusVocab`, `statusesFor`, `defects`, `defectsBySubject`, `defectsFor`, `duplicates`, `structural`, `viewHealth`. **Fixed a silent data-loss bug: `chapterUniverse` used first-wins dedupe, which dropped 87 of 310 summary rows.** |
| `src/router.tsx`, `src/components/Nav.tsx`, `src/App.tsx` | 4 new routes with labels and nav entries. |
| `src/export/coverageReports.ts` | 3 new report kinds: `chapter_reconciliation`, `defect_register`, `exact_intersections`. 9 → 12 reports. |
| `src/screens/Reports.tsx` | Wires the Phase 1 exports to the same objects the screens render. |
| `scripts/serve.mjs` | Capture list 12 → 16 views. |
| `scripts/build-snapshot.mjs` | 13 → 17 views. |
| `scripts/build-embedded-snapshot.mjs` | **Fixed a staleness bug:** `capture.json` was preferred unconditionally, so a month-old combined capture overrode a fresh per-view capture. Now the newer capture wins and the choice is logged. |
| `tests/phase1.test.ts` | 25 tests (was 19). |

---

## 2. Backend changes

The n8n workflow is **not** redeployed. One change was made to the patch file
`workflow-upgrades/mytst-coverage-backend.inspection-patch.n8n.json`:

- **The `?view=questions` bug was mine, not the backend's.** The `QF` clause builder emitted
  `AND board = ''`, `AND class::text = ''`, `AND subject_code = ''`, `AND chapter_code = ''`
  whenever a filter was absent — valid SQL that matches nothing. Now each predicate is emitted
  only when its parameter is present. Verified: zero empty-string predicates in
  `questions`, `question_count`, `status_breakdown`, `coverage_now`, `duplicates`, `chapters`.
- `pair` view removed (it returned HTTP 200 with zero bytes).

**Outstanding backend dependency:** `?view=questions` will keep returning 0 rows **until the
workflow JSON is re-imported into n8n**. The app handles this honestly — the Diagnostics screen
reports the view as answering-but-empty and marks per-question drill-down *not available*,
never as zero. Nothing was faked to work around it.

---

## 3. Test results

```
Test Files  6 passed (6)
Tests     110 passed (110)
```

`tests/phase1.test.ts` — 25 tests, all passing. Highlights:

- `10-MAT-01`: exact cells A_R/anl 45, C_S/anl 45, LA/anl 45, MCQ/und 45, SA/appl 45, VSA/und 45, total 270; `A_R/appl` proven *absent* rather than assumed zero.
- `verifyAgainstMarginals` passes for **all 223 chapters**.
- Defect totals: 31,318 measured, diagrams 249, needs_review 12,618, missing_quality_score 12,369.
- Status vocabulary: `imported` 18,949 usable / `generated` 12,369 unusable → `blocking = ['generated']`.
- **Export parity:** all 9 named intersections re-sum to exactly 31,318.
- Reconciliation outcomes + folded aliases = all 277 master codes.
- No defect on record changes eligibility.

---

## 4. Verified counts (live PostgreSQL, 2026-11-06)

| Figure | Value |
|---|---|
| Questions | 31,318 |
| Eligible / ineligible | 18,949 / 12,369 |
| Chapters (distinct bank codes) | 223 |
| Summary rows | 310 |
| Master rows / distinct codes | 290 / 277 |
| Duplicate master codes | 13 |
| Orphans (bank code missing from master) | 0 |
| Alias codes | 26 |
| Ambiguous master codes | 5 |
| Cross-scope master codes | 5 |
| Genuinely zero-question chapters | 18 |
| Duplicate candidate groups | 30 (63 copies, 33 surplus) |
| Ambiguous subtopic ids | 298 |

**Reconciliation is exhaustive:** 223 + 26 + 18 + 5 + 5 = **277** master codes. Nothing is unaccounted for.

The refreshed capture reproduced every figure exactly, confirming no data drift between 1 Nov and 6 Nov.

---

## 5. Data-integrity findings you should see

Three findings changed what the numbers can honestly claim:

1. **17 chapter codes are reused across several different chapters inside the bank.**
   `12-ENG-10` alone carries 13 distinct chapter names (472 questions); `12-HIN-07` carries 10.
   A code-keyed join silently merges all of them. They are now listed on Chapter Explorer and
   Data Quality instead of being joined away. This is why `12-CHEM-04` intersects to 207 while a
   single summary row says 187 — the code holds two rows (20 + 187), and 207 is the true total.

2. **5 master codes name-match *more than one* bank chapter** (e.g. `10-MAT-041-C14` "Probability"
   matches three class levels). Guessing would move questions between classes. They are
   `ambiguous`, carry no question count, and are exported with their candidates for a human decision.

3. **5 master codes name-match across a class or subject boundary** — Hindi `अपठित पद्यांश` vs
   Marathi `अपठित पद्यांश`, class-11 `पत्रलेखन` vs class-12. Originally these were going to be
   merged as aliases. They are now `cross_scope` and left unmapped.

Also fixed: `needs_review` (12,618) is **not** an eligibility cause. It exceeds the 12,369
ineligible questions by exactly the 249 eligible questions flagged for a missing diagram. The two
sets are different populations; the flag is not used as a cause anywhere.

---

## 6. Outstanding limitations

1. **`?view=questions` needs a workflow re-import** before per-question drill-down works live.
2. **Code-level coverage cannot split a reused chapter code.** 12,103 questions sit under the 17
   shared codes and are reported at code level only. Splitting them needs a per-question chapter
   field in the backend — it cannot be derived from the current payload.
3. **Subtopic × type × cognitive × marks exists; other 3- and 4-way combinations do not.** Only
   the 9 named intersections are offered. No combination is synthesised.
4. **Duplicate detection is a text heuristic**, labelled as such on screen and in the export.
5. **`blueprint` view returns a single envelope row** — the parser handles it, but row-count
   diagnostics for that view read "—" rather than a row count.
6. **`health` view returns HTTP 500** while the workflow itself responds; treated as unreliable and
   not used for any decision.
7. **Ambiguous and cross-scope master codes must be resolved by a human.** I did not invent the
   mapping, and I recommend not doing so without a subject-matter check of the 10 codes concerned.

---

## 7. How to run

```bash
cd mytst-coverage
node scripts/serve.mjs 5173      # live, proxied, no CORS
npm run build:single             # → /home/user/mytst-coverage-matrix.html (file:// safe)
npx vitest run                   # 110 tests
node scripts/build-snapshot.mjs  # refresh the capture (17 views)
```

The single-file build was verified from `file://`: all 6 routes load, the SNAPSHOT DATA banner
appears, the four new screens show the same figures as the live app, and the 12-sheet workbook
exports successfully with the web worker unavailable (inline fallback).
