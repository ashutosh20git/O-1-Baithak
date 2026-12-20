'use client';

import { useEffect, useMemo, useState } from 'react';
import { apiFetch } from './Session';
import QRCode from 'qrcode';
import { publish, pull, applyInbox, whatsapp, inviteText, guestUrl, staffUrl, photoUrl, phoneDigits, publishedView } from './portal.mjs';
import { seatText, familyText, familyContact, parseChat, instructionText, looksRelevant, inSenderWords } from './whatsapp.mjs';
import { post } from './RequirementsFlow';
import { requestTarget, requestConflict } from './extras.mjs';
import { uiLanguages } from './i18n-ui.mjs';
import { seats } from './operations.mjs';
import { count } from './text.mjs';
import './features.css';

const token = () => crypto.randomUUID().replaceAll('-', '').slice(0, 20);
const originKey = 'baithak-portal-origin';
const filters = { pending: 'Waiting for reply', all: 'Everyone', unsent: 'Not messaged yet', nophone: 'No phone number' };
const seatFilters = { seated: 'Seated guests', unsent: 'Seat not sent yet', nophone: 'No phone number' };
const needLabels = { wheelchair: 'wheelchair access', warmRequired: 'a warm seat', highchair: 'a highchair' };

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
  const [kind, setKind] = useState('invite');
  const [byFamily, setByFamily] = useState(false);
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
      const total = { rsvp: 0, added: 0, checkins: 0, requests: 0, photos: 0, needs: 0 };
      const apply = s => saveOther(s.id, d => {
        const sum = applyInbox(d, data.events, d.id === primary.id);
        for (const k in total) total[k] += sum[k];
        d.portal.cursor = data.cursor;
      }, 'Guest replies from the portal');
      for (const s of siblings) if (s.id !== plan.id) apply(s);
      apply(plan);
      notify([total.rsvp && count(total.rsvp, 'RSVP change'), total.added && count(total.added, 'family member') + ' added',
        total.checkins && count(total.checkins, 'check-in'), total.requests && count(total.requests, 'seat request'), total.needs && count(total.needs, 'stated need', 'stated needs') + ' to review',
        total.photos && count(total.photos, 'photo')].filter(Boolean).join(' · ') || 'Replies were already up to date.');
    } catch (e) { notify(e.message); }
    setBusy('');
  }

  // Seat messages use the approved seating only, the same revision guests see on their link.
  const view = useMemo(() => publishedView(plan), [plan]);
  const approvedSeats = useMemo(() => seats(view), [view]);
  const seatOf = g => { const s = !view.draft && approvedSeats.get(view.assignments?.[g.id]); return s ? { table: s.t.name, chair: s.c.label } : null; };
  const sentKey = kind === 'seat' ? 'seatSentAt' : 'nudgedAt';
  const people = useMemo(() => plan.guests.filter(g => kind === 'seat'
    ? g.rsvp === 'confirmed' && seatOf(g) && ({ seated: true, unsent: !g.seatSentAt, nophone: !phoneDigits(g.phone) })[filter]
    : ({ pending: g.rsvp === 'pending', all: true, unsent: !g.nudgedAt, nophone: !phoneDigits(g.phone) })[filter]), [plan, filter, kind, view]);
  const markSent = list => annotate(d => { const now = new Date().toISOString(); for (const g of list) d.guests.find(x => x.id === g.id)[sentKey] = now; });
  const linkOf = g => g.portalToken ? guestUrl(origin, g, portal?.key) : origin;
  const textFor = g => kind === 'seat' ? seatText(msgLang, g, wedding, seatOf(g), linkOf(g))
    : inviteText(msgLang, g, wedding, linkOf(g), g.nudgedAt && g.rsvp === 'pending' ? 'nudgeMessage' : 'inviteMessage');
  const families = useMemo(() => {
    const m = new Map();
    for (const g of people) { const k = g.family || '\u0000' + g.id; m.set(k, [...(m.get(k) || []), g]); }
    return [...m].map(([k, members]) => ({ family: k.startsWith('\u0000') ? '' : k, members }));
  }, [people]);
  function chooseKind(k) { setKind(k); setFilter(k === 'seat' ? 'seated' : 'pending'); }

  // ---- WhatsApp chat reader: paste or export a chat, choose messages, review what they ask for.
  const [chat, setChat] = useState('');
  const [skip, setSkip] = useState(null);
  const [reading, setReading] = useState(false);
  const [found, setFound] = useState(null);
  const messages = useMemo(() => parseChat(chat).slice(-400).map(m => ({ ...m, read: inSenderWords(m, plan.guests) })), [chat, plan.guests]);
  const skipped = skip || new Set(messages.map((m, i) => looksRelevant(m.read) ? null : i).filter(i => i != null));
  const toggle = i => { const next = new Set(skipped); next.has(i) ? next.delete(i) : next.add(i); setSkip(next); };
  async function loadChat(file) {
    if (!file) return;
    if (file.size > 5_000_000) { notify('Export the chat without media and try again.'); return; }
    setChat(await file.text()); setSkip(null); setFound(null);
  }
  async function readChat() {
    const chosen = messages.filter((_, i) => !skipped.has(i)).map(m => ({ ...m, text: m.read }));
    const { text, dropped } = instructionText(chosen);
    if (!text) { notify('Choose at least one message to read.'); return; }
    setReading(true); setFound(null);
    try {
      const config = await post('interpret', { action: 'config' });
      if (config.shares !== false && !confirm('Share these messages, guest names, families and table labels with ' + config.provider + '?')) return;
      const local = config.provider === 'local';
      let result = await post('interpret', { requirements: text, interpretationProvider: config.provider,
        guests: plan.guests.map(({ id, name, family, side, relation, type, role, wheelchair, warmRequired, aliases }) => local
          ? { id, name, family, side, relation, type, role, wheelchair, warmRequired, aliases } : { id, name, family }),
        tables: plan.tables.map(({ id, name, xMetres, yMetres, headTable }) => local ? { id, name, xMetres, yMetres, headTable } : { id, name }),
        ...(local ? { amenities: (plan.amenities || []).map(({ id, name, type, xMetres, yMetres }) => ({ id, name, type, xMetres, yMetres })),
          venue: plan.venue, rules: (plan.rules || []).map(({ id, type, guests, others, tableId, mandatory }) => ({ id, type, guests, others, tableId, mandatory })) } : {}) });
      for (let i = 0; result.job && i < 70; i++) { await new Promise(r => setTimeout(r, 2000)); result = await post('interpret', { action: 'poll', job: result.job }); }
      if (result.status === 'unavailable' || result.error) throw new Error(result.message || result.error || 'The messages could not be read.');
      setFound({ ...result, dropped, done: {} });
    } catch (e) { notify(e.message); }
    finally { setReading(false); }
  }
  const nameOf = id => plan.guests.find(g => g.id === id)?.name || id;
  const proposals = found ? [
    ...(found.guestUpdates || []).map((u, i) => ({ key: 'u' + i, label: nameOf(u.guestId) + (u.rsvp === 'confirmed' ? ' is coming' : ' is not coming'),
      run: () => command('update_guest', { guestId: u.guestId, changes: { rsvp: u.rsvp } }) })),
    ...(found.guestNeeds || []).map((n, i) => ({ key: 'n' + i, label: nameOf(n.guestId) + ' needs ' +
      Object.entries(n).filter(([k, v]) => k !== 'guestId' && v).map(([k]) => needLabels[k] || k).join(' and '),
      run: () => command('update_guest', { guestId: n.guestId, changes: Object.fromEntries(Object.entries(n).filter(([k]) => k !== 'guestId')) }) })),
    ...(found.rules || []).map((r, i) => ({ key: 'r' + i, label: (r.mandatory === false ? 'Preference: ' : 'Rule: ') + (r.text || r.type),
      run: () => command('add_constraint', { rule: { ...r, source: 'WhatsApp' } }) })),
    ...(found.edits || []).filter(e => e.op === 'remove' && e.ruleId).map((e, i) => ({ key: 'e' + i,
      label: 'Remove rule: ' + ((plan.rules || []).find(r => r.id === e.ruleId)?.text || e.type), run: () => command('remove_constraint', { ruleId: e.ruleId }) })),
  ] : [];
  async function applyOne(p) { const ok = await p.run(); if (ok !== false) setFound(f => ({ ...f, done: { ...f.done, [p.key]: true } })); }
  async function applyAll() { for (const p of proposals) if (!found.done[p.key]) await applyOne(p); }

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

  function approveNeeds(r) {
    command('update_guest', { guestId: r.guestId, changes: r.needs })
      .then(ok => ok !== false && saveOther(primary.id, d => { d.requests.find(x => x.id === r.id).status = 'approved'; }, 'Approved guest needs'));
  }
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
      <div className="ft-head"><h2>WhatsApp messages</h2>
        <label>Message language<select value={msgLang} onChange={e => setMsgLang(e.target.value)}>
          {Object.entries(uiLanguages).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label></div>
      <p>Opens WhatsApp on your phone or computer with the message ready. Nothing is sent until you press send there. No WhatsApp Business account is needed.</p>
      <div className="ft-tabs" role="group" aria-label="Message">
        <button aria-pressed={kind === 'invite'} onClick={() => chooseKind('invite')}>Invitation or reminder</button>
        <button aria-pressed={kind === 'seat'} onClick={() => chooseKind('seat')}>Seat details</button></div>
      <div className="ft-row">
        <div className="ft-tabs" role="group" aria-label="Show guests">{Object.entries(kind === 'seat' ? seatFilters : filters).map(([k, v]) =>
          <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>{v}</button>)}</div>
        <label className="ft-check"><input type="checkbox" checked={byFamily} onChange={e => setByFamily(e.target.checked)} /> One message per family</label></div>
      {!portal?.publishedAt && <p className="fit-desk-note">Publish guest links first so each message carries the guest’s personal link.</p>}
      {kind === 'seat' && view.draft && <p className="fit-desk-note">Approve the seating in Review first. Seat messages only use approved seats.</p>}
      {byFamily ? (families.length ? <ul className="ft-list">{families.slice(0, 200).map(({ family, members }) => {
        const contact = familyContact(members) || members[0];
        const text = members.length > 1 && family
          ? familyText(msgLang, family, wedding, members.map(m => ({ name: m.name, link: m.portalToken ? linkOf(m) : '', ...(kind === 'seat' ? seatOf(m) : {}) })), kind)
          : textFor(members[0]);
        return <li key={family || members[0].id}><span><b>{family || members[0].name}</b>
          <small>{[count(members.length, 'person', 'people'), contact.phone ? 'to ' + contact.name + ' · ' + contact.phone : 'No phone in this family',
            members.every(m => m[sentKey]) && 'Messaged'].filter(Boolean).join(' · ')}</small></span>
          <div className="ft-actions">
            <a className="ft-link wa" href={whatsapp(contact.phone, text)} target="_blank" rel="noreferrer" onClick={() => markSent(members)}>WhatsApp</a>
            <button onClick={() => navigator.clipboard?.writeText(text).then(() => notify('Message copied for ' + (family || members[0].name) + '.'))}>Copy message</button>
          </div></li>;
      })}</ul> : <p className="ft-empty">No guests in this list.</p>)
      : people.length ? <ul className="ft-list">{people.slice(0, 200).map(g => {
        const text = textFor(g);
        const seat = kind === 'seat' && seatOf(g);
        return <li key={g.id}><span><b>{g.name}</b><small>{[g.family, seat && seat.table + (seat.chair ? ', chair ' + seat.chair : ''), g.phone || 'No phone',
          g[sentKey] && 'Messaged ' + new Date(g[sentKey]).toLocaleDateString()].filter(Boolean).join(' · ')}</small></span>
          {kind !== 'seat' && <span className={'ft-chip ' + ({ confirmed: 'ok', declined: 'bad', pending: 'wait' })[g.rsvp]}>{g.rsvp}</span>}
          <div className="ft-actions">
            <a className="ft-link wa" href={whatsapp(g.phone, text)} target="_blank" rel="noreferrer" onClick={() => markSent([g])}>
              {kind === 'seat' ? 'Send seat' : g.nudgedAt && g.rsvp === 'pending' ? 'Send reminder' : 'WhatsApp'}</a>
            {g.portalToken && <button onClick={() => navigator.clipboard?.writeText(linkOf(g)).then(() => notify('Link copied for ' + g.name + '.'))}>Copy link</button>}
          </div></li>;
      })}</ul> : <p className="ft-empty">{kind === 'seat' ? 'No approved seats to send yet.' : 'No guests in this list.'}</p>}
    </section>

    <section>
      <h2>Read WhatsApp messages</h2>
      <p>Paste messages from a family group, or export the chat (More → Export chat → Without media) and choose the file. Baithak reads the messages about seats, RSVPs, meals and needs, and shows what it understood. Nothing changes until you apply it.</p>
      <label className="ft-file">Chat export (.txt)<input type="file" accept=".txt,text/plain" onChange={e => loadChat(e.target.files?.[0])} /></label>
      <label>Or paste messages<textarea rows={4} value={chat} maxLength={2_000_000} onChange={e => { setChat(e.target.value); setSkip(null); setFound(null); }}
        placeholder={'[7:15 pm, 20/12/2026] Riya Sharma: I need a warm seat\n[7:16 pm, 20/12/2026] Nitin Sharma: We are coming'} /></label>
      {messages.length > 0 && <>
        <p className="muted">{count(messages.length, 'message')} found · {count(messages.length - skipped.size, 'message')} chosen. Everyday chat is left unticked; tick anything it missed.</p>
        <ul className="ft-list ft-chat">{messages.map((m, i) => <li key={i}>
          <label className="ft-check"><input type="checkbox" checked={!skipped.has(i)} onChange={() => toggle(i)} />
            <span>{m.sender && <b>{m.sender} </b>}{m.text}{m.read !== m.text && <small>Read as: {m.read}</small>}</span></label></li>)}</ul>
        <button className="fit-desk-primary" disabled={reading || messages.length === skipped.size} onClick={readChat}>{reading ? 'Reading…' : 'Read chosen messages'}</button>
      </>}
      {found && <div className="ft-found" role="status">
        {found.dropped > 0 && <p className="fit-desk-note">{count(found.dropped, 'message')} did not fit and were not read. Choose fewer messages.</p>}
        {proposals.length ? <><h3>Ready to apply</h3><ul className="ft-list">{proposals.map(p => <li key={p.key} className={found.done[p.key] ? 'done' : ''}>
          <span>{p.label}</span>
          {found.done[p.key] ? <span className="ft-chip ok">applied</span> : <button className="fit-desk-primary" onClick={() => applyOne(p)}>Apply</button>}</li>)}</ul>
          {proposals.some(p => !found.done[p.key]) && <button onClick={applyAll}>Apply all</button>}</> : <p className="ft-empty">No seating changes found in these messages.</p>}
        {(found.unresolved?.length > 0 || found.conflicts?.length > 0) && <><h3>Needs your answer</h3>
          <ul className="ft-questions">{found.unresolved.map((u, i) => <li key={i}>{u}</li>)}</ul></>}
        {found.notes?.length > 0 && <ul className="ft-questions">{found.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
      </div>}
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
      <h2>Seat requests and needs</h2>
      <p>Guests can ask for a seat or tell you their needs from their link. Approving a seat request adds a preference; approving needs updates the guest, so the next arrangement honours them.</p>
      {requests.length ? <ul className="ft-list">{requests.slice().reverse().map(r => {
        if (r.kind === 'needs') {
          const asked = Object.keys(r.needs || {}).map(k => needLabels[k] || k);
          return <li key={r.id} className={r.status !== 'open' ? 'done' : ''}><span><b>{r.name}</b> {asked.length ? 'asks for ' + asked.join(' and ') : 'wrote about their needs'}{r.text ? ' · “' + r.text + '”' : ''}
            <small>{new Date(r.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })} · from their guest link</small></span>
            {r.status === 'open' ? <div className="ft-actions">
              {asked.length > 0 && <button className="fit-desk-primary" onClick={() => approveNeeds(r)}>Add to guest</button>}
              <button onClick={() => setRequest(r, asked.length ? 'declined' : 'noted')}>{asked.length ? 'Decline' : 'Mark read'}</button></div>
              : <span className={'ft-chip ' + (r.status === 'approved' || r.status === 'noted' ? 'ok' : 'bad')}>{r.status}</span>}</li>;
        }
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
