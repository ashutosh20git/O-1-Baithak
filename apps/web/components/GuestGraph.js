'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { diagram, filterPeople, graphIndex } from './graph-model.mjs';

const colors = { Guest: '#842d46', Family: '#15776f', RSVP: '#415d9a', Need: '#ab591e' };
const symbols = { Family: '⌂', Need: '+', confirmed: '✓', declined: '×', pending: '…' };
const identity = { x: 0, y: 0, scale: 1 };

function title(node) {
  return node.kind === 'Guest' ? node.name + ' · ' + node.id : node.name;
}

function Network({ layout, matches, selection, select, compact }) {
  const svg = useRef(null);
  const drag = useRef(null);
  const [camera, setCamera] = useState(identity);
  const [positions, setPositions] = useState({});
  const { width, height, nodes, edges } = layout;
  const points = new Map(nodes.map(n => [n.id, positions[n.id] || n]));
  const selected = selection.guest || selection;
  const active = edge => edge.id === selection.id || edge.guest.id === selection.id || edge.group.id === selection.id;
  const related = new Set(edges.filter(active).flatMap(e => [e.group.id, e.guest.id]));
  function zoom(factor, x = width/2, y = height/2) {
    setCamera(c => {
      const scale = Math.max(.5, Math.min(4, c.scale * factor));
      return { scale, x: x - (x-c.x)*scale/c.scale, y: y - (y-c.y)*scale/c.scale };
    });
  }
  function point(event) {
    return new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.current.getScreenCTM().inverse());
  }
  useEffect(() => {
    const canvas = svg.current;
    function scroll(event) {
      event.preventDefault();
      const { x,y } = point(event);
      zoom(Math.exp(-event.deltaY * .0015), x, y);
    }
    canvas.addEventListener('wheel', scroll, { passive:false });
    return () => canvas.removeEventListener('wheel', scroll);
  }, []);
  function start(event) {
    if (event.button !== 0 || !event.isPrimary) return;
    const node = event.target.closest('[data-node]')?.dataset.node;
    if (!node && event.target.closest('[data-edge]')) return;
    event.target.setPointerCapture(event.pointerId);
    drag.current = { id:event.pointerId, node, start:point(event), origin:node ? points.get(node) : camera };
  }
  function move(event) {
    const d = drag.current;
    if (!d || d.id !== event.pointerId) return;
    const p = point(event), dx = p.x - d.start.x, dy = p.y - d.start.y;
    if (d.node) {
      const x = d.origin.x + dx/camera.scale, y = d.origin.y + dy/camera.scale;
      setPositions(prev => ({ ...prev, [d.node]: { x, y } }));
    } else setCamera({ ...d.origin, x:d.origin.x + dx, y:d.origin.y + dy });
  }
  function controls(item) {
    return { tabIndex:0, role:'button', onClick:() => select(item), onKeyDown:e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(item); }
    } };
  }
  return <div className="network">
    <svg ref={svg} viewBox={'0 0 '+width+' '+height} aria-label="Guest relationships"
      onPointerDown={start} onPointerMove={move} onLostPointerCapture={() => { drag.current=null; }}>
      <g transform={'translate('+camera.x+' '+camera.y+') scale('+camera.scale+')'}>
        {edges.map(e => {
          const a = points.get(e.guest.id), b = points.get(e.group.id), mid = (a.x+b.x)/2;
          const d = 'M'+a.x+' '+a.y+' C'+mid+' '+a.y+' '+mid+' '+b.y+' '+b.x+' '+b.y;
          const label = [title(e.guest),e.group.relation,e.group.name].join(' · ');
          return <g key={e.id} data-edge={e.id} {...controls(e)} aria-label={label} fill="none">
            <title>{label}</title>
            <path d={d} stroke={active(e) ? colors[e.group.kind] : '#cabeb0'} strokeWidth={active(e) ? 3 : 1.6} />
            <path d={d} stroke="transparent" strokeWidth="16" />
          </g>;
        })}
        {nodes.map(n => {
          const {x,y} = points.get(n.id);
          const highlighted = matches.has(n.index);
          const radius = compact ? 19 : 23;
          const max = compact ? 15 : 24;
          const name = n.name.length > max ? n.name.slice(0,max-1) + '…' : n.name;
          const label = n.kind + ' · ' + title(n);
          const symbol = symbols[n.kind] || symbols[n.id] || n.name.split(/\s+/).slice(0,2).map(part => part[0]).join('').toUpperCase();
          return <g key={n.id} data-node={n.id} transform={'translate('+x+' '+y+')'} {...controls(n)} aria-label={label}>
            <title>{label}</title>
            {highlighted && <circle r={radius+9} fill="#f5ce72" stroke="#c48a31" />}
            <circle r={radius+4} fill="white" stroke={selected.id===n.id ? '#42251e' : related.has(n.id) ? colors[n.kind] : '#e6dbce'} strokeWidth={selected.id===n.id ? 2.5 : 1.2} />
            <circle r={radius} fill={colors[n.kind]} />
            <text textAnchor="middle" y="5" fontSize={n.kind==='Guest' ? 15 : 20} fontWeight="600" fill="white">{symbol}</text>
            <text textAnchor="middle" y={radius+20} fontSize={compact ? 13 : 15} fontWeight="600" fill="#462b23"
              stroke="#fffaf2" strokeWidth="5" paintOrder="stroke">{name}</text>
          </g>;
        })}
      </g>
    </svg>
    <div className="graph-zoom">
      <button aria-label="Zoom out" onClick={() => zoom(.8)}>−</button>
      <button aria-label="Reset graph" onClick={() => { setCamera(identity); setPositions({}); }}>{Math.round(camera.scale*100)}%</button>
      <button aria-label="Zoom in" onClick={() => zoom(1.25)}>+</button>
    </div>
  </div>;
}

function Inspector({ item, model, focusGroup, select, page }) {
  const guest = item.guest || (item.kind === 'Guest' ? item : null);
  const group = item.group || (!guest ? item : null);
  const [start,setStart] = useState(0);
  return <aside className="graph-detail" aria-label="Selected relationship">
    <small>{item.guest ? 'Relationship' : item.kind}</small>
    <h3>{title(guest || group)}</h3>
    {item.guest && <p>{group.relation} · <strong>{group.name}</strong></p>}
    {guest && <>
      <p className="graph-source">{guest.sourcePage && 'Page '+guest.sourcePage+' · '}Row {guest.sourceRow}</p>
      {guest.links.map(link => <button key={link.id} onClick={() => select(link)}>
        <i style={{background:colors[link.kind]}} />{link.relation} · {link.name}<span>→</span>
      </button>)}
    </>}
    {!guest && <>
      <p>{group.members.length.toLocaleString()} linked guests</p>
      <button onClick={() => focusGroup(group.id)}>Show this group <span>→</span></button>
      {group.members.slice(start, start+8).map(i => <button key={i} onClick={() => page(model.people[i])}>
        <i style={{background:colors.Guest}} />{title(model.people[i])}
      </button>)}
      {group.members.length>8 && <div className="graph-pager">
        <button disabled={!start} onClick={() => setStart(start-8)}>Previous</button>
        <button disabled={start+8 >= group.members.length} onClick={() => setStart(start+8)}>Next</button>
      </div>}
    </>}
  </aside>;
}

function Explorer({ model, evidence }) {
  const [query,setQuery] = useState('');
  const [filter,setFilter] = useState(evidence.matches?.length ? 'matches' : '');
  const [offset,setOffset] = useState(0);
  const [picked,setPicked] = useState(null);
  const [compact,setCompact] = useState(false);
  const matches = useMemo(() => new Set(evidence.matches), [evidence]);
  useEffect(() => {
    const screen = window.matchMedia('(max-width: 760px)');
    const update = () => { setCompact(screen.matches); setOffset(0); };
    update();
    screen.addEventListener('change',update);
    return () => screen.removeEventListener('change',update);
  }, []);
  const size = compact ? 4 : 6;
  const results = useMemo(() => filterPeople(model,query,filter,matches),[model,query,filter,matches]);
  const layout = useMemo(() => diagram(results.slice(offset,offset+size),compact),[results,offset,size,compact]);
  const selection = picked || results[offset];
  function changePage(start) { setOffset(start); setPicked(null); }
  function focusGroup(id) { setQuery(''); setFilter(id); changePage(0); }
  function focusGuest(guest) { focusGroup(''); setQuery(guest.id); }
  return <>
    <div className="graph-controls">
      <input type="search" aria-label="Search guest graph" placeholder="Guest, family or @ref" value={query}
        onChange={e => { setQuery(e.target.value); changePage(0); }} />
      <select aria-label="Filter guest graph" value={filter} onChange={e => { setFilter(e.target.value); changePage(0); }}>
        <option value="">All guests</option>
        {!!matches.size && <option value="matches">Chat matches ({matches.size})</option>}
        {['confirmed','pending','declined','wheelchair','warmRequired',...(filter.startsWith('family-') ? [filter] : [])]
          .map(id => model.nodes.get(id)).filter(Boolean).map(n => <option key={n.id} value={n.id}>{n.name} ({n.members.length})</option>)}
      </select>
      <div className="graph-pager">
        <button aria-label="Previous guests" disabled={!offset} onClick={() => changePage(offset-size)}>‹</button>
        {results.length ? (offset+1)+'–'+Math.min(results.length,offset+size) : '0'} of {results.length}
        <button aria-label="Next guests" disabled={offset+size>=results.length} onClick={() => changePage(offset+size)}>›</button>
      </div>
    </div>
    {!!matches.size && <div className="graph-evidence" title={evidence.query}>Gold rings mark matches for “{evidence.query}”</div>}
    <div className="graph-legend">
      {Object.entries(colors).map(([label,color]) => <span key={label}><i style={{background:color}} />{label}</span>)}
      <span>{model.people.length.toLocaleString()} guests · {model.families.toLocaleString()} families</span>
    </div>
    {selection ? <div className="graph-workspace">
      <Network key={JSON.stringify([query,filter,offset,size])} {...{layout,matches,selection,compact}} select={setPicked} />
      <Inspector key={selection.id} item={selection} model={model} focusGroup={focusGroup} select={setPicked} page={focusGuest} />
    </div> : <div className="graph-blank">No matching guests. <button onClick={() => focusGroup('')}>Clear filters</button></div>}
    <small className="graph-hint">Select a node or line to inspect it. Drag a node to move it, or drag the background to pan.</small>
  </>;
}

export default function GuestGraph({ document, fetchGraph, onClose, evidence }) {
  const dialog = useRef(null);
  const [model,setModel] = useState(null);
  const [error,setError] = useState('');
  const [attempt,retry] = useState(0);
  useEffect(() => { dialog.current.showModal(); }, []);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    fetchGraph(document.graphKey, controller.signal).then(graph => {
      if (graph.version !== 1 || graph.guests.length !== document.guests.length)
        throw new Error('Please reattach this list to view its graph.');
      if (!controller.signal.aborted) setModel(graphIndex(graph));
    }).catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [document,fetchGraph,attempt]);
  return <dialog ref={dialog} className="graph-dialog" aria-labelledby="graph-title" onClose={onClose}>
    <header><div><h2 id="graph-title">Knowledge graph</h2><small>{document.fileName}</small></div>
      <button aria-label="Close knowledge graph" onClick={() => dialog.current.close()}>×</button>
    </header>
    {model ? <Explorer model={model} evidence={evidence} /> : error
      ? <div className="graph-blank" role="alert">{error} <button onClick={() => retry(attempt+1)}>Retry</button></div>
      : <div className="graph-blank" role="status">Loading guest connections…</div>}
  </dialog>;
}
