// Data for the 3D hall: colours, guest cards, search, walking routes and camera paths.
// Pure functions so they can be tested without WebGL. Distances are metres; x runs across
// the room's width and y along its length, both measured from the top-left corner.
import { venueModel, isZone, attendance } from './venue-model.mjs';
import { mealKind, mealKinds, dinnerWaves, happiness, needs } from './extras.mjs';
import { validate, seats as seatIndex } from './operations.mjs';

export const colourModes = {
  family: 'Family', side: 'Side', meal: 'Meal', arrival: 'Arrival', wave: 'Dinner wave', happiness: 'Happiness', needs: 'Care needs'
};

const sideColours = { bride: '#c2456e', groom: '#2f6db0', both: '#8a5fb5', '': '#a99a8c' };
const sideNames = { bride: 'Bride’s side', groom: 'Groom’s side', both: 'Both sides', '': 'Side not set' };
const mealColours = { veg: '#3f8f4e', jain: '#c99a1c', swaminarayan: '#d9772b', nonveg: '#b23a3a', vegan: '#2a9d8f', other: '#9a8f86' };
const waveColours = ['#7a3fb0', '#2f6db0', '#16867a', '#6b9a2f', '#c99a1c', '#d9772b', '#b23a3a', '#a23f7e'];
const needColours = { wheelchair: '#275d9d', walker: '#16867a', hearing: '#7a3fb0', vision: '#c99a1c', nearWashroom: '#2a9d8f', elder: '#b0603a', highchair: '#d9772b', earlyDinner: '#6b9a2f' };
const arrivalNames = { present: 'Arrived', expected: 'Expected', absent: 'Did not come', cancelled: 'Cancelled' };
const muted = '#d8cdc0';

export function arrivalOf(g) {
  if (g.attendance === 'cancelled') return 'cancelled';
  if (g.present || g.attendance === 'present') return 'present';
  if (g.attendance === 'absent') return 'absent';
  return 'expected';
}
export const needsOf = g => Object.keys(needs).filter(k => g[k]);

// Every seated guest gets a colour; the legend counts seated guests only.
export function hallColours(plan, mode = 'family') {
  const model = venueModel(plan);
  const seated = [...model.seats.values()].map(c => c.guest).filter(Boolean);
  const colour = new Map(), keys = new Map(), tally = new Map();
  const put = (g, key, label, hex) => {
    colour.set(g.id, hex); keys.set(g.id, key);
    const row = tally.get(key) || { key, label, colour: hex, count: 0 };
    row.count++; tally.set(key, row);
  };
  const table = new Map();
  for (const c of model.seats.values()) if (c.guest) table.set(c.guest.id, c.tableId);
  if (mode === 'wave') {
    const waves = plan.waves ? dinnerWaves(plan, plan.waves) : [];
    const at = new Map();
    waves.forEach((w, i) => w.tables.forEach(t => at.set(t.id, i)));
    for (const g of seated) {
      const i = at.get(table.get(g.id));
      if (i == null) put(g, 'none', waves.length ? 'No wave' : 'Plan dinner waves in Day plan', muted);
      else put(g, 'w' + i, 'Wave ' + (i + 1) + ' · ' + waves[i].time, waveColours[i % waveColours.length]);
    }
  } else if (mode === 'happiness') {
    const scores = new Map(happiness(plan).map(h => [h.tableId, h]));
    for (const g of seated) {
      const h = scores.get(table.get(g.id));
      if (h?.lonely.includes(g.id)) put(g, 'lonely', 'Knows nobody at the table', '#c0392b');
      else if (!h || h.score >= 75) put(g, 'happy', 'Happy table (75+)', '#2e8b57');
      else if (h.score >= 50) put(g, 'ok', 'Could be better (50–74)', '#d4a017');
      else put(g, 'low', 'Unhappy table (under 50)', '#d9772b');
    }
  } else {
    for (const g of seated) {
      if (mode === 'side') { const k = g.side || ''; put(g, k, sideNames[k], sideColours[k]); }
      else if (mode === 'meal') { const k = mealKind(g); put(g, k, mealKinds[k], mealColours[k]); }
      else if (mode === 'arrival') { const k = arrivalOf(g); put(g, k, arrivalNames[k], attendance[k]); }
      else if (mode === 'needs') {
        const k = needsOf(g)[0];
        if (k) put(g, k, needs[k], needColours[k]); else put(g, 'none', 'No special needs', muted);
      } else {
        const k = g.family || '';
        put(g, 'f:' + k, k || 'No family set', k ? toHex(model.groups.get(k)) : '#8a7062');
      }
    }
  }
  let legend = [...tally.values()].sort((a, b) => b.count - a.count);
  if (mode === 'family' && legend.length > 9) {
    const rest = legend.slice(8);
    legend = [...legend.slice(0, 8), { key: 'more', label: rest.length + ' more families', colour: '#b9a999', count: rest.reduce((n, r) => n + r.count, 0), keys: rest.map(r => r.key) }];
  }
  return { colour, legend, keys };
}

// venueModel colours families as hsl(); WebGL and swatches both accept hex.
export function toHex(css) {
  const m = /hsl\((\d+),\s*(\d+)%,\s*(\d+)%\)/.exec(css || '');
  if (!m) return css || '#8a7062';
  const h = +m[1] / 360, s = +m[2] / 100, l = +m[3] / 100;
  const q = l < .5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const ch = t => { t = (t + 1) % 1; const v = t < 1 / 6 ? p + (q - p) * 6 * t : t < .5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; return Math.round(v * 255).toString(16).padStart(2, '0'); };
  return '#' + ch(h + 1 / 3) + ch(h) + ch(h - 1 / 3);
}

// What a tap on a chair shows.
export function guestCard(plan, guestId) {
  const model = venueModel(plan);
  const g = plan.guests.find(x => x.id === guestId);
  if (!g) return null;
  const chair = [...model.seats.values()].find(c => c.guest?.id === guestId);
  const t = chair && model.tables.find(x => x.id === chair.tableId);
  const wave = t && plan.waves ? dinnerWaves(plan, plan.waves).find(w => w.tables.some(x => x.id === t.id))?.time : '';
  const mood = t && happiness(plan).find(h => h.tableId === t.id);
  const care = needsOf(g).map(k => needs[k]);
  const rows = [
    ['Relation', [g.title, g.relation].filter(Boolean).join(' · ')],
    ['Family', g.family], ['Side', g.side ? sideNames[g.side] : ''],
    ['Meal', g.meal || g.dietary ? mealKinds[mealKind(g)] + (g.dietary && !/^(veg|jain|non.?veg)$/i.test(g.dietary) ? ' · ' + g.dietary : '') : ''],
    ['Care', care.join(', ')], ['RSVP', g.rsvp], ['Arrival', arrivalNames[arrivalOf(g)]],
    ['Dinner', wave], ['Table mood', mood ? mood.score + '/100' + (mood.lonely.includes(g.id) ? ' · knows nobody here' : '') : ''],
    ['Phone', g.phone], ['Notes', g.notes]
  ].filter(([, v]) => v);
  return { id: g.id, name: [g.title, g.name].filter(Boolean).join(' '), local: g.nameLocal || '', table: t?.name || '', tableId: t?.id || '',
    chair: chair?.label || '', chairId: chair?.id || '', rows, interests: g.interests || [] };
}

export function tableCard(plan, tableId) {
  const model = venueModel(plan);
  const t = model.tables.find(x => x.id === tableId);
  if (!t) return null;
  const people = t.chairs.filter(c => c.guest).map(c => ({ id: c.guest.id, name: c.guest.name, chair: c.label, arrived: arrivalOf(c.guest) === 'present' }));
  const mood = happiness(plan).find(h => h.tableId === t.id);
  const wave = plan.waves ? dinnerWaves(plan, plan.waves).find(w => w.tables.some(x => x.id === t.id))?.time : '';
  const meals = {};
  for (const c of t.chairs) if (c.guest) { const k = mealKinds[mealKind(c.guest)]; meals[k] = (meals[k] || 0) + 1; }
  return { id: t.id, name: t.name, seats: t.chairs.length, people, free: t.chairs.length - people.length,
    arrived: people.filter(p => p.arrived).length, wave: wave || '', mood: mood?.score ?? null, reasons: mood?.reasons || [],
    meals: Object.entries(meals).sort((a, b) => b[1] - a[1]), topic: plan.icebreakers?.[t.id] || '' };
}

export function searchGuests(plan, query, limit = 8) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const model = venueModel(plan);
  const at = new Map([...model.seats.values()].filter(c => c.guest).map(c => [c.guest.id, c]));
  const names = new Map(model.tables.map(t => [t.id, t.name]));
  return plan.guests
    .map(g => {
      const hay = [g.name, g.nameLocal, g.relation, g.title, g.family].filter(Boolean).join(' ').toLowerCase();
      const rank = g.name.toLowerCase().startsWith(q) ? 0 : hay.includes(q) ? 1 : -1;
      return { g, rank };
    })
    .filter(x => x.rank >= 0)
    .sort((a, b) => a.rank - b.rank || Number(!at.has(a.g.id)) - Number(!at.has(b.g.id)) || a.g.name.localeCompare(b.g.name))
    .slice(0, limit)
    .map(({ g }) => { const c = at.get(g.id); return { id: g.id, name: g.name, detail: c ? names.get(c.tableId) + ' · chair ' + c.label : 'Not seated', seated: !!c }; });
}

// ---------- Walking route from the entrance to a chair ----------
// A* over a 0.4 m grid. Tables (with their chair ring) and solid objects block; zones and the
// dance floor do not. The chair itself sits inside its table's footprint, so the walk ends at the
// nearest open cell and then steps to the chair.
const CELL = 0.4;
export function entranceOf(model) {
  const door = model.amenities.find(a => a.type === 'entrance' && !a.hidden);
  return door ? [door.x, door.y] : [model.width / 2, model.height];
}

function blockedGrid(model, ring = .64) {
  const cols = Math.max(1, Math.ceil(model.width / CELL)), rows = Math.max(1, Math.ceil(model.height / CELL));
  const grid = new Uint8Array(cols * rows);
  const solids = [...model.tables, ...model.amenities.filter(a => !a.hidden && !isZone(a) && !['entrance', 'dance_floor'].includes(a.type))];
  for (const o of solids) {
    const pad = .1;
    const angle = (o.rotation || 0) * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
    const round = o.chairs && o.shape === 'round';
    const extra = o.chairs && o.shape !== 'row' ? ring : 0;
    const rx = o.w / 2 + extra + pad, ry = o.h / 2 + extra + pad;
    const x0 = Math.max(0, Math.floor((o.x - o.dx - pad) / CELL)), x1 = Math.min(cols - 1, Math.floor((o.x + o.dx + pad) / CELL));
    const y0 = Math.max(0, Math.floor((o.y - o.dy - pad) / CELL)), y1 = Math.min(rows - 1, Math.floor((o.y + o.dy + pad) / CELL));
    for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
      const px = (i + .5) * CELL - o.x, py = (j + .5) * CELL - o.y;
      const u = px * cos + py * sin, v = py * cos - px * sin;
      if (round ? Math.hypot(u, v) <= rx : Math.abs(u) <= rx && Math.abs(v) <= ry) grid[j * cols + i] = 1;
    }
  }
  return { grid, cols, rows };
}

function nearestOpen({ grid, cols, rows }, x, y) {
  const ci = Math.min(cols - 1, Math.max(0, Math.floor(x / CELL))), cj = Math.min(rows - 1, Math.max(0, Math.floor(y / CELL)));
  let best = null, bestD = Infinity;
  for (let r = 0; r < Math.max(cols, rows) && !best; r++) {
    for (let j = cj - r; j <= cj + r; j++) for (let i = ci - r; i <= ci + r; i++) {
      if (i < 0 || j < 0 || i >= cols || j >= rows || grid[j * cols + i]) continue;
      if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== r) continue;
      const d = Math.hypot((i + .5) * CELL - x, (j + .5) * CELL - y);
      if (d < bestD) { bestD = d; best = [i, j]; }
    }
  }
  return best;
}

function clearLine({ grid, cols }, a, b) {
  const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (CELL / 3));
  for (let s = 1; s < steps; s++) {
    const x = a[0] + (b[0] - a[0]) * s / steps, y = a[1] + (b[1] - a[1]) * s / steps;
    if (grid[Math.floor(y / CELL) * cols + Math.floor(x / CELL)]) return false;
  }
  return true;
}

// Try a comfortable walk behind the chairs first, then squeezing between chair backs,
// then brushing past the tables themselves in a crowded hall.
export function walkingRoute(model, to, from = entranceOf(model)) {
  return routeDetail(model, to, from).path;
}
// `room` says how much space the walk has: 'easy' behind chairs, 'tight' between chair backs,
// 'squeeze' past the tables, or 'none' when no way through was found.
export function routeDetail(model, to, from = entranceOf(model)) {
  const rooms = { .55: 'easy', .3: 'tight', .02: 'squeeze' };
  for (const ring of [.55, .3, .02]) {
    const path = routeWith(model, to, from, ring);
    if (path) return { path, room: rooms[ring] };
  }
  return { path: [from, to], room: 'none' };
}

function routeWith(model, to, from, ring) {
  const g = blockedGrid(model, ring);
  const start = nearestOpen(g, from[0], from[1]), goal = nearestOpen(g, to[0], to[1]);
  if (!start || !goal) return null;
  // The goal must be beside the chair, not across a neighbouring table.
  if (Math.hypot((goal[0] + .5) * CELL - to[0], (goal[1] + .5) * CELL - to[1]) > ring + 1.1) return null;
  const { grid, cols, rows } = g, n = cols * rows, key = (i, j) => j * cols + i;
  const cost = new Float32Array(n).fill(Infinity), came = new Int32Array(n).fill(-1);
  const h = k => { const dx = Math.abs(k % cols - goal[0]), dy = Math.abs(Math.floor(k / cols) - goal[1]); return Math.max(dx, dy) + .414 * Math.min(dx, dy); };
  const heap = [], push = (k, f) => { heap.push([f, k]); let i = heap.length - 1; while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top[1]; };
  const s = key(...start), e = key(...goal);
  cost[s] = 0; push(s, h(s));
  while (heap.length) {
    const k = pop();
    if (k === e) break;
    const i = k % cols, j = Math.floor(k / cols);
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue;
      const a = i + di, b = j + dj;
      if (a < 0 || b < 0 || a >= cols || b >= rows || grid[key(a, b)]) continue;
      if (di && dj && (grid[key(i + di, j)] || grid[key(i, j + dj)])) continue;
      const next = cost[k] + (di && dj ? 1.414 : 1), m = key(a, b);
      if (next < cost[m]) { cost[m] = next; came[m] = k; push(m, next + h(m)); }
    }
  }
  if (came[e] === -1 && s !== e) return null;
  const cells = [];
  for (let k = e; k !== -1; k = came[k]) cells.unshift([(k % cols + .5) * CELL, (Math.floor(k / cols) + .5) * CELL]);
  // Pull the string tight: keep only corners where the straight line would hit something.
  const path = [from];
  let anchor = cells[0];
  for (let i = 1; i < cells.length; i++) {
    if (!clearLine(g, anchor, cells[i])) { path.push(cells[i - 1]); anchor = cells[i - 1]; }
  }
  path.push(cells[cells.length - 1], to);
  return path.filter((p, i) => !i || Math.hypot(p[0] - path[i - 1][0], p[1] - path[i - 1][1]) > .05);
}

export const routeLength = path => path.slice(1).reduce((d, p, i) => d + Math.hypot(p[0] - path[i][0], p[1] - path[i][1]), 0);

// ---------- Camera views ----------
// Positions are [x, height, y] in room metres. The renderer centres the room.
export function focusPoint(model) {
  const stage = model.amenities.find(a => a.type === 'stage' && !a.hidden);
  return stage ? [stage.x, stage.y] : [model.width / 2, 0];
}

export function cameraViews(model) {
  const { width: w, height: h } = model, span = Math.max(w, h);
  const centre = [w / 2, 0, h / 2];
  const [sx, sy] = focusPoint(model), [ex, ey] = entranceOf(model);
  const away = (x, y, d) => { const vx = w / 2 - x, vy = h / 2 - y, n = Math.hypot(vx, vy) || 1; return [x + vx / n * d, y + vy / n * d]; };
  // Stand among the front tables, the way a guest sees the stage.
  const stage = model.amenities.find(a => a.type === 'stage' && !a.hidden);
  const reach = stage ? Math.min(14, Math.max(7, Math.max(stage.w, stage.h) * 1.3 + 4)) : Math.hypot(w, h) * .55;
  const back = away(sx, sy, reach);
  const inside = away(ex, ey, 1.2);
  // Look at where the tables are, not at an empty middle of the room.
  const crowd = model.tables.length ? [model.tables.reduce((n, t) => n + t.x, 0) / model.tables.length, model.tables.reduce((n, t) => n + t.y, 0) / model.tables.length] : [w / 2, h / 2];
  return {
    overview: { position: [w / 2, span * .72, h + span * .42], target: centre },
    top: { position: [w / 2, span * 1.25, h / 2 + .01], target: centre },
    stage: { position: [back[0], 3.6, back[1]], target: [sx, 1.4, sy] },
    entrance: { position: [inside[0], 1.7, inside[1]], target: [crowd[0], 1, crowd[1]] }
  };
}

// A slow loop for a walk-through video: enter, cross the room, circle it, end facing the stage.
export function tourPath(model) {
  const { width: w, height: h } = model;
  const views = cameraViews(model);
  const [sx, sy] = focusPoint(model);
  const r = Math.max(w, h) * .62, keys = [views.entrance];
  for (let i = 0; i <= 8; i++) {
    const a = Math.PI / 2 + i * Math.PI * 2 / 8;
    keys.push({ position: [w / 2 + Math.cos(a) * r, 4 + 2 * Math.sin(i), h / 2 + Math.sin(a) * r * h / Math.max(w, h)], target: [w / 2, .8, h / 2] });
  }
  keys.push(views.stage, { position: [sx, 2, sy + Math.min(6, h / 3)], target: [sx, 1.2, sy] });
  return keys;
}

// ---------- Editing in the room ----------
const seatName = (lookup, chairId) => { const s = lookup.get(chairId); return s ? { table: s.t.name, tableId: s.t.id, chair: s.c.label || String(s.position + 1) } : null; };
const label = x => x ? x.table + ' · chair ' + x.chair : 'the waiting list';

// What would happen if this guest went to this chair. Mirrors the seat and swap commands exactly,
// so a move the preview allows is a move the planner accepts.
export function previewMove(plan, guestId, chairId) {
  const g = plan.guests.find(x => x.id === guestId), lookup = seatIndex(plan), a = plan.assignments || {};
  const to = seatName(lookup, chairId);
  if (!g || !to) return { ok: false, blocking: ['Choose a chair in the room.'] };
  const fromId = a[guestId], from = seatName(lookup, fromId);
  const other = plan.guests.find(x => x.id !== guestId && a[x.id] === chairId) || null;
  const base = { guest: { id: g.id, name: g.name }, other: other && { id: other.id, name: other.name }, from, to, moods: [], notes: [] };
  if (fromId === chairId) return { ...base, ok: false, same: true, blocking: [] };
  if (g.rsvp !== 'confirmed') return { ...base, ok: false, blocking: [g.name + ' has not confirmed yet.'] };
  if (g.pin) return { ...base, ok: false, blocking: [g.name + ' is locked to their chair. Unlock them in the 2D plan first.'] };
  if (other?.pin) return { ...base, ok: false, blocking: [other.name + ' is locked to this chair.'] };
  const next = { ...a };
  const swap = !!(other && fromId);
  if (other) { if (swap) next[other.id] = fromId; else delete next[other.id]; }
  next[guestId] = chairId;
  const after = { ...plan, assignments: next };
  const involved = id => id === guestId || (other && id === other.id);
  const blocking = validate(after, next, false).filter(v => v.guests.some(involved)).map(v => v.message);
  // How the tables people leave and join feel before and after.
  const before = new Map(happiness(plan).map(h => [h.tableId, h])), then = new Map(happiness(after).map(h => [h.tableId, h]));
  for (const id of new Set([from?.tableId, to.tableId].filter(Boolean))) {
    const b = before.get(id), n = then.get(id);
    base.moods.push({ tableId: id, name: (n || b)?.name || to.table, before: b?.score ?? null, after: n?.score ?? null });
  }
  const lonely = (id, tableId) => then.get(tableId)?.lonely.includes(id);
  if (lonely(g.id, to.tableId)) base.notes.push(g.name + ' will not know anyone at ' + to.table + '.');
  if (swap && lonely(other.id, from.tableId)) base.notes.push(other.name + ' will not know anyone at ' + from.table + '.');
  if (other && !swap) base.notes.push(other.name + ' goes back to the waiting list.');
  const loud = loudness({ ...venueModel(after) }, g, chairId);
  if (loud) base.notes.push(loud);
  return { ...base, ok: !blocking.length, blocking, command: swap ? 'swap_guests' : 'seat_guest',
    args: swap ? { guestId, otherGuestId: other.id } : { guestId, chairId },
    summary: swap ? 'Swap ' + g.name + ' with ' + other.name : 'Move ' + g.name + ' to ' + label(to) };
}

// Elders, babies and the hard of hearing should not sit beside the speakers.
const LOUD = 4.5;
function loudness(model, g, chairId) {
  if (!(g.elder || g.hearing || g.type === 'infant')) return '';
  const c = model.seats.get(chairId);
  const a = c && model.amenities.find(x => !x.hidden && (x.type === 'band' || x.type === 'dj') && Math.hypot(c.x - x.x, c.y - x.y) < LOUD);
  return a ? g.name + ' sits ' + Math.round(Math.hypot(c.x - a.x, c.y - a.y) * 10) / 10 + ' m from the ' + a.name.toLowerCase() + '.' : '';
}

// ---------- Problems shown in the room ----------
// Each problem points at a table, and at guests when it is about particular people.
// level: high = a rule is broken, medium = someone will be uncomfortable, low = worth a look.
export function hallProblems(plan, issues = validate(plan)) {
  const model = venueModel(plan);
  const seatOf = new Map();
  for (const c of model.seats.values()) if (c.guest) seatOf.set(c.guest.id, c);
  const name = id => plan.guests.find(g => g.id === id)?.name || 'A guest';
  const list = [], elsewhere = [];
  issues.forEach((v, i) => {
    const tableId = v.tableId && model.tables.some(t => t.id === v.tableId) ? v.tableId : v.guests.map(id => seatOf.get(id)?.tableId).find(Boolean);
    if (tableId) list.push({ id: 'rule' + i, kind: 'rule', level: 'high', tableId, guestIds: v.guests.filter(id => seatOf.has(id)), message: v.message });
    else elsewhere.push(v.message);
  });
  for (const h of happiness(plan)) {
    if (h.score < 50) list.push({ id: 'mood' + h.tableId, kind: 'mood', level: 'medium', tableId: h.tableId, guestIds: [], message: h.name + ' feels flat: mood ' + h.score + '/100. ' + h.reasons[0] + '.' });
    for (const id of h.lonely) list.push({ id: 'lonely' + id, kind: 'lonely', level: 'low', tableId: h.tableId, guestIds: [id], message: name(id) + ' knows nobody at ' + h.name + '.' });
  }
  const restrooms = model.amenities.filter(a => !a.hidden && a.type === 'restrooms');
  for (const c of seatOf.values()) {
    const g = c.guest;
    const loud = loudness(model, g, c.id);
    if (loud) list.push({ id: 'noise' + g.id, kind: 'noise', level: 'medium', tableId: c.tableId, guestIds: [g.id], message: loud + ' It will be loud there.' });
    if (g.wheelchair || g.walker) {
      const { room } = routeDetail(model, [c.x, c.y]);
      if (room === 'squeeze' || room === 'none') list.push({ id: 'access' + g.id, kind: 'access', level: 'high', tableId: c.tableId, guestIds: [g.id],
        message: room === 'none' ? 'There is no clear way from the entrance to ' + g.name + '’s chair.' : 'The way to ' + g.name + '’s chair squeezes past tables. A ' + (g.wheelchair ? 'wheelchair' : 'walker') + ' may not fit.' });
      else if (room === 'tight') list.push({ id: 'access' + g.id, kind: 'access', level: 'medium', tableId: c.tableId, guestIds: [g.id],
        message: 'The way to ' + g.name + '’s chair passes between chair backs. Keep it clear.' });
    }
    if (g.nearWashroom && restrooms.length) {
      const d = Math.min(...restrooms.map(a => Math.hypot(c.x - a.x, c.y - a.y)));
      if (d > 10) list.push({ id: 'wash' + g.id, kind: 'access', level: 'low', tableId: c.tableId, guestIds: [g.id], message: g.name + ' should be near the restrooms but sits ' + Math.round(d) + ' m away.' });
    }
  }
  const rank = { high: 0, medium: 1, low: 2 }, order = new Map(model.tables.map((t, i) => [t.id, i]));
  list.sort((a, b) => rank[a.level] - rank[b.level] || order.get(a.tableId) - order.get(b.tableId));
  return { list, elsewhere };
}

// The worst problem at each table decides its ring colour.
export function problemTables(problems) {
  const rank = { high: 0, medium: 1, low: 2 }, out = new Map();
  for (const p of problems) {
    const cur = out.get(p.tableId);
    if (!cur) out.set(p.tableId, { level: p.level, count: 1 });
    else { cur.count++; if (rank[p.level] < rank[cur.level]) cur.level = p.level; }
  }
  return out;
}

// ---------- What a guest sees from their chair ----------
const segDist = ([ax, ay], [bx, by], [px, py]) => {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l));
  return Math.hypot(ax + dx * t - px, ay + dy * t - py);
};
export function seatSight(model, chairId) {
  const c = model.seats.get(chairId);
  if (!c) return null;
  const tb = model.tables.find(t => t.id === c.tableId);
  const stage = model.amenities.find(a => a.type === 'stage' && !a.hidden);
  const [fx, fy] = stage ? [stage.x, stage.y] : focusPoint(model);
  const distance = Math.hypot(fx - c.x, fy - c.y);
  const crossed = model.tables.filter(t => t.id !== c.tableId && segDist([c.x, c.y], [fx, fy], [t.x, t.y]) < Math.max(t.w, t.h) / 2 + .55);
  // Chairs face their table; rows face the front.
  const face = tb.shape === 'row' ? -(tb.rotation || 0) * Math.PI / 180 + Math.PI : Math.atan2(tb.x - c.x, tb.y - c.y);
  const look = Math.atan2(fx - c.x, fy - c.y);
  let turn = Math.abs(((look - face) * 180 / Math.PI) % 360);
  if (turn > 180) turn = 360 - turn;
  const verdict = !stage ? 'none' : crossed.length === 0 && distance <= 16 ? 'clear' : crossed.length <= 2 && distance <= 22 ? 'partly' : 'poor';
  const what = stage ? stage.name.toLowerCase() : 'front of the room';
  const parts = [Math.round(distance) + ' m to the ' + what,
    crossed.length ? 'looks past ' + crossed.length + (crossed.length === 1 ? ' table' : ' tables') : 'nothing in the way',
    turn > 120 ? 'has to turn right round' : turn > 60 ? 'turns sideways to see it' : 'faces it'];
  return { chairId, position: [c.x, 1.15, c.y], target: [fx, stage ? 1.3 : 1, fy], distance, crossed: crossed.map(t => t.id), turn: Math.round(turn), verdict, text: parts.join(' · ') };
}
// Guests whose seat is worth checking from their eyes: mobility, sight, hearing and elders.
export function careSeats(plan) {
  const model = venueModel(plan), order = new Map(model.tables.map((t, i) => [t.id, i]));
  return [...model.seats.values()].filter(c => c.guest && (c.guest.wheelchair || c.guest.walker || c.guest.vision || c.guest.hearing || c.guest.elder))
    .sort((a, b) => order.get(a.tableId) - order.get(b.tableId)).map(c => c.guest.id);
}

// ---------- Event day ----------
const minutes = s => { const [h, m] = String(s).split(':').map(Number); return h * 60 + (m || 0); };
export function liveStatus(plan, now) {
  const model = venueModel(plan);
  const gap = plan.waves?.gap || 20;
  const waves = (plan.waves ? dinnerWaves(plan, plan.waves) : []).map((w, i) => {
    const start = minutes(w.time), to = start - now;
    // The coming wave is 'next' from half an hour out, when staff start calling those tables.
    const state = now >= start + gap ? 'done' : now >= start ? 'now' : to <= 30 ? 'next' : 'later';
    return { index: i, time: w.time, start, state, minutesTo: to, tables: w.tables.map(t => t.id), count: w.count };
  });
  const waveOf = new Map();
  for (const w of waves) for (const id of w.tables) waveOf.set(id, w);
  let arrived = 0, expected = 0;
  const tables = model.tables.map(t => {
    const people = t.chairs.filter(c => c.guest).map(c => c.guest);
    const here = people.filter(g => arrivalOf(g) === 'present').length;
    arrived += here; expected += people.filter(g => arrivalOf(g) === 'expected').length;
    const w = waveOf.get(t.id);
    return { id: t.id, name: t.name, seated: people.length, arrived: here, wave: w ? { index: w.index, time: w.time, state: w.state } : null };
  });
  const started = arrived > 0;
  for (const t of tables) t.empty = started && t.seated > 0 && t.arrived === 0;
  const now_ = waves.filter(w => w.state === 'now'), next = waves.find(w => w.state === 'next' || w.state === 'later');
  let banner = '';
  if (waves.length) {
    const parts = now_.map(w => 'Wave ' + (w.index + 1) + ' is eating now');
    if (next) parts.push((now_.length ? 'wave ' : 'Wave ') + (next.index + 1) + ' at ' + next.time + (next.minutesTo <= 90 ? ', in ' + next.minutesTo + ' min' : ''));
    banner = parts.join(' · ') || 'Every dinner wave has been served';
  }
  return { waves, tables, arrived, expected, banner, empty: tables.filter(t => t.empty).map(t => t.id) };
}

// ---------- Directions from the door ----------
// Turns and landmarks along a walking route, each with how far along the walk it comes.
// A path point [x, y] grows y towards the back of the room, so a positive cross product is a right turn.
export function directions(model, path, chairId) {
  const c = model.seats.get(chairId), tb = c && model.tables.find(t => t.id === c.tableId);
  const door = model.amenities.find(a => a.type === 'entrance' && !a.hidden);
  const steps = [{ kind: 'enter', name: door?.name || 'Entrance', at: 0 }];
  if (path.length < 2) return steps;
  const along = [0];
  for (let i = 1; i < path.length; i++) along.push(along[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
  const total = along.at(-1);
  // Corners that change direction by more than 35 degrees, ignoring the last short step to the chair.
  for (let i = 1; i < path.length - 1; i++) {
    const [ax, ay] = path[i - 1], [bx, by] = path[i], [cx, cy] = path[i + 1];
    if (total - along[i] < 1.2) continue;
    const ux = bx - ax, uy = by - ay, vx = cx - bx, vy = cy - by;
    const angle = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy) * 180 / Math.PI;
    if (Math.abs(angle) > 35) steps.push({ kind: 'turn', side: angle > 0 ? 'right' : 'left', at: along[i], walk: Math.round(along[i] - (steps.at(-1)?.at || 0)) });
  }
  // Landmarks within 3.5 m of the walk, at their closest point.
  for (const a of model.amenities) {
    if (a.hidden || isZone(a) || a.type === 'entrance') continue;
    let best = Infinity, at = 0, side = 'left';
    for (let i = 1; i < path.length; i++) {
      const p = path[i - 1], q = path[i], d = segDist(p, q, [a.x, a.y]);
      const reach = Math.max(a.w, a.h) / 2 + 3.5;
      if (d < best && d < reach) {
        const dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy) || 1;
        const t = Math.max(0, Math.min(1, ((a.x - p[0]) * dx + (a.y - p[1]) * dy) / (l * l)));
        best = d; at = along[i - 1] + t * l;
        side = dx * (a.y - p[1]) - dy * (a.x - p[0]) > 0 ? 'right' : 'left';
      }
    }
    if (best < Infinity && at > .5 && at < total - .5) steps.push({ kind: 'pass', name: a.name, side, at });
  }
  steps.sort((a, b) => a.at - b.at);
  // Where the table is as you reach it.
  let side = 'ahead';
  if (tb && path.length >= 2) {
    const [px, py] = path[path.length - 2], [qx, qy] = path.at(-1), dx = qx - px, dy = qy - py, l = Math.hypot(dx, dy) || 1;
    const cross = (dx * (tb.y - py) - dy * (tb.x - px)) / l, ahead = (dx * (tb.x - px) + dy * (tb.y - py)) / l;
    side = Math.abs(cross) < Math.max(.6, ahead * .6) ? 'ahead' : cross > 0 ? 'right' : 'left';
  }
  steps.push({ kind: 'arrive', table: tb?.name || '', chair: c?.label || '', side, at: total });
  return steps;
}
const sides = { left: 'on your left', right: 'on your right', ahead: 'straight ahead' };
export function stepText(step) {
  if (step.kind === 'enter') return 'Come in through the ' + step.name.toLowerCase();
  if (step.kind === 'turn') return (step.walk > 1 ? 'After about ' + step.walk + ' m, turn ' : 'Turn ') + step.side;
  if (step.kind === 'pass') return 'Pass the ' + step.name.toLowerCase() + ' ' + sides[step.side];
  return step.table + ' is ' + sides[step.side] + ' · chair ' + step.chair;
}

// ---------- Decor preview ----------
export const decorOptions = {
  cloth: { ivory: ['Ivory', '#fffaf0'], blush: ['Blush pink', '#f6d3da'], marigold: ['Marigold', '#f4c162'], royal: ['Royal blue', '#36559c'], emerald: ['Emerald', '#2c7a58'], maroon: ['Maroon', '#7a1f2e'] },
  centre: { flowers: 'Flower ball', candles: 'Candles', tall: 'Tall arrangement', none: 'Nothing' },
  light: { day: 'Daylight', evening: 'Evening', fairy: 'Fairy lights' },
  floor: { carpet: 'Carpet', marble: 'Marble', wood: 'Wooden floor' }
};
export const defaultDecor = { cloth: 'ivory', centre: 'flowers', light: 'day', floor: 'carpet' };
export function decorOf(venue) {
  const d = venue?.decor || {}, out = { ...defaultDecor };
  for (const k of Object.keys(defaultDecor)) if (d[k] in decorOptions[k]) out[k] = d[k];
  return out;
}

// ---------- Comparing two seating versions ----------
const averageMood = p => { const h = happiness(p), n = h.reduce((s, x) => s + x.size, 0); return n ? Math.round(h.reduce((s, x) => s + x.score * x.size, 0) / n) : null; };
export function compareLayouts(now, other) {
  const A = now.assignments || {}, B = other.assignments || {}, la = seatIndex(now), lb = seatIndex(other);
  const names = new Map([...other.guests, ...now.guests].map(g => [g.id, g.name]));
  const moved = [...new Set([...Object.keys(A), ...Object.keys(B)])]
    .filter(id => names.has(id) && A[id] !== B[id])
    .map(id => ({ id, name: names.get(id), now: label(seatName(la, A[id])), then: label(seatName(lb, B[id])) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const shape = p => new Map(p.tables.map(t => [t.id, [t.xMetres, t.yMetres, t.rotation || 0, t.chairs.length].join()]));
  const sa = shape(now), sb = shape(other);
  const tablesChanged = [...new Set([...sa.keys(), ...sb.keys()])].filter(id => sa.get(id) !== sb.get(id)).length;
  return { moved, movedIds: moved.map(m => m.id), mood: [averageMood(now), averageMood(other)], issues: [validate(now).length, validate(other).length],
    seated: [Object.values(A).filter(Boolean).length, Object.values(B).filter(Boolean).length], tablesChanged };
}

// ---------- Print pack ----------
// Table cards for the staff and a sheet for the caterer, from the same seating as the room.
export function printPack(plan) {
  const model = venueModel(plan);
  const waves = plan.waves ? dinnerWaves(plan, plan.waves) : [];
  const waveOf = new Map();
  waves.forEach((w, i) => w.tables.forEach(t => waveOf.set(t.id, { number: i + 1, time: w.time })));
  const totals = {};
  const tables = model.tables.map(t => {
    const guests = t.chairs.filter(c => c.guest).map(c => ({ chair: c.label, name: c.guest.name, meal: mealKinds[mealKind(c.guest)],
      child: ['child', 'infant'].includes(c.guest.type), needs: needsOf(c.guest).map(k => needs[k]) }));
    const meals = {};
    for (const g of guests) { meals[g.meal] = (meals[g.meal] || 0) + 1; totals[g.meal] = (totals[g.meal] || 0) + 1; }
    return { id: t.id, name: t.name, seats: t.chairs.length, wave: waveOf.get(t.id) || null, guests,
      meals: Object.entries(meals).sort((a, b) => b[1] - a[1]), children: guests.filter(g => g.child).length, needs: guests.filter(g => g.needs.length).length };
  });
  return { tables, totals: Object.entries(totals).sort((a, b) => b[1] - a[1]), guests: tables.reduce((n, t) => n + t.guests.length, 0),
    waves: waves.map((w, i) => ({ number: i + 1, time: w.time, count: w.count, tables: w.tables.map(t => t.name) })) };
}
