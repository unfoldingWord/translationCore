// Picks which uW AI model to recommend for this computer (see plan/ai-startup-check.md).

const GIB = 1024 * 1024 * 1024;
/**
 * A 16 GB PC often reports a bit less than 16 GiB (memory reserved for firmware or a built-in GPU),
 * so "less than 16 GB" is tested as less than 15 GiB.
 */
export const MIN_MEMORY_FOR_LARGER_MODEL = 15 * GIB;
/**
 * With less memory than this, no model is recommended: the smallest one needs about 1.3 GB while it runs (estimated
 * from measurements on a Mac). It's for 8 GB computers, which often report a bit less, as above.
 */
export const MIN_MEMORY_FOR_AI = 7 * GIB;
/**
 * Fewer logical processors (cores x threads per core, as os.cpus() counts them) than this counts as an older
 * processor. A 4-thread Intel Core i5-6440HQ with 20 GB took about 4 seconds per suggestion with the 1.7B model.
 */
export const MIN_CPU_COUNT = 8;
/** Intel Core i3/i5/i7/i9 before this generation (8th, 2017) counts as an older processor. */
export const MIN_INTEL_CORE_GENERATION = 8;
/** AMD processors from before Ryzen (2017). */
const OLD_AMD_PATTERN = /\bAMD\b.*\b(FX|A\d{1,2}|E\d|Athlon|Phenom|Opteron|Sempron|Turion)\b/i;
/**
 * Release model names by size, matched by pattern so a new quantization still matches. Only uW models
 * (`uw-tw-*`) are ever recommended or suggested; other models in the list (EXTRA_MODELS in
 * electronite/modelUpdater.js) are left for the user to choose.
 */
export const SMALL_MODEL_PATTERN = /^uw-tw-.*-0\.6b-.*\.gguf$/i;
export const LARGER_MODEL_PATTERN = /^uw-tw-.*-1\.7b-.*\.gguf$/i;
/** The optional uW 4B model, e.g. uw-tw-qwen3-4b-Q5_K_M.gguf (split into parts in the release). */
export const LARGEST_MODEL_PATTERN = /^uw-tw-.*-4b-.*\.gguf$/i;
/** The 4B model is suggested only with more memory than this. */
export const MIN_MEMORY_FOR_LARGEST_MODEL = 16 * GIB;

/**
 * A dedicated GPU (its own memory) with at least this much runs the 1.7B model (1.26 GB plus context) whatever the
 * processor or system memory. About twice what the model needs, to be safe: the user can always try a larger model.
 * It's for 4 GB cards, which can report a bit less.
 */
export const MIN_GPU_MIB_FOR_LARGER_MODEL = 3.5 * 1024;
/** A dedicated GPU with at least this much can try the uW 4B model (2.9 GB plus context). Also about twice its need. */
export const MIN_GPU_MIB_FOR_LARGEST_MODEL = 8 * 1024;

export const REASON_LOW_MEMORY = 'low_memory';
export const REASON_OLD_PROCESSOR = 'old_processor';

/**
 * Reads the generation of an Intel Core i3/i5/i7/i9 from its model name, e.g. 'Intel(R) Core(TM) i5-6440HQ CPU' is 6,
 * 'i5-1135G7' is 11 and 'i7-12700K' is 12.
 * @param {string} cpuModel - os.cpus()[0].model
 * @return {number|null} the generation, or null for any other processor (including Core Ultra)
 */
export function getIntelCoreGeneration(cpuModel) {
  const match = /\bCore(?:\(TM\))?\s+i[3579]-(\d{4,5})/i.exec(cpuModel || '');

  if (!match) {
    return null;
  }

  const number = match[1];
  // 2nd to 9th generation: 4 digits starting with the generation (2xxx-9xxx).
  // 10th and later: 4 digits starting with 1 (1035G1, 1135G7, 1235U) or 5 digits (10700K, 12700K).
  return number.length === 5 || number[0] === '1' ? Number(number.slice(0, 2)) : Number(number[0]);
}

/**
 * @param {object} hardware - getStatus().hardware from electronite/hardwareInfo.js
 * @return {boolean} true for an Intel Mac, an x86 PC without AVX2, an Intel Core before 8th generation, an AMD
 *   processor from before Ryzen, or fewer than MIN_CPU_COUNT logical processors. Apple Silicon is never old.
 *   Unknown values don't count as old.
 */
export function isOldProcessor(hardware) {
  if (!hardware) {
    return false;
  }

  if (hardware.platform === 'darwin') {
    return !hardware.appleSilicon; // Intel Mac
  }

  if (hardware.avx2 === false) {
    return true; // Intel before Haswell (2013), AMD before Excavator (2015)
  }

  const generation = getIntelCoreGeneration(hardware.cpuModel);

  if (generation !== null && generation < MIN_INTEL_CORE_GENERATION) {
    return true;
  }

  if (OLD_AMD_PATTERN.test(hardware.cpuModel || '')) {
    return true;
  }
  return typeof hardware.cpuCount === 'number' && hardware.cpuCount > 0 && hardware.cpuCount < MIN_CPU_COUNT;
}

/**
 * @param {object} hardware - from getHardwareInfo() in ModelUpdatesActions, with `gpus` if they could be listed
 * @return {object|null} the dedicated GPU (not built in, so with its own memory) with the most memory, or null.
 *   GPUs that might be built in (`integrated` null) don't count.
 */
export function getDedicatedGpu(hardware) {
  const gpus = (hardware && Array.isArray(hardware.gpus)) ? hardware.gpus : [];
  return gpus
    .filter(gpu => gpu && gpu.integrated === false && typeof gpu.memoryMiB === 'number')
    .reduce((best, gpu) => (!best || gpu.memoryMiB > best.memoryMiB ? gpu : best), null);
}

/**
 * @param {object} hardware - from getHardwareInfo() in ModelUpdatesActions
 * @return {boolean} true if the computer has too little memory for any model, unless a dedicated GPU of at least
 *   MIN_GPU_MIB_FOR_LARGER_MODEL can hold one. false if the hardware is unknown.
 */
export function hasTooLittleMemoryForAi(hardware) {
  if (!hardware || typeof hardware.totalMemory !== 'number' || hardware.totalMemory >= MIN_MEMORY_FOR_AI) {
    return false;
  }

  const gpu = getDedicatedGpu(hardware);
  return !(gpu && gpu.memoryMiB >= MIN_GPU_MIB_FOR_LARGER_MODEL);
}

/**
 * @param {object} hardware - from getHardwareInfo() in ModelUpdatesActions (getStatus().hardware plus `gpus`)
 * @return {{size: string, reasons: string[], gpu: (object|undefined)}|null} '0.6b' with the reasons, or '1.7b' with none.
 *   With a dedicated GPU of at least MIN_GPU_MIB_FOR_LARGER_MODEL, it's '1.7b' with that `gpu`, whatever the
 *   processor or memory. null if the hardware is unknown or has too little memory for any model.
 */
export function getRecommendedModelSize(hardware) {
  if (!hardware || typeof hardware.totalMemory !== 'number') {
    console.log('getRecommendedModelSize() - hardware unknown, no recommendation:', hardware);
    return null;
  }

  const gpu = getDedicatedGpu(hardware);
  const gpuKinds = { true: 'built in', false: 'dedicated' };
  const gpus = (hardware.gpus || []).map(item =>
    `${item.name} (${item.memoryMiB} MiB, ${gpuKinds[item.integrated] || 'unknown'})`);

  if (gpu && gpu.memoryMiB >= MIN_GPU_MIB_FOR_LARGER_MODEL) {
    console.log('getRecommendedModelSize() - recommending 1.7b for the dedicated GPU', { gpu: gpu.name, gpus });
    return {
      size: '1.7b', reasons: [], gpu,
    };
  }

  if (hasTooLittleMemoryForAi(hardware)) {
    console.log('getRecommendedModelSize() - too little memory for AI, no recommendation', { totalMemory: hardware.totalMemory, gpus });
    return null;
  }

  const reasons = [];

  if (hardware.totalMemory < MIN_MEMORY_FOR_LARGER_MODEL) {
    reasons.push(REASON_LOW_MEMORY);
  }

  if (isOldProcessor(hardware)) {
    reasons.push(REASON_OLD_PROCESSOR);
  }

  const size = reasons.length ? '0.6b' : '1.7b';

  console.log(`getRecommendedModelSize() - recommending ${size}`, {
    reasons,
    totalMemoryGiB: Number((hardware.totalMemory / GIB).toFixed(1)),
    cpuModel: hardware.cpuModel,
    cpuCount: hardware.cpuCount,
    intelCoreGeneration: getIntelCoreGeneration(hardware.cpuModel),
    avx2: hardware.avx2,
    appleSilicon: hardware.appleSilicon,
    platform: hardware.platform,
    arch: hardware.arch,
    gpus,
  });
  return { size, reasons };
}

/**
 * Finds the recommended model in a list of models.
 * @param {Array<{name: string}>} models - e.g. from models.checkForUpdates()
 * @param {object} hardware - getStatus().hardware from electronite/hardwareInfo.js
 * @return {{model: object, size: string, reasons: string[]}|null} the first model in list order that
 *   matches the recommended size, or null if the hardware is unknown, has too little memory for AI, or no model matches
 */
export function findRecommendedModel(models, hardware) {
  const recommendation = getRecommendedModelSize(hardware);

  if (!recommendation || !Array.isArray(models)) {
    return null;
  }

  const pattern = recommendation.size === '0.6b' ? SMALL_MODEL_PATTERN : LARGER_MODEL_PATTERN;
  const model = models.find(item => item && pattern.test(item.name || ''));
  return model ? { ...recommendation, model } : null;
}

/**
 * Finds the uW 4B model to mention as something the user could try. It isn't recommended, because it can be slow.
 * @param {Array<{name: string}>} models - e.g. from models.checkForUpdates()
 * @param {object} hardware - from getHardwareInfo() in ModelUpdatesActions
 * @return {object|null} the first uW 4B model in list order, if there's a dedicated GPU with at least
 *   MIN_GPU_MIB_FOR_LARGEST_MODEL, or the processor isn't old and there's more than 16 GiB of memory; otherwise null
 */
export function findOptionalLargestModel(models, hardware) {
  if (!hardware || typeof hardware.totalMemory !== 'number' || !Array.isArray(models)) {
    return null;
  }

  const gpu = getDedicatedGpu(hardware);
  const bigGpu = !!gpu && gpu.memoryMiB >= MIN_GPU_MIB_FOR_LARGEST_MODEL;
  const fastComputer = hardware.totalMemory > MIN_MEMORY_FOR_LARGEST_MODEL && !isOldProcessor(hardware);

  if (!bigGpu && !fastComputer) {
    return null;
  }
  return models.find(item => item && LARGEST_MODEL_PATTERN.test(item.name || '')) || null;
}
