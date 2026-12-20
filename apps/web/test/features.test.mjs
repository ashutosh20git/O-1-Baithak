import test from 'node:test';
import assert from 'node:assert/strict';
import { blank, validate, assertStructure } from '../components/operations.mjs';
import { mutate } from '../components/commands.mjs';
import { addFunction, syncInto, matrix } from '../components/wedding.mjs';
import { mealCounts, mealChanges, forecast, costing, happiness, betterSeat, shotList, travelGroups, driverSheet, dinnerWaves,
  checklist, insights, accessRules, separateRule, publicCopy, relationCommand, planB, addToBook, fromBook, bookHistory,
  requestTarget, requestConflict, icebreaker, spareChairs } from '../components/extras.mjs';
import { snapshot, applyInbox, ensurePortal, whatsapp, phoneDigits } from '../components/portal.mjs';
import { translate } from '../components/i18n-ui.mjs';

function wedding() {
  const p = blank('Riya & Arjun');
  p.date = '2027-02-10';
  p.tables = ['A', 'B', 'C'].map((n, i) => ({ id: 't' + n, name: 'Table ' + n, shape: 'round', xMetres: 5 + i * 8, yMetres: 6, precedence: i + 1,
    chairs: Array.from({ length: 4 }, (_, j) => ({ id: n + j, label: String(j + 1) })) }));
  p.amenities = [{ id: 'door', type: 'entrance', xMetres: 2, yMetres: 2 }, { id: 'dj', type: 'dj', xMetres: 28, yMetres: 18 },
    { id: 'wc', type: 'restrooms', xMetres: 28, yMetres: 2 }];
  const people = [['Dadi', 'Shah', 'Veg', { elder: true, walker: true, relation: 'Dadi', side: 'bride', title: 'Dadi' }],
    ['Neha', 'Shah', 'Jain', { relation: 'Masi', side: 'groom', interests: ['cricket'] }], ['Kabir', 'Shah', 'Veg', { type: 'child', highchair: true }],
    ['Ravi', 'Mehta', 'Non-veg chicken', { relation: 'Masi', side: 'groom', interests: ['cricket'], hearing: true }],
    ['Asha', 'Mehta', 'Veg', { outstation: true, arrival: '2027-02-09T10:00', from: 'BCT station', phone: '98200 12345' }],
    ['Om', 'Patel', '', { outstation: true, arrival: '2027-02-09T10:40', from: 'BCT station', hotel: 'Taj', room: '101' }]];
  p.guests = people.map(([name, family, meal, extra], i) => ({ id: 'g' + i, name, family, meal, rsvp: 'confirmed', type: 'adult', ...extra }));
  p.groups = ['Shah', 'Mehta', 'Patel'];
  p.assignments = { g0: 'A0', g1: 'A1', g2: 'A2', g3: 'B0', g4: 'B1', g5: 'C0' };
  return p;
}

test('a new function shares guests and syncs person facts, not RSVPs', () => {
  const p = wedding();
  p.rules.push({ id: 'r1', type: 'together', guests: ['g0', 'g1'], mandatory: true, allFunctions: true });
  const { wedding: w, next } = addFunction(p, 'Sangeet', 1);
  assert.equal(next.wedding.id, w.id);
  assert.deepEqual(next.guests.map(g => g.id), p.guests.map(g => g.id));
  assert.ok(next.guests.every(g => g.rsvp === 'pending'));
  assert.equal(next.rules.length, 1);
  assertStructure(next);
  p.wedding = w;
  p.guests[1].meal = 'Swaminarayan';
  p.guests[1].rsvp = 'declined';
  p.guests.push({ id: 'g9', name: 'Late cousin', family: 'Shah', rsvp: 'confirmed' });
  const synced = syncInto(p, next);
  assert.equal(synced.guests.find(g => g.id === 'g1').meal, 'Swaminarayan');
  assert.equal(synced.guests.find(g => g.id === 'g1').rsvp, 'pending');
  assert.equal(synced.guests.find(g => g.id === 'g9').rsvp, 'pending');
  assert.equal(syncInto(p, synced), null);
  const grid = matrix([p, synced]);
  assert.equal(grid.totals[0].confirmed, 6);
  assert.equal(grid.rows.find(r => r.id === 'g1').cells[p.id].rsvp, 'declined');
});

test('separate rule keeps two families apart and stays private outside the planner', () => {
  const p = wedding();
  const rule = separateRule(p, 'Shah', 'Mehta');
  mutate(p, 'add_constraint', { rule });
  assert.equal(validate(p).length, 0);
  p.assignments.g3 = 'A3';
  assert.match(validate(p).map(i => i.message).join(), /different tables/);
  assert.equal(publicCopy(p).rules.length, 0);
  assert.match(requestConflict(p, 'g1', 'g3'), /private family rule/);
  assert.equal(requestTarget(p, 'Please seat me with Ravi bhai').id, 'g3');
  assert.throws(() => mutate(p, 'add_constraint', { rule: { type: 'separate', guests: ['g0'], others: ['g0'] } }), /different guests/);
});

test('meals, changes, forecast and costs', () => {
  const p = wedding();
  const m = mealCounts(p);
  assert.equal(m.plates, 6);
  assert.deepEqual([m.totals.veg, m.totals.jain, m.totals.nonveg, m.totals.other], [3, 1, 1, 1]);
  assert.equal(m.totals.kids, 1);
  p.mealsLocked = { at: 'x', counts: { ...m.totals } };
  p.guests[3].meal = 'Veg';
  assert.deepEqual(mealChanges(p).map(c => [c.kind, c.delta]), [['veg', 1], ['nonveg', -1]]);
  p.guests[5].rsvp = 'pending';
  const f = forecast(p, { Shah: { noShowRate: 0.5 } });
  assert.ok(f.expected < 6 && f.low <= f.expected && f.high >= f.expected);
  p.costs = { plate: 1000, childPlate: 500, tableDecor: 2000 };
  const c = costing(p);
  assert.equal(c.lines.find(l => l.key === 'plate').total, 4000);
  assert.equal(c.lines.find(l => l.key === 'childPlate').total, 500);
});

test('happiness finds lonely guests and a better chair', () => {
  const p = wedding();
  const scores = happiness(p);
  const c = scores.find(s => s.tableId === 'tC');
  assert.deepEqual(c.lonely, ['g5']);
  p.guests[5].family = 'Shah';
  assert.equal(betterSeat(p, 'g5').chairId, 'A3');
  assert.ok(spareChairs(p).some(t => t.id === 'tA' && t.free === 1));
});

test('shot list, travel, dinner waves, checklist and insights', () => {
  const p = wedding();
  const shots = shotList(p);
  assert.equal(shots.length, 1);
  assert.equal(shots[0].members[0].name, 'Dadi Dadi');
  const groups = travelGroups(p, 60);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].vehicle, 'Sedan');
  assert.match(driverSheet(groups), /Asha/);
  const waves = dinnerWaves(p, { start: '20:00', size: 4, gap: 15 });
  assert.equal(waves[0].tables[0].id, 'tA');
  assert.deepEqual(waves.map(w => [w.time, w.count]), [['20:00', 3], ['20:15', 3]]);
  const list = checklist(p, new Date('2027-02-08T12:00:00'));
  assert.equal(list.find(t => t.id === 'seat').status, 'done');
  assert.equal(list.find(t => t.id === 'meals').status, 'overdue');
  p.guests[0].present = true; p.guests[0].attendance = 'present';
  p.guests.push({ id: 'w', name: 'Walk in', rsvp: 'confirmed', walkIn: true, present: true });
  const i = insights(p);
  assert.equal(i.noShows.length, 5);
  assert.equal(i.walkIns.length, 1);
  assert.equal(i.families.find(f => f.family === 'Shah').noShowRate, 0.67);
});

test('accessibility rules, relation command, ice-breakers and plan B', () => {
  const p = wedding();
  const rules = accessRules(p);
  assert.deepEqual(rules.map(r => [r.guestId, r.rule.amenityId, r.rule.direction]), [['g0', 'door', 'near'], ['g3', 'dj', 'far']]);
  for (const r of rules) mutate(p, 'add_constraint', { rule: r.rule });
  assert.equal(accessRules(p).length, 0);
  const cmd = relationCommand(p, "Seat all the groom's masis together");
  assert.deepEqual(cmd.rule.guests, ['g1', 'g3']);
  assert.equal(relationCommand(p, 'hello'), null);
  assert.match(icebreaker(p, 'tB'), /Ravi|Mehta|favourite/);
  const b = planB(p, 15, 10);
  assert.equal(b.next.tables[1].xMetres, 6.5);
  assert.notEqual(b.next.id, p.id);
  assertStructure(b.next);
});

test('address book remembers families and their no-show history', () => {
  const p = wedding();
  const store = new Map();
  const storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const book = addToBook({ families: {} }, p, [{ family: 'Shah', noShowRate: 0.25 }]);
  assert.equal(book.families.Shah.members.length, 3);
  assert.deepEqual(bookHistory(book), { Shah: { noShowRate: 0.25 } });
  const fresh = blank();
  assert.equal(fromBook(book, 'Mehta', fresh).length, 2);
  assert.equal(fromBook(book, 'Mehta', p).length, 0);
  assert.ok(storage);
});

test('portal snapshot hides private data and inbox replies update each function', () => {
  const p = wedding();
  p.guests[0].notes = 'secret note';
  ensurePortal(p);
  assert.ok(p.portal.secret.length >= 16 && p.guests.every(g => g.portalToken));
  const s = snapshot([p]);
  const text = JSON.stringify(s.guests);
  assert.ok(!text.includes('secret note') && !text.includes('98200'));
  assert.equal(s.guests[1].functions[p.id].table, 'Table A');
  assert.ok(s.guests[1].functions[p.id].mates.includes('Dadi'));
  assert.equal(s.staff.functions[0].plates, 6);
  // The 3D room shows which chairs are taken, never who sits there.
  const hall = s.functions[0].hall;
  assert.equal(hall.tables.length, 3);
  assert.equal(hall.tables[0].chairs.filter(c => c.taken).length, 3);
  assert.ok(!JSON.stringify(hall).includes('Dadi') && !JSON.stringify(hall).includes('g0'));
  assert.equal(s.guests[1].functions[p.id].chairId, 'A1');
  // Family seats: Neha sees Dadi and Kabir, never the Mehtas or Om.
  const kin = s.guests[1].functions[p.id].family;
  assert.deepEqual(kin.map(k => k.name), ['Dadi', 'Kabir']);
  assert.deepEqual(kin[0], { name: 'Dadi', table: 'Table A', chair: '1', chairId: 'A0' });
  assert.ok(!JSON.stringify(s.guests[1]).includes('Ravi') && !JSON.stringify(s.guests[1]).includes('Om'));
  assert.deepEqual(s.guests[5].functions[p.id].family, []);
  const t = p.guests[4].portalToken;
  const sum = applyInbox(p, [
    { id: 'e1-aaaaaaaa', type: 'rsvp', token: t, functions: { [p.id]: 'declined' }, meal: 'Jain', extra: [{ name: 'Tara', type: 'child' }], at: 'now' },
    { id: 'e2-bbbbbbbb', type: 'request', token: p.guests[0].portalToken, text: 'Near Neha please', at: 'now' },
    { id: 'e3-cccccccc', type: 'checkin', token: p.guests[1].portalToken, fnId: p.id },
  ], true);
  assert.deepEqual(sum, { rsvp: 1, added: 1, checkins: 1, requests: 1, photos: 0, needs: 0 });
  assert.equal(p.assignments.g4, undefined);
  assert.equal(p.guests[1].attendance, 'present');
  assertStructure(p);
  assert.equal(phoneDigits('098200 12345'), '919820012345');
  assert.match(whatsapp('9820012345', 'hi there'), /^https:\/\/wa\.me\/919820012345\?text=hi%20there$/);
  assert.match(translate('hi', 'inviteMessage', { name: 'Neha', wedding: 'W', link: 'L' }), /नमस्ते Neha/);
  assert.equal(translate('gu', 'missing-key'), 'missing-key');
});

test('seat requests match full names before first names', () => {
  const p = blank();
  p.guests = ['Guest 1–1', 'Guest 2–1', 'Guest 10–10', 'Priya Shah', 'Priya Mehta', 'Ravi Kumar'].map((name, i) => ({ id: 'g' + i, name, rsvp: 'confirmed' }));
  assert.equal(requestTarget(p, 'Please seat me with Guest 2-1', 'g0').name, 'Guest 2–1');
  assert.equal(requestTarget(p, 'near Ravi please', 'g0').name, 'Ravi Kumar');
  assert.equal(requestTarget(p, 'with Priya', 'g0'), undefined);
  assert.equal(requestTarget(p, 'with Priya Mehta', 'g0').name, 'Priya Mehta');
});
