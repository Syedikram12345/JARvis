'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseWebLookup, createWebLookup } = require('../desktop/web-lookup.cjs');
const args = { key: 'tvly_fake_setup', query: 'football' };
test('recognizes explicit lookup without intercepting the browser command', () => {
  assert.equal(parseWebLookup('Look up cricket tomorrow'), 'cricket tomorrow');
  assert.equal(parseWebLookup('Look it up: results'), 'results');
  assert.equal(parseWebLookup('Search the web for music'), null);
});
test('uses fixed basic API, filters links, and limits output', async () => {
  const service = createWebLookup({ fetchImpl: async (endpoint, init) => {
    assert.equal(endpoint, 'https://api.tavily.com/search');
    assert.equal(init.redirect, 'error');
    const body = JSON.parse(init.body);
    assert.equal(body.search_depth, 'basic');
    assert.equal(body.include_answer, false);
    assert.equal(body.max_results, 4);
    return Response.json({ results: [
      { url: 'javascript:alert(1)' }, { url: 'http://example.com' },
      { url: 'https://user:secret@example.com' },
      ...Array.from({length: 6}, (_, i) => ({ url: 'https://example.com/' + i, title: ' Link ', content: 'a\nb' })),
    ] });
  } });
  const found = await service.search(args);
  assert.equal(found.length, 4);
  assert.deepEqual(found[0], { title: 'Link', url: 'https://example.com/0', snippet: 'a b' });
});
test('reports rate limit and supports cancellation', async () => {
  const limited = createWebLookup({ fetchImpl: async () => new Response('', { status: 429 }) });
  await assert.rejects(limited.search(args), /rate limit/);
  const waiting = createWebLookup({ fetchImpl: async () => new Promise(() => {}) });
  const pending = waiting.search(args);
  waiting.cancel();
  await assert.rejects(pending, /canceled/);
});
