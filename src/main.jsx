import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowRight, Check, ChevronLeft, Command, GripHorizontal, Mic, MicOff, Minus, Power, Settings, Shield, Volume2, X } from 'lucide-react';
import { useVoice } from './voice';
import './styles.css';
const desktop = Boolean(window.jarvis);
const defaults = {
  color: '#9c92ff',
  voice: '',
  rate: 0,
  volume: 80,
  alwaysOnTop: true,
  model: '',
  allowApps: true,
  allowWeb: true,
  allowClipboard: true,
  allowNotes: true
};
const colors = [{
  name: 'Iris',
  value: '#9c92ff'
}, {
  name: 'Glacier',
  value: '#72cbe8'
}, {
  name: 'Jade',
  value: '#7bd9b1'
}, {
  name: 'Rose',
  value: '#ed9eb8'
}, {
  name: 'Amber',
  value: '#e8bc7c'
}];
function previewSettings() {
  try {
    const stored = JSON.parse(localStorage.getItem('jarvis.preferences') || '{}');
    return {
      ...defaults,
      color: colors.some(c => c.value === stored.color) ? stored.color : defaults.color,
      volume: Number.isInteger(stored.volume) && stored.volume >= 0 && stored.volume <= 100 ? stored.volume : 80,
      rate: Number.isInteger(stored.rate) && Math.abs(stored.rate) <= 10 ? stored.rate : 0,
      voice: typeof stored.voice === 'string' ? stored.voice : ''
    };
  } catch {
    return defaults;
  }
}
function Jelly({
  phase
}) {
  return <div className={`jelly-space ${phase}`} aria-hidden="true"><div className="jelly-halo" /><div className="jelly-shadow" /><div className="jelly-body"><div className="jelly-rim" /><div className="jelly-flow flow-one" /><div className="jelly-flow flow-two" /><div className="jelly-flow flow-three" /><div className="jelly-light" /><div className="jelly-sheen" /></div></div>;
}
function App() {
  const [settings, setSettings] = useState(desktop ? defaults : previewSettings);
  const [status, setStatus] = useState({
    voices: [],
    speechAvailable: false
  });
  const [panel, setPanel] = useState('none');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [input, setInput] = useState('');
  const [typing, setTyping] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState(null);
  const [saved, setSaved] = useState('');
  const [model, setModel] = useState('');
  const busyRef = useRef(false);
  const navigation = useRef(Promise.resolve());
  const panelBody = useRef(null);
  useEffect(() => { if (panelBody.current) panelBody.current.scrollTop = 0; }, [panel]);
  const voice = useVoice({
    desktop,
    settings,
    onText: text => submit(text),
    onError: setError
  });
  const [browserVoices, setBrowserVoices] = useState([]);
  useEffect(() => {
    if (desktop) window.jarvis.getStatus().then(next => {
      setStatus(next);
      setSettings(next.settings);
      setModel(next.settings.model);
    }).catch(e => setError(e.message));
    const refresh = () => setBrowserVoices(window.speechSynthesis?.getVoices() || []);
    refresh();
    window.speechSynthesis?.addEventListener('voiceschanged', refresh);
    return () => window.speechSynthesis?.removeEventListener('voiceschanged', refresh);
  }, []);
  useEffect(() => {
    if (desktop) return window.jarvis.onNavigate(next => {
      navigation.current = navigation.current.then(async () => {
        if (next === 'listen') { await openPanel('none'); await voice.start(); }
        else if (next === 'hide') await voice.stop();
        else if (['none', 'settings', 'admin'].includes(next)) await openPanel(next);
      }).catch(e => setError(e.message));
    });
  }, []);
  async function openPanel(next) {
    try {
      await voice.stop();
      setSaved('');
      setPanel(next);
      if (desktop) await window.jarvis.setPanel(next);
    } catch (e) {
      setError(e.message || 'Could not open settings.');
    }
  }
  async function update(patch) {
    setSaved('');
    try {
      if (desktop) {
        const next = await window.jarvis.saveSettings(patch);
        setSettings(next.settings);
        setStatus(next);
      } else {
        const next = {
          ...settings,
          ...patch
        };
        localStorage.setItem('jarvis.preferences', JSON.stringify(next));
        setSettings(next);
      }
      setConfirmation(null);
      setSaved('Saved on this computer.');
    } catch (e) {
      setSaved(e.message || 'Could not save settings.');
    }
  }
  async function submit(raw) {
    const text = raw.trim();
    if (!text || busyRef.current) return;
    const command = text.replace(/[.!?]+$/, '').toLowerCase();
    if (['stop listening', 'go to sleep'].includes(command)) {
      await voice.stop();
      setMessage('Microphone off.');
      return;
    }
    if (command === 'open settings') {
      await openPanel('settings');
      return;
    }
    setError('');
    busyRef.current = true;
    setBusy(true);
    setInput('');
    try {
      await voice.pause();
      let result;
      if (desktop) {
        if (confirmation && ['confirm', 'yes', 'approve'].includes(command)) result = await window.jarvis.confirm(confirmation.id);else if (confirmation && ['cancel', 'no'].includes(command)) result = await window.jarvis.cancel(confirmation.id);else result = await window.jarvis.execute(text);
      } else if (/\b(time|date)\b/.test(command)) result = {
        message: new Date().toLocaleString(undefined, {
          dateStyle: 'full',
          timeStyle: 'short'
        })
      };else if (command === 'help' || command === 'what can you do') result = {
        message: 'On Windows, I can open approved apps, search the web, save notes, and copy text. Say “open settings” to customize me. This browser preview has no desktop access.'
      };else result = {
        message: 'This is a visual preview. Run the Windows companion to use local voice and computer commands. Nothing was changed on your computer.'
      };
      setMessage(result.message);
      setConfirmation(result.confirmation || null);
      await voice.speak(result.message);
    } catch (e) {
      setError(e.message || 'That request could not be completed.');
    } finally {
      busyRef.current = false;
      setBusy(false);
      voice.resume();
    }
  }
  const voices = desktop ? status.voices || [] : browserVoices;
  const phase = busy && voice.phase !== 'speaking' ? 'thinking' : voice.phase;
  return <div className={`${desktop ? 'native' : 'preview'} ${panel !== 'none' ? 'panel-open' : ''}`} style={{
    '--jelly-color': settings.color
  }}>
    {!desktop && <><header className="preview-header"><a href="#" onClick={e => {
          e.preventDefault();
          openPanel('none');
        }} className="wordmark">jarvis<span> / </span>companion</a><span className="preview-tag"><i /> WINDOWS FIRST · FREE & LOCAL</span><button className="text-button" onClick={() => openPanel('settings')}>Customize <ArrowRight size={14} /></button></header><div className="preview-intro"><div className="eyebrow">LESS INTERFACE. MORE PRESENCE.</div><h1>Just here.<br /><span>When you need me.</span></h1><p>A quiet little presence on your desktop.<br />Your voice. Your colors. Your space.</p></div></>}
    <section className="companion" aria-label="JARVIS companion">
      <div className="drag-strip"><GripHorizontal size={17} /><span>{desktop ? 'Drag to move' : 'DESKTOP COMPANION PREVIEW'}</span></div>
      <button className="jelly-button" aria-label={voice.enabled ? 'Stop listening' : 'Start listening'} disabled={busy && !voice.enabled} onClick={() => {
        setError('');
        voice.enabled ? voice.stop() : voice.start();
      }}><Jelly phase={phase} /></button>
      <div className="presence-state" role="status"><i className={voice.enabled ? 'live' : ''} />{phase === 'listening' ? 'I’m listening' : phase === 'starting' ? 'Connecting to your microphone' : phase === 'speaking' ? 'Speaking' : phase === 'thinking' ? 'One moment' : 'Tap to talk'}</div>
      <div className="companion-controls"><button aria-label={voice.enabled ? 'Turn microphone off' : 'Turn microphone on'} title="Microphone" onClick={() => {
          setError('');
          voice.enabled ? voice.stop() : voice.start();
        }} disabled={busy && !voice.enabled}>{voice.enabled ? <Mic size={17} /> : <MicOff size={17} />}</button><button aria-label="Type a command" title="Type a command" onClick={() => setTyping(!typing)}><Command size={17} /></button><button aria-label="Open settings" title="Settings" onClick={() => openPanel('settings')}><Settings size={17} /></button>{desktop && <button aria-label="Hide to tray" title="Hide to tray · Ctrl+Shift+J to return" onClick={() => {
          voice.stop();
          window.jarvis.hide();
        }}><Minus size={17} /></button>}</div>
      {(error || message) && <div className={`response ${error ? 'error' : ''}`} role={error ? 'alert' : undefined}><button className="dismiss" aria-label="Dismiss response" onClick={() => {
          setError('');
          setMessage('');
        }}><X size={13} /></button>{error || message}{error && <button className="response-help" onClick={() => openPanel('settings')}>Check microphone settings <ArrowRight size={12} /></button>}</div>}
      {confirmation && <div className="confirmation"><span>{confirmation.label}</span><small>Say “confirm” or “cancel”.</small><div><button disabled={busy} onClick={() => submit('cancel')}>Cancel</button><button disabled={busy} onClick={() => submit('confirm')}>Confirm <Check size={13} /></button></div></div>}
      {typing && <form className="command-input" onSubmit={e => {
        e.preventDefault();
        submit(input);
      }}><input autoFocus maxLength={5000} aria-label="Your command" placeholder="Say it, or type it…" value={input} onChange={e => setInput(e.target.value)} /><button aria-label="Send command" disabled={busy || !input.trim()}><ArrowRight size={16} /></button></form>}
    </section>
    {!desktop && <><div className="preview-note"><span className="note-line" /><p>No dashboard. No distractions.<br /><strong>Just a companion that stays out of your way.</strong></p></div><footer className="preview-footer"><span><i /> Microphone off until you ask.</span><span>Preview only — Windows companion runs on your desktop.</span><button onClick={() => openPanel('admin')}>Owner controls <ArrowRight size={13} /></button></footer></>}
    {panel !== 'none' && <aside className="settings-panel" aria-label={panel === 'admin' ? 'Owner controls' : 'User settings'}><div className="panel-heading"><button className="round-button" aria-label="Back to companion" onClick={() => openPanel('none')}><ChevronLeft size={18} /></button><div><span className="eyebrow">{panel === 'admin' ? 'LOCAL ADMINISTRATION' : 'MAKE IT YOURS'}</span><h2>{panel === 'admin' ? 'Owner controls' : 'Your companion'}</h2></div><span className="panel-icon">{panel === 'admin' ? <Shield size={18} /> : <Settings size={18} />}</span></div>
      <div className="panel-body" ref={panelBody}>{panel === 'settings' ? <>
        <section className="setting-section"><h3>A color that feels like you.</h3><p>The same presence. A different mood.</p><div className="color-options">{colors.map(c => <button key={c.name} title={c.name} aria-label={`${c.name} color`} aria-pressed={settings.color === c.value} style={{
                '--swatch': c.value
              }} onClick={() => update({
                color: c.value
              })}>{settings.color === c.value && <Check size={17} />}</button>)}</div></section>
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
                await voice.speak('Hello. I’m Jarvis. Right here, when you need me.');
              } finally {
                busyRef.current = false;
                setBusy(false);
              }
            }}><Volume2 size={15} /> Test voice</button></section>
        <section className="setting-section"><h3>Let’s check your microphone.</h3><p>{desktop ? 'Local Windows speech recognition. Your audio stays on this computer.' : 'This browser may use an online speech service. The Windows version uses local recognition without an API key.'}</p><MicTest />{desktop && status.speechError && <p className="diagnostic-error">{status.speechError}</p>}<details><summary>Still not hearing you?</summary><ol><li>In Windows Settings → System → Sound, choose your microphone as the default input.</li><li>In Privacy & security → Microphone, allow desktop apps to access it.</li><li>Install a speech-capable language under Time & language → Language & region. Restart JARVIS afterward.</li><li>In browser preview, allow this page’s microphone permission. A moving level confirms input, not speech-service support. Embedded previews may block microphone access; use a separate browser tab or the Windows companion.</li></ol></details></section>
        <section className="setting-section"><Toggle label="Stay above other windows" value={settings.alwaysOnTop} disabled={!desktop} onChange={value => update({
              alwaysOnTop: value
            })} /><p>{desktop ? 'Drag the handle to move. Ctrl+Shift+J brings JARVIS back.' : 'Available in the Windows companion, not this preview.'}</p></section>
        <button className="panel-link" onClick={() => openPanel('admin')}><Shield size={16} /> Owner controls <ArrowRight size={15} /></button>
      </> : <>
        <div className="owner-notice"><Shield size={19} /><p>These controls apply only to this computer. They are not a remote admin service or an authentication boundary. Anyone using this Windows account can change them.</p></div>
        <section className="setting-section"><h3>Decide what’s allowed.</h3><p>Actions still ask for confirmation. Changing a permission cancels any pending action.</p>{[['allowApps', 'Open supported applications'], ['allowWeb', 'Open websites & web searches'], ['allowClipboard', 'Write to clipboard'], ['allowNotes', 'Save local notes']].map(([key, label]) => <Toggle key={key} label={label} value={settings[key]} disabled={!desktop} onChange={value => update({
              [key]: value
            })} />)}</section>
        <section className="setting-section"><h3>Optional local intelligence.</h3><p>Basic commands need no AI model. For general questions, use an already-installed Ollama model on this PC. No subscription or API key; it uses your computer’s memory and processing power.</p><label htmlFor="local-model" className="field-label">Installed Ollama model name</label><input id="local-model" className="text-field" disabled={!desktop} value={model} onChange={e => setModel(e.target.value)} placeholder="Leave empty for commands only" maxLength={100} /><button disabled={!desktop} className="outline-button" onClick={() => update({
              model: model.trim()
            })}>Save local model <Check size={14} /></button><small className="field-hint">Connects only to 127.0.0.1:11434. JARVIS never downloads models automatically.</small></section>
        <section className="setting-section"><h3>No hidden access.</h3><p>No microphone recording at startup. No remote monitoring. No arbitrary terminal commands. Your notes and preferences remain in your Windows user profile.</p><p>Voice commands are not speaker authentication. Turn listening off around untrusted audio.</p></section><button className="panel-link" onClick={() => openPanel('settings')}><Settings size={16} /> User settings <ArrowRight size={15} /></button>
      </>}</div><div className="panel-footer"><span role="status">{error || saved || (desktop ? 'Stored on this computer' : 'Preview · appearance saved in this browser')}</span>{desktop && <button aria-label="Quit JARVIS" onClick={() => window.jarvis.quit()}><Power size={14} /> Quit</button>}</div>
    </aside>}
  </div>;
}
function Toggle({
  label,
  value,
  onChange,
  disabled
}) {
  return <label className="toggle-row"><span>{label}</span><input type="checkbox" role="switch" checked={Boolean(value)} disabled={disabled} onChange={e => onChange(e.target.checked)} /><span className="toggle-track" /></label>;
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
