# Quantitative sufficiency — what was built, what it proves, and what it refuses to guess

Implements the nine parts of `myTST Coverage Matrix Upgrade`. This document records the decisions
that matter, the numbers the engine produces on the live bank, and — deliberately — the places
where the system reports *unknown* rather than inventing an answer.

---

## 1. The substrate: every question, folded into its exact cell

`scripts/build-cell-aggregate.mjs` fetches every question in the bank once, server-side paged at 500
per chapter, and folds it into cells keyed on the full dimensional key:

```
class + subject + chapter + topic + subtopic + question_type + marks + cognitive + difficulty
```

Each cell carries counts split by status class, because the deficit arithmetic depends on them and
they must never be inferred from one another.

```
rows read        31,318
endpoint total   31,318     ← reconciles exactly
cells            20,793
  approved       18,949     status = imported
  staged         12,369     status = generated
  rejected            0
```

**This closed the reconciliation question that blocked the upgrade.** The earlier "296 vs 223
chapters" discrepancy was not missing data: `summary` contains duplicate `chapter_code` rows
(`12-CHEM-04` appears twice with 20 and 187), so the view's 310 rows cover 223 distinct chapters.
`Σ raw_rows` (32,913) was never a question count. The cell aggregate's total equals the endpoint's
own reported total to the row, and equals `summary.valid`/`summary.usable` (18,949) for approved.

Output: `public/snapshot/cellAggregate.json` (8.4 MB) plus `cellAggregate.json.gz` (312 KB) — the
browser fetches the gzipped form and inflates it with `DecompressionStream`.

## 2. Applicability: the rule that refuses to guess

`src/lib/applicability.ts`. The brief's warning — *a missing combination is NEVER automatically Not
Applicable* — is enforced structurally. Evidence tiers, strongest first:

| Tier | Source | Verdict |
|---|---|---|
| 1 | Approved subject blueprint places this (type, marks) **in this chapter** | Applicable |
| 2 | The chapter already holds approved questions of this (type, marks) | Applicable |
| 3 | The subject's exam structure uses this (type, marks) | **Pending Review** |
| — | Nothing | **Pending Review** |

Tier 3 is knowingly *not* promoted to Applicable. Subject-wide exam structure says the format exists
somewhere in the subject; it says nothing about this chapter. Treating it as Applicable would let one
chapter's choices impose obligations on every other chapter in the subject — exactly the "assume
every combination" failure the brief forbids.

Only two things can produce `Not Applicable`:

1. an assessment expert's recorded exclusion, or
2. a blueprint that affirmatively allocates **no** cognitive quota to a level for that pair.

`scripts/build-blueprint-evidence.mjs` extracts the evidence from `?view=blueprints` (18 blueprints,
217 chapters, **160 of 223** bank chapters covered). The remaining **63 chapters have no blueprint**,
which is where most of the 12,543 pending-review combinations come from.

## 2b. Correction: one-mark case-based questions are not a real format

Raised by the dataset owner: *"there are no 1 mark case based questions, there are only MCQ and
assertion reasons."*

Verified against the bank — the claim is right, and the cause was a defect in this engine.

The bank contains **73 rows typed `C_S` at 1 mark**, of which 69 are Class 11 Physics. Inspected,
they are single-correct-choice items on multiple-choice stems:

```
NCERT-C11-PHY-CH01-XM14  1 mark  und
  "If P, Q, R are physical quantities... which of the following combinations can never be a
   meaningful quantity? (a) (P − Q)/R  (b) PQ − R ..."
```

That is an MCQ filed under the wrong `question_type`. One-mark work in the bank is **MCQ and
assertion–reason** (MCQ 6,540 rows, A_R 1,757 rows at 1 mark); case study begins properly at 2–3
marks and is a stimulus-led multi-mark format.

**What went wrong.** The `bank-pattern` evidence tier treats existing rows as proof that a format
applies. Applied to mislabelled rows, 73 bad records minted **48 obligations demanding 675
questions** — 3.3% of the whole deficit. The rule was right for legitimate precedent and wrong for
data errors, because it let the bank justify itself.

**The fix — policy, not code.** A new `question_type_structure` rule asserts that `C_S` may take
marks `[2,3,4,5,…]` and not 1. Structural validity is now checked **before** evidence, so it outranks
every evidence tier:

> Evidence answers *"does this combination occur?"* Structure answers *"may it occur?"*

The 387 affected cells (48 deficit + 243 pending + rest) are reported as **structurally invalid**
with the reason, never as gaps and never as Pending Review. The rule is a `proposed`/`approved`
policy record with a source and a date, editable in the UI without touching code — and `C_S` at 2–5
marks is untouched.

**What this deliberately does not do.** An earlier attempt of mine also introduced per-chapter format
minimums for one-mark MCQ and assertion–reason, which replaced the brief's 15 × 15 × 15 floor table
with my own numbers. That was overreach: the brief specifies 15 per difficulty tier for one-mark
types and the dataset owner did not ask for it to change. It was reverted. `format_minimum` exists
as an empty, available mechanism; the brief's floor table governs. One-mark MCQ still requires 45 per
chapter (15 × three difficulty tiers).

Effect on the bank:

| | before | after |
|---|---:|---:|
| Required | 27,531 | 26,856 |
| Approved deficit | 20,538 | **19,933** |
| Not Applicable | 6,264 | 6,555 |
| Pending review | 12,543 | 12,300 |

**Still a data problem, not a target problem.** The 73 rows should be corrected in the database —
retyped `MCQ` where that is what they are. The engine now refuses to build obligations on them, but
it cannot fix the labels.

## 3. Policy: one origin for every number

`src/lib/policy.ts`. Targets are data, not code:

- The brief's Part 1.1 floor table is transcribed as **15 `proposed` records**, each carrying value,
  scope, source, `effective_status` and `last_updated`. They are marked *proposed*, not *approved*,
  because the brief itself calls them initial defaults rather than CBSE rules.
- The three legacy dimension targets (15/10/6) are carried in as `proposed` records rather than
  deleted, so it is visible that nothing quietly overwrote them.
- `applyOverride` **cannot** replace an `approved` record without a reviewer identity. With one, the
  old record is retained as `superseded` and linked from the new record.
- Scope resolution is specificity-ordered: chapter > subject > class > type/marks/difficulty >
  global, with the source hierarchy breaking ties.

**No cognitive distribution is configured anywhere** — no approved subject distribution, no CBSE
percentage, no myTST config. The brief forbids fabricating CBSE percentages, so none were invented.

## 4. The engine, and the three separations it refuses to collapse

`src/lib/sufficiency.ts`.

**Required vs observed.** A `null` requirement is never rendered as zero and never produces a deficit.

**Approved vs pipeline.** `Remaining Deficit = max(0, required − approved)`. `Pipeline Deficit`
subtracts staged and is shown separately — never as the headline figure.

**Obligation vs unknown.** Only `applicable` combinations produce a deficit. `pending_review`,
`not_applicable` and `target_not_defined` produce none and are counted separately.

Two arithmetic rules were required to make the numbers honest, and both were found by tests failing:

1. **Deficits are summed per cell, not per pair.** A question only satisfies the cognitive level and
   difficulty it is actually classified at. A chapter holding 30 approved MCQs that are all UND/easy
   has *not* met a requirement for MCQs at APPL or at hard. A pair-level `required − approved` would
   have claimed sufficiency the bank does not have.

2. **Cell quotas always sum to the pair requirement.** With no approved distribution the floor is
   split evenly across the valid cognitive levels and raised to the per-level minimum of 3. That
   split is labelled **Target Not Defined** on every affected row (`distribution_defined: false`)
   and asks for configuration — but it adds up. Without this, `1 mark × easy` displayed a target of
   15 while its three cognitive cells asked for 27, and prompt quotas exceeded the chapter deficit.

### Live result

```
chapters                 223
required                 26,856
approved                 18,949
approved deficit         19,933
pipeline deficit         (reported separately per chapter)
chapters meeting floor   0
combined gaps            4,216
pending review           12,300
not applicable           6,555
target not defined         504
cells evaluated          24,606
```

Zero chapters meet their floor. That is a finding, not a bug: the 1-mark floor is 15 per question
type per chapter, and no chapter in the bank holds 15 approved questions in every applicable
type × marks × cognitive × difficulty cell.

Per-subject spread (deficit): Science 933 · Mathematics (10) 348 · Biology 11 3,063 · Physics 11
1,832 · Chemistry 11 1,648 · Hindi 11 1,440 · English 11 1,133 · Mathematics 11 1,543 · Marathi 11 0*
(*Marathi 11 has no blueprint-linked obligation — all 1,419 combinations are pending review.)

## 5. Generation prompts

`src/lib/prompts.ts`. One prompt per real deficit, containing curriculum, assessment, database and
quality sections.

- **Quota is the exact deficit.** Four needed means four requested. The string "six" appears nowhere.
- **Difficulty and cognitive wording are tier- and type-specific.** A 1-mark MCQ at hard and a 5-mark
  case study at hard do not receive the same instruction; hard explicitly forbids faking difficulty
  with vocabulary.
- **The canonical 29-column importer contract is reproduced verbatim and in order**, with the
  lowercase canonical cognitive codes (`und`/`appl`/`anl`) and an explicit warning against
  `APP`/`APPL` drift.
- **No word limit or marking scheme is invented.** `scripts/build-blueprint-evidence.mjs` harvests
  the authored `structural_rule_and_subpart_breakdown` and answer-side word limits from the
  blueprints themselves. Answer-side extraction is guarded: a naive word-count regex matched
  "600–750 word passage" (stimulus length) and would have instructed the model to write a 600-word
  answer to a 3-mark question. Limits above 400 words are rejected.

Result: **346 prompts for Class 11 Physics, quotas summing to exactly 1,832** — the chapter-level
deficit. Longest prompt 9,670 characters, written whole.

## 6. Workbooks

`src/export/subjectWorkbook.ts`, built with the ExcelJS dependency the app already used.

`Class_11_Physics_Database_Gap_Analysis.xlsx` — 9 sheets (the 8 required plus a Gap Index):
Subject Overview, Chapter-wise Inventory, Type & Marks Coverage, Cognitive Coverage, Difficulty
Coverage, Combined Coverage Matrix, Generation Prompts, Applicability & Targets, Gap Index.

Every sheet except the Overview has frozen headers and an autofilter; deficit columns are
conditionally coloured; prompts are wrapped with row heights sized to their length. The workbook
carries **every** record, not the visible page: 14 chapters, ~2,600 combined combinations, 346
prompts. Sheet 8 includes all 29 importer columns so the workbook is self-contained.

## 7. UI

- `#/gaps-database` — Class → Subject tree; Overview keeps a compact "Gaps in Database" section that
  shows class and subject counts and hands off (no combination detail on the Overview).
- `?class=&subject=` — chapter counts meeting/below floor, total deficit, type/cognitive/difficulty
  gaps, pending reviews, **Download Subject Workbook**.
- `&chapter=` — the missing combinations with Target/Approved/Staged/Deficit/Evidence/Priority, plus
  their full generation prompts and a copy button.
- `#/coverage-policy` — Part 8 editor: scoped overrides, reviewer-gated supersession, a live
  "what governs this combination" probe, and the superseded audit trail.

## 8. Acceptance

**Part 9, all ten scenarios plus structural-format tests: `tests/sufficiency.test.ts`.** Each is a synthetic chapter with stated
cells and blueprint evidence, asserted exactly: complete, zero-approved, staged-only, missing type,
missing cognitive, easy-only, individually-sufficient-but-combined-deficient, genuinely inapplicable,
pending decisions, multi-chapter subject.

**Invariants on the real bank** (same file): cell totals equal 31,318; chapter deficits sum to the
bank deficit; pair deficits sum to their chapter deficit; no non-applicable cell carries a deficit;
no deficit exceeds its target; every deficit produces exactly one prompt and the quotas equal the
deficit; chapters without a blueprint are never marked Not Applicable.

```
tsc --noEmit        clean
vitest run          240 passed / 9 files
browser E2E         34/34 checks
file:// build       8 routes, 0 console errors
```

The browser test asserts the screen's figures equal the computed report's figures (19,933 and 1,832),
that the downloaded workbook opens, contains all 8 required sheets, holds every chapter and every
combination, and that its prompt quotas sum to the subject deficit.

## 9. What is deliberately still open

1. **No cognitive distribution is approved.** Every split is the even-split-plus-minimum fallback,
   labelled Target Not Defined. The blueprints already carry per-pair cognitive quota that could
   become distributions; wiring it in changes the division of every floor, so it is left to the
   dataset owners. Blueprint quota is paper composition, not bank depth.
2. **63 chapters have no approved blueprint** (mostly `11-ENG-CONT-*`, `11-HIN-302-CONT-*`,
   `11-MAR-109-CONT-*`). They are pending review by design, not by oversight.
3. **`view=duplicates` returns 500 from the workflow.** Pre-existing backend defect, unrelated to
   this upgrade; the app reports it in its own failed-view banner and the E2E test names it
   explicitly rather than hiding it.
4. **Policy is browser-local** (`mytst.coverage.policy.v1`). Import/export is intentionally manual:
   a one-click import makes silently overwriting an approved policy easy, which Part 8 forbids.

## 2c. Question exclusion set and the six-format analysis (2026-11-14)

Seventy-three rows were stored as `C_S` at 1 mark. There is no one-mark case-based question, and the
rows are not one uniform error: counting the options named in each stored answer gives **62
multi-select, 7 single-correct, and 4 that are not one-mark objective items at all** (matching,
numerical, free response, an NCERT film activity).

**Decision: set all 73 aside.** Not retyped, not counted. They are listed in
`data/excluded-questions.json` with the reason for each, and `scripts/build-cell-aggregate.mjs`
skips them at ingest, so they contribute to no cell — not `total`, not `approved`, not `staged`.
Two invariants hold the line:

* `integrity.rows_read - integrity.cell_total === 73`
* every cell count sums to `rows_read - 73`

The alternative — retyping to `MSQ` — was rejected because `MSQ` is not a CBSE format. The six
formats are MCQ, Assertion–Reason, Very Short Answer, Short Answer, Long Answer and Case-Based, and
all six already exist in the vocabulary. Adding a seventh would have created a type that the
importer, the blueprint matcher and the coverage engine cannot resolve.

**Consequence: every figure moved.** Excluding 73 rows removes their approved counts from the
per-type totals, so the bank-wide approved figure drops by 70 (three of the excluded rows were not in
the approved class) while the demand side is unchanged:

| | before exclusion | after |
|---|---:|---:|
| approved | 18,949 | **18,879** |
| required | 26,856 | **26,544** |
| deficit | 19,933 | **19,656** |
| combined gaps | 4,216 | **4,168** |
| pending | 12,300 | **12,030** |
| not applicable | 6,555 | **6,486** |

`scripts/report-type-gaps.mjs` produces the per-format view (`type-gaps.md`), which is the answer to
"check gaps of all six question types": every format is reported with its own demand, supply,
deficit and the number of chapters where it is entirely absent — for example Assertion–Reason has
1,757 rows across 138 chapters against 6,879 required, leaving 2,738 unmet and zero approved in 91
of its 152 chapters.

**Guard tests.** Two assertions in `tests/sufficiency.test.ts` now fail if any of the six formats
drops out of the analysis, or if the exclusion arithmetic stops reconciling.

## 3. Minimum inventory floor — the governing model (2026-11-14)

The floor model changed. It is no longer a marks × difficulty table split across cognitive levels;
it is a **minimum inventory table counted once per question type × difficulty**.

### The table

| Type | Marks | CEILING(20/marks) | Per difficulty at 50% | Total |
|---|---:|---:|---:|---:|
| MCQ | 1 | 20 | 10 | 30 |
| Assertion–Reason | 1 | 20 | 10 | 30 |
| VSA | 2 | 10 | 5 | 15 |
| SA | 3 | 7 | 4 | 12 |
| LA | 5 | 4 | 2 | 6 |
| Case-Based | 4 | 5 | 3 | 9 |

All six rows were verified against the live bank before being entered — each is a real
`(question_type, marks)` pair, so none is an unsupported combination. The table lives in
`DEFAULT_POLICY.minimum_inventory` as {@link MinimumInventoryRow} records carrying scope, source,
status and last-updated, and the arithmetic lives in one exported function, `inventoryRequirement()`,
so the engine, the policy screen and the tests cannot drift apart. Nothing is hardcoded in a screen.

### What was wrong before

The old engine split the floor across the valid cognitive levels. A 15-question floor became
`8 UND + 7 APPL`, and — because generation is driven from the cells — that was 15 **per cognitive
band** in effect. The specification forbids exactly this. Cognitive level is now **distribution
evidence**: it reports whether an existing inventory is spread across reasoning types, and it never
raises a requirement. `GapCell.cognitive` is `null` by construction and
`GapCell.cognitive_distribution` carries what the approved questions actually are.

### Effect on the bank

| | before | after |
|---|---:|---:|
| required | 26,544 | **12,015** |
| deficit | 19,656 | **6,244** |
| combined gaps | 4,168 | **1,282** |
| cells evaluated | 24,219 | **8,073** |
| chapters meeting | 0 | **14** |

The requirement roughly halved because the cognitive multiplication is gone; the deficit fell by
68% because much of the old demand was the same questions counted three times.

### Applicability

Applicability is now the **outer gate**, evaluated before target resolution. A pair nobody has ruled
on stays *Pending Review* and cannot be converted into *Target Not Defined* merely because the
inventory table lacks a row for it. Current distribution: Applicable 2,217 · Pending Review 4,647 ·
Target Not Defined 1,071 · Not Applicable 138. **Not Applicable combinations are excluded from every
deficit calculation.**

A pair with no row in the table is *Target Not Defined* — never a guess, never a deficit. VSA at 4
marks is the common case: a real pair in the bank, but absent from the specification's table.

### Counting

`Deficit = MAX(0, required − approved)` at type × difficulty. Staged is carried separately and never
satisfies the requirement; rejected never counts. The counts are summed at the type × difficulty
grain, so every cognitive level inside a tier counts toward that tier's holding.

### Additional dimensions (tracked independently, never multipliers)

`scripts/export-chapter-inventory.mjs` produces, alongside the inventory workbook:
`applicability-status.csv` (8,073 rows), `marks-distribution.csv` (1,605), `subtopic-coverage.csv`
(9,944 subtopics, 8,452 with no approved question). Subtopic IDs are read from the database — none
are generated.
