import test from 'node:test';
import assert from 'node:assert/strict';
import { exercise, setupEvent, copyEvent, roomReport } from '../components/event-tools.mjs';
import { practice } from '../components/operations.mjs';
import { venueModel, warnings } from '../components/venue-model.mjs';

test('setup generates measured layouts and sets aside an activity area',()=>{
  const form={name:'Engagement',width:'30',height:'20',count:'40',size:'10',shape:'round',priority:'dancing'};
  const p=setupEvent(form);
  assert.equal(p.tables.length,40);
  assert.equal(p.amenities[0].type,'dance_floor');
  assert.deepEqual(warnings(venueModel(p)),[]);
  assert.throws(()=>setupEvent({...form,width:'4'}),/too small/);
});

test('practice progress follows real guest IDs. Templates exclude people and copies are independent',()=>{
  const p=practice();
  const alternative=copyEvent(p);
  assert.notEqual(alternative.id,p.id);
  alternative.tables.pop();
  assert.equal(p.tables.length,40);
  assert.equal(alternative.guests.length,p.guests.length);
  assert.equal(exercise(alternative).confirmed,false);
  for(const g of alternative.guests)if(alternative.lateIds.includes(g.id))g.rsvp='confirmed';
  assert.equal(exercise(alternative).confirmed,true);
  assert.equal(exercise(p).confirmed,false);
  const template=copyEvent(p,true);
  assert.equal(template.tables.length,40);
  assert.equal(template.guests.length,0);
  assert.doesNotMatch(JSON.stringify(template),/Neha|Sharma/);
});

test('room analytics separate vacant suitable chairs, unmet needs and movement',()=>{
  const plan=practice();
  const initial=roomReport(plan,venueModel(plan));
  assert.deepEqual(initial.access,{required:0,met:0,capacity:1,open:1});
  assert.equal(initial.warmth.met,2);
  assert.deepEqual(initial.movement,{tables:0,chairs:0});
  for(const g of plan.guests)if(plan.lateIds.includes(g.id))g.rsvp='confirmed';
  assert.equal(roomReport(plan,venueModel(plan)).access.required,1);
  plan.assignments[plan.neha]=plan.tables[11].chairs[9].id;
  plan.assignments[plan.lateIds[0]]=plan.tables[7].chairs[8].id;
  const after=roomReport(plan,venueModel(plan));
  assert.deepEqual(after.access,{required:1,met:1,capacity:1,open:0});
  assert.equal(after.warmth.met,3);
  assert.deepEqual(after.movement,{tables:1,chairs:1});
});
