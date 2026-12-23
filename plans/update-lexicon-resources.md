# Plan: Update the bundled lexicons from DCS

Status (2026-12-23): Steps 1 and 2 are done and tried on a copy. `tcResources/` isn't updated yet.

**Goal:** a script that turns a DCS lexicon repo into a tcResources version folder, then extends to update every bundled lexicon that has a newer version in the `unfoldingWord` org. Translating lexicons is out of scope.

## What I found
- Sources are `unfoldingWord/<lang>_ugl` and `<lang>_uhl` on git.door43.org, read from `master`. The `en_ugl` releases date from 2017 and predate this content, so "latest release" can't be used.
- Lexicons now in tcResources, bundled version against the org's manifest version when this was planned (later that day the manifests went up to `en` Greek 0.5 and `es-419` 1.1):
  - `en` Greek: v0.4 against **0.1**. The content is newer (UBS-based), but the number is lower.
  - `en` Hebrew: v0.1 against 0.2, so it updates.
  - `es-419` Greek and Hebrew: v0.3 and v0.2 against 1, so both update.
- The org's `es-419` lexicons are a separate UBS-based Spanish work published by Idiomas Puentes. They would replace our machine translation. They lack 64 Greek and 31 Hebrew entries that we bundle; those popups would fall back to English.
- Content paths differ (`./ugl/v0/content` for `en`, `./content` for `es-419`), so the path must come from the manifest.
- The popup shows `long`; the AI prompt uses English `brief_modern`, else `brief`. I found no reader for the other UBS fields.

## Step 1: Script for one repo
1. Add `scripts/resources/updateLexicon.js`, run as `npm run update-lexicon -- unfoldingWord/en_ugl [--ref=master]`.
2. Download the repo zip and read the language, lexicon id and content path from `manifest.yaml`. The source version is always `dublin_core.version` in that file (decided for now), and it names the new folder. Stop if it isn't newer than the bundled version.
3. Stop on invalid JSON, non-numeric file names or an empty `long`. Report empty `brief` fields. Missing entries stop an `en` update, but are only reported for other languages.
4. Write `tcResources/<lang>/lexicons/<id>/<version>_<org>/contents.zip`, where `<org>` is the org of the source repo (e.g. `v0.5_unfoldingWord`), in today's layout (`content/` first, mode 40755). It is written with `adm-zip`: the app's `adm-zip` 0.4 can't read zips made by `archiver`. Files are in alphabetical order. For Hebrew add `index.json`, from the repo or else the bundled one, and carry over any `config.json`.
5. Keep only `brief`, `long` and the `_modern` fields.
6. Add the lexicon if none is bundled. Otherwise remove all its older version folders, of any org, but only after a read-back check. Print the source commit and the counts of added, changed and missing entries.

## Step 2: Extend it to all bundled lexicons
1. With no repo given, find every `tcResources/<lang>/lexicons/<ugl|uhl>` and look up `unfoldingWord/<lang>_<id>`. Languages without a bundled lexicon aren't added.
2. Compare `dublin_core.version` with the newest bundled folder using the app's own version ordering. If it's newer, run Step 1 on it; otherwise skip it.
3. Fetch only the manifest first, so unchanged lexicons aren't downloaded.
4. Add `--dry-run` to list each lexicon with both versions and the action.
5. Warn when the content differs but the version isn't newer, as with `en_ugl` now. This check downloads the content, so it runs only with `--check-content`.
6. A missing repo is reported and skipped. A failed download or validation leaves that lexicon untouched, and the script exits with an error.
7. Add Jest tests for both steps, using small fixture repos and no network access.

## Before Step 3: the app must accept the new folder names
- The app only looked for lexicons in `_Door43-Catalog` folders. These now use the newest version from any org:
  - translationCore (done): `copyMissingSubfolders`, `LexiconHelpers.js`, `gatewayLanguageHelpers.js` and `validateLexicons` in `updateResources.js`.
  - `checking-tool-wrapper` (done on `feature-mcleanb-translated-lexicons`, not released): `lexiconHelpers.js` (popups) and `originalLanguageUtils.js` (AI prompt gloss).
  - wordAlignment already did.
- Still to do: release `checking-tool-wrapper` and install it in translationCore. Until then the popups in translationWords and translationNotes and the AI prompt can't read the new folders.

## Step 3: Run it
- Do a dry run, then the update. Expected with the current manifests: `en` Greek to v0.5, `en` Hebrew to v0.2, `es-419` Greek and Hebrew to v1.1.

## Step 4: Follow-up edits
- Credit UBS and Idiomas Puentes (CC BY-SA 4.0) in `attributionHelpers.js`, keep the Dodson and Open Scriptures credits, and run `npm run update-attributions`.
- Update the lexicon notes in `CLAUDE.md`, and the English `uhl/v0.1` path hard-coded in `package_lexicon.py`, which would otherwise break.

## Step 5: Check
- Compare every packaged entry with its repo, then run the lexicon and resource tests and the validation in `updateResources.js`.
- In the app, confirm an existing install picks up the new versions, then open English and Spanish popups in all three tools, including H5414 (15,252 characters in English).
- Compare AI suggestions on a few verses: glosses change from "I endure" to "to be patient with".

## Decisions (2026-12-23)
- The source version is `dublin_core.version` in `manifest.yaml`, for now.
- The Idiomas Puentes Spanish replaces our `es-419` machine translation.
- The version folder is named for the org of the source repo, not `Door43-Catalog`.
- The extra UBS fields (senses, references, domains) are left out of the bundle for now.
