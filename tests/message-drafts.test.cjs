'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseMessageDraft } = require('../desktop/message-drafts.cjs');

test('opens a single unsent Gmail compose URL and labels the exact recipient', () => {
  const subject = 'Planning & schedule #1?';
  const body = 'Hello,\r\nAre we ready? &to=somebody@example.com';
  const result = parseMessageDraft(`Draft an email to Test+demo@example.com subject ${subject} message ${body}`);
  const url = new URL(result.action.url);
  assert.equal(result.action.type, 'openUrl');
  assert.equal(url.origin, 'https://mail.google.com');
  assert.equal(url.pathname, '/mail/');
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    view: 'cm', fs: '1', to: 'Test+demo@example.com', su: subject, body: body.replace('\r\n', '\n'),
  });
  assert.match(result.action.label, /Test\+demo@example\.com/);
  assert.match(result.message, /review it and send it yourself/i);
});

test('prepares a WhatsApp draft for an explicit international number', () => {
  const result = parseMessageDraft('Draft WhatsApp to +91 (98765) 43210 message Assalamualaikum & hello 👋');
  const url = new URL(result.action.url);
  assert.equal(result.action.type, 'openUrl');
  assert.equal(url.origin, 'https://wa.me');
  assert.equal(url.pathname, '/919876543210');
  assert.deepEqual(Object.fromEntries(url.searchParams), { text: 'Assalamualaikum & hello 👋' });
  assert.match(result.action.label, /\+919876543210/);
  assert.match(result.message, /review it and send it yourself/i);
});

test('malformed or ambiguous draft requests return usage, never an action', () => {
  for (const input of [
    'draft email', 'draft email to Ikram subject Test message Hello',
    'draft email to a@example.com,b@example.com subject Test message Hello',
    'draft email to a..b@example.com subject Test message Hello',
    'draft email to test@-example.com subject Test message Hello',
    'draft email to test@example.com subject Test\r\nBcc: bad@example.com message Hello',
    'draft WhatsApp to Ikram message Hello', 'draft WhatsApp to 9876543210 message Hello',
    'draft WhatsApp to +91987(6543210 message Hello',
    'draft WhatsApp to +01234567890 message Hello',
    'draft WhatsApp to +9112345678901234 message Hello',
  ]) {
    const result = parseMessageDraft(input);
    assert.equal(typeof result?.message, 'string', input);
    assert.equal(result?.action, undefined, input);
  }
});

test('rejects long compose URLs, long bodies, and embedded controls', () => {
  const urlTooLong = parseMessageDraft('draft WhatsApp to +919876543210 message ' + '💬'.repeat(300));
  assert.match(urlTooLong.message, /too long/i);
  assert.equal(urlTooLong.action, undefined);
  assert.equal(parseMessageDraft('draft email to a@b.co subject A message ' + 'a'.repeat(1001)).action, undefined);
  assert.equal(parseMessageDraft('draft email to a@b.co subject A message hi\u0000all').action, undefined);
  assert.equal(parseMessageDraft('draft email to a@b.co subject ' + 'a'.repeat(121) + ' message X').action, undefined);
});

test('does not claim unrelated commands or send commands', () => {
  assert.equal(parseMessageDraft('draft a paragraph about my studies'), null);
  assert.equal(parseMessageDraft('send WhatsApp to +919876543210 message Hello'), null);
  assert.equal(parseMessageDraft(null), null);
});
