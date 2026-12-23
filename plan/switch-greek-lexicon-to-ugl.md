# Plan (draft, paused 2026-12-15): Switch the English Greek lexicon (en ugl) to unfoldingWord/en_ugl

Status: exploration done; **4 decisions open** (below). No files changed, nothing pushed.
Related: `plan/improve-greek-lexicon.md` (Dodson work: brief_modern, v0.3, v0.4 long_modern),
`plan/ai-translate-lexicon.md`, `scripts/lexicons/`.

## Context

The bundled Greek lexicon is Dodson's public-domain glossary (via `test_org/en_ugl`). The user wants
to use the unfoldingWord® Greek Lexicon instead: https://git.door43.org/unfoldingWord/en_ugl
(CC BY-SA 4.0, based on Abbott-Smith 1922, richer per-sense definitions and glosses).

## Findings (checked 2026-12-15)

### Current bundled lexicon
- `tcResources/en/lexicons/ugl/v0.3_Door43-Catalog/contents.zip`: `content/` folder entry +
  5,408 `content/<n>.json` (n = 1..5624), `{"brief", "brief_modern"?, "long"}`. No index.json.
- Readers:
  - `long` → tc-ui-toolkit `lib/WordLexiconDetails/WordLexiconDetails.js:234`, rendered as HTML
    (`dangerouslySetInnerHTML`). The uhl entries already use `<i>Meaning:</i> ...<br/>` HTML.
  - `brief_modern || brief` → checking-tool-wrapper `lib/utils/originalLanguageUtils.js:372`
    (AI suggestions gloss, tags stripped; reads `en` lexicon only).
  - Path loaders: `src/js/helpers/LexiconHelpers.js`, `src/js/actions/ResourcesActions.js:519`,
    checking-tool-wrapper `lib/helpers/lexiconHelpers.js`, wordAlignment `src/utils/lexiconHelpers.js`.
- Entry id: tc-ui-toolkit `lib/ScripturePane/helpers/lexiconHelpers.js:131`
  `lexiconEntryIdFromStrongs` drops the last digit of Greek ids (G48620 → 4862).
- Install: `ResourcesHelpers.copyMissingSubfolders` (~line 1222) copies a lexicon only when the
  latest bundled version folder is missing in user resources → a new version folder is required.
- Packaging pattern to reuse: `scripts/lexicons/package_lexicon.py` (zip layout, modes, ordering).

### New source: unfoldingWord/en_ugl (master `6c17b17`, 2026-11-25)
- 6,304 entries: `content/G<nnnnn>/01.md` (6,300) + 3 odd files
  (`content/G3663001.md`, `G3672001.md`, `G3696001.md`) + `content/index.md`.
- Markdown per entry: `# lemma`, `<!-- Status: ... -->`, `## Word data` (Strongs, part of speech,
  instances), `## Senses` → `### Sense n.m` → `#### Definition:`, `#### Glosses:`,
  `#### Explanation:`, `#### Citations:` (links like `[Luke 2:13](luk 2:13)`).
- Senses per entry: 1 (4,537), 2 (1,074), 3 (312), 4+ (~380).
- **Completeness:** every entry is still NeedsReview / NeedsEdits / NeedsFinalCheck / Needs2ndReview.
  2,189 entries have no definition in any sense; 640 have no glosses at all.
  (Line-based parse; a first regex parse gave wrong low counts.)
- **Variants:** last digit isn't always 0 (5,453 end in 0; others 1-9). 5,468 distinct Strong's
  bases; 420 have >1 variant (e.g. G00310 / G00315); 15 have only non-0 variants.
- **Coverage vs UGNT v0.34** (`tcResources/el-x-koine/bibles/ugnt/v0.34_unfoldingWord`): 5,436 Greek
  ids used; 5,400 have a UGL entry, 36 missing (e.g. G01970, G07570, G14000). UGNT uses 126 non-0
  variant ids (110 end in 5); UGL has 125 of them. 900 UGL entries aren't used in UGNT.
- Releases are old (v0.5, 2017); the manifest says version 0 / issued 2022-08-24, so pin a commit.

### Scratch copies (temporary, may be cleared)
`/private/tmp/claude-509/s/994996573909/scratchpad/en_ugl` (shallow clone),
`.../scratchpad/ugnt_strongs.txt`, `.../scratchpad/ugl_dirs.txt`.

## Decisions (all answered 2026-12-15)

1. **Gaps:** merge UGL with Dodson fallback per field (recommended) / UGL only / UGL for `long`
   but keep Dodson `brief` for AI gloss.
  - answer: accept suggestion

2. **Variants:** decided 2026-12-15 (author): separate variant files with fallback to the base file
   (details below).

   Why it matters: `lexiconEntryIdFromStrongs` drops the last digit, so a variant id opens the entry
   of a different word. That's already wrong today with Dodson; the wrong gloss shows in the popup
   and goes into the AI suggestions prompt. Example (UGNT v0.34, checked 2026-12-15):

   | UGNT id | Word | UGL gloss | App shows today (Dodson) |
   |---|---|---|---|
   | G00310 | ἀγγελία | a message | a message ✓ |
   | G00315 | ἀγγέλλω | to announce, report | **a message** ✗ |
   | G00950 | ἀδίκως | unjustly | unjustly ✓ |
   | G00955 | Ἀδμείν (a name) | Admin | **unjustly** ✗ |

   126 UGNT ids are variants (mostly rare words and names); UGL has 125 of them.

   **Decision:** a non-0 last digit gets its own file, `<n>-<digit>.json`; a trailing 0 stays
   `<n>.json`. E.g. G00950 → `95.json`, G00955 → `95-5.json`. Readers try `95-5.json` first and fall
   back to `95.json`.
   - Why: the zip layout is unchanged, so older app versions still open `95.json` (today's
     behavior), and the GL lexicons (es-419, ar, …), which have no variant files, fall back with no
     rebuild. `-` is safe in file names on all platforms.
   - Rejected: full-id names (`G00955.json`) break older apps and every GL lexicon; variants nested
     in the base file (`"variants": {"5": {...}}`) would change the `{brief, long}` format the
     translation pipeline expects (`package_lexicon.py` asserts it) for little gain.

   Details:
   1. **One shared lookup.** Add a helper to tc-ui-toolkit, e.g.
      `getLexiconEntryPath(contentFolder, strong)` → the variant file if it exists, else the base.
      `lexiconEntryIdFromStrongs` (`lib/ScripturePane/helpers/lexiconHelpers.js:131`) returns
      `"95-5"` for a non-0 last digit, the number otherwise. A fallback entry is stored under the
      requested id (`95-5`) so the popup finds it. Callers to switch to the helper:
      - checking-tool-wrapper `lib/helpers/lexiconHelpers.js:43`, and the AI gloss in
        `lib/utils/originalLanguageUtils.js` (builds its own `parsed.number`; keep the suffix)
      - wordAlignment `src/utils/lexiconHelpers.js:37`
      - translationCore `src/js/helpers/LexiconHelpers.js:17`, `src/js/actions/ResourcesActions.js:525`
      - Check first that checking-tool-wrapper, wordAlignment and translationCore all depend on
        tc-ui-toolkit (not verified); otherwise copy the small helper.
   2. **Always a base file.** 15 Strong's numbers have only variants in UGL (no `…0` entry). Still
      write `<n>.json` for them, from Dodson (or the lowest variant), so the fallback never misses.
   3. **Check against UGNT when packaging.** Every Greek Strong's id in the bundled UGNT must resolve
      to an entry (exactly or by fallback); list any that don't. This catches the 36 UGNT ids UGL
      lacks (e.g. G01970, G07570, G14000).
   - Scripts to fix: `package_lexicon.py:21` and `verify.py:76,79` sort ids with `key=int` (crash on
     `95-5`); `translate_lexicon.py:306` sorts `95-5` as 955. Use a sort key of (number, suffix).
   - Releases: tc-ui-toolkit and checking-tool-wrapper; they can ship after the lexicon, since the
     fallback keeps everything working.

3. **Prior Dodson work:** decided 2026-12-15 (author): finish and ship Dodson v0.4 (`long_modern`)
   first; it is the fallback for the merge. Retranslating the GL lexicons is a later step (step 6).
   - State 2026-12-15: `tcResources/en/lexicons/ugl/v0.4_Door43-Catalog/contents.zip` is staged (v0.3
     staged for deletion), not committed: 5,408 Dodson entries, 141 with `long_modern`, 63 with
     `brief_modern`. `test_org/en_ugl` master is still `badcac0` (v0.3); the `add-long-modern` branch
     isn't pushed yet.
4. **DCS source of truth:** generate JSON into `test_org/en_ugl` as a new version (recommended) /
   build straight from a pinned `unfoldingWord/en_ugl` commit.
  - answer: for now put updated en_ugl up to test_org/en_ugl

## Steps

0. **Ship Dodson v0.4** (from `plan/improve-greek-lexicon.md`): commit and push `add-long-modern` to
   `test_org/en_ugl`, PR and merge; check the staged v0.4 zip matches merged master (`diff -r` after
   extracting with adm-zip); commit the zip in translationCore.
   - **Done 2026-12-15.** en_ugl PR #7 merged on DCS, master `f6bd13c` (version 0.4). The zip was
     committed in translationCore `cdc81dc8a`. Check: extracted with adm-zip, `content/` is
     byte-identical to `ugl/v0/content` at `f6bd13c` (`diff -rq`): 5,408 entries, 141 `long_modern`.
     Local clone `temp/en_ugl` fast-forwarded to `f6bd13c`.

1. Script `scripts/lexicons/convert_ugl.py`: parse the Markdown → per Strong's number build
   - `brief`: sense glosses joined (`; `), cleaned of Markdown links.
   - `long`: HTML per sense, e.g. `<b>1.</b> definition <i>(glosses)</i><br/>`, plus explanation.
   - fallback fields from Dodson v0.4 where UGL is empty (decision 1 = merge), carrying
     `brief_modern` / `long_modern` with them; readers use `long_modern || long` like
     `brief_modern || brief`.
   - variant files `<n>-<digit>.json` and a base `<n>.json` for every number (decision 2).
2. Report: coverage, empties, fallbacks used, diffs vs Dodson for a review sample (author gate),
   and UGNT ids that don't resolve to an entry.
2a. Variant lookup: shared helper in tc-ui-toolkit, callers in checking-tool-wrapper, wordAlignment
   and translationCore; fix the `key=int` sorts in `scripts/lexicons/` (decision 2).
3. Commit to DCS (per decision 4), bump the version, update manifest/README credits
   (unfoldingWord, CC BY-SA 4.0, Abbott-Smith; Dodson if fallback is used).
4. Package `tcResources/en/lexicons/ugl/v<next>_Door43-Catalog/contents.zip`; `git rm` the old one.
5. `npm run update-attributions`; update CLAUDE.md "Greek" lexicon note.
6. **Later: retranslate the GL lexicons** (es-419, ar, fa, ru, hi, id, kn) from the new English with
   `scripts/lexicons/` (see `plan/ai-translate-lexicon.md`), including variant files. Until then they
   stay Dodson-based and variants fall back to their base entries.

## Step 1 prototype and format choices (paused 2026-12-15)

Prototype: `temp/lexicon-compare/proto_convert_ugl.py` (gitignored, local only).
Run: `python3 temp/lexicon-compare/proto_convert_ugl.py <unfoldingWord/en_ugl clone> temp/en_ugl/ugl/v0/content G48620 G30040 G00955 G00315 [--expl]`
(the clone was a shallow clone of `6c17b17` in the session scratchpad; re-clone if gone).

Sample output (no explanations, deduped glosses):

| Id → file | `brief` | `long` (HTML, shown as text) | Today (Dodson) |
|---|---|---|---|
| G48620 σύν → `4862.json` | with, together with, along with, besides | **1.** with *(with)* **2.** in company with, physically together with *(With, together with)* **3.** associating with someone in some activity or experience *(along with)* **4.** assisting someone in an effort *(with)* **5.** in addition to, besides *(besides)* | with / with. |
| G30040 λέγω → `3004.json` | to say, to speak, to talk, to answer, to reply, to call, to name, to mean | **1.** to say or speak something with the mouth or in writing *(to say, …)* **2.** used to identify a person or thing by a specific name or charachter trait *(to call, to name)* **3.** … **4.** … | I say, speak / (a) I say, speak; … |
| G00955 Ἀδμείν → `95-5.json` | Admin | Admin, one of the men in the geneaology of Jesus *(Admin)* | unjustly (wrong word) |
| G00315 ἀγγέλλω → `31-5.json` | to announce, report | to announce, report (glosses; no definition upstream) | a message (wrong word) |

Senses are joined with `<br/>`; each is `<b>n.</b> definition <i>(glosses)</i>`, or just the
glosses when there's no definition.

Format choices, proposed defaults (author to confirm):
1. `brief` = all senses' glosses, split on `,`/`;`, duplicates removed (case ignored).
2. `long` = definitions + glosses per sense; **no explanations** (λέγω sense 1's alone is ~600
   characters) and no citations. Alternative: explanations cut to ~200 characters.
3. **Variants never fall back to Dodson** (Dodson's `<n>.json` is the base word: the first prototype
   gave ἀγγέλλω "a message"). Variants use their own glosses; Dodson only fills base entries.
4. Verb style changes from "I say" (Dodson) to "to say" (UGL), also in the AI gloss. Check with the
   suggestions evaluation suite before/after.
5. Upstream typos ("charachter", "geneaology", "wishes to explaining") left as they are for now
   (all entries are still under review upstream).
6. Senses renumbered 1, 2, 3… (source has 1.0 general sense, 1.1–1.4 sub-senses). Alternative: keep
   the source numbers.

Next: confirm these, then write `scripts/lexicons/convert_ugl.py` (step 1) from the prototype.

## Verification
- Extract the zip with adm-zip; compare with the DCS content (`diff -r`).
- `resourcesHelpers.getLatestVersionsAndOwners` finds the new version; run LexiconHelpers,
  ResourcesHelpers*, ResourceHelpers*, MigrationActions tests (`npm run test-one`).
- In the app: the startup log shows the new version copied; lexicon popup shows UGL senses for a
  sample (e.g. G48620 σύν), and a Dodson-fallback entry; AI suggestions gloss still populated.
- Variants: G00955 (Luke 3:33) shows "Admin" and G00315 shows "to announce, report"; with a GL
  lexicon (e.g. es-419) the same words fall back to the base entry without errors. Unit tests for
  the helper: variant file present, absent (fallback), Hebrew ids unchanged.
