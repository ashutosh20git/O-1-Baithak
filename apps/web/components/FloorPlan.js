'use client';

import { useMemo, useRef, useState } from 'react';

const DEFAULT_ROOM = { widthMetres:30, heightMetres:20 };
const radius = 0.85;
const amenityLabels = { entrance:'Entrance', band:'DJ / speakers', dance_floor:'Dance floor', buffet:'Buffet', bar:'Bar', restrooms:'Restrooms', heater:'Heater' };
function fallbackPosition(index, width, height) {
  const columns = Math.max(1, Math.floor(width / 3));
  const rows = Math.max(1, Math.ceil((index + 1) / columns));
  return { x: Math.min(width - 1, 1.5 + (index % columns) * 3), y: Math.min(height - 1, 1.5 + (rows - 1) * 3) };
}
export default function FloorPlan({ plan, edit }) {
  const svgRef = useRef(null);
  const [drag, setDrag] = useState(null);
  const [amenityType, setAmenityType] = useState('entrance');
  const room = plan.venue || DEFAULT_ROOM;
  const width = Number(room.widthMetres) || 30, height = Number(room.heightMetres) || 20;
  const tables = useMemo(() => plan.tables.map((t, i) => ({ ...t, x: Number.isFinite(t.xMetres) ? t.xMetres : fallbackPosition(i,width,height).x, y: Number.isFinite(t.yMetres) ? t.yMetres : fallbackPosition(i,width,height).y })), [plan.tables, width, height]);
  const amenities = plan.amenities || [];
  const displayPosition = (kind, item) => drag && drag.kind === kind && drag.id === item.id ? {x:drag.x,y:drag.y} : {x:item.x,y:item.y};
  const overlaps = [];
  for (let i=0; i<tables.length; i++) for(let j=i+1; j<tables.length; j++) {
    if (Math.hypot(tables[i].x-tables[j].x,tables[i].y-tables[j].y)<radius*2) overlaps.push(`${tables[i].name} overlaps ${tables[j].name}`);
  }
  function point(event) {
    const svg = svgRef.current, matrix = svg?.getScreenCTM();
    if (!matrix) return null;
    const p = new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse());
    return {x:Math.max(.9,Math.min(width-.9,p.x)),y:Math.max(.9,Math.min(height-.9,p.y))};
  }
  function begin(event, kind, item) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({kind,id:item.id,x:item.x,y:item.y});
  }
  function move(event, kind, item) {
    if (!drag || drag.kind !== kind || drag.id !== item.id) return;
    const p = point(event); if (p) setDrag({...drag,...p});
  }
  function finish(event, kind, item) {
    if (!drag || drag.kind !== kind || drag.id !== item.id) return;
    const p = point(event) || drag;
    edit(draft => {
      const target = kind === 'table' ? draft.tables.find(t=>t.id===item.id) : (draft.amenities||[]).find(a=>a.id===item.id);
      if (target) { target.xMetres=Number(p.x.toFixed(2)); target.yMetres=Number(p.y.toFixed(2)); }
    });
    setDrag(null);
  }
  function keyMove(event, kind, item) {
    const directions = { ArrowLeft:[-.5,0], ArrowRight:[.5,0], ArrowUp:[0,-.5], ArrowDown:[0,.5] };
    if (!directions[event.key]) return;
    event.preventDefault();
    const [dx,dy] = directions[event.key];
    edit(draft => {
      const target = kind === 'table' ? draft.tables.find(t=>t.id===item.id) : (draft.amenities||[]).find(a=>a.id===item.id);
      if (target) { target.xMetres=Math.max(.9,Math.min(width-.9,item.x+dx)); target.yMetres=Math.max(.9,Math.min(height-.9,item.y+dy)); }
    });
  }
  function addAmenity() {
    edit(draft => { draft.amenities ||= []; draft.amenities.push({id:crypto.randomUUID(),type:amenityType,name:amenityLabels[amenityType],xMetres:width/2,yMetres:height/2}); });
  }
  const dj = amenities.find(a=>a.type==='band');
  return <><div className="planner-panel"><h2>Venue canvas</h2><p className="muted">Dimensions are in metres. Drag tables and venue objects, or focus one and use the arrow keys. Distances are measured between object centres.</p><div className="planner-actions"><label>Room width (m)<input type="number" min="4" max="200" value={width} onChange={e=>{const n=Number(e.target.value);if(n>=4&&n<=200)edit(p=>{p.venue={...(p.venue||DEFAULT_ROOM),widthMetres:n};});}}/></label><label>Room length (m)<input type="number" min="4" max="200" value={height} onChange={e=>{const n=Number(e.target.value);if(n>=4&&n<=200)edit(p=>{p.venue={...(p.venue||DEFAULT_ROOM),heightMetres:n};});}}/></label><label>Venue object<select value={amenityType} onChange={e=>setAmenityType(e.target.value)}>{Object.entries(amenityLabels).map(([value,label])=><option value={value} key={value}>{label}</option>)}</select></label><button className="planner-secondary" onClick={addAmenity}>Add object</button></div><div className="floor-scroll"><svg ref={svgRef} viewBox={`0 0 ${width} ${height}`} className="floor-canvas" role="group" aria-label="Venue floor plan"><defs><pattern id="floor-grid" width="1" height="1" patternUnits="userSpaceOnUse"><path d="M 1 0 L 0 0 0 1" fill="none" stroke="#e6dbcd" strokeWidth=".025"/></pattern></defs><rect width={width} height={height} fill="#faf6ef"/><rect width={width} height={height} fill="url(#floor-grid)"/>{tables.map(t=>{const pos=displayPosition('table',t);return <g key={t.id} role="button" tabIndex="0" aria-label={`${t.name}, ${t.chairs.length} chairs. Use arrow keys to move.`} onPointerDown={e=>begin(e,'table',t)} onPointerMove={e=>move(e,'table',t)} onPointerUp={e=>finish(e,'table',t)} onPointerCancel={()=>setDrag(null)} onKeyDown={e=>keyMove(e,'table',t)} className="floor-object"><circle cx={pos.x} cy={pos.y} r={radius} fill="#f1e0cf" stroke="#9f735b" strokeWidth=".07"/><text x={pos.x} y={pos.y+.09} textAnchor="middle" fontSize=".32" fill="#653c32">{t.name}</text><title>{t.name}: {t.chairs.length} chairs</title></g>})}{amenities.map(a=>{const item={...a,x:a.xMetres,y:a.yMetres};const pos=displayPosition('amenity',item);return <g key={a.id} role="button" tabIndex="0" aria-label={`${a.name}. Use arrow keys to move.`} onPointerDown={e=>begin(e,'amenity',item)} onPointerMove={e=>move(e,'amenity',item)} onPointerUp={e=>finish(e,'amenity',item)} onPointerCancel={()=>setDrag(null)} onKeyDown={e=>keyMove(e,'amenity',item)} className="floor-object"><rect x={pos.x-.8} y={pos.y-.4} width="1.6" height=".8" rx=".1" fill="#d8b89e" stroke="#986a53" strokeWidth=".06"/><text x={pos.x} y={pos.y+.09} textAnchor="middle" fontSize=".24" fill="#563729">{a.name}</text></g>})}</svg></div><div className="floor-legend"><span>Room: {width} × {height} m · 1 m grid</span><span>Each table symbol has a fixed visual radius of {radius} m.</span></div>{overlaps.length>0&&<details className="planner-error"><summary>{overlaps.length} table overlap warnings</summary>{overlaps.slice(0,50).map((item,i)=><p key={i}>{item}</p>)}</details>}<details><summary>Table positions and distances</summary>{tables.map(t=><div className="planner-line" key={t.id}><strong>{t.name}</strong><span>{t.x.toFixed(1)} m, {t.y.toFixed(1)} m{dj ? ` · ${Math.hypot(t.x-dj.xMetres,t.y-dj.yMetres).toFixed(1)} m to DJ` : ''}</span></div>)}</details><div className="planner-actions">{amenities.map(a=><button key={a.id} className="planner-secondary" onClick={()=>{if(window.confirm(`Remove ${a.name}?`))edit(p=>{p.amenities=p.amenities.filter(item=>item.id!==a.id);});}}>Remove {a.name}</button>)}</div></div></>;
}
