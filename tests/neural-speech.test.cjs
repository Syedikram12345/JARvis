'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createNeuralSpeech } = require('../desktop/neural-speech.cjs');

function wavResponse({ contentType = 'audio/wav', bytes = wavBytes(), headers = {} } = {}) {
  return new Response(bytes, {
    headers: { 'content-type': contentType, ...headers },
  });
}

function wavBytes(size = 16) {
  const bytes = Buffer.alloc(size);
  bytes.write('RIFF', 0, 'ascii');
  bytes.write('WAVE', 8, 'ascii');
  return bytes;
}

test('synthesizes WAV with fixed local endpoint and Kokoro request shape', async () => {
  let request;
  const speech = createNeuralSpeech({
    fetchImpl: async (url, init) => {
      request = { url, init };
      return wavResponse();
    },
  });

  const result = await speech.synthesize({ text: 'Hello', rate: 4 });
  assert.deepEqual(result, { ok: true, audio: wavBytes().toString('base64'), mimeType: 'audio/wav' });
  assert.equal(request.url, 'http://127.0.0.1:8880/v1/audio/speech');
  assert.equal(request.init.redirect, 'error');
  assert.deepEqual(JSON.parse(request.init.body), {
    model: 'kokoro', input: 'Hello', voice: 'af_heart', response_format: 'wav', speed: 1.2, stream: false,
  });
});

test('reports available voices from the fixed local service', async () => {
  let request;
  const speech = createNeuralSpeech({
    fetchImpl: async (url, init) => {
      request = { url, init };
      return new Response(JSON.stringify({ voices: ['af_heart', 'am_adam'] }), {
        headers: { 'content-type': 'application/json' },
      });
    },
  });

  assert.deepEqual(await speech.status(), { available: true, voices: ['af_heart', 'am_adam'] });
  assert.equal(request.url, 'http://127.0.0.1:8880/v1/audio/voices');
  assert.equal(request.init.method, 'GET');
});

test('status returns a safe error without exposing response bodies', async () => {
  const speech = createNeuralSpeech({
    fetchImpl: async () => new Response('private diagnostic details', { status: 503 }),
  });
  const result = await speech.status();
  assert.equal(result.available, false);
  assert.deepEqual(result.voices, []);
  assert.match(result.error, /HTTP 503/);
  assert.doesNotMatch(result.error, /private diagnostic/);
});

test('rejects invalid text, voice IDs, and rates before making requests', async () => {
  let calls = 0;
  const speech = createNeuralSpeech({ fetchImpl: async () => { calls += 1; return wavResponse(); } });
  await assert.rejects(speech.synthesize({ text: '' }), /text must/);
  await assert.rejects(speech.synthesize({ text: 'x'.repeat(2001) }), /text must/);
  await assert.rejects(speech.synthesize({ text: 'ok', voice: 'bad voice' }), /voice must/);
  await assert.rejects(speech.synthesize({ text: 'ok', voice: 'v'.repeat(81) }), /voice must/);
  await assert.rejects(speech.synthesize({ text: 'ok', rate: 11 }), /rate must/);
  await assert.rejects(speech.synthesize({ text: 'ok', rate: 1.5 }), /rate must/);
  assert.equal(calls, 0);
});

test('cancels an in-flight request', async () => {
  let started;
  const startedPromise = new Promise(resolve => { started = resolve; });
  const speech = createNeuralSpeech({
    fetchImpl: (_url, { signal }) => new Promise((resolve, reject) => {
      started();
      signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    }),
    timeoutMs: 1000,
  });
  const pending = speech.synthesize({ text: 'cancel me' });
  await startedPromise;
  speech.cancel();
  await assert.rejects(pending, { name: 'AbortError', message: 'Request cancelled' });
});

test('times out requests even when a fetch implementation ignores abort', async () => {
  const speech = createNeuralSpeech({
    fetchImpl: () => new Promise(() => {}),
    timeoutMs: 20,
  });
  await assert.rejects(speech.synthesize({ text: 'wait' }), /timed out/i);
});

test('enforces a streamed response size limit', async () => {
  const first = wavBytes(16);
  const second = Buffer.alloc(8);
  const speech = createNeuralSpeech({
    fetchImpl: async () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(first);
        controller.enqueue(second);
        controller.close();
      },
    }), { headers: { 'content-type': 'audio/wav' } }),
    maxResponseBytes: 20,
  });
  await assert.rejects(speech.synthesize({ text: 'large' }), /size limit/i);
});

test('rejects non-WAV content types and malformed WAV headers', async () => {
  const wrongType = createNeuralSpeech({
    fetchImpl: async () => wavResponse({ contentType: 'application/octet-stream' }),
  });
  await assert.rejects(wrongType.synthesize({ text: 'nope' }), /content type/i);

  const malformed = wavBytes();
  malformed.write('NOPE', 0, 'ascii');
  const badWav = createNeuralSpeech({ fetchImpl: async () => wavResponse({ bytes: malformed }) });
  await assert.rejects(badWav.synthesize({ text: 'nope' }), /invalid WAV/i);
});

test('rejects HTTP failures without leaking response body text', async () => {
  const speech = createNeuralSpeech({
    fetchImpl: async () => new Response('secret error payload', { status: 500 }),
  });
  await assert.rejects(speech.synthesize({ text: 'failure' }), error => {
    assert.match(error.message, /HTTP 500/);
    assert.doesNotMatch(error.message, /secret error payload/);
    return true;
  });
});

test('automatic voice uses a shorter deadline without weakening explicit neural mode', async () => {
  const fetchImpl = async () => new Promise(resolve => setTimeout(() => resolve(wavResponse()), 35));
  const speech = createNeuralSpeech({ fetchImpl, fastTimeoutMs: 5, timeoutMs: 500 });
  await assert.rejects(speech.synthesize({ text: 'Fast automatic voice', fast: true }), /timed out/);
  assert.equal((await speech.synthesize({ text: 'Explicit neural voice' })).ok, true);
});
