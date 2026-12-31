# Backend: what blocks the frontend, and the exact fix

Written after reading `mytst-coverage-backend.n8n.json` (the workflow you sent) and
testing the live webhook on **2026-11-01**.

**One-line summary:** the workflow is fine. The data is there. What breaks the
frontend is that the browser is not allowed to read the response, plus one
missing column that makes the "eligible" column read 0.

---

## 1. CORS — the actual blocker (priority 1, ~1 minute)

### What is happening

The workflow's `Respond to Webhook` node **does** declare the header:

```
name:  Access-Control-Allow-Origin
value: *
```

But the header never reaches the browser. Proof from the live endpoint:

```
$ curl -sD - -o /dev/null -H "Origin: https://example.com" \
    "https://n8n.mytst.cloud/webhook/mytst-coverage?view=summary"
HTTP/1.1 200 OK
Access-Control-Allow-Methods: OPTIONS, GET                       <- n8n's own
Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS     <- your node
Access-Control-Allow-Headers: Content-Type, Authorization, x-upload-key
                                            <-- no Access-Control-Allow-Origin
```

And in Chromium, from two different origins:

| Origin | Result |
| --- | --- |
| `http://localhost:8788` (app served statically, no proxy) | `blocked by CORS policy: No 'Access-Control-Allow-Origin' header` |
| `file:///…/mytst-coverage-matrix.html` | same block |

The user-visible effect is the red banner in the app: *"CORS blocked — the
workflow answered, the browser threw the answer away."* Before it says that, the
app falls back to its last capture, which is why numbers still appear.

### Fix A — let n8n send the header (keeps the frontend calling the webhook directly)

n8n's own HTTP layer adds `Access-Control-*` headers for its API, and it strips
the response headers of webhook nodes. Turn CORS on at the process level:

```yaml
# docker-compose.yml / .env, then restart the n8n container
environment:
  - N8N_CORS_ENABLED=true
  # optional, tighten once it works:
  # - N8N_CORS_ALLOW_ORIGIN=https://coverage.mytst.cloud
```

Then re-test — the header must appear on the real `GET`, not only on `OPTIONS`:

```bash
curl -sD - -o /dev/null -H "Origin: https://anywhere.example" \
  "https://n8n.mytst.cloud/webhook/mytst-coverage?view=summary" | grep -i access-control
```

Notes:
- `N8N_CORS_ENABLED` is the documented switch; on some n8n versions the header is
  still only attached to `/rest/*` traffic. If the curl above stays bare, use
  Fix B or the nginx option.
- `N8N_CORS_ALLOW_ORIGIN=*` is fine here **only because the webhook is
  unauthenticated and read-only** (GET, no credentials). Do not combine `*` with
  `Access-Control-Allow-Credentials: true`.

### Fix B — serve the frontend and the webhook from one origin (recommended)

No n8n change at all. The repo ships the server:

```bash
cd mytst-coverage
npm ci && npm run build
node scripts/serve.mjs 5173          # or: npm run serve
# open http://localhost:5173
```

`scripts/serve.mjs` serves `dist/` and proxies `/api/coverage` → the webhook on
the same origin, so the browser never makes a cross-origin request. Put this
behind your existing reverse proxy (nginx/Traefik) at e.g.
`https://coverage.mytst.cloud` and the CORS question disappears for every user.

### Fix C — nginx, if the domain is already fronted by the nginx in your headers

Your responses show `Server: nginx/1.24.0 (Ubuntu)`, so this also works and needs
no n8n restart:

```nginx
location /webhook/ {
    proxy_pass http://127.0.0.1:5678;
    add_header 'Access-Control-Allow-Origin'  'https://coverage.mytst.cloud' always;
    add_header 'Access-Control-Allow-Methods' 'GET, OPTIONS' always;
    add_header 'Access-Control-Allow-Headers' 'Content-Type, Accept' always;
    if ($request_method = OPTIONS) { return 204; }
}
```

`always` matters: without it nginx drops the header on non-2xx responses.

---

## 2. Workflow needs to be **Active**

`?view=summary` returns data right now, so it is active. If it is ever
deactivated, the webhook returns **404** and the frontend shows *"The workflow
did not answer at all."* — that message is deliberate, so 404 is not mistaken for
a CORS problem.

---

## 3. `usable` / `valid` = 0 for class 10 Science (priority 2) — this one is real

`view=summary` says, for every one of the 10 chapters of `086`:

```json
{"subject_code":"086","chapter_code":"10-SCI-01","total":270,"with_answer":270,
 "unused":270,"valid":0,"usable":0}
```

Scope totals: **31 318 questions, 0 usable for class-10 Science** — yet the same
scope shows 3 555 rows in `bankstats`. So the rows exist and the *status* test
rejects every one of them.

The definition is in `Build Queries`:

```js
const USABLE_STATUSES = ['valid', 'approved', 'imported'];
const HAS_ANSWER = `(answer IS NOT NULL AND trim(answer) <> '')`;
const USABLE = `(${statusIn} AND ${HAS_ANSWER})`;   // <-- both conditions
```

Diagnose it with one statement:

```sql
SELECT lower(trim(status)) AS status, count(*) AS n,
       count(*) FILTER (WHERE answer IS NOT NULL AND trim(answer) <> '') AS with_answer
FROM question_versions
WHERE subject_code = '086'
GROUP BY 1 ORDER BY n DESC;
```

Two likely outcomes:
- `status` is `NULL`/`''`/something else for the 086 rows → the data needs a
  status backfill, not a code change;
- `status` is `imported` but `answer` is empty for all of them → the import wrote
  answers into a sibling table/column.

**Do not "fix" this by widening `USABLE_STATUSES`** until you know which one it
is: the definition is the integrity of the whole dashboard. The frontend already
reports raw inventory and eligible inventory separately, so nothing is hidden.

Same shape of problem for `freshness.bank_last_updated`: it comes from
`max(updated_at)` in the `bankstats` query, and it is `null` because the probe
did not find an `updated_at` column on `question_versions`. Adding that column
(or an `updated_at` alias) fixes the "data freshness" line on the Overview.

---

## 4. Blueprints: `blueprint_coverage[].validation` = `no_slots` for all 18 (priority 3)

The payload contains 502 requirements in `matrix.source_rows` (verified: 33 rows
for `BP-11-BIO-2026-27`, 42 for `BP-CBSE-10-MAT-2026-SQP`, …), but
`normalizeBlueprint` reports `totals: {marks: 0, slots: 0}` and
`validation.errors = [{code:'no_slots'}]`, so `coverage` is `null` and
`status = "no_target_configured"` for every blueprint.

Cause: the matcher recognises `matrix.sections[].slots[]`, `matrix.slots[]` and a
flat `matrix[]`. Your format is **`mytst-blueprint-v2` with `matrix.source_rows[]`**:

```json
{"format":"mytst-blueprint-v2",
 "source_rows":[{"unit_id":"Unit I: Diversity","source_row":2,"subtopic_id":"11-BIO-02-01",
                 "chapter_code":"11-BIO-02","target_marks":1,"target_quota":12,
                 "question_type":"MCQ","cognitive_typology":"UND","section_mapping":"Section A", …}],
 "effective_target_marks":70, "internal_choice_groups":[…]}
```

Minimal patch in `blueprint_lib.js` (`normalizeBlueprint`, where `raw.slots` is
built): treat a source row as a slot.

```js
if (Array.isArray(src.source_rows) && src.source_rows.length) {
  src.source_rows.forEach(function (r) {
    raw.slots.push({
      __section: r.section_mapping || 'Section',
      __source_row: r.source_row,
      marks: r.target_marks,
      question_type: r.question_type,
      subtopic_id: r.subtopic_id,
      chapter_code: r.chapter_code,
      chapter: r.chapter_name,
      unit: r.unit_id || r.unit_name,
      subtopic: r.subtopic_name,
      quota: r.target_quota,             // inventory floor, NOT a slot count
      choice_alternative: r.choice_alternative,
      internal_choice_id: r.internal_choice_id,
      cognitive: r.cognitive_typology,
      structural: r.structural_rule_and_subpart_breakdown
    });
  });
}
```

Two rules to keep while patching (both are load-bearing, §7 of the brief):
- `target_quota` **12** is a *minimum-inventory* figure, not 12 exam slots. One
  source row = one requirement, `target_qty` = quota for inventories and 1 for
  fulfilment. Keep the three concepts separate.
- `choice_alternative` / `internal_choice_id` mark OR-of relations: a group of
  alternatives contributes **one** compulsory slot, never several.

After the patch, `?view=lms` will return
`blueprint_coverage[].coverage.compare` and `per_slot` per blueprint, and the
blueprint screen will stop saying "no requirements recognised".

Meanwhile the **frontend already works this out itself** — it reads
`matrix.source_rows` directly (see `src/lib/normalize.ts` / `src/lib/coverage.ts`),
which is why Blueprint Explorer shows 502 requirements and 81.7 % fulfilment
against the same payload. The backend fix mainly buys a second opinion and lets
other consumers rely on `view=lms`.

---

## 5. `?view=lms` is now the best single call (priority 4)

From your workflow: `view=lms` returns `blueprints` + `slotbank` + `bankstats` +
`summary` + `classes` + `readiness` + `capacity` + `actions` in **one** response
(3.9 MB, 5.1 s cold). The frontend currently issues 12 separate calls
(`blueprint`, `summary`, `classes`, `bankstats`, `subtopics`, `inventory`,
`readiness`, `capacity`, `actions`, `grid`, `cognitive`, `slotbank`).

Switching to one `lms` call cuts cold load from ~15 s to ~6 s. It is not done in
this delivery because a single 3.9 MB call is worse on slow mobile connections
and one slow view would block all panels. If you want it, it is a small change in
`src/data/DataProvider.tsx` (`load()`): call `view=lms` once, then split the
envelope per key. Say the word and I will wire it behind a flag.

**Cheap win that is done:** `scripts/serve.mjs` now caches each view for
`CACHE_TTL` seconds (default 600) in memory, or in **Redis** when `REDIS_URL` is
set, and collapses concurrent identical requests. Measured: `lms` 5.11 s cold →
**0.006 s** warm; `summary` 1.39 s → 0.001 s.

---

## 6. Smaller contract notes (priority 5)

| Observation | Impact | Suggested change |
| --- | --- | --- |
| `?subject=` is honoured by the workflow (`FILTERS` maps `subject` → `subject_code`), but the old docs said it was ignored | none — clients filter server-side now | none |
| `?chapter=` and `?blueprint=` are declared in `FILTERS` but `blueprint` is not used in `whereParts` | filtering by blueprint is client-side | add `blueprint_id` filtering to `view=slotbank` |
| `inventory` truncates at 8 000 rows (`grouped.inventory.length >= 8000`) | rollups can silently cover a subset | return a real `total` and paginate, or accept `&limit` |
| `view=all` times out (the workflow builds every view before responding) | unusable | drop the view or stream |
| `view=meta`, `view=health`, `view=refresh` → HTTP 500 on this deployment | dead endpoints in docs | fix or remove from the readme sticky note |
| `counts` is snapshotted before the blueprint/coverage work, so `counts.blueprints` etc. are correct but `counts` never includes `blueprint_coverage` | none | — |

---

## Does any of this need a migration?

**No schema migration is required** for items 1, 2, 4, 5 and 6. Item 3 is a data
backfill (`status`/`answer` on class-10 Science rows), not a DDL change, and
`updated_at` on `question_versions` is an optional convenience column.

The one thing the frontend cannot do without a backend change is **per-question
records**: `view=inventory` returns chapter-level counts with `sample_ids`, so the
Question Bank screen remains an *inventory* explorer by design. If individual
question rows are wanted later, that is a new view (`?view=questions&limit=…`),
not a frontend change.

---

## Deployment recipe (what to run, in order)

### 1. If you can change the n8n container (best result)

```bash
# on the n8n host
echo 'N8N_CORS_ENABLED=true' >> .env
docker compose up -d n8n
curl -sD - -o /dev/null -H "Origin: https://x.example" \
  "https://n8n.mytst.cloud/webhook/mytst-coverage?view=summary" | grep -i access-control-allow-origin
# expect: Access-Control-Allow-Origin: *
```

Then the frontend can be hosted anywhere — any static host, or even opened from
a server-backed URL — and it calls the webhook directly.

### 2. If you cannot touch n8n (works today, no backend change)

```bash
cd mytst-coverage
npm ci
npm run build

# simplest:
node scripts/serve.mjs 5173

# production-shaped (shared cache across instances):
REDIS_URL=redis://127.0.0.1:6379 CACHE_TTL=600 node scripts/serve.mjs 5173
```

`serve.mjs` gives you:
- `GET /` → the built app,
- `GET /api/coverage?view=…` → same-origin proxy to the webhook,
- `GET /healthz` → `{ok, upstream, cache}`,
- per-view cache (Redis when `REDIS_URL` is set, memory otherwise) plus
  concurrent-request collapsing — measured `lms` 5.11 s cold → 0.006 s warm,
- a refreshed offline capture at `dist/snapshot/capture.json` shortly after boot
  and once per cache cycle (`SNAPSHOT_REFRESH=off` to disable).

Point nginx at it:

```nginx
location / {
    proxy_pass http://127.0.0.1:5173;
    proxy_read_timeout 200s;      # cold inventory/subtopics views take ~20 s
}
```

### 3. Re-cutting the offline single file

```bash
npm run build:embedded-snapshot   # picks up public/snapshot/capture.json if present
npm run build:single              # → ../mytst-coverage-matrix.html
```

### What the frontend now reports when it cannot reach you

| Situation | Banner |
| --- | --- |
| Host answers, no `Access-Control-Allow-Origin` | red: **CORS blocked**, with both fixes and a copy button |
| Nothing answers (inactive workflow, DNS, firewall) | red: **the workflow did not answer at all** |
| Opened from `file://` | amber: **a saved file cannot query the live workflow** + the serve command |
| Workflow returns 404 (inactive) | red "did not answer", never mistaken for CORS |

A CORS wall is detected once (`mode:'no-cors'` probe: a server that answers still
resolves, a dead host throws), remembered, and later views fail immediately
instead of retrying — a broken backend now settles in **2.9 s with 3 requests**
instead of 16.6 s with 30.

---

## 9. Coverage redesign — the one change that unblocks question-level inspection

The redesign deliberately does **not** invent question rows. Everything it shows is
derived from what the workflow already returns; one requirement cannot be satisfied
without a backend addition, and it is stated here rather than faked in the UI.

### 9.1 What is already sufficient

| Need | Source view | Notes |
| --- | --- | --- |
| Chapter universe, incl. zero-question chapters | `summary` | 223 chapters, 31 318 questions, all statuses |
| Classification counts per chapter | `subtopics` | chapter × subtopic × type × marks × difficulty, `raw_rows` / `eligible` / `excluded_rows` |
| Subtopic distribution | `subtopics` | `subtopic_id`, `topic`, `subtopic` |
| Type × cognitive **presence** | `cognitive` | per chapter × type × cognitive rows |
| Bank statistics (needs review, missing answer, diagrams) | `bankstats` | per subject only |

### 9.2 The gap: no question-level endpoint

The brief's §2B/§2C (full per-question field inventory and an individual question
inspector) cannot be served from aggregates. Required contract:

```
GET /webhook/mytst-coverage?view=questions
  &subject_code=&chapter_code=&subtopic_id=&question_type=&difficulty=&cognitive=
  &status=&validation_status=&page=1&page_size=100
```

```json
{
  "view": "questions",
  "counts": { "questions": 318 },
  "data": {
    "questions": [{
      "question_id": "…", "full_question_id": "…", "subpart_id": null,
      "version_id": "…", "question_version_id": "…",
      "subject_code": "10-MAT", "chapter_code": "10-MAT-01", "subtopic_id": "10-MAT-01-01",
      "question_text": "…", "answer": "…", "solution": "…",
      "options": [{"label": "A", "text": "…", "is_correct": true}],
      "answer_key": "…", "marks": 3, "internal_choice": "OR", "structure_type": "…",
      "structure_data": {}, "content_features": {},
      "difficulty": "medium", "question_type": "SA", "cognitive": "und",
      "topic": "…", "subtopic": "…", "typology": "…",
      "quality_score": 82, "validation_status": "passed", "status": "approved",
      "needs_review": false, "errors": [], "warnings": [],
      "ncert_keywords": [], "learning_outcome": "…", "practical_skill": null,
      "numerical_classification": "non_numerical", "diagram_required": false,
      "source": "…", "source_paper": "…", "board": "CBSE", "class": "10",
      "year": 2024, "times_used": 3, "has_diagram": false, "assets": []
    }]
  },
  "generated_at": "…"
}
```

Why it has to come from the backend and not from the client:

* `subtopics` is an aggregate — expanding it into per-question rows would be fabrication.
* Paging cannot be done client-side without loading the whole bank (31 318 rows), which
  the brief forbids and the browser cannot hold comfortably.
* `quality_score`, `validation_status`, `needs_review`, `times_used`, `structure_*`,
  `content_features` are in `question_versions` (the workflow's own probes list those
  columns) but are never selected into any response.

Until this endpoint exists the UI shows: the classification inventory (exact), the
chapter/subtopic trail (exact), and a dependency table naming every field it cannot
show — in `Question inventory → “Fields not available from the current API”` and on
each chapter's inspection tab.

### 9.3 Optional: persist coverage targets

Targets currently live in `localStorage` and are stamped into every export. To make them
organisation-wide, serve and accept one document:

```
GET  ?view=coverage_targets   → { "targets": { …CoverageTargetConfig… } }
POST ?view=coverage_targets    { "targets": { … }, "actor": "…" }
```

`CoverageTargetConfig` is defined in `src/lib/targets.ts`; no other shape is accepted.

### 9.4 Optional: status breakdown

`summary` splits `total / with_answer / unused / valid / usable`, not by approval status.
Adding `status` to the GROUP BY of the summary query gives the chapter overview its
approved / rejected / staged split, which is currently reported as “all statuses” with
eligibility beside it.

### 9.5 Why questions are ineligible — what is already answerable

Nothing is needed from you for the decomposition below; it is arithmetic on two
columns the `summary` view already returns.

The workflow defines eligibility in its own source:

```js
const USABLE_STATUSES = ['valid', 'approved', 'imported'];
const HAS_ANSWER = `(answer IS NOT NULL AND trim(answer) <> '')`;
const USABLE = `(${statusIn} AND ${HAS_ANSWER})`;
```

`summary` returns `total`, `valid` and `usable` per chapter, so:

| Component | Definition | Column expression |
| --- | --- | --- |
| status-blocked | status outside the usable set | `total − valid` |
| missing answer | usable status, no answer stored | `valid − usable` |
| ineligible | — | `total − usable` = the two above |

Verified on the current snapshot: 31 318 total, 18 949 eligible, **12 369 ineligible =
12 369 status-blocked + 0 missing-answer**, reconciling per chapter for all 223 chapters
(`tests/eligibility.test.ts`).

Cross-check that the flags are *not* interchangeable: `needs_review` totals 12 618, i.e.
the ineligible set **+ 249**, and those 249 are exactly the eligible questions flagged
`diagrams_missing`. `diagrams_missing` and `objective_options_missing` are counted with
`FILTER (WHERE ${USABLE} …)`, so by construction they can never explain an exclusion.

**What still needs the backend:** the individual status *labels*. No view returns them,
so the app can say "status outside {valid, approved, imported}" but not "rejected" or
"staged". Add `status` to the GROUP BY of the summary query:

```sql
-- current
GROUP BY board, class::text, subject_code, chapter_code, chapter
-- needed
GROUP BY board, class::text, subject_code, chapter_code, chapter, lower(trim(status))
```

Response contract:

```json
{ "chapter_code": "10-SCI-07", "status": "rejected", "total": 315, "valid": 0, "usable": 0 }
```

That is a one-line change and it would let the chapter overview show approved / rejected
/ staged counts directly instead of "status outside the usable set".
