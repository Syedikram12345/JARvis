'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { createLocalRuntime } = require('../desktop/local-runtime.cjs');
const json = value => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });

test('a running local Ollama instance is reused and never killed on quit', async () => {
  const manager = createLocalRuntime({
    fetch: async (url, opts) => {
      assert.equal(url, 'http://127.0.0.1:11434/api/tags');
      assert.equal(opts.redirect, 'manual');
      return json({ models: [] });
    },
    spawn: () => assert.fail('spawned a duplicate Ollama process'),
  });
  assert.equal((await manager.start('ollama', null)).reused, true);
  manager.dispose();
});

test('starts one managed Kokoro process on loopback, deduplicates callers, and only stops its own process', async () => {
  let spawned;
  let kills = 0;
  let fetches = 0;
  const manager = createLocalRuntime({
    pathImpl: path.win32,
    fetch: async () => {
      if (++fetches === 1) throw new TypeError('connection refused');
      return json({ voices: ['am_michael'] });
    },
    exists: () => true,
    env: { PYTHONHOME: 'external-home' },
    spawn: (file, args, options) => {
      assert.equal(spawned, undefined);
      spawned = { file, args, options };
      const child = new EventEmitter();
      child.kill = () => { kills++; };
      return child;
    },
  });
  const config = { python: 'C:\\Jarvis\\Kokoro\\.venv\\Scripts\\python.exe', cwd: 'C:\\Jarvis\\Kokoro', env: { USE_GPU: 'false' } };
  const first = manager.start('kokoro', config);
  assert.equal(first, manager.start('kokoro', config));
  assert.equal((await first).reused, false);
  assert.deepEqual(spawned.args, ['-m', 'uvicorn', 'api.src.main:app', '--host', '127.0.0.1', '--port', '8880']);
  assert.equal(spawned.options.env.PYTHONHOME, undefined);
  assert.equal(spawned.options.shell, false);
  manager.dispose();
  assert.equal(kills, 1);
});

test('does not replace an unrelated local service or run an unrecognized program', async () => {
  const occupied = createLocalRuntime({ fetch: async () => json({ data: [] }), spawn: () => assert.fail() });
  await assert.rejects(occupied.start('kokoro', {}), /port is occupied/);
  const missing = createLocalRuntime({ fetch: async () => { throw new TypeError('refused'); }, spawn: () => assert.fail() });
  await assert.rejects(missing.start('ollama', 'ollama.exe'), /not available/);
});

test('launches managed Ollama with cloud disabled and a loopback listener', async () => {
  let count = 0;
  const runtime = createLocalRuntime({
    fetch: async () => { if (++count === 1) throw new TypeError('refused'); return json({ models: [] }); },
    exists: () => true, pathImpl: path.win32,
    env: { OLLAMA_HOST: '0.0.0.0:1234', OLLAMA_NO_CLOUD: '0' },
    spawn: (file, argv, opts) => {
      assert.deepEqual(argv, ['serve']);
      assert.equal(opts.env.OLLAMA_HOST, '127.0.0.1:11434');
      assert.equal(opts.env.OLLAMA_NO_CLOUD, '1');
      const child = new EventEmitter(); child.kill = () => {}; return child;
    },
  });
  await runtime.start('ollama', 'C:\\Ollama\\ollama.exe');
  runtime.dispose();
});
