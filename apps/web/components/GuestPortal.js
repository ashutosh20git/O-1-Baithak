'use client';

import { useEffect, useState, useCallback } from 'react';
import { translate, uiLanguages, saveLanguage } from './i18n-ui.mjs';
import dynamic from 'next/dynamic';
import { createPortal } from 'react-dom';

// The 3D room loads only when a guest asks for it.
const Hall = dynamic(() => import('./Hall3D'), { ssr: false });

// Build a plan the hall can draw: furniture, unnamed figures in taken chairs, and this guest.
// Everyone else is an unnamed figure, except the guest's own family, who are named where they sit.
function hallPlan(fn, me) {
  const guests = [], assignments = {}, kin = new Map((fn.family || []).map(f => [f.chairId, f]));
  for (const t of fn.hall.tables) for (const c of t.chairs) if (c.taken && c.id !== fn.chairId) {
    const id = (kin.has(c.id) ? 'f' : 'x') + c.id;
    guests.push({ id, name: kin.get(c.id)?.name || '', rsvp: 'confirmed' }); assignments[id] = c.id;
  }
  guests.push({ id: me.id, name: me.name, rsvp: 'confirmed' }); assignments[me.id] = fn.chairId;
  return { name: fn.fn, venue: { widthMetres: fn.width, heightMetres: fn.height, decor: fn.hall.decor || undefined },
    tables: fn.hall.tables, amenities: fn.hall.amenities, guests, assignments };
}
// Directions in the guest's language; room features keep the names the planner gave them.
function stepWords(t, lang) {
  const side = s => t(s === 'left' ? 'onLeft' : s === 'right' ? 'onRight' : 'ahead');
  return step => {
    if (step.kind === 'enter') return t('stepEnter', { name: lang === 'en' ? step.name.toLowerCase() : step.name });
    if (step.kind === 'turn') return t(step.walk > 1 ? 'stepTurnAfter' : 'stepTurn', { m: step.walk, side: t(step.side === 'left' ? 'turnLeft' : 'turnRight') });
    if (step.kind === 'pass') return t('stepPass', { name: lang === 'en' ? step.name.toLowerCase() : step.name, side: side(step.side) });
    return t('stepArrive', { table: step.table, side: side(step.side), chair: step.chair });
  };
}

function api(token, path = '') {
  const key = new URLSearchParams(location.search).get('w') || '';
  return (process.env.NEXT_PUBLIC_PORTAL_URL || '') + '/api/portal/guest/' + token + path + '?w=' + encodeURIComponent(key);
}
const queueKey = t => 'baithak-guest-queue-' + t;

async function send(token, path, body) {
  const res = await fetch(api(token, '/' + path), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Could not send.'), { status: res.status });
  return data;
}
// Replies made without signal wait on the phone and go out when it reconnects.
function queue(token, path, body) {
  const list = JSON.parse(localStorage.getItem(queueKey(token)) || '[]');
  list.push({ path, body });
  localStorage.setItem(queueKey(token), JSON.stringify(list.slice(-20)));
}
async function flush(token) {
  const list = JSON.parse(localStorage.getItem(queueKey(token)) || '[]');
  const left = [];
  for (const item of list) { try { await send(token, item.path, item.body); } catch (e) { if (!e.status) left.push(item); } }
  localStorage.setItem(queueKey(token), JSON.stringify(left));
  return list.length - left.length;
}

// Shrink a photo on the phone before upload.
function resize(file, max = 1600) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => reject(new Error('This file is not a photo.'));
    img.src = URL.createObjectURL(file);
  });
}

function RouteMap({ fn, t }) {
  const table = fn.tables.find(x => x.id === fn.tableId);
  if (!table || !fn.width || !fn.height) return null;
  const pad = 1.2, w = fn.width, h = fn.height;
  const door = fn.entrance || [0, h / 2];
  return <figure className="gp-map">
    <svg viewBox={`${-pad} ${-pad} ${w + pad * 2} ${h + pad * 2}`} role="img" aria-label={t('route')}>
      <rect x="0" y="0" width={w} height={h} rx=".6" className="gp-room" />
      {fn.tables.map(x => x.round
        ? <circle key={x.id} cx={x.at[0]} cy={x.at[1]} r=".9" className={x.id === table.id ? 'gp-mine' : 'gp-table'} />
        : <rect key={x.id} x={x.at[0] - 1.2} y={x.at[1] - .6} width="2.4" height="1.2" rx=".2" className={x.id === table.id ? 'gp-mine' : 'gp-table'} />)}
      <path d={`M${door[0]} ${door[1]} L${door[0]} ${table.at[1]} L${table.at[0]} ${table.at[1]}`} className="gp-path" />
      <circle cx={door[0]} cy={door[1]} r=".55" className="gp-door" />
      <text x={door[0]} y={door[1] - .9} className="gp-label" textAnchor="middle">Entrance</text>
      <text x={table.at[0]} y={table.at[1] - 1.3} className="gp-label gp-label-mine" textAnchor="middle">{table.name}</text>
    </svg>
    <figcaption>{t('route')}</figcaption>
  </figure>;
}

export default function GuestPortal() {
  const [token, setToken] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [lang, setLang] = useState('en');
  const [online, setOnline] = useState(true);
  const [note, setNote] = useState('');
  const [choice, setChoice] = useState({});
  const [meal, setMeal] = useState('');
  const [extra, setExtra] = useState([]);
  const [needs, setNeeds] = useState({});
  const [needsNote, setNeedsNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [hall, setHall] = useState(null);
  const t = (k, v) => translate(lang, k, v);

  const load = useCallback(async tok => {
    try {
      const res = await fetch(api(tok), { cache: 'no-store' });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      setData(body);
      setChoice(Object.fromEntries(body.functions.map(f => [f.id, f.rsvp === 'pending' ? '' : f.rsvp])));
      setMeal(body.guest.meal || '');
      setExtra(body.guest.extra || []);
      setNeeds(body.guest.needs || {});
      setNeedsNote(body.guest.needsNote || '');
      const stored = localStorage.getItem('baithak-ui-language');
      setLang(uiLanguages[stored] ? stored : body.wedding.lang || 'en');
      localStorage.setItem('baithak-guest-cache-' + tok, JSON.stringify(body));
    } catch (e) {
      const cached = localStorage.getItem('baithak-guest-cache-' + tok);
      if (cached) { setData(JSON.parse(cached)); setNote('offlineNote'); }
      else setError(e.message || 'notFound');
    }
  }, []);

  useEffect(() => {
    const tok = new URLSearchParams(location.search).get('t') || '';
    setToken(tok); setOnline(navigator.onLine);
    if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') navigator.serviceWorker.register('/sw.js').catch(() => {});
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(tok)) { setError('notFound'); return; }
    load(tok);
    const on = () => { setOnline(true); flush(tok).then(n => { if (n) { setNote('replySaved'); load(tok); } }); };
    const off = () => setOnline(false);
    addEventListener('online', on); addEventListener('offline', off);
    flush(tok);
    return () => { removeEventListener('online', on); removeEventListener('offline', off); };
  }, [load]);

  async function act(path, payload, ok) {
    // One ID per tap: a retry or an offline replay is recognised and stored once.
    // The tap time orders replies that arrive late, so an old queued answer never wins.
    const body = { ...payload, requestId: crypto.randomUUID(), clientAt: new Date().toISOString() };
    setBusy(true);
    try { await send(token, path, body); setNote(ok); await load(token); }
    catch (e) {
      if (!e.status) { queue(token, path, body); setNote('offlineNote'); }
      else setNote(e.message);
    }
    setBusy(false);
  }

  if (error) return <main className="gp"><div className="gp-card gp-center"><h1>बैठक</h1><p>{translate(lang, error === 'notFound' || /not valid/.test(error) ? 'notFound' : error)}</p></div></main>;
  if (!data) return <main className="gp"><div className="gp-card gp-center"><p>{t('loading')}</p></div></main>;
  const meals = ['veg', 'jain', 'swaminarayan', 'nonveg'];
  const answered = data.functions.every(f => choice[f.id]);

  return <main className="gp">
    <header className="gp-hero">
      <div className="gp-top"><span className="gp-mark">बैठक</span>
        <select aria-label="Language" value={lang} onChange={e => { setLang(e.target.value); saveLanguage(e.target.value); }}>
          {Object.entries(uiLanguages).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
      <p className="gp-welcome">{t('welcome')}, {data.guest.name.split(' ')[0]}</p>
      <h1>{data.wedding.name}</h1>
      {data.wedding.date && <p className="gp-date">{new Date(data.wedding.date + 'T12:00:00').toLocaleDateString(lang === 'en' ? 'en-IN' : lang + '-IN', { dateStyle: 'full' })}</p>}
    </header>
    {(!online || note) && <p className="gp-note" role="status">{!online ? t('offlineNote') : t(note)}</p>}

    {data.functions.map(fn => <section className="gp-card" key={fn.id}>
      <div className="gp-fn"><h2>{fn.fn}</h2><span className={'gp-status ' + fn.rsvp}>{fn.rsvp === 'confirmed' ? t('attending') : fn.rsvp === 'declined' ? t('notAttending') : '…'}</span></div>
      {fn.venue && <p className="gp-muted">{fn.venue}{fn.date ? ' · ' + fn.date : ''}</p>}
      {fn.rsvp === 'confirmed' && (fn.table ? <>
        <div className="gp-seat"><div><small>{t('yourSeat')}</small><b>{fn.table}</b></div>{fn.chair && <div><small>{t('chair')}</small><b>{fn.chair}</b></div>}
          {fn.dinner && <div><small>{t('dinnerAt')}</small><b>{fn.dinner}</b></div>}</div>
        {fn.mates.length > 0 && <p className="gp-mates"><small>{t('tablemates')}</small>{fn.mates.join(' · ')}</p>}
        <RouteMap fn={fn} t={t} />
        {fn.hall && fn.chairId && <button className="gp-secondary gp-3d" onClick={() => setHall(fn.id)}>{t('see3d')}</button>}
      </> : <p className="gp-muted">{t('notSeated')}</p>)}
      {fn.rsvp === 'confirmed' && (fn.checkedIn
        ? <p className="gp-ok">✓ {t('checkedIn')}</p>
        : <button className="gp-primary" disabled={busy} onClick={() => act('checkin', { fnId: fn.id }, 'checkedIn')}>{t('checkIn')}</button>)}
      {fn.schedule?.length > 0 && <details><summary>Schedule</summary><ul className="gp-schedule">{fn.schedule.map((s, i) => <li key={i}><b>{s.time}</b> {s.title}</li>)}</ul></details>}
    </section>)}

    <section className="gp-card">
      <h2>{t('rsvpTitle')}</h2>
      <form onSubmit={e => { e.preventDefault(); act('rsvp', { functions: choice, meal, extra: extra.filter(x => x.name.trim()), needs, needsNote: needsNote.trim() }, 'replySaved'); }}>
        {data.functions.map(fn => <fieldset key={fn.id} className="gp-choice"><legend>{fn.fn}</legend>
          {['confirmed', 'declined'].map(v => <label key={v} className={choice[fn.id] === v ? 'on' : ''}>
            <input type="radio" name={'fn-' + fn.id} value={v} checked={choice[fn.id] === v} onChange={() => setChoice({ ...choice, [fn.id]: v })} />
            {v === 'confirmed' ? t('attending') : t('notAttending')}</label>)}</fieldset>)}
        <label className="gp-field">{t('meal')}
          <select value={meals.includes(meal) ? meal : ''} onChange={e => setMeal(e.target.value)}>
            <option value="">—</option>{meals.map(m => <option key={m} value={m}>{t(m)}</option>)}</select></label>
        <fieldset className="gp-extra gp-needs"><legend>{t('yourNeeds')}</legend>
          {[['wheelchair', 'needWheelchair'], ['warm', 'needWarm'], ['highchair', 'needHighchair']].map(([k, label]) =>
            <label key={k} className="gp-inline"><input type="checkbox" checked={!!needs[k]} onChange={e => setNeeds({ ...needs, [k]: e.target.checked })} />{t(label)}</label>)}
          <input aria-label={t('needOther')} placeholder={t('needOther')} value={needsNote} maxLength={300} onChange={e => setNeedsNote(e.target.value)} />
        </fieldset>
        {data.guest.household.length > 0 && <p className="gp-muted">{data.guest.household.join(', ')}</p>}
        <fieldset className="gp-extra"><legend>{t('familyMembers')}</legend>
          {extra.map((x, i) => <div key={i} className="gp-row">
            <input aria-label={t('name')} placeholder={t('name')} value={x.name} maxLength={120} onChange={e => setExtra(extra.map((y, j) => j === i ? { ...y, name: e.target.value } : y))} />
            <label className="gp-inline"><input type="checkbox" checked={x.type === 'child'} onChange={e => setExtra(extra.map((y, j) => j === i ? { ...y, type: e.target.checked ? 'child' : 'adult' } : y))} />{t('child')}</label>
            <button type="button" aria-label="Remove" onClick={() => setExtra(extra.filter((_, j) => j !== i))}>×</button></div>)}
          {extra.length < 12 && <button type="button" className="gp-ghost" onClick={() => setExtra([...extra, { name: '', type: 'adult' }])}>+ {t('addPerson')}</button>}
        </fieldset>
        <button className="gp-primary" disabled={busy || !answered}>{t('sendReply')}</button>
      </form>
    </section>

    <section className="gp-card">
      <h2>{t('request')}</h2>
      <form onSubmit={e => { e.preventDefault(); const v = e.target.elements.text.value.trim(); if (v.length < 3) return; act('request', { text: v }, 'requestSent'); e.target.reset(); }}>
        <textarea name="text" rows={2} maxLength={400} placeholder={t('requestHint')} aria-label={t('request')} />
        <button className="gp-secondary" disabled={busy}>{t('sendRequest')}</button>
      </form>
    </section>

    <section className="gp-card">
      <h2>{t('photos')}</h2>
      <label className="gp-upload">{t('upload')}
        <input type="file" accept="image/*" multiple disabled={busy} onChange={async e => {
          const files = [...e.target.files].slice(0, 10);
          e.target.value = '';
          setBusy(true);
          try {
            for (const f of files) await send(token, 'photo', { image: await resize(f), fnId: data.functions.find(x => x.checkedIn)?.id || '' });
            setNote('uploaded');
          } catch (err) { setNote(err.message); }
          setBusy(false);
        }} /></label>
    </section>
    <footer className="gp-foot">Baithak · बैठक</footer>
    {hall && (() => {
      const fn = data.functions.find(f => f.id === hall);
      if (!fn?.hall) return null;
      return createPortal(<Hall plan={hallPlan(fn, { id: 'me', name: data.guest.name })} title={fn.fn + ' · ' + fn.table} full onClose={() => setHall(null)}
        guest={{ id: 'me', table: fn.table, chair: fn.chair, chairLabel: t('chair'), follow: t('follow3d'), lang,
          family: (fn.family || []).map(f => ({ id: 'f' + f.chairId, name: f.name, table: f.table, chair: f.chair })), say: stepWords(t, lang),
          words: { family: t('family3d'), seeFrom: t('seeFrom'), fromChair: t('fromChair'), drag: t('dragLook'), back: t('back3d'), share: t('sharePic'), save: t('savePic'), close: t('close') } }} />, document.body);
    })()}
  </main>;
}
