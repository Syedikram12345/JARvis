'use strict';

const MAX_FACTS = 50;
const MAX_LABEL = 64;
const MAX_VALUE = 240;
const MAX_STORE_BYTES = 80 * 1024;
const CONTROL = /[\p{Cc}\p{Cf}]/u;
const SECRET_TERMS = /\b(?:passwords?|passphrases?|passcodes?|pins?|one[- ]time(?: passwords?| codes?)?|otps?|2fa(?: codes?)?|a[ -]?p[ -]?i[- ]?(?:keys?|tokens?)|access[- ]tokens?|auth(?:entication)?[- ]tokens?|refresh[- ]tokens?|bearer[- ]tokens?|credentials?|secret(?:[- ]keys?)?|private[- ]keys?|recovery[- ]codes?|backup[- ]codes?|seed[- ]phrases?|wi[- ]?fi[- ](?:passwords?|keys?)|credit[- ]card(?: numbers?)?|card pin|cvv|cvc)\b/i;
const KNOWN_SECRET = /(?:-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----|\b(?:gh[pousr]_|github_pat_|sk[-_]|xox[baprs]-)[A-Za-z0-9_-]{12,}|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b|\bbearer\s+[A-Za-z0-9._~-]{12,})/i;
const CARD_LIKE = /(?:^|[^\d])(?:\d[ -]?){13,19}(?:[^\d]|$)/;
const INTRO = 'Say “remember [label] is [value]”, for example “remember favorite snack is popcorn.”';

function clean(value) {
  return value.normalize('NFKC').trim().replace(/ +/g, ' ');
}
function sensitive(label, value) {
  label = clean(label);
  value = clean(value);
  return SECRET_TERMS.test(label) || SECRET_TERMS.test(value) || KNOWN_SECRET.test(label) || KNOWN_SECRET.test(value) || CARD_LIKE.test(value);
}
function validFact(label, value) {
  return typeof label === 'string' && typeof value === 'string'
    && label.length > 0 && label.length <= MAX_LABEL && value.length > 0 && value.length <= MAX_VALUE
    && !CONTROL.test(label) && !CONTROL.test(value) && /[\p{L}\p{N}]/u.test(label)
    && !sensitive(label, value);
}
function keyFor(label) { return clean(label).toLowerCase(); }

function createLocalMemory({ read, write }) {
  let facts;
  let tail = Promise.resolve();

  async function load() {
    if (facts) return;
    let raw;
    try { raw = await read(); }
    catch (error) {
      if (error?.code !== 'ENOENT') throw error;
      raw = null;
    }
    if (raw === null || raw === undefined) { facts = new Map(); return; }
    if (Buffer.isBuffer(raw)) raw = raw.toString('utf8');
    if (typeof raw !== 'string' || Buffer.byteLength(raw) > MAX_STORE_BYTES) throw new Error('Invalid local memory store.');
    const stored = JSON.parse(raw);
    if (stored?.version !== 1 || !Array.isArray(stored.facts) || stored.facts.length > MAX_FACTS) throw new Error('Invalid local memory store.');
    const loaded = new Map();
    for (const entry of stored.facts) {
      if (!validFact(entry?.label, entry?.value)) throw new Error('Invalid local memory entry.');
      const key = keyFor(entry.label);
      if (loaded.has(key)) throw new Error('Duplicate local memory entry.');
      loaded.set(key, { label: entry.label, value: entry.value });
    }
    facts = loaded;
  }

  async function persist(next) {
    await write(JSON.stringify({ version: 1, facts: [...next.values()] }));
    facts = next;
  }

  function parse(text) {
    if (typeof text !== 'string') return null;
    const command = text.trim();
    if (/^(?:what do you remember|list memories|list remembered facts)[.?!]*$/i.test(command)) return { type: 'list' };
    const match = command.match(/^(remember|recall|forget)\b\s*([\s\S]*)$/i);
    if (!match) return null;
    const type = match[1].toLowerCase();
    if (type === 'remember') {
      const fact = match[2].replace(/^that\s+/i, '').match(/^(.+?)\s+(?:is|equals)\s+(.+)$/i);
      if (!fact) return { error: INTRO };
      const label = clean(fact[1]).replace(/[.?!]+$/, '');
      const value = fact[2].trim();
      if (sensitive(label, value)) return { error: 'I won’t save passwords, PINs, API keys, or other credentials.' };
      if (!validFact(label, value)) return { error: 'Use a short plain-text label and value, without hidden characters.' };
      return { type, label, value };
    }
    const label = clean(match[2].replace(/[.?!]+$/, ''));
    if (!label || label.length > MAX_LABEL || CONTROL.test(label)) return { error: 'Give me the exact label of one fact.' };
    return { type, label };
  }

  async function run(action) {
    if (action.error) return { message: action.error };
    try {
      await load();
      if (action.type === 'list') {
        if (!facts.size) return { message: 'I have no saved facts. ' + INTRO };
        const labels = [...facts.values()].map(fact => fact.label);
        if (labels.length > 12) return { message: 'I remember ' + labels.length + ' facts. The latest labels are: ' + labels.slice(-12).join(', ') + '. Say “recall” followed by a label.' };
        return { message: 'Saved fact labels: ' + labels.join(', ') + '. Say “recall” followed by a label.' };
      }
      const key = keyFor(action.label);
      const existing = facts.get(key);
      if (action.type === 'recall') {
        return { message: existing ? existing.label + ' is ' + existing.value : 'I don’t have a fact saved with that exact label.' };
      }
      if (action.type === 'forget') {
        if (!existing) return { message: 'I don’t have a fact saved with that exact label.' };
        const next = new Map(facts);
        next.delete(key);
        await persist(next);
        return { message: 'Forgot “' + existing.label + '”.' };
      }
      if (!existing && facts.size >= MAX_FACTS) return { message: 'Local memory is full. Forget one fact before adding another.' };
      const next = new Map(facts);
      next.delete(key);
      next.set(key, { label: action.label, value: action.value });
      await persist(next);
      return { message: 'Saved “' + action.label + '” on this computer.' };
    } catch {
      return { message: 'I couldn’t access local memory. No changes were confirmed.' };
    }
  }

  return {
    execute(text) {
      const action = parse(text);
      if (!action) return Promise.resolve(null);
      const result = tail.then(() => run(action));
      tail = result.catch(() => {});
      return result;
    },
  };
}

module.exports = { createLocalMemory };
