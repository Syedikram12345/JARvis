'use strict';

const { spawn: nodeSpawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const SPECS = {
  ollama: { url: 'http://127.0.0.1:11434/api/tags', valid: body => Array.isArray(body?.models), timeout: 30_000 },
  kokoro: { url: 'http://127.0.0.1:8880/v1/audio/voices', valid: body => Array.isArray(body?.voices) && body.voices.some(voice => typeof voice === 'string'), timeout: 90_000 },
};
const NAMES = { ollama: 'Ollama', kokoro: 'Kokoro' };

async function readJson(response) {
  const reader = response.body?.getReader?.();
  if (!reader) return response.json();
  const parts = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 262_144) { await reader.cancel(); throw new Error('Response too large'); }
      parts.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(parts, length).toString('utf8'));
  } finally { reader.releaseLock(); }
}

function createLocalRuntime({
  spawn = nodeSpawn, fetch = globalThis.fetch, exists = fs.existsSync, env = process.env,
  now = Date.now, wait = delay => new Promise(resolve => setTimeout(resolve, delay)), pathImpl = path,
} = {}) {
  const children = new Map();
  const tasks = new Map();
  let closed = false;

  async function probe(service) {
    const spec = SPECS[service];
    if (!spec) throw new Error('Unknown local service.');
    let response;
    try {
      response = await fetch(spec.url, { redirect: 'manual', signal: AbortSignal.timeout(1_400) });
    } catch (error) {
      return { state: 'unavailable', error };
    }
    try {
      if (!response.ok || !String(response.headers?.get('content-type') || '').toLowerCase().startsWith('application/json')) {
        await response.body?.cancel?.().catch(() => {});
        return { state: 'unexpected' };
      }
      const body = await readJson(response);
      return spec.valid(body) ? { state: 'ready', body } : { state: 'unexpected' };
    } catch { return { state: 'unexpected' }; }
  }

  function start(service, config, { signal } = {}) {
    if (tasks.has(service)) return tasks.get(service);
    const task = (async () => {
      signal?.throwIfAborted();
      if (closed) throw new Error('JARVIS is closing.');
      const existing = await probe(service);
      if (existing.state === 'ready') return { reused: !children.has(service), body: existing.body };
      if (existing.state === 'unexpected') throw new Error(NAMES[service] + ' port is occupied by another service. Close the conflicting service and retry.');
      if (closed) throw new Error('JARVIS is closing.');
      const spec = SPECS[service];
      let worker = children.get(service);
      if (!worker) {
        const executable = service === 'ollama' ? config : config?.python;
        if (typeof executable !== 'string' || !pathImpl.isAbsolute(executable) || !exists(executable)) {
          throw new Error(NAMES[service] + ' is not available. Open JARVIS Settings and run local setup.');
        }
        let args;
        let options = { windowsHide: true, stdio: 'ignore', shell: false, env: { ...env } };
        if (service === 'ollama') {
          args = ['serve'];
          options.env.OLLAMA_HOST = '127.0.0.1:11434';
          options.env.OLLAMA_NO_CLOUD = '1';
        } else {
          if (typeof config.cwd !== 'string' || !pathImpl.isAbsolute(config.cwd)) throw new Error('Invalid Kokoro directory.');
          options = { ...options, cwd: config.cwd, env: { ...options.env, ...config.env } };
          delete options.env.PYTHONHOME;
          args = ['-m', 'uvicorn', 'api.src.main:app', '--host', '127.0.0.1', '--port', '8880'];
        }
        worker = spawn(executable, args, options);
        children.set(service, worker);
        const ended = () => { if (children.get(service) === worker) children.delete(service); };
        worker.once('error', ended);
        worker.once('exit', ended);
      }
      const deadline = now() + spec.timeout;
      do {
        if (signal?.aborted) {
          if (children.get(service) === worker) { children.delete(service); worker.kill(); }
          signal.throwIfAborted();
        }
        if (closed) throw new Error('JARVIS is closing.');
        const health = await probe(service);
        if (health.state === 'ready') return { reused: false, body: health.body };
        if (!children.has(service) && health.state !== 'ready') throw new Error(NAMES[service] + ' stopped before it was ready. Try local setup again in Settings.');
        await wait(900);
      } while (now() < deadline);
      if (children.get(service) === worker) { children.delete(service); worker.kill(); }
      throw new Error(NAMES[service] + ' took too long to start. Try again with other heavy apps closed.');
    })();
    tasks.set(service, task);
    const clear = () => { if (tasks.get(service) === task) tasks.delete(service); };
    task.then(clear, clear);
    return task;
  }

  function dispose() {
    closed = true;
    for (const child of children.values()) child.kill();
    children.clear();
  }

  return { probe, start, dispose };
}

module.exports = { createLocalRuntime };
