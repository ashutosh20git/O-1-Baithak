'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { MAX_CHAIRS, MAX_TABLES } from '@baithak/config/limits';
import VenueMap from './VenueMap';
import { venueModel, warnings, shapes, objects, dimensions, attendance, fitKey, isZone, chairsInZone } from './venue-model.mjs';
import './studio.css';
import { count } from './text.mjs';

const uid = () => crypto.randomUUID();
const newChair = i=>({id:uid(),label:String(i+1),warm:false,wheelchair:false});
const options = labels=>Object.entries(labels).map(([id,name])=><option key={id} value={id}>{name}</option>);
const percent = n=>n==null?'Unknown':Math.round(n*100)+'%';

function Field({label,value,change,min=0,max=200}) {
  return <label>{label}<input key={value} type="number" defaultValue={value} min={min} max={max} step=".01"
    onKeyDown={e=>{if(e.key==='Enter')e.target.blur();}}
    onBlur={e=>{
      if (!e.target.value || !e.target.checkValidity()) e.target.value=value;
      else if (+e.target.value!==value) change(+e.target.value);
    }}/></label>;
}

// Trace over the hall's own floor plan: a photo, scan or the first page of a PDF, stretched to the room size.
async function readPlan(file) {
  let source;
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    const pdfjs = await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    const page = await doc.getPage(1);
    const view = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(3, 1800 / Math.max(view.width, view.height)) });
    source = document.createElement('canvas');
    source.width = viewport.width; source.height = viewport.height;
    await page.render({ canvasContext: source.getContext('2d'), viewport }).promise;
  } else if (file.type.startsWith('image/')) {
    source = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Could not read this image.'));
      img.src = URL.createObjectURL(file);
    });
  } else throw new Error('Choose an image or a PDF.');
  const w = source.naturalWidth || source.width, h = source.naturalHeight || source.height;
  const scale = Math.min(1, 1600 / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  if (source.src?.startsWith('blob:')) URL.revokeObjectURL(source.src);
  return { src: canvas.toDataURL('image/jpeg', 0.78), ratio: h / w, name: file.name.slice(0, 120) };
}

function Backdrop({plan,edit}) {
  const [busy,setBusy]=useState('');
  const b=plan.venue.backdrop;
  return <div className="studio-group"><span className="studio-group-title">Hall floor plan</span>
    <div className="studio-tools">
      <label className="studio-file">{busy||(b?'Replace image':'Import image or PDF')}
        <input type="file" accept="image/*,application/pdf" disabled={!!busy} onChange={async e=>{
          const file=e.target.files[0];e.target.value='';if(!file)return;
          if(file.size>25*1024*1024){setBusy('');alert('Choose a file under 25 MB.');return;}
          setBusy('Reading…');
          try{const read=await readPlan(file);edit(d=>{d.venue={...d.venue,backdrop:{...read,opacity:.5}};},'Imported hall floor plan');}
          catch(err){alert(err.message||'Could not read this file.');}
          setBusy('');
        }}/></label>
      {b&&<><label>Opacity<input type="range" min=".1" max="1" step=".05" defaultValue={b.opacity??.5}
          onChange={e=>{const v=+e.target.value;const img=document.querySelector('.room-board image');if(img)img.setAttribute('opacity',v);}}
          onPointerUp={e=>edit(d=>{d.venue={...d.venue,backdrop:{...d.venue.backdrop,opacity:+e.target.value}};},'Changed floor plan opacity')}/></label>
        <button title="Keep the width and set the length from the image shape" onClick={()=>edit(d=>{d.venue={...d.venue,heightMetres:+(d.venue.widthMetres*b.ratio).toFixed(1)};},'Matched room to floor plan')}>Match room shape</button>
        <button className="studio-danger" onClick={()=>edit(d=>{const {backdrop,...v}=d.venue;d.venue=v;},'Removed hall floor plan')}>Remove</button></>}
    </div></div>;
}

export default function FloorPlan({plan,edit,command,selectedId,violations=[],social}) {
  const svg = useRef();
  const [chosen,select] = useState(null);
  const [drag,setDrag] = useState(null);
  const [moving,move] = useState('');
  const [hover,preview] = useState('');
  const [mode,setMode] = useState('group');
  const [zoom,setZoom] = useState(1);
  const [hide,collapse] = useState(false);
  const [still,reduce] = useState(false);
  const [message,notify] = useState('');
  const model = useMemo(()=>venueModel(plan,drag),[plan,drag]);
  const {width,height,tables,amenities,groups,seats,assignments} = model;
  const issues = useMemo(()=>[...violations,...warnings(model)],[violations,model]);
  const chair = seats.get(chosen);
  const item = [...tables,...amenities].find(t=>t.id===(chair?.tableId||chosen));
  const covered = chairsInZone(item,seats);
  const guests = new Map(plan.guests.map(g=>[g.id,g]));
  const waiting = plan.guests.filter(g=>g.rsvp==='confirmed'&&!seats.has(assignments[g.id]));
  const pinned = plan.guests.filter(g=>g.pin);
  const colours = mode==='group' ? [...groups] : Object.entries(mode==='fit'?fitKey:attendance);
  function jump(id) {
    const target = assignments[id] || id;
    select(target);collapse(false);
    if (guests.has(id) && !assignments[id]) move(id);
    svg.current?.querySelector('[data-object="'+CSS.escape(target)+'"]')?.focus();
  }
  useEffect(()=>{if(selectedId)jump(selectedId);},[selectedId]);
  function patch(t,changes) {
    if (changes.shape) changes.topology=changes.shape==='row'?'path':'cycle';
    edit(d=>Object.assign((t.chairs?d.tables:d.amenities).find(a=>a.id===t.id),changes));
  }
  function add(e) {
    e.preventDefault();
    const {kind,count,size} = Object.fromEntries(new FormData(e.target));
    const isTable = Object.hasOwn(shapes,kind);
    if (isTable && (tables.length + +count > MAX_TABLES || seats.size+count*size>MAX_CHAIRS))
      return notify('This row exceeds the table or chair limit.');
    const dims = isTable ? dimensions(kind,+size) : isZone({type:kind}) ? {widthMetres:4,heightMetres:3} : {widthMetres:2,heightMetres:1};
    const step = dims.widthMetres+1.4;
    const first = uid();
    edit(d=>{
      d.amenities ||= [];
      for(let i=0;i<(isTable?count:1);i++) {
        const base = {id:i?uid():first,...dims,xMetres:step*(i+.5),
          yMetres:Math.min(height/2,1.6+Math.floor(tables.length/Math.max(1,Math.floor(width/step)))*3.2)};
        if (isTable) d.tables.push({...base,name:'Table '+(d.tables.length+1),shape:kind,topology:kind==='row'?'path':'cycle',
          chairs:Array.from({length:+size},(_,j)=>newChair(j))});
        else d.amenities.push({...base,type:kind==='dj'?'band':kind,name:objects[kind]});
      }
    });
    select(first); collapse(false);
  }
  function pin(g) {
    if(g) command(g.pin?'unpin_guest':'pin_guest',{guestId:g.id});
  }
  function place(guestId,c) {
    if (!guestId || !c || guestId===c.guest?.id) return;
    if (guests.get(guestId)?.pin || c.guest?.pin) return notify('Unlock the pinned guest before moving a chair assignment.');
    if(c.guest && assignments[guestId]) command('swap_guests',{guestId,otherGuestId:c.guest.id});
    else command('seat_guest',{guestId,chairId:c.id});
    move('');select(c.id);
  }
  function point(e) {
    const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.current.getScreenCTM().inverse());
    return {xMetres:+Math.min(width,Math.max(0,p.x)).toFixed(2), yMetres:+Math.min(height,Math.max(0,p.y)).toFixed(2)};
  }
  function events(t,isChair) {
    const activate = ()=>{
      if(isChair && moving) place(moving,t);
      else {select(t.id); collapse(false);}
    };
    return {
      onPointerDown(e) {
        if(e.button!==0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag({id:t.id,start:point(e),x:t.x,y:t.y});
        notify('');
      },
      onPointerMove(e) {
        if(drag?.id!==t.id) return;
        const pos = point(e);
        if(isChair) {
          if(!t.guest) return;
          const el=document.elementFromPoint(e.clientX,e.clientY);
          preview(el?.closest('[data-chair]')?.dataset.chair || (el?.closest('[data-waiting]')?'waiting':''));
        } else setDrag({...drag,x:t.x+pos.xMetres-(drag.last||drag.start).xMetres,y:t.y+pos.yMetres-(drag.last||drag.start).yMetres,last:pos});
      },
      onPointerUp() {
        if(drag?.id!==t.id) return;
        if(isChair && hover==='waiting' && t.guest) command('unseat_guest',{guestId:t.guest.id});
        else if(isChair && hover && hover!==t.id) place(t.guest?.id,seats.get(hover));
        else if(!isChair && drag.last) patch(t,{xMetres:+drag.x.toFixed(2),yMetres:+drag.y.toFixed(2)});
        else activate();
        preview('');setDrag(null);
      },
      onPointerCancel(){setDrag(null);preview('');},
      onKeyDown(e) {
        if(['Enter',' '].includes(e.key)) { e.preventDefault();activate(); }
        if(e.key==='p' && isChair) pin(t.guest);
        const step={ArrowLeft:[-.25,0],ArrowRight:[.25,0],ArrowUp:[0,-.25],ArrowDown:[0,.25]}[e.key];
        if(step&&isChair) {
          e.preventDefault();
          select(t.id);collapse(false);
          changeChair(t,{localXMetres:+(t.localX+step[0]/5).toFixed(2),localYMetres:+(t.localY+step[1]/5).toFixed(2)});
        }
        if(step&&!isChair){e.preventDefault();patch(t,{xMetres:t.x+step[0],yMetres:t.y+step[1]});}
      }
    };
  }
  function changeChair(c,changes) {
    edit(d=>Object.assign(d.tables.find(t=>t.id===c.tableId).chairs.find(s=>s.id===c.id),changes),'Edited chair '+c.label);
  }
  function applyZone() {
    const warm=item.type==='warm_zone';
    const affected=new Set(covered.map(c=>c.id));
    if(!window.confirm('Mark '+affected.size+' chairs inside '+item.name+' as '+(warm?'warm':'draughty')+'?'))return;
    edit(d=>{
      for(const t of d.tables)for(const c of t.chairs)if(affected.has(c.id)){
        c.warm=warm;c.draughty=!warm;
      }
    },'Confirmed '+affected.size+' chairs in '+item.name);
  }
  function remove(c) {
    const locks=pinned.filter(g=>c?g.pin===c.id:item.chairs?.some(s=>s.id===g.pin));
    if(locks.length) return notify('Unlock '+locks.map(g=>g.name).join(', ')+' before removing their seats.');
    if((c||!item.chairs)&&!window.confirm('Remove '+(c?'chair '+c.label:item.name)+' from this draft?')) return;
    if(c) edit(d=>{
      d.assignments ||= {...d.approved};
      const table=d.tables.find(t=>t.id===item.id);
      table.chairs=table.chairs.filter(s=>s.id!==c.id);
      if(c.guest) delete d.assignments[c.guest.id];
    });
    else if(item.chairs) command('remove_table',{tableId:item.id});
    else if(plan.rules.some(r=>r.amenityId===item.id))return notify('Edit distance rules for '+item.name+' before removing it.');
    else edit(d=>{d.amenities=d.amenities.filter(a=>a.id!==item.id);});
    select(c?item.id:null);
  }
  const target = seats.get(hover);
  const selected = chair?.guest;
  const fit = social?.guestFit?.[selected?.id];
  return <section className={'room-studio planner-panel'+(still?' still':'')} onKeyDown={e=>{
    if(e.key==='Escape'){move('');preview('');}
    if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'&&!e.target.matches('input,textarea')){
      e.preventDefault();command(e.shiftKey?'redo':'undo');
    }
  }}>
    <div className="studio-toolbar">
      <div className="studio-group"><span className="studio-group-title">Room size</span>
        <div className="studio-tools">
          {['Width','Length'].map((label,i)=><Field key={label} label={label+' (m)'} min={4} value={i?height:width}
            change={v=>edit(d=>{d.venue={...d.venue,[i?'heightMetres':'widthMetres']:v};})}/>)}
        </div></div>
      <form className="studio-group" onSubmit={add}><span className="studio-group-title">Add tables</span>
        <div className="studio-tools">
          <label>Type<select name="kind">{options({...shapes,...objects})}</select></label>
          <label>Tables in row<input type="number" name="count" min="1" max={MAX_TABLES} required defaultValue="1"/></label>
          <label>Seats each<input type="number" name="size" min="1" max="30" required defaultValue="8"/></label>
          <button className="studio-primary">Add to room</button>
        </div></form>
      <div className="studio-group"><span className="studio-group-title">View</span>
        <div className="studio-tools">
          <label>Seat colours<select value={mode} onChange={e=>setMode(e.target.value)}>{options({group:'Group',attendance:'Attendance',fit:'Social fit'})}</select></label>
          <label>Zoom<input type="range" min="1" max="8" step=".25" value={zoom} onChange={e=>setZoom(+e.target.value)}/></label>
          <button onClick={()=>collapse(!hide)}>{hide?'Show':'Hide'} sidebar</button>
        </div></div>
      <Backdrop plan={plan} edit={edit}/>
      <div className="studio-group studio-edit">
        <div className="studio-tools">
          <button onClick={()=>command('undo')}>Undo</button><button onClick={()=>command('redo')}>Redo</button>
          <button type="button" className="studio-danger" onClick={()=>{if(window.confirm('Clear draft assignments?'))command('clear_seating');}}>Clear seating</button>
        </div></div>
    </div>
    <details><summary>Controls and shortcuts</summary>
      <p>Drag a guest to a chair or select a guest and press Enter on a chair. Drop a seated guest on the waiting list to unseat. Drag onto another guest to swap. Press P on a chair to toggle its pin. Arrow keys move a table or object by 25 cm, or a chair by 5 cm along its table’s axes. Escape cancels guest selection. Ctrl+Z undoes, Ctrl+Shift+Z redoes.</p>
      <label><input type="checkbox" checked={still} onChange={e=>reduce(e.target.checked)}/> Reduce motion</label>
    </details>
    <div className="room-alerts">
      <details><summary><span className="studio-badge" data-level={issues.length?'warn':'ok'}>{count(issues.length,'warning')}</span> Red lines link conflicting guests</summary>
        {issues.map((v,i)=><button key={i} onClick={()=>jump(v.tableId||v.guests?.[0]||'')}>{v.message}</button>)}
      </details>
      <span role="status">{message || (target ? target.tableId && target.label+' · '+(target.guest?.name||'Open chair') : '')}</span>
      {moving && <button onClick={()=>move('')}>Choose a chair for {guests.get(moving)?.name} ×</button>}
    </div>
    <div className="studio-layout">
      <div className="room-board" onDragOver={e=>{
        e.preventDefault(); preview(e.target.closest('[data-chair]')?.dataset.chair||'');
      }} onDrop={e=>{e.preventDefault();place(moving,seats.get(e.target.closest('[data-chair]')?.dataset.chair));preview('');}}>
        <VenueMap {...{model,zoom,mode,events,hover,social}} backdrop={plan.venue.backdrop} issues={issues} selected={chosen} svgRef={svg}/>
      </div>
      {!hide && <aside className="studio-side">
        <label>Inspect<select value={item?.id||''} onChange={e=>select(e.target.value)}><option value="">Table or object</option>
          {[...tables,...amenities].map(t=><option key={t.id} value={t.id}>{t.name}{t.hidden?' · hidden':''}</option>)}</select></label>
        {item && <div key={item.id}>
          <div className="studio-tools">
            <label>Name<input defaultValue={item.name} onBlur={e=>{if(e.target.value.trim()&&e.target.value!==item.name)patch(item,{name:e.target.value.trim()});}}/></label>
            {item.chairs?<label>Shape<select value={item.shape} onChange={e=>patch(item,{shape:e.target.value,...dimensions(e.target.value,item.chairs.length)})}>{options(shapes)}</select></label>:
              <label><input type="checkbox" checked={!!item.hidden} onChange={()=>patch(item,{hidden:!item.hidden})}/> Hide</label>}
            {[['X','xMetres',item.x],['Y','yMetres',item.y],['Width','widthMetres',item.w],['Depth','heightMetres',item.h],['Angle °','rotation',item.rotation]]
              .filter(([,key])=>key!=='heightMetres'||!item.chairs||!['round','square'].includes(item.shape))
              .map(([label,key,value])=><Field key={key} label={label} value={+value.toFixed(2)} min={key.includes('thM')||key==='heightMetres'?.25:0}
                max={key==='rotation'?360:200} change={v=>patch(item,{[key]:v})}/>)}
            <button onClick={()=>remove()}>Remove</button>
          </div>
          {isZone(item)&&<>
            <p>Confirm the conditions at these chair positions. Moving a zone later leaves existing chair settings unchanged.</p>
            <button onClick={applyZone} disabled={!covered.length}>Confirm {covered.length} chairs as {item.type==='warm_zone'?'warm':'draughty'}</button>
          </>}
          {item.chairs && <>
            <label><input type="checkbox" checked={!!item.headTable} onChange={()=>patch(item,{headTable:!item.headTable})}/> Head table</label>
            <label title="Everyone here keeps their chair, and nobody new is seated here, when seating is arranged or repaired.">
              <input type="checkbox" checked={!!item.locked} onChange={()=>patch(item,{locked:!item.locked})}/> Lock this table</label>
            <Field label="Highchair spaces" value={item.highchairSpaces??0} max={item.chairs.length} change={v=>patch(item,{highchairSpaces:Math.round(v)})}/>
            <Field label="Precedence" value={item.precedence??tables.indexOf(item)+1} max={MAX_TABLES} change={v=>patch(item,{precedence:v})}/>
            <p>{item.chairs.filter(c=>c.guest).length}/{item.chairs.length} occupied · {item.chairs.filter(c=>c.wheelchair).length} wheelchair spaces · Fit {percent(social?.tableCohesion?.[item.id])}</p>
            {item.chairs.every(c=>c.guest)&&<p>Full · {tables.filter(t=>t.chairs.some(c=>!c.guest)).slice(0,3).map(t=><button key={t.id} onClick={()=>jump(t.id)}>{t.name}</button>)} </p>}
            <button disabled={item.chairs.length>=30||seats.size>=MAX_CHAIRS} onClick={()=>edit(d=>{
              const t=d.tables.find(t=>t.id===item.id);
              let n=t.chairs.length;
              while(t.chairs.some(c=>c.label===String(n+1)))n++;
              t.chairs.push(newChair(n));
            })}>+ Chair</button>
            {chair && <fieldset><legend>Chair {chair.label}</legend>
              <p>Offsets from the table centre in metres. Neighbours follow chair order.</p>
              <div className="studio-tools">
                <Field label="Chair X (m)" min={-200} value={+chair.localX.toFixed(2)} change={v=>changeChair(chair,{localXMetres:v,localYMetres:chair.localY})}/>
                <Field label="Chair Y (m)" min={-200} value={+chair.localY.toFixed(2)} change={v=>changeChair(chair,{localXMetres:chair.localX,localYMetres:v})}/>
                <button disabled={chair.localXMetres==null&&chair.localYMetres==null}
                  onClick={()=>changeChair(chair,{localXMetres:null,localYMetres:null})}>Reset position</button>
              </div>
              {[['warm','Warm'],['draughty','Draughty'],['wheelchair','Wheelchair space']].map(([key,name])=><label key={key}><input type="checkbox" checked={!!chair[key]} onChange={e=>changeChair(chair,{[key]:e.target.checked,
                ...(key==='warm'&&e.target.checked?{draughty:false}:key==='draughty'&&e.target.checked?{warm:false}:{})})}/>{name}</label>)}
              <button disabled={item.chairs.length===1} onClick={()=>remove(chair)}>Remove chair</button>
              {selected && <>
                <p>{selected.name} · {selected.family} · {selected.attendance || (selected.present?'Present':'Expected')}</p>
                <p>Fit {percent(fit?.fit)} · {guests.get(fit?.closestGuestId)?.name} {fit?.sharedTags?.join(', ')}</p>
                <button onClick={()=>pin(selected)}>{selected.pin?'Unpin':'Pin'}</button>
                <button disabled={!!selected.pin} onClick={()=>move(selected.id)}>Move or swap</button>
                <button disabled={!!selected.pin} onClick={()=>command('unseat_guest',{guestId:selected.id})}>Unseat</button>
              </>}
            </fieldset>}
            {item.chairs.map(c=><button className="room-line" key={c.id} onClick={()=>moving?place(moving,c):select(c.id)}>
              {c.label} · {c.guest?.name||'Available'} {c.guest?.pin?'⚑':''} {c.warm?'Warm':''} {c.wheelchair?'♿':''}</button>)}
            {amenities.map(a=><div key={a.id}>{a.name} · {Math.hypot(a.x-item.x,a.y-item.y).toFixed(2)} m</div>)}
          </>}
        </div>}
        <div data-waiting className="waiting-list"><strong>Waiting · {waiting.length}</strong>
          {waiting.map(g=><button key={g.id} draggable onDragStart={e=>{e.dataTransfer.setData('text/plain',g.id);move(g.id);}}
            onDragEnd={()=>{preview('');move('');}} onClick={()=>move(g.id)}>{g.name}</button>)}
        </div>
        <details><summary>Pinned chairs · {pinned.length}</summary>
          {pinned.map(g=><button key={g.id} onClick={()=>jump(g.id)}>{g.name} ⚑</button>)}
        </details>
      </aside>}
    </div>
    <div className="studio-key">1 m grid · ⚑ pinned · ♿ accessible{mode==='fit'?' · Dashed outline indicates a weak match.':''}
      {colours.length>8?<details className="studio-legend"><summary>{mode==='group'?'Party':'Seat'} colours · {colours.length}</summary>
        <div>{colours.map(([label,color])=><span key={label}><i style={{background:color}}/>{label}</span>)}</div></details>:
        colours.map(([label,color])=><span key={label}><i style={{background:color}}/>{label}</span>)}
    </div>
  </section>;
}
