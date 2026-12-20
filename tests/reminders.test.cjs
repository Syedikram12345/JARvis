'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { parseReminderCommand, createReminderStore } = require('../desktop/reminders.cjs');
const { createCommandEngine } = require('../desktop/commands.cjs');

const evening = new Date(2026, 11, 20, 20, 15);

test('parses spoken and numeric delays without a model', () => {
  assert.deepEqual(parseReminderCommand('Remind me in twenty-five minutes to stretch', evening), {
    type: 'add', task: 'stretch', dueAt: evening.getTime() + 25 * 60_000,
  });
  assert.equal(parseReminderCommand('Remind me in 2 hours to study', evening).dueAt, evening.getTime() + 120 * 60_000);
  assert.equal(parseReminderCommand('Remind me in an hour to study', evening).dueAt, evening.getTime() + 60 * 60_000);
  assert.equal(parseReminderCommand('Search the web for reminders', evening), null);
});

test('clarifies ambiguous times and reads explicit next occurrence', () => {
  assert.match(parseReminderCommand('Remind me at seven to study', evening).error, /AM or PM/);
  assert.equal(parseReminderCommand('Remind me at seven P.M. to study', evening).dueAt, new Date(2026, 11, 21, 19).getTime());
  assert.equal(parseReminderCommand('Remind me tomorrow at 07:30 to study', evening).dueAt, new Date(2026, 11, 21, 7, 30).getTime());
  assert.equal(parseReminderCommand('Remind me tomorrow at 12 AM to study', evening).dueAt, new Date(2026, 11, 21, 0).getTime());
  assert.match(parseReminderCommand('Remind me today at 19:00 to study', evening).error, /passed/);
});

test('rejects impossible times, too-long reminders and empty tasks', () => {
  for (const command of [
    'Remind me in 0 minutes to study', 'Remind me in 31 days to study',
    'Remind me at 25:00 to study', 'Remind me at 19:99 to study',
    'Remind me in 10 minutes to ', 'Remind me in 1 minute to ' + 'a'.repeat(301),
  ]) assert.equal(typeof parseReminderCommand(command, evening).error, 'string', command);
});

test('reminder commands work through the command engine and never call AI', async () => {
  const engine = createCommandEngine({
    now: () => evening,
    chat: () => assert.fail('reminder went to the model'),
    reminders: {
      add: async (task, dueAt) => ({ id: 1, task, dueAt }),
      list: async () => [{ id: 1, task: 'revise Computer Fundamentals', dueAt: evening.getTime() + 60_000 }],
      cancel: async id => id === 1,
    },
  });
  assert.match((await engine.execute('Jarvis, remind me in one minute to revise Computer Fundamentals')).message, /Reminder 1 set for .*revise Computer Fundamentals/);
  assert.match((await engine.execute('List my reminders')).message, /^1: revise Computer Fundamentals/);
  assert.equal((await engine.execute('Cancel reminder number one')).message, 'Canceled reminder 1.');
  assert.match((await engine.execute('Remind me at seven to study')).message, /AM or PM/);
});

test('persists across restarts, catches up after a clock jump, and delivers once', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-reminders-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'reminders.json');
  let now = evening.getTime();
  const seen = [];
  const makeStore = () => createReminderStore({
    now: () => now,
    read: () => fs.readFile(file, 'utf8'),
    write: content => fs.writeFile(file, content),
    notify: reminder => seen.push(reminder.task),
  });
  const first = makeStore();
  const [stretch, study] = await Promise.all([first.add('stretch', now + 60_000), first.add('study', now + 120_000)]);
  assert.equal(stretch.id, 1);
  assert.equal(study.id, 2);
  assert.equal(await first.deliverDue(), 0);
  now += 150_000;
  const reopened = makeStore();
  assert.equal(await reopened.deliverDue(), 2);
  assert.deepEqual(seen, ['stretch', 'study']);
  assert.equal(await makeStore().deliverDue(), 0);
  assert.deepEqual(await reopened.list(), []);
  assert.equal((await reopened.add('again', now + 60_000)).id, 3);
});

test('cancellation persists and a failed notification is retried', async () => {
  let file = null;
  let now = 2_000;
  let submitted = 0;
  const makeStore = () => createReminderStore({
    now: () => now,
    read: async () => file,
    write: async contents => { file = contents; },
    notify: () => ++submitted > 1,
  });
  const store = makeStore();
  const item = await store.add('cancel this', 3_000);
  await store.add('retry this', 3_100);
  assert.equal(await store.cancel(item.id), true);
  assert.equal(await store.cancel(item.id), false);
  const reopened = makeStore();
  now = 4_000;
  assert.equal(await reopened.deliverDue(), 0);
  assert.equal((await reopened.list()).length, 1);
  assert.equal(await reopened.deliverDue(), 1);
  assert.equal(submitted, 2);
  assert.deepEqual(await reopened.list(), []);
});

test('does not claim a reminder was saved when storage fails', async () => {
  let file = null;
  let fail = true;
  const store = createReminderStore({
    now: () => 2_000,
    read: async () => file,
    write: async contents => { if (fail) throw Error('disk full'); file = contents; },
    notify: () => true,
  });
  await assert.rejects(store.add('test', 3_000), /disk full/);
  assert.deepEqual(await store.list(), []);
  fail = false;
  assert.equal((await store.add('test', 3_000)).id, 1);
});
