'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createCommandEngine, createConfirmationManager, isQuickLaunch } = require('../desktop/commands.cjs');

function noModelEngine(config = {}) {
  let hits = 0;
  const engine = createCommandEngine({
    platform: 'win32',
    now: () => new Date('2026-12-21T14:00:00.000Z'),
    extraCommands: async () => { hits++; return null; },
    chat: async () => { hits++; return null; },
    ...config,
  });
  return { engine, check: () => assert.equal(hits, 0, 'deterministic route reached async extra commands or the AI model') };
}

test('common voice phrasings answer locally without touching extra commands or Ollama', async () => {
  const { engine, check } = noModelEngine();
  for (const phrase of ['Could you tell me the time?', 'what’s the time right now', 'Hey, Jarvis, please tell me what time it is.']) {
    assert.match((await engine.execute(phrase, 'voice')).message, /^The time is /, phrase);
  }
  for (const phrase of ['hey Jarvis what’s the date', 'Can you tell me today’s date please?', 'what day is today']) {
    assert.match((await engine.execute(phrase, 'voice')).message, /^Today is /, phrase);
  }
  for (const phrase of ['Hi Jarvis!', 'yo Jarvis', 'Jarvis, good morning', 'hello there!']) {
    assert.equal((await engine.execute(phrase, 'voice')).message, "Hey! I'm here. What can I help you with?", phrase);
  }
  assert.equal((await engine.execute('Hey Jarvis, can you hear me?', 'voice')).message, 'I’m here. Go ahead.');
  assert.equal((await engine.execute('Could you show me system info, please?', 'voice')).message, 'This app is running on Windows.');
  check();
});

test('exact safe launches are minted locally and other launches remain gated', async () => {
  const { engine, check } = noModelEngine();
  const website = await engine.execute('Please open up YouTube for me!', 'voice');
  assert.deepEqual(website.action, { type: 'openUrl', url: 'https://www.youtube.com', label: 'Open www.youtube.com' });
  assert.match(website.message, /^Opening/);
  assert.equal(isQuickLaunch(website.action), true);
  assert.equal(isQuickLaunch({ ...website.action }), false, 'action properties are not an approval');
  assert.equal(website.confirmation, undefined);
  const app = await engine.execute('Could you please launch the calculator, please?', 'voice');
  assert.equal(app.action.app, 'calculator');
  assert.equal(isQuickLaunch(app.action), true);
  assert.equal(Object.isFrozen(app.action), true);
  for (const phrase of ['Open https://www.youtube.com/watch?v=123', 'Open Gmail', 'Open WhatsApp', 'Open Task Manager', 'Search YouTube for accounts']) {
    const gated = await engine.execute(phrase, 'voice');
    assert.ok(gated.action, phrase);
    assert.equal(isQuickLaunch(gated.action), false, phrase);
    assert.match(gated.message, /after you confirm/, phrase);
  }
  const confirmation = createConfirmationManager();
  let runs = 0;
  const offer = confirmation.offer(app.action, app.action.label);
  assert.equal(runs, 0);
  const result = await confirmation.confirm(offer.id, async action => { runs++; return action.app; });
  assert.equal(result.message, 'calculator');
  assert.equal(runs, 1);
  check();
});

test('refuses unusual schemes and unsupported execution without consulting the model', async () => {
  const { engine, check } = noModelEngine();
  for (const phrase of ['please open up javascript:alert(1)', 'would you open https://localhost for me', 'please open up setup.exe', 'open PowerShell']) {
    const result = await engine.execute(phrase, 'voice');
    assert.equal(result.action, undefined, phrase);
    assert.match(result.message, /approved apps or public HTTPS websites/, phrase);
  }
  assert.match((await engine.execute('could you run this script for me')).message, /can’t run shell commands/);
  assert.match((await engine.execute('confirm', 'voice')).message, /no action waiting/);
  assert.match((await engine.execute('never mind', 'voice')).message, /No action is pending/);
  check();
});

test('side effects in payload text, historical queries, and unknown wording retain their distinct paths', async () => {
  const seen = [];
  const notes = [];
  const options = { onSentence() {}, requestId: 'unique' };
  const engine = createCommandEngine({
    saveNote: async note => notes.push(note),
    extraCommands: async text => text === 'open result 1' ? { message: 'The chosen local result.' } : null,
    chat: async (text, source, requestOptions) => { seen.push({ text, source, requestOptions }); return null; },
  });
  assert.equal((await engine.execute('Jarvis, take a note please open YouTube for me')).action, undefined);
  assert.deepEqual(notes, ['please open YouTube for me']);
  assert.match((await engine.execute('open result 1')).message, /chosen local result/);
  assert.equal((await engine.execute('please open YouTube and Calculator')).action, undefined);
  assert.match((await engine.execute("Jarvis, what is the date of Diwali next year?", 'voice', options)).message, /didn’t recognize/);
  assert.deepEqual(seen.map(x => x.text), ['please open YouTube and Calculator', 'what is the date of Diwali next year?']);
  assert.equal(seen[1].source, 'voice');
  assert.strictEqual(seen[1].requestOptions, options);
});

test('a model, arbitrary web request, clipboard or draft cannot manufacture a direct launch', async () => {
  const action = { type: 'openUrl', url: 'https://www.youtube.com', label: 'Open www.youtube.com', quickLaunch: true };
  const engine = createCommandEngine({ chat: async () => ({ message: 'I can do that.', action }) });
  const response = await engine.execute('Could I watch a video later?');
  assert.equal(isQuickLaunch(response.action), false);
  for (const phrase of ['Copy something private', 'Draft email to demo@example.com subject Test message Hello', 'Open https://example.com']) {
    const gated = await engine.execute(phrase);
    assert.ok(gated.action, phrase);
    assert.equal(isQuickLaunch(gated.action), false, phrase);
  }
});
