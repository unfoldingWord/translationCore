// Hardware details (and GPUs, see parseListDevices()) used to recommend which AI model to download (see src/js/helpers/modelRecommendationHelpers.js).
const fs = require('fs');
const os = require('os');

/**
 * Finds out whether the processor has AVX2, without starting a process.
 * - Linux: the `flags` line of /proc/cpuinfo.
 * - Otherwise: llama-server's own log, if it has run since the app started. ggml logs which CPU backend it
 *   loaded (`ggml-cpu-haswell` needs AVX2, `ggml-cpu-x64` is the baseline) and a `system_info` line with
 *   `AVX2 = 1` or `AVX2 = 0`.
 * @param {string} platform - process.platform
 * @param {string} arch - process.arch
 * @param {string[]} [logLines] - recent llama-server log lines
 * @param {function} [readFile] - for tests, reads a file as text
 * @return {boolean|null} true or false, or null if unknown or not an x86 processor
 */
function detectAvx2(platform, arch, logLines = [], readFile = file => fs.readFileSync(file, 'utf8')) {
  if (arch !== 'x64' && arch !== 'ia32') {
    return null;
  }

  if (platform === 'linux') {
    try {
      const flags = readFile('/proc/cpuinfo').match(/^flags\s*:(.*)$/m);

      if (flags) {
        return /\bavx2\b/.test(flags[1]);
      }
    } catch (e) {
      // fall back to the log
    }
  }

  for (let i = logLines.length - 1; i >= 0; i--) {
    const line = logLines[i] || '';
    const avx2 = line.match(/\bAVX2 = ([01])\b/);

    if (avx2) {
      return avx2[1] === '1';
    }

    if (/loaded CPU backend from .*ggml-cpu-haswell/.test(line)) {
      return true;
    }

    if (/loaded CPU backend from .*ggml-cpu-x64/.test(line)) {
      return false;
    }
  }
  return null;
}

/**
 * @param {object} config
 * @param {string} config.platform - process.platform
 * @param {string} config.arch - process.arch
 * @param {boolean} [config.runningUnderARM64Translation] - app.runningUnderARM64Translation (x64 app on an arm64 computer)
 * @param {string[]} [config.logLines] - recent llama-server log lines, for the AVX2 check
 * @return {{platform: string, arch: string, totalMemory: number, cpuCount: number, cpuModel: string,
 *   appleSilicon: boolean, avx2: boolean|null}}
 */
function getHardwareInfo({
  platform, arch, runningUnderARM64Translation = false, logLines = [],
}) {
  const cpus = os.cpus() || [];

  return {
    platform,
    arch,
    totalMemory: os.totalmem(),
    cpuCount: cpus.length,
    cpuModel: (cpus[0] && cpus[0].model) || '',
    // under Rosetta process.arch is x64, but the computer is still Apple Silicon
    appleSilicon: platform === 'darwin' && (arch === 'arm64' || !!runningUnderARM64Translation),
    avx2: detectAvx2(platform, arch, logLines),
  };
}

/** GPU names that are dedicated cards (their own memory), when llama.cpp doesn't log `uma`. */
const DEDICATED_GPU_PATTERN = /NVIDIA|GeForce|Quadro|\bTesla\b|\bRTX\b|\bGTX\b|Radeon.*\b(RX\b|VII\b|Pro [A-Z]?\d)|\bArc(\(TM\))? [AB]\d{3}/i;
/** GPU names that share system memory (built in), or are software renderers. */
const INTEGRATED_GPU_PATTERN = /Intel|Radeon(\(TM\))? Graphics|Radeon Vega|Vega \d+ Graphics|\bApple\b|llvmpipe|SwiftShader|Microsoft Basic|Mali|Adreno/i;

/**
 * Guesses from its name whether a GPU is built in (shares system memory).
 * @param {string} name
 * @return {boolean|null} true if built in, false if a dedicated card, null if unknown
 */
function isIntegratedGpuName(name) {
  if (DEDICATED_GPU_PATTERN.test(name || '')) {
    return false;
  }
  return INTEGRATED_GPU_PATTERN.test(name || '') ? true : null;
}

/**
 * Parses the output of `llama-server --list-devices`, e.g.
 *   Available devices:
 *     MTL0: Apple M4 Pro (53084 MiB, 53083 MiB free)
 *     Vulkan0: NVIDIA GeForce RTX 3060 (12288 MiB, 11200 MiB free)
 * CPU and BLAS entries are skipped. When ggml's Vulkan backend logs a device line with `uma: 1` (memory shared
 * with the system, a built-in GPU) or `uma: 0` (a dedicated card), that decides `integrated`; otherwise it's
 * guessed from the name. Metal GPUs are Apple's built-in ones.
 * @param {string} output - stdout and stderr of `llama-server --list-devices`
 * @return {Array<{id: string, name: string, memoryMiB: number, integrated: boolean|null}>}
 */
function parseListDevices(output) {
  const lines = String(output || '').split(/\r?\n/);
  const uma = {};

  lines.forEach((line) => {
    const match = line.match(/ggml_vulkan: (\d+) = .*\buma: ([01])\b/);

    if (match) {
      uma[`Vulkan${match[1]}`] = match[2] === '1';
    }
  });

  const gpus = [];

  lines.forEach((line) => {
    const match = line.match(/^\s+([A-Za-z]+\d*): (.+?) \((\d+) MiB, \d+ MiB free\)\s*$/);

    if (!match || /^(CPU|BLAS)/i.test(match[1])) {
      return;
    }

    const [, id, name, memory] = match;
    let integrated = uma[id];

    if (integrated === undefined) {
      integrated = /^MTL/.test(id) ? true : isIntegratedGpuName(name);
    }
    gpus.push({
      id, name, memoryMiB: Number(memory), integrated,
    });
  });
  return gpus;
}

module.exports = {
  detectAvx2, getHardwareInfo, isIntegratedGpuName, parseListDevices,
};
