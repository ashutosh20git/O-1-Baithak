import { MAX_GUESTS, MAX_TABLES, MAX_CHAIRS } from '@baithak/config/limits';

export const uid = () => crypto.randomUUID();
export const confirmed = p => p.guests.filter(g => g.rsvp === 'confirmed');
export function requireThat(ok, message) { if (!ok) throw new Error(message); }
export function blank(name = 'Our wedding') {
  return { id:uid(), name, date:'', description:'', revision:0,
    venue:{ name:'', type:'ballroom', widthMetres:30, heightMetres:20 }, amenities:[],
    groups:[], tables:[], guests:[], rules:[], assignments:{}, approved:{}, neighborPreferences:[],
    activity:[], requirements:'', requirementsResolved:true, chat:{turns:[], facts:{}, voiceLanguage:'en-IN'} };
}

export function table(p, size=10, shape='round', index=p.tables.length) {
  const cols = Math.max(1,Math.floor(p.venue.widthMetres/3));
  return {id:uid(), name:'Table '+(index+1), shape, topology:shape==='row'?'path':'cycle',
    xMetres:1.5+3*(index%cols), yMetres:1.5+3*Math.floor(index/cols),
    chairs:Array.from({length:size},(_,i)=>({id:uid(),label:String(i+1),warm:false,wheelchair:false}))};
}

export function practice() {
  const p=blank('Winter wedding · Practice');
  p.practice=true;
  p.venue.name='Rose Hall';
  p.description='Sample interests and scripted events. All guests are fictional.';
  p.amenities=[{id:uid(),type:'band',xMetres:28,yMetres:18},{id:uid(),type:'entrance',xMetres:2,yMetres:18}];
  for(let i=1;i<=40;i++) {
    const t=table(p);
    p.tables.push(t);
    for(let j=1;j<=10;j++) {
      Object.assign(t.chairs[j-1],{warm:i<=12,wheelchair:i===8&&j===9});
      if((i===8&&j>8)||(i===12&&j===10)) continue;
      const id=uid(), seat=t.chairs[j-1].id;
      p.guests.push({id,name:i===8&&j===8?'Neha':'Guest '+i+'–'+j, family:'Party '+i,
        rsvp:'confirmed',type:'adult',attendance:'expected',warmRequired:i===2&&j<=2,
        meal:j%3?'Vegetarian':'Jain',interests:[i%2?'Cricket':'Films',j%2?'Music':'Travel'],
        pin:i===8&&j<=7?seat:null});
      p.assignments[id]=seat;
    }
  }
  const late=['Dadi Sharma','Priya Sharma','Rohit Sharma'].map((name,i)=>({id:uid(),name,family:'Sharma',
    rsvp:'pending',wheelchair:!i,warmRequired:!i,meal:i?'Vegetarian':'Jain',interests:['Music','Cricket']}));
  p.guests.push(...late);
  p.rules.push({id:uid(),type:'together',guests:late.map(g=>g.id),mandatory:true});
  p.groups=[...new Set(p.guests.map(g=>g.family))];
  p.lateIds=late.map(g=>g.id);
  p.neha=p.guests.find(g=>g.name==='Neha').id;
  p.revision=1;
  approve(p);
  return p;
}

export function seats(p) {
  return new Map(p.tables.flatMap((t,index)=>t.chairs.map((c,position)=>[c.id,{t,c,index,position}])));
}

export function validate(p, assignments=p.assignments, complete=true) {
  const issues=[], lookup=seats(p), people=new Map(p.guests.map(g=>[g.id,g])), used=new Map(), pins=new Map();
  const warn=(message,guests=[],tableId,ruleId)=>issues.push({message,guests,tableId,ruleId});
  if (p.requirementsResolved===false || p.pendingQuestion) warn(p.pendingQuestion || 'Resolve the original instruction.');
  if (p.importIssues?.length) warn('Resolve '+p.importIssues.length+' import issues.');
  if (complete&&!confirmed(p).length) warn('Confirm at least one guest.');
  for(const [gid,cid] of Object.entries(assignments)){
    const guest=people.get(gid), s=lookup.get(cid);
    if(!guest||guest.rsvp!=='confirmed'||!s) warn('Invalid assignment for '+(guest?.name||gid),[gid]);
    if(used.has(cid)) warn('Two guests share one chair.',[gid,used.get(cid)],s?.t.id);
    used.set(cid,gid);
  }
  const active=confirmed(p), waiting=[];
  for(const g of active){
    const s=lookup.get(assignments[g.id]);
    const check=(seat,reason)=>{
      if(g.wheelchair&&!seat.c.wheelchair) warn(g.name+' needs a wheelchair position'+reason,[g.id],seat.t.id);
      if(g.warmRequired&&seat.c.warm!==true) warn(g.name+' requires confirmed warmth'+reason,[g.id],seat.t.id);
    };
    if(g.pin){
      if(!lookup.has(g.pin)) warn(g.name+' has a missing pinned chair.',[g.id]);
      else if(!s||g.pin!==s.c.id) {
        check(lookup.get(g.pin),' at the pin.');
        if(s||complete) warn(g.name+' must retain their pinned chair.',[g.id],s?.t.id);
      }
      if(pins.has(g.pin)) warn('Conflicting pins for '+g.name+' and '+pins.get(g.pin).name,[g.id,pins.get(g.pin).id]);
      pins.set(g.pin,g);
    }
    if(!s) waiting.push(g.id);
    else check(s,' at '+s.t.name+'.');
  }
  if(complete&&waiting.length) warn(waiting.length+' confirmed guests need seats.',waiting);
  if(active.length>lookup.size) warn('Missing '+(active.length-lookup.size)+' chairs.');
  const parent=new Map();
  function root(id) {
    while(parent.has(id)){const next=parent.get(id); if(parent.has(next))parent.set(id,parent.get(next)); id=next;}
    return id;
  }
  const hard=p.rules.filter(r=>r.mandatory!==false);
  const matchesRole=(g,r)=>!!r.role?.trim()&&g?.role?.trim().toLowerCase()===r.role.trim().toLowerCase();
  const members=r=>(r.type==='role'&&!r.guests?.length?active.filter(g=>matchesRole(g,r)).map(g=>g.id):r.guests||[])
    .filter(id=>people.get(id)?.rsvp==='confirmed');
  for(const r of hard.filter(r=>r.type==='together')){
    const ids=members(r);
    for(const id of ids.slice(1)) if(root(id)!==root(ids[0]))parent.set(root(id),root(ids[0]));
  }
  const groups=new Map();
  for(const g of active){
    const key=root(g.id);
    if(!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(g);
  }
  const largest=Math.max(0,...p.tables.map(t=>t.chairs.length));
  for(const gs of groups.values()) if(gs.length>1&&gs.length>largest)
    warn(gs.map(g=>g.name).join(', ')+' need '+gs.length+' seats together. Largest table seats '+largest+'.',gs.map(g=>g.id));
  for(const r of hard){
    const ids=members(r), chairs=ids.map(id=>lookup.get(assignments[id]||people.get(id).pin)).filter(Boolean);
    const tables=chairs.map(s=>s.t.id);
    const report=msg=>warn((r.text||r.type)+' · '+msg,ids,tables[0],r.id);
    if(r.type==='role'&&(!p.guests.some(g=>matchesRole(g,r))||r.guests?.some(id=>!matchesRole(people.get(id),r))))report('Check guest roles.');
    if((r.guests||[]).some(id=>!people.has(id))||r.status&&r.status!=='applied')report('Missing guest or unresolved rule.');
    switch(r.type){
      case 'together': if(new Set(tables).size>1)report('Guests are split across tables.'); break;
      case 'apart': if(ids.length===2&&(root(ids[0])===root(ids[1])||tables.length===2&&tables[0]===tables[1]))report('Guests must sit separately.');break;
      case 'separate': {
        const others=(r.others||[]).filter(id=>people.get(id)?.rsvp==='confirmed');
        const near=new Set(others.map(id=>lookup.get(assignments[id]||people.get(id).pin)?.t.id).filter(Boolean));
        if(!others.length||(r.others||[]).some(id=>!people.has(id)))report('Choose guests on both sides.');
        else if(tables.some(id=>near.has(id)))report('These groups must sit at different tables.');
        else if(ids.some(a=>others.some(b=>root(a)===root(b))))report('A together rule joins guests who must be kept apart.');
        break;
      }
      case 'fixed_table': case 'head_table': {
        const allowed=p.tables.filter(t=>r.tableId?t.id===r.tableId:r.type==='head_table'&&t.headTable);
        if(!allowed.length||tables.some(id=>!allowed.some(t=>t.id===id)))report('Required table unavailable or incorrect.');
        break;
      }
      case 'distribution': case 'role': {
        const allowed=r.tableIds||[];
        if(!allowed.length||allowed.some(id=>!p.tables.some(t=>t.id===id))||tables.some(id=>!allowed.includes(id)))report('Check participating tables.');
        if(r.type==='distribution'&&allowed.some(id=>tables.filter(x=>x===id).length>Math.ceil(ids.length/allowed.length)))report('Too many group members at one table.');
        break;
      }
      case 'precedence': {
        const ranks=chairs.map(s=>s.t.precedence??s.index+1);
        if(ranks.some((v,i)=>i&&v<ranks[i-1]))report('Precedence order violated.');
        break;
      }
      case 'proximity': {
        const a=p.amenities.find(a=>a.id===r.amenityId);
        if(!a||!Number.isFinite(r.distanceMetres)||chairs.some(({t})=>{
          const d=Math.hypot(t.xMetres-a.xMetres,t.yMetres-a.yMetres);
          return !Number.isFinite(d)||(r.direction==='near'?d>r.distanceMetres:d<r.distanceMetres);
        }))report('Check the measured distance to '+(a?.type||'the missing venue object')+'.');
        break;
      }
      default:report('Unsupported mandatory rule.');
    }
  }
  return issues;
}

export function assertStructure(p) {
  const chairs=p.tables.flatMap(t=>t.chairs);
  requireThat(p.guests.length<=MAX_GUESTS&&p.tables.length<=MAX_TABLES&&chairs.length<=MAX_CHAIRS,'Plan exceeds capacity.');
  for(const rows of [p.guests,p.tables,chairs,p.rules,p.amenities]){
    requireThat(rows.every(r=>typeof r.id==='string'&&r.id&&!Object.hasOwn(Object.prototype,r.id))&&new Set(rows.map(r=>r.id)).size===rows.length,'Missing or duplicate identifiers.');
  }
  for(const t of p.tables){
    requireThat(t.name?.trim()&&t.chairs.length>0&&t.chairs.length<=30,'Each table needs a name and 1–30 chairs.');
    requireThat(!t.shape||['round','square','rectangle','banquet','row'].includes(t.shape),'Unknown table shape.');
    requireThat(!t.topology||['path','cycle'].includes(t.topology),'Check the neighbour order.');
    for(const key of ['widthMetres','heightMetres','xMetres','yMetres','rotation','precedence']){
      requireThat(t[key]==null||Number.isFinite(t[key])&&(!['widthMetres','heightMetres'].includes(key)||t[key]>0),'Check '+key+' for '+t.name);
    }
  }
  const ids=new Set(chairs.map(c=>c.id));
  for(const g of p.guests){
    requireThat(g.name?.trim()&&['pending','confirmed','declined'].includes(g.rsvp),'Check guest name or RSVP.');
    requireThat(g.rsvp==='confirmed'||!(g.attendance==='present'||g.present),'Confirm '+g.name+' before checking in.');
    requireThat(!g.pin||ids.has(g.pin)&&g.rsvp==='confirmed','Release '+g.name+'’s pin before removing the chair or changing RSVP.');
  }
}

export function approve(p, changes=[]) {
  assertStructure(p);
  const problems=validate(p);
  requireThat(!problems.length,problems[0]?.message);
  const { approved, approvedSnapshot, approvedRevision, chat, activity, ...snapshot }=p;
  p.approvedSnapshot=structuredClone({...snapshot,changes});
  p.approved={...p.assignments};
  p.approvedRevision=p.revision;
}

export function solverInput(p) {
  const { guests,tables,rules,amenities,venue,neighborPreferences,approved,approvedSnapshot,priority }=p;
  const { backdrop, ...room }=venue||{};
  return { guests,tables,rules,amenities,venue:room,neighborPreferences,approved,priority,
    approvedGuests:(approvedSnapshot?.guests||[]).map(({id,name,meal,family,dietary})=>({id,name,meal,family,dietary})),
    approvedChairTables:Object.fromEntries((approvedSnapshot?.tables||[]).flatMap(t=>t.chairs.map(c=>[c.id,t.id]))) };
}

export function occupants(p,tableId){
  const ids=new Set(p.tables.find(t=>t.id===tableId)?.chairs.map(c=>c.id));
  return p.guests.filter(g=>ids.has((p.assignments||p.approved)[g.id]));
}
export function tableCard(p,tableId) {
  const byTag=new Map();
  for(const g of occupants(p,tableId)) for(const tag of new Set((g.interests||[]).map(x=>x.toLowerCase().trim()).filter(Boolean))){
    if(!byTag.has(tag))byTag.set(tag,[]);
    byTag.get(tag).push(g.id);
  }
  const sharedTags=[...byTag.keys()].filter(tag=>byTag.get(tag).length>=2).sort()
    .sort((a,b)=>byTag.get(b).length-byTag.get(a).length).slice(0,1);
  return {tableId,sharedTags,guestIds:byTag.get(sharedTags[0])||[],evidence:!!sharedTags.length,
    topic:sharedTags.length?'What got you interested in '+sharedTags[0]+'?':'What is a celebration you remember fondly?'};
}

export function explain(p,guestId) {
  const g=p.guests.find(g=>g.id===guestId);
  requireThat(g,'Unknown guest.');
  const s=seats(p).get(p.assignments[guestId]);
  if(!s)return g.name+' is waiting for a seat.';
  const mates=occupants(p,s.t.id).filter(v=>v.id!==guestId);
  const adjacent=mates.filter(v=>{
    const delta=Math.abs(s.t.chairs.findIndex(c=>c.id===p.assignments[v.id])-s.position);
    return delta===1||s.t.topology!=='path'&&delta===s.t.chairs.length-1;
  });
  const names=list=>list.map(g=>g.name).join(', ')||'none';
  const reasons=[g.pin&&'pinned chair',g.warmRequired&&'required warmth',g.wheelchair&&'wheelchair space',
    ...p.rules.filter(r=>r.guests?.includes(g.id)||r.type==='role'&&r.role===g.role).map(r=>(r.mandatory===false?'preference for ':'required ')+(r.text||r.type))].filter(Boolean);
  const distances=p.amenities.map(a=>[a.type,Math.hypot(s.t.xMetres-a.xMetres,s.t.yMetres-a.yMetres)]).filter(([,v])=>Number.isFinite(v));
  const shared=(g.interests||[]).filter(tag=>mates.some(m=>m.interests?.includes(tag)));
  return [g.name+' sits at '+s.t.name+', chair '+s.c.label+'.',
    reasons.length?'Rules and preferences include '+reasons.join(', ')+'.':'No individual placement rule is recorded.',
    g.family?'Family · '+g.family:null,'Neighbours · '+names(adjacent),'Tablemates · '+names(mates),
    shared.length?'Shared interests · '+shared.join(', '):null,
    ...distances.map(([name,v])=>name+' · '+v.toFixed(1)+' m')].filter(Boolean).join('\n');
}
