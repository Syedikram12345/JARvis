import React, { useEffect, useState } from 'react';

export function AnswerEvidence({ evidence, onOpen }) {
  const web = evidence.type === 'web-results';
  const local = evidence.type === 'local-unverified';
  return <div className="answer-evidence">
    <details className="request-receipt"><summary>Why this answer?</summary>
      <p className="field-hint">{web ? 'These are search results, not a guarantee that the claims are true.' : local ? 'This came from the local model and was not checked against the web. It may be wrong or out of date.' : evidence.type === 'offline-command' ? 'A built-in JARVIS command handled this. No model or website was used for the answer.' : 'I couldn’t verify an answer from the web.'}</p>
      {evidence.checkedAt && <p className="field-hint">Checked {new Date(evidence.checkedAt).toLocaleString()}.</p>}
    </details>
    {web && !!evidence.sources.length && <div className="web-sources" aria-label="Web sources">
      {evidence.sources.map((source, index) => <article className="web-source" key={source.url}>
        <strong>{index + 1}. {source.title}</strong>
        {source.snippet && <p className="field-hint">{source.snippet}</p>}
        <button className="panel-link" aria-label={'Open source ' + (index + 1)} onClick={() => onOpen(source.url)}>Open source</button>
      </article>)}
    </div>}
  </div>;
}

export function WebLookupSettings({ settings, update, refresh }) {
  const [config, setConfig] = useState(null);
  const [key, setKey] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (typeof window.jarvis.webLookupStatus === 'function') window.jarvis.webLookupStatus().then(setConfig).catch(() => {});
  }, []);
  if (!config?.available) return null;
  async function save(remove) {
    setSaving(true); setNote('');
    try {
      setConfig(remove ? await window.jarvis.removeWebLookupKey() : await window.jarvis.saveWebLookupKey(key));
      setKey('');
      if (remove) await refresh();
      setNote(remove ? 'Web lookup is off and the key was removed.' : 'Key saved to Windows secure storage.');
    } catch (error) { setNote(error.message || 'Could not save the preference.'); }
    finally { setSaving(false); }
  }
  return <section className="setting-section" aria-label="Web lookup"><h3>Web lookup</h3>
    <p className="field-hint">“Look up…” sends your search text to Tavily; “Answer offline…” never uses the web. Use only a Tavily Free Plan key. JARVIS never upgrades your plan. Free limits apply.</p>
    <label className="field-label" htmlFor="web-lookup-key">Tavily Free Plan key</label>
    <input id="web-lookup-key" type="password" maxLength={185} autoComplete="off" value={key} onChange={e => setKey(e.target.value)} placeholder={config.configured ? 'Key saved' : 'tvly-…'} />
    <div className="ai-actions">
      <button className="outline-button" disabled={saving || !key.trim()} onClick={() => save(false)}>Save web key</button>
      {config.configured && <button className="outline-button" disabled={saving} onClick={() => save(true)}>Remove web key</button>}
    </div>
    <label className="toggle-row"><span>Enable explicit web lookups</span><input type="checkbox" role="switch" checked={Boolean(settings.webLookup)} disabled={!config.configured} onChange={e => update({ webLookup: e.target.checked })} /><span className="toggle-track" /></label>
    {settings.webLookup && <><label className="field-label" htmlFor="default-answer-route">Remember a default for typed questions</label>
      <select id="default-answer-route" value={settings.defaultAnswerRoute || 'offline'} onChange={e => update({ defaultAnswerRoute: e.target.value })}>
        <option value="offline">Offline only</option><option value="web">Web lookup (sends my typed questions)</option>
      </select>
      <p className="field-hint">Voice stays offline unless you explicitly ask for a web lookup.</p></>}
    {note && <p role="status" className="field-hint">{note}</p>}
  </section>;
}
