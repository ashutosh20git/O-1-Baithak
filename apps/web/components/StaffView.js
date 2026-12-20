'use client';

import { useEffect, useState } from 'react';

// Read-only sheet for the caterer and venue staff: plates per function and table, run of show and dinner waves.
export default function StaffView() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [updated, setUpdated] = useState(null);
  useEffect(() => {
    const token = new URLSearchParams(location.search).get('t') || '';
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(token)) { setError('This staff link is not valid.'); return; }
    const load = () => fetch((process.env.NEXT_PUBLIC_PORTAL_URL || '') + '/api/portal/staff/' + token + '?w=' + encodeURIComponent(new URLSearchParams(location.search).get('w') || ''), { cache: 'no-store' }).then(async r => {
      const body = await r.json();
      if (!r.ok) throw new Error(body.error);
      setData(body); setUpdated(new Date()); setError('');
    }).catch(e => setError(prev => data ? prev : e.message));
    load();
    const id = setInterval(load, 60000);
    return () => clearInterval(id);
  }, []);
  if (error && !data) return <main className="gp"><div className="gp-card gp-center"><p>{error}</p></div></main>;
  if (!data) return <main className="gp"><div className="gp-card gp-center"><p>Loading…</p></div></main>;
  return <main className="gp gp-staff">
    <header className="gp-hero"><div className="gp-top"><span className="gp-mark">बैठक · Staff</span>
      <button className="gp-ghost-light" onClick={() => print()}>Print</button></div>
      <h1>{data.wedding.name}</h1>
      <p className="gp-date">Published {new Date(data.publishedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })} · refreshed {updated?.toLocaleTimeString('en-IN', { timeStyle: 'short' })}</p>
    </header>
    {data.functions.map((fn, i) => {
      const kinds = Object.keys(fn.kinds).filter(k => fn.totals[k]);
      return <section className="gp-card" key={i}>
        <div className="gp-fn"><h2>{fn.fn}</h2><span className="gp-status confirmed">{fn.plates} plates</span></div>
        {fn.draft === false && <p className="gp-muted">From approved revision {fn.revision}{fn.live && fn.live.plates !== fn.plates ? `. Confirmed now: ${fn.live.plates} plates` : ''}</p>}
        {fn.draft && <p className="gp-muted">Draft plan, not yet approved. Counts may change.</p>}
        {fn.locked && <p className="gp-muted">Counts locked {new Date(fn.locked.at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</p>}
        <div className="gp-seat">{kinds.map(k => <div key={k}><small>{fn.kinds[k]}</small><b>{fn.totals[k]}</b></div>)}
          <div><small>Children</small><b>{fn.totals.kids}</b></div><div><small>Highchairs</small><b>{fn.totals.highchairs}</b></div></div>
        {fn.totals.allergies?.length > 0 && <div className="gp-alert"><b>Allergies and dietary notes</b><ul>{fn.totals.allergies.map((a, j) => <li key={j}>{a}</li>)}</ul></div>}
        <div className="gp-scroll"><table className="gp-table"><thead><tr><th>Table</th>{kinds.map(k => <th key={k}>{fn.kinds[k]}</th>)}<th>Kids</th></tr></thead>
          <tbody>{fn.tables.map(t => <tr key={t.id || t.name}><td>{t.name}</td>{kinds.map(k => <td key={k}>{t[k] || '–'}</td>)}<td>{t.kids || '–'}</td></tr>)}</tbody></table></div>
        {fn.waves.length > 0 && <><h3>Dinner waves</h3><ul className="gp-schedule">{fn.waves.map((w, j) => <li key={j}><b>{w.time}</b> {w.count} guests · {w.tables.join(', ')}</li>)}</ul></>}
        {fn.schedule.length > 0 && <><h3>Run of show</h3><ul className="gp-schedule">{[...fn.schedule].sort((a, b) => a.time.localeCompare(b.time)).map((s, j) =>
          <li key={j}><b>{s.time}</b> {s.title}{s.owner ? ' · ' + s.owner : ''}</li>)}</ul></>}
      </section>;
    })}
  </main>;
}
