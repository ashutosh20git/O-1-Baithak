'use client';

import { useMemo, useState } from 'react';
import { difference } from './revisions.mjs';
import { confirmed, seats, validate, explain } from './operations.mjs';
import { details } from './RuleDesk';
import { venueModel, warnings } from './venue-model.mjs';
import VenueMap from './VenueMap';
import './social-live.css';
import './review-desk.css';

const reason = c=>!c.fromChairId?'New seating':!c.toChairId?'Departure':
  c.fromTableId!==c.toTableId?'Table changed':c.fromChairId!==c.toChairId?'Chair changed':'Meal changed';
const meal = (value,diet)=>[value,diet].filter(Boolean).join(' · ')||'Unspecified';
const at = (lookup,id)=>{
  const item=lookup.get(id);
  return item?item.t.name+', chair '+(item.c.label||item.position+1):'Unseated';
};

function FloorPreview({title,model,other,after,changes,focus,issues,replay}) {
  const key=after?'toChairId':'fromChairId';
  const marked=model.seats.get(focus?.[key]);
  const previous=after && other?.seats.get(focus?.fromChairId);
  const moved=previous && marked && (previous.x!==marked.x||previous.y!==marked.y);
  const dx=moved?previous.x-marked.x:0, dy=moved?previous.y-marked.y:0;
  return <figure>
    <figcaption>{title} · {Object.keys(model.assignments).length} seated</figcaption>
    <div className="review-room">
      <VenueMap model={model} selected={marked?.id} grid={false} colour={false} issues={issues}/>
      <svg aria-hidden="true" viewBox={'-1 -1 '+(model.width+2)+' '+(model.height+2)}>
        {changes.map(c=>{
          const chair=model.seats.get(c[key]);
          return chair && <circle key={c.guestId} cx={chair.x} cy={chair.y} r=".32" fill="none"
            stroke={after?'#037968':'#ad5226'} strokeWidth=".095"/>;
        })}
        {marked && <g key={focus.guestId+'-'+replay}>
          {moved && <line x1={previous.x} y1={previous.y} x2={marked.x} y2={marked.y} stroke="#13736e" strokeWidth=".08" strokeDasharray=".16 .14"/>}
          <g transform={'translate('+marked.x+' '+marked.y+')'}>
            <circle r=".45" fill="none" stroke="#2677b8" strokeWidth=".075"/>
            {after && <g className="review-pointer" style={{'--origin-x':dx+'px','--origin-y':dy+'px'}}>
              <circle r=".24" fill="#136ab2" stroke="white" strokeWidth=".04"/>
              <path d="M.15 .2L.48 1.23L.69 .91L1.04 1.25L1.22 1.07L.88 .73L1.22 .55Z"
                fill="#136ab2" stroke="white" strokeWidth=".07"/>
            </g>}
          </g>
        </g>}
      </svg>
    </div>
  </figure>;
}

function ReviewMap({next,changes,issues,selectedId}) {
  const [choice,setChoice]=useState('');
  const [filter,setFilter]=useState('All');
  const [query,setQuery]=useState('');
  const [replay,setReplay]=useState(0);
  const before=next.approvedSnapshot;
  const old=useMemo(()=>before && venueModel(before),[before]);
  const model=useMemo(()=>venueModel(next),[next]);
  const layoutWarnings=useMemo(()=>warnings(model),[model]);
  const source=before?seats(before):new Map();
  const target=seats(next);
  const matching=changes.filter(c=>(filter==='All'||reason(c)===filter) &&
    [c.name,c.family,source.get(c.fromChairId)?.t.name,target.get(c.toChairId)?.t.name]
      .join(' ').toLowerCase().includes(query.toLowerCase()));
  const focus=matching.find(c=>c.guestId===(choice||selectedId))||
    matching.find(c=>c.fromChairId&&c.toChairId)||matching[0];
  return <section>
    <h2>Check the room</h2>
    <div className="review-comparison">
      {old && <FloorPreview title={'Approved revision '+before.revision} model={old} changes={changes} focus={focus}/>}
      <FloorPreview title="Current arrangement" model={model} other={old} after changes={changes} focus={focus} issues={issues} replay={replay}/>
    </div>
    <p>Rings mark changes. Select a guest below to follow the blue pointer.</p>
    {focus && <div className="fit-desk-row" aria-live="polite">
      <span><strong>{focus.name}</strong> · {at(source,focus.fromChairId)} → {at(target,focus.toChairId)}</span>
      {focus.toChairId && <button className="review-replay" onClick={()=>setReplay(x=>x+1)}>Replay</button>}
    </div>}
    {focus?.toChairId&&<details><summary>Explain this seat</summary>
      <p style={{whiteSpace:'pre-line'}}>{explain(next,focus.guestId)}</p></details>}
    {!!layoutWarnings.length && <details>
      <summary>Check {layoutWarnings.length} possible room layout issues</summary>
      <div className="fit-desk-scroll">{layoutWarnings.map((w,i)=><div key={i}>{w.message}</div>)}</div>
    </details>}
    {changes.length>0 && <>
      <div className="fit-desk-fields">
        <label>Find by guest, family or table<input type="search" value={query} onChange={e=>setQuery(e.target.value)}/></label>
        <label>Change type<select value={filter} onChange={e=>setFilter(e.target.value)}>
          {['All','New seating','Departure','Table changed','Chair changed','Meal changed'].map(k=>
            <option value={k} key={k}>{k} · {k==='All'?changes.length:changes.filter(c=>reason(c)===k).length}</option>)}
        </select></label>
      </div>
      <div className="fit-desk-scroll">
        <table className="review-changes">
          <thead><tr><th>Guest</th><th>Before</th><th>After</th><th>Why</th></tr></thead>
          <tbody>{matching.map(c=><tr key={c.guestId} aria-selected={focus?.guestId===c.guestId}>
            <td><button onClick={()=>{setChoice(c.guestId);setReplay(x=>x+1);}}>{c.name}</button>
              <small>{[c.family,c.attendance].filter(Boolean).join(' · ')}</small></td>
            <td>{at(source,c.fromChairId)}{c.fromChairId&&<small>{meal(c.previousMeal,c.previousDietary)}</small>}</td>
            <td>{at(target,c.toChairId)}{c.toChairId&&<small>{meal(c.meal,c.dietary)}</small>}</td>
            <td>{c.reason}</td>
          </tr>)}</tbody>
        </table>
        {!matching.length && <p>No changes match this filter.</p>}
      </div>
    </>}
  </section>;
}

function Tradeoffs({result,plan}) {
  const o=result?.optimization;
  if(!o) return null;
  return <details>
    <summary>Preference trade-offs and evidence</summary>
    <p>Placement and family preferences take priority, followed by social fit and neighbour utility. Combined score for reference {o.before.toFixed(2)} → {o.after.toFixed(2)}. Social fit {o.socialScore?.toFixed(2)??'unknown'} · Neighbour utility {o.neighborUtility.toFixed(2)}.</p>
    <p>Seed {o.seed} · {o.starts} starting plans · {o.attempts} exchanges considered. The search preserves mandatory rules and movement totals. It does not prove the best possible preference score.</p>
    {o.unmetPreferences.length>0 && <div>Unmet optional rules<ul>{o.unmetPreferences.map((id,i)=>{
      const r=plan.rules.find(row=>row.id===id);
      return <li key={i}>{r?.text || r?.type || id}</li>;
    })}</ul></div>}
  </details>;
}

function Interpretation({base,next}){
  const prior=new Map(base.guests.map(g=>[g.id,g]));
  const names=new Map(next.guests.map(g=>[g.id,g.name]));
  const tables=new Map(next.tables.map(t=>[t.id,t.name]));
  const places=seats(next);
  const changes=[];
  for(const g of next.guests){
    const old=prior.get(g.id);
    const seat=places.get(g.pin);
    if(seat&&g.pin!==old?.pin)changes.push(g.name+' · Pin to '+seat.t.name+', chair '+seat.c.label);
    if(g.warmRequired&&!old?.warmRequired)changes.push(g.name+' · Warm chair required');
    if(g.wheelchair&&!old?.wheelchair)changes.push(g.name+' · Wheelchair space required');
  }
  for(const [rules,other,action] of [[base.rules,next.rules,'Remove'],[next.rules,base.rules,'Add']]){
    const existing=new Set(other.map(r=>r.id));
    for(const r of rules)if(!existing.has(r.id))changes.push(action+' '+(r.mandatory===false?'preference':'requirement')+' · '+details(r,names,tables,next.amenities));
  }
  return changes.length?<div className="fit-desk-note"><strong>Proposed instructions</strong>
    <ul className="fit-desk-scroll">{changes.map((value,i)=><li key={i}>{value}</li>)}</ul>
    <p>To edit these instructions before approval, choose Adjust as draft and open Rules or Guests.</p>
  </div>:null;
}

// Both families can sign off the approved chart and leave comments, without creating a new revision.
function Sides({plan,annotate}) {
  const sides=plan.sides||{enabled:false,approvals:{},comments:[]};
  const approved=plan.approvedRevision===plan.revision;
  const set=fn=>annotate(d=>{d.sides=structuredClone(sides);fn(d.sides);});
  const open=(sides.comments||[]).filter(c=>!c.resolved);
  return <section className="review-sides">
    <h2>Family sign-off</h2>
    <label className="review-toggle"><input type="checkbox" checked={!!sides.enabled} onChange={e=>set(s=>{s.enabled=e.target.checked;s.approvals||={};s.comments||=[];})}/>
      Both the bride’s and groom’s side approve before the chart is final</label>
    {sides.enabled&&<>
      <div className="review-side-grid">{['bride','groom'].map(k=>{
        const a=sides.approvals?.[k], current=a?.revision===plan.approvedRevision&&approved;
        return <form key={k} className={'review-side'+(current?' signed':'')} onSubmit={e=>{e.preventDefault();
          const by=e.target.elements.by.value.trim();if(!by)return;
          set(s=>{s.approvals[k]={by,revision:plan.approvedRevision,at:new Date().toISOString()};});}}>
          <strong>{k==='bride'?'Bride’s side':'Groom’s side'}</strong>
          {current?<p>✓ Signed by {a.by}<small>{new Date(a.at).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'})}</small></p>
            :<><p className="muted">{a?'Signed an earlier revision. Needs to sign again.':'Waiting for sign-off'}</p>
            <div className="desk-row"><input name="by" placeholder="Name" aria-label={'Signed by for '+k} maxLength={80} required/>
              <button className="desk-primary" disabled={!approved}>Sign off r{plan.approvedRevision??'–'}</button></div>
            {!approved&&<small className="muted">Approve the seating first.</small>}</>}
        </form>;})}</div>
      <h3>Comments{open.length?' · '+open.length+' open':''}</h3>
      <form className="review-comment" onSubmit={e=>{e.preventDefault();const f=e.target.elements;const text=f.text.value.trim();if(!text)return;
        set(s=>{s.comments.push({id:crypto.randomUUID(),side:f.side.value,guestId:f.guest.value,text,at:new Date().toISOString(),resolved:false});});e.target.reset();}}>
        <select name="side" aria-label="Side"><option value="bride">Bride’s side</option><option value="groom">Groom’s side</option></select>
        <select name="guest" aria-label="About guest"><option value="">Whole chart</option>
          {plan.guests.filter(g=>g.rsvp==='confirmed').map(g=><option key={g.id} value={g.id}>{g.name}</option>)}</select>
        <input name="text" placeholder="e.g. Move Mama ji closer to the stage" aria-label="Comment" maxLength={400} required/>
        <button>Add comment</button>
      </form>
      <ul className="review-comments">{(sides.comments||[]).slice().reverse().map(c=><li key={c.id} className={c.resolved?'resolved':''}>
        <span><b>{c.side==='bride'?'Bride’s side':'Groom’s side'}</b>{c.guestId&&' · '+(plan.guests.find(g=>g.id===c.guestId)?.name||'Guest')} — {c.text}</span>
        <button onClick={()=>set(s=>{const x=s.comments.find(y=>y.id===c.id);x.resolved=!x.resolved;})}>{c.resolved?'Reopen':'Resolve'}</button></li>)}</ul>
    </>}
  </section>;
}

export default function ReviewDesk({plan,preview,issues,accept,reject,command,navigate,busy,selectedId,failure,annotate}) {
  const next=preview?.next||plan;
  const errors=preview?validate(next):issues||validate(plan);
  const stale=preview && preview.base!==plan;
  const changes=preview?.changes||difference(next);
  const result=preview?.result;
  const approved=!preview&&plan.approvedRevision===plan.revision;
  const final=approved&&plan.finalizedRevision===plan.revision;
  const moves=changes.filter(c=>c.fromChairId&&c.toChairId);
  const summary=[
    ['Newly seated',changes.filter(c=>!c.fromChairId).length],
    ['Departures',changes.filter(c=>!c.toChairId).length],
    ['Table moves',moves.filter(c=>c.fromTableId!==c.toTableId).length],
    ['Chair changes',moves.filter(c=>c.fromChairId!==c.toChairId).length]
  ];
  const blocked=busy || stale || errors.length>0;
  return <div className="fit-desk review-desk">
    <section>
      <h2>{preview?.label|| (final?'Final seating':approved?'Approved seating':'Review your draft')}</h2>
      <p>Revision {plan.revision} · {Object.keys(next.assignments).length} seated · {confirmed(next).length} confirmed</p>
      {preview&&<Interpretation base={plan} next={next}/>}
      {stale&&<p role="alert" className="fit-desk-note">The plan changed after this proposal. Recalculate before approving.</p>}
      {!preview && failure && <div className="fit-desk-note" role="alert">
        <strong>{{infeasible:'No legal plan under the current requirements',unknown:'Search ended without a candidate',invalid:'Check the plan inputs'}[failure.status] || 'Please review the request'}</strong>
        {failure.messages?.map((m,i)=><p key={i}>{m}</p>)}
        {plan.approvedSnapshot && <p>Your approved revision remains available.</p>}
      </div>}
      {!!errors.length && <div className="fit-desk-note">
        <strong>{errors.length} issues to resolve</strong>
        <ul className="fit-desk-scroll">{errors.map((v,i)=><li key={i}>{v.message}</li>)}</ul>
      </div>}
      {(failure || errors.length>0) && <div className="fit-desk-actions">
        <button onClick={()=>navigate('Rules')}>Inspect rules</button>
        <button onClick={()=>navigate('Venue')}>Check chairs and pins</button>
        <button onClick={()=>navigate('Guests')}>Check guest list</button>
        <button className="fit-desk-primary" disabled={busy} onClick={()=>command('auto_arrange',{})}>Try a repair</button>
      </div>}
      <div className="fit-desk-scores">{summary.map(([label,count])=><div key={label}>{label}<b>{count}</b></div>)}</div>
      {result && <p className="review-verdict">{result.status==='optimal'
        ?'This is the smallest set of moves that satisfies every rule.'
        :'This arrangement satisfies every rule, but a version with fewer moves may exist.'}</p>}
      {result && <details className="review-technical"><summary>Technical details</summary>
        <p>{result.status==='optimal'?'Minimum movement proven':'Feasible candidate'}{result.seconds!=null?' · solved in '+result.seconds+' s':''}
        {result.optimization?.profileCoverage!=null?' · Interest coverage '+Math.round(100*result.optimization.profileCoverage)+'%':''}
        {result.tableMoveLowerBound!=null?' · Table move lower bound '+result.tableMoveLowerBound:''}
        <small>{result.proof}</small><small>{result.resources}</small></p></details>}
      <Tradeoffs result={result} plan={next}/>
      <div className="fit-desk-actions">
        {preview && <>
          <button onClick={reject} disabled={busy}>Reject proposal</button>
          <button disabled={busy||stale} onClick={()=>accept(false)}>Adjust as draft</button>
        </>}
        {!approved&&<button className="fit-desk-primary" disabled={blocked} onClick={()=>accept(true)}>
          {preview?'Approve proposal':'Approve current seating'}
        </button>}
        {approved&&!final&&<button className="fit-desk-primary" disabled={blocked} onClick={()=>command('finalize_chart',{})}>Finalize chart</button>}
        {approved&&<button onClick={()=>navigate('Print')}>Prepare documents</button>}
        {!preview && !approved && plan.approvedSnapshot && <button onClick={()=>navigate('History')}>Revision history</button>}
      </div>
      {final&&<p role="status">Final revision {plan.revision} is ready for the venue. Open a new draft to make changes.</p>}
      {approved&&!final&&plan.sides?.enabled&&['bride','groom'].some(k=>plan.sides.approvals?.[k]?.revision!==plan.approvedRevision)&&
        <p className="fit-desk-note">Finalizing waits until both sides sign off below.</p>}
    </section>
    {!preview&&<Sides plan={plan} annotate={annotate}/>}
    {!!next.tables.length && <ReviewMap key={next.id+'-'+next.revision+'-'+preview?.label}
      next={next} changes={changes} issues={errors} selectedId={selectedId}/>}
  </div>;
}
