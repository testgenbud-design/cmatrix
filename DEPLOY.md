# MyTST Coverage Matrix — GitHub + Vercel deployment

This is the complete application package, not an HTML-only drop-in. It contains the Vite/React
source, the captured fallback assets, the live rebuild scripts, and the Vercel API functions.

## 1. Extract and upload to GitHub

The ZIP contains the application files at its root. Extract it into a **new, empty folder** first;
review the files, then upload the contents to the root of your existing GitHub repository.

Do not upload the ZIP itself, `node_modules/`, `dist/`, or `dist-single/`. Vercel runs `npm ci` and
`npm run build` from the committed source.

GitHub web upload:

1. Open the existing repository and choose **Add file → Upload files**.
2. Select all files from the extracted folder, including `api/`, `lib/`, `src/`, `public/`,
   `scripts/`, `package.json`, `package-lock.json`, `vite.config.ts`, and `vercel.json`.
3. Commit the changes. If your repository uses a subdirectory for this app, upload to that
   subdirectory instead and set Vercel's **Root Directory** to the same subdirectory.

Equivalent command-line flow (replace the repository URL):

```bash
unzip mytst-coverage-vercel-package.zip -d coverage-upload
# Review coverage-upload/, then copy its contents into your cloned repository.
git clone <your-existing-repository-url> coverage-repo
cp -a coverage-upload/. coverage-repo/
cd coverage-repo
git add -A
git commit -m "Add complete coverage matrix Vercel deployment"
git push
```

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
2. Open `/healthz` and confirm a JSON response with `"ok": true`.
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
- `GET /healthz` — deployment health check.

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

means Vercel cannot see that file in the committed repository. It is usually an upload or
`.gitignore` problem, not a Vite compilation error.

On GitHub's `main` branch, confirm these files exist at the repository root:

```text
api/coverage.js
api/healthz.js
api/sufficiency.js
lib/vercel-api.mjs
scripts/refresh-live-sufficiency.mjs
scripts/build-cell-aggregate.mjs
scripts/build-blueprint-evidence.mjs
scripts/excluded-questions.json
vercel.json
```

If `api/` is missing, upload those files explicitly (GitHub **Add file → Create new file**,
using paths such as `api/sufficiency.js`). Do not upload only the ZIP. Also check `.gitignore`
for an `api`, `api/`, or broad JavaScript ignore rule; remove that rule or force-add the files
with `git add -f`. Commit and push, then redeploy. The small
`mytst-coverage-vercel-api-fix.zip` contains the required API files and configuration if you
want to upload just this repair.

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
- Hosted browser smoke test: live build, 11-BIO deficit **735**, Combined gaps **158**, and no
  console errors.

Not performed here: an actual Vercel deployment, a real external question upload, or the complete
unfocused test suite. A standalone `tsc --noEmit` attempt was killed by the sandbox resource
limit; the Vite build and focused tests are the verified checks above.

Vercel configuration references: [1](https://vercel.com/docs/project-configuration/vercel-json)
and [1](https://vercel.com/docs/functions/serverless-functions/runtimes).
