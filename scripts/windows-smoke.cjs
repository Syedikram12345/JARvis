'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { _electron: electron } = require('@playwright/test');

async function main() {
  if (process.platform !== 'win32') {
    console.log('Windows native smoke requires Windows; not executed on this platform.');
    return;
  }
  const packaged = process.env.JARVIS_EXECUTABLE;
  const helper = packaged
    ? path.join(path.dirname(packaged), 'resources', 'app.asar.unpacked', 'desktop', 'generated', 'JarvisSpeech.exe')
    : path.resolve(__dirname, '../desktop/generated/JarvisSpeech.exe');
  for (const args of [['--listen', '--check'], ['--voices']]) {
    const result = JSON.parse(execFileSync(helper, args, { encoding: 'utf8', timeout: 15000 }).replace(/^\uFEFF/, '').trim());
    assert.equal(typeof result.ok, 'boolean');
    if (!result.ok) assert.equal(typeof result.message, 'string');
    if (args[0] === '--voices' && result.ok) assert.ok(Array.isArray(result.voices));
  }
  const userData = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-smoke-'));
  let app;
  try {
    app = await electron.launch({
      ...(packaged ? { executablePath: path.resolve(packaged) } : {}),
      args: [...(packaged ? [] : [path.resolve(__dirname, '..')]), `--user-data-dir=${userData}`],
      timeout: 60000,
    });
    const page = await app.firstWindow();
    await page.waitForFunction(() => Boolean(window.jarvis));
    const status = await page.evaluate(() => window.jarvis.getStatus());
    assert.equal(status.desktop, true);
    assert.deepEqual(status.settings.voiceAliases, []);
    assert.equal(status.settings.voiceCheckDone, false);
    const refusedVoiceCheck = await page.evaluate(async () => {
      try { await window.jarvis.startVoiceCheck('not-a-phrase', 1); return false; }
      catch (error) { return /voice-check phrase/.test(error.message); }
    });
    assert.equal(refusedVoiceCheck, true);

    const localSetup = await page.evaluate(() => window.jarvis.localSetupStatus());
    assert.equal(localSetup.available, true);
    assert.equal(localSetup.state, 'idle', 'Opening JARVIS must not start downloads by default');
    assert.equal(localSetup.autoStart, false);
    assert.equal(status.settings.launchAtLogin, false);
    assert.equal(status.settings.bargeIn, true);
    assert.deepEqual(status.settings.searchFolders, []);
    const blockedSearchFolder = await page.evaluate(() => window.jarvis.saveSettings({ searchFolders: ['C:/'] }));
    assert.deepEqual(blockedSearchFolder.settings.searchFolders, [], 'Only the native picker may grant a search folder.');
    const noRootSearch = await page.evaluate(() => window.jarvis.execute('Find my syllabus'));
    assert.match(noRootSearch.message, /folder/i);
    const study = await page.evaluate(() => window.jarvis.execute('Start study mode'));
    assert.match(study.message, /25-minute focus timer/);
    const quiz = await page.evaluate(() => window.jarvis.execute('Start quiz'));
    assert.match(quiz.message, /question/i);
    const stopStudy = await page.evaluate(() => window.jarvis.execute('Stop study mode'));
    assert.match(stopStudy.message, /Study timer stopped/);

    assert.equal(status.settings.onlineSpeech, false);
    assert.ok(Array.isArray(status.recognizerLanguages));
    assert.equal(typeof status.recognizerCulture, 'string');
    const cloudRefused = await page.evaluate(async () => {
      try {
        await window.jarvis.transcribeOnline({ bytes: new Uint8Array([1]), mime: 'audio/webm' });
        return false;
      } catch (error) { return /online Talk once/.test(error.message); }
    });
    assert.equal(cloudRefused, true, 'No audio upload is permitted before an opted-in shortcut.');
    const greeting = await page.evaluate(() => window.jarvis.execute('Hey Jarvis'));
    assert.ok(greeting.message.length > 0);
    assert.doesNotMatch(greeting.message, /could not reach|unavailable|install|error/i);
    assert.equal(greeting.confirmation, undefined);
    assert.equal(status.platform, 'win32');
    assert.equal(typeof status.speechAvailable, 'boolean');
    assert.match(status.settings.preferredName, /^.{1,40}$/);
    assert.equal(status.settings.onboardingComplete, false);
    assert.equal(typeof status.installerNameProvided, 'boolean');
    assert.ok(Array.isArray(status.voices));
    assert.equal(await page.evaluate(() => ['showMenu', 'beginDrag', 'endDrag', 'setPanel', 'onNavigate'].every(name => typeof window.jarvis[name] === 'function')), true);
    await page.evaluate(() => window.jarvis.beginDrag());
    await page.evaluate(() => window.jarvis.endDrag());
    if (!status.settings.onboardingComplete) {
      await page.locator('#welcome-name').waitFor({ state: 'visible' });
      await page.evaluate(() => window.jarvis.saveSettings({ volume: 0 }));
      await page.locator('#welcome-name').fill('Smoke test');
      await page.getByRole('button', { name: /make yourself at home/i }).click();
    }
    const micOff = await page.evaluate(() => window.jarvis.saveSettings({ micEnabled: false }));
    assert.equal(micOff.settings.micEnabled, false);
    const mutedError = await page.evaluate(async () => {
      try { await window.jarvis.startListening(); return ''; }
      catch (error) { return error.message; }
    });
    assert.match(mutedError, /microphone is muted/i);
    const userDataDir = await app.evaluate(({ app }) => app.getPath('userData'));
    assert.equal(JSON.parse(await fs.readFile(path.join(userDataDir, 'settings.json'), 'utf8')).micEnabled, false);
    await page.locator('.jelly-button').waitFor({ state: 'visible' });
    assert.equal((await page.evaluate(() => window.jarvis.getStatus())).settings.onboardingComplete, true);
    await page.evaluate(() => window.jarvis.setPanel('none'));
    const compactSize = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize());
    assert.deepEqual(compactSize, [140, 158]);
    assert.equal((await page.evaluate(() => window.jarvis.execute('What time is it?'))).confirmation, undefined);
    const reminder = await page.evaluate(() => window.jarvis.execute('Remind me in one hour to run Windows smoke'));
    assert.match(reminder.message, /Reminder \d+ set for .*run Windows smoke/);
    const reminderFile = await app.evaluate(({ app }) => app.getPath('userData'));
    const reminderData = JSON.parse(await fs.readFile(path.join(reminderFile, 'reminders.json'), 'utf8'));
    assert.equal(reminderData.items[0].task, 'run Windows smoke');
    assert.match((await page.evaluate(() => window.jarvis.execute('List reminders'))).message, /^\d+: run Windows smoke/);
    const reminderId = reminderData.items[0].id;
    assert.equal((await page.evaluate(id => window.jarvis.execute('Cancel reminder ' + id), reminderId)).message, `Canceled reminder ${reminderId}.`);
    assert.equal((await page.evaluate(() => window.jarvis.execute('List reminders'))).message, 'You have no pending reminders.');
    await page.evaluate(() => window.jarvis.saveSettings({ allowApps: false, color: '#7bd9b1', preferredName: 'Ada', onboardingComplete: true }));
    const denied = await page.evaluate(() => window.jarvis.execute('Open calculator'));
    assert.equal(denied.confirmation, undefined);
    await page.evaluate(() => window.jarvis.saveSettings({ allowApps: true }));
    const launched = await page.evaluate(() => window.jarvis.execute('Open calculator'));
    assert.equal(launched.confirmation, undefined);
    assert.match(launched.message, /Opened the approved app/);
    const offered = await page.evaluate(() => window.jarvis.execute('Open https://example.com'));
    assert.ok(offered.confirmation.id);
    await page.evaluate(id => window.jarvis.cancel(id), offered.confirmation.id);
    const echoedNavigation = await page.evaluate(async () => {
      const events = [];
      const unsubscribe = window.jarvis.onNavigate(event => events.push(event));
      await window.jarvis.setPanel('settings');
      await window.jarvis.getStatus();
      unsubscribe();
      return events;
    });
    assert.deepEqual(echoedNavigation, [], 'Renderer panel changes must not echo into the navigation listener');
    const settingsSize = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize());
    assert.deepEqual(settingsSize, [420, 620]);
    await page.evaluate(() => window.jarvis.setPanel('command'));
    const commandSize = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize());
    assert.deepEqual(commandSize, [360, 400]);
    await page.evaluate(() => window.jarvis.setPanel('listen'));
    const listenSize = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize());
    assert.deepEqual(listenSize, [140, 158]);
    await page.evaluate(() => window.jarvis.setPanel('none'));
    const windowState = await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      return { alwaysOnTop: win.isAlwaysOnTop(), visible: win.isVisible(), size: win.getSize() };
    });
    assert.equal(windowState.alwaysOnTop, true);
    assert.equal(windowState.visible, true);
    assert.deepEqual(windowState.size, [140, 158]);
    console.log('Windows Electron smoke passed: bridge, speech probe, local settings, policies, cancellation, and floating window.');
    console.log('Physical microphone and audible voice were not tested.');
  } finally {
    await app?.close();
    await fs.rm(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
