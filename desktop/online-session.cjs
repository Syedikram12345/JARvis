'use strict';

// Explicit, ephemeral grant for short speech uploads, never persisted.
function createOnlineSession({ now = Date.now, durationMs = 10 * 60_000, idleMs = 90_000, maxClips = 24 } = {}) {
  let session = null, serial = 0;
  function active() {
    if (!session) return false;
    const time = now();
    return time < session.until && time < session.idleUntil;
  }
  function stop() { session = null; serial++; }
  function start() {
    const time = now();
    session = { token: ++serial, until: time + durationMs, idleUntil: time + idleMs, count: 0 };
    return session.token;
  }
  function claim() {
    if (!active() || session.count >= maxClips) throw Error('Online conversation ended. Start a new session when ready.');
    session.count++;
    session.idleUntil = Math.min(session.until, now() + idleMs);
    return session.token;
  }
  function valid(token) { return active() && session.token === token; }
  function canContinue() { return active() && session.count < maxClips; }
  return { start, stop, claim, valid, active, canContinue };
}
module.exports = { createOnlineSession };
