'use client';

import { useState } from 'react';
import { copyEvent, dinner, exercise, setupEvent, roomReport } from './event-tools.mjs';
import { statistics } from './guest-tools.mjs';
import { shapes, venueModel, warnings } from './venue-model.mjs';
import VenueMap from './VenueMap';
import { count } from './text.mjs';
import { WeddingFunctions, Countdown, AfterEvent } from './EventExtras';
import { HallLauncher } from './HallEntry';
import './events.css';

function countdown(date) {
  if(!date)return 'Date undecided';
  const today=new Date();
  const days=Math.round((Date.parse(date)-Date.UTC(today.getFullYear(),today.getMonth(),today.getDate()))/86400000);
  return date+' · '+(days<0?'Past event':days===0?'Today':days+' days to go');
}

function Details({plan}) {
  return <>
    <label>Event title<input required maxLength={120} name="name" defaultValue={plan?.name||''}/></label>
    <label>Date<input type="date" name="date" defaultValue={plan?.date||''}/></label>
    <label>Venue<input name="venue" defaultValue={plan?.venue?.name||''}/></label>
    <label>Description<textarea rows={2} name="description" defaultValue={plan?.description||''}/></label>
  </>;
}

function Setup({open,notify}) {
  const [priority,choose]=useState('family');
  const [error,warn]=useState('');
  return <form onSubmit={e=>{
    e.preventDefault();
    try {
      const p=setupEvent(Object.fromEntries(new FormData(e.target)));
      warn('');open(p);
    } catch(err) {warn(err.message);notify(err.message);}
  }}>
    <div className="event-fields">
      <Details/>
      <label>Room type<select name="type">
        <option value="ballroom">Ballroom</option><option value="tent">Outdoor tent</option>
        <option value="garden">Garden</option><option value="restaurant">Restaurant</option><option value="custom">Custom room</option>
      </select></label>
      <label>Width (m)<input type="number" required min={4} max={200} step={.1} name="width" defaultValue={30}/></label>
      <label>Length (m)<input type="number" required min={4} max={200} step={.1} name="height" defaultValue={20}/></label>
      <label>Tables<input type="number" required min={0} max={1000} name="count" defaultValue={12}/></label>
      <label>Seating shape<select name="shape">
        {Object.entries(shapes).map(([id,name])=><option value={id} key={id}>{name}</option>)}</select></label>
      <label>Places each<input type="number" required min={1} max={30} name="size" defaultValue={10}/></label>
      <label>What matters most?<select value={priority} name="priority" onChange={e=>choose(e.target.value)}>
        <option value="family">Family groups</option><option value="dancing">Dancing</option><option value="arrivals">Arrivals</option>
      </select></label>
    </div>
    <p>{priority==='family'?'Use matching family names as a preference. Add a together rule for guaranteed placement.':
      priority==='dancing'?'Leave four metres for the dance floor.':'Leave two metres for the entrance.'}</p>
    {error&&<p role="alert">{error}</p>}
    <button className="event-main">Create editable layout</button>
  </form>;
}

function Walkthrough({plan,edit,navigate,command,preview,busy,open}) {
  const {neha,confirmed,published,failed}=exercise(plan);
  const small=plan.practice==='dinner';
  const key='baithak-guide-'+plan.id;
  const [mode,setMode]=useState(()=>sessionStorage.getItem(key)||'active');
  function change(value){setMode(value);sessionStorage.setItem(key,value);}
  const paused=mode==='paused';
  if(mode==='hidden')return <button onClick={()=>change('active')}>Show practice guide</button>;
  return <section className="event-practice">
    <h2>{small?'Family dinner':'Winter wedding'} · Practice</h2>
    <p>Sample guests and interests · Scripted prompts · Live seating checks</p>
    <div className="event-actions">
      <button onClick={()=>change(paused?'active':'paused')}>{paused?'Resume':'Pause'}</button>
      <button onClick={()=>change('hidden')}>Skip guide</button>
      <button onClick={()=>small?open(dinner()):command('load_sample_wedding',{})}>Replay in a new event</button>
    </div>
    {!paused&&small&&<>
      <p>Try “Seat Raj at Table 2” in Assistant. Choose a family, then review the proposed move. In Social, audit the four chairs in the first row to see who would prefer a swap.</p>
      <button onClick={()=>navigate('Assistant')}>Ask about Raj</button>
      <button onClick={()=>navigate('Social')}>Check neighbours</button>
    </>}
    {!paused&&!small&&<>
      <ol>
        <li>Inspect the seven pinned seats at Table 8. Neha occupies the eighth chair. The only warm wheelchair place is here.</li>
        <li>{confirmed?'The Sharma family has confirmed.':'Confirm the Sharma family of three. They must sit together.'}</li>
        <li>{published?'The approved revision includes the family.':'Review a repair, reject it, then pin Neha and retry. Unpin her to make a place available again.'}</li>
        <li>{published?'Compare a heater failure with the venue’s alternatives.':'Approve the repair in Review. Check that Neha moved to Table 12.'}</li>
      </ol>
      <div className="event-actions">
        <button onClick={()=>command('point_at',{id:plan.neha})}>Find Neha</button>
        {!confirmed&&<button className="event-main" disabled={busy} onClick={()=>edit(d=>{
          d.guests.forEach(g=>{if(d.lateIds.includes(g.id))g.rsvp='confirmed';});
        },'Confirmed the Sharma family')}>Confirm three guests</button>}
        {confirmed&&!published&&neha&&<>
          <button disabled={busy} onClick={()=>command(neha.pin?'unpin_guest':'pin_guest',{guestId:neha.id})}>{neha.pin?'Unpin Neha':'Pin Neha'}</button>
          <button disabled={busy||!!preview} className="event-main" onClick={()=>command('auto_arrange',{})}>Find repair</button>
        </>}
        {preview&&<button onClick={()=>navigate('Review')}>Review proposed changes</button>}
        {published&&<>
          {!failed&&plan.tables[1]&&<button disabled={busy} onClick={()=>edit(d=>{
            d.tables[1].chairs.forEach(c=>{c.warm=false;});d.tables[1].heater=false;
          },'Simulated heater failure at Table 2')}>Simulate Table 2 heater failure</button>}
          <button className="event-main" onClick={()=>navigate('Live')}>Compare heater options</button>
          <button onClick={()=>navigate('Print')}>Verify kitchen totals</button>
        </>}
      </div>
    </>}
  </section>;
}

export default function EventDesk(props) {
  const {plan,events,open,remove,edit,command,navigate,issues=[],social,notify,audit,preview}=props;
  const [creating,show]=useState(false);
  const totals=statistics(plan);
  const capacity=plan.tables.reduce((n,t)=>n+t.chairs.length,0);
  const model=venueModel(plan);
  const roomIssues=warnings(model);
  const alerts=[...issues,...roomIssues];
  const {warmth,access,movement}=roomReport(plan,model);
  const score=n=>Number.isFinite(n)?n.toFixed(2):'Unknown';
  return <div className="event-desk">
    <section>
      <div className="event-actions">
        <h2>Your events</h2>
        <button className="event-main" onClick={()=>show(!creating)}>{creating?'Cancel setup':'+ New event'}</button>
        <button onClick={()=>command('load_sample_wedding',{})}>Practice wedding</button>
        <button onClick={()=>open(dinner())}>Practice dinner</button>
      </div>
      {creating&&<Setup open={p=>{open(p);show(false);}} notify={notify}/>}
      <div className="event-list">
        {events.map(p=><article key={p.id} aria-current={plan.id===p.id}>
          <button onClick={()=>open(p)} disabled={plan.id===p.id}>
            <strong>{p.name}</strong><small>{[p.venue?.name,countdown(p.date)].filter(Boolean).join(' · ')}</small>
            <small>{count(p.guests.length,'invitation')} · {count(p.tables.length,'table')} · Revision {p.revision}</small>
          </button>
          <button className="event-delete" aria-label={'Delete '+p.name} title={'Delete '+p.name} onClick={()=>remove(p.id)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg></button>
        </article>)}
      </div>
    </section>
    {plan.practice&&<Walkthrough key={plan.id} {...props}/>}
    <section>
      <h2>{plan.name}</h2>
      <p>{plan.venue.name} · {countdown(plan.date)}</p>
      <p>{plan.description}</p>
      <div className="event-actions">
        <button onClick={()=>open(copyEvent(plan))}>Duplicate event</button>
        <button onClick={()=>open(copyEvent(plan,true))}>Copy room without guests</button>
        <button onClick={()=>navigate('History')}>Save or restore a version</button>
        <button onClick={()=>navigate('Sharing')}>Sharing</button>
      </div>
      <details key={plan.id+'-'+plan.revision}><summary>Edit event details</summary>
        <form onSubmit={e=>{
          e.preventDefault();
          const values=Object.fromEntries(new FormData(e.target));
          if(!values.name.trim())return notify('Give your event a title.');
          edit(d=>{d.name=values.name.trim();d.date=values.date;d.description=values.description;d.venue.name=values.venue;},'Changed event details');
        }}><div className="event-fields"><Details plan={plan}/></div><button>Save details</button></form>
      </details>
    </section>
    {Object.values(plan.assignments||{}).some(Boolean)&&<HallLauncher plan={plan} checkpoints={props.checkpoints}/>}
    <WeddingFunctions {...props}/>
    <div className="event-pair"><Countdown {...props}/><AfterEvent {...props}/></div>
    <div className="event-stats">{[['Total guests',plan.guests.length],['Expected',totals.confirmed],['Present',totals.present],['Pending',totals.pending],
      ['Waiting for seats',totals.waiting],['Available chairs',capacity-totals.seated],['Warnings',alerts.length]].map(([label,value])=>
        <button key={label} onClick={()=>navigate(['Warnings','Available chairs'].includes(label)?'Venue':'Guests')}>
          {label}<strong>{value}</strong></button>)}</div>
    <div className="event-pair">
      <section>
        <h2>Guest list</h2>
        <p>{totals.seated} of {totals.confirmed} confirmed guests have seats.</p>
        <progress value={totals.seated} max={Math.max(totals.confirmed,1)}/>
        <div className="event-actions"><button onClick={()=>navigate('Assistant')}>Upload a list</button>
          <button onClick={()=>navigate('Guests')}>Manage guests</button></div>
        <ul>{plan.guests.slice(0,6).map(g=><li key={g.id}>{g.name} · {g.rsvp}</li>)}</ul>
        <p>Confirmed meals · {[...totals.meals].map(([name,n])=>name+' × '+n).join(' · ')||'None yet'}</p>
        <button onClick={()=>navigate('Social')}>{social?'Interest coverage · '+Math.round(social.profileCoverage*100)+'%':'Check social fit'}</button>
      </section>
      <section>
        <h2>{plan.tables.length} tables · {capacity} places</h2>
        {plan.tables.length>0&&<VenueMap model={model} issues={alerts}/>}
        <div className="event-actions"><button onClick={()=>navigate('Venue')}>Edit room</button>
          <button onClick={()=>navigate('Rules')}>Seating rules</button>
          <button onClick={()=>navigate('Review')}>Review</button></div>
      </section>
    </div>
    <div className="event-pair">
      <section>
        <h2>Seating needs</h2>
        {[['Warmth',warmth],['Wheelchair spaces',access]].map(([name,need])=><p key={name}>
          <strong>{name}</strong> · {need.met} of {need.required} requirements met
          <br/>{need.open} free of {need.capacity} suitable chairs
        </p>)}
        <button onClick={()=>navigate('Venue')}>Check suitable chairs</button>
        <h3>Movement since approval</h3>
        {movement?<p>Current draft · {count(movement.tables,'table change')} · {count(movement.chairs,'chair change')}</p>:
          <p>Approve a first layout to compare future moves.</p>}
        {preview?.result?.chairMoves!=null&&<button onClick={()=>navigate('Review')}>
          Proposed · {count(preview.result.tableMoves,'table change')} · {count(preview.result.chairMoves,'chair change')}
        </button>}
      </section>
      <section>
        <h2>Connections</h2>
        <p>Lowest fit · {score(social?.lowestFit)}<br/>
          Isolated guests · {social?.isolatedGuestIds?.length??'Unknown'}<br/>
          Social score · {score(social?.socialScore)}</p>
        <p title="How close people who should be kept apart are sitting, from 0 (calm) to 100 (side by side).">
          Drama meter · {social?.drama?.status==='complete'?social.drama.score+' ('+social.drama.level+')':'No apart rules yet'}<br/>
          Satisfaction · {social?.satisfaction?.status==='complete'?social.satisfaction.score+'% for '+social.satisfaction.withEvidence+' guests with wishes':'No guest wishes yet'}<br/>
          Accessibility · {social?.accessibility?.status==='complete'?Math.round(social.accessibility.fulfilment*100)+'% of chair needs met':'No chair needs recorded'}</p>
        {audit?.status==='complete'?<p>{audit.legalPairsChecked} legal exchanges checked<br/>
          {audit.mutualCount} mutual gains · {audit.oneSidedCount} one-sided gains</p>:
          <p>{audit?.message||'Chair exchanges have yet to be checked for this draft.'}</p>}
        <button onClick={()=>navigate('Social')}>Inspect fit and neighbours</button>
      </section>
    </div>
    <section className="event-alerts">
      <h2>Room conflicts · {alerts.length}</h2>
      <p className="event-chips"><span data-level={issues.length?'bad':'ok'}>{count(issues.length,'seating issue')}</span>
        <span data-level={roomIssues.length?'warn':'ok'}>{count(roomIssues.length,'layout warning')}</span></p>
      <p>Red lines join guests in conflict. Red outlines flag affected tables and objects.</p>
      <div className="event-warning-list">
        {alerts.map((v,i)=>{
          const id=v.guests?.[0]||v.tableId;
          return <button key={i} onClick={()=>id?command('point_at',{id}):navigate('Rules')}>{v.message} ↗</button>;
        })}
      </div>
      <div className="event-actions">
        <button onClick={()=>navigate('Venue')}>View warnings on the floor plan</button>
        <button onClick={()=>navigate('Rules')}>Check requirement ledger</button>
      </div>
    </section>
  </div>;
}
