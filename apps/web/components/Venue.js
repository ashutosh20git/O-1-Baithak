'use client';

import { useEffect, useRef, useState } from 'react';
import { drawVenue } from './venue-renderer';

function download(scene) {
  const rows = [['Table','Chair','Guest','Heater','Fan','Wheelchair space']];
  scene.tables.forEach(t => t.chairs.forEach((c,j) =>
    rows.push([t.name,j+1,c.name || (c.unnamed ? 'Unnamed' : 'Available'),t.heater,t.fan,c.wheelchair])));
  const cell = x => '"' + String(x).replace(/^([\s]*[=+@-])/, "'$1").replaceAll('"','""') + '"';
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob(['\uFEFF',rows.map(row => row.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
  link.download = 'baithak-seating.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export default function Venue({ scene }) {
  const host = useRef(null);
  const renderer = useRef(null);
  const [fallback,setFallback] = useState(false);
  const [selected,setSelected] = useState(0);
  const [search,setSearch] = useState('');
  useEffect(() => {
    try { renderer.current = drawVenue(host.current,scene,setSelected); }
    catch { setFallback(true); }
    return () => { renderer.current?.dispose(); renderer.current = null; };
  }, [scene]);
  useEffect(() => { renderer.current?.mark(selected); }, [selected]);
  const table = scene.tables[selected];
  const query = search.trim().toLowerCase();
  const matches = scene.tables.filter((t,i) => String(i+1) === query ||
    t.chairs.some(c => c.name?.toLowerCase().includes(query)));
  const flags = t => [t.heater && 'Heater',t.fan && 'Fan',t.chairs.some(c => c.wheelchair) && 'Wheelchair space'].filter(Boolean).join(' · ');
  const unnamed = scene.tables.flatMap(t => t.chairs).filter(c => c.unnamed).length;
  function choose(i) {
    setSelected(i);
    setSearch('');
    renderer.current?.focus(i);
  }
  return <section className="venue" aria-label="Your seating preview">
    <div className="venue-stage">
      <div className="venue-title">
        <div><h1>Your seating plan</h1>
          <small>{scene.count} places · {scene.tables.length} tables · {unnamed} unnamed</small></div>
        <button onClick={() => download(scene)}>Save CSV ↓</button>
      </div>
      <div ref={host} className="venue-host">
        {fallback && <div className="venue-grid" style={{gridTemplateColumns: 'repeat('+scene.columns+', minmax(66px,1fr))'}}>
          {scene.tables.map((t,i) => <button key={t.id} aria-pressed={i===selected} onClick={() => choose(i)}>
            {i+1}<small>{flags(t)}</small></button>)}
        </div>}
      </div>
      <div className="venue-tools">{fallback ? 'Table map · WebGL unavailable' : <>
        <span>Drag to orbit · Pinch or scroll to zoom</span>
        <button onClick={() => renderer.current?.reset(true)}>Top view</button>
        <button onClick={() => renderer.current?.reset()}>Reset</button>
        <button onClick={() => choose(selected)}>Focus</button>
      </>}</div>
    </div>
    <aside className="venue-info">
      <input type="search" placeholder="Find a guest or table number" aria-label="Find guest or table" value={search} onChange={e => setSearch(e.target.value)} />
      {query && <div className="venue-results">{matches.length ? matches.map(t =>
        <button key={t.id} onClick={() => choose(scene.tables.indexOf(t))}>{t.name} {t.chairs.filter(c => c.name?.toLowerCase().includes(query)).map(c=>c.name).join(', ')}</button>) : 'No matches'}</div>}
      <div className="table-nav"><button aria-label="Previous table" disabled={!selected} onClick={() => choose(selected-1)}>‹</button>
        <h2>{table.name}</h2>
        <button aria-label="Next table" disabled={selected === scene.tables.length-1} onClick={() => choose(selected+1)}>›</button></div>
      <small>{flags(table) || 'No equipment marked'}</small>
      <ol>{table.chairs.map(c => <li key={c.id}>{c.name || (c.unnamed ? 'Unnamed' : 'Available')}{c.wheelchair && ' · ♿'}</li>)}</ol>
      <details><summary>Seating details</summary>
        <p>{table.chairs.length} chairs per table. Front row starts at table 1. The view is schematic.</p>
        {['heater','fan'].map(k => <p key={k}>{k === 'heater' ? 'Heated tables' : 'Tables with fans'} · {scene.tables.flatMap((t,i)=> t[k] ? [i+1] : []).join(', ') || 'None'}</p>)}
        {scene.summary.map((rule,i) => <p key={i}>{rule}</p>)}
      </details>
    </aside>
  </section>;
}
