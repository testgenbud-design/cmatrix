#!/usr/bin/env node
/**
 * Extract applicability + cognitive-distribution EVIDENCE from the approved subject blueprints.
 *
 *   node scripts/build-blueprint-evidence.mjs
 *
 * The blueprints (`?view=blueprints`) are the tier-1 evidence the brief names: they are authored,
 * approved, per-subject exam plans. Every `source_rows[]` entry is one blueprint slot and carries
 * chapter_code, question_type, target_marks, cognitive_typology and target_quota.
 *
 * From that we derive, per chapter:
 *   - which (question_type, marks) pairs the exam plan actually uses  -> applicability evidence
 *   - how the quota splits across UND / APPL / ANL within each pair    -> distribution evidence
 *
 * What we deliberately do NOT derive:
 *   - a target count. Blueprint quota is paper length, not bank depth. Using it as the inventory
 *     floor would silently replace the approved policy, which Part 8 forbids.
 *   - any inference from absence. A pair the blueprint omits is unproven, not inapplicable.
 */
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.MYTST_ROOT || join(HERE, '..');
const DEFAULT_ENDPOINT = 'https://n8n.mytst.cloud/webhook/mytst-coverage';

/** Build blueprint evidence in-process; the CLI and Vercel function share this implementation. */
export async function buildBlueprintEvidence(options = {}) {
const ENDPOINT = options.endpoint ?? process.env.COVERAGE_ENDPOINT ?? DEFAULT_ENDPOINT;
const SNAPSHOT_OUT = options.snapshotOut ?? process.env.MYTST_SNAPSHOT_OUT ?? join(ROOT, 'public', 'snapshot');
const AGGREGATE_CAPTURE = options.aggregateCapture ?? process.env.MYTST_AGGREGATE_CAPTURE ?? join(SNAPSHOT_OUT, 'cellAggregate.json');

// Use the same freshly captured blueprint view as the app. Reading an old
// uploaded dump here silently drops newly added blueprints from offline evidence.
const capturePath = options.blueprintCapture ?? process.env.BLUEPRINT_CAPTURE ?? join(ROOT, 'public', 'snapshot', 'blueprint.json');
const capture = JSON.parse(readFileSync(capturePath, 'utf8'));
const blueprints = Array.isArray(capture)
  ? capture.flatMap((entry) => entry?.data?.blueprints ?? [])
  : capture?.data?.blueprints ?? capture?.blueprints ?? [];
if (!Array.isArray(blueprints) || blueprints.length === 0) {
  throw new Error(`No blueprint records found in ${capturePath}; run scripts/build-snapshot.mjs first`);
}

/** Canonical cognitive codes as stored. The blueprint uses the same uppercase trio as the importer. */
const COG = { UND: 'und', APPL: 'appl', ANL: 'anl' };
const cogOf = (v) => COG[String(v ?? '').trim().toUpperCase()] ?? null;

const chapters = new Map();

for (const bp of blueprints) {
  const matrix = typeof bp.matrix === 'string' ? JSON.parse(bp.matrix) : bp.matrix;
  const rows = Array.isArray(matrix.source_rows) ? matrix.source_rows : [];
  for (const r of rows) {
    const code = r.chapter_code;
    if (!code) continue;
    const type = String(r.question_type ?? '').trim();
    const marks = r.target_marks == null ? null : Number(r.target_marks);
    const cog = cogOf(r.cognitive_typology);
    if (!type || marks == null || Number.isNaN(marks)) continue;

    let ch = chapters.get(code);
    if (!ch) {
      ch = {
        chapter_code: code,
        chapter_name: r.chapter_name ?? null,
        blueprint_id: bp.blueprint_id,
        blueprint_schema: bp.schema_version,
        subject_id: bp.subject_id ?? null,
        paper_marks: Number(matrix.effective_target_marks) || null,
        pairs: {},
      };
      chapters.set(code, ch);
    }

    const pairKey = `${type}|${marks}`;
    const pair = (ch.pairs[pairKey] ??= {
      question_type: type,
      marks,
      quota: 0,
      rows: 0,
      cognitive_quota: { und: 0, appl: 0, anl: 0 },
      subtopics: new Set(),
      production_status: {},
    });
    const q = Number(r.target_quota) || 0;
    pair.quota += q;
    pair.rows += 1;
    if (cog) pair.cognitive_quota[cog] += q;
    if (r.subtopic_id) pair.subtopics.add(r.subtopic_id);
    const ps = String(r.production_status ?? 'unknown');
    pair.production_status[ps] = (pair.production_status[ps] ?? 0) + 1;
  }
}

/* Serialise: Sets -> arrays, and add the per-pair cognitive distribution as fractions. */
const out = {};
for (const [code, ch] of chapters) {
  const pairs = {};
  for (const [pk, p] of Object.entries(ch.pairs)) {
    const totalCog = p.cognitive_quota.und + p.cognitive_quota.appl + p.cognitive_quota.anl;
    const share = {};
    const present = [];
    for (const c of ['und', 'appl', 'anl']) {
      share[c] = totalCog > 0 ? Number((p.cognitive_quota[c] / totalCog).toFixed(4)) : null;
      if (p.cognitive_quota[c] > 0) present.push(c);
    }
    pairs[pk] = {
      question_type: p.question_type,
      marks: p.marks,
      quota: p.quota,
      slot_rows: p.rows,
      cognitive_quota: p.cognitive_quota,
      cognitive_share: share,
      cognitive_present: present,
      subtopic_count: p.subtopics.size,
      production_status: p.production_status,
    };
  }
  out[code] = {
    chapter_code: code,
    chapter_name: ch.chapter_name,
    blueprint_id: ch.blueprint_id,
    blueprint_schema: ch.blueprint_schema,
    subject_id: ch.subject_id,
    paper_marks: ch.paper_marks,
    pairs,
  };
}

/*
 * Per-subject prompt configuration, harvested from the authored blueprint rows.
 *
 * This is the honest answer to Part 5's "retrieve the correct requirements from the relevant
 * subject, class, chapter and importer configuration": the assessment designers already wrote the
 * structural rule and marking pattern for every (type, marks) pair. We lift that text verbatim
 * instead of inventing a word limit or a marking scheme.
 *
 * Word limits are read out of the rule text with a narrow pattern (e.g. "40–50 words",
 * "120-150 words", "लगभग 60 शब्दों") and left NULL when absent. No default is invented.
 */
/*
 * Answer-side word limits only.
 *
 * A naive number-of-words regex is dangerous here: blueprint rules talk about a "600–750 word
 * passage" (the stimulus length) right next to a "50 word answer". Extracting the former would
 * instruct the model to write a 600-word answer to a 3-mark question. So a match is accepted only
 * when an answer-side cue sits immediately before it and the figure is a plausible answer length.
 */
const ANSWER_CUE = /(उत्तर|लिखें|शब्दों\s*में|answer|response|write|in\s+(?:about\s+|around\s+)?$)/i;
const WORD_PATTERNS = [
  { re: /(\d{1,3})\s*[–\u2013\u2014-]\s*(\d{1,3})\s*words?/i, range: true },
  { re: /(\d{1,3})\s*words?\s*(?:or\s+(?:less|fewer)|max(?:imum)?)/i, range: false },
  { re: /up\s+to\s+(\d{1,3})\s*words?/i, range: false },
  { re: /(\d{1,3})\s*words?/i, range: false },
  { re: /लगभग\s*(\d{1,3})\s*शब्दों?/i, range: false },
  { re: /(\d{1,3})\s*[–\u2013-]\s*(\d{1,3})\s*शब्द/i, range: true },
  { re: /(\d{1,3})\s*शब्दों?/i, range: false },
];

/** Reject figures that are passage lengths rather than answer lengths. */
const MAX_ANSWER_WORDS = 400;

function wordLimitFrom(text) {
  let best = null;
  for (const { re, range } of WORD_PATTERNS) {
    const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
    let m;
    while ((m = g.exec(text)) !== null) {
      const a = Number(m[1]);
      const b = range ? Number(m[2]) : null;
      const hi = b ?? a;
      if (hi > MAX_ANSWER_WORDS) continue; // a passage, not an answer
      const before = text.slice(Math.max(0, m.index - 45), m.index);
      if (!ANSWER_CUE.test(before)) continue;
      best = b ? `${a}–${b} words` : `${a} words`;
      return best;
    }
  }
  return best;
}

const subjectConfig = {};

for (const bp of blueprints) {
  const matrix = typeof bp.matrix === 'string' ? JSON.parse(bp.matrix) : bp.matrix;
  const rows = Array.isArray(matrix.source_rows) ? matrix.source_rows : [];
  for (const r of rows) {
    const code = r.chapter_code;
    if (!code) continue;
    const subject = String(code).split('-').slice(0, 2).join('-');
    const type = String(r.question_type ?? '').trim();
    const marks = r.target_marks == null ? null : Number(r.target_marks);
    if (!type || marks == null) continue;

    const cfg = (subjectConfig[subject] ??= {
      subject_code: subject,
      blueprint_id: bp.blueprint_id,
      paper_marks: Number(matrix.effective_target_marks) || null,
      structural_rules: {},
      word_limits: {},
      marking_schemes: {},
    });

    const rule = String(r.structural_rule_and_subpart_breakdown ?? '').trim();
    if (!rule) continue;
    const key = `${type}|${marks}`;
    const bucket = (cfg.structural_rules[key] ??= []);
    if (!bucket.includes(rule)) bucket.push(rule);
    const wl = wordLimitFrom(rule);
    if (wl && !cfg.word_limits[key]) cfg.word_limits[key] = wl;
    const marking = String(r.marking_scheme ?? r.marking_scheme_detail ?? '').trim();
    if (marking && !cfg.marking_schemes[key]) cfg.marking_schemes[key] = marking;
  }
}

/* Coverage report: how much of the bank the blueprints can speak for. */
const agg = JSON.parse(readFileSync(AGGREGATE_CAPTURE, 'utf8'));
const bankCodes = new Set(agg.cells.map((c) => c.chapter_code));
const covered = [...bankCodes].filter((c) => out[c]).length;

const payload = {
  generated_at: new Date().toISOString(),
  source: '?view=blueprints',
  blueprint_count: blueprints.length,
  chapters_with_evidence: Object.keys(out).length,
  bank_chapters: bankCodes.size,
  bank_chapters_with_evidence: covered,
  evidence_rules: {
    tier_1: 'Approved subject blueprint: a (type, marks) pair present in the plan is Applicable.',
    distribution: 'Cognitive split comes from blueprint quota weights, never from current bank shape.',
    absence: 'A pair the blueprint omits is NOT evidence of inapplicability. It stays Pending Review.',
  },
  chapters: out,
  subjects: subjectConfig,
  /* Config records keyed by the bank's own subject_code, resolved below. */
  subject_config_by_bank_code: {},
  aliases: {},
};

/*
 * Reconcile blueprint prefixes with the bank's subject codes by chapter overlap.
 *
 * The bank calls Class 10 Science "086"; its blueprint is "BP-CBSE-10-SCI-2026-SQP". Rather than
 * hardcode that mapping in the app (Part 8 forbids config in frontend code), we resolve it from the
 * data: a bank subject adopts the blueprint subject whose chapter codes it shares most.
 */
payload_aliases: {
  const bpChaptersBySubject = new Map();
  for (const code of Object.keys(out)) {
    const subj = code.split('-').slice(0, 2).join('-');
    if (!bpChaptersBySubject.has(subj)) bpChaptersBySubject.set(subj, new Set());
    bpChaptersBySubject.get(subj).add(code);
  }
  const bankBySubject = new Map();
  for (const c of agg.cells) {
    if (!bankBySubject.has(c.subject_code)) bankBySubject.set(c.subject_code, new Set());
    bankBySubject.get(c.subject_code).add(c.chapter_code);
  }

  const byBankCode = {};
  const aliases = {};
  for (const [bankCode, chapters] of bankBySubject) {
    if (subjectConfig[bankCode]) {
      byBankCode[bankCode] = subjectConfig[bankCode];
      continue;
    }
    let best = null;
    let bestOverlap = 0;
    for (const [bpSubj, bpChapters] of bpChaptersBySubject) {
      let overlap = 0;
      for (const ch of chapters) if (bpChapters.has(ch)) overlap += 1;
      if (overlap > bestOverlap) {
        best = bpSubj;
        bestOverlap = overlap;
      }
    }
    if (!best || bestOverlap === 0) {
      /*
       * Fall back to the subject prefix. The bank names Class 11 Hindi "11-HIN-302" while its
       * blueprint is "11-HIN-…", and the two share no chapter codes (the bank uses -CONT- chapters
       * the blueprint does not enumerate). A prefix match is the honest link, and the alias record
       * states that it is a prefix match rather than a chapter-overlap match.
       */
      for (const bpSubj of bpChaptersBySubject.keys()) {
        if (bankCode.startsWith(`${bpSubj}-`) && subjectConfig[bpSubj]) {
          best = bpSubj;
          break;
        }
      }
      if (best && subjectConfig[best]) {
        byBankCode[bankCode] = subjectConfig[best];
        aliases[bankCode] = { blueprint_subject: best, chapters_shared: 0, matched_by: 'subject-prefix' };
      }
      continue;
    }
    if (best && subjectConfig[best]) {
      byBankCode[bankCode] = subjectConfig[best];
      aliases[bankCode] = { blueprint_subject: best, chapters_shared: bestOverlap, matched_by: 'chapter-overlap' };
    }
  }
  payload.subject_config_by_bank_code = byBankCode;
  payload.aliases = aliases;
}


mkdirSync(SNAPSHOT_OUT, { recursive: true });
writeFileSync(join(SNAPSHOT_OUT, 'blueprintEvidence.json'), JSON.stringify(payload, null, 0));

console.log(`blueprints              ${blueprints.length}`);
console.log(`chapters with evidence  ${Object.keys(out).length}`);
console.log(`bank chapters           ${bankCodes.size}`);
console.log(`  with evidence         ${covered}`);
console.log(`  without evidence      ${bankCodes.size - covered}  -> Pending Review`);
const pairs = new Set();
for (const ch of Object.values(out)) for (const p of Object.values(ch.pairs)) pairs.add(`${p.question_type}|${p.marks}`);
console.log(`distinct (type,marks)   ${pairs.size}: ${[...pairs].sort().join(', ')}`);
console.log(`\nSUBJECT PROMPT CONFIG derived from authored blueprint rules:`);
for (const [code, cfg] of Object.entries(subjectConfig).sort()) {
  const keys = Object.keys(cfg.structural_rules);
  const wl = Object.keys(cfg.word_limits);
  console.log(`  ${code.padEnd(11)} rules for ${String(keys.length).padStart(2)} pairs · word limits for ${String(wl.length).padStart(2)} · paper ${cfg.paper_marks ?? '?'}M`);
}
return payload;
}

// Preserve the standalone command without executing the builder when imported by the API.
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await buildBlueprintEvidence();
}
