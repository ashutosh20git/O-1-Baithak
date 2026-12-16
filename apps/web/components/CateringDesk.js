'use client';

import { useMemo } from 'react';
import { mealCounts, mealChanges, mealKinds, forecast, costing, costFields, rupees, readBook, bookHistory } from './extras.mjs';
import { staffUrl } from './portal.mjs';
import './features.css';

const kinds = Object.keys(mealKinds);

export default function CateringDesk({ plan, siblings, edit, annotate, notify, navigate }) {
  const meals = useMemo(() => mealCounts(plan), [plan]);
  const changes = mealChanges(plan);
  const history = useMemo(() => { try { return bookHistory(readBook()); } catch { return {}; } }, []);
  const outlook = forecast(plan, history);
  const money = costing(plan);
  const portal = siblings.find(p => p.portal?.key)?.portal;
  const used = kinds.filter(k => meals.totals[k]);
  const lock = () => edit(d => { d.mealsLocked = { at: new Date().toISOString(), counts: { ...mealCounts(d).totals, allergies: undefined } }; }, 'Locked meal counts for the caterer');
  const setCost = (k, v) => annotate(d => { d.costs = { ...(d.costs || {}), [k]: v === '' ? undefined : Math.max(0, Number(v)) }; });
  const forecastCost = (Number(plan.costs?.plate) || 0) * outlook.plates;

  return <div className="fit-desk ft">
    <section className="ft-wide">
      <div className="ft-head"><div><h2>Meal counts</h2><p>{plan.wedding?.fn || plan.name} · confirmed guests only</p></div>
        <div className="ft-row ft-noprint">
          <button className="fit-desk-primary" disabled={!meals.plates} onClick={lock}>{plan.mealsLocked ? 'Re-lock with current counts' : 'Lock counts for caterer'}</button>
          {portal?.staff && <a className="ft-link" href={staffUrl(localStorage.getItem('baithak-portal-origin') || location.origin, { portal })} target="_blank" rel="noreferrer">Staff page</a>}
          <button onClick={() => window.print()}>Print</button>
        </div></div>
      <div className="ft-stats">
        <div>Plates<b>{meals.plates}</b></div>
        {used.map(k => <div key={k}>{mealKinds[k]}<b>{meals.totals[k]}</b></div>)}
        <div>Children<b>{meals.totals.kids}</b></div>
        <div>Highchairs<b>{meals.totals.highchairs}</b></div>
      </div>
      {plan.mealsLocked && (changes.length
        ? <div className="fit-desk-note" role="alert"><strong>Counts changed since you locked them on {new Date(plan.mealsLocked.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</strong>
          <ul>{changes.map(c => <li key={c.kind}>{c.label}: {c.before} → {c.after} ({c.delta > 0 ? '+' : ''}{c.delta})</li>)}</ul>
          <p>Tell the caterer, then re-lock. {portal ? 'Publish guest links again in Invites to refresh the staff page.' : ''}</p></div>
        : <p className="ft-chip ok">Locked {new Date(plan.mealsLocked.at).toLocaleDateString()} · no changes since</p>)}
      {meals.rows.length ? <div className="ft-scroll"><table className="ft-table stack">
        <thead><tr><th>Table</th>{used.map(k => <th key={k} className="num">{mealKinds[k]}</th>)}<th className="num">Kids</th><th>Allergies and notes</th></tr></thead>
        <tbody>{meals.rows.map(r => <tr key={r.id || 'none'}><td>{r.name}</td>
          {used.map(k => <td key={k} className="num" data-label={mealKinds[k]}>{r[k] || '–'}</td>)}
          <td className="num" data-label="Kids">{r.kids || '–'}</td><td data-label="Notes">{r.notes.join('; ') || '–'}</td></tr>)}</tbody>
      </table></div> : <p className="ft-empty">Confirm guests and add their meal in Guests to see counts. <button onClick={() => navigate('Guests')}>Open Guests</button></p>}
      {siblings.length > 1 && <><h3>Across all functions</h3>
        <div className="ft-scroll"><table className="ft-table">
          <thead><tr><th>Function</th><th className="num">Plates</th>{kinds.map(k => <th key={k} className="num">{mealKinds[k]}</th>)}</tr></thead>
          <tbody>{siblings.map(s => { const m = mealCounts(s); return <tr key={s.id}><td>{s.wedding?.fn || s.name}</td><td className="num">{m.plates}</td>
            {kinds.map(k => <td key={k} className="num">{m.totals[k] || '–'}</td>)}</tr>; })}</tbody></table></div></>}
    </section>

    <section>
      <h2>Turnout forecast</h2>
      <p>How many people will really come, from confirmed and pending replies, outstation travel and each family’s past attendance.</p>
      <div className="ft-stats">
        <div className="good">Expected<b>{outlook.expected}</b></div>
        <div>Likely range<b>{outlook.low}–{outlook.high}</b></div>
        <div>Order plates<b>{outlook.plates}</b></div>
      </div>
      <div className="ft-bar" aria-hidden="true"><i style={{ width: Math.min(100, plan.guests.length ? 100 * outlook.expected / plan.guests.length : 0) + '%' }} /></div>
      <small>{outlook.confirmed} confirmed · {outlook.pending} pending · {outlook.declined} declined · plates include 5% buffer
        {Object.keys(history).length ? ' · using history for ' + Object.keys(history).length + ' families' : ''}</small>
    </section>

    <section>
      <h2>Costing</h2>
      <p>Enter rates to see totals update as guests confirm.</p>
      <div className="ft-form">{Object.entries({ ...costFields, budget: 'Total budget' }).map(([k, label]) =>
        <label key={k}>{label}<input type="number" min="0" step="1" inputMode="numeric" defaultValue={plan.costs?.[k] ?? ''}
          onBlur={e => e.target.value !== String(plan.costs?.[k] ?? '') && setCost(k, e.target.value)} placeholder="₹" /></label>)}</div>
      <div className="ft-scroll"><table className="ft-table">
        <thead><tr><th>Item</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">Total</th></tr></thead>
        <tbody>{money.lines.filter(l => l.rate).map(l => <tr key={l.key}><td>{l.label}</td><td className="num">{l.qty}</td><td className="num">{rupees(l.rate)}</td><td className="num">{rupees(l.total)}</td></tr>)}
          {!money.lines.some(l => l.rate) && <tr><td colSpan={4} className="muted">Add a rate above.</td></tr>}</tbody></table></div>
      <div className="ft-stats">
        <div>Total<b>{rupees(money.total)}</b></div>
        <div>Per guest<b>{rupees(money.perGuest)}</b></div>
        {money.budget > 0 && <div className={money.total > money.budget ? 'warn' : 'good'}>{money.total > money.budget ? 'Over budget' : 'Left in budget'}<b>{rupees(Math.abs(money.budget - money.total))}</b></div>}
        {forecastCost > 0 && <div>Plates at forecast<b>{rupees(forecastCost)}</b></div>}
      </div>
    </section>
  </div>;
}
