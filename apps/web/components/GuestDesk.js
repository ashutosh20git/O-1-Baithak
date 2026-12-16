'use client';

import { useMemo, useState } from 'react';
import { seats, explain } from './operations.mjs';
import { attendanceOf, reviewPaste, statistics } from './guest-tools.mjs';
import { venueModel } from './venue-model.mjs';
import './desks.css';
import {guestTag,count} from './text.mjs';
import {relations,readBook,writeBook,addToBook,fromBook,insights,needs} from './extras.mjs';

const replies=['pending','confirmed','declined'];
const arrival=['expected','present','absent','cancelled'];
const options=values=>values.map(v=><option key={v} value={v}>{v}</option>);
const labels={name:'Guest name',nameLocal:'Name in Hindi or Gujarati script',title:'Title on place card (e.g. Masi ji)',family:'Family or party',
  relation:'Relation to the couple',phone:'WhatsApp number',city:'City',role:'Wedding role',gender:'Gender marker (optional)',
  meal:'Meal',dietary:'Dietary instructions',needs:'Other needs',notes:'Planner notes',interests:'Interest tags, comma separated'};
const lists={family:'guest-families',relation:'guest-relations',meal:'guest-meals'};
const travel={from:'Arriving at (station or airport)',travelRef:'Train or flight number',hotel:'Hotel',room:'Room'};
const flags={...needs,warmRequired:'Warmth required',warmPreferred:'Warmth preferred'};
const words=s=>s.split(',').map(x=>x.trim()).filter(Boolean);

function Profile({guest={},submit,cancel,restricted}) {
  return <form className="desk-profile" onSubmit={e=>{
    e.preventDefault();
    const data=Object.fromEntries(new FormData(e.target));
    for(const k of Object.keys(data))data[k]=data[k].trim();
    for(const k of [...Object.keys(flags),'outstation'])data[k]=!!data[k];
    data.interests=words(data.interests);
    data.priority=Number(data.priority);
    data.favorites=data.favorites.split('\n').map(x=>x.trim()).filter(Boolean);
    submit(data);
  }}>
    {Object.entries(labels).filter(([k])=>!restricted||k!=='notes').map(([k,label])=><label key={k}>{label}
      <input name={k} maxLength={k==='name'?200:2000} required={k==='name'} list={lists[k]} type={k==='phone'?'tel':undefined}
        lang={k==='nameLocal'?'hi':undefined} defaultValue={Array.isArray(guest[k])?guest[k].join(', '):guest[k]||''}/></label>)}
    <label>Side<select name="side" defaultValue={guest.side||''}><option value="">Not set</option><option value="bride">Bride’s side</option>
      <option value="groom">Groom’s side</option><option value="both">Both sides</option></select></label>
    <label>Guest type<select name="type" defaultValue={guest.type||'adult'}>{options([...new Set(['adult','child','infant','VIP',guest.type].filter(Boolean))])}</select></label>
    <label>Seating priority (higher first)<input name="priority" type="number" min="0" max="100" defaultValue={guest.priority??0}/></label>
    <label>RSVP<select name="rsvp" defaultValue={guest.rsvp||'pending'}>{options(replies)}</select></label>
    {!restricted&&<label>Attendance<select name="attendance" defaultValue={attendanceOf(guest)}>{options(arrival)}</select></label>}
    <label>2–4 favourites, one per line<textarea rows={3} name="favorites" defaultValue={guest.favorites?.join('\n')||''} placeholder="Film or artist name"/></label>
    <div className="desk-flags"><b>Care and access</b>{Object.entries(flags).map(([k,label])=>
      <label key={k}><input type="checkbox" name={k} defaultChecked={!!guest[k]}/>{label}</label>)}</div>
    <details className="desk-travel" open={!!guest.outstation}><summary>Travel and stay</summary>
      <label className="desk-inline"><input type="checkbox" name="outstation" defaultChecked={!!guest.outstation}/>Coming from out of town</label>
      <label>Arrival<input type="datetime-local" name="arrival" defaultValue={guest.arrival||''}/></label>
      <label>Travelling by<select name="travelMode" defaultValue={guest.travelMode||''}>{options(['','Train','Flight','Car','Bus'])}</select></label>
      {Object.entries(travel).map(([k,label])=><label key={k}>{label}<input name={k} maxLength={200} defaultValue={guest[k]||''}/></label>)}
    </details>
    <div className="desk-row"><button className="desk-primary">{guest.id?'Save guest':'Add guest'}</button>
      <button type="button" onClick={cancel}>Cancel</button></div>
  </form>;
}

function Paste({plan,command,navigate,restricted}) {
  const [input,setInput]=useState('');
  const [family,setFamily]=useState('');
  const [reply,setReply]=useState('pending');
  const {guests,issues,unknown,header}=useMemo(()=>reviewPaste(input,family,reply),[input,family,reply]);
  return <details>
    <summary>{restricted?'Paste guests':'Paste a list or import a file'}</summary>
    <p>Paste one name per line or copy spreadsheet columns with headings including Name. {restricted?'Leave out attendance and planner notes.':'Upload PDF, Word, Excel, CSV, TSV, JSON or text through the assistant.'}</p>
    <div className="desk-row">
      {!restricted&&<button onClick={()=>navigate('Assistant')}>Upload in assistant</button>}
      <label>Default family<select value={family} onChange={e=>setFamily(e.target.value)}><option value="">None</option>{options(plan.groups)}</select></label>
      <label>Default RSVP<select value={reply} onChange={e=>setReply(e.target.value)}>{options(replies)}</select></label>
    </div>
    <textarea rows={5} aria-label="Paste names" value={input} onChange={e=>setInput(e.target.value)}/>
    <p>{guests.length} ready · {issues.length} to fix</p>
    {unknown.length>0&&<p>Ignored columns · {unknown.join(', ')}</p>}
    <div className="desk-list">
      {issues.map(issue=><p className="desk-error" key={issue.row}>Row {issue.row} · {issue.reason} {issue.source}</p>)}
      {guests.map((g,i)=><div key={i}>{g.name} · {g.rsvp} · {g.family} {g.meal}</div>)}
    </div>
    <button disabled={!guests.length} onClick={async()=>{
      if(await command('import_guests',{guests})!==false)setInput(issues.length?[...(header?[input.split('\n')[0]]:[]),...issues.map(i=>i.source)].join('\n'):'');
    }}>Import {guests.length} valid rows</button>
  </details>;
}

function Book({plan,command,notify}) {
  const [book,setBook]=useState(()=>{try{return readBook();}catch{return {families:{}};}});
  const save=next=>{writeBook(next);setBook(next);};
  const families=Object.entries(book.families).sort(([a],[b])=>a.localeCompare(b));
  const past=plan.date&&new Date(plan.date)<new Date();
  return <details><summary>Family address book · {families.length} saved on this device</summary>
    <p>Save families once and reuse them for the next wedding in the family. After the event, saving also remembers who came, which improves the turnout forecast.</p>
    <div className="desk-row">
      <button disabled={!plan.guests.some(g=>g.family)} onClick={()=>{save(addToBook(book,plan,past?insights(plan).families:[]));notify('Saved this guest list’s families to the address book.');}}>Save families from this event</button>
      <button disabled={!families.length} onClick={()=>{
        const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(book,null,1)],{type:'application/json'}));
        a.download='baithak-address-book.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);}}>Export</button>
      <label className="desk-file">Import<input type="file" accept="application/json,.json" onChange={async e=>{
        try{const data=JSON.parse(await e.target.files[0].text());if(!data?.families||typeof data.families!=='object')throw new Error();
          const merged={families:{...book.families}};
          for(const [k,f] of Object.entries(data.families))if(Array.isArray(f?.members))merged.families[k]={members:f.members.slice(0,200).filter(m=>typeof m?.name==='string'),events:f.events||[],noShowRate:f.noShowRate};
          save(merged);notify('Imported '+count(Object.keys(data.families).length,'family','families')+'.');}
        catch{notify('That file is not a Baithak address book.');}e.target.value='';}}/></label>
    </div>
    {families.length>0&&<ul className="ft-list">{families.map(([name,f])=>{
      const rows=fromBook(book,name,plan);
      return <li key={name}><span><b>{name}</b><small>{count(f.members.length,'person','people')}{f.events?.length?' · '+f.events.slice(-2).join(', '):''}{Number.isFinite(f.noShowRate)?' · '+Math.round(f.noShowRate*100)+'% no-show before':''}</small></span>
        <div className="ft-actions"><button disabled={!rows.length} onClick={()=>command('import_guests',{guests:rows.map(({family,...r})=>({...r,family}))})}>{rows.length?'Add '+rows.length+' to guests':'All added'}</button>
          <button aria-label={'Forget '+name} onClick={()=>{const next=structuredClone(book);delete next.families[name];save(next);}}>Forget</button></div></li>;})}</ul>}
  </details>;
}

export default function GuestDesk({plan,command,navigate,notify,restricted=false}) {
  const [active,open]=useState('');
  const [side,pickSide]=useState('');
  const [query,search]=useState('');
  const [family,group]=useState('');
  const [status,filter]=useState('');
  const [attendance,show]=useState('');
  const [unseated,toggle]=useState(false);
  const [page,turn]=useState(0);
  const totals=useMemo(()=>statistics(plan),[plan]);
  const lookup=useMemo(()=>seats(plan),[plan]);
  const colours=useMemo(()=>venueModel(plan).groups,[plan]);
  const q=query.trim().toLowerCase();
  const rows=plan.guests.filter(g=>[g.name,g.relation,g.title,g.nameLocal,g.city].some(v=>v&&v.toLowerCase().includes(q)) &&(!side||g.side===side||g.side==='both')&&
    (!family||g.family===family)&&(!status||g.rsvp===status)&&(!attendance||attendance===attendanceOf(g))&&
    (!unseated||g.rsvp==='confirmed'&&!lookup.has(plan.assignments[g.id])));
  const current=Math.max(0,Math.min(page,Math.ceil(rows.length/40)-1));
  const person=plan.guests.find(g=>g.id===active);
  async function save(g,changes) {
    if(changes.favorites?.length && ![2,3,4].includes(changes.favorites.length))return notify('Enter two to four favourites or leave them blank.');
    if(changes.attendance==='cancelled')changes.rsvp='declined';
    if(changes.rsvp && changes.rsvp!=='confirmed' && changes.attendance==='present')
      return notify('Change attendance before withdrawing a checked-in guest.');
    const ok=g ? await command('update_guest',{guestId:g.id,changes}) :
      await command('add_guest',{name:changes.name,changes});
    if(ok!==false)open('');
  }
  const pages=Math.max(1,Math.ceil(rows.length/40));
  const pager=place=><div className={'desk-row desk-pager '+place}>
    <strong>{rows.length===1?'1 match':rows.length+' matches'}</strong>
    <span className="desk-pages">
      <button disabled={!current} onClick={()=>{turn(current-1);if(place==='bottom')window.scrollTo({top:0});}}>Previous</button>
      <span>Page {current+1} of {pages}</span>
      <button disabled={(current+1)*40>=rows.length} onClick={()=>{turn(current+1);if(place==='bottom')window.scrollTo({top:0});}}>Next</button>
    </span>
  </div>;
  return <section className="planner-panel guest-desk">
    <div className="desk-row">
      <button className="desk-primary" onClick={()=>open('new')}>+ Add guest</button>
      <button onClick={()=>navigate('Live')}>Day-of seating</button>
      <strong>{totals.confirmed} confirmed · {totals.present} arrived · {totals.seated} seated · {totals.waiting} waiting</strong>
    </div>
    <details><summary>{totals.pending} awaiting reply · {totals.declined} declined · Meals and open seats</summary>
      <p>Confirmed meals · {[...totals.meals].map(([m,n])=>m+' × '+n).join(', ')}</p>
      <div className="desk-list">{plan.tables.map(t=><span key={t.id}>{t.name} · {totals.byTable.get(t.id)} free &nbsp; </span>)}</div>
    </details>
    <datalist id="guest-families">{options(plan.groups)}</datalist>
    <datalist id="guest-relations">{relations.map(r=><option key={r} value={r}/>)}</datalist>
    <datalist id="guest-meals">{['Veg','Jain','Swaminarayan','Non-veg','Vegan'].map(r=><option key={r} value={r}/>)}</datalist>
    <details><summary>Families and parties · {plan.groups.length}</summary>
      <form className="desk-row" onSubmit={async e=>{
        e.preventDefault();const form=e.target;
        if(await command('add_group',{name:form.elements.namedItem('family').value.trim()})!==false)form.reset();
      }}><input aria-label="Family name" name="family" placeholder="Family name" required/><button>Add group</button></form>
      <p>Set the family on each guest’s profile. A together rule makes shared seating mandatory.</p>
      <div className="desk-list">{plan.groups.map(name=>{
        const n=plan.guests.filter(g=>g.family===name).length;
        return <span key={name}><button onClick={()=>{group(name);turn(0);}}><i style={{background:colours.get(name)}}/>{name} · {n}</button>
          {!n&&<button aria-label={'Remove '+name} onClick={()=>command('remove_group',{name})}>×</button>}</span>;
      })}</div>
    </details>
    <Paste {...{plan,command,navigate,restricted}}/>
    {!restricted&&<Book {...{plan,command,notify}}/>}
    {(active==='new'||person)&&<div className="desk-open">
      <h3>{person?.name||'New guest'}</h3>
      {person&&<p>{explain(plan,person.id)}</p>}
      <Profile key={active+plan.revision} guest={person} restricted={restricted} submit={changes=>save(person,changes)} cancel={()=>open('')}/>
      {person&&<div className="desk-row">
        <button disabled={!person.favorites?.length} onClick={()=>command('build_taste_profiles',{guestId:person.id})}>Look up saved favourites</button>
        <button onClick={()=>command('point_at',{id:person.id})}>Find in room</button>
        {person.pin&&<button onClick={()=>command('unpin_guest',{guestId:person.id})}>Release pin</button>}
        <button onClick={()=>command('remove_guest',{guestId:person.id})}>Delete guest</button>
      </div>}
    </div>}
    <div className="desk-row" onChangeCapture={()=>turn(0)}>
      <label>Search<input type="search" placeholder="Name, relation (Masi) or city" value={query} onChange={e=>search(e.target.value)}/></label>
      <label>Side<select value={side} onChange={e=>pickSide(e.target.value)}><option value="">Both sides</option><option value="bride">Bride’s side</option><option value="groom">Groom’s side</option></select></label>
      <label>Group<select value={family} onChange={e=>group(e.target.value)}><option value="">All groups</option>{options(plan.groups)}</select></label>
      <label>RSVP<select value={status} onChange={e=>filter(e.target.value)}><option value="">All replies</option>{options(replies)}</select></label>
      <label>Attendance<select value={attendance} onChange={e=>show(e.target.value)}><option value="">All</option>{options(arrival)}</select></label>
      <label><input type="checkbox" checked={unseated} onChange={e=>toggle(e.target.checked)}/> Unseated</label>
    </div>
    {pager('top')}
    <div className="desk-person desk-head" aria-hidden="true"><span>Guest</span><span>RSVP</span><span>Arrival</span><span>Seat</span></div>
    {rows.slice(current*40,current*40+40).map(g=>{
      const seat=lookup.get(plan.assignments[g.id]);
      return <div key={g.id} className="desk-person">
        <button onClick={e=>{open(g.id);e.target.closest('.guest-desk').scrollIntoView({block:'start'});}}>
          <i style={{background:colours.get(g.family)}}/>{g.name}{g.pin?' ⚑':''}
          <small>{[g.title||g.relation,g.family,g.side&&g.side!=='both'&&(g.side==='bride'?'Bride’s side':'Groom’s side'),g.type!=='adult'&&g.type,guestTag(plan.guests,g),
            ...Object.keys(needs).filter(k=>g[k]&&k!=='earlyDinner').map(k=>needs[k]),g.outstation&&'Outstation'].filter(Boolean).join(' · ')}</small>
        </button>
        <select aria-label={'RSVP for '+g.name} value={g.rsvp} onChange={e=>save(g,{rsvp:e.target.value,attendance:'expected'})}>{options(replies)}</select>
        <select aria-label={'Arrival for '+g.name} disabled={restricted||g.rsvp!=='confirmed'} value={attendanceOf(g)}
          onChange={e=>save(g,{attendance:e.target.value})}>{options(arrival)}</select>
        <button onClick={()=>command('point_at',{id:g.id})} disabled={g.rsvp!=='confirmed'}>{seat?seat.t.name+' · '+seat.c.label:g.rsvp==='confirmed'?'Waiting':'No seat'}</button>
      </div>;
    })}
    {rows.length>40&&pager('bottom')}
  </section>;
}
