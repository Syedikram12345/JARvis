'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');

const EXTENSIONS = new Set(['.pdf', '.txt', '.md', '.markdown']);
const MAX_ROOTS = 8;
const MAX_ENTRIES = 3_000;
const MAX_DEPTH = 8;
const MAX_RESULTS = 5;
const SCAN_MS = 1_500;
const RESULT_TTL_MS = 120_000;
const UNSAFE_NAME = /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u;

function samePath(a, b) {
  return path.relative(a, b) === '';
}

function isLocalAbsolute(target) {
  if (typeof target !== 'string' || target.length > 4_096 || UNSAFE_NAME.test(target)) return false;
  if (process.platform === 'win32') return /^[A-Za-z]:[\\/]/.test(target) && !target.slice(2).includes(':');
  return target.startsWith('/') && !target.startsWith('//');
}

async function normalizeSearchRoot(target) {
  if (!isLocalAbsolute(target)) throw new Error('Choose a folder on this computer.');
  const absolute = path.resolve(target);
  const { root } = path.parse(absolute);
  if (samePath(absolute, root)) throw new Error('Choose a specific folder, not an entire drive.');
  const parents = [];
  for (let cursor = absolute; !samePath(cursor, root); cursor = path.dirname(cursor)) parents.push(cursor);
  while (parents.length) {
    const candidate = parents.pop();
    const info = await fs.lstat(candidate);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Choose a directory without symbolic links.');
  }
  const resolved = await fs.realpath(absolute);
  if (!isLocalAbsolute(resolved) || !samePath(resolved, absolute)) throw new Error('Choose a directory without redirected paths.');
  return resolved;
}

function isDocument(name) {
  return !name.startsWith('.') && !name.includes(':') && !UNSAFE_NAME.test(name)
    && EXTENSIONS.has(path.extname(name).toLowerCase());
}

function terms(input) {
  return input.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
}

function asSafeCandidate(file, root) {
  const relative = path.relative(root, file);
  if (!relative || path.isAbsolute(relative)) return false;
  const parts = relative.split(path.sep);
  return parts.every(part => part && !part.startsWith('.') && !part.includes(':') && !UNSAFE_NAME.test(part))
    && isDocument(parts.at(-1));
}

async function validateFile(file, root) {
  if (!asSafeCandidate(file, root)) return false;
  const folder = await normalizeSearchRoot(path.dirname(file));
  if (!samePath(folder, path.dirname(file))) return false;
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink()) return false;
  const real = await fs.realpath(file);
  return samePath(real, file) && asSafeCandidate(real, root);
}

function deadline(promise, end) {
  const remaining = end - performance.now();
  if (remaining <= 0) {
    // The operation may already have been started by the caller.
    void Promise.resolve(promise).catch(() => {});
    return Promise.reject(new Error('File search deadline reached.'));
  }
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('File search deadline reached.')), Math.ceil(remaining)); }),
  ]).finally(() => clearTimeout(timer));
}

function matchScore(name, queryWords) {
  const filename = terms(name).join(' ');
  if (!queryWords.every(word => filename.includes(word))) return -1;
  const base = terms(path.basename(name, path.extname(name))).join(' ');
  const query = queryWords.join(' ');
  if (base === query) return 3;
  if (base.startsWith(query)) return 2;
  if (base.includes(query)) return 1;
  return 0;
}

function compareMatches(a, b) {
  return b.score - a.score || a.name.localeCompare(b.name) || a.file.localeCompare(b.file);
}

function createFileFinder({ getRoots, openPath }) {
  if (typeof getRoots !== 'function' || typeof openPath !== 'function') {
    throw new TypeError('File finder needs root and opener callbacks.');
  }
  let revision = 0;
  let snapshot = { expires: 0, results: [] };

  async function allowedRoots(end) {
    const configured = await deadline(Promise.resolve().then(getRoots), end);
    if (!Array.isArray(configured)) return [];
    const approved = [];
    for (const target of configured.slice(0, MAX_ROOTS)) {
      if (performance.now() >= end) break;
      try {
        const root = await deadline(normalizeSearchRoot(target), end);
        if (!approved.some(item => samePath(root, item))) approved.push(root);
      } catch { /* Moved or inaccessible folders are not scanned. */ }
    }
    return approved;
  }

  async function execute(input) {
    if (typeof input !== 'string') return null;
    const text = input.trim();
    const selected = /^open (?:file )?result (\d{1,2}|one|two|three|four|five)[.!?]?$/i.exec(text);
    if (selected) {
      const raw = selected[1].toLowerCase();
      const slot = Number(raw) || ['one', 'two', 'three', 'four', 'five'].indexOf(raw) + 1;
      const match = Date.now() <= snapshot.expires && snapshot.results[slot - 1];
      if (!match) return { message: 'There is no current result with that number. Search for the file again.' };
      return {
        message: 'Confirm to open this local document.',
        action: { type: 'openFoundFile', id: match.id, label: 'Open ' + match.name.slice(0, 100) },
      };
    }
    const found = /^(?:find (?:my|(?:a |the )?files?)(?: (?:named|called))?|search (?:my )?files for)(?:\s+([\s\S]*))?$/i.exec(text);
    if (!found) return null;
    const token = ++revision;
    snapshot = { expires: 0, results: [] };
    const query = (found[1] || '').trim();
    const queryWords = query.length <= 140 && !UNSAFE_NAME.test(query) ? terms(query) : [];
    if (!queryWords.length || queryWords.length > 18) return { message: 'Say “find my syllabus” or “find file” followed by a filename.' };

    const end = performance.now() + SCAN_MS;
    let roots;
    try { roots = await allowedRoots(end); }
    catch { return { message: 'I could not read your approved folders. Try again.' }; }
    if (!roots.length) return { message: 'No approved folders are available. Add a folder in Settings first.' };

    const matches = [];
    let examined = 0;
    let incomplete = false;
    const directories = roots.map(root => ({ directory: root, root, depth: 0 })).reverse();
    const seen = new Set();
    while (directories.length && performance.now() < end && examined < MAX_ENTRIES) {
      const { directory, root, depth } = directories.pop();
      const key = process.platform === 'win32' ? directory.toLowerCase() : directory;
      if (seen.has(key)) continue;
      seen.add(key);
      let handle;
      try {
        // Check the path again before reading it: directory entries may go stale.
        await deadline(normalizeSearchRoot(directory), end);
        const pending = fs.opendir(directory);
        try { handle = await deadline(pending, end); }
        catch (error) {
          void pending.then(late => late.close()).catch(() => {});
          throw error;
        }
        for (;;) {
          if (examined >= MAX_ENTRIES || performance.now() >= end) { incomplete = true; break; }
          const entry = await deadline(handle.read(), end);
          if (!entry) break;
          examined++;
          if (entry.name.startsWith('.') || entry.name.includes(':') || UNSAFE_NAME.test(entry.name) || entry.isSymbolicLink()) continue;
          const file = path.join(directory, entry.name);
          if (entry.isDirectory()) {
            if (depth < MAX_DEPTH) directories.push({ directory: file, root, depth: depth + 1 });
            else incomplete = true;
          } else if (entry.isFile() && isDocument(entry.name)) {
            const score = matchScore(entry.name, queryWords);
            if (score < 0) continue;
            matches.push({ file, root, name: entry.name, score, id: randomUUID() });
            matches.sort(compareMatches);
            if (matches.length > MAX_RESULTS) matches.pop();
          }
        }
      } catch {
        if (performance.now() >= end) incomplete = true;
      } finally {
        if (handle) void handle.close().catch(() => {});
      }
    }
    incomplete ||= directories.length > 0;
    if (token !== revision) return { message: 'A newer file search replaced this one.' };
    snapshot = { expires: Date.now() + RESULT_TTL_MS, results: matches };
    const limit = incomplete ? ' I stopped at the search limit.' : '';
    if (!matches.length) return { message: 'I found no matching documents in your approved folders.' + limit };
    return {
      message: matches.map((match, index) => (index + 1) + '. ' + match.name).join('\n')
        + '\nSay “open result 1” to choose a document.' + limit,
    };
  }

  async function open(id) {
    const match = Date.now() <= snapshot.expires && snapshot.results.find(item => item.id === id);
    if (!match) return 'That result expired or changed. Search for the file again.';
    try {
      const end = performance.now() + SCAN_MS;
      const approved = await allowedRoots(end);
      if (!approved.some(root => samePath(root, match.root)) || !await deadline(validateFile(match.file, match.root), end)) {
        return 'That file is no longer available in an approved folder.';
      }
      if (!snapshot.results.includes(match) || Date.now() > snapshot.expires) return 'That result expired or changed. Search for the file again.';
      // Read no content here; ask the OS to open the exact approved document.
      const error = await openPath(match.file);
      return error ? 'Windows could not open that document.' : 'Opened ' + match.name + '.';
    } catch {
      return 'I could not open that document. Search again and make sure the file is still there.';
    }
  }

  return { execute, open };
}

module.exports = { createFileFinder, normalizeSearchRoot };
