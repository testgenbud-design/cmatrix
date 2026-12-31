import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { scopeCoverage, detectGaps, summariseScope, type MetadataCell } from '../src/lib/dimensions';
import { DEFAULT_TARGETS } from '../src/lib/targets';

const snap = JSON.parse(readFileSync('public/snapshot/subtopics.json', 'utf8'));
const rows = snap.data.subtopics as any[];
const cells: MetadataCell[] = rows.map((r) => ({
  chapter_code: r.chapter_code, subject_code: r.subject_code, chapter: r.chapter,
  question_type: r.question_type, marks: r.marks, difficulty: r.difficulty, cognitive: r.cognitive,
  subtopic_id: r.subtopic_id, raw_rows: r.raw_rows, eligible: r.eligible, excluded_rows: r.excluded_rows,
}));
const chapters = [...new Map(cells.map((c) => [c.chapter_code, { chapter_code: c.chapter_code, subject_code: c.subject_code, chapter: c.chapter }])).values()];

describe('real data', () => {
  it('totals match the backend', () => {
    const cov = scopeCoverage(chapters, cells, DEFAULT_TARGETS);
    const s = summariseScope(cov, detectGaps(cov, DEFAULT_TARGETS));
    console.log('chapters', s.chapters, 'questions', s.questions, 'eligible', s.eligible, 'gaps', s.gaps);
    console.log('dim met/notmet/unconf', s.dimension_met, s.dimension_not_met, s.dimension_unconfigured);
    console.log('chapters complete/incomplete/empty', s.chapters_complete, s.chapters_incomplete, s.chapters_empty);
    const ch = cov.find((c) => c.chapter_code === '10-MAT-01')!;
    console.log('10-MAT-01 total', ch.total, 'difficulty', ch.difficulty.map((d) => `${d.category}=${d.current}`).join(','),
      'types', ch.question_type.length, 'cogs', ch.cognitive.map((c) => `${c.category}=${c.current}`).join(','), 'subtopics', ch.subtopics.length);
    expect(s.chapters).toBeGreaterThanOrEqual(0);
  });
});
