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
    body: { functions: { fn1: 'confirmed', fn2: 'declined' }, meal: 'Jain', extra: [{ name: 'Kabir', type: 'child' }, { name: '' }] } })).status, 200);
  await call(portal, 'guest/guest-token-1/checkin', { method: 'POST', body: { fnId: 'fn1' } });
  await call(portal, 'guest/guest-token-1/request', { method: 'POST', body: { text: 'Please seat me near Priya' } });
  const png = 'data:image/png;base64,' + Buffer.from('fake-png').toString('base64');
  assert.equal((await call(portal, 'guest/guest-token-1/photo', { method: 'POST', body: { image: png } })).status, 200);
  assert.equal((await call(portal, 'guest/guest-token-1/photo', { method: 'POST', body: { image: 'data:text/html;base64,AA==' } })).status, 400);

  const after = await (await call(portal, 'guest/guest-token-1')).json();
  assert.equal(after.functions.find(f => f.id === 'fn1').rsvp, 'confirmed');
  assert.equal(after.guest.meal, 'Jain');

  assert.equal((await call(portal, 'weddings/wedding-key-1/inbox', { key: 'wrong-secret-xxxxxxxx' })).status, 403);
  const inbox = await (await call(portal, 'weddings/wedding-key-1/inbox?after=0')).json();
  assert.deepEqual(inbox.events.map(e => e.type), ['rsvp', 'checkin', 'request', 'photo']);
  assert.deepEqual(inbox.events[0].extra, [{ name: 'Kabir', type: 'child' }]);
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
