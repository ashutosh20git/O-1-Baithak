import { tableCard } from './operations.mjs';
import { difference } from './revisions.mjs';
import { icebreaker } from './extras.mjs';
import { pdf, xlsx } from './files.mjs';

export const papers = {Letter:[215.9,279.4],A4:[210,297],A3:[297,420],A2:[420,594],A1:[594,841]};
export const sections = {floor:'Floor plan',directory:'Guest directory',tables:'Table rosters',tableCards:'Table cards',
  place:'Place cards',escort:'Escort cards',topics:'Conversation cards',kitchen:'Kitchen summary',changes:'Staff changes'};
// Section headings for printed copies in Hindi and Gujarati.
export const sectionNames = {en:sections,
  hi:{floor:'बैठक का नक्शा',directory:'अतिथि सूची',tables:'टेबल सूची',tableCards:'टेबल कार्ड',place:'नाम कार्ड',escort:'मार्गदर्शन कार्ड',topics:'बातचीत कार्ड',kitchen:'रसोई सारांश',changes:'स्टाफ़ बदलाव',legend:'समूह सूची'},
  gu:{floor:'બેઠકનો નકશો',directory:'મહેમાન યાદી',tables:'ટેબલ યાદી',tableCards:'ટેબલ કાર્ડ',place:'નામ કાર્ડ',escort:'માર્ગદર્શક કાર્ડ',topics:'વાતચીત કાર્ડ',kitchen:'રસોડા સારાંશ',changes:'સ્ટાફ ફેરફારો',legend:'જૂથ યાદી'}};

function totals(people) {
  const counts = new Map();
  for(const g of people) counts.set(g.meal,(counts.get(g.meal)||0)+1);
  return [...counts].map(([meal,n])=>meal+' × '+n).join(' · ');
}

// Build every handoff from one snapshot. Explicit fields keep private notes out of exports.
export function chartDocument(plan,draft=!plan.approvedSnapshot) {
  const p=draft?plan:plan.approvedSnapshot;
  if(!p) throw new Error('There is no approved version yet.');
  const assignments=p.assignments||p.approved||{};
  const chairIndex=new Map(p.tables.flatMap(t=>t.chairs.map(c=>[c.id,{t,c}])));
  const guests=p.guests.map(g=>{
    const seat=chairIndex.get(assignments[g.id]);
    return {id:g.id,name:g.name,title:g.title||'',nameLocal:g.nameLocal||'',type:g.type||'',rsvp:g.rsvp,meal:g.meal||'Unspecified',dietary:g.dietary||'',
      tableId:seat?.t.id,table:seat?.t.name||'',chair:seat?.c.label||'',highchair:!!g.highchair};
  }).sort((a,b)=>a.name.localeCompare(b.name));
  const seated=guests.filter(g=>g.rsvp==='confirmed'&&g.tableId);
  const tables=p.tables.map(t=>{
    const members=seated.filter(g=>g.tableId===t.id).sort((a,b)=>String(a.chair).localeCompare(String(b.chair),undefined,{numeric:true}));
    const card=tableCard(p,t.id);
    return {name:t.name,id:t.id,members,meals:totals(members),card:{...card,topic:plan.icebreakers?.[t.id]||(card.evidence?icebreaker({...p,icebreakers:{}},t.id):card.topic)}};
  });
  const changes=(draft?difference(p):p.changes||[]).map(c=>{
    const location=(tid,cid)=>{
      const seat=chairIndex.get(cid);
      return seat?seat.t.name+' · '+seat.c.label:tid||'Unassigned';
    };
    const place=(c.fromLabel||location(c.fromTableId,c.fromChairId))+' → '+(c.toLabel||location(c.toTableId,c.toChairId));
    const food=(meal,dietary)=>[meal||'Unspecified',dietary].filter(Boolean).join(' · ');
    const before=c.fromChairId&&food(c.previousMeal,c.previousDietary);
    const after=c.toChairId&&food(c.meal,c.dietary);
    return [c.name||guests.find(g=>g.id===c.guestId)?.name,place,before&&before!==after?before+' → '+(after||'Cancel meal'):after].filter(Boolean).join(' · ');
  });
  const status=draft?'DRAFT':plan.finalizedRevision===p.revision?'FINAL':'APPROVED';
  return {title:p.name,venue:p.venue?.name,date:p.date,revision:p.revision,status,guests,seated,tables,changes,meals:totals(seated)};
}

export function encodeChart(doc,format) {
  const {status,revision,guests,tables}=doc;
  if(format==='csv') {
    const cell=v=>'"'+String(v).replace(/^(\s*[=+@-])/,"'$1").replaceAll('"','""')+'"';
    return '\uFEFF'+[['Status','Revision','Guest','RSVP','Type','Meal','Dietary','Table','Chair','Highchair'],
      ...guests.map(g=>[status,revision,g.name,g.rsvp,g.type,g.meal,g.dietary,g.table,g.chair,g.highchair])]
      .map(line=>line.map(cell).join(',')).join('\r\n');
  }
  if(format==='xlsx') return xlsx(doc);
  if(format==='pdf') return pdf(doc);
  if(!['md','markdown'].includes(format)) throw new Error('Choose CSV, Markdown, XLSX or PDF.');
  const safe=v=>String(v).replace(/[\r\n]/g,' ').replace(/[\\#*_<>[\]`|]/g,'\\$&');
  return ['# '+safe(doc.title)+' · '+status+' · Revision '+revision,...tables.map(t=>'## '+safe(t.name)+'\n\n'+
    t.members.map(g=>'- '+safe(g.chair)+' · '+safe(g.name)).join('\n'))].join('\n\n');
}

const kinds = {csv:['text/csv;charset=utf-8','csv'],md:['text/markdown;charset=utf-8','md'],markdown:['text/markdown;charset=utf-8','md'],
  xlsx:['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','xlsx'],pdf:['application/pdf','pdf']};
export function exportChart(plan,format='csv',draft) {
  const doc=chartDocument(plan,draft), body=encodeChart(doc,format), [type,ext]=kinds[format];
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([body],{type}));
  link.download='baithak-'+doc.status.toLowerCase()+'-r'+doc.revision+'.'+ext;
  link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  return {format:ext,bytes:body.length,...(format==='pdf'?{pages:body.pages,replacedCharacters:body.replaced}:{})};
}

export function paginate(doc,enabled,width,height,groups=[]) {
  const pages=[];
  const rows=(section,lines)=>{
    const budget=Math.floor((width-26)/2.6);
    const wrap=line=>String(line).match(new RegExp('.{1,'+budget+'}','gu'))||[''];
    const parts=lines.flatMap(wrap);
    const per=Math.floor((height-62)/6.6);
    for(let i=0;i<parts.length;i+=per)pages.push({section,lines:parts.slice(i,i+per)});
  };
  function cards(section,items,w=88,h=44) {
    const cols=Math.floor((width-22)/w), limit=cols*Math.floor((height-55)/h);
    for(let i=0;i<items.length;i+=limit)pages.push({section,w,h,cols,cards:items.slice(i,i+limit)});
  }
  const {seated,tables,meals,changes}=doc;
  if(enabled.floor) {
    pages.push({section:'floor',groups:groups.slice(0,8)});
    if(groups.length>8) {
      const per=Math.floor((height-62)/8);
      for(let i=8;i<groups.length;i+=per) pages.push({section:'legend',groups:groups.slice(i,i+per)});
    }
  }
  if(enabled.directory)rows('directory',seated.map(g=>g.name+' · '+g.table+' · '+g.chair));
  if(enabled.tables)rows('tables',tables.flatMap(t=>t.members.map(g=>t.name+' · '+g.chair+' · '+g.name)));
  if(enabled.tableCards)cards('tableCards',tables.map(t=>[t.name]));
  if(enabled.place)cards('place',seated.map(g=>[(g.title?g.title+' ':'')+g.name,g.nameLocal]));
  if(enabled.escort)cards('escort',seated.map(g=>[g.name,g.table]));
  if(enabled.topics)cards('topics',tables.map(t=>[t.name,t.card.topic,t.card.sharedTags.length?'Shared interest':'No shared interests recorded']),88,65);
  if(enabled.kitchen)rows('kitchen',['All seated guests · '+seated.length+' · '+meals,...tables.flatMap(t=>[
    t.name+' · '+t.meals,...t.members.map(g=>[g.chair,g.name,g.meal,g.dietary&&'⚠ '+g.dietary,g.highchair&&'Highchair'].filter(Boolean).join(' · '))])]);
  if(enabled.changes)rows('changes',changes.length?changes:['No changes recorded for this revision.']);
  return pages;
}
