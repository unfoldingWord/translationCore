// Picks which uW AI model to recommend for this computer (see plan/ai-startup-check.md).

const GIB = 1024 * 1024 * 1024;
/**
 * A 16 GB PC often reports a bit less than 16 GiB (memory reserved for firmware or a built-in GPU),
 * so "less than 16 GB" is tested as less than 15 GiB.
 */
export const MIN_MEMORY_FOR_LARGER_MODEL = 15 * GIB;
/** Fewer logical processors than this counts as an older processor. */
export const MIN_CPU_COUNT = 4;
/** Release model names by size, matched by pattern so a new quantization still matches. */
export const SMALL_MODEL_PATTERN = /^uw-tw-.*-0\.6b-.*\.gguf$/i;
export const LARGER_MODEL_PATTERN = /^uw-tw-.*-1\.7b-.*\.gguf$/i;
/** The optional 4B model (EXTRA_MODELS in electronite/modelUpdater.js, e.g. Qwen3-4B-Instruct-2507-Q4_K_M.gguf). */
export const LARGEST_MODEL_PATTERN = /(^|[-_])4b([-_.]|$)/i;
/** The 4B model is suggested only with more memory than this. */
export const MIN_MEMORY_FOR_LARGEST_MODEL = 16 * GIB;

export const REASON_LOW_MEMORY = 'low_memory';
export const REASON_OLD_PROCESSOR = 'old_processor';

/**
 * @param {object} hardware - getStatus().hardware from electronite/hardwareInfo.js
 * @return {boolean} true for an Intel Mac, an x86 PC without AVX2, or fewer than MIN_CPU_COUNT processors.
 *   Unknown values don't count as old.
 */
export function isOldProcessor(hardware) {
  if (!hardware) {
    return false;
  }

  if (hardware.platform === 'darwin' && !hardware.appleSilicon) {
    return true; // Intel Mac
  }

  if (hardware.avx2 === false) {
    return true; // Intel before Haswell (2013), AMD before Excavator (2015)
  }
  return typeof hardware.cpuCount === 'number' && hardware.cpuCount > 0 && hardware.cpuCount < MIN_CPU_COUNT;
}

/**
 * @param {object} hardware - getStatus().hardware from electronite/hardwareInfo.js
 * @return {{size: string, reasons: string[]}|null} '0.6b' with the reasons, or '1.7b' with none.
 *   null if the hardware is unknown.
 */
export function getRecommendedModelSize(hardware) {
  if (!hardware || typeof hardware.totalMemory !== 'number') {
    return null;
  }

  const reasons = [];

  if (hardware.totalMemory < MIN_MEMORY_FOR_LARGER_MODEL) {
    reasons.push(REASON_LOW_MEMORY);
  }

  if (isOldProcessor(hardware)) {
    reasons.push(REASON_OLD_PROCESSOR);
  }
  return { size: reasons.length ? '0.6b' : '1.7b', reasons };
}

/**
 * Finds the recommended model in a list of models.
 * @param {Array<{name: string}>} models - e.g. from models.checkForUpdates()
 * @param {object} hardware - getStatus().hardware from electronite/hardwareInfo.js
 * @return {{model: object, size: string, reasons: string[]}|null} the first model in list order that
 *   matches the recommended size, or null if the hardware is unknown or no model matches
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
 * Finds the 4B model to mention as something the user could try. It isn't recommended, because it can be slow.
 * @param {Array<{name: string}>} models - e.g. from models.checkForUpdates()
 * @param {object} hardware - getStatus().hardware from electronite/hardwareInfo.js
 * @return {object|null} the first 4B model in list order, if the processor isn't old and there's more than
 *   16 GiB of memory; otherwise null
 */
export function findOptionalLargestModel(models, hardware) {
  if (!hardware || typeof hardware.totalMemory !== 'number' || !Array.isArray(models) ||
    hardware.totalMemory <= MIN_MEMORY_FOR_LARGEST_MODEL || isOldProcessor(hardware)) {
    return null;
  }
  return models.find(item => item && LARGEST_MODEL_PATTERN.test(item.name || '')) || null;
}
