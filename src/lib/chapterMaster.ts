/**
 * The canonical chapter master, reconciled.
 *
 * `public.chapters` is the chapter master, but it is not clean:
 *
 *   - 290 rows, 277 distinct `chapter_code`s  → 13 codes appear twice
 *   - two naming conventions coexist: "Heredity" and "Chapter 8: Heredity"
 *   - 54 codes have no questions of their own; of those, 36 share a NAME with exactly one
 *     chapter that DOES have questions (a duplicate-code convention, e.g. 10-MAT-041-C01
 *     vs 10-MAT-01), 5 match two or more (because 17 bank codes are reused across several
 *     chapters), and 18 are genuinely zero-question
 *   - zero bank chapter codes are missing from the master
 *
 * WHY THIS MODULE EXISTS
 * A naive join on `chapter_code` would (a) double-count 13 chapters, and (b) report 54
 * zero-question chapters instead of 18 — a 3× overstatement of a headline gap. Both are
 * silent. So the reconciliation is explicit, every decision is recorded per row, and the
 * UI reports the reconciliation rather than showing a single confident number.
 *
 * RULES (in order, first match wins)
 *   1. EXACT        code matches a bank chapter                                        → canonical
 *   2. NAME_MATCH   code is master-only, but the normalised name matches exactly one
 *                   bank chapter                                                      → alias of that chapter
 *   3. ZERO         master-only and no unique name match                               → genuine zero-question chapter
 *   4. ORPHAN       bank code absent from the master                                    → structural defect
 *
 * Duplicate codes are resolved by preferring the row whose name matches the bank's name
 * for that code; if neither matches, the lowest `chapter_id` is canonical and the others
 * are recorded as `duplicate_code` rows that must be reviewed, never silently dropped.
 */

export interface MasterChapterRow {
  chapter_id: number | string | null;
  chapter_code: string;
  chapter_name: string | null;
  subject_id?: number | string | null;
}

export interface BankChapterRef {
  chapter_code: string;
  chapter: string | null;
  total?: number;
}

export type Reconciliation =
  | 'canonical'
  | 'alias'
  /** master-only, no bank chapter carries this name */
  | 'zero'
  /** master-only, but the name matches SEVERAL bank chapters — cannot be mapped without guessing */
  | 'ambiguous'
  /** master-only, name matches one bank chapter in a DIFFERENT class or subject — left for review */
  | 'cross_scope'
  | 'duplicate_code'
  | 'orphan';

/** A chapter code used by more than one distinct chapter name inside the bank. */
export interface BankNameCollision {
  chapter_code: string;
  names: string[];
  questions: number;
  /** true when the names differ only by punctuation/case — i.e. one chapter, two records. */
  same_chapter: boolean;
}

export interface ChapterIdentity {
  /** The code that coverage is reported under. Unique across the whole result. */
  chapter_code: string;
  /** Display name: the bank's name when known, else the master's. */
  chapter_name: string | null;
  /** The master row that supplied the identity, when any. */
  master: MasterChapterRow | null;
  /** Bank record, when the chapter has questions. */
  bank: BankChapterRef | null;
  reconciliation: Reconciliation;
  /** Master-only codes that resolve to this chapter by name. */
  aliases: string[];
  /** Extra master rows sharing this code (duplicate-code defect). */
  duplicates: MasterChapterRow[];
  /** For `ambiguous` rows only: the bank codes this name matches. Nothing is attributed to them. */
  candidates?: string[];
  /** Human explanation of the decision, shown in the UI. */
  note: string;
}

export interface MasterReconciliation {
  chapters: ChapterIdentity[];
  stats: {
    master_rows: number;
    master_distinct_codes: number;
    bank_chapters: number;
    canonical: number;
    aliases: number;
    zero_question: number;
    ambiguous: number;
    cross_scope: number;
    duplicate_codes: number;
    orphans: number;
  };
  /** Chapter codes that name more than one chapter inside the bank itself. */
  name_collisions: BankNameCollision[];
  /** Master rows that could not be used for coverage, with the reason. */
  findings: Array<{
    kind: 'duplicate_code' | 'orphan' | 'alias' | 'zero' | 'ambiguous' | 'cross_scope' | 'name_collision';
    chapter_code: string;
    detail: string;
  }>;
}

/** "Chapter 8: Heredity" → "heredity"; "Heredity" → "heredity". */
export function normalizeChapterLabel(s: unknown): string {
  return String(s ?? '')
    .toLowerCase()
    .replace(/^\s*chapter\s*\d+\s*[:\-–.]?\s*/i, '')
    .replace(/[^a-z0-9\u0900-\u097F]+/g, ' ')
    .trim();
}

/** "11-MAR-109-READ-02" → { grade: '11', subject: 'MAR' }. Used only to stop cross-scope name merges. */
export function chapterScope(code: unknown): { grade: string; subject: string } {
  const parts = String(code ?? '').split('-');
  return { grade: parts[0] ?? '', subject: parts[1] ?? '' };
}

export function reconcileChapters(
  master: MasterChapterRow[],
  bank: BankChapterRef[],
): MasterReconciliation {
  /*
   * Sum, never first-wins.
   *
   * `summary` is keyed by (chapter_code, chapter name), so 17 codes carry several rows
   * (12-ENG-10 alone has 13). Taking the last row for a code silently dropped 87 rows and
   * 2,024 questions — the same defect that was fixed in the chapter universe. Totals are
   * summed here; the first bank row supplies the display name and the bank record.
   */
  const bankByCode = new Map<string, BankChapterRef>();
  for (const b of bank) {
    const cur = bankByCode.get(b.chapter_code);
    if (!cur) {
      bankByCode.set(b.chapter_code, { ...b });
    } else {
      bankByCode.set(b.chapter_code, {
        ...cur,
        total: (cur.total ?? 0) + (b.total ?? 0),
      });
    }
  }

  // Group master rows by code so duplicates are handled once, explicitly.
  const masterByCode = new Map<string, MasterChapterRow[]>();
  for (const m of master) {
    const list = masterByCode.get(m.chapter_code) ?? [];
    list.push(m);
    masterByCode.set(m.chapter_code, list);
  }

  const chapterNames = new Map<string, string | null>();
  for (const [code, rows] of masterByCode) chapterNames.set(code, rows[0]?.chapter_name ?? null);

  // Exact matches first, so a name match can never steal a chapter that has its own code.
  const claimed = new Set<string>();
  const identities = new Map<string, ChapterIdentity>();

  for (const [code, rows] of masterByCode) {
    const b = bankByCode.get(code);
    if (!b) continue;
    const chosen = pickCanonicalRow(rows, b.chapter ?? null);
    const duplicates = rows.filter((r) => r !== chosen);
    identities.set(code, {
      chapter_code: code,
      chapter_name: b.chapter ?? chosen.chapter_name ?? null,
      master: chosen,
      bank: b,
      reconciliation: 'canonical',
      aliases: [],
      duplicates,
      note: duplicates.length
        ? `Master holds ${rows.length} rows for this code; using chapter_id ${chosen.chapter_id} (${duplicates.length} duplicate${duplicates.length === 1 ? '' : 's'} flagged).`
        : 'Code and name agree between the master and the bank.',
    });
    claimed.add(code);
  }

  const findings: MasterReconciliation['findings'] = [];
  for (const id of identities.values()) {
    for (const d of id.duplicates) {
      findings.push({
        kind: 'duplicate_code',
        chapter_code: id.chapter_code,
        detail: `chapter_id ${d.chapter_id} "${d.chapter_name}" duplicates the code of chapter_id ${(id.master as MasterChapterRow).chapter_id} "${(id.master as MasterChapterRow).chapter_name}"`,
      });
    }
  }

  // Name index over bank chapters, used only for the master-only leftovers.
  // One entry per CODE, not per row: a code reused across chapters contributes each name once,
  // and a code listed twice with the same name must not look like two candidate chapters.
  const byName = new Map<string, Set<string>>();
  for (const b of bank) {
    const key = normalizeChapterLabel(b.chapter);
    if (!key || !b.chapter_code) continue;
    const set = byName.get(key) ?? new Set<string>();
    set.add(b.chapter_code);
    byName.set(key, set);
  }

  const aliasPending: Array<{ code: string; target: string; name: string }> = [];
  const zeroPending: Array<{ code: string; row: MasterChapterRow }> = [];
  const ambiguousPending: Array<{ code: string; row: MasterChapterRow; candidates: string[] }> = [];
  const crossScopePending: Array<{ code: string; row: MasterChapterRow; target: string }> = [];

  for (const [code, rows] of masterByCode) {
    if (claimed.has(code)) continue;
    const chosen = pickCanonicalRow(rows, null);
    const key = normalizeChapterLabel(chosen.chapter_name);
    const candidates = [...(byName.get(key) ?? [])].filter((c) => claimed.has(c));
    if (candidates.length === 1) {
      // A name match is only trusted inside the same class and subject. Hindi and Marathi both
      // have "अपठित पद्यांश", and class 11 and 12 both have "पत्रलेखन" — merging those would move
      // questions between classes/subjects. Reported, not merged.
      const from = chapterScope(code);
      const to = chapterScope(candidates[0]);
      if (from.grade === to.grade && from.subject === to.subject) {
        aliasPending.push({ code, target: candidates[0], name: chosen.chapter_name ?? code });
      } else {
        crossScopePending.push({ code, row: chosen, target: candidates[0] });
      }
    } else if (candidates.length > 1) {
      // Guessing which of several same-named bank chapters this master code means would invent a
      // mapping. It is reported as `ambiguous` and excluded from zero-question claims.
      ambiguousPending.push({ code, row: chosen, candidates: candidates.sort() });
    } else {
      zeroPending.push({ code, row: chosen });
    }
  }

  for (const a of aliasPending) {
    const target = identities.get(a.target);
    if (!target) continue;
    target.aliases.push(a.code);
    findings.push({
      kind: 'alias',
      chapter_code: a.code,
      detail: `Master code ${a.code} ("${a.name}") matches the name of ${a.target} and carries no questions of its own — treated as an alias.`,
    });
  }

  for (const z of zeroPending) {
    identities.set(z.code, {
      chapter_code: z.code,
      chapter_name: z.row.chapter_name ?? null,
      master: z.row,
      bank: null,
      reconciliation: 'zero',
      aliases: [],
      duplicates: masterByCode.get(z.code)?.filter((r) => r !== z.row) ?? [],
      note: 'In the canonical master with no questions of its own and no name match anywhere in the bank.',
    });
    findings.push({
      kind: 'zero',
      chapter_code: z.code,
      detail: `"${z.row.chapter_name ?? z.code}" exists in the master and holds zero questions.`,
    });
  }

  for (const c of crossScopePending) {
    identities.set(c.code, {
      chapter_code: c.code,
      chapter_name: c.row.chapter_name ?? null,
      master: c.row,
      bank: null,
      reconciliation: 'cross_scope',
      aliases: [],
      duplicates: (masterByCode.get(c.code) ?? []).filter((r) => r !== c.row),
      candidates: [c.target],
      note: `\"${c.row.chapter_name ?? c.code}\" also names ${c.target}, but in a different class or subject. Not merged — a generic skill name, not the same chapter.`,
    });
    findings.push({
      kind: 'cross_scope',
      chapter_code: c.code,
      detail: `\"${c.row.chapter_name ?? c.code}\" (${chapterScope(c.code).grade}/${chapterScope(c.code).subject}) name-matches ${c.target} (${chapterScope(c.target).grade}/${chapterScope(c.target).subject}). Left unmapped for review.`,
    });
  }

  for (const a of ambiguousPending) {
    identities.set(a.code, {
      chapter_code: a.code,
      chapter_name: a.row.chapter_name ?? null,
      master: a.row,
      bank: null,
      reconciliation: 'ambiguous',
      aliases: [],
      duplicates: (masterByCode.get(a.code) ?? []).filter((r) => r !== a.row),
      candidates: a.candidates,
      note: `Name matches ${a.candidates.length} bank chapters (${a.candidates.join(', ')}) — mapping is not guessed; counts are not attributed.`,
    });
    findings.push({
      kind: 'ambiguous',
      chapter_code: a.code,
      detail: `"${a.row.chapter_name ?? a.code}" matches ${a.candidates.length} bank chapters by name (${a.candidates.join(', ')}). Not mapped to any of them.`,
    });
  }

  for (const b of bank) {
    if (identities.has(b.chapter_code)) continue;
    identities.set(b.chapter_code, {
      chapter_code: b.chapter_code,
      chapter_name: b.chapter,
      master: null,
      bank: b,
      reconciliation: 'orphan',
      aliases: [],
      duplicates: [],
      note: 'Questions exist for this chapter code but the canonical master has no such chapter.',
    });
    findings.push({
      kind: 'orphan',
      chapter_code: b.chapter_code,
      detail: `Bank chapter "${b.chapter ?? b.chapter_code}" is missing from the master.`,
    });
  }

  // Codes reused for several chapters inside the bank. This is a different problem from
  // the master's duplicate codes: here one *code* points at several distinct chapters, so
  // a code-keyed coverage view silently merges them. Reported, never silently joined.
  const namesByCode = new Map<string, { names: Set<string>; questions: number }>();
  for (const b of bank) {
    const cur = namesByCode.get(b.chapter_code) ?? { names: new Set<string>(), questions: 0 };
    const label = String(b.chapter ?? '').trim();
    if (label) cur.names.add(label);
    cur.questions += b.total ?? 0;
    namesByCode.set(b.chapter_code, cur);
  }
  const name_collisions: BankNameCollision[] = [...namesByCode.entries()]
    .filter(([, v]) => v.names.size > 1)
    .map(([chapter_code, v]) => {
      const names = [...v.names].sort();
      const normalised = new Set(names.map(normalizeChapterLabel));
      return {
        chapter_code,
        names,
        questions: v.questions,
        // one normalised label ⇒ same chapter recorded twice; several ⇒ genuinely different chapters
        same_chapter: normalised.size === 1,
      };
    })
    .sort((a, b) => b.names.length - a.names.length);

  for (const c of name_collisions) {
    findings.push({
      kind: 'name_collision',
      chapter_code: c.chapter_code,
      detail: c.same_chapter
        ? `${c.names.length} bank records share this code and differ only in punctuation — one chapter, ${c.questions} questions.`
        : `${c.names.length} DIFFERENT chapters share this code (${c.names.slice(0, 3).join(' / ')}${c.names.length > 3 ? ' …' : ''}) — ${c.questions} questions are merged under one code.`,
    });
  }

  const chapters = [...identities.values()].sort((a, b) => a.chapter_code.localeCompare(b.chapter_code));

  return {
    chapters,
    stats: {
      master_rows: master.length,
      master_distinct_codes: masterByCode.size,
      bank_chapters: new Set(bank.map((b) => b.chapter_code).filter(Boolean)).size,
      canonical: chapters.filter((c) => c.reconciliation === 'canonical').length,
      aliases: aliasPending.length,
      zero_question: chapters.filter((c) => c.reconciliation === 'zero').length,
      ambiguous: chapters.filter((c) => c.reconciliation === 'ambiguous').length,
      cross_scope: chapters.filter((c) => c.reconciliation === 'cross_scope').length,
      duplicate_codes: findings.filter((f) => f.kind === 'duplicate_code').length,
      orphans: chapters.filter((c) => c.reconciliation === 'orphan').length,
    },
    name_collisions,
    findings,
  };
}

/** Prefer the row whose name matches the bank's; else the lowest chapter_id. */
export function pickCanonicalRow(rows: MasterChapterRow[], bankName: string | null): MasterChapterRow {
  if (rows.length === 1) return rows[0];
  if (bankName) {
    const want = normalizeChapterLabel(bankName);
    const match = rows.find((r) => normalizeChapterLabel(r.chapter_name) === want);
    if (match) return match;
  }
  return [...rows].sort((a, b) => Number(a.chapter_id ?? 0) - Number(b.chapter_id ?? 0))[0];
}
