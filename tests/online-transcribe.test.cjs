'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createOnlineTranscriber } = require('../desktop/online-transcribe.cjs');
const clip = { key: 'test_fake_key', bytes: Uint8Array.of(1, 2, 3), mime: 'audio/webm;codecs=opus' };

test('uses only the fixed Groq endpoint and sends a bounded audio form', async () => {
  const worker = createOnlineTranscriber({ fetchImpl: async (url, init) => {
    assert.equal(url, 'https://api.groq.com/openai/v1/audio/transcriptions');
    assert.equal(init.redirect, 'error');
    assert.equal(init.body.get('model'), 'whisper-large-v3-turbo');
    assert.equal(init.body.get('file').size, 3);
    assert.equal(init.body.get('prompt'), null);
    return Response.json({ text: ' hello ' });
  } });
  assert.equal(await worker.transcribe(clip), 'hello');
});
test('rejects invalid clips without networking and bounds responses', async () => {
  let calls = 0;
  const worker = createOnlineTranscriber({ fetchImpl: async () => {
    calls++;
    return Response.json({ text: 'a'.repeat(20_000) });
  } });
  await assert.rejects(worker.transcribe({ ...clip, mime: 'audio/mp3' }), /Unsupported/);
  await assert.rejects(worker.transcribe({ ...clip, bytes: new Uint8Array(1024 * 1024 + 1) }), /under 1 MB/);
  assert.equal(calls, 0);
  await assert.rejects(worker.transcribe(clip), /response/);
});
test('cancels a pending request even if the transport stalls', async () => {
  const worker = createOnlineTranscriber({ fetchImpl: async () => new Promise(() => {}) });
  const pending = worker.transcribe(clip);
  worker.cancel();
  await assert.rejects(pending, /canceled/);
});
test('ignores segments classified confidently as silence', async () => {
  const worker = createOnlineTranscriber({ fetchImpl: async (_url, init) => {
    assert.equal(init.body.get('response_format'), 'verbose_json');
    return Response.json({ text: 'hallucination', segments: [{ no_speech_prob: 0.98 }] });
  } });
  assert.equal(await worker.transcribe(clip), '');
});
