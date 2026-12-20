import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPortalHandler } from '../portal.js';

const secret = 'planner-secret-0123456789';
const snapshot = {
  wedding: { name: 'Riya & Arjun', lang: 'en' },
  functions: [{ id: 'fn1', fn: 'Sangeet' }, { id: 'fn2', fn: 'Reception' }],
  guests: [{ token: 'guest-token-1', id: 'g1', name: 'Neha', family: 'Shah', meal: 'Veg',
    functions: { fn1: { rsvp: 'pending' }, fn2: { rsvp: 'confirmed', table: 'Table 4', chair: '2' } } }],
  staff: { token: 'staff-token-1', meals: [{ fn: 'Reception', veg: 12 }] },
};
const call = (portal, path, { method = 'GET', body, key = secret } = {}) => portal(new Request('http://x/api/portal/' + path, {
  method, headers: { 'x-portal-secret': key, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }));

test('portal publishes, accepts guest replies and returns them to the planner', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'portal-'));
  let portal = await createPortalHandler({ dir });
  assert.equal((await call(portal, 'weddings/wedding-key-1', { method: 'PUT', body: snapshot })).status, 200);
  assert.equal((await call(portal, 'weddings/wedding-key-1', { method: 'PUT', body: snapshot, key: 'someone-else-secret' })).status, 403);

  const view = await (await call(portal, 'guest/guest-token-1')).json();
  assert.equal(view.guest.name, 'Neha');
  assert.equal(view.functions.find(f => f.id === 'fn2').table, 'Table 4');
  assert.equal((await call(portal, 'guest/unknown-token-9')).status, 404);

  // Only invited functions and known statuses are accepted.
  assert.equal((await call(portal, 'guest/guest-token-1/rsvp', { method: 'POST', body: { functions: { other: 'confirmed' } } })).status, 400);
  assert.equal((await call(portal, 'guest/guest-token-1/rsvp', { method: 'POST',
    body: { functions: { fn1: 'confirmed', fn2: 'declined' }, meal: 'Jain', extra: [{ name: 'Kabir', type: 'child' }, { name: '' }],
      needs: { wheelchair: true, warm: 'yes', fly: true }, needsNote: 'x'.repeat(400) } })).status, 200);
  await call(portal, 'guest/guest-token-1/checkin', { method: 'POST', body: { fnId: 'fn1' } });
  await call(portal, 'guest/guest-token-1/request', { method: 'POST', body: { text: 'Please seat me near Priya' } });
  const png = 'data:image/png;base64,' + Buffer.from('fake-png').toString('base64');
  assert.equal((await call(portal, 'guest/guest-token-1/photo', { method: 'POST', body: { image: png } })).status, 200);
  assert.equal((await call(portal, 'guest/guest-token-1/photo', { method: 'POST', body: { image: 'data:text/html;base64,AA==' } })).status, 400);

  const after = await (await call(portal, 'guest/guest-token-1')).json();
  assert.equal(after.functions.find(f => f.id === 'fn1').rsvp, 'confirmed');
  assert.equal(after.guest.meal, 'Jain');
  // Only known needs, only true, and a short note are kept.
  assert.deepEqual(after.guest.needs, { wheelchair: true });
  assert.equal(after.guest.needsNote.length, 300);

  assert.equal((await call(portal, 'weddings/wedding-key-1/inbox', { key: 'wrong-secret-xxxxxxxx' })).status, 403);
  const inbox = await (await call(portal, 'weddings/wedding-key-1/inbox?after=0')).json();
  assert.deepEqual(inbox.events.map(e => e.type), ['rsvp', 'checkin', 'request', 'photo']);
  assert.deepEqual(inbox.events[0].extra, [{ name: 'Kabir', type: 'child' }]);
  assert.deepEqual(inbox.events[0].needs, { wheelchair: true });
  const photo = await call(portal, 'photo/wedding-key-1/' + inbox.events[3].file);
  assert.equal(photo.headers.get('content-type'), 'image/png');

  // Data survives a restart; the cursor only returns newer events.
  portal = await createPortalHandler({ dir });
  const later = await (await call(portal, 'weddings/wedding-key-1/inbox?after=' + inbox.cursor)).json();
  assert.equal(later.events.length, 0);
  const staff = await (await call(portal, 'staff/staff-token-1')).json();
  assert.equal(staff.meals[0].veg, 12);
  assert.equal(staff.token, undefined);
});

test('ledger H13: revoked and expired links stop working; duplicate tokens are refused', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'portal-'));
  const portal = await createPortalHandler({ dir });
  const two = { ...snapshot, guests: [...snapshot.guests, { ...snapshot.guests[0], token: 'guest-token-2', id: 'g2', name: 'Ravi' }] };
  assert.equal((await call(portal, 'weddings/wedding-key-2', { method: 'PUT', body: two })).status, 200);
  assert.equal((await call(portal, 'guest/guest-token-2')).status, 200);
  // Republishing without Ravi's token revokes only his link.
  assert.equal((await call(portal, 'weddings/wedding-key-2', { method: 'PUT', body: snapshot })).status, 200);
  assert.equal((await call(portal, 'guest/guest-token-2')).status, 404);
  assert.equal((await call(portal, 'guest/guest-token-1')).status, 200);
  const past = { ...snapshot, wedding: { ...snapshot.wedding, expiresAt: '2000-01-01T00:00:00Z' } };
  assert.equal((await call(portal, 'weddings/wedding-key-2', { method: 'PUT', body: past })).status, 200);
  assert.equal((await call(portal, 'guest/guest-token-1')).status, 410);
  assert.equal((await call(portal, 'guest/guest-token-1/rsvp', { method: 'POST', body: { functions: { fn2: 'declined' } } })).status, 410);
  assert.equal((await call(portal, 'staff/staff-token-1')).status, 410);
  // The planner can still read the inbox after expiry.
  assert.equal((await call(portal, 'weddings/wedding-key-2/inbox')).status, 200);
  const twin = { ...snapshot, guests: [snapshot.guests[0], { ...snapshot.guests[0], id: 'g9' }] };
  assert.equal((await call(portal, 'weddings/wedding-key-2', { method: 'PUT', body: twin })).status, 400);
  const bad = { ...snapshot, wedding: { ...snapshot.wedding, expiresAt: 'soon' } };
  assert.equal((await call(portal, 'weddings/wedding-key-2', { method: 'PUT', body: bad })).status, 400);
});

test('ledger H13: one wedding key cannot read another wedding through a guest token', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'portal-'));
  const portal = await createPortalHandler({ dir });
  await call(portal, 'weddings/wedding-key-a', { method: 'PUT', body: snapshot });
  const other = { ...snapshot, wedding: { name: 'Other' }, guests: [{ ...snapshot.guests[0], token: 'other-token-1' }], staff: { token: 'other-staff-1' } };
  await call(portal, 'weddings/wedding-key-b', { method: 'PUT', body: other, key: 'second-planner-secret-1' });
  assert.equal((await (await call(portal, 'guest/other-token-1')).json()).wedding.name, 'Other');
  assert.equal((await call(portal, 'weddings/wedding-key-a/inbox', { key: 'second-planner-secret-1' })).status, 403);
  // A token already used by another wedding cannot be claimed.
  const steal = { ...snapshot, guests: [{ ...snapshot.guests[0], token: 'other-token-1' }] };
  assert.equal((await call(portal, 'weddings/wedding-key-a', { method: 'PUT', body: steal })).status, 409);
});

test('ledger L06-L12: retried and replayed replies are stored once; the latest tap wins', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'portal-'));
  const portal = await createPortalHandler({ dir });
  await call(portal, 'weddings/wedding-key-r', { method: 'PUT', body: snapshot });
  const requestId = '0b6a5c1e-1111-4222-8333-944455556666';
  const early = new Date(Date.now() - 3600e3).toISOString(), late = new Date(Date.now() - 60e3).toISOString();
  // Online reply made later reaches the server first; the queued, older reply arrives after reconnecting.
  await call(portal, 'guest/guest-token-1/rsvp', { method: 'POST', body: { functions: { fn2: 'confirmed' }, requestId: '0b6a5c1e-2222-4222-8333-944455556666', clientAt: late } });
  const first = await (await call(portal, 'guest/guest-token-1/rsvp', { method: 'POST', body: { functions: { fn2: 'declined' }, requestId, clientAt: early } })).json();
  const retry = await (await call(portal, 'guest/guest-token-1/rsvp', { method: 'POST', body: { functions: { fn2: 'declined' }, requestId, clientAt: early } })).json();
  assert.equal(retry.duplicate, true); assert.equal(retry.seq, first.seq);
  const { events } = await (await call(portal, 'weddings/wedding-key-r/inbox')).json();
  assert.equal(events.filter(e => e.requestId === requestId).length, 1);
  const view = await (await call(portal, 'guest/guest-token-1')).json();
  assert.equal(view.functions.find(f => f.id === 'fn2').rsvp, 'confirmed', 'the later tap wins');
  // Check-ins replayed after reconnecting are stored once too.
  const checkin = { fnId: 'fn2', requestId: '0b6a5c1e-3333-4222-8333-944455556666' };
  await call(portal, 'guest/guest-token-1/checkin', { method: 'POST', body: checkin });
  await call(portal, 'guest/guest-token-1/checkin', { method: 'POST', body: checkin });
  const after = await (await call(portal, 'weddings/wedding-key-r/inbox')).json();
  assert.equal(after.events.filter(e => e.type === 'checkin').length, 1);
});
