import { test, expect } from '@playwright/test';
const defaults = {
  color: '#9c92ff',
  voice: '',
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
  await expect(page.locator('.response')).toBeVisible();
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
async function desktopMock(page) {
  await page.addInitScript(initial => {
    let settings = initial;
    window.calls = [];
    window.jarvis = {
      getStatus: async () => ({
        desktop: true,
        settings,
        voices: [],
        speechAvailable: true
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
      setPanel: async () => {},
      beginDrag: async () => window.calls.push(['beginDrag']),
      endDrag: async () => window.calls.push(['endDrag']),
      showMenu: async () => window.calls.push(['showMenu']),
      onNavigate: listener => {
        window.navigateListener = listener;
        return () => {};
      },
      onSpeech: listener => {
        window.speechListener = listener;
        return () => {};
      },
      startListening: async () => {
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
      speak: async () => {},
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
  }, defaults);
}
test('local desktop voice uses native bridge and confirms side effects explicitly', async ({
  page
}) => {
  await desktopMock(page);
  await page.goto('/');
  await page.getByRole('button', {
    name: 'Start listening',
    exact: true
  }).click();
  await expect(page.locator('[role=status]')).toContainText('I’m listening');
  await page.evaluate(() => window.speechListener({
    type: 'text',
    text: 'Open calculator'
  }));
  await expect(page.locator('.confirmation')).toBeVisible();
  expect(await page.evaluate(() => window.calls.some(c => c[0] === 'confirm'))).toBe(false);
  await page.getByRole('button', {
    name: 'Cancel',
    exact: true
  }).click();
  await expect(page.locator('.response')).toContainText('Action canceled');
  await page.evaluate(() => window.speechListener({
    type: 'text',
    text: 'Open calculator'
  }));
  await page.getByRole('button', {
    name: 'Confirm',
    exact: true
  }).click();
  await expect(page.locator('.response')).toContainText('App opened');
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

test('desktop is transparent and tray listening enables the renderer', async ({ page }) => {
  await page.setViewportSize({ width: 330, height: 400 });
  await desktopMock(page);
  await page.goto('/');
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(page.locator('.preview-header')).toHaveCount(0);
  await page.screenshot({ path: '.hoplite/artifacts/jelly-native-renderer.png', omitBackground: true });
  await page.evaluate(() => window.navigateListener('listen'));
  await expect(page.locator('[role=status]')).toContainText('I’m listening');
  await page.evaluate(() => window.navigateListener('hide'));
  await expect(page.locator('[role=status]')).toContainText('Tap to talk');
});
