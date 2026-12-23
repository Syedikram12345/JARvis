import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowRight, Check, ChevronLeft, Command, Mic, Power, Settings, Shield, Volume2, X } from 'lucide-react';
import { useVoice } from './voice';
import { evaluateSpokenInput } from './spoken-input';
import { captureOnlineClip } from './online-clip';
import VoiceCheck from './voice-check';
import { AnswerEvidence, WebLookupSettings } from './answer-evidence';
import './styles.css';
const desktop = Boolean(window.jarvis);
const defaults = { color: '#9c92ff', voice: '', rate: 0, volume: 80, alwaysOnTop: true, model: '', speechEngine: 'windows', neuralVoice: 'af_heart', allowApps: true, allowWeb: true, allowClipboard: true, allowNotes: true, preferredName: 'Boss', onboardingComplete: false, micEnabled: true, speakTypedReplies: false, speechCulture: '', onlineSpeech: false, voiceAliases: [], voiceCheckDone: false, webLookup: false, defaultAnswerRoute: 'offline', launchAtLogin: false, bargeIn: true, searchFolders: [] };
const colors = [
  { name: 'Iris', value: '#9c92ff' }, { name: 'Glacier', value: '#72cbe8' },
  { name: 'Jade', value: '#7bd9b1' }, { name: 'Rose', value: '#ed9eb8' }, { name: 'Amber', value: '#e8bc7c' }
];
function previewSettings() {
  try {
    const stored = JSON.parse(localStorage.getItem('jarvis.preferences') || '{}');
    return { ...defaults,
      color: colors.some(c => c.value === stored.color) ? stored.color : defaults.color,
      volume: Number.isInteger(stored.volume) && stored.volume >= 0 && stored.volume <= 100 ? stored.volume : 80,
      rate: Number.isInteger(stored.rate) && Math.abs(stored.rate) <= 10 ? stored.rate : 0,
      voice: typeof stored.voice === 'string' ? stored.voice : '',
      preferredName: typeof stored.preferredName === 'string' ? stored.preferredName.slice(0, 40) : 'Boss',
      onboardingComplete: stored.onboardingComplete === true
    };
  } catch { return defaults; }
}
function Jelly({ phase, dragging, tilt }) {
  return <div className={`jelly-space ${phase} ${dragging ? 'dragging' : ''}`} style={{ '--tilt': `${tilt}deg` }} aria-hidden="true">
    <div className="jelly-aura" /><div className="jelly-shadow" /><div className="jelly-spring"><div className="jelly-body">
      <div className="jelly-core" /><div className="jelly-ribbon ribbon-one" /><div className="jelly-ribbon ribbon-two" /><div className="jelly-rim" /><div className="jelly-shine" /><div className="jelly-glint" />
      <span className="jelly-face"><i className="jelly-eye jelly-eye-left" /><i className="jelly-eye jelly-eye-right" /><i className="jelly-mouth" /></span>
    </div></div>
  </div>;
}
function App() {
  const [settings, setSettings] = useState(desktop ? defaults : previewSettings);
  const [status, setStatus] = useState({ voices: [], speechAvailable: false });
  const [panel, setPanel] = useState('none');
  const [message, setMessage] = useState('');
  const [streamText, setStreamText] = useState('');
  const [receipt, setReceipt] = useState(null);
  const [evidence, setEvidence] = useState(null);
  const [rating, setRating] = useState('');
  const [nextAnswer, setNextAnswer] = useState('');
  const lastInput = useRef('');
  const [retryNotice, setRetryNotice] = useState('');
  const [onlinePhase, setOnlinePhase] = useState('');
  const [onlineSessionOn, setOnlineSessionOn] = useState(false);
  const onlineSessionRef = useRef(false);
  const onlineControl = useRef(null);
  const [error, setError] = useState('');
  const [voiceError, setVoiceError] = useState('');
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState(null);
  const [saved, setSaved] = useState('');
  const [name, setName] = useState(settings.preferredName);
  const [welcomeMic, setWelcomeMic] = useState(true);
  const micChanging = useRef(false);
  const pushChanging = useRef(false);
  const [folderBusy, setFolderBusy] = useState(false);
  const [model, setModel] = useState('');
  const [menu, setMenu] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [tilt, setTilt] = useState(0);
  const [position, setPosition] = useState(null);
  const drag = useRef(null);
  const busyRef = useRef(false);
  const requestId = useRef(0);
  const live = useRef({});
  const panelBody = useRef(null);
  const streamTarget = useRef(null);
  const menuRef = useRef(null);
  const jellyRef = useRef(null);
  const initialized = useRef(false);
  const previousPanel = useRef('none');
  const voice = useVoice({ desktop, settings, onText: (text, event) => handleSpeech(event || { text }), onError: setError, onOutputError: setVoiceError });
  const [browserVoices, setBrowserVoices] = useState([]);
  useEffect(() => { if (panelBody.current) panelBody.current.scrollTop = 0; }, [panel]);
  useEffect(() => {
    if (!desktop || typeof window.jarvis.onReplyChunk !== 'function') return;
    return window.jarvis.onReplyChunk(chunk => {
      if (chunk?.clientId !== requestId.current || streamTarget.current !== chunk.clientId || typeof chunk.message !== 'string') return;
      setStreamText(chunk.message.slice(0, 8000));
    });
  }, []);
  useEffect(() => {
    if (desktop) window.jarvis.setPanel(panel).catch(e => setError(e.message));
    if (panel === 'none' && previousPanel.current !== 'none') jellyRef.current?.focus({ preventScroll: true });
    previousPanel.current = panel;
  }, [panel]);
  useEffect(() => {
    if (menu) menuRef.current?.querySelector('button')?.focus();
  }, [menu]);
  async function persist(patch) {
    if (desktop) {
      const next = await window.jarvis.saveSettings(patch);
      setSettings(next.settings); setStatus(next);
      return next.settings;
    }
    const next = { ...live.current.settings, ...patch };
    localStorage.setItem('jarvis.preferences', JSON.stringify(next));
    setSettings(next);
    return next;
  }
  async function welcome(preferredName, micEnabled = true) {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError('');
    try {
      if (desktop) await window.jarvis.cancelVoiceCheck?.();
      const chosen = preferredName.trim() || 'Boss';
      const next = await persist({ preferredName: chosen, onboardingComplete: true, ...(desktop ? { micEnabled } : {}) });
      setName(chosen); setPanel('none');
      if (desktop && next.speechEngine === 'neural') await voice.speak(`Welcome, ${chosen}.`);
      if (desktop && next.micEnabled === true) await voice.start();
    } catch (e) { setError(e.message || 'Could not save your name.'); }
    finally { busyRef.current = false; setBusy(false); }
  }
  useEffect(() => {
    async function initialize() {
      try {
        const next = desktop ? await window.jarvis.getStatus() : { settings: previewSettings(), voices: [] };
        if (initialized.current) return;
        initialized.current = true;
        setStatus(next); setSettings(next.settings); setWelcomeMic(next.settings.micEnabled !== false); setName(next.settings.preferredName || 'Boss'); setModel(next.settings.model || '');
        if (!next.settings.onboardingComplete) setPanel('welcome');
        else if (desktop && next.settings.micEnabled === true) await voice.start();
      } catch (e) { setError(e.message); }
    }
    initialize();
    const refresh = () => setBrowserVoices(window.speechSynthesis?.getVoices() || []);
    refresh(); window.speechSynthesis?.addEventListener('voiceschanged', refresh);
    return () => window.speechSynthesis?.removeEventListener('voiceschanged', refresh);
  }, []);
  function cancelOnlineCapture() {
    if (!onlineControl.current) return;
    onlineControl.current.abort();
    onlineSessionRef.current = false; setOnlineSessionOn(false);
    void window.jarvis?.cancelOnline?.()?.catch(() => {});
    setOnlinePhase('');
  }
  useEffect(() => () => {
    onlineControl.current?.abort();
    if (desktop) void window.jarvis.cancelOnline?.()?.catch(() => {});
  }, []);

  async function startOnlineSession() {
    if (!desktop || onlineControl.current || pushChanging.current) {
      if (desktop) await window.jarvis.cancelOnline?.();
      return;
    }
    const controller = new AbortController();
    onlineControl.current = controller;
    onlineSessionRef.current = true; setOnlineSessionOn(true);
    setMenu(null); setPanel('command'); setMessage('Online conversation active. Speak naturally.');
    setError(''); setReceipt(null); setEvidence(null); setRating(''); setRetryNotice('');
    requestId.current++; busyRef.current = false; setBusy(false); setConfirmation(null);
    try {
      await window.jarvis.cancelReply();
      await voice.stop();
      while (!controller.signal.aborted && (await window.jarvis.onlineSessionStatus()).active) {
        // Each utterance is recorded locally; no sound means no upload. The next
        // recording starts only after its preceding reply has finished speaking.
        if (controller.signal.aborted) break;
        setOnlinePhase('starting');
        const clip = await captureOnlineClip({ signal: controller.signal, onListening: () => setOnlinePhase('listening') });
        if (controller.signal.aborted) break;
        setOnlinePhase('');
        if (!clip) continue;
        const heard = await window.jarvis.transcribeOnline(clip);
        if (controller.signal.aborted) break;
        if (!heard) continue;
        await live.current.handleSpeech({ text: heard }, true);
      }
      if (!controller.signal.aborted) setRetryNotice('Online conversation ended. Start another when ready.');
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure.message || 'Online speech stopped. Start another session when ready.');
    } finally {
      onlineSessionRef.current = false; setOnlineSessionOn(false);
      if (onlineControl.current === controller) {
        onlineControl.current = null;
        await window.jarvis.cancelOnline?.().catch(() => {});
      }
      setOnlinePhase('');
      if (!controller.signal.aborted && live.current.settings.micEnabled === true && ['none', 'command', 'response'].includes(live.current.panel)) await voice.start().catch(e => setError(e.message));
    }
  }
  async function stopOnlineSession({ resumeLocal = true } = {}) {
    cancelOnlineCapture();
    requestId.current++; busyRef.current = false; setBusy(false); setStreamText('');
    await window.jarvis.cancelReply();
    setConfirmation(null);
    await voice.stop();
    setMessage('Online conversation ended.');
    if (resumeLocal && live.current.settings.micEnabled === true && ['none', 'command', 'response'].includes(live.current.panel)) await voice.start();
  }
  async function openPanel(next) {
    cancelOnlineCapture();
    const preserveReply = next === 'command' && !busyRef.current;
    requestId.current++; busyRef.current = false; setBusy(false);
    if (!preserveReply) {
      if (desktop) await window.jarvis.cancelReply();
      setConfirmation(null);
    }
    setMenu(null); setSaved(''); setVoiceError(''); setStreamText('');
    streamTarget.current = null;
    if (next !== 'command') setError('');
    await voice.stop(); setPanel(next);
    if (desktop && live.current.settings.micEnabled === true && ['none', 'command'].includes(next)) await voice.start();
  }
  async function setMicrophone(enabled) {
    if (micChanging.current) return;
    micChanging.current = true;
    setError('');
    try {
      if (!enabled) {
        cancelOnlineCapture();
        requestId.current++; busyRef.current = false; setBusy(false); setConfirmation(null);
        await voice.stop();
      }
      if (desktop) await persist({ micEnabled: enabled });
      if (enabled) {
        setPanel('none');
        await voice.start();
      }
    } catch (error) { setError(error.message || 'Could not change microphone settings.'); }
    finally { micChanging.current = false; }
  }
  async function toggleListening() {
    setMenu(null);
    const enabled = desktop && typeof live.current.settings.micEnabled === 'boolean' ? live.current.settings.micEnabled : voice.enabled;
    await setMicrophone(!enabled);
  }
  async function pushToTalk() {
    if (!desktop || !live.current.settings.onboardingComplete) return;
    if (onlineControl.current) { cancelOnlineCapture(); return; }
    if (pushChanging.current) return;
    pushChanging.current = true;
    setError('');
    setMenu(null);
    try {
      if (busyRef.current) {
        requestId.current++; busyRef.current = false; setBusy(false); setConfirmation(null);
        await window.jarvis.cancelReply();
      }
      await voice.stop();
      setPanel('none');
      if (live.current.settings.onlineSpeech && typeof window.jarvis.transcribeOnline === 'function') {
        const controller = new AbortController();
        onlineControl.current = controller;
        setOnlinePhase('starting');
        try {
          const clip = await captureOnlineClip({ signal: controller.signal, onListening: () => setOnlinePhase('listening') });
          if (!clip) {
            void window.jarvis.cancelOnline?.()?.catch(() => {});
            if (!controller.signal.aborted) await handleSpeech({ text: '' }, true);
          } else {
            setOnlinePhase('');
            const text = await window.jarvis.transcribeOnline(clip);
            if (!controller.signal.aborted) await handleSpeech({ text }, true);
          }
        } catch (failure) {
          if (!controller.signal.aborted) {
            setError(failure.message || 'Online voice could not transcribe. Use Windows speech or try again.');
          }
        } finally {
          onlineControl.current = null;
          setOnlinePhase('');
          if (live.current.settings.micEnabled === true && ['none', 'command', 'response'].includes(live.current.panel)) await voice.start();
        }
      } else {
        await voice.start({ once: live.current.settings.micEnabled !== true });
      }
    } catch (error) { setError(error.message || 'Push-to-talk could not start.'); }
    finally { pushChanging.current = false; }
  }
  async function changeFolders(remove) {
    if (!desktop || folderBusy) return;
    setSaved('');
    setFolderBusy(true);
    try {
      const { folders } = remove ? await window.jarvis.removeSearchFolder(remove) : await window.jarvis.addSearchFolder();
      setSettings(prev => ({ ...prev, searchFolders: folders }));
      setSaved('Search folders updated.');
    } catch (error) { setSaved(error.message || 'Could not update search folders.'); }
    finally { setFolderBusy(false); }
  }
  async function navigate(next) {
    if (next === 'online-session-start') return startOnlineSession();
    if (next === 'online-session-ended') { if (onlineSessionRef.current) return stopOnlineSession(); return; }
    if (next === 'push-to-talk') return pushToTalk();
    if (next === 'toggle-listen' || next === 'listen') return toggleListening();
    if (next === 'hide') { setMenu(null); if (!desktop || !live.current.settings.micEnabled) return voice.stop(); return; }
    if (['none', 'settings', 'admin', 'command', 'welcome'].includes(next)) return openPanel(next);
  }
  live.current = { settings, panel, welcome, navigate, openPanel, toggleListening, handleSpeech, confirmation };
  useEffect(() => desktop ? window.jarvis.onNavigate(next => live.current.navigate(next).catch(e => setError(e.message))) : undefined, []);
  useEffect(() => {
    const keys = e => {
      if (e.key === 'Escape' && live.current.panel !== 'welcome') { e.preventDefault(); setMenu(null); live.current.openPanel('none'); }
      if (e.shiftKey && e.ctrlKey && !desktop) {
        const action = { s: 'settings', t: 'command', l: 'toggle-listen', j: 'none' }[e.key.toLowerCase()];
        if (action) { e.preventDefault(); live.current.navigate(action); }
      }
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, []);
  async function update(patch) {
    setSaved('');
    try { await persist(patch); setConfirmation(null); setSaved('Saved on this computer.'); }
    catch (e) { setSaved(e.message || 'Could not save settings.'); }
  }
  async function handleSpeech(event, online = false) {
    if (busyRef.current) return;
    const decision = evaluateSpokenInput(event, live.current.settings.voiceAliases);
    if (decision.kind === 'ignore' && !online) return;
    const attemptedApproval = /^(?:jarvis[,: ]+)?(?:yes|approve|confirm|cancel|no)[.!?]*$/i.test(decision.text);
    const explicitSessionApproval = online && onlineSessionRef.current && live.current.confirmation && /^jarvis[,: ]+(?:confirm|cancel)[.!?]*$/i.test(decision.text);
    const cloudApproval = online && attemptedApproval && (!!live.current.confirmation || /confirm|approve/i.test(decision.text)) && !explicitSessionApproval;
    if (decision.kind !== 'accept' || cloudApproval) {
      const notice = cloudApproval ? (onlineSessionRef.current && live.current.confirmation ? 'Say JARVIS confirm or JARVIS cancel for that action.' : 'Use the Confirm or Cancel button for that action.') : 'I didn’t catch that. Try again.';
      setRetryNotice(notice);
      setReceipt({ source: 'voice', route: 'retry', input: decision.heard || 'No clear speech detected', confidence: decision.confidence, online });
      setError('');
      setMessage(notice);
      if (online || live.current.settings.micEnabled === false || ['command', 'response'].includes(live.current.panel)) setPanel('response');
      await voice.pause();
      await voice.speak(notice);
      voice.resume();
      return;
    }
    return submit(decision.text, 'voice', { ...decision, online });
  }
  async function submit(raw, source = 'typed', recognition = null) {
    const text = raw.trim();
    if (!text || busyRef.current) return;
    if (source === 'typed' && onlineSessionRef.current) { cancelOnlineCapture(); await voice.stop(); }
    const command = text.replace(/[.!?]+$/, '').toLowerCase().replace(/^(?:(?:hey|hi|hello)[, ]+)?jarvis\b[, ]*(?:please\s+)?/i, '').trim();
    const requestedRoute = /^(?:use the web this time|look it up this time)$/.test(command) ? 'web'
      : /^(?:stay offline|answer offline|local answer this time)$/.test(command) ? 'offline' : '';
    if (requestedRoute) {
      const notice = requestedRoute === 'web' ? 'I’ll look up your next question.' : 'I’ll answer your next question offline.';
      setNextAnswer(requestedRoute);
      setMessage(notice);
      setInput(''); setEvidence(null); setReceipt(null); setRating('');
      if (source === 'voice') {
        await voice.pause();
        await voice.speak(notice);
        voice.resume();
      }
      return;
    }
    const speakThis = source === 'voice' || live.current.settings.speakTypedReplies === true;
    const showReply = recognition?.online || source !== 'voice' || (desktop && live.current.settings.micEnabled === false) || ['command', 'response'].includes(live.current.panel);
    if (['stop online conversation', 'end online conversation', 'stop conversation', 'end conversation', 'go offline', 'switch to offline'].includes(command) && onlineSessionRef.current) return stopOnlineSession();
    if (['start online conversation', 'start online voice'].includes(command) && desktop) return window.jarvis.beginOnlineSession();
    if (['stop', 'stop talking'].includes(command)) {
      await voice.interrupt();
      voice.resume();
      return;
    }
    if (/^(?:open|show)(?: the)? (?:chat|chat box|conversation)$/.test(command)) return openPanel('command');
    if (/^(?:close|hide)(?: the)? (?:chat|chat box|conversation)$/.test(command)) return openPanel('none');
    if (['stop listening', 'go to sleep', 'mute microphone', 'mute the microphone'].includes(command)) { await setMicrophone(false); setPanel('none'); return; }
    if (['new conversation', 'clear conversation', 'forget this conversation'].includes(command)) {
      if (desktop) await window.jarvis.clearConversation();
      setMessage('Conversation cleared.'); setReceipt(null); setConfirmation(null);
      if (showReply) setPanel('response');
      await voice.pause();
      if (speakThis) await voice.speak('Conversation cleared.');
      voice.resume(); return;
    }
    if (command === 'open settings') return openPanel('settings');
    const id = ++requestId.current;
    const isApproval = confirmation && ['confirm', 'yes', 'approve', 'cancel', 'no'].includes(command);
    const explicitRoute = /^(?:answer (?:offline|locally|without (?:the )?web)|look (?:it )?up|look on the web for)\b/i.test(command);
    const knownCommand = /^(?:open|launch|search|find|copy|draft|remind|remember|recall|forget|start|stop|list|who made you|who created you|what time is it|what is the date|show me)\b/i.test(command) || /^(?:hey|hi|hello|jarvis|thanks|thank you|are you there|how are you)$/.test(command);
    const outgoing = !isApproval && !explicitRoute && !knownCommand && command && nextAnswer
      ? nextAnswer === 'web' ? 'Look up ' + text : 'Answer offline: ' + text : text;
    if (outgoing !== text) setNextAnswer('');
    lastInput.current = recognition?.heard || text;
    setEvidence(null); setRating('');
    setError(''); setVoiceError(''); setMessage(''); setStreamText(''); setReceipt(null); setRetryNotice('');
    streamTarget.current = showReply ? id : null;
    busyRef.current = true; setBusy(true); setInput('');
    try {
      await voice.pause();
      let result;
      if (desktop) {
        if (confirmation && ['confirm', 'yes', 'approve'].includes(command)) result = await window.jarvis.confirm(confirmation.id);
        else if (confirmation && ['cancel', 'no'].includes(command)) result = await window.jarvis.cancel(confirmation.id);
        else result = await window.jarvis.execute(outgoing, source, id);
      } else if (/\b(time|date)\b/.test(command)) result = { message: new Date().toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'short' }) };
      else result = { message: 'This is a visual preview. Run the Windows companion for local voice and computer commands. Nothing was changed on your computer.' };
      if (id !== requestId.current) return;
      streamTarget.current = null;
      setStreamText(''); setMessage(result.message); setConfirmation(result.confirmation || null);
      if (result.evidence) setEvidence({ type: result.evidence, sources: result.sources || [], checkedAt: result.checkedAt });
      else if (result.receipt?.route === 'local') setEvidence({ type: 'offline-command', sources: [] });
      if (result.receipt) setReceipt({
        ...result.receipt, source, input: (recognition?.heard || text).slice(0, 260),
        interpreted: recognition?.heard && recognition.heard !== text ? text : '',
        confidence: recognition?.confidence, online: recognition?.online,
      });
      if (showReply) setPanel('response');
      const spoken = result.confirmation ? (onlineSessionRef.current ? `${result.confirmation.label}? Say JARVIS confirm or JARVIS cancel.` : recognition?.online ? `${result.confirmation.label}? Use Confirm or Cancel.` : `${result.confirmation.label}? Say confirm to approve, or cancel.`) : result.message;
      if (speakThis) await voice.speak(spoken);
    } catch (e) { if (id === requestId.current) { const failure = e.message || 'That request could not be completed.'; setError(failure); if (showReply) setPanel('response'); else await voice.speak(failure); } }
    finally { if (id === requestId.current) { streamTarget.current = null; setStreamText(''); busyRef.current = false; setBusy(false); voice.resume(); } }
  }
  async function correctRequest() {
    const heard = (busyRef.current ? lastInput.current : receipt?.input) || lastInput.current || '';
    await openPanel('command');
    setInput(heard);
    setRating('misheard');
  }
  function showMenu(e) {
    e.preventDefault();
    if (desktop) window.jarvis.showMenu().catch(err => setError(err.message));
    else setMenu({ x: Math.max(8, Math.min(e.clientX || innerWidth / 2, innerWidth - 248)), y: Math.max(8, Math.min(e.clientY || innerHeight / 2, innerHeight - 300)) });
  }
  function pointerDown(e) {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = e.currentTarget.getBoundingClientRect();
    drag.current = { x: e.clientX, y: e.clientY, left: rect.left, top: rect.top, moved: false, lastX: e.screenX };
  }
  function pointerMove(e) {
    const state = drag.current;
    if (!state) return;
    const dx = e.clientX - state.x, dy = e.clientY - state.y;
    if (!state.moved && Math.hypot(dx, dy) > 5) {
      state.moved = true; setDragging(true);
      if (desktop) window.jarvis.beginDrag().catch(err => setError(err.message));
    }
    if (!state.moved) return;
    setTilt(Math.max(-16, Math.min(16, (e.screenX - state.lastX) * .9)));
    state.lastX = e.screenX;
    if (!desktop) setPosition({ x: Math.max(0, Math.min(innerWidth - 160, state.left + dx)), y: Math.max(0, Math.min(innerHeight - 180, state.top + dy)) });
  }
  function pointerEnd(e) {
    const state = drag.current;
    drag.current = null; setDragging(false); setTilt(0);
    if (state?.moved && desktop) window.jarvis.endDrag().catch(() => {});
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (state && !state.moved && e.type === 'pointerup') toggleListening();
  }
  useEffect(() => {
    const stop = () => { drag.current = null; setDragging(false); setTilt(0); if (desktop) window.jarvis.endDrag().catch(() => {}); };
    window.addEventListener('blur', stop);
    return () => { window.removeEventListener('blur', stop); if (desktop) window.jarvis.endDrag().catch(() => {}); };
  }, []);
  const voices = desktop ? status.voices || [] : browserVoices;
  function applyStatus(next) {
    if (next?.settings) { setSettings(next.settings); setStatus(next); }
  }
  async function refreshLocalSettings(forceSpeech = false) {
    if (desktop) {
      const next = await window.jarvis.getStatus(forceSpeech === true);
      setSettings(next.settings);
      setStatus(next);
    }
  }
  const phase = onlinePhase || (voice.phase === 'speaking' ? 'speaking'
    : busy ? 'idle' : desktop && settings.micEnabled === false && !voice.enabled ? 'muted'
    : ['listening', 'starting'].includes(voice.phase) ? voice.phase : 'idle');
  return <main className={`${desktop ? 'native' : 'preview'} ${panel !== 'none' ? 'panel-open' : ''}`} style={{ '--jelly-color': settings.color }}>
    {panel === 'none' && <button ref={jellyRef} className="jelly-button" style={!desktop && position ? { position: 'fixed', left: position.x, top: position.y } : undefined}
      aria-label={voice.enabled ? 'Stop listening' : 'Start listening'} title={error || voiceError || retryNotice ? `${error || voiceError || retryNotice} · Right-click → Open chat for details` : 'Click to mute or unmute · Drag to move · Right-click for controls'}
      onContextMenu={showMenu} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerEnd} onPointerCancel={pointerEnd} onLostPointerCapture={e => { if (drag.current) pointerEnd(e); }}
      onClick={e => { if (e.detail === 0) toggleListening(); }} onKeyDown={e => { if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) showMenu(e); }}>
      <Jelly phase={phase} dragging={dragging} tilt={tilt} />
      <span className="sr-only" role="status">{error || (phase === 'listening' ? 'I’m listening' : phase === 'speaking' ? 'Speaking' : phase === 'starting' ? 'Connecting to your microphone' : phase === 'muted' ? 'Microphone muted' : 'Tap to talk')}</span>
    </button>}
    {menu && <><div className="menu-dismiss" onPointerDown={() => setMenu(null)} /><div ref={menuRef} className="context-menu" role="menu" aria-label="Companion controls" style={{ left: menu.x, top: menu.y }} onKeyDown={e => {
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
        e.preventDefault(); const items = [...menuRef.current.querySelectorAll('button')]; const index = items.indexOf(document.activeElement);
        items[e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
      }
    }}><span className="menu-label">JARVIS <i /> COMPANION</span>
      <button role="menuitem" onClick={toggleListening}><Mic size={15} />{voice.enabled ? 'Stop listening' : 'Start listening'}<kbd>⇧ Ctrl L</kbd></button>
      <button role="menuitem" onClick={() => openPanel('command')}><Command size={15} />Open chat<kbd>⇧ Ctrl T</kbd></button>
      <div className="menu-rule" /><button role="menuitem" onClick={() => openPanel('settings')}><Settings size={15} />Settings<kbd>⇧ Ctrl S</kbd></button>
      <button role="menuitem" onClick={() => openPanel('admin')}><Shield size={15} />Owner controls</button>
      <div className="menu-rule" /><small>Browser preview · no desktop access</small>
    </div></>}
    {panel === 'welcome' && <section className="welcome-card" aria-label="Welcome to JARVIS">
      <div className="welcome-orb"><Jelly phase="idle" /></div><span className="eyebrow">A LITTLE PRESENCE. ALL YOURS.</span>
      <h1>Hello, Boss.</h1><p>I’m JARVIS. What should I call you?</p>
      <form onSubmit={e => { e.preventDefault(); welcome(name, welcomeMic); }}><label className="field-label" htmlFor="welcome-name">Your name or nickname</label><input id="welcome-name" autoFocus maxLength={40} value={name} onChange={e => setName(e.target.value)} placeholder="Boss" /><button className="primary-button" disabled={busy}>Make yourself at home <ArrowRight size={16} /></button></form>
      {desktop && <label className="field-hint"><input type="checkbox" checked={welcomeMic} onChange={e => setWelcomeMic(e.target.checked)} disabled={busy} /> Keep the microphone on while JARVIS is running</label>}
      {desktop && <VoiceCheck compact settings={settings} applyStatus={applyStatus} playSample={() => voice.speak('I’m JARVIS. Your speaker is working.')} />}
      {desktop && <LocalSetup compact onReady={refreshLocalSettings} />}
      {error && <p role="alert">{error}</p>}<div className="welcome-hints"><span>Click to talk</span><span>Drag to move</span><span>Right-click for more</span></div>
      <small>{desktop ? 'Free, local voice. You can mute the mic at any time from the right-click or tray menu.' : 'Visual preview. Windows voice and desktop actions need the Windows download.'}</small>
    </section>}
    {['command', 'response'].includes(panel) && <section className="response-card" aria-label="Conversation"><header><span className="eyebrow">{onlineSessionOn ? 'ONLINE VOICE · ACTIVE' : error ? 'LET’S FIX THAT' : voice.enabled ? 'LET’S TALK' : 'JARVIS'}</span><button aria-label="Back to companion" onClick={() => openPanel('none')}><X size={17} /></button></header>
      <div className="response-content">{desktop && settings.onlineSpeech && (onlineSessionOn ? <><button className="outline-button" onClick={() => stopOnlineSession()}>Stop online conversation</button><p className="field-hint" role="status">{onlinePhase === 'listening' ? 'Listening online…' : voice.phase === 'speaking' ? 'Speaking · mic paused' : busy ? 'Mic paused for reply' : 'Online session · short speech clips sent to Groq'}</p></> : <button className="outline-button" onClick={() => window.jarvis.beginOnlineSession().catch(e => setError(e.message))}>Start online conversation</button>)}{!onlineSessionOn && (busy || voice.phase === 'speaking' || voice.enabled) && <button className="outline-button" onClick={() => openPanel('command')}>Stop reply</button>}{(error || message) && <p className={`response ${error ? 'error' : ''}`} role={error ? 'alert' : 'status'}>{error || message}</p>}
      {streamText && !error && <p className="response response-stream" aria-live="off">{streamText}</p>}
      {!message && !error && !busy && <p className="response-idle">Ask a question or give a command.</p>}
      {!onlineSessionOn && retryNotice.startsWith('Online conversation ended') && <p className="field-hint">{retryNotice}</p>}{receipt && <details className="request-receipt" open={receipt.route === 'retry' || undefined}><summary>Last request</summary><dl>
        <dt>{receipt.source === 'voice' ? 'Heard' : 'Typed'}</dt><dd>{receipt.input}</dd>
        {receipt.interpreted && <><dt>Interpreted as</dt><dd>{receipt.interpreted}</dd></>}
        <dt>Recognized by</dt><dd>{receipt.source === 'typed' ? 'Keyboard' : receipt.online ? 'Online Whisper' : 'Windows speech'}</dd>
        <dt>Handled by</dt><dd>{receipt.route === 'retry' ? 'Asked to retry; not sent to AI' : receipt.route === 'web' ? 'Web lookup' : receipt.route === 'model' ? 'Local AI' : 'Offline command'}</dd>
        {receipt.firstMs != null && <><dt>First text</dt><dd>{receipt.firstMs} ms</dd></>}
        {receipt.elapsedMs != null && <><dt>Answer ready</dt><dd>{receipt.elapsedMs} ms</dd></>}
      </dl></details>}
      {evidence && <AnswerEvidence evidence={evidence} onOpen={url => submit('Open ' + url)} />}
      {receipt && <details className="request-receipt answer-feedback"><summary>Feedback</summary>
        <div className="ai-actions">
          <button className="outline-button" onClick={() => setRating('helpful')}>Helpful</button>
          <button className="outline-button" onClick={() => setRating('wrong')}>Wrong answer</button>
          {receipt.source === 'voice' && <button className="outline-button" onClick={correctRequest}>Heard me wrong</button>}
        </div>
        {rating && <p className="field-hint">{rating === 'helpful' ? 'Marked helpful for this reply.' : rating === 'wrong' ? 'Marked wrong. You can ask a more specific question or look it up.' : 'Edit what JARVIS heard and send it again. No rule was saved.'}</p>}
      </details>}
      {busy && lastInput.current && <button className="panel-link" onClick={correctRequest}>Stop and correct</button>}
      {nextAnswer && <p className="field-hint">Next question: {nextAnswer === 'web' ? 'web lookup' : 'offline only'}.</p>}
      {voiceError && <p className="field-hint" role="alert">{voiceError}</p>}
      {(error || voiceError) && <button className="panel-link" onClick={() => openPanel('settings')}>{voiceError ? 'Check voice settings' : 'Check microphone settings'} <ArrowRight size={14} /></button>}
      {confirmation && <div className="confirmation"><p>{confirmation.label}</p><button disabled={busy} onClick={() => submit('confirm')}>Confirm</button><button disabled={busy} onClick={() => submit('cancel')}>Cancel</button></div>}</div>
      <form className="command-form" onSubmit={e => { e.preventDefault(); submit(input); }}><input autoFocus aria-label="Your command" placeholder="Ask me something…" maxLength={5000} value={input} onChange={e => setInput(e.target.value)} /><button aria-label="Send command" disabled={busy || !input.trim()}><ArrowRight size={18} /></button></form>
    </section>}
    {['settings', 'admin'].includes(panel) && <aside className="settings-panel" aria-label={panel === 'admin' ? 'Owner controls' : 'User settings'}><div className="panel-heading"><button className="round-button" aria-label="Back to companion" onClick={() => openPanel('none')}><ChevronLeft size={18} /></button><div><span className="eyebrow">{panel === 'admin' ? 'LOCAL ADMINISTRATION' : 'MAKE IT YOURS'}</span><h2>{panel === 'admin' ? 'Owner controls' : 'Your companion'}</h2></div><span className="panel-icon">{panel === 'admin' ? <Shield size={18} /> : <Settings size={18} />}</span></div>
      <div className="panel-body" ref={panelBody}>{panel === 'settings' ? <>
        <section className="setting-section"><h3>What should I call you?</h3><form className="name-form" onSubmit={async e => { e.preventDefault(); await update({ preferredName: name.trim() || 'Boss' }); }}><input aria-label="Your name" value={name} maxLength={40} onChange={e => setName(e.target.value)} /><button className="outline-button">Save name</button></form></section><section className="setting-section"><h3>A color that feels like you.</h3><p>The same presence. A different mood.</p><div className="color-options">{colors.map(c => <button key={c.name} title={c.name} aria-label={`${c.name} color`} aria-pressed={settings.color === c.value} style={{
                '--swatch': c.value
              }} onClick={() => update({
                color: c.value
              })}>{settings.color === c.value && <Check size={17} />}</button>)}</div></section>
        {desktop && <section className="setting-section" aria-label="Windows startup and voice controls">
          <h3>Startup and voice controls</h3>
          <Toggle label="Launch at Windows sign-in" value={settings.launchAtLogin === true} onChange={value => update({ launchAtLogin: value })} disabled={!status.startupSupported} />
          <Toggle label="Let ‘Jarvis, stop’ interrupt speech" value={settings.bargeIn !== false} onChange={value => update({ bargeIn: value })} />
          <p className="field-hint">Ctrl+Shift+Space interrupts and starts listening. If muted, it listens for one request only and then mutes again.</p>
        </section>}
        {desktop && <section className="setting-section" aria-label="File search folders">
          <h3>Private file search</h3>
          <p className="field-hint">JARVIS looks at filenames only in the local folders you choose. Say “Find my syllabus,” then “Open result one.”</p>
          <button className="outline-button" disabled={folderBusy} onClick={() => changeFolders()}>Add search folder</button>
          {(settings.searchFolders || []).map(folder => <div className="field-hint" key={folder} style={{ overflowWrap: 'anywhere' }}>
            <span>{folder}</span> <button className="outline-button" disabled={folderBusy} aria-label={'Remove ' + folder} onClick={() => changeFolders(folder)}>Remove</button>
          </div>)}
        </section>}
        {desktop && <VoiceCheck settings={settings} applyStatus={applyStatus} playSample={() => voice.speak('I’m JARVIS. Your speaker is working.')} />}
        {desktop && <WebLookupSettings settings={settings} update={update} refresh={refreshLocalSettings} />}
        {desktop && <SpeechSettings settings={settings} status={status} update={update} refresh={refreshLocalSettings} />}
        {desktop && <LocalSetup onReady={refreshLocalSettings} autoStart={settings.manageLocalServices === true}
          onAutoStart={value => update({ manageLocalServices: value })} />}
        {desktop && <Toggle label="Read typed answers aloud" value={settings.speakTypedReplies} onChange={value => update({ speakTypedReplies: value })} />}
        <AISettings settings={settings} update={update} onClear={async () => { await voice.stop(); await window.jarvis.clearConversation(); setMessage(''); setConfirmation(null); }} />
        <section className="setting-section"><h3>Find your voice.</h3><label className="field-label" htmlFor="voice">Installed voice</label><select id="voice" value={settings.voice} onChange={e => update({
              voice: e.target.value
            })}><option value="">System default</option>{voices.map(v => <option key={v.name} value={v.name}>{v.name}</option>)}</select><p>Free Windows voices. Quality depends on the voices installed on your PC; no paid voice service is used.</p><label className="range-label" htmlFor="volume">Volume <span>{settings.volume}%</span></label><input id="volume" type="range" min="0" max="100" value={settings.volume} onChange={e => update({
              volume: Number(e.target.value)
            })} /><label className="range-label" htmlFor="rate">Speaking pace <span>{settings.rate === 0 ? 'Natural' : settings.rate > 0 ? 'Faster' : 'Slower'}</span></label><input id="rate" type="range" min="-10" max="10" value={settings.rate} onChange={e => update({
              rate: Number(e.target.value)
            })} /><button className="outline-button" disabled={busy} onClick={async () => {
              busyRef.current = true;
              setBusy(true);
              try {
                await voice.stop();
                await voice.speak(`Hello, ${settings.preferredName || 'Boss'}. I’m right here.`);
              } finally {
                busyRef.current = false;
                setBusy(false);
              }
            }}><Volume2 size={15} /> Test voice</button></section>
        <section className="setting-section"><h3>Let’s check your microphone.</h3><p>{desktop ? 'Local Windows speech recognition. Your audio stays on this computer.' : 'This browser may use an online speech service. The Windows version uses local recognition without an API key.'}</p><MicTest />{desktop && status.speechError && <p className="diagnostic-error">{status.speechError}</p>}<details><summary>Still not hearing you?</summary><ol><li>In Windows Settings → System → Sound, choose your microphone as the default input.</li><li>In Privacy & security → Microphone, allow desktop apps to access it.</li><li>Install a speech-capable language under Time & language → Language & region. Restart JARVIS afterward.</li><li>In browser preview, allow this page’s microphone permission. A moving level confirms input, not speech-service support. Embedded previews may block microphone access; use a separate browser tab or the Windows companion.</li></ol></details></section>
        <section className="setting-section"><Toggle label="Stay above other windows" value={settings.alwaysOnTop} disabled={!desktop} onChange={value => update({
              alwaysOnTop: value
            })} /><p>{desktop ? 'Drag the jelly itself. Ctrl+Shift+J brings JARVIS back.' : 'Available in the Windows companion, not this preview.'}</p></section>
        <section className="setting-section shortcuts"><h3>At your fingertips.</h3><p>Right-click the jelly for everything else.</p><dl><dt>Show / hide</dt><dd>Ctrl Shift J</dd><dt>Listen / stop</dt><dd>Ctrl Shift L</dd><dt>Talk once / interrupt</dt><dd>Ctrl Shift Space</dd><dt>Settings</dt><dd>Ctrl Shift S</dd><dt>Open chat</dt><dd>Ctrl Shift T</dd><dt>Back to jelly</dt><dd>Esc</dd></dl></section><button className="panel-link" onClick={() => openPanel('admin')}><Shield size={16} /> Owner controls <ArrowRight size={15} /></button>
      </> : <>
        <div className="owner-notice"><Shield size={19} /><p>These controls apply only to this computer. They are not a remote admin service or an authentication boundary. Anyone using this Windows account can change them.</p></div>
        <section className="setting-section"><h3>Decide what’s allowed.</h3><p>Actions still ask for confirmation. Changing a permission cancels any pending action.</p>{[['allowApps', 'Open supported applications'], ['allowWeb', 'Open websites & web searches'], ['allowClipboard', 'Write to clipboard'], ['allowNotes', 'Save local notes']].map(([key, label]) => <Toggle key={key} label={label} value={settings[key]} disabled={!desktop} onChange={value => update({
              [key]: value
            })} />)}</section>
        <section className="setting-section"><h3>Optional local intelligence.</h3><p>Basic commands need no AI model. Chat automatically uses an installed Ollama model. Set a specific model here or in Settings. No subscription or API key; it uses your computer’s memory and processing power.</p><label htmlFor="local-model" className="field-label">Installed Ollama model name</label><input id="local-model" className="text-field" disabled={!desktop} value={model} onChange={e => setModel(e.target.value)} placeholder="Empty = automatically choose an installed model" maxLength={100} /><button disabled={!desktop} className="outline-button" onClick={() => update({
              model: model.trim()
            })}>Save local model <Check size={14} /></button><small className="field-hint">Connects only to 127.0.0.1:11434. JARVIS never downloads models automatically.</small></section>
        <section className="setting-section"><h3>No hidden access.</h3><p>Microphone audio is processed on this PC and not saved. Mute anytime. No remote monitoring. No arbitrary terminal commands. Your notes and preferences remain in your Windows user profile.</p><p>Voice commands are not speaker authentication. Turn listening off around untrusted audio.</p></section><button className="panel-link" onClick={() => openPanel('settings')}><Settings size={16} /> User settings <ArrowRight size={15} /></button>
      </>}</div><div className="panel-footer"><span role="status">{error || saved || (desktop ? 'Stored on this computer' : 'Preview · appearance saved in this browser')}</span>{desktop && <button aria-label="Quit JARVIS" onClick={() => window.jarvis.quit()}><Power size={14} /> Quit</button>}</div>
    </aside>}
  </main>;
}

function Toggle({
  label,
  value,
  onChange,
  disabled
}) {
  return <label className="toggle-row"><span>{label}</span><input type="checkbox" role="switch" checked={Boolean(value)} disabled={disabled} onChange={e => onChange(e.target.checked)} /><span className="toggle-track" /></label>;
}
function SpeechSettings({ settings, status, update, refresh }) {
  const [key, setKey] = useState('');
  const [online, setOnline] = useState(null);
  const [note, setNote] = useState('');
  const [working, setWorking] = useState(false);
  useEffect(() => {
    if (typeof window.jarvis.onlineStatus === 'function') window.jarvis.onlineStatus().then(setOnline).catch(() => {});
  }, []);
  const languages = [...new Set([settings.speechCulture, ...(status.recognizerLanguages || [])].filter(Boolean))];
  async function manageKey(remove) {
    setNote(''); setWorking(true);
    try {
      setOnline(remove ? await window.jarvis.removeOnlineKey() : await window.jarvis.saveOnlineKey(key));
      setKey('');
      if (remove) await refresh();
      setNote(remove ? 'Online speech disabled and the key removed.' : 'Key saved to Windows secure storage.');
    } catch (error) { setNote(error.message || 'Could not change the key.'); }
    finally { setWorking(false); }
  }
  return <section className="setting-section speech-check" aria-label="Speech recognition">
    <h3>Speech recognition</h3>
    <label className="field-label" htmlFor="speech-culture">Windows speech language</label>
    <select id="speech-culture" value={settings.speechCulture || ''} onChange={e => update({ speechCulture: e.target.value })}>
      <option value="">Automatic{status.recognizerCulture ? ' · ' + status.recognizerCulture : ''}</option>
      {languages.map(language => <option key={language} value={language}>{language}</option>)}
    </select>
    <p className="field-hint">Choose English (India), shown as en-IN, if it’s installed and works better for your mic or accent.</p>
    <button className="outline-button" onClick={() => refresh(true).catch(error => setNote(error.message))}>Recheck speech languages</button>
    {online?.available && <details><summary>Optional online transcription</summary>
      <p className="field-hint">Talk once or an explicitly started online conversation can upload short mic clips to Groq Whisper. Normal listening stays offline. Start online conversation from the jelly’s right-click menu or chat. Say “stop listening” or “stop conversation” to end the online session. JARVIS has no billing setup and never upgrades your plan. Use a key from a Groq Free Plan account; it has usage limits. A key from a paid account can incur charges.</p>
      <label className="field-label" htmlFor="online-speech-key">Groq Free Plan API key</label>
      <input id="online-speech-key" type="password" value={key} onChange={e => setKey(e.target.value)} autoComplete="off" placeholder={online.configured ? 'Key saved' : 'gsk_…'} maxLength={164} />
      <div className="ai-actions">
        <button className="outline-button" disabled={working || !key.trim()} onClick={() => manageKey(false)}>Save API key</button>
        {online.configured && <button className="outline-button" disabled={working} onClick={() => manageKey(true)}>Remove key</button>}
      </div>
      <Toggle label="Allow online speech when I start it" value={settings.onlineSpeech === true} disabled={!online.configured} onChange={value => update({ onlineSpeech: value })} />
    </details>}
    {note && <p role="status" className="field-hint">{note}</p>}
  </section>;
}
function LocalSetup({ compact = false, onReady, autoStart = false, onAutoStart }) {
  const [current, setCurrent] = useState(null);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const onReadyRef = useRef(onReady);
  const lastState = useRef('');
  onReadyRef.current = onReady;
  const backend = desktop && typeof window.jarvis.localSetupStatus === 'function';
  useEffect(() => {
    if (!backend) return;
    let active = true;
    let timer;
    const refresh = async () => {
      try {
        const next = await window.jarvis.localSetupStatus();
        if (!active) return;
        setCurrent(next);
        if (next.state === 'ready' && lastState.current !== 'ready') void onReadyRef.current?.().catch(() => {});
        lastState.current = next.state;
      } catch { /* A closed native window can stop responding. */ }
      if (active) timer = setTimeout(refresh, 1100);
    };
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [backend]);
  if (!backend || !current?.available) return null;
  const running = ['running', 'confirming', 'canceling'].includes(current.state);
  async function start() {
    setWorking(true); setError('');
    try { setCurrent(await window.jarvis.startLocalSetup()); }
    catch (e) { setError(e.message || 'Could not start local setup.'); }
    finally { setWorking(false); }
  }
  async function cancel() {
    try { setCurrent(await window.jarvis.cancelLocalSetup()); }
    catch (e) { setError(e.message || 'Could not stop setup.'); }
  }
  return <section className={compact ? 'setting-section welcome-setup' : 'setting-section'} aria-label="Local AI and voice setup">
    {!compact && <h3>Set up AI and natural voice</h3>}
    <p className="field-hint">JARVIS checks for Ollama, Qwen and Kokoro first. It only adds what’s missing after you approve. A fresh setup can download several GB.</p>
    <button className="outline-button" onClick={start} disabled={working || running || current.state === 'starting'}>{current.state === 'ready' ? 'Check local setup again' : 'Set up local AI and voice'}</button>
    {current.state === 'running' && <button className="outline-button" onClick={cancel}>Cancel setup</button>}
    {(!compact || running || error) && (current.message || error) && <p role={error || current.state === 'error' ? 'alert' : 'status'} className="field-hint">{error || current.message}</p>}
    {!compact && onAutoStart && <Toggle label="Start configured local services with JARVIS" value={autoStart} onChange={onAutoStart} disabled={running || (!autoStart && current.state !== 'ready')} />}
  </section>;
}
function AISettings({ settings, update, onClear }) {
  const [connection, setConnection] = useState(null);
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState('');
  async function check() {
    setChecking(true); setNotice('');
    try { setConnection(await window.jarvis.getAIStatus()); }
    catch { setNotice('Could not check the local services. Try again.'); }
    finally { setChecking(false); }
  }
  useEffect(() => { if (desktop) check(); }, []);
  const models = connection?.chat?.models || [];
  const neuralVoices = connection?.speech?.voices || [];
  return <section className="setting-section ai-settings" aria-label="Conversation and voice">
    <span className="section-label">Conversation & voice</span>
    <p className="field-hint">Talk naturally, ask follow-up questions, or ask for a supported desktop task. Conversation memory stays in this session, not on disk.</p>
    <label className="field-label" htmlFor="ai-model">Conversation model</label>
    <select id="ai-model" disabled={!desktop} value={settings.model} onChange={e => update({ model: e.target.value })}>
      <option value="">Auto · use an installed Ollama model</option>
      {[...new Set([settings.model, ...models].filter(Boolean))].map(name => <option key={name}>{name}</option>)}
    </select>
    <label className="field-label" htmlFor="speech-engine">Voice quality</label>
    <select id="speech-engine" disabled={!desktop} value={settings.speechEngine || 'auto'} onChange={e => update({ speechEngine: e.target.value })}>
      <option value="auto">Auto · neural when available, otherwise Windows</option><option value="neural">Natural · local Kokoro</option><option value="windows">Built-in Windows voice</option>
    </select>
    {settings.speechEngine !== 'windows' && <><label className="field-label" htmlFor="neural-voice">Neural voice</label><select id="neural-voice" disabled={!desktop} value={settings.neuralVoice || 'af_heart'} onChange={e => update({ neuralVoice: e.target.value })}>
      {[...new Set([settings.neuralVoice || 'af_heart', ...neuralVoices])].map(name => <option key={name}>{name}</option>)}
    </select></>}
    <div className="ai-actions"><button className="outline-button" disabled={!desktop || checking} onClick={check}>{checking ? 'Checking…' : 'Check connection'}</button><button className="outline-button" disabled={!desktop} onClick={async () => { try { await onClear(); setNotice('Conversation cleared.'); } catch { setNotice('Could not clear the conversation.'); } }}>New conversation</button></div>
    <div className="field-hint" role="status">{!desktop ? 'Windows app required. Preview does not connect to local models.' : connection ? <><div>{connection.chat.available && !connection.chat.error ? `AI ready · ${connection.chat.selectedModel || 'installed model'}` : connection.chat.error}</div><div>{connection.speech.available ? 'Neural voice ready · Kokoro' : 'Neural voice unavailable. Auto uses the built-in Windows voice.'}</div></> : 'Checking local AI and voice…'}{notice && <div>{notice}</div>}</div>
    <details><summary>Free local setup</summary><p>Install Ollama and download a chat model, for example with <code>ollama pull qwen2.5:3b</code>. Start Kokoro-FastAPI on port 8880 for the natural voice. Then check the connection here. Downloads need disk space; speed and quality depend on your PC and model. JARVIS does not install services or send your conversations to a cloud provider.</p><p>Supported actions include apps, websites, reminders, and Gmail or WhatsApp drafts. You review and send messages yourself. It cannot perform arbitrary tasks or control every application. Actions proposed by AI need your confirmation.</p></details>
  </section>;
}
function MicTest() {
  const [active, setActive] = useState(false),
    [level, setLevel] = useState(0),
    [message, setMessage] = useState('');
  const resources = useRef({
    generation: 0
  });
  function stop() {
    resources.current.generation++;
    clearTimeout(resources.current.timer);
    cancelAnimationFrame(resources.current.frame);
    resources.current.stream?.getTracks().forEach(t => t.stop());
    resources.current.context?.close().catch(() => {});
    resources.current.stream = null;
    resources.current.context = null;
    setActive(false);
    setLevel(0);
  }
  useEffect(() => () => stop(), []);
  async function start() {
    stop();
    const generation = resources.current.generation;
    setMessage('Requesting microphone permission…');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true
      });
      if (generation !== resources.current.generation) {
        stream.getTracks().forEach(t => t.stop());
        return;
      }
      resources.current.stream = stream;
      const context = new AudioContext();
      resources.current.context = context;
      const analyser = context.createAnalyser();
      analyser.fftSize = 512;
      context.createMediaStreamSource(stream).connect(analyser);
      const bytes = new Uint8Array(512);
      let peak = 0;
      setActive(true);
      setMessage('Speak now. This test stays on your computer.');
      const tick = () => {
        analyser.getByteTimeDomainData(bytes);
        const rms = Math.sqrt(bytes.reduce((a, b) => a + (b - 128) ** 2, 0) / bytes.length);
        peak = Math.max(peak, rms);
        setLevel(Math.min(100, rms * 5));
        resources.current.frame = requestAnimationFrame(tick);
      };
      tick();
      resources.current.timer = setTimeout(() => {
        stop();
        setMessage(peak > 2 ? 'Microphone input detected. You’re ready to try listening.' : 'Microphone connected, but no sound detected. Check your input level and default device.');
      }, 6000);
    } catch (e) {
      if (generation !== resources.current.generation) return;
      stop();
      setMessage(e.name === 'NotAllowedError' ? 'Microphone permission denied. Allow microphone access in Windows and your browser.' : 'No usable microphone input. Check that your microphone is connected and selected.');
    }
  }
  return <div className="mic-test"><div className="mic-meter" role="meter" aria-label="Microphone input level" aria-valuenow={Math.round(level)} aria-valuemin={0} aria-valuemax={100}><span style={{
        width: `${level}%`
      }} /></div><button className="outline-button" onClick={active ? () => {
      stop();
      setMessage('Microphone test stopped.');
    } : start}><Mic size={15} />{active ? 'Stop microphone test' : 'Test microphone'}</button>{message && <p role="status">{message}</p>}</div>;
}
createRoot(document.getElementById('root')).render(<App />);
