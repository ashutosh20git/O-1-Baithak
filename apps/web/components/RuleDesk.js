'use client';

import { useMemo, useState } from 'react';
import { mutate, checkRule } from './commands.mjs';
import { separateRule, accessRules, relationCommand, membersOf } from './extras.mjs';
import { count } from './text.mjs';
import { validate } from './operations.mjs';
import './desks.css';
import {guestTag} from './text.mjs';

const kinds={together:'Together',apart:'Apart',separate:'Keep groups apart',fixed_table:'Fixed table',head_table:'Head table',
  distribution:'Spread across tables',role:'Role restriction',precedence:'Precedence order',proximity:'Distance to venue object'};
const blank={type:'together',mandatory:true,guests:[],direction:'near'};
const option=t=><option key={t.id} value={t.id}>{t.name||t.type}</option>;

function detach(d,id){
  if (!d.rules.some(r=>r.id===id&&r.fromChat))return;
  if(d.chat?.facts)delete d.chat.facts.rules;
  for(const rule of d.rules)delete rule.fromChat;
}

export function details(r,names,tables,amenities) {
  const target=[r.tableId,...(r.tableIds||[])].filter(Boolean).map(id=>tables.get(id)||'Missing table');
  const a=amenities.find(v=>v.id===r.amenityId);
  const distance=r.type==='proximity'?[r.distanceMetres==null?(r.direction==='near'?'Nearest third to':'Farthest third from'):
    (r.direction==='near'?'Within ':'At least ')+r.distanceMetres+' m from',a?.name||a?.type||'missing object'].join(' '):'';
  const who=ids=>(ids||[]).map(id=>names.get(id)||'Missing guest').join(', ');
  if(r.type==='separate')return [r.private?'🔒 Private':'',kinds.separate,who(r.guests)+' ↔ '+who(r.others)].filter(Boolean).join(' · ');
  return [r.private?'🔒 Private':'',kinds[r.type]||r.type,r.role,who(r.guests),target.join(', '),distance].filter(Boolean).join(' · ');
}

const templates={stage:{types:['stage'],direction:'near',label:'Close to the stage or mandap'},band:{types:['band','dj'],direction:'far',label:'Away from the band and speakers'},
  washroom:{types:['restrooms'],direction:'near',label:'Close to the washrooms'},entrance:{types:['entrance'],direction:'near',label:'Close to the entrance'}};

// Quiet tools for family dynamics, care needs and relation-based instructions.
function Guards({plan,command,edit,notify,navigate}) {
  const [a,setA]=useState(''),[b,setB]=useState('');
  const [who,setWho]=useState(''),[where,setWhere]=useState('stage');
  const [text,setText]=useState('');
  const suggestions=useMemo(()=>accessRules(plan),[plan]);
  const privateCount=plan.rules.filter(r=>r.private).length;
  const families=plan.groups.filter(f=>plan.guests.some(g=>g.family===f));
  async function keepApart(e){
    e.preventDefault();
    try{const rule=separateRule(plan,a,b);if(await command('add_constraint',{rule})!==false){setA('');setB('');notify('Private rule added. It never appears on prints, guest pages or shared copies.');}}
    catch(err){notify(err.message);}
  }
  function place(e){
    e.preventDefault();
    const t=templates[where],amenity=plan.amenities.find(x=>t.types.includes(x.type));
    if(!amenity){notify('Add a '+t.types[0].replace('_',' ')+' to the room in Venue first.');return;}
    const ids=membersOf(plan,who);
    edit(d=>{for(const id of ids)if(d.guests.find(g=>g.id===id)?.rsvp!=='declined')
      mutate(d,'add_constraint',{rule:{type:'proximity',guests:[id],amenityId:amenity.id,direction:t.direction,mandatory:false,private:true,text:who+' · '+t.label}});},
      who+' · '+t.label);
  }
  function relation(e){
    e.preventDefault();
    const r=relationCommand(plan,text);
    if(!r){notify('Try something like “seat all the groom’s Masis together”.');return;}
    if(!r.rule){notify('Found '+count(r.guests.length,'guest')+' with relation '+r.relation+(r.side?' on the '+r.side+'’s side':'')+'. Set Relation and Side in Guests.');return;}
    command('add_constraint',{rule:r.rule}).then(ok=>ok!==false&&setText(''));
  }
  return <section className="planner-panel guest-desk desk-guards">
    <h2>Family harmony</h2>
    <p>Private rules for sensitive seating. They guide the arrangement but never show on prints, guest pages or shared copies.{privateCount?' '+count(privateCount,'private rule')+' active.':''}</p>
    <form className="ft-form" onSubmit={keepApart}>
      <label>Keep this family<select value={a} onChange={e=>setA(e.target.value)} required><option value="">Choose</option>{families.map(f=><option key={f}>{f}</option>)}</select></label>
      <label>away from<select value={b} onChange={e=>setB(e.target.value)} required><option value="">Choose</option>{families.filter(f=>f!==a).map(f=><option key={f}>{f}</option>)}</select></label>
      <button className="desk-primary">Keep apart</button>
    </form>
    <form className="ft-form" onSubmit={place}>
      <label>Seat family<select value={who} onChange={e=>setWho(e.target.value)} required><option value="">Choose</option>{families.map(f=><option key={f}>{f}</option>)}</select></label>
      <label>Where<select value={where} onChange={e=>setWhere(e.target.value)}>{Object.entries(templates).map(([k,t])=><option key={k} value={k}>{t.label}</option>)}</select></label>
      <button>Add preference</button>
    </form>
    <h3>By relation</h3>
    <form className="ft-form" onSubmit={relation}>
      <label>Instruction<input value={text} onChange={e=>setText(e.target.value)} placeholder="Seat all the groom’s Masis together" maxLength={200}/></label>
      <button>Add</button>
    </form>
    <h3>Care and access</h3>
    {suggestions.length?<><p>{count(suggestions.length,'guest')} with walkers, hearing or washroom needs could sit better:</p>
      <ul className="ft-list">{suggestions.slice(0,30).map(s=><li key={s.guestId+s.rule.amenityId}><span>{s.rule.text}</span></li>)}</ul>
      <button className="desk-primary" onClick={()=>edit(d=>{for(const s of suggestions)mutate(d,'add_constraint',{rule:s.rule});},'Added care and access preferences')}>Add {count(suggestions.length,'preference')}</button></>
      :<p className="muted">No suggestions. Mark walkers, hearing and washroom needs on guest profiles, and add the entrance, band and restrooms in Venue. <button onClick={()=>navigate('Guests')}>Open Guests</button></p>}
  </section>;
}

export default function RuleDesk({plan,command,edit,navigate,notify}) {
  const [form,set]=useState(blank);
  const [filter,choose]=useState('');
  const [query,search]=useState('');
  const [error,reject]=useState('');
  const names=new Map(plan.guests.map(g=>[g.id,g.name]));
  const tables=new Map(plan.tables.map(t=>[t.id,t.name]));
  const describe=r=>details(r,names,tables,plan.amenities);
  const issues=useMemo(()=>validate(plan,plan.assignments,false),[plan]);
  const candidates=plan.guests.filter(g=>!form.guests.includes(g.id)&&
    [g.name,g.family,g.id].some(s=>s?.toLowerCase().includes(query.toLowerCase())));
  const multi=['role','distribution'].includes(form.type);
  function change(patch){set({...form,...patch});reject('');}
  function reset(){set(blank);reject('');search('');}
  function add(ids){change({guests:[...new Set([...form.guests,...ids])]});search('');}
  async function save(e) {
    e.preventDefault();
    const {id,type,guests,tableId,tableIds,role,amenityId,direction,distanceMetres,text}=form;
    const rule={type,guests,mandatory:form.mandatory!==false,text:text?.trim()||describe(form)};
    if(['fixed_table','head_table'].includes(type)&&tableId)rule.tableId=tableId;
    if(multi)rule.tableIds=tableIds||[];
    if(type==='role')rule.role=role?.trim()||'';
    if(type==='proximity')Object.assign(rule,{amenityId,direction,distanceMetres:distanceMetres==null||distanceMetres===''?undefined:Number(distanceMetres)});
    try {
      checkRule(plan,rule,id);
      if(id)edit(d=>{
        detach(d,id);
        mutate(d,'remove_constraint',{ruleId:id});
        mutate(d,'add_constraint',{rule});
        d.rules.at(-1).id=id;
      },'Updated '+kinds[type]);
      else if(await command('add_constraint',{rule})===false)return;
      reset();
    } catch(err) {
      reject(err.message);
      notify(err.message);
    }
  }
  const guestOptions=guests=>guests.map(g=><option key={g.id} value={g.id}>{[g.name,g.family,guestTag(plan.guests,g)].filter(Boolean).join(' · ')}</option>);
  return <><section className="planner-panel guest-desk">
    <div className="desk-row">
      <button onClick={()=>navigate('Assistant')}>Describe a seating request</button>
      <button onClick={()=>navigate('Social')}>Neighbour preferences</button>
    </div>
    <h2>{form.id?'Edit rule':'New seating rule'}</h2>
    <form onSubmit={save}>
      <div className="desk-row">
        <label>Rule<select value={form.type} onChange={e=>set({...blank,id:form.id,type:e.target.value,guests:form.guests,mandatory:form.mandatory})}>
          {Object.entries(kinds).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        <label>Strength<select value={form.mandatory===false?'optional':'required'} onChange={e=>change({mandatory:e.target.value==='required'})}>
          <option value="required">Mandatory</option><option value="optional">Preference</option></select></label>
        <label>Original instruction<input placeholder="Optional wording" value={form.text||''} onChange={e=>change({text:e.target.value})}/></label>
      </div>
      <div className="desk-row">
        <label>Find guests<input type="search" value={query} onChange={e=>search(e.target.value)}/></label>
        <label>Add guest<select value="" onChange={e=>{if(e.target.value)add([e.target.value]);}}>
          <option value="">{candidates.length} candidates</option>{guestOptions(candidates)}</select></label>
        <label>Add family<select value="" onChange={e=>add(plan.guests.filter(g=>g.family===e.target.value).map(g=>g.id))}>
          <option value="">Select a family</option>{plan.groups.map(f=><option key={f}>{f}</option>)}</select></label>
      </div>
      {form.type==='precedence'&&<p>Add guests in order of precedence. Smaller table ranks take priority.</p>}
      <div className="desk-list">{form.guests.map((id,i)=>
        <button type="button" key={id} onClick={()=>change({guests:form.guests.filter(v=>v!==id)})}>
          {i+1}. {names.get(id)} ×</button>)}</div>
      <div className="desk-row">
        {['fixed_table','head_table'].includes(form.type)&&<label>Destination<select required={form.type==='fixed_table'} value={form.tableId||''} onChange={e=>change({tableId:e.target.value})}>
          <option value="">{form.type==='head_table'?'Any designated head table':'Select table'}</option>{plan.tables.map(option)}</select></label>}
        {form.type==='role'&&<label>Wedding role (leave guests empty to match all)<input required value={form.role||''} onChange={e=>change({role:e.target.value})}/></label>}
        {multi&&<label>Participating tables<select multiple required value={form.tableIds||[]} size={6}
          onChange={e=>change({tableIds:Array.from(e.target.selectedOptions,o=>o.value)})}>{plan.tables.map(option)}</select></label>}
        {form.type==='proximity'&&<>
          <label>Object<select required value={form.amenityId||''} onChange={e=>change({amenityId:e.target.value})}><option value="">Select object</option>{plan.amenities.map(option)}</select></label>
          <label>Distance<select value={form.direction} onChange={e=>change({direction:e.target.value})}><option value="near">Within</option><option value="far">At least</option></select></label>
          <label>Metres<input required={form.mandatory!==false} placeholder={form.mandatory===false?'Relative zone':''} type="number" min={0} step={.01} value={form.distanceMetres??''} onChange={e=>change({distanceMetres:e.target.value})}/></label>
        </>}
      </div>
      {form.guests.length>0&&<p className="desk-summary">Rule preview · {describe(form)}</p>}
      {error&&<p className="desk-error" role="alert">Rejected · {error}</p>}
      <div className="desk-row">
        <button className="desk-primary">{form.id?'Save changes':'Apply rule'}</button>
        <button type="button" onClick={reset}>Clear</button>
      </div>
    </form>
  </section>
  <section className="planner-panel guest-desk desk-ledger">
    <h2>Requirement ledger</h2>
    <label>Filter by guest<select value={filter} onChange={e=>choose(e.target.value)}><option value="">All guests</option>{guestOptions(plan.guests)}</select></label>
    {(plan.requirements||plan.pendingQuestion)&&<p>{plan.requirementsResolved&&!plan.pendingQuestion?'Reviewed':'Unresolved'} · {plan.requirements} {plan.pendingQuestion}</p>}
    {(plan.pendingQuestion||plan.requirementsResolved===false)&&<button onClick={()=>{
      if(window.confirm('Reject the outstanding instruction and keep the current draft?'))edit(d=>{
        d.rejectedInstructions=[...(d.rejectedInstructions||[]),[d.requirements,d.pendingQuestion].filter(Boolean).join(' · ')];
        d.requirements='';
        d.chat.facts=d.chat.acceptedFacts||{};
        d.chat.turns.push({role:'assistant',local:true,text:'Instruction rejected. Your draft is unchanged.'});
        d.pendingQuestion='';d.organizerQuestion=false;d.requirementsResolved=true;
      },'Rejected outstanding instruction');
    }}>Reject outstanding instruction</button>}
    {plan.rejectedInstructions?.map((text,i)=><p key={i}>Rejected · {text}</p>)}
    {plan.organizerDecisions?.map(({question,answer},i)=><p key={i}>{question} · {answer}</p>)}
    {plan.rules.filter(r=>!filter||r.guests?.includes(filter)||r.type==='role'&&!r.guests?.length&&plan.guests.some(g=>g.id===filter&&g.role===r.role)).map(r=>
      <div key={r.id} className="desk-open">
        <strong>{r.mandatory===false?'Preference':'Mandatory'} · {r.status||'Applied'}</strong>
        {r.text&&<p>{r.text}</p>}<p>{describe(r)}</p>
        <div className="desk-row">{r.type!=='separate'&&<button onClick={e=>{set({...blank,...r});reject('');e.target.closest('.guest-desk').scrollIntoView({block:'start'});}}>Edit</button>}
        <button onClick={()=>{
          if(!r.fromChat)command('remove_constraint',{ruleId:r.id});
          else edit(d=>{detach(d,r.id);mutate(d,'remove_constraint',{ruleId:r.id});},'Removed chat rule');
        }}>Remove</button></div>
      </div>)}
    {issues.filter(v=>!filter||v.guests.includes(filter)).map((v,i)=><p key={i} className="desk-error">{v.message}</p>)}
  </section>
  <Guards {...{plan,command,edit,notify,navigate}}/></>;
}
