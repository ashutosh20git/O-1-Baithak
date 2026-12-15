'use client';

import { MAX_DOCUMENT_BYTES, MAX_DOCUMENT_MIB, MAX_GUESTS } from '@baithak/config/limits';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useEffect, useRef, useState } from 'react';
import { AccountButton, apiFetch, drafts } from './Session';
import VoiceInput from './VoiceInput';
import { joinSpeech } from './speech.mjs';
import { assignPlaces, buildSeating, mergeFacts } from './seating-chat.mjs';

const Venue = dynamic(() => import('./Venue'), { ssr: false, loading: () => <div className="drawing" role="status">Drawing your tables…</div> });
const DRAFT = 'baithak-conversation-v1';
const UPLOAD = process.env.NEXT_PUBLIC_INGESTION_URL || 'http://localhost:4000/api/documents';
const API = process.env.NEXT_PUBLIC_SOLVER_URL || 'http://localhost:5000';
const empty = { turns: [], voiceLanguage: 'en-IN', facts: {} };

async function post(path, body, signal) {
  const response = await apiFetch(API + '/api/' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || data.message || 'Could not complete this request. Please retry.');
  return data;
}

async function storeFile(file, signal) {
  if (!file.size || file.size > MAX_DOCUMENT_BYTES)
    throw new Error(`Select a nonempty file up to ${MAX_DOCUMENT_MIB} MiB.`);
  const form = new FormData();
  // API Gateway passes binary bodies to Lambda as base64. Large files go
  // directly to the exact owner-scoped S3 key authorized by the upload API.
  if (process.env.NEXT_PUBLIC_COGNITO_ISSUER && file.size > 4 * 1024 * 1024) {
    const response = await apiFetch(UPLOAD, {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'prepare', fileName: file.name, sizeBytes: file.size })
    });
    const result = await response.json();
    if (!response.ok || !result.upload) throw new Error(result.error || 'Could not prepare the upload.');
    const { url, fields } = result.upload;
    const target = new URL(url);
    if (target.protocol !== 'https:' || !target.hostname.endsWith('.amazonaws.com'))
      throw new Error('Unexpected upload destination.');
    for (const [key, value] of Object.entries(fields)) form.append(key, value);
    form.append('file', file);
    const uploaded = await fetch(target, { method: 'POST', body: form, signal, credentials: 'omit', redirect: 'error' });
    if (!uploaded.ok) throw new Error('Could not upload this guest list. Please retry.');
    return { key: result.key, fileName: file.name };
  }
  form.append('file', file);
  const response = await apiFetch(UPLOAD, { method: 'POST', body: form, signal });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.key) throw new Error(result.error || 'Upload failed. Try again.');
  return result;
}

async function understand(draft, text, config, signal) {
  let result = await post('interpret', {
    requirements: text, interpretationProvider: config.provider,
    guests: (draft.document?.guests || []).map(({ name, family }, i) => ({ id: String(i+1), name, family })),
    tables: [],
    conversation: { state: draft.facts, history: draft.turns.slice(-12).map(({ role, text }) => ({ role, text })) }
  }, signal);
  const deadline = Date.now() + 150000;
  while (result.job) {
    if (Date.now() > deadline) throw new Error('The model took too long. Your message is ready to retry.');
    await new Promise(resolve => setTimeout(resolve, 2000));
    result = await post('interpret', { action: 'poll', job: result.job }, signal);
  }
  if (result.status !== 'conversation') throw new Error('The conversation service is unavailable. Please try again later.');
  return result.changes;
}

export default function RequirementsFlow() {
  const dialog = useRef(null);
  const input = useRef(null);
  const end = useRef(null);
  const request = useRef(null);
  const [draft, setDraft] = useState(empty);
  const [text, setText] = useState('');
  const [listening, setListening] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [config, setConfig] = useState(null);
  const [view, setView] = useState(false);
  const [pending, setPending] = useState('');
  const last = draft.turns.at(-1);
  const canSendList = draft.document && !draft.listSent;
  const locked = !!busy || listening;

  async function configure(signal) {
    try {
      const route = await post('interpret', { action: 'config' }, signal);
      if (!route.models?.length) throw new Error('Configure a seating model to interpret instructions.');
      setConfig(route);
    } catch (err) { if (!signal?.aborted) setConfig({ error: err.message }); }
  }

  useEffect(() => {
    const init = new AbortController();
    configure(init.signal);
    try {
      const saved = JSON.parse(drafts.getItem(DRAFT));
      if (saved) { setDraft(saved); setView(!!saved.scene); }
      if (!saved?.document && !saved?.turns.length) dialog.current.showModal();
      else input.current.focus();
    } catch { setError('Enable session storage to keep your plan in this tab.'); }
    return () => { init.abort(); request.current?.abort(); };
  }, []);

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [draft.turns, busy, view, error]);

  useEffect(() => {
    const field = input.current;
    field.style.height = 'auto';
    field.style.height = field.scrollHeight + 'px';
    if (listening) field.scrollTop = field.scrollHeight;
  }, [text, listening, view]);

  function save(next) {
    setDraft(next);
    try {
      drafts.setItem(DRAFT, JSON.stringify(next));
      setError('');
    } catch {
      setError('This tab is low on storage. Your latest changes may be lost on refresh.');
    }
  }

  function changeDocument(document) {
    const facts = { ...draft.facts };
    // References to file rows belong only to the list they came from.
    if (draft.document) {
      delete facts.rules;
      delete facts.needs;
    }
    delete facts.includePending;
    const turns = draft.turns.slice();
    if (turns.length) turns.push({ role: 'assistant', text: document
      ? `I found ${document.guests.length} names. Send the list to update your plan.`
      : 'Guest list and associated guest rules removed. Your table layout is unchanged.' });
    save({ ...draft, document, turns, facts, scene: null, listSent: false });
    setView(false);
  }

  async function upload(file) {
    if (!file || locked) return;
    const controller = request.current = new AbortController();
    setError('');
    setBusy('Uploading…');
    try {
      const result = await storeFile(file, controller.signal);
      setBusy('Reading guest names…');
      const { guests, unresolved, warnings } = await post('import', { key: result.key }, controller.signal);
      if (unresolved.length || !guests.length || guests.length > MAX_GUESTS) {
        const first = unresolved[0];
        throw new Error(first ? `Please fix row ${first.row} (${first.reason}) and upload again. ${unresolved.length} rows need attention.`
          : guests.length ? `Please upload at most ${MAX_GUESTS.toLocaleString('en-US')} guests.` : 'No names found. Try a file with a Name column.');
      }
      changeDocument({ fileName: result.fileName, guests: guests.map(({ name, family, rsvp, warmRequired, wheelchair }) =>
        ({ name, family, rsvp, warmRequired, wheelchair })), warnings });
      dialog.current.close();
    } catch (err) { if (!controller.signal.aborted) setError(err.message); }
    finally { setBusy(''); }
  }

  async function send(message, patch) {
    if (locked || (!message && !canSendList)) return;
    if (message && !patch && (!config || config.error)) return;
    const controller = request.current = new AbortController();
    const { signal } = controller;
    const line = message || 'Use the attached guest list.';
    const turns = [...draft.turns, { role: 'user', text: line }];
    setPending(line);
    setError('');
    setView(false);
    setBusy('Reading your instructions…');
    try {
      let changes = patch;
      if (!changes && message) {
        changes = await understand(draft, message, config, signal);
      }
      const facts = mergeFacts(draft.facts, changes || {});
      const instructions = turns.filter(t => t.role === 'user').map(t => t.text).join(' ');
      const layout = changes?.question ? { question: changes.question } :
        buildSeating(facts, draft.document?.guests, instructions);
      let scene = null;
      if (layout.plan) {
        setBusy('Checking the seating and arranging tables…');
        const result = layout.plan.guests.length ? await post('solve', layout.plan, signal) : { assignments: {} };
        if (result.assignments) scene = assignPlaces(layout, result.assignments);
        else layout.question = (result.messages || []).join(' ') + ' Which requirement should I change?';
      }
      if (signal.aborted) return;
      const reply = scene ? `I’ve arranged ${scene.count} places across ${scene.tables.length} tables. Select a table to inspect it, or tell me what to change.` : layout.question;
      turns.push({ role: 'assistant', text: reply, choices: layout.choices });
      save({ ...draft, turns, facts, scene, listSent: !!draft.document });
      setView(!!scene);
      if (!patch) setText('');
    } catch (err) {
      if (!signal.aborted) {
        if (message) setText(message);
        setError(err instanceof TypeError ? 'Cannot reach the planning service. Please retry.' : err.message);
        if (!patch) configure();
      }
    } finally { setBusy(''); setPending(''); }
  }

  function submit(event) {
    event.preventDefault();
    send(text.trim());
  }
  const provider = config?.provider === 'gemini' ? 'Google Gemini' : 'Amazon Bedrock';
  return <main className={'chat-page' + (view ? ' showing-venue' : '')}>
    <header className="chat-head">
      <Link href="/" className="wordmark">बैठक · BAITHAK</Link>
      {draft.scene && <button className="account-action" disabled={locked} onClick={() => setView(!view)}>{view ? 'Chat' : '3D plan'}</button>}
      <AccountButton />
    </header>
    <dialog ref={dialog} className="upload-dialog" aria-labelledby="upload-title"
      onCancel={e => { if (busy) e.preventDefault(); }}
      onClose={() => { setError(''); input.current.focus(); }}>
      <button type="button" className="dismiss" aria-label="Close" disabled={!!busy} onClick={() => dialog.current.close()}>×</button>
      <span className="motif" aria-hidden="true">✳</span>
      <h2 id="upload-title">Have a guest list?</h2>
      <p>Upload it now or just tell me how many seats you need.</p>
      <label className="file-zone">
        <strong>{busy || 'Choose a guest list'}</strong>
        <small>PDF, DOCX, XLSX, XLSM, CSV, TSV, JSON or text · Up to {MAX_DOCUMENT_MIB} MiB and {MAX_GUESTS.toLocaleString('en-US')} guests</small>
        <input type="file" disabled={!!busy} accept=".pdf,.docx,.xlsx,.xlsm,.csv,.tsv,.json,.txt"
          onChange={e => { upload(e.target.files?.[0]); e.target.value = ''; }} />
      </label>
      {error && <p role="alert">{error}</p>}
      <button className="text-button" disabled={!!busy} onClick={() => dialog.current.close()}>Continue without a list →</button>
    </dialog>
    {view && draft.scene && <Venue scene={draft.scene} />}
    <section className="chat-space" aria-label="Seating chat">
      <div className="conversation" hidden={view} role="log">
        {!draft.turns.length && !pending && <div className="welcome">
          <span className="motif" aria-hidden="true">✳</span>
          <h1>Tell us what matters</h1>
          <p>Describe your guests, tables and seating needs. I’ll ask about any missing details and build your 3D plan here.</p>
        </div>}
        {draft.turns.map(({ role, text }, i) => <p key={i} className={role === 'user' ? 'bubble' : 'reply'}>{text}</p>)}
        {pending && <p className="bubble">{pending}</p>}
        {busy && pending && <p role="status" className="reply thinking">{busy}</p>}
        {!busy && last?.choices && <div className="answers">{last.choices.map(({label,patch}) =>
          <button key={label} disabled={listening} onClick={() => send(label,patch)}>{label}</button>)}</div>}
        <div ref={end}/>
      </div>
      {config?.error ? <button className="text-button" onClick={() => configure()}>Model unavailable · Reconnect</button>
        : config && <small className="sharing">Sending a message shares this conversation{draft.document ? ', guest names and families' : ''} with {provider}.</small>}
      {error && !dialog.current?.open && <p className="flow-error" role="alert">{error}</p>}
      <form className="composer" onSubmit={submit}>
        {draft.document && <div className="attachment"><span title={draft.document.warnings.join(' ')}>{draft.document.fileName} · {draft.document.guests.length} names</span>
          <button type="button" aria-label="Remove guest list" disabled={locked} onClick={() => changeDocument(null)}>×</button>
        </div>}
        <textarea rows="1" ref={input} aria-label="Seating requirements" placeholder={view ? 'Describe a change…' : 'Type your seating needs…'} value={text}
          readOnly={locked} onChange={e => setText(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e); }} />
        <div className="compose-actions">
          {!draft.document && <button type="button" className="round-control" aria-label="Attach guest list" title="Attach guest list"
            disabled={locked} onClick={() => dialog.current.showModal()}>+</button>}
          <VoiceInput language={draft.voiceLanguage} onLanguage={voiceLanguage => save({ ...draft, voiceLanguage })}
            onBusy={setListening} onText={words => setText(prev => joinSpeech(prev, words))} disabled={!!busy} />
          <button className="round-control send" aria-label="Send requirements" disabled={locked || (!text.trim() && !canSendList) || (!!text.trim() && (!config || !!config.error))}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21V3m-8 8 8-8 8 8"/></svg>
          </button>
        </div>
      </form>
    </section>
  </main>;
}
