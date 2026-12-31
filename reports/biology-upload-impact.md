# Biology upload impact — does uploading reduce the gaps?

Generated 2026-12-31T07:15:52.934Z from the captured substrate and the live workflow rows for CBSE Biology.

## Verdict

The uploads **are** being read and **are** reducing the deficit. They are not reducing the
**gap count** much, and those are two different numbers.

- 193 uploaded Biology questions found (Class 11, ids containing `GAP`), all `status=IMPORTED`,
  `eligible=1`, `validation_status=ACCEPTED`, `needs_review=false`. `IMPORTED` is in
  `APPROVED_STATUSES`, so every one of them counts as approved inventory.
- 193 of 193 were removed cleanly in the counterfactual; 0 could not be placed
  because the cell they map to holds no approved rows at that exact dimension.

## Counterfactual (recompute the report with the uploads stripped back out)

| Subject | Required | Approved | Deficit with uploads | Deficit without | Deficit closed | Gap cells with | Gap cells without | Gap cells closed |
|---|---|---|---|---|---|---|---|---|
| 11-BIO | 1938 | 2952 | 735 | 862 | **127** | 158 | 158 | **0** |
| 12-BIO | 1326 | 2477 | 388 | 388 | **0** | 69 | 69 | **0** |

Reading it: the 193 Class 11 uploads closed **127 missing questions**
of deficit but **0 gap cells**. That is exactly the reported symptom:
the deficit moved, the gap count did not.

## Why the gap count barely moves

The engine counts a gap at the grain **chapter x question_type x marks x difficulty**. A chapter can
hold far more approved questions than its chapter-level requirement and still be short, because
surplus in one cell cannot fill another. Class 11 Biology holds 2,952 approved questions against a
requirement of 1,938 — and still reports a deficit of 735.

The 193 uploads were spread across 176 cells that were short and
17 cells that were already met — about
1.1 question per short cell. A cell only stops being a gap when
every question it is short by arrives, so one or two questions almost never flips a cell to met.
Across both Biology subjects, the shortfall is 1,123 questions across 227 cells:
Class 11 Biology accounts for 735 questions across 158 cells, and Class 12 Biology for
388 questions across 69 cells. The combined average is about 4.9 questions per cell.

Destination of the 193 uploads by cell status: deficit=176, met=17

## Why Class 12 Biology shows no movement at all

No `GAP` uploads exist in 12-BIO. Its 357 `GENERATED` rows are **staged**, not approved.
`remaining_deficit` counts approved only, so it stays at 388; `pipeline_deficit`, which credits
staged inventory, is 31. Approving those 357 rows is what moves Class 12.

## Cells that no upload can fix

| Subject | Evaluated cells | Pending review | Target not defined | Not applicable |
|---|---|---|---|---|
| 11-BIO | 1311 | 585 | 384 | 0 |
| 12-BIO | 390 | 12 | 66 | 78 |

Pending-review and target-not-defined cells produce **no** deficit by design, so uploading into
them changes nothing on screen. In Class 11 Biology that is 969 of 1,311 cells — the majority of
the picture is undecided rather than short.

## Worked example — where the uploads actually went

Cells in Class 11 Biology that received the most uploads, with what each still needs:

| Chapter | Type | Marks | Difficulty | Required | Approved now | Still needed | Uploads landed here |
|---|---|---|---|---|---|---|---|
| 11-BIO-06 | A_R | 1 | easy | 10 | 5 | 5 | 4 |
| 11-BIO-06 | C_S | 4 | easy | 3 | 4 | 0 | 4 |
| 11-BIO-07 | A_R | 1 | easy | 10 | 4 | 6 | 4 |
| 11-BIO-09 | A_R | 1 | easy | 10 | 4 | 6 | 4 |
| 11-BIO-12 | A_R | 1 | easy | 10 | 5 | 5 | 4 |
| 11-BIO-13 | A_R | 1 | easy | 10 | 5 | 5 | 4 |
| 11-BIO-15 | A_R | 1 | easy | 10 | 4 | 6 | 4 |
| 11-BIO-16 | A_R | 1 | easy | 10 | 4 | 6 | 4 |
| 11-BIO-17 | A_R | 1 | easy | 10 | 4 | 6 | 4 |
| 11-BIO-01 | A_R | 1 | easy | 10 | 5 | 5 | 3 |

A cell stops being a gap only when "Still needed" reaches 0. Putting one or two questions into a
cell that needs eight lowers the deficit by two and leaves the gap count exactly where it was.

## What to upload to actually close gaps

reports/biology-shortfall.csv lists all 227 cells that are still short, with the exact
number of questions each needs (1,123 in total across both subjects): 158 cells / 735
questions in Class 11 and 69 cells / 388 questions in Class 12. Uploading to that list, at
the stated type / marks / difficulty, reduces the Approved deficit; a cell leaves Combined
gaps only when its entire shortfall is filled.

## Freshness

The live workflow and the captured substrate agree for Biology: 11-BIO 2,952 rows (all IMPORTED),
12-BIO 2,834 rows (2,477 IMPORTED + 357 GENERATED). The uploads are dated 2026-11-29, so they are
already baked into both. The 994 newer live rows that arrived after the capture are all **staged**
and sit in other subjects — approved inventory is unchanged at 54,253.

## Live UI verification

- The subject page was opened in Chromium and its actual Refresh handler was exercised. Both
  sufficiency requests returned HTTP 200 with `x-sufficiency-source: live-workflow`; there were
  no console errors or stale-data warnings.
- Before and after the forced refresh, Class 11 Biology showed **Approved deficit 735** and
  **Combined gaps 158**. Class 12 Biology showed **Approved deficit 388** and **Combined gaps 69**.
- Rebuilding Biology from the current live question rows matched the captured aggregate across
  **4,189 cells** for total, approved, staged, rejected, other, answer, and status counts. All
  **193 Class 11 `GAP` IDs** map to captured cells. They are already included in both live and
  captured data, so a refresh alone does not create a new before/after delta.
- The separate Blueprint worklist shows **36 Class 11 Biology mapping-verification records**
  (**36 of 237** filtered records). These are unresolved ID mappings, not the 158 inventory
  deficit cells; uploading questions does not resolve an ID mapping.
- This is a counterfactual before/after calculation plus a live UI refresh check. No mutating
  upload, delete, or restore test was performed.
