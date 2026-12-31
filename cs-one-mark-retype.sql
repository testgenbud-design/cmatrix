-- =====================================================================================
-- myTST — retype one-mark case-study rows to their correct question types
--
-- Generated 2026-11-14T14:43:10.631Z from an audit of the live bank.
--
-- CONTEXT
--   73 rows are stored as question_type = 'C_S' with marks = 1. A case study is a
--   stimulus-led multi-mark format; there is no one-mark case-based question. These rows
--   were classified by counting the options named in each stored answer:
--
--      62 rows name 2-4 options   -> MSQ  (multi-select)
--       7 rows name exactly 1     -> MCQ  (single correct)
--       4 rows name no option     -> REVIEW, left untouched by this script
--
--   The 4 REVIEW rows are NOT one-mark objective items at all:
--       11-CHE-01-01-Q22   match-the-following
--       11-CHE-01-01-Q24   two-part numerical calculation
--       11-CHE-06-01-Q29   free-response reasoning ("give a reason")
--       NCERT-C11-HIN-CH12-EX008  an NCERT film activity, no written answer expected
--   Each needs a human decision: correct marks, correct type (VSA/SA), or retirement.
--
-- PREREQUISITE — READ THIS BEFORE RUNNING
--   'MSQ' does NOT currently exist in the application's canonical type vocabulary. The
--   workflow's TYPE_ALIASES maps only: MCQ, A_R/Assertion-Reason, VSA, SA, C_S/Case-Based,
--   LA, plus 'competency based' -> Case-Based. A row typed 'MSQ' will store correctly but
--   will NOT be recognised by the coverage engine, the importer validators or the UI until
--   that vocabulary is extended. See "FOLLOW-UP" at the end of this file.
--
--   This script is therefore delivered in two parts:
--     PART A  retype to MSQ  (what was asked for — requires the vocabulary change)
--     PART B  retype to MCQ  (the 7 single-correct rows; safe to run on its own)
--
-- BACKUP AND ROLLBACK
--   Step 1 copies every affected row to a backup table before anything is modified.
--   The rollback statements at the end restore from it.
-- =====================================================================================


-- =====================================================================================
-- STEP 0 — PREFLIGHT (read only). Check every number before you change anything.
-- =====================================================================================

-- 0.1 How many rows are in scope right now?
SELECT count(*) AS rows_in_scope
FROM question_versions
WHERE question_type = 'C_S' AND marks = 1;
-- Expected: 73

-- 0.2 Where do they live?
SELECT chapter_code, count(*) AS rows
FROM question_versions
WHERE question_type = 'C_S' AND marks = 1
GROUP BY chapter_code
ORDER BY chapter_code;

-- 0.3 Does the column carry a constraint that would reject 'MSQ'?
--     If a CHECK constraint is returned, MSQ cannot be stored until it is widened.
SELECT con.conname, pg_get_constraintdef(con.oid) AS definition
FROM pg_constraint con
JOIN pg_class rel ON rel.oid = con.conrelid
JOIN pg_attribute att ON att.attrelid = rel.oid AND att.attnum = ANY (con.conkey)
WHERE rel.relname = 'question_versions'
  AND att.attname = 'question_type';

-- 0.4 Is the column an enum type? If data_type = 'USER-DEFINED', MSQ needs an ALTER TYPE first.
SELECT column_name, data_type, udt_name, character_maximum_length
FROM information_schema.columns
WHERE table_name = 'question_versions' AND column_name = 'question_type';

-- 0.5 What types are in use today? ('MSQ' should be absent.)
SELECT question_type, count(*) AS n
FROM question_versions
GROUP BY question_type
ORDER BY n DESC;

-- 0.6 Does any question_id in scope have more than one version row? If yes, the update will
--     touch every version of that question, which is intended, but confirm the count first.
SELECT question_id, count(*) AS versions
FROM question_versions
WHERE question_type = 'C_S' AND marks = 1
GROUP BY question_id
HAVING count(*) > 1;


-- =====================================================================================
-- STEP 1 — BACKUP. Safe to re-run: the table is created once and skipped afterwards.
-- =====================================================================================
BEGIN;

CREATE TABLE IF NOT EXISTS question_versions_cs1_backup_20261114144310 AS
SELECT *
FROM question_versions
WHERE question_type = 'C_S' AND marks = 1;

-- Confirm the backup holds the expected number of rows before continuing.
-- If this returns anything other than 73, ROLLBACK and investigate.
SELECT count(*) AS backed_up FROM question_versions_cs1_backup_20261114144310;

-- -------------------------------------------------------------------------------------
-- Everything below is inside this transaction. Run it, review the verification block,
-- then either COMMIT or ROLLBACK.
-- -------------------------------------------------------------------------------------


-- =====================================================================================
-- PART A — retype 62 multi-select rows to MSQ
-- =====================================================================================
UPDATE question_versions
SET question_type = 'MSQ'
WHERE question_type = 'C_S'
  AND marks = 1
  AND question_id IN (
    'NCERT-C11-PHY-CH01-XM13',
    'NCERT-C11-PHY-CH01-XM14',
    'NCERT-C11-PHY-CH01-XM15',
    'NCERT-C11-PHY-CH01-XM16',
    'NCERT-C11-PHY-CH01-XM17',
    'NCERT-C11-PHY-CH01-XM18',
    'NCERT-C11-PHY-CH02-XM07',
    'NCERT-C11-PHY-CH02-XM08',
    'NCERT-C11-PHY-CH02-XM09',
    'NCERT-C11-PHY-CH02-XM10',
    'NCERT-C11-PHY-CH02-XM11',
    'NCERT-C11-PHY-CH03-XM11',
    'NCERT-C11-PHY-CH03-XM13',
    'NCERT-C11-PHY-CH03-XM14',
    'NCERT-C11-PHY-CH03-XM15',
    'NCERT-C11-PHY-CH04-XM10',
    'NCERT-C11-PHY-CH04-XM11',
    'NCERT-C11-PHY-CH04-XM12',
    'NCERT-C11-PHY-CH04-XM13',
    'NCERT-C11-PHY-CH04-XM14',
    'NCERT-C11-PHY-CH04-XM15',
    'NCERT-C11-PHY-CH05-XM19',
    'NCERT-C11-PHY-CH05-XM20',
    'NCERT-C11-PHY-CH05-XM21',
    'NCERT-C11-PHY-CH06-XM09',
    'NCERT-C11-PHY-CH06-XM10',
    'NCERT-C11-PHY-CH06-XM11',
    'NCERT-C11-PHY-CH07-XM09',
    'NCERT-C11-PHY-CH07-XM10',
    'NCERT-C11-PHY-CH07-XM11',
    'NCERT-C11-PHY-CH07-XM12',
    'NCERT-C11-PHY-CH07-XM13',
    'NCERT-C11-PHY-CH07-XM14',
    'NCERT-C11-PHY-CH07-XM15',
    'NCERT-C11-PHY-CH08-XM10',
    'NCERT-C11-PHY-CH08-XM11',
    'NCERT-C11-PHY-CH08-XM12',
    'NCERT-C11-PHY-CH08-XM13',
    'NCERT-C11-PHY-CH09-XM06',
    'NCERT-C11-PHY-CH09-XM07',
    'NCERT-C11-PHY-CH09-XM08',
    'NCERT-C11-PHY-CH09-XM09',
    'NCERT-C11-PHY-CH09-XM10',
    'NCERT-C11-PHY-CH10-XM11',
    'NCERT-C11-PHY-CH10-XM12',
    'NCERT-C11-PHY-CH11-XM07',
    'NCERT-C11-PHY-CH11-XM08',
    'NCERT-C11-PHY-CH11-XM10',
    'NCERT-C11-PHY-CH12-XM09',
    'NCERT-C11-PHY-CH12-XM11',
    'NCERT-C11-PHY-CH13-XM12',
    'NCERT-C11-PHY-CH13-XM13',
    'NCERT-C11-PHY-CH13-XM15',
    'NCERT-C11-PHY-CH13-XM16',
    'NCERT-C11-PHY-CH13-XM17',
    'NCERT-C11-PHY-CH14-XM11',
    'NCERT-C11-PHY-CH14-XM12',
    'NCERT-C11-PHY-CH14-XM13',
    'NCERT-C11-PHY-CH14-XM14',
    'NCERT-C11-PHY-CH14-XM15',
    'NCERT-C11-PHY-CH14-XM16',
    'NCERT-C11-PHY-CH14-XM17'
  );

-- Expected: UPDATE 62


-- =====================================================================================
-- PART B — retype 7 single-correct rows to MCQ
-- =====================================================================================
UPDATE question_versions
SET question_type = 'MCQ'
WHERE question_type = 'C_S'
  AND marks = 1
  AND question_id IN (
    'NCERT-C11-PHY-CH03-XM12',
    'NCERT-C11-PHY-CH06-XM12',
    'NCERT-C11-PHY-CH06-XM13',
    'NCERT-C11-PHY-CH07-XM16',
    'NCERT-C11-PHY-CH10-XM10',
    'NCERT-C11-PHY-CH12-XM10',
    'NCERT-C11-PHY-CH12-XM13'
  );

-- Expected: UPDATE 7


-- =====================================================================================
-- STEP 2 — VERIFY inside the transaction
-- =====================================================================================

-- 2.1 Only the 4 review rows should still be C_S at 1 mark.
SELECT question_id, chapter_code, answer
FROM question_versions
WHERE question_type = 'C_S' AND marks = 1
ORDER BY question_id;
-- Expected: exactly 4 rows (11-CHE-01-01-Q22, 11-CHE-01-01-Q24, 11-CHE-06-01-Q29,
--           NCERT-C11-HIN-CH12-EX008)

-- 2.2 The new type totals.
SELECT question_type, count(*) AS n
FROM question_versions
WHERE marks = 1
GROUP BY question_type
ORDER BY n DESC;
-- Expected: MSQ 62, MCQ +7 over the previous MCQ count, C_S 4

-- 2.3 No row lost: total row count unchanged.
SELECT count(*) AS total_rows FROM question_versions;

-- 2.4 Every retyped row kept its marks, answer and chapter.
SELECT q.question_id, b.question_type AS was_type, q.question_type AS now_type,
       q.marks, b.marks AS was_marks
FROM question_versions q
JOIN question_versions_cs1_backup_20261114144310 b USING (question_id)
WHERE q.question_type IS DISTINCT FROM b.question_type
ORDER BY q.question_id;
-- Expected: 69 rows, was_type = C_S for all, marks unchanged (1.00)

-- -------------------------------------------------------------------------------------
-- If 2.1-2.4 read as expected:   COMMIT;
-- If anything is unexpected:     ROLLBACK;
-- -------------------------------------------------------------------------------------


-- =====================================================================================
-- ROLLBACK — run this to undo the retype completely
-- =====================================================================================
-- BEGIN;
-- UPDATE question_versions q
-- SET question_type = b.question_type,
--     marks         = b.marks
-- FROM question_versions_cs1_backup_20261114144310 b
-- WHERE q.question_id = b.question_id;
--
-- -- Verify the restore: this should return whole_rows_restored = 73 and remaining = 0
-- SELECT count(*) AS whole_rows_restored
-- FROM question_versions q
-- JOIN question_versions_cs1_backup_20261114144310 b USING (question_id)
-- WHERE q.question_type = b.question_type AND q.marks = b.marks;
--
-- SELECT count(*) AS remaining_cs_1m
-- FROM question_versions
-- WHERE question_type = 'C_S' AND marks = 1;
--
-- COMMIT;


-- =====================================================================================
-- THE 4 ROWS THIS SCRIPT DELIBERATELY LEAVES ALONE
-- =====================================================================================
--   11-CHE-01-01-Q22           match-the-following, stored answer "(i)-(c); (ii)-(a) ..."
--                              -> likely QType 'VSA' or a dedicated match type, 1 mark may be
--                                 right for the pair but the type is wrong
--   11-CHE-01-01-Q24           numerical, two-part, answer shows working
--                              -> likely 'VSA', 1 mark plausible
--   11-CHE-06-01-Q29           free-response reasoning ("give a reason")
--                              -> likely 'SA' at 2-3 marks, or 'VSA' at 1
--   NCERT-C11-HIN-CH12-EX008   "watch the NCERT film" — an activity, not an assessable item
--                              -> candidate for retirement, not retyping
-- Decide each one individually. They are excluded from both UPDATE statements by construction.


-- =====================================================================================
-- FOLLOW-UP REQUIRED FOR 'MSQ' TO BE A FIRST-CLASS TYPE
-- =====================================================================================
-- 1. Importer: add to TYPE_ALIASES in the coverage workflow (Build Queries node)
--      'msq': 'MSQ', 'multiple select': 'MSQ', 'multiple correct': 'MSQ',
--      'multi select': 'MSQ', 'more than one correct': 'MSQ'
--    Without this, an MSQ row is stored but flagged type_recognized = false.
--
-- 2. Blueprints: any blueprint slot that should carry MSQ needs the same canonical code.
--
-- 3. Coverage Matrix application: add 'MSQ' to QUESTION_TYPES in src/lib/policy.ts, and add a
--    structure rule so MSQ at 1 mark is valid:
--      { question_type: 'MSQ', marks_allowed: [1] }
--    Then decide its floor. The current marks-based floor table would demand 15 MSQ per
--    difficulty tier per chapter (45 per chapter, ~630 across Class 11 Physics), which is almost
--    certainly not what is wanted for a one-mark sampled format. A per-chapter format minimum is
--    the mechanism for that, and it is currently unset by design.
--
-- 4. Verified question count changes: after Part A + Part B the Class 11 Physics bank gains 62
--    MSQ and 7 MCQ, and loses 69 C_S at 1 mark. Re-run
--      node scripts/build-cell-aggregate.mjs
--    to refresh the coverage substrate.


-- =====================================================================================
-- SUMMARY
-- =====================================================================================
--   PART A : 62 rows  C_S -> MSQ
--   PART B : 7 rows  C_S -> MCQ
--   REVIEW : 4 rows left untouched
--   TOTAL  : 73 rows audited
