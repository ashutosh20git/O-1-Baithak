export const shapes = {round:'Round', square:'Square', rectangle:'Rectangle', banquet:'Banquet', row:'Ceremony row'};
export const objects = {entrance:'Entrance', stage:'Stage / mandap', band:'Band / speakers', dance_floor:'Dance floor', buffet:'Buffet', bar:'Bar',
  restrooms:'Restrooms', photo_booth:'Photo booth', cake:'Cake table', gifts:'Gifts', heater:'Heater', fan:'Fan',
  dj:'DJ', warm_zone:'Warm zone', draughty_zone:'Draughty zone'};

export const isZone = a=>a?.type==='warm_zone'||a?.type==='draughty_zone';
export function chairsInZone(zone,seats) {
  if(!isZone(zone))return [];
  const angle=zone.rotation*Math.PI/180, cos=Math.cos(angle), sin=Math.sin(angle);
  return [...seats.values()].filter(c=>{
    const x=c.x-zone.x,y=c.y-zone.y;
    return Math.abs(x*cos+y*sin)<=zone.w/2 && Math.abs(y*cos-x*sin)<=zone.h/2;
  });
}

export function dimensions(shape, count) {
  const size = Math.max(1.6, count * .18);
  const [widthMetres,heightMetres] = ({
    row:[count * .58, .5], banquet:[Math.max(4, Math.ceil(count/2)*.65), 1],
    rectangle:[Math.max(2.4, count*.3), 1.2]
  })[shape] || [size, size];
  return {widthMetres,heightMetres};
}

function seat(t, i) {
  const {w,h,shape,chairs} = t, n = chairs.length;
  if (shape === 'row') return [(i+.5)*w/n-w/2,0];
  if (shape === 'round') return [Math.sin(i*2*Math.PI/n)*(w/2+.28),-Math.cos(i*2*Math.PI/n)*(h/2+.28)];
  const top = shape === 'banquet' ? Math.ceil(n/2) : Math.ceil(n*w/(2*w+2*h));
  const right = Math.ceil(n/2)-top;
  if (i < top) return [(i+.5)*w/top-w/2,-h/2-.28];
  if (i < top+right) return [w/2+.28,(i-top+.5)*h/right-h/2];
  const bottom = Math.min(top,n-top-right);
  if (i < top+right+bottom) return [w/2-(i-top-right+.5)*w/bottom,h/2+.28];
  return [-w/2-.28,h/2-(i-top-right-bottom+.5)*h/(n-top-right-bottom)];
}

function geometry(item, index, roomWidth, offset) {
  const table = !!item.chairs, shape = item.shape || 'round';
  const defaults = table ? dimensions(shape,item.chairs.length) : {widthMetres:2,heightMetres:1};
  const w = item.widthMetres || defaults.widthMetres;
  const h = table && ['round','square'].includes(shape) ? w : item.heightMetres || defaults.heightMetres;
  const cols = Math.max(1,Math.floor(roomWidth/3.2));
  const x = item.xMetres ?? (index%cols+.5)*3.2, y = item.yMetres ?? (Math.floor(index/cols)+.5)*3.2;
  const rotation = item.rotation || 0, rad = rotation*Math.PI/180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const padding = table && shape !== 'row' ? .49 : 0;
  const rx = w/2+padding, ry = h/2+padding;
  const circle = table && shape === 'round';
  const dx = circle ? rx : Math.abs(rx*cos)+Math.abs(ry*sin);
  const dy = circle ? ry : Math.abs(rx*sin)+Math.abs(ry*cos);
  const result = {...item,name:item.name||objects[item.type]||item.type||'Object',shape,x,y,w,h,dx,dy,rotation,...(item.id === offset?.id ? offset : {})};
  if (table) result.chairs = item.chairs.map((c,i) => {
    const [autoX,autoY] = seat(result,i);
    // Manual positions follow the table. The solver still uses chair array order for adjacency.
    const u=c.localXMetres??autoX, v=c.localYMetres??autoY;
    return {...c,label:c.label || String(i+1),tableId:item.id,localX:u,localY:v,
      x:result.x+u*cos-v*sin,y:result.y+u*sin+v*cos};
  });
  return result;
}

export function venueModel(plan, drag) {
  const width = plan.venue?.widthMetres || 30, height = plan.venue?.heightMetres || 20;
  const assignments = plan.assignments || plan.approved || {};
  const byChair = new Map(plan.guests.map(g=>[assignments[g.id],g]));
  const tables = plan.tables.map((t,i)=>geometry(t,i,width,drag));
  const seats = new Map();
  for (const t of tables) for (const c of t.chairs) {
    c.guest = byChair.get(c.id);
    seats.set(c.id,c);
  }
  const amenities = (plan.amenities || []).map((a,i)=>geometry(a,i,width,drag));
  const groups = new Map();
  for (const g of plan.guests) if (g.family && !groups.has(g.family))
    groups.set(g.family,`hsl(${Math.round((groups.size*137.5+333)%360)},52%,42%)`);
  return {width,height,tables,amenities,seats,groups,assignments};
}

// Rotated bounding boxes include chair clearance. Show possible collisions during a drag.
export function warnings({width,height,tables,amenities}) {
  const list = [...tables,...amenities.filter(a=>!a.hidden)].sort((a,b)=>a.x-a.dx-(b.x-b.dx));
  const issues = [];
  for (const [i,a] of list.entries()) {
    if (a.x<a.dx || a.x+a.dx>width || a.y<a.dy || a.y+a.dy>height)
      issues.push({tableId:a.id,message:a.name+' extends outside the room.'});
    if(isZone(a)) continue;
    if(a.chairs)for(const c of a.chairs) {
      if(c.localXMetres==null && c.localYMetres==null)continue;
      if(c.x<.225||c.x>width-.225||c.y<.225||c.y>height-.225)
        issues.push({tableId:a.id,message:a.name+' chair '+c.label+' extends outside the room.'});
      const other=a.chairs.find(b=>b!==c&&Math.hypot(c.x-b.x,c.y-b.y)<.45);
      if(other)issues.push({tableId:a.id,message:a.name+' chair '+c.label+' overlaps chair '+other.label+'.'});
    }
    for (let j=i+1;j<list.length;j++) {
      const b = list[j];
      if (b.x-b.dx >= a.x+a.dx) break;
      if(isZone(b))continue;
      if (Math.abs(a.y-b.y) >= a.dy+b.dy) continue;
      if (a.chairs && b.chairs && a.shape==='round' && b.shape==='round' && Math.hypot(a.x-b.x,a.y-b.y)>=a.dx+b.dx) continue;
      issues.push({tableId:a.id,otherId:b.id,message:a.name+' may overlap '+b.name+'.'});
    }
  }
  return issues;
}

export const attendance = {present:'#157862',absent:'#ca792f',cancelled:'#9d3541',expected:'#817ca7'};
export const fitKey = {'Strong':'#10635a','Moderate':'#55a386','Low':'#d89547','Unknown':'#b0a9a4'};
export function seatColour(guest, groups, mode, fit) {
  if (!guest) return '#fff';
  if (mode==='attendance') return attendance[guest.attendance] || (guest.present ? attendance.present : attendance.expected);
  if (mode==='fit') return fit == null ? fitKey.Unknown : fit>=.6 ? fitKey.Strong : fit>=.3 ? fitKey.Moderate : fitKey.Low;
  return groups.get(guest.family) || '#793949';
}
