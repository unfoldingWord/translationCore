# Plan: Improve the lexicon popup in translationCore

Status (2026-12-30): Steps 1 to 7 are done, on `feature-mcleanb-lexicon-popup` branches in the packages and tools. For step 8, the English lexicons are rebuilt and beta builds of the updater and toolkit are installed from local `.tgz` files. Still to do: release both packages, use the released versions here, and check in the app.

**Goal:** show what gateway-edit now shows: the sense listed for this verse first, then a short list of other senses, instead of one long block of text (up to 15,252 characters in English Hebrew).

## What I found
- One component, `WordLexiconDetails` in tc-ui-toolkit, draws the popup in all three tools, so there is one place to change.
- **The data is missing here.** We keep only `brief`, `long` and the `_modern` fields. Senses, topics, part of speech and references are dropped by both `updateLexicon.js` (bundle) and `tc-source-content-updater` (updates).
- The DCS releases for `en` and `hi` have that data in the format gateway-edit reads. `es-419` has it in another format (`entries`, with `refs` like `{"ROM": "6:19"}`). The installed `ar`, `fa`, `id` and `ru` lexicons have only `brief` and `long`.
- Keeping whole entries takes the two English zips from 3.4 to 9.6 MB (measured). Keeping only the needed fields would take 7.1 MB, but nothing should be stripped (decided 2026-12-30).

## Popup
Rendered like `LexiconPopupContent` in scripture-resources-rcl, from top to bottom:
- **First line:** the word, large and bold, then in italics the short gloss (bold) and part of speech. The short gloss is left out when a listed sense already says the same.
- **Details:** lemma on its own line, then morphology and Strong's number in smaller text.
- **Listed for this verse:** a light blue box with an Inspire blue (#31ADE3) left border: glosses and topic in bold ("to create · Exist"), definition below. If none or several senses match, there is no box.
- **Other senses:** a numbered list of up to 5, each with its topic in gray, then "and 7 more". It is headed "Senses" when there is no box.
- **Source:** small gray text, e.g. "UBS Dictionary of Biblical Hebrew".
- **Multi-part Hebrew words:** the main part first, the others below a divider.
- Greek and Hebrew use `Ezra, Noto Sans`, which the app already loads. All text is plain text, not HTML.
- When no part of the word has senses data, today's `WordLexiconDetails` is shown, including the HTML in older Hebrew lexicons.

## Steps
1. **Keep the data:** `updateLexicon.js` and `tc-source-content-updater` save the entries exactly as they are in the repo, with every field. The Spanish format is converted when the popup is shown (`convertEsEntry` in the toolkit), not in the files.
2. **Refresh existing installs:** versions won't change, so users would keep the stripped files. Add a format marker to each lexicon folder, and have the startup copy and the update check replace folders without it. Never replace a newer version with an older one.
3. **Popup data (tc-ui-toolkit):** port `getLexiconPopupData()` and its tests from gateway-edit.
4. **Component (tc-ui-toolkit):** copy `LexiconPopupContent`, `hasLexiconPopupData()` and their tests in, with few changes: the toolkit already has `makeStyles` and the same lexicon helpers. Add the `lexiconConfigs` fonts and right-to-left text for the gateway language, which the original doesn't have, and "No entry for this word". `WordLexiconDetails` uses it when there is popup data, so its callers change little.
5. **Pass the verse:** from the scripture pane, from each row of the expanded pane (its own verse, not the current check's), and from `PrimaryToken.js` in wordAlignment.
6. **Popover (translationCore):** limit its height to the window and let it scroll; `styles.css` now forces `overflow-y: hidden`. It still opens on click. The new content shows the word itself, so the title and its divider are left out for it; the close button stays.
7. **Text:** add the four `lexicon_popup` strings from gateway-edit and the "No entry" message to the English locale files of the three tools, then copy them to the other languages. The app itself doesn't show the popup, so it doesn't need them.
8. **Release and rebuild:** release the updater and toolkit, bump them here, rebuild the English lexicons, and update the lexicon notes in `CLAUDE.md`.

## Checks
- Unit tests: the copied `LexiconPopupContent` tests; one, several and no matching senses; no senses; `otherEntries`; verse spans; Spanish format; missing entry; refreshing an old install.
- In the app, in all three tools: John 3:16, Titus 1:1, Genesis 1:1, Ruth 3:14 and H5414, in English, Spanish, Hindi and Arabic.
- AI prompt glosses are unchanged, since `brief` and `brief_modern` stay as they are.

## Please confirm
- Is about 4 MB more in the installer acceptable? I recommend yes; without it, new offline installs get the old popup.
  - answer: yes
- Include Spanish now? I recommend yes, but it could follow later, with Spanish keeping today's popup until then.
  - answer: yes, add spanish for now.  I may remove it later.
