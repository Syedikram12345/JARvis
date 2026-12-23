import { test, expect } from '@playwright/test';
const defaults = {
  color: '#9c92ff',
  voice: '',
  speechEngine: 'auto',
  neuralVoice: 'af_heart',
  rate: 0,
  volume: 0,
  alwaysOnTop: true,
  model: '',
  allowApps: true,
  allowWeb: true,
  allowClipboard: true,
  allowNotes: true,
  preferredName: 'Boss',
  onboardingComplete: true
};
test.beforeEach(async ({
  page
}) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('jarvis.preferences')) localStorage.setItem('jarvis.preferences', JSON.stringify({
      volume: 0, onboardingComplete: true, preferredName: 'Boss'
    }));
  });
});
test('minimal companion handles a typed command and explains browser limitations', async ({
  page
}) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/');
  await expect(page.locator('.jelly-button')).toBeVisible();
  await page.keyboard.press('Control+Shift+t');
  await page.getByRole('textbox', {
    name: 'Your command'
  }).fill('Open calculator');
  await page.getByRole('button', {
    name: 'Send command'
  }).click();
  await expect(page.locator('.response')).toContainText('Nothing was changed');
  await page.getByRole('textbox', {
    name: 'Your command'
  }).fill('What time is it?');
  await page.getByRole('button', {
    name: 'Send command'
  }).click();
  await expect(page.locator('.response')).not.toContainText('Nothing was changed');
  expect(errors).toEqual([]);
});
test('color and volume preferences persist and owner capabilities are disabled in browser', async ({
  page
}) => {
  await page.goto('/');
  await openSettings(page);
  await page.getByRole('button', {
    name: 'Jade color'
  }).click();
  await expect(page.getByRole('button', {
    name: 'Jade color'
  })).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await openSettings(page);
  await expect(page.getByRole('button', {
    name: 'Jade color'
  })).toHaveAttribute('aria-pressed', 'true');
  await page.locator('.panel-link').click();
  await expect(page.getByRole('heading', {
    name: 'Owner controls'
  })).toBeVisible();
  await expect(page.getByRole('switch', {
    name: 'Open supported applications'
  })).toBeDisabled();
  await expect(page.getByLabel('Installed Ollama model name')).toBeDisabled();
  await expect(page.locator('.owner-notice')).toContainText('not a remote admin service');
});
test('permission denial gives actionable microphone help', async ({
  page
}) => {
  await page.addInitScript(() => {
    window.SpeechRecognition = class {
      start() {
        queueMicrotask(() => this.onerror?.({
          error: 'not-allowed'
        }));
      }
      abort() {}
    };
  });
  await page.goto('/');
  await page.getByRole('button', {
    name: 'Start listening',
    exact: true
  }).click();
  await expect(page.locator('.jelly-button')).toHaveAttribute('title', /Microphone permission is blocked/);
  await expect(page.getByRole('region', { name: 'Conversation', exact: true })).toHaveCount(0);
  await page.keyboard.press('Control+Shift+t');
  await expect(page.getByRole('alert')).toContainText('Microphone permission is blocked');
  await page.getByRole('button', {
    name: 'Check microphone settings'
  }).click();
  await expect(page.getByRole('button', {
    name: 'Test microphone',
    exact: true
  })).toBeVisible();
});
test('microphone diagnostic releases the input on panel exit', async ({
  page
}) => {
  await page.addInitScript(() => {
    window.trackStopped = false;
    navigator.mediaDevices.getUserMedia = async () => ({
      getTracks: () => [{
        stop: () => {
          window.trackStopped = true;
        }
      }]
    });
    window.AudioContext = class {
      close() {
        return Promise.resolve();
      }
      createMediaStreamSource() {
        return {
          connect() {}
        };
      }
      createAnalyser() {
        return {
          getByteTimeDomainData(bytes) {
            bytes.fill(140);
          }
        };
      }
    };
  });
  await page.goto('/');
  await openSettings(page);
  await page.getByRole('button', {
    name: 'Test microphone',
    exact: true
  }).click();
  await expect(page.getByRole('meter')).not.toHaveAttribute('aria-valuenow', '0');
  await page.getByRole('button', {
    name: 'Back to companion'
  }).click();
  expect(await page.evaluate(() => window.trackStopped)).toBe(true);
});
test('voice recognizes a command and stops on spoken instruction', async ({
  page
}) => {
  await page.addInitScript(() => {
    window.SpeechRecognition = class {
      start() {
        window.recognition = this;
        this.onstart?.();
      }
      abort() {}
    };
  });
  await page.goto('/');
  await page.getByRole('button', {
    name: 'Start listening',
    exact: true
  }).click();
  await page.evaluate(() => window.recognition.onresult({
    results: [[{
      transcript: 'What time is it?'
    }]]
  }));
  await expect(page.locator('.response')).toHaveCount(0);
  await expect(page.locator('.jelly-button')).toBeVisible();
  await page.waitForTimeout(400);
  await page.evaluate(() => window.recognition.onresult({
    results: [[{
      transcript: 'Stop listening.'
    }]]
  }));
  await expect(page.locator('.response')).toHaveCount(0);
  await expect(page.getByRole('button', {
    name: 'Start listening',
    exact: true
  })).toBeVisible();
});
async function openSettings(page) {
  if (await page.evaluate(() => Boolean(window.jarvis))) await page.evaluate(() => window.navigateListener('settings'));
  else {
    await page.locator('.jelly-button').click({ button: 'right' });
    await page.getByRole('menuitem', { name: /^Settings/ }).click();
  }
}
async function desktopMock(page, initial = defaults, installerNameProvided = false) {
  await page.addInitScript(({ initial, installerNameProvided }) => {
    let settings = initial;
    window.calls = [];
    let localSetup = { available: true, state: 'idle', message: '' };
    window.jarvis = {
      getStatus: async () => ({
        desktop: true,
        settings,
        voices: [],
        speechAvailable: true,
        installerNameProvided
      }),
      saveSettings: async patch => {
        settings = {
          ...settings,
          ...patch
        };
        window.calls.push(['settings', patch]);
        return {
          settings,
          voices: []
        };
      },
      ...(initial.voiceCheckFeature ? {
        onVoiceCheckProgress: fn => { window.voiceCheckProgress = fn; return () => {}; },
        startVoiceCheck: async (target, id) => {
          window.calls.push(['voice check', target]);
          window.voiceCheckProgress({ id, state: 'listening' });
          return { id, target, heard: 'Hey Travis', matched: false, canSave: true };
        },
        saveVoiceCorrection: async () => {
          settings = { ...settings, voiceAliases: [{ phrase: 'hey travis', target: 'greeting' }] };
          return { settings, voices: [] };
        },
        removeVoiceCorrection: async () => {
          settings = { ...settings, voiceAliases: [] };
          return { settings, voices: [] };
        },
        markVoiceCheckDone: async () => ({ settings: { ...settings, voiceCheckDone: true }, voices: [] }),
        cancelVoiceCheck: async () => {},
      } : {}),
      ...(initial.setupFeature ? {
        localSetupStatus: async () => localSetup,
        startLocalSetup: async () => {
          window.calls.push(['local setup']);
          localSetup = { available: true, state: 'ready', message: 'Local AI and natural voice are ready.' };
          settings = { ...settings, model: 'qwen2.5:1.5b', speechEngine: 'neural', neuralVoice: 'am_michael', manageLocalServices: true };
          return localSetup;
        },
        cancelLocalSetup: async () => localSetup,
      } : {}),
      getAIStatus: async () => ({ chat: { available: true, models: ['qwen3:4b'], selectedModel: 'qwen3:4b' }, speech: { available: true, voices: ['af_heart', 'am_adam'] } }),
      clearConversation: async () => window.calls.push(['clearConversation']),
      cancelReply: async () => window.calls.push(['cancelReply']),
      setPanel: async () => {},
      beginDrag: async () => window.calls.push(['beginDrag']),
      endDrag: async () => window.calls.push(['endDrag']),
      showMenu: async () => window.calls.push(['showMenu']),
      onNavigate: listener => {
        window.navigateListener = listener;
        return () => {};
      },
      onReplyChunk: listener => { window.replyListener = listener; return () => {}; },
      onSpeech: listener => {
        window.speechListener = listener;
        return () => {};
      },
      startListening: async (mode) => {
        window.calls.push(['startListening', mode]);
        window.speechListener({
          type: 'ready'
        });
        return {
          ok: true
        };
      },
      stopListening: async () => {
        window.calls.push(['stopListening']);
      },
      stopSpeaking: async () => {},
      speak: async request => window.calls.push(['speak', request]),
      execute: async text => {
        window.calls.push(['execute', text]);
        return {
          message: 'Please approve opening calculator.',
          confirmation: {
            id: 'one',
            label: 'Open calculator'
          }
        };
      },
      confirm: async id => {
        window.calls.push(['confirm', id]);
        return {
          message: 'App opened.'
        };
      },
      cancel: async id => {
        window.calls.push(['cancel', id]);
        return {
          message: 'Action canceled.'
        };
      }
    };
  }, { initial, installerNameProvided });
}
test('voice replies and approvals stay on the jelly until chat is requested', async ({ page }, testInfo) => {
  await desktopMock(page, { ...defaults, volume: 80 });
  await page.setViewportSize({ width: 420, height: 620 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Start listening', exact: true }).click();
  await expect(page.locator('[role=status]')).toContainText('I’m listening');
  await page.evaluate(() => window.speechListener({ type: 'text', text: 'Open calculator' }));
  await expect.poll(() => page.evaluate(() => window.calls.filter(c => c[0] === 'speak').length)).toBe(1);
  await expect(page.locator('.confirmation')).toHaveCount(0);
  await expect(page.locator('.jelly-button')).toBeVisible();
  expect(await page.evaluate(() => window.calls.some(c => c[0] === 'confirm'))).toBe(false);
  expect(await page.evaluate(() => window.calls.find(c => c[0] === 'speak')[1].text)).toContain('Say confirm to approve, or cancel');
  await page.evaluate(() => window.speechListener({ type: 'text', text: 'cancel' }));
  await expect.poll(() => page.evaluate(() => window.calls.filter(c => c[0] === 'cancel').length)).toBe(1);
  await page.evaluate(() => window.speechListener({ type: 'text', text: 'Open calculator' }));
  await expect.poll(() => page.evaluate(() => window.calls.filter(c => c[0] === 'execute').length)).toBe(2);
  await page.evaluate(() => window.speechListener({ type: 'text', text: 'confirm' }));
  await expect.poll(() => page.evaluate(() => window.calls.filter(c => c[0] === 'confirm').length)).toBe(1);
  await expect(page.locator('.response')).toHaveCount(0);
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('voice-stays-jelly.png') });
  await page.evaluate(() => window.speechListener({ type: 'text', text: 'Hey Jarvis, open the chat box.' }));
  await expect(page.locator('.response')).toContainText('App opened');
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('chat-on-request.png') });
});
test('owner settings invoke the local validated settings bridge', async ({
  page
}) => {
  await desktopMock(page);
  await page.goto('/');
  await openSettings(page);
  await page.locator('.panel-link').click();
  await page.getByRole('switch', {
    name: 'Open supported applications'
  }).uncheck();
  expect(await page.evaluate(() => window.calls.find(c => c[0] === 'settings')[1])).toEqual({
    allowApps: false
  });
});
test('narrow view retains settings and has no horizontal overflow', async ({
  page
}) => {
  await page.setViewportSize({
    width: 390,
    height: 844
  });
  await page.goto('/');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await openSettings(page);
  await expect(page.getByRole('button', {
    name: 'Rose color'
  })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('desktop is transparent, keeps listening in the tray, and persists explicit mute', async ({ page }) => {
  await page.setViewportSize({ width: 140, height: 158 });
  await desktopMock(page);
  await page.goto('/');
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(page.locator('.preview-header')).toHaveCount(0);
  await expect(page.locator('.jelly-button')).not.toBeFocused();
  await page.screenshot({ path: '.hoplite/artifacts/jelly-native-renderer.png', omitBackground: true });
  await page.evaluate(() => window.navigateListener('listen'));
  await expect(page.locator('[role=status]')).toContainText('I’m listening');
  await page.evaluate(() => window.navigateListener('hide'));
  await expect(page.locator('[role=status]')).toContainText('I’m listening');
  await page.evaluate(() => window.navigateListener('listen'));
  await expect(page.locator('[role=status]')).toContainText('Microphone muted');
  await expect(page.locator('.jelly-space')).toHaveClass(/muted/);
  expect(await page.evaluate(() => window.calls.filter(c => c[0] === 'settings').at(-1)[1])).toEqual({ micEnabled: false });
});


test('first launch asks for a name once, then stays jelly-only', async ({ page }) => {
  await page.addInitScript(() => localStorage.removeItem('jarvis.preferences'));
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Welcome to JARVIS' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'Welcome to JARVIS' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Your name or nickname' }).fill('Alex');
  await page.getByRole('button', { name: 'Make yourself at home' }).click();
  await expect(page.locator('.jelly-button')).toBeVisible();
  await expect(page.locator('section')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('jarvis.preferences')).preferredName)).toBe('Alex');
});

test('installer name is prefilled and first launch does not default to a Windows greeting', async ({ page }) => {
  await desktopMock(page, { ...defaults, onboardingComplete: false, preferredName: 'Alex', volume: 80 }, true);
  await page.goto('/');
  await expect(page.getByRole('textbox', { name: 'Your name or nickname' })).toHaveValue('Alex');
  await page.getByRole('button', { name: 'Make yourself at home' }).click();
  await expect(page.locator('.jelly-button')).toBeVisible();
  expect(await page.evaluate(() => window.calls.some(c => c[0] === 'speak'))).toBe(false);
});

test('drag squishes the jelly without starting the microphone; right-click exposes controls', async ({ page }) => {
  await page.goto('/');
  const jelly = page.locator('.jelly-button');
  const before = await jelly.boundingBox();
  await page.mouse.move(before.x + 80, before.y + 90);
  await page.mouse.down();
  await page.mouse.move(before.x + 200, before.y + 140, { steps: 8 });
  await expect(page.locator('.jelly-space')).toHaveClass(/dragging/);
  await page.mouse.up();
  await expect(page.locator('.jelly-space')).not.toHaveClass(/dragging/);
  expect((await jelly.boundingBox()).x).toBeGreaterThan(before.x + 100);
  await expect(jelly).toHaveAccessibleName('Start listening');
  await jelly.click({ button: 'right' });
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('End');
  await expect(page.getByRole('menuitem', { name: 'Owner controls' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await page.reload();
  await expect(jelly).toBeVisible();
  await expect(page.getByRole('region', { name: 'Welcome to JARVIS' })).toHaveCount(0);
});

test('local AI and natural voice settings detect services, save choices, and clear memory', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 420, height: 620 });
  await desktopMock(page);
  await page.goto('/');
  await openSettings(page);
  await expect(page.getByText('AI ready · qwen3:4b')).toBeVisible();
  await page.getByLabel('Conversation model', { exact: true }).selectOption('qwen3:4b');
  await page.getByLabel('Voice quality').selectOption('neural');
  await page.getByLabel('Neural voice', { exact: true }).selectOption('am_adam');
  await page.getByRole('button', { name: 'New conversation', exact: true }).click();
  await expect(page.getByText('Conversation cleared.', { exact: true })).toBeVisible();
  await page.locator('.ai-settings').evaluate(el => { el.parentElement.scrollTop = el.offsetTop - el.parentElement.offsetTop; });
  await page.screenshot({ path: testInfo.outputPath('local-ai-settings.png') });
  const calls = await page.evaluate(() => window.calls);
  expect(calls).toContainEqual(['settings', { model: 'qwen3:4b' }]);
  expect(calls).toContainEqual(['settings', { speechEngine: 'neural' }]);
  expect(calls).toContainEqual(['settings', { neuralVoice: 'am_adam' }]);
  expect(calls).toContainEqual(['clearConversation']);
  await page.evaluate(() => { window.jarvis.getAIStatus = async () => ({ chat: { available: false, models: [], error: 'Start Ollama to chat.' }, speech: { available: false, voices: [] } }); });
  await page.getByRole('button', { name: 'Check connection', exact: true }).click();
  await expect(page.getByText('Start Ollama to chat.')).toBeVisible();
  await expect(page.getByText('Neural voice unavailable.', { exact: false })).toBeVisible();
  await page.getByText('Start Ollama to chat.').scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('local-services-offline.png') });
});

test('neural audio uses the selected volume and stops without leaving audio resources', async ({ page }) => {
  await desktopMock(page, { ...defaults, volume: 65, speakTypedReplies: true });
  await page.addInitScript(() => {
    window.audioPaused = 0; window.audioRevoked = 0;
    URL.createObjectURL = () => 'blob:voice-test';
    URL.revokeObjectURL = () => window.audioRevoked++;
    window.Audio = class {
      constructor() { window.currentAudio = this; }
      play() { return Promise.resolve(); }
      pause() { window.audioPaused++; }
    };
  });
  await page.goto('/');
  await expect(page.locator('.jelly-button')).toBeVisible();
  await page.evaluate(() => {
    window.jarvis.execute = async () => ({ message: 'Hello, how can I help?' });
    window.jarvis.speak = async () => ({ ok: true, audio: btoa('RIFF0000WAVE'), mimeType: 'audio/wav' });
    window.navigateListener('command');
  });
  await page.getByRole('textbox', { name: 'Your command' }).fill('Hello');
  await page.getByRole('button', { name: 'Send command' }).click();
  await expect.poll(() => page.evaluate(() => window.currentAudio?.volume)).toBe(0.65);
  await page.getByRole('button', { name: 'Stop reply', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.audioPaused)).toBe(1);
  expect(await page.evaluate(() => window.audioRevoked)).toBe(1);
  await expect(page.getByRole('button', { name: 'Stop reply', exact: true })).toHaveCount(0);
});

test('Escape cancels a pending AI reply and ignores late results', async ({ page }) => {
  await desktopMock(page);
  await page.goto('/');
  await expect(page.locator('.jelly-button')).toBeVisible();
  await page.evaluate(() => {
    window.jarvis.execute = () => new Promise(resolve => { window.resolveReply = resolve; });
    window.navigateListener('command');
  });
  await page.getByRole('textbox', { name: 'Your command' }).fill('Explain this');
  await page.getByRole('button', { name: 'Send command' }).click();
  await expect.poll(() => page.evaluate(() => Boolean(window.resolveReply))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.locator('.jelly-button')).toBeVisible();
  await page.evaluate(() => window.resolveReply({ message: 'Late result must not reopen the panel.' }));
  await expect(page.locator('.response')).toHaveCount(0);
  expect(await page.evaluate(() => window.calls.filter(c => c[0] === 'cancelReply').length)).toBeGreaterThan(0);
});

test('voice model errors stay compact and right-click opens their details', async ({ page }) => {
  await desktopMock(page, { ...defaults, volume: 80 });
  await page.goto('/');
  await page.evaluate(() => { window.jarvis.execute = async () => ({ message: 'Start Ollama and install a model, then check the connection in Settings.' }); });
  await page.getByRole('button', { name: 'Start listening', exact: true }).click();
  await page.evaluate(() => window.speechListener({ type: 'text', text: 'Explain space' }));
  await expect.poll(() => page.evaluate(() => window.calls.filter(c => c[0] === 'speak').length)).toBe(1);
  await expect(page.locator('.response')).toHaveCount(0);
  await page.evaluate(() => window.navigateListener('command'));
  await expect(page.locator('.response')).toContainText('Start Ollama');
});

test('browser right-click menu exposes chat only when requested', async ({ page }) => {
  await page.goto('/');
  await page.locator('.jelly-button').click({ button: 'right' });
  await page.getByRole('menuitem', { name: /Open chat/ }).click();
  await expect(page.getByRole('textbox', { name: 'Your command' })).toBeVisible();
});

test('an enabled Windows microphone starts automatically and a voice mute is saved', async ({ page }) => {
  await desktopMock(page, { ...defaults, micEnabled: true });
  await page.goto('/');
  await expect(page.getByRole('status')).toContainText('I’m listening');
  await page.evaluate(() => window.speechListener({ type: 'text', text: 'Jarvis, mute microphone' }));
  await expect(page.getByRole('status')).toContainText('Microphone muted');
  expect(await page.evaluate(() => window.calls.some(c => c[0] === 'settings' && c[1].micEnabled === false))).toBe(true);
});

test('one-shot push-to-talk temporarily listens without changing a saved mute', async ({ page }) => {
  await desktopMock(page, { ...defaults, micEnabled: false });
  await page.goto('/');
  await expect(page.getByRole('status')).toContainText('Microphone muted');
  await page.evaluate(() => window.navigateListener('push-to-talk'));
  await expect(page.getByRole('status')).toContainText('I’m listening');
  await page.evaluate(() => window.speechListener({ type: 'text', text: 'Open calculator' }));
  await expect(page.getByRole('button', { name: 'Confirm', exact: true })).toBeVisible();
  const calls = await page.evaluate(() => window.calls);
  expect(calls).toContainEqual(['startListening', 'once']);
  expect(calls.filter(c => c[0] === 'settings' && 'micEnabled' in c[1])).toHaveLength(0);
  await page.evaluate(() => window.navigateListener('none'));
  await expect(page.getByRole('status')).toContainText('Microphone muted');
});

test('the stop-only speech event interrupts a reply and restores normal listening', async ({ page }) => {
  await desktopMock(page, { ...defaults, micEnabled: true, bargeIn: true, volume: 80 });
  await page.goto('/');
  await expect(page.getByRole('status')).toContainText('I’m listening');
  await page.evaluate(() => {
    window.jarvis.startInterruptListener = async () => window.calls.push(['barge start']);
    window.jarvis.stopInterruptListener = async () => window.calls.push(['barge stop']);
    window.jarvis.speak = () => new Promise(resolve => { window.finishFakeSpeech = resolve; });
    window.jarvis.stopSpeaking = async () => { window.finishFakeSpeech?.({ ok: true, canceled: true }); };
    window.speechListener({ type: 'text', text: 'Open calculator' });
  });
  await expect.poll(() => page.evaluate(() => Boolean(window.finishFakeSpeech))).toBe(true);
  await page.evaluate(() => window.speechListener({ type: 'interrupt' }));
  await expect(page.getByRole('status')).toContainText('I’m listening');
  const calls = await page.evaluate(() => window.calls);
  expect(calls).toContainEqual(['barge start']);
  expect(calls).toContainEqual(['barge stop']);
});

test('first launch offers local setup but does not start it until asked', async ({ page }) => {
  await desktopMock(page, { ...defaults, onboardingComplete: false, setupFeature: true });
  await page.goto('/');
  const setup = page.getByRole('button', { name: 'Set up local AI and voice' });
  await expect(setup).toBeVisible();
  expect(await page.evaluate(() => window.calls.some(c => c[0] === 'local setup'))).toBe(false);
  await setup.click();
  await expect(page.getByRole('button', { name: 'Check local setup again' })).toBeVisible();
  expect(await page.evaluate(() => window.calls.filter(c => c[0] === 'local setup').length)).toBe(1);
});

test('a speech failure leaves the text answer readable', async ({ page }) => {
  await desktopMock(page, { ...defaults, volume: 80, speakTypedReplies: true });
  await page.goto('/');
  await page.evaluate(() => {
    window.jarvis.speak = async () => ({ ok: false, message: 'Kokoro could not speak.' });
    window.jarvis.execute = async () => ({ message: 'It is 3 PM.' });
    window.navigateListener('command');
  });
  await page.getByRole('textbox', { name: 'Your command' }).fill('What time is it?');
  await page.getByRole('button', { name: 'Send command' }).click();
  await expect(page.getByText('It is 3 PM.')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveText('Kokoro could not speak.');
});

test('shows streaming text and a private last-request receipt without speaking typed replies by default', async ({ page }) => {
  await desktopMock(page, { ...defaults, volume: 80 });
  await page.goto('/');
  await page.evaluate(() => {
    window.jarvis.execute = async (_text, _source, id) => {
      window.replyListener({ clientId: id, message: 'Light scatters' });
      return new Promise(resolve => { window.finishReply = resolve; });
    };
    window.navigateListener('command');
  });
  await page.getByRole('textbox', { name: 'Your command' }).fill('Why is the sky blue?');
  await page.getByRole('button', { name: 'Send command' }).click();
  await expect(page.locator('.response-stream')).toHaveText('Light scatters');
  await page.evaluate(() => window.finishReply({ message: 'Light scatters in the atmosphere.', receipt: { route: 'model', elapsedMs: 180, firstMs: 40 } }));
  await expect(page.getByText('Light scatters in the atmosphere.')).toBeVisible();
  await page.getByText('Last request', { exact: true }).click();
  await expect(page.getByText('Local AI', { exact: true })).toBeVisible();
  await expect(page.getByText('40 ms', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.calls.some(call => call[0] === 'speak'))).toBe(false);
});

test('jelly has a nonhuman face and exposes its listening state', async ({ page }) => {
  await desktopMock(page, { ...defaults, micEnabled: true });
  await page.goto('/');
  await expect(page.locator('.jelly-face .jelly-eye')).toHaveCount(2);
  await expect(page.locator('.jelly-face .jelly-mouth')).toHaveCount(1);
  await expect(page.getByRole('status')).toContainText('I’m listening');
  await expect(page.locator('.jelly-space')).toHaveClass(/listening/);
});

test('a misheard wake phrase asks to retry and never reaches Qwen', async ({ page }) => {
  await desktopMock(page, { ...defaults, micEnabled: true, volume: 0 });
  await page.goto('/');
  await expect(page.getByRole('status')).toContainText('I’m listening');
  await page.evaluate(() => window.speechListener({ type: 'text', text: 'Hey Thomas', mode: 'dictation', confidence: 0.43 }));
  await expect(page.locator('.jelly-button')).toHaveAttribute('title', /didn’t catch/);
  expect(await page.evaluate(() => window.calls.some(c => c[0] === 'execute'))).toBe(false);
  await page.evaluate(() => window.navigateListener('command'));
  await expect(page.getByText('Hey Thomas', { exact: true })).toBeVisible();
  await expect(page.getByText('Asked to retry; not sent to AI')).toBeVisible();
});

test('a recognized JARVIS greeting uses canonical text and does not show a Thinking label', async ({ page }) => {
  await desktopMock(page, { ...defaults, micEnabled: true, volume: 0 });
  await page.goto('/');
  await expect(page.getByRole('status')).toContainText('I’m listening');
  await page.evaluate(() => {
    window.jarvis.execute = (text) => {
      window.calls.push(['execute', text]);
      return new Promise(resolve => { window.finishSpeechTest = resolve; });
    };
    window.speechListener({ type: 'text', text: 'Hey Jervis', mode: 'command', confidence: 0.95 });
  });
  await expect.poll(() => page.evaluate(() => window.calls.some(c => c[0] === 'execute' && c[1] === 'Hey JARVIS'))).toBe(true);
  await expect(page.getByRole('status')).not.toContainText('Thinking');
  await page.evaluate(() => window.finishSpeechTest({ message: 'I’m here.', receipt: { route: 'local', elapsedMs: 4 } }));
});

test('first-run voice practice shows misheard text, saves explicitly, and does not execute practice', async ({ page }) => {
  await desktopMock(page, { ...defaults, onboardingComplete: false, voiceCheckFeature: true });
  await page.goto('/');
  const voiceCheck = page.getByRole('region', { name: 'Voice check' });
  await expect(voiceCheck).toBeVisible();
  await voiceCheck.getByRole('button', { name: 'Listen for this phrase' }).click();
  await expect(voiceCheck.getByText('“Hey Travis”')).toBeVisible();
  expect(await page.evaluate(() => window.calls.some(call => call[0] === 'execute'))).toBe(false);
  await voiceCheck.getByRole('button', { name: 'Save this correction' }).click();
  await expect(voiceCheck.getByText('Correction saved on this PC.')).toBeVisible();
  await voiceCheck.getByText('Saved speech corrections').click();
  await voiceCheck.getByRole('button', { name: 'Remove correction hey travis' }).click();
  await expect(voiceCheck.getByText('Correction removed.')).toBeVisible();
});

test('uses the web once, exposes source evidence, and chooses offline on the following requested turn', async ({ page }) => {
  await desktopMock(page);
  await page.goto('/');
  await page.evaluate(() => {
    window.jarvis.execute = async text => {
      window.calls.push(['execute', text]);
      if (text.startsWith('Look up ')) return {
        message: 'A source reported the change.', evidence: 'web-results', checkedAt: '2026-12-22T10:00:00Z',
        sources: [{ title: 'Official release note', url: 'https://example.com/release', snippet: 'The release was announced.' }],
        receipt: { route: 'web', elapsedMs: 100, firstMs: null }
      };
      return { message: 'I don’t know.', evidence: 'local-unverified', receipt: { route: 'model', elapsedMs: 100, firstMs: 15 } };
    };
    window.navigateListener('command');
  });
  const entry = page.getByRole('textbox', { name: 'Your command' });
  const send = page.getByRole('button', { name: 'Send command' });
  await entry.fill('Use the web this time');
  await send.click();
  await expect(page.getByText('Next question: web lookup.')).toBeVisible();
  await entry.fill('What changed?');
  await send.click();
  await expect(page.getByText('1. Official release note')).toBeVisible();
  await page.getByText('Why this answer?', { exact: true }).click();
  await expect(page.getByText(/not a guarantee/)).toBeVisible();
  expect(await page.evaluate(() => window.calls.some(c => c[0] === 'execute' && c[1] === 'Look up What changed?'))).toBe(true);
  await expect(page.getByText('Next question: web lookup.')).toHaveCount(0);

  await entry.fill('Stay offline');
  await send.click();
  await expect(page.getByText('Next question: offline only.')).toBeVisible();
  await entry.fill('Why did it change?');
  await send.click();
  await expect(page.getByText('I don’t know.', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.calls.some(c => c[0] === 'execute' && c[1] === 'Answer offline: Why did it change?'))).toBe(true);
});

test('online conversation repeats clips only between replies and stops on a spoken mute', async ({ page }) => {
  await desktopMock(page, { ...defaults, micEnabled: true, onlineSpeech: true, volume: 80 });
  await page.addInitScript(() => {
    // Deterministic audio test double: a few loud frames then quiet frames.
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
      getUserMedia: async () => {
        window.captures = (window.captures || 0) + 1;
        return { getTracks: () => [{ stop: () => { window.trackStops = (window.trackStops || 0) + 1; } }] };
      }
    } });
    window.AudioContext = class {
      resume() { return Promise.resolve(); }
      close() { return Promise.resolve(); }
      createMediaStreamSource() { return { connect() {} }; }
      createAnalyser() {
        let frames = 0;
        return { fftSize: 1024, getFloatTimeDomainData(data) { data.fill(++frames <= 5 ? .2 : 0); } };
      }
    };
    window.MediaRecorder = class {
      static isTypeSupported() { return true; }
      constructor() { this.state = 'inactive'; }
      start() { this.state = 'recording'; }
      stop() {
        if (this.state === 'inactive') return;
        this.state = 'inactive';
        queueMicrotask(() => {
          this.ondataavailable?.({ data: new Blob(['test clip']) });
          this.onstop?.();
        });
      }
    };
  });
  await page.goto('/');
  await page.evaluate(() => {
    let active = false, index = 0;
    window.jarvis.beginOnlineSession = async () => { active = true; window.navigateListener('online-session-start'); };
    window.jarvis.onlineSessionStatus = async () => ({ active });
    window.jarvis.cancelOnline = async () => { active = false; };
    window.jarvis.transcribeOnline = async () => ['Hey JARVIS', 'Open YouTube', 'Stop listening'][index++];
    window.jarvis.execute = async text => {
      window.calls.push(['execute', text]);
      return { message: text === 'Open YouTube' ? 'Opened the website.' : 'Hey! What can I do for you?', receipt: { route: 'local' } };
    };
    window.jarvis.speak = async request => {
      window.calls.push(['speak', request]);
      if (request.text.startsWith('Hey!')) await new Promise(resolve => { window.finishOnlineGreeting = resolve; });
      return { ok: true };
    };
    window.navigateListener('command');
  });
  await page.getByRole('button', { name: 'Start online conversation', exact: true }).click();
  await expect(page.getByText('ONLINE VOICE · ACTIVE')).toBeVisible();
  await expect.poll(() => page.evaluate(() => Boolean(window.finishOnlineGreeting))).toBe(true);
  expect(await page.evaluate(() => window.captures)).toBe(1);
  await page.evaluate(() => window.finishOnlineGreeting());
  await expect(page.getByText('Opened the website.', { exact: true })).toBeVisible();
  await expect(page.locator('.jelly-button [role=status]')).toContainText('Microphone muted');
  const calls = await page.evaluate(() => window.calls);
  expect(calls).toContainEqual(['execute', 'Hey JARVIS']);
  expect(calls).toContainEqual(['execute', 'Open YouTube']);
  expect(calls.some(c => c[0] === 'settings' && c[1].micEnabled === false)).toBe(true);
  expect(await page.evaluate(() => window.captures)).toBe(3);
});
