'use strict';

const path = require('node:path');
const fs = require('node:fs/promises');
const { spawn } = require('node:child_process');

const DEFAULT_MODEL = 'qwen2.5:1.5b';
const API = 'http://127.0.0.1:11434';
const WINGET_ARGS = Object.freeze([
  'install', '--id', 'Ollama.Ollama', '--exact', '--source', 'winget', '--scope', 'user',
  '--silent', '--disable-interactivity',
]);
const LIMIT = 256 * 1024;

function cancellation() {
  const error = new Error('Ollama setup was canceled.');
  error.name = 'AbortError';
  return error;
}

function checkAbort(signal) {
  if (signal?.aborted) throw cancellation();
}

function bounded(run, signal, milliseconds, timeoutMessage) {
  checkAbort(signal);
  const controller = new AbortController();
  let expired = false;
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(() => { expired = true; controller.abort(); }, milliseconds);
  let interrupted;
  const aborted = new Promise((_, reject) => {
    interrupted = () => reject(expired ? new Error(timeoutMessage) : cancellation());
    controller.signal.addEventListener('abort', interrupted, { once: true });
  });
  return Promise.race([Promise.resolve().then(() => run(controller.signal)), aborted]).finally(() => {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
    controller.signal.removeEventListener('abort', interrupted);
  });
}

async function jsonBody(response) {
  if (Number(response.headers?.get('content-length')) > LIMIT) throw new Error('Ollama returned an unexpectedly large response.');
  if (!response.body?.getReader) throw new Error('Ollama returned no readable response.');
  const reader = response.body.getReader();
  const parts = [];
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > LIMIT) {
        void reader.cancel().catch(() => {});
        throw new Error('Ollama returned an unexpectedly large response.');
      }
      parts.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  try { return JSON.parse(Buffer.concat(parts, length).toString('utf8')); }
  catch { throw new Error('The service on port 11434 did not return Ollama JSON. Close the conflicting service and try again.'); }
}

function createOllamaSetup({
  platform = process.platform,
  env = process.env,
  stat = fs.lstat,
  launch = spawn,
  fetchImpl = globalThis.fetch,
  startupAttempts = 50,
  retryDelayMs = 350,
  probeTimeoutMs = 3_000,
  installTimeoutMs = 15 * 60_000,
  pullTimeoutMs = 45 * 60_000,
} = {}) {
  function localAppPath(...parts) {
    const base = env.LOCALAPPDATA;
    if (platform !== 'win32' || typeof base !== 'string' || !/^[a-z]:\\/i.test(base)
        || /[\x00-\x1f]/.test(base)) return null;
    return path.win32.join(base, ...parts);
  }
  async function findOllamaExecutable() {
    const file = localAppPath('Programs', 'Ollama', 'ollama.exe');
    if (!file) return null;
    try {
      const entry = await stat(file);
      return entry.isFile() && !entry.isSymbolicLink() ? file : null;
    } catch (error) {
      if (['ENOENT', 'ENOTDIR'].includes(error?.code)) return null;
      throw error;
    }
  }
  async function installedModels(signal) {
    return bounded(async internal => {
      let response;
      try {
        response = await fetchImpl(API + '/api/tags', { method: 'GET', signal: internal, redirect: 'manual' });
      } catch {
        if (internal.aborted) throw cancellation();
        return null;
      }
      if (!response.ok) throw new Error('The service on port 11434 did not identify as Ollama. Close the conflicting service and try again.');
      const data = await jsonBody(response);
      if (!Array.isArray(data?.models)) throw new Error('The service on port 11434 is not responding like Ollama. Restart Ollama and try again.');
      return data.models.filter(entry => entry && typeof entry.name === 'string').map(entry => entry.name);
    }, signal, probeTimeoutMs, 'Local Ollama did not answer. Restart it and try again.');
  }
  function install(signal) {
    const winget = localAppPath('Microsoft', 'WindowsApps', 'winget.exe');
    if (!winget) throw new Error('Automatic Ollama installation requires Windows App Installer. Install Ollama for Windows manually, then try again.');
    return bounded(internal => new Promise((resolve, reject) => {
      let child;
      try {
        child = launch(winget, [...WINGET_ARGS], { shell: false, windowsHide: true, stdio: 'ignore', signal: internal });
      } catch {
        reject(new Error('Windows Package Manager was unavailable. Install or update App Installer, or install Ollama manually and retry.'));
        return;
      }
      child.once('error', () => reject(new Error('Windows Package Manager was unavailable. Install or update App Installer, or install Ollama manually and retry.')));
      child.once('close', code => {
        if (code === 0) resolve();
        else reject(new Error('Windows Package Manager could not install Ollama. If Windows asks for permission, complete that prompt, or install Ollama for Windows manually and retry.'));
      });
    }), signal, installTimeoutMs, 'Ollama installation took too long. Check Windows Package Manager or install Ollama manually and retry.');
  }
  function pull(signal) {
    return bounded(async internal => {
      let response;
      try {
        response = await fetchImpl(API + '/api/pull', {
          method: 'POST', signal: internal, redirect: 'manual',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model: DEFAULT_MODEL, stream: false }),
        });
      } catch {
        throw new Error('The model download was interrupted. Check your internet connection and retry.');
      }
      if (!response.ok) throw new Error('Ollama could not download the model. Check your internet connection and free disk space, then retry.');
      const result = await jsonBody(response);
      if (result?.status !== 'success') throw new Error('Ollama did not finish downloading the model. Check your internet connection and free disk space, then retry.');
    }, signal, pullTimeoutMs, 'The model download timed out. Check your internet connection and retry.');
  }
  function pause(signal) {
    checkAbort(signal);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(done, retryDelayMs);
      function done() {
        signal?.removeEventListener('abort', stop);
        resolve();
      }
      function stop() {
        clearTimeout(timer);
        signal?.removeEventListener('abort', stop);
        reject(cancellation());
      }
      signal?.addEventListener('abort', stop, { once: true });
    });
  }
  async function prepareOllama({ report = () => {}, ensureRunning, signal } = {}) {
    checkAbort(signal);
    const progress = (stage, message) => {
      try { void Promise.resolve(report({ stage, message })).catch(() => {}); }
      catch {}
    };
    progress('checking', 'Checking for an existing Ollama installation and model.');
    let models = await installedModels(signal);
    if (models === null) {
      let exe = await findOllamaExecutable();
      if (!exe) {
        progress('installing', 'Installing Ollama for this Windows user.');
        await install(signal);
        exe = await findOllamaExecutable();
        if (!exe) throw new Error('Windows finished installation, but Ollama was not found in its usual folder. Open Ollama from Start and retry.');
      }
      checkAbort(signal);
      if (typeof ensureRunning !== 'function') throw new Error('Open Ollama from the Windows Start menu, then retry.');
      progress('starting', 'Starting the local Ollama service.');
      await bounded(internal => ensureRunning(exe, { signal: internal }), signal, 15_000, 'Ollama took too long to start. Open Ollama from Start, then retry.');
      for (let index = 0; index < startupAttempts; index++) {
        models = await installedModels(signal);
        if (models !== null) break;
        if (index + 1 < startupAttempts) await pause(signal);
      }
      if (models === null) throw new Error('Ollama did not start on 127.0.0.1:11434. Open Ollama from Start and retry.');
    }
    checkAbort(signal);
    if (!models.includes(DEFAULT_MODEL)) {
      progress('downloading', 'Downloading the local Qwen model. The first download is about 1 GB.');
      await pull(signal);
      const updated = await installedModels(signal);
      if (!updated?.includes(DEFAULT_MODEL)) throw new Error('Ollama finished downloading, but the model is not listed yet. Restart Ollama and retry.');
    }
    progress('ready', 'The local Qwen model is ready.');
    return { model: DEFAULT_MODEL };
  }
  return { findOllamaExecutable, prepareOllama };
}

module.exports = { DEFAULT_MODEL, createOllamaSetup, ...createOllamaSetup() };
