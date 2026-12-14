# Plan: Check AI support and installed models

Started 2026-12-06 on branch `feature-mcleanb-add-suggestions-support`. Status: the model recommendation in the download dialog is built (decision 5); the rest is a draft.

Goal: find out without being asked whether the bundled AI server (llama-server) can run on this computer
and whether a model has been downloaded. When the user opens translationWords and
AI can run but there's no model, offer to download the uW model that suits the computer.

## Decisions (2026-12-06)

1. **The prompt shows when the user opens translationWords**, not at startup. For now it doesn't show
   for translationNotes (decided 2026-12-06) or wordAlignment. Keep the list of tools that prompt in
   one constant (`AI_MODEL_PROMPT_TOOLS = [TRANSLATION_WORDS]`), so adding translationNotes later is
   a one-line change.
2. **Any `.gguf` model in `~/translationCore/models` counts as a downloaded model.** That means any
   model `getStatus().models` lists (a split or multimodal folder counts as one).
3. **The model offered depends on the computer:**

   | Computer | Model offered | Size |
   |---|---|---|
   | Less than 16 GB of RAM, **or** an old processor | `uw-tw-qwen3-0.6b-Q6_K.gguf` (0.6B) | 495 MB |
   | Otherwise | `uw-tw-qwen3-1.7b-Q5_K_M.gguf` (1.7B, better results) | 1.26 GB |

   - Old processor on Macs: Intel. Apple Silicon (M1 or newer) is new, including the x64 app running
     under Rosetta (`app.runningUnderARM64Translation`).
   - Old processor on PCs: see open question 1. Proposed: no AVX2 (Intel before Haswell (2013), AMD
     before Excavator (2015)). That also matches the bundled builds: AVX2 machines get the faster
     `ggml-cpu-haswell` variant, the others fall back to the baseline `ggml-cpu-x64`.
   - **Changed 2026-12-14 after testing:** an Intel Core i5-6440HQ (6th generation, 4 threads, AVX2) with
     20 GB took about 4 seconds per suggestion with the 1.7B model, so "no AVX2" alone is too low a bar. A PC
     processor is now old if it has no AVX2, is an Intel Core before 8th generation (read from the model
     name), is an AMD from before Ryzen, or has fewer than 8 logical processors. Apple Silicon is never old.
   - 16 GB: `os.totalmem()` reports a bit less than 16 GiB on many 16 GB PCs (memory reserved for
     firmware or a built-in GPU). So the test is `totalmem < 15 GiB`, not `< 16 GiB`.
4. **No prompt if the user has turned off AI suggestions.** AI suggestions are on by default, so a
   setting that has never been saved counts as on.
5. **No popup (decided 2026-12-14).** Instead, the "Update AI Models" dialog (Actions menu → Check for
   model updates) says which model is recommended for this computer and why, marks it "(recommended)",
   and checks only that model. If it isn't in the list (already up to date, or unknown hardware), only the
   updates to models already installed are checked. Built: `electronite/hardwareInfo.js` (in
   `getStatus().hardware`), `src/js/helpers/modelRecommendationHelpers.js`, and the dialog. Step 3's popup
   and its "Don't ask again" are not being built. With a newer processor and more than 16 GiB of memory, the
   dialog also says the user could try the uW 4B model (`uw-tw-qwen3-4b-*`, split in the release), which may
   run slower. It isn't checked. Only uW models are ever recommended or suggested (decided 2026-12-14), never
   `EXTRA_MODELS` such as Qwen3-4B-Instruct.
   **GPUs (2026-12-14):** `llama-server --list-devices` lists the GPUs llama.cpp can use, with their memory.
   A dedicated card with 4 GB or more gets the 1.7B model whatever the processor or memory, and 8 GB or more
   also gets the 4B tip. These are about twice what each model needs, to be safe (doubled 2026-12-14); the
   user can always try a larger model. Built-in graphics don't count. Not yet checked on a Windows or Linux PC with a card:
   whether `--list-devices` prints the Vulkan `uma:` lines, or the name has to decide.

## 1. What we have

- `window.AiAPIs` (from `electronite/preloadAiApi.js`, with a fallback in `src/js/pages/app.js`) has
  `features.localServer` and `features.modelUpdates`, `localServer.getStatus()` and
  `models.checkForUpdates()` / `models.download()`.
- `localServer.getStatus()` (`LlamaServerManager.getStatus()`) works offline and doesn't start the
  server. It returns `available` (llama-server is bundled for this platform/arch), `version`,
  `modelsDir` and `models` (a scan of the models folder).
- `models.checkForUpdates()` (`electronite/modelUpdater.js`) needs the network. It returns the
  release and `EXTRA_MODELS` models that are missing or out of date, with `name`, `size` and download
  info. `models.download(updates, onProgress)` downloads a list of them.
- `ModelUpdatesActions.isLocalServerAvailable()` does the support check, but only `AppMenu` uses it,
  to show or hide "Check for model updates". `downloadModelUpdates()` shows download progress with a
  Cancel button.
- Tools open through `ToolActions.openTool(name)`, called by `ToolsManagementContainer.handleSelectTool`
  and the overview's resume button (`components/home/overview/index.js`) when the categories or GL changed.
  The resume button opens the already-loaded tool without `openTool()`.
- `app.js` has a temporary block that logs `getStatus()` and `getAvailableModels()` at startup. This
  plan replaces it.
- Network actions go through `confirmOnlineAction()`, which asks first when `onlineMode` is off.
- The AI settings are saved by checking-tool-wrapper (`saveSettingsForChecking_()` in
  `checkingSuggestionsUtils.js`) in `~/translationCore/checking_settings.json`. That's one file for all
  projects and tools, so tC can read it before a tool opens. The settings that matter here:
  `suggestionsEnabled` (suggestions at all), `llmSuggestionsEnabled` (AI suggestions),
  `llmUseLocalServer` (the bundled server rather than `llmQueryUrl`). The file doesn't exist until the
  user first opens a checking tool.
- **Mismatch:** the installed tc-ui-toolkit (`6.2.11-beta.189`, `VerseCheck/CheckArea/index.js`)
  defaults a missing `llmSuggestionsEnabled` to `false`, and `suggestionsEnabled` to `true`. To
  make AI suggestions on by default, change that default to `true` in tc-ui-toolkit (or the wrapper,
  if it fills in defaults), so the tool and this prompt agree.

## 2. What "supported" means

The checks run in order and stop at the first failure. The reason is recorded.

| # | Check | Source | Reason if it fails |
|---|---|---|---|
| 1 | The bridge has a local server | `AiAPIs.features.localServer` | `no-bridge` |
| 2 | llama-server is bundled for this platform | `getStatus().available` | `platform` (e.g. Windows ia32) |
| 3 | The binary runs | `llama-server --version` (new, step 2) | `binary` (missing DLL, quarantine, etc.) |

The result of check 3 is cached in `<userData>/ai-support.json` by app version and llama.cpp tag,
so later startups don't start a process. Memory and processor never make AI unsupported. They only
choose the model.

## 3. Steps

### Step 1. Main process: hardware info and binary check

- New IPC `ai-apis:local-server-support` → `LlamaServerManager.getSupportInfo()`:
  `{ available, binaryOk, binaryError, version, totalMemory, cpu: { arch, model, avx2, appleSilicon }, models }`.
  Exposed as `AiAPIs.localServer.getSupportInfo()` with `features.supportCheck`, in the preload and
  the fallback in `app.js`.
- `checkBinary()`: spawns `llama-server --version` with a 10 s timeout, and caches the result.
- Processor:
  - Mac: `appleSilicon = arch === 'arm64' || app.runningUnderARM64Translation`.
  - PC: AVX2. First try the binary check's output: ggml logs which CPU backend it loaded
    (`load_backend: loaded CPU backend from …ggml-cpu-haswell…`), which means AVX2. **To verify:** that
    `--version` loads backends and logs it. If not, read `/proc/cpuinfo` flags on Linux. On Windows,
    use the first full llama-server start's log (`system_info: … AVX2 = 1`), or treat AVX2 as unknown,
    which offers the 1.7B model when RAM allows.
- Unit tests with the fake spawn in `llamaServerManager.test.js`.

### Step 2. Store for the result

- New reducer `aiSupportReducer`:
  `{ checked, supported, reason, totalMemory, oldProcessor, hasModel, models, recommendedModel, promptedThisSession }`.
- `src/js/actions/AiSupportActions.js`:
  - `checkAiSupport()`: offline. Calls `getSupportInfo()` and fills in the store. Never throws: any
    error gives `supported: false, reason: 'error'`.
  - `getRecommendedModel(info)`: a pure function. Returns `'0.6b'` if `totalMemory < 15 GiB` or the
    processor is old, otherwise `'1.7b'`.
  - Matches release models by pattern (`/^uw-tw-.*-0\.6b-/i`, `/^uw-tw-.*-1\.7b-/i`), not exact file
    names, so a new quantization or a `uw-tn-` model doesn't break it. If several match, take the
    first in release order.
- Dispatch `checkAiSupport()` from `Main.componentDidMount()` without awaiting, and remove the debug
  block in `app.js`. `AppMenu` reads `supported` from the store instead of calling
  `isLocalServerAvailable()`.
- After any model download (`downloadModelUpdates()`), run `checkAiSupport()` again so `hasModel`
  updates.

### Step 3. Prompt when opening tW

- New thunk `promptForAiModelIfNeeded(toolName)` in `AiSupportActions.js`, awaited at the start of
  `openTool()`, before the "loading tool data" alert. It resolves when the user has decided, so the
  tool opens after it. It doesn't prompt and resolves at once when:
  - the tool isn't in `AI_MODEL_PROMPT_TOOLS` (for now only `TRANSLATION_WORDS`);
  - AI isn't supported, or a model is installed (if the startup check hasn't finished, run
    `checkAiSupport()` now; it's quick and offline);
  - the user has turned AI suggestions off: `readAiSuggestionSettings()` (below) returns
    `suggestionsEnabled === false` or `llmSuggestionsEnabled === false`. A missing file or missing key
    counts as on;
  - the user has chosen an external AI server (`llmUseLocalServer === false` and `llmQueryUrl` set),
    so a local model wouldn't be used;
  - the user chose "Don't ask again" (`settingsReducer.aiModelPromptDismissed`), or already answered
    "Not now" this session (`promptedThisSession`).
- `readAiSuggestionSettings()`: reads `~/translationCore/checking_settings.json` with `fs-extra`, and
  returns `{}` if it's missing or unreadable, so a bad file never blocks opening a tool. Read it each
  time a tool opens, not only at startup, because the user can change the setting in the tool. Keep the
  file name and keys in one constant shared with the wrapper's (see the comment in
  `getSettingsPath()`).
- Dialog (`openOptionDialog`): "AI suggestions need a model. We recommend <name> (<size>) for this
  computer. Download it now?" Buttons: **Download**, **Not now**, and a **Don't ask again** checkbox.
  For the 0.6B model, add one line saying why: "This computer has less than 16 GB of memory" or "…an
  older processor".
- Download:
  1. `confirmOnlineAction()`.
  2. `models.checkForUpdates()` and pick the recommended model from the result. If it isn't in the
     release, open the full `ModelUpdatesDialogContainer` so the user can choose.
  3. Download it with the progress and Cancel from `downloadModelUpdates()`. The size is already in
     the dialog, so the user knows what they're starting.
  4. When it's done, failed or cancelled, show the result as now, then go on opening the tool. A
     failure never stops the tool from opening.
- New strings in `English-en_US.json` under `updates.`, copied as `.claude/rules/locales.md` says.

### Step 4. Pass it to the checking tools (later)

- Pass `aiSupport` to the tools so checking-tool-wrapper can disable "Use local AI server" with the
  reason when AI isn't supported, and offer the download when there's no model. This is a wrapper
  change, so reinstall the wrapper and `tc-ui-toolkit` `.tgz` builds together. Not needed for the
  prompt itself.

## 4. Tests

- `src/__tests__/AiSupportActions.test.js`, with `window.AiAPIs` mocked:
  - `getRecommendedModel`: 8 GB, 15.8 GiB reported for a 16 GB PC, 32 GB; Intel Mac with 32 GB →
    0.6B; Apple Silicon with 16 GB → 1.7B; PC without AVX2 with 32 GB → 0.6B; AVX2 unknown with 32 GB
    → 1.7B.
  - `promptForAiModelIfNeeded`: no prompt for translationNotes or wordAlignment, when not supported, when a model is
    present, when dismissed or already prompted this session, when `suggestionsEnabled` or
    `llmSuggestionsEnabled` is `false`, or when an external server is chosen. A prompt when
    `checking_settings.json` is missing, unreadable, or has no `llmSuggestionsEnabled` key. A prompt for tW otherwise. "Not
    now" opens the tool. Download, then the tool opens. A failed download still opens the tool. The
    recommended model is missing from the release, so the full dialog opens.
- `ToolActions.test.js`: `openTool()` waits for the prompt.
- By hand, with an empty models folder: the packaged Mac universal build on Apple Silicon and Intel,
  Windows x64 and Linux x64. Also with no network, and with onlineMode off.

## 5. Open questions

1. **Old PC processor**: is "no AVX2" the right cutoff? Should a low core count (e.g. under 4) also
   count as old?
  - answer: yes and add low core count as old

2. **Later, for translationNotes:** will there be `uw-tn-*` models, or will tN use the `uw-tw-*` ones?
   That decides whether the model pattern depends on the tool once tN prompts too.
  - answer: yes it uses same model

3. **"Don't ask again"**: still needed, now that turning AI suggestions off also stops the prompt?
   Keeping it lets a user keep suggestions on with an external server or no model without being asked.

4. **8 GB Intel Mac or very low memory** (under 8 GB): offer the 0.6B model anyway, or nothing?
  - answer: recommend 0.6B model
