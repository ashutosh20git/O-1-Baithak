// A wedding is a set of functions (Mehendi, Sangeet, Pheras, Reception…). Each function
// is its own seating plan; guests share one id across functions so a person is entered once.
import { blank, uid } from './operations.mjs';

export const functionNames = ['Haldi', 'Mehendi', 'Sangeet', 'Pheras', 'Reception', 'Engagement', 'Puja', 'Cocktail'];

// Facts about the person: the same at every function.
export const sharedFields = ['name', 'family', 'role', 'type', 'gender', 'highchair', 'interests', 'favorites', 'dietary', 'meal',
  'notes', 'warmRequired', 'warmPreferred', 'wheelchair', 'priority', 'needs', 'phone', 'relation', 'side', 'title', 'nameLocal',
  'outstation', 'city', 'travelMode', 'travelRef', 'arrival', 'from', 'hotel', 'room', 'walker', 'hearing', 'vision',
  'nearWashroom', 'earlyDinner', 'elder', 'giftAmount', 'giftItem', 'thanked', 'portalToken', 'nudgedAt'];
// Per-function: rsvp, attendance, present, pin, walkIn and the seat itself stay with each function.

export const siblings = (plan, events) => plan.wedding
  ? events.filter(e => e.wedding?.id === plan.wedding.id).sort((a, b) => (a.wedding.order ?? 0) - (b.wedding.order ?? 0))
  : [plan];

export function weddingOf(plan) {
  return plan.wedding || { id: uid(), name: plan.name, fn: 'Reception', order: 0 };
}

// New function for the same wedding: same guests (RSVP pending), same room, empty chart.
export function addFunction(source, fn, order) {
  const wedding = weddingOf(source);
  const next = blank(wedding.name + ' · ' + fn);
  next.wedding = { ...wedding, fn, order };
  next.venue = structuredClone(source.venue);
  next.tables = structuredClone(source.tables);
  next.amenities = structuredClone(source.amenities);
  next.groups = [...source.groups];
  next.guests = source.guests.map(g => {
    const copy = {};
    for (const k of sharedFields) if (g[k] !== undefined) copy[k] = structuredClone(g[k]);
    return { ...copy, id: g.id, rsvp: 'pending' };
  });
  next.rules = source.rules.filter(r => r.allFunctions).map(r => ({ ...structuredClone(r), id: uid() }));
  next.costs = source.costs && structuredClone(source.costs);
  next.portal = source.portal && { ...source.portal };
  return { wedding, next };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Copy person facts and shared rules from `from` into `to`. Returns a patched copy, or null when nothing changed.
export function syncInto(from, to) {
  const d = structuredClone(to);
  let changed = false;
  const byId = new Map(d.guests.map(g => [g.id, g]));
  for (const g of from.guests) {
    const t = byId.get(g.id);
    if (!t) {
      const copy = { id: g.id, rsvp: 'pending' };
      for (const k of sharedFields) if (g[k] !== undefined) copy[k] = structuredClone(g[k]);
      d.guests.push(copy);
      if (g.family && !d.groups.includes(g.family)) d.groups.push(g.family);
      changed = true;
      continue;
    }
    for (const k of sharedFields) {
      if (!same(g[k], t[k])) {
        if (g[k] === undefined) delete t[k]; else t[k] = structuredClone(g[k]);
        changed = true;
      }
    }
    if (t.family && !d.groups.includes(t.family)) { d.groups.push(t.family); changed = true; }
  }
  // Shared rules follow by their origin id.
  const shared = from.rules.filter(r => r.allFunctions);
  const ids = new Set(d.guests.map(g => g.id));
  for (const r of shared) {
    const origin = r.origin || r.id;
    if (d.rules.some(x => (x.origin || x.id) === origin)) continue;
    if ([...(r.guests || []), ...(r.others || [])].some(id => !ids.has(id))) continue;
    if (r.tableId || r.tableIds || r.amenityId) continue; // tables and objects differ per room
    d.rules.push({ ...structuredClone(r), id: uid(), origin });
    changed = true;
  }
  return changed ? d : null;
}

// Guest × function grid for the overview.
export function matrix(plans) {
  const people = new Map();
  for (const p of plans) for (const g of p.guests) {
    if (!people.has(g.id)) people.set(g.id, { id: g.id, name: g.name, family: g.family || '', cells: {} });
    const seat = p.assignments[g.id];
    people.get(g.id).cells[p.id] = { rsvp: g.rsvp, present: !!g.present, seated: !!seat };
  }
  const rows = [...people.values()].sort((a, b) => a.family.localeCompare(b.family) || a.name.localeCompare(b.name));
  const totals = plans.map(p => ({
    id: p.id, fn: p.wedding?.fn || p.name,
    confirmed: p.guests.filter(g => g.rsvp === 'confirmed').length,
    pending: p.guests.filter(g => g.rsvp === 'pending').length,
    declined: p.guests.filter(g => g.rsvp === 'declined').length,
    seated: Object.keys(p.assignments).length,
  }));
  return { rows, totals };
}
