// Planner side of the guest portal: what is published, how links are made and how guest
// replies come back into each function's plan.
import { seats, occupants, uid } from './operations.mjs';
import { mealCounts, dinnerWaves, waveFor, mealKinds } from './extras.mjs';
import { translate } from './i18n-ui.mjs';

export const portalPath = (process.env.NEXT_PUBLIC_PORTAL_URL || '') + '/api/portal';
const token = () => crypto.randomUUID().replaceAll('-', '').slice(0, 20);

// Every guest needs a link; every wedding needs a key and secret. Returns true when anything was added.
export function ensurePortal(p, shared) {
  let changed = false;
  if (!p.portal?.key) { p.portal = shared?.key ? { ...shared } : { key: token(), secret: token() + token(), staff: token(), cursor: 0 }; changed = true; }
  for (const g of p.guests) if (!g.portalToken) { g.portalToken = token(); changed = true; }
  return changed;
}

// One coherent revision for everything a guest or staff link shows: the approved snapshot's
// roster, room and seats. Live RSVP replies, attendance and link tokens come from the current plan,
// and guests added after approval appear without a seat. Without approval the draft is labelled.
export function publishedView(p) {
  const approved = p.approvedSnapshot;
  if (!approved) return { ...p, seatingRevision: p.revision ?? null, draft: true };
  const live = new Map(p.guests.map(g => [g.id, g]));
  const listed = new Set(approved.guests.map(g => g.id));
  const guests = approved.guests.filter(g => live.has(g.id)).map(g => {
    const now = live.get(g.id);
    return { ...g, rsvp: now.rsvp, present: now.present, attendance: now.attendance, portalToken: now.portalToken };
  });
  for (const g of p.guests) if (!listed.has(g.id)) guests.push(g);
  const assignments = Object.fromEntries(Object.entries(approved.assignments || {}).filter(([id]) => live.get(id)?.rsvp === 'confirmed'));
  return { ...p, guests, assignments, approved: assignments, tables: approved.tables, amenities: approved.amenities || p.amenities,
    venue: approved.venue || p.venue, rules: approved.rules || [], seatingRevision: p.approvedRevision ?? approved.revision ?? null, draft: false };
}

const point = (x, y) => [+(+x || 0).toFixed(2), +(+y || 0).toFixed(2)];
// The published snapshot never includes notes, rules, phone numbers or other guests' details beyond tablemates' names.
export function snapshot(source, lang = 'en', { expiresAt = null } = {}) {
  const plans = source.map(publishedView);
  const first = plans[0];
  const wedding = { name: first.wedding?.name || first.name, lang, date: first.date, expiresAt };
  const functions = plans.map(p => {
    const entrance = p.amenities.find(a => a.type === 'entrance');
    return { id: p.id, fn: p.wedding?.fn || p.name, date: p.date, venue: p.venue.name || '', width: p.venue.widthMetres, height: p.venue.heightMetres,
      entrance: entrance ? point(entrance.xMetres, entrance.yMetres) : null,
      tables: p.tables.map(t => ({ id: t.id, name: t.name, at: point(t.xMetres, t.yMetres), round: !['rectangle', 'banquet', 'row'].includes(t.shape) })),
      schedule: (p.schedule || []).map(s => ({ time: s.time, title: s.title })), hall: hallLayout(p),
      revision: p.seatingRevision, draft: p.draft };
  });
  const people = new Map();
  for (const p of plans) {
    const at = seats(p);
    const shown = p;
    // Where the guest's own family sits, so the 3D view can point them out. Nobody else's seat is shared.
    const kin = new Map();
    for (const g of p.guests) {
      const s = g.family && g.rsvp === 'confirmed' && at.get(shown.assignments[g.id]);
      if (s) kin.set(g.family, [...(kin.get(g.family) || []), { id: g.id, name: g.name, table: s.t.name, chair: s.c.label, chairId: s.c.id }]);
    }
    for (const g of p.guests) {
      if (!g.portalToken) continue;
      const row = people.get(g.id) || { token: g.portalToken, id: g.id, name: g.name, family: g.family || '', meal: g.meal || '', functions: {} };
      const s = at.get(shown.assignments[g.id]);
      const mates = s ? occupants(shown, s.t.id).filter(m => m.id !== g.id).map(m => m.name).slice(0, 12) : [];
      row.functions[p.id] = { rsvp: g.rsvp, checkedIn: !!g.present, table: s?.t.name || '', tableId: s?.t.id || '', chair: s?.c.label || '', chairId: s?.c.id || '',
        mates, dinner: s && p.waves ? waveFor(shown, s.t.id) || '' : '',
        family: (kin.get(g.family) || []).filter(k => k.id !== g.id).slice(0, 20).map(({ id, ...k }) => k) };
      people.set(g.id, row);
    }
  }
  const families = new Map();
  for (const g of people.values()) if (g.family) families.set(g.family, [...(families.get(g.family) || []), g.name]);
  for (const g of people.values()) g.household = (families.get(g.family) || []).filter(n => n !== g.name).slice(0, 20);
  const staff = { token: first.portal.staff, functions: plans.map(p => {
    // Kitchen totals come from the approved revision. Later RSVP changes are reported separately.
    const meals = mealCounts(p.draft ? p : { ...p, guests: p.approvedSnapshot.guests });
    const now = mealCounts(p);
    return { fn: p.wedding?.fn || p.name, date: p.date, revision: p.seatingRevision, draft: p.draft, plates: meals.plates, kinds: mealKinds,
      totals: meals.totals, tables: meals.rows.map(({ notes, ...r }) => ({ ...r, notes })),
      live: p.draft ? null : { plates: now.plates, totals: now.totals },
      locked: p.mealsLocked ? { at: p.mealsLocked.at, counts: p.mealsLocked.counts } : null,
      schedule: p.schedule || [], waves: p.waves ? dinnerWaves(p, p.waves).map(w => ({ time: w.time, count: w.count, tables: w.tables.map(t => t.name) })) : [] };
  }) };
  return { wedding, functions, guests: [...people.values()], staff };
}

// The room for the guest's 3D view: furniture and which chairs are taken, never who sits in them.
function hallLayout(p) {
  const shown = p.assignments;
  const taken = new Set(Object.values(shown || {}));
  const num = v => v == null ? undefined : +(+v).toFixed(2);
  return {
    decor: p.venue?.decor || null,
    tables: p.tables.map(t => ({ id: t.id, name: t.name, shape: t.shape, xMetres: num(t.xMetres), yMetres: num(t.yMetres), widthMetres: num(t.widthMetres),
      heightMetres: num(t.heightMetres), rotation: t.rotation || 0,
      chairs: t.chairs.map(c => ({ id: c.id, label: c.label, localXMetres: num(c.localXMetres), localYMetres: num(c.localYMetres), wheelchair: !!c.wheelchair, taken: taken.has(c.id) })) })),
    amenities: (p.amenities || []).filter(a => !a.hidden).map(a => ({ id: a.id, type: a.type, name: a.name, xMetres: num(a.xMetres), yMetres: num(a.yMetres),
      widthMetres: num(a.widthMetres), heightMetres: num(a.heightMetres), rotation: a.rotation || 0 }))
  };
}

export async function publish(plans, lang, origin = '', request = fetch, options = {}) {
  const p = plans[0];
  const res = await request(origin + portalPath + '/weddings/' + p.portal.key, {
    method: 'PUT', headers: { 'content-type': 'application/json', 'x-portal-secret': p.portal.secret }, body: JSON.stringify(snapshot(plans, lang, options)) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'The guest portal is not reachable. Start the API server.');
  return data;
}

export async function pull(p, origin = '', request = fetch) {
  const res = await request(origin + portalPath + '/weddings/' + p.portal.key + '/inbox?after=' + (p.portal.cursor || 0),
    { headers: { 'x-portal-secret': p.portal.secret } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not reach the guest portal.');
  return data;
}

// Apply inbox events to one function's plan. Returns a summary of what changed.
export function applyInbox(p, events, primary) {
  const summary = { rsvp: 0, added: 0, checkins: 0, requests: 0, photos: 0, needs: 0 };
  const byToken = new Map(p.guests.map(g => [g.portalToken, g]));
  p.requests ||= []; p.photos ||= [];
  for (const e of events) {
    const g = byToken.get(e.token);
    if (!g) continue;
    if (e.type === 'rsvp') {
      // A queued reply that reaches us late never overrides one the guest made after it.
      const when = e.clientAt || e.at || '';
      if (g.replyAt && when && when < g.replyAt) continue;
      if (when) g.replyAt = when;
      const status = e.functions?.[p.id];
      if (status && g.rsvp !== status) {
        g.rsvp = status;
        if (status !== 'confirmed') { delete p.assignments[g.id]; g.present = false; if (g.attendance === 'present') g.attendance = 'expected'; g.pin = null; }
        summary.rsvp++;
      }
      if (e.meal) g.meal = e.meal;
      g.repliedAt = e.at;
      // Stated needs go to the planner as a request to approve; seating rules never change on their own.
      const asked = needsChange(g, e.needs);
      if (primary && (Object.keys(asked).length || e.needsNote) && !p.requests.some(r => r.id === e.id + ':needs')) {
        p.requests.push({ id: e.id + ':needs', kind: 'needs', guestId: g.id, name: g.name, needs: asked, text: e.needsNote || '', at: e.at, status: 'open' });
        summary.needs++;
      }
      for (const x of e.extra || []) {
        // A retried or replayed reply must not add the same person twice.
        if (p.guests.some(o => o.sourceEvent === e.id && o.name === x.name)) continue;
        if (p.guests.some(o => o.name.toLocaleLowerCase() === x.name.toLocaleLowerCase() && (o.family || '') === (g.family || ''))) continue;
        // Opaque ID: two people with the same or a non-Latin name never collide.
        p.guests.push({ id: uid(), name: x.name, type: x.type, sourceEvent: e.id,
          family: g.family, side: g.side, relation: '', rsvp: status || 'pending', portalToken: undefined, addedBy: g.name });
        summary.added++;
      }
    }
    if (e.type === 'checkin' && e.fnId === p.id && g.rsvp === 'confirmed' && !g.present) {
      g.present = true; g.attendance = 'present'; summary.checkins++;
    }
    if (primary && e.type === 'request' && !p.requests.some(r => r.id === e.id)) {
      p.requests.push({ id: e.id, guestId: g.id, name: g.name, text: e.text, at: e.at, status: 'open' }); summary.requests++;
    }
    if (primary && e.type === 'photo' && !p.photos.some(r => r.id === e.id)) {
      p.photos.push({ id: e.id, guestId: g.id, name: g.name, file: e.file, caption: e.caption, at: e.at, hidden: false }); summary.photos++;
    }
  }
  for (const g of p.guests) if (g.portalToken === undefined) delete g.portalToken;
  return summary;
}

// Guest flags a stated need would turn on: only what is new, never switching anything off.
const NEED_FLAGS = { wheelchair: 'wheelchair', warm: 'warmRequired', highchair: 'highchair' };
export function needsChange(g, needs = {}) {
  return Object.fromEntries(Object.entries(NEED_FLAGS).filter(([k, flag]) => needs?.[k] === true && !g[flag]).map(([, flag]) => [flag, true]));
}

export const photoUrl = (p, file) => portalPath + '/photo/' + p.portal.key + '/' + file;
export const guestUrl = (origin, g, key) => origin + '/guest?t=' + g.portalToken + (key ? '&w=' + key : '');
export const staffUrl = (origin, p) => origin + '/staff?t=' + p.portal.staff + '&w=' + p.portal.key;

// Indian mobile numbers are often written without the country code.
export function phoneDigits(phone) {
  const d = String(phone || '').replace(/\D/g, '').replace(/^0+/, '');
  if (d.length === 10) return '91' + d;
  return d.length >= 11 && d.length <= 15 ? d : '';
}
export function whatsapp(phone, text) {
  const d = phoneDigits(phone);
  return (d ? 'https://wa.me/' + d : 'https://wa.me/') + '?text=' + encodeURIComponent(text);
}
export const inviteText = (lang, g, wedding, link, kind = 'inviteMessage') =>
  translate(lang, kind, { name: g.name.split(' ')[0], wedding, link });
export { uid };
