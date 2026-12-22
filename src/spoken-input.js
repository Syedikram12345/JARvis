// This only gates transcripts. The command parser still decides what an utterance means.
const MIN_DICTATION = 0.61;
const MIN_COMMAND = 0.62;
const MIN_ACTION = 0.84;
const MIN_GREETING = 0.72;

const GREETING = /^(?:(?:hey|hi|hello|yo)[, ]+)?(?:jarvis|jervis|jar vice|jar vis|jarves|jarbus)$/i;
const UNKNOWN_VOCATIVE = /^(?:hey|hi|hello|yo)[, ]+[\p{L}][\p{L}'’-]{1,35}$/iu;
const SMALL_TALK = /^(?:hey|hi|hello|yo)[, ]+(?:there|everyone|again)$/i;
const ACTION_START = /^(?:(?:hey|hi|hello|yo)[, ]+)?(?:jarvis[, :]+)?(?:(?:can|could|would|will) you +)?(?:please[, ]+)?(?:confirm|approve|yes|cancel|no|open|launch|search|find|run|execute|copy|send|draft|delete|remind|remember|forget|set a reminder|mute|unmute|stop|start|quit|shutdown|take a note)\b/i;

const TAUGHT = Object.freeze({ greeting: 'Hey JARVIS', time: 'What time is it?', youtube: 'Open YouTube', study: 'Start exam prep' });

export function evaluateSpokenInput(event, aliases = []) {
  const value = typeof event === 'string' ? { text: event } : event;
  const text = typeof value?.text === 'string' ? value.text.trim().replace(/\s+/g, ' ') : '';
  const heard = typeof value?.heard === 'string' ? value.heard.trim().slice(0, 5000) : text.slice(0, 5000);
  const confidence = value?.confidence;
  const result = (kind, accepted = '', reason) => ({
    kind, text: accepted, heard,
    ...(Number.isFinite(confidence) && confidence >= 0 && confidence <= 1 ? { confidence } : {}),
    ...(reason ? { reason } : {}),
  });
  if (!text) return result('ignore', '', 'empty');
  if (text.length > 5000) return result('retry', '', 'too-long');
  if (confidence !== undefined && (!Number.isFinite(confidence) || confidence < 0 || confidence > 1)) {
    return result('retry', '', 'invalid-confidence');
  }

  const phrase = text.replace(/[.!?]+$/g, '').trim();
  const key = heard.normalize('NFKC').toLowerCase().replace(/[.!?]+$/, '').replace(/\s+/g, ' ').trim();
  const taught = Array.isArray(aliases) ? aliases.find(alias => alias?.phrase === key && Object.hasOwn(TAUGHT, alias?.target)) : null;
  const safeStudyAlias = taught?.target === 'study' && /^open my (?:study|exam) (?:stuff|routine|materials)$/.test(key);
  if (taught && (!ACTION_START.test(phrase) || safeStudyAlias) && (confidence === undefined || confidence >= (['youtube', 'study'].includes(taught.target) ? MIN_ACTION : 0.47))) {
    return result('accept', TAUGHT[taught.target], 'learned-correction');
  }
  if (GREETING.test(phrase)) {
    if (confidence !== undefined && confidence < (value.mode === 'command' ? 0.54 : MIN_GREETING)) return result('retry', '', 'low-confidence-greeting');
    return result('accept', 'Hey JARVIS');
  }

  if (UNKNOWN_VOCATIVE.test(phrase) && !SMALL_TALK.test(phrase)) return result('retry', '', 'unclear-greeting');

  if (confidence !== undefined) {
    const min = ACTION_START.test(phrase) ? MIN_ACTION : value.mode === 'command' ? MIN_COMMAND : MIN_DICTATION;
    if (confidence < min) return result('retry', '', 'low-confidence');
  }
  return result('accept', text);
}
