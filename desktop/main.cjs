'use strict';

const { app, BrowserWindow, clipboard, ipcMain, Menu, nativeImage, Tray, globalShortcut, shell, screen, Notification, powerMonitor, dialog, safeStorage } = require('electron');
const { spawn, execFileSync } = require('node:child_process');
const { lookup } = require('node:dns/promises');
const fs = require('node:fs/promises');
const path = require('node:path');
const zlib = require('node:zlib');
const { createCommandEngine, isQuickLaunch, createConfirmationManager, buildAppCommand, isAllowedHttpsUrl, isPublicAddress } = require('./commands.cjs');
const {
  DEFAULT_SETTINGS, validateSettings, speechArgs, makeSpeechEvent, createSerialQueue,
  isExpectedFileUrl, isTrustedAudioPermission, parseInstallerPreferredName,
  speechExecutablePath: getSpeechExecutablePath,
} = require('./backend.cjs');

const { createWebLookup, parseWebLookup } = require('./web-lookup.cjs');
const webLookup = createWebLookup();
const { createVoiceCheck } = require('./voice-check.cjs');
const { createOnlineTranscriber } = require('./online-transcribe.cjs');
const onlineTranscriber = createOnlineTranscriber();
const coachingQueue = createSerialQueue();
const voiceCheck = createVoiceCheck({
  launch: () => spawn(speechExecutablePath(), speechArgs('listen'), {
    env: recognizerEnv(), windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
  }),
  prepare: () => stopVoiceAndDrag(),
  readEvent: makeSpeechEvent,
  emit: progress => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('jarvis:voice-check-progress', progress); },
});
let onlineArmedUntil = 0;
let onlineGrantGeneration = 0;
const { createOnlineSession } = require('./online-session.cjs');
const onlineSession = createOnlineSession();
let sessionTimer;
let sessionPrompt = false;
function endOnlineSession(notify = true) {
  const wasActive = !!sessionTimer;
  clearInterval(sessionTimer); sessionTimer = null;
  onlineSession.stop(); onlineArmedUntil = 0; onlineGrantGeneration++;
  onlineTranscriber.cancel();
  if (wasActive) refreshTrayMenu();
  if (wasActive && notify && mainWindow && !mainWindow.isDestroyed()) navigate('online-session-ended');
}
async function beginOnlineSession() {
  if (sessionPrompt || !mainWindow || mainWindow.isDestroyed() || !settings.onboardingComplete) return;
  if (onlineSession.active()) { endOnlineSession(); return; }
  sessionPrompt = true;
  try {
    if (!settings.onlineSpeech || !(await onlineStatus()).configured) { showWindow('settings'); return; }
    const promptGeneration = onlineGrantGeneration;
    const choice = await dialog.showMessageBox(mainWindow, {
      type: 'question', title: 'Start online conversation?', message: 'Talk naturally with online Whisper?',
      detail: 'Short mic clips containing sound are sent to Groq while this session is active, not while JARVIS speaks. Nearby speech may be captured. Use your free-plan key; free limits apply and paid accounts can incur charges. Stops after 10 minutes, 90 seconds without an upload, 24 clips, or when you stop, mute, hide or quit. No automatic restart.',
      buttons: ['Cancel', 'Start online conversation'], defaultId: 0, cancelId: 0, noLink: true,
    });
    if (choice.response !== 1 || promptGeneration !== onlineGrantGeneration || !settings.onlineSpeech || !mainWindow || mainWindow.isDestroyed()) return;
    endOnlineSession(false); stopListening(); stopInterruptListener(); stopSpeaking();
    onlineSession.start();
    refreshTrayMenu();
    sessionTimer = setInterval(() => { if (!onlineSession.active()) endOnlineSession(); }, 500);
    sessionTimer.unref();
    showWindow('online-session-start');
  } finally { sessionPrompt = false; }
}
const { createLocalRuntime } = require('./local-runtime.cjs');
const { prepareOllama, findOllamaExecutable } = require('./ollama-setup.cjs');
const { prepareKokoro, findKokoro } = require('./kokoro-setup.cjs');
const localRuntime = createLocalRuntime();
let setupState = { state: 'idle', message: '' };
let setupController = null;
let autoStartTask = null;
const { createLocalMemory } = require('./local-memory.cjs');
const { createStudyMode } = require('./study-mode.cjs');
const { createFileFinder, normalizeSearchRoot } = require('./file-finder.cjs');
const { createReminderStore } = require('./reminders.cjs');
const { createConversation } = require('./conversation.cjs');
const { createNeuralSpeech } = require('./neural-speech.cjs');
const conversation = createConversation();
const neuralSpeech = createNeuralSpeech();

const MAX_SPEECH_TEXT = 2_000;
const MAX_SPEECH_JSON = 5_000;
let mainWindow;
let startupSoundPlayed = false;
let tray;
let settings = { ...DEFAULT_SETTINGS };
const settingsWriteQueue = createSerialQueue();
let devOrigin = null;
let confirmations;
let replyGeneration = 0;
let pendingConfirmationId = null;
let engine;
let study;
let memory;
let lastSpeechDiagnostics;
let diagnosticsTask;
let diagnosticsTaskCulture;
let fileFinder;
let interruptWorker;
let oneShotAllowedUntil = 0;
const folderQueue = createSerialQueue();
let reminderStore;
let reminderTimer;
let checkingReminders = false;
const reminderNotifications = new Set();
let listener;
let speaking;
let installerNameProvided = false;
let dragTimer;
let dragSession;

const PANEL_SIZE = Object.freeze({
  none: [140, 158], listen: [140, 158], response: [360, 400], command: [360, 400],
  settings: [420, 620], admin: [420, 620], welcome: [420, 620],
});

function encodePng() {
  const width = 16;
  const height = 16;
  const rows = [];
  for (let y = 0; y < height; y += 1) {
    const row = Buffer.alloc(1 + width * 4);
    for (let x = 0; x < width; x += 1) {
      const dx = (x - 7.5) / 6.2;
      const dy = (y - 8) / 6.4;
      if (dx * dx + dy * dy < 1 && y > 2) {
        const index = 1 + x * 4;
        row[index] = 156; row[index + 1] = 146; row[index + 2] = 255; row[index + 3] = 255;
      }
    }
    rows.push(row);
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const chunk = (type, data) => {
    const name = Buffer.from(type);
    const body = Buffer.concat([name, data]);
    let crc = 0xffffffff;
    for (const byte of body) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    const header = Buffer.alloc(4); header.writeUInt32BE(data.length);
    const checksum = Buffer.alloc(4); checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
    return Buffer.concat([header, body, checksum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4);
  header[8] = 8; header[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function getDevOrigin() {
  const raw = process.env.JARVIS_DEV_URL;
  if (!raw) return null;
  let parsed;
  try { parsed = new URL(raw); } catch { throw new Error('JARVIS_DEV_URL must be a local HTTP URL.'); }
  if (parsed.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname) || parsed.username || parsed.password) {
    throw new Error('JARVIS_DEV_URL must be a local HTTP URL.');
  }
  return parsed.origin;
}

function isTrustedSender(event) {
  if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) return false;
  try {
    return isTrustedUrl(event.senderFrame.url);
  } catch {
    return false;
  }
}

function isTrustedUrl(target) {
  const url = new URL(target);
  if (devOrigin) return url.origin === devOrigin;
  return isExpectedFileUrl(url.href, path.join(app.getAppPath(), 'dist', 'index.html'));
}

function trustedHandler(channel, handler) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!isTrustedSender(event)) throw new Error('Untrusted application frame.');
    return handler(...args);
  });
}

function emitSpeech(event) {
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send('jarvis:speech-event', event);
  }
}

function atomicWrite(filePath, contents) {
  const temporary = `${filePath}.${process.pid}.tmp`;
  return fs.writeFile(temporary, contents, { mode: 0o600 }).then(() => fs.rename(temporary, filePath));
}

async function loadSettings() {
  try {
    const stored = JSON.parse(await fs.readFile(path.join(app.getPath('userData'), 'settings.json'), 'utf8'));
    settings = validateSettings(stored);
  } catch {
    settings = { ...DEFAULT_SETTINGS };
  }
  if (!settings.onboardingComplete && settings.preferredName === 'Boss' && process.platform === 'win32') {
    try {
      const output = execFileSync('reg.exe', ['query', 'HKCU\\Software\\JARVIS', '/v', 'PreferredName'], {
        encoding: 'utf8', windowsHide: true, timeout: 2_000, stdio: ['ignore', 'pipe', 'ignore'],
      });
      const value = parseInstallerPreferredName(output);
      if (value) {
        settings = validateSettings({ preferredName: value }, settings);
        installerNameProvided = true;
      }
    } catch { /* Portable installs have no installer preference. */ }
  }
}

async function persistSettings(snapshot = settings) {
  await atomicWrite(path.join(app.getPath('userData'), 'settings.json'), JSON.stringify(snapshot));
}

async function saveNote(content) {
  if (!settings.allowNotes) throw new Error('Note saving is disabled in settings.');
  const filePath = path.join(app.getPath('userData'), 'notes.txt');
  await fs.appendFile(filePath, `${new Date().toISOString()}  ${content.replace(/[\r\n]+/g, ' ')}\n`, { mode: 0o600 });
}

function speechExecutablePath() {
  return getSpeechExecutablePath({ isPackaged: app.isPackaged, resourcesPath: process.resourcesPath, desktopPath: __dirname });
}

function speechLaunchError(error) {
  if (!app.isPackaged) return 'The Windows speech helper is unavailable. Run npm run build:speech, then restart JARVIS.';
  if (error?.code === 'ENOENT') return 'The bundled Windows speech file is missing. Quit JARVIS and extract a fresh copy of the download.';
  if (['EACCES', 'EPERM'].includes(error?.code)) return 'Windows blocked the speech helper. Check Windows Security’s Protection history; do not disable protection.';
  return 'Windows could not start the bundled speech helper. Try a freshly extracted copy of JARVIS.';
}

function recognizerEnv(culture = settings.speechCulture) {
  const env = { ...process.env };
  // An app preference, not an inherited developer environment setting, selects a locale.
  if (culture) env.JARVIS_RECOGNIZER_CULTURE = culture;
  else delete env.JARVIS_RECOGNIZER_CULTURE;
  return env;
}

function runSpeech(operation, extra = [], input = '', timeoutMs = 8_000, culture = settings.speechCulture) {
  if (process.platform !== 'win32') return Promise.reject(new Error('Windows offline speech is available on Windows only.'));
  return new Promise((resolve, reject) => {
    const child = spawn(speechExecutablePath(), speechArgs(operation, extra), { env: recognizerEnv(culture), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error); else resolve(value);
    };
    const timer = setTimeout(() => { child.kill(); finish(new Error('Windows speech service timed out.')); }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { stdout = (stdout + chunk).slice(-32_000); });
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-4_000); });
    child.on('error', error => finish(new Error(speechLaunchError(error))));
    child.stdin.on('error', () => {});

    child.on('close', (code) => {
      if (code !== 0) return finish(new Error(stderr.trim() || 'Windows speech service failed.'));
      try { finish(null, JSON.parse(stdout.trim())); } catch { finish(new Error('Windows speech service returned an invalid response.')); }
    });
    if (input.length > MAX_SPEECH_JSON) {
      child.kill(); finish(new Error('Speech request is too large.'));
    } else child.stdin.end(input, 'utf8');
  });
}

async function speechDiagnostics(refresh) {
  const requested = settings.speechCulture;
  if (!refresh && lastSpeechDiagnostics?.requested === requested && Date.now() - lastSpeechDiagnostics.at < 60_000) return lastSpeechDiagnostics;
  if (diagnosticsTask && diagnosticsTaskCulture === requested) return diagnosticsTask;
  diagnosticsTaskCulture = requested;
  const task = (async () => {
    let recognition = { ok: false, message: 'Offline speech recognition is available on Windows only.' };
    let voices = [];
    if (process.platform === 'win32') {
      const [rec, synth] = await Promise.allSettled([runSpeech('listen', ['--check'], '', 8_000, requested), runSpeech('voices')]);
      recognition = rec.status === 'fulfilled' ? rec.value : { ok: false, message: rec.reason.message };
      if (synth.status === 'fulfilled' && Array.isArray(synth.value.voices)) {
        voices = synth.value.voices.filter(voice => voice && typeof voice.name === 'string' && typeof voice.language === 'string');
      }
    }
    const result = { at: Date.now(), requested, recognition, voices };
    if (settings.speechCulture === requested) lastSpeechDiagnostics = result;
    return result;
  })().finally(() => { if (diagnosticsTask === task) diagnosticsTask = null; });
  diagnosticsTask = task;
  return task;
}

async function getStatus(refreshSpeech = false) {
  const { recognition, voices } = await speechDiagnostics(refreshSpeech === true);
  return {
    desktop: true,
    platform: process.platform,
    settings: { ...settings },
    installerNameProvided,
    voices,
    speechAvailable: Boolean(recognition.ok),
    recognizerCulture: typeof recognition.culture === 'string' ? recognition.culture : '',
    recognizerLanguages: Array.isArray(recognition.languages) ? [...new Set(recognition.languages.filter(item => typeof item === 'string' && /^[a-z]{2,3}(?:-[a-z0-9]{2,8}){1,2}$/i.test(item)))] : [],
    startupSupported: startupOptions() !== null,
    ...(!recognition.ok ? { speechError: typeof recognition.message === 'string' ? recognition.message : 'Windows speech recognition is unavailable.' } : {}),
  };
}

function saveSettings(partial) {
  return settingsWriteQueue.run(async () => {
    const next = validateSettings(partial, settings);
    const startServices = next.manageLocalServices && (!settings.manageLocalServices || settings.speechEngine !== next.speechEngine);
    if (next.launchAtLogin !== settings.launchAtLogin) {
      const startup = startupOptions();
      if (!startup) throw new Error('Windows startup is available in the packaged app only.');
      try {
        app.setLoginItemSettings({ ...startup, openAtLogin: next.launchAtLogin });
        if (app.getLoginItemSettings(startup).openAtLogin !== next.launchAtLogin) throw new Error('Windows did not accept the setting.');
      } catch {
        throw new Error('Could not change launch at startup. Check Windows Settings → Apps → Startup.');
      }
    }
    if (next.model !== settings.model || next.preferredName !== settings.preferredName) conversation.clear();
    if (next.speechCulture !== settings.speechCulture) { stopListening(); stopInterruptListener(); }
    if (!next.webLookup || !next.allowWeb) webLookup.cancel();
    if (!next.onlineSpeech || !next.micEnabled) endOnlineSession();
    settings = next;
    if (!next.micEnabled) { oneShotAllowedUntil = 0; stopListening(); stopInterruptListener(); }
    if (!next.bargeIn) stopInterruptListener();
    refreshTrayMenu();
    invalidateReply();
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setAlwaysOnTop(settings.alwaysOnTop);
    const snapshot = { ...settings };
    await persistSettings(snapshot);
    if (startServices && !setupController) void startConfiguredServices();
    return getStatus();
  });
}

function webKeyPath() { return path.join(app.getPath('userData'), 'web-lookup.key'); }

async function webLookupStatus() {
  const available = process.platform === 'win32' && safeStorage.isEncryptionAvailable();
  let configured = false;
  if (available) {
    try { configured = (await fs.stat(webKeyPath())).isFile(); } catch {}
  }
  return { available, configured };
}

async function saveWebLookupKey(value) {
  if (typeof value !== 'string' || !/^tvly-[A-Za-z0-9_-]{12,180}$/.test(value.trim())) throw new Error('Enter a Tavily Free Plan API key.');
  if (!(await webLookupStatus()).available) throw new Error('Secure Windows key storage is not available.');
  await atomicWrite(webKeyPath(), safeStorage.encryptString(value.trim()));
  return webLookupStatus();
}

async function removeWebLookupKey() {
  webLookup.cancel();
  await saveSettings({ webLookup: false, defaultAnswerRoute: 'offline' });
  await fs.rm(webKeyPath(), { force: true });
  return webLookupStatus();
}

async function performWebLookup(query) {
  if (!settings.allowWeb) return { message: 'Web access is off. I didn’t search.', evidence: 'web-unverified' };
  if (!settings.webLookup) return { message: 'Web lookup is off. Enable it in Settings, or say “answer offline” followed by your question.', evidence: 'web-unverified' };
  let key;
  try {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Unavailable');
    key = safeStorage.decryptString(await fs.readFile(webKeyPath()));
  } catch { return { message: 'I couldn’t search. Add a Tavily Free Plan key in Web lookup settings.', evidence: 'web-unverified' }; }
  try {
    const sources = await webLookup.search({ key, query });
    if (!sources.length) return { message: 'I didn’t find a source that answered that. I don’t know.', evidence: 'web-unverified' };
    const top = sources[0];
    const site = new URL(top.url).hostname.replace(/^www\./, '');
    const excerpt = top.snippet?.trim().slice(0, 240);
    return {
      message: excerpt ? 'The top result from ' + site + ' says: ' + excerpt : 'I found ' + sources.length + ' web results. I don’t have enough information to confirm an answer.',
      sources, evidence: 'web-results', checkedAt: new Date().toISOString(),
    };
  } catch (error) {
    return { message: error.message || 'I couldn’t complete the search. I don’t know the answer.', evidence: 'web-unverified' };
  }
}

function onlineKeyPath() {
  return path.join(app.getPath('userData'), 'online-speech.key');
}

async function onlineStatus() {
  const available = process.platform === 'win32' && safeStorage.isEncryptionAvailable();
  let configured = false;
  if (available) {
    try { configured = (await fs.stat(onlineKeyPath())).isFile(); } catch {}
  }
  return { available, configured };
}

async function saveOnlineKey(value) {
  if (typeof value !== 'string' || !/^gsk_[A-Za-z0-9_-]{20,160}$/.test(value.trim())) throw new Error('Enter a Groq API key from your free account.');
  if (process.platform !== 'win32' || !safeStorage.isEncryptionAvailable()) throw new Error('Secure Windows key storage is not available.');
  await atomicWrite(onlineKeyPath(), safeStorage.encryptString(value.trim()));
  return onlineStatus();
}

async function removeOnlineKey() {
  endOnlineSession();
  await saveSettings({ onlineSpeech: false });
  await fs.rm(onlineKeyPath(), { force: true });
  return onlineStatus();
}

async function transcribeOnline(packet) {
  if (!settings.onlineSpeech || !settings.onboardingComplete) throw new Error('Start an online Talk once request first.');
  const inSession = onlineSession.active();
  if (!inSession && Date.now() >= onlineArmedUntil) throw new Error('Start an online Talk once request first.');
  const grant = onlineGrantGeneration;
  const ticket = inSession ? onlineSession.claim() : null;
  onlineArmedUntil = 0;
  if (!packet || !ArrayBuffer.isView(packet.bytes) || packet.bytes.byteLength < 1 || packet.bytes.byteLength > 1_048_576) throw new Error('That audio clip is too large or invalid.');
  if (process.platform !== 'win32' || !safeStorage.isEncryptionAvailable()) throw new Error('Secure Windows key storage is not available.');
  let key;
  try { key = safeStorage.decryptString(await fs.readFile(onlineKeyPath())); }
  catch { throw new Error('Add your Groq Free Plan API key in Speech recognition settings.'); }
  // Stop/mute/hide can revoke the grant even during key storage I/O.
  if (grant !== onlineGrantGeneration || !settings.onlineSpeech || (inSession && !onlineSession.valid(ticket))) throw Error('Online conversation ended.');
  const text = await onlineTranscriber.transcribe({ key, bytes: new Uint8Array(packet.bytes.buffer, packet.bytes.byteOffset, packet.bytes.byteLength), mime: packet.mime });
  if (grant !== onlineGrantGeneration || (inSession && !onlineSession.valid(ticket))) throw Error('Online conversation ended.');
  return text;
}

function localDataDir() {
  return path.join(app.getPath('userData'), 'local-services');
}

function localSetupStatus() {
  return { ...setupState, available: process.platform === 'win32' && process.arch === 'x64', autoStart: settings.manageLocalServices };
}

async function startLocalSetup() {
  if (!localSetupStatus().available) throw new Error('Automatic local setup is available on 64-bit Windows.');
  if (setupController) return localSetupStatus();
  const controller = new AbortController();
  setupController = controller;
  setupState = { state: 'confirming', message: 'Waiting for your approval.' };
  try {
    const result = await dialog.showMessageBox(mainWindow, {
      type: 'question',
      title: 'Set up local AI and natural voice',
      message: 'Let JARVIS check for and install missing local AI and voice components?',
      detail: 'JARVIS checks before downloading. Setup may install Ollama and supporting tools through Windows Package Manager, and download Qwen, Kokoro, and Python packages. A fresh setup can use several GB. Continuing accepts the required package and source agreements. No subscriptions or cloud accounts. Basic commands work if you skip.',
      buttons: ['Check and set up', 'Skip'],
      defaultId: 1, cancelId: 1, noLink: true,
    });
    if (result.response !== 0 || controller.signal.aborted) {
      setupController = null;
      setupState = { state: 'idle', message: 'Setup skipped. No new downloads were started.' };
      return localSetupStatus();
    }
  } catch (error) {
    setupController = null;
    throw error;
  }
  setupState = { state: 'running', message: 'Checking what is already installed.' };
  void runLocalSetup(controller);
  return localSetupStatus();
}

async function runLocalSetup(controller) {
  const signal = controller.signal;
  const report = step => {
    if (controller === setupController && !signal.aborted) {
      const message = typeof step === 'string' ? step : step?.message;
      if (message) setupState = { state: 'running', message: message.slice(0, 500) };
    }
  };
  try {
    const { model } = await prepareOllama({ report, signal, ensureRunning: exe => localRuntime.start('ollama', exe, { signal }) });
    signal.throwIfAborted();
    report('Checking for a running Kokoro voice service.');
    let speech = await localRuntime.probe('kokoro');
    if (speech.state === 'unexpected') throw new Error('Port 8880 is in use by something other than Kokoro. Close that service and try again.');
    if (speech.state !== 'ready') {
      const dataDir = localDataDir();
      await fs.mkdir(dataDir, { recursive: true });
      const config = await prepareKokoro({ dataDir, report, signal });
      signal.throwIfAborted();
      report('Starting Kokoro on this computer.');
      await localRuntime.start('kokoro', config, { signal });
      speech = await localRuntime.probe('kokoro');
    } else report('Reusing the running Kokoro service.');
    signal.throwIfAborted();
    const voices = speech.body?.voices || [];
    const voice = voices.includes('am_michael') ? 'am_michael' : voices.find(v => typeof v === 'string' && /^am_[a-z0-9_]+$/.test(v));
    if (!voice) throw new Error('Kokoro started but no U.S. English male voice is available.');
    await saveSettings({ model: settings.model || model, neuralVoice: voice, manageLocalServices: true });
    setupState = { state: 'ready', message: 'Local AI and natural voice are ready.' };
  } catch (error) {
    setupState = signal.aborted
      ? { state: 'idle', message: 'Setup canceled. Completed downloads can be reused.' }
      : { state: 'error', message: String(error?.message || 'Local setup failed.').slice(0, 500) };
  } finally {
    if (controller === setupController) setupController = null;
  }
}

function cancelLocalSetup() {
  if (setupState.state === 'running') {
    setupController?.abort();
    setupState = { state: 'canceling', message: 'Canceling setup. Completed downloads are kept.' };
  }
  return localSetupStatus();
}

function startConfiguredServices() {
  if (!settings.manageLocalServices || !localSetupStatus().available || setupController) return;
  if (autoStartTask) return autoStartTask;
  autoStartTask = (async () => {
    const failures = [];
    for (const name of ['ollama', 'kokoro']) {
      if (!settings.manageLocalServices) break;
      if (name === 'kokoro' && settings.speechEngine === 'windows') continue;
      try {
        if ((await localRuntime.probe(name)).state === 'ready') continue;
        const config = name === 'ollama' ? await findOllamaExecutable() : await findKokoro({ dataDir: localDataDir() });
        if (!config) throw new Error('Use local setup in Settings to repair it.');
        await localRuntime.start(name, config);
      } catch (error) { failures.push(name === 'ollama' ? 'Ollama' : 'Kokoro'); }
    }
    if (!setupController && settings.manageLocalServices) {
      setupState = failures.length
        ? { state: 'error', message: failures.join(' and ') + ' did not start. Open Settings and run local setup to repair.' }
        : { state: 'ready', message: settings.speechEngine === 'windows' ? 'Local AI is ready. Built-in Windows voice is selected.' : 'Local AI and natural voice are ready.' };
    }
  })().finally(() => { autoStartTask = null; });
  return autoStartTask;
}

async function getAIStatus() {
  const [chat, speech] = await Promise.all([conversation.status(settings), neuralSpeech.status()]);
  return { chat, speech };
}

function initializeEngine() {
  confirmations = createConfirmationManager();
  const reminderPath = path.join(app.getPath('userData'), 'reminders.json');
  reminderStore = createReminderStore({
    read: () => fs.readFile(reminderPath, 'utf8'),
    write: contents => atomicWrite(reminderPath, contents),
    notify: showReminder,
  });
  const memoryPath = path.join(app.getPath('userData'), 'local-memory.json');
  memory = createLocalMemory({ read: () => fs.readFile(memoryPath, 'utf8'), write: contents => atomicWrite(memoryPath, contents) });
  study = createStudyMode({
    reminders: reminderStore,
    canOpenNotes: async () => {
      if (!settings.allowNotes) return false;
      try { return (await fs.lstat(studyNotesPath())).isFile(); } catch { return false; }
    },
  });
  fileFinder = createFileFinder({ getRoots: () => settings.searchFolders, openPath: file => shell.openPath(file) });
  engine = createCommandEngine({
    reminders: reminderStore, saveNote,
    extraCommands: async text => await memory.execute(text) || await study.execute(text) || await fileFinder.execute(text),
    chat: (text, source, options) => {
      if (source === 'typed' && settings.defaultAnswerRoute === 'web' && settings.webLookup) {
        options?.onWebStart?.();
        return performWebLookup(text);
      }
      options?.onModelStart?.();
      return conversation.chat(text, { ...settings }, source, { plain: true, onChunk: options?.onChunk });
    } });
}

function startupOptions() {
  if (!app.isPackaged || process.platform !== 'win32') return null;
  const file = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
  return path.win32.isAbsolute(file) ? { path: file, args: [], name: 'JARVIS' } : null;
}

function studyNotesPath() {
  return path.join(app.getPath('userData'), 'notes.txt');
}

function addSearchFolder() {
  return folderQueue.run(async () => {
    const selection = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose a local folder JARVIS may search by filename',
      properties: ['openDirectory'],
    });
    if (selection.canceled || !selection.filePaths.length) return { folders: [...settings.searchFolders] };
    const root = await normalizeSearchRoot(selection.filePaths[0]);
    const existing = settings.searchFolders;
    if (!existing.some(p => process.platform === 'win32' ? p.toLowerCase() === root.toLowerCase() : p === root)) {
      if (existing.length >= 8) throw new Error('You can add up to eight folders. Remove one first.');
      await saveSettings({ searchFolders: [...existing, root] });
    }
    return { folders: [...settings.searchFolders] };
  });
}

function removeSearchFolder(folder) {
  return folderQueue.run(async () => {
    if (typeof folder !== 'string' || !settings.searchFolders.includes(folder)) return { folders: [...settings.searchFolders] };
    await saveSettings({ searchFolders: settings.searchFolders.filter(item => item !== folder) });
    return { folders: [...settings.searchFolders] };
  });
}

function showReminder(item) {
  const title = 'JARVIS reminder';
  const body = item.task;
  const balloon = () => {
    if (process.platform !== 'win32' || !tray || tray.isDestroyed()) return false;
    try { tray.displayBalloon({ title, content: body, iconType: 'info' }); return true; }
    catch { return false; }
  };
  // Portable builds do not create the Start Menu shortcut required by Windows toasts.
  if (process.env.PORTABLE_EXECUTABLE_FILE || !Notification.isSupported()) return balloon();
  try {
    const notification = new Notification({ title, body });
    reminderNotifications.add(notification);
    return new Promise(resolve => {
      let shown = false;
      const release = () => reminderNotifications.delete(notification);
      const timeout = setTimeout(() => {
        if (!shown) {
          // The OS may not report a show event while Do Not Disturb is active.
          // Avoid duplicating a notification already submitted to the OS.
          release();
          resolve(true);
        }
      }, 3_000);
      notification.once('show', () => { shown = true; clearTimeout(timeout); resolve(true); });
      notification.once('close', () => { clearTimeout(timeout); release(); resolve(true); });
      notification.once('failed', () => { clearTimeout(timeout); release(); resolve(balloon()); });
      notification.once('click', () => { release(); showWindow('command'); });
      try { notification.show(); }
      catch { clearTimeout(timeout); release(); resolve(balloon()); }
      setTimeout(release, 60_000).unref();
    });
  } catch { return balloon(); }
}

async function checkReminders() {
  if (checkingReminders) return;
  checkingReminders = true;
  try { await reminderStore.deliverDue(); }
  catch (error) { console.error('Could not check local reminders:', error.message); }
  finally { checkingReminders = false; }
}

function invalidateReply() {
  webLookup.cancel();
  replyGeneration++;
  conversation.cancel();
  conversation.recordOutcome('The proposed action was canceled.');
  pendingConfirmationId = null;
  confirmations?.invalidate();
}

async function execute(text, source, clientId) {
  invalidateReply();
  const generation = replyGeneration;
  const started = performance.now();
  let routed = 'local', first = null, lastEmit = 0;
  const options = {
    onModelStart: () => { routed = 'model'; },
    onWebStart: () => { routed = 'web'; },
    onChunk: message => {
      const now = performance.now();
      if (first === null) first = now;
      if (generation !== replyGeneration || !Number.isSafeInteger(clientId) || now - lastEmit < 45 || !mainWindow || mainWindow.isDestroyed()) return;
      lastEmit = now;
      mainWindow.webContents.send('jarvis:reply-chunk', { clientId, message });
    },
  };
  const channel = source === 'voice' ? 'voice' : 'typed';
  const explicit = typeof text === 'string' ? text.trim().replace(/^(?:(?:hey|hi|hello)[, ]+)?jarvis[,: ]+/i, '') : '';
  const offline = explicit.match(/^answer (?:offline|locally|without (?:the )?web)\s*[:,-]?\s+(\S[\s\S]*)$/i)?.[1];
  const webQuery = parseWebLookup(explicit);
  let answer;
  if (webQuery) {
    routed = 'web';
    answer = await performWebLookup(webQuery);
  } else if (offline) {
    routed = 'model';
    try {
      answer = await conversation.chat(offline, { ...settings }, channel, { plain: true, onChunk: options.onChunk });
    } catch {
      answer = { message: 'I couldn’t get a reliable local answer. I don’t know.', evidence: 'local-unverified' };
    }
  } else {
    answer = await engine.execute(text, channel, options);
  }
  if (routed === 'model' && !answer.evidence) answer.evidence = 'local-unverified';
  const result = {
    ...answer,
    receipt: { route: routed, elapsedMs: Math.round(performance.now() - started), firstMs: first === null ? null : Math.round(first - started) },
  };
  if (generation !== replyGeneration) return { message: 'Reply canceled.' };
  if (!result.action) return result;
  const { type } = result.action;
  if (type === 'saveNote' && !settings.allowNotes) return { message: 'Notes are disabled in settings.' };
  if (type === 'copy' && !settings.allowClipboard) return { message: 'Clipboard actions are disabled in settings.' };
  if (type === 'openApp' && !settings.allowApps) return { message: 'App launching is disabled in settings.' };
  if (type === 'openUrl' && !settings.allowWeb) return { message: 'Website actions are disabled in settings.' };
  if (isQuickLaunch(result.action)) {
    try {
      const message = await runAction(result.action, () => generation === replyGeneration);
      if (generation === replyGeneration) conversation.recordOutcome(message);
      return { message, receipt: result.receipt };
    } catch (error) { return { message: error.message || 'Could not open that app or website.', receipt: result.receipt }; }
  }
  const confirmation = confirmations.offer(result.action, result.action.label);
  pendingConfirmationId = confirmation.id;
  return { message: result.message, confirmation, receipt: result.receipt };
}

async function runAction(action, stillWanted = () => true) {
  if (!stillWanted()) throw Error('Action canceled.');
  if (action.type === 'openFoundFile') return fileFinder.open(action.id);
  if (action.type === 'openStudyNotes') {
    if (!settings.allowNotes || !(await fs.lstat(studyNotesPath())).isFile()) throw new Error('Local study notes are unavailable.');
    const error = await shell.openPath(studyNotesPath());
    if (error) throw new Error('Windows could not open the notes.');
    return 'Opened your local JARVIS notes.';
  }
  if (action.type === 'saveNote') {
    if (typeof action.text !== 'string' || !action.text.trim() || action.text.length > 4_000) throw new Error('Invalid note.');
    await saveNote(action.text);
    return 'Note saved on this computer.';
  }
  if (action.type === 'copy') {
    if (!settings.allowClipboard || typeof action.text !== 'string' || action.text.length > 2_000) throw new Error('Clipboard policy changed.');
    clipboard.writeText(action.text);
    return 'Copied to the clipboard.';
  }
  if (action.type === 'openUrl') {
    if (!settings.allowWeb || !isAllowedHttpsUrl(action.url)) throw new Error('Website policy changed.');
    const addresses = await lookup(new URL(action.url).hostname, { all: true, verbatim: true });
    if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) throw new Error('That website resolves to a non-public address.');
    if (!stillWanted() || !settings.allowWeb) throw new Error('Website action canceled.');
    await shell.openExternal(action.url);
    return 'Opened the website.';
  }
  if (action.type === 'openApp') {
    if (!settings.allowApps) throw new Error('App policy changed.');
    const candidates = action.app === 'chrome' || action.app === 'edge'
      ? [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean)
      : [undefined];
    for (const root of candidates) {
      const command = buildAppCommand(process.platform, action.app, undefined, root);
      try {
        await new Promise((resolve, reject) => {
          const child = spawn(command.file, command.args, { detached: true, stdio: 'ignore', windowsHide: true });
          child.once('error', reject);
          child.once('spawn', () => { child.unref(); resolve(); });
        });
        return 'Opened the approved app.';
      } catch (error) {
        if (!['ENOENT', 'EACCES'].includes(error.code)) throw error;
      }
    }
    throw new Error('I could not find that app in the usual install locations.');
  }
  throw new Error('Unsupported action.');
}

function stopListening() {
  const processToStop = listener;
  listener = null;
  if (processToStop) {
    processToStop.jarvisStopping = true;
    if (!processToStop.killed) processToStop.kill();
  }
  emitSpeech({ type: 'stopped' });
}

function stopVoiceAndDrag() {
  voiceCheck.cancel();
  oneShotAllowedUntil = 0;
  endOnlineSession();
  stopInterruptListener();
  invalidateReply();
  stopListening();
  stopSpeaking();
  endDrag();
}

function startListening(mode) {
  if (onlineSession.active()) return Promise.reject(new Error('An online conversation is active.'));
  voiceCheck.cancel();
  const once = mode === 'once' && oneShotAllowedUntil > Date.now();
  if (!settings.onboardingComplete || (!settings.micEnabled && !once)) return Promise.reject(new Error('The microphone is muted. Unmute it first.'));
  if (once) oneShotAllowedUntil = 0;

  if (process.platform !== 'win32') return Promise.reject(new Error('Offline microphone listening is supported on Windows only.'));
  if (listener && listener.exitCode === null) return Promise.resolve({ ok: true });
  return new Promise((resolve, reject) => {
    let receivedReady = false;
    let rejected = false;
    let buffer = '';
    const child = spawn(speechExecutablePath(), speechArgs('listen'), { env: recognizerEnv(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child.jarvisStopping = false;
    listener = child;
    const onceTimer = once ? setTimeout(() => { if (listener === child) stopListening(); }, 12_000) : null;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    let stderr = '';
    const startupTimer = setTimeout(() => {
      if (!receivedReady && !rejected) {
        rejected = true;
        if (listener === child) stopListening();
        reject(new Error(stderr.trim() || 'No response from Windows speech recognition. Check your microphone and Windows speech settings.'));
      }
    }, 12_000);
    child.stdout.on('data', (chunk) => {
      if (listener !== child || child.jarvisStopping) return;
      buffer = (buffer + chunk).slice(-32_000);
      let lineEnd;
      while ((lineEnd = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, lineEnd).trim();
        buffer = buffer.slice(lineEnd + 1);
        const event = makeSpeechEvent(line);
        if (!event) continue;
        if (event.type === 'ready') {
          receivedReady = true;
          clearTimeout(startupTimer);
          if (!rejected) resolve({ ok: true });
        } else if (event.type === 'error' && !receivedReady && !rejected) {
          rejected = true;
          clearTimeout(startupTimer);
          reject(new Error(event.message));
        }
        emitSpeech(event);
        if (once && event.type === 'text') {
          if (listener === child) stopListening();
          return;
        }
      }
    });
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-4_000); });
    child.on('error', error => {
      clearTimeout(startupTimer);
      clearTimeout(onceTimer);
      if (listener === child) listener = null;
      if (!rejected) { rejected = true; reject(new Error(speechLaunchError(error))); }
      else emitSpeech({ type: 'error', message: speechLaunchError(error) });
    });
    child.on('close', (code) => {
      clearTimeout(startupTimer);
      clearTimeout(onceTimer);
      if (listener === child) listener = null;
      if (child.jarvisStopping) {
        if (!receivedReady && !rejected) reject(new Error('Listening canceled.'));
        return;
      }
      if (!receivedReady && !rejected) {
        rejected = true;
        reject(new Error(stderr.trim() || `Speech recognition stopped before starting (exit ${code}). Check microphone access and installed Windows speech languages.`));
      }
      if (receivedReady) emitSpeech({ type: 'stopped' });
    });
  });
}

function stopInterruptListener() {
  const worker = interruptWorker;
  interruptWorker = null;
  if (worker && !worker.killed) worker.kill();
}

function startInterruptListener() {
  stopInterruptListener();
  if (process.platform !== 'win32' || !settings.onboardingComplete || !settings.micEnabled || !settings.bargeIn || listener) return { ok: false };
  const worker = spawn(speechExecutablePath(), speechArgs('listen', ['--interrupt']), { env: recognizerEnv(), windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  interruptWorker = worker;
  worker.stdout.setEncoding('utf8');
  let buffer = '';
  worker.stdout.on('data', chunk => {
    if (interruptWorker !== worker) return;
    buffer = (buffer + chunk).slice(-32_000);
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      const event = makeSpeechEvent(line.trim());
      if (event?.type === 'text' && event.text === 'Jarvis stop') {
        stopInterruptListener();
        stopSpeaking();
        emitSpeech({ type: 'interrupt' });
        return;
      }
    }
  });
  const limit = setTimeout(() => { if (interruptWorker === worker) stopInterruptListener(); }, 180_000);
  limit.unref();
  const cleanup = () => { clearTimeout(limit); if (interruptWorker === worker) interruptWorker = null; };
  worker.on('error', cleanup);
  worker.on('close', cleanup);
  return { ok: true };
}

function pushToTalk() {
  if (!mainWindow || mainWindow.isDestroyed() || !settings.onboardingComplete) return;
  if (onlineSession.active()) { endOnlineSession(); stopSpeaking(); return; }
  oneShotAllowedUntil = Date.now() + 7_000;
  onlineGrantGeneration++;
  onlineArmedUntil = settings.onlineSpeech ? Date.now() + 25_000 : 0;
  mainWindow.showInactive();
  mainWindow.webContents.send('jarvis:navigate', 'push-to-talk');
}

function stopSpeaking() {
  neuralSpeech.cancel();
  if (speaking && !speaking.killed) speaking.kill();
  speaking = null;
}

async function speak(request) {
  if (!request || typeof request !== 'object' || typeof request.text !== 'string' || !request.text.trim() || request.text.length > MAX_SPEECH_TEXT) {
    return { ok: false, message: 'Speech text must contain 1–2,000 characters.' };
  }
  const voice = request.voice === undefined ? settings.voice : request.voice;
  const rate = request.rate === undefined ? settings.rate : request.rate;
  const volume = request.volume === undefined ? settings.volume : request.volume;
  try {
    const checked = validateSettings({ voice, rate, volume }, settings);
    const payload = JSON.stringify({ type: 'speak', text: request.text, voice: checked.voice, rate: checked.rate, volume: checked.volume });
    if (payload.length > MAX_SPEECH_JSON) return { ok: false, message: 'Speech request is too large.' };
    stopSpeaking();
    if (!checked.volume) return { ok: true };
    if (settings.speechEngine !== 'windows') {
      try { return await neuralSpeech.synthesize({ text: request.text, voice: settings.neuralVoice, rate: checked.rate, fast: settings.speechEngine === 'auto' }); }
      catch (error) {
        if (error.name === 'AbortError') return { ok: true, canceled: true };
        if (settings.speechEngine === 'neural') {
          const message = /fetch|connect|timed out/i.test(error.message)
            ? 'Kokoro could not speak. Run local setup in Settings or switch to the Windows voice.'
            : error.message;
          return { ok: false, message };
        }
      }
    }
    if (process.platform !== 'win32') return { ok: false, message: 'Start local Kokoro for neural speech, or use Windows for the built-in voice.' };
    const child = spawn(speechExecutablePath(), speechArgs('speak'), { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    speaking = child;
    const result = await new Promise((resolve) => {
      let stdout = '';
      let stderr = '';
      let settled = false;
      const done = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      };
      const timer = setTimeout(() => { child.kill(); done({ ok: false, message: 'Speech synthesis timed out.' }); }, 20_000);
      child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk) => { stdout = (stdout + chunk).slice(-16_000); });
      let announced = false;
      child.stderr.on('data', chunk => {
        stderr = (stderr + chunk).slice(-4_000);
        if (!announced && speaking === child && stderr.includes('JARVIS_AUDIO_STARTED')) {
          announced = true;
          if (Number.isSafeInteger(request.token)) emitSpeech({ type: 'speaking', token: request.token });
        }
      });
      child.on('error', error => done({ ok: false, message: speechLaunchError(error) }));
      child.stdin.on('error', () => {});
      child.on('close', (code) => {
        try {
          const response = JSON.parse(stdout.trim());
          done(response && typeof response.ok === 'boolean' ? response : { ok: false, message: 'Windows speech service returned an invalid response.' });
        } catch {
          done({ ok: false, message: stderr.replace(/JARVIS_AUDIO_STARTED/g, '').trim() || (code === 0 ? 'Windows speech service returned an invalid response.' : 'Speech synthesis stopped.') });
        }
      });
      child.stdin.end(`${payload}\n`, 'utf8');
    });
    if (speaking === child) speaking = null;
    return result;
  } catch (error) {
    return { ok: false, message: error.message };
  }
}

function navigate(panel) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (['online-session-start', 'online-session-ended'].includes(panel)) {
    if (panel === 'online-session-start') resizePanel('command');
    mainWindow.webContents.send('jarvis:navigate', panel); return;
  }
  if (!Object.hasOwn(PANEL_SIZE, panel) && panel !== 'hide') throw new Error('Unknown panel.');
  if (panel === 'hide') return hideWindow();
  resizePanel(panel);
  mainWindow.webContents.send('jarvis:navigate', panel);
}

function resizePanel(panel) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const size = Object.hasOwn(PANEL_SIZE, panel) ? PANEL_SIZE[panel] : null;
  if (!size) throw new Error('Unknown panel.');
  // setBounds also updates Windows constraints for a non-resizable window.
  mainWindow.setBounds({ ...mainWindow.getBounds(), width: size[0], height: size[1] });
  clampWindowToWorkArea();
}

function showWindow(panel = 'none') {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (panel === 'none' && !settings.onboardingComplete) panel = 'welcome';
  mainWindow.show();
  mainWindow.focus();
  navigate(panel);
}

function clampWindowToWorkArea(position = mainWindow?.getPosition()) {
  if (!mainWindow || mainWindow.isDestroyed() || !position) return;
  const [x, y] = position;
  const display = screen.getDisplayMatching({ x, y, width: 1, height: 1 });
  const { x: left, y: top, width, height } = display.workArea;
  const [windowWidth, windowHeight] = mainWindow.getSize();
  mainWindow.setPosition(
    Math.min(Math.max(x, left), left + Math.max(0, width - windowWidth)),
    Math.min(Math.max(y, top), top + Math.max(0, height - windowHeight)),
  );
}

function beginDrag() {
  if (!mainWindow || mainWindow.isDestroyed() || dragSession) return { ok: false };
  const cursor = screen.getCursorScreenPoint();
  const [x, y] = mainWindow.getPosition();
  dragSession = { offsetX: cursor.x - x, offsetY: cursor.y - y };
  let ticks = 0;
  dragTimer = setInterval(() => {
    if (!dragSession || !mainWindow || mainWindow.isDestroyed() || ticks++ > 900) return endDrag();
    const point = screen.getCursorScreenPoint();
    clampWindowToWorkArea([point.x - dragSession.offsetX, point.y - dragSession.offsetY]);
  }, 16);
  return { ok: true };
}

function endDrag() {
  if (dragTimer) clearInterval(dragTimer);
  dragTimer = null;
  dragSession = null;
  return { ok: true };
}

function hideWindow() {
  endOnlineSession();
  if (settings.micEnabled) endDrag();
  else stopVoiceAndDrag();
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide();
  return { ok: true };
}

function showContextMenu() {
  if (!mainWindow || mainWindow.isDestroyed()) return { ok: false };
  Menu.buildFromTemplate([
    { label: settings.micEnabled ? 'Mute microphone' : 'Unmute microphone', click: () => showWindow('listen') },
    { label: 'Talk once', click: pushToTalk },
    { label: onlineSession.active() ? 'Stop online conversation' : 'Start online conversation', click: () => void beginOnlineSession().catch(() => {}) },
    { label: 'Open chat', click: () => showWindow('command') },
    { type: 'separator' },
    { label: 'Settings', click: () => showWindow('settings') },
    { label: 'Owner controls', click: () => showWindow('admin') },
    { type: 'separator' },
    { label: 'Hide', click: hideWindow },
    { label: 'Quit', click: () => app.quit() },
  ]).popup({ window: mainWindow });
  return { ok: true };
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 140,
    height: 158,
    minWidth: 140,
    minHeight: 158,
    maxWidth: 420,
    maxHeight: 620,
    frame: false,
    transparent: true,
    resizable: false,
    alwaysOnTop: settings.alwaysOnTop,
    skipTaskbar: true,
    show: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });
  const permissionSession = mainWindow.webContents.session;
  permissionSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    let trustedSender = false;
    try {
      trustedSender = webContents === mainWindow.webContents && isTrustedUrl(details.requestingUrl);
    } catch {}
    callback(isTrustedAudioPermission({
      permission,
      mainFrame: details.isMainFrame,
      trustedSender,
      requestingUrl: details.requestingUrl,
      mediaTypes: details.mediaTypes,
    }));
  });
  permissionSession.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
    let trustedSender = false;
    try {
      trustedSender = webContents === mainWindow.webContents && isTrustedUrl(details.requestingUrl);
    } catch {}
    return isTrustedAudioPermission({
      permission,
      mainFrame: details.isMainFrame,
      trustedSender,
      requestingUrl: details.requestingUrl,
      mediaType: details.mediaType,
    });
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, target) => {
    try {
      if (!isTrustedUrl(target)) event.preventDefault();
    } catch { event.preventDefault(); }
  });
  mainWindow.once('ready-to-show', () => {
    if (!mainWindow) return;
    clampWindowToWorkArea();
    mainWindow.show();
    if (!startupSoundPlayed) {
      startupSoundPlayed = true;
      shell.beep();
    }
    mainWindow.focus();
  });
  if (process.env.JARVIS_DEV_URL) mainWindow.loadURL(process.env.JARVIS_DEV_URL);
  else mainWindow.loadFile(path.join(app.getAppPath(), 'dist', 'index.html'));
  mainWindow.webContents.on('render-process-gone', stopVoiceAndDrag);
  mainWindow.on('closed', () => { stopVoiceAndDrag(); mainWindow = null; });
}

function createTray() {
  tray = new Tray(nativeImage.createFromBuffer(encodePng()));
  refreshTrayMenu();
  tray.on('click', () => showWindow('none'));
}

function refreshTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  tray.setToolTip(onlineSession.active() ? 'JARVIS · online conversation active' : settings.micEnabled ? 'JARVIS · microphone enabled' : 'JARVIS · microphone muted');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Show', click: () => showWindow('none') },
    { label: settings.micEnabled ? 'Mute microphone' : 'Unmute microphone', click: () => showWindow('listen') },
    { label: 'Talk once', click: pushToTalk },
    { label: onlineSession.active() ? 'Stop online conversation' : 'Start online conversation', click: () => void beginOnlineSession().catch(() => {}) },
    { label: 'Settings', click: () => showWindow('settings') },
    { label: 'Admin', click: () => showWindow('admin') },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]));
}

function registerIpc() {
  trustedHandler('jarvis:get-status', getStatus);
  trustedHandler('jarvis:save-settings', patch => {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('Settings must be an object.');
    const { searchFolders, voiceAliases, voiceCheckDone, ...safePatch } = patch;
    return saveSettings(safePatch);
  });
  trustedHandler('jarvis:voice-check-start', (target, id) => {
    if (process.platform !== 'win32') throw new Error('Voice check is available on Windows.');
    return voiceCheck.start(target, id);
  });
  trustedHandler('jarvis:voice-check-cancel', () => { voiceCheck.cancel(); return { ok: true }; });
  trustedHandler('jarvis:voice-check-save', id => coachingQueue.run(async () => {
    const correction = voiceCheck.claim(id);
    const aliases = settings.voiceAliases.filter(item => item.phrase !== correction.phrase);
    if (aliases.length >= 12) throw new Error('Remove a saved correction before adding another.');
    return saveSettings({ voiceAliases: [...aliases, correction] });
  }));
  trustedHandler('jarvis:voice-check-remove', phrase => coachingQueue.run(() =>
    saveSettings({ voiceAliases: settings.voiceAliases.filter(item => item.phrase !== phrase) })));
  trustedHandler('jarvis:voice-check-done', () => saveSettings({ voiceCheckDone: true }));
  trustedHandler('jarvis:add-search-folder', addSearchFolder);
  trustedHandler('jarvis:remove-search-folder', removeSearchFolder);
  trustedHandler('jarvis:execute', execute);
  trustedHandler('jarvis:confirm', async (id) => {
    const generation = replyGeneration;
    const matches = id === pendingConfirmationId;
    if (matches) pendingConfirmationId = null;
    const result = await confirmations.confirm(id, runAction);
    if (matches && generation === replyGeneration) conversation.recordOutcome(result.message);
    return result;
  });
  trustedHandler('jarvis:cancel', (id) => {
    const matches = id === pendingConfirmationId;
    const result = confirmations.cancel(id);
    if (matches) { pendingConfirmationId = null; conversation.recordOutcome(result.message); }
    return result;
  });
  trustedHandler('jarvis:ai-status', getAIStatus);
  trustedHandler('jarvis:local-setup-status', localSetupStatus);
  trustedHandler('jarvis:web-lookup-status', webLookupStatus);
  trustedHandler('jarvis:save-web-lookup-key', saveWebLookupKey);
  trustedHandler('jarvis:remove-web-lookup-key', removeWebLookupKey);
  trustedHandler('jarvis:online-status', onlineStatus);
  trustedHandler('jarvis:save-online-key', saveOnlineKey);
  trustedHandler('jarvis:remove-online-key', removeOnlineKey);
  trustedHandler('jarvis:transcribe-online', transcribeOnline);
  trustedHandler('jarvis:cancel-online', () => { endOnlineSession(false); return { ok: true }; });
  trustedHandler('jarvis:online-session-status', () => ({ active: onlineSession.canContinue() }));
  trustedHandler('jarvis:begin-online-session', beginOnlineSession);
  trustedHandler('jarvis:start-local-setup', startLocalSetup);
  trustedHandler('jarvis:cancel-local-setup', cancelLocalSetup);
  trustedHandler('jarvis:clear-conversation', () => {
    invalidateReply(); conversation.clear(); return { ok: true };
  });
  trustedHandler('jarvis:cancel-reply', () => {
    invalidateReply(); return { ok: true };
  });
  trustedHandler('jarvis:start-listening', startListening);
  trustedHandler('jarvis:stop-listening', () => { stopListening(); return { ok: true }; });
  trustedHandler('jarvis:speak', speak);
  trustedHandler('jarvis:start-interrupt-listener', startInterruptListener);
  trustedHandler('jarvis:stop-interrupt-listener', () => { stopInterruptListener(); return { ok: true }; });
  trustedHandler('jarvis:stop-speaking', () => { stopSpeaking(); return { ok: true }; });
  trustedHandler('jarvis:set-panel', resizePanel);
  trustedHandler('jarvis:show-menu', showContextMenu);
  trustedHandler('jarvis:begin-drag', beginDrag);
  trustedHandler('jarvis:end-drag', endDrag);
  trustedHandler('jarvis:hide', hideWindow);
  trustedHandler('jarvis:quit', () => { app.quit(); return { ok: true }; });
}

const primaryInstance = app.requestSingleInstanceLock();
if (!primaryInstance) app.quit();
if (primaryInstance) app.on('second-instance', () => showWindow('none'));

if (primaryInstance) app.whenReady().then(async () => {
  if (process.platform === 'win32') app.setAppUserModelId('com.jarvis.assistant');
  devOrigin = getDevOrigin();
  await loadSettings();
  initializeEngine();
  createWindow();
  createTray();
  registerIpc();
  if (settings.manageLocalServices) {
    setupState = { state: 'starting', message: 'Starting local AI and natural voice.' };
    void startConfiguredServices();
  }
  powerMonitor.on('resume', checkReminders);
  powerMonitor.on('suspend', () => endOnlineSession());
  powerMonitor.on('lock-screen', () => endOnlineSession());
  reminderTimer = setInterval(checkReminders, 5_000);
  void checkReminders();
  globalShortcut.register('Control+Shift+J', () => mainWindow?.isVisible() ? hideWindow() : showWindow('none'));
  globalShortcut.register('Control+Shift+Space', pushToTalk);
  globalShortcut.register('Control+Shift+L', () => showWindow('listen'));
  globalShortcut.register('Control+Shift+S', () => showWindow('settings'));
  globalShortcut.register('Control+Shift+T', () => showWindow('command'));
}).catch((error) => {
  console.error(error.message);
  app.quit();
});

app.on('before-quit', () => {
  endOnlineSession();
  setupController?.abort();
  localRuntime.dispose();
  clearInterval(reminderTimer);
  stopVoiceAndDrag();
  globalShortcut.unregisterAll();
  if (tray) tray.destroy();
});

app.on('window-all-closed', () => {});
