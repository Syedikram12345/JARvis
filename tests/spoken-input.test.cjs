'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const modulePromise = import('../src/spoken-input.js');

test('normalizes anchored nickname transcripts but never rewrites full requests', async () => {
  const { evaluateSpokenInput } = await modulePromise;
  for (const text of ['hey Jervis', 'Hey, Jar vice!', 'hi jarvis', 'Jar vis.']) {
    assert.equal(evaluateSpokenInput({ text, mode: 'command', confidence: 0.8 }).text, 'Hey JARVIS');
  }
  assert.equal(evaluateSpokenInput({ text: 'Hey JARVIS', mode: 'command', confidence: 0.60 }).text, 'Hey JARVIS');
  assert.equal(evaluateSpokenInput({ text: 'Hey JARVIS', mode: 'dictation', confidence: 0.60 }).kind, 'retry');
  for (const text of ['Hey Jar vice open YouTube', 'I heard someone say hi Jarvis', 'Hey how are you?', 'Could you please tell me the time?']) {
    assert.equal(evaluateSpokenInput({ text, mode: 'dictation', confidence: 0.95 }).text, text);
  }
});

test('rejects uncertain confirmations, local actions, and low-confidence fragments', async () => {
  const { evaluateSpokenInput } = await modulePromise;
  for (const text of ['yes', 'confirm', 'could you open YouTube', 'Jarvis, copy this', 'please remind me tomorrow']) {
    assert.equal(evaluateSpokenInput({ text, mode: 'dictation', confidence: 0.79 }).kind, 'retry');
  }
  assert.equal(evaluateSpokenInput({ text: 'yes', mode: 'command', confidence: 0.88 }).kind, 'accept');
  assert.equal(evaluateSpokenInput({ text: 'Hey Jar vice', confidence: 0.65 }).kind, 'retry');
  assert.equal(evaluateSpokenInput({ text: 'Tell me about Kashmir', confidence: 0.58 }).kind, 'retry');
});

test('filters misheard opening lines and preserves the transcript for feedback', async () => {
  const { evaluateSpokenInput } = await modulePromise;
  assert.deepEqual(evaluateSpokenInput({ text: 'hey Travis', heard: 'Hey TRAVIS.', confidence: 0.9 }), {
    kind: 'retry', text: '', heard: 'Hey TRAVIS.', confidence: 0.9, reason: 'unclear-greeting',
  });
  assert.equal(evaluateSpokenInput({ text: 'hello there' }).kind, 'accept');
  assert.equal(evaluateSpokenInput({ text: 'hello Arjun' }).kind, 'retry');
  assert.equal(evaluateSpokenInput({ text: '  ' }).kind, 'ignore');
});

test('supports older recordings and fails closed on malformed confidence', async () => {
  const { evaluateSpokenInput } = await modulePromise;
  assert.equal(evaluateSpokenInput({ text: 'Open  YouTube!' }).text, 'Open YouTube!');
  for (const confidence of [-1, 2, NaN, '0.99', null]) {
    assert.equal(evaluateSpokenInput({ text: 'confirm', confidence }).kind, 'retry');
  }
});

test('a saved correction matches exactly and retains ordinary confidence gates', async () => {
  const { evaluateSpokenInput } = await modulePromise;
  const mappings = [{ phrase: 'hey travis', target: 'greeting' }, { phrase: 'open my study stuff', target: 'study' }];
  assert.equal(evaluateSpokenInput({ text: 'Hey Travis!', confidence: 0.56 }, mappings).text, 'Hey JARVIS');
  assert.equal(evaluateSpokenInput({ text: 'Hey Traviss', confidence: 0.56 }, mappings).kind, 'retry');
  assert.equal(evaluateSpokenInput({ text: 'Open my study stuff', confidence: 0.70 }, mappings).kind, 'retry');
  assert.equal(evaluateSpokenInput({ text: 'Open my study stuff', confidence: 0.95 }, mappings).text, 'Start exam prep');
});
