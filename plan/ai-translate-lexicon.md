# Plan: AI-translate the original-language lexicons into gateway languages

Started 2026-12-01 on branch `feature-mcleanb-add-suggestions-support`. Status: es-419 packaged in
tcResources on plucky as v0.1 (not yet tested in the app); ru done, checked and packaged in tcResources as v0.1 (2026-12-05);
; Arabic done, checked and packaged as v0.1 on DentHolistic (2026-12-04), and pushed to DCS
(`test_org/ar_ugl`, `ar_uhl`); nothing tested in the app or shipped.

The English lexicons are now UBS-based (en_uhl 0.3, en_ugl 0.6) and are retranslated with new
scripts: ru done 2026-12-24 (ru_uhl 0.3, ru_ugl 0.4), hi paused. See Step 7.

Goal: give gateway-language (GL) users the Greek and Hebrew lexicon popups in their own language.
First languages: Latin American Spanish (`es-419`), Arabic (`ar`) and Russian (`ru`). The AI
suggestions prompt keeps the English gloss (decided 2026-12-02; see
[improve-greek-lexicon.md](improve-greek-lexicon.md), open question 4).

## 1. What we have

| Lexicon | Source in tcResources | Entries | Content |
|---|---|---|---|
| Greek `ugl` | `en/lexicons/ugl/v0.3_Door43-Catalog/contents.zip` | 5,408 | Dodson's glosses: short `brief`, `long`; 63 entries also have `brief_modern` |
| Hebrew `uhl` | `en/lexicons/uhl/v0.1_Door43-Catalog/contents.zip` | 8,674 | Strong's-style `long` with `<i>Meaning:</i>`, `<i>Usage:</i>` (KJV renderings) and `<i>Source:</i>` |

- Each entry is `content/<n>.json`. The popup (`tc-ui-toolkit` `WordLexiconDetails.js`) shows `long`
  as HTML, so tags (`<i>`, `<br/>`) and Strong's references (`"H24"`) must survive translation.
- Greek verbs are first person ("I loose") and use grammar labels: `lit.`, `met.`, `pass:`,
  `mid:`, `trans:`, `intrans:`, `plur:`, `subst.`, `acc.`, `gen.`, etc. (about 540 uses).
- Hebrew `Usage:` lists how the KJV (1611) renders the word, so its words carry archaic senses
  ("discomfit", "quick", "meat", "conversation").
- No GL lexicon exists today. `tcResources/ar`, `ru` and `es-419` contain only `bibles`.

### How the app finds lexicons

- At startup `checkForNewLexicons(languageId)` runs for every language folder in tcResources and
  copies `<lang>/lexicons/...` to `~/translationCore/resources` when the newest version folder is
  missing there. So bundling `tcResources/<GL>/lexicons/{ugl,uhl}/<version>/contents.zip` is enough
  to install a GL lexicon; a new version needs a new folder name.
- `gatewayLanguageHelpers` checks that `<GL>/lexicons` exists (falling back to `en`). It only
  checks existence; check what changes once a GL has its own lexicon (Step 5).
- Popups read the lexicon through `getLexiconData`. Step 1 (below) makes it look in the GL first.

## 2. Steps

### Step 1. GL-first lexicon lookup in the popups (done)

- `checking-tool-wrapper` `src/helpers/lexiconHelpers.js` and wordAlignment
  `src/utils/lexiconHelpers.js`: `getLexiconData(lexiconId, entryId, languageId)` reads
  `<GL>/lexicons/<lexiconId>/<newest version>/content/<n>.json` and falls back to `en` per entry,
  so a partial translation still shows English for the missing entries.
  `getLexiconDataForLanguage(gl)` returns the 2-argument form that tc-ui-toolkit calls.
- Wired in `ScripturePaneWrapper.js` (wrapper), `ScripturePaneContainer.js`, `AlignmentGrid.js`
  and `Container.js` (wordAlignment), from the gateway language code in the store.
- Commits: wrapper `42757db` (branch `feature-mcleanb-add-suggestions-support`), installed in tC
  as `checking-tool-wrapper-7.4.12-beta.268.tgz`; wordAlignment `7dab8a9` and tests `b3e934a`
  (branch `feature-mcleanb-add-suggestions-support`).
- Tests: 9 in each repo (`__tests__/lexiconHelpers.test.js`, wordAlignment
  `src/utils/__tests__/lexiconHelpers.test.js`), all pass. wordAlignment `AlignmentGrid` and
  `Container-MAP` failures are pre-existing (same with the changes stashed); `Container-Render`
  takes 2+ hours and was not compared.

### Step 2. Choose model and settings (done)

Model `qwen/qwen3.8-27b` in LM Studio, OpenAI-compatible API on `localhost:1234`.

| Experiment (2026-12-01 to 12-03) | Result |
|---|---|
| `/no_think` in the prompt, `chat_template_kwargs` | Ignored: the model still thought; one test ran over 10 min |
| `reasoning_effort: "none"` | Turns thinking off (`reasoning_tokens: 0`) |
| Thinking on, 5-entry batch, `max_tokens` 8000 | Empty content 3 times (likely ran out of tokens while reasoning); 1 entry took 128 s. About 9x slower |
| Thinking off, 15 Hebrew entries in one batch | 212 s, 2,188 output tokens, all valid |
| Thinking off, batches of 5 | ~110-130 s per Hebrew batch (about 6 tokens/s) |
| 4 parallel workers | 20 Greek entries in 110 s; LM Studio serves about 4 requests at once |
| 8 parallel workers | 40 Greek entries in 142 s (~3.6 s/entry); used for the full runs |

Decision: thinking off, batches of 5, 8 workers, temperature 0.2. Quality without thinking was good
in the trials, and thinking would make the job take weeks.

### Step 3. Prompt (done; revised 2026-12-03)

Script: `scripts/lexicons/translate_lexicon.py` (`--lang es-419|ar|fa|id|kn|ru`; moved from
`temp/es-419_lexicons/` on 2026-12-05, see `scripts/lexicons/README.md`). The system prompt is
the same for every batch (so LM Studio can reuse its prompt cache); entries go in the user message
as JSON `{id: {brief, long}}`, and the reply must be the same JSON. Rules:

- Translate faithfully; keep HTML tags, Strong's numbers, ×, Greek/Hebrew words and punctuation.
- Fixed translations for the `Meaning:`/`Usage:`/`Source:` labels and for common terms ("a primitive
  root", "by implication", "figuratively"…), per language.
- Proper names in the usual GL Bible spelling (generic Spanish Bible spelling for es-419, Smith & Van Dyke for
  Arabic, Synodal for Russian), with examples.
- **KJV sense rule:** read each `Usage:` item in its 1611 sense, with examples ("discomfit" =
  derrotar, "quick" = vivo, "meat" = alimento, "conversation" = conducta). Added after the first
  trial translated these in their modern sense.
- **brief_modern:** when an English entry has `brief_modern`, it is translated as `brief`
  (`load_entry`), so the archaic English isn't carried over. `brief_modern` isn't in the output.
- **long_modern** (added 2026-12-15): likewise `long_modern` is translated as `long` when present (141
  Greek entries, see [improve-greek-lexicon.md](improve-greek-lexicon.md)). Languages translated before
  this (es-419, ar, ru, fa, id, kn) used `long`; only runs from a `src/ugl` that has `long_modern` use it.
- Added 2026-12-03 after checking the es-419 Greek (Step 4):
  - Greek grammar labels are abbreviations with a fixed form per language (es `pas.:`, `med.:`,
    `tr.:`, `pl.:`; ru `страд.:`, `сред.:`, `перех.:`, `мн.:`; ar `مجهول:`, `وسطى:`, `متعدٍّ:`, `جمع:`).
  - Keep verb glosses in the first person ("I loose" -> "desato"), never the infinitive.
  - ar/ru only: don't leave English words or abbreviations (e.g. "plur", "i.e.") untranslated.

Each reply is checked per entry: same tags, same Strong's numbers, same × count, both fields
present, length ratio 0.6-2.2. Failed entries are retried (3 attempts); on the last attempt an
entry with only soft problems (e.g. length) is kept.

### Step 4. Run and verify each language (in progress)

Work folder `temp/es-419_lexicons/` (gitignored):
`src/` (English sources from tcResources), `out/` (es-419), `out-ar/`, `out-ru/`,
`run_queue.sh` (es-419 -> ar -> ru, Greek then Hebrew; resumable), `run_after_es.sh` (es-419 ->
ru -> ar; stopped), `run_ar.sh` (Arabic only; stopped), `run_es_ru.sh` (es-419 -> ru; running since
2026-12-03 13:58), `run_queue.log`, `run_after_es.log`, `run_ar.log`, `run_es_ru.log`,
`out*/<lex>/translate.log` (per batch: time, tokens, problems), `verify.py`. Since 2026-12-05 the
scripts are in `scripts/lexicons/` (`translate_lexicon.py`, `verify.py`, `package_lexicon.py`,
`run_lexicon.sh <lang>`); the work folder keeps only data and logs, and the per-language `run_*.sh`
scripts were removed. `verify.py` now compares Greek with `src/ugl` (applying `brief_modern`) instead
of the older copy in `input/ugl` (same results for es-419, ar, fa and id).

`verify.py --lang <lang>` checks: every entry present, no extras, the structure checks above,
entries identical to English, entries that are mostly English (es-419: English vs Spanish common
words; ar/ru: more than 30% Latin letters), and untranslated section labels. Then read a sample by
hand, including KJV `Usage:` items and grammar labels.

| Language | Greek | Hebrew | Notes |
|---|---|---|---|
| es-419 | 5,408/5,408, verified | 8,674/8,674, verified | finished 2026-12-03 21:11 EST; hand fixes 2026-12-03 |
| ru | 5,408/5,408, verified | 8,674/8,674, verified | finished 2026-12-04 17:16 EST on plucky; see Russian check below |
| ar | 5,408/5,408, verified | 8,674/8,674, verified | done 2026-12-04 02:07 on DentHolistic; see Arabic check below |
| kn | 5,408/5,408, checked, not fixed | 7,775/8,674, stopped | dropped for now 2026-12-06 (author): about 1 gloss in 5 wrong (see Kannada Greek check); output kept in `out-kn/`, resumable |
| fa | 5,408/5,408, verified | 8,674/8,674, verified | done 2026-12-04 17:21 on DentHolistic; packaged v0.1 2026-12-05 |
| hi | translated, verified | translated, verified | 2026-12-15 on this Mac (`qwen4-35b-a3b-mlx`, `--prefill`, Greek from `long_modern`), then 421 flagged entries redone with `--think`; see Results. Not packaged yet |
| id | 5,408/5,408, verified | 8,674/8,674, verified | done 2026-12-05 09:45 on DentHolistic (stalled 20:12-04:15); packaged v0.1 |

Speeds: about 3.6 s per Greek entry and 5 s per Hebrew entry with 8 workers, so each language takes
about 5.5 h (Greek) + 12 h (Hebrew). Arabic may be slower (more tokens per word).

**es-419 Greek check (2026-12-03):**
- First pass: no missing entries, no tag/Strong's/× problems. Flags were mostly false positives:
  Spanish verbs are shorter (length ratio < 0.6), "abominable, detestable" is the same in both
  languages, and "a"/"he" are Spanish words too (removed "a" from the English word list).
- Real problems found by counting patterns, not by the flags:
  - Grammar labels translated as words or inconsistently: `pass:` became "pasivo", "pas:",
    "pas.", and in 24 of 87 entries the wrong words "paso", "pasar" or "pasado"; `trans:` and
    `plur:` were often left in English.
  - 167 of 1,824 first-person glosses became infinitives ("I put to death" -> "matar").
- Fix: added the two prompt rules (Step 3) and retranslated the 575 affected entries into `fix/`,
  compared, then copied them into `out/` (old versions in `backup/es-419-ugl-v1/`). Result:
  infinitives 167 -> 19; `pass:` as `pas.` in 77 of 82 (the other "paso" hits are the ordinary word,
  e.g. "me abro paso").
- Leftovers after the redo: 19 infinitive glosses (e.g. 198, 350, 1833), 3855 "pasar, partir,
  pasar" ("pass away" should be e.g. "desaparecer"), 472 transitive sense weaker than before.
  Fixed by hand later on 2026-12-03 (see "es-419 hand fixes" below).

**es-419 Hebrew check (2026-12-03):**
- `verify.py`: 8,674/8,674, no missing or extra entries. 3 flags: 1270 had a broken tag
  (`<i>Uso:</i)`), fixed by hand (original in `backup/es-419-uhl-hand/`); 6626 is a false positive
  (the English has the letter "x" where × is meant, and the Spanish uses ×).
- KJV senses came out right in a sample: "meat" -> "alimento" ("meat offering" -> "ofrenda de
  grano"), "discomfit" -> "derrotar", "quick" -> "vivo", "conversation" -> "conducta", "base" ->
  "vil". "prevent" (= go before) -> "prevenir" is borderline.
- English leftovers: one stray "of" in all entries; English word endings left in about 18 entries
  ("(-er)", "(-ing)", "(-est)", "(-ed)"), e.g. 8217 "bajo(-er, -mente)". "(-s)"/"(-es)" (33+7) are
  also Spanish plural endings.

**es-419 hand fixes (2026-12-03, evening):** 37 entries edited by hand (originals in `backup/es-419-hand/`),
plus 1270's broken tag fixed earlier, so 38 hand fixes in all:
- Greek (20): the 18 remaining infinitive glosses put in the first person ("examinar" -> "examino"),
  3855 -> "paso de largo, me voy, desaparezco", 472 `tr.:` back to "me opongo a", and 2853
  "me apegó" (past tense) -> "me apego".
- Hebrew (17): English word endings replaced with Spanish forms ("bajo(-er, -mente)" -> "bajo (más
  bajo, -mente)", "presentar(-ed, -ing)" -> "presentar(-ado, -ando)"), the untranslated 19
  "brandishing of a sword", 2505 "adulatar" -> "adular", and 6923 "prevenir" -> "anticiparse".
- After the fixes: no infinitive glosses, English endings or stray English words left;
  `verify.py` flags are the known false positives.

**Arabic and Russian trial (2026-12-03):** 5 Hebrew entries each (3, 100, 1254, 7307, 8034), all
valid; labels and Bible terms right (רוּחַ -> ريح … روح / ветер … дух), × and word endings kept.
Russian gave "× сторона" twice (for "× quarter" and "× side").

**Arabic run and check (2026-12-03/04, DentHolistic):** `temp/` is gitignored, so the work folder
was copied from plucky with rsync; only `out-ar/` is live there (es-419 and ru stay on plucky).
Started 14:29 after the 4B fine-tune finished; Greek took 4 h, Hebrew 7.6 h (about 3.2 s/entry).
All 63 `brief_modern` entries were translated from `brief_modern`. `verify.py --lang ar` now
reports no missing entries and no tag, Strong's or label problems. Its "mostly English" test (30%
Latin letters) missed most real errors, so these extra checks were run by hand: words mixing
Latin and Arabic letters, Latin words not in the English source, the Greek grammar labels, and
first-person glosses. All fixes were made by hand (retranslating repeated the same errors);
originals are in `backup/ar-ugl-v1/` (27) and `backup/ar-uhl-v1/` (131).
- Fixed (native review needed):
  - About 37 names half in Latin letters or left in English ("إمmanuel", "كaleb", "jada"),
    rewritten in Smith & Van Dyke spelling (عمانوئيل, كالب, ياداع, أهوليبامة, بعشا, فرمشتا…).
  - Judea rendered as Judah (يهوذا) in 6 Greek entries -> اليهودية.
  - "Arabia" left in English (13 entries): العربية in Greek (NT usage, Gal 1:17), بلاد العرب in
    Hebrew (OT usage, Isa 21:13). Unify if the reviewer prefers.
  - Bible book names in Hebrew references (Chronicles, Samuel, Joshua) and Usage words Chesed,
    Mazzoroth left in English.
  - 5 Hebrew entries with `</i)` for `</i>` (model typo before a "(").
  - `pass:` read as the verb "pass" (أمرّ, مرّ, انقضاء) in 7 Greek entries (620, 2046, 2137, 3911,
    4064, 5275, 5594) -> مجهول:; 2664 `intrans:` garbled (لَا زِمٌّ) and "cause to refrain" as أُسَبِّتُ.
  - Not first person: 1740 مجّدتُ -> أُمجّد, 560 يائس -> أيأس, 606 garbled, 5275 past tense.
  - Wrong senses: Hebrew 5827 "help" as نصر, 8273 "mirage" as الوهم, 4294 "chastising" as للتعذيب,
    2011 "Hinnom" as "Ben-Hinnom", 1292 Barachel, 1485 Gur-Baal; Greek 4253 "in front of", 66 "fierce".
  - KJV senses: 2416 "quick" as سريع -> حيّ, 6923 "prevent" as يمنع -> يسبق.
  - Hebrew words damaged in 82 Hebrew entries (found 2026-12-04 with the new Hebrew/Greek check):
    letters swapped for Arabic look-alikes ("אָדֹن", "دֹּד") or whole words rewritten in Arabic
    letters ("לֻבִּי" -> "لُبِّي"). Restored from the English source by script (the quoted Hebrew
    words in order); 2618 (Hebrew letters חסד for the name Chesed -> حسد) and 6501 by hand. The
    zip was repackaged; the DCS repo `ar_uhl` needs a new commit and push. es-419 has none.
- Accepted: 9 length-ratio flags (Arabic is shorter); 6626 × count (English source writes "x").
- Not checked yet:
  - A wider sample of archaic KJV words: a spot check of 9 found 2 wrong, so expect more.
  - Place names beyond Judea and Arabia.
  - The other Greek abbreviations (`lit.`, `met.`, `subst.`, `acc.`, `gen.`, `dat.`).
  - Vowel marks on first-person verbs: 3089 "I loose" had passive vowels (أُحَلُّ، أُفَكُّ, "I am
    loosed"), fixed to أَحُلُّ، أَفُكُّ. Found by chance; other vowelled verbs may have the same error.
  - Right-to-left display in the popup (Step 5).
- New checks (2026-12-04): `verify.py` now reports, for ar/fa/ru, words mixing Latin and the target
  script, Latin words not in the English source, all Latin words, and (fa) Arabic ي/ك.
  `translate_lexicon.py` `validate()` now also requires every Hebrew and Greek word to come back
  unchanged (compared after Unicode NFC, since the model often reorders vowel marks), so damaged
  entries are retried during a run. Copy both scripts to plucky before checking ru.

**Persian (fa), 2026-12-04, DentHolistic:** added to `translate_lexicon.py` (labels معنی: / کاربرد: /
منشأ:, Old Persian Version names, grammar labels مجهول: / میانه: / متعدی: / لازم: / جمع:, first
person "می‌گشایم"), with rules for Persian ی/ک, translated Bible book names, `pass:` as the passive
only, and "ریشه‌ای اصلی" without "یک". Trial on 15 entries: names, labels and first person right;
errors like Arabic's (620 `pass:` as "می‌گذرم:" before the rule, 8034 KJV "base" as پایه, 6923
"project" as "predict", a Hebrew letter swapped in 7417). The output uses «» quotes and Persian
digits in references; the popup only displays the HTML, so both are fine. Full run started
2026-12-04 07:24 (`run_fa.sh`, `out-fa/`, `run_fa.log`).

**Persian Greek check (2026-12-04):** 5,408/5,408 (one batch kept returning broken JSON; its 5
entries were translated one at a time, and the run scripts now do that automatically). Problems
found: 42 infinitive glosses, 29 with English word order (verb first: "می‌دهم به ازدواج"), 80 starting
with من, 9 `pass:` not marked passive, 8 names/words half in Latin letters, 3 entries written with
Arabic ي/ك. The verb rule was sharpened (verb last, no من, no infinitive) and 172 entries
retranslated into `fix-fa/`: verb glosses right in 137 of 162 (was 11). New versions were taken only
where they fixed the problem (134); the retranslation broke some other words (331 "curse" ->
"یک نفره", 4625 -> "سنگ‌لاغ"). The other 38 plus 4 more were fixed by hand, with Old Persian Version
names (فارص, حصرون, ارام, اپلیون, ابدّون) and 4683 "swaddling clothes" پوشک ("diaper") -> قنداق.
Originals in `backup/fa-ugl-v1/` (175). `verify.py` is now clean apart from `sinus` and `"de"`
(also in the English).

**Persian Hebrew check (2026-12-04 evening):** 8,674/8,674 (finished 17:21). Even with the new
Hebrew/Greek check, 157 entries kept damaged Hebrew words (the third attempt is kept); 156 restored
from the English by script as for Arabic, 415 by hand (ایل الوهی اسرائیل). Also fixed by hand: about
25 names half in Latin letters, including accented ones the check missed ("ابیمélec" -> ابیملک;
`verify.py` now catches accented Latin too, and finds none left in fa or ar), in Old Persian
Version spelling (ابراهیم, مدیان, منیامین, یاوان, نبوکدرصر, یدعیا, بعلیاداع…); Hades -> هاویه; 9
entries with Arabic ي/ك; wrong words (4595 "cloak" as مانتو -> ردا, 4334 "plain" as سنگر "trench"
-> جلگه, 1499 "plunder" as شیرجه "dive" -> غارت, 4216 "constellation" as کهکشان "galaxy"); 7368
Usage left in English; 7617 `</i)`; 1121, 1323, 8496 ×/Strong's; 396 KJV "meat" as گوشت -> خوراک.
Originals in `backup/fa-uhl-v1/` (200). Remaining flags: 7 length ratios and 6626 (as in ar).

**Indonesian (id), 2026-12-04, DentHolistic:** added to `translate_lexicon.py` (labels Arti: /
Penggunaan: / Asal:, Terjemahan Baru (LAI) names, grammar labels `pasif:`, `medial:`, `trans.:`,
`intrans.:`, `jmk.:`). Indonesian verbs have no person, so the prompt asks for the plain active verb
without "aku" ("I loose" -> "melepaskan") and the di- passive for "I am ..." ("disesatkan"), instead
of the first-person rule used for the other languages (decided 2026-12-04, author).
`verify.py` detects untranslated English for id with common-word lists, as for es-419 (id uses
Latin letters). Trial on 15 entries: names (Imanuel, Yesaya, Yudea, 1 Tawarikh, Yosua), labels,
`pasif:`, Hebrew words and the KJV "base" (hina) right; small errors: 6923 "kecewakan" (for
"mengecewakan"), "Arabia" (TB: "tanah Arab"), 7417 "Rimmon" (TB: "Rimon"). Full run queued after fa.

**Indonesian check (2026-12-05):** 8,674/8,674 Hebrew; the run stalled from 20:12 to 04:15 because LM
Studio stopped answering (requests timed out); ejecting the model restarted it. Much cleaner than
ar/fa, since Latin letters can't be swapped for look-alikes: 1 changed Hebrew word (8070), 2 `</i)`,
1 Greek entry left in English (4101). But the model put "aku" before 871 of 1,824 Greek verb
glosses despite the plain-verb rule; it was removed by script (892 entries). A word check (English
words that also occur in the English entry) found Bible words left in English, replaced in 63
entries with the Terjemahan Baru terms (linen -> lenan, cedar -> aras, eunuch -> sida-sida, hyssop
-> hisop, alabaster -> pualam…), and "meat" given as daging (flesh) where the KJV means food in 12
entries (-> makanan); 6923 "prevent" -> mendahului. Originals in `backup/id-ugl-v1/` (907) and
`backup/id-uhl-v1/` (65). Packaged as v0.1 (`tcResources/id/lexicons/`); DCS repos `id_ugl`/`id_uhl`
committed in `temp/`, not yet pushed. Not checked: whether es-419, ar and fa also give KJV "meat"
as flesh in other entries (fa 396 was fixed).

**Kannada Greek check (2026-12-06, not fixed yet):** 5,408/5,408. `verify.py`: 2 names half in Latin
letters (3637 "ಎighth", 5226 "ಸurrender"), 4722 "concealing" left in English, 130 length ratios. Scans:
- `pass:` read as "go"/"pass" (ಹೋಗು:, ಹಾದುಹೋಗು:, ದಾಟುತ್ತೇನೆ:) in 10 entries (522, 620, 635, 2137, 3911,
  4035, 4097, 4301, 5080, 5275), as in ar/fa. The other labels are consistent.
- ನಾನು ("I") added before a first-person verb in 169 brief and 254 long glosses despite the rule
  (can be removed by script, as "aku" was for id); 26 verb glosses not first person, some of them
  natural Kannada (dative ನನಗೆ ...).
- 89 glosses repeat a word where the English has two different ones (23 ಕೋಪಗೊಳ್ಳುತ್ತೇನೆ twice).
- Wrong meanings are much more common than in the other languages: in a random sample of 40 glosses,
  about 9 are wrong or poor, e.g. 1497 "false god" -> ಕುಡುಕ ದೇವರು ("drunkard god"), 3909 "I chance to
  meet" -> ಕಾಸ್ಮಿಕವಾಗಿ ("cosmically"), 693 "made of silver" -> ರೂಪಾಳಿ (not a word; ಬೆಳ್ಳಿ), 4760 "camp"
  transliterated, 252 "salty" -> ಮಿಂಚಿನ, 2531 "just as" -> "however", 3525 "sober" -> "appropriate".
  At that rate hand fixing isn't practical; this needs a better model for Kannada or a full native review.

**Hindi (hi) trial, 2026-12-15 (this Mac, LM Studio `qwen4-35b-a3b-mlx`):** added to `translate_lexicon.py`
(labels अर्थ: / प्रयोग: / स्रोत:, names in IRV spelling as in tC's Hindi GLT: यरूशलेम, मूसा, याफा, यशायाह, यहूदिया,
इम्मानुएल; grammar labels कर्मवाच्य: / मध्यवाच्य: / सकर्मक: / अकर्मक: / बहुवचन:; verbs as "-ता हूँ" without मैं). These
choices need a Hindi speaker. Same 15 Greek + 15 Hebrew entries in each run (`trial-hi*` in the work folder):
- qwen4 ignores `reasoning_effort: "none"`, `chat_template_kwargs`, `/no_think` and similar switches: it still thinks
  (85-90% of output tokens, about 3,000-6,000 per batch of 5). Thinking: 484 s Hebrew, 129 s Greek (4 workers).
- Prefilling the reply with an empty `<think></think>` block stops the thinking (new `--prefill` option): 43 s
  Hebrew, 18 s Greek (8 workers), about 10x faster. But in 1 of 3 Hebrew batches the model ended every `long` field
  mid-sentence, in all 3 attempts (and the third, cut-short attempt was kept). Also more rule slips: infinitive
  glosses (472, 3909), मैं added (23, 1740, 4683).
- So `--prefill` now applies to the first attempt only; retries think. The cut-short batch then came back complete.
- qwen3.8-27b (thinking off) for comparison: 63-78 s per Greek batch, two Hebrew batches failed with HTTP 500 (likely
  both models loaded at once; not checked). More wrong meanings in Greek: 3909 "I chance to meet" -> सामने आता हूँ
  twice, 1740 "I glorify" -> मंगल करता हूँ ("I bless"), 4683 garbled ("बंदने की वस्त्रों"), 620 "am reserved" -> सुरक्षित.
- Errors in every run: 4683 "swaddling clothes" as रजाई ("quilt") in qwen4; 6923 KJV "prevent" (= go before) as
  रोकना ("hinder") in all runs. Decision for the full run: qwen4 with `--prefill` (author to confirm).

**Russian check (2026-12-04):** `verify.py --lang ru` plus a scan for English words (3+ Latin
letters) and for Greek "I ..." glosses rendered as infinitives (-ть/-ти/-чь).
- First pass: nothing missing, labels right, grammar abbreviations consistent (`перен.:`, `букв.:`,
  `сред.:`, `страд.:`, `сущ.:`, `мн.:`). Of 1,824 Greek "I ..." glosses, 1,461 start with a first-person verb.
- Problems: Greek 785-789 came back in English (one bad batch); about 50 entries with leftover
  English words (often "pieces", also "administrator", "affliction", the whole Usage list of H7368);
  105 Greek verbs as infinitives; H7617 broken tag `<i>Употребление:</i)`.
- Fix: retranslated the 154 flagged entries (`fix-ru/`, batches of 3, extra rules via the
  `LEX_EXTRA_RULES` environment variable); kept the 99 that scored better (originals in
  `backup/ru-before-fix/`). The model still left "pieces" and some infinitives, so 46 Greek and 12
  Hebrew entries were fixed by hand (`hand_fix_ru.py`, originals in `backup/ru-hand/`), including
  H1861 "goad" (was праща "sling", now рожон) and four length-warning entries (698, 1720, 2997, 3716).
- Accepted: about 70 length-ratio flags (Russian first-person verbs are short); G3972 "Paulus";
  H6626 × count; English words given as examples in H1993 ('hum') and H4292 ('to dust'); H1861 dor-bawn'.
- Not checked: the 258 Greek "I ..." glosses whose first word is neither clearly first person nor an
  infinitive; a wider sample of KJV senses and names. Needs a Russian-speaking reviewer.

**Incident (2026-12-03, about 9:30 am):** LM Studio unloaded `qwen3.8-27b` (other `uw-tw-qwen3-*`
models were loaded). Every request got HTTP 400 "model not found"; the script gave up on each batch
after 3 tries, so the rest of es-419 Hebrew and all of ar/ru "finished" in seconds with nothing
written, and the run printed "ALL DONE". Nothing written was lost. Fixes:
- LM Studio: just-in-time model loading turned on (author), so a request loads the model.
- Script: on HTTP 400/404 or a connection error it waits for the model (checking every minute, up
  to 2 hours) without using up an attempt; at the end it exits with an error if any entry is
  missing, and `run_queue.sh` stops there instead of reporting success.
- Watchers wait on a process id: `pgrep -f <text>` also matched the watching shell's own command.

### Step 5. Package and test in the app (to do)

1. Fix or accept the leftovers from Step 4 for each language (es-419 done 2026-12-03).
2. Zip each as `tcResources/<lang>/lexicons/{ugl,uhl}/v0.1_Door43-Catalog/contents.zip`, in the
   same layout as English: a `content/` folder entry (mode 40755), then the files (mode 100644) in
   numeric order; Hebrew also gets the English `index.json` (id -> Hebrew word, the same in every
   language). Without the folder mode the unzipped `content/` can't be opened (found and fixed
   while packaging es-419). **es-419 packaged as v0.1 on 2026-12-03** (author's choice of version):
   Greek 942,368 bytes, Hebrew 2,255,022 bytes; unzipped, all 5,408 + 8,674 entries match `out/`.
   **ar packaged as v0.1 on 2026-12-04** with `package_lexicon.py --lang ar` (now in `scripts/lexicons/`)
   (same layout; it also writes the DCS repo content to `temp/<lang>_<lex>/`): Greek 1,014,859
   bytes, Hebrew 2,412,896 bytes; unzipped, all entries match `out-ar/`.
3. With the Step 1 build (installed), set the GL to es-419 and check the popups in translationWords,
   translationNotes and wordAlignment: Spanish where translated, English otherwise.
4. Check that GL selection and the AI suggestions prompt (English gloss) are unchanged with a GL
   lexicon present.
5. Repeat for ar (check right-to-left display of the HTML in the popup) and ru.

### Step 6. Publish on DCS (es-419 done 2026-12-03, ru done 2026-12-05)

Repos `test_org/es-419_ugl` and `test_org/es-419_uhl`, built in `temp/es-419_ugl` and
`temp/es-419_uhl` and pushed by the author. Same layout as `en_ugl`: `manifest.yaml`, `README.md`,
`<lex>/v0/content/<n>.json` (pretty-printed, as in en_ugl), and `uhl/v0/index.json` for Hebrew.
- Manifest: language es-419 ("Español (Latin American Spanish)", the es-419 GLT's title), version
  0.1, CC BY-SA 4.0, checking level 0, source `en ugl 0.3` / `en uhl 0.1`, categories `lex-nt` /
  `lex-ot` (`en_uhl` says `lex-nt`, which looks wrong). The description says it is a machine
  translation with 38 hand fixes, not yet reviewed by a Spanish speaker; the Hebrew one keeps the
  Open Scriptures credit (CC BY 4.0).
- README: source, how it was made (model, prompt rules, checks, fixes), fields, editing, license.
  Translation scripts are not included (open question 4).
- Content matches the tcResources zips. Initial commits: `89989c2` (ugl), `777eb12` (uhl);
  `master` on DCS matches (checked with `git ls-remote`).
- Edits from now on: change the DCS repo first, then rebuild the tcResources zip as a new version
  folder (e.g. `v0.2_Door43-Catalog`) so installed copies update.

Russian: `test_org/ru_ugl` and `test_org/ru_uhl`, built the same way in `temp/ru_ugl` and
`temp/ru_uhl` and pushed by the author. Manifest language `ru` ("Русский (Russian)"), titles
"Греческий лексикон на русском" / "Еврейский лексикон на русском"; the description and README record
154 entries translated again and 58 fixed by hand, not yet reviewed by a Russian speaker. Content
matches the tcResources zips. Initial commits `9b37838` (ugl), `d16df17` (uhl); `master` on DCS matches.

### Step 7. UBS lexicons: retranslate from en_uhl 0.3 and en_ugl 0.6 (ru done 2026-12-24, hi done 2026-12-25, ar and fa built 2026-12-26)

The English lexicons were converted to the UBS dictionaries:
[unfoldingWord/en_uhl](https://git.door43.org/unfoldingWord/en_uhl) 0.3 (UBS Dictionary of Biblical
Hebrew, Strong's where UBS has no entry) and [unfoldingWord/en_ugl](https://git.door43.org/unfoldingWord/en_ugl)
0.6 (UBS Dictionary of the Greek New Testament, Dodson where UBS has no entry). An entry now has
`senses` (definition, glosses, comments, domains, references), so Steps 2-4 don't carry over; this round
uses new scripts.

**Scripts** (`scripts/lexicons/`):
- `translate_ubs.py --src <en repo> --lex uhl|ugl --lang ru|hi --out out-<lang>/content`: sends each sense's
  definition, glosses and comments (Greek also `notes`; Hebrew `notes` are text-critical lists of Bible versions
  with English quotes, so they stay English) to Hy-MT3 (`hy-mt3-30b-a3b`, `--think`) on the
  LM Studio server at 192.168.142.88 (`LEX_BASE`). One output file per entry: `<n>.json`, `<n>~<k>.json` for
  `otherEntries`, `u<i>.json` for `unnumbered.json`. `--domains <file>` translates the domain names
  instead. Resumable; `--ids` and `--max-entries 1` redo single entries. Every answer is checked
  (`validate()`): same number of senses and glosses, original-language words and numbers unchanged, same
  `>`/`=` count in glosses, no new Latin words, no field copied unchanged (added 2026-12-24), length ratio.
  Skips entries already written when it starts a batch, so two servers can share one list (one forward, one
  with the keys reversed through `--ids`; added 2026-12-24).
- `build_ubs.py`: builds the translated repo from the English repo and the output: replaces the sense
  texts, maps domains through the translated names, rebuilds `brief` and `long` with the English rules
  (`--selftest` rebuilds English from itself: identical), takes entries without senses (Strong's, Dodson)
  from the previous translated version (`--old`, `--old-en`; old HTML tags removed) plus `--hand` data where
  the English changed, copies `index.json`, writes `manifest.yaml` and `LICENSE`.
- Use `/usr/bin/python3`: macOS Local Network privacy blocks miniconda's python from reaching the server.

**Work folders** (gitignored): `temp/ru_uhl_ubs/`, `temp/ru_ugl_ubs/` (`src/` en repo clone, `out-ru/content/`,
`domains-ru.json`, `check/` review scripts and results, `backup/<fix>/` the files before each fix, `build/`);
`temp/hi_uhl_ubs/`, `temp/hi_ugl_ubs/`, `temp/hi_run.sh` for Hindi.
`temp/ar_uhl_ubs/`, `temp/ar_ugl_ubs/`, `temp/fa_uhl_ubs/`, `temp/fa_ugl_ubs/` for Arabic and Persian; their
shared scripts are in `temp/` (listed below).

**Russian, what was done:**
- Translated Hebrew (8,977 items with senses; run started 2026-12-23 11:48) and Greek (5,549; 2026-12-23 17:36 to
  12-24 04:20). A server outage (2026-12-24 00:40-03:20) left
  12 Greek entries failing: 3 succeeded on retry, 9 written by hand (4 because of English typos).
- Domain names translated (Hebrew 386, Greek 732) and corrected by hand (`check/domains_ru_hand.py`).
- Claude Sonnet reviewed the flagged entries and samples. Hebrew: flagged 26 (13 clean, 10 minor, 3 serious),
  sample 80 (57/14/9); fixes in 44 entries. Greek: flagged 26 (15/9/2), samples 40 + 40 (25/13/2, 33/6/1);
  45 fixes in 33 entries.
- "ссылка" (for "reference to") replaced by "указание" or "применительно к" with the agreement fixed
  (Hebrew 90 entries, Greek 73).
- Hebrew names changed to Synodal spelling (`check/names_synodal.py`, `names_apply.py`): about 1,420 glosses
  in about 1,020 entries, found through each sense's verses in the 1876 Synodal text (open-bibles, Zefania
  XML). The Synodal text uses Hebrew verse numbers, so UHB references are mapped with the UHB `\va`/`\ca`
  markers. Rules guard against picking the wrong name in a list verse (same first-letter class, same
  number of hyphens), inflected forms and gentilics. Sonnet check of 200: 188 right. Names in definitions
  were left alone: replacing them in running text gave wrong forms (Ахава -> Агава).
- English updated during the work: en_uhl 0.3 (190 changed, 29 added, 3 removed: 219 retranslated) and
  en_ugl (96 changed or added, 26 removed: 42 reused because the text had only moved, 54 retranslated).
- Build (2026-12-24): `unnumbered.json` had been missed (2 Hebrew, 88 Greek items translated then; one Greek
  note-only entry by hand). The new "copied unchanged" check found 27 Hebrew and 32 Greek entries with glosses
  left in English (worst: Greek 1519 εἰς, 17 senses); retranslated, the rest by hand. English words left
  inside sentences fixed ("near" -> "близ" and 5 Greek entries). 23 Hebrew Strong's entries whose English
  changed got new briefs by hand (3 also a new `long`). All warnings reviewed.
- Final check: same file names as English, every entry translated, no empty `brief`/`long`, no `<` or `&`
  in `long`. Left in Latin letters on purpose: species names, abbreviations (LXX, TEV), the `Jenni`
  citations in H1119. `notes` (Hebrew), `uhlBrief` and `dodsonBrief` stay English.
- Published as ru_uhl 0.3 and ru_ugl 0.4 (above the tcResources versions 0.2 and 0.3) in
  `unfoldingWord/ru_uhl` and `unfoldingWord/ru_ugl`, branch `updated-with-UBS-content` (`232533b`, `4d2e547`,
  pushed by the author), built in `temp/uw/`. README and LICENSE in Russian. The author updates tcResources
  with their own script.

**Russian names, after the build (2026-12-24/25):**
- Tried RLOB (ru_gl `ru_rlob`, latest release, not master) for names with Synodal where RLOB has no verse; the
  author then went back to Synodal, and the RLOB changes were reverted.
- Greek names changed to Synodal (`ru_ugl_ubs/check/names_synodal_nt.py`): 146 glosses, with 9 hand overrides
  (where the Synodal text follows another Greek reading, the gloss keeps the Greek word's own name); Hebrew
  Abinadab "Аминадав" was already Synodal. ru_ugl rebuilt and copied into `temp/uw/ru_ugl` with README,
  LICENSE and manifest notes; the author commits and pushes.

**Hindi, what was done (2026-12-24/25):**
- Runs: the remote server (`hi_run.sh`) finished Hebrew 2026-12-24 13:19 and Greek 17:45. LM Studio on this
  Mac (same model, 4 parallel requests) worked the Greek list from the other end (`hi_ugl_local.sh`).
- Hy-MT3 is much weaker in Hindi than in Russian. Problems found: glosses left in English (194 Hebrew
  entries; Greek 338 entries, still 146 after a second round), even 2-letter names (On, Hor); the prompt
  example "X" copied literally (Hebrew 24, Greek 53 entries); Hebrew/Greek words with Devanagari letters
  mixed in; romanized Hindi, `�`, Chinese or Arabic characters; book names not in the IRV form or the wrong
  book; "नया नियम में" for the oblique "नए नियम में"; "apparatus" rendered several ways.
- Two retranslation rounds (`hi_uhl_retry*.sh`, `hi_retry2.sh`, both servers); what was left went to Claude
  Sonnet: 659 glosses still in English plus 88 half-English ones, 9 entries the model could not do (including
  the note-only u32), the placeholders.
- Sonnet review: Hebrew flagged 24 (5/13/6), sample 80 (57/17/6), 103 fixes in 61 entries; Greek flagged
  38 + 38 (12/21/5, 15/19/4), sample 80 (53/22/5), 157 fixes in 76 entries. Domain names: Hebrew 134 of 386
  corrected, Greek 142 of 732.
- Names from the Hindi IRV (hin2017, `irv.json`, English versification so no verse map) with
  `hi_uhl_ubs/check/names_irv.py --lex uhl|ugl`. Matching by spelling alone was unsafe (Xerxes -> कर्कस), so
  every candidate went to Sonnet with its verses, and every change was checked to occur in the verses.
  Hebrew 2,805 glosses, Greek 349 (Tabitha -> तबीता by hand); textual-variant names keep the Greek word's name.
- "tribe": जनजाति -> गोत्र for Israel's tribes (423 fields, `apply_tribe.py`); जनजाति kept for "tribe" in
  general; doubtful non-Israelite cases kept गोत्र (author).
- Lexicon-wide fixes: 401 "नया नियम में" -> "नए नियम में"; "apparatus" -> पाठ-भेद टिप्पणी (159); IRV book names
  before chapter:verse (235) and 5 references to the wrong book (`fix_book_names.py`); 25 Greek words restored
  from English; 25 fields with broken characters.
- Entries without senses from Hindi v0.2 (`--old`); 23 Hebrew Strong's entries whose English changed got new
  Hindi briefs by hand (3 also a new `long`; `strongs_hi_hand.py`).
- Final check (`verify_build.py`): same file names as English, every entry translated, no empty or broken
  `brief`/`long`. Latin letters left are JSON keys, book codes, `source`, `uhlBrief`/`dodsonBrief`, Hebrew
  `notes` and the `Jenni` citations.
- Built as hi_uhl 0.3 and hi_ugl 0.3 (above v0.2) and copied into `temp/uw/hi_uhl`, `temp/uw/hi_ugl`, branch
  `updated-with-UBS-content` (not committed). Repo manifests edited in their existing format (`lex-ot`/`lex-nt`,
  checking level 0); README and LICENSE written in Hindi by Claude, not checked by a Hindi speaker.
- Needs a Hindi reviewer most: postpositions and pronouns in Sonnet's fixes, domain labels, group-name forms
  (गोत्र for non-Israelite tribes, gentilics such as मादी).

**Arabic and Persian, what was done (2026-12-25/26):**
- Translated with Hy-MT3 on both servers, then reviewed with Sonnet (flagged entries and a sample of 80 per
  lexicon; Persian Greek: flagged 115 in three parts, 175 fixes in 104 entries).
- Retranslation in batches often copied English glosses unchanged. Retrying each entry alone
  (`--max-entries 1`, `temp/ar_retry2.sh`) fixed most; Sonnet translated the rest (Arabic Hebrew 29 glosses,
  Arabic Greek 182, Persian Greek 75).
- Original-language words corrupted by the model (Arabic letters mixed into Greek/Hebrew, one-letter prefixes
  like وَ glued on) restored from the English with `temp/restore_ol.py <lang> <lex> [--apply]`: Arabic Greek 31,
  Persian Hebrew 1, Persian Greek 67. Left: source typos in en_ugl (2917, 2919, 2920 κρίνωκρίσις; 2185
  ἐφικνέομαιφθάνω), worth reporting upstream.
- Names from public-domain Bibles on eBible.org: Smith & Van Dyck (`arb-vd`) and Old Persian Version (`pesOPV`),
  with `temp/names_bible.py --lang ar|fa --lex uhl|ugl [--apply]`. Clear matches were accepted automatically
  (similarity >= 0.8 and 0.15 ahead of any other word in the verses, gentilics excluded); 15 Sonnet agents
  reviewed the rest with the verses. Overrides in `check/names-<lang>-<lex>-override.json` keep
  transliterations where the Bible translates a name (Ebenezer, Orion), reject wrong people (Toah -> Noah,
  Jether -> Jethro), and keep the textual-variant (u*) names. Changes with very different spellings were set
  aside and triaged: 117 accepted, 44 rejected. Entries changed: Arabic Hebrew 1,833, Greek 330; Persian
  Hebrew 2,027, Greek 363. Glosses only; names in definitions keep the model's spelling. YHWH is kept in
  Persian glosses.
- 23 entries the model never produced (Arabic Hebrew 7 including היה and נתן, Arabic Greek 11, Persian 5) were
  translated by Sonnet (`check/missing-requests.json`, `missing-sonnet*.json`, `temp/apply_missing.py`).
- English words left in definitions, comments and notes: `temp/english_words.py` lists fields with Latin
  letters, filtered to dictionary words; Sonnet fixed 165 fields (`temp/cleanup/english-*`,
  `temp/apply_english.py`), keeping species names, sources (TEV, HALOT) and comments about English words.
- Characters (`temp/odd_chars.py`, `temp/fix_chars.py`): CJK characters (4808, 1722), Persian ی/ک in Arabic
  and Arabic ي/ك in Persian, Persian digits, „…“ -> «…»; 31 entries.
- Domain names (`temp/domains_review.py` lists each label with example glosses): Sonnet corrected Arabic
  Hebrew 293 of 386, Greek 523 of 732; Persian Hebrew 305, Greek 564 (wrong plurals such as الوفورات,
  wrong senses such as Bear -> "bears"); one rendering per English word across both lexicons.
- Entries without senses from the ar/fa 0.1 repos; the same 23 Hebrew Strong's entries as for Hindi got new
  briefs (`check/strongs_<lang>_hand.json`), Greek u32 its note (`check/hand_ugl.json`).
- Built with `temp/build_arfa.sh <uhl version> <ugl version>` as ar_uhl/fa_uhl 0.3 and ar_ugl/fa_ugl 0.4
  (author); `verify_build.py` passed for all four. Copied into `temp/uw/{ar,fa}_{uhl,ugl}` (on `master`, not
  committed) with an English README.md, README.ar.md / README.fa.md and a translated LICENSE (marked as a
  translation of the English), all written by Claude.
- Needs a native reviewer most: the Sonnet-written entries and briefs, doubtful domain labels (Change,
  Non-Whole, Play), names where the Bible has two spellings, built gentilics, the README and LICENSE wording.

**Lessons:**
- The answer check must also catch text copied unchanged: an untranslated gloss has no "new" Latin words.
- Replace whole phrases, not single words, when fixing a term in Russian: "любую ссылку" ->
  "любую указание" broke the agreement.
- Name fixes from a Bible text need the verse-number map and guards against neighbouring names; apply them
  to glosses only.
- A single-sense `long` has no "(a)"; the builder's self-test found it.
- No placeholders in prompt examples: Hy-MT3 copied "X" from "descendant of X" into Hindi output. All examples
  now use real words (`descendant of Esau` -> `एसाव का वंशज`). The Russian prompt still has one
  ("переносное значение X"); fix it before another Russian run.
- The untranslated check must also catch 1-2 letter glosses: scan every gloss for Latin letters.
- Fixing corrupted original-language words: cover `notes` as well as senses.
- Check book names in references against the target Bible's own book headers (USFM `\h`), and check case
  after postpositions (Hindi oblique) with a regex across the whole lexicon.
- Name matching needs the verses and a reviewer, not spelling similarity alone.
- Retranslating in batches copies English glosses; send such entries one at a time (`--max-entries 1`).
- Agents that share the scratchpad overwrite each other's files: give each its own folder.
- Every Sonnet agent writes only its own output file; apply with a script that changes a field only if it
  still holds the text the agent saw.
- When fixes from different passes touch the same fields, compare after normalizing (`apply_english.py`
  compares after `fix_chars.py`'s letter mapping), or later fixes are skipped as "changed since".

## 3. Risks

- **Machine translation of a reference work.** Fluent output can still be wrong, especially for
  archaic KJV senses and Greek grammar. The automatic checks only catch structural problems; a
  native speaker should review a sample before shipping (open question 1).
- **Long unattended runs.** About 2.5 days of machine time for three languages (es-419 started 2026-12-02). LM Studio must stay
  up with the model available; another job on the same server slows the run.
- **Prompt changed mid-project.** es-419 Hebrew is being translated with the prompt from before the
  2026-12-03 rules; those rules target Greek entries, so this shouldn't matter, but check.
- **Arabic in the popup.** The HTML is mixed right-to-left and left-to-right (Strong's numbers,
  Hebrew/Greek words); it may display badly.

## 4. Open questions

1. Who reviews each language, and how big a sample is enough to ship?
2. Source of truth: decided 2026-12-03 (author): on DCS like English, version v0.1. es-419 is in
   https://git.door43.org/test_org/es-419_ugl and https://git.door43.org/test_org/es-419_uhl (see Step 6).
3. License/attribution: Dodson is public domain; the Hebrew lexicon is CC BY 4.0 (Open Scriptures).
   The translations need the same attribution, and the About -> Licenses screen may need entries.
4. ~~Should the scripts move from `temp/` into the repo?~~ Moved to `scripts/lexicons/` (2026-12-05,
   author). Kannada added to them the same day; the older copies in plucky's work folder are no longer used.
5. More languages later: which GLs, and is a smaller/faster model good enough?

## Results

- 2026-12-01: trials on 15 Hebrew entries (thinking off/on, KJV rule); chose thinking off.
- 2026-12-02: Step 1 code done (uncommitted); decided popups use the GL lexicon, AI prompt keeps
  English.
- 2026-12-03: es-419 Greek done (5,408), checked and 575 entries retranslated with the revised
  prompt; es-419 Hebrew resumed after the model-unload incident. Arabic briefly put on hold, then
  re-queued after Russian; after a short mix-up Arabic is paused (14 Greek entries done) and the order
  is es-419 -> ru (author). Later the same day Arabic was moved to DentHolistic and started after
  the 4B fine-tune there finished.
- 2026-12-03 21:11: es-419 finished (5,408 Greek + 8,674 Hebrew), checked; 1 entry fixed by hand.
  Russian started.
- 2026-12-03 21:45: es-419 leftovers fixed by hand (37 entries); wordAlignment lexicon tests added.
- 2026-12-03 21:55: es-419 packaged as v0.1 in `tcResources/es-419/lexicons/{ugl,uhl}`.
- 2026-12-03: es-419 repos published on DCS: `test_org/es-419_ugl`, `test_org/es-419_uhl`.
- 2026-12-04: Arabic done (Greek + Hebrew), checked, and 76 entries fixed by hand.
- 2026-12-04 06:45: Arabic packaged as v0.1 in `tcResources/ar/lexicons/{ugl,uhl}`; DCS repos
  `ar_ugl`/`ar_uhl` prepared locally (`temp/ar_ugl`, `temp/ar_uhl`) and pushed to DCS
  (https://git.door43.org/test_org/ar_ugl, https://git.door43.org/test_org/ar_uhl; author).
- 2026-12-04 07:20: 82 Arabic Hebrew entries with damaged Hebrew words repaired; Persian run started.
- 2026-12-04 08:00: Indonesian added and trialled; queued to start when Persian finishes.
- 2026-12-04 10:25: Persian Greek checked and fixed (175 entries); Persian Hebrew running.
- 2026-12-04 21:30: Persian Hebrew checked and fixed (200 entries); Indonesian Hebrew running.
- 2026-12-05 04:20: Persian packaged as v0.1 in `tcResources/fa/lexicons/{ugl,uhl}` (Greek 1,042,134
  bytes, Hebrew 2,520,602 bytes; unzipped, all entries match `out-fa/`); DCS repos `fa_ugl`/`fa_uhl`
- 2026-12-05 09:50: Indonesian done, checked (972 entries fixed) and packaged; scripts moved to `scripts/lexicons/`.
  committed in `temp/` and pushed to DCS (https://git.door43.org/test_org/fa_ugl, https://git.door43.org/test_org/fa_uhl; author).
- Indonesian stalled since 20:12 (LM Studio not responding).
- 2026-12-04: Arabic done (Greek + Hebrew), checked, and about 75 entries fixed by hand.
- 2026-12-04 17:16: Russian done (Greek + Hebrew); 154 entries retranslated with stricter rules, 99
  improved and kept; 46 Greek + 12 Hebrew fixed by hand.
- 2026-12-05: ru packaged as v0.1 in `tcResources/ru/lexicons/{ugl,uhl}` (same zip layout as
  es-419; `uhl/index.json` copied from en).
- 2026-12-05: ru repos published on DCS: `test_org/ru_ugl`, `test_org/ru_uhl`.
- 2026-12-05: Kannada (`kn`) added (author). Settings in `translate_lexicon.py` (labels ಅರ್ಥ / ಬಳಕೆ / ಮೂಲ,
  Kannada Bible (BSI) names, Kannada grammar terms) plus Kannada-only rules (`extra`): no separate
  word for "I" (the first trial put ನಿನ್ನದು "yours" before every Greek verb), keep synonyms distinct,
  `"H24" ಇದರಿಂದ` for "from", no transliterated English. Trial of 10 entries (`trial-kn`, `trial-kn2`):
  structure fine, but some wrong meanings (H100 "rush" as ಕಾಳು "grain", G1556 "avenge" as ಪೋಷಿಸು
  "nourish"), so Kannada needs a native reviewer more than es-419/ru. My Kannada label and grammar-term
  choices also need checking by a Kannada speaker. Full run started 05:37 EST.
- 2026-12-05 06:01: Kannada run had stopped at 05:46 when the IDE crashed (154 Greek entries done);
  restarted with `nohup` so it no longer depends on the IDE session.
- 2026-12-05 10:47: Kannada stalled from 09:06 (every request timed out, as with Indonesian) until the
  model was ejected in LM Studio (author). Kannada (`LANGS['kn']` with its `extra` rules, `verify.py`
  labels and script range) added to `scripts/lexicons/`; the prompt is identical to the one the run
  started with. The run was switched to `scripts/lexicons/run_lexicon.sh kn` (3,327 Greek entries done).
- 2026-12-06 05:11: Kannada Hebrew stalled 02:45-05:10 (model reloaded, author). Added
  `scripts/lexicons/lmstudio_watchdog.sh` (unloads the model after 20 min with no new entry; JIT
  loading brings it back); running for kn. Kannada Greek checked: about 1 gloss in 5 wrong in a sample.
- 2026-12-06: Kannada dropped for now (author) because of the meaning errors; run and watchdog stopped,
  output kept in `out-kn/` (Greek complete, Hebrew partial). Revisit with a better model.
- 2026-12-15 06:09: Hindi full run started on this Mac (`LEX_MODEL=qwen4-35b-a3b-mlx LEX_ARGS=--prefill
  run_lexicon.sh hi`, with the watchdog), after the 141 reviewed `long_modern` entries were copied into
  `src/ugl` (old files in `backup/src-ugl-v0.3/`). Greek ETA about 2 h, then Hebrew.
- Queued after it (`run_longmodern.sh` in the work folder): the 141 `long_modern` entries retranslated for
  es-419, ru, ar and fa into `longmodern/<lang>/`, with the same model, to be checked and then merged and
  repackaged. id isn't on this Mac (DentHolistic); kn was dropped. The retranslation replaces 4 hand fixes
  (es-419 472, 2853; ru 2553, 2997): check those by hand before merging.
- 2026-12-15 16:19: Hindi run done (about 10 h). Hebrew 4981 and 5361 failed every retry because the model
  answered under the wrong id (4986, 5369): written by hand from its text (name मिती for "Mithnite" not
  checked against IRV). `verify.py --lang hi` then flagged 421 entries (58 Greek, 363 Hebrew), far more than
  ru: names half in Latin (`बaal`, `हिजकियahu`), English left in, 15 untranslated `Source:` labels, 6 changed
  Hebrew words. The no-thinking first attempt (`--prefill`) is much weaker in Hindi than in other languages.
- The `longmodern` queue started when Hindi ended and was stopped on request at 16:28: es-419 and ru done
  (141 each), ar 110 of 141, fa not started; output only in `longmodern/`, nothing merged. On hold.
- Retried the 421 with `--think` on every attempt (old files in `backup/hi-before-redo/`): about 4.5 h, at
  2.5-3.3 min per batch of 5. Left 19 flagged; those redone one per request (`backup/hi-before-redo2/`), then 3
  hand fixes (2042 English "provokes", 2492 `moटा`, 6288 a broken Hebrew letter). Final verify: Greek and Hebrew
  complete, no labels, mostly-English or new-Latin flags; left are 7504 (Latin "raphah, riphah" kept from the
  English), Hebrew 19 brief length 0.55, and 70 Greek length flags (spot-checked: Hindi verb forms are longer).
- qwen4 thinking controls tested again in LM Studio (MLX): `reasoning_effort` `low`/`high`/default and
  `chat_template_kwargs.reasoning_effort` make no consistent difference (500-1,400 reasoning tokens either way);
  `"off"` is rejected with HTTP 400. The empty `<think></think>` prefill is still the only way to turn it off.
- 2026-12-15/16: `long_modern` update of the Greek lexicons. Retranslating the 141 entries (`run_longmodern.sh`,
  qwen4) changed 133-139 per language, often for the worse (added "yo"/"я", infinitives, words repeated, English
  left in), so it was not used. Instead `temp/es-419_lexicons/compare_longmodern.py` asked qwen4 (thinking on)
  whether each old translation already says what `long_modern` says: keep 515, update 49 (es-419 22, ru 8,
  ar 10, fa 9; verdicts in `longmodern/compare-<lang>.json`). Those 49 were edited by hand from the old
  translation (staged in `longmodern/final/`), which also fixed a few old errors (es-419 4141 "hundo",
  ar 2354/3649 wrong verbs, ar 1282 "saw" read as "see"). The 4 earlier hand fixes were kept.
  Merged and packaged as Greek v0.2 for es-419, ru, ar and fa (`package_lexicon.py --lex ugl --version v0.2`;
  ar/fa `config.json` copied, v0.1 removed); ar and fa working copies rebuilt in `out-ar`/`out-fa` from their
  DCS repos (cloned to `temp/ar_ugl`, `temp/fa_ugl`). Repo commits with manifest 0.2 (source en_ugl 0.4) and a
  README "Version 0.2" section, not pushed. Added "do not add я" to the Russian prompt.
- 2026-12-23 11:48 to 12-24: UBS round (Step 7). Russian Hebrew and Greek translated with Hy-MT3, reviewed with
  Sonnet, Hebrew names changed to Synodal spelling, entries changed by the en_uhl/en_ugl updates retranslated,
  final files built with `build_ubs.py` and checked; ru_uhl 0.3 and ru_ugl 0.4 pushed to
  `unfoldingWord/ru_uhl`, `ru_ugl` branch `updated-with-UBS-content` (author). Hindi paused after 1,867 Hebrew entries.
- 2026-12-24/25: Hindi finished on two servers (remote + this Mac), retranslated twice, rest by Sonnet; names
  to IRV, गोत्र for Israel's tribes, book names, NT case and apparatus fixed; hi_uhl 0.3 and hi_ugl 0.3 built
  and copied into `temp/uw/hi_*` (branch `updated-with-UBS-content`, not committed). Russian Greek names
  changed to Synodal (146) after an RLOB trial was reverted.
- 2026-12-25/26: Arabic and Persian UBS round: Hy-MT3 on both servers, Sonnet review, single-entry retries,
  original-language words restored, names to Smith & Van Dyck / Old Persian Version, missing entries,
  English words, characters and domain names fixed; ar/fa uhl 0.3 and ugl 0.4 built and copied into
  `temp/uw/{ar,fa}_*` (not committed).
