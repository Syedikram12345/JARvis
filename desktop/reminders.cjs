'use strict';

const MAX_TASK = 300;
const MAX_ITEMS = 100;
const MAX_INTERVAL = 30 * 24 * 60;
const UNITS = { minute: 1, hour: 60, day: 1440 };
const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const HELP = 'Try “remind me in 10 minutes to stretch” or “remind me tomorrow at seven PM to revise.”';

function number(text) {
  if (/^\d{1,5}$/.test(text)) return Number(text);
  if (text === 'a' || text === 'an') return 1;
  const i = ONES.indexOf(text);
  if (i >= 0) return i;
  const [tens, unit, extra] = text.replace(/-/g, ' ').split(/\s+/);
  const ten = TENS.indexOf(tens);
  const one = unit == null ? 0 : ONES.indexOf(unit);
  return ten >= 2 && one >= 0 && one <= 9 && extra == null ? ten * 10 + one : NaN;
}

function parseReminderCommand(value, current = new Date()) {
  const input = value.trim();
  if (/^(?:(?:show|list)(?: my)? reminders|what are my reminders)[.!?]*$/i.test(input)) return { type: 'list' };
  if (/^cancel(?: my)? reminder\b/i.test(input)) {
    const match = input.match(/^cancel(?: my)? reminder\s+(?:number\s+)?([\w -]+)[.!?]*$/i);
    const id = match ? number(match[1].toLowerCase().trim()) : NaN;
    return Number.isSafeInteger(id) && id > 0 ? { type: 'cancel', id } : { error: 'Say “list reminders,” then “cancel reminder” followed by its number.' };
  }
  if (!/^remind me\b/i.test(input)) return null;

  const relative = input.match(/^remind me in\s+(.+?)\s+(minutes?|hours?|days?)\s+to\s+(.+)$/i);
  const absolute = input.match(/^remind me\s+(?:(today|tomorrow)\s+)?at\s+(.+?)\s+to\s+(.+)$/i);
  if (!relative && !absolute) return { error: HELP };
  const [, first, second, rawTask] = relative || absolute;
  const task = rawTask.trim();
  if (!task || task.length > MAX_TASK || /[\x00-\x1f\x7f]/.test(task)) return { error: 'A reminder needs 1–300 characters of plain text.' };

  const now = current.getTime();
  if (relative) {
    const minutes = number(first.toLowerCase()) * UNITS[second.toLowerCase().replace(/s$/, '')];
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_INTERVAL) return { error: 'Choose a duration from one minute to 30 days.' };
    return { type: 'add', task, dueAt: now + minutes * 60_000 };
  }

  const clock = second.toLowerCase().trim();
  const explicit = clock.match(/^(.+?)\s*((?:a|p)\s*\.?\s*m\.?)$/);
  const parts = (explicit ? explicit[1] : clock).trim().split(':');
  const hour = number(parts[0]);
  const minute = parts.length === 1 ? 0 : /^\d{2}$/.test(parts[1]) ? Number(parts[1]) : NaN;
  if (parts.length > 2 || !Number.isInteger(hour) || !Number.isInteger(minute) || minute > 59) return { error: HELP };
  if (hour < 0 || hour > 23 || (explicit && (hour < 1 || hour > 12))) return { error: HELP };
  // 00:00–23:59 with a colon is explicit 24-hour notation; a bare hour needs AM/PM.
  if (!explicit && (parts.length !== 2 || !/^\d{2}$/.test(parts[0]))) {
    return { error: 'Was that AM or PM? Repeat the reminder with the full time, for example “remind me at seven PM to revise.”' };
  }
  const targetHour = explicit ? hour % 12 + (explicit[2][0] === 'p' ? 12 : 0) : hour;
  const due = new Date(now);
  if (first?.toLowerCase() === 'tomorrow') due.setDate(due.getDate() + 1);
  due.setHours(targetHour, minute, 0, 0);
  if (!first && due.getTime() <= now) {
    due.setDate(due.getDate() + 1);
    due.setHours(targetHour, minute, 0, 0);
  }
  if (due.getHours() !== targetHour || due.getMinutes() !== minute) return { error: 'That local time does not exist on this date. Choose a different time.' };
  if (due.getTime() <= now) return { error: 'That time has already passed. Choose a future time or say tomorrow.' };
  return { type: 'add', task, dueAt: due.getTime() };
}

function formatReminderTime(dueAt) {
  return new Date(dueAt).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function createReminderStore({ read, write, notify, now = Date.now }) {
  let state;
  let tail = Promise.resolve();
  function serial(fn) {
    const result = tail.then(fn);
    tail = result.catch(() => {});
    return result;
  }
  async function load() {
    if (state) return;
    let raw;
    try { raw = await read(); }
    catch (error) {
      if (error?.code !== 'ENOENT') throw error;
      raw = null;
    }
    const value = raw === null ? { nextId: 1, items: [] } : JSON.parse(raw);
    if (!value || !Number.isSafeInteger(value.nextId) || value.nextId < 1 || !Array.isArray(value.items) || value.items.length > MAX_ITEMS
        || value.items.some(item => !item || !Number.isSafeInteger(item.id) || item.id < 1 || item.id >= value.nextId
          || typeof item.task !== 'string' || !item.task.trim() || item.task.length > MAX_TASK || /[\x00-\x1f\x7f]/.test(item.task)
          || !Number.isSafeInteger(item.dueAt) || item.dueAt <= 0 || item.dueAt > 8.64e15)
        || new Set(value.items.map(item => item.id)).size !== value.items.length) {
      throw new Error('Saved reminders could not be read.');
    }
    state = value;
  }
  const sorted = () => [...state.items].sort((a, b) => a.dueAt - b.dueAt || a.id - b.id);
  async function persist(next) {
    await write(JSON.stringify(next));
    state = next;
  }
  return {
    add: (task, dueAt) => serial(async () => {
      await load();
      if (typeof task !== 'string' || !task.trim() || task.length > MAX_TASK || /[\x00-\x1f\x7f]/.test(task)) throw new Error('Invalid reminder text.');
      if (!Number.isSafeInteger(dueAt) || dueAt <= now() || dueAt > now() + MAX_INTERVAL * 60_000) throw new Error('Choose a future time within 30 days.');
      if (state.items.length >= MAX_ITEMS || state.nextId >= Number.MAX_SAFE_INTEGER) throw new Error('The reminder list is full.');
      const item = { id: state.nextId, task, dueAt };
      await persist({ nextId: state.nextId + 1, items: [...state.items, item] });
      return { ...item };
    }),
    list: () => serial(async () => { await load(); return sorted().map(item => ({ ...item })); }),
    cancel: id => serial(async () => {
      await load();
      if (!state.items.some(item => item.id === id)) return false;
      await persist({ ...state, items: state.items.filter(item => item.id !== id) });
      return true;
    }),
    deliverDue: () => serial(async () => {
      await load();
      const cutoff = now();
      let count = 0;
      for (const item of sorted().filter(item => item.dueAt <= cutoff)) {
        // Keep an undelivered reminder on disk. A crash during delivery can cause a repeat, not a lost reminder.
        if (await notify({ ...item }) === false) continue;
        await persist({ ...state, items: state.items.filter(candidate => candidate.id !== item.id) });
        count++;
      }
      return count;
    }),
  };
}

module.exports = { parseReminderCommand, formatReminderTime, createReminderStore };
