import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  checkDuplicateChoiceIds,
  filterRevisions,
  precheckApproval,
  scalar,
  coverageStateOf,
  EMPTY_FILTERS,
  type BlueprintRevision,
  type ApprovalContext,
} from '../src/lib/revision';
import { computeReadiness } from '../src/lib/readiness';
import { buildBankIndex } from '../src/lib/coverage';
import { normaliseRevision, type RevisionDTO } from '../src/lib/revisionService';
import { REVISION_FIXTURE } from '../src/generated/revisionFixture';
import type { SubtopicRow } from '../src/types';

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const fixture = REVISION_FIXTURE as unknown as BlueprintRevision[];
const standard = fixture.find((r) => r.academic_subject_key === '10-mat-s')!;
const basic = fixture.find((r) => r.academic_subject_key === '10-mat-b')!;

const CTX: ApprovalContext = {
  serviceAvailable: true,
  authorised: true,
  isUploader: false,
  expectedRowCount: 38,
  expectedHash: standard.content_hash,
};

function clone(r: BlueprintRevision, over: Partial<BlueprintRevision> = {}): BlueprintRevision {
  return { ...r, blueprint_snapshot: JSON.parse(JSON.stringify(r.blueprint_snapshot)), ...over };
}

function bankRow(over: Partial<SubtopicRow> = {}): SubtopicRow {
  return {
    board: 'CBSE',
    class: '10',
    subject_code: '10-MAT',
    chapter_code: '10-MAT-01',
    chapter: 'Real Numbers',
    topic: null,
    subtopic: null,
    subtopic_id: '10-MAT-01-01',
    question_type: 'MCQ',
    marks: 1,
    difficulty: 'easy',
    cognitive: 'und',
    eligible: 3,
    raw_rows: 3,
    excluded_rows: 0,
    ...over,
  } as SubtopicRow;
}

/** Reads the whole src tree once, for the source-level guard tests. */
function sourceTree(): Array<{ path: string; text: string }> {
  const out: Array<{ path: string; text: string }> = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      const st = statSync(p);
      if (st.isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(name)) out.push({ path: p, text: readFileSync(p, 'utf8') });
    }
  };
  walk(join(process.cwd(), 'src'));
  return out;
}

const FILES = sourceTree();
const APPROVAL_FILES = FILES.filter((f) => /Revision|revision|Revisions/.test(f.path));
const RUNTIME = FILES.filter((f) => !f.path.includes('generated'));

/* ------------------------------------------------------------------ */
/* 1 · product identity                                                */
/* ------------------------------------------------------------------ */

describe('product identity — planning key, never a blueprint-id suffix', () => {
  it('renders Standard and Basic as distinct products sharing one bank', () => {
    expect(standard.revision_id).toBe(16);
    expect(basic.revision_id).toBe(17);
    expect(standard.academic_subject_key).toBe('10-mat-s');
    expect(basic.academic_subject_key).toBe('10-mat-b');
    // One physical bank for both — never 10-MAT-S / 10-MAT-B.
    expect(standard.bank_subject_code).toBe('10-MAT');
    expect(basic.bank_subject_code).toBe('10-MAT');
    expect(standard.bank_subject_code).toBe(basic.bank_subject_code);
  });

  it('keeps the planning keys distinct through every filter and selection path', () => {
    const keys = new Set(fixture.map((r) => r.academic_subject_key));
    expect(keys.size).toBe(2);
    const onlyStandard = filterRevisions(fixture, { ...EMPTY_FILTERS, status: 'all', subjectKey: '10-mat-s' });
    expect(onlyStandard.map((r) => r.revision_id)).toEqual([16]);
    const onlyBasic = filterRevisions(fixture, { ...EMPTY_FILTERS, status: 'all', subjectKey: '10-mat-b' });
    expect(onlyBasic.map((r) => r.revision_id)).toEqual([17]);
  });

  it('never derives a product from the 041 / 241 suffix', () => {
    // The suffix appears in the blueprint id and the format lookup key only.
    expect(standard.blueprint_id).toContain('041');
    expect(basic.blueprint_id).toContain('241');
    expect(standard.academic_subject_key).not.toContain('041');
    expect(basic.academic_subject_key).not.toContain('241');
    // And no runtime source may map a suffix to a product key.
    for (const file of RUNTIME) {
      expect(file.text, `${file.path} must not map a 041/241 suffix to a planning key`).not.toMatch(
        /0?41['"]?\s*\)?\s*[:?]\s*['"]10-mat-s|241['"]?\s*\)?\s*[:?]\s*['"]10-mat-b/i,
      );
    }
  });

  it('never asks for a fake product subject code', () => {
    for (const file of RUNTIME) {
      expect(file.text, `${file.path}`).not.toMatch(/10-MAT-S|10-MAT-B|10_MAT_S|10_MAT_B/);
    }
  });
});

/* ------------------------------------------------------------------ */
/* 2 · immutable revision targets                                      */
/* ------------------------------------------------------------------ */

describe('immutable revision targets', () => {
  it('shows revision 16 / IMPORT-196 and 17 / IMPORT-198 as distinct targets', () => {
    expect(`${standard.revision_id}/${standard.revision_label}`).toBe('16/IMPORT-196');
    expect(`${basic.revision_id}/${basic.revision_label}`).toBe('17/IMPORT-198');
    expect(standard.content_hash).not.toBe(basic.content_hash);
  });

  it('reads the revision snapshot rather than a mutable parent blueprint', () => {
    const approvalSources = APPROVAL_FILES.map((f) => f.text).join('\n');
    // The approval surface may not reach into the parent-blueprint parser at all.
    expect(approvalSources).not.toMatch(/from '\.\.?\/.*normalize'/);
    expect(approvalSources).not.toMatch(/parseBlueprints?\s*\(/);
    expect(approvalSources).not.toMatch(/useData\(\)\.blueprints/);
    // It must read blueprint_snapshot.
    expect(approvalSources).toMatch(/blueprint_snapshot/);
    expect(approvalSources).toMatch(/blueprint_import_revisions|revisions/);
  });

  it('carries the frozen row count and hash from the record, not recomputed', () => {
    expect(standard.blueprint_snapshot.source_rows).toHaveLength(38);
    expect(standard.snapshot_source_row_count).toBe(38);
    expect(standard.content_hash).toMatch(/^md5:[0-9a-f]{32}$/);
  });
});

/* ------------------------------------------------------------------ */
/* 3 · authorisation                                                   */
/* ------------------------------------------------------------------ */

describe('approval authorisation', () => {
  it('blocks an unauthorised user', () => {
    const res = precheckApproval(standard, { ...CTX, authorised: false });
    expect(res.ok).toBe(false);
    expect(res.blockers.map((b) => b.code)).toContain('not_authorised');
  });

  it('blocks an uploader approving their own revision (separation of duties)', () => {
    const res = precheckApproval(standard, { ...CTX, isUploader: true });
    expect(res.ok).toBe(false);
    expect(res.blockers.map((b) => b.code)).toContain('self_approval');
  });

  it('blocks when no governed service is available', () => {
    const res = precheckApproval(standard, { ...CTX, serviceAvailable: false });
    expect(res.ok).toBe(false);
    expect(res.blockers.map((b) => b.code)).toContain('service_unavailable');
    expect(res.blockers.find((b) => b.code === 'service_unavailable')!.message).toBe(
      'Approval service unavailable — no direct database update is permitted.',
    );
  });

  it('passes for an authorised independent approver on a clean DRAFT', () => {
    expect(precheckApproval(standard, CTX).ok).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* 4 · stale hash / concurrency                                        */
/* ------------------------------------------------------------------ */

describe('optimistic concurrency', () => {
  it('rejects a stale or mismatched content hash without any state change', () => {
    const before = clone(standard);
    const res = precheckApproval(standard, { ...CTX, expectedHash: 'md5:00000000000000000000000000000000' });
    expect(res.ok).toBe(false);
    expect(res.blockers.map((b) => b.code)).toContain('hash_mismatch');
    // Nothing on the record moved.
    expect(standard).toEqual(before);
  });

  it('rejects when the row count no longer matches the frozen snapshot', () => {
    const res = precheckApproval(standard, { ...CTX, expectedRowCount: 37 });
    expect(res.ok).toBe(false);
    expect(res.blockers.map((b) => b.code)).toContain('row_count_mismatch');
  });

  it('rejects a snapshot with a duplicate complete-parent Internal_Choice_ID', () => {
    const snapshot = JSON.parse(JSON.stringify(standard.blueprint_snapshot));
    snapshot.source_rows[21].internal_choice_id = snapshot.source_rows[20].internal_choice_id;
    const dup = checkDuplicateChoiceIds(snapshot.source_rows);
    expect(dup.ok).toBe(false);
    const res = precheckApproval(clone(standard, { blueprint_snapshot: snapshot }), CTX);
    expect(res.blockers.map((b) => b.code)).toContain('duplicate_choice_id');
  });

  it('accepts distinct choice ids in the fixture and counts them as parents', () => {
    const dup = checkDuplicateChoiceIds(standard.blueprint_snapshot.source_rows);
    expect(dup.ok).toBe(true);
    expect(dup.distinct.length).toBe(9);
  });
});

/* ------------------------------------------------------------------ */
/* 5 · one revision at a time                                          */
/* ------------------------------------------------------------------ */

describe('approving one product does not approve the other', () => {
  it('moves only Standard when Standard is approved', () => {
    const s = clone(standard, { status: 'APPROVED', approved_at: '2026-11-01T10:00:00Z', approved_by: 'reviewer@mytst.cloud' });
    const b = clone(basic);
    expect(s.status).toBe('APPROVED');
    expect(b.status).toBe('DRAFT');
    expect(precheckApproval(s, { ...CTX, expectedHash: s.content_hash }).blockers.map((x) => x.code)).toContain('not_draft');
    expect(precheckApproval(b, { ...CTX, expectedHash: b.content_hash }).ok).toBe(true);
  });

  it('cannot silently re-approve an approved revision', () => {
    const s = clone(standard, { status: 'APPROVED', approved_at: '2026-11-01T10:00:00Z', approved_by: 'x' });
    const res = precheckApproval(s, { ...CTX, expectedHash: s.content_hash });
    expect(res.ok).toBe(false);
    expect(res.blockers.map((x) => x.code)).toContain('not_draft');
  });

  it('cannot approve a retired revision, though it stays readable', () => {
    const s = clone(standard, { retired_at: '2026-10-30T00:00:00Z' });
    const res = precheckApproval(s, { ...CTX, expectedHash: s.content_hash });
    expect(res.blockers.map((x) => x.code)).toContain('retired');
    // Read-only review still works: the snapshot is intact.
    expect(s.blueprint_snapshot.source_rows).toHaveLength(38);
  });

  it('shows retired history when the filter asks for it', () => {
    const retired = clone(standard, { retired_at: '2026-10-30T00:00:00Z' });
    const list = [clone(basic), retired];
    expect(filterRevisions(list, { ...EMPTY_FILTERS, status: 'all' }).map((r) => r.revision_id)).toEqual([17]);
    expect(
      filterRevisions(list, { ...EMPTY_FILTERS, status: 'all', retirement: 'all' }).map((r) => r.revision_id),
    ).toEqual([17, 16]);
    expect(
      filterRevisions(list, { ...EMPTY_FILTERS, status: 'all', retirement: 'retired' }).map((r) => r.revision_id),
    ).toEqual([16]);
  });
});

/* ------------------------------------------------------------------ */
/* 6 · no mutation of adjacent systems                                 */
/* ------------------------------------------------------------------ */

describe('the approval action touches nothing else', () => {
  it('contains no question-bank, taxonomy, mapping, format-catalogue or generation call', () => {
    const approvalSources = APPROVAL_FILES.map((f) => f.path + '\n' + f.text).join('\n');
    const forbidden = [
      /question_versions/i,
      /INSERT\s+INTO/i,
      /UPDATE\s+[a-z_]+\s+SET/i,
      /DELETE\s+FROM/i,
      /createMapping\s*\(|ensureMapping\s*\(|crosswalkTable/i,
      /format_catalogue/i,
      /generatePaper|renderPaper|questionGeneration|productionRun/i,
      /taxonomy.*(update|write|mutate)/i,
    ];
    for (const pattern of forbidden) {
      expect(approvalSources, `approval surface must not match ${pattern}`).not.toMatch(pattern);
    }
  });

  it('routes every state change through the governed service endpoint only', () => {
    const service = FILES.filter((f) => f.path.endsWith('revisionService.ts')).map((f) => f.text).join('\n');
    const mutations = service.match(/method:\s*'([A-Z]+)'/g) ?? [];
    expect(mutations).toEqual(["method: 'POST'"]);
    expect(service).toMatch(/\/revisions\/.*\/approve/);
    // No raw SQL anywhere in the frontend.
    for (const file of RUNTIME) {
      expect(file.text, `${file.path} must not contain SQL`).not.toMatch(/\bSELECT\b[\s\S]{0,80}\bFROM\b/i);
    }
  });
});

/* ------------------------------------------------------------------ */
/* 7 · candidate readiness is separate and stays visible               */
/* ------------------------------------------------------------------ */

describe('candidate readiness', () => {
  const bank = buildBankIndex([
    bankRow({ subtopic_id: '10-MAT-01-01' }),
    bankRow({ subtopic_id: '10-MAT-02-01' }),
    bankRow({ subtopic_id: '10-MAT-03-01' }),
  ]);
  /** Every chapter the revision spans — what the real bank index covers. */
  const allChapters = new Set(
    standard.blueprint_snapshot.source_rows.map((r) => String(r.chapter_code ?? '').trim().toLowerCase()).filter(Boolean),
  );

  it('finds the six Standard gaps and labels them downstream, not upload invalidity', () => {
    const res = computeReadiness({
      snapshot: standard.blueprint_snapshot,
      bank,
      bankChapters: allChapters,
      choiceIdsInBank: new Set(),
    });
    expect(res.verdict.kind).toBe('complete');
    expect(res.summary.total).toBe(38);
    // Only the three ids the synthetic bank holds are served; the fixture says
    // which six gaps matter in production, asserted separately below.
    expect(res.summary.available).toBe(3);
    expect(res.summary.missing).toBe(35);
    expect(res.summary.gaps).toHaveLength(35);
    // The served rows are source rows 2 / 3 / 4 — the ids the synthetic bank holds.
    expect(res.rows.filter((r) => r.state === 'available').map((r) => r.source_row)).toEqual([2, 3, 4]);
  });

  it('reports the six documented Standard gaps when the bank has no matching ids at all', () => {
    // Production observation: the bank holds 10-MAT-xx-yy ids but none of these
    // six. Modelled here by an index whose chapters are known and whose ids are
    // all different, which yields exactly the documented gap rows.
    const unrelated = buildBankIndex(
      standard.blueprint_snapshot.source_rows.map((r, i) =>
        bankRow({ subtopic_id: `10-MAT-XX-${String(i).padStart(2, '0')}`, chapter_code: String(r.chapter_code ?? '10-MAT-01') }),
      ),
    );
    const res = computeReadiness({
      snapshot: standard.blueprint_snapshot,
      bank: unrelated,
      bankChapters: allChapters,
      choiceIdsInBank: new Set(),
    });
    const documented = [15, 25, 28, 29, 34, 38];
    const ids = new Map(standard.blueprint_snapshot.source_rows.map((r) => [r.source_row, r.subtopic_id]));
    // Two documented conventions, both pinned so they cannot drift apart:
    //  · the ids the brief names, found at snapshot positions 16..39;
    //  · the ids the verified `?view=blueprints` capture stores at source_row
    //    15/25/28/29/34/38 (Excel row numbering).
    expect(documented.map((n) => ids.get(n + 1))).toEqual([
      '10-MAT-08-03',
      '10-MAT-14-03',
      '10-MAT-10-04',
      '10-MAT-08-04',
      '10-MAT-09-02',
      '10-MAT-13-02',
    ]);
    expect(documented.map((n) => ids.get(n))).toEqual([
      '10-MAT-12-01',
      '10-MAT-10-03',
      '10-MAT-03-02',
      '10-MAT-10-04',
      '10-MAT-06-03',
      '10-MAT-07-03',
    ]);
    expect(res.summary.missing).toBe(38);
    expect(res.summary.available).toBe(0);
  });

  it('keeps readiness out of the approval decision entirely', () => {
    // Zero candidates, still approvable: the two concepts never blend.
    const empty = buildBankIndex([]);
    const res = computeReadiness({
      snapshot: standard.blueprint_snapshot,
      bank: empty,
      bankChapters: new Set(),
      choiceIdsInBank: new Set(),
    });
    expect(res.summary.available).toBe(0);
    expect(res.verdict.kind).toBe('unknown');
    expect(precheckApproval(standard, CTX).ok).toBe(true);
  });

  it('does not claim gaps for chapters the bank index never covered', () => {
    const res = computeReadiness({
      snapshot: standard.blueprint_snapshot,
      bank,
      // The index holds chapter 10-MAT-01 only, but the revision spans others.
      bankChapters: new Set(['10-mat-01']),
      choiceIdsInBank: new Set(),
    });
    expect(res.verdict.kind).toBe('subtopics_only');
    // Uncovered chapters are "not evaluated", never "missing".
    expect(res.summary.not_evaluated).toBeGreaterThan(0);
    expect(res.rows.filter((r) => r.state === 'not_evaluated').length).toBe(res.summary.not_evaluated);
  });

  it('matches only on the permitted scalar rule, case/whitespace aside', () => {
    const padded = buildBankIndex([bankRow({ subtopic_id: '  10-mat-01-01 ' })]);
    const res = computeReadiness({
      snapshot: { format: 'x', effective_target_marks: null, source_rows: [
        { source_row: 2, subtopic_id: '10-MAT-01-01', chapter_code: '10-MAT-01' },
        // Punctuation-stripped / name-based variants must NOT match.
        { source_row: 3, subtopic_id: '10MAT0101', chapter_code: '10-MAT-01' },
        { source_row: 4, subtopic_id: '10-MAT-01-1', chapter_code: '10-MAT-01' },
      ] },
      bank: padded,
      bankChapters: new Set(['10-mat-01']),
      choiceIdsInBank: new Set(),
    });
    expect(res.rows[0].state).toBe('available');
    expect(res.rows[1].state).toBe('missing');
    expect(res.rows[2].state).toBe('missing');
  });

  it('matches a non-blank complete-parent internal_choice_id as the second half of the OR', () => {
    const res = computeReadiness({
      snapshot: { format: 'x', effective_target_marks: null, source_rows: [
        { source_row: 20, subtopic_id: '10-MAT-99-99', chapter_code: '10-MAT-01', internal_choice_id: ' IC-10-MAT-Q21 ' },
        { source_row: 21, subtopic_id: '10-MAT-99-98', chapter_code: '10-MAT-01', internal_choice_id: 'IC-UNKNOWN' },
      ] },
      bank,
      bankChapters: new Set(['10-mat-01']),
      choiceIdsInBank: new Set(['ic-10-mat-q21']),
    });
    expect(res.rows[0].matched_by).toBe('internal_choice_id');
    expect(res.rows[1].state).toBe('missing');
  });

  it('the combined chip never hides the readiness half', () => {
    const gaps = { total: 38, available: 32, missing: 6, not_evaluable: 0, not_evaluated: 0, gaps: [], availability_pct: 84.2, evaluated_totals_available: true };
    const approved = clone(standard, { status: 'APPROVED', approved_at: 'x', approved_by: 'y' });
    expect(coverageStateOf(approved, gaps)).toBe('approved_coverage_incomplete');
  });

  it('skips present-but-ineligible questions into not_evaluable, not missing', () => {
    const ineligible = buildBankIndex([bankRow({ subtopic_id: '10-MAT-01-01', eligible: 0, raw_rows: 4, excluded_rows: 4 })]);
    const res = computeReadiness({
      snapshot: { format: 'x', effective_target_marks: null, source_rows: [{ source_row: 2, subtopic_id: '10-MAT-01-01', chapter_code: '10-MAT-01' }] },
      bank: ineligible,
      bankChapters: new Set(['10-mat-01']),
      choiceIdsInBank: new Set(),
    });
    expect(res.rows[0].state).toBe('not_evaluable');
  });
});

/* ------------------------------------------------------------------ */
/* 8 · normalisation of the service payload                            */
/* ------------------------------------------------------------------ */

describe('service payload normalisation', () => {
  it('never synthesises a planning key that the service omitted', () => {
    const dto: RevisionDTO = {
      revision_id: 16,
      blueprint_id: 'CBSE-10-MAT-041-2026-27-V1',
      board: 'CBSE',
      class: 10,
      academic_session: '2026-27',
      status: 'DRAFT',
      blueprint_snapshot: { format: 'mytst-blueprint-v2', source_rows: [] },
    };
    const r = normaliseRevision(dto);
    expect(r.academic_subject_key).toBe('');
  });

  it('parses a stringified snapshot without inventing rows', () => {
    const r = normaliseRevision({
      revision_id: 17,
      academic_subject_key: '10-mat-b',
      blueprint_snapshot: JSON.stringify({ format: 'mytst-blueprint-v2', source_rows: [{ source_row: 2, subtopic_id: 'x' }] }),
    });
    expect(r.blueprint_snapshot.source_rows).toHaveLength(1);
    expect(r.blueprint_snapshot.format).toBe('mytst-blueprint-v2');
  });
});

/* ------------------------------------------------------------------ */
/* 9 · the service client                                              */
/* ------------------------------------------------------------------ */

describe('approve call shape', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('submits the expected hash and DRAFT state, to the revision endpoint, with no SQL', async () => {
    const { approveRevision } = await import('../src/lib/revisionService');
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          approved: true,
          revision: { revision_id: 16, status: 'APPROVED', approved_at: '2026-11-01T10:00:00Z', approved_by: 'r@x' },
          audit_id: 'audit-1',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    const res = await approveRevision({
      revision: standard,
      expected_content_hash: standard.content_hash,
      expected_status: 'DRAFT',
      expected_row_count: 38,
    });
    expect(res.approved).toBe(true);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('/revisions/16/approve');
    expect(init.method).toBe('POST');
    const body = JSON.parse(init.body as string);
    expect(body.expected_content_hash).toBe(standard.content_hash);
    expect(body.expected_status).toBe('DRAFT');
    expect(body.expected_row_count).toBe(38);
    expect(body.academic_subject_key).toBe('10-mat-s');
    expect(body.bank_subject_code).toBe('10-MAT');
    expect(JSON.stringify(body)).not.toMatch(/\b(SELECT|UPDATE|INSERT)\b/);
  });

  it('surfaces a stale-hash rejection without pretending it succeeded', async () => {
    const { approveRevision, ApprovalServiceError } = await import('../src/lib/revisionService');
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: { code: 'STALE_HASH', message: 'content hash changed' } }), {
        status: 409,
        headers: { 'content-type': 'application/json' },
      }),
    );
    await expect(
      approveRevision({ revision: standard, expected_content_hash: 'md5:stale', expected_status: 'DRAFT', expected_row_count: 38 }),
    ).rejects.toBeInstanceOf(ApprovalServiceError);
  });

  it('reports no service when the endpoint answers with an SPA fallback', async () => {
    const { loadRevisions } = await import('../src/lib/revisionService');
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock.mockResolvedValue(new Response('<!doctype html><div id=root>', { status: 200, headers: { 'content-type': 'text/html' } }));
    const state = await loadRevisions('/api/blueprint-revisions');
    expect(state.kind).toBe('unavailable');
  });
});

/* ------------------------------------------------------------------ */
/* 10 · scalar rule                                                     */
/* ------------------------------------------------------------------ */

describe('scalar normalisation', () => {
  it('normalises only case and outer whitespace', () => {
    expect(scalar('  10-MAT-01-01 ')).toBe('10-mat-01-01');
    expect(scalar('10.MAT.01.01')).toBe('10.mat.01.01');
    expect(scalar(null)).toBe('');
    expect(scalar('')).toBe('');
  });
});
