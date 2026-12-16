'use client';

import { useMemo, useState } from 'react';
import { confirmed, seats, solverInput, validate } from './operations.mjs';
import './social-live.css';
import {happiness,betterSeat} from './extras.mjs';
import './features.css';
import {guestTag,count} from './text.mjs';

const labels = {
  possible_match_elsewhere:'Possible match elsewhere', no_qualifying_match_in_data:'No qualifying match in the data',
  insufficient_evidence:'Insufficient evidence', connected:'Connected', unseated:'Waiting for a seat'
};
const number = value => Number.isFinite(value) ? value.toFixed(2) : 'Unknown';
const split = (text, separator) => [...new Set(text.split(separator).map(x=>x.trim()).filter(Boolean))];
const guestLabel = (g, all=[g]) => [g.name, g.family, guestTag(all, g)].filter(Boolean).join(' · ');

function Evidence({items, label}) {
  if (!items?.length) return null;
  return <div><strong>{label}</strong>
    <ul>{items.map((item,i)=><li key={i}>{typeof item==='string' ? item :
      [item?.query || item?.input, item?.title || item?.name || item?.match, item?.category || item?.reason]
        .filter(x=>typeof x==='string').join(' → ') || JSON.stringify(item)}</li>)}</ul>
  </div>;
}

function ProfileForm({guest, command, notify, busy}) {
  const [tags,setTags] = useState((guest.interests || []).join(', '));
  const [favorites,setFavorites] = useState((guest.favorites || []).join('\n'));
  const titles = split(favorites, '\n');
  const changed = tags !== (guest.interests||[]).join(', ') || favorites !== (guest.favorites||[]).join('\n');
  const evidence = guest.profileEvidence;
  async function save(e) {
    e.preventDefault();
    if (titles.length && (titles.length<2 || titles.length>4)) {
      notify('Enter two to four distinct favourites, or leave favourites empty to use tags alone.');
      return;
    }
    await command('update_guest',{guestId:guest.id,changes:{interests:split(tags,','), favorites:titles}});
  }
  return <>
    <form onSubmit={save}>
      <div className="fit-desk-fields fit-desk-top">
        <label>Interest tags<input value={tags} placeholder="Cricket, jazz, travel" onChange={e=>setTags(e.target.value)}/></label>
        <label>Two to four favourites, one per line
          <textarea rows="4" value={favorites} placeholder={'Film: Dangal\nBook: The Hobbit'} onChange={e=>setFavorites(e.target.value)}/>
        </label>
      </div>
      <div className="fit-desk-actions">
        <button className="fit-desk-primary" disabled={busy || !changed}>Save profile</button>
        <button type="button" disabled={busy || changed || titles.length<2 || titles.length>4}
          onClick={()=>command('build_taste_profiles',{guestId:guest.id})}>Match saved favourites</button>
      </div>
      <p>Tags work offline. When Qloo is connected, matching shares favourite titles and category hints. Leave guest names out of the titles.</p>
    </form>
    {!changed && evidence && <div className="fit-desk-note">
      <Evidence items={evidence.matches} label="Matched favourites"/>
      <Evidence items={evidence.assumptions} label="Assumptions"/>
      <Evidence items={evidence.missing || evidence.unmatched} label="Unmatched favourites"/>
      {(evidence.missing || evidence.unmatched)?.length * 3 >= titles.length && titles.length>0 &&
        <p>Please check the title and add a category such as film, show, artist, book or restaurant.</p>}
    </div>}
  </>;
}

function PairScores({plan, compatibility, analyze, busy}) {
  const [query,setQuery]=useState('');
  const guests=confirmed(plan);
  const selected=guests.find(g=>g.id===compatibility?.guestId);
  if(!selected) return null;
  const tags=g=>new Set((g.interests||[]).map(t=>t.trim().toLowerCase()).filter(Boolean));
  const profile=tags(selected);
  const peers=guests.filter(g=>g.id!==selected.id&&guestLabel(g,plan.guests).toLowerCase().includes(query.trim().toLowerCase()));
  const scores=compatibility.pairs;
  peers.sort((a,b)=>(scores[b.id]??-1)-(scores[a.id]??-1));
  return <details>
    <summary>Pair compatibility · {selected.name}</summary>
    <div className="fit-desk-fields">
      <label>Compare this guest<select value={selected.id} disabled={!!busy} onChange={e=>analyze(e.target.value)}>
        {guests.map(g=><option key={g.id} value={g.id}>{guestLabel(g,plan.guests)}</option>)}
      </select></label>
      <label>Find another guest<input type="search" value={query} onChange={e=>setQuery(e.target.value)}/></label>
    </div>
    <p>Scores compare interest tags across all confirmed guests. Unknown means at least one profile has no tags.</p>
    <div className="fit-desk-scroll">
      <table><thead><tr><th>Other guest</th><th>Pair score</th><th>Shared interests</th></tr></thead>
        <tbody>{peers.map(g=><tr key={g.id}><td>{guestLabel(g,plan.guests)}</td><td>{number(scores[g.id])}</td>
          <td>{[...tags(g)].filter(tag=>profile.has(tag)).join(', ')||'—'}</td></tr>)}</tbody>
      </table>
      {!peers.length&&<p>No other matching guests.</p>}
    </div>
  </details>;
}

function FitReport({plan, social, names, analyze, busy}) {
  const [filter,setFilter] = useState('');
  const [search,setSearch] = useState('');
  const selected = Object.entries(social.guestFit).filter(([id,fit])=>
    (!filter || fit.status===filter) && names.get(id)?.toLowerCase().includes(search.trim().toLowerCase()));
  const tables = new Map(plan.tables.map(t=>[t.id,t.name]));
  const name = id => names.get(id) || '—';
  return <div className="fit-desk-report">
    <div className="fit-desk-scores">
      <div>Profiles available<b>{Math.round(social.profileCoverage*100)}%</b></div>
      <div>Lowest guest fit<b>{number(social.lowestFit)}</b></div>
      <div>Social score<b>{number(social.socialScore)}</b></div>
      <div>Random baseline<b>{number(social.baseline?.socialScore)}</b></div>
    </div>
    <p>{social.notice} {social.baseline ? 'The baseline shuffles legal seats with seed '+social.baseline.seed+'.' :
      'A baseline needs two profiles and a complete legal layout.'}</p>
    <details><summary>How the scores work</summary>
      <p>Guest fit averages compatibility with tablemates who supplied interests. Cohesion averages distinct pairs. The social score uses 60% of the lowest fit plus 40% of mean cohesion, less the fraction with a stronger qualifying connection elsewhere. A connection needs positive overlap and a score at least as high as the 70th percentile ({number(social.isolationThreshold)}).</p>
    </details>
    <PairScores plan={plan} compatibility={social.compatibility} analyze={analyze} busy={busy}/>
    <div className="fit-desk-fields">
      <label>Find a guest<input type="search" value={search} onChange={e=>setSearch(e.target.value)}/></label>
      <label>Connection<select value={filter} onChange={e=>setFilter(e.target.value)}>
        <option value="">All · {social.isolatedGuestIds.length} isolated</option>
        {Object.entries(labels).map(([key,label])=><option key={key} value={key}>{label}</option>)}
      </select></label>
    </div>
    <div className="fit-desk-scroll">
      <table><thead><tr><th>Guest</th><th>Fit</th><th>Connection</th><th>Closest match</th><th>Shared tags</th></tr></thead>
        <tbody>{selected.map(([id,f])=><tr key={id}><td>{name(id)}</td><td>{number(f.fit)}</td><td>{labels[f.status]}</td>
          <td>{name(f.closestGuestId)} {f.closestGuestId && ' · '+number(f.closestFit)}</td><td>{f.sharedTags.join(', ')||'—'}</td></tr>)}</tbody>
      </table>
      {!selected.length && <p>No matching guests.</p>}
    </div>
    <details><summary>Table cohesion and conversation cards</summary>
      <div className="fit-desk-scroll">{social.cards.map(card=><div className="fit-desk-row" key={card.tableId}>
        <strong>{tables.get(card.tableId)} · {number(social.tableCohesion[card.tableId])}</strong>
        <div>{card.topic}<small>{card.evidence ? card.sharedTags.join(', ')+' · '+card.guestIds.map(name).join(', ') : 'Neutral question · no shared interest recorded'}</small></div>
      </div>)}</div>
    </details>
  </div>;
}

function Neighbors({plan, names, edit, request, notify, busy, propose, audit, setAudit}) {
  const guests = confirmed(plan);
  const [from,setFrom] = useState('');
  const [to,setTo] = useState('');
  const [value,setValue] = useState('1');
  const [mode,setMode] = useState('mutual');
  const prefs = plan.neighborPreferences || [];
  const name = id=>names.get(id)||'Missing guest';
  function save(a,b,weight) {
    edit(p=>{
      p.neighborPreferences=(p.neighborPreferences||[]).filter(x=>x.guestId!==a || x.neighborGuestId!==b);
      if(weight!=null) p.neighborPreferences.push({guestId:a,neighborGuestId:b,value:weight});
    },weight==null?'Removed neighbour preference':'Saved neighbour preference');
  }
  async function run(){
    try {
      const data=await request('neighbor-audit',{...solverInput(plan),approved:plan.assignments});
      setAudit?.(data);
    } catch(err){notify(err.message);}
  }
  function preview([a,b]) {
    const assignments={...plan.assignments,[a]:plan.assignments[b],[b]:plan.assignments[a]};
    const errors=validate(plan,assignments);
    if(errors.length){notify(errors[0].message);return;}
    const oldSeats=seats(plan.approvedSnapshot||plan), current=seats(plan);
    const continuing=Object.keys(assignments).filter(id=>plan.approved[id]);
    const tableMoves=continuing.filter(id=>oldSeats.get(plan.approved[id])?.t.id!==current.get(assignments[id])?.t.id).length;
    const chairMoves=continuing.filter(id=>plan.approved[id]!==assignments[id]).length;
    propose(structuredClone(plan),{assignments,status:'feasible',tableMoves,chairMoves,searchScope:'chair_swap',
      proof:'Checked against the current mandatory rules. Other neighbours may also be affected.'},
      'Swap '+name(a)+' and '+name(b));
  }
  const swaps=audit?.[mode==='mutual'?'mutualSwaps':'oneSidedSwaps']||[];
  return <section>
    <h2>Who sits next to whom</h2>
    <p>Choose whether a guest would like to sit near someone or avoid them. The other guest can have a different preference.</p>
    <form className="fit-desk-fields" onSubmit={e=>{e.preventDefault();save(from,to,Number(value));}}>
      <label>Guest<select required value={from} onChange={e=>{setFrom(e.target.value);setTo('');}}>
        <option value="">Choose a guest</option>{guests.map(g=><option value={g.id} key={g.id}>{guestLabel(g,plan.guests)}</option>)}</select></label>
      <label>Neighbour<select required value={to} onChange={e=>setTo(e.target.value)}>
        <option value="">Choose a neighbour</option>{guests.filter(g=>g.id!==from).map(g=><option value={g.id} key={g.id}>{guestLabel(g,plan.guests)}</option>)}</select></label>
      <label>Preference<select required value={String(value)} onChange={e=>setValue(e.target.value)}>
        {[['3','Strongly prefer · +3'],['1','Prefer · +1'],['-1','Avoid · −1'],['-3','Strongly avoid · −3']]
          .concat([['3','1','-1','-3'].includes(String(value))?[]:[[String(value),'Custom · '+value]]].flat())
          .map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
      <button className="fit-desk-primary" disabled={busy}>Save preference</button>
    </form>
    <div className="fit-desk-scroll">{prefs.map(p=><div className="fit-desk-row" key={p.guestId+'-'+p.neighborGuestId}>
      <span>{name(p.guestId)} → {name(p.neighborGuestId)} · {p.value}</span>
      <button onClick={()=>save(p.guestId,p.neighborGuestId,null)} disabled={busy}>Remove</button>
    </div>)}</div>
    <button className="fit-desk-primary" disabled={busy || !prefs.length} onClick={run}>Check legal chair swaps</button>
    {audit && (audit.status!=='complete'?<p role="status">{audit.message}</p>:<>
      <p>{audit.legalPairsChecked} legal pairs checked. {audit.mutualCount===0 && 'No mutually beneficial legal swap found in this revision. '}
        {audit.oneSidedCount===0 && audit.mutualCount===0 && 'No guest would gain individually either.'}</p>
      <label>Exchange type<select value={mode} onChange={e=>setMode(e.target.value)}>
        <option value="mutual">Both gain · {audit.mutualCount}</option><option value="one">One gains · {audit.oneSidedCount}</option>
      </select></label>
      {audit.truncated && <p>Showing up to 100 exchanges per type.</p>}
      <div className="fit-desk-scroll">{swaps.map(s=><div key={s.guests.join('/')} className="fit-desk-row">
        <div>{s.guests.map((g,i)=><strong key={g}>{name(g)} · {s.before[i]} → {s.after[i]} </strong>)}
          <small>{s.neighborChanges.map(n=>name(n.guestId)+' '+n.before+' → '+n.after).join(' · ') || 'No other neighbours'}</small>
        </div>
        <button disabled={busy} onClick={()=>preview(s.guests)}>Review swap</button>
      </div>)}</div>
    </>)}
  </section>;
}

// Per-table happiness with one-click fixes for guests who know nobody at their table.
function Happiness({plan,command}) {
  const scores=useMemo(()=>happiness(plan),[plan]);
  const [all,showAll]=useState(false);
  if(!scores.length)return <section className="ft-wide"><h2>Table happiness</h2><p className="ft-empty">Seat guests to see how comfortable each table is.</p></section>;
  const avg=Math.round(scores.reduce((s,t)=>s+t.score,0)/scores.length);
  const names=new Map(plan.guests.map(g=>[g.id,g.name]));
  const shown=all?scores:scores.slice(0,6);
  return <section className="ft-wide">
    <div className="ft-head"><div><h2>Table happiness</h2><p>Does everyone know someone? Scores count family, relation, shared interests and guest preferences.</p></div>
      <div className="ft-stats" style={{margin:0}}><div className={avg<60?'warn':'good'}>Average<b>{avg}</b></div><div>Tables below 60<b>{scores.filter(t=>t.score<60).length}</b></div></div></div>
    <ul className="ft-list">{shown.map(t=><li key={t.tableId}>
      <span className={'ft-score '+(t.score<50?'low':t.score<75?'mid':'')}>{t.score}</span>
      <span><b>{t.name}</b> · {count(t.size,'guest')}<small>{t.reasons.join(' · ')}</small>
        {t.lonely.map(id=>{const fix=betterSeat(plan,id);return <small key={id}>{names.get(id)}{fix?<> — <button className="social-fix" onClick={()=>command('seat_guest',{guestId:id,chairId:fix.chairId})}>Move to {fix.table}</button></>:' — no better free chair'}</small>;})}</span>
    </li>)}</ul>
    {scores.length>6&&<button onClick={()=>showAll(!all)}>{all?'Show fewer':'Show all '+scores.length+' tables'}</button>}
  </section>;
}

export default function SocialDesk(props) {
  const {plan,command,navigate,notify,request,busy,social,setSocial}=props;
  const [id,setId]=useState('');
  const guest=plan.guests.find(g=>g.id===id)||plan.guests[0];
  const names=new Map(plan.guests.map(g=>[g.id,g.name]));
  async function analyze(compareGuestId){
    try {setSocial(await request('social',{...solverInput(plan),approved:plan.assignments,compareGuestId}));}
    catch(err){notify(err.message);}
  }
  return <div className="fit-desk">
    <Happiness plan={plan} command={command}/>
    <section>
      <h2>Interest profiles</h2>
      {plan.practice && <p className="fit-desk-note">These are sample interests for the practice wedding.</p>}
      {!guest ? <button onClick={()=>navigate('Guests')}>Add your guests</button> : <>
        <label>Guest<select value={guest.id} onChange={e=>setId(e.target.value)}>
          {plan.guests.map(g=><option key={g.id} value={g.id}>{guestLabel(g,plan.guests)}</option>)}
        </select></label>
        <ProfileForm key={guest.id+'-'+plan.revision} guest={guest} command={command} notify={notify} busy={busy}/>
      </>}
    </section>
    <section>
      <h2>Connections around the room</h2>
      <p>Analyse the current draft. Any change to the list or seating clears the report.</p>
      <button className="fit-desk-primary" disabled={busy||!confirmed(plan).length||!plan.tables.length}
        onClick={()=>analyze(guest?.rsvp==='confirmed'?guest.id:undefined)}>Analyse seating</button>
      {social && <FitReport plan={plan} social={social} names={names} analyze={analyze} busy={busy}/>}
    </section>
    <Neighbors {...props} names={names}/>
  </div>;
}
