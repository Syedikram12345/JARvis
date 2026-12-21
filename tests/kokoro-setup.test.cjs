'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { win32: path } = require('node:path');
const { createKokoroSetup } = require('../desktop/kokoro-setup.cjs');

const revision = 'b59f648ba180460f7768c523d277d3c3c9c5a3a9';
const source = 'https://github.com/remsky/Kokoro-FastAPI.git';
const configDigest = '5abb01e2403b072bf03d04fde160443e209d7a0dad49a423be15196b9b43c17f';
const weightsDigest = '496dba118d1a58f5f3db2efc88dbdc216e0483fc89fe6e47ee1f2c53f18ad1e4';

function fixture({ weights = true, modified = false, wrongRevision = false, runtime = true, symlink = false } = {}) {
  const USERPROFILE = 'C:\\Users\\Boss';
  const ProgramFiles = 'C:\\Program Files';
  const dataDir = path.join(USERPROFILE, 'AppData', 'Roaming', 'JARVIS');
  const cwd = path.join(USERPROFILE, 'Kokoro-FastAPI');
  const python = path.join(cwd, '.venv', 'Scripts', 'python.exe');
  const packageDir = path.join(cwd, '.venv', 'Lib', 'site-packages');
  const output = path.join(cwd, 'api', 'src', 'models', 'v1_0');
  const script = path.join(cwd, 'docker', 'scripts', 'download_model.py');
  const files = new Map();
  const key = s => path.normalize(s).toLowerCase();
  const file = (name, value = null) => files.set(key(name), { value, dir: false });
  const dir = (name, link = false) => files.set(key(name), { link, dir: true });
  function stat(name) {
    const entry = files.get(key(name));
    if (!entry) throw Object.assign(new Error('not found'), { code: 'ENOENT' });
    return { size: 64, isSymbolicLink: () => Boolean(entry.link), isDirectory: () => entry.dir, isFile: () => !entry.dir };
  }
  dir(cwd, symlink); dir(path.join(cwd, '.git')); dir(output);
  file(path.join(ProgramFiles, 'Git', 'cmd', 'git.exe'));
  file(path.join(USERPROFILE, '.local', 'bin', 'uv.exe'));
  const populateRuntime = () => {
    dir(path.join(cwd, '.venv'));
    file(python);
    file(path.join(packageDir, 'uvicorn', '__main__.py'));
    file(path.join(packageDir, 'kokoro', '__init__.py'));
    file(path.join(packageDir, 'espeakng_loader', 'espeak-ng.dll'));
    dir(path.join(packageDir, 'espeakng_loader', 'espeak-ng-data'));
  };
  if (runtime) populateRuntime();
  file(path.join(output, 'config.json'), configDigest);
  if (weights) file(path.join(output, 'kokoro-v1_0.pth'), weightsDigest);
  file(script);

  const io = {
    lstat: async name => stat(name),
    realpath: async name => name,
    stat: async name => stat(name),
  };
  const runs = [];
  const run = async (exe, args, options) => {
    runs.push({ exe, args, options });
    if (exe.endsWith('git.exe')) {
      if (args.includes('get-url')) return source;
      if (args.includes('rev-parse')) return wrongRevision ? 'c'.repeat(40) : revision;
      if (args.includes('status')) return modified ? ' M api/src/main.py' : '';
      if (args.includes('ls-files')) return 'H api/src/main.py\nH README.md';
    }
    if (exe.endsWith('uv.exe')) { populateRuntime(); return ''; }
    if (exe === python) { file(path.join(output, 'kokoro-v1_0.pth'), weightsDigest); return ''; }
    throw new Error('Unexpected test command.');
  };
  const setup = createKokoroSetup({
    io, run, digest: async name => files.get(key(name)).value, platform: 'win32', env: { USERPROFILE, ProgramFiles },
  });
  return { setup, dataDir, cwd, python, output, script, runs, file };
}

test('discovery recognizes only the ready pinned clean install, without invoking an installer or Python', async () => {
  const f = fixture();
  const ready = await f.setup.findKokoro({ dataDir: f.dataDir });
  assert.equal(ready.cwd, f.cwd);
  assert.equal(ready.python, f.python);
  assert.equal(ready.env.MODEL_DIR, path.dirname(f.output));
  assert.equal(ready.env.USE_GPU, 'false');
  assert.equal(ready.env.CORS_ENABLED, 'false');
  assert.match(ready.env.PHONEMIZER_ESPEAK_LIBRARY, /espeak-ng\.dll$/);
  assert.equal(f.runs.length, 4);
  assert(f.runs.every(c => c.exe.endsWith('git.exe')));
});

test('an existing CPU install only downloads the missing model and keeps the original clone', async () => {
  const f = fixture({ weights: false });
  assert.equal(await f.setup.findKokoro({ dataDir: f.dataDir }), null);
  const reports = [];
  const ready = await f.setup.prepareKokoro({ dataDir: f.dataDir, report: value => reports.push(value) });
  assert.equal(ready.cwd, f.cwd);
  const nonGit = f.runs.filter(c => !c.exe.endsWith('git.exe'));
  assert.equal(nonGit.length, 1);
  assert.deepEqual(nonGit[0].args.slice(0, 2), ['-I', '-c']);
  assert.match(nonGit[0].args[2], /download_model/);
  assert.deepEqual(nonGit[0].args.slice(3), [f.script, f.output]);
  assert.equal(nonGit[0].options.cwd, f.cwd);
  assert(reports.some(line => /Reusing/.test(line)));
});

test('existing uv installs only the missing locked CPU environment, not an already verified model', async () => {
  const f = fixture({ runtime: false });
  const ready = await f.setup.prepareKokoro({ dataDir: f.dataDir });
  assert.equal(ready.python, f.python);
  const nonGit = f.runs.filter(c => !c.exe.endsWith('git.exe'));
  assert.equal(nonGit.length, 1);
  assert(nonGit[0].exe.endsWith('uv.exe'));
  assert.deepEqual(nonGit[0].args, ['--no-config', 'sync', '--locked', '--extra', 'cpu', '--python', '3.12', '--no-dev']);
});

test('rejects dirty, unexpected-revision, redirected and unverified model installations', async () => {
  for (const flags of [{ modified: true }, { wrongRevision: true }, { symlink: true }]) {
    const f = fixture(flags);
    assert.equal(await f.setup.findKokoro({ dataDir: f.dataDir }), null);
    assert(f.runs.every(c => c.exe.endsWith('git.exe')));
  }
  const f = fixture();
  f.file(path.join(f.output, 'kokoro-v1_0.pth'), 'bad');
  assert.equal(await f.setup.findKokoro({ dataDir: f.dataDir }), null);
  await assert.rejects(f.setup.prepareKokoro({ dataDir: f.dataDir }), /checksum/);
  assert(f.runs.every(c => c.exe.endsWith('git.exe')));
});

test('does not start work after cancellation and never installs on Linux', async () => {
  const f = fixture();
  const stop = new AbortController();
  stop.abort();
  await assert.rejects(f.setup.prepareKokoro({ dataDir: f.dataDir, signal: stop.signal }), { name: 'AbortError' });
  assert.equal(f.runs.length, 0);
  const nonWindows = createKokoroSetup({ platform: 'linux' });
  assert.equal(await nonWindows.findKokoro({ dataDir: '/tmp' }), null);
  await assert.rejects(nonWindows.prepareKokoro({ dataDir: '/tmp' }), /Windows only/);
});
