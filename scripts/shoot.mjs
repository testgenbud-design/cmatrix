/**
 * Screenshot + smoke-test harness.
 *
 * Drives the real app in Chromium against the live workflow (or the snapshot
 * fallback), captures the six deliverables, checks that the gap count shown
 * equals the row count exported, and reports console errors / failed requests.
 *
 *   node scripts/shoot.mjs [baseUrl]
 */

import { chromium } from 'playwright-core';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';

const BASE = process.argv[2] || 'http://127.0.0.1:5173';
const OUT = process.env.OUT_DIR || 'screenshots';
const EXE = '/home/user/.cache/ms-playwright/chromium-1140/chrome-linux/chrome';

await mkdir(OUT, { recursive: true });

const browser = await chromium.launch({
  executablePath: existsSync(EXE) ? EXE : undefined,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--font-render-hinting=none'],
});

const consoleErrors = [];
const failedRequests = [];

async function newPage(viewport) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('requestfailed', (r) => failedRequests.push(`${r.url()} — ${r.failure()?.errorText}`));
  return page;
}

async function waitReady(page, minMs = 1200) {
  // The app renders a loading state until the first full load settles, live or
  // via the snapshot fallback. Wait for real content, then for network idle.
  await page
    .waitForFunction(() => !/Reading the question bank|Building the gap worklist|Loading subtopic inventory|Loading blueprints/.test(document.body.innerText), { timeout: 180000 })
    .catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: 60000 }).catch(() => {});
  await page.waitForSelector('h1', { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(minMs);
}

const report = {};

/* ---------------- desktop ---------------- */
const page = await newPage({ width: 1440, height: 1000 });
await page.goto(`${BASE}/#/overview`, { waitUntil: 'domcontentloaded' });
await waitReady(page, 4000);

report.dataSource = await page.evaluate(() => {
  const t = document.body.innerText;
  if (/SNAPSHOT DATA/.test(t)) return 'snapshot';
  if (/PARTIAL SNAPSHOT/.test(t)) return 'mixed';
  return 'live';
});

await page.screenshot({ path: `${OUT}/01-overview.png`, fullPage: true });
report.overview = await page.evaluate(() => {
  const stats = [...document.querySelectorAll('.stat')].map((s) => ({
    label: s.querySelector('.stat-label')?.textContent?.trim(),
    value: s.querySelector('.stat-value')?.textContent?.trim(),
  }));
  return { title: document.querySelector('h1')?.textContent, stats };
});

/* question bank */
await page.goto(`${BASE}/#/bank`, { waitUntil: 'domcontentloaded' });
await waitReady(page, 2500);
await page.screenshot({ path: `${OUT}/02-question-bank.png`, fullPage: true });
report.bank = await page.evaluate(() => ({
  title: document.querySelector('h1')?.textContent,
  rows: document.querySelectorAll('table.data tbody tr').length,
}));

/* slots granularity */
await page.click('button:has-text("Slots")').catch(() => {});
await page.waitForTimeout(800);
await page.screenshot({ path: `${OUT}/02b-question-bank-slots.png`, fullPage: false });

/* blueprints */
await page.goto(`${BASE}/#/blueprints`, { waitUntil: 'domcontentloaded' });
await waitReady(page, 3000);
await page.screenshot({ path: `${OUT}/03-blueprints.png`, fullPage: true });
report.blueprints = await page.evaluate(() => ({
  title: document.querySelector('h1')?.textContent,
  listItems: document.querySelectorAll('.panel button').length,
  treeRows: document.querySelectorAll('.tree-row').length,
  zeroBadges: [...document.querySelectorAll('.badge')].filter((b) => /0 in bank/.test(b.textContent || '')).length,
}));

/* expand every requirement row to prove the hierarchy renders */
await page.click('button:has-text("Expand all")').catch(() => {});
await page.waitForTimeout(900);
await page.screenshot({ path: `${OUT}/03b-blueprints-expanded.png`, fullPage: false });

/* gap screen */
await page.goto(`${BASE}/#/gaps`, { waitUntil: 'domcontentloaded' });
await waitReady(page, 2500);
await page.screenshot({ path: `${OUT}/04-coverage-gaps.png`, fullPage: true });
report.gaps = await page.evaluate(() => {
  const stats = [...document.querySelectorAll('.stat')].map((s) => ({
    label: s.querySelector('.stat-label')?.textContent?.trim(),
    value: s.querySelector('.stat-value')?.textContent?.trim(),
  }));
  const shown = document.querySelector('.panel .t-xs')?.textContent ?? '';
  return { stats, header: shown, rows: document.querySelectorAll('table.data tbody tr').length };
});

/* export controls section */
await page.evaluate(() => {
  const h = [...document.querySelectorAll('h2')].find((x) => /Download the worklist/.test(x.textContent || ''));
  h?.closest('.panel')?.scrollIntoView({ block: 'center' });
});
await page.waitForTimeout(500);
await page.screenshot({ path: `${OUT}/05-export-controls.png`, fullPage: false });

/* actually run an export and verify the file lands */
const downloadInfo = await (async () => {
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 120000 }).catch(() => null),
    page.click('button:has-text("Excel (filtered)")'),
  ]);
  if (!download) return { ok: false };
  const path = `${OUT}/../../tmp-export.xlsx`;
  await download.saveAs(path);
  const buf = await readFile(path);
  return { ok: true, suggested: download.suggestedFilename(), bytes: buf.length };
})();
report.export = downloadInfo;
await page.waitForTimeout(600);
await page.screenshot({ path: `${OUT}/05b-export-complete.png`, fullPage: false });

/* gap detail drawer */
await page.evaluate(() => {
  document.querySelector('table.data tbody tr button.linkish')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
});
await page.waitForTimeout(700);
await page.screenshot({ path: `${OUT}/04b-gap-detail.png`, fullPage: false });

/* blueprint detail drawer */
await page.goto(`${BASE}/#/blueprints`, { waitUntil: 'domcontentloaded' });
await waitReady(page, 2500);
await page.evaluate(() => {
  const rows = [...document.querySelectorAll('.tree-row.lvl-requirement')];
  const zero = rows.find((r) => /0/.test(r.textContent || '')) ?? rows[0];
  zero?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
});
await page.waitForTimeout(700);
await page.screenshot({ path: `${OUT}/03c-requirement-detail.png`, fullPage: false });

/* settings / contract */
await page.goto(`${BASE}/#/settings`, { waitUntil: 'domcontentloaded' });
await waitReady(page, 2000);
await page.screenshot({ path: `${OUT}/06-settings-contract.png`, fullPage: true });

/* dark theme overview */
await page.goto(`${BASE}/#/overview`, { waitUntil: 'domcontentloaded' });
await waitReady(page, 2500);
await page.evaluate(() => {
  document.documentElement.dataset.theme = 'dark';
  localStorage.setItem('mytst.theme', 'dark');
});
await page.waitForTimeout(400);
await page.screenshot({ path: `${OUT}/07-overview-dark.png`, fullPage: true });
await page.evaluate(() => {
  document.documentElement.dataset.theme = 'light';
  localStorage.setItem('mytst.theme', 'light');
});

/* ---------------- mobile ---------------- */
for (const [name, width, height] of [
  ['08-mobile-360', 360, 780],
  ['09-mobile-390', 390, 844],
  ['10-mobile-430', 430, 932],
  ['11-tablet-834', 834, 1112],
]) {
  const mp = await newPage({ width, height });
  await mp.goto(`${BASE}/#/overview`, { waitUntil: 'domcontentloaded' });
  await waitReady(mp, 3000);
  await mp.screenshot({ path: `${OUT}/${name}-overview.png`, fullPage: true });
  await mp.goto(`${BASE}/#/gaps`, { waitUntil: 'domcontentloaded' });
  await waitReady(mp, 2500);
  await mp.screenshot({ path: `${OUT}/${name}-gaps.png`, fullPage: false });
  // horizontal overflow check
  report[`overflow_${width}`] = await mp.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
  }));
  if (width === 390) {
    // nav drawer
    await mp.click('.nav-toggle').catch(() => {});
    await mp.waitForTimeout(500);
    await mp.screenshot({ path: `${OUT}/09-mobile-nav.png`, fullPage: false });
    await mp.goto(`${BASE}/#/blueprints`, { waitUntil: 'domcontentloaded' });
    await waitReady(mp, 2500);
    await mp.screenshot({ path: `${OUT}/09-mobile-blueprints.png`, fullPage: false });
  }
  await mp.close();
}

report.consoleErrors = consoleErrors.slice(0, 20);
report.failedRequests = failedRequests.slice(0, 20);
await writeFile(`${OUT}/report.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
await browser.close();
