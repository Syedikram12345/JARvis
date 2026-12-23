'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createOnlineSession } = require('../desktop/online-session.cjs');
test('session is never implicitly granted, and stop revokes an already claimed upload', () => {
  const s = createOnlineSession();
  assert.throws(() => s.claim(), /ended/);
  s.start(); const ticket = s.claim();
  assert.equal(s.valid(ticket), true);
  s.stop(); assert.equal(s.valid(ticket), false);
  s.start(); assert.equal(s.valid(ticket), false);
});
test('idle, absolute time and number of uploads independently bound each session', () => {
  let time = 0; const s = createOnlineSession({ now: () => time, durationMs: 100, idleMs: 40, maxClips: 2 });
  s.start(); time = 41; assert.throws(() => s.claim(), /ended/);
  s.start(); const one = s.claim(); time = 70; s.claim();
  assert.equal(s.canContinue(), false); assert.equal(s.valid(one), true);
  assert.throws(() => s.claim(), /ended/);
  s.start(); time = 105; s.claim(); time = 140; s.claim();
  time = 171; assert.equal(s.active(), false);
});
