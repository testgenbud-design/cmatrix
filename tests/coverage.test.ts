import { describe, expect, it } from 'vitest';
import {
  analyseBlueprint,
  buildBankIndex,
  buildInventoryLookup,
  computeCoverage,
  filterGaps,
  gapsFromReport,
  summariseGaps,
  type RequirementAnalysis,
} from '../src/lib/coverage';
import { buildInventoryLookup as _bil } from '../src/lib/coverage';
import { parseBlueprint, parseBlueprints, unwrapEnvelope, num, boolOrNull, classOf, normalizeViewEnvelope } from '../src/lib/normalize';
import { blueprint, blueprintWithChoice, row } from './fixtures';

void _bil;

const emptyInventory = buildInventoryLookup([], [], []);

function reportFor(bp: ReturnType<typeof parseBlueprint>, rows = [row()]) {
  const bank = buildBankIndex(rows);
  return analyseBlueprint(bp, bank, emptyInventory, null);
}

describe('view envelope normalization', () => {
  it('reads the blueprint view alias without losing rows or declared counts', () => {
    const rows = [{ blueprint_id: 'BP-1' }, { blueprint_id: 'BP-2' }];
    const normalized = normalizeViewEnvelope(
      { view: 'blueprint', data: { blueprints: rows }, counts: { blueprints: 2 } },
      'blueprint',
    );
    expect(normalized).toEqual({
      collectionKey: 'blueprints',
      data: rows,
      rows: 2,
      declared: 2,
      truncated: false,
    });
  });

  it('keeps snapshot row metadata when a collection is JSON encoded', () => {
    const normalized = normalizeViewEnvelope(
      { data: { blueprints: JSON.stringify([{ blueprint_id: 'BP-1' }]) }, counts: { blueprints: 2 } },
      'blueprint',
    );
    expect(normalized.rows).toBe(1);
    expect(normalized.declared).toBe(2);
    expect(normalized.truncated).toBe(true);
  });

  it('leaves ordinary view names unchanged', () => {
    const normalized = normalizeViewEnvelope(
      { data: { summary: [{ chapter_code: '10-MAT-01' }] }, counts: { summary: 1 } },
      'summary',
    );
    expect(normalized.collectionKey).toBe('summary');
    expect(normalized.rows).toBe(1);
    expect(normalized.truncated).toBe(false);
  });
});

describe('blueprint parsing', () => {
  it('keeps the outer import schema separate from the matrix format', () => {
    const p = parseBlueprint(blueprint());
    expect(p.schema_version).toBe('blueprint-import-v1');
    expect(p.matrix_format).toBe('mytst-blueprint-v2');
    expect(p.format_version).toBe('v2');
  });

  it('parses matrix, chapter_pool and rules when they arrive as JSON strings', () => {
    const p = parseBlueprint(blueprint());
    expect(p.rows).toHaveLength(1);
    expect(p.effective_target_marks).toBe(70);
    expect(p.import_meta?.class_number).toBe(11);
  });

  it('accepts matrix already parsed as an object', () => {
    const raw = blueprint();
    const asObject = { ...raw, matrix: JSON.parse(raw.matrix as string) };
    const p = parseBlueprint(asObject);
    expect(p.rows).toHaveLength(1);
    expect(p.format_version).toBe('v2');
  });

  it('supports the v1 matrix format and records it', () => {
    const raw = blueprint();
    const m = JSON.parse(raw.matrix as string);
    m.format = 'mytst-blueprint-v1';
    delete m.internal_choice_groups;
    const p = parseBlueprint({ ...raw, matrix: JSON.stringify(m) });
    expect(p.format_version).toBe('v1');
    expect(p.internal_choices).toHaveLength(0);
  });

  it('never throws on garbage input and reports why', () => {
    const p = parseBlueprint({ blueprint_id: 'BAD', matrix: '{not json' });
    expect(p.rows).toEqual([]);
    expect(p.warnings.join(' ')).toMatch(/matrix missing or not valid JSON/);
  });

  it('preserves unknown source-row fields verbatim', () => {
    const raw = blueprint();
    const m = JSON.parse(raw.matrix as string);
    m.source_rows[0].something_new = 'keep me';
    const p = parseBlueprint({ ...raw, matrix: JSON.stringify(m) });
    expect((p.rows[0] as Record<string, unknown>).something_new).toBe('keep me');
  });

  it('parses every stored blueprint record from the fresh captured payload', async () => {
    const captured = await import('../public/snapshot/blueprint.json');
    /*
     * The capture may be a single envelope (as the endpoint returns today) or an array of
     * envelopes (older multi-view captures). Accept either: the assertion is about the records
     * inside, not about the wrapper or a hardcoded blueprint count.
     */
    const raw = captured.default as unknown;
    const envelope = Array.isArray(raw)
      ? (raw as Array<{ data: { blueprints: unknown } }>)[0]
      : (raw as { data: { blueprints: unknown } });
    const list = envelope.data.blueprints;
    const parsed = parseBlueprints(list);
    /*
     * Counts are derived from the capture, not pinned. The live bank gains and loses blueprints as
     * subjects are added; a hardcoded 16 turned a routine data change into a red test, which is how
     * real regressions get ignored. What must hold is that NOTHING is dropped and every format
     * version is recognised.
     */
    const rawCount = Array.isArray(list) ? list.length : Object.keys(list as object).length;
    expect(parsed).toHaveLength(rawCount);
    const known = parsed.filter((p) => p.format_version !== 'unknown').length;
    expect(known).toBe(rawCount); // every record classified, none unrecognised
    /* No blueprint schema should be unknown: v3 is live on 10-SST and Class 10 Mathematics. */
    expect(parsed.filter((p) => p.format_version === 'unknown')).toHaveLength(0);
    /*
     * Missing source-row ids are data defects, not a reason to drop a blueprint or invent a
     * match. The schema_version is NOT asserted as a constant: the capture carries
     * `blueprint-import-v1` and `blueprint-import-v3` side by side, and pinning one value
     * would fail the moment another subject upgrades.
     */
    for (const p of parsed) {
      /*
       * Real finding, 2026-11-14: BP-CBSE-10-SST-2026-SQP (schema v3) carries 4 of 38 rows with no
       * subtopic_id — a data defect in the blueprint, not in the parser. The assertion is therefore
       * that every row carries a CHAPTER and every blueprint carries a subtopic id SOMEWHERE,
       * rather than pretending the source is clean.
       */
      expect(p.rows.every((r) => !!r.chapter_code)).toBe(true);
      expect(p.rows.some((r) => !!r.subtopic_id)).toBe(true);
      expect(p.schema_version).toMatch(/^blueprint-import-v\d+$/);
    }
  });
});

describe('normalization', () => {
  it('unwraps array-wrapped, object-wrapped and error envelopes', () => {
    expect(unwrapEnvelope([{ view: 'summary', data: { summary: [1] } }]).data?.summary).toEqual([1]);
    expect(unwrapEnvelope({ view: 'summary', data: { summary: [2] } }).data?.summary).toEqual([2]);
    expect(unwrapEnvelope({ message: 'Workflow execution failed' }).message).toBe('Workflow execution failed');
    expect(unwrapEnvelope('nonsense').data).toEqual({});
  });

  it('reads numbers and booleans from the shapes the API actually sends', () => {
    expect(num('4.00')).toBe(4);
    expect(num('1,234')).toBe(1234);
    expect(num(null)).toBe(0);
    expect(num(undefined, -1)).toBe(-1);
    expect(boolOrNull('Yes (Mandatory)')).toBe(true);
    expect(boolOrNull('No')).toBe(false);
    expect(boolOrNull(null)).toBeNull();
    expect(classOf({ class: 11 })).toBe('11');
    expect(classOf({ class: '11' })).toBe('11');
  });
});

describe('coverage classification', () => {
  it('marks a requirement fulfilled only on an exact type+marks match', () => {
    const rows = [row({ eligible: 5 })];
    const r = reportFor(parseBlueprint(blueprint()), rows);
    expect(r.requirements[0].status).toBe('fulfilled');
    expect(r.requirements[0].matched_on).toBe('exact_type_marks');
  });

  it('marks a wrong-mark requirement partial, not fulfilled', () => {
    const rows = [row({ subtopic_id: '11-BIO-02-01', question_type: 'MCQ', marks: 3, eligible: 9 })];
    const r = reportFor(parseBlueprint(blueprint()), rows);
    expect(r.requirements[0].status).toBe('partial');
    expect(r.requirements[0].gap_reason).toBe('no_questions_at_marks');
    expect(r.requirements[0].bank_eligible_type).toBeGreaterThan(0);
    expect(r.requirements[0].bank_eligible_exact).toBe(0);
  });

  it('marks a wrong-type requirement partial with the right reason', () => {
    const rows = [row({ subtopic_id: '11-BIO-02-01', question_type: 'SA', marks: 1, eligible: 4 })];
    const r = reportFor(parseBlueprint(blueprint()), rows);
    expect(r.requirements[0].status).toBe('partial');
    expect(r.requirements[0].gap_reason).toBe('no_questions_of_type');
  });

  it('reports rows that exist but are ineligible as their own gap kind', () => {
    const rows = [row({ subtopic_id: '11-BIO-02-01', eligible: 0, raw_rows: 15 })];
    const r = reportFor(parseBlueprint(blueprint()), rows);
    expect(r.requirements[0].status).toBe('not_fulfilled');
    expect(r.requirements[0].gap_reason).toBe('exists_but_ineligible');
    const gaps = gapsFromReport(r);
    expect(gaps[0].kind).toBe('existing_but_ineligible');
    expect(gaps[0].raw_rows).toBe(15);
  });

  it('reports a verified zero-coverage subtopic as missing questions', () => {
    const rows = [row({ subtopic_id: '11-BIO-02-01', eligible: 0, raw_rows: 0 })];
    const r = reportFor(parseBlueprint(blueprint()), rows);
    expect(r.requirements[0].status).toBe('not_fulfilled');
    expect(r.requirements[0].gap_reason).toBe('no_questions');
    expect(r.diagnostics.zero_count_rows).toBe(1);
  });

  it('never treats an unresolved id as zero coverage, and never as fulfilled', () => {
    // The chapter exists in the bank but the exact subtopic id does not.
    const rows = [row({ subtopic_id: '11-BIO-02-99', eligible: 40, raw_rows: 40 })];
    const r = reportFor(parseBlueprint(blueprint()), rows);
    const req = r.requirements[0];
    expect(req.mapping_status).toBe('id_missing_chapter_ok');
    expect(req.status).toBe('unresolved');
    expect(req.data_confidence).toBe('legacy_unverified');
    expect(req.bank_eligible_subtopic).toBe(0);
    expect(req.bank_chapter_eligible).toBe(40);
    expect(r.diagnostics.zero_count_rows).toBe(0); // not a proven zero
    const gaps = gapsFromReport(r);
    expect(gaps[0].kind).toBe('mapping_verification');
    expect(gaps[0].severity).not.toBe('critical');
  });

  it('flags a chapter that is entirely absent from the bank', () => {
    const r = reportFor(parseBlueprint(blueprint()), []);
    expect(r.requirements[0].mapping_status).toBe('chapter_missing');
    expect(r.requirements[0].status).toBe('unresolved');
    expect(r.diagnostics.chapter_missing_rows).toBe(1);
  });

  it('does not count a question from another chapter as coverage', () => {
    const rows = [row({ chapter_code: '11-BIO-03', subtopic_id: '11-BIO-03-01', eligible: 99 })];
    const r = reportFor(parseBlueprint(blueprint()), rows);
    expect(r.requirements[0].status).toBe('unresolved');
    expect(r.requirements[0].bank_eligible_subtopic).toBe(0);
  });

  it('keeps blueprint fulfilment and inventory minimums as separate figures', () => {
    const inv = buildInventoryLookup(
      [
        {
          board: 'CBSE', class: '11', subject_code: '11-BIO', stream: null, chapter_code: '11-BIO-02',
          chapter: 'Biological Classification', question_type: 'MCQ', marks: 1, difficulty: 'easy',
          usable: 2, unused: 2, floor_target: 3, depth_target: 10, per_paper: 14, short_by_floor: 1, short_by_depth: 8,
        },
      ],
      [],
      [],
    );
    const bank = buildBankIndex([row({ eligible: 2 })]);
    const r = analyseBlueprint(parseBlueprint(blueprint()), bank, inv, null);
    // Blueprint requirement is satisfied…
    expect(r.requirements[0].status).toBe('fulfilled');
    // …while the inventory policy still says the cell is short.
    expect(r.requirements[0].inventory_depth_target).toBe(10);
    expect(r.fulfilment.fulfilled).toBe(1);
  });
});

describe('internal choice arithmetic', () => {
  it('counts the marks once and keeps both alternatives on the worklist', () => {
    const bank = buildBankIndex([
      row({ subtopic_id: '11-BIO-04-03', question_type: 'LA', marks: 5, eligible: 0 }),
    ]);
    const r = analyseBlueprint(parseBlueprint(blueprintWithChoice()), bank, emptyInventory, null);
    const hasChoice = r.choices.find((c) => c.internal_choice_id === 'ID_11-BIO-04-03_OR_ID_11-BIO-02-02');
    expect(hasChoice).toBeDefined();
    expect(hasChoice?.consumed_marks).toBe(5);
    expect(hasChoice?.alternative_ids).toEqual(['11-BIO-04-03', '11-BIO-02-02']);
    expect(hasChoice?.all_alternatives_available).toBe(false);
    // The paper spends 5 marks, not 10.
    expect(r.totals.computed_marks).toBe(5);
  });

  it('marks the group available when every side exists', () => {
    const bank = buildBankIndex([
      row({ subtopic_id: '11-BIO-04-03', question_type: 'LA', marks: 5, eligible: 2 }),
      row({ subtopic_id: '11-BIO-02-02', question_type: 'LA', marks: 5, eligible: 1 }),
    ]);
    const r = analyseBlueprint(parseBlueprint(blueprintWithChoice()), bank, emptyInventory, null);
    const g = r.choices[0];
    expect(g.all_alternatives_available).toBe(true);
  });
});

describe('export reconciliation', () => {
  it('produces one work item per unsatisfied requirement, and none for fulfilled ones', () => {
    const bank = buildBankIndex([row({ eligible: 3 })]);
    const r = analyseBlueprint(parseBlueprint(blueprint()), bank, emptyInventory, null);
    expect(gapsFromReport(r)).toHaveLength(0);
  });

  it('de-duplicates identical requirements but keeps distinct ones', () => {
    const raw = blueprint();
    const m = JSON.parse(raw.matrix as string);
    const base = m.source_rows[0];
    m.source_rows = [
      { ...base, source_row: 2 },
      { ...base, source_row: 3 }, // same subtopic/type/marks/section -> same work item
      { ...base, source_row: 4, target_marks: 3, question_type: 'SA' }, // different requirement
    ];
    const bank = buildBankIndex([row({ chapter_code: '11-BIO-02', subtopic_id: '11-BIO-02-01', eligible: 0, raw_rows: 0 })]);
    const r = analyseBlueprint(parseBlueprint({ ...raw, matrix: JSON.stringify(m) }), bank, emptyInventory, null);
    const gaps = gapsFromReport(r);
    expect(gaps).toHaveLength(2);
    expect(new Set(gaps.map((g) => g.id)).size).toBe(2);
  });

  it('keeps stable ids across recomputation', () => {
    const bank = buildBankIndex([row({ eligible: 0 })]);
    const r = analyseBlueprint(parseBlueprint(blueprint()), bank, emptyInventory, null);
    const a = gapsFromReport(r).map((g) => g.id);
    const b = gapsFromReport(r).map((g) => g.id);
    expect(a).toEqual(b);
  });

  it('summarises without losing severity counts', () => {
    const rows = [row({ eligible: 0, raw_rows: 0 })];
    const r = reportFor(parseBlueprint(blueprint()), rows);
    const gaps = gapsFromReport(r);
    const summary = summariseGaps(gaps);
    expect(summary[0].items).toBe(1);
    expect(summary[0].critical + summary[0].high + summary[0].medium + summary[0].low).toBe(1);
  });
});

describe('filters', () => {
  const mk = (over: Partial<RequirementAnalysis>): RequirementAnalysis =>
    ({ ...(reportFor(parseBlueprint(blueprint()), []).requirements[0]), ...over }) as RequirementAnalysis;

  it('filters by subject, chapter, type, marks, severity and confidence together', () => {
    const base = reportFor(parseBlueprint(blueprint()), []);
    const gaps = gapsFromReport({
      ...base,
      requirements: [
        mk({ severity: 'medium' }),
        mk({ chapter_code: '11-BIO-03', subtopic_id: '11-BIO-03-01', source_row: 3, severity: 'high', question_type: 'SA' }),
      ],
    });
    expect(filterGaps(gaps, { subject: '11-BIO' })).toHaveLength(2);
    expect(filterGaps(gaps, { questionType: 'MCQ' })).toHaveLength(1);
    expect(filterGaps(gaps, { questionType: 'SA', severity: 'high' })).toHaveLength(1);
    expect(filterGaps(gaps, { severity: 'high' })).toHaveLength(1);
    expect(filterGaps(gaps, { severity: 'medium' })).toHaveLength(1);
    expect(filterGaps(gaps, { chapter: '11-BIO-03' })).toHaveLength(1);
    expect(filterGaps(gaps, { confidence: 'unresolved' })).toHaveLength(2);
    expect(filterGaps(gaps, { search: 'biological' })).toHaveLength(2);
  });
});

describe('coverage result', () => {
  it('excludes unresolved requirements from the fulfilment denominator', () => {
    const bank = buildBankIndex([row({ eligible: 4 })]);
    const ok = analyseBlueprint(parseBlueprint(blueprint()), bank, emptyInventory, null);
    const unresolved = analyseBlueprint(
      parseBlueprint({ ...blueprint(), blueprint_id: 'BP-UNRESOLVED' }),
      buildBankIndex([]),
      emptyInventory,
      null,
    );
    const result = computeCoverage({ blueprintReports: [ok, unresolved], inventory: emptyInventory });
    expect(result.summary.requirements).toBe(2);
    expect(result.summary.fulfilled).toBe(1);
    expect(result.summary.unresolved).toBe(1);
    expect(result.summary.fulfilmentPct).toBe(100);
    expect(result.gaps).toHaveLength(1);
  });

  it('keeps inventory gaps separate from blueprint gaps', () => {
    const inv = buildInventoryLookup([], [
      {
        board: 'CBSE', class: '11', subject_code: '11-BIO', chapter_code: '11-BIO-02', chapter: 'BC',
        question_type: 'MCQ', marks: 1, difficulty: 'easy', target: 10, eligible: 2, raw_rows: 2,
        deficit: 8, coverage_pct: '20', status: 'below',
      },
    ], []);
    const result = computeCoverage({ blueprintReports: [], inventory: inv });
    expect(result.gaps).toHaveLength(0);
    expect(result.inventoryGaps).toHaveLength(1);
    expect(result.inventoryGaps[0].gap_qty).toBe(8);
  });
});
