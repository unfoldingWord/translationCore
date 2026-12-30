/* eslint-env jest */
import { getAvailableMemory, getMemoryLimits } from '../../electronite/memoryLimits';

const GIB = 1024 ** 3;
const limits = (total, available, model) => getMemoryLimits({
  totalMemory: total * GIB, availableMemory: available * GIB, modelSize: model * GIB,
});

describe('getMemoryLimits', () => {
  test('gives more context to computers with more memory', () => {
    expect(limits(8, 4, 0.46)).toEqual({ contextSize: 4096, cacheRamMiB: 488 });
    expect(limits(16, 10, 1.17).contextSize).toBe(8192);
    expect(limits(32, 20, 2.69)).toEqual({ contextSize: 8192, cacheRamMiB: 1024 });
    expect(limits(128, 100, 2.69)).toEqual({ contextSize: 8192, cacheRamMiB: 1024 }); // never more than this
  });

  test('uses less when little of the memory is available, or the model is larger', () => {
    expect(limits(32, 6, 1.17).contextSize).toBe(4096);
    expect(limits(16, 10, 2.69).contextSize).toBe(4096);
  });

  test('keeps the minimum when nothing is left', () => {
    expect(limits(4, 0.5, 2.69)).toEqual({ contextSize: 4096, cacheRamMiB: 256 });
  });
});

describe('getAvailableMemory', () => {
  const freemem = () => 123;

  test('counts reclaimable pages on macOS', () => {
    const readVmStat = () => [
      'Mach Virtual Memory Statistics: (page size of 16384 bytes)',
      'Pages free:                                   100.',
      'Pages active:                                 999.',
      'Pages inactive:                               20.',
      'Pages speculative:                              3.',
    ].join('\n');
    expect(getAvailableMemory('darwin', { readVmStat, freemem })).toBe(123 * 16384);
  });

  test('uses MemAvailable on Linux', () => {
    const readMemInfo = () => 'MemTotal:  16000 kB\nMemFree:  100 kB\nMemAvailable:   8000 kB\n';
    expect(getAvailableMemory('linux', { readMemInfo, freemem })).toBe(8000 * 1024);
  });

  test('falls back to the free memory', () => {
    expect(getAvailableMemory('win32', { freemem })).toBe(123);
    expect(getAvailableMemory('darwin', { readVmStat: () => null, freemem })).toBe(123);
    expect(getAvailableMemory('linux', { readMemInfo: () => '', freemem })).toBe(123);
  });
});
