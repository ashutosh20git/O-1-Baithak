// Guest portal: the planner publishes a read-only snapshot of a wedding; guests open their
// own link to RSVP, find their seat, check in, ask for a seat and share photos. Guests only
// ever add events to an inbox; the planner pulls the inbox and decides what to apply.
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';

export const MAX_PORTAL_BYTES = 8 * 1024 * 1024;
const TOKEN = /^[A-Za-z0-9_-]{8,64}$/;
const MAX_EVENTS_PER_GUEST = 300;
const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
// A planner may set an expiry when publishing. After it, guest and staff links stop working;
// republishing without a guest's token revokes that one link immediately.
export const expired = (record, now = Date.now()) => {
  const at = Date.parse(record?.snapshot?.wedding?.expiresAt || '');
  return Number.isFinite(at) && at <= now;
};
// The reply the guest made last, by tap time when known, then by arrival.
export const latest = events => [...events].sort((a, b) =>
  (a.clientAt || a.at || '').localeCompare(b.clientAt || b.at || '') || a.seq - b.seq).pop();
const hash = s => createHash('sha256').update(String(s)).digest();

const json = (status, body, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });
const fail = (status, error) => json(status, { error });

function clean(value, max = 500) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '';
}

export async function createPortalHandler({ dir, store }) {
  const weddings = new Map();   // key -> record
  const guests = new Map();     // guest token -> key
  const staff = new Map();      // staff token -> key
  if (store) {
    const record = await store.load();
    if (record) index(record);
  } else {
    await mkdir(join(dir, 'photos'), { recursive: true });
    for (const name of await readdir(dir)) {
      if (!name.endsWith('.json')) continue;
      try { index(JSON.parse(await readFile(join(dir, name), 'utf8'))); } catch { /* skip unreadable file */ }
    }
  }

  function index(record) {
    weddings.set(record.key, record);
    for (const [t, k] of [...guests]) if (k === record.key) guests.delete(t);
    for (const [t, k] of [...staff]) if (k === record.key) staff.delete(t);
    for (const g of record.snapshot?.guests || []) if (TOKEN.test(g.token)) guests.set(g.token, record.key);
    if (TOKEN.test(record.snapshot?.staff?.token || '')) staff.set(record.snapshot.staff.token, record.key);
  }
  async function save(record) {
    if (store) return store.save(record);
    const file = join(dir, record.key + '.json');
    await writeFile(file + '.tmp', JSON.stringify(record));
    await rename(file + '.tmp', file);
  }
  function authorised(record, request) {
    const given = request.headers.get('x-portal-secret') || '';
    return given && timingSafeEqual(hash(given), Buffer.from(record.secret, 'hex'));
  }
  async function append(record, event, data = {}) {
    const requestId = /^[0-9a-f-]{36}$/.test(data.requestId || '') ? data.requestId : undefined;
    if (requestId) {
      const seen = record.events.find(e => e.token === event.token && e.requestId === requestId);
      if (seen) return json(200, { ok: true, duplicate: true, seq: seen.seq });
    }
    const at = Date.parse(data.clientAt || '');
    // A phone clock can be wrong: keep the tap time only when it is plausible.
    const clientAt = Number.isFinite(at) && at <= Date.now() + 5 * 60e3 && at > Date.now() - 30 * 86400e3 ? new Date(at).toISOString() : undefined;
    const mine = record.events.filter(e => e.token === event.token).length;
    if (mine >= MAX_EVENTS_PER_GUEST) return fail(429, 'Too many updates from this invitation.');
    record.seq += 1;
    record.events.push({ ...event, requestId, clientAt, seq: record.seq, id: randomUUID(), at: new Date().toISOString() });
    await save(record);
    return json(200, { ok: true, seq: record.seq });
  }
  async function body(request, limit = 64 * 1024) {
    const text = await request.text();
    if (text.length > limit) throw Object.assign(new Error('Request is too large.'), { status: 413 });
    try { return JSON.parse(text || '{}'); } catch { throw Object.assign(new Error('Send JSON.'), { status: 400 }); }
  }
  function guestView(record, token) {
    const g = record.snapshot.guests.find(x => x.token === token);
    // Show the guest their own latest reply, even before the planner pulls it.
    const reply = latest(record.events.filter(e => e.token === token && e.type === 'rsvp'));
    const checkins = record.events.filter(e => e.token === token && e.type === 'checkin').map(e => e.fnId);
    const functions = record.snapshot.functions.map(fn => {
      const mine = g.functions[fn.id];
      if (!mine) return null;
      return { ...fn, ...mine, rsvp: reply?.functions?.[fn.id] || mine.rsvp, checkedIn: mine.checkedIn || checkins.includes(fn.id) };
    }).filter(Boolean);
    return { wedding: record.snapshot.wedding, guest: { name: g.name, family: g.family, meal: reply?.meal ?? g.meal,
      household: g.household || [], extra: reply?.extra || [], needs: reply?.needs || {}, needsNote: reply?.needsNote || '' }, functions, replied: !!reply };
  }

  return async function handle(request) {
    const url = new URL(request.url);
    const parts = url.pathname.replace(/^\/api\/portal\/?/, '').split('/').filter(Boolean);
    const method = request.method;
    try {
      // Planner publishes or refreshes a wedding.
      if (parts[0] === 'weddings' && TOKEN.test(parts[1] || '')) {
        const key = parts[1];
        const record = weddings.get(key);
        if (parts.length === 2 && method === 'PUT') {
          const secret = request.headers.get('x-portal-secret') || '';
          if (secret.length < 16) return fail(400, 'A portal secret is required.');
          if (record && !authorised(record, request)) return fail(403, 'This wedding belongs to another planner.');
          const snapshot = await body(request, MAX_PORTAL_BYTES);
          if (!snapshot?.wedding?.name || !Array.isArray(snapshot.functions) || !Array.isArray(snapshot.guests)) return fail(400, 'Snapshot is incomplete.');
          if (snapshot.guests.length > 5000 || snapshot.functions.length > 20) return fail(400, 'Snapshot is too large.');
          if (snapshot.wedding.expiresAt != null && !Number.isFinite(Date.parse(snapshot.wedding.expiresAt))) return fail(400, 'Use an ISO date for the link expiry.');
          if (new Set(snapshot.guests.map(g => g.token)).size !== snapshot.guests.length) return fail(400, 'Every guest needs a different link token.');
          const next = { key, secret: record?.secret || hash(secret).toString('hex'), snapshot, events: record?.events || [],
            seq: record?.seq || 0, publishedAt: new Date().toISOString() };
          for (const g of snapshot.guests) if (!TOKEN.test(g.token || '')) return fail(400, 'Every guest needs a link token.');
          for (const g of snapshot.guests) { const other = guests.get(g.token); if (other && other !== key) return fail(409, 'A guest link is already in use.'); }
          await save(next);
          index(next);
          return json(200, { ok: true, guests: snapshot.guests.length, publishedAt: next.publishedAt });
        }
        if (!record) return fail(404, 'Publish this wedding first.');
        if (!authorised(record, request)) return fail(403, 'Wrong portal secret.');
        if (parts[2] === 'inbox' && method === 'GET') {
          const after = Number(url.searchParams.get('after') || 0);
          return json(200, { events: record.events.filter(e => e.seq > after), cursor: record.seq });
        }
        return fail(404, 'Not found.');
      }
      if (parts[0] === 'guest' && TOKEN.test(parts[1] || '')) {
        const key = guests.get(parts[1]);
        const record = key && weddings.get(key);
        if (!record) return fail(404, 'This invitation link is not valid.');
        if (expired(record)) return fail(410, 'This invitation link has expired.');
        const token = parts[1];
        const g = record.snapshot.guests.find(x => x.token === token);
        if (parts.length === 2 && method === 'GET') return json(200, guestView(record, token));
        if (method !== 'POST') return fail(405, 'Use POST.');
        if (parts[2] === 'rsvp') {
          const data = await body(request);
          const functions = {};
          for (const [id, v] of Object.entries(data.functions || {}))
            if (g.functions[id] && ['confirmed', 'declined'].includes(v)) functions[id] = v;
          if (!Object.keys(functions).length) return fail(400, 'Choose attending or not attending.');
          const extra = (Array.isArray(data.extra) ? data.extra : []).slice(0, 12)
            .map(x => ({ name: clean(x?.name, 120), type: x?.type === 'child' ? 'child' : 'adult' })).filter(x => x.name);
          // Needs the guest tells us. The planner reviews them before they change any seating.
          const needs = Object.fromEntries(['wheelchair', 'warm', 'highchair'].filter(k => data.needs?.[k] === true).map(k => [k, true]));
          const needsNote = clean(data.needsNote, 300);
          return await append(record, { type: 'rsvp', token, guestId: g.id, functions, meal: clean(data.meal, 60), extra, needs, needsNote }, data);
        }
        if (parts[2] === 'checkin') {
          const data = await body(request);
          if (!g.functions[data.fnId]) return fail(400, 'Choose a function you are invited to.');
          return await append(record, { type: 'checkin', token, guestId: g.id, fnId: data.fnId }, data);
        }
        if (parts[2] === 'request') {
          const data = await body(request);
          const text = clean(data.text, 400);
          if (text.length < 3) return fail(400, 'Write your request.');
          return await append(record, { type: 'request', token, guestId: g.id, text }, data);
        }
        if (parts[2] === 'photo') {
          const data = await body(request, MAX_PHOTO_BYTES * 1.4);
          const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(data.image || '');
          if (!match) return fail(400, 'Send a JPEG, PNG or WebP photo.');
          const bytes = Buffer.from(match[2], 'base64');
          if (bytes.length > MAX_PHOTO_BYTES) return fail(413, 'Photo is too large.');
          const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
          const file = randomUUID() + '.' + ext;
          if (data.requestId && record.events.some(e => e.token === token && e.requestId === data.requestId))
            return json(200, { ok: true, duplicate: true });
          if (record.events.filter(e => e.token === token).length >= MAX_EVENTS_PER_GUEST)
            return fail(429, 'Too many updates from this invitation.');
          if (store) await store.putPhoto(file, bytes);
          else {
            await mkdir(join(dir, 'photos', record.key), { recursive: true });
            await writeFile(join(dir, 'photos', record.key, file), bytes);
          }
          return await append(record, { type: 'photo', token, guestId: g.id, file, caption: clean(data.caption, 200), fnId: clean(data.fnId, 64) }, data);
        }
        return fail(404, 'Not found.');
      }
      if (parts[0] === 'photo' && TOKEN.test(parts[1] || '') && /^[0-9a-f-]{36}\.(jpg|png|webp)$/.test(parts[2] || '') && method === 'GET') {
        try {
          const bytes = store ? await store.getPhoto(parts[2]) : await readFile(join(dir, 'photos', parts[1], parts[2]));
          const type = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }[parts[2].split('.').pop()];
          return new Response(bytes, { headers: { 'Content-Type': type, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' } });
        } catch { return fail(404, 'Photo not found.'); }
      }
      if (parts[0] === 'staff' && TOKEN.test(parts[1] || '') && method === 'GET') {
        const record = weddings.get(staff.get(parts[1]));
        if (!record) return fail(404, 'This staff link is not valid.');
        if (expired(record)) return fail(410, 'This staff link has expired.');
        return json(200, { wedding: record.snapshot.wedding, ...record.snapshot.staff, token: undefined, publishedAt: record.publishedAt });
      }
      return fail(404, 'Not found.');
    } catch (error) {
      return fail(error.status || 500, error.status ? error.message : 'Internal server error.');
    }
  };
}
