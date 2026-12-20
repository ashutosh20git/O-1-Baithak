import { uid, requireThat as check, table, seats, assertStructure, confirmed, validate, occupants, explain, tableCard } from './operations.mjs';
import { objects } from './venue-model.mjs';

// Parameter names are shared by the organizer's catalogue and browser tools.
// Equivalent actions from the two source catalogues share one execution path.
export const tools = {
  share_plan:'message', ask_human:'question', point_at:'id', get_recent_activity:'', wrap_up:'',
  get_seating_chart:'', update_venue:'changes', update_venue_dimensions:'widthMetres heightMetres',
  list_guests:'query?', explain_seating:'guestId', save_checkpoint:'name', restore_checkpoint:'name',
  add_guest:'name changes?', update_guest:'guestId changes', remove_guest:'guestId', import_guests:'guests',
  add_group:'name', remove_group:'name', add_table:'name capacity shape?', add_constraint:'rule',
  remove_constraint:'ruleId', list_constraints:'', undo:'', redo:'', reset_chart:'', load_sample_wedding:'',
  seat_guest:'guestId chairId', unseat_guest:'guestId', swap_guests:'guestId otherGuestId',
  pin_guest:'guestId chairId?', unpin_guest:'guestId', auto_arrange:'', propose_arrangement:'',
  update_table:'tableId changes', remove_table:'tableId', clear_seating:'', list_unseated:'',
  list_violations:'', export_chart:'format?', get_chart_document:'', finalize_chart:'',
  build_taste_profiles:'guestId', apply_constraint:'rule', seat_guests:'', explain_table:'tableId',
  table_card:'tableId', ask_organizer:'question', present_plan:'',
  add_amenity:'type name? xMetres? yMetres?', update_amenity:'amenityId changes', remove_amenity:'amenityId'
};
export const solves = new Set(['auto_arrange','propose_arrangement','seat_guests']);
// What the assistant learns from a solve. A failed one names the conflicting requirements and the
// single changes the solver verified would allow a seating, so the assistant can offer real alternatives.
export function solveSummary(result) {
  if(result.assignments)return {status:result.status,tableMoves:result.tableMoves,chairMoves:result.chairMoves,
    messages:result.messages,approval:'Pending review'};
  return {status:result.status,messages:result.messages,approval:'Nothing to review',
    conflict:result.explanation?.conflict||[],alternatives:result.explanation?.alternatives||[],
    ...(result.heaterProposal?{spareHeaters:result.heaterProposal.proposed}:{})};
}
export const destructive = new Set(['remove_guest','remove_group','remove_table','remove_amenity','unpin_guest','clear_seating','reset_chart','restore_checkpoint']);
export function lockedReason(name,p,{undo,redo,checkpoints,busy,preview}={}) {
  if(!Object.hasOwn(tools,name))return 'Unknown action';
  if(busy)return 'Wait for this request or cancel it.';
  if(['ask_organizer','ask_human'].includes(name)&&p.pendingQuestion)return 'Resolve the open question in Assistant first.';
  if(preview&&(solves.has(name)||['finalize_chart','ask_organizer','ask_human'].includes(name)))return 'Review or reject the open proposal first.';
  if(name==='finalize_chart'&&p.finalizedRevision===p.revision)return 'This revision is already final.';
  if(name==='undo'&&!undo)return 'No earlier edit';
  if(name==='redo'&&!redo)return 'No edit to redo';
  if(name==='restore_checkpoint'&&!checkpoints)return 'Save a checkpoint first';
  if(solves.has(name)||name==='finalize_chart'){
    if(!p.tables.length||!confirmed(p).length)return 'Add tables and confirm guests first.';
    if(!p.requirementsResolved||p.importIssues?.length||p.pendingQuestion)return 'Resolve outstanding instructions and import issues.';
  }
  if(['get_chart_document','export_chart','present_plan'].includes(name)&&!p.tables.length&&!p.guests.length)return 'Add content first.';
  if(name==='finalize_chart'&&(p.approvedRevision!==p.revision||validate(p).length))return 'Approve a complete valid revision first.';
  if(name==='finalize_chart'&&p.sides?.enabled){
    const waiting=['bride','groom'].filter(k=>p.sides.approvals?.[k]?.revision!==p.approvedRevision);
    if(waiting.length)return 'Waiting for the '+waiting.join(' and ')+'’s side to sign off.';
  }
  if(['seat_guest','pin_guest','update_table','remove_table','explain_table','table_card'].includes(name)&&!p.tables.length)return 'Add a table first.';
  if(['unseat_guest','swap_guests','clear_seating'].includes(name)&&!Object.keys(p.assignments).length)return 'Seat guests first.';
  if(name==='unpin_guest'&&!p.guests.some(g=>g.pin))return 'No pinned guests.';
  if(name==='remove_constraint'&&!p.rules.length)return 'No rules to remove.';
  if(['update_amenity','remove_amenity'].includes(name)&&!p.amenities?.length)return 'Add a venue object first.';
  if(name==='remove_group'&&!p.groups.length)return 'Create a group first.';
  if(tools[name].includes('guestId')&&!p.guests.length)return 'Add guests first.';
  return '';
}

export function inputSchema(name) {
  const properties={}, required=[];
  for(const token of tools[name].split(' ').filter(Boolean)){
    const field=token.replace('?','');
    if(field===token)required.push(field);
    const type=['capacity','widthMetres','heightMetres','xMetres','yMetres'].includes(field)?'number':
      ['changes','rule'].includes(field)?'object':field==='guests'?'array':'string';
    properties[field]={type,...(type==='array'?{items:{type:'object'}}:{})};
  }
  return {type:'object',properties,required,additionalProperties:false};
}

export function checkArgs(name,args){
  const schema=inputSchema(name);
  check(args&&typeof args==='object'&&!Array.isArray(args),'Supply a command object.');
  for(const k of schema.required)check(args[k]!=null,'Missing '+k);
  for(const [k,v] of Object.entries(args)){
    const type=Array.isArray(v)?'array':typeof v;
    check(v!==null&&schema.properties[k]?.type===type&&!(type==='string'&&!v.trim()),'Check '+k);
  }
}

function fields(data,keys){
  check(data&&typeof data==='object'&&!Array.isArray(data),'Provide a record.');
  return Object.fromEntries(Object.entries(data).filter(([k])=>keys.split(' ').includes(k)));
}
const guestKeys='name family role type gender highchair interests favorites rsvp attendance present dietary meal notes warmRequired warmPreferred wheelchair priority needs '+
  'phone relation side title nameLocal outstation city travelMode travelRef arrival from hotel room walker hearing vision nearWashroom earlyDinner elder giftAmount giftItem thanked walkIn portalToken nudgedAt '+
  'vip guardian age';
const flagKeys=['vip','highchair','present','warmRequired','warmPreferred','wheelchair','outstation','walker','hearing','vision','nearWashroom','earlyDinner','elder','thanked','walkIn'];
const tableKeys='name shape topology xMetres yMetres widthMetres heightMetres rotation headTable precedence locked highchairSpaces';
// Deep checks for nested objects: every field a command may set has a type and a range.
const metres=v=>Number.isFinite(v)&&v>=0&&v<=1000;
const tableField={name:v=>typeof v==='string'&&v.trim()&&v.length<=200, shape:v=>['round','square','rectangle','row','oval'].includes(v),
  topology:v=>['cycle','path'].includes(v), xMetres:metres, yMetres:metres, widthMetres:v=>metres(v)&&v>0, heightMetres:v=>metres(v)&&v>0,
  rotation:v=>Number.isFinite(v)&&Math.abs(v)<=360, headTable:v=>typeof v==='boolean', precedence:v=>Number.isFinite(v),
  locked:v=>typeof v==='boolean', highchairSpaces:v=>Number.isInteger(v)&&v>=0&&v<=30};
const amenityField={type:v=>Object.hasOwn(objects,v), name:v=>typeof v==='string'&&v.length<=200, xMetres:metres, yMetres:metres,
  widthMetres:v=>metres(v)&&v>0, heightMetres:v=>metres(v)&&v>0, rotation:v=>Number.isFinite(v)&&Math.abs(v)<=360};
function typed(patch,rules,what){
  for(const [k,v] of Object.entries(patch))check(rules[k]?.(v),'Check '+what+' '+k+'.');
  return patch;
}
function guestPatch(data) {
  const patch=fields(data,guestKeys);
  for(const [k,v] of Object.entries(patch)){
    if(['interests','favorites'].includes(k))check(Array.isArray(v)&&v.length<=100&&v.every(x=>typeof x==='string'&&x.length<=200),'Check '+k);
    else if(flagKeys.includes(k))check(typeof v==='boolean','Check '+k);
    else if(['priority','giftAmount'].includes(k))check(Number.isFinite(v)&&v>=0,'Check '+k+'.');
    else if(k==='age')check(v===null||Number.isFinite(v)&&v>=0&&v<=130,'Check age.');
    else if(k==='side')check(['','bride','groom','both'].includes(v),'Choose bride’s side, groom’s side or both.');
    else check(typeof v==='string'&&v.length<=2000,'Check '+k);
  }
  if(patch.attendance){
    check(['expected','present','absent','cancelled'].includes(patch.attendance),'Choose a valid attendance status.');
    patch.present=patch.attendance==='present';
  }
  if(patch.favorites?.length)check(patch.favorites.length>=2&&patch.favorites.length<=4,'Choose two to four favourites.');
  if(patch.attendance==='cancelled')patch.rsvp='declined';
  if(patch.rsvp&&patch.rsvp!=='confirmed')patch.present=false;
  return patch;
}

// Check a new instruction against fixed facts, leaving movable assignments for repair.
export function checkRule(p,rule,replacing){
  const base={...p,rules:p.rules.filter(r=>r.id!==replacing)};
  const pins=Object.fromEntries(p.guests.filter(g=>g.pin).map(g=>[g.id,g.pin]));
  const prior=new Set(validate(base,pins,false).map(issue=>issue.message));
  mutate(base,'add_constraint',{rule});
  const conflict=validate(base,pins,false).find(issue=>!prior.has(issue.message));
  check(!conflict,conflict?.message);
}

export function mutate(p,name,args){
  checkArgs(name,args);
  const g=p.guests.find(g=>g.id===args.guestId);
  const t=p.tables.find(t=>t.id===args.tableId);
  if(args.guestId)check(g,'Select an existing guest.');
  if(args.tableId)check(t,'Select an existing table.');
  const a=p.assignments;
  const group=args.name?.trim();
  switch(name){
    case 'add_guest': case 'import_guests': {
      const rows=name==='add_guest'?[{...args.changes,name:group}]:args.guests;
      check(rows.length>0&&rows.length<=5000,'Check the guest count.');
      for(const item of rows){
        const row=guestPatch(item);
        check(row.name?.trim(),'Missing guest name.');
        p.guests.push({id:uid(),type:'adult',rsvp:'pending',...row});
        if(row.family&&!p.groups.includes(row.family))p.groups.push(row.family);
      }
      break;
    }
    case 'update_guest': {
      const patch=guestPatch(args.changes);
      if(patch.favorites&&JSON.stringify(patch.favorites)!==JSON.stringify(g.favorites||[])){
        const generated=new Set(g.profileEvidence?.added||[]);
        patch.interests=(patch.interests||g.interests||[]).filter(tag=>!generated.has(tag));
        delete g.profileEvidence;
      }
      if(patch.name&&patch.name!==g.name)delete g.unnamed;
      if(patch.guardian!=null)check(patch.guardian===''||patch.guardian!==g.id&&p.guests.some(x=>x.id===patch.guardian),'Choose a guardian from the guest list.');
      Object.assign(g,patch);
      if(g.family&&!p.groups.includes(g.family))p.groups.push(g.family);
      if(g.rsvp!=='confirmed')delete a[g.id];
      break;
    }
    case 'remove_guest':
      check(!g.pin,'Release this guest’s pin first.');
      check(!p.rules.some(r=>r.guests?.includes(g.id)),'Remove or edit this guest’s rules first.');
      p.neighborPreferences=p.neighborPreferences.filter(x=>x.guestId!==g.id&&x.neighborGuestId!==g.id);
      p.guests=p.guests.filter(row=>row!==g);
      delete a[g.id]; break;
    case 'add_group': check(!p.groups.includes(group),'This group exists.'); p.groups.push(group);break;
    case 'remove_group':
      check(p.groups.includes(group)&&!p.guests.some(g=>g.family===group),'Choose an empty group.');
      p.groups=p.groups.filter(n=>n!==group);break;
    case 'add_table':
      check(Number.isInteger(args.capacity)&&args.capacity>0&&args.capacity<=30,'Choose 1–30 chairs.');
      p.tables.push({...table(p,args.capacity,args.shape), name:group});break;
    case 'update_table': {
      const patch=typed(fields(args.changes,tableKeys),tableField,'table');
      if(patch.shape)patch.topology=patch.shape==='row'?'path':'cycle';
      Object.assign(t,patch);
      const size=args.changes.capacity;
      if(size!=null){
        check(Number.isInteger(size)&&size>=1&&size<=30,'Choose 1–30 chairs.');
        const removed=new Set(t.chairs.slice(size).map(c=>c.id));
        for(const id of Object.keys(a))if(removed.has(a[id]))delete a[id];
        t.chairs=t.chairs.slice(0,size);
        while(t.chairs.length<size)t.chairs.push({id:uid(),label:String(t.chairs.length+1),warm:false,wheelchair:false});
      }
      break;
    }
    case 'remove_table':
      check(!p.rules.some(r=>r.tableId===t.id||r.tableIds?.includes(t.id)),'Edit rules using this table first.');
      p.tables=p.tables.filter(row=>row!==t);
      for(const id of Object.keys(a))if(t.chairs.some(c=>c.id===a[id]))delete a[id];
      break;
    case 'update_venue': case 'update_venue_dimensions':
      Object.assign(p.venue,typed(fields(args.changes||args,'name type widthMetres heightMetres'),
        {name:v=>typeof v==='string'&&v.length<=200,type:v=>typeof v==='string'&&v.length<=60,widthMetres:v=>metres(v)&&v>0,heightMetres:v=>metres(v)&&v>0},'venue'));
      // Decor for the 3D preview: a few named choices, nothing else.
      if((args.changes||args).decor!==undefined){
        const d=(args.changes||args).decor;
        check(d&&typeof d==='object'&&!Array.isArray(d),'Choose decor options.');
        p.venue.decor=Object.fromEntries(Object.entries(d).filter(([k,v])=>['cloth','centre','light','floor'].includes(k)&&typeof v==='string'&&/^[a-z]{1,20}$/.test(v)));
      }
      for(const v of [p.venue.widthMetres,p.venue.heightMetres])check(Number.isFinite(v)&&v>0&&v<=1000,'Check room dimensions.');
      break;
    case 'apply_constraint':case 'add_constraint':{
      const rule=fields(args.rule,'type mandatory guests others tableId tableIds role amenityId direction distanceMetres text private allFunctions source');
      check(rule.mandatory===undefined||typeof rule.mandatory==='boolean','Choose mandatory or preference.');
      check(['fixed_table','head_table','together','apart','separate','distribution','role','proximity','precedence'].includes(rule.type),'Unknown rule.');
      rule.guests??=[];
      check(Array.isArray(rule.guests)&&new Set(rule.guests).size===rule.guests.length&&rule.guests.every(id=>p.guests.some(g=>g.id===id)),'Guests must be unique and on the list.');
      check(rule.type==='role'?typeof rule.role==='string'&&rule.role.trim():rule.guests.length>0,'Select guests or a role.');
      if(rule.type==='apart')check(rule.guests.length===2,'Select exactly two guests.');
      if(rule.type==='separate')check(Array.isArray(rule.others)&&rule.others.length>0&&new Set([...rule.guests,...rule.others]).size===rule.guests.length+rule.others.length&&
        rule.others.every(id=>p.guests.some(g=>g.id===id)),'Choose different guests for each side.');
      for(const k of ['private','allFunctions'])check(rule[k]===undefined||typeof rule[k]==='boolean','Check '+k+'.');
      if(['together','precedence'].includes(rule.type))check(rule.guests.length>=2,'Select two or more guests.');
      if(['role','distribution'].includes(rule.type))check(Array.isArray(rule.tableIds)&&rule.tableIds.length&&new Set(rule.tableIds).size===rule.tableIds.length&&rule.tableIds.every(id=>p.tables.some(t=>t.id===id)),'Choose participating tables.');
      if(rule.type==='fixed_table'||rule.tableId)check(p.tables.some(t=>t.id===rule.tableId),'Choose a table.');
      if(rule.type==='proximity')check(['near','far'].includes(rule.direction)&&
        ((rule.mandatory===false&&rule.distanceMetres==null)||Number.isFinite(rule.distanceMetres)&&rule.distanceMetres>=0)&&
        p.amenities.some(a=>a.id===rule.amenityId),'Choose a venue object and distance.');
      check(!rule.text||typeof rule.text==='string','Check rule text.');
      p.rules.push({...rule,id:uid(),mandatory:rule.mandatory!==false});break;
    }
    case 'remove_constraint':
      check(p.rules.some(r=>r.id===args.ruleId),'Unknown rule.');
      p.rules=p.rules.filter(r=>r.id!==args.ruleId);break;
    case 'pin_guest':case 'seat_guest':case 'swap_guests':case 'unseat_guest':case 'unpin_guest':{
      if(name==='unpin_guest'){g.pin=null;break;}
      check(g.rsvp==='confirmed'&&!g.pin,'Confirm or unpin this guest first.');
      if(name==='unseat_guest'){delete a[g.id];break;}
      const target=name==='swap_guests'?a[args.otherGuestId]:args.chairId||a[g.id];
      const occupant=p.guests.find(row=>a[row.id]===target&&row!==g);
      check(seats(p).has(target),'Select an existing chair.');
      check(!occupant?.pin,'The destination is pinned.');
      if(name==='swap_guests'){
        check(occupant&&a[g.id],'Choose two seated guests.');
        a[occupant.id]=a[g.id];
      }else if(occupant)delete a[occupant.id];
      a[g.id]=target;
      if(name==='pin_guest')g.pin=target;
      const conflict=validate(p,a,false).find(v=>v.guests.includes(g.id)||occupant&&v.guests.includes(occupant.id));
      check(!conflict,conflict?.message);
      break;
    }
    case 'add_amenity': {
      const item=typed({type:args.type,...(args.name!=null?{name:args.name}:{}),xMetres:args.xMetres??p.venue.widthMetres/2,
        yMetres:args.yMetres??p.venue.heightMetres/2},amenityField,'venue object');
      check(item.xMetres<=p.venue.widthMetres&&item.yMetres<=p.venue.heightMetres,'Place it inside the room.');
      p.amenities.push({id:uid(),name:objects[item.type],...item});break;
    }
    case 'update_amenity': case 'remove_amenity': {
      const a=p.amenities.find(a=>a.id===args.amenityId);
      check(a,'Select an existing venue object.');
      if(name==='remove_amenity'){
        check(!p.rules.some(r=>r.amenityId===a.id),'Edit rules using this venue object first.');
        p.amenities=p.amenities.filter(x=>x!==a);break;
      }
      const patch=typed(fields(args.changes,'type name xMetres yMetres widthMetres heightMetres rotation'),amenityField,'venue object');
      check((patch.xMetres??a.xMetres)<=p.venue.widthMetres&&(patch.yMetres??a.yMetres)<=p.venue.heightMetres,'Place it inside the room.');
      Object.assign(a,patch);break;
    }
    case 'clear_seating':p.assignments=Object.fromEntries(p.guests.filter(g=>g.pin).map(g=>[g.id,g.pin]));break;
    case 'reset_chart':
      check(!p.guests.some(g=>g.pin),'Release all chair pins first.');
      Object.assign(p,{assignments:{},tables:[],amenities:[],rules:[],requirements:'',requirementsResolved:true,pendingQuestion:'',
        chat:{...p.chat,scene:null,facts:{},turns:[],listSent:false}});break;
    default:throw new Error('Unknown edit.');
  }
  assertStructure(p);
}
export function readCommand(p,name,args){
  checkArgs(name,args);
  switch(name){
    case 'list_guests':return p.guests.filter(g=>!args.query||g.name.toLowerCase().includes(args.query.toLowerCase())).map(({id,name,family,rsvp})=>({id,name,family,rsvp}));
    case 'get_recent_activity':return p.activity.slice(-15);
    case 'list_unseated':return confirmed(p).filter(g=>!p.assignments[g.id]).map(({id,name})=>({id,name}));
    case 'list_constraints':return p.rules;
    case 'list_violations':return validate(p);
    case 'get_seating_chart':return {revision:p.revision,tables:p.tables,assignments:p.assignments};
    case 'explain_seating':return explain(p,args.guestId);
    case 'explain_table':case 'table_card':{
      const t=p.tables.find(t=>t.id===args.tableId);
      check(t,'Unknown table.');
      if(name==='table_card')return tableCard(p,t.id);
      return {table:t.name,occupants:occupants(p,t.id).map(g=>explain(p,g.id)),card:tableCard(p,t.id),numbers:tableNumbers(p,t)};
    }
  }
}

// The table explained in numbers: seats, rules kept, needs met and distances, all from the current plan.
export function tableNumbers(p,t){
  const people=occupants(p,t.id), ids=new Set(people.map(g=>g.id));
  const issues=validate(p,p.assignments,false).filter(v=>v.tableId===t.id||v.guests?.some(id=>ids.has(id)));
  const rules=p.rules.filter(r=>r.guests?.some(id=>ids.has(id))||r.others?.some(id=>ids.has(id))||r.tableId===t.id||r.tableIds?.includes(t.id));
  const broken=new Set(issues.map(v=>v.ruleId).filter(Boolean));
  const count=list=>({kept:list.filter(r=>!broken.has(r.id)).length,total:list.length});
  const chairOf=g=>t.chairs.find(c=>c.id===p.assignments[g.id]);
  const need=(flag,chairFlag)=>({guests:people.filter(g=>g[flag]).length,onSuitableChair:people.filter(g=>g[flag]&&chairOf(g)?.[chairFlag]).length});
  return {capacity:t.chairs.length,seated:people.length,free:t.chairs.length-people.length,
    required:count(rules.filter(r=>r.mandatory!==false)),preferences:count(rules.filter(r=>r.mandatory===false)),
    wheelchair:need('wheelchair','wheelchair'),warmth:need('warmRequired','warm'),
    families:new Set(people.map(g=>g.family).filter(Boolean)).size,issues:issues.length,
    distancesMetres:Object.fromEntries((p.amenities||[]).filter(a=>Number.isFinite(a.xMetres)&&Number.isFinite(t.xMetres))
      .map(a=>[a.name||a.type,Math.round(Math.hypot(t.xMetres-a.xMetres,t.yMetres-a.yMetres)*10)/10]))};
}
