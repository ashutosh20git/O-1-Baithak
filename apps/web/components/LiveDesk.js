'use client';

import { useState } from 'react';
import { confirmed, solverInput, table } from './operations.mjs';
import './social-live.css';
import {guestTag,count} from './text.mjs';
import {WalkIns,CheckIn,HelpList,OfflineCopy} from './LiveExtras';
import {HallLauncher} from './HallEntry';

function Options({results, plan, propose, busy}) {
  if(!results) return null;
  const names = new Map(plan.guests.map(g=>[g.id,g.name]));
  function preview(option,label) {
    const draft=structuredClone(plan);
    draft.tables.push(...structuredClone(option.addTables || []));
    const overrides=new Map((option.chairOverrides||[]).map(c=>[c.chairId,c.warm]));
    for(const t of draft.tables) for(const c of t.chairs) if(overrides.has(c.id)) c.warm=overrides.get(c.id);
    propose(draft,option,label);
  }
  return <div className="fit-desk-report">
    <h3>Compared with the last approval</h3>
    <p>Feasible choices are ordered by table moves, chair changes, placement and family preferences, social fit and neighbour utility. The combined score is shown for reference.</p>
    {[...results.options,...(results.unavailable||[])].map(result=>{
      const label=result.label || 'Seat '+names.get(result.guestId)+' here';
      return <div key={result.guestId || result.label} className="fit-desk-row">
        <div>
          <strong>{label}</strong>
          <small>{result.resources}</small>
          {result.assignments ? <>
            <small>{count(result.tableMoves,'table move')} · {count(result.chairMoves,'chair change')} · Preference score {result.optimization.after.toFixed(2)}</small>
            <small>{result.proof}</small>
          </> : <small>{result.status} · {result.messages?.join(' ')}</small>}
        </div>
        {result.assignments && <button disabled={busy} onClick={()=>preview(result,label)}>Review changes</button>}
      </div>;
    })}
  </div>;
}

function Replacements({plan, request, notify, propose, busy}) {
  const [tableId,setTable]=useState('');
  const [chairId,setChair]=useState('');
  const [query,setQuery]=useState('');
  const [selected,setSelected]=useState([]);
  const [results,setResults]=useState(null);
  const t=plan.tables.find(row=>row.id===tableId)||plan.tables[0];
  const byChair=new Map(plan.guests.map(g=>[plan.assignments[g.id],g]));
  const chair=t.chairs.find(c=>c.id===chairId)||t.chairs.find(c=>!byChair.has(c.id))||t.chairs[0];
  const occupant=byChair.get(chair.id);
  const choices=confirmed(plan).filter(g=>!g.pin && g!==occupant &&
    (!g.warmRequired || chair.warm) && (!g.wheelchair || chair.wheelchair));
  function reset(){
    setResults(null);
    setSelected([]);
  }
  async function evaluate(){
    try {
      setResults(await request('replacements',{plan:solverInput(plan),chairId:chair.id,candidateIds:selected}));
    } catch(err){notify(err.message);}
  }
  return <section>
    <h2>Find a replacement</h2>
    <p>Choose a vacant chair or replace its occupant. The solver will find another seat for each displaced guest. An ordinary vacancy can stay open.</p>
    <div className="fit-desk-fields">
      <label>Target table<select value={t.id} onChange={e=>{setTable(e.target.value); setChair('');reset();}}>
        {plan.tables.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}
      </select></label>
      <label>Chair<select value={chair.id} onChange={e=>{setChair(e.target.value);reset();}}>
        {t.chairs.map((c,i)=><option key={c.id} value={c.id}>{c.label || i+1} · {byChair.get(c.id)?.name || 'Vacant'}</option>)}
      </select></label>
    </div>
    {occupant?.pin ? <p className="fit-desk-note">{occupant.name} is pinned here. Release their pin before proposing a replacement.</p> : <>
      <p>{chair.warm?'Warm':'Warmth unconfirmed'} · {chair.wheelchair?'Wheelchair space':'Standard chair'} · {choices.length} suitable unpinned guests before checking table rules.</p>
      <label>Find candidates by name, role or family<input type="search" value={query} onChange={e=>setQuery(e.target.value)}/></label>
      {(()=>{const shown=choices.filter(g=>selected.includes(g.id) || [g.name,g.role,g.family].join(' ').toLowerCase().includes(query.toLowerCase()));
        return <div className="live-candidates-head"><strong>{shown.length} {shown.length===1?'candidate':'candidates'}</strong>
          <span>{selected.length} of 12 selected · scroll the list to see more</span></div>;})()}
      <div className="fit-desk-scroll live-candidates">
        {choices.filter(g=>selected.includes(g.id) || [g.name,g.role,g.family].join(' ').toLowerCase().includes(query.toLowerCase())).map(g=>{
          const checked=selected.includes(g.id);
          const rules=plan.rules.filter(r=>r.guests?.includes(g.id)||r.type==='role'&&r.role===g.role);
          return <label className="fit-desk-choice" key={g.id}>
            <input type="checkbox" checked={checked} disabled={busy || !checked && selected.length>=12}
              onChange={()=>{setResults(null);setSelected(checked?selected.filter(id=>id!==g.id):[...selected,g.id]);}}/>
            <span>{[g.name,g.role,g.family,guestTag(plan.guests,g)].filter(Boolean).join(' · ')}
              <small>{rules.map(r=>(r.mandatory===false?'Preference · ':'Required · ')+(r.text||r.type)).join(' / ')||'No individual table rules'}</small>
            </span>
          </label>;
        })}
      </div>
      <div className="fit-desk-actions">
        <button className="fit-desk-primary" disabled={busy || !selected.length} onClick={evaluate}>Compare candidates · {selected.length} of 12</button>
        {selected.length>0&&<button onClick={reset} disabled={busy}>Clear choices</button>}
      </div>
      <Options {...{results,plan,propose,busy}}/>
    </>}
  </section>;
}

function Winter({plan,request,notify,propose,busy}) {
  const [selected,setSelected]=useState('');
  const [spare,setSpare]=useState(false);
  const [indoor,setIndoor]=useState(false);
  const [size,setSize]=useState(8);
  const [spaces,setSpaces]=useState(0);
  const [results,setResults]=useState(null);
  const affected=plan.tables.find(t=>t.id===selected) || (plan.practice && plan.tables[1]) ||
    plan.tables.find(t=>t.chairs.some(c=>c.warm)) || plan.tables[0];
  const affectedSeats=new Set(affected.chairs.map(c=>c.id));
  const atRisk=confirmed(plan).filter(g=>g.warmRequired&&affectedSeats.has(plan.assignments[g.id]));
  async function evaluate(event){
    event.preventDefault();
    const override=warm=>affected.chairs.map(c=>({chairId:c.id,warm}));
    const options=[{label:'Repair without a heater',chairOverrides:override(false),resources:'No extra equipment'}];
    if(spare) options.push({label:'Use a spare heater',chairOverrides:override(true),resources:'One confirmed heater at '+affected.name});
    if(indoor){
      const extra=table(plan,Number(size));
      extra.name='Indoor table '+(plan.tables.length+1);
      extra.chairs.forEach((c,i)=>{c.warm=true;c.wheelchair=i<Number(spaces);});
      options.push({label:'Open an indoor table',chairOverrides:override(false),addTables:[extra],
        resources:size+' confirmed warm chairs including '+spaces+' wheelchair spaces'});
    }
    try {setResults(await request('venue-options',{plan:solverInput(plan),options}));}
    catch(err){notify(err.message);}
  }
  return <section>
    <h2>When a heater fails</h2>
    <p>Test the loss of warmth at one table. Only compare alternatives the venue has confirmed.</p>
    <form onSubmit={evaluate} onChange={()=>setResults(null)}>
      <label>Affected table<select value={affected.id} onChange={e=>{setSelected(e.target.value);setSpare(false);}}>
        {plan.tables.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}
      </select></label>
      <p>{atRisk.length} seated guests require warmth here{atRisk.length?' · '+atRisk.map(g=>g.name).join(', '):'.'}</p>
      <label className="fit-desk-choice"><input type="checkbox" checked={spare} onChange={e=>setSpare(e.target.checked)}/>
        A spare heater can keep every chair here warm.</label>
      <label className="fit-desk-choice"><input type="checkbox" checked={indoor} onChange={e=>setIndoor(e.target.checked)}/>
        The venue has confirmed an extra warm indoor table.</label>
      {indoor && <div className="fit-desk-fields">
        <label>Indoor chairs<input type="number" required min="1" max="30" value={size} onChange={e=>setSize(e.target.value)}/></label>
        <label>Wheelchair spaces included<input type="number" required min="0" max={size} value={spaces} onChange={e=>setSpaces(e.target.value)}/></label>
        <p>Inspect the new table’s layout before approval.</p>
      </div>}
      <button className="fit-desk-primary" disabled={busy}>Compare heater options</button>
    </form>
    <Options {...{results,plan,propose,busy}}/>
  </section>;
}

export default function LiveDesk(props) {
  const {plan,navigate}=props;
  const key=plan.id+'-'+plan.revision;
  const blocked=plan.pendingQuestion || plan.requirementsResolved===false || plan.importIssues?.length;
  const checkIn=id=>props.command('update_guest',{guestId:id,changes:{attendance:'present'}});
  return <div className="fit-desk ft">
    <div className="ft-wide"><HallLauncher plan={plan} mode="arrival" checkIn={checkIn} live heading="Event day in 3D"
      text="Green guests have arrived. See which tables are eating now, which are still empty, and guide a late guest to their chair."/></div>
    <CheckIn {...props}/>
    <WalkIns {...props}/>
    <HelpList {...props}/>
    <OfflineCopy {...props}/>
    <section className="ft-wide">
      <h2>Venue changes</h2>
      <p>Draft {plan.revision} · {confirmed(plan).length} confirmed · {confirmed(plan).filter(g=>g.present).length} present</p>
      <button onClick={()=>navigate('Guests')}>Update attendance</button>
    </section>
    {blocked ? <p className="fit-desk-note">Resolve pending instructions and import issues before comparing alternatives.</p> :
      !plan.tables.length || !confirmed(plan).length ? <p className="fit-desk-note">Add tables and confirm guests first.</p> :
      !Object.keys(plan.approved).length ? <p className="fit-desk-note">Approve seating first so you can compare each option with a working plan.</p> : <>
        <div className="ft-wide"><Winter key={'winter'+key} {...props}/></div>
        <div className="ft-wide"><Replacements key={'replacement'+key} {...props}/></div>
      </>}
  </div>;
}
