# Validation report

Run on 2026-11-01 against the live workflow capture (`generated_at
2026-11-01T06:58Z`) and the running build.

## Automated tests — 39/39 passing

`npm test` → `tests/coverage.test.ts` (27) + `tests/export.test.ts` (12).

### Blueprint handling

| Test | Result |
|---|---|
| All 18 supplied records parse | ✅ `parseBlueprints` returns 18 |
| V1 matrices render (2 records) | ✅ `format_version = v1` for `CBSE-12-MAT-2026-V1`, `CBSE-12-PHY-2026-V1` |
| V2 matrices render (16 records) | ✅ |
| Outer `schema_version` not confused with `matrix.format` | ✅ `schema_version=blueprint-import-v1` alongside `matrix_format=mytst-blueprint-v2` |
| JSON-string `matrix`/`chapter_pool`/`rules` parsed | ✅ and objects also accepted |
| Missing/invalid fields don't throw | ✅ `matrix: '{not json'` → 0 rows + a stated warning |
| Unknown source-row fields preserved | ✅ extra key survives into `source.` |
| Zero-count subtopics stay visible | ✅ verified-zero rows keep `status=not_fulfilled`, are counted in `diagnostics.zero_count_rows` |
| Internal-choice groups represented | ✅ merged across `matrix`/`chapter_pool`/`rules` without duplication |
| Alternatives not double-counted | ✅ a 5-mark `EXACTLY_ONE` group contributes 5 marks to the paper, not 10 |
| Choice availability judged against the bank | ✅ both sides must exist; the missing side is named in `alternative_availability` |
| Target marks correct | ✅ `effective_target_marks` (70) matches the row sum; mismatch is flagged |
| Unresolved mappings identifiable | ✅ `mapping_status` + `data_confidence` on every requirement and gap |

### Coverage semantics

| Test | Result |
|---|---|
| Fully covered subtopic → `fulfilled` | ✅ |
| Wrong marks → `partial` / `no_questions_at_marks` | ✅ |
| Wrong type → `partial` / `no_questions_of_type` | ✅ |
| Zero coverage → `not_fulfilled` / `no_questions` | ✅ |
| Unusable question does not count as coverage | ✅ `eligible:0, raw_rows:15` → `exists_but_ineligible` |
| A question in a different chapter is not coverage | ✅ stays `unresolved` |
| Unresolved id ≠ zero coverage ≠ fulfilled | ✅ `unresolved`, excluded from the fulfilment denominator, severity `medium` not `critical` |
| Missing canonical id identified | ✅ `id_missing_chapter_ok` vs `chapter_missing` distinguished |
| Blueprint fulfilment not confused with inventory minimum | ✅ a requirement can be `fulfilled` while its inventory cell is 8 short, and both facts are reported |
| Duplicate/family inflation | Eligibility and raw counts are taken from the backend's own de-duplicated `eligible` field; `raw_rows` and `excluded_rows` are carried alongside so inflation can be seen. Multipart subparts are not counted as separate questions by the backend's `logical_questions` field, which the app displays as-is. |

### Exports

| Test | Result |
|---|---|
| CSV header + one line per gap | ✅ |
| CSV quoting (commas/quotes/newlines) | ✅ |
| Bundle CSV has all three blocks | ✅ |
| IDs/codes exported verbatim | ✅ `11-BIO-02-01`, `BP-TEST-11-BIO`, `11-BIO-02` |
| Machine values, not display labels | ✅ `severity=critical`, numeric marks stay numeric |
| `target_quota` never exported as a requirement | ✅ it is `Target Quota (raw)`; `Required Qty` is separate |
| Production sheet carries structural/cognitive/practical/choice/source-row | ✅ |
| XLSX has the five sheets | ✅ Summary · Worklist · Production Instructions · By Subject & Blueprint · README |
| XLSX frozen header, autofilter, typed cells | ✅ `state=frozen`, `ySplit=1`, numeric cells stay numeric |
| Long identifiers intact | ✅ |
| Internal-choice relationship survives export | ✅ group id + role present on the row |
| README states provenance, timestamp and filters | ✅ |
| Export row count equals the coverage gap count | ✅ |

### Reconciliation (the acceptance criterion)

A real browser run exported **47** rows while the UI showed “1–47 of 47” for the
same filter combination; the workbook's `Gap Worklist` sheet contained 48 rows
(header + 47) and the bundle CSV 48 data/header lines. The dashboard and the
download read the same array.

## Live-mode run (same-origin proxy)

`node scripts/serve.mjs 5173` serves `dist/` and proxies `/api/coverage` to the
webhook. Driving that build in Chromium:

```
DATA SOURCE: live
console errors: 0
export: { ok: true, bytes: 37035 }
gaps: 1–47 of 47
overflow: 360→360 · 390→390 · 430→430 · 834→834
```

The same six overview figures appear in live and snapshot mode
(18 949 eligible · 223 chapters · 18 blueprints · 81.7 % fulfilment · 292 gaps ·
12 618 needs-review), which is the check that the fallback capture is an honest
copy and not a different dataset.

## Manual / scripted UI checks

`node scripts/shoot.mjs` drives Chromium against the running build and records
`report.json`.

| Check | Result |
|---|---|
| Overview, Question bank, Blueprints, Gaps, Settings render | ✅ |
| Live endpoint blocked by CORS → snapshot mode engaged and labelled | ✅ banner present, “SNAPSHOT DATA” on every screen |
| Export via worker, no UI freeze | ✅ 47-row workbook built in ~200 ms |
| Gap detail drawer, requirement drawer | ✅ |
| Blueprint tree expand/collapse + filters | ✅ 57 tree rows, 0 rows mis-badged as zero after the verified-only fix |
| Dark theme | ✅ full re-tone, no inversion artefacts |
| 360 / 390 / 430 / 834 px | ✅ `scrollWidth == clientWidth` on all four (no horizontal page overflow) |
| Tables on mobile | ✅ scroll inside their panel, preview/detail actions preserved |
| Empty state (no matching rows) | ✅ |
| Loading state | ✅ skeleton + “Reading the question bank…” |
| Error state (view failure) | ✅ per-panel error with retry; app-wide banner lists failed views |
| 5 000+ row tables (subtopics 23 654) | ✅ paginated 50/page, sortable |

## Known limitations (stated, not hidden)

1. **The live endpoint cannot be called cross-origin** (no CORS header). Run the
   bundled `scripts/serve.mjs` (or any reverse proxy on the same origin) to get
   live data; opening `dist/` on a bare static host falls back to the snapshot,
   which the UI labels on every screen. Both modes were exercised; the
   screenshots in `screenshots/` are the live-mode build, plus
   `12-offline-snapshot-fallback.png` for the degraded state.
2. `inventory` truncates at 8 000 rows server-side; the app surfaces the
   truncation and does not use `inventory` for matching.
3. No individual question records exist in any view, so no question-level table
   is offered.
4. Frame budget/allocation on the `subtopics` payload (8.3 MB, ~24k rows) is
   ~1 s of indexing on a mid-range laptop; it happens once per session and is
   cached for 5 minutes.

## Direct fetch (no proxy) — the CORS finding

Chromium, app served as static files on `http://localhost:8788`, no proxy:

| Check | Result |
| --- | --- |
| Console | `Access to fetch at '…view=blueprint' from origin 'http://localhost:8788' has been blocked by CORS policy: No 'Access-Control-Allow-Origin' header` |
| Same from `file://` | identical block |
| `curl` with `Origin:` header | HTTP 200, `Access-Control-Allow-Methods` present, **no** `Access-Control-Allow-Origin` |
| App behaviour | red banner "CORS blocked — the workflow answered, the browser threw the answer away", snapshot numbers below it |
| Time to settle (before) | 16.6 s, 30 requests (each view retried once) |
| Time to settle (after) | **2.9 s, 3 requests** — one `no-cors` probe classifies the failure, later views short-circuit |

With the proxy (`scripts/serve.mjs`): 0 banners, 0 console errors, live data,
`18 949 · 223 · 18 · 81.7 % · 292 · 12 618`, ready in 11.5 s warm / 15.4 s cold.

Proxy cache measured on the live webhook: `lms` 3.9 MB 5.11 s cold → 0.006 s warm;
`summary` 59 KB 1.39 s → 0.001 s; `?class=11` passthrough honoured (310 → 118 rows).

## Single-file (offline) run

Built with `npm run build:single` (Vite + `vite-plugin-singlefile` + the embedded
gzip snapshot) and opened with Playwright at `file:///home/user/mytst-coverage-matrix.html`
— no server, no network.

| Check | Result |
| --- | --- |
| Data source | embedded snapshot (18.86 MB → gzip 0.84 MB → base64 1.12 MB) |
| Banner | "SNAPSHOT DATA — this is a single-file build with no server…" |
| Overview stats | 18 949 eligible · 223 chapters · 18 blueprints · 81.7 % fulfilment · 292 gaps · 12 618 needs review |
| Routes | `#/`, `#/bank` (110 rows), `#/blueprints` (9 rows), `#/gaps` (1–47 of 47), `#/settings` |
| Export from `file://` | XLSX downloaded, 37 036 B, 5 sheets (Gap Summary · Gap Worklist · Production Instructions · By Subject & Blueprint · README) — inline export path, no worker |
| Console errors | 0 on all four routes |
| Overflow | 1440 → 1440, 390 → 390 |

The worker is skipped automatically on `file:` (`useExport` → `runExport` inline),
because `file://` cannot load a module worker; the records exported are the same
ones the table renders.

## Blueprint revision approvals (added)

Run against the in-memory mock service (`scripts/mock-approval-service.mjs`), never
against a database.

| Check | Result |
| --- | --- |
| No service configured | red banner *Approval service unavailable — no direct database update is permitted*; 2 fixture revisions; **no approve button** |
| Connected to mock | 2 revisions · 2 reviewable drafts · 0 approved · signed in as `reviewer@mytst.cloud` |
| Product identity | `#16 IMPORT-196 · Mathematics Standard · 10-mat-s · bank 10-MAT` and `#17 IMPORT-198 · Mathematics Basic · 10-mat-b · bank 10-MAT` — distinct rows, one shared bank |
| Detail of revision 16 | 38 authored rows in source order · 9 choice groups · **32/38 candidate rows served** · six gaps at 10-MAT-08-03/14-03/10-04/08-04/09-02/13-02, labelled *candidate readiness, not upload validity* |
| Confirm gate | disabled before the confirmation checkbox, enabled after |
| Approval | `APPROVED`, `Nov 05 2026 06:06`, `reviewer@mytst.cloud`, hash `md5:ebc8…8021`; revision 17 stayed `DRAFT` |
| Re-approval | button disabled, banner *Already approved — no re-approval*; service returns `NOT_DRAFT` when forced |
| Stale hash (open dialog → `POST /__tamper/17` → submit) | **`Not approved — STALE_HASH`**, revision unchanged, hash checklist row flips to ✗ |
| `?as=creator` | read-only banner, approve action absent (separation of duties) |
| `?as=viewer` | *Approve unavailable for your account* |
| Console errors | 0 on every path above |
| Overflow | 360→360 · 390→390 · 430→430 · 834→834 |
| Single-file `file://` | both revisions render from the embedded fixture, approve absent, 0 console errors |

Automated: `npm test` → **74 tests** (34 in `tests/revisions.test.ts`).
