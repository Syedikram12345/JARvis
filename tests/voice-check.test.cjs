'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { EventEmitter } = require('node:events');
const { safeAlias, sanitizeAliases, createVoiceCheck } = require('../desktop/voice-check.cjs');
const { makeSpeechEvent } = require('../desktop/backend.cjs');

test('voice check accepts one offline sample, exposes what it heard, and stops the worker', async () => {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stdout.setEncoding = () => {};
  child.kill = () => { child.killed = true; };
  const progress = [];
  const check = createVoiceCheck({ launch: () => child, readEvent: makeSpeechEvent, emit: v => progress.push(v) });
  const pending = check.start('greeting', 1);
  child.stdout.emit('data', '{"type":"ready","message":"ready","culture":"en-IN"}\n');
  child.stdout.emit('data', '{"type":"text","text":"Hey Travis","confidence":0.64}\n');
  assert.deepEqual(progress, [{ id: 1, state: 'listening', culture: 'en-IN' }]);
  assert.deepEqual(await pending, { id: 1, target: 'greeting', heard: 'Hey Travis', confidence: 0.64, matched: false, canSave: true });
  assert.equal(child.killed, true);
  assert.deepEqual(check.claim(1), { phrase: 'hey travis', target: 'greeting' });
  assert.throws(() => check.claim(1), /listen again/i);
});

test('learning cannot replace approvals, cancellation or an existing app-opening phrase', () => {
  for (const phrase of ['yes', 'Confirm', 'Jarvis cancel', 'Open YouTube', 'run terminal', 'delete this']) assert.equal(safeAlias(phrase, 'greeting'), '');
  assert.equal(safeAlias('Open my study stuff', 'study'), 'open my study stuff');
  assert.deepEqual(sanitizeAliases([{ phrase: 'Hey Travis', target: 'greeting' }]), [{ phrase: 'hey travis', target: 'greeting' }]);
  assert.throws(() => sanitizeAliases([{ phrase: 'hey travis', target: 'other' }]), /invalid/i);
  assert.throws(() => sanitizeAliases([{ phrase: 'hey travis', target: 'greeting' }, { phrase: 'Hey Travis', target: 'time' }]), /invalid/i);
});

test('canceling the voice check releases the offline mic process', async () => {
  const child = new EventEmitter();
  child.stdout = new EventEmitter(); child.stdout.setEncoding = () => {};
  child.kill = () => { child.killed = true; };
  const check = createVoiceCheck({ launch: () => child, readEvent: makeSpeechEvent });
  const pending = check.start('time', 21);
  check.cancel();
  await assert.rejects(pending, /canceled/i);
  assert.equal(child.killed, true);
});
