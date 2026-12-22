'use strict';

const TARGETS = Object.freeze({
  greeting: 'Hey JARVIS',
  time: 'What time is it?',
  youtube: 'Open YouTube',
  study: 'Start exam prep',
});

function normalizePhrase(value) {
  return typeof value === 'string' ? value.trim().normalize('NFKC').toLowerCase().replace(/[.!?]+$/, '').replace(/\s+/g, ' ').trim() : '';
}

const RESERVED = /^(?:(?:hey|hi|hello)\s+jarvis[ ,:]+|jarvis[ ,:]+)?(?:confirm|approve|yes|cancel|no|mute|unmute|stop|quit|delete|send|copy|run|execute|shutdown|remember|forget)\b/i;
const KNOWN_ACTION = /^(?:please )?(?:open|launch|show|close|hide|search|find|start|set|list|draft|remind)\b/i;

function matchesExample(text, target) {
  const p = normalizePhrase(text);
  if (target === 'greeting') return /^(?:(?:hey|hi|hello)[ ,]+)?jarvis$/.test(p);
  if (target === 'time') return /^(?:jarvis[ ,:]+)?(?:what(?: is|'s) the time|what time is it|tell me the time|time)$/.test(p);
  if (target === 'youtube') return /^(?:jarvis[ ,:]+)?(?:please )?open (?:up )?(?:youtube|you tube)$/.test(p);
  return target === 'study' && /^(?:jarvis[ ,:]+)?start (?:my )?exam prep$/.test(p);
}

function safeAlias(input, target) {
  const phrase = normalizePhrase(input);
  if (!Object.hasOwn(TARGETS, target) || !phrase || phrase.length > 80
    || !/^[\p{L}\p{M}][\p{L}\p{M}\p{N} ,'-]*$/u.test(phrase)
    || RESERVED.test(phrase) || Object.keys(TARGETS).some(id => matchesExample(phrase, id))) return '';
  // Never steal an already supported action. Only permit a personal study shortcut
  // for language such as "Open my study stuff", not a different existing action.
  if (KNOWN_ACTION.test(phrase) && !(target === 'study' && /^open my (?:study|exam) (?:stuff|routine|materials)$/.test(phrase))) return '';
  if (!phrase.includes(' ') && phrase.length < 5) return '';
  return phrase;
}

function sanitizeAliases(entries) {
  if (!Array.isArray(entries) || entries.length > 12) throw new Error('Voice corrections are invalid.');
  const seen = new Set();
  return entries.map(entry => {
    const phrase = safeAlias(entry?.phrase, entry?.target);
    if (!phrase || seen.has(phrase)) throw new Error('Voice corrections are invalid.');
    seen.add(phrase);
    return { phrase, target: entry.target };
  });
}

function createVoiceCheck({ launch, emit = () => {}, prepare = () => {}, readEvent, now = Date.now, timeoutMs = 9_000 }) {
  let current = null, last = null;
  function cancel() {
    if (current) current.finish(null, new Error('Voice check canceled.'));
  }
  async function start(target, id) {
    if (!Object.hasOwn(TARGETS, target) || !Number.isSafeInteger(id) || id < 1) throw new Error('Choose a voice-check phrase first.');
    cancel();
    last = null;
    prepare();
    return new Promise((resolve, reject) => {
      let child, timer, buffer = '', done = false;
      function finish(result, error) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (current?.finish === finish) current = null;
        if (child && !child.killed) child.kill();
        if (error) reject(error); else resolve(result);
      }
      current = { finish };
      try { child = launch(); }
      catch { finish(null, new Error('Windows could not start the speech helper.')); return; }
      timer = setTimeout(() => finish({ id, target, heard: '', matched: false, canSave: false }), timeoutMs);
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', chunk => {
        if (done) return;
        buffer = (buffer + chunk).slice(-32768);
        let newline;
        while (!done && (newline = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, newline).trim();
          buffer = buffer.slice(newline + 1);
          const event = readEvent(line);
          if (event?.type === 'ready') emit({ id, state: 'listening', culture: event.culture || '' });
          if (event?.type === 'error') finish(null, new Error(event.message));
          if (event?.type === 'text' && event.text) {
            const heard = (event.heard || event.text).slice(0, 180);
            const matched = matchesExample(event.text, target);
            const phrase = safeAlias(heard, target);
            const result = { id, target, heard, matched, canSave: !matched && Boolean(phrase) };
            if (Number.isFinite(event.confidence)) result.confidence = event.confidence;
            if (result.canSave) last = { id, target, phrase, expires: now() + 120_000 };
            finish(result);
          }
        }
      });
      child.once('error', () => finish(null, new Error('Windows could not start the speech helper. Try Recheck speech languages.')));
      child.once('close', () => finish(null, new Error('Windows speech stopped before it heard you.')));
    });
  }
  function claim(id) {
    if (!last || last.id !== id || now() > last.expires) throw new Error('Listen again before saving that correction.');
    const { phrase, target } = last;
    last = null;
    return { phrase, target };
  }
  return { start, cancel, claim };
}

module.exports = { TARGETS, normalizePhrase, matchesExample, safeAlias, sanitizeAliases, createVoiceCheck };
