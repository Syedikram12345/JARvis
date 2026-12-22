'use strict';
const MAX_QUERY = 300;
const MAX_RESPONSE = 128 * 1024;
const API = 'https://api.tavily.com/search';
function plain(value, limit) {
  return typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, limit) : '';
}
function parseWebLookup(text) {
  if (typeof text !== 'string') return null;
  const match = text.trim().match(/^(?:look\s+it\s+up\s*:\s*|look\s+up\s+|look\s+on\s+the\s+web\s+for\s+)(.+)$/i);
  if (!match) return null;
  const query = plain(match[1], MAX_QUERY + 1);
  return query && query.length <= MAX_QUERY ? query : null;
}
function source(item) {
  if (typeof item?.url !== 'string' || item.url.length > 2048 || /[\p{Cc}\p{Cf}]/u.test(item.url)) return null;
  let url;
  try { url = new URL(item.url); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname) return null;
  const title = plain(item.title, 140) || url.hostname;
  return { title, url: url.href, snippet: plain(item.content, 420) };
}
function createWebLookup({ fetchImpl = globalThis.fetch } = {}) {
  let active;
  async function search({ key, query } = {}) {
    if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{10,256}$/.test(key)) throw Error('Enter a valid Tavily API key.');
    query = plain(query, MAX_QUERY + 1);
    if (!query || query.length > MAX_QUERY) throw Error('Enter a web search query up to 300 characters.');
    if (active) throw Error('A web lookup is already running.');
    const controller = new AbortController();
    active = controller;
    let timedOut = false;
    let interrupt;
    const aborted = new Promise((_, reject) => {
      interrupt = () => reject(Error(timedOut ? 'Web lookup timed out.' : 'Web lookup canceled.'));
      controller.signal.addEventListener('abort', interrupt, { once: true });
    });
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, 12_000);
    try {
      const operation = (async () => {
        let rsp;
        try {
          rsp = await fetchImpl(API, {
            method: 'POST', redirect: 'error', signal: controller.signal,
            headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
            body: JSON.stringify({ query, search_depth: 'basic', max_results: 4,
              include_answer: false, include_raw_content: false, include_images: false, auto_parameters: false }),
          });
        } catch { throw Error('Could not reach web lookup. Check your connection and try again.'); }
        if (!rsp.ok) {
          if ([401,403].includes(rsp.status)) throw Error('Tavily rejected the API key.');
          if ([429,432,433].includes(rsp.status)) throw Error('The Tavily quota or rate limit was reached. Wait or check your plan.');
          throw Error('Web lookup failed. Try again.');
        }
        if (Number(rsp.headers?.get('content-length')) > MAX_RESPONSE || !rsp.body?.getReader) throw Error('Invalid web lookup response.');
        const reader = rsp.body.getReader();
        const parts = [];
        let size = 0;
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > MAX_RESPONSE) {
              void reader.cancel().catch(() => {});
              throw Error('Invalid web lookup response.');
            }
            parts.push(Buffer.from(value));
          }
        } catch { throw Error('Could not read the web lookup response.'); }
        finally { reader.releaseLock(); }
        let json;
        try { json = JSON.parse(Buffer.concat(parts, size).toString('utf8')); }
        catch { throw Error('Invalid web lookup response.'); }
        if (!Array.isArray(json?.results)) throw Error('Invalid web lookup response.');
        const seen = new Set();
        const results = [];
        for (const item of json.results.slice(0, 20)) {
          const entry = source(item);
          if (!entry || seen.has(entry.url)) continue;
          seen.add(entry.url);
          results.push(entry);
          if (results.length === 4) break;
        }
        return results;
      })();
      return await Promise.race([operation, aborted]);
    } finally {
      controller.signal.removeEventListener('abort', interrupt);
      clearTimeout(timer);
      if (active === controller) active = null;
    }
  }
  return { search, cancel: () => active?.abort() };
}
module.exports = { parseWebLookup, createWebLookup };
