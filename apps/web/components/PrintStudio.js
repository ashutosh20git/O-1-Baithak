'use client';

import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import VenueMap from './VenueMap';
import { venueModel } from './venue-model.mjs';
import { chartDocument, exportChart, papers, paginate, sections, sectionNames } from './print-model.mjs';
import { icebreaker } from './extras.mjs';
import { uiLanguages } from './i18n-ui.mjs';
import './studio.css';

export default function PrintStudio({plan,annotate,lang}) {
  const [settings,set]=useState({paper:'A4',font:'Georgia',colour:true,grid:true,outlines:true,lang:lang||'en'});
  const [enabled,include]=useState({floor:true,directory:true,tables:true});
  const [index,turn]=useState(0);
  const [version,choose]=useState('approved');
  const draft=version==='draft'||!plan.approvedSnapshot;
  const source=draft?plan:plan.approvedSnapshot;
  const model=useMemo(()=>venueModel(source),[source]);
  const doc=useMemo(()=>chartDocument(plan,draft),[plan,draft]);
  const [width,height]=settings.landscape?[...papers[settings.paper]].reverse():papers[settings.paper];
  const pages=useMemo(()=>paginate(doc,enabled,width,height,[...model.groups]),[doc,enabled,width,height,model]);
  const position=Math.max(0,Math.min(pages.length-1,index));
  const update=(key,value)=>set({...settings,[key]:value});
  const field=key=>settings[key]??doc[key]??'';
  const label=doc.status+' · Revision '+doc.revision;
  const unit=n=>n/width*100+'cqw';
  function sheet(page,i) {
    return <section key={i} className="print-sheet" style={{fontFamily:settings.font,aspectRatio:width+'/'+height,
      filter:settings.colour?'none':'grayscale(1)'}}>
      <div style={{padding:unit(10),fontSize:unit(4),lineHeight:1.35}}>
        <header style={{height:unit(30)}}>
          <b style={{fontSize:unit(6)}}>{field('title')}</b>
          <div>{[field('subtitle'),field('couple'),field('date'),field('venue')].filter(Boolean).join(' · ')}</div>
          <strong>{sectionNames[settings.lang]?.[page.section]||sections[page.section]||sectionNames[settings.lang]?.legend||'Group legend'}</strong>
        </header>
        {page.section==='floor'&&<div className="print-room" style={{height:unit(height-80)}}>
          <VenueMap model={model} {...settings}/>
        </div>}
        {page.groups&&<div className="studio-key" style={{fontSize:unit(3.3),gap:unit(2)}}>
          {page.groups.map(([name,color])=><span key={name}><i style={{background:color}}/>{name}</span>)}
        </div>}
        {page.lines?.map((line,n)=><div key={n} style={{lineHeight:unit(6.5)}}>{line}</div>)}
        {page.cards&&<div style={{display:'grid',gridTemplateColumns:'repeat('+page.cols+','+unit(page.w)+')',justifyContent:'center'}}>
          {page.cards.map(([name,info,note],j)=><div className="cut-card" key={j} style={{height:unit(page.h),padding:unit(4)}}>
            <b style={{fontSize:unit(Math.min(7,Math.max(3,112/name.length)))}}>{name}</b>
            <div>{info}</div><small>{note}</small>
          </div>)}
        </div>}
        <footer style={{bottom:unit(7),left:unit(10),right:unit(10)}}>{label} · Page {i+1} / {pages.length}</footer>
      </div>
    </section>;
  }
  return <section className="planner-panel room-studio">
    <h2>Print studio</h2>
    <div className="studio-tools">
      <label>Source<select value={draft?'draft':'approved'} onChange={e=>choose(e.target.value)}>
        <option value="draft">Working draft</option>
        {plan.approvedSnapshot&&<option value="approved">Approved revision</option>}
      </select></label>
      <strong>{label} · {doc.seated.length} seated</strong>
      <button disabled={!pages.length} onClick={()=>{annotate?.(d=>{d.signals={...(d.signals||{}),printedAt:new Date().toISOString()};});setTimeout(()=>window.print(),50);}}>Print / Save PDF</button>
      <button onClick={()=>exportChart(plan,'csv',draft)}>Staff CSV</button>
      <button onClick={()=>exportChart(plan,'markdown',draft)}>Table Markdown</button>
      <button onClick={()=>exportChart(plan,'xlsx',draft)}>Excel workbook</button>
      <button title="Standard PDF fonts cover Western text only. Use Print / Save PDF for Hindi or Gujarati names."
        onClick={()=>{const r=exportChart(plan,'pdf',draft);if(r.replacedCharacters)alert(r.replacedCharacters+' characters outside Western text show as “?”. Use Print / Save PDF to keep Hindi and Gujarati.');}}>Direct PDF</button>
    </div>
    <div className="studio-layout">
      <aside className="studio-side print-side">
        {['title','subtitle','couple','date','venue'].map(k=><label key={k}>{k[0].toUpperCase()+k.slice(1)}<input value={field(k)}
          maxLength={65} onChange={e=>update(k,e.target.value)}/></label>)}
        <label>Paper<select value={settings.paper} onChange={e=>update('paper',e.target.value)}>
          {Object.keys(papers).map(k=><option key={k}>{k}</option>)}</select></label>
        <label>Typeface<select value={settings.font} onChange={e=>update('font',e.target.value)}>
          {['Georgia','Arial','Garamond','Verdana'].map(k=><option key={k}>{k}</option>)}</select></label>
        <label>Heading language<select value={settings.lang} onChange={e=>update('lang',e.target.value)}>
          {Object.entries(uiLanguages).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        <div className="print-checks">{['landscape','colour','grid','outlines'].map(k=><label key={k}>
          <input type="checkbox" checked={!!settings[k]} onChange={e=>update(k,e.target.checked)}/>{k[0].toUpperCase()+k.slice(1)}</label>)}</div>
        <h3>Sections</h3>
        <div className="print-checks">{Object.entries(sections).map(([k,text])=><label key={k}>
          <input type="checkbox" checked={!!enabled[k]} onChange={e=>{include({...enabled,[k]:e.target.checked});turn(0);}}/>{text}</label>)}</div>
        {enabled.topics&&<details className="print-icebreakers" open><summary>Ice-breakers per table</summary>
          <p className="muted">Written from shared interests and families. Edit any line.</p>
          {source.tables.filter(t=>doc.tables.find(x=>x.id===t.id)?.members.length).slice(0,60).map(t=><label key={t.id}>{t.name}
            <textarea rows={2} maxLength={160} defaultValue={plan.icebreakers?.[t.id]||icebreaker({...source,icebreakers:{}},t.id)}
              onBlur={e=>{const v=e.target.value.trim();if(v!==(plan.icebreakers?.[t.id]||''))annotate?.(d=>{d.icebreakers={...(d.icebreakers||{}),[t.id]:v||undefined};});}}/></label>)}
        </details>}
      </aside>
      <div className="print-preview">
        <div className="studio-tools">
          <button disabled={!position} onClick={()=>turn(position-1)}>Previous</button>
          {pages.length?'Page '+(position+1)+' / '+pages.length:'Choose a section with content'}
          <button disabled={position+1>=pages.length} onClick={()=>turn(position+1)}>Next</button>
        </div>
        {pages[position]&&sheet(pages[position],position)}
        <p>{width} × {height} mm · Use actual size and no margins. Disable browser headers and footers.</p>
        {(enabled.kitchen||enabled.changes)&&<strong>This copy includes staff information.</strong>}
      </div>
    </div>
    {typeof document!=='undefined'&&createPortal(<div className="studio-print">
      <style>{'@media print { @page { size: '+width+'mm '+height+'mm; margin:0 } .studio-print {width:'+width+'mm} }'}</style>
      {pages.map(sheet)}
    </div>,document.body)}
  </section>;
}
