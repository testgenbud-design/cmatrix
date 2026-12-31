/**
 * Generation prompt engine (brief Parts 4 and 5).
 *
 * Builds a complete, ready-to-use prompt for every real deficit. The design rules, in the order the
 * brief states them:
 *
 *  - The quota is the EXACT deficit. Four questions needed means four requested. There is no
 *    "always six" anywhere in this file.
 *  - Nothing English-specific is hardcoded. Word limits, marking scheme, structural rules and
 *    curriculum boundaries come from a {@link SubjectPromptConfig}. Where a subject has no
 *    configuration, the prompt says so and instructs the author to retrieve it — it never invents
 *    a word limit or a marking pattern.
 *  - Difficulty and cognitive wording are specific to the tier AND modulated by question type, so a
 *    1-mark MCQ and a 5-mark case study do not receive the same instruction.
 *  - Output must conform to the canonical 29-column importer contract, reproduced verbatim.
 *  - Text is never truncated: {@link buildChapterPrompts} returns whole strings, and the workbook
 *    writer writes whole strings.
 */
import type { CognitiveCode, Difficulty, QuestionType } from './policy';
import { COGNITIVE_CODES, COGNITIVE_SHORT, TYPE_LABEL } from './policy';
import type { GapCell } from './sufficiency';

/**
 * The canonical importer contract, exactly as specified (29 columns).
 * Header names, order and spelling are contractual — changing them produces files the importer
 * silently rejects, so they live in one frozen array.
 */
export const IMPORTER_COLUMNS = [
  'Question ID',
  'Full Question ID',
  'Question No',
  'Subpart',
  'Question',
  'Marks',
  'Chapter',
  'Topic',
  'Difficulty',
  'Cognitive Level',
  'Question Type',
  'Answer',
  'Source Paper',
  'Quality Score',
  'Subject',
  'Subject Code',
  'Chapter Code',
  'Subtopic',
  'Subtopic ID',
  'Year',
  'Explanation',
  'Correct Answer Text',
  'Learning Outcome',
  'NCERT Keywords',
  'Numerical',
  'Diagram Required',
  'Practical Skill',
  'Source Type',
  'Internal Choice ID',
] as const;

export const IMPORTER_COLUMN_COUNT = IMPORTER_COLUMNS.length;

/** Canonical codes as stored in the database and required by the importer. */
export const CANONICAL_CODES = {
  difficulty: { easy: 'easy', medium: 'medium', hard: 'hard' } as Record<Difficulty, string>,
  cognitive: { und: 'und', appl: 'appl', anl: 'anl' } as Record<CognitiveCode, string>,
  /** Uppercase forms are what blueprints and human templates use; the importer takes lowercase. */
  cognitive_display: { und: 'UND', appl: 'APPL', anl: 'ANL' } as Record<CognitiveCode, string>,
};

/** Everything subject-specific the prompt needs. Absent values are reported, never guessed. */
export interface SubjectPromptConfig {
  subject: string;
  subject_code: string;
  board: string;
  class: string;
  /** e.g. "NCERT Class 10 Science, rationalised syllabus 2023-24". */
  curriculum_scope: string;
  /** Subject-specific exclusions (deleted syllabus, topics out of scope). Empty string = none. */
  curriculum_boundaries: string;
  /** Word limit rules per question type and marks, e.g. SA 3 marks -> "80–100 words". */
  word_limits: Partial<Record<QuestionType, Record<number, string>>>;
  /** Marking scheme convention, e.g. "1 mark per valid point, no half marks". */
  marking_scheme: Partial<Record<QuestionType, string>>;
  /** Structural rules per type: subparts allowed, internal choice, etc. */
  structural_rules: Partial<Record<QuestionType, Record<number, string>>>;
  /** Question ID convention for this subject, e.g. "{chapter_code}-{type}-{nnn}". */
  question_id_convention: string;
  /** Source type the pipeline should stamp on generated rows. */
  source_type: string;
  /** Accessibility requirements applicable to this subject. */
  accessibility: string;
}

export const DEFAULT_PROMPT_CONFIG: SubjectPromptConfig = {
  subject: 'Unspecified subject',
  subject_code: '',
  board: 'CBSE',
  class: '',
  curriculum_scope: 'Not configured for this subject.',
  curriculum_boundaries: 'Not configured for this subject.',
  word_limits: {},
  marking_scheme: {},
  structural_rules: {},
  question_id_convention: '{chapter_code}-{question_type}-{sequence}',
  source_type: 'ai-generated',
  accessibility: 'Plain-language question stems; no reliance on colour or visual layout.',
};

/**
 * Build a SubjectPromptConfig from the authored blueprint rows.
 *
 * The blueprint's `structural_rules` are keyed `TYPE|marks` and hold the actual assessment-design
 * instruction for that pair (marking split, subpart breakdown, choice rules). We hand the relevant
 * one to the prompt verbatim — this is what makes the prompt specific rather than generic, and it
 * means no word limit or marking pattern is ever invented by this codebase.
 */
export function subjectConfigFromEvidence(
  subjectCode: string,
  evidenceSubject:
    | {
        blueprint_id?: string;
        paper_marks?: number | null;
        structural_rules?: Record<string, string[]>;
        word_limits?: Record<string, string>;
        marking_schemes?: Record<string, string>;
      }
    | undefined,
  base: { subject: string; class: string; board?: string; curriculum_scope?: string; curriculum_boundaries?: string },
): SubjectPromptConfig {
  const cfg: SubjectPromptConfig = {
    ...DEFAULT_PROMPT_CONFIG,
    subject: base.subject,
    subject_code: subjectCode,
    class: base.class,
    board: base.board ?? 'CBSE',
    curriculum_scope: base.curriculum_scope ?? DEFAULT_PROMPT_CONFIG.curriculum_scope,
    curriculum_boundaries: base.curriculum_boundaries ?? DEFAULT_PROMPT_CONFIG.curriculum_boundaries,
  };
  if (!evidenceSubject) return cfg;

  if (evidenceSubject.paper_marks) {
    cfg.curriculum_scope = `${cfg.curriculum_scope} Blueprint ${evidenceSubject.blueprint_id ?? ''} is a ${evidenceSubject.paper_marks}-mark paper.`;
  }
  for (const [key, rules] of Object.entries(evidenceSubject.structural_rules ?? {})) {
    const [type, marksRaw] = key.split('|');
    const marks = Number(marksRaw);
    if (!rules?.length || !type || Number.isNaN(marks)) continue;
    const t = type as QuestionType;
    cfg.structural_rules[t] = { ...(cfg.structural_rules[t] ?? {}), [marks]: rules.join(' ') };
  }
  for (const [key, limit] of Object.entries(evidenceSubject.word_limits ?? {})) {
    const [type, marksRaw] = key.split('|');
    const marks = Number(marksRaw);
    if (!type || Number.isNaN(marks)) continue;
    const t = type as QuestionType;
    cfg.word_limits[t] = { ...(cfg.word_limits[t] ?? {}), [marks]: limit };
  }
  for (const [key, scheme] of Object.entries(evidenceSubject.marking_schemes ?? {})) {
    const [type, marksRaw] = key.split('|');
    const t = type as QuestionType;
    const marks = Number(marksRaw);
    if (!type || Number.isNaN(marks)) continue;
    cfg.marking_scheme[t] = scheme;
  }
  return cfg;
}

/* ------------------------------------------------------------------ tier wording */

/**
 * Difficulty descriptors, deliberately concrete and distinct. The brief warns that difficulty must
 * not be faked with complicated language, so each tier names the reasoning demand, not the prose.
 */
const DIFFICULTY_GUIDANCE: Record<Difficulty, { demand: string; must: string[]; mustNot: string[] }> = {
  easy: {
    demand: 'Foundational recall and direct conceptual understanding.',
    must: [
      'Test a single concept drawn from the named subtopic.',
      'Use direct, unambiguous wording a student can answer in one step.',
      'Answer should be reachable from the prescribed textbook content alone.',
    ],
    mustNot: [
      'Do not require combining two concepts.',
      'Do not disguise a two-step problem as easy by simplifying its language.',
    ],
  },
  medium: {
    demand: 'Application of concepts and two-step reasoning.',
    must: [
      'Require the student to apply a principle, method or procedure to a described situation.',
      'Require at least two reasoning steps, or an indirect inference from given information.',
      'Connect two related concepts from the same chapter where natural.',
    ],
    mustNot: ['Do not make the question longer to make it harder.', 'Do not require multi-chapter synthesis.'],
  },
  hard: {
    demand: 'Higher-order thinking: complex application, analysis and evaluation.',
    must: [
      'Require multi-step or multi-concept reasoning, or evaluation of competing explanations.',
      'Require the student to justify, compare, or infer beyond direct recall.',
      'Remain solvable from the prescribed syllabus — difficulty comes from reasoning, not from obscure facts.',
    ],
    mustNot: [
      'Do not achieve difficulty by adding uncommon vocabulary or convoluted phrasing.',
      'Do not introduce content outside the named curriculum scope.',
    ],
  },
};

/** Cognitive descriptors, per the brief's Part 4.3, sharpened by what the level actually demands. */
const COGNITIVE_GUIDANCE: Record<CognitiveCode, { label: string; demand: string; must: string[]; mustNot: string[] }> = {
  und: {
    label: 'Understanding',
    demand: 'Comprehension, interpretation and explanation of concepts.',
    must: [
      'Ask the student to explain, describe, interpret or state relationships between ideas.',
      'The answer must demonstrate grasp of meaning, not recall of a phrase.',
    ],
    mustNot: [
      'Do not label a recall question as Understanding merely because its stem says "explain".',
    ],
  },
  appl: {
    label: 'Application',
    demand: 'Applying learned principles, methods and concepts to situations.',
    must: [
      'Place the concept in a concrete situation, data set or procedure the student must work through.',
      'The student must transfer a learned method rather than reproduce a stated answer.',
    ],
    mustNot: [
      'Do not label a textbook-definition question as Application because it mentions a real-world object.',
    ],
  },
  anl: {
    label: 'Analysis and Evaluation',
    demand: 'Analytical reasoning, interpretation of complex information, comparison and judgement.',
    must: [
      'Require the student to break information into parts, compare, infer causes, or judge a claim.',
      'The answer must depend on reasoning about relationships, not on retrieving a fact.',
    ],
    mustNot: [
      'Do not label a question Analysis just because the stem uses "analyse" or "evaluate". Classify by the actual demand.',
    ],
  },
};

/**
 * How a difficulty tier expresses itself for a given question type. Without this the same wording
 * would be asked of a 1-mark MCQ and a 5-mark case study.
 */
const TYPE_DIFFICULTY_MODULATION: Record<QuestionType, Partial<Record<Difficulty, string>>> = {
  MCQ: {
    easy: 'Four plausible options with one unambiguous correct key; distractors reflect common misconceptions, not obvious throwaways.',
    medium: 'Four options where the correct key requires an inference step; distractors are results of the most likely intermediate errors.',
    hard: 'Four options requiring multi-step reasoning or evaluation; distractors must be defensible errors, not absurdities.',
  },
  A_R: {
    easy: 'Statement I and Statement II directly restate prescribed content; the relation between them is a single, clear link.',
    medium: 'Assertion and reason require the student to establish the relationship, not just verify each statement independently.',
    hard: 'Assertion and reason involve a non-obvious causal or logical link; a plausible but incorrect relation must be offered as a distractor.',
  },
  VSA: {
    easy: 'Answerable in one word, phrase or figure; single fact or definition.',
    medium: 'Answerable in one or two sentences; requires a brief inference or unit-aware result.',
    hard: 'Answerable in one or two sentences but requires a non-obvious deduction; full reasoning not required, the key insight is.',
  },
  SA: {
    easy: 'Two to three marking points drawn directly from prescribed content.',
    medium: 'Requires applying a concept to the given situation across two to three marking points.',
    hard: 'Requires comparison, justification or inference across three marking points.',
  },
  C_S: {
    easy: 'Short case or passage with directly retrievable answers; subparts test comprehension in sequence.',
    medium: 'Case requires applying concepts to an unfamiliar but analogous situation across subparts.',
    hard: 'Case presents data or a scenario requiring analysis, inference and judgement across subparts.',
  },
  LA: {
    easy: 'Structured multi-part answer over prescribed content; marks allocated per part in the stem.',
    medium: 'Requires sustained application and reasoning across parts, with at least one part requiring transfer.',
    hard: 'Requires extended multi-concept reasoning, evaluation or design, with marks allocated per part in the stem.',
  },
};

/* ------------------------------------------------------------------ prompt builder */

export interface PromptInputs {
  cell: GapCell;
  topic: string | null;
  subtopic: string | null;
  subtopic_id: string | null;
  /** The chapter's curriculum unit, when the blueprint supplies one. */
  curriculum_unit?: string | null;
  learning_outcomes?: string[];
  config: SubjectPromptConfig;
  /** Existing approved questions in this cell, quoted so the model can avoid duplicating them. */
  existing_samples?: string[];
}

/** The exact quota. Never a default, never rounded up. */
export function quotaFor(cell: GapCell): number {
  return cell.remaining_deficit ?? 0;
}


/**
 * What cognitive mix a generation batch must cover.
 *
 * The specification is explicit: the floor is counted once per type × difficulty, and cognitive
 * typology identifies *distribution gaps within* that inventory. So this never multiplies the quota.
 * It states, for a batch of N questions, how the canonical levels should be represented — using the
 * taxonomy already in the database (und / appl / anl), never an invented one.
 *
 * When a cell already holds approved questions the mix is derived from what is missing: a cell with
 * 10 questions all at UND is told to spread across APPL and ANL, whereas an empty cell is told to
 * cover all three because there is nothing to displace.
 */
export function requiredCognitiveMix(cell: GapCell): { line: string; detail: string } {
  const present = cell.cognitive_distribution ?? {};
  const levels = COGNITIVE_CODES;
  const covered = levels.filter((c) => (present[c] ?? 0) > 0);
  const missing = levels.filter((c) => (present[c] ?? 0) === 0);

  if (covered.length === 0) {
    return {
      line: `all ${levels.length} canonical levels — ${levels.map((c) => `${COGNITIVE_SHORT[c]} (${CANONICAL_CODES.cognitive[c]})`).join(', ')}`,
      detail: `This cell holds no approved ${cell.difficulty} questions, so every level is missing. Spread the batch across all three rather than writing it all at one level.`,
    };
  }

  if (missing.length === 0) {
    return {
      line: `all ${levels.length} levels are already represented — ${levels
        .map((c) => `${COGNITIVE_SHORT[c]} ${present[c]}`)
        .join(', ')}`,
      detail: `Every canonical level is present at this difficulty. Keep the existing proportions rather than concentrating the batch in one band.`,
    };
  }

  return {
    line: `prioritise the ${missing.length} missing level${missing.length === 1 ? '' : 's'} — ${missing
      .map((c) => `${COGNITIVE_SHORT[c]} (${CANONICAL_CODES.cognitive[c]})`)
      .join(', ')}; already present: ${covered.map((c) => `${COGNITIVE_SHORT[c]} ${present[c]}`).join(', ')}`,
    detail: `The distribution gap at this cell is cognitive, not numeric: the level${missing.length === 1 ? '' : 's'} above carry no approved question yet. Covering them is how the batch closes the gap without inflating the requirement.`,
  };
}

/** One-line statement of what the approved questions at this cell actually are, cognitively. */
export function distributionLine(cell: GapCell): string {
  const present = cell.cognitive_distribution ?? {};
  const parts = COGNITIVE_CODES.filter((c) => (present[c] ?? 0) > 0).map(
    (c) => `${COGNITIVE_SHORT[c]} ${present[c]}`,
  );
  if (parts.length === 0) return 'none — no approved questions at this difficulty yet';
  const sum = parts.length ? Object.values(present).reduce((a, b) => a + (b ?? 0), 0) : 0;
  return `${parts.join(', ')} (${sum} approved)`;
}

function bullet(lines: string[]): string {
  return lines.map((l) => `- ${l}`).join('\n');
}

/**
 * Build the prompt for one gap. Returns a complete string — the workbook writes it whole and the
 * UI shows it whole.
 */
export function buildGapPrompt(input: PromptInputs): string {
  const { cell, config } = input;
  const quota = quotaFor(cell);
  const diff = DIFFICULTY_GUIDANCE[cell.difficulty];
  /*
   * The cell grain is type × difficulty. Cognitive level is not a quota here — it is a
   * distribution requirement over the batch, exactly as the spec says: the floor is counted once,
   * and cognitive typology identifies distribution gaps within it.
   */
  const cogMix = requiredCognitiveMix(cell);
  const modulation = TYPE_DIFFICULTY_MODULATION[cell.question_type]?.[cell.difficulty];

  const wordLimit = config.word_limits[cell.question_type]?.[cell.marks];
  const marking = config.marking_scheme[cell.question_type];
  const structural = config.structural_rules[cell.question_type]?.[cell.marks];

  const curriculum = [
    `- Board: ${config.board}`,
    `- Class: ${config.class || 'Not configured'}`,
    `- Subject: ${config.subject}`,
    `- Subject code: ${config.subject_code || 'Not configured'}`,
    `- Chapter name: ${cell.chapter ?? 'Not recorded in the database'}`,
    `- Chapter code: ${cell.chapter_code}`,
    `- Topic: ${input.topic ?? 'Not recorded — treat the chapter as the topic'}`,
    `- Subtopic: ${input.subtopic ?? 'Not recorded'}`,
    `- Subtopic ID: ${input.subtopic_id ?? 'Not recorded'}`,
    `- Curriculum unit: ${input.curriculum_unit ?? 'Not recorded for this chapter'}`,
    `- Curriculum scope: ${config.curriculum_scope}`,
    `- Active curriculum boundaries: ${config.curriculum_boundaries}`,
  ];

  const outcomes =
    input.learning_outcomes && input.learning_outcomes.length > 0
      ? bullet(input.learning_outcomes)
      : '- Not recorded in the database for this chapter. Derive only from the prescribed chapter content and state which outcome each question serves.';

  const assessment = [
    `- Question type: ${cell.question_type} (${TYPE_LABEL[cell.question_type]})`,
    `- Canonical question type code: ${cell.question_type}`,
    `- Marks per question: ${cell.marks}`,
    `- Cognitive coverage required across the batch: ${cogMix.line}`,
    `- Difficulty: ${cell.difficulty} (canonical code: ${CANONICAL_CODES.difficulty[cell.difficulty]})`,
    `- EXACT number of questions required: ${quota}`,
    `- Examination requirement: CEILING(20 / ${cell.marks}) = ${cell.exam_requirement ?? 'n/a'} per paper; this tier needs ${cell.per_difficulty ?? 'n/a'} at ${(0.5 * 100).toFixed(0)}% reserve; the chapter's minimum inventory for this format is ${cell.inventory_total ?? 'n/a'} (all three tiers).`,
    `- Cognitive distribution already in this cell: ${distributionLine(cell)}`,
    `- Word limit: ${wordLimit ?? 'Not configured for this subject — retrieve from the subject marking scheme before writing. Do not invent a limit.'}`,
    `- Structural requirements: ${structural ?? 'Not configured for this subject — retrieve from the subject examination pattern.'}`,
    `- Marking scheme requirements: ${marking ?? 'Not configured for this subject — retrieve from the subject marking scheme.'}`,
  ];

  const samples =
    input.existing_samples && input.existing_samples.length > 0
      ? `\n### Existing questions in this cell (do not duplicate or superficially reword these)\n\n${bullet(
          input.existing_samples.map((s) => s.replace(/\s+/g, ' ').trim().slice(0, 400)),
        )}\n`
      : '';

  return `# Question generation brief

You are generating assessment items for the myTST question bank. Produce exactly **${quota}** questions and nothing else. Every question must satisfy every requirement below.

## 1. Curriculum information

${curriculum.join('\n')}

### Relevant learning outcomes

${outcomes}

## 2. Assessment requirements

${assessment.join('\n')}

## 3. Difficulty calibration — ${cell.difficulty.toUpperCase()}

Target demand: ${diff.demand}

The question must:
${bullet(diff.must)}

The question must not:
${bullet(diff.mustNot)}

Question-type specific requirement (${cell.question_type} at ${cell.marks} mark${cell.marks === 1 ? '' : 's'}): ${modulation ?? 'No type-specific modulation is configured for this combination; apply the general difficulty rules above.'}

## 4. Cognitive coverage across the batch

This cell has ONE requirement — ${quota} questions at ${cell.difficulty} difficulty. The cognitive
level is a distribution requirement spread ACROSS those ${quota} questions, not a separate quota.

Required mix: ${cogMix.line}

${cogMix.detail}

Assign a canonical cognitive code to every question and make sure the batch as a whole meets the
mix above. Difficulty and cognitive level are independent: a hard question is not automatically
analysis, and an analysis question is not automatically hard. Satisfy both, separately.

## 5. Database requirements — canonical importer contract

Return one row per question as a JSON array of objects. The keys must be exactly these ${IMPORTER_COLUMN_COUNT} columns, in this order, with this spelling:

${IMPORTER_COLUMNS.map((c, i) => `${i + 1}. ${c}`).join('\n')}

Field rules:
- \`Question ID\` must follow this subject's convention: \`${config.question_id_convention}\`. It must be unique across the ${quota} generated questions.
- \`Full Question ID\` must be the chapter code followed by the question ID, as the database composes it.
- \`Question No\` is the sequence within this chapter's existing numbering; \`Subpart\` is empty for a single-part question.
- \`Marks\` is the integer ${cell.marks} for every row.
- \`Difficulty\` must be the lowercase canonical code \`${CANONICAL_CODES.difficulty[cell.difficulty]}\`.
- \`Cognitive Level\` must be one of the lowercase canonical codes \`und\`, \`appl\`, \`anl\` — chosen per question to satisfy the batch mix in section 4. Do not emit \`APP\`, \`APPL\` and \`appl\` interchangeably — the importer accepts only the lowercase canonical code.
- \`Question Type\` must be \`${cell.question_type}\`.
- \`Subject Code\` = \`${config.subject_code}\`; \`Chapter Code\` = \`${cell.chapter_code}\`; \`Subtopic ID\` = \`${input.subtopic_id ?? ''}\`.
- \`Answer\` must contain the full worked answer in the format the marking scheme implies.
- \`Correct Answer Text\` is the short, machine-checkable answer (for MCQ: the option text, not the letter alone).
- \`Quality Score\` must be an integer 0–100 you have honestly assessed against the checks in section 6.
- \`Source Type\` must be \`${config.source_type}\`.
- \`Explanation\` must justify the answer AND state why each distractor or common error is wrong.
- \`Learning Outcome\` must quote the outcome from section 1 that this question serves.
- \`NCERT Keywords\` is a comma-separated list of terms taken verbatim from the prescribed text.
- \`Numerical\` and \`Diagram Required\` are \`Yes\`/\`No\`. \`Diagram Required\` is \`Yes\` only if the question is not answerable without a figure.
- \`Practical Skill\` is \`Yes\`/\`No\` per the syllabus's practical component.
- \`Internal Choice ID\` is populated only if the question is one alternative of an internal choice.
- Accessibility: ${config.accessibility}
${samples}
## 6. Quality requirements

- No duplication of any existing question in the bank, including the ones quoted above.
- No superficial rewording — changing numbers or vocabulary in an existing question is not a new question.
- Curriculum accuracy: every fact must be correct and inside the active curriculum boundaries.
- Correct difficulty calibration as defined in section 3, judged by reasoning demand, not prose complexity.
- Correct cognitive classification as defined in section 4, judged by actual demand, not by the verbs used.
- Examination-style language consistent with ${config.board} paper conventions for this subject.
- Unambiguous construction: exactly one defensible answer. No question that can be argued two ways.
- The marking scheme must add up to exactly ${cell.marks}. Never award partial marks in a cell where the scheme forbids it.
- No content from deleted or out-of-syllabus material.
- Output must be valid JSON. No prose before or after the array. No markdown fences.

## 7. Self-check before returning

Confirm, and state the confirmation in a final JSON field is not required — instead ensure each row:
1. matches the required difficulty and cognitive codes exactly;
2. belongs to the named subtopic;
3. carries ${cell.marks} mark${cell.marks === 1 ? '' : 's'};
4. is not a reworded copy of an existing question;
5. has an explanation that teaches, not just an answer key.

Generate exactly ${quota} question${quota === 1 ? '' : 's'}.
`;
}

/** Group a chapter's gaps by question type → marks, preserving gap identity. */
export function groupPromptsByPair(cells: GapCell[]): Map<string, GapCell[]> {
  const out = new Map<string, GapCell[]>();
  for (const c of cells) {
    const k = `${c.question_type}|${c.marks}`;
    if (!out.has(k)) out.set(k, []);
    out.get(k)!.push(c);
  }
  return out;
}

export interface ChapterPromptBundle {
  chapter_code: string;
  chapter: string | null;
  /** Total questions requested across every prompt in the bundle — equals the chapter deficit. */
  total_quota: number;
  prompts: Array<{ gap_id: string; question_type: QuestionType; marks: number; cognitive: CognitiveCode | null; difficulty: Difficulty; quota: number; text: string }>;
}

/**
 * Prompts for every real deficit in a chapter, organised by question type and marks, as the brief
 * requires for the workbook's Sheet 7.
 */
export function buildChapterPrompts(
  chapterCode: string,
  chapterName: string | null,
  cells: GapCell[],
  config: SubjectPromptConfig,
  opts: { topic?: string | null; subtopic?: string | null; subtopic_id?: string | null; existing_samples?: string[] } = {},
): ChapterPromptBundle {
  const deficits = cells.filter((c) => quotaFor(c) > 0);
  const prompts = deficits.map((cell) => ({
    gap_id: cell.gap_id,
    question_type: cell.question_type,
    marks: cell.marks,
    cognitive: cell.cognitive,
    difficulty: cell.difficulty,
    quota: quotaFor(cell),
    text: buildGapPrompt({
      cell,
      topic: opts.topic ?? null,
      subtopic: opts.subtopic ?? null,
      subtopic_id: opts.subtopic_id ?? null,
      config,
      existing_samples: opts.existing_samples,
    }),
  }));
  return {
    chapter_code: chapterCode,
    chapter: chapterName,
    total_quota: prompts.reduce((a, p) => a + p.quota, 0),
    prompts,
  };
}
