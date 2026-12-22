'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { buildAppCommand, createCommandEngine, createConfirmationManager, isAllowedHttpsUrl } = require('../desktop/commands.cjs');
const {
  DEFAULT_SETTINGS, validateSettings, parseInstallerPreferredName, speechArgs, makeSpeechEvent, createSerialQueue,
  isExpectedFileUrl, isTrustedAudioPermission, speechExecutablePath,
} = require('../desktop/backend.cjs');
const { compilerCandidates, assemblyCandidates, resolveAssembly, compilerArguments, build } = require('../desktop/build-speech.cjs');

test('offline settings default to no hosted model or API key and validate every native setting', () => {
  assert.deepEqual(DEFAULT_SETTINGS, {
    color: '#9c92ff', voice: '', speechEngine: 'windows', neuralVoice: 'af_heart', rate: 0, volume: 80, alwaysOnTop: true,
    model: '', allowApps: true, allowWeb: true, allowClipboard: true, allowNotes: true,
    preferredName: 'Boss', onboardingComplete: false, micEnabled: true, launchAtLogin: false, bargeIn: true, manageLocalServices: false, speakTypedReplies: false, speechCulture: '', onlineSpeech: false, voiceAliases: [], voiceCheckDone: false, webLookup: false, defaultAnswerRoute: 'offline', searchFolders: [],
  });
  assert.deepEqual(validateSettings({ color: '#12abEF', model: 'llama3.2:latest', allowApps: false }), {
    ...DEFAULT_SETTINGS, color: '#12abEF', model: 'llama3.2:latest', allowApps: false,
  });
  for (const value of [
    { color: 'purple' }, { voice: 'voice\nname' }, { rate: 11 }, { volume: -1 },
    { speechEngine: 'cloud' }, { neuralVoice: '../voice' }, { model: 'model; arbitrary command' }, { allowWeb: 'yes' }, { preferredName: '' },
    { preferredName: 'x'.repeat(41) }, { preferredName: 'bad\nname' }, { onboardingComplete: 'yes' }, { micEnabled: 'yes' }, { searchFolders: 'bad' }, { launchAtLogin: 'yes' }, { bargeIn: null },
  ]) assert.throws(() => validateSettings(value), /invalid|between|hex|true or false|Name|Search folders/);
  assert.equal(validateSettings({ preferredName: '  Ada  ' }).preferredName, 'Ada');
  assert.deepEqual(validateSettings({ unrelated: 'ignored' }), { ...DEFAULT_SETTINGS });
});

test('installer registry names are trimmed and validated before first-run onboarding', () => {
  const header = 'HKEY_CURRENT_USER\\Software\\JARVIS\r\n';
  assert.equal(parseInstallerPreferredName(`${header}    PreferredName    REG_SZ    Ada Lovelace\r\n`), 'Ada Lovelace');
  assert.equal(parseInstallerPreferredName(`${header}    PreferredName    REG_SZ    \r\n`), null);
  assert.equal(parseInstallerPreferredName(`${header}    PreferredName    REG_SZ    bad\nname`), null);
  assert.equal(parseInstallerPreferredName(`${header}    PreferredName    REG_SZ    ${'x'.repeat(41)}`), null);
  assert.equal(parseInstallerPreferredName(null), null);
});

test('speech helper accepts only fixed operations and the recognizer check argument', () => {
  assert.deepEqual(speechArgs('listen', ['--check']), ['--listen', '--check']);
  assert.deepEqual(speechArgs('listen', ['--interrupt']), ['--listen', '--interrupt']);
  assert.throws(() => speechArgs('speak', ['--interrupt']), /Invalid speech arguments/);
  assert.deepEqual(speechArgs('voices'), ['--voices']);
  assert.deepEqual(speechArgs('speak'), ['--speak']);
  assert.throws(() => speechArgs('listen', ['--command']), /Invalid speech arguments/);
  assert.throws(() => speechArgs('listen', ['--check', '--check']), /Invalid speech arguments/);
  assert.throws(() => speechArgs('speak', ['anything']), /Invalid speech arguments/);
  assert.throws(() => speechArgs('powershell'), /Unsupported speech operation/);
  assert.equal(speechArgs('listen').some((arg) => /ExecutionPolicy|Bypass|Command/i.test(arg)), false);
});

test('speech helper build locates only .NET Framework compiler paths and refuses non-Windows builds', () => {
  assert.deepEqual(compilerCandidates('C:\\Windows'), [
    'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
    'C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe',
  ]);
  const framework = 'C:\\Framework64';
  const speechAssembly = 'C:\\Framework64\\WPF\\System.Speech.dll';
  const webExtensionsAssembly = 'C:\\Framework64\\System.Web.Extensions.dll';
  assert.deepEqual(assemblyCandidates(framework, 'System.Speech.dll'), [
    'C:\\Framework64\\System.Speech.dll', speechAssembly,
  ]);
  assert.deepEqual(assemblyCandidates(framework, 'System.Web.Extensions.dll'), [webExtensionsAssembly]);
  assert.equal(resolveAssembly(framework, 'System.Speech.dll', (candidate) => candidate === speechAssembly), speechAssembly);
  assert.equal(resolveAssembly(framework, 'System.Speech.dll', () => false), undefined);
  assert.deepEqual(compilerArguments({ framework: { speechAssembly, webExtensionsAssembly }, source: 'SpeechWorker.cs', output: 'JarvisSpeech.exe' }), [
    '-nologo', '-target:exe', '-platform:anycpu', '-optimize+',
    '-out:JarvisSpeech.exe',
    '-reference:C:\\Framework64\\WPF\\System.Speech.dll',
    '-reference:C:\\Framework64\\System.Web.Extensions.dll',
    'SpeechWorker.cs',
  ]);
  const compiler = compilerCandidates('C:\\Windows')[0];
  assert.throws(() => build({
    platform: 'win32',
    systemRoot: 'C:\\Windows',
    existsSync: (candidate) => candidate === compiler,
    spawn: () => { throw new Error('Compiler should not run without framework assemblies.'); },
  }), /System\.Speech\.dll.*WPF assemblies/);
  assert.throws(() => build({ platform: 'linux' }), /must be compiled on Windows/);
});

test('packaged file URL trust converts the URL to a Windows path before comparing', () => {
  const trusted = 'file:///C:/Program%20Files/JARVIS/dist/index.html';
  assert.equal(isExpectedFileUrl(trusted, 'C:\\Program Files\\JARVIS\\dist\\index.html', {
    platform: 'win32',
    convertFileUrl: (url) => {
      assert.equal(url.protocol, 'file:');
      return 'C:\\Program Files\\JARVIS\\dist\\index.html';
    },
  }), true);
  assert.equal(isExpectedFileUrl(trusted, 'C:\\Program Files\\JARVIS\\other.html', {
    platform: 'win32', convertFileUrl: () => 'C:\\Program Files\\JARVIS\\dist\\index.html',
  }), false);
  assert.equal(isExpectedFileUrl('https://example.com/index.html', '/index.html'), false);
  const localPath = path.join(os.tmpdir(), 'jarvis trust check', 'index.html');
  assert.equal(isExpectedFileUrl(pathToFileURL(localPath).href, localPath), true);
});

test('microphone permission is limited to trusted main-frame audio requests', () => {
  const request = { permission: 'media', mainFrame: true, trustedSender: true, requestingUrl: 'file:///trusted/index.html', mediaTypes: ['audio'] };
  assert.equal(isTrustedAudioPermission(request), true);
  assert.equal(isTrustedAudioPermission({ ...request, permission: 'geolocation' }), false);
  assert.equal(isTrustedAudioPermission({ ...request, mainFrame: false }), false);
  assert.equal(isTrustedAudioPermission({ ...request, trustedSender: false }), false);
  assert.equal(isTrustedAudioPermission({ ...request, mediaTypes: ['audio', 'video'] }), false);
  assert.equal(isTrustedAudioPermission({ ...request, mediaType: 'video', mediaTypes: undefined }), false);
  assert.equal(isTrustedAudioPermission({ ...request, mediaTypes: undefined }), false);
});

test('speech helper resolves beside source in development and from app.asar.unpacked when packaged', () => {
  assert.equal(speechExecutablePath({ isPackaged: false, desktopPath: '/repo/desktop', resourcesPath: '/unused' }), path.join('/repo/desktop', 'generated', 'JarvisSpeech.exe'));
  assert.equal(speechExecutablePath({ isPackaged: true, desktopPath: '/ignored', resourcesPath: 'C:\\Program Files\\JARVIS\\resources' }), path.win32.join('C:\\Program Files\\JARVIS\\resources', 'app.asar.unpacked', 'desktop', 'generated', 'JarvisSpeech.exe'));
});

test('compiled worker owns offline SAPI recognition and synthesis without executing commands', () => {
  const source = fs.readFileSync(path.join(__dirname, '../desktop/SpeechWorker.cs'), 'utf8');
  assert.match(source, /SpeechRecognitionEngine/);
  assert.match(source, /Recognize\(TimeSpan\.FromSeconds\(1\)\)/);
  assert.match(source, /SpeechSynthesizer/);
  assert.match(source, /Console\.OutputEncoding = new UTF8Encoding\(false\)/);
  assert.match(source, /args\[0\] == "--listen"/);
  assert.match(source, /args\[0\] == "--voices"/);
  assert.match(source, /args\[0\] == "--speak"/);
  assert.doesNotMatch(source, /Process\.Start|PowerShell|ExecutionPolicy/i);
});

test('renderer-originated panel updates resize without sending navigation events; tray listen navigates', () => {
  const source = fs.readFileSync(path.join(__dirname, '../desktop/main.cjs'), 'utf8');
  assert.match(source, /trustedHandler\('jarvis:set-panel', resizePanel\)/);
  assert.match(source, /function navigate\(panel\)[\s\S]*?resizePanel\(panel\);[\s\S]*?send\('jarvis:navigate', panel\)/);
  assert.match(source, /'Mute microphone' : 'Unmute microphone', click: \(\) => showWindow\('listen'\)/);
  assert.doesNotMatch(source, /label: 'Listen',[^\n]*startListening\(\)/);
  assert.match(source, /none: \[140, 158\]/);
  assert.match(source, /listen: \[140, 158\]/);
  assert.match(source, /settings: \[420, 620\]/);
  assert.match(source, /command: \[360, 400\]/);
  assert.match(source, /Control\+Shift\+L/);
  assert.match(source, /Control\+Shift\+S/);
  assert.match(source, /Control\+Shift\+T/);
  assert.match(source, /clampWindowToWorkArea/);
  assert.match(source, /trustedHandler\('jarvis:begin-drag', beginDrag\)/);
  assert.match(source, /trustedHandler\('jarvis:show-menu', showContextMenu\)/);
  assert.match(source, /if \(panel === 'none' && !settings\.onboardingComplete\) panel = 'welcome'/);
  assert.match(source, /label: 'Open chat'/);
  assert.match(source, /label: 'Owner controls'/);
  assert.match(fs.readFileSync(path.join(__dirname, '../desktop/preload.cjs'), 'utf8'), /showMenu:.*jarvis:show-menu/);
  const installerSource = fs.readFileSync(path.join(__dirname, '../desktop/installer.nsh'), 'utf8');
  assert.match(installerSource, /IntCmp \$1 1 jarvisNameLengthValid jarvisNameTooShort jarvisNameLengthValid/);
  assert.match(installerSource, /IntCmp \$1 40 jarvisNameValid jarvisNameValid jarvisNameTooLong/);
  assert.doesNotMatch(installerSource, /CharToASCII/);
  assert.match(installerSource, /WriteRegStr HKCU/);
  assert.match(source, /installerNameProvided,/);
  assert.match(source, /mainWindow\.once\('ready-to-show', \(\) => \{[\s\S]*?mainWindow\.show\(\);[\s\S]*?mainWindow\.focus\(\);[\s\S]*?\}\)/);
  assert.doesNotMatch(source.match(/mainWindow\.once\('ready-to-show',[\s\S]*?\);/)?.[0] || '', /navigate\(|showWindow\(/);
});

test('speech JSON events are bounded and limited to the public event contract', () => {
  assert.deepEqual(makeSpeechEvent('{"type":"text","text":"hello"}'), { type: 'text', text: 'hello' });
  assert.equal(makeSpeechEvent('{"type":"error","message":"Microphone unavailable."}').type, 'error');
  assert.equal(makeSpeechEvent('{"type":"launch","command":"anything"}'), null);
  assert.equal(makeSpeechEvent(JSON.stringify({ type: 'text', text: 'x'.repeat(5_001) })), null);
  assert.equal(makeSpeechEvent('x'.repeat(16_385)), null);
});

test('settings write queue serializes rapid updates and continues after a failed write', async () => {
  const queue = createSerialQueue();
  const order = [];
  let releaseFirst;
  const firstGate = new Promise((resolve) => { releaseFirst = resolve; });
  const first = queue.run(async () => {
    order.push('first-start');
    await firstGate;
    order.push('first-end');
  });
  const failed = queue.run(async () => {
    order.push('failed-write');
    throw new Error('disk full');
  });
  const last = queue.run(async () => { order.push('last-write'); return 'saved'; });

  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(order, ['first-start']);
  releaseFirst();
  await first;
  await assert.rejects(failed, /disk full/);
  assert.equal(await last, 'saved');
  assert.deepEqual(order, ['first-start', 'first-end', 'failed-write', 'last-write']);
});

test('public HTTPS URL allowlist rejects unsafe schemes, hosts, credentials and ports', () => {
  for (const url of [
    'https://example.com/path?q=one',
    'https://example.com:443/',
  ]) assert.equal(isAllowedHttpsUrl(url), true, url);

  for (const url of [
    'javascript:alert(1)', 'file:///etc/passwd', 'http://example.com',
    'https://localhost/', 'https://printer.local/', 'https://example.test/',
    'https://127.0.0.1/', 'https://10.0.0.8/', 'https://172.20.2.1/',
    'https://192.168.1.4/', 'https://169.254.169.254/latest/',
    'https://192.0.2.1/', 'https://[::1]/', 'https://[fc00::1]/',
    'https://[fe80::1]/', 'https://[::ffff:c0a8:101]/',
    'https://user:pass@example.com/', 'https://example.com:444/',
    'not a url',
  ]) assert.equal(isAllowedHttpsUrl(url), false, url);
});

test('routes bounded offline commands and exposes system details without execution', async () => {
  const fixed = new Date('2026-12-20T13:14:15.000Z');
  const engine = createCommandEngine({ platform: 'linux', now: () => fixed });
  assert.match((await engine.execute('help')).message, /time and date/);
  assert.match((await engine.execute('help')).message, /local model is selected/);
  assert.equal((await engine.execute('system info')).message, 'This app is running on Linux.');
  assert.match((await engine.execute('time')).message, /The time is/);
  assert.match((await engine.execute('date')).message, /Today is/);
  assert.match((await engine.execute('What can you do?')).message, /time and date/);
  assert.match((await engine.execute('What time is it?')).message, /The time is/);
  assert.equal((await engine.execute('Take a note remember to take a break')).message, 'Note saved on this computer.');
  assert.equal((await engine.execute('Open calculator')).confirmation, undefined);
  assert.equal((await engine.execute('Open calculator')).action.type, 'openApp');
  assert.match((await engine.execute('Search the web for space exploration')).action.url, /space%20exploration/);
  assert.equal((await engine.execute('open https://example.com')).action.type, 'openUrl');
  assert.equal((await engine.execute('open https://127.0.0.1')).action, undefined);
  assert.equal((await engine.execute('x'.repeat(1001))).action, undefined);
  assert.match((await engine.execute('tell me something else')).message, /Select a local model/);
});

test('answers greetings locally and strips a polite Jarvis address before routing', async () => {
  const sent = [];
  const engine = createCommandEngine({ chat: async text => { sent.push(text); return 'Sure, here is an answer.'; } });

  assert.equal((await engine.execute('Hey Jarvis!')).message, "Hey! I'm here. What can I help you with?");
  assert.equal((await engine.execute('Hey, Jarvis!')).message, "Hey! I'm here. What can I help you with?");
  assert.equal((await engine.execute('Hi, Jarvis!')).message, "Hey! I'm here. What can I help you with?");
  assert.equal((await engine.execute('hi')).message, "Hey! I'm here. What can I help you with?");
  assert.equal(sent.length, 0);
  assert.match((await engine.execute('Jarvis, what is the capital of France?')).message, /here is an answer/);
  assert.deepEqual(sent, ['what is the capital of France?']);
  assert.equal((await engine.execute('Hey Jarvis, open calculator')).action.type, 'openApp');
  assert.equal((await engine.execute('Hey, Jarvis, open calculator')).action.type, 'openApp');
});

test('local model diagnostics stay actionable without falling back to a hosted API', async () => {
  const diagnostics = [
    ['Ollama is unavailable at 127.0.0.1:11434. Start the local Ollama service and try again.', /Start the local Ollama service/],
    ['No local Ollama models are installed. Install a model in Ollama, then try again.', /Install a model in Ollama/],
  ];
  for (const [diagnostic, nextStep] of diagnostics) {
    const engine = createCommandEngine({ chat: async () => { throw new Error(diagnostic); } });
    const result = await engine.execute('explain something');
    assert.match(result.message, new RegExp(diagnostic.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.match(result.message, nextStep);
  }
});

test('Windows app launch uses absolute System32 paths and fixed arguments', () => {
  assert.deepEqual(buildAppCommand('win32', 'calculator', 'C:\\Windows'), {
    file: 'C:\\Windows\\System32\\calc.exe', args: [],
  });
  assert.deepEqual(buildAppCommand('win32', 'textEditor', 'D:\\Win'), {
    file: 'D:\\Win\\System32\\notepad.exe', args: [],
  });
  assert.deepEqual(buildAppCommand('win32', 'browser', 'C:\\Windows'), {
    file: 'C:\\Windows\\System32\\explorer.exe', args: ['https://example.com'],
  });
  assert.throws(() => buildAppCommand('win32', 'calculator', 'relative'), /system root/);
  assert.throws(() => buildAppCommand('win32', 'arbitrary'), /Unsupported app/);
});

test('notes are persisted through the note effect and never become execution actions', async () => {
  const saved = [];
  const engine = createCommandEngine({ saveNote: async (note) => saved.push(note) });
  const result = await engine.execute('take a note open https://example.com && copy secret');
  assert.deepEqual(saved, ['open https://example.com && copy secret']);
  assert.equal(result.action, undefined);
  assert.equal(result.message, 'Note saved on this computer.');
  assert.equal((await engine.execute(`take a note ${'x'.repeat(4001)}`)).message, 'A note must contain 1–4,000 characters.');
});

test('only approved side effects become confirmation actions', async () => {
  const engine = createCommandEngine();
  assert.deepEqual((await engine.execute('open calculator')).action, { type: 'openApp', app: 'calculator', label: 'Open calculator' });
  assert.equal((await engine.execute('search the web for cats')).action.type, 'openUrl');
  assert.equal((await engine.execute('copy hello')).action.type, 'copy');
  assert.equal((await engine.execute('run rm -rf /')).action, undefined);
});

test('confirmation is expiring, single-use, and invalidated by a new command', async () => {
  let now = 100;
  let sequence = 0;
  const manager = createConfirmationManager({ now: () => now, createId: () => `confirm-${++sequence}`, ttlMs: 20 });
  const first = manager.offer({ type: 'copy', text: 'safe' }, 'Copy');
  assert.deepEqual(await manager.confirm(first.id, async (action) => `ran ${action.text}`), { message: 'ran safe' });
  assert.deepEqual(await manager.confirm(first.id, async () => 'replay'), { message: 'That confirmation expired or is no longer available.' });

  const second = manager.offer({ type: 'openApp' }, 'Open');
  manager.invalidate();
  assert.deepEqual(await manager.confirm(second.id, async () => 'ran'), { message: 'That confirmation expired or is no longer available.' });

  const third = manager.offer({ type: 'openApp' }, 'Open');
  now += 20;
  assert.deepEqual(await manager.confirm(third.id, async () => 'ran'), { message: 'That confirmation expired or is no longer available.' });

  const fourth = manager.offer({ type: 'openApp' }, 'Open');
  assert.deepEqual(manager.cancel(fourth.id), { message: 'Action canceled.' });
  assert.deepEqual(await manager.confirm(fourth.id, async () => 'ran'), { message: 'That confirmation expired or is no longer available.' });
  assert.deepEqual(manager.cancel(fourth.id), { message: 'That action is no longer pending.' });
});


test('local model proposals remain pending actions instead of being executed', async () => {
  let notes = 0;
  const proposal = { message: 'Please confirm the note.', action: { type: 'saveNote', text: 'Buy milk', label: 'Save note: Buy milk' } };
  const engine = createCommandEngine({ saveNote: async () => { notes++; }, chat: async () => proposal });
  assert.deepEqual(await engine.execute('Please remember I need milk'), proposal);
  assert.equal(notes, 0);
});


test('a stale confirmation cannot discard a newer pending action', async () => {
  let next = 0;
  const manager = createConfirmationManager({ createId: () => String(++next) });
  const old = manager.offer({ type: 'copy', text: 'old' }, 'Copy old');
  const fresh = manager.offer({ type: 'copy', text: 'fresh' }, 'Copy fresh');
  await manager.confirm(old.id, async () => { throw new Error('must not execute'); });
  assert.deepEqual(await manager.confirm(fresh.id, async action => action.text), { message: 'fresh' });
});

test('routes browser aliases, bare domains, and known Windows apps without an AI model', async () => {
  const engine = createCommandEngine({ platform: 'win32', chat: () => assert.fail('known launcher request went to model') });
  assert.equal((await engine.execute('Open YouTube', 'voice')).action.url, 'https://www.youtube.com');
  assert.equal((await engine.execute('Open github.com/openai')).action.url, 'https://github.com/openai');
  assert.equal((await engine.execute('Open Gmail')).action.url, 'https://mail.google.com');
  assert.equal((await engine.execute('Open WhatsApp')).action.url, 'https://web.whatsapp.com');
  assert.equal((await engine.execute('Open Chrome')).action.app, 'chrome');
  assert.equal((await engine.execute('Open Task Manager')).action.app, 'taskManager');
  assert.equal(new URL((await engine.execute('Search YouTube for Kashmir & snow')).action.url).searchParams.get('search_query'), 'Kashmir & snow');
  assert.equal((await engine.execute('Open javascript:42')).action, undefined);
  assert.equal((await engine.execute('Hey Jarvis, can you hear me?', 'voice')).message, 'I’m here. Go ahead.');
  const draft = await engine.execute('Draft email to alex@example.com subject Friday message See you');
  assert.equal(draft.action.type, 'openUrl');
  assert.equal(new URL(draft.action.url).searchParams.get('body'), 'See you');
  assert.match(draft.message, /send it yourself/);
  assert.equal(buildAppCommand('win32', 'chrome', undefined, 'C:\\Program Files').file, 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe');
  assert.throws(() => buildAppCommand('win32', 'chrome', undefined, 'relative'), /install path/);
});

test('credits Syed directly without asking the conversation model', async () => {
  const engine = createCommandEngine({ chat: () => assert.fail('identity used the model') });
  for (const phrase of ['Who made you?', 'Jarvis, who created you?', 'Who built you?']) {
    assert.equal((await engine.execute(phrase, 'voice')).message, 'I’m JARVIS, a Windows assistant created by Syed.');
  }
});
