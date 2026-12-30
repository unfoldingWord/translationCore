// Memory limits for the bundled llama-server, from the computer's total and available memory (see llamaServerManager.js).
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');

const MIB = 1024 * 1024;
const GIB = 1024 * MIB;

/** llama-server may use up to this share of all memory... */
const MAX_SHARE_OF_TOTAL = 0.25;
/** ...and of the memory available when it starts, whichever is less. */
const MAX_SHARE_OF_AVAILABLE = 0.5;
/** With less available memory than this when llama-server starts, the user is told that AI may be slow. */
const LOW_AVAILABLE_MEMORY = 2 * GIB;
/** llama-server unloads the model after this long without a request; the next request loads it again. */
const IDLE_UNLOAD_SECONDS = 15 * 60;
/** The same, when it started with less than LOW_AVAILABLE_MEMORY. */
const LOW_MEMORY_IDLE_UNLOAD_SECONDS = 5 * 60;
/** Compute buffers and the process itself. */
const OVERHEAD_BYTES = 0.5 * GIB;
/**
 * Context memory per token for the largest models offered (Qwen3 4B: 36 layers x 8 KV heads x (128 + 128) x
 * 2 bytes). The 0.6B and 1.7B models use 114688.
 */
const CONTEXT_BYTES_PER_TOKEN = 147456;
/**
 * Context sizes to choose from, in tokens, largest first. The smallest is used however little memory there is.
 * 8192 is plenty: the longest prompt tested plus the longest answer is about 3700 tokens. More could also push part of
 * the 1.7B model off a 4 GB graphics card, since this goes by system memory only.
 * Without a limit llama-server takes the model's maximum (262144 for the 4B models), as far as memory allows.
 */
const CONTEXT_SIZES = [8192, 4096];
/** llama-server's cache of earlier prompts, kept in system memory. Its own default is 8192 MiB. */
const MIN_CACHE_MIB = 256;
const MAX_CACHE_MIB = 1024;

/**
 * Memory that programs can still get, including what the system would free up for them. os.freemem() leaves
 * that part out on macOS and Linux, so it's far too low there.
 * @param {string} platform - process.platform
 * @param {object} [readers] - for tests
 * @param {function} [readers.readVmStat] - returns the output of macOS's vm_stat
 * @param {function} [readers.readMemInfo] - returns the text of Linux's /proc/meminfo
 * @param {function} [readers.freemem]
 * @return {number} bytes
 */
function getAvailableMemory(platform, {
  readVmStat = () => spawnSync('/usr/bin/vm_stat', [], { encoding: 'utf8', timeout: 5000 }).stdout,
  readMemInfo = () => fs.readFileSync('/proc/meminfo', 'utf8'),
  freemem = os.freemem,
} = {}) {
  try {
    if (platform === 'darwin') {
      const output = readVmStat();
      const pageSize = Number(output.match(/page size of (\d+) bytes/)[1]);
      const pages = name => Number(output.match(new RegExp(`^Pages ${name}:\\s+(\\d+)`, 'm'))[1]);
      return (pages('free') + pages('inactive') + pages('speculative')) * pageSize;
    }

    if (platform === 'linux') {
      return Number(readMemInfo().match(/^MemAvailable:\s+(\d+) kB/m)[1]) * 1024;
    }
  } catch (e) {
    // fall back to the free memory
  }
  return freemem();
}

/**
 * Chooses how much context and prompt cache llama-server gets.
 * @param {object} memory
 * @param {number} memory.totalMemory - bytes
 * @param {number} memory.availableMemory - bytes
 * @param {number} [memory.modelSize=0] - size in bytes of the largest installed model
 * @return {{contextSize: number, cacheRamMiB: number}}
 */
function getMemoryLimits({
  totalMemory, availableMemory, modelSize = 0,
}) {
  const budget = Math.min(totalMemory * MAX_SHARE_OF_TOTAL, availableMemory * MAX_SHARE_OF_AVAILABLE);
  const remaining = Math.max(0, budget - modelSize - OVERHEAD_BYTES);
  // at most half of what's left goes to the context
  const contextSize = CONTEXT_SIZES.find(size => size * CONTEXT_BYTES_PER_TOKEN <= remaining / 2) ||
    CONTEXT_SIZES[CONTEXT_SIZES.length - 1];
  const cacheMiB = Math.floor((remaining - contextSize * CONTEXT_BYTES_PER_TOKEN) / MIB);

  return { contextSize, cacheRamMiB: Math.min(MAX_CACHE_MIB, Math.max(MIN_CACHE_MIB, cacheMiB)) };
}

/**
 * @param {number} availableMemory - bytes
 * @return {number} seconds without a request after which llama-server unloads the model
 */
function getIdleUnloadSeconds(availableMemory) {
  return availableMemory < LOW_AVAILABLE_MEMORY ? LOW_MEMORY_IDLE_UNLOAD_SECONDS : IDLE_UNLOAD_SECONDS;
}

module.exports = {
  getAvailableMemory, getIdleUnloadSeconds, getMemoryLimits, LOW_AVAILABLE_MEMORY,
};
