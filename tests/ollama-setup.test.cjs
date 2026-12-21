'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { EventEmitter } = require('node:events');
const { createOllamaSetup, DEFAULT_MODEL } = require('../desktop/ollama-setup.cjs');
const exe = 'C:\\Users\\Test\\AppData\\Local\\Programs\\Ollama\\ollama.exe';
const missing = () => Object.assign(new Error('not found'), { code: 'ENOENT' });
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
const models = (...names) => json({ models: names.map(name => ({ name })) });
const windows = { platform: 'win32', env: { LOCALAPPDATA: 'C:\\Users\\Test\\AppData\\Local' }, retryDelayMs: 0 };
const file = () => ({ isFile: () => true, isSymbolicLink: () => false });

test('reuses a running local service and an already-installed model without installing or pulling', async () => {
  const updates = [];
  const setup = createOllamaSetup({
    ...windows,
    fetchImpl: async (url, options) => {
      assert.equal(url, 'http://127.0.0.1:11434/api/tags');
      assert.equal(options.redirect, 'manual');
      return models(DEFAULT_MODEL);
    },
    stat: () => assert.fail('service already running'),
    launch: () => assert.fail('must reuse local service'),
  });
  assert.deepEqual(await setup.prepareOllama({ report: update => updates.push(update) }), { model: DEFAULT_MODEL });
  assert.deepEqual(updates.map(({ stage }) => stage), ['checking', 'ready']);
});

test('starts an existing known Ollama path, pulls the fixed model, and checks that it is installed', async () => {
  let started = false;
  let pulled = false;
  const setup = createOllamaSetup({
    ...windows,
    stat: async filename => { assert.equal(filename, exe); return file(); },
    launch: () => assert.fail('Ollama already installed'),
    fetchImpl: async (url, options) => {
      if (!started) throw Error('connection refused');
      assert.equal(options.redirect, 'manual');
      if (url.endsWith('/api/pull')) {
        assert.equal(options.method, 'POST');
        assert.deepEqual(JSON.parse(options.body), { model: DEFAULT_MODEL, stream: false });
        pulled = true;
        return json({ status: 'success' });
      }
      return pulled ? models(DEFAULT_MODEL) : models('other');
    },
  });
  assert.deepEqual(await setup.prepareOllama({ ensureRunning: async filename => {
    assert.equal(filename, exe); started = true;
  } }), { model: DEFAULT_MODEL });
  assert.ok(pulled);
});

test('installs the exact user-scope winget package without shell or unverified source', async () => {
  let installed = false;
  let started = false;
  const setup = createOllamaSetup({
    ...windows,
    stat: async filename => { assert.equal(filename, exe); if (!installed) throw missing(); return file(); },
    launch: (filename, args, options) => {
      assert.equal(filename, 'C:\\Users\\Test\\AppData\\Local\\Microsoft\\WindowsApps\\winget.exe');
      assert.deepEqual(args, [
        'install', '--id', 'Ollama.Ollama', '--exact', '--source', 'winget', '--scope', 'user',
        '--silent', '--disable-interactivity',
      ]);
      assert.equal(options.shell, false);
      assert.ok(options.signal instanceof AbortSignal);
      const child = new EventEmitter();
      queueMicrotask(() => { installed = true; child.emit('close', 0); });
      return child;
    },
    fetchImpl: async () => {
      if (!started) throw Error('connection refused');
      return models(DEFAULT_MODEL);
    },
  });
  await setup.prepareOllama({ ensureRunning: async filename => { assert.equal(filename, exe); started = true; } });
  assert.ok(installed);
  assert.ok(started);
});

test('does not follow redirects or install over an unrelated loopback service', async () => {
  const setup = createOllamaSetup({
    ...windows,
    fetchImpl: async () => new Response('', { status: 302, headers: { Location: 'https://example.com/' } }),
    stat: () => assert.fail('do not install over a conflict'),
  });
  await assert.rejects(setup.prepareOllama(), /did not identify as Ollama/);
});

test('rejects linked executables and cancels a stalled model download', async () => {
  let requestedPull = false;
  const controller = new AbortController();
  const setup = createOllamaSetup({
    ...windows,
    stat: async () => ({ isFile: () => true, isSymbolicLink: () => true }),
    fetchImpl: async url => {
      if (!url.endsWith('/api/pull')) return models();
      requestedPull = true;
      queueMicrotask(() => controller.abort());
      return new Promise(() => {});
    },
  });
  assert.equal(await setup.findOllamaExecutable(), null);
  await assert.rejects(setup.prepareOllama({ signal: controller.signal }), { name: 'AbortError' });
  assert.ok(requestedPull);
});

test('bounded model response and failed verification are reported', async () => {
  const oversized = createOllamaSetup({
    ...windows,
    fetchImpl: async () => new Response('a'.repeat(256 * 1024 + 1)),
  });
  await assert.rejects(oversized.prepareOllama(), /unexpectedly large/);
  const missingAfterPull = createOllamaSetup({
    ...windows,
    fetchImpl: async url => url.endsWith('/api/pull') ? json({ status: 'success' }) : models(),
  });
  await assert.rejects(missingAfterPull.prepareOllama(), /model is not listed/);
});
