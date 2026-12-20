import { useEffect, useRef, useState } from 'react';
export function useVoice({
  desktop,
  onText,
  settings,
  onError
}) {
  const [phase, setPhase] = useState('idle');
  const [enabled, setEnabled] = useState(false);
  const current = useRef({
    enabled: false,
    recognition: null,
    timer: null,
    generation: 0
  });
  const callbacks = useRef({
    onText,
    onError,
    settings
  });
  callbacks.current = {
    onText,
    onError,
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
  async function stop() {
    current.current.enabled = false;
    setEnabled(false);
    await pause();
    current.current.finishSpeech?.();
    window.speechSynthesis?.cancel();
    if (desktop) await window.jarvis.stopSpeaking();
    setPhase('idle');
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
        await window.jarvis.startListening();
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
  async function start() {
    if (current.current.enabled) return;
    current.current.enabled = true;
    current.current.generation++;
    setEnabled(true);
    await listen();
  }
  function resume() {
    if (current.current.enabled) current.current.timer = setTimeout(listen, 300);else setPhase('idle');
  }
  async function speak(text) {
    if (!callbacks.current.settings.volume) return;
    setPhase('speaking');
    try {
      if (desktop) {
        const {
          voice,
          rate,
          volume
        } = callbacks.current.settings;
        const result = await window.jarvis.speak({
          text: text.slice(0, 2000),
          voice,
          rate,
          volume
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
          utterance.onend = finish;
          utterance.onerror = finish;
          window.speechSynthesis.speak(utterance);
        });
      }
    } catch (error) {
      callbacks.current.onError(error.message || 'Speech output failed. Choose an installed voice in Settings.');
    } finally {
      setPhase('idle');
    }
  }
  useEffect(() => {
    if (!desktop) return;
    return window.jarvis.onSpeech(event => {
      if (!current.current.enabled) return;
      if (event.type === 'ready') setPhase('listening');
      if (event.type === 'text' && event.text) callbacks.current.onText(event.text);
      if (event.type === 'error') fail(event.message || 'Windows speech recognition stopped. Check Settings for microphone help.');
    });
  }, [desktop]);
  useEffect(() => () => {
    current.current.enabled = false;
    pause().catch(() => {});
    if (desktop) window.jarvis.stopSpeaking().catch(() => {});
    window.speechSynthesis?.cancel();
  }, []);
  return {
    phase,
    enabled,
    start,
    stop,
    pause,
    resume,
    speak
  };
}
