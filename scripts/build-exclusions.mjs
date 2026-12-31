#!/usr/bin/env node
/**
 * Build the question exclusion set from the audited classification.
 *
 *   node scripts/classify-cs-one-mark.mjs      # produces data/cs-classification.json
 *   node scripts/build-exclusions.mjs          # produces data/excluded-questions.json
 *
 * These 73 rows are set aside: they are stored as `C_S` at 1 mark, which is not a real format, and
 * they are awaiting retype. Excluding them means they contribute to NO inventory count — not
 * approved, not staged, not total — so the gap analysis is not distorted by rows whose type is known
 * to be wrong.
 *
 * They are NOT however erased from the record of what exists. Each carries `proposed_type`, and the
 * engine uses that as *format evidence only*: a quarantined MSQ row still proves that MSQ is a real
 * question format in that chapter, even though its count is not usable. Without that distinction,
 * ignoring the rows would also erase the only evidence that the seventh question type exists.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const rows = JSON.parse(readFileSync('data/cs-classification.json', 'utf8'));

const REASONS = {
  MSQ: 'Stored as C_S at 1 mark. The stored answer names 2–4 options, so this is a multi-select question. Quarantined pending retype to MSQ; count excluded from every inventory.',
  MCQ: 'Stored as C_S at 1 mark. The stored answer names exactly one option, so this is a single-correct question. Quarantined pending retype to MCQ; count excluded from every inventory.',
  REVIEW: 'Stored as C_S at 1 mark but is not a one-mark objective item (matching / numerical / free response / activity). Needs an individual type and marks decision; count excluded from every inventory.',
};

const payload = {
  generated_at: new Date().toISOString(),
  audit: 'cs-one-mark-classification.csv',
  rationale:
    'Case study is a stimulus-led multi-mark format; there is no one-mark case-based question. These rows were classified by counting the options named in each stored answer. They are excluded from all inventory counting and are retained only as evidence that the stated format exists in that chapter.',
  counts: {
    total: rows.length,
    MSQ: rows.filter((r) => r.proposed_type === 'MSQ').length,
    MCQ: rows.filter((r) => r.proposed_type === 'MCQ').length,
    REVIEW: rows.filter((r) => r.proposed_type === 'REVIEW').length,
  },
  questions: rows.map((r) => ({
    question_id: r.question_id,
    chapter_code: r.chapter_code,
    subject_code: r.subject,
    marks: Number(r.marks),
    stored_type: r.current_type,
    proposed_type: r.proposed_type,
    key_count: r.key_count,
    /** May this row be cited as proof that the proposed format exists in its chapter? */
    format_evidence: r.proposed_type === 'MSQ' || r.proposed_type === 'MCQ',
    reason: REASONS[r.proposed_type] ?? 'Quarantined pending review.',
  })),
};

mkdirSync('data', { recursive: true });
writeFileSync('data/excluded-questions.json', JSON.stringify(payload, null, 2));

console.log(`excluded rows written: ${payload.counts.total}`);
console.log(`  MSQ    ${payload.counts.MSQ}  (format evidence for MSQ)`);
console.log(`  MCQ    ${payload.counts.MCQ}  (format evidence for MCQ)`);
console.log(`  REVIEW ${payload.counts.REVIEW}  (no format evidence — not a recognised format)`);
console.log('written data/excluded-questions.json');
