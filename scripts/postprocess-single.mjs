/**
 * Tidy the single-file build and copy it to a friendly name at the workspace
 * root, so the deliverable is one obvious .html file.
 */

import { readFile, writeFile, readdir, copyFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

const DIR = 'dist-single';
const files = await readdir(DIR);
const html = files.find((f) => f.endsWith('.html'));
if (!html) {
  console.error('no html produced in', DIR);
  process.exit(1);
}

let doc = await readFile(join(DIR, html), 'utf8');

// A title and description that survive being saved to a desktop.
doc = doc.replace(
  /<title>[^<]*<\/title>/,
  '<title>MyTST Coverage Matrix</title>',
);
if (!doc.includes('name="description"')) {
  doc = doc.replace(
    '</head>',
    '  <meta name="description" content="MyTST question-bank coverage matrix — offline single-file build with an embedded dataset capture." />\n</head>',
  );
}

// Make the offline nature explicit in the document itself, not only in the UI.
doc = doc.replace('<body>', '<body data-build="single-file">');

await writeFile(join(DIR, html), doc);
await copyFile(join(DIR, html), '../mytst-coverage-matrix.html');

const info = await stat('../mytst-coverage-matrix.html');
console.log(`single file: ../mytst-coverage-matrix.html (${(info.size / 1024 / 1024).toFixed(2)} MB)`);
if (files.length > 1) console.log('also in', DIR, ':', files.join(', '));
