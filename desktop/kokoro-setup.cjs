'use strict';

const fsp = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const { createHash } = require('node:crypto');
const { win32: path } = require('node:path');
const { spawn } = require('node:child_process');

const SOURCE = 'https://github.com/remsky/Kokoro-FastAPI.git';
const REVISION = 'b59f648ba180460f7768c523d277d3c3c9c5a3a9';
const WEIGHTS = 'kokoro-v1_0.pth';
const CONFIG = 'config.json';
const DIGESTS = {
  [WEIGHTS]: '496dba118d1a58f5f3db2efc88dbdc216e0483fc89fe6e47ee1f2c53f18ad1e4',
  [CONFIG]: '5abb01e2403b072bf03d04fde160443e209d7a0dad49a423be15196b9b43c17f',
};
const MINUTE = 60_000;
const MAX_OUTPUT = 192 * 1024;
// Call the pinned script's checked base-model downloader only, not its optional clone tuner.
const DOWNLOAD_BASE_MODEL = 'import runpy, socket, sys; socket.setdefaulttimeout(30); runpy.run_path(sys.argv[1])["download_model"](sys.argv[2])';

function abortIfNeeded(signal) {
  if (signal?.aborted) {
    const error = new Error('Kokoro setup was canceled.');
    error.name = 'AbortError';
    throw error;
  }
}

function runCommand(file, args, { cwd, env, signal, timeout = MINUTE, label }) {
  abortIfNeeded(signal);
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(file, args, { cwd, env, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      reject(new Error(label + ' could not start: ' + err.message));
      return;
    }
    let stdout = '';
    let stderr = '';
    let exceeded = false;
    let settled = false;
    let timer;
    function end(err, value) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      err ? reject(err) : resolve(value);
    }
    function cancel() {
      child.kill();
      const err = new Error('Kokoro setup was canceled.');
      err.name = 'AbortError';
      end(err);
    }
    function collect(isOut, data) {
      if (isOut) {
        if (stdout.length + data.length > MAX_OUTPUT) exceeded = true;
        stdout = (stdout + data).slice(-MAX_OUTPUT);
      } else {
        stderr = (stderr + data).slice(-MAX_OUTPUT);
      }
    }
    timer = setTimeout(() => {
      child.kill();
      end(new Error(label + ' timed out. Try again on a stable connection.'));
    }, timeout);
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();
    child.stdout.setEncoding('utf8').on('data', data => collect(true, data));
    child.stderr.setEncoding('utf8').on('data', data => collect(false, data));
    child.once('error', e => end(new Error(label + ' could not start: ' + e.message)));
    child.once('close', code => {
      if (code !== 0) return end(new Error(label + ' failed (exit ' + code + '). ' + stderr.trim().slice(-700)));
      if (exceeded && timeout === MINUTE) return end(new Error(label + ' returned too much output.'));
      end(null, stdout.trim());
    });
  });
}

async function sha256(file, signal) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(file, { signal })) hash.update(bytes);
  return hash.digest('hex');
}

function createKokoroSetup({ io = fsp, run = runCommand, digest = sha256, env = process.env, platform = process.platform } = {}) {
  const normal = p => path.normalize(p).replace(/[\\/]+$/, '').toLowerCase();
  const at = (root, ...parts) => root && path.isAbsolute(root) ? path.join(root, ...parts) : '';
  const prog = env.ProgramFiles || env.PROGRAMFILES;
  const prog86 = env['ProgramFiles(x86)'];
  const local = env.LOCALAPPDATA;
  const user = env.USERPROFILE;
  const windows = env.SystemRoot || env.WINDIR;
  const gitDirs = [at(prog, 'Git', 'cmd', 'git.exe'), at(prog86, 'Git', 'cmd', 'git.exe'), at(local, 'Programs', 'Git', 'cmd', 'git.exe')];
  const uvDirs = [
    at(user, '.local', 'bin', 'uv.exe'), at(user, '.cargo', 'bin', 'uv.exe'), at(prog, 'uv', 'uv.exe'),
    at(local, 'Microsoft', 'WinGet', 'Links', 'uv.exe'),
    at(local, 'Microsoft', 'WinGet', 'Packages', 'astral-sh.uv_Microsoft.Winget.Source_8wekyb3d8bbwe', 'uv.exe'),
  ];
  const wingetDirs = [at(local, 'Microsoft', 'WindowsApps', 'winget.exe'), at(windows, 'System32', 'winget.exe')];
  // Strip configuration overrides that can redirect the fixed Git, uv and Python recipes.
  const setupEnv = Object.fromEntries(Object.entries(env).filter(([k]) => !/^(?:GIT|UV|PYTHON|PIP)_/i.test(k)));
  Object.assign(setupEnv, { GIT_CONFIG_GLOBAL: 'NUL', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
    UV_NO_PROGRESS: '1', PYTHONNOUSERSITE: '1', PYTHONUTF8: '1', HF_HUB_DISABLE_TELEMETRY: '1' });

  async function statusOf(candidate, directory = false, allowLink = false) {
    if (!candidate) return null;
    try {
      const s = await io.lstat(candidate);
      if (allowLink && s.isSymbolicLink()) return await io.stat(candidate);
      if (s.isSymbolicLink()) return null;
      if (directory ? !s.isDirectory() : !s.isFile()) return null;
      const absolute = await io.realpath(candidate);
      if (normal(absolute) !== normal(candidate) && !allowLink) return null;
      return s;
    } catch (e) {
      if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null;
      throw e;
    }
  }
  async function exists(candidate) {
    try { await io.lstat(candidate); return true; }
    catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return false; throw e; }
  }
  async function first(candidates, allowLink = false) {
    for (const candidate of candidates) if (await statusOf(candidate, false, allowLink)) return candidate;
    return '';
  }

  function invoke(file, args, label, ctx, cwd, timeout) {
    abortIfNeeded(ctx.signal);
    return run(file, args, { cwd, timeout, label, env: setupEnv, signal: ctx.signal });
  }
  function git(gitExe, args, ctx, cwd, timeout) {
    return invoke(gitExe, ['-c', 'core.hooksPath=NUL', '-c', 'core.fsmonitor=false', '-c', 'core.sshCommand=false', '-c', 'protocol.file.allow=never', '-c', 'core.untrackedCache=false', ...args],
      'Verifying Kokoro source files', ctx, cwd, timeout);
  }
  async function prerequisites(current, packageId, label, dirs, ctx) {
    if (current) return current;
    const winget = await first(wingetDirs, true);
    if (!winget) throw new Error('Windows Package Manager (winget) is unavailable. Install ' + label + ', then try again.');
    ctx.report('Installing ' + label + ' with Windows Package Manager.');
    await invoke(winget, ['install', '--id', packageId, '--exact', '--source', 'winget',
      '--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity'],
      'Installing ' + label, ctx, undefined, 15 * MINUTE);
    const found = await first(dirs, label === 'uv');
    if (!found) throw new Error(label + ' installed but was not found at a standard location. Restart JARVIS and try again.');
    return found;
  }
  function paths(cwd) {
    const packageDir = path.join(cwd, '.venv', 'Lib', 'site-packages');
    const modeled = path.join(cwd, 'api', 'src', 'models', 'v1_0');
    const espeakDir = path.join(packageDir, 'espeakng_loader');
    return {
      python: path.join(cwd, '.venv', 'Scripts', 'python.exe'),
      uvicorn: path.join(packageDir, 'uvicorn', '__main__.py'),
      kokoro: path.join(packageDir, 'kokoro', '__init__.py'),
      modelDir: modeled, model: path.join(modeled, WEIGHTS), config: path.join(modeled, CONFIG),
      modelScript: path.join(cwd, 'docker', 'scripts', 'download_model.py'),
      espeakDir,
      espeakDll: path.join(espeakDir, 'espeak-ng.dll'),
      espeakData: path.join(espeakDir, 'espeak-ng-data'),
    };
  }
  async function compatible(cwd, exe, ctx) {
    if (!cwd || !exe || !(await statusOf(cwd, true)) || !(await statusOf(path.join(cwd, '.git'), true))) return false;
    if (await exists(path.join(cwd, '.env'))) return false;
    try {
      const [remote, head, changed, indexed] = await Promise.all([
        git(exe, ['remote', 'get-url', 'origin'], ctx, cwd),
        git(exe, ['rev-parse', 'HEAD'], ctx, cwd),
        git(exe, ['status', '--porcelain', '--untracked-files=normal'], ctx, cwd),
        git(exe, ['ls-files', '-v'], ctx, cwd),
      ]);
      // Only execute the reviewed source at its pinned identity. Do not accept index flags that hide modifications.
      return remote.replace(/\.git$/i, '').replace(/\/$/, '').toLowerCase() === SOURCE.slice(0, -4).toLowerCase()
        && head === REVISION && changed === '' && indexed !== ''
        && indexed.split(/\r?\n/).every(line => line.startsWith('H '));
    } catch (err) { abortIfNeeded(ctx.signal); return false; }
  }
  async function matches(file, sha, signal) {
    const stat = await statusOf(file);
    if (!stat || stat.size <= 0 || stat.size > 600 * 1024 * 1024) return false;
    return await digest(file, signal) === sha;
  }
  async function modelReady(p, signal) {
    return await matches(p.config, DIGESTS[CONFIG], signal) && await matches(p.model, DIGESTS[WEIGHTS], signal);
  }
  async function runtimeReady(p) {
    return Boolean(await statusOf(p.python) && await statusOf(p.uvicorn) && await statusOf(p.kokoro));
  }
  async function callInfo(cwd, p) {
    const espeakCandidates = [
      [p.espeakDll, p.espeakData],
      [at(prog, 'eSpeak NG', 'libespeak-ng.dll'), at(prog, 'eSpeak NG', 'espeak-ng-data')],
      [at(prog86, 'eSpeak NG', 'libespeak-ng.dll'), at(prog86, 'eSpeak NG', 'espeak-ng-data')],
    ];
    const voiceEnv = {
      USE_GPU: 'false', DEVICE_TYPE: 'cpu', PYTHONUTF8: '1', PYTHONNOUSERSITE: '1',
      PYTHONPATH: [cwd, path.join(cwd, 'api')].join(';'), PROJECT_ROOT: cwd,
      MODEL_DIR: path.dirname(p.modelDir), VOICES_DIR: path.join(cwd, 'api', 'src', 'voices', 'v1_0'),
      WEB_PLAYER_PATH: path.join(cwd, 'web'), ENABLE_WEB_PLAYER: 'false',
      CORS_ENABLED: 'false', ENABLE_WEBSOCKET_TTS: 'false',
      ENABLE_DEBUG_ENDPOINTS: 'false', ALLOW_LOCAL_VOICE_SAVING: 'false', HF_HUB_OFFLINE: '1', HF_HUB_DISABLE_TELEMETRY: '1',
    };
    for (const [dll, data] of espeakCandidates) {
      if (!dll || !data) continue;
      if (await statusOf(dll) && await statusOf(data, true)) {
        voiceEnv.PHONEMIZER_ESPEAK_LIBRARY = dll;
        voiceEnv.ESPEAK_DATA_PATH = data;
        break;
      }
    }
    return { cwd, python: p.python, env: voiceEnv };
  }
  function context({ dataDir, signal, report = () => {} }) {
    if (platform !== 'win32') throw new Error('Automatic Kokoro setup is available on Windows only.');
    if (typeof dataDir !== 'string' || !/^[A-Za-z]:[\\/]/.test(dataDir)) throw new Error('A local JARVIS data directory is required.');
    abortIfNeeded(signal);
    return { dataDir, signal, report, managed: path.join(dataDir, 'Kokoro-FastAPI-' + REVISION.slice(0, 12)), userClone: at(user, 'Kokoro-FastAPI') };
  }
  async function findKokoro(options) {
    if (platform !== 'win32') return null;
    const ctx = context(options);
    const exe = await first(gitDirs);
    if (!exe) return null;
    for (const cwd of [...new Set([ctx.userClone, ctx.managed])]) {
      if (!await compatible(cwd, exe, ctx)) continue;
      const p = paths(cwd);
      if (await runtimeReady(p) && await modelReady(p, ctx.signal)) return callInfo(cwd, p);
    }
    return null;
  }
  async function cloneManaged(exe, ctx) {
    await io.mkdir(ctx.dataDir, { recursive: true });
    if (!(await statusOf(ctx.dataDir, true))) throw new Error('JARVIS’s data directory is not a normal local folder.');
    const staged = await io.mkdtemp(path.join(ctx.dataDir, 'kokoro-setup-'));
    try {
      await git(exe, ['init'], ctx, staged);
      await git(exe, ['remote', 'add', 'origin', SOURCE], ctx, staged);
      await git(exe, ['fetch', '--no-tags', '--depth=1', 'origin', REVISION], ctx, staged, 10 * MINUTE);
      await git(exe, ['checkout', '--detach', REVISION], ctx, staged, 5 * MINUTE);
      if (!await compatible(staged, exe, ctx)) throw new Error('The Kokoro source did not match the pinned version.');
      await io.rename(staged, ctx.managed);
    } finally {
      await io.rm(staged, { force: true, recursive: true }).catch(() => {});
    }
  }
  async function prepareKokoro(options) {
    const ctx = context(options);
    ctx.report('Checking for an existing local Kokoro installation.');
    const exe = await prerequisites(await first(gitDirs), 'Git.Git', 'Git', gitDirs, ctx);
    let cwd;
    for (const candidate of [...new Set([ctx.userClone, ctx.managed])]) {
      if (await compatible(candidate, exe, ctx)) { cwd = candidate; break; }
      if (candidate && candidate === ctx.userClone && await exists(candidate)) ctx.report('The existing Kokoro folder is not the pinned clean version. It will not be changed or run.');
    }
    if (!cwd) {
      if (await exists(ctx.managed)) throw new Error('The managed Kokoro source folder did not pass verification. Move that folder aside and try again.');
      ctx.report('Downloading the pinned Kokoro source from its official repository.');
      await cloneManaged(exe, ctx);
      cwd = ctx.managed;
    } else {
      ctx.report('Reusing the verified Kokoro source already on this computer.');
    }
    const p = paths(cwd);
    if (!(await runtimeReady(p))) {
      if (await exists(path.join(cwd, '.venv')) && !(await statusOf(path.join(cwd, '.venv'), true))) throw new Error('Kokoro’s existing Python environment is not a normal local folder.');
      const uv = await prerequisites(await first(uvDirs, true), 'astral-sh.uv', 'uv', uvDirs, ctx);
      ctx.report('Installing missing Kokoro CPU / Python 3.12 dependencies. This can take several minutes.');
      await invoke(uv, ['--no-config', 'sync', '--locked', '--extra', 'cpu', '--python', '3.12', '--no-dev'],
        'Installing Kokoro CPU dependencies', ctx, cwd, 30 * MINUTE);
      if (!(await runtimeReady(p))) throw new Error('Kokoro’s Python environment is incomplete.');
    }
    if (!await modelReady(p, ctx.signal)) {
      // The pinned upstream downloader front-loads a loose existence check; never run unknown weights.
      if (await exists(p.model) || !await matches(p.config, DIGESTS[CONFIG], ctx.signal)) {
        throw new Error('Existing Kokoro model files did not pass checksum verification. Move the invalid model files aside before trying again.');
      }
      if (!await statusOf(p.modelScript) || !await statusOf(p.modelDir, true)) throw new Error('The verified Kokoro model downloader is unavailable.');
      if (await exists(p.model + '.download') || await exists(p.config + '.download')) {
        throw new Error('Kokoro has unfinished model downloads. Close another setup if it is still running, or move aside those partial files and try again.');
      }
      ctx.report('Downloading and verifying the Kokoro voice model.');
      await invoke(p.python, ['-I', '-c', DOWNLOAD_BASE_MODEL, p.modelScript, p.modelDir], 'Downloading the Kokoro voice model', ctx, cwd, 15 * MINUTE);
      if (!await modelReady(p, ctx.signal)) throw new Error('The downloaded Kokoro model failed verification.');
    }
    ctx.report('The local Kokoro voice engine is ready.');
    return callInfo(cwd, p);
  }
  return { prepareKokoro, findKokoro };
}

module.exports = { ...createKokoroSetup(), createKokoroSetup };
