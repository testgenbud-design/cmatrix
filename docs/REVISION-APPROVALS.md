# Blueprint Revision Approvals

A governed surface for one job: an authorised independent approver authorises a
**frozen imported revision** as a planning authority. It is deliberately not wired
to upload validation, candidate coverage, or paper generation.

Route: **`#/approvals`** · Nav entry *Revision approvals*

---

## 1 · The three things that must never be blended

| Concept | Question it answers | Where it lives | Can it block approval? |
| --- | --- | --- | --- |
| Upload validity | did the import parse and keep its frozen rows? | `snapshot_source_row_count`, hash, duplicate choice ids | **yes** |
| Approval | has an independent human authorised this revision as planning authority? | revision `status`, `approved_by`, `approved_at` | — |
| Candidate readiness | does the bank hold a question for each authored demand? | computed live from `?view=subtopics` | **no** |

The screen renders them as three separate panels. The combined chip on each
revision card (`Draft · candidate gaps`, `Approved · candidate gaps`) is a
convenience only; both halves stay visible next to it with their own wording, and
nothing about approval is derived from readiness.

---

## 2 · Identity contract (as implemented)

| Concern | Standard | Basic |
| --- | --- | --- |
| Revision ID / label | 16 / IMPORT-196 | 17 / IMPORT-198 |
| `academic_subject_key` (planning identity) | `10-mat-s` | `10-mat-b` |
| Shared physical bank | `10-MAT` | `10-MAT` |
| Format lookup context | `10-mat-041` | `10-mat-241` |
| Blueprint ID | `CBSE-10-MAT-041-2026-27-V1` | `CBSE-10-MAT-241-2026-27-V1` |

Rules enforced in code and pinned by tests:

* The planning key is **read from the record**. If the service omits it the UI
  shows an empty/malformed badge — it never derives it from `041` / `241`
  (`normaliseRevision`, test *never derives a product from the 041 / 241 suffix*).
* No `10-MAT-S` / `10-MAT-B` string exists anywhere in `src/`
  (test *never asks for a fake product subject code*).
* The two products are distinct rows, distinct filters, distinct approval
  targets — but one bank (`bank_subject_code` identical in both records).

---

## 3 · The governed approval service contract

The browser calls a service. It never runs SQL, never holds a DB credential and
never updates a row directly.

Base URL is configurable in the UI and persisted in
`localStorage["mytst.revisionService"]`; default `/api/blueprint-revisions`,
overridable with `VITE_REVISION_SERVICE`.

### 3.1 Read

```
GET  {base}/session
→ 200 { "user_id": "…", "display_name": "…", "roles": ["blueprint_approver"],
        "can_approve_blueprint_revisions": true }

GET  {base}/revisions
→ 200 { "revisions": [ RevisionDTO, … ] }

GET  {base}/revisions/{revision_id}
→ 200 { "revision": RevisionDTO }
```

`RevisionDTO` — the fields the UI reads:

```jsonc
{
  "revision_id": 16,                       // immutable, the only approval target
  "revision_label": "IMPORT-196",
  "blueprint_id": "CBSE-10-MAT-041-2026-27-V1",   // mutable parent, context only
  "board": "CBSE", "class": 10, "academic_session": "2026-27",
  "academic_subject_key": "10-mat-s",      // planning identity, never derived
  "bank_subject_code": "10-MAT",           // shared physical bank
  "format_lookup_key": "10-mat-041",       // read-only format context
  "subject_label": "Mathematics Standard",
  "content_hash": "md5:ebc8c6c4cb945d64e6fb8ccad94e8021",
  "snapshot_source_row_count": 38,
  "snapshot_json_type": "object",
  "blueprint_snapshot": { "format": "mytst-blueprint-v2", "source_rows": [ … 38 … ] },
  "status": "DRAFT",                       // DRAFT | APPROVED  (no other vocabulary)
  "approved_at": null, "approved_by": null, "retired_at": null,
  "created_by": "import-bot@mytst.cloud",  // used for separation of duties
  "created_at": "2026-10-24T09:12:00Z",
  "immutable_snapshot_review": "*_IMMUTABLE_SNAPSHOT_MATCHES_EXPECTED_CONTEXT",
  "approval_review_status": "READY_FOR_INDEPENDENT_APPROVER_REVIEW_NOT_AUTO_APPROVAL",
  "hash_canonicalisation": null            // optional; shown as "not published" when absent
}
```

`blueprint_snapshot` may arrive as a JSON string; the client parses it and never
invents rows.

### 3.2 Write — one endpoint, one transition

```
POST {base}/revisions/{revision_id}/approve
Content-Type: application/json

{
  "expected_content_hash": "md5:ebc8c6c4cb945d64e6fb8ccad94e8021",
  "expected_status": "DRAFT",
  "expected_row_count": 38,
  "academic_subject_key": "10-mat-s",
  "bank_subject_code": "10-MAT",
  "board": "CBSE",
  "class": 10,
  "academic_session": "2026-27",
  "note": "checked rows 1–38 against the authored matrix"   // optional
}

→ 200 { "approved": true,
        "revision": RevisionDTO,           // the refreshed, now-APPROVED record
        "audit_id": "audit-1",
        "approved_at": "2026-11-01T10:06:00Z",
        "approved_by": "reviewer@mytst.cloud" }
```

Errors — always `{"error": {"code", "message"}}`, all of them non-mutating:

| Status | `code` | Meaning |
| --- | --- | --- |
| 403 | `NOT_AUTHORISED` | account is not an authorised approver |
| 403 | `SELF_APPROVAL` | uploader tried to approve their own revision |
| 409 | `STALE_HASH` | `expected_content_hash` ≠ stored immutable hash |
| 409 | `NOT_DRAFT` | already APPROVED, or any state other than DRAFT |
| 409 | `RETIRED` | revision is retired |
| 409 | `CONTEXT_MISMATCH` | board/class/session/planning key differ from the record |
| 409 | `ROW_COUNT_MISMATCH` | snapshot row count changed or reviewer saw another count |
| 409 | `DUPLICATE_CHOICE_ID` | duplicate complete-parent `internal_choice_id` |
| 409 | `SNAPSHOT_MISSING` | no frozen snapshot rows |
| 404 | `NOT_FOUND` | no such revision id |

There is **no** `POST /reject` and no `REJECTED` state. Cancelling the dialog
changes nothing (the brief forbids inventing state vocabulary); a documented
rejection operation can be added later without touching this screen.

### 3.3 What the service must validate atomically, in one transaction

1. authenticated user is an authorised independent approver;
2. target is the requested `revision_id`, not a parent blueprint;
3. current state is `DRAFT` and `retired_at IS NULL`;
4. `expected_content_hash` = stored immutable `blueprint_content_hash`;
5. board / class / session / `academic_subject_key` equal the stored context;
6. the frozen snapshot exists and still holds the declared row count;
7. no duplicate complete-parent `internal_choice_id` in the snapshot;
8. the transition is exactly `DRAFT → APPROVED`;
9. `approved_by` and `approved_at` are recorded by the service (never sent by the browser);
10. the response returns the approved immutable revision metadata.

Points 1–8 are mirrored client-side (`precheckApproval`) so the button is never
enabled for an action that must fail — but the client-side check is **only** an
affordance, never the authority.

---

## 4 · Read-only fallback

If no service answers, the screen:

* shows **“Approval service unavailable — no direct database update is permitted.”**
  in the page banner and again inside the dialog;
* renders the verified read-only review fixture — the two Class X revisions,
  labelled `REVIEW FIXTURE` with its capture date;
* disables the approval action (there is no client-side write path at all);
* keeps every review panel usable, so an approver can still read the snapshot.

The fixture is generated by `scripts/build-revision-fixture.mjs` into
`src/generated/revisionFixture.ts`: snapshot rows come from a real
`?view=blueprints` capture (38 rows each), while revision ids, labels, statuses
and hashes come from the verified read-only review in the brief. Hashes are
**carried, not recomputed** — the import pipeline's canonicalisation is not
published, and recomputing would make the fixture claim a hash the database does
not hold.

---

## 5 · Separation of duties

`created_by` is compared with the signed-in `user_id`. When they match, the
approval button is disabled with the tooltip *“Separation of duties: you uploaded
this revision”*, and `precheckApproval` returns a `self_approval` blocker, and the
service rejects with `403 SELF_APPROVAL`. All three layers agree.

The service is the authority on who is an approver (`can_approve_blueprint_revisions`
or a role in `blueprint_approver` / `independent_approver` / `quality_approver`).
The UI hides the action from anyone else and says so explicitly rather than
offering a button that fails.

---

## 6 · Candidate readiness (downstream, always visible)

Computed by `src/lib/readiness.ts` from the frozen snapshot and the live bank
index. The only join is:

```sql
LOWER(BTRIM(blueprint.subtopic_id)) = LOWER(BTRIM(bank.subtopic_id))
OR LOWER(BTRIM(nonblank blueprint.internal_choice_id))
   = LOWER(BTRIM(nonblank bank.internal_choice_id))
```

`scalar()` implements exactly case + outer whitespace. Punctuation-stripped ids,
name matches, child inference and fuzzy matches are all **not** performed — a
test asserts that `10MAT0101` and `10-MAT-01-1` do not match `10-MAT-01-01`.

States: `available`, `missing` (no row under the rule), `not_evaluable` (the
subtopic exists but every question carrying it is ineligible), `not_evaluated`
(the bank index does not cover that chapter — reported honestly instead of
claiming a gap).

Standard shows **6 downstream gaps** at `10-MAT-08-03`, `10-MAT-14-03`,
`10-MAT-10-04`, `10-MAT-08-04`, `10-MAT-09-02`, `10-MAT-13-02` (32/38 served),
labelled *candidate readiness, not upload validity*, and the warning survives
approval.

---

## 7 · Guardrails in the UI

A closing panel states, and tests assert, that the action does not: touch the
question bank, change the parent blueprint, infer product identity, create
mappings, select questions, or render/account papers.

Source guards (in `tests/revisions.test.ts`) fail the build if any approval file
contains `SELECT … FROM`, `INSERT INTO`, `UPDATE … SET`, `DELETE FROM`,
`question_versions`, `format_catalogue`, `generatePaper|renderPaper`, or a
041/241 → product-key mapping.

---

## 8 · Non-production test plan

Everything below runs against the in-memory mock. No database is touched.

```bash
# terminal 1 — the app (proxy for live bank data + static build)
npm run build && node scripts/serve.mjs 5173

# terminal 2 — NON-PRODUCTION mock approval service
node scripts/mock-approval-service.mjs 5180
```

| # | Step | Expected |
| --- | --- | --- |
| 1 | open `#/approvals` with no service configured | red banner *“Approval service unavailable — no direct database update is permitted”*, two fixture revisions, no approve button |
| 2 | paste `http://localhost:5180/api/blueprint-revisions` → Connect | banner disappears, `2` revisions, `2` reviewable drafts, signed in as `reviewer@mytst.cloud` |
| 3 | check the list | `#16 IMPORT-196 · Mathematics Standard · 10-mat-s · bank 10-MAT` and `#17 IMPORT-198 · Mathematics Basic · 10-mat-b · bank 10-MAT` — two rows, one shared bank |
| 4 | open revision 16 | 38 authored rows in source order, 9 distinct choice groups, no duplicate ids, 32/38 candidate rows served, six named gaps |
| 5 | press *Approve immutable revision*, confirm without ticking | confirm button disabled |
| 6 | tick the confirmation and submit | success panel: APPROVED, timestamp, `reviewer@mytst.cloud`, revision 16, hash `md5:ebc8…8021` |
| 7 | close the dialog; reopen revision 17 | still DRAFT; approve still offered |
| 8 | try to re-approve 16 | button disabled, banner *“Already approved — no re-approval”*, service returns `NOT_DRAFT` if forced |
| 9 | reload the page and reconnect | revision 16 still APPROVED (service state), 17 still DRAFT — the mock keeps state per process |
| 10 | connect as `…?as=creator` | read-only: *“Read-only for your account”*, no approve button (self-approval path) |
| 11 | connect as `…?as=viewer` | read-only, *“Approve unavailable for your account”* |
| 12 | open 17, tick the box, `POST /__tamper/17`, submit | red **Not approved — STALE_HASH**, *“The revision was not changed”*, hash checklist row turns to ✗ |
| 13 | restart the mock, `curl -X POST …/revisions/16/approve` with a wrong hash | `409 STALE_HASH`, revision stays DRAFT |
| 14 | filter *Revision status → All statuses*, *Retirement → All records* | approved and retired history remain inspectable |
| 15 | `?rev=16` deep link | revision 16 selected on load |
| 16 | 360 / 390 / 430 / 834 px | no horizontal overflow (measured: 360→360, 390→390, 430→430, 834→834) |

Automated: `npm test` → 74 tests, of which 34 cover this surface
(`tests/revisions.test.ts`).

### Connecting a real service

Either reverse-proxy it under the app so `/api/blueprint-revisions` is same-origin
(recommended — the UI then needs no configuration), or paste its full URL in the
Connect field. If it lives in n8n, it is a second webhook workflow implementing
the contract in §3; the existing coverage webhook stays unchanged.
