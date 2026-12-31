# Architecture

```
                 ┌──────────────────────────────────────────────────────┐
 n8n webhook ──► │ 1. API layer      src/lib/api.ts                     │
 (GET ?view=)    │    timeout · retry · envelope unwrap · error taxonomy │
                 │    · in-memory cache (5 min) · endpoint override      │
                 └───────────────┬──────────────────────────────────────┘
                                 │ ApiEnvelope
                 ┌───────────────▼──────────────────────────────────────┐
                 │ 2. Normalisation  src/lib/normalize.ts                │
                 │    JSON-string fields · numeric strings · nulls       │
                 │    · class number→string · blueprint parser           │
                 └───────────────┬──────────────────────────────────────┘
                                 │ ParsedBlueprint[], typed bank rows
                 ┌───────────────▼──────────────────────────────────────┐
                 │ 3. Bank index     src/lib/coverage.ts (buildBankIndex)│
                 │    subtopic_id → eligible / byType / byTypeMarks      │
                 │    chapter → totals · id conflicts                     │
                 └───────────────┬──────────────────────────────────────┘
                                 │
                 ┌───────────────▼──────────────────────────────────────┐
                 │ 4. Coverage engine  analyseBlueprint / computeCoverage│
                 │    RequirementAnalysis[] → CoverageGap[] + summary     │
                 │    (+ inventory gaps, kept separate)                   │
                 └──────┬───────────────────────────────┬────────────────┘
                        │ same objects                  │ same objects
              ┌─────────▼─────────┐          ┌──────────▼─────────────┐
              │ 5. UI screens     │          │ 6. Export layer        │
              │ Overview, Bank,   │          │ worker.ts → buildCsv / │
              │ Blueprints, Gaps  │          │ buildXlsx (ExcelJS) /  │
              │                   │          │ JSON                   │
              └───────────────────┘          └────────────────────────┘
```

## Layer responsibilities

**1. `src/lib/api.ts`** — the only place that knows a URL exists. Owns the
GET-only contract, 60 s timeout with `AbortController`, one retry for
timeout/network/5xx, `credentials: 'omit'`, and the error taxonomy
(`network | timeout | http | invalid-json | api | unknown`). It treats an
n8n “unknown view” 200 as an error. `probeEndpoint()` powers the self-test in
Settings and the offline state.

**2. `src/lib/normalize.ts`** — defensive readers only, no business rules.
Unwraps array-wrapped / object-wrapped / error envelopes, parses JSON-string
fields, coerces `"4.00"` → 4, `"Yes (Mandatory)"` → true, `class: 11` → `"11"`,
and parses blueprints into `ParsedBlueprint` (rows, merged internal-choice
groups, effective marks, import metadata) while preserving every unknown
source field verbatim.

**3. Bank index (`buildBankIndex`)** — one pass over `subtopics`, producing
`subtopic_id → { eligible, raw, byType, byTypeMarks }` plus chapter totals and
the API's reported id conflicts. This is the matcher's whole world: matching is
an O(1) map lookup per requirement.

**4. Coverage engine** — `analyseBlueprint()` turns one blueprint into
`RequirementAnalysis[]` (one per source row), `ChoiceGroupAnalysis[]`, totals,
fulfilment and diagnostics; `computeCoverage()` aggregates all blueprints into
one `CoverageResult` containing `gaps`, `inventoryGaps` and a `summary`.
`gapsFromReport()` is the single function that decides what becomes a work
item. `filterGaps`/`summariseGaps` operate on the same records.

**5–6. UI and exports consume identical objects.** The Gaps screen renders
`filterGaps(coverage.gaps, filters)`; the export buttons post that exact array
to the worker. There is no second calculation path — that is what makes “the
number on screen equals the number in the file” a property of the design rather
than a promise.

## Coverage semantics (the part that matters)

| Question | Where the answer comes from | Never conflated with |
|---|---|---|
| Is a blueprint requirement met? | eligible count on the exact `subtopic_id`, at the required type and marks | inventory minimums · data quality |
| Is the cell deep enough? | `grid.depth_target` / `inventory.deficit` (the backend's policy) | blueprint fulfilment |
| Is the id even resolvable? | `mapping_status` from the bank index | “missing questions” |
| Are existing questions usable? | `eligible` vs `raw_rows` on the same id | “nothing exists” |

Matching granularity, in order: `exact subtopic + type + marks` →
`exact subtopic + type` → `exact subtopic (any type)` → `unresolved`.
A chapter-level count is shown **only** as a labelled reference for unresolved
ids and never decides a status.

## Deployment options

1. **Same origin (recommended).** Serve `dist/` from a host that proxies
   `/webhook/*` to n8n (or place it behind the same domain as the workflow).
   No CORS problem, no snapshot needed.
2. **Static host + dev/preview proxy.** `vite.config.ts` ships an optional
   `/api/coverage` proxy; point `VITE_COVERAGE_ENDPOINT` at it.
3. **Any static host, live endpoint unreachable.** The app loads
   `public/snapshot/*.json` (a captured response set) and labels it
   **SNAPSHOT DATA** on every screen, with the capture timestamp and a “Retry
   live” button. Regenerate with `npm run snapshot`. It is never used silently.

## State and failure model

`DataProvider` fetches the 12 views independently and keeps a per-view status
(`idle | loading | ready | error`). One failing view degrades one panel; the
header lists which views failed. Blueprint failure blocks only the blueprint and
gap screens, with their own error state. No view ever falls back to invented
data.

## Responsive strategy

Navigation collapses to an overlay drawer below 960 px. Dense tables keep a
minimum column width and scroll **inside their panel** rather than stretching
the page (verified: zero horizontal overflow at 360/390/430/834 px). The
blueprint tree drops columns progressively and keeps name + rows + marks + status
on a phone. Drawers become bottom sheets below 640 px.

## Build

```
npm install
npm run dev        # vite, 0.0.0.0:5173
npm run build      # dist/ (≈19 MB with the snapshot; ≈1.4 MB without)
npm test           # 39 unit tests
npm run snapshot   # re-capture the fallback data
node scripts/shoot.mjs http://127.0.0.1:5173   # screenshots + smoke test
```
