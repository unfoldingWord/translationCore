/* eslint-env jest */
import EventEmitter from 'events';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import {
  LlamaServerManager,
  getTargetCandidates,
  buildServerArgs,
  scanModelsDir,
} from '../../electronite/llamaServerManager';

/**
 * Creates a temp folder with fake llama-server builds for the given targets and an empty models folder.
 * @param {string[]} targets
 * @return {{root: string, serverRoot: string, modelsDir: string}}
 */
function makeFixture(targets) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'llama-server-test-'));
  const serverRoot = path.join(root, 'llama-server');
  const modelsDir = path.join(root, 'models');

  for (const target of targets) {
    fs.mkdirSync(path.join(serverRoot, target), { recursive: true });
    const exe = target.startsWith('win32') ? 'llama-server.exe' : 'llama-server';
    fs.writeFileSync(path.join(serverRoot, target, exe), '');
    fs.writeFileSync(path.join(serverRoot, target, '.llama-server.json'), JSON.stringify({ tag: 'b12651' }));
  }
  return {
    root, serverRoot, modelsDir,
  };
}

/**
 * @param {string} file
 * @param {number} [size=1]
 */
function writeFile(file, size = 1) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.alloc(size));
}

/**
 * A fake spawn that, instead of running llama-server, serves /health (503 for the first `loadingPolls`
 * requests, then 200) and /v1/models (requires the API key from LLAMA_API_KEY) on the requested port.
 * @param {object} behavior
 * @param {number} [behavior.loadingPolls=1]
 * @param {number} [behavior.exitCode] - exit with this code right away instead of serving
 * @param {Array} [behavior.models] - the /v1/models list
 * @param {number} [behavior.portTakenCalls=0] - for this many calls, another program (a server that answers
 *   /health but has a different API key) grabs the port first and llama-server exits failing to bind it
 * @return {{spawnFn: function, calls: Array, intruders: Array}}
 */
function makeFakeSpawn({
  loadingPolls = 1, exitCode, models = [], portTakenCalls = 0,
} = {}) {
  const calls = [];
  const intruders = [];

  const spawnFn = (exe, args, options) => {
    const proc = new EventEmitter();
    proc.pid = 4242;
    proc.stdout = new EventEmitter();
    proc.stderr = new EventEmitter();
    calls.push({
      exe, args, options, proc,
    });

    if (calls.length <= portTakenCalls) {
      const intruder = http.createServer((req, res) => {
        res.statusCode = req.url === '/health' ? 200 : 401;
        res.end();
      });
      intruders.push(intruder);
      intruder.listen(Number(args[args.indexOf('--port') + 1]), '127.0.0.1', () => {
        setTimeout(() => {
          proc.stderr.emit('data', 'error: couldn\'t bind HTTP server socket\n');
          proc.emit('exit', 1, null);
        }, 600); // after the manager has seen the intruder's /health
      });
      return proc;
    }

    if (exitCode !== undefined) {
      setTimeout(() => {
        proc.stderr.emit('data', 'error: failed to initialize router models\n');
        proc.emit('exit', exitCode, null);
      }, 10);
      return proc;
    }

    const port = Number(args[args.indexOf('--port') + 1]);
    let healthPolls = 0;
    const server = http.createServer((req, res) => {
      if (req.url === '/health') {
        healthPolls++;
        res.statusCode = healthPolls > loadingPolls ? 200 : 503;
        res.end();
      } else if (req.url === '/v1/models') {
        const authorized = req.headers.authorization === `Bearer ${options.env.LLAMA_API_KEY}`;
        res.statusCode = authorized ? 200 : 401;
        res.end(authorized ? JSON.stringify({ object: 'list', data: models }) : '');
      } else {
        res.statusCode = 404;
        res.end();
      }
    });
    server.listen(port, '127.0.0.1');
    proc.server = server;

    proc.kill = jest.fn(() => {
      server.close(() => proc.emit('exit', null, 'SIGTERM'));
      return true;
    });
    return proc;
  };
  return {
    spawnFn, calls, intruders,
  };
}

/**
 * @param {Array<http.Server>} servers
 * @return {Promise<void>}
 */
function closeAll(servers) {
  return Promise.all(servers.map(s => new Promise(resolve => s.close(() => resolve()))));
}

/**
 * Starts a real long-running process (node) through the given command path, and returns it.
 * @param {string} command
 * @return {ChildProcess}
 */
function startSleeper(command) {
  // eslint-disable-next-line global-require
  const { spawn } = jest.requireActual('child_process');
  return spawn(command, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
}

describe('getTargetCandidates', () => {
  test('prefers the arm64 build on Apple Silicon, also under Rosetta', () => {
    expect(getTargetCandidates('darwin', 'arm64', false)).toEqual(['darwin-arm64', 'darwin-x64']);
    expect(getTargetCandidates('darwin', 'x64', true)).toEqual(['darwin-arm64', 'darwin-x64']);
    expect(getTargetCandidates('darwin', 'x64', false)).toEqual(['darwin-x64']);
  });

  test('maps Linux and Windows, with no build for Windows ia32', () => {
    expect(getTargetCandidates('linux', 'x64', false)).toEqual(['linux-x64']);
    expect(getTargetCandidates('linux', 'arm64', false)).toEqual(['linux-arm64']);
    expect(getTargetCandidates('win32', 'x64', false)).toEqual(['win32-x64']);
    expect(getTargetCandidates('win32', 'arm64', false)).toEqual(['win32-arm64']);
    expect(getTargetCandidates('win32', 'x64', true)).toEqual(['win32-arm64', 'win32-x64']);
    expect(getTargetCandidates('win32', 'ia32', false)).toEqual([]);
  });
});

describe('buildServerArgs', () => {
  test('runs the router over the models folder, one model at a time, on localhost', () => {
    const args = buildServerArgs({}, '/home/me/translationCore/models', 1234);

    expect(args).toEqual([
      '--models-dir', '/home/me/translationCore/models', '--models-max', '1',
      '--host', '127.0.0.1', '--port', '1234', '--no-ui',
    ]);
  });

  test('cpuOnly turns GPU offload off, and options are passed through', () => {
    const args = buildServerArgs({
      cpuOnly: true, gpuLayers: 99, contextSize: 8192, modelsMax: 2, extraArgs: ['--threads', 4],
    }, '/m', 1);
    expect(args.join(' ')).toContain('--models-max 2');
    expect(args).toEqual(expect.arrayContaining(['--ctx-size', '8192', '--threads', '4']));
    expect(args.join(' ')).toContain('--n-gpu-layers 0');
    expect(args.join(' ')).not.toContain('99');
  });
});

describe('scanModelsDir', () => {
  let fixture;

  beforeEach(() => {
    fixture = makeFixture([]);
  });

  afterEach(() => {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  });

  test('returns nothing when the folder does not exist', () => {
    expect(scanModelsDir(fixture.modelsDir)).toEqual([]);
  });

  test('lists .gguf files and model folders like the llama-server router', () => {
    const dir = fixture.modelsDir;
    writeFile(path.join(dir, 'qwen3-8b-Q4_K_M.gguf'), 10);
    writeFile(path.join(dir, 'mmproj-gemma.gguf'), 3); // projector, not a model
    writeFile(path.join(dir, 'notes.txt'));
    writeFile(path.join(dir, 'big-model-00001-of-00002.gguf'), 5); // split model, listed once
    writeFile(path.join(dir, 'big-model-00002-of-00002.gguf'), 5);
    writeFile(path.join(dir, 'gemma-3-4b', 'gemma-3-4b-Q4.gguf'), 7); // multimodal model folder
    writeFile(path.join(dir, 'gemma-3-4b', 'mmproj-F16.gguf'), 2);
    fs.mkdirSync(path.join(dir, 'empty-folder'));

    expect(scanModelsDir(dir)).toEqual([
      {
        id: 'big-model', path: path.join(dir, 'big-model-00001-of-00002.gguf'), size: 10, // both parts
      },
      {
        id: 'gemma-3-4b', path: path.join(dir, 'gemma-3-4b'), size: 7,
      },
      {
        id: 'qwen3-8b-Q4_K_M', path: path.join(dir, 'qwen3-8b-Q4_K_M.gguf'), size: 10,
      },
    ]);
  });
});

describe('LlamaServerManager', () => {
  let fixture;

  /**
   * @param {object} config
   * @return {LlamaServerManager}
   */
  const makeManager = (config = {}) => new LlamaServerManager({
    serverRoot: fixture.serverRoot,
    modelsDir: fixture.modelsDir,
    platform: 'linux',
    arch: 'x64',
    useProcessGroup: false,
    ...config,
  });

  beforeEach(() => {
    fixture = makeFixture(['darwin-x64', 'linux-x64']);
  });

  afterEach(() => {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  });

  test('finds the bundled build, falling back to darwin-x64 when only that is bundled', () => {
    writeFile(path.join(fixture.modelsDir, 'tiny.gguf'));
    const manager = makeManager({ platform: 'darwin', arch: 'arm64' });
    expect(manager.getServerDir()).toBe(path.join(fixture.serverRoot, 'darwin-x64'));
    expect(manager.getStatus()).toEqual(expect.objectContaining({
      available: true,
      state: 'stopped',
      baseUrl: null,
      version: 'b12651',
      modelsDir: fixture.modelsDir,
      models: [expect.objectContaining({ id: 'tiny' })],
    }));
  });

  test('is unavailable when nothing is bundled for the platform', async () => {
    const manager = makeManager({ platform: 'win32', arch: 'ia32' });
    expect(manager.isAvailable()).toBe(false);
    await expect(manager.start()).rejects.toThrow('not available for win32-ia32');
  });

  test('lists the models folder while the server is stopped', async () => {
    writeFile(path.join(fixture.modelsDir, 'qwen3-8b.gguf'), 4);
    const models = await makeManager().getModels();

    expect(models).toEqual([{
      id: 'qwen3-8b', object: 'model', owned_by: 'llamacpp', path: path.join(fixture.modelsDir, 'qwen3-8b.gguf'), size: 4,
    }]);
  });

  test('limits context and prompt cache by the memory at each start, unless the caller sets them', async () => {
    const GIB = 1024 ** 3;
    let availableMemory = 20 * GIB;
    const { spawnFn, calls } = makeFakeSpawn();
    const onLowMemory = jest.fn();
    const manager = makeManager({
      spawnFn, onLowMemory, getMemoryFn: () => ({ totalMemory: 32 * GIB, availableMemory }),
    });
    const argsOf = call => call.args.join(' ');

    await manager.start();
    expect(argsOf(calls[0])).toContain('--ctx-size 8192 --cache-ram 1024 --sleep-idle-seconds 900');

    // a change in available memory doesn't restart a running server, but counts at the next start
    availableMemory = 1.5 * GIB;
    await manager.start();
    expect(calls).toHaveLength(1);
    expect(onLowMemory).not.toHaveBeenCalled();
    await manager.stop();
    await manager.start();
    expect(argsOf(calls[1])).toContain('--ctx-size 4096 --cache-ram 256 --sleep-idle-seconds 300');
    expect(onLowMemory).toHaveBeenCalledWith({ totalMemory: 32 * GIB, availableMemory });
    expect(manager.getStatus().log.join('\n')).toContain('1.5 GiB available');

    await manager.start({
      contextSize: 6000, cacheRamMiB: 0, idleUnloadSeconds: 0,
    });
    expect(argsOf(calls[2])).toContain('--ctx-size 6000 --cache-ram 0');
    expect(argsOf(calls[2])).not.toContain('--sleep-idle-seconds');
    await manager.stop();
  });

  test('starts the router, creates the models folder, lists models from the server, and stops', async () => {
    const serverModels = [{
      id: 'qwen3-8b', object: 'model', status: { value: 'unloaded' },
    }];
    const { spawnFn, calls } = makeFakeSpawn({ loadingPolls: 2, models: serverModels });
    const manager = makeManager({ spawnFn });

    const status = await manager.start();
    expect(status.state).toBe('running');
    expect(status.baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(status.apiToken).toMatch(/^[0-9a-f]{48}$/);
    expect(fs.existsSync(fixture.modelsDir)).toBe(true);
    expect(calls[0].exe).toBe(path.join(fixture.serverRoot, 'linux-x64', 'llama-server'));
    expect(calls[0].args.join(' ')).toContain(`--models-dir ${fixture.modelsDir}`);
    // the API key goes in the environment, not on the command line
    expect(calls[0].options.env.LLAMA_API_KEY).toBe(status.apiToken);
    expect(calls[0].args).not.toContain(status.apiToken);

    // /v1/models from the running server, using the API key, with sizes from the models folder
    expect(await manager.getModels()).toEqual(serverModels);
    writeFile(path.join(fixture.modelsDir, 'qwen3-8b.gguf'), 6);
    expect(await manager.getModels()).toEqual([{ ...serverModels[0], size: 6 }]);

    // same options: no restart
    const again = await manager.start();
    expect(again.baseUrl).toBe(status.baseUrl);
    expect(calls).toHaveLength(1);

    const stopped = await manager.stop();
    expect(stopped.state).toBe('stopped');
    expect(stopped.baseUrl).toBeNull();
    expect(calls[0].proc.kill).toHaveBeenCalled();
  });

  test('getClientOptions starts the server and fills in the URL, key and a model', async () => {
    const serverModels = [
      {
        id: 'gemma-3-4b', object: 'model', status: { value: 'unloaded' },
      },
      {
        id: 'qwen3-8b', object: 'model', status: { value: 'unloaded' },
      },
    ];
    const { spawnFn, calls } = makeFakeSpawn({ loadingPolls: 0, models: serverModels });
    const manager = makeManager({ spawnFn });

    // no model (or the generic 'local-model'): the first model, since none is loaded
    const options = await manager.getClientOptions({
      localServer: true, model: 'local-model', temperature: 0.2,
    });

    expect(options).toEqual({
      model: 'gemma-3-4b', temperature: 0.2, baseUrl: manager.getStatus().baseUrl, apiToken: manager.getStatus().apiToken,
    });

    // prefers the model that is already loaded
    serverModels[1].status.value = 'loaded';
    expect((await manager.getClientOptions({ localServer: true })).model).toBe('qwen3-8b');

    // a named model is kept
    expect((await manager.getClientOptions({ localServer: true, model: 'gemma-3-4b' })).model).toBe('gemma-3-4b');

    // an unknown model is an error that lists the available ones
    await expect(manager.getClientOptions({ localServer: true, model: 'llama-70b' }))
      .rejects.toThrow('Available models: gemma-3-4b, qwen3-8b');
    expect(calls).toHaveLength(1);
    await manager.stop();
  });

  test('getMemoryStatus tells whether memory is low and the server is in use', async () => {
    const GIB = 1024 ** 3;
    let availableMemory = 1.9 * GIB;
    const { spawnFn } = makeFakeSpawn();
    const manager = makeManager({ spawnFn, getMemoryFn: () => ({ totalMemory: 8 * GIB, availableMemory }) });

    expect(manager.getMemoryStatus()).toEqual({
      available: true, inUse: false, totalMemory: 8 * GIB, availableMemory, low: true,
    });

    availableMemory = 2 * GIB;
    await manager.start();
    expect(manager.getMemoryStatus()).toEqual(expect.objectContaining({ inUse: true, low: false }));
    await manager.stop();
    expect(manager.getMemoryStatus().inUse).toBe(false);
  });

  test('getClientOptions keeps using a model that is sleeping (unloaded while idle)', async () => {
    const { spawnFn } = makeFakeSpawn({
      models: [
        { id: 'a', status: { value: 'unloaded' } },
        { id: 'b', status: { value: 'sleeping' } },
      ],
    });
    const manager = makeManager({ spawnFn });
    expect((await manager.getClientOptions({ localServer: true })).model).toBe('b');
    await manager.stop();
  });

  test('getClientOptions explains when there are no models', async () => {
    const { spawnFn } = makeFakeSpawn({ loadingPolls: 0, models: [] });
    const manager = makeManager({ spawnFn });

    await expect(manager.getClientOptions({ localServer: true })).rejects.toThrow('No models found');
    await manager.stop();
  });

  test('restarts when the options change', async () => {
    const { spawnFn, calls } = makeFakeSpawn({ loadingPolls: 0 });
    const manager = makeManager({ spawnFn });

    await manager.start();
    const status = await manager.start({ cpuOnly: true });
    expect(calls).toHaveLength(2);
    expect(calls[0].proc.kill).toHaveBeenCalled();
    expect(calls[1].args.join(' ')).toContain('--n-gpu-layers 0');
    expect(status.state).toBe('running');
    await manager.stop();
  });

  test('reports the log when llama-server exits while starting', async () => {
    const { spawnFn, calls } = makeFakeSpawn({ exitCode: 1 });
    const manager = makeManager({ spawnFn });

    await expect(manager.start()).rejects.toThrow(/exited with code 1[\s\S]*failed to initialize router models/);
    expect(manager.getStatus()).toEqual(expect.objectContaining({ state: 'stopped' }));
    expect(manager.getStatus().lastError).toContain('failed to initialize router models');
    expect(calls).toHaveLength(1); // not a port problem, so no retry
  });

  test('retries with a new port when another program takes the port first', async () => {
    const {
      spawnFn, calls, intruders,
    } = makeFakeSpawn({ loadingPolls: 0, portTakenCalls: 2 });
    const manager = makeManager({ spawnFn });

    try {
      const status = await manager.start();
      expect(status.state).toBe('running');
      expect(calls).toHaveLength(3);
      const ports = calls.map(c => c.args[c.args.indexOf('--port') + 1]);
      expect(new Set(ports).size).toBe(3);
      // the intruder answered /health, but without our API key it wasn't taken for our server
      expect(status.baseUrl).toBe(`http://127.0.0.1:${ports[2]}`);
      await manager.stop();
    } finally {
      await closeAll(intruders);
    }
  });

  test('gives up after 3 attempts when the port keeps being taken', async () => {
    const {
      spawnFn, calls, intruders,
    } = makeFakeSpawn({ portTakenCalls: 5 });
    const manager = makeManager({ spawnFn });

    try {
      await expect(manager.start()).rejects.toThrow(/couldn't bind/);
      expect(calls).toHaveLength(3);
    } finally {
      await closeAll(intruders);
    }
  });

  test('records the pid while running and removes it when stopped', async () => {
    const pidFile = path.join(fixture.root, 'userData', 'llama-server.pid');
    const { spawnFn } = makeFakeSpawn({ loadingPolls: 0 });
    const manager = makeManager({ spawnFn, pidFile });

    await manager.start();
    expect(JSON.parse(fs.readFileSync(pidFile, 'utf8'))).toEqual(expect.objectContaining({ pid: 4242, processGroup: false }));
    await manager.stop();
    expect(fs.existsSync(pidFile)).toBe(false);

    await manager.start();
    manager.stopSync(); // quitting: the file goes even without an exit event
    expect(fs.existsSync(pidFile)).toBe(false);
  });

  test('records an unexpected exit after starting', async () => {
    const { spawnFn, calls } = makeFakeSpawn({ loadingPolls: 0 });
    const manager = makeManager({ spawnFn });

    await manager.start();
    await new Promise(resolve => calls[0].proc.server.close(resolve));
    calls[0].proc.emit('exit', null, 'SIGSEGV');
    expect(manager.getStatus()).toEqual(expect.objectContaining({ state: 'stopped', lastError: expect.stringContaining('SIGSEGV') }));
  });
  describe('cleanupOrphan', () => {
    const exitOf = proc => new Promise(resolve => {
      if (proc.exitCode !== null || proc.signalCode !== null) {
        resolve();
      } else {
        proc.once('exit', () => resolve());
      }
    });

    test('does nothing without a pid file, and removes a stale one', () => {
      const pidFile = path.join(fixture.root, 'llama-server.pid');
      const manager = makeManager({ pidFile });
      expect(manager.cleanupOrphan()).toBe(false);

      fs.writeFileSync(pidFile, JSON.stringify({ pid: 999999999 })); // no such process
      expect(manager.cleanupOrphan()).toBe(false);
      expect(fs.existsSync(pidFile)).toBe(false);
    });

    test('does not kill a process that is not llama-server (reused pid)', async () => {
      const pidFile = path.join(fixture.root, 'llama-server.pid');
      const sleeper = startSleeper(process.execPath);

      try {
        fs.writeFileSync(pidFile, JSON.stringify({ pid: sleeper.pid, processGroup: false }));
        expect(makeManager({ pidFile, platform: process.platform }).cleanupOrphan()).toBe(false);
        expect(sleeper.exitCode).toBeNull();
        expect(fs.existsSync(pidFile)).toBe(false);
      } finally {
        sleeper.kill();
        await exitOf(sleeper);
      }
    });

    (process.platform === 'win32' ? test.skip : test)('kills a llama-server left behind by a crash', async () => {
      const pidFile = path.join(fixture.root, 'llama-server.pid');
      const fakeServer = path.join(fixture.root, 'bin', 'llama-server');
      fs.mkdirSync(path.dirname(fakeServer));
      fs.symlinkSync(process.execPath, fakeServer); // shows up as "llama-server" in the process list
      const orphan = startSleeper(fakeServer);
      const exited = exitOf(orphan);

      try {
        await new Promise(resolve => setTimeout(resolve, 200)); // let it start
        fs.writeFileSync(pidFile, JSON.stringify({ pid: orphan.pid, processGroup: false }));
        expect(makeManager({ pidFile, platform: process.platform }).cleanupOrphan()).toBe(true);
        await exited;
        expect(orphan.signalCode).toBe('SIGKILL');
        expect(fs.existsSync(pidFile)).toBe(false);
      } finally {
        orphan.kill();
      }
    });
  });
});

describe('LlamaServerManager.listGpus', () => {
  let fixture;

  /**
   * @param {object} behavior
   * @param {string} [behavior.output] - written to stderr before the process exits
   * @param {boolean} [behavior.hang] - never exit
   * @return {jest.Mock} spawn stand-in for `llama-server --list-devices`
   */
  const makeListSpawn = ({ output = '', hang = false }) => jest.fn(() => {
    const proc = new EventEmitter();
    proc.stdout = new EventEmitter();
    proc.stderr = new EventEmitter();
    proc.kill = jest.fn();

    if (!hang) {
      setImmediate(() => {
        proc.stderr.emit('data', output);
        proc.emit('close', 0);
      });
    }
    return proc;
  });

  beforeEach(() => {
    fixture = makeFixture(['win32-x64']);
  });

  afterEach(() => {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  });

  const makeManager = spawnFn => new LlamaServerManager({
    serverRoot: fixture.serverRoot, modelsDir: fixture.modelsDir, platform: 'win32', arch: 'x64', spawnFn,
  });

  test('lists the GPUs once and adds them to the hardware', async () => {
    const spawnFn = makeListSpawn({
      output: 'ggml_vulkan: 0 = Intel(R) HD Graphics 530 (Intel Corporation) | uma: 1 | fp16: 1\n' +
        'Available devices:\n  Vulkan0: Intel(R) HD Graphics 530 (10240 MiB, 10000 MiB free)\n',
    });
    const manager = makeManager(spawnFn);

    const hardware = await manager.getHardwareWithGpus();
    await manager.listGpus();

    expect(spawnFn).toHaveBeenCalledTimes(1);
    expect(spawnFn.mock.calls[0][1]).toEqual(['--list-devices']);
    expect(hardware.gpus).toEqual([{
      id: 'Vulkan0', name: 'Intel(R) HD Graphics 530', memoryMiB: 10240, integrated: true,
    }]);
    expect(hardware.cpuCount).toBeGreaterThan(0);
  });

  test('an empty list when it takes too long', async () => {
    const spawnFn = makeListSpawn({ hang: true });
    const manager = makeManager(spawnFn);

    await expect(manager.listGpus(50)).resolves.toEqual([]);
    expect(spawnFn.mock.results[0].value.kill).toHaveBeenCalled();
  });

  test('an empty list when llama-server is not bundled', async () => {
    const spawnFn = makeListSpawn({});
    const manager = new LlamaServerManager({
      serverRoot: fixture.serverRoot, modelsDir: fixture.modelsDir, platform: 'win32', arch: 'ia32', spawnFn,
    });

    await expect(manager.listGpus()).resolves.toEqual([]);
    expect(spawnFn).not.toHaveBeenCalled();
  });
});
