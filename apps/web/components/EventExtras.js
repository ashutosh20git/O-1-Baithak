'use client';

import { useMemo, useState } from 'react';
import { checklist, daysUntil, insights, readBook, writeBook, addToBook } from './extras.mjs';
import { matrix } from './wedding.mjs';
import { count } from './text.mjs';
import './features.css';

const mark = { confirmed: '✓', declined: '✕', pending: '…' };

export function WeddingFunctions({ plan, siblings, open, annotate, newFunction }) {
  const [query, setQuery] = useState('');
  const grid = useMemo(() => matrix(siblings), [siblings]);
  if (!plan.wedding) return <section className="ft-wide">
    <h2>Several functions?</h2>
    <p>Mehendi, Sangeet, Pheras and Reception each get their own seating, but you enter every guest once. Facts like meal, phone and needs stay in sync; RSVPs are per function.</p>
    <button className="event-main" onClick={() => newFunction('Sangeet')}>Add a second function</button>
  </section>;
  const rows = grid.rows.filter(r => !query || (r.name + ' ' + r.family).toLowerCase().includes(query.toLowerCase()));
  return <section className="ft-wide">
    <div className="ft-head"><div><h2>{plan.wedding.name} · {count(siblings.length, 'function')}</h2>
      <p>Who is coming to what. Tap a function to open its seating.</p></div>
      <form className="ft-row" onSubmit={e => { e.preventDefault(); const v = e.target.elements.fn.value.trim(); if (v) annotate(d => { d.wedding = { ...d.wedding, fn: v }; d.name = d.wedding.name + ' · ' + v; }); }}>
        <label>Rename this function<input name="fn" defaultValue={plan.wedding.fn} maxLength={40} key={plan.id} /></label><button>Rename</button></form></div>
    <div className="ft-stats">{grid.totals.map(t => <button key={t.id} type="button" className="event-fn" aria-current={t.id === plan.id ? 'true' : undefined}
      onClick={() => t.id !== plan.id && open(siblings.find(s => s.id === t.id))}>{t.fn}<b>{t.confirmed}</b>
      <small>{t.pending} pending · {t.seated} seated</small></button>)}</div>
    <input type="search" placeholder="Find a guest" value={query} onChange={e => setQuery(e.target.value)} aria-label="Find a guest" />
    <div className="ft-scroll"><table className="ft-table">
      <thead><tr><th>Guest</th>{grid.totals.map(t => <th key={t.id} className="num">{t.fn}</th>)}</tr></thead>
      <tbody>{rows.slice(0, 200).map(r => <tr key={r.id}><td>{r.name}<small>{r.family}</small></td>
        {grid.totals.map(t => { const c = r.cells[t.id]; return <td key={t.id} className="num" title={c ? c.rsvp + (c.seated ? ' · seated' : '') : 'Not invited'}>
          {c ? <span className={'ft-chip ' + ({ confirmed: 'ok', declined: 'bad', pending: 'wait' })[c.rsvp]}>{mark[c.rsvp]}{c.present ? ' ★' : ''}</span> : '–'}</td>; })}</tr>)}</tbody>
    </table></div>
    {rows.length > 200 && <small>Showing 200 of {rows.length}. Search to narrow.</small>}
  </section>;
}

export function Countdown({ plan, navigate }) {
  const tasks = checklist(plan);
  const days = daysUntil(plan);
  const done = tasks.filter(t => t.done).length;
  return <section>
    <div className="ft-head"><h2>Countdown</h2>
      {days != null && <div className="ft-countdown"><b>{Math.abs(days)}</b><span>{days > 0 ? 'days to go' : days === 0 ? 'today!' : 'days ago'}</span></div>}</div>
    <p>{done} of {tasks.length} done. Tasks tick themselves off as you work.{!plan.date ? ' Add the event date for due dates.' : ''}</p>
    <div className="ft-bar" aria-hidden="true"><i style={{ width: 100 * done / tasks.length + '%' }} /></div>
    <ul className="ft-list">{tasks.map(t => <li key={t.id} className={t.done ? 'done' : ''}>
      <span>{t.done ? '✓ ' : ''}{t.label}{t.due && <small>Due {t.due.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</small>}</span>
      {!t.done && <span className={'ft-chip ' + (t.status === 'overdue' ? 'bad' : t.status === 'soon' ? 'wait' : '')}>{t.status === 'overdue' ? 'Overdue' : t.status === 'soon' ? 'This week' : 'Later'}</span>}
      {!t.done && <button onClick={() => navigate(t.tab)}>Open {t.tab}</button>}</li>)}</ul>
  </section>;
}

export function AfterEvent({ plan, notify }) {
  const data = useMemo(() => insights(plan), [plan]);
  const started = plan.guests.some(g => g.present) || (plan.date && new Date(plan.date + 'T23:59:59') < new Date());
  if (!started) return <section><h2>After the event</h2>
    <p className="ft-empty">Once guests check in, this shows turnout, no-shows, walk-ins and spare plates, and lets you save the learnings for the next family wedding.</p></section>;
  const shaky = data.families.filter(f => f.noShowRate >= 0.5 && f.confirmed >= 2);
  return <section>
    <h2>After the event</h2>
    <div className="ft-stats">
      <div className={data.turnout >= 85 ? 'good' : 'warn'}>Turnout<b>{data.turnout}%</b></div>
      <div>Came<b>{data.present}</b></div><div>No-shows<b>{data.noShows.length}</b></div><div>Walk-ins<b>{data.walkIns.length}</b></div>
      <div className={data.platesSpare > data.platesOrdered * 0.1 ? 'warn' : ''}>Spare plates<b>{data.platesSpare}</b></div>
    </div>
    <p className="muted">{count(data.photos, 'photo')} shared · {count(data.requests, 'seat request')} · {count(data.gifts, 'gift')} recorded</p>
    {shaky.length > 0 && <p>Families where half or more did not come: {shaky.map(f => f.family + ' (' + f.came + '/' + f.confirmed + ')').join(', ')}.</p>}
    {data.noShows.length > 0 && <details><summary>No-shows · {data.noShows.length}</summary><p>{data.noShows.map(g => g.name).join(', ')}</p></details>}
    <button className="event-main" onClick={() => { writeBook(addToBook(readBook(), plan, data.families)); notify('Saved families and their attendance to the address book. The next forecast will use it.'); }}>
      Save learnings to address book</button>
  </section>;
}
