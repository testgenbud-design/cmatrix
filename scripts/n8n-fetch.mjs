#!/usr/bin/env node
/**
 * Minimal, dependency-free client for an n8n webhook that serves `?view=` style JSON.
 *
 *   node scripts/n8n-fetch.mjs --list
 *   node scripts/n8n-fetch.mjs readiness
 *   node scripts/n8n-fetch.mjs questions --subject 11-BIO --page 1 --page_size 3
 *   node scripts/n8n-fetch.mjs questions --subject 11-BIO --all --out /tmp/bio.json
 *
 * There is no SDK and no credential here on purpose: an n8n Webhook node is a plain public HTTPS
 * endpoint. Whatever you can do in this script you can do with `curl`. That is the whole trick.
 *
 * Point it at a different backend with:
 *   COVERAGE_ENDPOINT=https://your-n8n/webhook/your-path node scripts/n8n-fetch.mjs ...
 */

const ENDPOINT =
  process.env.COVERAGE_ENDPOINT || 'https://n8n.mytst.cloud/webhook/mytst-coverage';

/**
 * Views this workflow serves. Kept explicit so a typo fails loudly instead of returning the
 * workflow's default branch, which is the classic silent-wrong-data bug.
 */
const VIEWS = [
  'summary', 'classes', 'bankstats', 'subtopics', 'inventory', 'readiness', 'capacity',
  'actions', 'grid', 'cognitive', 'slotbank', 'blueprint', 'blueprints',
  'status_breakdown', 'chapters', 'data_quality', 'duplicates', 'questions',
  // 'question' is deliberately omitted from the bare probe: it requires ?qid= and returns an
  // empty body without one. Probe it explicitly: node scripts/n8n-fetch.mjs question --qid <id>
];

/* ------------------------------------------------------------------ arg parsing */

const argv = process.argv.slice(2);
if (argv.length === 0 || argv[0] === '--help' || argv[0] === '-h') {
  console.log(`usage: node scripts/n8n-fetch.mjs <view> [--param value ...] [--all] [--out FILE]

  --list              show every known view and its HTTP status
  --all               page through every row (paginated views only)
  --page_size N       rows per page when using --all (default 500)
  --out FILE          write the JSON envelope to FILE instead of stdout

endpoint: ${ENDPOINT}   (override with COVERAGE_ENDPOINT=...)`);
  process.exit(0);
}

if (argv[0] === '--list') {
  let bad = 0;
  for (const v of VIEWS) {
    const url = new URL(ENDPOINT);
    url.searchParams.set('view', v);
    try {
      const res = await fetch(url, { headers: { Accept: 'application/json' } });
      const text = await res.text();
      /*
       * HTTP 200 does NOT mean success here. The workflow answers 200 for every request and puts
       * failures inside the envelope as data.error. Checking only the status code reported
       * "19/19 views OK" while six were silently returning error rows — exactly the class of bug
       * this script exists to catch. So: status AND payload.
       */
      let note = '';
      let healthy = res.ok;
      if (healthy) {
        try {
          const env = JSON.parse(text);
          if (env?.data?.error?.length) {
            healthy = false;
            note = `  <- ${String(env.data.error[0]?.message ?? 'error').slice(0, 70)}`;
          }
        } catch {
          healthy = false;
          note = '  <- unparseable JSON';
        }
      }
      if (!healthy) bad += 1;
      console.log(`${healthy ? 'OK ' : 'ERR'} ${String(res.status).padEnd(4)} ${v}${note}`);
    } catch (e) {
      bad += 1;
      console.log(`ERR  ---  ${v}  ${e instanceof Error ? e.message : e}`);
    }
  }
  console.log(`\n${VIEWS.length - bad}/${VIEWS.length} views responding`);
  process.exit(bad === 0 ? 0 : 1);
}

const view = argv[0];
/* `question` is valid but excluded from the bare probe list — it needs ?qid=. */
if (!VIEWS.includes(view) && view !== 'question') {
  console.error(`unknown view "${view}" — run --list`);
  process.exit(2);
}

const params = {};
let fetchAll = false;
let pageSize = 500;
let outFile = null;

for (let i = 1; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--all') fetchAll = true;
  else if (a === '--page_size') pageSize = Number(argv[++i]);
  else if (a === '--out') outFile = argv[++i];
  else if (a.startsWith('--')) params[a.slice(2)] = argv[++i];
  else console.error(`ignoring stray argument "${a}"`);
}

/* ------------------------------------------------------------------ fetching */

/**
 * One request. Returns the parsed envelope.
 *
 * n8n always answers 200 with a JSON body when the workflow runs, and a non-2xx when it does not,
 * so the status code is the only reliable failure signal — check it before parsing.
 */
async function getOnce(extra = {}) {
  const url = new URL(ENDPOINT);
  url.searchParams.set('view', view);
  for (const [k, v] of Object.entries({ ...params, ...extra })) {
    if (v != null && v !== '') url.searchParams.set(k, String(v));
  }
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}\n${text.slice(0, 300)}`);
  }
  // Past the last row the workflow returns 200 with an empty body — end of data, not an error.
  if (text.trim() === '') return { json: { data: {} }, url: url.toString() };
  return { json: JSON.parse(text), url: url.toString() };
}

/**
 * Page through a paginated view.
 *
 * Two ways to know you are done and they are not equivalent:
 *   - an empty page means "no more rows"
 *   - `question_count[0].total >= page * page_size` means "you have them all"
 * Use the reported total when it exists, because a short page can be a server-side cap rather
 * than the end of the data (the inventory view truncates and says so in its own payload).
 */
async function getAll() {
  const rows = [];
  let reported = null;
  for (let page = 1; page <= 400; page++) {
    const { json } = await getOnce({ page: String(page), page_size: String(pageSize) });
    const d = json?.data ?? {};
    const batch = Array.isArray(d.questions) ? d.questions : [];
    if (d.question_count?.[0]?.total != null) reported = d.question_count[0].total;
    if (batch.length === 0) break;
    rows.push(...batch);
    process.stderr.write(`\rpage ${page} · ${rows.length}${reported ? `/${reported}` : ''} rows`);
    if (reported != null && rows.length >= reported) break;
    if (batch.length < pageSize) break;
  }
  process.stderr.write('\n');
  return { rows, reported };
}

/* ------------------------------------------------------------------ main */

try {
  if (fetchAll) {
    const { rows, reported } = await getAll();
    const payload = { view, count: rows.length, reported_total: reported, rows };
    if (reported != null && rows.length !== reported) {
      console.error(
        `WARNING: fetched ${rows.length} but the server reports ${reported} — do not treat this as the whole bank`,
      );
      process.exitCode = 3;
    }
    if (outFile) {
      const { writeFileSync } = await import('node:fs');
      writeFileSync(outFile, JSON.stringify(payload, null, 2));
      console.error(`wrote ${outFile} (${rows.length} rows)`);
    } else {
      console.log(JSON.stringify(payload, null, 2));
    }
  } else {
    const { json, url } = await getOnce();
    console.error(`GET ${url}`);
    /**
     * Shape check. Every view wraps its rows in a key named after itself, so `data[view]`.
     * Printing the actual keys once saves an hour of guessing which field holds the array.
     */
    if (!json) {
      console.error('empty response body — this view needs a parameter (e.g. `question` requires --qid)');
      process.exit(3);
    }
    const keys = json?.data ? Object.keys(json.data) : [];
    console.error(`data keys: ${keys.join(', ') || '(none)'}`);
    if (outFile) {
      const { writeFileSync } = await import('node:fs');
      writeFileSync(outFile, JSON.stringify(json, null, 2));
      console.error(`wrote ${outFile}`);
    } else {
      console.log(JSON.stringify(json, null, 2));
    }
  }
} catch (e) {
  console.error(`FAILED: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
}
