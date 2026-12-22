'use strict';

const {
  isAllowedHttpsUrl,
  MAX_NOTE_LENGTH = 4000,
  MAX_COPY_LENGTH = 2000,
} = require('./commands.cjs');

const OLLAMA_BASE = 'http://127.0.0.1:11434';
const MAX_HISTORY_TURNS = 12;
const MAX_HISTORY_CHARS = 12000;
const MAX_RESPONSE_CHARS = 128 * 1024;
const REQUEST_TIMEOUT_MS = 90000;
const ACTION_LIMITS = { note: MAX_NOTE_LENGTH, copy: MAX_COPY_LENGTH };
const APP_NAMES = new Set(['calculator', 'text editor', 'browser']);

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function stableSettings(settings = {}) {
  return JSON.stringify({
    model: typeof settings.model === 'string' ? settings.model.trim() : '',
    preferredName: typeof settings.preferredName === 'string' ? settings.preferredName.trim() : '',
    allowApps: settings.allowApps !== false,
    allowWeb: settings.allowWeb !== false,
    allowClipboard: settings.allowClipboard !== false,
    allowNotes: settings.allowNotes !== false,
  });
}

function cleanAction(value, settings) {
  if (value === null) return null;
  if (!isRecord(value) || typeof value.type !== 'string') throw new Error('The model returned an invalid action.');
  const keys = Object.keys(value);
  const rejectExtra = allowed => keys.some(key => !allowed.includes(key));
  switch (value.type) {
    case 'openApp':
      if (rejectExtra(['type', 'app']) || !APP_NAMES.has(value.app) || settings.allowApps === false) throw new Error('The model returned an invalid or unavailable app action.');
      return { type: value.type, app: value.app === 'text editor' ? 'textEditor' : value.app, label: `Open ${value.app}` };
    case 'openUrl':
      if (rejectExtra(['type', 'url']) || typeof value.url !== 'string' || !isAllowedHttpsUrl(value.url) || settings.allowWeb === false) throw new Error('The model returned an invalid or unavailable website action.');
      return { type: value.type, url: value.url, label: `Open ${new URL(value.url).hostname}` };
    case 'copy':
      if (rejectExtra(['type', 'text']) || typeof value.text !== 'string' || !value.text.trim() || value.text.length > ACTION_LIMITS.copy || settings.allowClipboard === false) throw new Error('The model returned an invalid or unavailable copy action.');
      return { type: value.type, text: value.text, label: actionLabel('Copy', value.text) };
    case 'saveNote':
      if (rejectExtra(['type', 'text']) || typeof value.text !== 'string' || !value.text.trim() || value.text.length > ACTION_LIMITS.note || settings.allowNotes === false) throw new Error('The model returned an invalid or unavailable note action.');
      return { type: value.type, text: value.text, label: actionLabel('Save note', value.text) };
    default:
      throw new Error('The model returned an unsupported action.');
  }
}

function actionLabel(verb, text) {
  const preview = text.trim().replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ');
  const maxPreview = 100;
  const bounded = preview.length > maxPreview ? `${preview.slice(0, maxPreview - 1)}…` : preview;
  return `${verb}: “${bounded}”`;
}

async function readBoundedJson(response) {
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_RESPONSE_CHARS) {
          await reader.cancel();
          throw new Error('The local model response was too large.');
        }
        chunks.push(Buffer.from(value));
      }
    } finally {
      reader.releaseLock?.();
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }
  const raw = await response.text();
  if (raw.length > MAX_RESPONSE_CHARS) throw new Error('The local model response was too large.');
  return JSON.parse(raw);
}

async function readPlainStream(response, onChunk, isCurrent) {
  const reader = response.body?.getReader?.();
  if (!reader) throw new Error('Your Ollama version did not return a streaming response.');
  const decoder = new TextDecoder();
  let buffer = '', reply = '', size = 0, finished = false;
  function consume(line) {
    if (!line.trim()) return;
    const record = JSON.parse(line);
    if (record.error) throw new Error('Ollama could not finish that answer.');
    const piece = record.message?.content;
    if (typeof piece === 'string' && piece && !finished) {
      if (reply.length + piece.length > 8_000) throw new Error('The local reply exceeded its output limit.');
      reply += piece;
      if (isCurrent()) {
        try { onChunk?.(reply); } catch { /* A closed display must not stop the model. */ }
      }
    }
    if (record.done === true) finished = true;
  }
  try {
    while (!finished) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RESPONSE_CHARS) throw new Error('The local model response was too large.');
      buffer += decoder.decode(value, { stream: true });
      let index;
      while ((index = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        consume(line);
        if (finished) break;
      }
    }
    if (!finished) consume(buffer + decoder.decode());
    if (!finished || !reply.trim()) throw new Error('Ollama did not finish an answer. Try a shorter question.');
    return reply.trim();
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function plainPrompt(settings, source, expanded) {
  const name = typeof settings.preferredName === 'string' ? settings.preferredName.trim().slice(0, 40) : '';
  const intro = name ? 'The user’s preferred name is ' + JSON.stringify(name) + '. Use it sparingly.' : '';
  const length = expanded ? 'The user asked for more detail. Include only what is relevant.'
    : source === 'voice' ? 'Answer in one or two short spoken sentences, without Markdown.'
    : 'Answer directly. Prefer one short paragraph unless more detail is asked for.';
  return [
    'You are JARVIS, a local chat assistant. This reply is text only; you cannot take actions, see files, or browse.',
    'Give the answer first. No greeting, summary, or follow-up question unless it is needed. Match the user’s language.',
    'Do not guess. If you cannot support an answer from what you know, say plainly “I don’t know” instead of improvising. Say when you are unsure. You cannot verify current events, timestamps, prices, or changing facts without web access. Never invent a source or claim an action completed. Do not output tool calls or internal reasoning.',
    intro, length,
  ].filter(Boolean).join(' ');
}

function createConversation({
  fetchImpl = globalThis.fetch,
  now = () => new Date(),
  timeoutMs = REQUEST_TIMEOUT_MS,
} = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('A fetch implementation is required.');

  let history = [];
  let historyChars = 0;
  let pendingChars = 0;
  let generation = 0;
  let settingsKey = null;
  let cachedAutoModel = null;
  let cachedAutoUntil = 0;
  const activeControllers = new Set();
  let serial = Promise.resolve();
  const pendingActions = [];

  function clearHistory() {
    history = [];
    historyChars = 0;
    pendingActions.length = 0;
    pendingChars = 0;
  }

  function invalidate() {
    generation += 1;
    for (const controller of activeControllers) controller.abort();
  }

  function clear() {
    invalidate();
    clearHistory();
  }

  function reset() {
    settingsKey = null;
    clear();
  }

  function cancel() {
    invalidate();
  }

  async function request(path, options = {}, parse = readBoundedJson, limitMs = timeoutMs) {
    const controller = new AbortController();
    activeControllers.add(controller);
    const timer = setTimeout(() => controller.abort(new Error('The local model request timed out.')), limitMs);
    let rejectAbort;
    const aborted = new Promise((_, reject) => { rejectAbort = reject; });
    const onAbort = () => rejectAbort(controller.signal.reason || new Error('The local model request was cancelled.'));
    controller.signal.addEventListener('abort', onAbort, { once: true });
    try {
      const operation = (async () => {
        const response = await fetchImpl(`${OLLAMA_BASE}${path}`, { ...options, signal: controller.signal, redirect: 'error' });
        if (!response?.ok) {
          let detail = '';
          try {
            const payload = await readBoundedJson(response);
            if (typeof payload?.error === 'string') detail = payload.error.trim().slice(0, 500);
          } catch {
            // Keep the HTTP status useful even when the service sends a non-JSON error body.
          }
          if (response?.status === 404 && /model .+ not found/i.test(detail)) {
            throw new Error('The selected local model is not installed. Choose an installed model in settings.');
          }
          if (response?.status === 404) {
            throw new Error('Ollama responded, but the requested API endpoint was not found. Check the local Ollama version and try again.');
          }
          throw new Error(`The local model service returned HTTP ${response?.status || 'error'}${detail ? `: ${detail}` : '.'}`);
        }
        return parse(response);
      })();
      return await Promise.race([operation, aborted]);
    } catch (error) {
      if (controller.signal.aborted) {
        if (controller.signal.reason instanceof Error && controller.signal.reason.message.includes('timed out')) throw controller.signal.reason;
        throw new Error('The conversation was reset or settings changed before the reply finished.');
      }
      if (error instanceof TypeError && /fetch|network/i.test(error.message)) {
        throw new Error('Ollama is unavailable at 127.0.0.1:11434. Start the local Ollama service and try again.');
      }
      throw error;
    } finally {
      clearTimeout(timer);
      controller.signal.removeEventListener('abort', onAbort);
      activeControllers.delete(controller);
    }
  }

  async function discoverModels() {
    try {
      const payload = await request('/api/tags');
      const models = Array.isArray(payload?.models)
        ? payload.models.map(model => model?.name).filter(name => typeof name === 'string' && name.trim())
        : [];
      return models;
    } catch (error) {
      if (error.message.startsWith('Ollama is unavailable')) throw error;
      throw new Error(`Could not read installed models from Ollama: ${error.message}`);
    }
  }

  async function status(settings = {}) {
    const configured = typeof settings.model === 'string' ? settings.model.trim() : '';
    try {
      const models = await discoverModels();
      const selectedModel = configured || models[0] || '';
      const error = !models.length
        ? 'No local Ollama models are installed. Install a model in Ollama, then try again.'
        : configured && !models.includes(configured)
          ? `The selected model “${configured}” is not installed in Ollama.`
          : null;
      return { available: true, models, selectedModel, ...(error ? { error } : {}) };
    } catch (error) {
      return { available: false, models: [], selectedModel: configured, error: error.message };
    }
  }

  function systemPrompt(settings, source) {
    const date = now();
    const name = typeof settings.preferredName === 'string' && settings.preferredName.trim()
      ? settings.preferredName.trim().slice(0, 80)
      : '';
    const capabilities = [
      'You can have a natural, helpful conversation and answer questions using your knowledge.',
      settings.allowApps !== false ? 'You may request opening only the approved Calculator, Text Editor, or Browser app.' : 'App launching is disabled.',
      settings.allowWeb !== false ? 'You may request opening a public HTTPS website.' : 'Website opening is disabled.',
      settings.allowClipboard !== false ? 'You may request copying text to the clipboard.' : 'Clipboard actions are disabled.',
      settings.allowNotes !== false ? 'You may request saving a local note.' : 'Saving notes is disabled.',
      'Every action requires the user’s confirmation. You cannot execute anything, run shell commands, control the computer, or perform background tasks.',
    ].join(' ');
    return [
      `You are a warm, capable conversational voice assistant${name ? ` speaking with ${name}` : ''}.`,
      `Current local date and time: ${date.toLocaleString()}. Use this for questions about today, date, or time.`,
      capabilities,
      'Speak naturally and directly, as in a real conversation. Be concise but not abrupt, use contractions where natural, and ask a brief clarifying question when needed. Remember the conversation context. Never claim an action is completed: return it as an action for confirmation instead. If no action is needed, action must be null.',
      source === 'voice'
        ? 'This is a live spoken conversation. Start with the answer, usually in one to three sentences. Use natural pauses, no Markdown or emoji, and follow the latest detail the user supplied. Match their language when you can. If they want a longer answer, give it in spoken prose. Do not repeat a greeting every turn.'
        : 'The user typed this message. Be conversational but include enough detail to answer their question, especially when they ask for steps.',
      'Return only JSON matching the requested schema. The message is the spoken reply. For one requested action, use one action object; otherwise use null. Never invent a successful result for an action.',
    ].join('\n');
  }

  function appendTurn(userText, assistantText) {
    const turn = [{ role: 'user', content: userText }, { role: 'assistant', content: assistantText }];
    history.push(...turn);
    historyChars += userText.length + assistantText.length;
    while (history.length > MAX_HISTORY_TURNS * 2 || historyChars > MAX_HISTORY_CHARS) {
      const removedUser = history.shift();
      const removedAssistant = history.shift();
      historyChars -= (removedUser?.content.length || 0) + (removedAssistant?.content.length || 0);
    }
  }

  function chat(text, settings = {}, source = 'typed', { plain = false, onChunk } = {}) {
    const userText = typeof text === 'string' ? text.trim() : '';
    if (!userText) return Promise.reject(new Error('Please say or type something to start the conversation.'));
    if (userText.length > 8000) return Promise.reject(new Error('That message is too long. Please keep it under 8,000 characters.'));
    const key = stableSettings(settings);
    if (settingsKey !== null && settingsKey !== key) {
      invalidate();
      clearHistory();
    }
    settingsKey = key;
    const requestGeneration = generation;

    const run = async () => {
      if (requestGeneration !== generation) throw new Error('The conversation was reset or settings changed before the reply finished.');
      let model = typeof settings.model === 'string' ? settings.model.trim() : '';
      if (!model) {
        if (plain && cachedAutoModel && Date.now() < cachedAutoUntil) model = cachedAutoModel;
        else {
          const models = await discoverModels();
          if (requestGeneration !== generation) throw new Error('The conversation was reset or settings changed before the reply finished.');
          model = plain && models.includes('qwen2.5:1.5b') ? 'qwen2.5:1.5b' : models[0] || '';
          if (plain && model) { cachedAutoModel = model; cachedAutoUntil = Date.now() + 60_000; }
        }
        if (!model) throw new Error('No local Ollama models are installed. Install a model in Ollama, then try again.');
      }
      if (plain) {
        const expanded = /\b(?:in detail|step by step|explain fully|elaborate|give (?:me )?more detail)\b/i.test(userText);
        const recent = history.slice(-6).map(entry => ({ ...entry, content: entry.content.slice(0, 700) }));
        const budget = source === 'voice' ? (expanded ? 190 : 96) : (expanded ? 576 : 240);
        let answer;
        try {
          answer = await request('/api/chat', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              model, stream: true, think: false, keep_alive: '5m',
              options: { num_ctx: 2048, num_predict: budget, temperature: 0.25 },
              messages: [{ role: 'system', content: plainPrompt(settings, source, expanded) }, ...recent, { role: 'user', content: userText }],
            }),
          }, response => readPlainStream(response, onChunk, () => requestGeneration === generation), Math.min(timeoutMs, 45_000));
        } catch (error) {
          cachedAutoModel = null; cachedAutoUntil = 0;
          throw error;
        }
        if (requestGeneration !== generation) throw new Error('The conversation was reset or settings changed before the reply finished.');
        appendTurn(userText, answer);
        return { message: answer, handling: 'model' };
      }
      const messages = [
        { role: 'system', content: systemPrompt(settings, source) },
        ...history,
        { role: 'user', content: userText },
      ];
      const payload = await request('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model,
          stream: false,
          keep_alive: '5m',
          options: { num_ctx: 4096, num_predict: source === 'voice' ? 320 : 900 },
          format: {
            type: 'object',
            properties: {
              message: { type: 'string' },
              action: {
                anyOf: [
                  { type: 'null' },
                  {
                    type: 'object',
                    properties: {
                      type: { type: 'string', enum: ['openApp', 'openUrl', 'copy', 'saveNote'] },
                      app: { type: 'string', enum: ['calculator', 'text editor', 'browser'] },
                      url: { type: 'string' },
                      text: { type: 'string' },
                    },
                    required: ['type'],
                  },
                ],
              },
            },
            required: ['message', 'action'],
          },
          messages,
        }),
      });
      if (requestGeneration !== generation) throw new Error('The conversation was reset or settings changed before the reply finished.');
      let result;
      try {
        result = JSON.parse(payload?.message?.content || '');
      } catch {
        throw new Error('The local model returned an invalid conversational response.');
      }
      if (!isRecord(result) || typeof result.message !== 'string' || !result.message.trim() || result.message.length > 8000 || !Object.hasOwn(result, 'action')) {
        throw new Error('The local model returned an invalid conversational response.');
      }
      const action = cleanAction(result.action, settings);
      if (action) {
        pendingActions.push({ userText });
        pendingChars += userText.length;
        while (pendingActions.length > MAX_HISTORY_TURNS || pendingChars > MAX_HISTORY_CHARS) {
          pendingChars -= pendingActions.shift().userText.length;
        }
      }
      else appendTurn(userText, result.message.trim());
      return action ? { message: result.message.trim(), action } : { message: result.message.trim() };
    };

    const result = serial.then(run, run);
    serial = result.catch(() => undefined);
    return result;
  }

  function recordOutcome(message) {
    if (typeof message !== 'string' || !message.trim()) return false;
    const pending = pendingActions.shift();
    if (!pending) return false;
    pendingChars -= pending.userText.length;
    appendTurn(pending.userText, message.trim().slice(0, 8000));
    return true;
  }

  return { chat, status, clear, cancel, reset, recordOutcome };
}

module.exports = { createConversation, OLLAMA_BASE, ACTION_LIMITS };
