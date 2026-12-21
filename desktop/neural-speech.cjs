'use strict';

const BASE_URL = 'http://127.0.0.1:8880';
const MAX_TEXT_LENGTH = 2000;
const MAX_VOICE_LENGTH = 80;
const MAX_AUDIO_BYTES = 12 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 90_000;
const STATUS_TIMEOUT_MS = 3_000;

function createNeuralSpeech({
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  statusTimeoutMs = STATUS_TIMEOUT_MS,
  fastTimeoutMs = 3_000,
  maxResponseBytes = MAX_AUDIO_BYTES,
} = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('fetch implementation is required');
  validatePositiveLimit(timeoutMs, 'timeoutMs');
  validatePositiveLimit(statusTimeoutMs, 'statusTimeoutMs');
  validatePositiveLimit(fastTimeoutMs, 'fastTimeoutMs');
  validatePositiveLimit(maxResponseBytes, 'maxResponseBytes');

  const audioLimit = Math.min(maxResponseBytes, MAX_AUDIO_BYTES);
  const active = new Set();

  function request(url, init, limitMs, readResponse) {
    const controller = new AbortController();
    active.add(controller);

    let timer;
    let onAbort;
    let timedOut = false;
    const interrupted = new Promise((_, reject) => {
      onAbort = () => {
        const error = new Error(timedOut ? 'Request timed out' : 'Request cancelled');
        if (!timedOut) error.name = 'AbortError';
        reject(error);
      };
      controller.signal.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, limitMs);
    });

    const work = (async () => {
      const response = await fetchImpl(url, {
        ...init,
        signal: controller.signal,
        redirect: 'error',
      });
      return readResponse(response);
    })();

    return Promise.race([work, interrupted]).finally(() => {
      clearTimeout(timer);
      controller.signal.removeEventListener('abort', onAbort);
      active.delete(controller);
    });
  }

  async function status() {
    try {
      return await request(`${BASE_URL}/v1/audio/voices`, { method: 'GET' }, statusTimeoutMs, async response => {
        if (!response.ok) throw new Error(`Voice service returned HTTP ${response.status}`);
        const contentType = getContentType(response);
        if (!contentType.startsWith('application/json')) throw new Error('Voice service returned an invalid content type');
        const bytes = await readLimited(response, 1024 * 1024);
        let data;
        try {
          data = JSON.parse(new TextDecoder().decode(bytes));
        } catch {
          throw new Error('Voice service returned invalid JSON');
        }
        if (!data || !Array.isArray(data.voices)) throw new Error('Voice service returned an invalid voice list');
        const voices = data.voices.filter(voice => typeof voice === 'string' && isValidVoice(voice));
        return { available: true, voices };
      });
    } catch (error) {
      return { available: false, voices: [], error: safeError(error) };
    }
  }

  async function synthesize({ text, voice = 'af_heart', rate = 0, fast = false } = {}) {
    if (typeof text !== 'string' || text.length === 0 || text.length > MAX_TEXT_LENGTH) {
      throw new TypeError(`text must be a non-empty string of at most ${MAX_TEXT_LENGTH} characters`);
    }
    if (!isValidVoice(voice)) throw new TypeError('voice must be a valid voice ID of at most 80 characters');
    if (!Number.isInteger(rate) || rate < -10 || rate > 10) throw new TypeError('rate must be an integer from -10 to 10');

    return request(`${BASE_URL}/v1/audio/speech`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'kokoro',
        input: text,
        voice,
        response_format: 'wav',
        speed: 1 + rate / 20,
        stream: false,
      }),
    }, fast ? Math.min(timeoutMs, fastTimeoutMs) : timeoutMs, async response => {
      if (!response.ok) throw new Error(`Speech service returned HTTP ${response.status}`);
      const contentType = getContentType(response).split(';', 1)[0].trim().toLowerCase();
      if (contentType !== 'audio/wav' && contentType !== 'audio/x-wav') {
        throw new Error('Speech service returned an unsupported audio content type');
      }
      const bytes = await readLimited(response, audioLimit);
      if (!isWav(bytes)) throw new Error('Speech service returned invalid WAV audio');
      return { ok: true, audio: Buffer.from(bytes).toString('base64'), mimeType: 'audio/wav' };
    });
  }

  function cancel() {
    for (const controller of active) controller.abort();
  }

  return { status, synthesize, cancel };
}

function validatePositiveLimit(value, name) {
  if (!Number.isInteger(value) || value <= 0) throw new TypeError(`${name} must be a positive integer`);
}

function isValidVoice(voice) {
  return typeof voice === 'string' && voice.length <= MAX_VOICE_LENGTH && /^[A-Za-z0-9_-]+$/.test(voice);
}

function getContentType(response) {
  return String(response.headers?.get?.('content-type') || '').toLowerCase();
}

async function readLimited(response, maxBytes) {
  const declaredLength = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new Error('Speech service response exceeds the size limit');
  }

  if (response.body?.getReader) {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error('Speech service response exceeds the size limit');
        }
        chunks.push(Buffer.from(value));
      }
    } finally {
      reader.releaseLock?.();
    }
    return Buffer.concat(chunks, total);
  }

  if (typeof response.arrayBuffer !== 'function') throw new Error('Speech service returned an unreadable response');
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.byteLength > maxBytes) throw new Error('Speech service response exceeds the size limit');
  return bytes;
}

function isWav(bytes) {
  return bytes.byteLength >= 12
    && bytes.toString('ascii', 0, 4) === 'RIFF'
    && bytes.toString('ascii', 8, 12) === 'WAVE';
}

function safeError(error) {
  if (error?.name === 'AbortError') return 'Request cancelled';
  const message = error instanceof Error ? error.message : 'Voice service unavailable';
  return message.slice(0, 200);
}

module.exports = { createNeuralSpeech };
