'use client';

import { MAX_DOCUMENT_BYTES, MAX_DOCUMENT_MIB, MAX_GUESTS } from '@baithak/config/limits';
import { rosterFor, chatLayout, sceneFor, localIntent, arrivalPatch } from './chat-plan.mjs';
import { solverInput, uid } from './operations.mjs';
import { readCommand, checkRule, mutate } from './commands.mjs';
import { relationCommand } from './extras.mjs';
import { Fragment, useEffect, useRef, useState } from 'react';
import { apiFetch } from './Session';
import VoiceInput from './VoiceInput';
import { joinSpeech } from './speech.mjs';
import { mergeFacts } from './seating-chat.mjs';
import { addAnswer, askMap, attachList, chatRequest } from './chat-context.mjs';
import { importDocument } from './import-jobs.mjs';
import MapMessage, { MapWindow } from './MapMessage';
import GuestGraph from './GuestGraph';

const MAX_MESSAGE = 2000;
const listQuestions = ['Summarize my guest list', 'Who is pending?', 'Who needs a wheelchair?'];
const UPLOAD = process.env.NEXT_PUBLIC_INGESTION_URL || 'http://localhost:4000/api/documents';
const API = process.env.NEXT_PUBLIC_SOLVER_URL || 'http://localhost:5000';

export async function post(path, body, signal) {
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
  let result = await post('interpret', chatRequest(draft, text, config.provider), signal);
  const deadline = Date.now() + 150000;
  while (result.job) {
    if (Date.now() > deadline) throw new Error('The model took too long. Your message is ready to retry.');
    await new Promise(resolve => setTimeout(resolve, 2000));
    result = await post('interpret', { action: 'poll', job: result.job }, signal);
  }
  if (!['conversation','answer','out_of_scope'].includes(result.status))
    throw new Error('The conversation service is unavailable. Please try again later.');
  return result;
}

function Sources({ sources, document, onExplore }) {
  if (!sources?.length || !document) return null;
  return <div className="source-actions"><details className="chat-sources">
    <summary>{document.fileName} · {sources.length} {sources.length === 1 ? 'reference' : 'references'}</summary>
    <ul>{sources.map(({ ref, row, page }, i) => <li key={i}>
      {ref} · {document.guests[Number(ref.slice(1)) - 1]?.name}
      {page && ` · Page ${page}`}{row && ` · Row ${row}`}
    </li>)}</ul>
  </details>{document.graphKey && <button className="graph-link" onClick={onExplore} aria-haspopup="dialog">Show in graph ↗</button>}</div>;
}

function fetchGraph(graphKey, signal) {
  return post('interpret', { action: 'graph', graphKey }, signal);
}

// Long "X seats A, B, C…" answers read better as a list of names.
function ReplyText({ text }) {
  const list = /^([^\n:]{1,80}?) (seats|are|includes?):? ([^\n]+?)\.?$/.exec(text || '');
  const names = list?.[3].split(/, (?:and )?| and /);
  if (!names || names.length < 4) return <p>{text}</p>;
  return <>
    <p>{list[1]} {list[2]} {names.length} guests:</p>
    <ul className="reply-list">{names.map((name, i) => <li key={i}>{name}</li>)}</ul>
  </>;
}

export default function RequirementsFlow({plan, onChat, navigate, command, requestSocial, preview, isCurrent}) {
  const dialog = useRef(null);
  const input = useRef(null);
  const end = useRef(null);
  const request = useRef(null);
  const draft=plan.chat;
  const [text, setText] = useState('');
  const [listening, setListening] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [config, setConfig] = useState(null);
  const [view, setView] = useState(false);
  const [explore, setExplore] = useState(null);
  const [pending, setPending] = useState('');
  const last = draft.turns.at(-1);
  const awaitingOrganizer=plan.organizerQuestion && plan.pendingQuestion;
  const canSendList = draft.document && !draft.listSent;
  const locked = !!busy || listening;
  const canChat = config && !config.error;
  const latestMap = draft.scene ? draft.turns.findLastIndex(t => t.map) : -1;

  async function configure(signal) {
    try {
      const route = await post('interpret', { action: 'config' }, signal);
      setConfig(route);
    } catch (err) { if (!signal?.aborted) setConfig({ error: err.message }); }
  }

  useEffect(() => {
    const init = new AbortController();
    configure(init.signal);
    if (!draft.document && !draft.turns.length && !plan.guests.length) dialog.current.showModal();
    else input.current.focus();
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

  function save(next, patch, proposal) {
    if (!isCurrent()) throw new Error('The event changed. Send the request again.');
    onChat(next, patch, proposal);
    setError('');
  }

  function changeDocument(document, importIssues=[]) {
    const prior=new Set(draft.document?.guests.map(g=>g.id));
    const removed=plan.guests.filter(g=>prior.has(g.id));
    if(removed.some(g=>g.pin))throw new Error('Unpin imported guests before removing this list.');
    if(removed.length&&!confirm('Remove the imported guests, their edits, linked rules and chat from this draft?'))return;
    const guests=[...plan.guests.filter(g=>!prior.has(g.id)),...structuredClone(document?.guests||[])];
    const assignments=Object.fromEntries(Object.entries(plan.assignments).filter(([id])=>!prior.has(id)));
    const groups=[...new Set([...plan.groups,...guests.map(g=>g.family).filter(Boolean)])];
    save(attachList(draft, document),{guests,groups,assignments,importIssues,pendingQuestion:'',requirementsResolved:true,
      rules:plan.rules.filter(r=>!r.guests?.some(id=>prior.has(id))),
      neighborPreferences:plan.neighborPreferences.filter(x=>!prior.has(x.guestId)&&!prior.has(x.neighborGuestId))});
    setView(false);
  }

  async function upload(file) {
    if (!file || locked) return;
    const controller = request.current = new AbortController();
    setError('');
    setBusy('Uploading…');
    try {
      const result = await storeFile(file, controller.signal);
      setBusy('Linking guests, families and seating needs…');
      const { guests, unresolved, warnings, graphKey, duplicates=[], skipped=[] } = await importDocument(result.key, controller.signal, post);
      if (!guests.length || guests.length + plan.guests.length > MAX_GUESTS)
        throw new Error(guests.length ? 'The combined list exceeds the guest limit.' : 'No names found. Check the Name column.');
      const issues=unresolved.map(x=>(x.page?'Page '+x.page+', line ':x.sheet?x.sheet+', row ':'Row ')+x.row+' · '+x.reason);
      const review=[issues.length&&issues.length+' rows need review',duplicates.length&&duplicates.length+' names appear more than once',
        skipped.length&&skipped.length+' heading or footer lines were skipped'].filter(Boolean);
      if(review.length&&!confirm('Keep '+guests.length+' guests? '+review.join('; ')+'.'))return;
      // Imported IDs are stable across re-imports of the same list. A clash with a guest already in the plan gets a fresh one.
      const prior=new Set(draft.document?.guests.map(g=>g.id));
      const taken=new Set(plan.guests.filter(g=>!prior.has(g.id)).map(g=>g.id));
      changeDocument({fileName:result.fileName,graphKey,guests:guests.map(g=>({...g,id:g.id&&!taken.has(g.id)?g.id:uid()})),
        warnings:warnings||[],duplicates,skipped:skipped.slice(0,100)},issues);
      dialog.current.close();
    } catch (err) { if (!controller.signal.aborted) setError(err.message); }
    finally { setBusy(''); }
  }

  async function send(message, patch, suggested = false) {
    if (locked || (!message && !canSendList)) return;
    if (message.length > MAX_MESSAGE) return setError('Please send up to 2,000 characters at a time.');

    const controller = request.current = new AbortController();
    const { signal } = controller;
    const line = message || 'Use the attached guest list.';
    const turns = [...draft.turns, { role: 'user', text: line }];
    setPending(line);
    setError('');
    setView(false);
    setBusy(draft.document ? 'Checking the guest list…' : 'Reading your instructions…');
    const timeout=setTimeout(()=>controller.abort('timeout'),160000);
    try {
      if(awaitingOrganizer){
        if(!message)throw new Error('Answer the open question first.');
        const answer=message.trim();
        turns.at(-1).local=true;
        turns.push({role:'assistant',local:true,text:'Response recorded. The seating is unchanged.'});
        save({...draft,turns},{organizerQuestion:false,pendingQuestion:'',requirementsResolved:true,
          organizerDecisions:[...(plan.organizerDecisions||[]),{question:plan.pendingQuestion,answer}]});
        setText('');
        return;
      }
      const working=preview?.next||plan;
      let local;
      const choices=last?.choices?.filter(c=>c.ref)||[];
      const matching=choices.filter(c=>[c.ref,c.label,...c.label.split(' · ')].some(s=>s.toLowerCase()===message.toLowerCase()));
      const picked=matching.length===1&&matching[0];
      const clarified=picked?.instruction || message;
      // "Seat all the groom's Masis together" becomes a preference over guests with that relation.
      const related = !patch && message && !preview && relationCommand(working, clarified);
      if (related) {
        let reply = 'I could not find two or more ' + (related.side ? related.side + '’s side ' : '') + related.relation + ' guests. Set Relation and Side in Guests first.';
        let rules;
        if (related.rule) {
          try {
            checkRule(working, related.rule);
            const d = structuredClone(working);
            mutate(d, 'add_constraint', { rule: related.rule });
            rules = d.rules;
            reply = 'Added a preference to seat ' + related.guests.map(g => g.name).join(', ') + ' together. Arrange seating to apply it.';
          } catch (e) { reply = e.message; }
        }
        save(addAnswer(draft, message, { message: reply }), rules ? { rules } : undefined);
        setText('');
        return;
      }
      try { local = !patch && message && localIntent(working,clarified); }
      catch(e) {
        turns.push({role:'assistant',text:e.message,choices:e.choices});
        save({...draft,turns},{pendingQuestion:e.message,requirementsResolved:false,requirements:line});
        setText('');
        return;
      }
      if(local?.command || local?.print || local?.isolation){
        const value=local.print?'The print studio is ready. Check the revision and select Print.':
          local.isolation?await requestSocial(working):
          readCommand(working,local.command,local.args||{})??await command(local.command,local.args||{});
        if(isCurrent()&&value!==false)save(addAnswer(draft,message,{message:typeof value==='string'?value:value?.topic||'Done.'}));
        if(local.print)navigate('Print');
        setText('');
        return;
      }
      if(plan.pendingQuestion && (local?.arrangeOnly || choices.length&&!picked)){
        throw new Error('Resolve the pending instruction first. '+plan.pendingQuestion);
      }
      const source=draft.document?draft:{...draft,document:{guests:rosterFor(plan)}};
      const result = patch || !message || local ? { status:'conversation',changes:patch||{} } :
        askMap(draft.scene || sceneFor(plan), message) || await understand(source, message, config||{}, signal);
      if (signal.aborted) return;
      if (result.status !== 'conversation') {
        save(addAnswer(draft, message, result));
        if (!suggested) setText('');
        return;
      }
      const { changes, sources, graphMatches } = result;
      const facts = mergeFacts(draft.facts, changes || {});
      const instructions = turns.filter(t => t.role === 'user' && !t.local).map(t => t.text).join(' ');
      const layout = local ? {plan:{...local.candidate,requirementsResolved:true,pendingQuestion:''}} : changes?.question ? { question: changes.question } :
        chatLayout(working,facts,changes||{},instructions,line);
      let scene=null, proposal;
      if (layout.plan) {
        if(plan.importIssues?.length)throw new Error('Review the unresolved rows below before arranging seats.');
        setBusy('Checking the seating and arranging tables…');
        const response=await post('solve',solverInput(layout.plan),AbortSignal.any([signal,AbortSignal.timeout(45000)]));
        if(response.assignments){
          scene=sceneFor({...layout.plan,assignments:response.assignments},layout.columns,layout.summary);
          if(!layout.pending?.length)proposal={candidate:layout.plan,result:response,label:line};
        }else layout.question=response.status+' · '+(response.messages||[]).join(' ')+' Which requirement should I change?';
      }
      if(signal.aborted)return;
      const reply=(local?.confirmedIds?'Recorded '+local.confirmedIds.length+' confirmations in the draft. ':'')+(proposal?'Your map is ready. Review the proposal before approving the seating.':
        scene?'Preview includes pending replies. Confirm the RSVPs in Guests or choose Confirmed only to approve.':layout.question);
      turns.push({role:'assistant',text:reply,choices:layout.choices||(scene&&!proposal?[{label:'Confirmed only',patch:{includePending:false}}]:undefined),map:!!scene,sources,graphMatches});
      save({...draft,turns,facts,scene,listSent:!!draft.document},
        {...arrivalPatch(plan,local?.confirmedIds),pendingQuestion:proposal?'':reply,requirementsResolved:!!proposal,requirements:instructions},proposal);
      setView(!!scene);
      if (!patch && !suggested) setText('');
    } catch (err) {
      if (signal.reason==='timeout'||err.name==='TimeoutError') {
        setError('Request timed out. Nothing was approved. Retry your instruction.');
      } else if (!signal.aborted) {
        if (message && !patch && !suggested) setText(message);
        setError(err instanceof TypeError ? 'Cannot reach the planning service. Please retry.' : err.message);
        if (!patch) configure();
      }
    } finally { clearTimeout(timeout); setBusy(''); setPending(''); }
  }

  function submit(event) {
    event.preventDefault();
    send(text.trim());
  }
  const provider = config?.provider === 'gemini' ? 'Google Gemini' : 'Amazon Bedrock';
  return <main className="chat-page">
    <div className="chat-tools">
      {draft.scene && <button className="planner-secondary" disabled={locked} onClick={() => setView(true)}>3D map</button>}
      {preview && <button className="planner-primary" onClick={()=>navigate('Review')}>Review proposal →</button>}
      {!!plan.importIssues?.length && <details><summary>{plan.importIssues.length} unresolved rows</summary>
        {plan.importIssues.map((s,i)=><p key={i}>{s}</p>)}
        <button onClick={()=>save(draft,{importIssues:[]})}>Acknowledge skipped rows</button></details>}
      {busy&&<button className="planner-secondary" onClick={()=>request.current?.abort()}>Cancel request</button>}
    </div>
    <dialog ref={dialog} className="upload-dialog" aria-labelledby="upload-title"
      onCancel={e => { if (busy) e.preventDefault(); }}
      onClose={() => { setError(''); input.current.focus(); }}>
      <button type="button" className="dismiss" aria-label="Close" disabled={!!busy} onClick={() => dialog.current.close()}>×</button>
      <span className="motif" aria-hidden="true">✳</span>
      <h2 id="upload-title">Have a guest list?</h2>
      <p>Ask about RSVPs, families and seating needs, or plan a layout with just a headcount.</p>
      <label className="file-zone">
        <strong role="status">{busy || 'Choose a guest list'}</strong>
        <small>PDF, DOCX, XLSX, XLSM, CSV, TSV, JSON or text · Up to {MAX_DOCUMENT_MIB} MiB and {MAX_GUESTS.toLocaleString('en-US')} guests</small>
        <input type="file" disabled={!!busy} accept=".pdf,.docx,.xlsx,.xlsm,.csv,.tsv,.json,.txt"
          onChange={e => { upload(e.target.files?.[0]); e.target.value = ''; }} />
      </label>
      {error && <p role="alert">{error}</p>}
      <button className="text-button" disabled={!!busy} onClick={() => dialog.current.close()}>Continue without a list →</button>
    </dialog>
    {view && draft.scene && <MapWindow scene={draft.scene} onClose={() => setView(false)} />}
    {explore && <GuestGraph document={draft.document} fetchGraph={fetchGraph} evidence={explore}
      onClose={() => setExplore(null)} />}
    <section className="chat-space" aria-label="Seating chat">
      <div className="conversation" role="log">
        {!draft.turns.length && !pending && <div className="welcome">
          <span className="motif" aria-hidden="true">✳</span>
          <h1>{plan.guests.length?'Plan the seating':'Who’s coming?'}</h1>
          <p>{plan.guests.length?'Try “Seat all guests”, “Show isolated guests” or “Why was Neha assigned to Table 8?”':'Tell me how many people you’re seating or attach a guest list. I’ll ask for missing details and build your map.'}</p>
          <div className="answers">
            <button disabled={locked} onClick={() => dialog.current.showModal()}>Attach a guest list</button>
            <button disabled={locked} onClick={() => send('Start with a headcount', {})}>Start with a headcount</button>
          </div>
        </div>}
        {draft.turns.map(({ role, text, sources, graphMatches }, i) => <Fragment key={i}>
          {role === 'user' ? <p className="bubble"><span className="sr-only">You. </span>{text}</p> :
            <div className="reply">
              <span className="bot-name"><span aria-hidden="true">✳</span> Baithak</span>
              <ReplyText text={text} />
              <Sources sources={sources} document={draft.document} onExplore={() => setExplore({
                query: draft.turns[i-1]?.text, matches: graphMatches || sources.map(s => Number(s.ref.slice(1))-1)
              })} />
              {i === latestMap && <MapMessage scene={draft.scene} disabled={locked} onOpen={() => setView(true)} />}
            </div>}
        </Fragment>)}
        {pending && <p className="bubble">{pending}</p>}
        {busy && pending && <p role="status" className="reply thinking">{busy}</p>}
        {!busy && <div className="answers">
          {awaitingOrganizer&&['Yes','No','Skip'].map(label=><button key={label} disabled={locked} onClick={()=>send(label)}>{label}</button>)}
          {!awaitingOrganizer&&last?.choices?.map(({label,patch,ref}) =>
            <button key={label} disabled={listening} onClick={() => send(ref||label,patch)}>{label}</button>)}
          {canSendList && <button className="start-seating" disabled={locked} onClick={() => send('', {}, true)}>Plan seating →</button>}
          {canSendList && draft.document.graphKey && listQuestions.map(q =>
            <button key={q} disabled={locked || !canChat} onClick={() => send(q, null, true)}>{q}</button>)}
          {last?.map && <button disabled={locked || !canChat} onClick={() => send('Who is at table 1?', null, true)}>Who is at table 1?</button>}
        </div>}
        <div ref={end}/>
      </div>
      {config?.error ? <button className="text-button" onClick={() => configure()}>Chat unavailable · Reconnect</button>
        : config && <small className="sharing">{config.models?.length
          ? `Complex requests may share recent messages, seating details and relevant guest names with ${provider}.`
          : 'Basic seating instructions and guest list questions are available.'}</small>}
      {error && !dialog.current?.open && <p className="flow-error" role="alert">{error}</p>}
      <form className="composer" onSubmit={submit}>
        {draft.document && <div className="graph-attachment"><div className="attachment"><span title={draft.document.warnings.join(' ')}>{draft.document.fileName} · {draft.document.guests.length} names</span>
          <button type="button" aria-label="Remove guest list" title="Remove list, its chat and guest rules from this draft"
            disabled={locked} onClick={() => {try {changeDocument(null);}catch(e){setError(e.message);}}}>×</button>
        </div>
          {draft.document.graphKey && <button type="button" className="graph-link graph-launch" disabled={locked}
            aria-haspopup="dialog" onClick={() => setExplore({})}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
              <path d="M7 10 15 6M7 14l8 4M18 8v8"/><circle cx="5" cy="12" r="3"/><circle cx="18" cy="5" r="3"/><circle cx="18" cy="19" r="3"/>
            </svg>View knowledge graph</button>}
        </div>}
        <textarea rows="1" ref={input} aria-label="Seating requirements" maxLength={MAX_MESSAGE}
          placeholder={draft.scene || plan.tables?.length ? 'Ask about a table or describe a change…' : draft.document ? 'Ask about your guests or plan seating…' : 'Try “120 guests, 8 per table”…'} value={text}
          readOnly={locked} onChange={e => setText(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e); }} />
        <div className="compose-actions">
          {!draft.document && <button type="button" className="round-control" aria-label="Attach guest list" title="Attach guest list"
            disabled={locked} onClick={() => dialog.current.showModal()}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button>}
          <VoiceInput language={draft.voiceLanguage} onLanguage={voiceLanguage => save({ ...draft, voiceLanguage })}
            onBusy={setListening} onText={words => setText(prev => joinSpeech(prev, words))} disabled={!!busy} />
          <button className="round-control send" aria-label="Send requirements" disabled={locked || (!text.trim() && !canSendList)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21V3m-8 8 8-8 8 8"/></svg>
          </button>
        </div>
      </form>
    </section>
  </main>;
}
