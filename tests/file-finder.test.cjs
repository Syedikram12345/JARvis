'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createFileFinder, normalizeSearchRoot } = require('../desktop/file-finder.cjs');

async function setup(t) {
  const home = await fs.realpath(os.tmpdir());
  const fixture = await fs.mkdtemp(path.join(home, 'jarvis-finder-'));
  t.after(() => fs.rm(fixture, { recursive: true, force: true }));
  const approved = path.join(fixture, 'approved');
  const external = path.join(fixture, 'outside');
  await Promise.all([fs.mkdir(approved), fs.mkdir(external)]);
  let roots = [approved];
  const opened = [];
  const finder = createFileFinder({
    getRoots: async () => roots,
    openPath: async file => { opened.push(file); return ''; },
  });
  return { fixture, approved, external, finder, opened, setRoots: value => { roots = value; } };
}

test('uses only configured folders and proposes a separate numbered open action', async t => {
  const { approved, external, finder, opened } = await setup(t);
  await fs.mkdir(path.join(approved, 'class'));
  const inside = path.join(approved, 'class', 'Syllabus.pdf');
  await fs.writeFile(inside, 'private text never returned');
  await fs.writeFile(path.join(external, 'Outside Syllabus.txt'), 'private');
  const result = await finder.execute('find my syllabus');
  assert.match(result.message, /1\. Syllabus\.pdf/);
  assert.doesNotMatch(result.message, /outside|private text/i);
  assert.equal(result.action, undefined);
  assert.equal(await finder.execute('open YouTube'), null);
  const selected = await finder.execute('open result one');
  assert.equal(selected.action.type, 'openFoundFile');
  assert.equal(selected.action.label, 'Open Syllabus.pdf');
  assert.deepEqual(opened, []);
  assert.equal(await finder.open(selected.action.id), 'Opened Syllabus.pdf.');
  assert.deepEqual(opened, [inside]);
});

test('does not return hidden, executable, shortcut, or HTML files and caps ordered results', async t => {
  const { approved, finder } = await setup(t);
  await fs.mkdir(path.join(approved, '.hidden'));
  await Promise.all([
    '.syllabus.txt', 'syllabus.lnk', 'syllabus.exe', 'syllabus.html',
    'index.txt', 'syllabus.pdf', 'syllabus notes.txt', 'syllabus draft.md',
    'syllabus science.pdf', 'syllabus Z.txt', 'syllabus extra.pdf',
    path.join('.hidden', 'syllabus.txt'),
  ].map(name => fs.writeFile(path.join(approved, name), 'ignored')));
  const result = await finder.execute('find file Syllabus');
  assert.match(result.message, /^1\. syllabus\.pdf/);
  assert.equal(result.message.split('\n').filter(line => /^\d+\./.test(line)).length, 5);
  assert.doesNotMatch(result.message, /lnk|exe|html|index|\.syllabus/);
  assert.equal((await finder.execute('open result 6')).action, undefined);
});

test('refuses stale results, deleted files, and removed folder permissions', async t => {
  const { approved, finder, opened, setRoots } = await setup(t);
  const file = path.join(approved, 'lesson.md');
  await fs.writeFile(file, 'private');
  await finder.execute('find file named lesson');
  const first = (await finder.execute('open result 1')).action.id;
  setRoots([]);
  assert.match(await finder.open(first), /approved folder/);
  assert.match((await finder.execute('find my lesson')).message, /add a folder/i);
  setRoots([approved]);
  await finder.execute('find file lesson');
  const second = (await finder.execute('open result 1')).action.id;
  assert.match(await finder.open(first), /expired or changed/);
  await fs.unlink(file);
  assert.match(await finder.open(second), /could not open/i);
  assert.deepEqual(opened, []);
});

test('rejects a drive root and relative or redirected paths', async t => {
  const { fixture, approved, external, finder, opened, setRoots } = await setup(t);
  assert.equal(await normalizeSearchRoot(approved), approved);
  await assert.rejects(normalizeSearchRoot(path.parse(approved).root), /not an entire drive/);
  await assert.rejects(normalizeSearchRoot('relative-folder'), /this computer/);
  const redirect = path.join(approved, 'redirect');
  try {
    await fs.symlink(external, redirect, process.platform === 'win32' ? 'junction' : 'dir');
  } catch (error) {
    if (error.code === 'EPERM' || error.code === 'EACCES') return t.skip('Symlink creation is not available.');
    throw error;
  }
  await fs.writeFile(path.join(external, 'secret.pdf'), 'private');
  await assert.rejects(normalizeSearchRoot(redirect), /symbolic links|redirected/);
  const child = path.join(external, 'children');
  await fs.mkdir(child);
  await assert.rejects(normalizeSearchRoot(path.join(redirect, 'children')), /symbolic links|redirected/);
  assert.match((await finder.execute('find file secret')).message, /no matching/i);

  const original = path.join(approved, 'class');
  await fs.mkdir(original);
  await fs.writeFile(path.join(original, 'secret.pdf'), 'allowed');
  await finder.execute('find file secret');
  const saved = (await finder.execute('open result 1')).action.id;
  await fs.rename(original, path.join(fixture, 'old'));
  await fs.symlink(external, original, process.platform === 'win32' ? 'junction' : 'dir');
  assert.match(await finder.open(saved), /could not open|no longer available/);
  setRoots([redirect]);
  assert.match((await finder.execute('find file secret')).message, /no approved folders/i);
  assert.deepEqual(opened, []);
});
