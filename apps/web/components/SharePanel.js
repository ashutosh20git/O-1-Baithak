'use client';

import { useContext, useEffect, useRef, useState } from 'react';
import { apiFetch, SignedIn } from './Session';
import { roles, editable, requestEvent, subscribe } from './shared-plans.mjs';
import FamilyAccess from './FamilyAccess';
import VenueMap from './VenueMap';
import { venueModel } from './venue-model.mjs';
import { packReview, unpackReview } from './revisions.mjs';
import { publicCopy } from './extras.mjs';

const call = data => requestEvent(apiFetch, data);
const describe = event => roles[event.role] + ' · shared version ' + event.version;

export default function SharePanel({ plan, preview, onOpen, onStatus }) {
  const signed = useContext(SignedIn) && !!process.env.NEXT_PUBLIC_COGNITO_ISSUER;
  const [directory, setDirectory] = useState(null);
  const [shared, setShared] = useState(null);
  const [history, setHistory] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState(false);
  const [account, setAccount] = useState('');
  const [role, setRole] = useState('venue_viewer');
  const latest = useRef(plan), saved = useRef(null), working = useRef(false), poll = useRef(null);
  latest.current = plan;
  const savedReview=useRef(null), latestReview=useRef(null);
  latestReview.current=preview;
  const editing = editable(shared?.role);
  const dirty = editing && plan.id === saved.current?.id && (plan !== saved.current || preview!==savedReview.current);

  function detach() {
    setShared(null);
    setHistory([]);
    setLive(false);
    saved.current = null;
    onStatus?.('Local draft');
  }

  async function run(action, args = {}) {
    if (!signed || working.current) return;
    const start = latest.current;
    const check = action === 'check';
    working.current = true;
    setBusy(true);
    try {
      const data = { action: check ? 'open' : action, ...args };
      if (shared && !['open','create','accept','decline','archive'].includes(action)) {
        data.id = shared.id;
        data.version = shared.version;
      }
      // Private family rules and planner notes stay on this device.
      if (action === 'save' || action === 'create') {
        data.plan = publicCopy(packReview(start,preview));
        const patch = data.plan.pendingReview?.patch;
        if (patch?.rules) patch.rules = patch.rules.filter(r => !r.private);
      }
      const result = await call(data);
      if (result.unchanged) return;
      if (action === 'list') { setDirectory(result); setError(''); return; }
      if (action === 'archive' || action === 'decline') {
        if (action==='archive' && data.id===shared?.id) detach();
        setDirectory(await call({action:'list'}));
        setError('');
        return;
      }
      if (latest.current.id !== start.id) return;
      if (action === 'history') { setHistory(result.history); return; }
      if (result.plan && editable(result.role)) {
        if ((check && dirty) || latest.current !== start || latestReview.current!==preview) {
          throw new Error('A shared update arrived during local changes. Keep a local copy or reopen the shared version.');
        }
        const opened=unpackReview(result.plan);
        saved.current = opened.plan;
        savedReview.current=opened.pending;
        onOpen(opened.plan,opened.pending);
      } else if (action === 'create' || action === 'save') {
        saved.current = start;
        savedReview.current=preview;
      }
      if (['create','accept','transfer','member','acceptOwnership'].includes(action)) setDirectory(null);
      setShared(result);
      setHistory([]);
      setError(result.ignored === 'stale' ? 'A newer arrival mark from another entrance was kept.' : '');
      onStatus?.(editable(result.role) ? describe(result) : 'Local draft · shared view in Sharing');
      return true;
    } catch (err) {
      if (err.status === 403 && check) detach();
      setError(err.message);
      onStatus?.(err.message);
      return false;
    } finally {
      setBusy(false);
      working.current = false;
    }
  }

  poll.current = () => run('check');
  useEffect(() => {
    if (!signed || !shared) return;
    return subscribe(() => call({ action: 'subscribe', id: shared.id }), () => poll.current(), setLive);
  }, [signed, shared?.id]);
  useEffect(() => {
    if (editing && plan.id !== saved.current?.id) { detach(); return; }
    if (!dirty || busy || error) return;
    const timer = setTimeout(() => run('save'), 900);
    return () => clearTimeout(timer);
  }, [plan, preview, shared, busy, error]);

  if (!signed) return <section className="planner-panel share-empty">
    <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/></svg>
    <h2>This event is saved on this device only</h2>
    <p>Keep planning here. To work on it with family or venue staff, sign in on the hosted planner. Shared events let you:</p>
    <ul>
      <li>Invite family members to view or suggest changes</li>
      <li>Give venue staff a read-only seating chart on the day</li>
      <li>Keep a backup of each saved version</li>
    </ul>
    <p className="muted">Until then, use Print to export a PDF, staff CSV or table list.</p>
  </section>;

  return <section className="planner-panel">
    <h2>{shared ? describe(shared) : 'Share an event'}</h2>
    <p role="status" className="muted">{shared
      ? [live ? 'Live updates' : 'Checking for changes every 30 seconds', editing && (dirty ? 'Local edits pending' : 'Saved automatically')].filter(Boolean).join(' · ')
      : 'Your current plan stays local until you share a copy.'}</p>
    {error && <p role="alert" className="planner-error">{error}</p>}
    <fieldset disabled={busy} style={{ border: 0, padding: 0, minWidth: 0 }}>
      <div className="planner-actions">
        {!shared && <button className="planner-primary" onClick={() => run('create')}>Share this plan</button>}
        <button className="planner-secondary" onClick={() => run('list')}>My shared events</button>
        {editing && <>
          <button className="planner-primary" onClick={() => run('save')}>Save now</button>
          <button className="planner-secondary" onClick={() => run('history')}>Backups</button>
        </>}
        {shared && <>
          <button className="planner-secondary" onClick={() => {
            if (!dirty || confirm('Replace pending local edits with the shared version?')) run('open', { id: shared.id });
          }}>Reload shared version</button>
          <button className="planner-secondary" onClick={detach}>{editing ? 'Continue locally' : 'Close shared view'}</button>
        </>}
      </div>
      {directory && <>
        <p style={{overflowWrap:'anywhere'}}>Your account code <code>{directory.actor}</code></p>
        {directory.events.map(e => <div className="planner-line" key={e.id}>
          <span>{e.name} · {roles[e.role]} {e.archived?'· Archived':''}</span>
          {e.archived?<button className="planner-secondary" onClick={()=>run('archive',{id:e.id,version:e.version,archived:false})}>Restore event</button>
          :e.invited?<div className="planner-actions">
            <button className="planner-primary" disabled={dirty} onClick={()=>run('accept',{id:e.id,version:e.version})}>Accept invitation</button>
            <button className="planner-secondary" onClick={()=>run('decline',{id:e.id,version:e.version})}>Decline</button>
          </div>:
          <button className="planner-secondary" onClick={() => {
            if (!dirty || confirm('Leave pending edits in your local draft and open this event?')) run('open', { id: e.id });
          }}>Open</button>}
        </div>)}
        {!directory.events.length && <p>No shared events yet.</p>}
      </>}
      {shared?.role === 'owner' && <>
        <h3>Event access</h3>
        <p className="muted">Ask collaborators for the account code under My shared events. Planners see the full draft including private notes. Venue staff see approved seating and meals only.</p>
        <div className="planner-actions">
          <label>Account code<input value={account} onChange={e => setAccount(e.target.value)} /></label>
          <label>Role<select value={role} onChange={e => setRole(e.target.value)}>
            {Object.entries(roles).filter(([k]) => k !== 'owner').map(([k,v]) => <option value={k} key={k}>{v}</option>)}
          </select></label>
          <button className="planner-secondary" disabled={!account.trim()} onClick={() => run('member', {account:account.trim(), role})}>Invite or change access</button>
        </div>
        {Object.entries(shared.invites || {}).map(([id,r]) =>
          <div className="planner-line" key={id}><span>{id} · {roles[r]} · Awaiting acceptance</span>
            <button className="planner-secondary" onClick={()=>run('member',{account:id,role:'revoke'})}>Withdraw</button></div>)}
        {Object.entries(shared.members).filter(([,r]) => r !== 'owner').map(([id,r]) =>
          <div className="planner-line" key={id}><span style={{overflowWrap:'anywhere'}}>{id} · {roles[r]}</span>
            <div className="planner-actions">
              {shared.transfer===id ? <button className="planner-secondary" onClick={()=>run('cancelTransfer')}>Cancel transfer</button>
              :<button className="planner-secondary" disabled={!!shared.transfer||dirty} onClick={()=>{
                if(confirm('Offer ownership to '+id+'? You become a planner when they accept.'))run('transfer',{account:id});
              }}>Offer ownership</button>}
              <button className="planner-secondary" onClick={() => run('member', {account:id, role:'revoke'})}>Revoke</button>
            </div></div>)}
        <button className="planner-secondary" disabled={dirty} onClick={()=>{
          if(confirm('Archive this shared event and suspend access? You can restore it from My shared events.'))
            run('archive',{id:shared.id,version:shared.version,archived:true});
        }}>Archive event</button>
      </>}
      {shared?.offered && <div className="planner-actions">
        <strong>The owner has offered this event to you.</strong>
        <button className="planner-primary" disabled={dirty} onClick={()=>{
          if(confirm('Take ownership and make the current owner a planner?'))run('acceptOwnership');
        }}>Accept ownership</button>
        <button className="planner-secondary" onClick={()=>run('cancelTransfer')}>Decline transfer</button>
      </div>}
      {history.map(h => <div key={h.version} className="planner-line">
        <span>Version {h.version} · {new Date(h.saved*1000).toLocaleString()} · {h.action} by {h.actor.slice(0,8)}</span>
        <button className="planner-secondary" onClick={() => {
          if (confirm('Restore this backup as a new version? Access permissions stay unchanged.')) run('restore', {backup:h.version});
        }}>Restore</button>
      </div>)}
      {shared && !editing && <Operational key={shared.id} event={shared} run={run} />}
      {shared && <Report key={shared.id + shared.version} event={shared} revision={editing?plan.approvedRevision:shared.approvedRevision}/>}
    </fieldset>
  </section>;
}

function Operational({event, run}) {
  const family = event.role === 'family_editor';
  const { guests, name, revision } = event.plan;
  if (revision == null) return <p>Waiting for an approved seating plan.</p>;
  return <>
    <h3>{name} · revision {revision}</h3>
    <details><summary>Room and seats</summary><VenueMap model={venueModel(event.plan)}/></details>
    {family && <FamilyAccess event={event} run={run}/>}
    {event.role==='coordinator'&&<p>Arrival changes leave seats reserved. Ask a planner to release a cancellation.</p>}
    <div className="planner-scroll">
      {guests.map(g => {
        // A door mark carries its tap time and an ID, so a retry or a late replay never overrides a newer mark.
        const update = (field, value) => run('guest', {guestId:g.id, field, value,
          ...(field === 'attendance' ? {observedAt: Math.floor(Date.now() / 1000), requestId: crypto.randomUUID()} : {})});
        return <div className="planner-line" key={g.id}>
          <span>{g.name} · {g.seat || 'Waiting'}<small>{g.meal} {g.dietary}</small></span>
          {event.role === 'coordinator' && <select aria-label={'Attendance for ' + g.name} value={g.attendance || (g.present ? 'present' : 'expected')}
            onChange={e => update('attendance',e.target.value)}>
            {['expected','present','absent','cancelled'].map(v => <option key={v}>{v}</option>)}</select>}
        </div>;
      })}
    </div>
  </>;
}

function Report({event,revision}) {
  const [audience,pick]=useState('venue');
  const [message,note]=useState('');
  if(revision==null)return null;
  async function render(download){
    try {
      const {report}=await call({action:'report',id:event.id,version:event.version,audience,revision});
      const head=['Revision','Guest','Seat',...(audience==='guest'?[]:['Meal','Dietary'])];
      const rows=report.guests.map(g=>[revision,g.name,g.seat,...(audience==='guest'?[]:[g.meal,g.dietary])]);
      if(download){
        const cell=v=>'"'+String(v??'').replace(/^(\s*[=+@-])/,"'$1").replaceAll('"','""')+'"';
        const csv=[head,...rows].map(r=>r.map(cell).join(',')).join('\r\n');
        const link=document.createElement('a');
        link.download='baithak-'+audience+'-r'+revision+'.csv';
        link.href=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}));
        link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
      }else{
        const frame=document.createElement('iframe');
        frame.hidden=true;
        document.body.appendChild(frame);
        const doc=frame.contentDocument, table=doc.createElement('table');
        doc.body.textContent=report.name+' · '+audience+' · Approved revision '+revision;
        for(const row of [head,...rows]){
          const tr=table.insertRow();
          for(const value of row)tr.insertCell().textContent=value??'';
        }
        doc.body.appendChild(table);
        frame.contentWindow.print();
        setTimeout(()=>frame.remove(),1000);
      }
      note('');
    }catch(err){note(err.message);}
  }
  return <div className="planner-actions"><label>Approved report · r{revision}
    <select value={audience} onChange={e=>pick(e.target.value)}>
      <option value="venue">Venue</option><option value="kitchen">Kitchen</option>
      {event.role!=='venue_viewer'&&<option value="guest">Guest directory</option>}
    </select></label>
    <button className="planner-secondary" onClick={()=>render(true)}>Download CSV</button>
    <button className="planner-secondary" onClick={()=>render(false)}>Print report</button>
    {message&&<p role="alert">{message}</p>}
  </div>;
}
