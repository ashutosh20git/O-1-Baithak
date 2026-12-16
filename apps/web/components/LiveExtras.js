'use client';

import { useEffect, useRef, useState } from 'react';
import { seats } from './operations.mjs';
import { spareChairs, helpList } from './extras.mjs';
import { count } from './text.mjs';
import './features.css';

const seatOf = (plan, id) => { const s = seats(plan).get(plan.assignments[id]); return s ? s.t.name + ' · chair ' + s.c.label : ''; };

export function WalkIns({ plan, command, notify, navigate, preview }) {
  const [names, setNames] = useState('');
  const [family, setFamily] = useState('');
  const [type, setType] = useState('adult');
  const [meal, setMeal] = useState('');
  const spare = spareChairs(plan);
  const free = spare.reduce((s, t) => s + t.free, 0);
  const walkIns = plan.guests.filter(g => g.walkIn);
  const waiting = walkIns.filter(g => g.rsvp === 'confirmed' && !plan.assignments[g.id]);
  async function add(e) {
    e.preventDefault();
    const list = names.split(/[,\n]/).map(x => x.trim()).filter(Boolean).slice(0, 30);
    if (!list.length) return;
    const ok = await command('import_guests', { guests: list.map(name => ({ name, family: family.trim(), type, meal: meal.trim(), rsvp: 'confirmed', attendance: 'present', walkIn: true })) });
    if (ok !== false) { setNames(''); notify(count(list.length, 'walk-in') + ' added and marked present. Choose “Find seats” to place them.'); }
  }
  return <section>
    <h2>Walk-ins</h2>
    <p>Unexpected guests? Add them here; Baithak finds them seats with the fewest moves and tells ushers exactly who goes where.</p>
    <div className="ft-stats"><div className={free < 4 ? 'warn' : 'good'}>Spare chairs<b>{free}</b></div>
      <div>Walk-ins today<b>{walkIns.length}</b></div><div className={waiting.length ? 'warn' : ''}>Waiting for a seat<b>{waiting.length}</b></div></div>
    {spare.length > 0 && <p className="muted">{spare.slice(0, 12).map(t => t.name + ' · ' + t.free).join('  ·  ')}{spare.length > 12 ? '  …' : ''}</p>}
    <form className="ft-form" onSubmit={add}>
      <label>Names (comma separated)<input value={names} onChange={e => setNames(e.target.value)} placeholder="Rohan, Priya" required maxLength={600} /></label>
      <label>Family<input value={family} onChange={e => setFamily(e.target.value)} list="guest-families" maxLength={120} placeholder="Optional" /></label>
      <label>Type<select value={type} onChange={e => setType(e.target.value)}><option value="adult">Adult</option><option value="child">Child</option></select></label>
      <label>Meal<input value={meal} onChange={e => setMeal(e.target.value)} placeholder="Veg" maxLength={60} /></label>
      <button className="fit-desk-primary">Add walk-ins</button>
    </form>
    <datalist id="guest-families">{plan.groups.map(g => <option key={g} value={g} />)}</datalist>
    {waiting.length > 0 && <div className="fit-desk-note"><strong>{count(waiting.length, 'walk-in')} need a seat</strong>
      <p>{waiting.map(g => g.name).join(', ')}</p>
      {preview ? <button onClick={() => navigate('Review')}>Review the open proposal</button>
        : <button className="fit-desk-primary" disabled={!free} onClick={() => command('auto_arrange', {})}>{free ? 'Find seats' : 'No spare chairs — add a table in Venue'}</button>}</div>}
    {walkIns.some(g => plan.assignments[g.id]) && <><h3>Usher instructions</h3>
      <ul className="ft-list">{walkIns.filter(g => plan.assignments[g.id]).map(g => <li key={g.id}><span><b>{g.name}</b> → {seatOf(plan, g.id)}</span></li>)}</ul></>}
  </section>;
}

// Ushers scan a guest's QR code (or type a name) to mark them present.
export function CheckIn({ plan, command, notify }) {
  const video = useRef(null);
  const [scanning, setScanning] = useState(false);
  const [query, setQuery] = useState('');
  const [last, setLast] = useState(null);
  const supported = typeof window !== 'undefined' && 'BarcodeDetector' in window && navigator.mediaDevices?.getUserMedia;
  const planRef = useRef(plan); planRef.current = plan;
  const commandRef = useRef(command); commandRef.current = command;

  async function checkIn(g) {
    if (!g) { setLast({ error: 'No guest matches this code.' }); return; }
    if (g.rsvp !== 'confirmed') { setLast({ error: g.name + ' has not confirmed for this function.' }); return; }
    if (g.present) { setLast({ guest: g, seat: seatOf(planRef.current, g.id), already: true }); return; }
    const ok = await commandRef.current('update_guest', { guestId: g.id, changes: { attendance: 'present' } });
    if (ok !== false) setLast({ guest: g, seat: seatOf(planRef.current, g.id) });
  }

  useEffect(() => {
    if (!scanning) return;
    let stream, stop = false, seen = '';
    const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        video.current.srcObject = stream; await video.current.play();
        while (!stop) {
          const [code] = await detector.detect(video.current).catch(() => []);
          const token = code && /[?&]t=([A-Za-z0-9_-]{8,64})/.exec(code.rawValue)?.[1];
          if (token && token !== seen) { seen = token; await checkIn(planRef.current.guests.find(g => g.portalToken === token)); }
          await new Promise(r => setTimeout(r, 350));
        }
      } catch { notify('Camera unavailable. Type the guest’s name instead.'); setScanning(false); }
    })();
    return () => { stop = true; stream?.getTracks().forEach(t => t.stop()); };
  }, [scanning]);

  const q = query.trim().toLowerCase();
  const matches = q.length >= 2 ? plan.guests.filter(g => g.rsvp === 'confirmed' && (g.name.toLowerCase().includes(q) || g.portalToken === query.trim())).slice(0, 8) : [];
  const present = plan.guests.filter(g => g.present).length, expected = plan.guests.filter(g => g.rsvp === 'confirmed').length;
  return <section>
    <h2>Check-in at the door</h2>
    <p>Scan the QR code on a guest’s phone or card. Arrivals appear on every device after you sync.</p>
    <div className="ft-stats"><div className="good">Arrived<b>{present}</b></div><div>Still expected<b>{expected - present}</b></div></div>
    <div className="ft-bar" aria-hidden="true"><i style={{ width: (expected ? 100 * present / expected : 0) + '%' }} /></div>
    <div className="ft-row">
      {supported ? <button className={scanning ? '' : 'fit-desk-primary'} onClick={() => setScanning(!scanning)}>{scanning ? 'Stop camera' : 'Scan QR codes'}</button>
        : <small>QR scanning needs Chrome on Android or desktop. Use the name search on other phones.</small>}
    </div>
    {scanning && <video ref={video} className="live-scan" muted playsInline aria-label="Camera preview" />}
    {last && <p className={'fit-desk-note' + (last.error ? '' : ' live-ok')} role="status">{last.error || (last.already ? last.guest.name + ' was already checked in' : '✓ ' + last.guest.name + ' checked in') + (last.seat ? ' → ' + last.seat : ' · not seated yet')}</p>}
    <label>Find a guest<input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Name or invitation code" /></label>
    {matches.length > 0 && <ul className="ft-list">{matches.map(g => <li key={g.id}><span><b>{g.name}</b><small>{[g.family, seatOf(plan, g.id) || 'Not seated'].filter(Boolean).join(' · ')}</small></span>
      {g.present ? <span className="ft-chip ok">Arrived</span> : <button className="fit-desk-primary" onClick={() => { checkIn(g); setQuery(''); }}>Check in</button>}</li>)}</ul>}
  </section>;
}

export function HelpList({ plan }) {
  const list = helpList(plan);
  return <section>
    <h2>Guests who may need help</h2>
    <p>For ushers and family volunteers: who to meet at the door, and where they sit.</p>
    {list.length ? <ul className="ft-list">{list.map(g => <li key={g.id}><span><b>{g.name}</b><small>{g.needs.join(' · ')} · {g.seat}</small></span>
      <span className={'ft-chip ' + (g.present ? 'ok' : 'wait')}>{g.present ? 'Arrived' : 'Expected'}</span>
      {g.phone && <a className="ft-link" href={'tel:' + g.phone.replace(/[^\d+]/g, '')}>Call</a>}</li>)}</ul>
      : <p className="ft-empty">No care needs recorded. Mark walkers, wheelchairs, hearing and elders on guest profiles.</p>}
  </section>;
}

// A single file the venue team can open without internet.
export function OfflineCopy({ plan, annotate, online }) {
  function save() {
    const at = seats(plan);
    const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
    const rows = plan.guests.filter(g => g.rsvp === 'confirmed').map(g => ({ g, s: at.get(plan.assignments[g.id]) }))
      .sort((a, b) => a.g.name.localeCompare(b.g.name))
      .map(({ g, s }) => `<tr><td>${esc(g.name)}</td><td>${esc(g.family)}</td><td>${esc(s?.t.name || '—')}</td><td>${esc(s?.c.label || '')}</td><td>${esc(g.meal)}</td></tr>`).join('');
    const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(plan.name)} · seating</title>
<style>body{font:15px system-ui;margin:16px;color:#42251e}h1{font:400 26px Georgia;color:#681a24}input{width:100%;padding:12px;font-size:16px;border:1px solid #ccc;border-radius:10px;box-sizing:border-box}
table{width:100%;border-collapse:collapse;margin-top:12px}td,th{padding:8px;border-bottom:1px solid #eee;text-align:left}th{background:#f7ede1}</style>
<h1>${esc(plan.name)}</h1><p>Offline seating directory · revision ${plan.revision} · saved ${new Date().toLocaleString()}</p>
<input type="search" placeholder="Search a name" oninput="for(const r of document.querySelectorAll('tbody tr'))r.hidden=!r.textContent.toLowerCase().includes(this.value.toLowerCase())">
<table><thead><tr><th>Guest</th><th>Family</th><th>Table</th><th>Chair</th><th>Meal</th></tr></thead><tbody>${rows}</tbody></table>`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    a.download = plan.name.replace(/[^\w]+/g, '-').toLowerCase() + '-seating-offline.html'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    annotate(d => { d.signals = { ...(d.signals || {}), offlineAt: new Date().toISOString() }; });
  }
  return <section>
    <h2>Offline at the venue</h2>
    <p>{online ? 'You are online.' : 'You are offline. Everything you change is saved on this device.'} Banquet halls often have weak signal: keep a searchable copy of the seating that opens without internet.</p>
    <button className="fit-desk-primary" onClick={save}>Download offline directory</button>
    {plan.signals?.offlineAt && <small>Last saved {new Date(plan.signals.offlineAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</small>}
  </section>;
}
