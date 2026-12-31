# Subtopic & Chapter Identity — Verified Findings

Measured from the live backend on **2026-11-06** against the captured `subtopics`
payload (23,654 **GROUP BY rows — not a question count**, see §2a) and `summary`
(310 rows). Every figure below is reproducible from `public/snapshot/*.json` with the
commands at the end.

---

## 1. Correction to the earlier audit

The previous report stated that **12,103 question rows** were affected by chapter codes
carrying several names. **That figure was wrong.**

| Measure | Earlier report | Verified |
|---|---|---|
| Chapter codes with >1 chapter name | 17 | **17** ✔ |
| Summary rows under those codes | — | **104** |
| Questions under those codes | 12,103 ✘ | **2,561** |

The 17-code count was right; the row count was overstated by roughly 4.7×. Correcting it
matters because it changes the size of the problem from "a third of the bank" to "8% of
the bank", which changes whether a schema change is justified.

---

## 2. Subtopic IDs are unique and must be preserved

| Measure | Value |
|---|---|
| Rows in the subtopics payload (GROUP BY output) | 23,654 |
| Distinct `subtopic_id` | **9,961** |
| Ids spanning more than one **chapter code** | **0** |
| Ids spanning more than one chapter **name** | 60 (symptom of §3, not an id defect) |
| Distinct topics | 6,117 |
| Sum of `raw_rows` | 31,318 |
| Sum of `eligible` | 18,949 |
| Sum of `excluded_rows` | 12,369 |

### 2a. 23,654 rows is not 23,654 questions

The payload row count is the output of a GROUP BY, not a unit count. Three independent
measures prove the bank holds **31,318** logical questions:

| Evidence | Value |
|---|---|
| `Σ subtopics.raw_rows` | **31,318** |
| `slotbank.n_questions` | **31,318** |
| `slotbank.n_versions` | **31,318** |
| `slotbank.n_families` | **0** |
| `summary` total | **31,318** |

Because `n_families == 0`, there is **no family/version split**: one stored row = one logical
question = one version. `rows = 1` occurs 20,963 times in the payload; the multi-row groups are
driven by the stray `subtopic` NAME column (234 `subtopic_id`s carry more than one name,
covering 11,720 questions; `12-ENG-09-03` carries 369). Any statement of the form
"~23,654 question units" is **withdrawn**.

**Conclusion:** `subtopic_id` is a globally unique identifier. It is used as the node key
throughout the Subtopic Explorer, exactly as stored. Nothing is renamed, reassigned,
deleted or treated as invalid.

Subtopics absent from the current blueprint remain fully first-class. The payload contains
no blueprint column, so blueprint membership is never inferred from syllabus membership.
Where the data cannot state membership, the UI says **"Blueprint membership unavailable"**
rather than guessing.

---

## 3. The real issue is chapter-level aggregation

17 chapter codes carry more than one `chapter` name. Splitting them by *normalised* label
gives two genuinely different situations:

### 3a. Aggregation buckets — 12 codes (the substantive finding)

These codes bucket **many different printed lessons** under one code:

| Chapter code | Lesson names | Questions |
|---|---|---|
| `12-ENG-10` | 13 distinct lessons | 472 |
| `12-ENG-12` | 13 distinct lessons | 112 |
| `12-ENG-09` | 8 distinct lessons | 433 |
| `12-HIN-07` | 10 distinct lessons | 120 |
| `12-HIN-08` | 10 distinct lessons | 108 |
| `12-ENG-07`, `-08`, `-11`, `-13` | 5–6 each | 247, 332, 186, 42 |
| `12-HIN-10`, `-11` | 7 each | 72, 72 |

`12-ENG-07`…`12-ENG-13` between them account for **all 20 CBSE class-12 English lessons**
(Flamingo + Vistas). So the code is not "a chapter with a wrong name" — it is a **bucket**
that groups several lessons, most likely a section/unit-level code reused as a chapter code.

Critically, `subtopic_id` remains unique *within* each bucket (e.g. `12-ENG-09-03` belongs
to one code only), so **question-level attribution is not broken**. What is broken is
chapter-level presentation: one code renders as several chapters.

### 3b. Label variants / skill groupings — 5 codes

`12-HIN-03`, `-04`, `-05`, `-09`, `-12` carry 2–3 names each that are writing-skill or
prescribed-text groupings (e.g. `अप्रत्याशित विषयों पर लेखन` / `रचनात्मक लेखन`). These are
label variants rather than distinct lessons, but they are still reported rather than merged.

### What this justifies — and what it does not

**Does not justify:** migrating, reassigning or splitting chapter codes; name-based
reassignment; merging chapters because names look similar.

**Does justify (proposal only, not implemented):** exposing a **section/group attribute**
so a code that buckets lessons can still be filtered by the lesson the question was filed
under. The `chapter` column already carries that value per question — the app now surfaces
it on every subtopic and question view, so nothing is lost at question level.

No schema change is applied. The finding is documented here and surfaced in the UI.

---

## 4. What the backend does not expose

The workflow references `question_versions` and `public.chapters` only:

| Table | Present | Notes |
|---|---|---|
| `question_versions` | yes | carries `topic`, `subtopic`, `subtopic_id` per row |
| `public.chapters` | yes | 290 rows, 277 codes — **chapter level only** |
| canonical `topics` table | **no** | topics are only derivable from question rows |
| canonical `subtopics` table | **no** | subtopics are only derivable from question rows |

**Consequence:** a canonical subtopic that has *no question row at all* cannot be
enumerated, because nothing describes it. The Subtopic Explorer therefore lists every
subtopic present in the payload (including any with a zero count) and states this limit
explicitly rather than inventing syllabus nodes.

The smallest sound fix, if you want true zero-row subtopics, is a read-only
`public.subtopics` master (`subtopic_id, subtopic, topic_id, chapter_id`) plus a
`public.topics` master. That is a **new requirement**, not a correction to existing data —
flagged, not implemented, since no such table exists to read.

---

## 5. Reproduce

```bash
cd mytst-coverage
node -e "
const d=JSON.parse(require('fs').readFileSync('public/snapshot/subtopics.json','utf8')).data.subtopics;
const c=new Map(); for(const r of d){ if(!c.has(r.chapter_code)) c.set(r.chapter_code,new Set()); c.get(r.chapter_code).add(r.chapter); }
const bad=[...c].filter(([,s])=>s.size>1).map(([k])=>k);
console.log('codes',bad.length,'rows',d.filter(r=>bad.includes(r.chapter_code)).length,
            'questions',d.filter(r=>bad.includes(r.chapter_code)).reduce((a,r)=>a+r.raw_rows,0));
"
```
