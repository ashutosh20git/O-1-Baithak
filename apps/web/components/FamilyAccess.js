'use client';

import { useState } from 'react';
import GuestDesk from './GuestDesk';
import RuleDesk from './RuleDesk';
import { mutate } from './commands.mjs';
import { seats, solverInput } from './operations.mjs';
import { post } from './RequirementsFlow';

// Work only with the server's family projection. The server merges permitted
// draft fields into the current version and keeps approval and private fields.
export default function FamilyAccess({event,run}) {
  const {plan}=event;
  const [tab,choose]=useState('Guests');
  const [person,select]=useState('');
  const [chair,place]=useState('');
  const [text,type]=useState('');
  const [message,notify]=useState('');
  const [waiting,setWaiting]=useState(false);
  const [preview,show]=useState(null);
  const positions=seats(plan);
  const guest=plan.guests.find(g=>g.id===person);
  const visible=preview?.version===event.version?preview:null;

  async function edit(fn){
    try{
      const next=structuredClone(plan);
      fn(next);
      const patch={};
      for(const k of ['guests','groups','rules','assignments']){
        if(JSON.stringify(next[k])!==JSON.stringify(plan[k]))patch[k]=next[k];
      }
      if(!Object.keys(patch).length)return true;
      const saved=await run('family',{patch});
      if(saved){show(null);notify('Draft updated. The approved chart is unchanged.');}
      return !!saved;
    }catch(err){notify(err.message);return false;}
  }
  async function command(name,args){
    if(name==='point_at'){select(args.id);choose('Seats');return true;}
    if(name==='remove_guest'&&!confirm('Remove this guest from the shared draft?'))return false;
    if(name==='build_taste_profiles'){
      const g=plan.guests.find(g=>g.id===args.guestId);
      if(!confirm('Send these favourite titles to Qloo?\n'+g.favorites.join('\n')))return false;
      try{
        const result=await post('profiles',{favorites:g.favorites,consent:true});
        if(!confirm('Add these interests to the shared draft?\n'+result.interests.join(', ')))return false;
        return edit(d=>{d.guests.find(row=>row.id===g.id).interests=[...new Set([...g.interests,...result.interests])];});
      }catch(err){notify(err.message);return false;}
    }
    return edit(d=>mutate(d,name,args));
  }
  async function suggest(solve) {
    setWaiting(true);notify('');show(null);
    try {
      if(solve){
        const result=await post('solve',solverInput(plan));
        if(!result.assignments)throw new Error(result.messages?.join(' ')||'Review the guest list and rules.');
        show({version:event.version,assignments:result.assignments});
      }else{
        const config=await post('interpret',{action:'config'});
        // Read on our own server when no model is set up: nothing to share, so nothing to ask.
        if(config.shares!==false&&!confirm('Share this seating instruction, guest names, families and table labels with '+config.provider+'?'))return;
        const local=config.provider==='local';
        let result=await post('interpret',{requirements:text, interpretationProvider:config.provider,
          guests:plan.guests.map(({id,name,family,side,relation,type,role,wheelchair,warmRequired})=>local?
            {id,name,family,side,relation,type,role,wheelchair,warmRequired}:{id,name,family}),
          tables:plan.tables.map(({id,name,xMetres,yMetres,headTable})=>local?{id,name,xMetres,yMetres,headTable}:{id,name}),
          ...(local?{amenities:(plan.amenities||[]).map(({id,name,type,xMetres,yMetres})=>({id,name,type,xMetres,yMetres})),
            venue:plan.venue,rules:(plan.rules||[]).map(({id,type,guests,others,tableId})=>({id,type,guests,others,tableId}))}:{})});
        for(let i=0;result.job&&i<70;i++){
          await new Promise(r=>setTimeout(r,2000));
          result=await post('interpret',{action:'poll',job:result.job});
        }
        if(!result.rules?.length||result.unresolved?.length||result.guestNeeds?.length)
          throw new Error(result.unresolved?.join(' ')||'Use the guest or rule form to resolve this request.');
        show({version:event.version,rules:result.rules,text});
      }
    }catch(err){notify(err.message);}
    finally{setWaiting(false);}
  }
  const navigate=t=>choose(t==='Live'?'Seats':t==='Social'?'Guests':t);
  return <>
    <div className="planner-actions">{['Guests','Rules','Seats','Assistant'].map(t=>
      <button className={tab===t?'planner-primary':'planner-secondary'} key={t} onClick={()=>choose(t)}>{t}</button>)}</div>
    {message&&<p role="status">{message}</p>}
    {tab==='Guests'&&<GuestDesk {...{plan,command,navigate,notify}} restricted/>}
    {tab==='Rules'&&<RuleDesk {...{plan,edit,command,navigate,notify}}/>}
    {tab==='Seats'&&<div className="planner-actions">
      <label>Guest<select value={person} onChange={e=>select(e.target.value)}><option value="">Choose guest</option>
        {plan.guests.filter(g=>g.rsvp==='confirmed').map(g=><option key={g.id} value={g.id}>{g.name} · {g.seat||'waiting'}</option>)}</select></label>
      <label>Chair<select value={chair} onChange={e=>place(e.target.value)}><option value="">Choose chair</option>
        {[...positions].map(([id,{t,c}])=><option key={id} value={id}>{t.name} · {c.label}</option>)}</select></label>
      <button className="planner-secondary" disabled={!guest||!chair} onClick={()=>command('seat_guest',{guestId:person,chairId:chair})}>Move</button>
      <button className="planner-secondary" disabled={!guest} onClick={()=>command('unseat_guest',{guestId:person})}>Unseat</button>
      <button className="planner-secondary" disabled={!guest} onClick={()=>command(guest?.pin?'unpin_guest':'pin_guest',{guestId:person})}>{guest?.pin?'Unpin':'Pin current seat'}</button>
      <button className="planner-primary" disabled={waiting} onClick={()=>suggest(true)}>Preview arrangement</button>
    </div>}
    {tab==='Assistant'&&<div className="planner-actions">
      <label>Seating instruction<textarea value={text} onChange={e=>type(e.target.value)} maxLength={2000}/></label>
      <button className="planner-secondary" disabled={!text.trim()||waiting} onClick={()=>suggest(false)}>Suggest rules</button>
    </div>}
    {waiting&&<p role="status">Preparing a draft suggestion…</p>}
    {visible&&<div className="planner-panel">
      <h3>Review changes to the shared draft</h3>
      <div className="planner-scroll">
        {visible.rules?.map((r,i)=><p key={i}>{r.type} · {r.guests.map(id=>plan.guests.find(g=>g.id===id)?.name).join(', ')} {plan.tables.find(t=>t.id===r.tableId)?.name}</p>)}
        {visible.assignments&&plan.guests.filter(g=>visible.assignments[g.id]!==plan.assignments[g.id]).map(g=>{
          const to=positions.get(visible.assignments[g.id]);
          return <p key={g.id}>{g.name} · {g.seat||'Waiting'} → {to?.t.name} · {to?.c.label}</p>;
        })}
      </div>
      <button className="planner-primary" onClick={()=>edit(d=>{
        if(visible.assignments)d.assignments=visible.assignments;
        else for(const rule of visible.rules)mutate(d,'add_constraint',{rule:{...rule,text:visible.text}});
      })}>Apply to draft</button>
      <button className="planner-secondary" onClick={()=>show(null)}>Discard suggestion</button>
    </div>}
  </>;
}
