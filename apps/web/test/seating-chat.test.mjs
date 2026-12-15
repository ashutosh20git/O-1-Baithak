import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSeating, assignPlaces, mergeFacts } from '../components/seating-chat.mjs';

const facts = { count:400, size:10, heaters:[1,3], fans:['back'] };

test('ask only about missing details and recompute derived counts after corrections', () => {
  assert.match(buildSeating({}).question,/how many/i);
  assert.match(buildSeating({ count:400 }).question,/each table/i);
  const partial = { count:400, size:10, fans:['back'] };
  const question = buildSeating(partial).question;
  assert.match(question,/heaters/);
  assert.doesNotMatch(question,/fans/);
  const complete = mergeFacts(partial, { heaters:[1,3] });
  const layout = buildSeating(complete);
  assert.equal(layout.plan.tables.length,40);
  assert.equal(layout.plan.tables.filter(t=>t.heater).length,2);
  assert(layout.plan.tables.at(-1).fan);
  assert.equal(buildSeating(mergeFacts(complete,{size:8})).plan.tables.length,50);
  assert.equal(assignPlaces(layout,{}).tables.flatMap(t=>t.chairs).filter(c=>c.unnamed).length,400);
});

test('spoken names, seats, warmth and wheelchair spaces go into solver input', () => {
  const input = { ...facts, accessible:[1], rules:[{ type:'together', guests:['Kim','Jo'] }],
    needs:[{ name:'Kim', warmRequired:true, wheelchair:true }] };
  const layout = buildSeating(input, [], 'Kim and Jo together');
  assert.equal(layout.plan.guests.length,2);
  assert.equal(layout.plan.guests[0].warmRequired,true);
  assert.equal(layout.plan.tables[0].chairs[0].wheelchair,true);
  assert.deepEqual(layout.plan.rules,[{type:'together',guests:['g1','g2']}]);
  const scene = assignPlaces(layout,{g1:'t1-1',g2:'t1-2'});
  assert.equal(scene.tables[0].chairs[0].name,'Kim');
  assert.equal(scene.tables.flatMap(t=>t.chairs).filter(c=>c.unnamed).length,398);
  assert.throws(()=>assignPlaces(layout,{g1:'t1-1',g2:'t1-1'}));
  assert.match(buildSeating(input, [], 'Kim').question,/Jo/);
});

test('imported guests stay distinct and do not silently change RSVP', () => {
  const roster = [{name:'Pat',rsvp:'confirmed'}, {name:'Pat',rsvp:'pending'}, {name:'Sam',rsvp:'declined'}];
  const input = {size:3, fans:[], heaters:[], rules:[{ type:'fixed_table', table:1, guests:['Pat'] }]};
  assert.match(buildSeating(input,roster).question,/pending/);
  assert.match(buildSeating({...input,includePending:true},roster).question,/@2/);
  const result = buildSeating({...input,includePending:false},roster);
  assert.equal(result.count,1);
  assert.equal(result.plan.rules[0].tableId,'t1');
  assert.equal(assignPlaces(result,{g1:'t1-1'}).tables[0].chairs.filter(c=>!c.name&&!c.unnamed).length,2);
});

test('capacity and out-of-range equipment are clarification turns', () => {
  assert.match(buildSeating({...facts,tableCount:39}).question,/10 without/);
  assert.match(buildSeating({...facts,heaters:[41]}).question,/heaters/);
  assert.match(buildSeating({...facts,size:-1}).question,/chairs per table/);
});

test('large layouts accept 5,000 people, including more than 200 tables', () => {
  const layout = buildSeating({count:5000,size:8,heaters:[],fans:[]});
  assert.equal(layout.plan.tables.length,625);
  assert.equal(assignPlaces(layout,{}).tables.flatMap(t=>t.chairs).length,5000);
  assert.match(buildSeating({count:5001}).question,/5000/);
});
