import test from 'node:test';
import assert from 'node:assert/strict';
import { blank, practice } from '../components/operations.mjs';
import { venueModel } from '../components/venue-model.mjs';
import { hallColours, guestCard, tableCard, searchGuests, walkingRoute, routeLength, cameraViews, tourPath, toHex, entranceOf } from '../components/hall-model.mjs';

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
