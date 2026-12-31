/* eslint-env jest */
import {
  getIntelCoreGeneration,
  findOptionalLargestModel,
  findRecommendedModel,
  getRecommendedModelSize,
  hasTooLittleMemoryForAi,
  isOldProcessor,
  REASON_LOW_MEMORY,
  REASON_OLD_PROCESSOR,
} from '../js/helpers/modelRecommendationHelpers';
import {
  detectAvx2, isIntegratedGpuName, parseListDevices,
} from '../../electronite/hardwareInfo';

const GB = 1000 * 1000 * 1000;
const GIB = 1024 * 1024 * 1024;

/**
 * @param {object} overrides
 * @return {object} hardware like getStatus().hardware: an Apple Silicon Mac with 32 GB unless overridden
 */
const hardware = overrides => ({
  platform: 'darwin',
  arch: 'arm64',
  totalMemory: 32 * GIB,
  cpuCount: 8,
  cpuModel: 'Apple M1',
  appleSilicon: true,
  avx2: null,
  ...overrides,
});

const pc = overrides => hardware({
  platform: 'win32', arch: 'x64', appleSilicon: false, cpuModel: 'Intel', ...overrides,
});

const MODELS = [
  { name: 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf', size: 2.5 * GB },
  { name: 'uw-tw-qwen3-0.6b-Q6_K.gguf', size: 495 * 1000 * 1000 },
  { name: 'uw-tw-qwen3-1.7b-Q5_K_M.gguf', size: 1.26 * GB },
  { name: 'uw-tw-qwen3-4b-Q5_K_M.gguf', size: 2.89 * GB },
];

describe('getRecommendedModelSize', () => {
  test.each([
    ['8 GB', 8 * GB, '0.6b', [REASON_LOW_MEMORY]],
    ['a 16 GB PC reporting 15.8 GiB', 15.8 * GIB, '1.7b', []],
    ['14.9 GiB', 14.9 * GIB, '0.6b', [REASON_LOW_MEMORY]],
    ['32 GB', 32 * GB, '1.7b', []],
  ])('Apple Silicon with %s', (_, totalMemory, size, reasons) => {
    expect(getRecommendedModelSize(hardware({ totalMemory }))).toEqual({ size, reasons });
  });

  test('Intel Mac with 32 GB gets the small model', () => {
    const intelMac = hardware({
      arch: 'x64', appleSilicon: false, cpuModel: 'Intel(R) Core(TM) i7',
    });
    expect(getRecommendedModelSize(intelMac)).toEqual({ size: '0.6b', reasons: [REASON_OLD_PROCESSOR] });
  });

  test('x64 app under Rosetta on Apple Silicon with 16 GB gets the larger model', () => {
    expect(getRecommendedModelSize(hardware({ arch: 'x64', totalMemory: 16 * GIB })).size).toBe('1.7b');
  });

  test('PC without AVX2 and 8 GB gives both reasons', () => {
    expect(getRecommendedModelSize(pc({ avx2: false, totalMemory: 8 * GB })))
      .toEqual({ size: '0.6b', reasons: [REASON_LOW_MEMORY, REASON_OLD_PROCESSOR] });
  });

  test('Intel Core i5-6440HQ (4 threads) with 20 GB gets the small model', () => {
    const i5 = pc({
      avx2: true, cpuCount: 4, totalMemory: 20 * GIB, cpuModel: 'Intel(R) Core(TM) i5-6440HQ CPU @ 2.60GHz',
    });
    expect(getRecommendedModelSize(i5)).toEqual({ size: '0.6b', reasons: [REASON_OLD_PROCESSOR] });
  });

  test('PC with AVX2 unknown and 32 GB gets the larger model', () => {
    expect(getRecommendedModelSize(pc({ avx2: null })).size).toBe('1.7b');
  });

  test('null when the hardware is unknown', () => {
    expect(getRecommendedModelSize(null)).toBeNull();
    expect(getRecommendedModelSize({})).toBeNull();
  });
});

describe('getIntelCoreGeneration', () => {
  test.each([
    ['Intel(R) Core(TM) i5-6440HQ CPU @ 2.60GHz', 6],
    ['Intel(R) Core(TM) i7-4770 CPU @ 3.40GHz', 4],
    ['Intel(R) Core(TM) i5-8250U CPU @ 1.60GHz', 8],
    ['Intel(R) Core(TM) i5-1035G1 CPU @ 1.00GHz', 10],
    ['11th Gen Intel(R) Core(TM) i5-1135G7 @ 2.40GHz', 11],
    ['12th Gen Intel(R) Core(TM) i7-12700K', 12],
    ['13th Gen Intel(R) Core(TM) i5-1335U', 13],
    ['Intel(R) Core(TM) i7-10700K CPU @ 3.80GHz', 10],
    ['Intel(R) Core(TM) Ultra 7 155H', null],
    ['Intel(R) Pentium(R) CPU N3710 @ 1.60GHz', null],
    ['AMD Ryzen 7 5800H with Radeon Graphics', null],
    ['', null],
  ])('%s', (cpuModel, generation) => {
    expect(getIntelCoreGeneration(cpuModel)).toBe(generation);
  });
});

describe('isOldProcessor', () => {
  test('fewer than 8 logical processors is old', () => {
    expect(isOldProcessor(pc({ avx2: true, cpuCount: 4 }))).toBe(true);
    expect(isOldProcessor(pc({ avx2: true, cpuCount: 8 }))).toBe(false);
  });

  test('Intel Core before 8th generation is old, even with 8 threads', () => {
    expect(isOldProcessor(pc({
      avx2: true, cpuCount: 8, cpuModel: 'Intel(R) Core(TM) i7-6700HQ CPU @ 2.60GHz',
    }))).toBe(true);
    expect(isOldProcessor(pc({
      avx2: true, cpuCount: 8, cpuModel: 'Intel(R) Core(TM) i5-8250U CPU @ 1.60GHz',
    }))).toBe(false);
  });

  test('AMD before Ryzen is old, Ryzen goes by thread count', () => {
    expect(isOldProcessor(pc({
      avx2: true, cpuCount: 8, cpuModel: 'AMD FX(tm)-8350 Eight-Core Processor',
    }))).toBe(true);
    expect(isOldProcessor(pc({
      avx2: true, cpuCount: 4, cpuModel: 'AMD A10-9600P RADEON R5, 10 COMPUTE CORES 4C+6G',
    }))).toBe(true);
    expect(isOldProcessor(pc({
      avx2: true, cpuCount: 8, cpuModel: 'AMD Ryzen 5 3500U with Radeon Vega Mobile Gfx',
    }))).toBe(false);
    expect(isOldProcessor(pc({
      avx2: true, cpuCount: 4, cpuModel: 'AMD Ryzen 3 3200U with Radeon Vega Mobile Gfx',
    }))).toBe(true);
  });

  test('Apple Silicon is never old', () => {
    expect(isOldProcessor(hardware({ cpuCount: 4 }))).toBe(false);
  });

  test('an unknown processor count is not old', () => {
    expect(isOldProcessor(pc({ avx2: true, cpuCount: 0 }))).toBe(false);
  });

  test('Linux arm64 is not old', () => {
    expect(isOldProcessor(pc({
      platform: 'linux', arch: 'arm64', avx2: null,
    }))).toBe(false);
  });
});

describe('findRecommendedModel', () => {
  test('picks the larger model for a capable computer', () => {
    const result = findRecommendedModel(MODELS, hardware());
    expect(result.model.name).toBe('uw-tw-qwen3-1.7b-Q5_K_M.gguf');
    expect(result.reasons).toEqual([]);
  });

  test('picks the small model for a low-memory computer', () => {
    expect(findRecommendedModel(MODELS, hardware({ totalMemory: 8 * GB })).model.name)
      .toBe('uw-tw-qwen3-0.6b-Q6_K.gguf');
  });

  test('matches another quantization of the same size', () => {
    const models = [{ name: 'uw-tw-qwen3-1.7b-Q8_0.gguf' }];
    expect(findRecommendedModel(models, hardware()).model.name).toBe('uw-tw-qwen3-1.7b-Q8_0.gguf');
  });

  test('null when the recommended model is not in the list', () => {
    expect(findRecommendedModel([MODELS[0], MODELS[1]], hardware())).toBeNull();
  });

  test('null when the hardware is unknown', () => {
    expect(findRecommendedModel(MODELS, null)).toBeNull();
  });
});

describe('findOptionalLargestModel', () => {
  test('mentions the 4B model with a newer processor and more than 16 GB', () => {
    expect(findOptionalLargestModel(MODELS, hardware()).name).toBe('uw-tw-qwen3-4b-Q5_K_M.gguf');
    expect(findOptionalLargestModel(MODELS, pc({ avx2: true, totalMemory: 24 * GIB })).name)
      .toBe('uw-tw-qwen3-4b-Q5_K_M.gguf');
  });

  test('not with 16 GB or less', () => {
    expect(findOptionalLargestModel(MODELS, hardware({ totalMemory: 16 * GIB }))).toBeNull();
    expect(findOptionalLargestModel(MODELS, hardware({ totalMemory: 15.8 * GIB }))).toBeNull();
  });

  test('not with an old processor', () => {
    expect(findOptionalLargestModel(MODELS, hardware({ arch: 'x64', appleSilicon: false }))).toBeNull();
    expect(findOptionalLargestModel(MODELS, pc({ avx2: false }))).toBeNull();
    expect(findOptionalLargestModel(MODELS, pc({ avx2: true, cpuCount: 2 }))).toBeNull();
  });

  test('only a uW 4B model: not Qwen3-4B, which is in the list too', () => {
    expect(findOptionalLargestModel(MODELS.slice(0, 3), hardware())).toBeNull();
  });

  test('not when the 4B model is not in the list, or the hardware is unknown', () => {
    expect(findOptionalLargestModel(MODELS.slice(1, 3), hardware())).toBeNull();
    expect(findOptionalLargestModel(MODELS, null)).toBeNull();
  });
});

describe('detectAvx2', () => {
  const noFile = () => {
    throw new Error('ENOENT');
  };

  test('reads the Linux cpuinfo flags', () => {
    const cpuinfo = flags => () => `processor\t: 0\nflags\t\t: ${flags}\n`;
    expect(detectAvx2('linux', 'x64', [], cpuinfo('fpu sse2 avx avx2 fma'))).toBe(true);
    expect(detectAvx2('linux', 'x64', [], cpuinfo('fpu sse2 avx'))).toBe(false);
  });

  test('uses the llama-server system_info line', () => {
    expect(detectAvx2('win32', 'x64', ['system_info: CPU : SSE3 = 1 | AVX = 1 | AVX2 = 1 | FMA = 1'], noFile)).toBe(true);
    expect(detectAvx2('win32', 'x64', ['system_info: CPU : SSE3 = 1 | AVX = 1 | AVX2 = 0 |'], noFile)).toBe(false);
  });

  test('uses the CPU backend llama-server loaded', () => {
    expect(detectAvx2('win32', 'x64', ['load_backend: loaded CPU backend from C:\\tc\\ggml-cpu-haswell.dll'], noFile)).toBe(true);
    expect(detectAvx2('win32', 'x64', ['load_backend: loaded CPU backend from C:\\tc\\ggml-cpu-x64.dll'], noFile)).toBe(false);
  });

  test('unknown without a log, and not checked on arm64', () => {
    expect(detectAvx2('win32', 'x64', [], noFile)).toBeNull();
    expect(detectAvx2('linux', 'x64', [], noFile)).toBeNull();
    expect(detectAvx2('darwin', 'arm64', ['AVX2 = 1'], noFile)).toBeNull();
  });
});

describe('parseListDevices', () => {
  test('Apple Silicon: the Metal GPU is built in, BLAS is skipped', () => {
    const output = 'Available devices:\n  MTL0: Apple M4 Pro (53084 MiB, 53083 MiB free)\n  BLAS: Accelerate (0 MiB, 0 MiB free)\n';

    expect(parseListDevices(output)).toEqual([{
      id: 'MTL0', name: 'Apple M4 Pro', memoryMiB: 53084, integrated: true,
    }]);
  });

  test('Vulkan: uma from the ggml_vulkan lines decides built in or dedicated', () => {
    const output = [
      'ggml_vulkan: Found 2 Vulkan devices:',
      'ggml_vulkan: 0 = Intel(R) HD Graphics 530 (Intel Corporation) | uma: 1 | fp16: 1 | warp size: 32',
      'ggml_vulkan: 1 = Some Card (Vendor) | uma: 0 | fp16: 1',
      'Available devices:',
      '  Vulkan0: Intel(R) HD Graphics 530 (10240 MiB, 10000 MiB free)',
      '  Vulkan1: Some Card (6144 MiB, 6000 MiB free)',
    ].join('\r\n');

    expect(parseListDevices(output).map(gpu => [gpu.id, gpu.memoryMiB, gpu.integrated]))
      .toEqual([['Vulkan0', 10240, true], ['Vulkan1', 6144, false]]);
  });

  test('without uma lines, guesses from the name', () => {
    const output = 'Available devices:\n  Vulkan0: NVIDIA GeForce RTX 3060 (12288 MiB, 11200 MiB free)\n';
    expect(parseListDevices(output)[0].integrated).toBe(false);
  });

  test('nothing for empty or unexpected output', () => {
    expect(parseListDevices('')).toEqual([]);
    expect(parseListDevices('error: unknown argument: --list-devices')).toEqual([]);
  });
});

describe('isIntegratedGpuName', () => {
  test.each([
    ['NVIDIA GeForce GTX 1050 Ti', false],
    ['AMD Radeon RX 6600', false],
    ['AMD Radeon Pro 5500M', false],
    ['Intel(R) Arc(TM) A770 Graphics', false],
    ['Intel(R) HD Graphics 530', true],
    ['Intel(R) Arc(TM) Graphics', true],
    ['AMD Radeon(TM) Graphics', true],
    ['AMD Radeon Vega 8 Graphics', true],
    ['llvmpipe (LLVM 15.0.7, 256 bits)', true],
    ['Unknown GPU', null],
  ])('%s', (name, integrated) => {
    expect(isIntegratedGpuName(name)).toBe(integrated);
  });
});

describe('hasTooLittleMemoryForAi', () => {
  test('below 7 GiB no model is recommended', () => {
    for (const totalMemory of [4 * GIB, 6 * GIB, 6.9 * GIB]) {
      expect(hasTooLittleMemoryForAi(pc({ totalMemory }))).toBe(true);
      expect(getRecommendedModelSize(pc({ totalMemory }))).toBeNull();
      expect(findRecommendedModel(MODELS, pc({ totalMemory }))).toBeNull();
    }
  });

  test('an 8 GB computer reporting a bit less is enough', () => {
    expect(hasTooLittleMemoryForAi(pc({ totalMemory: 7 * GIB }))).toBe(false);
    expect(getRecommendedModelSize(pc({ totalMemory: 7.4 * GIB })).size).toBe('0.6b');
  });

  test('a dedicated GPU of 4 GB makes up for it, a smaller or built-in one does not', () => {
    const withGpu = (memoryMiB, integrated) => pc({
      totalMemory: 4 * GIB, gpus: [{
        name: 'GPU', memoryMiB, integrated,
      }],
    });
    expect(hasTooLittleMemoryForAi(withGpu(4096, false))).toBe(false);
    expect(getRecommendedModelSize(withGpu(4096, false)).size).toBe('1.7b');
    expect(hasTooLittleMemoryForAi(withGpu(2048, false))).toBe(true);
    expect(hasTooLittleMemoryForAi(withGpu(8192, true))).toBe(true);
  });

  test('false when the hardware is unknown', () => {
    expect(hasTooLittleMemoryForAi(null)).toBe(false);
    expect(hasTooLittleMemoryForAi({})).toBe(false);
  });
});

describe('dedicated GPU', () => {
  const i5 = gpus => pc({
    avx2: true, cpuCount: 4, totalMemory: 8 * GB, cpuModel: 'Intel(R) Core(TM) i5-6440HQ CPU @ 2.60GHz', gpus,
  });
  const card = (memoryMiB, integrated = false) => ({
    id: 'Vulkan1', name: 'NVIDIA GeForce GTX 960M', memoryMiB, integrated,
  });
  const hd530 = {
    id: 'Vulkan0', name: 'Intel(R) HD Graphics 530', memoryMiB: 10240, integrated: true,
  };

  test('4 GB or more gives the larger model despite an old processor and low memory', () => {
    const result = getRecommendedModelSize(i5([hd530, card(4096)]));
    expect(result.size).toBe('1.7b');
    expect(result.reasons).toEqual([]);
    expect(result.gpu.name).toBe('NVIDIA GeForce GTX 960M');
  });

  test('a 4 GB card reporting a bit less counts', () => {
    expect(getRecommendedModelSize(i5([card(3584)])).size).toBe('1.7b');
    expect(getRecommendedModelSize(i5([card(3583)])).size).toBe('0.6b');
  });

  test('a built-in GPU or a small card does not count', () => {
    expect(getRecommendedModelSize(i5([hd530])).size).toBe('0.6b');
    expect(getRecommendedModelSize(i5([card(3072)])).size).toBe('0.6b');
    expect(getRecommendedModelSize(i5([card(8192, null)])).size).toBe('0.6b');
  });

  test('8 GB or more also mentions the 4B model', () => {
    expect(findOptionalLargestModel(MODELS, i5([card(8192)])).name).toBe('uw-tw-qwen3-4b-Q5_K_M.gguf');
    expect(findOptionalLargestModel(MODELS, i5([card(6144)]))).toBeNull();
  });
});
