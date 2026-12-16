// Data for the 3D hall: colours, guest cards, search, walking routes and camera paths.
// Pure functions so they can be tested without WebGL. Distances are metres; x runs across
// the room's width and y along its length, both measured from the top-left corner.
import { venueModel, isZone, attendance } from './venue-model.mjs';
import { mealKind, mealKinds, dinnerWaves, happiness, needs } from './extras.mjs';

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
  for (const ring of [.55, .3, .02]) {
    const path = routeWith(model, to, from, ring);
    if (path) return path;
  }
  return [from, to];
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
