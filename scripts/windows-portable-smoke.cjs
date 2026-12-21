'use strict';

const assert = require('node:assert/strict');
const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const { promisify } = require('node:util');

const exec = promisify(execFile);
const PROJECT = path.resolve(__dirname, '..');
const HELPER = path.join('resources', 'app.asar.unpacked', 'desktop', 'generated', 'JarvisSpeech.exe');
const PORTABLE_PROFILE = 'Portable smoke';
const EXTRACT_TIMEOUT = 90_000;
const QUIT_TIMEOUT = 15_000;

async function reserveLoopbackPort() {
  const server = net.createServer();
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(error => error ? reject(error) : resolve(port));
    });
  });
}

async function isFile(name) {
  try { return (await fs.stat(name)).isFile(); }
  catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR' || error.code === 'EBUSY') return false;
    throw error;
  }
}

async function findExtractedApp(temp) {
  // electron-builder's NSIS portable extracts either under a fixed %TEMP% subfolder
  // or under its private plugin folder. Walk only the smoke test's isolated temp tree.
  const queue = [{ folder: temp, depth: 0 }];
  let visited = 0;
  while (queue.length) {
    const { folder, depth } = queue.shift();
    if (++visited > 128) throw new Error('Portable extraction directory search exceeded its expected bound.');
    const speechHelper = path.join(folder, HELPER);
    if (await isFile(path.join(folder, 'JARVIS.exe')) && await isFile(speechHelper)) return speechHelper;
    if (depth >= 3) continue;
    const entries = await fs.readdir(folder, { withFileTypes: true }).catch(error => {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return [];
      throw error;
    });
    for (const entry of entries) {
      if (entry.isDirectory() && !entry.isSymbolicLink()) queue.push({ folder: path.join(folder, entry.name), depth: depth + 1 });
    }
  }
  return null;
}

function startPortable(exe, userData, temp, port) {
  // The test uses real bootstrap arguments. Nothing in the shipped app opens its own debugging port.
  const child = spawn(exe, [
    '--user-data-dir=' + userData,
    '--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port=' + port,
  ], {
    cwd: path.dirname(exe), env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp },
    windowsHide: true, shell: false, stdio: 'ignore',
  });
  let state = null;
  const done = new Promise(resolve => {
    child.once('error', error => { state = { error }; resolve(state); });
    child.once('exit', (code, signal) => { state = { code, signal }; resolve(state); });
  });
  return { child, done, exitState: () => state };
}

function checkEarlyExit(portable) {
  const state = portable.exitState();
  if (state?.error) throw state.error;
  if (state) throw new Error('Portable JARVIS exited before startup verification (code ' + state.code + ', signal ' + state.signal + ').');
}

async function waitForBootstrap(portable, endpoint, temp) {
  const deadline = Date.now() + EXTRACT_TIMEOUT;
  let helper = null;
  let listening = false;
  while (Date.now() < deadline) {
    checkEarlyExit(portable);
    helper ||= await findExtractedApp(temp);
    if (!listening) {
      try {
        const response = await fetch(endpoint + '/json/version', { signal: AbortSignal.timeout(1_000) });
        if (response.ok) {
          const data = await response.json();
          listening = typeof data.webSocketDebuggerUrl === 'string';
        }
      } catch {}
    }
    if (helper && listening) return helper;
    await sleep(300);
  }
  throw new Error('Portable JARVIS timed out waiting for ' + (!helper ? 'the extracted speech helper' : 'its running app window') + '.');
}

async function renderer(browser, portable) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    checkEarlyExit(portable);
    for (const context of browser.contexts()) {
      for (const page of context.pages()) {
        // Electron may briefly offer about:blank while loading its local renderer bundle.
        if (page.url().startsWith('file:')) {
          await page.waitForFunction(() => Boolean(window.jarvis), undefined, { timeout: 10_000 });
          return page;
        }
      }
    }
    await sleep(200);
  }
  throw new Error('Could not find the portable JARVIS renderer.');
}

async function waitForExit(portable, timeout) {
  let timer;
  try {
    const result = await Promise.race([
      portable.done,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Portable JARVIS did not exit within the cleanup window.')), timeout); }),
    ]);
    if (result.error) throw result.error;
    return result;
  } finally {
    clearTimeout(timer);
  }
}

async function stopOwnProcessTree(portable) {
  if (!portable?.child.pid || portable.exitState()) return;
  const root = process.env.SystemRoot || 'C:\\Windows';
  await exec(path.join(root, 'System32', 'taskkill.exe'), ['/PID', String(portable.child.pid), '/T', '/F'], {
    timeout: 10_000, windowsHide: true, maxBuffer: 32 * 1024,
  }).catch(error => {
    if (!portable.exitState()) console.warn('Portable cleanup could not terminate its process tree:', error.message);
  });
  await waitForExit(portable, 5_000).catch(() => {});
}

async function main() {
  if (process.platform !== 'win32') {
    console.log('Portable launcher smoke requires Windows; not executed on this platform.');
    return;
  }
  const { version } = require('../package.json');
  assert.match(version, /^\d+\.\d+\.\d+(?:-[\da-z.-]+)?$/i, 'The release version must produce a safe expected filename.');
  const exe = path.join(PROJECT, 'release', 'JARVIS-Portable-' + version + '.exe');
  assert.equal(await isFile(exe), true, 'The actual versioned portable release executable must exist.');

  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-portable-smoke-'));
  const temp = path.join(scratch, 'extract');
  const userData = path.join(scratch, 'profile');
  let portable;
  let browser;
  try {
    await fs.mkdir(temp);
    await fs.mkdir(userData);
    await fs.writeFile(path.join(userData, 'settings.json'), JSON.stringify({
      preferredName: PORTABLE_PROFILE, onboardingComplete: false, micEnabled: false, volume: 0,
      launchAtLogin: false,
    }));
    const port = await reserveLoopbackPort();
    const endpoint = 'http://127.0.0.1:' + port;
    portable = startPortable(exe, userData, temp, port);
    const helper = await waitForBootstrap(portable, endpoint, temp);
    const expectedHelper = path.join(PROJECT, 'release', 'win-unpacked', HELPER);
    assert.deepEqual(await fs.readFile(helper), await fs.readFile(expectedHelper), 'The portable bundle must extract the packaged native speech helper.');
    const { stdout } = await exec(helper, ['--voices'], { encoding: 'utf8', timeout: 15_000, windowsHide: true, maxBuffer: 128 * 1024 });
    const voiceResult = JSON.parse(stdout.replace(/^\uFEFF/, '').trim());
    assert.equal(typeof voiceResult.ok, 'boolean');
    if (voiceResult.ok) assert.ok(Array.isArray(voiceResult.voices));
    else assert.equal(typeof voiceResult.message, 'string');

    const { chromium } = require('@playwright/test');
    browser = await chromium.connectOverCDP(endpoint, { timeout: 10_000 });
    const page = await renderer(browser, portable);
    const status = await page.evaluate(() => window.jarvis.getStatus());
    assert.equal(status.desktop, true);
    assert.equal(status.platform, 'win32');
    assert.equal(status.settings.preferredName, PORTABLE_PROFILE, 'The portable bootstrap must honor the isolated profile.');
    assert.equal(status.settings.micEnabled, false);
    assert.equal(typeof status.speechAvailable, 'boolean');
    const localSetup = await page.evaluate(() => window.jarvis.localSetupStatus());
    assert.equal(localSetup.state, 'idle', 'Portable startup must not download or start models by default.');
    assert.equal(localSetup.autoStart, false);
    const response = await page.evaluate(() => window.jarvis.execute('Hey Jarvis'));
    assert.equal(response.confirmation, undefined);
    assert.ok(typeof response.message === 'string' && response.message.length > 0);
    assert.doesNotMatch(response.message, /could not reach|unavailable|install|error/i);

    // main closes its renderer as part of normal app.quit(); an interrupted CDP response
    // is expected, but a successful launcher exit is required independently.
    await page.evaluate(() => window.jarvis.quit()).catch(error => {
      if (!/closed|destroyed|Target.*gone/i.test(error.message)) throw error;
    });
    const state = await waitForExit(portable, QUIT_TIMEOUT);
    assert.equal(state.code, 0, 'The portable launcher and its extracted app must exit cleanly.');
    assert.equal(state.signal, null);
    console.log('Portable Windows smoke passed: real launcher, isolated app profile, bundled native speech probe, local greeting, and clean quit.');
    console.log('Physical microphone, installed voice availability, and audible playback were not tested.');
  } finally {
    await stopOwnProcessTree(portable);
    if (browser?.isConnected()) await browser.close().catch(() => {});
    await fs.rm(scratch, { recursive: true, force: true, maxRetries: 8, retryDelay: 500 });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
