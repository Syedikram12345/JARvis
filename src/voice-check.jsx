import React, { useEffect, useRef, useState } from 'react';

const STEPS = [
  ['greeting', 'Hey JARVIS'],
  ['time', 'What time is it?'],
  ['youtube', 'Open YouTube'],
  ['study', 'Start exam prep'],
];
const labelFor = (target) => STEPS.find(step => step[0] === target)?.[1] || target;
let serial = 0;

export default function VoiceCheck({ settings, applyStatus, playSample, compact = false }) {
  const [index, setIndex] = useState(0);
  const [result, setResult] = useState(null);
  const [stage, setStage] = useState('');
  const [notice, setNotice] = useState('');
  const [done, setDone] = useState(Boolean(settings.voiceCheckDone));
  const [playing, setPlaying] = useState(false);
  const ongoing = useRef(null);
  const alive = useRef(true);
  const api = window.jarvis;
  const available = typeof api?.startVoiceCheck === 'function';

  useEffect(() => {
    alive.current = true;
    if (!available) return;
    const detach = api.onVoiceCheckProgress(progress => {
      if (ongoing.current === progress.id && progress.state === 'listening') setStage('listening');
    });
    return () => {
      alive.current = false;
      if (ongoing.current != null) {
        ongoing.current = null;
        void api.cancelVoiceCheck().catch(() => {});
      }
      detach();
    };
  }, [available]);

  if (!available) return null;
  const [target, phrase] = STEPS[index];

  async function listen() {
    if (ongoing.current !== null || playing) return;
    const id = ++serial;
    ongoing.current = id;
    setResult(null); setNotice(''); setStage('starting');
    try {
      const heard = await api.startVoiceCheck(target, id);
      if (alive.current && ongoing.current === id) { setResult(heard); setStage(''); }
    } catch (error) {
      if (alive.current && ongoing.current === id) { setNotice(error.message || 'Could not test your microphone.'); setStage(''); }
    } finally { if (ongoing.current === id) ongoing.current = null; }
  }
  async function cancel() {
    ongoing.current = null;
    setStage('');
    await api.cancelVoiceCheck().catch(() => {});
  }
  async function teach() {
    if (!result?.canSave) return;
    try {
      applyStatus(await api.saveVoiceCorrection(result.id));
      setResult(p => p && { ...p, canSave: false, matched: true });
      setNotice('Correction saved on this PC.');
    } catch (error) { setNotice(error.message || 'Could not save that correction.'); }
  }
  async function next() {
    setResult(null); setNotice('');
    if (index < STEPS.length - 1) { setIndex(index + 1); return; }
    try {
      applyStatus(await api.markVoiceCheckDone());
      setDone(true);
    } catch (error) { setNotice(error.message || 'Could not save the voice check.'); }
  }
  async function sample() {
    setPlaying(true);
    try { await playSample(); }
    finally { if (alive.current) setPlaying(false); }
  }

  return <section className={'setting-section speech-check voice-check' + (compact ? ' welcome-setup' : '')} aria-label="Voice check">
    <h3>Voice check</h3>
    <p className="field-hint">Practice locally. Nothing is opened, sent online, or saved unless you choose to save a correction.</p>
    {done ? <>
      <p className="field-hint">Voice check finished. You can run it again anytime.</p>
      <button className="outline-button" onClick={() => { setDone(false); setIndex(0); }}>Run voice check again</button>
    </> : <>
      <p className="field-hint">Phrase {index + 1} of {STEPS.length}</p>
      <p className="voice-check-prompt">“{phrase}”</p>
      <div className="ai-actions">
        <button className="outline-button" disabled={!!stage || playing} onClick={listen}>{result ? 'Try this phrase again' : 'Listen for this phrase'}</button>
        <button className="outline-button" disabled={!!stage || playing} onClick={sample}>Test speaker</button>
        {stage && <button className="outline-button" onClick={cancel}>Cancel listening</button>}
      </div>
      {stage && <p role="status" className="field-hint">{stage === 'listening' ? 'Listening. Say it now.' : 'Opening the microphone…'}</p>}
      {result && <div className="voice-check-result" role="status">
        {result.heard ? <><small>Windows heard</small><p>“{result.heard}”</p></> : <p>No clear words heard. Check the mic and try again.</p>}
        {result.matched && <span>Matched the practice phrase.</span>}
        {result.canSave && <button className="outline-button" onClick={teach}>Save this correction</button>}
      </div>}
      <button className="panel-link" disabled={!!stage || playing} onClick={next}>{index === STEPS.length - 1 ? 'Finish voice check' : 'Next phrase'}</button>
    </>}
    {notice && <p role="status" className="field-hint">{notice}</p>}
    {(settings.voiceAliases || []).length > 0 && <details>
      <summary>Saved speech corrections</summary>
      {settings.voiceAliases.map(item => <div className="voice-check-rule" key={item.phrase}>
        <span>“{item.phrase}” → {labelFor(item.target)}</span>
        <button className="outline-button" aria-label={'Remove correction ' + item.phrase} onClick={async () => {
          try { applyStatus(await api.removeVoiceCorrection(item.phrase)); setNotice('Correction removed.'); }
          catch (error) { setNotice(error.message); }
        }}>Remove</button>
      </div>)}
    </details>}
  </section>;
}
