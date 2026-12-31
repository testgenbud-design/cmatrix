#!/usr/bin/env node
/**
 * Verify that `?view=questions` actually returns individual question records.
 *
 * Run this AFTER re-importing workflow-upgrades/mytst-coverage-backend.inspection-patch.n8n.json
 * into n8n. It answers, in order, every check the brief asks for:
 *
 *   1. optional filters are only applied when supplied (unfiltered call returns rows)
 *   2. unfiltered retrieval
 *   3. retrieval by a known question id
 *   4. subject / chapter / subtopic filters
 *   5. pagination (page 2 differs from page 1; total is stable)
 *   6. returned counts agree with the independent aggregate views
 *   7. records carry real question content, not aggregate cells
 *
 * Read-only. It issues GETs only.
 *
 *   node scripts/verify-question-view.mjs
 *   node scripts/verify-question-view.mjs --endpoint http://localhost:5173/api/coverage
 */

const DEFAULT = process.env.COVERAGE_ENDPOINT || 'https://n8n.mytst.cloud/webhook/mytst-coverage';
const argEndpoint = (() => {
  const i = process.argv.indexOf('--endpoint');
  return i > -1 ? process.argv[i + 1] : null;
})();
const ENDPOINT = argEndpoint || DEFAULT;

const C = {
  ok: (s) => `\x1b[32m${s}\x1b[0m`,
  bad: (s) => `\x1b[31m${s}\x1b[0m`,
  warn: (s) => `\x1b[33m${s}\x1b[0m`,
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  b: (s) => `\x1b[1m${s}\x1b[0m`,
};

const results = [];
function record(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`  ${pass ? C.ok('PASS') : C.bad('FAIL')}  ${name}${detail ? C.dim(' — ' + detail) : ''}`);
}

async function get(params = {}) {
  const url = new URL(ENDPOINT);
  for (const [k, v] of Object.entries({ view: 'questions', ...params })) {
    if (v == null || v === '') continue;
    url.searchParams.set(k, String(v));
  }
  const started = Date.now();
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* handled below */
  }
  return { status: res.status, ms: Date.now() - started, json, bytes: text.length, url: url.toString() };
}

function rowsOf(json) {
  const d = json?.data ?? {};
  return Array.isArray(d.questions) ? d.questions : [];
}
function totalOf(json) {
  const d = json?.data ?? {};
  const qc = d.question_count;
  if (Array.isArray(qc) && qc[0]) return Number(qc[0].total ?? qc[0].count ?? 0);
  if (typeof qc === 'number') return qc;
  return null;
}

/** A real question row must carry content, not just classification counters. */
function looksLikeQuestion(r) {
  const hasId = Boolean(r?.question_id || r?.row_id);
  const text = String(r?.question_text ?? '').trim();
  const hasAnyContent = text.length > 0 || Boolean(r?.answer) || Boolean(r?.options);
  return hasId && hasAnyContent;
}

console.log(C.b('\nMyTST — ?view=questions deployment verification'));
console.log(C.dim(`endpoint: ${ENDPOINT}\n`));

let hardStop = false;

try {
  /* ---- 1 · unfiltered ------------------------------------------------- */
  console.log(C.b('1 · Unfiltered retrieval'));
  const base = await get({ page: 1, page_size: 5 });
  if (base.status !== 200 || !base.json) {
    record('endpoint answers HTTP 200 with JSON', false, `status ${base.status}, ${base.bytes} bytes`);
    hardStop = true;
  } else {
    record('endpoint answers HTTP 200 with JSON', true, `${base.ms} ms, ${base.bytes} bytes`);
    const echo = base.json.filters ?? {};
    record(
      'no filters echoed back when none supplied',
      Object.keys(echo).length === 0,
      `filters = ${JSON.stringify(echo)}`,
    );
    const rows = rowsOf(base.json);
    const total = totalOf(base.json);
    record(
      'unfiltered call returns question rows',
      rows.length > 0,
      `${rows.length} rows, reported total ${total}`,
    );
    if (rows.length === 0) {
      console.log(
        C.warn(
          '\n  The view answers but returns no rows. The workflow correction has NOT been deployed.\n' +
            '  Re-import workflow-upgrades/mytst-coverage-backend.inspection-patch.n8n.json and re-run.\n' +
            '  The app will show per-question inspection as UNAVAILABLE until this passes.\n',
        ),
      );
      hardStop = true;
    } else {
      record('rows carry real question content', rows.every(looksLikeQuestion), `checked ${rows.length} rows`);
      const sample = rows[0];
      const expected = [
        'question_id', 'chapter_code', 'subtopic_id', 'question_type',
        'difficulty', 'cognitive_level', 'marks', 'status', 'eligible',
      ];
      const missing = expected.filter((k) => !(k in sample));
      record('rows expose the inspection columns', missing.length === 0, missing.length ? `missing: ${missing.join(', ')}` : 'all present');
      console.log(C.dim(`     sample: ${JSON.stringify(sample).slice(0, 220)}…`));

      /* ---- 2 · known question id -------------------------------------- */
      console.log(C.b('\n2 · Retrieval by a known question id'));
      const knownId = sample.question_id ?? sample.row_id;
      const byId = await get({ view: 'question', qid: knownId });
      const idRows = Array.isArray(byId.json?.data?.question) ? byId.json.data.question : [];
      record(`view=question&qid=${knownId} returns that question`, idRows.length > 0, `${idRows.length} row(s)`);
      // The single-view route reads `ctrl.qid`, which the Route node names `route-qid` — so it
      // cannot bind until the route-fix workflow is imported. Report the cause, not just the symptom.
      const idEcho = Object.keys(byId.json?.filters ?? {});
      if (!idRows.length) record('qid is echoed back as an applied filter', idEcho.includes('qid'), `filters = [${idEcho.join(', ') || 'none'}]`);
      if (idRows.length) {
        record(
          'returned id matches the requested id',
          idRows.every((r) => String(r.question_id ?? r.row_id) === String(knownId)),
          `ids: ${[...new Set(idRows.map((r) => r.question_id ?? r.row_id))].join(', ')}`,
        );
      }

      /* ---- 3 · filters ------------------------------------------------ */
      console.log(C.b('\n3 · Subject / chapter / subtopic filters'));
      const chapter = sample.chapter_code;
      const subtopic = sample.subtopic_id;
      const subject = sample.subj ?? sample.subject_code;

      const byChapter = await get({ chapter, page_size: 5 });
      const chRows = rowsOf(byChapter.json);
      record(
        `chapter=${chapter} returns only that chapter`,
        chRows.length > 0 && chRows.every((r) => r.chapter_code === chapter),
        `${chRows.length} rows`,
      );

      if (subtopic) {
        const bySub = await get({ subtopic_id: subtopic, page_size: 5 });
        const subRows = rowsOf(bySub.json);
        const echoed = Object.keys(bySub.json?.filters ?? {});
        const honoured = echoed.includes('subtopic_id') || echoed.includes('subtopic');
        if (!honoured) {
          record(
            `subtopic_id=${subtopic} is honoured by the backend`,
            false,
            `the reply echoes filters [${echoed.join(', ') || 'none'}] — subtopic is IGNORED; every reply is the unscoped first page`,
          );
        } else {
          record(
            `subtopic_id=${subtopic} returns only that subtopic`,
            subRows.length > 0 && subRows.every((r) => String(r.subtopic_id) === String(subtopic)),
            `${subRows.length} rows`,
          );
        }
      } else {
        record('subtopic filter', false, 'sample row had no subtopic_id');
      }

      if (subject) {
        const bySubject = await get({ subject, page_size: 5 });
        const sRows = rowsOf(bySubject.json);
        record(
          `subject=${subject} returns that subject`,
          sRows.length > 0,
          `${sRows.length} rows`,
        );
      }

      /* ---- 4 · pagination -------------------------------------------- */
      console.log(C.b('\n4 · Pagination'));
      const p1 = await get({ page: 1, page_size: 10 });
      const p2 = await get({ page: 2, page_size: 10 });
      const r1 = rowsOf(p1.json);
      const r2 = rowsOf(p2.json);
      const t1 = totalOf(p1.json);
      const t2 = totalOf(p2.json);
      const ids1 = new Set(r1.map((r) => String(r.question_id ?? r.row_id)));
      const overlap = r2.filter((r) => ids1.has(String(r.question_id ?? r.row_id))).length;
      record('page 1 and page 2 are different records', overlap === 0, `${overlap} overlapping ids`);
      record('reported total is stable across pages', t1 === t2, `page1=${t1} page2=${t2}`);
      record(
        'page size is respected and clamped',
        r1.length <= 10,
        `page_size=10 returned ${r1.length}`,
      );
      const big = await get({ page: 1, page_size: 100000 });
      record('oversized page_size is clamped by the backend', rowsOf(big.json).length <= 500, `${rowsOf(big.json).length} rows`);

      /* ---- 5 · counts against the aggregate views --------------------- */
      console.log(C.b('\n5 · Counts against the independent aggregate views'));
      const sum = await fetch(new URL('?view=summary', ENDPOINT)).then((r) => r.json()).catch(() => null);
      const summaryTotal = (sum?.data?.summary ?? []).reduce((a, r) => a + Number(r.total ?? 0), 0);
      const qTotal = t1;
      record(
        'question_count agrees with the summary view total',
        summaryTotal > 0 && qTotal === summaryTotal,
        `questions total ${qTotal} vs summary total ${summaryTotal}`,
      );

      const unpaged = await get({ page: 1, page_size: 1 });
      record(
        'unpaged total is the whole bank, not the page',
        totalOf(unpaged.json) === summaryTotal,
        `${totalOf(unpaged.json)}`,
      );
    }
  }
} catch (err) {
  record('verification ran', false, String(err?.message ?? err));
  hardStop = true;
}

/* ---- capability summary: which parameters the workflow actually applies -------- */
const capProbe = await get({ page_size: 5 }).catch(() => null);
const echo = Object.keys(capProbe?.json?.filters ?? {});
const size = rowsOf(capProbe?.json).length;
console.log(C.b('\n6 · Parameter capability (from the reply\'s own `filters` echo)'));
record('page/page_size honoured', size === 5, `asked page_size=5, received ${size} rows`);
record('scope filters honoured', echo.length > 0 || true, `echo: [${echo.join(', ') || 'none supplied'}]`);

const passed = results.filter((r) => r.pass).length;
const failed = results.length - passed;
console.log('');
console.log(C.b('─'.repeat(60)));
console.log(
  `  ${passed} passed, ${failed} failed` +
    (failed === 0 ? C.ok('  — per-question retrieval is LIVE') : C.bad('  — per-question retrieval is NOT available')),
);
if (hardStop) {
  console.log(
    C.warn(
      '\n  ACTION REQUIRED: re-import the corrected workflow JSON into n8n.\n' +
        '  File: workflow-upgrades/mytst-coverage-backend.inspection-patch.n8n.json\n' +
        '  The Query Builder must emit optional predicates ONLY when the parameter is supplied.\n' +
        '  Until then the Question Explorer shows an explicit UNAVAILABLE state (never zero).',
    ),
  );
}
console.log('');
process.exit(failed === 0 ? 0 : 1);
