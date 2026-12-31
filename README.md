# MyTST Coverage Matrix — rebuilt frontend

## GitHub + Vercel

See [`DEPLOY.md`](./DEPLOY.md) for the complete source package, exact extraction and upload
steps, Vercel settings, API routes, and validation limits. The deployable app uses the included
`api/` functions; the standalone HTML is only an offline convenience copy.

A replacement for `/home/user/coverage-matrix.html`: a question-bank coverage
auditor that turns missing coverage into a downloadable dataset-production
worklist. React 18 + TypeScript + Vite, no UI framework, no chart library, no
backend change required.

```
npm install
npm run dev                    # vite dev server, :5173
npm run build                  # static bundle in dist/
node scripts/serve.mjs 5173    # production build + /api/coverage proxy → LIVE data
npm test                       # 74 tests
node scripts/mock-approval-service.mjs 5180   # NON-PRODUCTION mock for the approval flow
```

**No npm install? No problem.** `node scripts/serve.mjs` needs only `dist/`
(the build output is committed-ready) — `npm run build` is the only build step.

The webhook sends no `Access-Control-Allow-Origin` header, so a browser cannot
call it cross-origin. Verified 2026-11-01 — see `docs/BACKEND-CHANGES.md` §1 for
the one-minute n8n fix (`N8N_CORS_ENABLED=true`) if you would rather host the app
anywhere. `scripts/serve.mjs` proxies it from the same origin, which
is the deployment this build is verified against (live run: 18 949 eligible
questions, 292 gap records, 0 console errors). Opening `dist/` on a bare static
host still works: it loads the captured snapshot and labels it **SNAPSHOT DATA**
on every screen with a "Retry live" button.

## Screens

| Route | What it answers |
|---|---|
| `#/overview` | How healthy is the bank right now? Eligible vs raw inventory, chapters, blueprint fulfilment, gap composition, integrity flags. |
| `#/bank` | What inventory exists? Chapter / subtopic-cell / slot granularity, filters, sorting, pagination, CSV export. |
| `#/blueprints` | What does each blueprint require, and where is it unmet? Unit → chapter → subtopic → requirement tree, internal-choice groups, per-row bank counts, diagnostics. |
| `#/gaps` | What exactly must be created? One row per actionable requirement, six filters, detail drawer, and CSV / XLSX / JSON downloads. |
| `#/approvals` | Governed approval of one **immutable** blueprint revision: filters, pre-approval review of the frozen snapshot, confirmation with hash + planning key, and a read-only fallback when no approval service answers. See `docs/REVISION-APPROVALS.md`. |
| `#/settings` | Which views feed which panel, the eligibility contract, and every documentation-vs-live discrepancy. |

Scope (`?subject=11-BIO`) and every filter live in the URL, so a gap list can be
sent to a colleague as a link.

## The export is the product

* **Excel** — five sheets: *Gap Summary*, *Gap Worklist* (44 columns, frozen
  header, autofilter, typed cells), *Production Instructions* (what to author,
  marks, cognitive level, practical skill, structural rule, internal-choice
  relationship, source row), *By Subject & Blueprint*, *README* (provenance).
* **CSV** — the same three blocks in one file, plus a commented header.
* **JSON** — the full gap records, nested information intact.
* Filtered or complete, generated in a worker so the UI never blocks, with the
  exported row count stated next to the on-screen count.

## Documents

* `docs/API-CONTRACT.md` — the verified contract (GET-only, no CORS header,
  24 views, payload shapes, what is missing).
* `docs/DISCREPANCIES.md` — 16 places where the documentation and the live
  workflow disagree, with evidence and the decision taken for each.
* `docs/ARCHITECTURE.md` — layers, coverage semantics, deployment options.
* `docs/VALIDATION.md` — tests, results, and the limitations that are not hidden.
* `docs/BACKEND-CHANGES.md` — the six backend changes worth making, with the
  exact node/response contract, and none of them required for this frontend to work.
* `screenshots/` — 23 captures from the live-mode build: desktop, tablet, mobile
  at 360/390/430, dark theme, drawers, export confirmation, and the offline
  fallback state. `screenshots/report.json` is the machine-readable run report.

## Design

No cards-with-icons grid, no gradient text, no eyebrow labels, no eyebrow
metrics, no pie charts. One warm-neutral surface ramp, one graphite ink, one
teal accent reserved for actions and confirmed states, and a four-step severity
ramp that is the only saturated colour in the interface. Instrument Sans for
UI, Geist Mono for identifiers, Noto Sans Devanagari because blueprint section
names carry Hindi and Marathi text. Tabular figures everywhere numbers are
compared. Light-first with a re-toned dark mode.
