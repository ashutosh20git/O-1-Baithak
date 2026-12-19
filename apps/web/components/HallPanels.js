'use client';

// The side panels and cards of the 3D hall: move preview, problems, decor, compare and print.
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { decorOptions, printPack } from './hall-model.mjs';

const moodText = m => m.before == null && m.after == null ? null
  : <li key={m.tableId}>{m.name}: mood {m.before ?? '–'} → <b className={m.after == null ? '' : m.after > (m.before ?? 0) ? 'up' : m.after < (m.before ?? 0) ? 'down' : ''}>{m.after ?? '–'}</b></li>;

// What a move will do, before it happens.
export function MovePreview({ preview, onConfirm, onCancel, busy }) {
  return <aside className="hall-card hall-preview" aria-label="Move preview" role="dialog">
    <button className="hall-x" onClick={onCancel} aria-label="Cancel">✕</button>
    <h3>{preview.ok ? preview.summary : 'This move is not allowed'}</h3>
    <p className="hall-seat">{preview.from ? preview.from.table + ' · chair ' + preview.from.chair : 'Waiting list'} → {preview.to.table} · chair {preview.to.chair}</p>
    {preview.blocking.length > 0 && <ul className="hall-issues high">{preview.blocking.map(b => <li key={b}>{b}</li>)}</ul>}
    {preview.ok && <p className="hall-ok">✓ No seating rule is broken.</p>}
    {preview.moods.some(m => m.before != null || m.after != null) && <ul className="hall-moods">{preview.moods.map(moodText)}</ul>}
    {preview.notes.length > 0 && <ul className="hall-issues low">{preview.notes.map(n => <li key={n}>{n}</li>)}</ul>}
    <div className="hall-buttons">
      <button className="hall-primary" disabled={!preview.ok || busy} onClick={onConfirm}>{preview.command === 'swap_guests' ? 'Swap them' : 'Move here'}</button>
      <button onClick={onCancel}>{preview.ok ? 'Cancel' : 'Choose another chair'}</button>
    </div>
  </aside>;
}

const levelName = { high: 'Must fix', medium: 'Should fix', low: 'Worth a look' };
export function ProblemsPanel({ problems, at, onGo, onClose, show, setShow }) {
  const { list, elsewhere } = problems;
  return <aside className="hall-panel" aria-label="Problems in the room">
    <header><h3>Problems <small>{list.length}</small></h3><button className="hall-x" onClick={onClose} aria-label="Close">✕</button></header>
    <label className="hall-check"><input type="checkbox" checked={show} onChange={e => setShow(e.target.checked)} /> Show rings in the room</label>
    {!list.length && <p className="hall-ok">✓ Nothing to fix in the room.</p>}
    {list.length > 0 && <div className="hall-buttons"><button className="hall-primary" onClick={() => onGo((at + 1) % list.length)}>{at < 0 ? 'Go to the first problem' : 'Next problem →'}</button></div>}
    <ol className="hall-problems">{list.map((p, i) => <li key={p.id} className={p.level + (i === at ? ' on' : '')}>
      <button onClick={() => onGo(i)}><i>{levelName[p.level]}</i>{p.message}</button></li>)}</ol>
    {elsewhere.length > 0 && <><h4>Not tied to a table</h4><ul className="hall-issues low">{elsewhere.map(m => <li key={m}>{m}</li>)}</ul></>}
  </aside>;
}

export function WaitingPanel({ waiting, moving, onPick, onClose }) {
  const [q, setQ] = useState('');
  const shown = waiting.filter(g => g.name.toLowerCase().includes(q.trim().toLowerCase()));
  return <aside className="hall-panel" aria-label="Edit seats">
    <header><h3>Edit seats</h3><button className="hall-x" onClick={onClose} aria-label="Close">✕</button></header>
    <p className="hall-tip">Drag a guest onto another chair. A green ring means the move is fine; red means it breaks a rule. Or tap a guest and choose <b>Move</b>.</p>
    <h4>Waiting for a seat <small>{waiting.length}</small></h4>
    {waiting.length > 6 && <input type="search" placeholder="Filter…" value={q} onChange={e => setQ(e.target.value)} aria-label="Filter waiting guests" />}
    {waiting.length ? <ul className="hall-waiting">{shown.slice(0, 60).map(g => <li key={g.id}>
      <button aria-pressed={moving === g.id} onClick={() => onPick(g.id)}>{g.name}<small>{g.family || ''}</small></button></li>)}</ul>
      : <p className="hall-ok">✓ Every confirmed guest has a chair.</p>}
  </aside>;
}

export function DecorPanel({ decor, onChange, onClose, saved }) {
  const row = (key, title, render) => <fieldset key={key}><legend>{title}</legend>
    <div className="hall-swatches">{Object.entries(decorOptions[key]).map(([k, v]) => render(k, v))}</div></fieldset>;
  return <aside className="hall-panel" aria-label="Decor">
    <header><h3>Decor preview</h3><button className="hall-x" onClick={onClose} aria-label="Close">✕</button></header>
    {row('cloth', 'Tablecloth', (k, [name, hex]) => <button key={k} aria-pressed={decor.cloth === k} onClick={() => onChange({ ...decor, cloth: k })}>
      <i style={{ background: hex }} />{name}</button>)}
    {row('centre', 'Centrepiece', (k, name) => <button key={k} aria-pressed={decor.centre === k} onClick={() => onChange({ ...decor, centre: k })}>{name}</button>)}
    {row('light', 'Lighting', (k, name) => <button key={k} aria-pressed={decor.light === k} onClick={() => onChange({ ...decor, light: k })}>{name}</button>)}
    {row('floor', 'Floor', (k, name) => <button key={k} aria-pressed={decor.floor === k} onClick={() => onChange({ ...decor, floor: k })}>{name}</button>)}
    <p className="hall-tip">{saved ? 'Saved with this function, so the couple and the decorator see the same room.' : 'A preview on this screen only.'}</p>
  </aside>;
}

export function ComparePanel({ versions, current, onPick, onClose, diff, onGuest }) {
  return <aside className="hall-panel" aria-label="Compare layouts">
    <header><h3>Compare layouts</h3><button className="hall-x" onClick={onClose} aria-label="Close">✕</button></header>
    {!versions.length ? <p className="hall-tip">Save a checkpoint in the Venue tab’s history, or approve a seating, to compare with it here.</p> : <>
      <label className="hall-field">Compare now with
        <select value={current || ''} onChange={e => onPick(e.target.value || null)}>
          <option value="">Choose a version…</option>
          {versions.map(v => <option key={v.name} value={v.name}>{v.name}</option>)}
        </select></label>
      {current && <div className="hall-buttons"><button onClick={() => onPick(null)}>Stop comparing</button></div>}
      {diff && <>
        <dl className="hall-diff">
          <div><dt>Guests moved</dt><dd>{diff.moved.length}</dd></div>
          <div><dt>Average mood</dt><dd>{diff.mood[0] ?? '–'} now · {diff.mood[1] ?? '–'} then</dd></div>
          <div><dt>Issues</dt><dd>{diff.issues[0]} now · {diff.issues[1]} then</dd></div>
          <div><dt>Seated</dt><dd>{diff.seated[0]} now · {diff.seated[1]} then</dd></div>
          {diff.tablesChanged > 0 && <div><dt>Tables changed</dt><dd>{diff.tablesChanged}</dd></div>}
        </dl>
        {diff.moved.length > 0 && <><h4>Who moved</h4><ol className="hall-moved">{diff.moved.slice(0, 200).map(m => <li key={m.id}>
          <button onClick={() => onGuest(m.id)}><b>{m.name}</b><small>{m.then} → {m.now}</small></button></li>)}</ol></>}
      </>}
    </>}
  </aside>;
}

// A printable pack drawn from the room: a picture and list per table, and a top view for the caterer.
export function PrintPack({ plan, title, hall, onClose }) {
  const [kind, setKind] = useState('tables');
  const [pictures, setPictures] = useState(null);
  const [progress, setProgress] = useState(0);
  const pack = printPack(plan);
  useEffect(() => {
    document.body.classList.add('hall-printing');
    let stop = false;
    (async () => {
      const out = { top: '', tables: {} };
      await new Promise(r => requestAnimationFrame(r));
      out.top = hall.topPicture?.(1400) || '';
      for (const [i, t] of pack.tables.entries()) {
        if (stop) return;
        if (t.guests.length) out.tables[t.id] = hall.tablePicture?.(t.id, 840, 540) || '';
        setProgress(i + 1);
        // Give the page a frame between pictures so it stays responsive.
        await new Promise(r => setTimeout(r, 0));
      }
      if (!stop) setPictures(out);
    })();
    return () => { stop = true; document.body.classList.remove('hall-printing'); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const seated = pack.tables.filter(t => t.guests.length);
  return createPortal(<div className="hall-print" role="dialog" aria-label="Print pack">
    <div className="hall-print-bar">
      <h2>Print pack · {title}</h2>
      <div role="group" aria-label="What to print">
        <button aria-pressed={kind === 'tables'} onClick={() => setKind('tables')}>Table cards for staff</button>
        <button aria-pressed={kind === 'caterer'} onClick={() => setKind('caterer')}>Caterer sheet</button>
        <button aria-pressed={kind === 'venue'} onClick={() => setKind('venue')}>Venue manager</button>
      </div>
      <button className="hall-primary" disabled={!pictures} onClick={() => window.print()}>Print or save as PDF</button>
      <button onClick={onClose}>Close</button>
    </div>
    {!pictures ? <p className="hall-print-wait" role="status">Drawing the room… {progress} of {pack.tables.length} tables</p> : <div className="hall-print-pages">
      {kind === 'tables' && seated.map(t => <section key={t.id} className="hall-page hall-page-table">
        <header><h3>{t.name}</h3><p>{t.guests.length} of {t.seats} seats{t.wave ? ' · dinner wave ' + t.wave.number + ' at ' + t.wave.time : ''}</p></header>
        {pictures.tables[t.id] && <img src={pictures.tables[t.id]} alt={t.name + ' with its guests'} />}
        <table><thead><tr><th>Chair</th><th>Guest</th><th>Meal</th><th>Needs</th></tr></thead>
          <tbody>{t.guests.map(g => <tr key={g.chair + g.name}><td>{g.chair}</td><td>{g.name}{g.child ? ' (child)' : ''}</td><td>{g.meal}</td><td>{g.needs.join(', ')}</td></tr>)}</tbody></table>
        <p className="hall-page-foot">{t.meals.map(([k, n]) => n + ' ' + k).join(' · ')}</p>
      </section>)}
      {kind === 'caterer' && <section className="hall-page">
        <header><h3>Caterer sheet</h3><p>{pack.guests} plates · {pack.totals.map(([k, n]) => n + ' ' + k).join(' · ')}</p></header>
        {pictures.top && <img src={pictures.top} alt="Top view of the hall with table numbers" />}
        <table><thead><tr><th>Table</th><th>Plates</th><th>Meals</th><th>Children</th><th>Dinner</th></tr></thead>
          <tbody>{seated.map(t => <tr key={t.id}><td>{t.name}</td><td>{t.guests.length}</td><td>{t.meals.map(([k, n]) => n + ' ' + k).join(', ')}</td>
            <td>{t.children || ''}</td><td>{t.wave ? 'Wave ' + t.wave.number + ' · ' + t.wave.time : ''}</td></tr>)}</tbody></table>
        {pack.waves.length > 0 && <p className="hall-page-foot">{pack.waves.map(w => 'Wave ' + w.number + ' at ' + w.time + ': ' + w.count + ' plates').join(' · ')}</p>}
      </section>}
      {kind === 'venue' && <section className="hall-page">
        <header><h3>Room layout for the venue manager</h3><p>{plan.venue?.widthMetres || 30} × {plan.venue?.heightMetres || 20} m · {pack.tables.length} tables · {pack.guests} guests</p></header>
        {pictures.top && <img src={pictures.top} alt="Top view of the hall" />}
        <table><thead><tr><th>Table</th><th>Seats</th><th>Guests</th><th>Guests with care needs</th></tr></thead>
          <tbody>{pack.tables.map(t => <tr key={t.id}><td>{t.name}</td><td>{t.seats}</td><td>{t.guests.length}</td><td>{t.needs || ''}</td></tr>)}</tbody></table>
        <p className="hall-page-foot ft-noprint">For a moving walk-through, close this and use <b>Record video</b> in the 3D hall, then send the video to the venue.</p>
      </section>}
    </div>}
  </div>, document.body);
}
