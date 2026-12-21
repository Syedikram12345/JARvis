'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createLocalMemory } = require('../desktop/local-memory.cjs');

function fixture(initial = null) {
  let stored = initial;
  let writes = 0;
  const read = async () => stored;
  const write = async data => { writes++; stored = data; };
  return {
    open: () => createLocalMemory({ read, write }),
    stat: () => ({ stored, writes }),
  };
}

test('stores only explicit facts and recalls them across a fresh instance', async () => {
  const storage = fixture();
  const memory = storage.open();
  assert.equal(await memory.execute('I like apples'), null);
  assert.match((await memory.execute('remember I like apples')).message, /for example/);
  assert.equal(storage.stat().writes, 0);
  assert.match((await memory.execute('Remember that Favorite Fruit is mango.')).message, /Saved/);
  assert.equal((await storage.open().execute('Recall favorite fruit?')).message, 'Favorite Fruit is mango.');
  assert.match((await memory.execute('What do you remember?')).message, /Favorite Fruit/);
  assert.doesNotMatch((await memory.execute('What do you remember?')).message, /mango/);
});

test('forget requires one exact label and cannot perform wildcard deletion', async () => {
  const storage = fixture();
  const memory = storage.open();
  await memory.execute('Remember color is green');
  await memory.execute('Remember color code is sage');
  for (const text of ['Forget *', 'Forget all', 'Forget col']) assert.match((await memory.execute(text)).message, /exact label/);
  assert.match((await memory.execute('Forget COLOR!')).message, /Forgot/);
  assert.match((await storage.open().execute('Recall color code')).message, /sage/);
  assert.match((await memory.execute('Recall color')).message, /exact label/);
});

test('blocks obvious secrets without putting them in replies or on disk', async () => {
  const storage = fixture();
  const memory = storage.open();
  for (const text of [
    'Remember my password is hunter2',
    'Remember secret is 1234',
    'Remember wifi pIn is 4321',
    'Remember note is sk-example1234567890123456789',
    'Remember note is 4111 1111 1111 1111',
    'Remember API key is abcdef',
    'Remember note is my ｐａｓｓｗｏｒｄ',
  ]) {
    const result = await memory.execute(text);
    assert.match(result.message, /won’t save/);
    assert.doesNotMatch(result.message, /hunter2|4321|sk-example|4111|abcdef/);
  }
  assert.equal(storage.stat().writes, 0);
});

test('serializes writes and updates the same label instead of duplicating it', async () => {
  const storage = fixture();
  const memory = storage.open();
  await Promise.all([memory.execute('Remember today plan is study'), memory.execute('Remember Today Plan is exercise')]);
  assert.equal(JSON.parse(storage.stat().stored).facts.length, 1);
  assert.match((await storage.open().execute('Recall today plan')).message, /exercise/);
});

test('a failed write never updates in-memory facts, and a damaged store is not overwritten', async () => {
  const failed = createLocalMemory({ read: async () => null, write: async () => { throw Error('read-only'); } });
  assert.match((await failed.execute('Remember fruit is mango')).message, /No changes were confirmed/);
  assert.match((await failed.execute('Recall fruit')).message, /exact label/);
  const storage = fixture('{invalid JSON');
  assert.match((await storage.open().execute('Remember fruit is mango')).message, /No changes were confirmed/);
  assert.equal(storage.stat().writes, 0);
});

test('bounds facts and text lengths without evicting remembered facts', async () => {
  const storage = fixture();
  const memory = storage.open();
  assert.match((await memory.execute('Remember item is ' + 'a'.repeat(241))).message, /short plain-text/);
  for (let index = 0; index < 50; index++) await memory.execute(`Remember Item ${index} is a fact`);
  assert.match((await memory.execute('Remember extra is another fact')).message, /is full/);
  assert.match((await memory.execute('Recall Item 0')).message, /a fact/);
  assert.equal(JSON.parse(storage.stat().stored).facts.length, 50);
});
