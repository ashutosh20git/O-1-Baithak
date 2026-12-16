'use client';

import { useMemo, useState } from 'react';
import { dinnerWaves, shotList, travelGroups, driverSheet, roomList, needingRooms, planB, rupees } from './extras.mjs';
import { mutate } from './commands.mjs';
import { whatsapp } from './portal.mjs';
import { translate } from './i18n-ui.mjs';
import { count } from './text.mjs';
import './features.css';

const sections = { show: 'Run of show', photos: 'Shot list', travel: 'Travel and rooms', gifts: 'Shagun', planb: 'Plan B venue' };

function download(name, text, type = 'text/csv;charset=utf-8') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function RunOfShow({ plan, edit, annotate, lang }) {
  const schedule = [...(plan.schedule || [])].sort((a, b) => a.time.localeCompare(b.time));
  const waves = plan.waves ? dinnerWaves(plan, plan.waves) : [];
  return <>
    <section>
      <h2>Run of show</h2>
      <p>The timeline for the day. Staff see it on their page; guests see their dinner time.</p>
      <form className="ft-form" onSubmit={e => {
        e.preventDefault(); const f = e.target.elements;
        edit(d => { d.schedule = [...(d.schedule || []), { id: crypto.randomUUID(), time: f.time.value, title: f.title.value.trim(), owner: f.owner.value.trim() }]; }, 'Added ' + f.title.value.trim() + ' to the run of show');
        e.target.reset();
      }}>
        <label>Time<input name="time" type="time" required /></label>
        <label>What happens<input name="title" required maxLength={120} placeholder="Baraat arrives" /></label>
        <label>Who is in charge<input name="owner" maxLength={80} placeholder="Mama ji" /></label>
        <button className="fit-desk-primary">Add</button>
      </form>
      {schedule.length ? <ol className="ft-timeline">{schedule.map(s => <li key={s.id}><time>{s.time}</time><span>{s.title}{s.owner && <small>{s.owner}</small>}</span>
        <button aria-label={'Remove ' + s.title} onClick={() => edit(d => { d.schedule = d.schedule.filter(x => x.id !== s.id); }, 'Removed ' + s.title)}>×</button></li>)}</ol>
        : <p className="ft-empty">No timings yet. Start with arrival, ceremony, dinner and send-off.</p>}
    </section>
    <section>
      <h2>Dinner waves</h2>
      <p>Send tables to the buffet in turns so nobody queues long. Elders, children and early diners go first.</p>
      <form className="ft-form" onSubmit={e => {
        e.preventDefault(); const f = e.target.elements;
        annotate(d => { d.waves = { start: f.start.value, size: Math.max(10, Number(f.size.value)), gap: Math.max(5, Number(f.gap.value)) }; });
      }}>
        <label>First wave<input name="start" type="time" defaultValue={plan.waves?.start || '20:00'} required /></label>
        <label>Guests per wave<input name="size" type="number" min="10" defaultValue={plan.waves?.size || 80} required /></label>
        <label>Minutes apart<input name="gap" type="number" min="5" defaultValue={plan.waves?.gap || 20} required /></label>
        <button className="fit-desk-primary" disabled={!Object.keys(plan.assignments).length}>{plan.waves ? 'Update waves' : 'Plan waves'}</button>
      </form>
      {!Object.keys(plan.assignments).length && <p className="muted">Seat guests first; waves follow tables.</p>}
      {waves.length > 0 && <><ol className="ft-timeline">{waves.map((w, i) => <li key={i}><time>{w.time}</time>
        <span><b>Wave {i + 1}</b> · {count(w.count, 'guest')}<small>{w.tables.map(t => t.name + (t.early ? ' ★' : '')).join(', ')}</small></span>
        <a className="ft-link wa" target="_blank" rel="noreferrer" href={whatsapp('', translate(lang, 'waveMessage', { name: '', table: w.tables.map(t => t.name).join(', ') }))}>Announce</a></li>)}</ol>
        <div className="ft-row"><small>★ table with elders, children or early diners</small>
          <button onClick={() => edit(d => { d.schedule = [...(d.schedule || []).filter(s => !s.wave), ...waves.map((w, i) => ({ id: crypto.randomUUID(), wave: true, time: w.time, title: 'Dinner wave ' + (i + 1) + ': ' + w.tables.map(t => t.name).join(', ') }))]; }, 'Added dinner waves to the run of show')}>Add to run of show</button>
          <button onClick={() => annotate(d => { delete d.waves; })}>Clear waves</button></div></>}
    </section>
  </>;
}

function Shots({ plan, annotate }) {
  const list = useMemo(() => shotList(plan), [plan]);
  const done = list.filter(s => s.done).length;
  return <section className="ft-wide">
    <div className="ft-head"><div><h2>Family photo shot list</h2><p>Every family of three or more, ordered by where they sit so the photographer moves table by table. Elders first.</p></div>
      <button className="ft-noprint" onClick={() => window.print()}>Print</button></div>
    {list.length ? <><p className="ft-chip ok">{done} of {list.length} taken</p>
      <ul className="ft-list">{list.map(s => <li key={s.family} className={s.done ? 'done' : ''}>
        <label className="ft-check"><input type="checkbox" checked={s.done} onChange={e => annotate(d => { d.shots = { ...(d.shots || {}), [s.family]: e.target.checked }; })} />
          <span><b>{s.family} family</b> · {count(s.members.length, 'person', 'people')}<small>{s.members.map(m => m.name + (m.elder ? ' (elder)' : '')).join(', ')}</small></span></label>
        <span className="muted">{s.tables.join(', ') || 'Not seated'}</span></li>)}</ul></>
      : <p className="ft-empty">Add families to guests (three or more confirmed members) to build the list.</p>}
  </section>;
}

function Travel({ plan, edit, notify }) {
  const [window_, setWindow] = useState(60);
  const groups = useMemo(() => travelGroups(plan, window_), [plan, window_]);
  const rooms = roomList(plan), missing = needingRooms(plan);
  function seatTogether() {
    const ok = edit(d => {
      let added = 0;
      for (const g of groups) {
        const ids = g.guests.filter(x => x.rsvp === 'confirmed').map(x => x.id);
        if (ids.length < 2 || d.rules.some(r => r.source === 'travel' && r.guests.join() === ids.join())) continue;
        mutate(d, 'add_constraint', { rule: { type: 'together', guests: ids, mandatory: false, source: 'travel', text: 'Travelled together · ' + g.name } });
        added++;
      }
      if (!added) throw new Error('Travel groups already have a seating preference.');
    }, 'Seat travel groups together');
    if (ok) notify('Added preferences so people who travel together sit together.');
  }
  return <>
    <section>
      <div className="ft-head"><h2>Pickups</h2>
        <label>Group arrivals within<select value={window_} onChange={e => setWindow(Number(e.target.value))}>
          {[30, 60, 90, 120].map(n => <option key={n} value={n}>{n} minutes</option>)}</select></label></div>
      <p>Built from each guest’s arrival time and station or airport (Guests → Travel).</p>
      {groups.length ? <><ul className="ft-list">{groups.map(g => <li key={g.id}><span><b>{g.name} · {g.vehicle}</b>
        <small>{g.from} · {g.start.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</small>
        <small>{g.guests.map(x => x.name + (x.travelRef ? ' (' + x.travelRef + ')' : '')).join(', ')}</small></span>
        <span className="ft-chip">{count(g.guests.length, 'seat')}</span></li>)}</ul>
        <div className="ft-row"><button className="fit-desk-primary" onClick={() => download('baithak-pickups.csv', driverSheet(groups))}>Download driver sheet</button>
          <button onClick={seatTogether}>Seat travel groups together</button></div></>
        : <p className="ft-empty">No arrival times yet. Add them to outstation guests in Guests.</p>}
    </section>
    <section>
      <h2>Rooms</h2>
      {missing.length > 0 && <div className="fit-desk-note" role="alert"><strong>{count(missing.length, 'outstation guest')} without a room</strong>
        <p>{missing.slice(0, 20).map(g => g.name).join(', ')}{missing.length > 20 ? '…' : ''}</p></div>}
      {rooms.length ? rooms.map(h => <div key={h.hotel}><h3>{h.hotel} · {count(h.rooms.length, 'room')}</h3>
        <ul className="ft-list">{h.rooms.map(r => <li key={r.room}><span><b>Room {r.room}</b><small>{r.guests.join(', ')}</small></span></li>)}</ul></div>)
        : <p className="ft-empty">No rooms assigned yet.</p>}
    </section>
  </>;
}

function Gifts({ plan, edit, lang }) {
  const [query, setQuery] = useState('');
  const people = plan.guests.filter(g => g.rsvp !== 'declined' && (!query || (g.name + ' ' + (g.family || '')).toLowerCase().includes(query.toLowerCase())));
  const given = plan.guests.filter(g => g.giftAmount || g.giftItem);
  const total = given.reduce((s, g) => s + (Number(g.giftAmount) || 0), 0);
  const set = (g, patch) => edit(d => { Object.assign(d.guests.find(x => x.id === g.id), patch); }, 'Shagun · ' + g.name);
  return <section className="ft-wide">
    <div className="ft-head"><div><h2>Shagun and gifts</h2><p>A private record of gifts and thank-you notes. Never printed or shared.</p></div>
      <button className="ft-noprint" disabled={!given.length} onClick={() => {
        const cell = x => '"' + String(x ?? '').replace(/^([\s]*[=+@-])/, "'$1").replaceAll('"', '""') + '"';
        download('baithak-shagun.csv', '﻿' + [['Guest', 'Family', 'Amount', 'Gift', 'Thanked'], ...given.map(g => [g.name, g.family, g.giftAmount, g.giftItem, g.thanked ? 'Yes' : 'No'])].map(r => r.map(cell).join(',')).join('\r\n'));
      }}>Export</button></div>
    <div className="ft-stats"><div>Received<b>{rupees(total)}</b></div><div>Gifts<b>{given.length}</b></div>
      <div className={given.some(g => !g.thanked) ? 'warn' : 'good'}>Thank-yous left<b>{given.filter(g => !g.thanked).length}</b></div></div>
    <input type="search" placeholder="Find a guest or family" value={query} onChange={e => setQuery(e.target.value)} aria-label="Find a guest" />
    <div className="ft-scroll"><table className="ft-table stack">
      <thead><tr><th>Guest</th><th>Amount (₹)</th><th>Gift</th><th>Thanked</th><th></th></tr></thead>
      <tbody>{people.slice(0, 150).map(g => <tr key={g.id}><td>{g.name}<small>{g.family}</small></td>
        <td data-label="Amount"><input type="number" min="0" inputMode="numeric" defaultValue={g.giftAmount ?? ''} aria-label={'Amount from ' + g.name}
          onBlur={e => { const v = e.target.value === '' ? undefined : Number(e.target.value); if (v !== g.giftAmount) set(g, { giftAmount: v }); }} /></td>
        <td data-label="Gift"><input defaultValue={g.giftItem || ''} maxLength={120} aria-label={'Gift from ' + g.name}
          onBlur={e => e.target.value.trim() !== (g.giftItem || '') && set(g, { giftItem: e.target.value.trim() })} /></td>
        <td data-label="Thanked"><input type="checkbox" checked={!!g.thanked} disabled={!g.giftAmount && !g.giftItem} onChange={e => set(g, { thanked: e.target.checked })} aria-label={'Thanked ' + g.name} /></td>
        <td>{(g.giftAmount || g.giftItem) && !g.thanked && <a className="ft-link wa" target="_blank" rel="noreferrer"
          href={whatsapp(g.phone, (lang === 'hi' ? 'प्रिय ' : lang === 'gu' ? 'પ્રિય ' : 'Dear ') + g.name.split(' ')[0] + ', thank you so much for your blessings and gift. 🙏')}>Thank</a>}</td></tr>)}</tbody>
    </table></div>
  </section>;
}

function PlanB({ plan, open, notify }) {
  const [size, setSize] = useState({ w: '', h: '', label: 'Rain plan' });
  const preview = useMemo(() => { try { return size.w && size.h ? planB(plan, Number(size.w), Number(size.h), size.label || 'Plan B') : null; } catch { return null; } }, [plan, size]);
  return <section className="ft-wide">
    <h2>Plan B venue</h2>
    <p>Rain or a last-minute hall change? Copy this function into a room of a different size. Tables keep their order and the guest list keeps its seats.</p>
    <div className="ft-form">
      <label>Name<input value={size.label} onChange={e => setSize({ ...size, label: e.target.value })} maxLength={40} /></label>
      <label>Width (m)<input type="number" min="5" step="0.5" value={size.w} onChange={e => setSize({ ...size, w: e.target.value })} placeholder={String(plan.venue.widthMetres)} /></label>
      <label>Length (m)<input type="number" min="5" step="0.5" value={size.h} onChange={e => setSize({ ...size, h: e.target.value })} placeholder={String(plan.venue.heightMetres)} /></label>
      <button className="fit-desk-primary" disabled={!preview} onClick={() => { open(preview.next); notify('Opened ' + preview.next.name + '. Check the room in Venue.'); }}>Create Plan B</button>
    </div>
    {preview && <><p className={preview.crowded ? 'fit-desk-note' : 'muted'}>{preview.crowded ? 'This room looks tight for ' + count(plan.tables.length, 'table') + '. Check spacing in Venue or remove tables.' :
      'Room scales by ' + preview.scale.map(x => Math.round(x * 100) + '%').join(' × ') + '.'}</p>
      <div className="ft-scroll"><table className="ft-table"><thead><tr><th>Table</th><th>Now (m)</th><th>Plan B (m)</th></tr></thead>
        <tbody>{preview.moved.slice(0, 60).map(m => <tr key={m.name}><td>{m.name}</td><td>{m.from.map(x => (+x).toFixed(1)).join(', ')}</td><td>{m.to.join(', ')}</td></tr>)}</tbody></table></div></>}
  </section>;
}

export default function DayDesk(props) {
  const [view, setView] = useState('show');
  return <div className="fit-desk ft">
    <div className="ft-wide ft-tabs ft-noprint" role="group" aria-label="Day plan sections">{Object.entries(sections).map(([k, v]) =>
      <button key={k} aria-pressed={view === k} onClick={() => setView(k)}>{v}</button>)}</div>
    {view === 'show' && <RunOfShow {...props} />}
    {view === 'photos' && <Shots {...props} />}
    {view === 'travel' && <Travel {...props} />}
    {view === 'gifts' && <Gifts {...props} />}
    {view === 'planb' && <PlanB {...props} />}
  </div>;
}
