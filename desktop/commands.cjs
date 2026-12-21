'use strict';

const { parseMessageDraft } = require('./message-drafts.cjs');
const { parseReminderCommand, formatReminderTime } = require('./reminders.cjs');

const net = require('node:net');
const { randomUUID } = require('node:crypto');
const path = require('node:path');

const MAX_COMMAND_LENGTH = 5000;
const MAX_NOTE_LENGTH = 4000;
const MAX_COPY_LENGTH = 2000;

function isPrivateIpv4(host) {
  const parts = host.split('.').map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
  const [a, b] = parts;
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 0 || b === 2 || b === 168)) ||
    (a === 192 && b === 88 && parts[2] === 99) ||
    (a === 198 && ((b === 18 || b === 19) || (b === 51 && parts[2] === 100))) ||
    (a === 203 && b === 0 && parts[2] === 113);
}

function isPrivateIpv6(host) {
  const normalized = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (normalized === '::' || normalized === '::1' || normalized.startsWith('fc') || normalized.startsWith('fd') || normalized.startsWith('fe8') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb') || normalized.startsWith('fec') || normalized.startsWith('ff') || normalized.startsWith('2001:db8:')) return true;
  const mapped = normalized.match(/^(?:::ffff:|(?:0:){5}ffff:)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mapped) {
    const high = parseInt(mapped[1], 16);
    const low = parseInt(mapped[2], 16);
    return isPrivateIpv4(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`);
  }
  const dotted = normalized.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  return Boolean(dotted && isPrivateIpv4(dotted[1]));
}

function isPublicAddress(address) {
  const type = net.isIP(address);
  return type === 4 ? !isPrivateIpv4(address) : type === 6 && !isPrivateIpv6(address);
}

function isAllowedHttpsUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return false;
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return false;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || host === 'localhost' || /\.(localhost|local|lan|internal|test|home|invalid)$/.test(host)) return false;
  const addressType = net.isIP(host.replace(/^\[|\]$/g, ''));
  if (addressType && !isPublicAddress(host.replace(/^\[|\]$/g, ''))) return false;
  return true;
}

function stripJarvisAddress(text) {
  return text.replace(/^(?:(?:hey|hi|hello)(?:\s*,\s*|\s+))?jarvis\b(?:\s*[,!:—-]\s*|\s+)(?:please\s+)?/i, '').trim();
}

function createCommandEngine({ platform = process.platform, now = () => new Date(), saveNote = async () => {}, chat = async () => null, reminders = null, extraCommands = async () => null } = {}) {
  return {
    async execute(input, source = 'typed') {
      if (typeof input !== 'string' || !input.trim() || input.length > MAX_COMMAND_LENGTH) {
        return { message: 'Please say a command up to 5,000 characters long.' };
      }
      const original = input.trim();
      const normalizedOriginal = original.toLowerCase().replace(/[.!?]+$/, '').trim();
      if (/^(?:(?:hey|hi|hello)(?:\s+there)?|(?:hey|hi|hello)(?:\s*,\s*|\s+)jarvis|jarvis),?$/.test(normalizedOriginal)) {
        return { message: "Hey! I'm here. What can I help you with?" };
      }
      const text = stripJarvisAddress(original);
      const normalized = text.toLowerCase().replace(/[.!?]+$/, '').trim();
      if (/^(are you there|can you hear me|you there|are you listening)$/.test(normalized)) return { message: "I’m here. Go ahead." };
      if (/^(?:thanks|thank you)(?: a lot)?(?:,? jarvis)?$/.test(normalized)) return { message: "You’re welcome." };
      if (/^(how are you|how's it going|what's up)$/.test(normalized) && source === 'voice') return { message: "I’m good, thanks. What’s on your mind?" };

      if (/^(help|what can you do|commands)$/.test(normalized)) {
        return { message: 'I can tell the time and date, show basic system info, set reminders, save notes, open approved apps or public HTTPS websites with confirmation, search the web with confirmation, copy text with confirmation, and answer questions when a local model is selected.' };
      }
      if (/^(time|what time is it|tell me the time)$/.test(normalized)) {
        return { message: `The time is ${now().toLocaleTimeString()}.` };
      }
      if (/^(date|what is the date|what day is it)$/.test(normalized)) {
        return { message: `Today is ${now().toLocaleDateString()}.` };
      }
      if (/^(system info|computer info)$/.test(normalized)) {
        const name = ({ darwin: 'macOS', win32: 'Windows', linux: 'Linux' })[platform] || 'this computer';
        return { message: `This app is running on ${name}.` };
      }

      const local = await extraCommands(text);
      if (local) return local;
      const draft = parseMessageDraft(text);
      if (draft) return draft;
      const reminder = parseReminderCommand(text, now());
      if (reminder) {
        if (reminder.error) return { message: reminder.error };
        if (!reminders) return { message: 'Local reminders are unavailable.' };
        try {
          if (reminder.type === 'add') {
            const item = await reminders.add(reminder.task, reminder.dueAt);
            return { message: `Reminder ${item.id} set for ${formatReminderTime(item.dueAt)}: ${item.task}` };
          }
          if (reminder.type === 'cancel') {
            const canceled = await reminders.cancel(reminder.id);
            return { message: canceled ? `Canceled reminder ${reminder.id}.` : `There is no pending reminder ${reminder.id}.` };
          }
          const items = await reminders.list();
          if (!items.length) return { message: 'You have no pending reminders.' };
          const upcoming = items.slice(0, 5).map(item => `${item.id}: ${item.task} at ${formatReminderTime(item.dueAt)}`).join('\n');
          const more = items.length > 5 ? `\nShowing the next five of ${items.length} reminders.` : '';
          return { message: upcoming + more };
        } catch (error) {
          return { message: `Could not manage reminders: ${error.message || 'local storage is unavailable.'}` };
        }
      }

      const note = text.match(/^take a note\s+([\s\S]+)$/i);
      if (note) {
        const content = note[1].trim();
        if (!content || content.length > MAX_NOTE_LENGTH) return { message: 'A note must contain 1–4,000 characters.' };
        try {
          await saveNote(content);
          return { message: 'Note saved on this computer.' };
        } catch {
          return { message: 'I could not save that note.' };
        }
      }

      const copy = text.match(/^copy\s+([\s\S]+)$/i);
      if (copy) {
        const content = copy[1];
        if (!content.trim() || content.length > MAX_COPY_LENGTH) return { message: 'Text to copy must contain 1–2,000 characters.' };
        return { message: 'I can copy that text after you confirm.', action: { type: 'copy', text: content, label: 'Copy text to clipboard' } };
      }

      const youtube = text.match(/^search youtube(?: for)?\s+(.+)$/i);
      if (youtube) {
        const q = youtube[1].trim().replace(/[.!?]+$/, '').trim();
        if (!q || q.length > 300) return { message: 'A YouTube search must contain 1–300 characters.' };
        return { message: 'I can open those results after you confirm.', action: { type: 'openUrl', url: 'https://www.youtube.com/results?' + new URLSearchParams({ search_query: q }), label: 'Search YouTube for “' + q.slice(0, 80) + '”' } };
      }
      const search = text.match(/^(?:search(?: the web)? for|web search)\s+([\s\S]+)$/i);
      if (search) {
        const query = search[1].trim().replace(/[.!?]+$/, '').trim();
        if (!query || query.length > 300) return { message: 'A search must contain 1–300 characters.' };
        return {
          message: 'I can open a web search after you confirm.',
          action: { type: 'openUrl', url: `https://www.google.com/search?q=${encodeURIComponent(query)}`, label: `Search the web for “${query.slice(0, 80)}”` },
        };
      }

      const open = text.match(/^open\s+([\s\S]+)$/i);
      if (open) {
        const target = open[1].trim().replace(/[.!?]+$/, '').trim();
        const app = target.toLowerCase();
        const apps = {
          calculator: 'calculator', calc: 'calculator',
          'text editor': 'textEditor', editor: 'textEditor', notepad: 'textEditor',
          browser: 'browser',
          ...(platform === 'win32' ? { chrome: 'chrome', 'google chrome': 'chrome', edge: 'edge', 'microsoft edge': 'edge', paint: 'paint', 'file explorer': 'explorer', explorer: 'explorer', 'task manager': 'taskManager' } : {}),
        };
        if (Object.hasOwn(apps, app)) {
          return { message: `I can open ${target} after you confirm.`, action: { type: 'openApp', app: apps[app], label: `Open ${target}` } };
        }
        const sites = { youtube: 'www.youtube.com', gmail: 'mail.google.com', whatsapp: 'web.whatsapp.com', 'whatsapp web': 'web.whatsapp.com', github: 'github.com', google: 'www.google.com', wikipedia: 'www.wikipedia.org', reddit: 'www.reddit.com', instagram: 'www.instagram.com', maps: 'maps.google.com' };
        const url = Object.hasOwn(sites, app) ? 'https://' + sites[app]
          : /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}(?:\/[^\s]*)?$/i.test(target) ? 'https://' + target : target;
        if (isAllowedHttpsUrl(url)) {
          return { message: 'I can open that website after you confirm.', action: { type: 'openUrl', url, label: `Open ${new URL(url).hostname}` } };
        }
        if (/^[a-z][a-z0-9+.-]*:/i.test(target)) return { message: 'I can only open approved apps or public HTTPS websites.' };
        // Natural app/site requests are interpreted by the local model below.
      }

      try {
        const answer = await chat(text, source);
        if (typeof answer === 'string' && answer.trim()) return { message: answer.slice(0, 8000) };
        if (answer && typeof answer.message === 'string') return answer;
      } catch (error) {
        const message = typeof error?.message === 'string' ? error.message.trim() : '';
        return { message: message ? message.slice(0, 8000) : 'I could not get a reply from the local model. Check that it is running and selected in settings.' };
      }
      return { message: 'I can help with time, date, system info, reminders, notes, approved apps, websites, web searches, and copying text. Select a local model to ask other questions.' };
    },
  };
}

function buildAppCommand(platform, appName, windowsRoot = process.env.SystemRoot || 'C:\\Windows', installRoot) {
  const windowsApps = ['chrome', 'edge', 'paint', 'explorer', 'taskManager'];
  if (!['calculator', 'textEditor', 'browser'].includes(appName) && !(platform === 'win32' && windowsApps.includes(appName))) throw new Error('Unsupported app');
  if (platform === 'win32' && ['chrome', 'edge'].includes(appName)) {
    if (!installRoot || !path.win32.isAbsolute(installRoot)) throw new Error('The browser install path is unavailable.');
    const folder = appName === 'chrome' ? ['Google', 'Chrome', 'Application', 'chrome.exe'] : ['Microsoft', 'Edge', 'Application', 'msedge.exe'];
    return { file: path.win32.join(installRoot, ...folder), args: [] };
  }
  if (platform === 'win32') {
    if (!path.win32.isAbsolute(windowsRoot)) throw new Error('Windows system root is unavailable');
    const names = { calculator: 'calc.exe', textEditor: 'notepad.exe', browser: 'explorer.exe', paint: 'mspaint.exe', explorer: 'explorer.exe', taskManager: 'Taskmgr.exe' };
    return { file: path.win32.join(windowsRoot, 'System32', names[appName]), args: appName === 'browser' ? ['https://example.com'] : [] };
  }
  if (platform === 'darwin') {
    const names = { calculator: 'Calculator', textEditor: 'TextEdit', browser: 'Safari' };
    return { file: '/usr/bin/open', args: ['-a', names[appName]] };
  }
  const names = { calculator: 'gnome-calculator', textEditor: 'gedit', browser: 'xdg-open' };
  return { file: names[appName], args: appName === 'browser' ? ['https://example.com'] : [] };
}

function createConfirmationManager({ now = Date.now, createId = randomUUID, ttlMs = 30_000 } = {}) {
  let pending = null;
  return {
    offer(action, label) {
      pending = { id: createId(), action, label, expiresAt: now() + ttlMs };
      return { id: pending.id, label: pending.label };
    },
    invalidate() {
      pending = null;
    },
    cancel(id) {
      if (pending && pending.id === id) {
        pending = null;
        return { message: 'Action canceled.' };
      }
      return { message: 'That action is no longer pending.' };
    },
    async confirm(id, runAction) {
      const selected = pending;
      if (!selected || typeof id !== 'string' || selected.id !== id || selected.expiresAt <= now()) {
        return { message: 'That confirmation expired or is no longer available.' };
      }
      pending = null;
      try {
        return { message: await runAction(selected.action) };
      } catch {
        return { message: 'I could not complete that action.' };
      }
    },
  };
}

module.exports = {
  createCommandEngine,
  buildAppCommand,
  createConfirmationManager,
  isAllowedHttpsUrl,
  isPublicAddress,
  MAX_COMMAND_LENGTH,
  MAX_NOTE_LENGTH,
  MAX_COPY_LENGTH,
};
