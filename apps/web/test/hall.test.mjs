import test from 'node:test';
import assert from 'node:assert/strict';
import { blank, practice } from '../components/operations.mjs';
import { venueModel } from '../components/venue-model.mjs';
import { hallColours, guestCard, tableCard, searchGuests, walkingRoute, routeLength, cameraViews, tourPath, toHex, entranceOf,
  previewMove, hallProblems, problemTables, seatSight, careSeats, liveStatus, directions, stepText, decorOf, compareLayouts, routeDetail, printPack } from '../components/hall-model.mjs';
import { mutate } from '../components/commands.mjs';

function hall() {
  const p = blank('Hall');
  p.venue = { name: 'Hall', widthMetres: 20, heightMetres: 14 };
  // A wall of tables across the middle with one gap on the right.
  p.tables = [0, 1, 2, 3].map(i => ({ id: 't' + i, name: 'Table ' + (i + 1), shape: 'round', xMetres: 3 + i * 3.4, yMetres: 7,
    chairs: Array.from({ length: 6 }, (_, j) => ({ id: 't' + i + 'c' + j, label: String(j + 1) })) }));
  p.amenities = [{ id: 'door', type: 'entrance', xMetres: 10, yMetres: 13.5, widthMetres: 2, heightMetres: .4 },
    { id: 'stage', type: 'stage', xMetres: 10, yMetres: 1.5, widthMetres: 6, heightMetres: 2 }];
  p.guests = [
    { id: 'a', name: 'Dadi Shah', family: 'Shah', side: 'bride', meal: 'Jain', walker: true, rsvp: 'confirmed', present: true, title: 'Dadi', relation: 'Grandmother' },
    { id: 'b', name: 'Ravi Mehta', family: 'Mehta', side: 'groom', meal: 'Non-veg', rsvp: 'confirmed' },
    { id: 'c', name: 'Asha Mehta', family: 'Mehta', side: 'groom', meal: 'Veg', rsvp: 'confirmed' },
    { id: 'd', name: 'Unseated Uncle', family: 'Patel', rsvp: 'pending' }];
  p.assignments = { a: 't0c0', b: 't1c0', c: 't1c1' };
  return p;
}

test('colour modes cover every seated guest with a legend', () => {
  const p = hall();
  for (const mode of ['family', 'side', 'meal', 'arrival', 'wave', 'happiness', 'needs']) {
    const { colour, legend } = hallColours(p, mode);
    assert.equal(colour.size, 3, mode);
    assert.equal(legend.reduce((n, r) => n + r.count, 0), 3, mode);
    for (const hex of colour.values()) assert.match(hex, /^#[0-9a-f]{6}$/i, mode);
  }
  assert.equal(hallColours(p, 'side').colour.get('a'), '#c2456e');
  assert.deepEqual(hallColours(p, 'arrival').legend.map(r => r.label).sort(), ['Arrived', 'Expected']);
  assert.equal(toHex('hsl(0,100%,50%)'), '#ff0000');
  const big = practice();
  assert.ok(hallColours(big, 'family').legend.length <= 9);
});

test('guest and table cards show the useful facts', () => {
  const p = hall();
  const card = guestCard(p, 'a');
  assert.equal(card.name, 'Dadi Dadi Shah');
  assert.equal(card.table, 'Table 1');
  const rows = Object.fromEntries(card.rows);
  assert.equal(rows.Meal, 'Jain');
  assert.equal(rows.Care, 'Walker / cane');
  assert.equal(rows.Arrival, 'Arrived');
  const t = tableCard(p, 't1');
  assert.equal(t.people.length, 2);
  assert.equal(t.free, 4);
  assert.deepEqual(t.meals.map(m => m[0]).sort(), ['Non-veg', 'Vegetarian']);
});

test('search ranks name starts first and seated guests before unseated', () => {
  const p = hall();
  assert.deepEqual(searchGuests(p, 'mehta').map(r => r.name), ['Asha Mehta', 'Ravi Mehta']);
  assert.equal(searchGuests(p, 'ravi')[0].detail, 'Table 2 · chair 1');
  assert.equal(searchGuests(p, 'uncle')[0].detail, 'Not seated');
  assert.deepEqual(searchGuests(p, ''), []);
});

test('the walking route goes around tables, not through them', () => {
  const p = hall();
  const model = venueModel(p);
  const chair = model.seats.get('t0c0');
  const path = walkingRoute(model, [chair.x, chair.y]);
  assert.deepEqual(path[0], entranceOf(model));
  assert.deepEqual(path.at(-1), [chair.x, chair.y]);
  // Every leg before the final step stays clear of every table's chair ring.
  for (let i = 1; i < path.length - 1; i++) for (let s = 0; s <= 10; s++) {
    const x = path[i - 1][0] + (path[i][0] - path[i - 1][0]) * s / 10, y = path[i - 1][1] + (path[i][1] - path[i - 1][1]) * s / 10;
    for (const t of model.tables) assert.ok(Math.hypot(x - t.x, y - t.y) > t.w / 2 + .3, 'leg ' + i + ' crosses ' + t.name);
  }
  assert.ok(routeLength(path) >= Math.hypot(chair.x - 10, chair.y - 13.5));
});

test('camera views and the tour stay sensible', () => {
  const model = venueModel(hall());
  const v = cameraViews(model);
  assert.ok(v.stage.position[2] > v.stage.target[2], 'stage view looks toward the stage');
  assert.ok(v.entrance.position[1] < 2, 'entrance view is at eye height');
  const tour = tourPath(model);
  assert.ok(tour.length >= 10);
  for (const k of tour) assert.ok(k.position.every(Number.isFinite) && k.target.every(Number.isFinite));
});

test('a move preview matches what the seat and swap commands accept', () => {
  const p = hall();
  p.guests[1].rsvp = 'confirmed';
  // Empty chair: a plain move that the command accepts.
  const move = previewMove(p, 'b', 't2c0');
  assert.equal(move.ok, true);
  assert.equal(move.command, 'seat_guest');
  assert.match(move.summary, /Move Ravi Mehta to Table 3 · chair 1/);
  assert.ok(move.moods.some(m => m.name === 'Table 2'));
  const done = structuredClone(p); mutate(done, move.command, move.args);
  assert.equal(done.assignments.b, 't2c0');
  // Occupied chair with both seated: a swap.
  const swap = previewMove(p, 'a', 't1c0');
  assert.equal(swap.command, 'swap_guests');
  assert.deepEqual(swap.args, { guestId: 'a', otherGuestId: 'b' });
  // A broken rule blocks the move, and the command refuses it the same way.
  p.rules = [{ id: 'r1', type: 'together', guests: ['b', 'c'], mandatory: true, status: 'applied', text: 'Mehtas together' }];
  const split = previewMove(p, 'b', 't2c0');
  assert.equal(split.ok, false);
  assert.match(split.blocking[0], /split across tables/);
  assert.throws(() => mutate(structuredClone(p), split.command, split.args));
  // Locked guests and unconfirmed guests cannot move.
  p.guests[0].pin = 't0c0';
  assert.match(previewMove(p, 'a', 't3c0').blocking[0], /locked/);
  assert.match(previewMove(p, 'd', 't3c0').blocking[0], /not confirmed/);
  assert.equal(previewMove(p, 'c', 't1c1').same, true);
});

test('problems point at tables and the right guests', () => {
  const p = hall();
  p.amenities.push({ id: 'dj', type: 'dj', name: 'DJ', xMetres: 3, yMetres: 9.6, widthMetres: 2, heightMetres: 1 });
  p.guests[0].elder = true;
  p.rules = [{ id: 'r1', type: 'apart', guests: ['b', 'c'], mandatory: true, status: 'applied', text: 'Keep apart' }];
  const { list } = hallProblems(p);
  const kinds = list.map(x => x.kind);
  assert.ok(kinds.includes('rule') && kinds.includes('noise') && kinds.includes('lonely'));
  assert.equal(list[0].level, 'high');
  assert.equal(list.find(x => x.kind === 'rule').tableId, 't1');
  assert.deepEqual(list.find(x => x.kind === 'noise').guestIds, ['a']);
  const rings = problemTables(list);
  assert.equal(rings.get('t1').level, 'high');
  // The practice wedding has wheelchair guests; every problem names a real table.
  const big = practice(), tables = new Set(big.tables.map(t => t.id));
  assert.ok(hallProblems(big).list.every(x => tables.has(x.tableId)));
});

test('route detail says how much room the walk has', () => {
  const model = venueModel(hall());
  assert.equal(routeDetail(model, [4, 2]).room, 'easy');
  assert.ok(['easy', 'tight', 'squeeze', 'none'].includes(routeDetail(venueModel(practice()), [5, 5]).room));
});

test('seat sightlines measure distance, tables in the way and turning', () => {
  const model = venueModel(hall());
  // Chair 1 of a round table faces the table from its north side, so the stage is behind it.
  const back = seatSight(model, 't0c0');
  assert.ok(back.distance > 4 && back.distance < 10);
  assert.ok(back.turn > 120, 'chair 1 has its back to the stage');
  assert.match(back.text, /m to the stage/);
  const front = seatSight(model, 't1c3');
  assert.ok(front.turn < 60, 'the opposite chair faces the stage');
  assert.equal(seatSight(model, 'nope'), null);
  const p = hall(); p.guests[2].hearing = true;
  assert.deepEqual(careSeats(p), ['a', 'c']);
});

test('event day status: waves, arrivals and empty tables', () => {
  const p = hall();
  p.waves = { start: '20:00', size: 1, gap: 20 };
  const early = liveStatus(p, 19 * 60);
  assert.equal(early.waves.length, 2);
  assert.match(early.banner, /^Wave 1 at 20:00, in 60 min/);
  assert.equal(early.waves[0].state, 'later');
  assert.equal(liveStatus(p, 19 * 60 + 45).waves[0].state, 'next');
  const mid = liveStatus(p, 20 * 60 + 25);
  assert.equal(mid.waves[0].state, 'done');
  assert.equal(mid.waves[1].state, 'now');
  assert.match(mid.banner, /Wave 2 is eating now/);
  assert.equal(liveStatus(p, 23 * 60).banner, 'Every dinner wave has been served');
  // Dadi has arrived, so the Mehtas' table counts as empty so far.
  assert.equal(mid.arrived, 1);
  assert.deepEqual(mid.empty, ['t1']);
});

test('directions name turns, landmarks and the table', () => {
  const p = hall();
  p.amenities.push({ id: 'bar', type: 'bar', name: 'Bar', xMetres: 16, yMetres: 11, widthMetres: 2, heightMetres: .8 });
  const model = venueModel(p), c = model.seats.get('t0c0');
  const path = walkingRoute(model, [c.x, c.y]);
  const steps = directions(model, path, 't0c0');
  assert.equal(steps[0].kind, 'enter');
  assert.equal(steps.at(-1).kind, 'arrive');
  assert.equal(steps.at(-1).table, 'Table 1');
  assert.ok(steps.some(s => s.kind === 'turn'), 'the walk goes round the wall of tables');
  for (let i = 1; i < steps.length; i++) assert.ok(steps[i].at >= steps[i - 1].at);
  assert.match(stepText(steps[0]), /^Come in through the entrance/);
  assert.match(stepText(steps.at(-1)), /^Table 1 is .* · chair 1$/);
  assert.equal(stepText({ kind: 'pass', name: 'Bar', side: 'left' }), 'Pass the bar on your left');
  // Walking north with something to the east puts it on the right.
  const two = directions({ ...model, amenities: [{ id: 'x', type: 'bar', name: 'Bar', x: 11, y: 6, w: 1, h: 1 }] }, [[10, 12], [10, 2]], 't0c0');
  assert.equal(two.find(s => s.kind === 'pass').side, 'right');
});

test('decor falls back to defaults and layouts compare', () => {
  assert.deepEqual(decorOf({ decor: { cloth: 'blush', floor: 'lava' } }), { cloth: 'blush', centre: 'flowers', light: 'day', floor: 'carpet' });
  const a = hall(), b = hall();
  b.assignments = { a: 't0c0', b: 't2c0', c: 't1c1' };
  const diff = compareLayouts(a, b);
  assert.deepEqual(diff.movedIds, ['b']);
  assert.equal(diff.moved[0].then, 'Table 3 · chair 1');
  assert.equal(diff.tablesChanged, 0);
  assert.equal(diff.seated[0], 3);
});

test('the print pack lists every seated guest with meals and needs', () => {
  const p = hall();
  p.waves = { start: '20:00', size: 80, gap: 20 };
  const pack = printPack(p);
  assert.equal(pack.guests, 3);
  const t2 = pack.tables.find(t => t.id === 't1');
  assert.deepEqual(t2.guests.map(g => g.name), ['Ravi Mehta', 'Asha Mehta']);
  assert.equal(pack.tables[0].guests[0].needs[0], 'Walker / cane');
  assert.equal(t2.wave.time, '20:00');
  assert.equal(pack.totals.reduce((n, [, c]) => n + c, 0), 3);
});
