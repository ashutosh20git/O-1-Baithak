import test from 'node:test';
import assert from 'node:assert/strict';
import {practice} from '../components/operations.mjs';
import {mutate,readCommand,lockedReason,tools,solveSummary} from '../components/commands.mjs';

test('ledger A08: venue objects are added, moved and removed by tool, never left orphaned by a rule', () => {
  const p=practice();
  const before=p.amenities.length;
  mutate(p,'add_amenity',{type:'heater',xMetres:3,yMetres:4});
  const heater=p.amenities.at(-1);
  assert.equal(p.amenities.length,before+1);
  assert.deepEqual([heater.type,heater.name,heater.xMetres],['heater','Heater',3]);
  mutate(p,'update_amenity',{amenityId:heater.id,changes:{xMetres:6,name:'Patio heater'}});
  assert.deepEqual([heater.xMetres,heater.name],[6,'Patio heater']);
  assert.throws(()=>mutate(p,'add_amenity',{type:'volcano'}),/Check venue object type/);
  assert.throws(()=>mutate(p,'add_amenity',{type:'bar',xMetres:p.venue.widthMetres+5,yMetres:1}),/inside the room/);
  assert.throws(()=>mutate(p,'update_amenity',{amenityId:heater.id,changes:{xMetres:-1}}),/Check venue object xMetres/);
  const guest=p.guests.find(g=>g.rsvp==='confirmed');
  mutate(p,'add_constraint',{rule:{type:'proximity',guests:[guest.id],amenityId:heater.id,direction:'near',distanceMetres:50}});
  assert.throws(()=>mutate(p,'remove_amenity',{amenityId:heater.id}),/Edit rules/);
  p.rules=p.rules.filter(r=>r.amenityId!==heater.id);
  mutate(p,'remove_amenity',{amenityId:heater.id});
  assert.equal(p.amenities.length,before);
  assert.ok(Object.hasOwn(tools,'remove_amenity'));
  assert.equal(lockedReason('remove_amenity',{...p,amenities:[]}),'Add a venue object first.');
});

test('ledger A33: nested arguments are checked field by field', () => {
  const p=practice();
  const t=p.tables[0];
  for(const changes of [{xMetres:'12'},{rotation:9999},{headTable:'yes'},{shape:'hexagon'},{name:''},{widthMetres:0}])
    assert.throws(()=>mutate(p,'update_table',{tableId:t.id,changes}),/Check table/,JSON.stringify(changes));
  assert.throws(()=>mutate(p,'update_venue',{changes:{widthMetres:'wide'}}),/Check venue widthMetres/);
  assert.throws(()=>mutate(p,'update_venue',{changes:{heightMetres:-3}}),/Check venue heightMetres/);
  mutate(p,'update_table',{tableId:t.id,changes:{xMetres:5,rotation:45,name:'Mehndi'}});
  assert.deepEqual([t.xMetres,t.rotation,t.name],[5,45,'Mehndi']);
});

test('ledger A30: a table is explained in numbers', () => {
  const p=practice();
  const t=p.tables.find(t=>Object.values(p.assignments).some(c=>t.chairs.some(x=>x.id===c)));
  const n=readCommand(p,'explain_table',{tableId:t.id}).numbers;
  const seated=Object.values(p.assignments).filter(c=>t.chairs.some(x=>x.id===c)).length;
  assert.equal(n.capacity,t.chairs.length);
  assert.equal(n.seated,seated);
  assert.equal(n.free,t.chairs.length-seated);
  assert.ok(n.required.kept<=n.required.total&&n.preferences.kept<=n.preferences.total);
  assert.ok(n.wheelchair.onSuitableChair<=n.wheelchair.guests&&n.warmth.onSuitableChair<=n.warmth.guests);
  for(const [name,d] of Object.entries(n.distancesMetres))assert.ok(Number.isFinite(d)&&d>=0,name);
  assert.equal(Object.keys(n.distancesMetres).length,p.amenities.filter(a=>Number.isFinite(a.xMetres)).length);
});

test('ledger C06 G10 C15: tables lock, guests carry VIP, age and guardian, all typed', () => {
  const p=practice();
  const t=p.tables[0], [a,b]=p.guests;
  mutate(p,'update_table',{tableId:t.id,changes:{locked:true,highchairSpaces:2}});
  assert.deepEqual([t.locked,t.highchairSpaces],[true,2]);
  assert.throws(()=>mutate(p,'update_table',{tableId:t.id,changes:{locked:'yes'}}),/Check table locked/);
  assert.throws(()=>mutate(p,'update_table',{tableId:t.id,changes:{highchairSpaces:2.5}}),/Check table highchairSpaces/);
  mutate(p,'update_guest',{guestId:a.id,changes:{vip:true,age:7,guardian:b.id}});
  assert.deepEqual([a.vip,a.age,a.guardian],[true,7,b.id]);
  assert.throws(()=>mutate(p,'update_guest',{guestId:a.id,changes:{guardian:a.id}}),/guardian/);
  assert.throws(()=>mutate(p,'update_guest',{guestId:a.id,changes:{guardian:'nobody'}}),/guardian/);
  assert.throws(()=>mutate(p,'update_guest',{guestId:a.id,changes:{age:200}}),/Check age/);
  assert.throws(()=>mutate(p,'update_guest',{guestId:a.id,changes:{vip:'yes'}}),/Check vip/);
});

test('ledger A16: a failed solve hands the assistant the conflict and verified alternatives', () => {
  const failed={status:'infeasible',messages:['No legal seating exists under the current requirements.','These requirements cannot all hold: a; b.'],
    explanation:{conflict:[{id:'a',text:'a'},{id:'b',text:'b'}],alternatives:[{id:'a',change:'Unpin Neha'}]},
    heaterProposal:{proposed:[{type:'heater',xMetres:3,yMetres:4}]}};
  const told=solveSummary(failed);
  assert.equal(told.approval,'Nothing to review');
  assert.deepEqual(told.alternatives,[{id:'a',change:'Unpin Neha'}]);
  assert.equal(told.conflict.length,2);
  assert.equal(told.spareHeaters.length,1);
  assert.equal(solveSummary({status:'optimal',assignments:{},tableMoves:1,chairMoves:1}).approval,'Pending review');
});

test('ledger V12: Hindi and Gujarati translate every interface string', async () => {
  const {missingKeys,translate}=await import('../components/i18n-ui.mjs');
  assert.deepEqual(missingKeys(),{hi:[],gu:[]});
  assert.notEqual(translate('hi','Guests'),translate('en','Guests'));
  assert.notEqual(translate('gu','sendReply'),translate('en','sendReply'));
});
