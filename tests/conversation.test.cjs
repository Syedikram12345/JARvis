'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createConversation, OLLAMA_BASE } = require('../desktop/conversation.cjs');

const json = value => new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } });
const tags = models => json({ models: models.map(name => ({ name })) });
const answer = (message, action = null) => json({ message: { content: JSON.stringify({ message, action }) } });

test('discovers installed models without pulling and uses natural contextual chat', async () => {
  const calls = [];
  const assistant = createConversation({
    now: () => new Date('2026-12-20T10:00:00Z'),
    fetchImpl: async (url, options = {}) => {
      calls.push({ url, options });
      assert.equal(options.redirect, 'error');
      if (url.endsWith('/api/tags')) return tags(['small:latest', 'other:latest']);
      return answer('I’m doing well, thanks! How are you?');
    },
  });

  assert.deepEqual(await assistant.status({}), {
    available: true,
    models: ['small:latest', 'other:latest'],
    selectedModel: 'small:latest',
  });
  assert.deepEqual(await assistant.chat('How are you?', { preferredName: 'Sam' }), {
    message: 'I’m doing well, thanks! How are you?',
  });
  const chatCall = calls.find(call => call.url.endsWith('/api/chat'));
  const body = JSON.parse(chatCall.options.body);
  assert.equal(chatCall.url, `${OLLAMA_BASE}/api/chat`);
  assert.equal(body.model, 'small:latest');
  assert.equal(body.stream, false);
  assert.match(body.messages[0].content, /Sam/);
  assert.match(body.messages[0].content, /2026/);
  assert.match(body.messages[0].content, /shell commands/);
  assert.deepEqual(body.messages.slice(-1), [{ role: 'user', content: 'How are you?' }]);
  await assistant.chat('And what did I ask?', { preferredName: 'Sam' });
  const nextBody = JSON.parse(calls.filter(call => call.url.endsWith('/api/chat'))[1].options.body);
  assert.deepEqual(nextBody.messages.slice(-3, -1), [
    { role: 'user', content: 'How are you?' },
    { role: 'assistant', content: 'I’m doing well, thanks! How are you?' },
  ]);
  assert.equal(calls.filter(call => call.url.endsWith('/api/tags')).length, 3);
});

test('returns clear service and missing-model errors from status and chat', async () => {
  const offline = createConversation({ fetchImpl: async () => { throw new TypeError('fetch failed'); } });
  const status = await offline.status({});
  assert.equal(status.available, false);
  assert.match(status.error, /Ollama is unavailable/);

  const empty = createConversation({ fetchImpl: async () => tags([]) });
  const emptyStatus = await empty.status({});
  assert.equal(emptyStatus.available, true);
  assert.equal(emptyStatus.selectedModel, '');
  assert.match(emptyStatus.error, /No local Ollama models/);
  await assert.rejects(empty.chat('Hello'), /No local Ollama models/);

  const absent = createConversation({ fetchImpl: async () => tags(['installed']) });
  const selectedStatus = await absent.status({ model: 'missing' });
  assert.equal(selectedStatus.selectedModel, 'missing');
  assert.match(selectedStatus.error, /not installed/);
});

test('distinguishes a missing model from an unavailable local service', async () => {
  const missing = createConversation({
    fetchImpl: async () => new Response(JSON.stringify({ error: "model 'missing:latest' not found, try pulling it first" }), { status: 404 }),
  });
  await assert.rejects(missing.chat('Hi', { model: 'missing:latest' }), /selected local model is not installed.*settings/);

  const serviceError = createConversation({
    fetchImpl: async () => new Response(JSON.stringify({ error: 'model loading failed' }), { status: 503 }),
  });
  await assert.rejects(serviceError.chat('Hi', { model: 'installed' }), /HTTP 503: model loading failed/);
});

test('returns only validated bounded actions and records the real confirmation outcome', async () => {
  const responses = [
    { message: 'I can open that site.', action: { type: 'openUrl', url: 'https://example.com/path' } },
    { message: 'Done, copied.', action: { type: 'runShell', text: 'whoami' } },
  ];
  const requests = [];
  const assistant = createConversation({ fetchImpl: async (url, options) => {
    requests.push({ url, options });
    return answerPayload(responses.shift());
  } });

  assert.deepEqual(await assistant.chat('Open example.com', { model: 'installed' }), {
    message: 'I can open that site.',
    action: { type: 'openUrl', url: 'https://example.com/path', label: 'Open example.com' },
  });
  assert.equal(assistant.recordOutcome('Opening the website needs your confirmation.'), true);
  await assert.rejects(assistant.chat('Copy the secret', { model: 'installed' }), /unsupported action/);
  const body = JSON.parse(requests[1].options.body);
  assert.deepEqual(body.messages.slice(1, 3), [
    { role: 'user', content: 'Open example.com' },
    { role: 'assistant', content: 'Opening the website needs your confirmation.' },
  ]);
});

test('uses internal text editor ID and creates bounded trusted labels for copy and notes', async () => {
  const responses = [
    { message: 'Opening the editor.', action: { type: 'openApp', app: 'text editor' } },
    { message: 'Ready to copy.', action: { type: 'copy', text: '  a   useful   snippet  ' } },
    { message: 'Ready to save.', action: { type: 'saveNote', text: 'x'.repeat(300) } },
  ];
  const assistant = createConversation({ fetchImpl: async () => answerPayload(responses.shift()) });
  assert.deepEqual((await assistant.chat('Open text editor', { model: 'installed' })).action, {
    type: 'openApp', app: 'textEditor', label: 'Open text editor',
  });
  assert.deepEqual((await assistant.chat('Copy this', { model: 'installed' })).action, {
    type: 'copy', text: '  a   useful   snippet  ', label: 'Copy: “a useful snippet”',
  });
  const note = (await assistant.chat('Save this', { model: 'installed' })).action;
  assert.equal(note.label.slice(0, 13), 'Save note: “x');
  assert.ok(note.label.length < 120);
  assert.equal(note.text.length, 300);
});

test('rejects unsafe URLs, malformed actions, disabled permissions and oversized content', async t => {
  const cases = [
    [{ type: 'openUrl', url: 'http://example.com' }, {}, /invalid or unavailable website/],
    [{ type: 'openUrl', url: 'https://127.0.0.1' }, {}, /invalid or unavailable website/],
    [{ type: 'openApp', app: 'terminal' }, {}, /invalid or unavailable app/],
    [{ type: 'openApp', app: 'calculator' }, { allowApps: false }, /invalid or unavailable app/],
    [{ type: 'copy', text: 'x'.repeat(2001) }, {}, /invalid or unavailable copy/],
    [{ type: 'saveNote', text: 'x'.repeat(4001) }, {}, /invalid or unavailable note/],
    [{ type: 'saveNote', text: 'note', extra: true }, {}, /invalid or unavailable note/],
  ];
  for (const [action, settings, expected] of cases) {
    await t.test(action.type + (settings.allowApps === false ? ' disabled' : ''), async () => {
      const assistant = createConversation({ fetchImpl: async () => answer('Okay.', action) });
      await assert.rejects(assistant.chat('Do it', { model: 'installed', ...settings }), expected);
    });
  }
});

test('clear/reset and settings changes abort stale requests and prevent history repopulation', async () => {
  let requestStarted;
  const started = new Promise(resolve => { requestStarted = resolve; });
  const assistant = createConversation({ fetchImpl: (url, options) => new Promise((resolve, reject) => {
    if (url.endsWith('/api/tags')) return resolve(tags(['installed']));
    requestStarted();
    options.signal.addEventListener('abort', () => reject(options.signal.reason || new Error('aborted')), { once: true });
  }) });

  const stale = assistant.chat('old question', { model: 'installed' });
  await started;
  assistant.reset();
  await assert.rejects(stale, /reset or settings changed/);
  const freshRequest = assistant.chat('new question', { model: 'installed' });
  await started;
  assistant.reset();
  await assert.rejects(freshRequest, /reset or settings changed/);
});

test('cancel aborts active and queued replies while preserving prior history', async () => {
  let firstStarted;
  const started = new Promise(resolve => { firstStarted = resolve; });
  let calls = 0;
  const bodies = [];
  const assistant = createConversation({ fetchImpl: (url, options) => {
    if (url.endsWith('/api/tags')) return Promise.resolve(tags(['installed']));
    const body = JSON.parse(options.body);
    bodies.push(body);
    if (++calls === 1) return Promise.resolve(answer('Previous reply.'));
    if (calls === 2) return new Promise((resolve, reject) => {
      firstStarted();
      options.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    });
    return Promise.resolve(answer('Later fresh reply.'));
  } });

  await assistant.chat('Remember this', { model: 'installed' });
  const pending = assistant.chat('Stop this reply', { model: 'installed' });
  await started;
  const queued = assistant.chat('Do not send this queued reply', { model: 'installed' });
  assistant.cancel();
  await assert.rejects(pending, /reset or settings changed/);
  await assert.rejects(queued, /reset or settings changed/);
  assert.equal(calls, 2);

  await assistant.chat('Continue after stop', { model: 'installed' });
  await assistant.chat('What did we discuss?', { model: 'installed' });
  const context = bodies.at(-1).messages;
  assert.ok(context.some(message => message.content === 'Remember this'));
  assert.ok(context.some(message => message.content === 'Previous reply.'));
  assert.ok(context.every(message => !message.content.includes('Stop this reply')));
  assert.ok(context.every(message => !message.content.includes('Do not send this queued reply')));
});

test('changing settings cancels the prior generation before the next reply', async () => {
  let firstStarted;
  const started = new Promise(resolve => { firstStarted = resolve; });
  const assistant = createConversation({ fetchImpl: (url, options) => {
    if (url.endsWith('/api/tags')) return Promise.resolve(tags(['installed']));
    const body = JSON.parse(options.body);
    if (body.model === 'first') return new Promise((resolve, reject) => {
      firstStarted();
      options.signal.addEventListener('abort', () => reject(new Error('request aborted')), { once: true });
    });
    return Promise.resolve(answer('Fresh reply.'));
  } });

  const oldReply = assistant.chat('old', { model: 'first' });
  await started;
  const newReply = assistant.chat('new', { model: 'second' });
  await assert.rejects(oldReply, /reset or settings changed/);
  assert.deepEqual(await newReply, { message: 'Fresh reply.' });
});

test('times out non-responsive requests and rejects oversized model responses', async () => {
  const hanging = createConversation({ timeoutMs: 5, fetchImpl: async () => new Promise(() => {}) });
  await assert.rejects(hanging.chat('Hello', { model: 'installed' }), /timed out/);

  const oversized = createConversation({ fetchImpl: async () => new Response(' '.repeat(128 * 1024 + 1), { status: 200 }) });
  await assert.rejects(oversized.chat('Hello', { model: 'installed' }), /response was too large/);
});

test('serializes requests and keeps history within the turn bound', async () => {
  let count = 0;
  let active = 0;
  let maxActive = 0;
  const assistant = createConversation({ fetchImpl: async () => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    await new Promise(resolve => setTimeout(resolve, 1));
    active -= 1;
    return answer(`reply ${++count}`);
  } });
  await Promise.all(Array.from({ length: 15 }, (_, index) => assistant.chat(`question ${index}`, { model: 'installed' })));
  assert.equal(maxActive, 1);
  assert.equal(count, 15);
  const final = await assistant.chat('last', { model: 'installed' });
  assert.equal(final.message, 'reply 16');
});

function answerPayload(value) {
  return json({ message: { content: JSON.stringify(value) } });
}

test('speaks briefly in voice mode but keeps the same context in typed mode', async () => {
  const requests = [];
  const assistant = createConversation({ fetchImpl: async (url, init) => {
    requests.push(JSON.parse(init.body));
    return answer('That sounds good.');
  } });
  const settings = { model: 'installed' };
  await assistant.chat('Explain dark matter.', settings, 'voice');
  await assistant.chat('Now add examples.', settings, 'typed');
  assert.match(requests[0].messages[0].content, /live spoken conversation/);
  assert.match(requests[1].messages[0].content, /user typed/);
  assert.ok(requests[0].options.num_predict < requests[1].options.num_predict);
  assert.equal(requests[0].options.num_ctx, 4096);
  assert.equal(requests[1].messages[1].content, 'Explain dark matter.');
});

test('fast plain replies stream fixed local text with no action schema or thinking output', async () => {
  const chunks = [], requests = [];
  const stream = () => new Response([
    JSON.stringify({ message: { thinking: 'private', content: 'It is ' }, done: false }),
    JSON.stringify({ message: { content: 'blue.' }, done: false }),
    JSON.stringify({ done: true }),
  ].join('\n') + '\n', { headers: { 'content-type': 'application/x-ndjson' } });
  const assistant = createConversation({ fetchImpl: async (url, init) => {
    requests.push({ url, body: init.body && JSON.parse(init.body) });
    return url.endsWith('/api/tags') ? tags(['larger:latest', 'qwen2.5:1.5b']) : stream();
  } });
  assert.deepEqual(await assistant.chat('What color is it?', {}, 'voice', { plain: true, onChunk: piece => chunks.push(piece) }),
    { message: 'It is blue.', handling: 'model' });
  assert.deepEqual(chunks, ['It is ', 'It is blue.']);
  const params = requests[1].body;
  assert.equal(params.model, 'qwen2.5:1.5b');
  assert.equal(params.stream, true);
  assert.equal(params.think, false);
  assert.equal(params.format, undefined);
  assert.equal(params.options.num_predict, 96);
  assert.match(params.messages[0].content, /one or two short spoken sentences/);
  await assistant.chat('Explain in detail.', {}, 'typed', { plain: true });
  assert.equal(requests.filter(req => req.url.endsWith('/api/tags')).length, 1);
  assert.equal(requests[2].body.options.num_predict, 576);
  assert.ok(requests[2].body.messages.some(m => m.content === 'It is blue.'));
});

test('an incomplete Ollama stream does not become a completed reply', async () => {
  const assistant = createConversation({ fetchImpl: async () =>
    new Response(JSON.stringify({ message: { content: 'Partial' }, done: false }) + '\n') });
  await assert.rejects(assistant.chat('Question', { model: 'installed' }, 'voice', { plain: true }), /did not finish/);
});
