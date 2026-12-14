/* eslint-env jest */
import {
  findOptionalLargestModel,
  findRecommendedModel,
  getRecommendedModelSize,
  isOldProcessor,
  REASON_LOW_MEMORY,
  REASON_OLD_PROCESSOR,
} from '../js/helpers/modelRecommendationHelpers';
import { detectAvx2 } from '../../electronite/hardwareInfo';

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

  test('PC with AVX2 unknown and 32 GB gets the larger model', () => {
    expect(getRecommendedModelSize(pc({ avx2: null })).size).toBe('1.7b');
  });

  test('null when the hardware is unknown', () => {
    expect(getRecommendedModelSize(null)).toBeNull();
    expect(getRecommendedModelSize({})).toBeNull();
  });
});

describe('isOldProcessor', () => {
  test('fewer than 4 processors is old', () => {
    expect(isOldProcessor(pc({ avx2: true, cpuCount: 2 }))).toBe(true);
    expect(isOldProcessor(pc({ avx2: true, cpuCount: 4 }))).toBe(false);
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
    expect(findOptionalLargestModel(MODELS, hardware()).name).toBe('Qwen3-4B-Instruct-2507-Q4_K_M.gguf');
    expect(findOptionalLargestModel(MODELS, pc({ avx2: true, totalMemory: 24 * GIB })).name)
      .toBe('Qwen3-4B-Instruct-2507-Q4_K_M.gguf');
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

  test('not when the 4B model is not in the list, or the hardware is unknown', () => {
    expect(findOptionalLargestModel(MODELS.slice(1), hardware())).toBeNull();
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
