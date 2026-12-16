import { MAX_CHAIRS, MAX_TABLES } from '@baithak/config/limits';
import { approve, blank, uid, table } from './operations.mjs';
import { dimensions } from './venue-model.mjs';

export function dinner(){
  const p=blank('Family dinner · Practice');
  p.practice='dinner';
  p.description='Fictional guests and sample interests. Try moving the two guests named Raj.';
  p.venue={name:'Courtyard',type:'restaurant',widthMetres:10,heightMetres:6};
  p.tables=[table(p,4,'row',0),table(p,4,'round',1)];
  p.tables.forEach((t,i)=>Object.assign(t,{xMetres:2.5+5*i,yMetres:3}));
  p.groups=['Sen','Rao'];
  p.guests=['Asha','Raj','Dev','Maya','Raj','Diya'].map((name,i)=>({
    id:uid(),name,family:p.groups[i<4?0:1],rsvp:'confirmed',attendance:'expected',
    interests:[i%2?'Books':'Films'],meal:i===1?'Jain':'Vegetarian'
  }));
  p.guests.forEach((g,i)=>p.assignments[g.id]=p.tables[Math.floor(i/4)].chairs[i%4].id);
  const [a,b,c,d]=p.guests;
  p.neighborPreferences=[{guestId:b.id,neighborGuestId:d.id,value:1},{guestId:c.id,neighborGuestId:a.id,value:1}];
  p.revision=1;
  approve(p);
  return p;
}

export function copyEvent(source,roomOnly=false) {
  const p=blank(source.name+(roomOnly?' · Venue template':' · Copy'));
  if(roomOnly) {
    p.venue=structuredClone(source.venue);
    p.tables=structuredClone(source.tables);
    p.amenities=structuredClone(source.amenities);
    p.priority=source.priority;
    return p;
  }
  const clone=structuredClone(source);
  clone.id=p.id;
  clone.name=p.name;
  clone.activity=[];
  for(const k of ['shared','share','owner','role','sharedId','shareId','live','version','remoteRevision'])delete clone[k];
  if(clone.approvedSnapshot) {
    clone.approvedSnapshot.id=clone.id;
    clone.approvedSnapshot.name=clone.name;
  }
  return clone;
}

export function setupEvent(values) {
  const {name,date,description,venue,type,priority,shape}=values;
  const width=Number(values.width), height=Number(values.height), count=Number(values.count), size=Number(values.size);
  if(!name.trim()||!Number.isInteger(count)||count<0||count>MAX_TABLES||!Number.isInteger(size)||size<1||size>30||count*size>MAX_CHAIRS)
    throw new Error('Enter an event title and stay within 1,000 tables, 30 places each and 6,000 chairs.');
  const p=blank(name.trim());
  Object.assign(p,{date,description,priority,venue:{type,name:venue,widthMetres:width,heightMetres:height}});
  const dims=dimensions(shape,size);
  const gap=priority==='dancing'?4:priority==='arrivals'?2:0;
  const cols=Math.max(1,Math.floor(width/(dims.widthMetres+1.1)));
  const rows=Math.max(1,Math.floor((height-gap)/(dims.heightMetres+1.1)));
  if(count && (count>rows*cols || width<dims.widthMetres+1.1||height-gap<dims.heightMetres+1.1))
    throw new Error('The room is too small for this layout. Increase its dimensions or reduce the table count.');
  const across=Math.max(1,Math.min(cols,Math.max(Math.ceil(count/rows),Math.ceil(Math.sqrt(count*width/(height-gap))))));
  for(let i=0;i<count;i++){
    p.tables.push({...table(p,size,shape),...dims,xMetres:(i%across+.5)*width/across,
      yMetres:(Math.floor(i/across)+.5)*(height-gap)/Math.ceil(count/across)});
  }
  if(gap)p.amenities.push({id:uid(),name:priority==='dancing'?'Dance floor':'Entrance',
    type:priority==='dancing'?'dance_floor':'entrance',widthMetres:Math.min(5,width*.75),
    heightMetres:gap-.4,xMetres:width/2,yMetres:height-gap/2});
  return p;
}

export function exercise(plan) {
  const family=plan.guests.filter(g=>plan.lateIds?.includes(g.id));
  const neha=plan.guests.find(g=>g.id===plan.neha);
  const confirmed=family.length===3&&family.every(g=>g.rsvp==='confirmed');
  const published=confirmed&&family.every(g=>plan.approved[g.id]);
  const failed=plan.tables[1]?.chairs.every(c=>!c.warm);
  return {neha,confirmed,published,failed};
}

export function roomReport(plan,model) {
  const seats=[...model.seats.values()];
  const confirmed=plan.guests.filter(g=>g.rsvp==='confirmed');
  function assess(required,suitable) {
    const requests=confirmed.filter(g=>g[required]);
    const places=seats.filter(c=>c[suitable]);
    return {required:requests.length,met:requests.filter(g=>model.seats.get(model.assignments[g.id])?.[suitable]).length,
      capacity:places.length,open:places.filter(c=>!c.guest).length};
  }
  const previous=plan.approvedSnapshot;
  let movement=null;
  if(previous) {
    const before=new Map(previous.tables.flatMap(t=>t.chairs.map(c=>[c.id,t.id])));
    const moved=Object.entries(previous.assignments).filter(([id,chair])=>model.assignments[id]&&chair!==model.assignments[id]);
    movement={chairs:moved.length,tables:moved.filter(([id,c])=>before.get(c)!==model.seats.get(model.assignments[id])?.tableId).length};
  }
  return {warmth:assess('warmRequired','warm'),access:assess('wheelchair','wheelchair'),movement};
}
