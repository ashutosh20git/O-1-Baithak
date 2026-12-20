import test from 'node:test';
import assert from 'node:assert/strict';
import {blank,practice,validate,approve,solverInput,table,uid} from '../components/operations.mjs';
import {proposal,decide,revise,packReview,unpackReview} from '../components/revisions.mjs';
import {dinner} from '../components/event-tools.mjs';
import {tools,inputSchema,checkArgs,checkRule,lockedReason,mutate,readCommand} from '../components/commands.mjs';
import {arrivalPatch,localIntent,chatLayout,sceneFor} from '../components/chat-plan.mjs';
import {chartDocument} from '../components/print-model.mjs';

function wedding(){
  const p=blank();
  p.tables=[table(p,4),table(p,4,'round',1)];
  p.tables[0].headTable=true;
  p.amenities=[{id:uid(),type:'band',xMetres:25,yMetres:12}];
  mutate(p,'import_guests',{guests:['Neha','Raj','Amit','Dadi','Anjali','Vikram'].map((name,i)=>({
    name,role:i>=4?"Bride's parent":'',rsvp:'confirmed',family:i===0||i===3?'Sharma':'Mehra'
  }))});
  p.tables[0].chairs.forEach(c=>c.warm=true);
  return p;
}

test('51 distinct command schemas reject mistyped and undeclared inputs',()=>{
  assert.equal(Object.keys(tools).length,51);
  for(const name of Object.keys(tools)){
    assert.equal(inputSchema(name).additionalProperties,false);
    assert.throws(()=>checkArgs(name,{garbage:'x'}));
  }
  const p=blank();
  assert.ok(lockedReason('auto_arrange',p));
  assert.ok(lockedReason('undo',p));
  assert.ok(lockedReason('finalize_chart',p));
  assert.throws(()=>mutate(p,'add_table',{name:'A',capacity:'10'}));
  assert.throws(()=>mutate(p,'add_guest',{name:'Raj',changes:{interests:[{}]}}));
  assert.throws(()=>mutate(p,'unknown',{}));
  assert.equal(readCommand(p,'list_guests',{}).length,0);
});

test('one RSVP repair preserves approved evidence and stale approvals cannot undo new pins',()=>{
  const p=practice();
  const d=structuredClone(p);
  for(const g of d.guests)if(d.lateIds.includes(g.id))g.rsvp='confirmed';
  const base=revise(p,d,'RSVP');
  const assignments={...p.assignments,[p.neha]:p.tables[11].chairs[9].id};
  p.lateIds.forEach((id,i)=>assignments[id]=p.tables[7].chairs[[8,7,9][i]].id);
  const candidate=proposal(base,base,{assignments},'Repair');
  assert.equal(candidate.changes.length,4);
  assert.equal(Object.keys(base.approved).length,397);
  const held=structuredClone(base);
  mutate(held,'pin_guest',{guestId:p.neha});
  assert.throws(()=>decide(revise(base,held,'pin'),candidate),/changed/);
  assert.throws(()=>proposal(held,held,{assignments},'stale'),/pinned/);
  const accepted=decide(base,candidate);
  assert.equal(Object.keys(accepted.approved).length,400);
  assert.deepEqual(validate(accepted),[]);
  assert.equal(lockedReason('finalize_chart',accepted),'');
  assert.equal(solverInput(accepted).approvedGuests.length,400);
  assert.equal(accepted.approvedSnapshot.changes.length,4);
  assert.equal(Object.keys(base.approvedSnapshot.assignments).length,397);
});

test('chat resolves a compound request using only the actual guest roles and locations',()=>{
  const p=wedding();
  const {candidate}=localIntent(p,"Keep the bride’s parents at the head table. Separate Raj and Amit. Seat the Sharma family together. Keep Dadi near a heater and away from the DJ.");
  assert.deepEqual(candidate.rules.map(r=>r.type),['head_table','apart','together','proximity']);
  assert.equal(candidate.rules[0].guests.length,2);
  assert.equal(candidate.rules[3].mandatory,false);
  assert.equal(candidate.guests[3].warmRequired,true);
  assert.equal(p.guests[3].warmRequired,undefined);
  assert.equal(p.rules.length,0);
  assert.equal(localIntent(p,'What is 2 + 2?'),null);
  assert.throws(()=>localIntent(p,'Seat all 400 guests while keeping families together'),/6 confirmed/);
  const late=localIntent(practice(),'A family of three just confirmed. Fix the arrangement with minimum changes.');
  assert.equal(late.candidate.guests.filter(g=>g.rsvp==='confirmed').length,400);
  mutate(p,'add_guest',{name:'Raj',changes:{rsvp:'confirmed'}});
  assert.throws(()=>localIntent(p,'Seat Raj at Table 2'),/Which Raj/);
  assert.deepEqual(localIntent(p,'Seat @2 at Table 2').candidate.rules[0].guests,[p.guests[1].id]);
});

test('chat keeps nonuniform room, evidence and manual rules, including after original roster deletion',()=>{
  const p=wedding();
  p.chat.document={guests:structuredClone(p.guests)};
  p.tables[1].chairs.pop();
  mutate(p,'remove_guest',{guestId:p.guests[0].id});
  mutate(p,'add_constraint',{rule:{type:'apart',guests:[p.guests[0].id,p.guests[1].id]}});
  const facts={rules:[{type:'fixed_table',guests:['@2'],table:2}]};
  const layout=chatLayout(p,facts,facts,'','Move @2 to table 2');
  assert.equal(layout.plan.rules.length,2);
  assert.equal(layout.plan.rules[1].guests[0],p.guests[0].id);
  assert.equal(layout.plan.rules[1].tableId,p.tables[1].id);
  assert.equal(layout.plan.tables[1].chairs.length,3);
  assert.equal(layout.plan.guests[0].family,'Mehra');
  assert.deepEqual(layout.plan.tables[0].chairs,p.tables[0].chairs);
  assert.match(chatLayout(p,{rules:[{type:'fixed_table',guests:['@1'],table:2}]},{},'','').question,/match/);
});

test('pending previews cannot change actual replies and headcount-only plans create real draft seats',()=>{
  const p=wedding();
  p.guests[0].rsvp='pending';
  const draft=chatLayout(p,{includePending:true},{},'','');
  assert.deepEqual(draft.pending,[p.guests[0].id]);
  assert.equal(p.guests[0].rsvp,'pending');
  const facts={count:3,size:3,fans:[],heaters:[]};
  const q=chatLayout(blank(),facts,facts,'','').plan;
  q.guests.forEach((g,i)=>q.assignments[g.id]=q.tables[0].chairs[i].id);
  approve(q);
  assert.equal(sceneFor(q).tables[0].chairs.filter(c=>c.unnamed).length,3);
});

test('conflicting pins, transitive requirements and incorrect role assignments block approval',()=>{
  const p=wedding();
  const [a,b,c]=p.guests.map(g=>g.id);
  for(const [type,guests] of [['together',[a,b]],['together',[b,c]],['apart',[a,c]]])
    mutate(p,'add_constraint',{rule:{type,guests}});
  assert.ok(validate(p,{},false).some(x=>x.message.includes('separately')));
  assert.throws(()=>approve(p));
  p.rules=[];
  mutate(p,'pin_guest',{guestId:a,chairId:p.tables[0].chairs[3].id});
  assert.throws(()=>mutate(structuredClone(p),'update_table',{tableId:p.tables[0].id,changes:{capacity:2}}),/pin/);
  assert.throws(()=>mutate(p,'seat_guest',{guestId:b,chairId:p.tables[0].chairs[3].id}),/pinned/);
  mutate(p,'add_constraint',{rule:{type:'role',role:'host',guests:[a],tableIds:[p.tables[1].id]}});
  assert.ok(validate(p).some(x=>x.message.includes('roles')));
});

test('chat RSVP survives rejection, pending decisions cannot be overwritten or finalized',()=>{
  const p=practice();
  const change=localIntent(p,'The Sharma family just confirmed');
  const draft=revise(p,{...p,...arrivalPatch(p,change.confirmedIds)},'RSVP');
  assert.equal(draft.guests.filter(g=>g.rsvp==='confirmed').length,400);
  assert.equal(draft.rules.length,1);
  assert.equal(change.candidate.rules.length,1);
  assert.equal(chartDocument(draft).seated.length,397);
  assert.equal(validate(draft)[0].message,'3 confirmed guests need seats.');
  assert.ok(lockedReason('ask_human',{...draft,pendingQuestion:'Which Raj?'}));
  assert.ok(lockedReason('finalize_chart',p,{preview:true}));
  assert.ok(lockedReason('seat_guests',p,{preview:true}));
  assert.ok(localIntent(p,'Fix the arrangement').arrangeOnly);
});

test('uploaded roster resolves ambiguous references, corrections and combined instructions locally',()=>{
  const p=wedding();
  mutate(p,'add_guest',{name:'Raj Rao',changes:{rsvp:'confirmed'}});
  p.chat.document={guests:structuredClone(p.guests)};
  let choices;
  assert.throws(()=>localIntent(p,'Seat Raj at Table 2'),e=>{choices=e.choices;return choices.length===2;});
  const first=localIntent(p,choices[1].instruction).candidate;
  assert.deepEqual(first.rules[0].guests,[p.guests[6].id]);
  const next=localIntent(first,'Move @7 to Table 1 and keep the Sharma family together').candidate;
  assert.deepEqual(next.rules.map(r=>r.type),['fixed_table','together']);
  assert.equal(next.rules[0].tableId,p.tables[0].id);
  assert.equal(first.rules[0].tableId,p.tables[1].id);
  assert.equal(localIntent(p,'Keep the Sharma family together. Seat all unicorns outside.'),null);
});

test('rule preflight and commands protect transitive groups and allow relative preferences',()=>{
  const p=wedding();
  const [a,b,c]=p.guests.map(g=>g.id);
  mutate(p,'add_constraint',{rule:{type:'together',guests:[a,b]}});
  mutate(p,'add_constraint',{rule:{type:'together',guests:[b,c]}});
  assert.throws(()=>checkRule(p,{type:'apart',guests:[a,c]}),/separately/);
  assert.throws(()=>checkRule(p,{type:'together',guests:p.guests.slice(0,5).map(g=>g.id)}),/need 5 seats together/);
  assert.throws(()=>checkRule(p,{type:'together',guests:[a,c],mandatory:'false'}),/mandatory/);
  checkRule(p,{type:'proximity',direction:'far',mandatory:false,amenityId:p.amenities[0].id,guests:[a]});
  assert.equal(p.rules.length,2);
});

test('staff changes preserve removed seat labels and old dietary instructions after approval',()=>{
  const p=practice(),d=structuredClone(p);
  const g=d.guests.find(g=>g.id===p.neha);
  const old=d.tables[7].chairs[7];
  d.tables[7].chairs.splice(7,1);
  d.assignments[g.id]=d.tables[11].chairs[9].id;
  g.meal='Jain';g.dietary='No peanuts';
  const item=proposal(p,d,{changes:[]},'Move after chair removal');
  assert.equal(item.changes.length,1);
  const doc=chartDocument(decide(p,item));
  assert.match(doc.changes[0],/Table 8 · 8 → Table 12 · 10/);
  assert.match(doc.changes[0],/Vegetarian → Jain · No peanuts/);
  assert.ok(!doc.changes[0].includes(old.id));
});

test('shared pending review round-trips separately from approval and expires on edits',()=>{
  const p=dinner();
  p.chat.document={guests:p.guests,graphKey:'source-only'};
  const d=localIntent(p,'Seat @2 at Table 2').candidate;
  d.assignments[p.guests[1].id]=d.tables[1].chairs[2].id;
  const item=proposal(p,d,{assignments:d.assignments},'Move Raj');
  const wire=JSON.parse(JSON.stringify(packReview(p,item)));
  assert.doesNotMatch(JSON.stringify(wire.pendingReview),/source-only|approvedSnapshot/);
  const {plan,pending}=unpackReview(wire);
  assert.equal(pending.base,plan);
  assert.equal(pending.changes.length,1);
  assert.deepEqual(plan.approved,p.approved);
  assert.deepEqual(decide(plan,pending).approved,d.assignments);
  wire.revision++;
  assert.equal(unpackReview(wire).pending,null);
});
