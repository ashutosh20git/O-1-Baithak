import assert from 'node:assert/strict';
import test from 'node:test';
import { graphIndex, filterPeople, diagram } from '../components/graph-model.mjs';

const model = graphIndex({
  guests: [{ name: 'Uma', sourcePage: 1 }, { name: 'Uma', sourcePage: 3 }, { name: 'Dev' }],
  families: [{ name: 'Sen', members: [1,2] }],
  rsvp: { pending: [1], confirmed: [0,2] }, needs: { wheelchair: [1], warmRequired: [] }
});

test('search and filters preserve the exact guest, source page and graph neighbors', () => {
  const result = filterPeople(model, 'uma', 'matches', new Set([1,2]));
  assert.deepEqual(result.map(g => g.id), ['@2']);
  assert.equal(result[0].sourcePage, 3);
  assert.equal(filterPeople(model, 'sen', 'confirmed')[0].id, '@3');
  assert.equal(filterPeople(model, '@2', 'wheelchair')[0].name, 'Uma');
  const page = diagram(result, true);
  assert.deepEqual(page.edges.map(e => e.id), ['@2/family-0','@2/pending','@2/wheelchair']);
  assert.equal(page.nodes.length, 4);
  assert.equal(page.nodes[0].members.length, 2);
});

test('a 5,000 guest graph keeps the layout bounded and supports exact references', () => {
  const guests = Array.from({ length: 5000 }, (_,i) => ({ name: 'Guest ' + i }));
  const graph = graphIndex({ guests, families: [], needs: {}, rsvp: {pending: guests.map((_,i) => i)} });
  assert.equal(filterPeople(graph, '@5000', '')[0].index, 4999);
  assert.equal(diagram(graph.people.slice(-6), false).nodes.length, 7);
});
