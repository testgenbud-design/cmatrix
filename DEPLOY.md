# MyTST Coverage Matrix — GitHub + Vercel deployment

This is the complete application package, not an HTML-only drop-in. It contains the Vite/React
source, the captured fallback assets, the live rebuild scripts, and the Vercel API functions.

## 1. Extract and upload to GitHub

The ZIP contains the application files at its root. Extract it into a **new, empty folder** first
and review the files. Do not upload the ZIP itself, `node_modules/`, `dist/`, or `dist-single/`.
Vercel runs `npm ci` and `npm run build` from the committed source.

Use a Git clone and a recursive copy for this repository. A GitHub web file upload can easily leave
out nested directories; the failed commit `d3fdd6d2c2f2e06ee483c654713e61c860213f17` contained
only 14 root files and omitted 168 files, including every file under `api/`. After copying, verify
the staged paths before committing:

```bash
unzip mytst-coverage-vercel-package.zip -d coverage-upload
# Review coverage-upload/, then copy its contents into your cloned repository.
git clone <your-existing-repository-url> coverage-repo
cp -a coverage-upload/. coverage-repo/
cd coverage-repo
git status --short
git add -A
git diff --cached --stat
git ls-files api/sufficiency.js api/coverage.js api/healthz.js src lib scripts public data
git commit -m "Complete coverage matrix Vercel source package"
git push
```

The `git ls-files` command must list the API handlers and the source/data directories. If your
repository uses an app subdirectory instead, copy into that subdirectory and set Vercel's **Root
Directory** to the same subdirectory. Do not overwrite unrelated repository files. If you use
GitHub's web uploader instead, inspect the committed tree afterward; root files alone are not a
complete upload.

## 2. Vercel project settings

For a new project, import the GitHub repository and use:

| Setting | Value |
|---|---|
| Framework Preset | **Vite** |
| Build Command | `npm run build` |
| Output Directory | `dist` |
| Install Command | `npm ci` |
| Node.js version | **20 or newer** |
| Root Directory | Repository root, or your app subdirectory |

For an existing project, keep those settings consistent with `vercel.json`. The included file
already declares the Vite framework, build command, output directory, and function configuration;
do not replace it with a second configuration file.

Optional environment variables:

```text
COVERAGE_ENDPOINT=https://n8n.mytst.cloud/webhook/mytst-coverage
LIVE_SUFFICIENCY_TTL=900
```

`COVERAGE_ENDPOINT` already has the same default in the code. `LIVE_SUFFICIENCY_TTL` is the
in-memory cache lifetime in seconds. Do not put private credentials in `VITE_*` variables; they
are exposed to the browser.

## 3. Deploy and smoke-test

1. Deploy the GitHub commit in Vercel.
2. Open `/api/healthz` and confirm a JSON response with `"ok": true`. The local production
   server also provides `/healthz`; that is a separate local route.
3. Open `/api/coverage?view=summary` and confirm a successful response. The app uses this
   same-origin proxy to avoid the webhook's browser CORS restriction.
4. Open the app at `#/gaps-database`. The first live sufficiency build can take about a minute;
   later requests use the warm cache. A forced Refresh can rebuild it again.
5. Open `#/gaps-database?class=11&subject=11-BIO` and confirm that the **Upload progress** panel
   says **live build**, rather than showing only the captured snapshot.

The API routes are:

- `GET /api/coverage?...` — same-origin n8n proxy.
- `GET /api/sufficiency` — live aggregate and blueprint evidence, cached for 15 minutes by default.
- `GET /api/sufficiency?refresh=1` — force a fresh live build.
- `GET /api/healthz` — Vercel deployment health check (`/healthz` is the local-server route).

The sufficiency function returns a gzip body as a Web Stream. The local live payload was about
13.6 MB raw and 559,424 bytes compressed. Vercel documents a 4.5 MB non-streamed response limit
and an exception for streamed responses; see [2](https://vercel.com/docs/functions/limitations).
The actual deployed response should still be checked in the Vercel logs/browser after the first
deployment.

## 3b. If Vercel reports `unused_function`

An error such as

```text
The pattern "api/sufficiency.js" defined in `functions` doesn't match any
Serverless Functions inside the `api` directory
```

means the `functions` pattern did not match a function Vercel detected. It is not, by itself,
a Vite compilation error or proof that the handler syntax is invalid.

For the observed failure, the build log named GitHub commit
`d3fdd6d2c2f2e06ee483c654713e61c860213f17`. A read-only inspection of that commit found only
14 files, versus 182 in the clean package: **168 files were missing**, including all three
`api/*.js` handlers and the `src/`, `lib/`, `scripts/`, `public/`, and `data/` trees. Its
`.gitignore` contained no API exclusion. The clean package was also tested directly with Vercel
CLI 69.11.1's function detection: all three handlers were detected with no error. Removing or
ignoring `api/sufficiency.js` in a negative control reproduced the exact error. Thus the confirmed
cause of that deployment was an incomplete GitHub commit, not a Vite/handler defect.

To check the commit Vercel is actually building, run these commands in a clone (the build log's
commit may differ from an earlier commit you inspected):

```bash
git fetch origin main
git ls-tree -r --name-only origin/main | grep -E '^(api|src|lib|scripts|public|data)/'
git check-ignore -v api/sufficiency.js || true
# Also inspect any .vercelignore or .nowignore committed at the repository root.
```

For this incomplete commit, use the full package or the **missing-files repair archive**
`mytst-coverage-vercel-missing-files-repair.zip`; extract it into a cloned repository, copy its
contents recursively, run `git add -A`, and verify the paths before committing. The older
`mytst-coverage-vercel-api-fix.zip` contains only 10 files and is **not sufficient** for this
commit because it does not restore the other missing source directories. Do not upload only the
ZIP or only the API handlers. After the corrected commit is pushed, redeploy and run the smoke
tests in Section 3. No hosted deployment or real mutating upload test is claimed by this guide.

## 4. Progress and upload semantics

The progress panel is derived from successive **successful live aggregate builds**, not from a
button click or an assumed upload event:

- Approved inventory, Required, Approved deficit, and Combined gap cells are measured separately.
- An unchanged refresh shows **No change**, rather than inventing a delta.
- A partially filled dimensional cell can reduce Approved deficit while Combined gap cells stays
  unchanged. A gap cell closes only when its dimensional requirement is fully satisfied.
- The Class 11 Biology audit in the UI is explicitly labelled **counterfactual**; it is not proof
  of an upload.

**A real mutating before/after upload test has not been performed.** This repository contains no
question-upload mutation endpoint or credentials to use safely. The earlier delta checks were
simulated or counterfactual. To complete that acceptance check, use your approved production
upload workflow with a designated test question, then compare the before/after live API totals and
the hosted progress panel. Do not treat an unchanged refresh as an upload test.

## 5. Offline HTML

`mytst-coverage-matrix.html` is also included as a convenience deliverable. It embeds the captured
snapshot and works when opened directly, but a `file://` page cannot query the live workflow or
provide live before/after tracking. Use the hosted Vercel app for live updates.

## 6. Validation performed here

- Production Vite build: passed.
- Focused Vitest suite: **108 tests passed** across the coverage, sufficiency, progress, and
  Vercel transport tests.
- Read-only live rebuild: **55,677 rows, 30,953 cells, 54,253 approved, 24 blueprints**.
- Actual Vercel handler invoked locally: HTTP 200, streamed gzip, **559,424 bytes**, with the
  expected aggregate and evidence payload.
- Vercel CLI **69.11.1** function detection passed for the clean package; a missing/ignored
  `api/sufficiency.js` negative control reproduced the `unused_function` error.
- Read-only GitHub inspection confirmed commit `d3fdd6d2c2f2e06ee483c654713e61c860213f17`
  contained 14 files and omitted 168 packaged files.
- Repair simulation: applying the missing-files archive to that commit produced exactly 182 files,
  byte-identical to the full package; Vercel CLI 69.11.1 detection then passed.
- Hosted browser smoke test: live build, 11-BIO deficit **735**, Combined gaps **158**, and no
  console errors.

Not performed here: an actual Vercel deployment, a real external question upload, or the complete
unfocused test suite. A standalone `tsc --noEmit` attempt was killed by the sandbox resource
limit; the Vite build and focused tests are the verified checks above.

Vercel configuration references: [1](https://vercel.com/docs/project-configuration/vercel-json)
and [2](https://vercel.com/docs/functions/serverless-functions/runtimes).
