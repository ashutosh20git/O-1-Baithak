const aliases = {
  name:'name',fullname:'name',guestname:'name',firstname:'first',lastname:'last',
  rsvp:'rsvp',status:'rsvp',family:'family',party:'family',group:'family',
  meal:'meal',mealchoice:'meal',dietary:'dietary',role:'role',type:'type',
  wheelchair:'wheelchair',warm:'warmRequired',warmrequired:'warmRequired',highchair:'highchair',
  attendance:'attendance',gender:'gender',needs:'needs',notes:'notes',interests:'interests',
  favorites:'favorites',favourites:'favorites',priority:'priority'
};
const statuses = new Map([['yes','confirmed'],['no','declined'],['confirmed','confirmed'],
  ['declined','declined'],['pending','pending'],['awaiting reply','pending']]);
export const attendanceOf = g=>g.attendance || (g.present?'present':'expected');
export function reviewPaste(text,defaultFamily='',defaultReply='pending') {
  const lines=text.split(/\r?\n/).map(row=>row.split('\t').map(v=>v.trim()));
  const labels=lines[0].map(name=>aliases[name.toLowerCase().replace(/[^a-z]/g,'')]);
  const header=labels.includes('name') || (labels.includes('first')&&labels.includes('last'));
  const guests=[],issues=[],unknown=[];
  if(header) labels.forEach((key,i)=>{if(!key)unknown.push(lines[0][i]);});
  lines.forEach((cells,index)=>{
    if((header&&!index)||!cells.some(Boolean))return;
    const reject=reason=>issues.push({row:index+1,reason,source:cells.join('\t')});
    if(!header&&cells.length>1)return reject('Add a Name heading.');
    if(header&&cells.length!==labels.length)return reject('Check the number of columns.');
    const fields={};
    if(header) labels.forEach((k,i)=>{if(k)fields[k]=cells[i];});
    fields.name=header?fields.name||[fields.first,fields.last].filter(Boolean).join(' '):cells[0];
    delete fields.first;delete fields.last;
    if(!fields.name)return reject('Missing name.');
    fields.family ||= defaultFamily;
    fields.rsvp=statuses.get((fields.rsvp||defaultReply).toLowerCase());
    if(!fields.rsvp)return reject('Unknown RSVP.');
    for(const k of ['interests','favorites'])if(k in fields)
      fields[k]=fields[k].split(/[,;]/).map(x=>x.trim()).filter(Boolean);
    if(fields.favorites?.length && (fields.favorites.length<2||fields.favorites.length>4))return reject('Choose 2–4 favourites.');
    if('priority' in fields){
      if(!fields.priority)delete fields.priority;
      else if(!Number.isFinite(+fields.priority))return reject('Check priority.');
      else fields.priority=+fields.priority;
    }
    for(const k of ['wheelchair','warmRequired','highchair']) {
      if(!(k in fields)) continue;
      if(!/^(yes|no|true|false|1|0|required|)$/i.test(fields[k]))return reject('Check '+k+'.');
      fields[k]=/^(yes|true|1|required)$/i.test(fields[k]);
    }
    if(fields.attendance) {
      fields.attendance=fields.attendance.toLowerCase();
      if(!['present','absent','expected','cancelled'].includes(fields.attendance))return reject('Unknown attendance.');
      if(fields.attendance==='present' && fields.rsvp!=='confirmed')return reject('Confirm attendance before check-in.');
      if(fields.attendance==='cancelled')fields.rsvp='declined';
    }
    guests.push(fields);
  });
  return {guests,issues,unknown,header};
}

export function statistics(plan) {
  const used=new Set(),meals=new Map(),byTable=new Map();
  const totals={confirmed:0,pending:0,declined:0,present:0,seated:0};
  for(const g of plan.guests) {
    totals[g.rsvp]++;
    if(g.rsvp!=='confirmed')continue;
    if(attendanceOf(g)==='present') totals.present++;
    const meal=g.meal||'Unspecified';
    meals.set(meal,(meals.get(meal)||0)+1);
    if(plan.assignments[g.id])used.add(plan.assignments[g.id]);
  }
  for(const t of plan.tables) {
    const occupied=t.chairs.filter(c=>used.has(c.id)).length;
    totals.seated+=occupied;
    byTable.set(t.id,t.chairs.length-occupied);
  }
  return {...totals,waiting:totals.confirmed-totals.seated,meals,byTable};
}
