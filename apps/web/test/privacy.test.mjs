// Ledger H12, H13, E16, G01: published links show one approved revision; replies use opaque IDs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { snapshot, applyInbox, ensurePortal, publishedView } from '../components/portal.mjs';

function plan() {
  const chairs = (t, n) => Array.from({ length: n }, (_, i) => ({ id: t + i, label: String(i + 1), localXMetres: i, localYMetres: 0 }));
  const approvedTables = [{ id: 'A', name: 'Table A', shape: 'round', xMetres: 2, yMetres: 2, widthMetres: 1.5, heightMetres: 1.5, chairs: chairs('A', 4) }];
  const approvedGuests = [
    { id: 'g1', name: 'Neha Kulkarni', family: 'Kulkarni', rsvp: 'confirmed', meal: 'veg' },
    { id: 'g2', name: 'राज देशपांडे', family: 'Deshpande', rsvp: 'confirmed', meal: 'jain' }];
  const approvedSnapshot = { id: 'p', revision: 4, guests: approvedGuests, tables: approvedTables, amenities: [],
    venue: { name: 'Lawn', widthMetres: 20, heightMetres: 12 }, assignments: { g1: 'A0', g2: 'A1' } };
  return {
    id: 'p', name: 'Reception', revision: 9, approvedRevision: 4, approvedSnapshot, approved: { g1: 'A0', g2: 'A1' },
    // The draft moved the table, renamed a guest and reseated Neha. None of it is published yet.
    tables: [{ ...approvedTables[0], name: 'Draft table', xMetres: 15, chairs: chairs('A', 4) }],
    guests: [{ ...approvedGuests[0], name: 'Neha (draft rename)' }, { ...approvedGuests[1] },
      { id: 'g3', name: 'Late Guest', family: 'Shah', rsvp: 'confirmed' }],
    assignments: { g1: 'A3', g2: 'A1', g3: 'A0' }, amenities: [], venue: { name: 'Draft hall', widthMetres: 30, heightMetres: 30 }
  };
}

test('guest and staff links use the approved revision for seats, names, room and meals', () => {
  const p = plan();
  ensurePortal(p);
  const s = snapshot([p]);
  const neha = s.guests.find(g => g.id === 'g1');
  assert.equal(neha.name, 'Neha Kulkarni');
  assert.equal(neha.functions.p.chair, '1');
  assert.equal(neha.functions.p.table, 'Table A');
  const fn = s.functions[0];
  assert.equal(fn.revision, 4); assert.equal(fn.draft, false);
  assert.equal(fn.venue, 'Lawn'); assert.equal(fn.tables[0].at[0], 2);
  // A guest added after approval gets a link but no seat until the next approval.
  assert.equal(s.guests.find(g => g.id === 'g3').functions.p.table, '');
  assert.equal(s.staff.functions[0].revision, 4);
  assert.equal(s.staff.functions[0].plates, 2, 'approved revision');
  assert.equal(s.staff.functions[0].live.plates, 3, 'live confirmations shown separately');
  assert.ok(!JSON.stringify(s).includes('draft rename') && !JSON.stringify(s).includes('Draft hall'));
});

test('a declined guest loses the published seat but approved seating is otherwise unchanged', () => {
  const p = plan();
  p.guests[1].rsvp = 'declined';
  const view = publishedView(p);
  assert.deepEqual(view.assignments, { g1: 'A0' });
  assert.equal(p.approvedSnapshot.assignments.g2, 'A1');
});

test('without approval the snapshot is labelled as a draft', () => {
  const p = plan();
  delete p.approvedSnapshot; delete p.approved; delete p.approvedRevision;
  ensurePortal(p);
  assert.equal(snapshot([p]).functions[0].draft, true);
});

test('replies add same-name and non-Latin family members with opaque IDs, once even when replayed', () => {
  const p = plan();
  ensurePortal(p);
  const token = p.guests[0].portalToken;
  const reply = { id: '11111111-2222-3333-4444-555555555555', type: 'rsvp', token, at: '2026-12-01',
    functions: { p: 'confirmed' }, extra: [{ name: 'आरव', type: 'child' }, { name: 'Ravi Shah', type: 'adult' }] };
  const other = { ...reply, id: '99999999-2222-3333-4444-555555555555', token: p.guests[1].portalToken,
    extra: [{ name: 'Ravi Shah', type: 'adult' }] };
  applyInbox(p, [reply, reply, other]);
  const added = p.guests.filter(g => g.addedBy);
  assert.equal(added.length, 3);
  assert.equal(new Set(added.map(g => g.id)).size, 3);
  for (const g of added) assert.match(g.id, /^[0-9a-f-]{36}$/);
  assert.ok(added.some(g => g.name === 'आरव'));
  assert.equal(added.filter(g => g.name === 'Ravi Shah').length, 2, 'two real people with one name, from two families');
});

test('ledger L06-L12: the planner applies replies by tap time, whatever order they arrive in', () => {
  const p = plan();
  ensurePortal(p);
  const token = p.guests[0].portalToken;
  const reply = (id, status, clientAt, seq) => ({ id, seq, type: 'rsvp', token, at: '2026-12-02T10:00:00Z', clientAt, functions: { p: status } });
  applyInbox(p, [reply('a1', 'confirmed', '2026-12-02T09:00:00Z', 1), reply('a2', 'declined', '2026-12-01T09:00:00Z', 2)]);
  assert.equal(p.guests[0].rsvp, 'confirmed');
  assert.equal(p.assignments.g1, 'A3', 'seat kept: the stale decline was ignored');
  // Pulling the same inbox again changes nothing.
  const before = JSON.stringify(p);
  applyInbox(p, [reply('a1', 'confirmed', '2026-12-02T09:00:00Z', 1)]);
  assert.equal(JSON.stringify(p), before);
});

import { importDocument } from '../components/import-jobs.mjs';
test('ledger I: imports run as idempotent jobs, poll to completion, cancel on abort, and fall back', async () => {
  const calls = [];
  const states = ['queued', 'running', 'done'];
  const server = async (path, body) => {
    calls.push([path, body.action]);
    if (body.action === 'submit') { assert.equal(body.idempotencyKey, 'documents/k.csv'); return { id: 'j1', state: 'queued' }; }
    const state = states.shift();
    return { id: 'j1', state, result: state === 'done' ? { guests: [1, 2] } : undefined };
  };
  assert.deepEqual(await importDocument('documents/k.csv', undefined, server, async () => {}), { guests: [1, 2] });
  const failing = async (path, body) => body.action === 'submit' ? { id: 'j2', state: 'failed', error: 'No text found in this PDF.' } : {};
  await assert.rejects(importDocument('k', undefined, failing, async () => {}), /No text found/);
  // Cancelling the upload cancels the job on the server.
  const controller = new AbortController();
  const seen = [];
  const slow = async (path, body) => { seen.push(body.action); return { id: 'j3', state: 'running' }; };
  const pending = importDocument('k', controller.signal, slow, async () => { controller.abort(); });
  await assert.rejects(pending, /cancelled/);
  assert.ok(seen.includes('cancel'));
  // An older server without the job endpoint uses the direct import.
  const legacy = async path => { if (path === 'import-jobs') throw new Error('Not found.'); return { guests: [3] }; };
  assert.deepEqual(await importDocument('k', undefined, legacy), { guests: [3] });
});
