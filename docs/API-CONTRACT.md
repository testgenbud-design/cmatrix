# MyTST Coverage Matrix — API contract as it actually is

Everything below was verified against the live workflow on **2026-11-01**
(`https://n8n.mytst.cloud/webhook/mytst-coverage`), not taken from the older
architecture note. Where the two disagree, the live behaviour wins and the
disagreement is listed in `DISCREPANCIES.md`.

## Transport

| Property | Verified behaviour |
|---|---|
| Method | **GET only.** `POST` returns `404 {"code":404,"message":"This webhook is not registered for POST requests. Did you mean to make a GET request?"}` |
| Parameter | `?view=<name>` |
| Accepted filters | `board`, `class` (echoed back in `filters`). `subject_code` is **ignored** — tested, it comes back absent from `filters`. |
| Credentials | none required |
| CORS | **No `Access-Control-Allow-Origin` header is sent.** A browser cannot call this endpoint cross-origin. Same-origin deployments and the bundled proxy/snapshot path are required (see `ARCHITECTURE.md`). |
| Unknown view | HTTP **200** with `data.error[0].message` listing the valid view names |
| Server errors | HTTP 500 `{"message":"Workflow execution failed"}` |
| Response time | 0.5–4 s per view; full set ≈ 15 s |
| Payload sizes | `subtopics` 8.3 MB · `cognitive` 6.2 MB · `cells` 4.5 MB · `lms` 3.9 MB · `grid`/`gaps` 3.2 MB · `slotbank`/`inventory` 2.4 MB |

## Envelope

```jsonc
// Usually array-wrapped, as in the supplied blueprint capture:
[ { "view": "blueprints", "filters": {}, "counts": {"blueprints": 18},
    "data": { "blueprints": [ … ] }, "generated_at": "2026-11-01T06:37:53.198Z" } ]

// view=blueprint additionally carries:
"blueprint_coverage": [ … ],   // the backend's own validator + coverage attempt
"freshness": { "bank_last_updated": null, "generated_at": "…" }

// view=lms additionally carries:
"contract": "mytst-coverage-lms-v1", "api_version": "1",
"eligibility": { "usable_statuses": ["valid","approved","imported"], "note": "eligible = status in (…) AND a non-empty answer" },
"warnings": [ … ]
```

`data.<key>` is an array for every view except `inventory` and `cognitive`,
which also carry an object beside the array (`inventory_summary`,
`cognitive_summary`), and `subtopics`, which carries `subtopic_conflicts`.

`matrix`, `chapter_pool` and `rules` inside blueprint records are
**JSON-encoded strings**, not objects.

## Views

| View | Rows | Primary key inside `data` | Verified columns |
|---|---|---|---|
| `summary` | 310 | `summary` | board, class, subject_code, chapter_code, chapter, total, with_answer, unused, valid, usable |
| `classes` | 19 | `classes` | board, class, subject_code, stream, chapters, total, with_answer, valid, unused, usable, unused_usable, pct_usable |
| `bankstats` | 16 | `bankstats` | raw_versions, logical_questions, families, eligible_versions, eligible_questions, missing_answer, usable_status_but_no_answer, needs_review, objective_options_missing, diagrams_missing, last_updated |
| `subtopics` | 23 654 | `subtopics` (+ `subtopic_conflicts`, 300) | board, class, subject_code, chapter_code, chapter, topic, subtopic, **subtopic_id**, question_type, marks, difficulty, cognitive, **eligible**, **raw_rows**, **excluded_rows** |
| `slotbank` | 6 114 | `slotbank` | … question_type, marks, difficulty_norm, cognitive, structure, diagram_ok, n_versions, n_usable, n_questions, n_families, n_bad_status, n_no_answer, n_review, sample_ids |
| `inventory` | 8 000 (truncated) | `inventory` (+ `inventory_summary`) | question_type, marks, difficulty, **target**, **eligible**, raw_rows, **deficit**, coverage_pct, status |
| `grid` | 10 500 | `grid` | question_type, marks, difficulty, usable, unused, floor_target, depth_target, per_paper, short_by_floor, short_by_depth |
| `capacity` | 112 | `capacity` | question_type, marks, per_paper, usable, unused, depth_target, needed_for_healthy, papers_supported, is_binding, short_for_healthy |
| `readiness` | 20 | `readiness` | tier, coverage_pct, cells_total/met/any/zero, curriculum_pct, types/marks/difficulty/rotation scores, readiness |
| `actions` | 50 | `actions` | kind, level, …, needed, gap, severity, recommendation |
| `cognitive` | 20 000 | `cognitive` (+ `cognitive_summary`) | topic, subtopic, question_type, marks, difficulty_norm, cognitive, eligible, versions, excluded_rows |
| `weakest` | 1 939 | `weakest` | question_type, marks, weakest_difficulty, usable, floor_target, short_by_floor |
| `cells` | 15 804 | `cells` | question_type, marks, difficulty, difficulty_norm, count, with_answer, unused, usable |
| `blueprints` | 18 | `blueprints` | blueprint_id, schema_version, subject_id, matrix, chapter_pool, rules |
| `blueprint` | 18 | `blueprints` + `blueprint_coverage` + `freshness` | as above |
| `lms` | composite | blueprints, slotbank, bankstats, summary, classes, readiness, capacity, actions | as above + `eligibility`, `warnings` |
| `db_probe` | — | — | **no longer exists** (unknown-view error) |
| `all`, `meta`, `health`, `refresh` | — | — | **HTTP 500 / no response** |

The error message on an unknown view lists exactly: `all, lms, blueprint,
blueprints, slotbank, bankstats, meta, health, summary, classes, readiness,
capacity, actions, cells, topics, grid, gaps, weakest, inventory, cognitive,
subtopics, refresh`.

## Blueprint payload

```jsonc
{
  "blueprint_id": "BP-11-BIO-2026-27",
  "schema_version": "blueprint-import-v1",       // import/storage schema
  "subject_id": 16301,
  "matrix": "{\"format\":\"mytst-blueprint-v2\",\"source_rows\":[…],
              \"effective_target_marks\":70,\"internal_choice_groups\":[…]}",
  "chapter_pool": "{\"units\":[…],\"internal_choice_groups\":[…]}",
  "rules": "{\"import\":{…},\"rows\":[…],\"internal_choice_groups\":[…]}"
}
```

* `matrix.format` is the **matrix** format (`mytst-blueprint-v1` | `-v2`); it is
  independent of `schema_version`. 2 of the 18 records are v1, 16 are v2.
* Identity (board, class, subject_code, academic_year, source_file,
  effective_target_marks) lives in `rules.import`, not on the record.
* `chapter_pool` is a chapter-level view over the same rows; its `units[]` carry
  `chapter_master_sync` and either an embedded `internal_choice_id` or a
  `subtopics[]` list.
* Every one of the 502 source rows carries all 16 common fields;
  `source_row`, `choice_alternative`, `internal_choice_id`,
  `chapter_master_sync` appear on 428 rows and `practical_skill` /
  `practical_skill_detail` on 329 (v1 rows omit them).

### Backend validation of blueprints (`blueprint_coverage`)

Every record returns `validation.ok = false` with `errors[0].code = "no_slots"`
and the warning *“matrix has no recognized slot layout (expected
sections[].slots, slots[] or an array)”*, plus `identity_board`,
`identity_class`, `identity_subject` warnings. The backend's own blueprint
coverage layer is therefore unusable for this data; this frontend computes
coverage from `source_rows[]` and shows the validator output as a diagnostic.

## What the API does **not** provide

* No individual question records (no question id, stem, answer or options) in any
  view — the Question bank screen is an inventory explorer by necessity.
* No `subtopic_id` on `summary`, `grid`, `inventory`, `capacity`, `actions` or
  `weakest` — only chapter-level identifiers.
* No difficulty on blueprint rows; difficulty exists only in the bank.
* No `freshness.bank_last_updated` value (always `null`).
* No maintenance of `authored_count` / `production_status` visible in any view
  (all supplied rows read `0` / `"Pending"`).
