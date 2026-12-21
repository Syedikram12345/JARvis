'use strict';
const URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
const MODEL = 'whisper-large-v3-turbo';
const MAX_AUDIO = 1024 * 1024;
const MAX_RESPONSE = 16 * 1024;

function createOnlineTranscriber({ fetchImpl = globalThis.fetch } = {}) {
  let active;
  async function transcribe({ key, bytes, mime } = {}) {
    if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{10,256}$/.test(key)) throw Error('Enter a valid Groq API key.');
    if (!(bytes instanceof Uint8Array) || !bytes.byteLength || bytes.byteLength > MAX_AUDIO) throw Error('Record a short audio clip under 1 MB.');
    if (typeof mime !== 'string' || !/^audio\/(?:webm|ogg)(?:\s*;\s*codecs\s*=\s*"?opus"?)?$/i.test(mime)) throw Error('Unsupported audio format.');
    if (active) throw Error('A transcription is already running.');
    const controller = new AbortController();
    active = controller;
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, 12_000);
    let interrupt;
    const aborted = new Promise((_, reject) => {
      interrupt = () => reject(Error(timedOut ? 'Transcription timed out.' : 'Transcription canceled.'));
      controller.signal.addEventListener('abort', interrupt, { once: true });
    });
    try {
      const operation = (async () => {
        const form = new FormData();
        const type = mime.toLowerCase().split(';')[0].trim();
        form.append('file', new Blob([bytes], { type }), type === 'audio/ogg' ? 'clip.ogg' : 'clip.webm');
        form.append('model', MODEL);
        form.append('temperature', '0');
        form.append('response_format', 'verbose_json');
        let response;
        try {
          response = await fetchImpl(URL, { method: 'POST', headers: { Authorization: 'Bearer ' + key }, body: form, redirect: 'error', signal: controller.signal });
        } catch { throw Error('Could not reach online transcription. Check your connection and try again.'); }
        if (!response.ok) {
          if ([401, 403].includes(response.status)) throw Error('Groq rejected the API key.');
          if (response.status === 429) throw Error('Groq’s rate limit was reached. Wait and try again.');
          throw Error('Online transcription failed. Try again.');
        }
        if (Number(response.headers?.get('content-length')) > MAX_RESPONSE || !response.body?.getReader) throw Error('Invalid transcription response.');
        const reader = response.body.getReader();
        const chunks = [];
        let total = 0;
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            total += value.byteLength;
            if (total > MAX_RESPONSE) {
              void reader.cancel().catch(() => {});
              throw Error('Invalid transcription response.');
            }
            chunks.push(Buffer.from(value));
          }
        } catch { throw Error('Could not read the transcription response.'); }
        finally { reader.releaseLock(); }
        let data;
        try { data = JSON.parse(Buffer.concat(chunks, total).toString('utf8')); }
        catch { throw Error('Invalid transcription response.'); }
        if (typeof data?.text !== 'string' || data.text.length > 2_000) throw Error('Invalid transcription response.');
        if (Array.isArray(data.segments) && data.segments.length && data.segments.every(segment => Number.isFinite(segment?.no_speech_prob) && segment.no_speech_prob >= 0.8 && segment.no_speech_prob <= 1)) return '';
        return data.text.trim();
      })();
      return await Promise.race([operation, aborted]);
    } finally {
      clearTimeout(timer);
      controller.signal.removeEventListener('abort', interrupt);
      if (active === controller) active = null;
    }
  }
  return { transcribe, cancel: () => active?.abort() };
}
module.exports = { createOnlineTranscriber };
