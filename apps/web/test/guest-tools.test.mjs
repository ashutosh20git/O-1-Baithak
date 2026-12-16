import test from 'node:test';
import assert from 'node:assert/strict';
import { blank, table } from '../components/operations.mjs';
import { mutate } from '../components/commands.mjs';
import { reviewPaste, statistics } from '../components/guest-tools.mjs';

test('tab-separated paste preserves good rows and reports source line numbers',()=>{
  const {guests,issues}=reviewPaste('Meal\tGuest Name\tRSVP\tWarm\tFavourites\nJain\tRaj\tYes\t1\tBook A;Film B\nJain\t\tYes\t\t\nTea\tRaj\tSoon\t\t','Shah');
  assert.deepEqual(issues.map(i=>i.row),[3,4]);
  assert.deepEqual(guests,[{name:'Raj',meal:'Jain',family:'Shah',warmRequired:true,favorites:['Book A','Film B'],rsvp:'confirmed'}]);
});

test('a check-in is idempotent and absence keeps a seat until the RSVP changes',()=>{
  const p=blank();
  const {guests}=reviewPaste('Raj\nRaj','Shah','confirmed');
  mutate(p,'import_guests',{guests});
  p.tables.push(table(p,2));
  const [a,b]=p.guests;
  assert.notEqual(a.id,b.id);
  mutate(p,'seat_guest',{guestId:a.id,chairId:p.tables[0].chairs[0].id});
  const update=attendance=>mutate(p,'update_guest',{guestId:a.id,changes:{attendance}});
  update('present');update('present');
  assert.equal(statistics(p).present,1);
  update('absent');
  assert.equal(statistics(p).present,0);
  assert.equal(statistics(p).waiting,1);
  assert.equal(statistics(p).byTable.get(p.tables[0].id),1);
  update('cancelled');
  assert.equal(statistics(p).declined,1);
  assert.equal(statistics(p).byTable.get(p.tables[0].id),2);
});
