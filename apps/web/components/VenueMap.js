import { useId } from 'react';
import { isZone, seatColour } from './venue-model.mjs';

export default function VenueMap({model, selected, hover, mode='group', issues=[], social, events, zoom=1,
  colour=true, outlines=true, grid=true, svgRef, backdrop}) {
  const uid = useId();
  const {width,height,tables,amenities,assignments,seats,groups} = model;
  const scale = Math.min(width/4,5);
  const bad = new Set(), lines = [];
  for (const issue of issues) {
    bad.add(issue.tableId);
    bad.add(issue.otherId);
    const people = (issue.guests||[]).map(g=>seats.get(assignments[g])).filter(Boolean);
    people.forEach((c,i)=>{
      bad.add(c.tableId);
      if (i) lines.push([people[0],c]);
    });
  }
  const outline = item => bad.has(item.id) ? '#ba252d' : selected===item.id ? '#147778' : '#986f4c';
  const draw = (item, chair=false) => events ? {
    role:'button',tabIndex:0,'data-object':item.id,'aria-label':item.name,
    className:'room-object',...(chair ? {'data-chair':item.id} : {}), ...events(item,chair)
  } : {};
  return <svg ref={svgRef} aria-label="Venue floor plan" role={events?'group':'img'} viewBox={`-1 -1 ${width+2} ${height+2}`}
    style={{width:zoom*100+'%'}} className="room-vector">
    <defs><pattern id={uid} width="1" height="1" patternUnits="userSpaceOnUse">
      <path d="M1 0H0V1" fill="none" stroke="#cfbeac" strokeWidth=".025"/>
    </pattern></defs>
    {backdrop?.src&&<image href={backdrop.src} x="0" y="0" width={width} height={height} preserveAspectRatio="none" opacity={backdrop.opacity??.5}/>}
    <rect width={width} height={height} fill={grid?'url(#'+uid+')':'none'} stroke="#845340" strokeWidth=".06" />
    <g fontSize=".39" textAnchor="middle" fill="#644637">
      <text x={width/2} y="-.36">{width} m</text>
      <text transform={`translate(-.33 ${height/2}) rotate(-90)`}>{height} m</text>
      <path d={`M0 ${height+.34}v.26h${scale}v-.26`} stroke="#644637" strokeWidth=".09" fill="none"/>
      <text x={scale+.84} y={height+.62}>{scale} m</text>
    </g>
    {[...amenities.filter(a=>!a.hidden).sort((a,b)=>Number(isZone(b))-Number(isZone(a))),...tables].map(t=><g key={t.id}>
      <g {...draw(t)} transform={`translate(${t.x} ${t.y}) rotate(${t.rotation})`}>
        <rect x={-t.w/2} y={-t.h/2} width={t.w} height={t.h} rx={t.chairs && t.shape==='round'?t.w/2:.08}
          fill={t.chairs?'#ffefd6':isZone(t)?t.type==='warm_zone'?'#ed9e50':'#80b6cf':'#e5d1ba'}
          fillOpacity={isZone(t)?.42:1} strokeDasharray={isZone(t)?'.18 .1':undefined}
          stroke={outline(t)} strokeWidth={selected===t.id||bad.has(t.id)?.12:.045}/>
        <g textAnchor="middle" fill="#511e23" fontSize={Math.min(.33,1.5*t.w/Math.max(1,t.name.length))}>
          <text y={t.chairs ? (t.shape==='row'?-.35:0) : .09}>{t.name}</text>
          {t.chairs && <text y={t.shape==='row'?.62:.32} fontSize=".25">{t.chairs.filter(c=>c.guest).length}/{t.chairs.length}</text>}
        </g>
        {bad.has(t.id) && <text x={t.w/2} y={-t.h/2} fill="#ba252d" fontSize=".55" fontWeight="bold">!</text>}
        <title>{t.name}</title>
      </g>
      {t.chairs?.map(c=>{
        const fit = social?.guestFit?.[c.guest?.id];
        const label = `${t.name} · ${c.label} · ${c.guest?.name || 'Available'}${c.wheelchair?' · Wheelchair':''}${c.guest?.pin?' · Pinned':''}`;
        const active = selected===c.id || hover===c.id;
        return <g key={c.id} {...draw({...c,name:label},true)} transform={`translate(${c.x} ${c.y})`}>
          <title>{label}</title>
          <circle r=".225" fill={colour ? seatColour(c.guest,groups,mode,fit?.fit) : c.guest?'#555':'white'}
            stroke={active?'#1e64c2':outlines?'#714638':'none'} strokeWidth={active?.12:.035}/>
          {mode==='fit' && social?.isolatedGuestIds?.includes(c.guest?.id) &&
            <circle r=".285" fill="none" stroke="#b13317" strokeWidth=".06" strokeDasharray=".12 .07"/>}
          <text fontSize=".21" textAnchor="middle" y=".07" fill={c.guest?'white':'#51342b'}>{c.guest?.pin?'⚑':c.wheelchair?'♿':c.label}</text>
        </g>;
      })}
    </g>)}
    {lines.map(([a,b],i)=><line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#ba252d" strokeWidth=".085" pointerEvents="none"/>)}
  </svg>;
}
