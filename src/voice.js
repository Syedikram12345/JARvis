import { useEffect, useRef, useState } from 'react';
export function useVoice({
  desktop,
  onText,
  settings,
  onError,
  onOutputError = onError
}) {
  const [phase, setPhase] = useState('idle');
  const [enabled, setEnabled] = useState(false);
  const current = useRef({
    enabled: false,
    recognition: null,
    timer: null,
    generation: 0,
    speechGeneration: 0,
    oneShot: false,
    consumed: false,
    oneShotTimer: null
  });
  const callbacks = useRef({
    onText,
    onError,
    onOutputError,
    settings
  });
  callbacks.current = {
    onText,
    onError,
    onOutputError,
    settings
  };
  async function pause() {
    current.current.generation++;
    clearTimeout(current.current.timer);
    const recognition = current.current.recognition;
    current.current.recognition = null;
    if (recognition) {
      recognition.onend = null;
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.abort();
    }
    if (desktop) await window.jarvis.stopListening();
  }
  async function interrupt() {
    current.current.speechGeneration++;
    current.current.finishSpeech?.();
    window.speechSynthesis?.cancel();
    if (desktop) {
      await Promise.all([window.jarvis.stopSpeaking(), window.jarvis.stopInterruptListener?.()].filter(Boolean));
    }
    setPhase('idle');
  }
  async function stop() {
    current.current.enabled = false;
    current.current.oneShot = false;
    current.current.consumed = false;
    clearTimeout(current.current.oneShotTimer);
    setEnabled(false);
    await Promise.all([pause(), interrupt()]);
  }
  function fail(message) {
    stop().catch(() => {});
    callbacks.current.onError(message);
  }
  async function listen() {
    if (!current.current.enabled) return;
    const generation = current.current.generation;
    setPhase('starting');
    if (desktop) {
      try {
        await window.jarvis.startListening(current.current.oneShot ? 'once' : undefined);
        if (!current.current.enabled || generation !== current.current.generation) await window.jarvis.stopListening();
      } catch (error) {
        if (generation === current.current.generation) fail(error.message || 'Windows speech could not start. Check your default microphone and installed Windows speech language.');
      }
      return;
    }
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) {
      fail('This browser has no speech recognizer. Run JARVIS on Windows for free local voice recognition. You can still test your microphone in Settings.');
      return;
    }
    const recognition = new Recognition();
    current.current.recognition = recognition;
    recognition.lang = navigator.language || 'en-US';
    recognition.interimResults = false;
    recognition.continuous = false;
    let received = false;
    recognition.onstart = () => setPhase('listening');
    recognition.onresult = event => {
      received = true;
      callbacks.current.onText(event.results[0][0].transcript);
    };
    recognition.onerror = event => {
      if (!current.current.enabled || generation !== current.current.generation) return;
      if (event.error === 'no-speech') return;
      const explanations = {
        'not-allowed': 'Microphone permission is blocked. Allow microphone access for this page in your browser, then try again.',
        'audio-capture': 'No microphone was found. Connect one and select it as your Windows default input.',
        network: 'Your browser’s speech service could not connect. The Windows version uses local speech recognition instead.',
        'service-not-allowed': 'Speech recognition is disabled by this browser. Try the Windows version for local recognition.'
      };
      fail(explanations[event.error] || `Speech recognition failed: ${event.error}. Check Settings → Microphone test.`);
    };
    recognition.onend = () => {
      if (current.current.recognition === recognition) current.current.recognition = null;
      if (!received && current.current.enabled && generation === current.current.generation) current.current.timer = setTimeout(listen, 500);
    };
    try {
      recognition.start();
    } catch {
      fail('The microphone could not start. Check permission and try again.');
    }
  }
  async function start({ once = false } = {}) {
    if (current.current.enabled) return;
    current.current.enabled = true;
    current.current.oneShot = once;
    current.current.consumed = false;
    current.current.generation++;
    setEnabled(true);
    if (once) current.current.oneShotTimer = setTimeout(() => { stop().catch(() => {}); }, 12_000);
    await listen();
  }
  function resume() {
    if (current.current.oneShot) { stop().catch(() => {}); return; }
    if (current.current.enabled) current.current.timer = setTimeout(listen, 300); else setPhase('idle');
  }
  async function playAudio(encoded, volume, onPlaying) {
    const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
    const audio = new Audio(url);
    audio.volume = volume / 100;
    await new Promise((resolve, reject) => {
      let settled = false;
      const finish = error => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        audio.onended = null; audio.onerror = null; audio.onplaying = null;
        audio.pause(); URL.revokeObjectURL(url);
        current.current.finishSpeech = null;
        if (error) reject(error); else resolve();
      };
      const timer = setTimeout(() => finish(new Error('Voice playback timed out.')), 180000);
      current.current.finishSpeech = () => finish();
      audio.onplaying = onPlaying;
      audio.onended = () => finish();
      audio.onerror = () => finish(new Error('The local neural voice returned audio that could not be played.'));
      audio.play().catch(finish);
    });
  }
  async function speak(text) {
    if (!callbacks.current.settings.volume) return;
    const generation = ++current.current.speechGeneration;
    setPhase('thinking');
    try {
      if (desktop) {
        const {
          voice,
          rate,
          volume
        } = callbacks.current.settings;
        if (current.current.enabled && !current.current.oneShot && callbacks.current.settings.bargeIn !== false
          && typeof window.jarvis.startInterruptListener === 'function') {
          await window.jarvis.startInterruptListener().catch(() => {});
        }
        if (generation !== current.current.speechGeneration) return;
        const result = await window.jarvis.speak({
          text: text.slice(0, 2000),
          voice,
          rate,
          volume,
          token: generation
        });
        if (generation !== current.current.speechGeneration || result?.canceled) return;
        if (result?.audio) await playAudio(result.audio, volume, () => {
          if (generation === current.current.speechGeneration) setPhase('speaking');
        });
        if (result?.ok === false) throw new Error(result.message || 'Speech output is unavailable.');
      } else if (window.speechSynthesis) {
        await new Promise(resolve => {
          const utterance = new SpeechSynthesisUtterance(text.slice(0, 2000));
          utterance.rate = 1 + callbacks.current.settings.rate / 20;
          utterance.volume = callbacks.current.settings.volume / 100;
          utterance.voice = window.speechSynthesis.getVoices().find(v => v.name === callbacks.current.settings.voice) || null;
          const timer = setTimeout(() => {
            window.speechSynthesis.cancel();
            finish();
          }, 30000);
          const finish = () => {
            clearTimeout(timer);
            current.current.finishSpeech = null;
            resolve();
          };
          current.current.finishSpeech = finish;
          utterance.onstart = () => { if (generation === current.current.speechGeneration) setPhase('speaking'); };
          utterance.onend = finish;
          utterance.onerror = finish;
          window.speechSynthesis.speak(utterance);
        });
      }
    } catch (error) {
      if (generation === current.current.speechGeneration) callbacks.current.onOutputError(error.message || 'Speech output failed. Check Conversation & voice in Settings.');
    } finally {
      if (generation === current.current.speechGeneration) {
        if (desktop) void window.jarvis.stopInterruptListener?.()?.catch(() => {});
        setPhase('idle');
      }
    }
  }
  useEffect(() => {
    if (!desktop) return;
    return window.jarvis.onSpeech(event => {
      if (event.type === 'speaking' && event.token === current.current.speechGeneration) setPhase('speaking');
      if (!current.current.enabled) return;
      if (event.type === 'ready') setPhase('listening');
      if (event.type === 'interrupt') void interrupt().catch(() => {});
      if (event.type === 'text' && event.text) {
        if (current.current.oneShot) {
          if (current.current.consumed) return;
          current.current.consumed = true;
          clearTimeout(current.current.oneShotTimer);
        }
        callbacks.current.onText(event.text, event);
      }
      if (event.type === 'error') fail(event.message || 'Windows speech recognition stopped. Check Settings for microphone help.');
    });
  }, [desktop]);
  useEffect(() => () => {
    current.current.enabled = false;
    clearTimeout(current.current.oneShotTimer);
    current.current.speechGeneration++;
    current.current.finishSpeech?.();
    pause().catch(() => {});
    if (desktop) {
      window.jarvis.stopSpeaking().catch(() => {});
      void window.jarvis.stopInterruptListener?.()?.catch(() => {});
    }
    window.speechSynthesis?.cancel();
  }, []);
  return {
    phase,
    enabled,
    start,
    stop,
    pause,
    interrupt,
    resume,
    speak
  };
}
