'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { venueModel } from './venue-model.mjs';
import { validate } from './operations.mjs';
import {
  colourModes, hallColours, guestCard, tableCard, searchGuests, walkingRoute, routeLength, previewMove, hallProblems, problemTables,
  seatSight, careSeats, liveStatus, directions, stepText, decorOf, compareLayouts
} from './hall-model.mjs';
import { createHall, webglAvailable } from './hall-renderer';
import { MovePreview, ProblemsPanel, WaitingPanel, DecorPanel, ComparePanel, PrintPack } from './HallPanels';
import './hall.css';

const noCheckpoints = [];
const viewNames = { overview: 'Overview', top: 'Top', stage: 'Stage', entrance: 'Entrance' };
const levelColour = { high: '#d0453a', medium: '#e0952b', low: '#c9b23a' };

function save(url, name) {
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  if (url.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(url), 2000);
}
const fileName = s => (s || 'hall').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase() || 'hall';
const clockNow = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
const toMinutes = s => { const [h, m] = String(s).split(':').map(Number); return h * 60 + (m || 0); };
// Only furniture and the room decide when the scene is rebuilt; seat changes update in place.
const layoutOf = plan => JSON.stringify([plan.venue?.widthMetres, plan.venue?.heightMetres, plan.venue?.decor, plan.venue?.backdrop?.src?.length, plan.venue?.backdrop?.opacity,
  plan.tables.map(t => [t.id, t.name, t.shape, t.xMetres, t.yMetres, t.widthMetres, t.heightMetres, t.rotation, t.chairs.map(c => [c.id, c.label, c.localXMetres, c.localYMetres, c.wheelchair])]),
  (plan.amenities || []).map(a => [a.id, a.type, a.name, a.xMetres, a.yMetres, a.widthMetres, a.heightMetres, a.rotation, a.hidden])]);

// The finished chart as a room.
// onCommand: edit seats and decor (Venue tab). live: event-day view. guest: one person's seat for the guest page.
export default function Hall3D({ plan, title = plan.name, mode: startMode = 'family', checkIn, guest, onClose, full: startFull = false,
  onCommand, issues: givenIssues, checkpoints = noCheckpoints, live = false }) {
  const host = useRef(null), otherHost = useRef(null), hall = useRef(null), other = useRef(null), camera = useRef(null);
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
  const [steps, setSteps] = useState(null);
  const [note, setNote] = useState('');
  const [again, setAgain] = useState(0);
  const [built, setBuilt] = useState(0);
  const [panel, setPanel] = useState(null);
  const [editing, setEditing] = useState(false);
  const [moving, setMoving] = useState(null);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState(null);
  const [showProblems, setShowProblems] = useState(!!onCommand);
  const [problemAt, setProblemAt] = useState(-1);
  const [seeing, setSeeing] = useState(null);
  const [decorLocal, setDecorLocal] = useState(null);
  const [compareName, setCompareName] = useState(null);
  const [printing, setPrinting] = useState(false);
  const [clock, setClock] = useState(clockNow);
  const [clockOverride, setClockOverride] = useState('');

  const decor = useMemo(() => decorLocal || decorOf(plan.venue), [decorLocal, plan.venue]);
  const model = useMemo(() => ({ ...venueModel(plan), backdrop: plan.venue?.backdrop, decor }), [plan, decor]);
  const layoutKey = useMemo(() => layoutOf(plan) + JSON.stringify(decor), [plan, decor]);
  const colours = useMemo(() => guest
    ? { colour: new Map(plan.guests.map(g => [g.id, g.id === guest.id ? '#c2456e' : (guest.family || []).some(f => f.id === g.id) ? '#2f6db0' : '#cbbfb1'])), legend: [], keys: new Map() }
    : hallColours(plan, mode), [plan, mode, guest]);
  const issues = useMemo(() => guest || live ? [] : givenIssues || validate(plan), [plan, givenIssues, guest, live]);
  const problems = useMemo(() => guest || live ? { list: [], elsewhere: [] } : hallProblems(plan, issues), [plan, issues, guest, live]);
  const status = useMemo(() => live ? liveStatus(plan, clockOverride ? toMinutes(clockOverride) : clock) : null, [plan, live, clock, clockOverride]);
  const versions = useMemo(() => {
    const list = checkpoints.filter(c => c?.plan?.tables).map(c => ({ name: c.name, plan: c.plan }));
    if (plan.approvedSnapshot && Object.keys(plan.approved || {}).length) list.unshift({ name: 'Approved seating', plan: { ...plan, assignments: plan.approved } });
    return list;
  }, [checkpoints, plan]);
  const compare = versions.find(v => v.name === compareName) || null;
  const diff = useMemo(() => compare ? compareLayouts(plan, compare.plan) : null, [plan, compare]);
  const care = useMemo(() => guest ? [] : careSeats(plan), [plan, guest]);
  const waiting = useMemo(() => onCommand ? plan.guests.filter(g => g.rsvp === 'confirmed' && !plan.assignments?.[g.id]).sort((a, b) => a.name.localeCompare(b.name)) : [], [plan, onCommand]);

  // The hall's callbacks are set once per build, so they read the newest state through refs.
  const live$ = useRef({});
  live$.current = { plan, model, moving, guest, onCommand };
  const chairOf = useCallback(id => [...live$.current.model.seats.values()].find(c => c.guest?.id === id), []);

  // Build the scene when the room changes; keep the camera and the selection across rebuilds.
  useEffect(() => {
    if (!webglAvailable()) { setFailed(true); return; }
    try {
      hall.current = createHall(host.current, {
        model, title, colours: colours.colour, camera: camera.current, quiet: !!guest,
        onPick: hit => handlers.current.pick(hit),
        onHover: hit => handlers.current.hover(hit),
        onTourEnd: () => { setTouring(false); setRecording(false); },
        onCamera: state => other.current?.setCamera(state),
        canDrop: (g, c) => previewMove(live$.current.plan, g, c).ok ? 'ok' : 'bad',
        onDrop: (g, c) => handlers.current.drop(g, c)
      });
      hall.current.setNames(names);
      hall.current.setEditing(editing);
      const s = selectedRef.current;
      if (camera.current && s?.type === 'guest') hall.current.focusGuest(s.id, { move: false });
      if (camera.current && s?.type === 'table') hall.current.focusTable(s.id, { move: false });
      setBuilt(n => n + 1);
    } catch (e) { console.error(e); setFailed(true); }
    return () => { camera.current = hall.current?.cameraState(); hall.current?.dispose(); hall.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutKey]);
  const selectedRef = useRef(selected); selectedRef.current = selected;

  // Seats changed (a move, a check-in, an undo): update the figures without rebuilding.
  useEffect(() => {
    const h = hall.current;
    if (!h) return;
    h.setSeating(model);
    const s = selectedRef.current;
    if (s?.type === 'guest' && !seeing) h.focusGuest(s.id, { move: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model]);
  useEffect(() => { hall.current?.setColours(colours.colour); }, [colours, built]);
  useEffect(() => { hall.current?.setNames(names); }, [names]);
  useEffect(() => { hall.current?.setEditing(editing); if (!editing) { setMoving(null); setPreview(null); } }, [editing]);
  useEffect(() => {
    const ids = focusFilter ? [...colours.keys].filter(([, k]) => focusFilter.includes(k)).map(([id]) => id) : compare && diff?.movedIds.length ? diff.movedIds : null;
    hall.current?.spotlight(ids);
    other.current?.spotlight(ids);
  }, [focusFilter, colours, built, compare, diff]);

  // Rings and badges: the event day's dinner waves and empty tables, or the problems to fix.
  useEffect(() => {
    const h = hall.current;
    if (!h) return;
    if (status) {
      const rings = [], badges = new Map();
      for (const t of status.tables) {
        if (t.wave?.state === 'now') { rings.push({ tableId: t.id, colour: '#e0a526', pulse: true }); badges.set(t.id, { text: 'Eating', cls: 'now' }); }
        else if (t.wave?.state === 'next') { rings.push({ tableId: t.id, colour: '#8a5fb5' }); badges.set(t.id, { text: 'Next', cls: 'next' }); }
        // A table nobody has reached matters once its food is coming; before that it is just early.
        else if (t.empty && t.wave?.state !== 'later') { rings.push({ tableId: t.id, colour: '#9a8f86' }); badges.set(t.id, { text: 'Empty', cls: 'empty' }); }
      }
      h.setRings(rings); h.setBadges(badges); h.setMarks([]);
    } else if (showProblems && problems.list.length) {
      const at = problemTables(problems.list);
      h.setRings([...at].map(([tableId, p]) => ({ tableId, colour: levelColour[p.level] })));
      h.setBadges(new Map([...at].map(([tableId, p]) => [tableId, { text: String(p.count), cls: p.level }])));
      h.setMarks(problems.list.filter(p => p.kind !== 'rule' && p.kind !== 'mood').flatMap(p => p.guestIds.map(guestId => ({ guestId, colour: levelColour[p.level] }))));
    } else { h.setRings([]); h.setBadges(new Map()); h.setMarks([]); }
  }, [status, problems, showProblems, built, model]);

  // Keep what the camera looks at in the space that panels and cards leave free.
  useEffect(() => {
    const h = hall.current, stage = host.current?.closest('.hall-stage');
    if (!h || !stage || compare) { h?.setInsets({}); return; }
    const box = stage.getBoundingClientRect(), wide = box.width > 740;
    const inset = { left: 0, right: 0, top: 0, bottom: 0 };
    for (const el of stage.querySelectorAll(':scope > .hall-panel, :scope > .hall-card, :scope > .hall-sight')) {
      const r = el.getBoundingClientRect();
      if (!r.width || getComputedStyle(el).display === 'none') continue;
      if (wide && el.classList.contains('hall-panel')) inset.left = Math.max(inset.left, r.right - box.left);
      else if (wide && el.classList.contains('hall-card')) inset.right = Math.max(inset.right, box.right - r.left);
      else inset.bottom = Math.max(inset.bottom, box.bottom - r.top);
    }
    h.setInsets(inset);
  });

  // Live clock for the event day.
  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => setClock(clockNow()), 30000);
    return () => clearInterval(id);
  }, [live]);

  // The second hall for comparing layouts, with the camera kept in step.
  useEffect(() => {
    if (!compare || !otherHost.current || failed) return;
    const m = { ...venueModel(compare.plan), decor: decorOf(compare.plan.venue) };
    other.current = createHall(otherHost.current, {
      model: m, title: compare.name, colours: hallColours(compare.plan, mode).colour, camera: hall.current?.cameraState(),
      onCamera: state => hall.current?.setCamera(state),
      onPick: hit => { if (hit?.type === 'guest') setSelected({ type: 'guest', id: hit.id }); }
    });
    other.current.setNames(names);
    if (diff?.movedIds.length) other.current.spotlight(diff.movedIds);
    return () => { other.current?.dispose(); other.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compare?.name, compare?.plan, layoutKey, failed]);
  useEffect(() => { if (compare) other.current?.setColours(hallColours(compare.plan, mode).colour); }, [mode, compare]);

  // Fly to whatever was chosen: from the canvas, search, a list or the guest page.
  useEffect(() => {
    const h = hall.current;
    if (!h) return;
    setWalk(null); setSteps(null);
    if (!selected) { h.clearFocus(); return; }
    if (selected.type === 'guest') {
      const c = chairOf(selected.id);
      if (!c) { h.clearFocus(); return; }
      if (guest && selected.id === guest.id) {
        const path = walkingRoute(model, [c.x, c.y]);
        h.focusGuest(selected.id, { route: path });
        setWalk(routeLength(path)); setSteps(directions(model, path, c.id));
      } else h.focusGuest(selected.id);
      other.current?.focusGuest(selected.id, { move: false });
    } else h.focusTable(selected.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.type, selected?.id, failed, again, built]);

  useEffect(() => {
    const key = e => {
      if (e.key !== 'Escape') return;
      if (preview || moving) { setPreview(null); setMoving(null); hall.current?.markChair(null); return; }
      if (seeing) { leaveSeat(); return; }
      if (printing) return;
      if (full) { setFull(false); onClose?.(); }
    };
    document.addEventListener('keydown', key);
    if (full) document.body.classList.add('hall-lock');
    return () => { document.removeEventListener('keydown', key); if (full) document.body.classList.remove('hall-lock'); };
  });

  // ---------- Handlers the hall calls ----------
  const handlers = useRef({});
  const verdicts = useRef(new Map());
  useEffect(() => { verdicts.current = new Map(); }, [plan, moving]);
  handlers.current = {
    pick(hit) {
      if (guest) return;
      if (moving) {
        if (!hit?.chairId) return;
        const p = previewMove(plan, moving, hit.chairId);
        if (!p.same) setPreview(p);
        return;
      }
      setSelected(hit ? { type: hit.type, id: hit.id } : null);
    },
    hover(hit) {
      setHover(hit);
      if (!moving) return;
      const chair = hit?.chairId;
      if (!chair || chair === chairOf(moving)?.id) { hall.current?.markChair(null); return; }
      if (!verdicts.current.has(chair)) verdicts.current.set(chair, previewMove(plan, moving, chair).ok);
      hall.current?.markChair(chair, verdicts.current.get(chair) ? '#1f9d6b' : '#d0453a');
    },
    async drop(g, c) {
      const p = previewMove(live$.current.plan, g, c);
      if (p.same) return;
      if (!p.ok) { setPreview(p); setSelected({ type: 'guest', id: g }); return; }
      await commit(p);
    }
  };
  async function commit(p) {
    if (!onCommand) return;
    setBusy(true);
    const ok = await onCommand(p.command, p.args);
    setBusy(false); setPreview(null); setMoving(null); hall.current?.markChair(null);
    if (ok === false) return;
    const moods = p.moods.filter(m => m.before != null && m.after != null && m.before !== m.after).map(m => m.name + ' ' + m.before + '→' + m.after);
    setToast({ text: p.summary.replace(/^Move /, 'Moved ').replace(/^Swap /, 'Swapped ') + '.' + (moods.length ? ' Mood: ' + moods.join(', ') + '.' : ''), notes: p.notes, at: Date.now() });
    setSelected({ type: 'guest', id: p.guest.id });
  }
  async function unseat(id) {
    const g = plan.guests.find(x => x.id === id);
    const ok = await onCommand?.('unseat_guest', { guestId: id });
    if (ok !== false) { setToast({ text: g.name + ' is back on the waiting list.', at: Date.now() }); setSelected(null); }
  }
  async function undo() { setToast(null); await onCommand?.('undo'); }
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 9000);
    return () => clearTimeout(id);
  }, [toast]);

  function goProblem(i) {
    const p = problems.list[i];
    if (!p) return;
    setProblemAt(i);
    leaveSeat(false);
    setSelected(p.guestIds.length === 1 ? { type: 'guest', id: p.guestIds[0] } : { type: 'table', id: p.tableId });
  }

  // ---------- Seat view ----------
  function lookFrom(id, careIndex = null) {
    const c = chairOf(id);
    if (!c || !hall.current) return;
    const sight = seatSight(model, c.id);
    setSeeing({ guestId: id, name: plan.guests.find(g => g.id === id)?.name || '', sight, careIndex });
    setPanel(null);
    hall.current.seatView(sight, id);
  }
  function leaveSeat(refocus = true) {
    if (!seeing) return;
    hall.current?.leaveSeatView();
    setSeeing(null);
    if (refocus) { if (selectedRef.current) setAgain(n => n + 1); else hall.current?.view('overview'); }
  }

  function showRoute() {
    const c = chairOf(selected.id);
    if (!c) return;
    const path = walkingRoute(model, [c.x, c.y]);
    hall.current?.showRoute(path, { frame: true });
    setWalk(routeLength(path)); setSteps(directions(model, path, c.id));
  }
  function photo() {
    const url = hall.current?.photo();
    if (url) { save(url, fileName(title) + '-3d.png'); setNote('Picture saved.'); }
  }
  const canShare = typeof navigator !== 'undefined' && !!navigator.canShare && (() => { try { return navigator.canShare({ files: [new File([''], 'a.png', { type: 'image/png' })] }); } catch { return false; } })();
  async function share() {
    const url = hall.current?.photo();
    if (!url) return;
    const blob = await (await fetch(url)).blob();
    const file = new File([blob], fileName(title) + '.png', { type: 'image/png' });
    try { await navigator.share({ files: [file], title }); }
    catch (e) { if (e?.name !== 'AbortError') { save(url, file.name); setNote('Picture saved.'); } }
  }
  function tour() {
    if (touring) { hall.current?.stopTour(); setTouring(false); return; }
    leaveSeat(false); setSelected(null); hall.current?.startTour(); setTouring(true);
  }
  function record() {
    leaveSeat(false); setSelected(null);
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
  function changeDecor(next) {
    if (onCommand) { onCommand('update_venue', { changes: { decor: next } }); setDecorLocal(null); }
    else setDecorLocal(next);
  }
  const togglePanel = name => { leaveSeat(false); setPanel(p => p === name ? null : name); };

  const results = useMemo(() => searchGuests(plan, query), [plan, query]);
  const card = selected?.type === 'guest' && !guest ? guestCard(plan, selected.id) : null;
  const table = selected?.type === 'table' ? tableCard(plan, selected.id) : null;
  const hasStage = model.amenities.some(a => a.type === 'stage' && !a.hidden);
  const seated = [...model.seats.values()].filter(c => c.guest).length, chairs = model.seats.size;
  const arrived = [...model.seats.values()].filter(c => c.guest?.present).length;
  const pinned = id => !!plan.guests.find(g => g.id === id)?.pin;
  const guestProblems = id => problems.list.filter(p => p.guestIds.includes(id));
  const tableProblems = id => problems.list.filter(p => p.tableId === id && !p.guestIds.length && p.kind !== 'mood');
  const movingName = moving && plan.guests.find(g => g.id === moving)?.name;
  const say = s => guest?.say ? guest.say(s) : stepText(s);

  if (failed) return <section className="hall hall-fallback">
    <h2>3D hall</h2>
    <p>This device cannot show 3D graphics. Here is the seating as a list.</p>
    <ul>{model.tables.map(t => <li key={t.id}><b>{t.name}</b> · {t.chairs.filter(c => c.guest).map(c => c.guest.name).join(', ') || 'Empty'}</li>)}</ul>
    {onClose && <button onClick={onClose}>Close</button>}
  </section>;

  const steplist = steps && <ol className="hall-steps">{steps.map((s, i) => <li key={i} className={s.kind}>{say(s)}</li>)}</ol>;

  return <section className={'hall' + (full ? ' hall-full' : '') + (guest ? ' hall-guest' : '') + (editing ? ' hall-editing' : '')} aria-label="3D hall">
    <div className="hall-bar">
      {!guest && <div className="hall-search">
        <input type="search" placeholder="Find a guest…" value={query} aria-label="Find a guest" onChange={e => setQuery(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && results[0]?.seated) { setSelected({ type: 'guest', id: results[0].id }); setQuery(''); } }} />
        {query && <ul className="hall-results" role="listbox">
          {results.length ? results.map(r => <li key={r.id}><button disabled={!r.seated && !moving} onClick={() => {
            if (!r.seated && onCommand && editing) { setMoving(r.id); setQuery(''); return; }
            leaveSeat(false); setMoving(null); setPreview(null); hall.current?.markChair(null); setSelected({ type: 'guest', id: r.id }); setQuery('');
          }}>{r.name}<small>{r.detail}</small></button></li>) : <li className="hall-none">No guest matches</li>}
        </ul>}
      </div>}
      <div className="hall-views" role="group" aria-label="Camera">
        {Object.entries(viewNames).map(([k, v]) => <button key={k} onClick={() => { setSeeing(null); hall.current?.view(k); }}>{k === 'stage' && !hasStage ? 'Front' : v}</button>)}
      </div>
      <div className="hall-actions">
        {!guest && <button onClick={tour} aria-pressed={touring && !recording}>{touring && !recording ? '■ Stop' : '▶ Walk-through'}</button>}
        {!guest && <button onClick={record} disabled={touring}>{recording ? '● Recording' : '● Record video'}</button>}
        <button onClick={photo}>{guest?.words?.save || 'Save picture'}</button>
        {canShare && <button onClick={share}>{guest?.words?.share || 'Share'}</button>}
        {!guest && <button onClick={() => setNames(!names)} aria-pressed={names}>Names</button>}
        <button onClick={() => { if (full && onClose) onClose(); else setFull(!full); }} aria-label={full ? 'Close full screen' : 'Full screen'}>{full ? '✕ ' + (guest?.words?.close || 'Close') : '⤢ Full screen'}</button>
      </div>
    </div>
    {!guest && <div className="hall-tools" role="group" aria-label="Room tools">
      {onCommand && <button aria-pressed={editing} onClick={() => { setEditing(!editing); setPanel(!editing ? 'edit' : null); }}>✎ {editing ? 'Done editing' : 'Edit seats'}</button>}
      {!live && <button aria-pressed={panel === 'problems'} onClick={() => togglePanel('problems')} className={problems.list.some(p => p.level === 'high') ? 'hall-alert' : ''}>
        ⚠ Problems <b>{problems.list.length}</b></button>}
      {care.length > 0 && <button aria-pressed={seeing?.careIndex != null} onClick={() => seeing?.careIndex != null ? leaveSeat() : lookFrom(care[0], 0)}>👁 Check care seats <b>{care.length}</b></button>}
      <button aria-pressed={panel === 'decor'} onClick={() => togglePanel('decor')}>🎨 Decor</button>
      {!live && <button aria-pressed={panel === 'compare' || !!compare} onClick={() => togglePanel('compare')}>⇆ Compare</button>}
      <button onClick={() => { leaveSeat(false); setPrinting(true); }}>🖨 Print pack</button>
    </div>}
    {!guest && <div className="hall-modes" role="group" aria-label="Colour guests by">
      {Object.entries(colourModes).map(([k, v]) => <button key={k} aria-pressed={mode === k} onClick={() => { setMode(k); setFocusFilter(null); }}>{v}</button>)}
    </div>}
    {status && <div className="hall-live" role="status">
      <span><b>{status.arrived}</b> arrived · {status.expected} expected</span>
      {status.banner && <span className="hall-wave">🍽 {status.banner}</span>}
      {status.empty.length > 0 && <span className="hall-empty">{status.empty.length} {status.empty.length === 1 ? 'table has' : 'tables have'} nobody yet</span>}
      <label>Time <input type="time" value={clockOverride || String(Math.floor(clock / 60)).padStart(2, '0') + ':' + String(clock % 60).padStart(2, '0')}
        onChange={e => setClockOverride(e.target.value)} /></label>
      {clockOverride && <button onClick={() => setClockOverride('')}>Now</button>}
    </div>}
    <div className={'hall-stage' + (compare ? ' split' : '')}>
      <div className="hall-pane">
        <div ref={host} className="hall-host" />
        {compare && <p className="hall-pane-name">Now</p>}
      </div>
      {compare && <div className="hall-pane">
        <div ref={otherHost} className="hall-host" />
        <p className="hall-pane-name">{compare.name}</p>
      </div>}
      {!guest && !compare && <p className="hall-stats">{seated}/{chairs} seated · {model.tables.length} tables{arrived ? ' · ' + arrived + ' arrived' : ''}</p>}
      {hover && !touring && !guest && !moving && <div className="hall-hover" style={{ left: hover.x, top: hover.y }}>
        {hover.type === 'guest' ? plan.guests.find(g => g.id === hover.id)?.name : model.tables.find(t => t.id === hover.id)?.name}</div>}
      {!guest && !panel && !seeing && !compare && colours.legend.length > 0 && <div className={'hall-legend' + (legendOpen ? ' open' : '')}>
        <button className="hall-legend-toggle" onClick={() => setLegendOpen(!legendOpen)} aria-expanded={legendOpen}>{colourModes[mode]} key</button>
        <ul>{colours.legend.map(r => {
          const keys = r.keys || [r.key], on = focusFilter && keys.every(k => focusFilter.includes(k));
          return <li key={r.key}><button aria-pressed={!!on} onClick={() => setFocusFilter(on ? null : keys)}>
            <i style={{ background: r.colour }} />{r.label}<b>{r.count}</b></button></li>;
        })}</ul>
        {focusFilter && <button className="hall-clear" onClick={() => setFocusFilter(null)}>Show everyone</button>}
      </div>}
      {touring && <p className="hall-touring">{recording ? '● Recording walk-through' : 'Walk-through'} · tap the hall to stop</p>}
      {moving && !preview && <p className="hall-touring hall-moving">Tap a chair for {movingName} · <button onClick={() => { setMoving(null); hall.current?.markChair(null); }}>Cancel</button></p>}
      {note && <p className="hall-note" role="status" onAnimationEnd={() => setNote('')}>{note}</p>}
      {toast && <div className="hall-toast" role="status">
        <p>{toast.text}</p>{toast.notes?.length > 0 && <small>{toast.notes.join(' ')}</small>}
        <button onClick={undo}>Undo</button><button className="hall-x" onClick={() => setToast(null)} aria-label="Dismiss">✕</button>
      </div>}

      {panel === 'edit' && editing && <WaitingPanel waiting={waiting} moving={moving} onClose={() => setPanel(null)}
        onPick={id => { setMoving(id); setPreview(null); setSelected(null); }} />}
      {panel === 'problems' && <ProblemsPanel problems={problems} at={problemAt} onGo={goProblem} onClose={() => setPanel(null)} show={showProblems} setShow={setShowProblems} />}
      {panel === 'decor' && <DecorPanel decor={decor} saved={!!onCommand} onChange={changeDecor} onClose={() => setPanel(null)} />}
      {panel === 'compare' && <ComparePanel versions={versions} current={compareName} diff={diff} onClose={() => setPanel(null)}
        onPick={name => setCompareName(name)} onGuest={id => setSelected({ type: 'guest', id })} />}

      {seeing && <aside className={'hall-sight ' + seeing.sight.verdict} aria-label="View from the chair">
        <h3>{guest ? guest.words?.fromChair || 'The view from your chair' : 'From ' + seeing.name + '’s chair'}{seeing.careIndex != null && <small> · care seat {seeing.careIndex + 1} of {care.length}</small>}</h3>
        {(!guest || !guest.lang || guest.lang === 'en') && <p>{seeing.sight.text}.</p>}
        <p className="hall-tip">{guest?.words?.drag || 'Drag to look around'}.</p>
        <div className="hall-buttons">
          {seeing.careIndex != null && <button className="hall-primary" onClick={() => lookFrom(care[(seeing.careIndex + 1) % care.length], (seeing.careIndex + 1) % care.length)}>
            Next care seat →</button>}
          <button onClick={() => leaveSeat()}>{guest?.words?.back || 'Back to the room'}</button>
        </div>
      </aside>}

      {preview && !seeing && <MovePreview preview={preview} busy={busy} onConfirm={() => commit(preview)} onCancel={() => { if (preview.ok) setMoving(null); setPreview(null); hall.current?.markChair(null); }} />}

      {card && !preview && !seeing && !moving && <aside className="hall-card" aria-label={card.name}>
        <button className="hall-x" onClick={() => setSelected(null)} aria-label="Close">✕</button>
        <h3>{card.name}</h3>
        {card.local && <p className="hall-local">{card.local}</p>}
        <p className="hall-seat">{card.table} · chair {card.chair}{pinned(card.id) ? ' · locked' : ''}</p>
        {guestProblems(card.id).length > 0 && <ul className="hall-issues">{guestProblems(card.id).map(p => <li key={p.id} className={p.level}>{p.message}</li>)}</ul>}
        <dl>{card.rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        {card.interests.length > 0 && <p className="hall-chips">{card.interests.map(x => <span key={x}>{x}</span>)}</p>}
        {walk != null && <p className="hall-walk">About {Math.round(walk)} m from the entrance · {Math.max(1, Math.round(walk / 1.1 / 6) * 6)} seconds on foot</p>}
        {steplist}
        <div className="hall-buttons">
          {editing && !pinned(card.id) && <button className="hall-primary" onClick={() => setMoving(card.id)}>Move…</button>}
          {editing && !pinned(card.id) && <button onClick={() => unseat(card.id)}>Unseat</button>}
          <button onClick={showRoute}>{live ? 'Guide to seat' : 'Route from entrance'}</button>
          <button onClick={() => lookFrom(card.id)}>See from this seat</button>
          <button onClick={() => setSelected({ type: 'table', id: card.tableId })}>Whole table</button>
          {checkIn && !plan.guests.find(g => g.id === card.id)?.present && <button className="hall-primary" onClick={() => arrive(card.id)}>Check in</button>}
        </div>
      </aside>}

      {table && !preview && !seeing && <aside className="hall-card" aria-label={table.name}>
        <button className="hall-x" onClick={() => setSelected(null)} aria-label="Close">✕</button>
        <h3>{table.name}</h3>
        <p className="hall-seat">{table.people.length} of {table.seats} seats taken{table.arrived ? ' · ' + table.arrived + ' arrived' : ''}{table.wave ? ' · dinner ' + table.wave : ''}</p>
        {tableProblems(table.id).length > 0 && <ul className="hall-issues">{tableProblems(table.id).map(p => <li key={p.id} className={p.level}>{p.message}</li>)}</ul>}
        {table.mood != null && <p className={'hall-mood ' + (table.mood >= 75 ? 'good' : table.mood >= 50 ? 'ok' : 'low')}>Mood {table.mood}/100 · {table.reasons[0]}</p>}
        {table.meals.length > 0 && <p className="hall-chips">{table.meals.map(([k, n]) => <span key={k}>{n} {k}</span>)}</p>}
        <ol className="hall-people">{table.people.map(p => <li key={p.id}><button onClick={() => setSelected({ type: 'guest', id: p.id })}>
          <span>{p.chair}</span>{p.name}{p.arrived && <em>arrived</em>}{guestProblems(p.id).length > 0 && <em className="warn">!</em>}</button></li>)}</ol>
        {table.topic && <p className="hall-topic">💬 {table.topic}</p>}
      </aside>}

      {guest && !seeing && <aside className="hall-card hall-mine">
        <h3>{guest.table}</h3>
        <p className="hall-seat">{guest.chairLabel || 'Chair'} {guest.chair}</p>
        {walk != null && <p className="hall-walk">{guest.follow || 'Follow the glowing path from the entrance'} · {Math.round(walk)} m</p>}
        {steplist}
        {guest.family?.length > 0 && <><h4>{guest.words?.family || 'Your family here'}</h4>
          <ul className="hall-family">{guest.family.map(f => <li key={f.id}><button onClick={() => hall.current?.focusGuest(f.id)}>{f.name}<small>{f.table} · {f.chair}</small></button></li>)}</ul></>}
        <div className="hall-buttons">
          <button onClick={() => setAgain(n => n + 1)}>{guest.again || 'Show my seat again'}</button>
          <button onClick={() => lookFrom(guest.id)}>{guest.words?.seeFrom || 'See from my chair'}</button>
        </div>
      </aside>}
    </div>
    {!guest && <p className="hall-help">{editing ? 'Drag a guest to another chair · tap a guest, then Move · Esc cancels' : 'Drag to look around · scroll or pinch to zoom · tap a guest or table for details'}</p>}
    {printing && hall.current && <PrintPack plan={plan} title={title} hall={hall.current} onClose={() => setPrinting(false)} />}
  </section>;
}
