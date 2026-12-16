'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { venueModel } from './venue-model.mjs';
import { colourModes, hallColours, guestCard, tableCard, searchGuests, walkingRoute, routeLength } from './hall-model.mjs';
import { createHall, webglAvailable } from './hall-renderer';
import './hall.css';

const viewNames = { overview: 'Overview', top: 'Top', stage: 'Stage', entrance: 'Entrance' };

function save(url, name) {
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  if (url.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(url), 2000);
}
const fileName = s => (s || 'hall').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase() || 'hall';

// The finished chart as a room. `guest` limits it to one person's seat for the guest page.
export default function Hall3D({ plan, title = plan.name, mode: startMode = 'family', checkIn, guest, onClose, full: startFull = false }) {
  const host = useRef(null), hall = useRef(null), camera = useRef(null);
  const [mode, setMode] = useState(startMode);
  const [selected, setSelected] = useState(guest ? { type: 'guest', id: guest.id } : null);
  const [hover, setHover] = useState(null);
  const [query, setQuery] = useState('');
  const [focusFilter, setFocusFilter] = useState(null);
  const [touring, setTouring] = useState(false);
  const [recording, setRecording] = useState(false);
  const [names, setNames] = useState(true);
  const [full, setFull] = useState(startFull);
  const [legendOpen, setLegendOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [walk, setWalk] = useState(null);
  const [note, setNote] = useState('');
  const [again, setAgain] = useState(0);

  const model = useMemo(() => ({ ...venueModel(plan), backdrop: plan.venue?.backdrop }), [plan]);
  const colours = useMemo(() => guest
    ? { colour: new Map(plan.guests.map(g => [g.id, g.id === guest.id ? '#c2456e' : '#cbbfb1'])), legend: [], keys: new Map() }
    : hallColours(plan, mode), [plan, mode, guest]);
  const selectedRef = useRef(selected); selectedRef.current = selected;

  // Build the scene once per plan; keep the camera and the selection across rebuilds.
  useEffect(() => {
    if (!webglAvailable()) { setFailed(true); return; }
    try {
      hall.current = createHall(host.current, {
        model, title, colours: colours.colour, camera: camera.current, quiet: !!guest,
        onPick: hit => { if (!guest) setSelected(hit); },
        onHover: setHover,
        onTourEnd: () => { setTouring(false); setRecording(false); }
      });
      const s = selectedRef.current;
      if (camera.current && s?.type === 'guest') hall.current.focusGuest(s.id, { move: false });
      if (camera.current && s?.type === 'table') hall.current.focusTable(s.id, { move: false });
    } catch (e) { console.error(e); setFailed(true); }
    return () => { camera.current = hall.current?.cameraState(); hall.current?.dispose(); hall.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model]);
  useEffect(() => { hall.current?.setColours(colours.colour); }, [colours]);
  useEffect(() => { hall.current?.setNames(names); }, [names]);
  useEffect(() => {
    if (!focusFilter) { hall.current?.spotlight(null); return; }
    hall.current?.spotlight([...colours.keys].filter(([, k]) => focusFilter.includes(k)).map(([id]) => id));
  }, [focusFilter, colours]);

  // Fly to whatever was chosen: from the canvas, search, a list or the guest page.
  const chairOf = id => [...model.seats.values()].find(c => c.guest?.id === id);
  useEffect(() => {
    const h = hall.current;
    if (!h) return;
    setWalk(null);
    if (!selected) { h.clearFocus(); return; }
    if (selected.type === 'guest') {
      const c = chairOf(selected.id);
      if (!c) { h.clearFocus(); return; }
      if (guest) {
        const path = walkingRoute(model, [c.x, c.y]);
        h.focusGuest(selected.id, { route: path });
        setWalk(routeLength(path));
      } else h.focusGuest(selected.id);
    } else h.focusTable(selected.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.type, selected?.id, failed, again]);

  useEffect(() => {
    if (!full) return;
    const key = e => { if (e.key === 'Escape') { setFull(false); onClose?.(); } };
    document.addEventListener('keydown', key);
    document.body.classList.add('hall-lock');
    return () => { document.removeEventListener('keydown', key); document.body.classList.remove('hall-lock'); };
  }, [full, onClose]);

  const results = useMemo(() => searchGuests(plan, query), [plan, query]);
  const card = selected?.type === 'guest' && !guest ? guestCard(plan, selected.id) : null;
  const table = selected?.type === 'table' ? tableCard(plan, selected.id) : null;
  const hasStage = model.amenities.some(a => a.type === 'stage' && !a.hidden);
  const seated = [...model.seats.values()].filter(c => c.guest).length, chairs = model.seats.size;
  const arrived = [...model.seats.values()].filter(c => c.guest?.present).length;

  function showRoute() {
    const c = chairOf(selected.id);
    if (!c) return;
    const path = walkingRoute(model, [c.x, c.y]);
    hall.current?.showRoute(path, { frame: true });
    setWalk(routeLength(path));
  }
  function photo() {
    const url = hall.current?.photo();
    if (url) { save(url, fileName(title) + '-3d.png'); setNote('Picture saved.'); }
  }
  function tour() {
    if (touring) { hall.current?.stopTour(); setTouring(false); return; }
    setSelected(null); hall.current?.startTour(); setTouring(true);
  }
  function record() {
    setSelected(null);
    const ok = hall.current?.record((blob, ext) => {
      save(URL.createObjectURL(blob), fileName(title) + '-walkthrough.' + ext);
      setNote('Walk-through video saved. Share it on WhatsApp.');
    });
    if (ok) { setTouring(true); setRecording(true); setNote('Recording the walk-through… about 40 seconds.'); }
    else setNote('This browser cannot record video. Use “Walk-through” and your phone’s screen recorder.');
  }
  async function arrive(id) {
    const ok = await checkIn?.(id);
    if (ok !== false) setNote('Checked in.');
  }

  if (failed) return <section className="hall hall-fallback">
    <h2>3D hall</h2>
    <p>This device cannot show 3D graphics. Here is the seating as a list.</p>
    <ul>{model.tables.map(t => <li key={t.id}><b>{t.name}</b> · {t.chairs.filter(c => c.guest).map(c => c.guest.name).join(', ') || 'Empty'}</li>)}</ul>
    {onClose && <button onClick={onClose}>Close</button>}
  </section>;

  return <section className={'hall' + (full ? ' hall-full' : '') + (guest ? ' hall-guest' : '')} aria-label="3D hall">
    <div className="hall-bar">
      {!guest && <div className="hall-search">
        <input type="search" placeholder="Find a guest…" value={query} aria-label="Find a guest" onChange={e => setQuery(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && results[0]?.seated) { setSelected({ type: 'guest', id: results[0].id }); setQuery(''); } }} />
        {query && <ul className="hall-results" role="listbox">
          {results.length ? results.map(r => <li key={r.id}><button disabled={!r.seated} onClick={() => { setSelected({ type: 'guest', id: r.id }); setQuery(''); }}>
            {r.name}<small>{r.detail}</small></button></li>) : <li className="hall-none">No guest matches</li>}
        </ul>}
      </div>}
      <div className="hall-views" role="group" aria-label="Camera">
        {Object.entries(viewNames).map(([k, v]) => <button key={k} onClick={() => hall.current?.view(k)}>{k === 'stage' && !hasStage ? 'Front' : v}</button>)}
      </div>
      <div className="hall-actions">
        {!guest && <button onClick={tour} aria-pressed={touring && !recording}>{touring && !recording ? '■ Stop' : '▶ Walk-through'}</button>}
        {!guest && <button onClick={record} disabled={touring}>{recording ? '● Recording' : '● Record video'}</button>}
        <button onClick={photo}>Save picture</button>
        {!guest && <button onClick={() => setNames(!names)} aria-pressed={names}>Names</button>}
        <button onClick={() => { if (full && onClose) onClose(); else setFull(!full); }} aria-label={full ? 'Close full screen' : 'Full screen'}>{full ? '✕ Close' : '⤢ Full screen'}</button>
      </div>
    </div>
    {!guest && <div className="hall-modes" role="group" aria-label="Colour guests by">
      {Object.entries(colourModes).map(([k, v]) => <button key={k} aria-pressed={mode === k} onClick={() => { setMode(k); setFocusFilter(null); }}>{v}</button>)}
    </div>}
    <div className="hall-stage">
      <div ref={host} className="hall-host" />
      {!guest && <p className="hall-stats">{seated}/{chairs} seated · {model.tables.length} tables{arrived ? ' · ' + arrived + ' arrived' : ''}</p>}
      {hover && !touring && !guest && <div className="hall-hover" style={{ left: hover.x, top: hover.y }}>
        {hover.type === 'guest' ? plan.guests.find(g => g.id === hover.id)?.name : model.tables.find(t => t.id === hover.id)?.name}</div>}
      {!guest && colours.legend.length > 0 && <div className={'hall-legend' + (legendOpen ? ' open' : '')}>
        <button className="hall-legend-toggle" onClick={() => setLegendOpen(!legendOpen)} aria-expanded={legendOpen}>{colourModes[mode]} key</button>
        <ul>{colours.legend.map(r => {
          const keys = r.keys || [r.key], on = focusFilter && keys.every(k => focusFilter.includes(k));
          return <li key={r.key}><button aria-pressed={!!on} onClick={() => setFocusFilter(on ? null : keys)}>
            <i style={{ background: r.colour }} />{r.label}<b>{r.count}</b></button></li>;
        })}</ul>
        {focusFilter && <button className="hall-clear" onClick={() => setFocusFilter(null)}>Show everyone</button>}
      </div>}
      {touring && <p className="hall-touring">{recording ? '● Recording walk-through' : 'Walk-through'} · tap the hall to stop</p>}
      {note && <p className="hall-note" role="status" onAnimationEnd={() => setNote('')}>{note}</p>}

      {card && <aside className="hall-card" aria-label={card.name}>
        <button className="hall-x" onClick={() => setSelected(null)} aria-label="Close">✕</button>
        <h3>{card.name}</h3>
        {card.local && <p className="hall-local">{card.local}</p>}
        <p className="hall-seat">{card.table} · chair {card.chair}</p>
        <dl>{card.rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        {card.interests.length > 0 && <p className="hall-chips">{card.interests.map(x => <span key={x}>{x}</span>)}</p>}
        {walk != null && <p className="hall-walk">About {Math.round(walk)} m from the entrance · {Math.max(1, Math.round(walk / 1.1 / 6) * 6)} seconds on foot</p>}
        <div className="hall-buttons">
          <button onClick={showRoute}>Route from entrance</button>
          <button onClick={() => setSelected({ type: 'table', id: card.tableId })}>Whole table</button>
          {checkIn && !plan.guests.find(g => g.id === card.id)?.present && <button className="hall-primary" onClick={() => arrive(card.id)}>Check in</button>}
        </div>
      </aside>}

      {table && <aside className="hall-card" aria-label={table.name}>
        <button className="hall-x" onClick={() => setSelected(null)} aria-label="Close">✕</button>
        <h3>{table.name}</h3>
        <p className="hall-seat">{table.people.length} of {table.seats} seats taken{table.arrived ? ' · ' + table.arrived + ' arrived' : ''}{table.wave ? ' · dinner ' + table.wave : ''}</p>
        {table.mood != null && <p className={'hall-mood ' + (table.mood >= 75 ? 'good' : table.mood >= 50 ? 'ok' : 'low')}>Mood {table.mood}/100 · {table.reasons[0]}</p>}
        {table.meals.length > 0 && <p className="hall-chips">{table.meals.map(([k, n]) => <span key={k}>{n} {k}</span>)}</p>}
        <ol className="hall-people">{table.people.map(p => <li key={p.id}><button onClick={() => setSelected({ type: 'guest', id: p.id })}>
          <span>{p.chair}</span>{p.name}{p.arrived && <em>arrived</em>}</button></li>)}</ol>
        {table.topic && <p className="hall-topic">💬 {table.topic}</p>}
      </aside>}

      {guest && <aside className="hall-card hall-mine">
        <h3>{guest.table}</h3>
        <p className="hall-seat">{guest.chairLabel || 'Chair'} {guest.chair}</p>
        {walk != null && <p className="hall-walk">{guest.follow || 'Follow the glowing path from the entrance'} · {Math.round(walk)} m</p>}
        <div className="hall-buttons"><button onClick={() => setAgain(n => n + 1)}>{guest.again || 'Show my seat again'}</button></div>
      </aside>}
    </div>
    {!guest && <p className="hall-help">Drag to look around · scroll or pinch to zoom · tap a guest or table for details</p>}
  </section>;
}
