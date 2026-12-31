# Proposal — canonical syllabus hierarchy endpoint (`?view=hierarchy`)

**Status: PROPOSED. Not implemented, not deployed, not simulated.**
Nothing in the app depends on it yet; the Subtopic Explorer continues to enumerate only the
9,961 subtopics that actually hold questions.

---

## 1. The gap this closes

Today the subtopic universe is derived from `?view=subtopics`, which is a GROUP BY over the
**question bank**. A subtopic with zero questions therefore produces zero rows and cannot be
enumerated at all. Consequences, stated plainly:

| Question | Answerable today? |
|---|---|
| How many subtopics exist in the syllabus? | **No.** Only "how many carry questions" (9,961). |
| Which subtopics have zero questions? | **No.** They are invisible, not zero — the opposite of what the operator needs to see. |
| Is a blueprint-referenced subtopic missing from the bank, or absent from the syllabus? | **No.** |
| Does `10-MAT-01-05` exist as a syllabus node? | **No.** |

`?view=topics` is **not** a substitute: it returns 6,921 content-tag rows with `total: 1`, and
its `topic` column is a per-question content descriptor (it equals the subtopic name on only
6,843 of the 23,654 grouping rows, and one subtopic carries 369 distinct labels). Using it as a
syllabus master would invent a hierarchy.

We must **not** infer missing subtopics from question text, stored topic labels, blueprint
membership, or id arithmetic (`…-01` + 1). All four would manufacture nodes that may not exist
in the syllabus. That is why this is a backend proposal and not a frontend workaround.

---

## 2. Required source of truth

The endpoint must read a **syllabus master** table, not the question bank. If such a table
exists (`syllabus_topics`, `curriculum_nodes`, `subtopic_master`, …), the view is a plain
projection of it. If one does not exist, it must be created and populated from the official
syllabus before the view can tell the truth — the view itself must never derive nodes.

Minimum columns needed:

```
board            text    -- 'CBSE'
class            int     -- 10
subject_code     text    -- '10-MAT' or '086' (exactly as `summary` reports it)
chapter_code     text    -- '10-MAT-01'
topic_id         text    -- nullable until a topic master exists
topic_name       text    -- nullable
subtopic_id      text    -- '10-MAT-01-03'
subtopic_name    text
display_order    int
is_active        boolean -- retired nodes stay visible but flagged
```

`board` + `class` + `subject_code` + `chapter_code` + `subtopic_id` must be unique. Absence of a
`topic_id` must be distinguishable from a null name (see §4).

---

## 3. The endpoint

```
GET ?view=hierarchy
GET ?view=hierarchy&board=CBSE&class=10&subject=10-MAT&chapter=10-MAT-01
```

Response shape — mirrors the existing envelope, no new conventions:

```json
{
  "data": {
    "hierarchy": [
      {
        "board": "CBSE",
        "class": "10",
        "subject_code": "10-MAT",
        "subject_name": "Mathematics",
        "chapter_code": "10-MAT-01",
        "chapter_name": "Real Numbers",
        "topic_id": null,
        "topic_name": null,
        "subtopic_id": "10-MAT-01-03",
        "subtopic_name": "LCM by prime factorisation",
        "display_order": 3,
        "is_active": true
      }
    ],
    "counts": {
      "chapters": 223,
      "subtopics": 0,
      "subtopics_with_zero_questions": 0,
      "note": "filled by the backend from the master, joined read-only to the bank"
    }
  },
  "filters": { "board": "CBSE", "class": "10", "subject": "10-MAT", "chapter": "10-MAT-01" },
  "generated_at": "…"
}
```

Rules the implementation must follow, in line with the constraints already in force:

1. **Read-only.** No writes, no migrations run by the view.
2. **Filters optional, applied only when supplied** — a query builder that emits a predicate for
   an absent parameter is exactly the defect that made `?view=questions` return 0 rows.
3. **Paginate server-side** (`page`, `page_size`, max 500) and report the unpaged `total`.
4. **Never join to the bank in a way that filters rows.** A LEFT JOIN so zero-question subtopics
   survive; question counts may be returned alongside but must never be required for a row to
   appear.
5. **Never synthesise a subtopic** from `subtopics`, from `topics`, from blueprint membership, or
   from id patterns. If the master is empty, return an empty array and a `note` saying so.
6. **Report provenance**: `"source": "syllabus_master"` so the frontend can prove it is not
   reading the bank.

Optional, and useful only once the master exists:

```
GET ?view=hierarchy&with_counts=1     -- adds per-subtopic question/eligible counts
GET ?view=subtopic_master&subtopic_id=10-MAT-01-03
```

---

## 4. States the frontend will render (already decided)

When this endpoint exists the app will show, per subtopic, one of:

| State | Meaning |
|---|---|
| `covered` | in the master and holds ≥ 1 question |
| `zero_questions` | in the master, holds 0 questions — a real, actionable gap |
| `not_applicable` | in the master but marked inactive |
| `unavailable` | the master has not been provided — the app must say so, not show 0 |

`unavailable` is never collapsed into `zero_questions`. That distinction is the whole point of
the endpoint.

---

## 5. What happens if it is never built

The app stays honest, and says so on screen:

- The Subtopic Explorer enumerates **9,961 subtopics that carry questions**, labelled as such,
  with an explicit note that the syllabus universe is unknown.
- "Zero-question subtopics" remains an **unanswerable** question rather than a reported zero.
- No number on any screen changes, and no gap, target or coverage figure is affected — subtopic
  targets remain unconfigured by design, so nothing downstream depends on the master.
- Acceptance criterion 6 ("canonical zero-question subtopics identifiable **if the master is
  available**") is therefore formally **BLOCKED on the backend**, not failed.

---

## 6. How acceptance would be proven once it exists

1. `curl "…?view=hierarchy"` returns rows; `counts.subtopics >= 9,961`.
2. Every `subtopic_id` returned by `?view=subtopics` appears in the master (no orphans).
3. Subtopics in the master with no bank rows are present with count 0 — the count must come
   from a LEFT JOIN, verified by comparing against a direct `?view=questions` chapter fetch.
4. The master contains no id that fails the `subtopic_id` format used by the bank.
5. `node scripts/verify-question-view.mjs --hierarchy` extended check passes, and the Subtopic
   Explorer switches from "9,961 nodes with questions" to "N nodes in the syllabus, M of them
   empty" with no other figure moving.
