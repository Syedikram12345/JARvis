'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createStudyMode } = require('../desktop/study-mode.cjs');

function remindersStub() {
  let nextId = 1;
  const items = [];
  return {
    add: async (task, dueAt) => {
      const item = { id: nextId++, task, dueAt };
      items.push(item);
      return item;
    },
    list: async () => items.slice(),
    cancel: async id => {
      const index = items.findIndex(item => item.id === id);
      if (index < 0) return false;
      items.splice(index, 1);
      return true;
    },
  };
}

test('starts exactly one persistent 25-minute focus timer and cancels it after reopening', async () => {
  const reminders = remindersStub();
  const start = Date.UTC(2026, 11, 21, 10);
  let current = start;
  const now = () => new Date(current);
  const study = createStudyMode({ reminders, now });
  assert.deepEqual(await study.execute('open chrome'), null);
  const starts = await Promise.all([study.execute('Start study mode!'), study.execute('start study mode')]);
  assert.match(starts[0].message, /25-minute focus timer/);
  assert.match(starts[1].message, /already running/);
  assert.equal((await reminders.list()).length, 1);
  assert.equal((await reminders.list())[0].dueAt, start + 25 * 60_000);

  current += 10 * 60_000;
  const reopened = createStudyMode({ reminders, now });
  assert.match((await reopened.execute('Study status')).message, /15 minutes left/);
  assert.match((await reopened.execute('Stop study mode')).message, /stopped/);
  assert.equal((await reminders.list()).length, 0);
  assert.match((await study.execute('Study status')).message, /No study timer/);
});

test('study notes stay closed until the caller confirms a specific action', async () => {
  const absent = createStudyMode({ reminders: remindersStub() });
  assert.match((await absent.execute('Open study notes')).message, /No local study notes/);
  const study = createStudyMode({ reminders: remindersStub(), canOpenNotes: async () => true });
  assert.deepEqual((await study.execute('Open study notes')).action, {
    type: 'openStudyNotes', label: 'Open local study notes',
  });
});

test('quizzes one question at a time without revealing the answer before asked', async () => {
  const study = createStudyMode({ reminders: remindersStub() });
  assert.match((await study.execute('show answer')).message, /no quiz running/);
  assert.match((await study.execute('start quiz')).message, /Question 1 of 8/);
  assert.match((await study.execute('show answer')).message, /^Answer: Cache/);
  assert.match((await study.execute('next question')).message, /Question 2 of 8/);
  for (let i = 3; i <= 8; i++) {
    assert.match((await study.execute('next question')).message, new RegExp(`Question ${i} of 8`));
  }
  assert.match((await study.execute('next question')).message, /last question/);
  assert.match((await study.execute('show answer')).message, /no quiz running/);
});

test('does not claim a timer was started when the reminder store fails', async () => {
  const study = createStudyMode({ reminders: { add: async () => { throw Error('read-only'); } } });
  assert.match((await study.execute('start study mode')).message, /couldn’t update/);
});

test('an overdue study reminder cannot block an explicitly requested new session', async () => {
  const reminders = remindersStub();
  let current = Date.UTC(2026, 11, 21, 10);
  const study = createStudyMode({ reminders, now: () => new Date(current) });
  await study.execute('start study mode');
  current += 26 * 60_000;
  assert.match((await study.execute('start study mode')).message, /25-minute focus timer/);
  const items = await reminders.list();
  assert.equal(items.length, 1);
  assert.equal(items[0].dueAt, current + 25 * 60_000);
});
