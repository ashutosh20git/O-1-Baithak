// Planning helpers for catering, day-of logistics, insights and guest care.
// Pure functions over a plan so they can be tested without a browser.
import { seats, occupants, uid } from './operations.mjs';

const active = p => p.guests.filter(g => g.rsvp === 'confirmed' && g.attendance !== 'cancelled');
const lower = s => String(s || '').trim().toLowerCase();

// ---------- Meals ----------
export const mealKinds = { veg: 'Vegetarian', jain: 'Jain', swaminarayan: 'Swaminarayan', nonveg: 'Non-veg', vegan: 'Vegan', other: 'Unspecified' };
export function mealKind(g) {
  const m = lower(g.meal) + ' ' + lower(g.dietary);
  if (/jain/.test(m)) return 'jain';
  if (/swami|no onion|no garlic/.test(m)) return 'swaminarayan';
  if (/vegan/.test(m)) return 'vegan';
  if (/non.?veg|chicken|mutton|fish|egg|meat/.test(m)) return 'nonveg';
  if (/veg|satvik|sattvik/.test(m)) return 'veg';
  return 'other';
}
const zero = () => Object.fromEntries(Object.keys(mealKinds).map(k => [k, 0]));

export function mealCounts(p) {
  const at = seats(p);
  const people = active(p);
  const totals = { ...zero(), kids: 0, highchairs: 0, allergies: [] };
  const tables = new Map(p.tables.map(t => [t.id, { id: t.id, name: t.name, ...zero(), kids: 0, highchairs: 0, notes: [] }]));
  const unseated = { id: '', name: 'Not yet seated', ...zero(), kids: 0, highchairs: 0, notes: [] };
  for (const g of people) {
    const row = tables.get(at.get(p.assignments[g.id])?.t.id) || unseated;
    const kind = mealKind(g);
    row[kind]++; totals[kind]++;
    if (['child', 'infant'].includes(g.type)) { row.kids++; totals.kids++; }
    if (g.highchair) { row.highchairs++; totals.highchairs++; }
    if (g.dietary) { row.notes.push(g.name + ': ' + g.dietary); totals.allergies.push(g.name + ': ' + g.dietary); }
  }
  const rows = [...tables.values()].filter(t => Object.keys(mealKinds).some(k => t[k]));
  if (Object.keys(mealKinds).some(k => unseated[k])) rows.push(unseated);
  return { totals, rows, plates: people.length };
}

// What changed since the caterer was given a locked count.
export function mealChanges(p) {
  if (!p.mealsLocked) return [];
  const now = mealCounts(p).totals, then = p.mealsLocked.counts;
  return Object.keys(mealKinds).filter(k => (now[k] || 0) !== (then[k] || 0))
    .map(k => ({ kind: k, label: mealKinds[k], before: then[k] || 0, after: now[k] || 0, delta: (now[k] || 0) - (then[k] || 0) }));
}

// ---------- Turnout forecast ----------
// Confirmed guests usually come; pending replies come about half the time. Outstation guests
// are less certain. Families that missed past events (from the address book) count lower.
export function forecast(p, history = {}) {
  let expected = 0, variance = 0;
  const counts = { confirmed: 0, pending: 0, declined: 0 };
  for (const g of p.guests) {
    counts[g.rsvp] = (counts[g.rsvp] || 0) + 1;
    if (g.rsvp === 'declined' || g.attendance === 'cancelled') continue;
    let chance = g.rsvp === 'confirmed' ? (g.outstation ? 0.92 : 0.96) : (g.outstation ? 0.4 : 0.55);
    const rate = history[g.family]?.noShowRate;
    if (Number.isFinite(rate)) chance *= 1 - Math.min(0.6, rate);
    if (g.walkIn || g.present) chance = 1;
    expected += chance; variance += chance * (1 - chance);
  }
  const spread = Math.ceil(1.64 * Math.sqrt(variance));
  const mid = Math.round(expected);
  return { ...counts, expected: mid, low: Math.max(counts.confirmed ? Math.round(expected - spread) : 0, 0), high: mid + spread,
    plates: Math.ceil(mid * 1.05) };
}

// ---------- Costing ----------
export const costFields = { plate: 'Per adult plate', childPlate: 'Per child plate', tableDecor: 'Decor per table',
  favour: 'Return gift per family', roomNight: 'Hotel room per night', fixed: 'Fixed costs (venue, DJ…)' };
export function costing(p, nights = 1) {
  const c = p.costs || {};
  const people = active(p);
  const kids = people.filter(g => ['child', 'infant'].includes(g.type)).length;
  const usedTables = new Set(Object.values(p.assignments).map(id => seats(p).get(id)?.t.id).filter(Boolean)).size || p.tables.length;
  const families = new Set(people.map(g => g.family || g.id)).size;
  const roomCount = new Set(people.filter(g => g.room).map(g => (g.hotel || '') + '·' + g.room)).size;
  const lines = [
    ['plate', people.length - kids, c.plate], ['childPlate', kids, c.childPlate ?? c.plate], ['tableDecor', usedTables, c.tableDecor],
    ['favour', families, c.favour], ['roomNight', roomCount * nights, c.roomNight], ['fixed', 1, c.fixed],
  ].map(([key, qty, rate]) => ({ key, label: costFields[key], qty, rate: Number(rate) || 0, total: qty * (Number(rate) || 0) }));
  const total = lines.reduce((s, l) => s + l.total, 0);
  return { lines, total, perGuest: people.length ? Math.round(total / people.length) : 0, budget: Number(c.budget) || 0 };
}
export const rupees = n => '₹' + Math.round(n).toLocaleString('en-IN');

// ---------- Table happiness ----------
// A table scores well when people know someone, share interests and their preferences hold.
export function happiness(p) {
  const at = seats(p);
  return p.tables.map(t => {
    const people = occupants(p, t.id);
    if (!people.length) return null;
    const lonely = [], reasons = [];
    let points = 0;
    for (const g of people) {
      const mates = people.filter(m => m.id !== g.id);
      const knows = mates.some(m => (g.family && m.family === g.family) || (g.relation && m.relation === g.relation && m.side === g.side));
      const shares = mates.some(m => (m.interests || []).some(x => (g.interests || []).map(lower).includes(lower(x))));
      const sameSide = mates.some(m => g.side && m.side === g.side);
      const score = knows ? 1 : shares ? 0.8 : sameSide ? 0.55 : 0.2;
      points += score;
      if (score < 0.5) lonely.push(g.id);
    }
    const prefs = (p.neighborPreferences || []).filter(n => people.some(g => g.id === n.guestId));
    let prefScore = 0;
    for (const n of prefs) {
      const together = at.get(p.assignments[n.neighborGuestId])?.t.id === t.id;
      prefScore += (n.weight > 0) === together ? 1 : -1;
    }
    let score = Math.round(100 * points / people.length);
    if (prefs.length) score = Math.max(0, Math.min(100, score + Math.round(10 * prefScore / prefs.length)));
    const free = t.chairs.length - people.length;
    if (lonely.length) reasons.push(lonely.length + (lonely.length === 1 ? ' guest knows' : ' guests know') + ' nobody here');
    if (free > t.chairs.length / 2) reasons.push('More than half the chairs are empty');
    if (!reasons.length) reasons.push('Everyone has someone to talk to');
    return { tableId: t.id, name: t.name, score, lonely, reasons, size: people.length };
  }).filter(Boolean).sort((a, b) => a.score - b.score);
}

// Best free chair for a guest who knows nobody: with family, else with their side.
export function betterSeat(p, guestId) {
  const g = p.guests.find(x => x.id === guestId);
  if (!g) return null;
  const taken = new Set(Object.values(p.assignments));
  const current = seats(p).get(p.assignments[guestId])?.t.id;
  const tests = [m => g.family && m.family === g.family, m => g.relation && m.relation === g.relation, m => g.side && m.side === g.side];
  for (const test of tests) for (const t of p.tables) {
    if (t.id === current) continue;
    if (!occupants(p, t.id).some(test)) continue;
    const chair = t.chairs.find(c => !taken.has(c.id) && (!g.wheelchair || c.wheelchair));
    if (chair) return { tableId: t.id, chairId: chair.id, table: t.name };
  }
  return null;
}

// ---------- Ice-breakers ----------
export function icebreaker(p, tableId) {
  if (p.icebreakers?.[tableId]) return p.icebreakers[tableId];
  const people = occupants(p, tableId);
  const tags = new Map();
  const firsts = people.map(g => g.name.split(' ')[0]);
  const short = g => firsts.filter(f => f === g.name.split(' ')[0]).length > 1 ? g.name : g.name.split(' ')[0];
  for (const g of people) for (const tag of new Set((g.interests || []).map(lower).filter(Boolean))) {
    if (!tags.has(tag)) tags.set(tag, []);
    tags.get(tag).push(short(g));
  }
  const best = [...tags].filter(([, n]) => n.length >= 2).sort((a, b) => b[1].length - a[1].length)[0];
  if (best) return 'Ask ' + best[1].slice(0, 3).join(', ') + ' about ' + best[0] + ' — they all love it.';
  const fams = [...new Set(people.map(g => g.family).filter(Boolean))];
  if (fams.length >= 2) return 'The ' + fams.slice(0, 2).join(' and ') + ' families: how do you know the couple?';
  return 'Share your favourite wedding memory — whose was the best baraat?';
}

// ---------- Shot list ----------
const elderTitle = /\b(dada|dadi|nana|nani|bade|badi|ba|bapuji|dadaji|naniji|nanaji|dadiji)\b/i;
export function shotList(p) {
  const at = seats(p);
  const families = new Map();
  for (const g of active(p)) {
    if (!g.family) continue;
    if (!families.has(g.family)) families.set(g.family, []);
    families.get(g.family).push(g);
  }
  return [...families].filter(([, m]) => m.length >= 3).map(([family, members]) => {
    const rank = g => (g.elder || elderTitle.test(g.title || '') ? 0 : 1);
    members.sort((a, b) => rank(a) - rank(b) || (b.priority || 0) - (a.priority || 0) || a.name.localeCompare(b.name));
    const tables = [...new Set(members.map(g => at.get(p.assignments[g.id])?.t).filter(Boolean))];
    const order = Math.min(...tables.map(t => t.precedence ?? p.tables.indexOf(t) + 1), 9999);
    return { family, members: members.map(g => ({ id: g.id, name: (g.title ? g.title + ' ' : '') + g.name, elder: rank(g) === 0 })),
      tables: tables.map(t => t.name), order, done: !!p.shots?.[family] };
  }).sort((a, b) => a.order - b.order || a.family.localeCompare(b.family));
}

// ---------- Travel and rooms ----------
export function travelGroups(p, windowMinutes = 60) {
  const rows = p.guests.filter(g => g.rsvp !== 'declined' && g.arrival)
    .map(g => ({ g, at: new Date(g.arrival), from: (g.from || 'Unknown').trim() }))
    .filter(r => !isNaN(r.at)).sort((a, b) => a.from.localeCompare(b.from) || a.at - b.at);
  const groups = [];
  for (const r of rows) {
    const last = groups.at(-1);
    if (last && last.from === r.from && r.at - last.start <= windowMinutes * 60000) last.guests.push(r.g);
    else groups.push({ id: uid(), from: r.from, start: r.at, guests: [r.g] });
  }
  return groups.map((x, i) => ({ ...x, name: 'Pickup ' + (i + 1), seatsNeeded: x.guests.length,
    vehicle: x.guests.length <= 3 ? 'Sedan' : x.guests.length <= 6 ? 'SUV' : x.guests.length <= 12 ? 'Tempo traveller' : 'Bus' }));
}
export function driverSheet(groups) {
  const cell = x => '"' + String(x ?? '').replace(/^([\s]*[=+@-])/, "'$1").replaceAll('"', '""') + '"';
  const rows = [['Pickup', 'Vehicle', 'From', 'Time', 'Guest', 'Phone', 'Train / flight', 'Hotel']];
  for (const g of groups) for (const guest of g.guests)
    rows.push([g.name, g.vehicle, g.from, g.start.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }), guest.name, guest.phone, guest.travelRef, guest.hotel]);
  return '﻿' + rows.map(r => r.map(cell).join(',')).join('\r\n');
}
export function roomList(p) {
  const hotels = new Map();
  for (const g of p.guests.filter(g => g.rsvp !== 'declined' && (g.hotel || g.room))) {
    const h = g.hotel || 'Hotel not set';
    if (!hotels.has(h)) hotels.set(h, new Map());
    const r = g.room || 'Room not set';
    if (!hotels.get(h).has(r)) hotels.get(h).set(r, []);
    hotels.get(h).get(r).push(g.name);
  }
  return [...hotels].map(([hotel, rooms]) => ({ hotel, rooms: [...rooms].map(([room, guests]) => ({ room, guests })) }));
}
export const needingRooms = p => p.guests.filter(g => g.outstation && g.rsvp !== 'declined' && !g.room);

// ---------- Run of show ----------
const toMinutes = s => { const [h, m] = String(s).split(':').map(Number); return h * 60 + (m || 0); };
export const clock = n => String(Math.floor(n / 60) % 24).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
// Tables with elders, children or early diners go first, then by precedence.
export function dinnerWaves(p, { start = '20:00', size = 80, gap = 20 } = {}) {
  const tables = p.tables.map((t, i) => {
    const people = occupants(p, t.id);
    const early = people.some(g => g.earlyDinner || g.elder || ['child', 'infant'].includes(g.type));
    return { id: t.id, name: t.name, count: people.length, early, rank: t.precedence ?? i + 1 };
  }).filter(t => t.count).sort((a, b) => Number(b.early) - Number(a.early) || a.rank - b.rank);
  const waves = [];
  let current = null;
  for (const t of tables) {
    if (!current || current.count + t.count > Math.max(size, t.count)) {
      current = { time: clock(toMinutes(start) + waves.length * gap), tables: [], count: 0 };
      waves.push(current);
    }
    current.tables.push(t); current.count += t.count;
  }
  return waves;
}
export function waveFor(p, tableId) {
  return p.waves ? dinnerWaves(p, p.waves).find(w => w.tables.some(t => t.id === tableId))?.time : undefined;
}

// ---------- Countdown checklist ----------
const days = n => n * 86400000;
export function checklist(p, now = new Date()) {
  const date = p.date ? new Date(p.date + 'T12:00:00') : null;
  const guests = p.guests.length, pending = p.guests.filter(g => g.rsvp === 'pending').length;
  const people = active(p);
  const tasks = [
    ['guests', 'Add the guest list', -60, guests > 0, 'Guests'],
    ['venue', 'Set up the room and tables', -45, p.tables.length > 0, 'Venue'],
    ['invite', 'Send invitations with RSVP links', -40, !!p.portal?.publishedAt, 'Invites'],
    ['rooms', 'Book rooms for outstation guests', -30, !needingRooms(p).length, 'Day plan'],
    ['rsvp', 'Collect every RSVP', -21, guests > 0 && !pending, 'Invites'],
    ['seat', 'Arrange seating', -14, people.length > 0 && people.every(g => p.assignments[g.id]), 'Review'],
    ['meals', 'Lock meal counts with the caterer', -7, !!p.mealsLocked, 'Catering'],
    ['show', 'Plan the run of show', -7, (p.schedule || []).length > 0, 'Day plan'],
    ['approve', 'Approve the final chart', -5, !!p.approvedSnapshot, 'Review'],
    ['print', 'Print place cards and escort cards', -3, !!p.signals?.printedAt, 'Print'],
    ['offline', 'Keep an offline copy for the venue', -1, !!p.signals?.offlineAt, 'Live'],
    ['thanks', 'Send thank-you notes for gifts', 14, p.guests.some(g => g.giftAmount || g.giftItem) && p.guests.filter(g => g.giftAmount || g.giftItem).every(g => g.thanked), 'Day plan'],
  ];
  return tasks.map(([id, label, offset, done, tab]) => {
    const due = date ? new Date(date.getTime() + days(offset)) : null;
    const status = done ? 'done' : !due ? 'open' : due < now ? 'overdue' : due - now < days(7) ? 'soon' : 'open';
    return { id, label, due, done, status, tab };
  });
}
export const daysUntil = (p, now = new Date()) => p.date ? Math.ceil((new Date(p.date + 'T00:00:00') - now) / days(1)) : null;

// ---------- After the event ----------
export function insights(p) {
  const invited = p.guests.length;
  const confirmed = p.guests.filter(g => g.rsvp === 'confirmed');
  const present = p.guests.filter(g => g.present || g.attendance === 'present');
  const noShows = confirmed.filter(g => !g.present && g.attendance !== 'present' && !g.walkIn);
  const walkIns = p.guests.filter(g => g.walkIn);
  const ordered = p.mealsLocked ? Object.values(p.mealsLocked.counts).filter(Number.isFinite).reduce((a, b) => a + b, 0) : confirmed.length;
  const families = new Map();
  for (const g of confirmed) {
    const f = g.family || 'No family';
    const row = families.get(f) || { family: f, confirmed: 0, came: 0 };
    row.confirmed++; if (g.present || g.attendance === 'present') row.came++;
    families.set(f, row);
  }
  return { invited, confirmed: confirmed.length, present: present.length, noShows, walkIns,
    turnout: confirmed.length ? Math.round(100 * present.length / confirmed.length) : 0,
    platesOrdered: ordered, platesSpare: Math.max(0, ordered - present.length),
    requests: (p.requests || []).length, photos: (p.photos || []).length, gifts: p.guests.filter(g => g.giftAmount || g.giftItem).length,
    families: [...families.values()].map(f => ({ ...f, noShowRate: f.confirmed ? +(1 - f.came / f.confirmed).toFixed(2) : 0 })) };
}

// ---------- Accessibility ----------
const nearest = (p, types) => p.amenities.find(a => types.includes(a.type));
export const needs = { wheelchair: 'Wheelchair', walker: 'Walker / cane', hearing: 'Hard of hearing', vision: 'Low vision',
  nearWashroom: 'Near washroom', elder: 'Elder', highchair: 'Highchair', earlyDinner: 'Early dinner' };
export function accessRules(p) {
  const plans = [
    { need: g => g.walker || g.wheelchair || g.elder, types: ['entrance'], direction: 'near', why: 'Short walk from the entrance' },
    { need: g => g.hearing, types: ['band', 'dj'], direction: 'far', why: 'Away from loud speakers' },
    { need: g => g.nearWashroom, types: ['restrooms'], direction: 'near', why: 'Close to the washrooms' },
    { need: g => g.vision, types: ['entrance'], direction: 'near', why: 'Easy to find from the entrance' },
  ];
  const out = [];
  for (const plan of plans) {
    const a = nearest(p, plan.types);
    const ids = active(p).filter(plan.need).map(g => g.id);
    if (!a || !ids.length) continue;
    for (const id of ids) {
      const exists = p.rules.some(r => r.type === 'proximity' && r.amenityId === a.id && r.direction === plan.direction && r.guests?.includes(id));
      if (!exists) out.push({ guestId: id, rule: { type: 'proximity', mandatory: false, guests: [id], amenityId: a.id, direction: plan.direction, source: 'access',
        text: p.guests.find(g => g.id === id).name + ' · ' + plan.why } });
    }
  }
  return out;
}
export function helpList(p) {
  const at = seats(p);
  return active(p).filter(g => Object.keys(needs).some(k => g[k])).map(g => ({
    id: g.id, name: g.name, needs: Object.keys(needs).filter(k => g[k]).map(k => needs[k]),
    seat: at.get(p.assignments[g.id]) ? at.get(p.assignments[g.id]).t.name + ' · ' + at.get(p.assignments[g.id]).c.label : 'Not seated',
    present: !!g.present, phone: g.phone }));
}

// ---------- Family politics ----------
export const membersOf = (p, family) => p.guests.filter(g => g.family === family).map(g => g.id);
export function separateRule(p, a, b) {
  const guests = membersOf(p, a), others = membersOf(p, b);
  if (!a || !b || a === b) throw new Error('Choose two different families.');
  if (!guests.length || !others.length) throw new Error('Both families need guests.');
  return { type: 'separate', guests, others, mandatory: true, private: true, text: 'Keep ' + a + ' and ' + b + ' at different tables' };
}
// Strip private rules and notes before anything leaves the planner.
export function publicCopy(p) {
  const copy = structuredClone(p);
  copy.rules = copy.rules.filter(r => !r.private);
  for (const g of copy.guests) delete g.notes;
  if (copy.approvedSnapshot) copy.approvedSnapshot.rules = copy.approvedSnapshot.rules.filter(r => !r.private);
  return copy;
}

// ---------- Relationships ----------
export const relations = ['Mother', 'Father', 'Sister', 'Brother', 'Dadi', 'Dada', 'Nani', 'Nana', 'Masi', 'Masa', 'Mama', 'Mami',
  'Bua', 'Fufa', 'Chacha', 'Chachi', 'Taya', 'Tai', 'Cousin', 'Bhabhi', 'Jija', 'Friend', 'Colleague', 'Neighbour'];
const singular = w => w.replace(/(ies)$/, 'y').replace(/([^s])s$/, '$1');
// "seat all the groom's masis together", "keep bride side cousins together"
export function relationCommand(p, text) {
  const t = lower(text);
  const side = /\bgroom/.test(t) ? 'groom' : /\bbride/.test(t) ? 'bride' : '';
  const word = relations.find(r => new RegExp('\\b' + lower(r) + '(s|es)?\\b').test(t.split(/\s+/).map(singular).join(' ')) || t.includes(lower(r)));
  if (!word || !/together|same table|with each other/.test(t)) return null;
  const guests = p.guests.filter(g => lower(g.relation) === lower(word) && (!side || g.side === side || g.side === 'both'));
  return { side, relation: word, guests,
    rule: guests.length >= 2 ? { type: 'together', guests: guests.map(g => g.id), mandatory: false,
      text: (side ? (side === 'groom' ? 'Groom’s ' : 'Bride’s ') : '') + word + ' together' } : null };
}

// ---------- Walk-ins ----------
export function spareChairs(p) {
  const taken = new Set(Object.values(p.assignments));
  return p.tables.map(t => ({ id: t.id, name: t.name, free: t.chairs.filter(c => !taken.has(c.id)).length })).filter(t => t.free);
}

// ---------- Plan B venue ----------
// Scale tables and objects into a new room; positions keep their proportions.
export function planB(p, width, height, label = 'Plan B') {
  if (!(width > 0 && height > 0)) throw new Error('Enter the new room size in metres.');
  const sx = width / p.venue.widthMetres, sy = height / p.venue.heightMetres;
  const next = structuredClone(p);
  next.id = uid();
  next.name = p.name + ' · ' + label;
  next.activity = [];
  for (const k of ['shared', 'share', 'owner', 'role', 'sharedId', 'shareId', 'live', 'version', 'remoteRevision', 'approvedSnapshot', 'approvedRevision', 'finalizedRevision', 'wedding'])
    delete next[k];
  next.approved = {};
  next.venue = { ...next.venue, name: (p.venue.name || 'Venue') + ' (' + label + ')', widthMetres: width, heightMetres: height };
  delete next.venue.backdrop;
  const moved = [];
  for (const t of next.tables) {
    const x = +(t.xMetres * sx).toFixed(2), y = +(t.yMetres * sy).toFixed(2);
    moved.push({ name: t.name, from: [t.xMetres, t.yMetres], to: [x, y] });
    t.xMetres = x; t.yMetres = y;
  }
  for (const a of next.amenities) { a.xMetres = +(a.xMetres * sx).toFixed(2); a.yMetres = +(a.yMetres * sy).toFixed(2); }
  const area = width * height, need = p.tables.length * 9;
  return { next, moved, crowded: area < need, scale: [sx, sy] };
}

// ---------- Family address book ----------
const bookKey = 'baithak-address-book-v1';
export function readBook(storage = globalThis.localStorage) {
  try { return JSON.parse(storage.getItem(bookKey)) || { families: {} }; } catch { return { families: {} }; }
}
export function writeBook(book, storage = globalThis.localStorage) { storage.setItem(bookKey, JSON.stringify(book)); }
const bookFields = ['name', 'family', 'relation', 'side', 'title', 'nameLocal', 'phone', 'city', 'outstation', 'meal', 'dietary', 'type',
  'wheelchair', 'walker', 'hearing', 'vision', 'nearWashroom', 'elder', 'interests'];
export function addToBook(book, p, learnings = []) {
  const next = structuredClone(book);
  for (const g of p.guests) {
    if (!g.family) continue;
    const fam = next.families[g.family] ||= { members: [], events: [] };
    const row = Object.fromEntries(bookFields.filter(k => g[k] !== undefined && g[k] !== '').map(k => [k, g[k]]));
    const i = fam.members.findIndex(m => lower(m.name) === lower(g.name));
    if (i >= 0) fam.members[i] = { ...fam.members[i], ...row }; else fam.members.push(row);
    if (!fam.events.includes(p.name)) fam.events.push(p.name);
  }
  for (const l of learnings) if (next.families[l.family]) next.families[l.family].noShowRate = l.noShowRate;
  return next;
}
export const bookHistory = book => Object.fromEntries(Object.entries(book.families).filter(([, f]) => Number.isFinite(f.noShowRate))
  .map(([k, f]) => [k, { noShowRate: f.noShowRate }]));
export function fromBook(book, family, p) {
  const have = new Set(p.guests.map(g => lower(g.name) + '|' + lower(g.family)));
  return (book.families[family]?.members || []).filter(m => !have.has(lower(m.name) + '|' + lower(family)))
    .map(m => ({ ...m, family, rsvp: 'pending' }));
}

// ---------- Seat requests ----------
// Who a seat request names: a full name wins; a first name counts only when it is unique.
const plain = s => lower(s).replace(/[‐-―−]/g, '-').replace(/\s+/g, ' ');
export function requestTarget(p, text, fromId) {
  const t = ' ' + plain(text).replace(/[^\p{L}\p{N}-]+/gu, ' ') + ' ';
  const others = p.guests.filter(g => g.id !== fromId && g.name.trim().length > 1);
  const full = others.filter(g => t.includes(' ' + plain(g.name) + ' ')).sort((a, b) => b.name.length - a.name.length);
  if (full.length) return full[0];
  const first = others.filter(g => { const f = plain(g.name).split(' ')[0]; return f.length > 2 && t.includes(' ' + f + ' '); });
  return first.length === 1 ? first[0] : undefined;
}
export function requestConflict(p, from, to) {
  if (!from || !to) return null;
  for (const r of p.rules) {
    const a = r.guests || [], b = r.others || [];
    const split = r.type === 'separate' && ((a.includes(from) && b.includes(to)) || (b.includes(from) && a.includes(to)));
    const apart = r.type === 'apart' && a.includes(from) && a.includes(to);
    if (split || apart) return r.private ? 'A private family rule keeps these guests apart.' : 'A rule keeps these guests apart: ' + (r.text || r.type);
  }
  return null;
}
