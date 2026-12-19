'use client';

import { useEffect, useMemo, useState } from 'react';
import { apiFetch } from './Session';
import QRCode from 'qrcode';
import { publish, pull, applyInbox, whatsapp, inviteText, guestUrl, staffUrl, photoUrl, phoneDigits } from './portal.mjs';
import { requestTarget, requestConflict } from './extras.mjs';
import { uiLanguages } from './i18n-ui.mjs';
import { seats } from './operations.mjs';
import { count } from './text.mjs';
import './features.css';

const token = () => crypto.randomUUID().replaceAll('-', '').slice(0, 20);
const originKey = 'baithak-portal-origin';
const filters = { pending: 'Waiting for reply', all: 'Everyone', unsent: 'Not messaged yet', nophone: 'No phone number' };

function useOrigin() {
  const [origin, setOrigin] = useState('');
  useEffect(() => { setOrigin(localStorage.getItem(originKey) || location.origin); }, []);
  return [origin, v => { setOrigin(v); localStorage.setItem(originKey, v); }];
}

export default function InviteDesk({ plan, siblings, records, saveOther, annotate, command, notify, lang, online, navigate }) {
  const [origin, setOrigin] = useOrigin();
  const [busy, setBusy] = useState('');
  const [msgLang, setMsgLang] = useState(lang);
  const [filter, setFilter] = useState('pending');
  const [qr, setQr] = useState({});
  const primary = siblings[0];
  const portal = siblings.find(p => p.portal?.key)?.portal;
  const wedding = plan.wedding?.name || plan.name;
  const linked = plan.guests.filter(g => g.portalToken).length;

  async function publishAll() {
    setBusy('Publishing guest links…');
    try {
      const shared = portal ? { key: portal.key, secret: portal.secret, staff: portal.staff } : { key: token(), secret: token() + token(), staff: token() };
      const tokens = new Map();
      for (const s of siblings) for (const g of records.current.get(s.id).plan.guests) if (g.portalToken) tokens.set(g.id, g.portalToken);
      const patch = d => {
        d.portal = { cursor: 0, ...(d.portal || {}), ...shared };
        for (const g of d.guests) { if (!tokens.has(g.id)) tokens.set(g.id, token()); g.portalToken = tokens.get(g.id); }
      };
      const drafts = siblings.map(s => { const d = structuredClone(records.current.get(s.id).plan); patch(d); return d; });
      const result = await publish(drafts, msgLang, '', apiFetch);
      const done = d => { patch(d); d.portal.publishedAt = result.publishedAt; };
      saveOther(plan.id, done, 'Published guest links');
      for (const s of siblings) if (s.id !== plan.id) saveOther(s.id, done, 'Published guest links');
      notify('Published ' + count(result.guests, 'guest link') + ' for ' + count(siblings.length, 'function') + '.');
    } catch (e) { notify(e.message); }
    setBusy('');
  }

  async function sync() {
    setBusy('Fetching guest replies…');
    try {
      const after = Math.min(...siblings.map(s => s.portal?.cursor || 0));
      const data = await pull({ portal: { ...portal, cursor: after } }, '', apiFetch);
      if (!data.events.length) { notify('No new replies since the last sync.'); setBusy(''); return; }
      const total = { rsvp: 0, added: 0, checkins: 0, requests: 0, photos: 0 };
      const apply = s => saveOther(s.id, d => {
        const sum = applyInbox(d, data.events, d.id === primary.id);
        for (const k in total) total[k] += sum[k];
        d.portal.cursor = data.cursor;
      }, 'Guest replies from the portal');
      for (const s of siblings) if (s.id !== plan.id) apply(s);
      apply(plan);
      notify([total.rsvp && count(total.rsvp, 'RSVP change'), total.added && count(total.added, 'family member') + ' added',
        total.checkins && count(total.checkins, 'check-in'), total.requests && count(total.requests, 'seat request'),
        total.photos && count(total.photos, 'photo')].filter(Boolean).join(' · ') || 'Replies were already up to date.');
    } catch (e) { notify(e.message); }
    setBusy('');
  }

  const people = useMemo(() => plan.guests.filter(g => ({
    pending: g.rsvp === 'pending', all: true, unsent: !g.nudgedAt, nophone: !phoneDigits(g.phone) })[filter]), [plan, filter]);
  const markSent = g => annotate(d => { d.guests.find(x => x.id === g.id).nudgedAt = new Date().toISOString(); });

  useEffect(() => {
    let live = true;
    if (!origin) return;
    Promise.all(plan.guests.filter(g => g.portalToken && g.rsvp !== 'declined').slice(0, 300)
      .map(async g => [g.id, await QRCode.toDataURL(guestUrl(origin, g, portal?.key), { margin: 1, width: 220, color: { dark: '#4f151d' } })]))
      .then(rows => live && setQr(Object.fromEntries(rows))).catch(() => {});
    return () => { live = false; };
  }, [plan.guests, origin]);

  function printCards() {
    const w = open('', '_blank', 'width=900,height=700');
    if (!w) { notify('Allow pop-ups to print QR cards.'); return; }
    const cards = plan.guests.filter(g => qr[g.id]).map(g => `<div class="c"><img src="${qr[g.id]}" alt=""><b>${g.name.replace(/[<&]/g, '')}</b><small>Scan to find your seat</small></div>`).join('');
    w.document.write(`<!doctype html><title>QR cards · ${wedding.replace(/[<&]/g, '')}</title><style>body{font-family:Georgia,serif;margin:12mm}
      .g{display:grid;grid-template-columns:repeat(3,1fr);gap:6mm}.c{border:1px dashed #b88d5f;padding:5mm;text-align:center;break-inside:avoid}
      img{width:38mm;height:38mm}b{display:block;margin-top:2mm;color:#681a24}small{color:#806b5d}</style><div class="g">${cards}</div>`);
    w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
  }

  const requests = (primary.requests || []);
  const open_ = requests.filter(r => r.status === 'open');
  const photos = primary.photos || [];
  const at = seats(plan);
  const tableOf = id => at.get(plan.assignments[id])?.t.name || 'Not seated';
  const byTable = useMemo(() => {
    const m = new Map();
    for (const p of photos) { const k = tableOf(p.guestId); m.set(k, [...(m.get(k) || []), p]); }
    return [...m];
  }, [photos, plan]);

  function approve(r) {
    const target = requestTarget(plan, r.text, r.guestId);
    const from = plan.guests.find(g => g.id === r.guestId);
    if (!target || !from || target.id === from.id) { notify('Could not find who they want to sit with. Add a rule in Rules instead.'); return; }
    const conflict = requestConflict(plan, from.id, target.id);
    if (conflict) { notify(conflict); return; }
    if (from.rsvp !== 'confirmed' || target.rsvp !== 'confirmed') { notify('Both guests must be confirmed for this function.'); return; }
    command('add_constraint', { rule: { type: 'together', guests: [from.id, target.id], mandatory: false, text: 'Request · ' + from.name + ' with ' + target.name } })
      .then(ok => ok && saveOther(primary.id, d => { d.requests.find(x => x.id === r.id).status = 'approved'; }, 'Approved seat request'));
  }
  const setRequest = (r, status) => saveOther(primary.id, d => { d.requests.find(x => x.id === r.id).status = status; }, 'Seat request ' + status);
  const hide = p => saveOther(primary.id, d => { const x = d.photos.find(y => y.id === p.id); x.hidden = !x.hidden; }, 'Photo visibility');

  return <div className="fit-desk ft">
    <section className="ft-wide">
      <div className="ft-head"><div><h2>Guest portal</h2>
        <p>Each guest gets a private link to RSVP for every function, see their table, check in at the venue, ask for a seat and share photos.</p></div>
        <div className="ft-row ft-noprint">
          <button className="fit-desk-primary" disabled={!!busy || !online || !plan.guests.length} onClick={publishAll}>{portal?.publishedAt ? 'Update guest links' : 'Publish guest links'}</button>
          <button disabled={!!busy || !online || !portal?.publishedAt} onClick={sync}>Sync replies</button>
        </div></div>
      {busy && <p role="status">{busy}</p>}
      <div className="ft-stats">
        <div>Links ready<b>{linked}/{plan.guests.length}</b></div>
        <div className={plan.guests.some(g => g.rsvp === 'pending') ? 'warn' : 'good'}>Waiting for reply<b>{plan.guests.filter(g => g.rsvp === 'pending').length}</b></div>
        <div className="good">Confirmed<b>{plan.guests.filter(g => g.rsvp === 'confirmed').length}</b></div>
        <div>Open seat requests<b>{open_.length}</b></div>
        <div>Photos<b>{photos.length}</b></div>
      </div>
      <p className="muted">{portal?.publishedAt ? 'Last published ' + new Date(portal.publishedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) + '. Publish again after seating changes so guests see their latest table.' : 'Not published yet. Publishing shares names, tables and tablemates only; never notes, phone numbers or rules.'}</p>
      <details><summary>Link address and staff link</summary>
        <label>Address guests open (use your computer’s network address so phones on the same Wi-Fi can reach it)
          <input value={origin} onChange={e => setOrigin(e.target.value.trim())} placeholder="http://192.168.1.20:3000" /></label>
        {portal?.staff && <div className="ft-row"><span className="muted">Caterer and staff view:</span>
          <a className="ft-link" href={staffUrl(origin, { portal })} target="_blank" rel="noreferrer">Open staff page</a>
          <button onClick={() => navigator.clipboard?.writeText(staffUrl(origin, { portal })).then(() => notify('Staff link copied.'))}>Copy link</button></div>}
      </details>
    </section>

    <section>
      <div className="ft-head"><h2>WhatsApp invitations</h2>
        <label>Message language<select value={msgLang} onChange={e => setMsgLang(e.target.value)}>
          {Object.entries(uiLanguages).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label></div>
      <p>Opens WhatsApp with the message ready. Nothing is sent until you press send there.</p>
      <div className="ft-tabs" role="group" aria-label="Show guests">{Object.entries(filters).map(([k, v]) =>
        <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>{v}</button>)}</div>
      {!portal?.publishedAt && <p className="fit-desk-note">Publish guest links first so each message carries the guest’s RSVP link.</p>}
      {people.length ? <ul className="ft-list">{people.slice(0, 200).map(g => {
        const link = g.portalToken ? guestUrl(origin, g, portal?.key) : origin;
        const text = inviteText(msgLang, g, wedding, link, g.nudgedAt && g.rsvp === 'pending' ? 'nudgeMessage' : 'inviteMessage');
        return <li key={g.id}><span><b>{g.name}</b><small>{[g.family, g.phone || 'No phone', g.nudgedAt && 'Messaged ' + new Date(g.nudgedAt).toLocaleDateString()].filter(Boolean).join(' · ')}</small></span>
          <span className={'ft-chip ' + ({ confirmed: 'ok', declined: 'bad', pending: 'wait' })[g.rsvp]}>{g.rsvp}</span>
          <div className="ft-actions">
            <a className="ft-link wa" href={whatsapp(g.phone, text)} target="_blank" rel="noreferrer" onClick={() => markSent(g)}>
              {g.nudgedAt && g.rsvp === 'pending' ? 'Send reminder' : 'WhatsApp'}</a>
            {g.portalToken && <button onClick={() => navigator.clipboard?.writeText(link).then(() => notify('Link copied for ' + g.name + '.'))}>Copy link</button>}
          </div></li>;
      })}</ul> : <p className="ft-empty">No guests in this list.</p>}
    </section>

    <section>
      <div className="ft-head"><h2>QR seat cards</h2>
        <button className="ft-noprint" disabled={!Object.keys(qr).length} onClick={printCards}>Print QR cards</button></div>
      <p>Guests scan the card on their invitation or at the entrance to see their table and a map from the door.</p>
      {Object.keys(qr).length ? <div className="ft-qr-grid">{plan.guests.filter(g => qr[g.id]).slice(0, 24).map(g =>
        <a key={g.id} className="ft-qr" href={guestUrl(origin, g, portal?.key)} target="_blank" rel="noreferrer">
          <img src={qr[g.id]} alt={'QR code for ' + g.name} /><b>{g.name}</b><small>{tableOf(g.id)}</small></a>)}</div>
        : <p className="ft-empty">Publish guest links to create QR codes.</p>}
      {Object.keys(qr).length > 24 && <p className="muted">Showing 24 of {Object.keys(qr).length}. Print includes everyone.</p>}
    </section>

    <section>
      <h2>Seat requests</h2>
      <p>Guests can ask for a seat from their link. Approving adds a preference, so the next arrangement tries to honour it.</p>
      {requests.length ? <ul className="ft-list">{requests.slice().reverse().map(r => {
        const target = requestTarget(plan, r.text, r.guestId);
        const conflict = target && requestConflict(plan, r.guestId, target.id);
        return <li key={r.id} className={r.status !== 'open' ? 'done' : ''}><span><b>{r.name}</b> “{r.text}”
          <small>{new Date(r.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}{target ? ' · matches ' + target.name : ''}{conflict ? ' · ⚠ ' + conflict : ''}</small></span>
          {r.status === 'open' ? <div className="ft-actions">
            <button className="fit-desk-primary" disabled={!!conflict || !target} onClick={() => approve(r)}>Approve</button>
            <button onClick={() => setRequest(r, 'declined')}>Decline</button></div>
            : <span className={'ft-chip ' + (r.status === 'approved' ? 'ok' : 'bad')}>{r.status}</span>}</li>;
      })}</ul> : <p className="ft-empty">No requests yet. They appear here after you sync replies.</p>}
    </section>

    <section className="ft-wide">
      <h2>Photo album</h2>
      <p>Photos guests shared, grouped by where they sat. Hidden photos stay out of the album you share.</p>
      {byTable.length ? byTable.map(([table, list]) => <div key={table}><h3>{table} · {list.length}</h3>
        <div className="ft-gallery">{list.map(p => <figure key={p.id} className={p.hidden ? 'hidden' : ''}>
          <a href={photoUrl({ portal }, p.file)} target="_blank" rel="noreferrer"><img src={photoUrl({ portal }, p.file)} alt={p.caption || 'Photo from ' + p.name} loading="lazy" /></a>
          <figcaption>{p.name}{p.caption ? ' · ' + p.caption : ''}</figcaption>
          <button onClick={() => hide(p)}>{p.hidden ? 'Show' : 'Hide'}</button></figure>)}</div></div>)
        : <p className="ft-empty">No photos yet. Guests upload from their link during the event.</p>}
    </section>
  </div>;
}
