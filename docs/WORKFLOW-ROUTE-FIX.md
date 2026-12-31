# Question view: what the workflow now does, and the two defects that remain

**Measured against the live workflow on 2026-11-08**, after the owner imported the route fix.

---

## 1. Capability, measured parameter by parameter

`node scripts/measure-question-reach.mjs` proves each option on its own — it never trusts a
parameter name, and it never infers one parameter's behaviour from another's.

| Parameter | Honoured? | Evidence |
|---|---|---|
| `board`, `subject`, `chapter` | **yes** | echoed in `filters`, total changes |
| `page`, `page_size` | **yes** | `page_size=5` → 5 rows; page 2 is a disjoint set; clamp at 500 |
| `sort`, `dir` | **yes** | `sort=marks&dir=desc` → `5.00` first, `asc` → `1.00` first |
| `subtopic` | **yes** | `subtopic=10-MAT-01-01` → 31 rows, total 31, all that subtopic |
| `status` | **yes** | `status=imported` → every row `IMPORTED` |
| `validation_status` | **yes** | every row matches the requested value |
| `qid` (on `?view=question`) | **yes** | returns exactly 1 record |
| `class` | **NO — HTTP 500** | see §2 |
| `search` | **NO — inert** | returns 0 rows for every term, including an id that `qid` resolves |
| `subtopic_id` | **NO — ignored** | the builder reads `ctrl.subtopic` only; see §3 |

Whole-bank reach with paging: **31,318 of 31,318 records** across **223 of 223 chapters**.
`Σ question_count.total` = 31,318, which independently agrees with `summary` and `subtopics.raw_rows`.

## 2. Defect A — the `class` predicate returns HTTP 500

```
?view=questions&chapter=10-MAT-01                          → 200, 5 rows, total 270
?view=questions&board=CBSE&class=10&chapter=10-MAT-01      → 500 {"message":"Workflow execution failed"}
?view=questions&class=10                                   → 500
```

The failing predicate is `AND class::text = …` in the shared filter builder. The column exists —
the SELECT list reads `board, class::text AS cls, …` — so this is not a missing column. Two
explanations remain, and **I cannot distinguish them from here because no PostgreSQL is reachable
from this environment**:

1. the real column name differs from `class` on some schema version, or
2. the expression fails to parse/plan for another reason.

**What I got wrong first:** I "fixed" this to `AND cls::text = …`. That is wrong — `cls` is only a
SELECT alias, not a column, and it fails identically. The corrected workflow now uses
`AND "class"::text = …` (quoted, so it can never be read as a keyword), which is the best
inference available from the visible SQL. **It is unverified and must be tested before relying on
it.**

**The app does not depend on it.** `probeQuestionCapabilities()` finds the 500, retries without
`class`, and records `classFilter: false`; `safeScopeParams()` then omits it. A chapter code
already encodes class and subject, so the result set is identical — `chapter=10-MAT-01` returns
270 records with or without `class` (verified).

## 3. Defect B — `subtopic` vs `subtopic_id`, and an inert `search`

The builder binds `pSubtopic = ctrl.subtopic` and then compares it to the `subtopic_id` column:

```js
const pSubtopic = String(ctrl.subtopic || '').trim();
pSubtopic ? ` AND subtopic_id = ${sqlLit(pSubtopic)}` : ''
```

So the parameter **name** is `subtopic`, but its **value** must be a subtopic ID. Sending
`subtopic_id=…` is silently dropped. `docs/PROPOSAL-hierarchy-endpoint.md` and any external caller
should note the asymmetry. The app now sends `subtopic=<id>` (`subtopicNameValue()`).

`search` is emitted as `question_text ILIKE … OR question_id ILIKE …`, yet **every** term returns
0 rows — including `10-MAT-01-MCQ-001`, which `qid` resolves to one record. The predicate is inert
rather than broken in an obvious way, so the app treats text search as unavailable and searches
the fetched page in the browser, labelled as such on screen.

## 4. What is still worth changing in the workflow

| Item | Change | Status |
|---|---|---|
| `class` predicate | `AND "class"::text = …` | corrected, **unverified** — needs a live test |
| filter echo | `filters` now echoes every bound predicate, with a consistency check so it cannot over-report | in `route-fix.n8n.json` |
| `search` | investigate why the ILIKE path matches nothing | **open** |
| `subtopic_id` | accept it as an alias of `subtopic` | **open** (cosmetic; the app already uses `subtopic`) |

`workflow-upgrades/mytst-coverage-backend.route-fix.n8n.json` carries the route renames, the
`"class"` predicate and the improved echo. Importing it is optional for the app: everything it
needs today is already live.

## 5. Frontend behaviour, by capability

| Capability | When the server honours it | When it does not |
|---|---|---|
| chapter scope | server-side, exact totals | — |
| paging | server-side, 500/page, `Next`/`Prev` with a real last-page test | disabled, with the limit stated |
| subtopic | server-side | client-side over the page, labelled |
| status | server-side | client-side, labelled |
| text search | server-side for id-like terms | client-side over the page, labelled |
| `qid` | `?view=question` direct lookup | resolved through the chapter, exact match; a miss in an incomplete chapter reads **undetermined** |

Nothing is assumed: the capability banner on the Explorer states what was measured this session,
and changes by itself if the workflow changes.

## 6. Verification

```bash
node scripts/verify-question-view.mjs     # 17 passed, 1 failed (the `subtopic_id` naming check)
node scripts/measure-question-reach.mjs   # 31,318 of 31,318 reachable, 12,618 defect rows
npx vitest run                            # 187 tests / 8 files
```

Defect trace, whole bank, exact ids in `question-defect-trace.csv`:

```
quality_score:missing  12,369 records
diagram:missing           249 records (diagram_required = true and has_diagram ≠ true)
```

`quality_score:missing` at 12,369 of 31,318 (39.5%) is a real finding, and it is independent of the
`data_quality` view's 25,236 metadata defects because the two count different fields.
