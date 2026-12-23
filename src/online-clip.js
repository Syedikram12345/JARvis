// One short, deliberate local capture. No audio leaves this module.
function makeAbortError() {
  return new DOMException('Canceled.', 'AbortError');
}

export async function captureOnlineClip({ signal, onListening } = {}) {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder || !window.AudioContext) {
    throw new Error('Online voice recording is not available in this window.');
  }
  if (signal?.aborted) throw makeAbortError();
  const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'].find(type => MediaRecorder.isTypeSupported(type));
  if (!mime) throw new Error('This device could not record a compatible audio clip.');
  let stream, context, permissionTimeout;
  const start = navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }, video: false });
  // If permission resolves after a cancel/timeout, stop the late-arriving stream.
  let gaveUp = false;
  start.then(late => { if (gaveUp) for (const track of late.getTracks()) track.stop(); }, () => {});
  let cancelPermission;
  try {
    stream = await Promise.race([start, new Promise((_, reject) => {
      cancelPermission = () => { gaveUp = true; reject(makeAbortError()); };
      signal?.addEventListener('abort', cancelPermission, { once: true });
      permissionTimeout = setTimeout(() => { gaveUp = true; reject(new Error('Microphone permission was not available in time.')); }, 8_000);
    })]);
  } finally {
    clearTimeout(permissionTimeout);
    if (cancelPermission) signal?.removeEventListener('abort', cancelPermission);
  }
  try {
    if (signal?.aborted) throw makeAbortError();
    context = new AudioContext();
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);
    let contextTimeout;
    try {
      await Promise.race([context.resume(), new Promise((_, reject) => {
        contextTimeout = setTimeout(() => reject(new Error('Could not start the microphone audio meter.')), 2_000);
      })]);
    } finally { clearTimeout(contextTimeout); }
    if (signal?.aborted) throw makeAbortError();
    const recorder = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 32_000 });
    return await new Promise((resolve, reject) => {
      const parts = [];
      const data = new Float32Array(analyser.fftSize);
      let lastSound = 0, windows = 0, size = 0, error, maxTimer, tick, settled = false;
      function finish(result, failure) {
        if (settled) return;
        settled = true;
        clearInterval(tick);
        clearTimeout(maxTimer);
        signal?.removeEventListener('abort', abort);
        if (failure) reject(failure); else resolve(result);
      }
      function stop(failure) {
        if (failure) error = failure;
        if (recorder.state !== 'inactive') recorder.stop();
        else finish(null, error);
      }
      function abort() { stop(makeAbortError()); for (const track of stream.getTracks()) track.stop(); }
      signal?.addEventListener('abort', abort, { once: true });
      recorder.ondataavailable = event => {
        size += event.data.size;
        if (size > 1_048_576) { stop(new Error('Audio clip was too large.')); return; }
        if (event.data.size) parts.push(event.data);
      };
      recorder.onerror = () => stop(new Error('Microphone recording failed.'));
      recorder.onstop = async () => {
        if (error || signal?.aborted) return finish(null, error || makeAbortError());
        if (windows < 3 || !parts.length) return finish(null, null);
        try {
          const bytes = new Uint8Array(await new Blob(parts, { type: mime }).arrayBuffer());
          finish({ bytes, mime });
        } catch (failure) { finish(null, failure); }
      };
      try {
        recorder.start(250);
        onListening?.();
        tick = setInterval(() => {
          analyser.getFloatTimeDomainData(data);
          const rms = Math.sqrt(data.reduce((sum, value) => sum + value * value, 0) / data.length);
          if (rms > 0.012) { windows++; lastSound = performance.now(); }
          if (windows >= 3 && performance.now() - lastSound > 850) stop();
        }, 60);
        maxTimer = setTimeout(() => stop(), 7_500);
      } catch (failure) { stop(failure); }
    });
  } finally {
    for (const track of stream.getTracks()) track.stop();
    if (context) void context.close().catch(() => {});
  }
}
