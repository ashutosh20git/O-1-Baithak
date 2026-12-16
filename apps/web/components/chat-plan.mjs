import { buildSeating } from './seating-chat.mjs';
import { confirmed, seats, uid, table, requireThat, assertStructure } from './operations.mjs';

export function sceneFor(p, columns, summary=[]) {
  if(!p?.tables.length || !Object.keys(p.assignments).length)return null;
  const people=new Map(p.guests.map(g=>[p.assignments[g.id],g]));
  return {count:Object.keys(p.assignments).length,columns:columns||Math.ceil(Math.sqrt(p.tables.length*1.35)),summary,
    venue:p.venue,amenities:p.amenities||[],revision:p.revision,
    tables:p.tables.map(t=>({...t,heater:t.chairs.some(c=>c.warm),chairs:t.chairs.map(c=>{
      const g=people.get(c.id);
      return {...c,name:g?.unnamed?undefined:g?.name,unnamed:!!g?.unnamed};
    })}))};
}

// Row references in the source graph must survive manual additions, removals and reordering.
export function rosterFor(p) {
  const byId=new Map(p.guests.map(g=>[g.id,g]));
  const roster=(p.chat.document?.guests||[]).map(g=>{
    const current=byId.get(g.id);
    byId.delete(g.id);
    return current||{...g,rsvp:'declined'};
  });
  return [...roster,...byId.values()].filter(g=>!g.unnamed);
}

export function chatLayout(base, facts, changes, instructions, line) {
  const existing=base.tables.length>0, settings={...facts};
  const roster=rosterFor(base);
  const untouched=key=>!Object.hasOwn(changes,key);
  if(existing){
    if(untouched('size')&&untouched('tableCount')){
      settings.size=Math.max(...base.tables.map(t=>t.chairs.length));
      settings.tableCount=base.tables.length;
    }
    if(untouched('heaters'))settings.heaters=base.tables.flatMap((t,i)=>t.chairs.some(c=>c.warm)?[i+1]:[]);
    if(untouched('fans'))settings.fans=base.tables.flatMap((t,i)=>t.fan?[i+1]:[]);
    if(untouched('accessible'))settings.accessible=base.tables.flatMap((t,i)=>t.chairs.filter(c=>c.wheelchair).map(()=>i+1));
    if(untouched('count')&&roster.length&&!base.guests.some(g=>g.unnamed))delete settings.count;
    if(untouched('columns'))delete settings.columns;
  }
  const layout=buildSeating(settings,roster,instructions);
  if(!layout.plan)return layout;
  const p=structuredClone(base);
  const reshape=!existing||!untouched('size')||!untouched('tableCount');
  const columns=layout.columns;
  if(!existing){
    p.venue.widthMetres=Math.max(p.venue.widthMetres,3*columns);
    p.venue.heightMetres=Math.max(p.venue.heightMetres,3*Math.ceil(layout.plan.tables.length/columns));
  }
  p.tables=layout.plan.tables.map((spec,i)=>{
    const prior=base.tables[i];
    const t=prior?structuredClone(prior):table(p,spec.chairs.length,'round',i);
    if(!prior||!untouched('columns')){
      t.xMetres=(i%columns+.5)*3;
      t.yMetres=(Math.floor(i/columns)+.5)*3;
    }
    if(!prior||!untouched('fans'))t.fan=spec.fan;
    if(!prior||!untouched('heaters'))t.heater=spec.heater;
    t.chairs=(reshape?spec.chairs:t.chairs).map((_,j)=>{
      const c=prior?.chairs[j], src=spec.chairs[j];
      return {...(c||{id:uid(),label:String(j+1)}),warm:c&&untouched('heaters')?c.warm:src.warm,
        wheelchair:c&&untouched('accessible')?c.wheelchair:src.wheelchair};
    });
    return t;
  });
  const active=roster.filter(g=>g.rsvp==='confirmed'||g.rsvp==='pending'&&settings.includePending);
  const ids=new Map(), pending=[];
  const guestLookup=new Map(p.guests.map(g=>[g.id,g]));
  p.guests=p.guests.filter(g=>!g.unnamed);
  layout.plan.guests.forEach((g,i)=>{
    const known=guestLookup.get(active[i]?.id);
    const person=known||{id:uid(),name:g.name};
    if(!known)p.guests.push(person);
    if(person.rsvp==='pending')pending.push(person.id);
    Object.assign(person,{rsvp:'confirmed',warmRequired:g.warmRequired,wheelchair:g.wheelchair});
    ids.set(g.id,person.id);
  });
  const previous=base.guests.filter(g=>g.unnamed);
  for(let n=0;n<layout.count-layout.plan.guests.length;n++){
    p.guests.push(previous[n]||{id:uid(),name:'Unnamed '+(n+1),unnamed:true,rsvp:'confirmed'});
  }
  const old=base.rules.filter(r=>r.fromChat);
  p.rules=p.rules.filter(r=>!r.fromChat);
  for(const r of layout.plan.rules){
    const guests=r.guests.map(id=>ids.get(id));
    const target=r.tableId?p.tables[Number(r.tableId.slice(1))-1].id:undefined;
    const same=old.find(x=>x.type===r.type&&x.tableId===target&&x.guests.join()===guests.join());
    p.rules.push(same||{id:uid(),fromChat:true,type:r.type,guests,tableId:target,text:line,mandatory:true});
  }
  requireThat(!base.guests.some(g=>g.pin&&!p.guests.some(a=>a.id===g.id)),'Release affected pins before reducing the headcount.');
  const places=seats(p), attending=new Set(confirmed(p).map(g=>g.id));
  for(const [id,cid] of Object.entries(p.assignments))if(!places.has(cid)||!attending.has(id))delete p.assignments[id];
  p.pendingQuestion='';
  p.requirementsResolved=true;
  assertStructure(p);
  return {...layout,plan:p,pending};
}

function normalized(value){return (value||'').toLowerCase().trim().replaceAll('’',"'");}

export function localIntent(p,text) {
  const line=text.trim().replace(/[?.!]+$/,'').replace(/^please /i,'');
  const d=structuredClone(p);
  const roster=rosterFor(d);
  function choose(name){
    const label=normalized(name);
    const matches=roster.filter((g,i)=>label==='@'+(i+1)||normalized(g.name)===label||normalized(g.name).split(' ')[0]===label);
    if(matches.length!==1){
      const options=matches.map(g=>({ref:'@'+(roster.indexOf(g)+1),label:g.name+' · '+(g.family||'no group')}));
      const error=new Error('Which '+name+'? '+(options.slice(0,12).map(x=>x.ref+' '+x.label).join(', ')||'Use a full name from Guests.'));
      const start=normalized(line).indexOf(label);
      if(start>=0)error.choices=options.slice(0,12).map(x=>({label:x.ref+' '+x.label,ref:x.ref,
        instruction:line.slice(0,start)+x.ref+line.slice(start+label.length)}));
      throw error;
    }
    const guest=d.guests.find(g=>g.id===matches[0].id);
    requireThat(guest,'This guest is no longer in this event.');
    return guest;
  }
  const ids=guests=>{
    requireThat(guests.length,'Select a guest or use a role recorded in Guests.');
    requireThat(guests.every(g=>g.rsvp==='confirmed'),'Confirm the named guests in Guests first.');
    return guests.map(g=>g.id);
  };
  function subject(value){
    const name=normalized(value).replace(/^the /,'');
    if(name.endsWith(' family'))return d.guests.filter(g=>normalized(g.family)===name.slice(0,-7)&&g.rsvp==='confirmed');
    if(name==='children')return d.guests.filter(g=>['infant','child'].includes(g.type)&&g.rsvp==='confirmed');
    if(/^(?:bride's |groom's |my )?(?:grand)?parents$/.test(name)){
      const role=name.includes('grand')?/grand(parent|mother|father)/:/^(?:(?:bride|groom)(?:'s)? )?(?:parent|mother|father)s?\b/;
      return d.guests.filter(g=>g.rsvp==='confirmed'&&role.test(normalized(g.role))&&
        (!/^(bride|groom)/.test(name)||normalized(g.role).startsWith(name.slice(0,5))));
    }
    return value.split(/ and /i).map(choose);
  }
  let m;
  if((m=line.match(/^why (?:was|is) (.+?) (?:assigned|seated|at)(?: to| at)? table #?\d+$/i)))return {command:'explain_seating',args:{guestId:choose(m[1]).id}};
  if(/^show (?:me )?(?:the )?(?:guests who might feel socially isolated|isolated guests)$/i.test(line))return {isolation:true};
  if(/^(?:generate|prepare|open) (?:the )?(?:final )?(?:seating document|seating chart|print studio)$/i.test(line))return {print:true};
  if(/^(?:undo|redo)$/i.test(line))return {command:normalized(line)};
  if((m=line.match(/^(?:show|highlight|find) (?:me )?(.+?) (?:in the room|on the map)$/i)))return {command:'point_at',args:{id:choose(m[1]).id}};
  if((m=line.match(/^(?:make|create|suggest|give me) (?:a )?conversation (?:card|starter) for table #?(\d+)$/i))){
    const t=p.tables[Number(m[1])-1];
    requireThat(t,'Choose a table in this room.');
    return {command:'table_card',args:{tableId:t.id}};
  }
  if(!p.tables.length||!p.guests.length)return null;
  const rule=(type,guests,extra={})=>{
    requireThat(new Set(guests).size===guests.length,'Choose distinct guests.');
    if(['apart','together','precedence'].includes(type))requireThat(guests.length>=2,'Choose at least two attending guests.');
    const item={id:uid(),type,guests,mandatory:true,text,...extra};
    if(!d.rules.some(r=>r.type===type&&r.guests?.join()===guests.join()&&r.tableId===item.tableId&&
      r.mandatory!==false&&item.mandatory!==false&&['together','apart','fixed_table','head_table'].includes(type)))d.rules.push(item);
  };
  if(/^(?:(?:fix|repair|optimise|optimize)(?: the)?(?: seating| arrangement| plan)?(?: with minimum changes)?|seat (?:all )?(?:\d+ )?guests(?: while keeping families together)?)$/i.test(line)){
    const count=line.match(/\d+/);
    if(count&&Number(count[0])!==confirmed(p).length)throw new Error('There are '+confirmed(p).length+' confirmed guests. Check pending replies in Guests first.');
    if(/keeping families together/i.test(line)){
      const groups=Map.groupBy(confirmed(d).filter(g=>g.family),g=>normalized(g.family));
      for(const members of groups.values())if(members.length>1)rule('together',ids(members));
    }
    return {candidate:d,arrangeOnly:!/keeping families together/i.test(line)};
  }
  const arrival=line.match(/^(?:a |the )?(.+?) family (?:just )?confirmed(?: attendance)?(?:[,\.] (?:fix|repair) (?:the )?arrangement(?: with minimum changes)?)?$/i);
  const size=line.match(/^a family of (\d+|two|three|four|five|six|seven|eight|nine|ten) just confirmed(?:[,\.] (?:fix|repair) (?:the )?arrangement(?: with minimum changes)?)?$/i);
  if(arrival||size){
    const groups=Map.groupBy(d.guests.filter(g=>g.family&&g.rsvp==='pending'),g=>normalized(g.family));
    const n=size&&(Number(size[1])||'zero one two three four five six seven eight nine ten'.split(' ').indexOf(normalized(size[1])));
    const options=[...groups].filter(([family,members])=>size?members.length===n:family===normalized(arrival[1]));
    requireThat(options.length===1,'Which family confirmed? '+(options.length?options.map(([name])=>name).join(', '):'Add or confirm them in Guests.'));
    const [family,members]=options[0];
    for(const g of members)Object.assign(g,{rsvp:'confirmed',present:false,attendance:'expected'});
    const group=confirmed(d).filter(g=>normalized(g.family)===family);
    if(group.length>1)rule('together',ids(group));
    return {candidate:d,confirmedIds:ids(members)};
  }
  // Parse every independent clause or fall back as a whole. Never apply half an instruction.
  const clauses=line.split(/(?:[.,;]\s*|\s+and\s+)(?:and )?(?=(?:keep|seat|separate|move|put|make sure|pin|spread)\b)/i);
  if(clauses.length>12)throw new Error('Please give up to twelve instructions at once.');
  for(const clause of clauses){
    const part=clause.replace(/^make sure (.+?) sits? /i,'keep $1 ');
    if((m=part.match(/^separate (.+?) and (.+?)( without moving my parents)?$/i))){
      rule('apart',ids([choose(m[1]),choose(m[2])]));
      if(m[3]){
        const parents=subject('my parents');
        requireThat(parents.length&&parents.every(g=>d.assignments[g.id]),'Mark the parents’ roles and seat them first.');
        for(const g of parents)g.pin=d.assignments[g.id];
      }
    }else if((m=part.match(/^keep (.+?) near (?:a |the )?heaters?(?: and away from (?:the )?(?:DJ|speakers|band))?$/i))){
      const guests=subject(m[1]);
      ids(guests);
      for(const g of guests)g.warmRequired=true;
      if(/away from/i.test(part))zone(guests,'far','dj');
    }else if((m=part.match(/^(?:seat|keep|put) (.+?) (away from|near) (?:the )?(DJ|speakers|band|dance floor|entrance|buffet|bar)$/i))){
      zone(subject(m[1]),normalized(m[2])==='near'?'near':'far',normalized(m[3]));
    }else if((m=part.match(/^(?:seat|keep|put) (.+?) at (?:the )?head table$/i))){
      requireThat(p.tables.some(t=>t.headTable),'Designate a head table in Venue first.');
      rule('head_table',ids(subject(m[1])));
    }else if((m=part.match(/^spread (.+?) across tables? ([\d, ]+(?: and \d+)?)$/i))){
      const targets=m[2].match(/\d+/g)?.map(n=>d.tables[Number(n)-1]);
      requireThat(targets?.every(Boolean)&&new Set(targets).size===targets.length,'Choose distinct table numbers in this room.');
      rule('distribution',ids(subject(m[1])),{tableIds:targets.map(t=>t.id)});
    }else if((m=part.match(/^pin (.+?)(?: at table #?(\d+) chair #?(\d+))?$/i))){
      const g=choose(m[1]);
      const chair=m[2]?p.tables[Number(m[2])-1]?.chairs[Number(m[3])-1]?.id:p.assignments[g.id];
      requireThat(chair&&g.rsvp==='confirmed'&&!g.pin,'Choose an existing chair and a confirmed guest without a pin.');
      g.pin=chair;
    }else if((m=part.match(/^(?:seat|keep|put) (.+?) (together|apart)$/i))){
      const members=ids(subject(m[1]));
      requireThat(normalized(m[2])!=='apart'||members.length===2,'Choose two people to separate.');
      rule(normalized(m[2]),members);
    }else if((m=part.match(/^(?:move|seat|put) (.+?) (?:to|at|on) table #?(\d+)$/i))){
      const target=d.tables[Number(m[2])-1];
      requireThat(target,'Choose a table in this room.');
      const members=ids(subject(m[1]));
      // A correction supersedes this assistant's previous single-person target.
      d.rules=d.rules.filter(r=>!(r.type==='fixed_table'&&r.chatTarget&&r.guests.length===1&&members.includes(r.guests[0])));
      rule('fixed_table',members,{tableId:target.id,chatTarget:true});
    }else return null;
  }
  function zone(guests,direction,object){
    const types=['dj','band','speakers'].includes(object)?['band','dj','speakers']:[object.replace(' ','_')];
    const objects=p.amenities.filter(a=>types.includes(a.type));
    requireThat(objects.length===1,'Place one '+object+' in Venue, or select a specific object in Rules.');
    rule('proximity',ids(guests),{direction,amenityId:objects[0].id,mandatory:false});
  }
  return {candidate:d};
}

// A stated RSVP is a fact in the draft. A proposed seating is a separate decision.
export function arrivalPatch(plan, confirmedIds) {
  if(!confirmedIds?.length)return {};
  const ids=new Set(confirmedIds);
  return {guests:plan.guests.map(g=>ids.has(g.id)&&g.rsvp==='pending'
    ? {...g,rsvp:'confirmed',attendance:'expected',present:false}:g)};
}
