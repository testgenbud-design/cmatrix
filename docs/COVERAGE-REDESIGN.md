# Coverage redesign — how it works and where every number comes from

This document describes the inspection surface added on top of the existing Coverage
Matrix. It replaces nothing: the blueprint engine, the approvals surface and the export
plumbing are untouched.

## 1. The three measures, kept apart

| Measure | Question it answers | Engine | May be unknown? |
| --- | --- | --- | --- |
| **Classification coverage** | How many questions exist per difficulty / type / cognitive level / type×cognitive cell / subtopic, against a configurable target? | `src/lib/dimensions.ts` | Yes — targets may be unconfigured |
| **Blueprint fulfilment** | Is every authored blueprint slot served by the bank? | `src/lib/coverage.ts` (unchanged) | Yes — unresolved ids are reported separately |
| **Data quality** | Which questions have missing or invalid metadata? | `src/lib/dimensions.ts` (unclassified rows) | It is a defect, not a target |

They are shown on separate panels and are never averaged into one percentage.

## 2. Counting rules

* Every question counts **regardless of approval status**. `status` is metadata; it is a
  filter only when the user selects one.
* A multipart question counts **once**. The `subtopics` aggregate sums to 31 318, exactly
  the `summary` total, so subparts are not double counted.
* A question with several metadata values is counted once per dimension, never once per
  cell.
* Zero-question chapters come from the chapter master (`summary` + subtopic mapping) and
  are listed in every screen, filter-aware.
* `eligible` is displayed beside the total and is never a default filter. Two eligibility
  filters exist, both opt-in.

## 3. Targets (`src/lib/targets.ts`)

One document, one place, no hardcoded numbers anywhere else.

```ts
DEFAULT_TARGETS = {
  difficulty:    { target: 15 },   // per level, per chapter — the programme target
  question_type: { target: 10 },   // provisional
  cognitive:     { target: 6 },    // provisional
  pair:          { target: null }, // unconfigured on purpose
  subtopic:      { target: null }, // unconfigured on purpose
  chapter:       { minimum_total: null },
}
```

Four evaluation states: `met`, `not_met`, `unconfigured`, `not_applicable`.
`unconfigured` is never rendered as 0, never counted as a gap, and is always reported
next to any percentage (`dimension_unconfigured` in every summary and workbook).

Change them at `#/targets`; the screen previews the consequence with **draft targets**
before saving. Saved values are stamped into every export.

## 4. Screens

| Route | Purpose |
| --- | --- |
| `#/overview` | Coverage-first landing: totals, difficulty table, worst chapters, gap kinds, then blueprint fulfilment as a separate panel |
| `#/chapters` | 223 chapters with Easy / Medium / Hard, targets met, largest gap; filters, sort, pagination |
| `#/chapter?chapter=CODE` | Six tabs: overview, difficulty, question type, cognitive, type×cognitive, subtopics |
| `#/bank` | Classification inventory with 9 filters, drawer, dependency table |
| `#/gapreport` | Every gap by dimension and classification, exportable |
| `#/reports` | Nine CSV / Excel reports |
| `#/targets` | Target configuration with draft preview |

Every count is a link into `#/bank` carrying the filters that produced it, so
`Hard = 4` opens those four cells.

## 5. The type × cognitive matrix — what the data allows

The `subtopics` view reports `question_type` and `cognitive` **independently**, so a cell
count cannot be derived from it. The `cognitive` view lists per chapter × type ×
cognitive, which proves **presence**, not count. The matrix therefore distinguishes:

| Mark | Meaning |
| --- | --- |
| a number | the aggregate cell exists, with its real count and its target state |
| `•` | the combination is *proven present* by the pairwise view, but its count is not returned by the API |
| `?` | not observed, and not provable — the pairwise view is sampled |
| `0` | proven absent (only when the pairwise view is complete) |
| `—` | the combination is not in this chapter's vocabulary at all |

Absence is only asserted when `pairPresenceComplete` is true. Today the `cognitive` view
is truncated (400 of 20 000 rows in the shipped snapshot), so `0` cells read `?` and the
UI says so, rather than claiming a gap it cannot see.

## 6. Exports

`src/export/coverageReports.ts` builds nine reports from the same objects the screens
render: chapter coverage, difficulty, question type, cognitive, type × cognitive,
subtopic, inventory, data quality. Every row carries Subject Code, Chapter Code, Chapter
Name, Coverage Dimension, Classification, Current Count, Target Count, Gap and Coverage
Status, plus a README sheet recording the targets in force and the counting rules.

## 7. Verified totals (from the captured snapshot)

* 223 chapters · 31 318 questions (all statuses) · 18 949 eligible
* difficulty 15/level: 8 639 easy · 14 838 medium · 7 821 hard
* 6 question types, 3 cognitive codes, 16 subjects
* 32 chapters meet every configured target · 191 below at least one · 762 classification gaps
* `10-MAT-01`: 270 questions, 90/90/90, 6 types, `anl 135 · appl 45 · und 90`, 4 subtopics

## 8. Explicit dependencies

1. **No question-level endpoint** → §2B/§2C of the brief cannot be served. Documented with
   the exact contract in `docs/BACKEND-CHANGES.md` §9.2.
2. **No status breakdown** in `summary` → the approved/rejected/staged split is not
   available; all-status totals and eligibility are shown instead (§9.4).
3. **Sampled pairwise view** → type×cognitive counts are presence-only (§9.2 note, §5).
4. **No per-question quality fields** → data-quality reporting is limited to unclassified
   classification values (§9.2).

## 9. Ineligibility: why a stored question does not count

Eligibility is defined once, in the workflow, and the app quotes it rather than
paraphrasing it:

```
USABLE_STATUSES = ['valid', 'approved', 'imported']
HAS_ANSWER      = (answer IS NOT NULL AND trim(answer) <> '')
USABLE          = statusIn AND HAS_ANSWER
```

`summary` returns `total`, `valid` and `usable` per chapter, which is exactly the
split needed, so the decomposition is arithmetic on reported numbers:

| Component | Expression |
| --- | --- |
| status-blocked | `total − valid` |
| missing answer | `valid − usable` |
| ineligible | `total − usable` (equals the sum of the two) |

Current dataset: **12 369 ineligible = 12 369 status-blocked + 0 missing-answer**,
reconciling for every one of the 223 chapters.

Deliberate restraint: `needs_review` (12 618) is **not** used as a cause. It exceeds the
ineligible set by exactly the 249 eligible questions flagged `diagrams_missing`, and the
two diagram/option flags are counted over already-usable rows, so neither can be an
exclusion reason. Both the coincidence and the reason it is not a cause are shown on
screen.

Surfaces: `src/lib/eligibility.ts` (engine), `src/components/Eligibility.tsx` (panel, on
the Overview, on every chapter, and on its own page), `#/eligibility` (all chapters,
sortable, exportable, each row drilling into its ineligible cells). 10 tests in
`tests/eligibility.test.ts`.
