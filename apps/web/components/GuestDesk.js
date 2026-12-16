'use client';

import { useMemo, useState } from 'react';
import { seats, explain } from './operations.mjs';
import { attendanceOf, reviewPaste, statistics } from './guest-tools.mjs';
import { venueModel } from './venue-model.mjs';
import './desks.css';
import {guestTag} from './text.mjs';

const replies=['pending','confirmed','declined'];
const arrival=['expected','present','absent','cancelled'];
const options=values=>values.map(v=><option key={v} value={v}>{v}</option>);
const labels={name:'Guest name',family:'Family or party',role:'Wedding role',gender:'Gender marker (optional)',
  meal:'Meal',dietary:'Dietary instructions',needs:'Other needs',notes:'Planner notes',interests:'Interest tags, comma separated'};
const words=s=>s.split(',').map(x=>x.trim()).filter(Boolean);

function Profile({guest={},submit,cancel,restricted}) {
  return <form className="desk-profile" onSubmit={e=>{
    e.preventDefault();
    const data=Object.fromEntries(new FormData(e.target));
    for(const k of Object.keys(data))data[k]=data[k].trim();
    for(const k of ['wheelchair','warmRequired','warmPreferred','highchair'])data[k]=!!data[k];
    data.interests=words(data.interests);
    data.priority=Number(data.priority);
    data.favorites=data.favorites.split('\n').map(x=>x.trim()).filter(Boolean);
    submit(data);
  }}>
    {Object.entries(labels).filter(([k])=>!restricted||k!=='notes').map(([k,label])=><label key={k}>{label}
      <input name={k} maxLength={k==='name'?200:2000} required={k==='name'} list={k==='family'?'guest-families':undefined}
        defaultValue={Array.isArray(guest[k])?guest[k].join(', '):guest[k]||''}/></label>)}
    <label>Guest type<select name="type" defaultValue={guest.type||'adult'}>{options([...new Set(['adult','child','infant','VIP',guest.type].filter(Boolean))])}</select></label>
    <label>Seating priority (higher first)<input name="priority" type="number" min="0" max="100" defaultValue={guest.priority??0}/></label>
    <label>RSVP<select name="rsvp" defaultValue={guest.rsvp||'pending'}>{options(replies)}</select></label>
    {!restricted&&<label>Attendance<select name="attendance" defaultValue={attendanceOf(guest)}>{options(arrival)}</select></label>}
    <label>2–4 favourites, one per line<textarea rows={3} name="favorites" defaultValue={guest.favorites?.join('\n')||''} placeholder="Film or artist name"/></label>
    <div>{Object.entries({wheelchair:'Wheelchair',highchair:'Highchair',warmRequired:'Warmth required',warmPreferred:'Warmth preferred'}).map(([k,label])=>
      <label key={k}><input type="checkbox" name={k} defaultChecked={!!guest[k]}/>{label}</label>)}</div>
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

export default function GuestDesk({plan,command,navigate,notify,restricted=false}) {
  const [active,open]=useState('');
  const [query,search]=useState('');
  const [family,group]=useState('');
  const [status,filter]=useState('');
  const [attendance,show]=useState('');
  const [unseated,toggle]=useState(false);
  const [page,turn]=useState(0);
  const totals=useMemo(()=>statistics(plan),[plan]);
  const lookup=useMemo(()=>seats(plan),[plan]);
  const colours=useMemo(()=>venueModel(plan).groups,[plan]);
  const rows=plan.guests.filter(g=>g.name.toLowerCase().includes(query.trim().toLowerCase()) &&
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
      <label>Search<input type="search" placeholder="Guest name" value={query} onChange={e=>search(e.target.value)}/></label>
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
          <small>{[g.family,g.type,guestTag(plan.guests,g),g.highchair&&'Highchair'].filter(Boolean).join(' · ')}</small>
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
