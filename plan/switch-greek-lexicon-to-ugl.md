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

## Open decisions (ask before writing the final plan)

1. **Gaps:** merge UGL with Dodson fallback per field (recommended) / UGL only / UGL for `long`
   but keep Dodson `brief` for AI gloss.
  - answer: accept suggestion

2. **Variants:** base ids only, `...0` entry per number, no code changes (recommended) / add variant
   entries + lookup changes in tc-ui-toolkit, checking-tool-wrapper, wordAlignment, LexiconHelpers.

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
   - Base ids only: keeps today's behavior, wrong glosses included; fix variants in a follow-up.
   - Support variants: package e.g. `31.5.json` (or full ids like `G00315.json`) and look up the
     exact id first, then the base number. Needs a tc-ui-toolkit and a checking-tool-wrapper release;
     the GL lexicons (es-419, ar, …) have no variant entries, so they need the fallback too.

3. **Prior Dodson work:** finish and ship v0.4 `long_modern` first (then use it as fallback) / drop
   it and fall back to v0.3 / also retranslate GL lexicons (es-419, ar, fa, ru, hi, id, kn).
4. **DCS source of truth:** generate JSON into `test_org/en_ugl` as a new version (recommended) /
   build straight from a pinned `unfoldingWord/en_ugl` commit.
  - answer: for now put updated en_ugl up to test_org/en_ugl

## Sketch of the likely approach (pending decisions)

1. Script `scripts/lexicons/convert_ugl.py`: parse the Markdown → per Strong's number build
   - `brief`: sense glosses joined (`; `), cleaned of Markdown links.
   - `long`: HTML per sense, e.g. `<b>1.</b> definition <i>(glosses)</i><br/>`, plus explanation.
   - fallback fields from Dodson where empty (if decision 1 = merge); keep `brief_modern` handling.
2. Report: coverage, empties, fallbacks used, diffs vs Dodson for a review sample (author gate).
3. Commit to DCS (per decision 4), bump the version, update manifest/README credits
   (unfoldingWord, CC BY-SA 4.0, Abbott-Smith; Dodson if fallback is used).
4. Package `tcResources/en/lexicons/ugl/v<next>_Door43-Catalog/contents.zip`; `git rm` the old one.
5. `npm run update-attributions`; update CLAUDE.md "Greek" lexicon note.

## Verification
- Extract the zip with adm-zip; compare with the DCS content (`diff -r`).
- `resourcesHelpers.getLatestVersionsAndOwners` finds the new version; run LexiconHelpers,
  ResourcesHelpers*, ResourceHelpers*, MigrationActions tests (`npm run test-one`).
- In the app: the startup log shows the new version copied; lexicon popup shows UGL senses for a
  sample (e.g. G48620 σύν), and a Dodson-fallback entry; AI suggestions gloss still populated.
