// The 3D hall: the finished seating chart as a room you can walk around.
// One scene unit is one metre. The room is centred on the origin with y up, so a point
// [x, y] in room metres sits at (x - width/2, 0, y - height/2).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { isZone } from './venue-model.mjs';
import { cameraViews, tourPath, decorOptions, defaultDecor } from './hall-model.mjs';

const gold = '#c79a4e', wine = '#7a1f2e', cream = '#fbf4e6', silk = '#fffaf0', marigold = '#f2a531', rose = '#d9567a';
const skin = '#e3b892', muted = new THREE.Color('#ddd3c6');
const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

export function webglAvailable() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; }
}

export function createHall(host, { model, title = '', colours = new Map(), onPick, onHover, onTourEnd, onCamera, canDrop, onDrop, small = false, camera: startAt = null, quiet = false }) {
  const decor = { ...defaultDecor, ...(model.decor || {}) };
  const night = decor.light !== 'day', cloth = decorOptions.cloth[decor.cloth][1];
  const skirt = '#' + new THREE.Color(cloth).lerp(new THREE.Color('#5a3a2a'), .1).getHexString();
  const W = model.width, H = model.height, span = Math.max(W, H);
  const at = (x, y) => [x - W / 2, y - H / 2];
  const v3 = ([x, h, y]) => new THREE.Vector3(x - W / 2, h, y - H / 2);
  const coarse = small || matchMedia('(pointer: coarse)').matches || host.clientWidth < 740;

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, coarse ? 1.5 : 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = night ? 1.12 : 1.05;
  renderer.shadowMap.enabled = !coarse;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const canvas = renderer.domElement;
  canvas.className = 'hall-canvas';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', '3D hall. Drag to look around, pinch or scroll to zoom, tap a chair for details.');
  host.appendChild(canvas);
  const tags = document.createElement('div');
  tags.className = 'hall-tags';
  host.appendChild(tags);

  const scene = new THREE.Scene();
  const sky = night ? '#2a2026' : '#f3ebdf';
  scene.background = new THREE.Color(sky);
  scene.fog = new THREE.Fog(sky, span * 1.6, span * 4);
  const camera = new THREE.PerspectiveCamera(42, 1, .1, span * 8);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = .09;
  controls.maxPolarAngle = Math.PI * .495;
  controls.minDistance = 1.2;
  controls.maxDistance = span * 6;
  controls.screenSpacePanning = false;

  // ---------- Light ----------
  scene.add(new THREE.HemisphereLight(night ? '#ffd9b0' : '#fff6e8', night ? '#3a2a2a' : '#b99a7a', night ? .55 : 1.5));
  const sun = new THREE.DirectionalLight(night ? '#ffcf9a' : '#fff1dc', night ? .5 : 2.1);
  sun.position.set(-W * .35, span * .9, H * .55);
  sun.castShadow = renderer.shadowMap.enabled;
  if (sun.castShadow) {
    const s = sun.shadow, r = span * .62;
    s.mapSize.set(2048, 2048);
    Object.assign(s.camera, { left: -r, right: r, top: r, bottom: -r, near: 1, far: span * 3 });
    s.bias = -.0004; s.normalBias = .02; s.radius = 3;
  }
  scene.add(sun);
  const glow = new THREE.PointLight('#ffd9a0', night ? 70 : 18, span * 1.2, 1.6);
  glow.position.set(0, 4.5, 0);
  scene.add(glow);
  // Evenings are lit by warm lamps around the room.
  if (night) for (const [u, v] of [[.25, .25], [.75, .25], [.25, .75], [.75, .75]]) {
    const lamp = new THREE.PointLight('#ffc98a', decor.light === 'fairy' ? 42 : 30, span * .7, 1.5);
    lamp.position.set((u - .5) * W, 3.8, (v - .5) * H); scene.add(lamp);
  }

  let fly = null, tour = null, dirty = true, focus = { guest: null, table: null };
  const owned = [];
  const mat = (color, extra = {}) => { const m = new THREE.MeshStandardMaterial({ color, roughness: .72, metalness: 0, ...extra }); owned.push(m); return m; };
  const geo = g => { owned.push(g); return g; };
  const add = (mesh, { cast = true, receive = false } = {}) => { mesh.castShadow = cast && sun.castShadow; mesh.receiveShadow = receive && sun.castShadow; scene.add(mesh); return mesh; };
  const box = geo(new THREE.BoxGeometry(1, 1, 1));
  const cyl = geo(new THREE.CylinderGeometry(.5, .5, 1, coarse ? 28 : 48));
  const ball = geo(new THREE.SphereGeometry(.5, coarse ? 10 : 16, coarse ? 8 : 12));

  // Many small pieces of one look share one draw call.
  const batches = new Map();
  function piece(kind, color, x, h, y, w, ht, d, yaw = 0, opts = {}) {
    const id = kind + color + (opts.metal ? 'm' : '') + (opts.glow ? 'g' : '') + (opts.bulb ? 'b' : '');
    if (!batches.has(id)) batches.set(id, { kind, color, opts, list: [] });
    const m = new THREE.Matrix4().makeRotationY(yaw).scale(new THREE.Vector3(w, ht, d));
    const [px, pz] = at(x, y);
    m.setPosition(px, h, pz);
    batches.get(id).list.push(m);
  }

  // ---------- Floor, walls and drapes ----------
  const floorTex = decor.floor === 'marble' ? marble() : decor.floor === 'wood' ? wood() : carpet();
  owned.push(floorTex);
  const floor = add(new THREE.Mesh(geo(new THREE.PlaneGeometry(W, H)), mat('#ffffff', { map: floorTex, roughness: decor.floor === 'marble' ? .25 : decor.floor === 'wood' ? .6 : .95, metalness: decor.floor === 'marble' ? .05 : 0 })), { cast: false, receive: true });
  floor.rotation.x = -Math.PI / 2;
  if (model.backdrop?.src) {
    new THREE.TextureLoader().load(model.backdrop.src, tex => {
      tex.colorSpace = THREE.SRGBColorSpace;
      owned.push(tex);
      const plan = new THREE.Mesh(geo(new THREE.PlaneGeometry(W, H)), mat('#ffffff', { map: tex, transparent: true, opacity: model.backdrop.opacity ?? .5, roughness: 1, depthWrite: false }));
      plan.rotation.x = -Math.PI / 2; plan.position.y = .006; plan.receiveShadow = sun.castShadow;
      scene.add(plan); dirty = true;
    });
  }
  const outer = add(new THREE.Mesh(geo(new THREE.PlaneGeometry(W + 30, H + 30)), mat(night ? '#3b2f2c' : '#e8dccb', { roughness: 1 })), { cast: false, receive: true });
  outer.rotation.x = -Math.PI / 2; outer.position.y = -.02;
  // Low walls keep the room readable from any side; tall pillars with drapes give it height.
  const wall = .9, t = .18;
  piece('box', '#efe3cf', W / 2, wall / 2, -t / 2, W + t * 2, wall, t);
  piece('box', '#efe3cf', W / 2, wall / 2, H + t / 2, W + t * 2, wall, t);
  piece('box', '#efe3cf', -t / 2, wall / 2, H / 2, t, wall, H);
  piece('box', '#efe3cf', W + t / 2, wall / 2, H / 2, t, wall, H);
  for (const [x, y, ww, dd] of [[W / 2, -t / 2, W + t * 2, t], [W / 2, H + t / 2, W + t * 2, t], [-t / 2, H / 2, t, H], [W + t / 2, H / 2, t, H]])
    piece('box', gold, x, wall + .02, y, ww + .02, .04, dd + .04, 0, { metal: true });
  const posts = [];
  for (let x = 0; x <= W + .01; x += W / Math.max(1, Math.round(W / 6))) posts.push([x, 0], [x, H]);
  for (let y = H / Math.max(1, Math.round(H / 6)); y < H - .01; y += H / Math.max(1, Math.round(H / 6))) posts.push([0, y], [W, y]);
  for (const [x, y] of posts) {
    piece('cyl', cream, x, 1.75, y, .32, 3.5, .32);
    piece('cyl', gold, x, 3.55, y, .42, .12, .42, 0, { metal: true });
    piece('cyl', gold, x, .06, y, .44, .12, .44, 0, { metal: true });
  }
  // Fairy lights strung across the room.
  const dense = decor.light === 'fairy' ? 2 : 1, strands = (coarse ? 4 : 7) * dense, bulbs = (coarse ? 22 : 36) * dense;
  for (let s = 0; s < strands; s++) {
    const y = H * (s + .5) / strands;
    for (let b = 0; b <= bulbs; b++) {
      const u = b / bulbs, x = u * W, sag = 3.45 - Math.sin(u * Math.PI) * .7;
      piece('ball', '#ffe3a1', x, sag, y, .09, .09, .09, 0, { glow: true, bulb: true });
      if (decor.light === 'fairy' && b % 6 === 0) piece('ball', '#ffd98a', x, sag - .3 - (b % 4 ? 0 : .2), y, .045, .045, .045, 0, { glow: true, bulb: true });
    }
  }

  // ---------- Landmarks ----------
  const landmarks = [];
  for (const a of model.amenities || []) {
    if (a.hidden) continue;
    const yaw = -(a.rotation || 0) * Math.PI / 180;
    const local = (u, v) => [a.x + u * Math.cos(-yaw) - v * Math.sin(-yaw), a.y + u * Math.sin(-yaw) + v * Math.cos(-yaw)];
    let top = 1;
    if (isZone(a)) {
      piece('box', a.type === 'warm_zone' ? '#f7c27c' : '#a9d3e4', a.x, .012, a.y, a.w, .01, a.h, yaw);
      top = .2;
    } else if (a.type === 'stage') {
      piece('box', wine, a.x, .3, a.y, a.w, .6, a.h, yaw);
      piece('box', gold, a.x, .61, a.y, a.w + .06, .03, a.h + .06, yaw, { metal: true });
      piece('box', '#9b2a3c', a.x, .63, a.y, a.w * .7, .02, a.h * .6, yaw);
      const px = Math.min(a.w, 4) / 2 - .2, pz = Math.min(a.h, 3) / 2 - .2;
      for (const [u, v] of [[-px, -pz], [px, -pz], [-px, pz], [px, pz]]) {
        const [x, y] = local(u, v);
        piece('cyl', gold, x, 1.85, y, .16, 2.5, .16, 0, { metal: true });
        for (let k = 0; k < 7; k++) piece('ball', k % 2 ? marigold : rose, x, .9 + k * .3, y, .2, .2, .2);
      }
      piece('box', '#c4374f', a.x, 3.15, a.y, px * 2 + .5, .12, pz * 2 + .5, yaw);
      piece('box', marigold, a.x, 3.05, a.y, px * 2 + .6, .06, pz * 2 + .6, yaw);
      for (let k = 0; k < 14; k++) {
        const u = -px + 2 * px * k / 13, [x, y] = local(u, -pz - .25);
        piece('ball', k % 2 ? marigold : '#ffffff', x, 2.95 - Math.sin(k / 13 * Math.PI) * .35, y, .14, .14, .14);
      }
      const [sx, sy] = local(0, pz * .2);
      piece('box', '#f4d9a8', sx, .95, sy, 1.4, .65, .55, yaw);
      top = 3.4;
    } else if (a.type === 'entrance') {
      const half = Math.max(.9, a.w / 2);
      for (const s of [-1, 1]) {
        const [x, y] = local(s * half, 0);
        piece('cyl', gold, x, 1.4, y, .2, 2.8, .2, 0, { metal: true });
        for (let k = 0; k < 9; k++) piece('ball', k % 2 ? marigold : rose, x, .3 + k * .3, y, .22, .22, .22);
      }
      const arch = new THREE.Mesh(geo(new THREE.TorusGeometry(half, .09, 10, 40, Math.PI)), mat(marigold, { roughness: .5 }));
      const [ax, az] = at(a.x, a.y);
      arch.position.set(ax, 2.8, az); arch.rotation.y = yaw;
      add(arch);
      piece('box', '#b5364b', a.x, .006, a.y, half * 2, .01, Math.max(1.2, a.h + .8), yaw);
      top = 3.9;
    } else if (a.type === 'dance_floor') {
      const tex = checker(); owned.push(tex);
      const f = add(new THREE.Mesh(box, mat('#ffffff', { map: tex, roughness: .18, metalness: .25 })), { cast: false, receive: true });
      const [x, z] = at(a.x, a.y);
      f.position.set(x, .025, z); f.scale.set(a.w, .05, a.h); f.rotation.y = yaw;
      top = .3;
    } else if (a.type === 'buffet' || a.type === 'bar' || a.type === 'cake' || a.type === 'gifts') {
      const round = a.type === 'cake';
      piece(round ? 'cyl' : 'box', silk, a.x, .38, a.y, a.w, .76, round ? a.w : a.h, yaw);
      piece(round ? 'cyl' : 'box', a.type === 'bar' ? '#3c2a26' : '#c9a36b', a.x, .2, a.y, a.w + .04, .4, (round ? a.w : a.h) + .04, yaw);
      if (a.type === 'buffet') for (let k = 0; k < Math.max(2, Math.floor(a.w / .8)); k++) {
        const [x, y] = local(-a.w / 2 + .4 + k * .8, 0);
        piece('ball', '#d8d8d8', x, .82, y, .42, .22, .3, 0, { metal: true });
      }
      if (a.type === 'cake') for (let k = 0; k < 3; k++) piece('cyl', k % 2 ? '#fde9f0' : '#ffffff', a.x, .86 + k * .2, a.y, .6 - k * .15, .2, .6 - k * .15);
      if (a.type === 'gifts') for (let k = 0; k < 5; k++) {
        const [x, y] = local(-a.w / 2 + .3 + k * (a.w - .6) / 4, 0);
        piece('box', [rose, marigold, '#2f6db0', '#16867a', '#7a3fb0'][k], x, .92, y, .28, .3, .28, k);
      }
      if (a.type === 'bar') for (let k = 0; k < 6; k++) { const [x, y] = local(-a.w / 2 + .3 + k * (a.w - .6) / 5, -a.h / 2 + .15); piece('cyl', '#7fb7a8', x, .9, y, .07, .26, .07); }
      top = 1.4;
    } else if (a.type === 'band' || a.type === 'dj') {
      piece('box', '#3f2b2e', a.x, .2, a.y, a.w, .4, a.h, yaw);
      for (const s of [-1, 1]) { const [x, y] = local(s * (a.w / 2 - .3), 0); piece('box', '#1f1a1a', x, 1.05, y, .45, 1.3, .45, yaw); }
      const [x, y] = local(0, 0);
      piece('box', '#2b2424', x, .7, y, Math.min(1.4, a.w * .5), .25, .6, yaw);
      top = 2;
    } else if (a.type === 'restrooms') {
      piece('box', '#e4efee', a.x, 1.2, a.y, a.w, 2.4, a.h, yaw);
      piece('box', '#16867a', a.x, 2.1, a.y, Math.min(a.w, 1.2) * .8, .3, a.h + .02, yaw);
      top = 2.7;
    } else if (a.type === 'photo_booth') {
      for (const s of [-1, 1]) { const [x, y] = local(s * a.w / 2, 0); piece('box', gold, x, 1.2, y, .1, 2.4, .1, 0, { metal: true }); }
      piece('box', rose, a.x, 2.4, a.y, a.w, .1, .1, yaw);
      piece('box', '#f7d6de', a.x, 1.2, a.y, a.w - .1, 2.3, .03, yaw);
      top = 2.8;
    } else if (a.type === 'heater') {
      piece('cyl', wine, a.x, .65, a.y, .32, 1.3, .32);
      piece('cyl', '#ff7a1a', a.x, 1.5, a.y, .44, .5, .44, 0, { glow: true });
      top = 2;
    } else if (a.type === 'fan') {
      piece('cyl', '#146568', a.x, .8, a.y, .1, 1.6, .1);
      piece('cyl', '#146568', a.x, 1.65, a.y, .8, .08, .8);
      top = 2;
    } else {
      piece('box', '#a98774', a.x, .4, a.y, a.w, .8, a.h, yaw);
      top = 1.2;
    }
    landmarks.push({ id: a.id, name: a.name, point: v3([a.x, top + .25, a.y]) });
  }

  // ---------- Tables, chairs and guests ----------
  function centrepiece(tb, i) {
    const bloom = i % 3 ? marigold : rose;
    if (decor.centre === 'flowers') {
      piece('cyl', gold, tb.x, .98, tb.y, .06, .44, .06, 0, { metal: true });
      piece('ball', bloom, tb.x, 1.28, tb.y, .36, .3, .36);
      piece('cyl', gold, tb.x, .79, tb.y, .3, .04, .3, 0, { metal: true });
    } else if (decor.centre === 'candles') {
      piece('cyl', gold, tb.x, .79, tb.y, .42, .03, .42, 0, { metal: true });
      for (const [u, v, h] of [[0, 0, .3], [.11, .06, .2], [-.1, .07, .24], [.02, -.12, .16]]) {
        piece('cyl', '#fff6e0', tb.x + u, .8 + h / 2, tb.y + v, .06, h, .06);
        piece('ball', '#ffb347', tb.x + u, .83 + h, tb.y + v, .035, .06, .035, 0, { glow: true });
      }
      for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; piece('ball', bloom, tb.x + Math.cos(a) * .2, .82, tb.y + Math.sin(a) * .2, .08, .06, .08); }
    } else if (decor.centre === 'tall') {
      piece('cyl', gold, tb.x, .79, tb.y, .26, .04, .26, 0, { metal: true });
      piece('cyl', gold, tb.x, 1.35, tb.y, .05, 1.1, .05, 0, { metal: true });
      piece('ball', bloom, tb.x, 1.98, tb.y, .5, .38, .5);
      for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3; piece('ball', '#ffffff', tb.x + Math.cos(a) * .2, 1.86, tb.y + Math.sin(a) * .2, .14, .14, .14); }
    }
  }
  const chairList = [], tableList = [];
  let guestList = [], guestIndex = new Map(), hidden = null;
  const firsts = new Map();
  for (const tb of model.tables) {
    const yaw = -(tb.rotation || 0) * Math.PI / 180, row = tb.shape === 'row', round = tb.shape === 'round';
    if (!row) {
      const k = round ? 'cyl' : 'box';
      piece(k, '#f1e5d0', tb.x, .015, tb.y, tb.w + 1.25, .02, tb.h + 1.25, yaw);
      piece(k, cloth, tb.x, .74, tb.y, tb.w, .06, tb.h, yaw);
      piece(k, skirt, tb.x, .37, tb.y, tb.w - .02, .72, tb.h - .02, yaw);
      piece(k, gold, tb.x, .09, tb.y, tb.w + .02, .14, tb.h + .02, yaw, { metal: true });
      centrepiece(tb, tableList.length);
    }
    const [tx, tz] = at(tb.x, tb.y);
    tableList.push({ id: tb.id, name: tb.name, seats: tb.chairs.length, taken: tb.chairs.filter(c => c.guest).length,
      point: new THREE.Vector3(tx, row ? 1.4 : decor.centre === 'tall' ? 2.45 : 1.75, tz), centre: new THREE.Vector3(tx, 0, tz), radius: Math.max(tb.w, tb.h) / 2 + .8 });
    for (const c of tb.chairs) {
      // Chairs face the table centre; ceremony rows face the front.
      const face = row ? yaw + Math.PI : Math.atan2(tb.x - c.x, tb.y - c.y);
      chairList.push({ id: c.id, tableId: tb.id, x: c.x, y: c.y, face, guest: c.guest || null, wheelchair: c.wheelchair });
    }
  }
  // Chairs: one instanced mesh for seats and one for backs, so a tap can name the chair.
  const seatGeo = geo(new THREE.BoxGeometry(.44, .07, .42)), backGeo = geo(new THREE.BoxGeometry(.44, .5, .05));
  const seats = add(new THREE.InstancedMesh(seatGeo, mat('#ffffff', { roughness: .5 }), chairList.length), { receive: true });
  const backs = add(new THREE.InstancedMesh(backGeo, mat('#ffffff', { roughness: .45, metalness: .3 }), chairList.length));
  const legs = new THREE.InstancedMesh(geo(new THREE.CylinderGeometry(.018, .018, .45, 6)), mat(gold, { metalness: .6, roughness: .35 }), chairList.length * 4);
  add(legs);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s1 = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
  const chairPos = new Map();
  chairList.forEach((c, i) => {
    const [x, z] = at(c.x, c.y), dx = Math.sin(c.face), dz = Math.cos(c.face);
    q.setFromAxisAngle(up, c.face);
    m4.compose(new THREE.Vector3(x, .47, z), q, s1); seats.setMatrixAt(i, m4);
    m4.compose(new THREE.Vector3(x - dx * .2, .78, z - dz * .2), q, s1); backs.setMatrixAt(i, m4);
    let k = 0;
    for (const u of [-.18, .18]) for (const v of [-.17, .17]) {
      m4.compose(new THREE.Vector3(x + u * dz + v * dx, .225, z - u * dx + v * dz), q, s1); legs.setMatrixAt(i * 4 + k++, m4);
    }
    chairPos.set(c.id, { x, z, dx, dz, index: i });
  });

  // Guests: a body and a head per seated guest. Children are smaller. Room for every chair, so
  // moves and check-ins update in place instead of rebuilding the hall.
  const capacity = Math.max(1, chairList.length);
  const body = add(new THREE.InstancedMesh(geo(new THREE.CapsuleGeometry(.16, .3, 4, coarse ? 8 : 12)), mat('#ffffff', { roughness: .6 }), capacity));
  const head = add(new THREE.InstancedMesh(geo(new THREE.SphereGeometry(.115, coarse ? 10 : 16, coarse ? 8 : 12)), mat(skin, { roughness: .55 }), capacity));
  const shortName = n => { const f = n.split(' ')[0]; return firsts.get(f) > 1 ? n : f; };
  function poseGuest(i, x, h, z, face, k) {
    q.setFromAxisAngle(up, face);
    const dx = Math.sin(face), dz = Math.cos(face), sc = new THREE.Vector3(k, k, k);
    m4.compose(new THREE.Vector3(x - dx * .04, h + .33 * k, z - dz * .04), q, sc); body.setMatrixAt(i, m4);
    m4.compose(new THREE.Vector3(x + dx * .02, h + .78 * k, z + dz * .02), q, sc); head.setMatrixAt(i, m4);
    body.instanceMatrix.needsUpdate = head.instanceMatrix.needsUpdate = true;
  }
  function placeGuests() {
    guestList = []; guestIndex = new Map(); firsts.clear();
    for (const c of chairList) if (c.guest) guestList.push({ id: c.guest.id, name: c.guest.name || '', chairId: c.id, tableId: c.tableId, child: ['child', 'infant'].includes(c.guest.type) });
    for (const g of guestList) { const f = g.name.split(' ')[0]; firsts.set(f, (firsts.get(f) || 0) + 1); }
    guestList.forEach((g, i) => {
      const p = chairPos.get(g.chairId);
      poseGuest(i, p.x, .5, p.z, chairList[p.index].face, g.id === hidden ? 0 : g.child ? .75 : 1);
      guestIndex.set(g.id, i);
    });
    body.count = head.count = guestList.length;
    const colour = new THREE.Color();
    chairList.forEach((c, i) => {
      colour.set(c.wheelchair ? '#5b86c4' : c.guest ? '#d8b26a' : '#efe6d6');
      seats.setColorAt(i, colour); backs.setColorAt(i, colour);
    });
    seats.instanceColor.needsUpdate = backs.instanceColor.needsUpdate = true;
    for (const tb of tableList) tb.taken = chairList.filter(c => c.tableId === tb.id && c.guest).length;
    paint();
  }

  // The strings of bulbs overhead; print pictures look down through them, so they are hidden there.
  const overhead = [];
  for (const { kind, color, opts, list } of batches.values()) {
    const material = mat(color, opts.metal ? { metalness: .7, roughness: .32 } : opts.glow ? { emissive: color, emissiveIntensity: 1.6, roughness: .4 } : {});
    const mesh = new THREE.InstancedMesh({ box, cyl, ball }[kind], material, list.length);
    list.forEach((m, i) => mesh.setMatrixAt(i, m));
    add(mesh, { cast: !opts.glow, receive: kind === 'box' });
    if (opts.bulb) overhead.push(mesh);
  }

  // ---------- Colours and focus ----------
  let palette = colours, spot = null;
  const basic = color => { const m = new THREE.MeshBasicMaterial({ color, toneMapped: false }); owned.push(m); return m; };
  function paint() {
    const c = new THREE.Color();
    guestList.forEach((g, i) => {
      c.set(palette.get(g.id) || '#8a7062');
      if (spot && !spot.has(g.id)) c.lerp(muted, .78);
      body.setColorAt(i, c);
    });
    if (body.instanceColor) body.instanceColor.needsUpdate = true;
    dirty = true;
  }
  placeGuests();

  // Rings under tables (problems, empty tables, dinner waves) and small rings under chairs.
  const flat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
  const rings = add(new THREE.InstancedMesh(geo(new THREE.TorusGeometry(1, .055, 8, 64)), basic('#ffffff'), Math.max(1, tableList.length)), { cast: false });
  const marks = add(new THREE.InstancedMesh(geo(new THREE.TorusGeometry(.33, .045, 8, 32)), basic('#ffffff'), capacity), { cast: false });
  rings.count = marks.count = 0;
  let ringList = [], pulsing = false, badges = new Map();
  function setRings(list = []) {
    ringList = list.map(r => ({ ...r, tb: tableList.find(t => t.id === r.tableId) })).filter(r => r.tb);
    pulsing = ringList.some(r => r.pulse);
    drawRings(performance.now());
  }
  function drawRings(now) {
    const c = new THREE.Color();
    ringList.forEach((r, i) => {
      const s = (r.tb.radius + .12) * (r.pulse ? 1 + Math.sin(now / 320) * .05 : 1);
      m4.compose(new THREE.Vector3(r.tb.centre.x, .045, r.tb.centre.z), flat, new THREE.Vector3(s, s, s)); rings.setMatrixAt(i, m4);
      rings.setColorAt(i, c.set(r.colour));
    });
    rings.count = ringList.length;
    rings.instanceMatrix.needsUpdate = true;
    if (rings.instanceColor) rings.instanceColor.needsUpdate = true;
    dirty = true;
  }
  function setMarks(list = []) {
    const c = new THREE.Color();
    let n = 0;
    for (const m of list) {
      const chairId = m.chairId || guestList[guestIndex.get(m.guestId)]?.chairId, p = chairId && chairPos.get(chairId);
      if (!p) continue;
      m4.compose(new THREE.Vector3(p.x, .035, p.z), flat, s1); marks.setMatrixAt(n, m4);
      marks.setColorAt(n++, c.set(m.colour));
    }
    marks.count = n;
    marks.instanceMatrix.needsUpdate = true;
    if (marks.instanceColor) marks.instanceColor.needsUpdate = true;
    dirty = true;
  }
  // A ring that follows the pointer while a guest is dragged to a chair.
  const target = new THREE.Mesh(geo(new THREE.TorusGeometry(.38, .06, 10, 40)), basic('#16867a'));
  target.rotation.x = Math.PI / 2; target.visible = false; scene.add(target);
  // A halo over the chair, drawn on top so a seated guest never hides it.
  const haloMat = basic('#16867a'); haloMat.depthTest = false; haloMat.transparent = true; haloMat.opacity = .95;
  const halo = new THREE.Mesh(geo(new THREE.TorusGeometry(.3, .05, 10, 40)), haloMat);
  halo.rotation.x = Math.PI / 2; halo.visible = false; halo.renderOrder = 10; scene.add(halo);
  function markChair(chairId, colour) {
    const p = chairId && chairPos.get(chairId);
    target.visible = halo.visible = !!p;
    if (p) {
      target.position.set(p.x, .05, p.z); halo.position.set(p.x, 1.95, p.z);
      target.material.color.set(colour || '#16867a'); haloMat.color.set(colour || '#16867a');
    }
    dirty = true;
  }

  const ringMat = mat('#16867a', { emissive: '#16867a', emissiveIntensity: .9 });
  const marker = new THREE.Mesh(geo(new THREE.TorusGeometry(.42, .035, 10, 48)), ringMat);
  marker.rotation.x = Math.PI / 2; marker.visible = false; scene.add(marker);
  const tableRing = new THREE.Mesh(geo(new THREE.TorusGeometry(1, .04, 10, 64)), ringMat);
  tableRing.rotation.x = Math.PI / 2; tableRing.visible = false; scene.add(tableRing);
  const beacon = new THREE.Mesh(geo(new THREE.ConeGeometry(.16, .34, 16)), ringMat);
  beacon.rotation.x = Math.PI; beacon.visible = false; scene.add(beacon);

  let route = null;
  function clearRoute() {
    if (!route) return;
    scene.remove(route.tube, route.dots); route.tube.geometry.dispose(); route.dots.geometry.dispose();
    route = null; dirty = true;
  }
  function showRoute(path, { frame = false } = {}) {
    clearRoute();
    if (!path || path.length < 2) return;
    const pts = path.map(([x, y]) => v3([x, .06, y]));
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', .2);
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, Math.max(40, pts.length * 24), .11, 8, false), mat('#0f8a7c', { emissive: '#16867a', emissiveIntensity: .8, transparent: true, opacity: .9 }));
    const length = curve.getLength(), n = Math.max(4, Math.round(length / .9));
    const dots = new THREE.InstancedMesh(new THREE.SphereGeometry(.11, 12, 8), mat('#fff6d8', { emissive: '#ffd27a', emissiveIntensity: 1.4 }), n);
    scene.add(tube, dots);
    route = { tube, dots, curve, n, length };
    dirty = true;
    if (frame) {
      // Look down on the whole walk, from the entrance to the seat.
      const box = new THREE.Box3().setFromPoints(pts), c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
      const freeH = Math.min(1, Math.max(.2, (host.clientHeight - insets.top - insets.bottom) / Math.max(1, host.clientHeight)));
      const half = Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * freeH), across = Math.atan(Math.tan(half) * freeAspect());
      const d = Math.max((size.x / 2 + 2) / Math.tan(across), (size.z / 2 + 2) / Math.tan(half), 8);
      // A tilted view shows the near end lower on screen, so stand a little further back than a flat fit.
      flyTo(new THREE.Vector3(c.x, d * 1.05, c.z + d * .5), c.clone().setZ(c.z + size.z * .06));
    }
  }

  // ---------- Camera moves ----------
  function flyTo(position, target, ms = 1100) {
    tour = null;
    fly = { from: camera.position.clone(), to: position.clone(), fromT: controls.target.clone(), toT: target.clone(), start: performance.now(), ms };
    controls.enabled = false;
  }
  const views = cameraViews(model);
  // Narrow screens see less of the room's width, so wide views step back to fit it.
  const fit = (v, name) => {
    const target = v3(v.target), pos = v3(v.position);
    if (name !== 'overview' && name !== 'top') return [pos, target];
    // Distance at which the whole floor fits both across and along the screen.
    // The free part of the view, between any panels, sets how far back to stand.
    const aspect = freeAspect(), freeH = Math.min(1, Math.max(.2, (host.clientHeight - insets.top - insets.bottom) / Math.max(1, host.clientHeight)));
    const half = Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * freeH), across = Math.atan(Math.tan(half) * aspect);
    // A wide room on a tall phone screen is viewed from its side, so its length runs up the screen.
    const turn = aspect < 1 && W > H * 1.15;
    let offset = pos.sub(target);
    if (turn) offset = new THREE.Vector3(offset.z, offset.y, -offset.x);
    const [wide, deep] = turn ? [H, W] : [W, H];
    const need = Math.max((wide / 2 + 1) / Math.tan(across), (deep / 2 + 1) / Math.tan(half)) * (name === 'top' ? 1.04 : turn ? 1.18 : 1.2);
    const k = Math.max(turn ? 0 : 1, need / offset.length());
    return [target.clone().add(offset.multiplyScalar(k)), target];
  };
  function view(name, ms) { leaveSeatView(); const [p, t] = fit(views[name] || views.overview, name in views ? name : 'overview'); flyTo(p, t, ms); }
  function focusGuest(id, { route: path, move = true } = {}) {
    leaveSeatView();
    const g = guestList[guestIndex.get(id)];
    if (!g) return false;
    const p = chairPos.get(g.chairId), tb = tableList.find(x => x.id === g.tableId);
    marker.position.set(p.x, .03, p.z); marker.visible = true;
    beacon.position.set(p.x, 2.05, p.z); beacon.visible = true;
    tableRing.visible = false;
    // Look across the table so the guest faces the camera; tall phone screens step further back.
    if (move) { const [cam, at] = guestShot(p, tb); flyTo(cam, at); }
    // A quiet refocus (after a seat change elsewhere) leaves a route on screen alone.
    if (move || path !== undefined) showRoute(path);
    dirty = true;
    focus = { guest: id, table: g.tableId };
    return true;
  }
  function focusTable(id, { move = true } = {}) {
    leaveSeatView();
    const tb = tableList.find(x => x.id === id);
    if (!tb) return false;
    tableRing.position.set(tb.centre.x, .03, tb.centre.z); tableRing.scale.setScalar(tb.radius); tableRing.visible = true;
    marker.visible = beacon.visible = false;
    if (move) { const [p, t] = tableShot(tb, freeAspect()); flyTo(p, t); }
    dirty = true;
    focus = { guest: null, table: id };
    return true;
  }
  // Look at a table from whichever side has the clearest view: nothing tall or another table in the way, and inside the room.
  const blockers = [];
  for (const a of model.amenities || []) if (!a.hidden && !isZone(a)) { const [x, z] = at(a.x, a.y); blockers.push({ x, z, r: Math.max(a.w, a.h) / 2 + .3 }); }
  for (const [px, py] of posts) { const [x, z] = at(px, py); blockers.push({ x, z, r: .7 }); }
  const sightRay = new THREE.Raycaster();
  // How much stands between a camera spot and what it looks at; the table's own chairs and guests don't count.
  function blocked(cam, target, tb) {
    let score = (Math.max(0, Math.abs(cam.x) - W / 2 + .5) + Math.max(0, Math.abs(cam.z) - H / 2 + .5)) * 8;
    const to = target.clone().sub(cam), far = to.length();
    sightRay.set(cam, to.normalize()); sightRay.far = far;
    for (const hit of sightRay.intersectObjects(scene.children, true)) {
      // Floor marks and the strings of small bulbs overhead don't hide anything.
      if (!hit.object.visible || hit.point.y < .25 || hit.point.y > 3.2) continue;
      if (Math.hypot(hit.point.x - tb.centre.x, hit.point.z - tb.centre.z) < tb.radius + .1) continue;
      score += 3; break;
    }
    for (const o of blockers) {
      const t = Math.max(0, Math.min(1, ((o.x - cam.x) * (target.x - cam.x) + (o.z - cam.z) * (target.z - cam.z)) / ((target.x - cam.x) ** 2 + (target.z - cam.z) ** 2 || 1)));
      if (Math.hypot(cam.x + (target.x - cam.x) * t - o.x, cam.z + (target.z - cam.z) * t - o.z) < o.r * .6) score += 1;
    }
    return score;
  }
  // Look at a table from whichever side has the clearest view.
  function tableShot(tb, aspect) {
    const d = (tb.radius * 2.4 + 1.8) * (Math.min(aspect, camera.aspect) < 1 ? 1.5 : 1), target = tb.centre.clone().setY(.6);
    let best = null;
    for (const [reach, lift] of [[.62, .82], [.45, 1.05], [.3, 1.3]]) for (let k = 0; k < 16; k++) {
      const ang = k / 16 * Math.PI * 2, dx = Math.sin(ang), dz = Math.cos(ang);
      const cam = new THREE.Vector3(tb.centre.x + dx * d * reach, d * lift, tb.centre.z + dz * d * reach);
      // Prefer the natural, lower view from the front of the room when it is clear.
      const score = blocked(cam, target, tb) + (lift - .82) * .8 + (1 - dz) * .1;
      if (!best || score < best.score) best = { score, cam };
    }
    return [best.cam, target];
  }
  // Look at a guest across their table, turning around the table if a wall or a pillar is in the way.
  function guestShot(p, tb) {
    const away = new THREE.Vector3(p.x - tb.centre.x, 0, p.z - tb.centre.z).normalize();
    const tall = camera.aspect < 1 ? 1.7 : 1, reach = (tb.radius + 2.2) * tall, target = new THREE.Vector3(p.x, .9, p.z);
    let best = null;
    for (const lift of [1, 1.35]) for (const turn of [0, .35, -.35, .7, -.7, 1.05, -1.05]) {
      const c = Math.cos(turn), sn = Math.sin(turn), ax = -away.x * c + away.z * sn, az = -away.z * c - away.x * sn;
      const cam = new THREE.Vector3(tb.centre.x + ax * reach + az * .9, 3.4 * tall * lift, tb.centre.z + az * reach - ax * .9);
      const score = blocked(cam, target, tb) + Math.abs(turn) * .4 + (lift - 1) * 1.5;
      if (!best || score < best.score) best = { score, cam };
    }
    return [best.cam, target];
  }
  function clearFocus() { marker.visible = beacon.visible = tableRing.visible = false; clearRoute(); focus = { guest: null, table: null }; dirty = true; }

  function startTour() {
    const keys = tourPath(model);
    const pos = new THREE.CatmullRomCurve3(keys.map(k => v3(k.position)), false, 'centripetal');
    const tgt = new THREE.CatmullRomCurve3(keys.map(k => v3(k.target)), false, 'centripetal');
    fly = null; controls.enabled = false;
    tour = { pos, tgt, start: performance.now(), ms: 38000 };
  }
  function stopTour() { if (!tour) return; tour = null; controls.enabled = true; onTourEnd?.(); }

  // ---------- Labels ----------
  // DOM tags stay sharp and translate cheaply. Overlapping ones are dropped by priority.
  const tagEls = new Map();
  function tag(key, html, cls) {
    let el = tagEls.get(key);
    if (!el) { el = document.createElement('span'); el.className = 'hall-tag ' + cls; el.innerHTML = html; tags.appendChild(el); tagEls.set(key, el); el._html = html; }
    else if (el._html !== html) { el.innerHTML = html; el._html = html; }
    return el;
  }
  const esc = s => String(s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
  let showNames = true, seeing = false;
  function layoutTags() {
    const Wd = host.clientWidth, Ht = host.clientHeight, placed = [], seen = new Set(), v = new THREE.Vector3();
    const camPos = camera.position;
    const items = [];
    for (const l of landmarks) items.push({ key: 'l' + l.id, p: l.point, html: esc(l.name), cls: 'land', rank: 2, w: 8 * Math.min(22, l.name.length) + 18 });
    for (const tb of tableList) {
      const sel = focus.table === tb.id;
      if (quiet && !sel) continue;
      const badge = badges.get(tb.id);
      items.push({ key: 't' + tb.id, p: tb.point, html: esc(tb.name) + '<small>' + tb.taken + '/' + tb.seats + '</small>' + (badge ? '<b class="hall-badge ' + badge.cls + '">' + esc(badge.text) + '</b>' : ''),
        cls: 'table' + (sel ? ' on' : '') + (badge ? ' flag-' + badge.cls : ''), rank: sel ? 0 : badge ? 2 : 3, w: 7 * tb.name.length + 46 + (badge ? 26 : 0) });
    }
    // From a chair, every nearby head would carry a label; only the tables keep theirs.
    if (showNames && !seeing) for (const g of guestList) {
      if (!g.name) continue;
      const p = chairPos.get(g.chairId);
      const near = Math.hypot(camPos.x - p.x, camPos.y - 1, camPos.z - p.z);
      const sel = focus.guest === g.id, mates = focus.table === g.tableId;
      if (!sel && !mates && near > 5.5) continue;
      const first = shortName(g.name);
      items.push({ key: 'g' + g.id, p: new THREE.Vector3(p.x, 1.62, p.z), html: esc(sel ? g.name : first), cls: 'name' + (sel ? ' on' : ''), rank: sel ? 0 : mates ? 1 : 4, w: 7 * (sel ? g.name : first).length + 14, d: near });
    }
    items.sort((a, b) => a.rank - b.rank || (a.d || 0) - (b.d || 0));
    let nearby = 0;
    for (const it of items) {
      v.copy(it.p).project(camera);
      if (v.z > 1 || v.x < -1.1 || v.x > 1.1 || v.y < -1.1 || v.y > 1.1) continue;
      const x = (v.x + 1) * Wd / 2, y = (1 - v.y) * Ht / 2, w = it.w, h = 22;
      const box = [x - w / 2, y - h / 2, x + w / 2, y + h / 2];
      if (it.rank > 0 && placed.some(b => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
      if (placed.length > (coarse ? 45 : 110) && it.rank > 1) continue;
      if (it.rank === 4 && ++nearby > (coarse ? 12 : 24)) continue;
      placed.push(box); seen.add(it.key);
      const el = tag(it.key, it.html, it.cls);
      el.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px) translate(-50%,-50%)`;
      el.hidden = false;
    }
    for (const [key, el] of tagEls) if (!seen.has(key)) el.hidden = true;
  }

  // ---------- Loop ----------
  let frame = 0, visible = true, last = 0;
  function tick(now) {
    frame = requestAnimationFrame(tick);
    if (!visible || document.hidden) return;
    let moving = controls.update();
    if (fly) {
      const k = Math.min(1, (now - fly.start) / fly.ms), e = ease(k);
      camera.position.lerpVectors(fly.from, fly.to, e);
      controls.target.lerpVectors(fly.fromT, fly.toT, e);
      camera.lookAt(controls.target);
      if (k >= 1) { fly = null; controls.enabled = true; controls.update(); }
      moving = true;
    }
    if (tour) {
      const k = Math.min(1, (now - tour.start) / tour.ms), e = ease(k) * .15 + k * .85;
      camera.position.copy(tour.pos.getPoint(e));
      controls.target.copy(tour.tgt.getPoint(e));
      camera.lookAt(controls.target);
      if (k >= 1) stopTour();
      moving = true;
    }
    if (marker.visible) {
      const s = 1 + Math.sin(now / 260) * .08;
      marker.scale.set(s, s, s); beacon.position.y = 2.05 + Math.sin(now / 300) * .08; beacon.rotation.y = now / 700;
      moving = true;
    }
    if (pulsing) { drawRings(now); moving = true; }
    if (route) {
      const o = new THREE.Object3D();
      for (let i = 0; i < route.n; i++) {
        const u = ((i / route.n) + now / (route.length * 900)) % 1;
        o.position.copy(route.curve.getPointAt(u)); o.position.y = .12; o.updateMatrix();
        route.dots.setMatrixAt(i, o.matrix);
      }
      route.dots.instanceMatrix.needsUpdate = true;
      moving = true;
    }
    // Animated states redraw at 30 fps on phones to save battery.
    if (!moving && !dirty) return;
    if (coarse && !dirty && now - last < 32) return;
    last = now; dirty = false;
    renderer.render(scene, camera);
    layoutTags();
  }

  // ---------- Picking ----------
  const ray = new THREE.Raycaster(), pointer = new THREE.Vector2();
  function pick(e) {
    const r = canvas.getBoundingClientRect();
    pointer.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1);
    ray.setFromCamera(pointer, camera);
    const hit = ray.intersectObjects([body, head, seats, backs], false)[0];
    if (hit) {
      const chair = hit.object === body || hit.object === head ? chairList[chairPos.get(guestList[hit.instanceId].chairId).index] : chairList[hit.instanceId];
      if (chair) return chair.guest ? { type: 'guest', id: chair.guest.id, tableId: chair.tableId, chairId: chair.id } : { type: 'table', id: chair.tableId, chairId: chair.id };
    }
    const floorHit = ray.ray.intersectPlane(new THREE.Plane(up, -.75), new THREE.Vector3());
    if (floorHit) {
      const tb = tableList.find(t => Math.hypot(floorHit.x - t.centre.x, floorHit.z - t.centre.z) < t.radius - .3);
      if (tb) return { type: 'table', id: tb.id };
    }
    return null;
  }
  // In edit mode a guest can be dragged onto another chair. The drop is checked by the page.
  let editing = false, drag = null;
  const seatPlane = new THREE.Plane(up, -.47);
  function floorPoint(e) {
    const r = canvas.getBoundingClientRect();
    pointer.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1);
    ray.setFromCamera(pointer, camera);
    return ray.ray.intersectPlane(seatPlane, new THREE.Vector3());
  }
  function chairNear(point) {
    let best = null, bestD = .55;
    for (const c of chairList) { const p = chairPos.get(c.id), d = Math.hypot(p.x - point.x, p.z - point.z); if (d < bestD) { bestD = d; best = c; } }
    return best;
  }
  let down = null, hoverFrame = 0;
  canvas.addEventListener('pointerdown', e => {
    if (editing && e.button === 0 && !drag) {
      const hit = pick(e);
      if (hit?.type === 'guest') {
        drag = { guestId: hit.id, from: hit.chairId, start: [e.clientX, e.clientY], active: false, over: null, verdicts: new Map() };
        controls.enabled = false;
        canvas.setPointerCapture?.(e.pointerId);
      }
    }
  }, { capture: true });
  canvas.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; if (tour) stopTour(); if (fly) { fly = null; controls.enabled = !drag; } });
  canvas.addEventListener('pointerup', e => {
    if (drag) {
      const d = drag; drag = null; controls.enabled = true; target.visible = false;
      canvas.style.cursor = '';
      placeGuests();
      if (d.active) { if (d.over && d.over !== d.from) onDrop?.(d.guestId, d.over); return; }
    }
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
    onPick?.(pick(e));
  });
  canvas.addEventListener('pointercancel', () => { if (drag) { drag = null; controls.enabled = true; target.visible = false; placeGuests(); } });
  canvas.addEventListener('pointermove', e => {
    if (drag) {
      if (!drag.active && Math.hypot(e.clientX - drag.start[0], e.clientY - drag.start[1]) < 6) return;
      drag.active = true;
      canvas.style.cursor = 'grabbing';
      const point = floorPoint(e);
      if (!point) return;
      // The guest floats under the pointer; the chair below lights green or red.
      const i = guestIndex.get(drag.guestId), g = guestList[i];
      poseGuest(i, point.x, .75, point.z, chairList[chairPos.get(g.chairId).index].face, g.child ? .75 : 1);
      const c = chairNear(point);
      drag.over = c && c.id !== drag.from ? c.id : null;
      if (drag.over) {
        if (!drag.verdicts.has(drag.over)) drag.verdicts.set(drag.over, canDrop ? canDrop(drag.guestId, drag.over) : 'ok');
        markChair(drag.over, drag.verdicts.get(drag.over) === 'ok' ? '#1f9d6b' : '#d0453a');
      } else markChair(null);
      dirty = true;
      return;
    }
    if (e.pointerType !== 'mouse' || e.buttons) return;
    cancelAnimationFrame(hoverFrame);
    hoverFrame = requestAnimationFrame(() => {
      const hit = pick(e);
      canvas.style.cursor = hit ? 'pointer' : '';
      const r = host.getBoundingClientRect();
      onHover?.(hit && { ...hit, x: e.clientX - r.left, y: e.clientY - r.top });
    });
  });
  canvas.addEventListener('pointerleave', () => onHover?.(null));

  // ---------- Seeing the room from a chair ----------
  function seatView(sight, guestId) {
    hidden = guestId || null; placeGuests();
    marker.visible = beacon.visible = tableRing.visible = false; clearRoute();
    const eye = v3(sight.position), look = v3(sight.target);
    controls.minDistance = .2;
    seeing = true;
    flyTo(eye, eye.clone().add(look.sub(eye).normalize().multiplyScalar(.6)), 1400);
  }
  function leaveSeatView() {
    if (!seeing) return;
    seeing = false; hidden = null; placeGuests();
    controls.minDistance = 1.2;
  }

  // ---------- Pictures for print ----------
  // Render at a fixed size, draw labels on top, then put the live view back as it was.
  function shoot(w, h, place, labels) {
    const pos = camera.position.clone(), aim = controls.target.clone(), aspect = camera.aspect, ratio = renderer.getPixelRatio();
    const size = renderer.getSize(new THREE.Vector2());
    const wasMarker = marker.visible, wasBeacon = beacon.visible;
    marker.visible = beacon.visible = false;
    for (const m of overhead) m.visible = false;
    renderer.setPixelRatio(1); renderer.setSize(w, h, false);
    camera.clearViewOffset(); camera.aspect = w / h; camera.updateProjectionMatrix();
    const [p, t] = place();
    camera.position.copy(p); camera.lookAt(t); camera.updateMatrixWorld();
    renderer.render(scene, camera);
    const out = document.createElement('canvas'); out.width = w; out.height = h;
    const ctx = out.getContext('2d');
    ctx.drawImage(canvas, 0, 0, w, h);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const v = new THREE.Vector3(), boxes = [];
    for (const l of labels) {
      v.copy(l.point).project(camera);
      if (v.z > 1 || Math.abs(v.x) > 1 || Math.abs(v.y) > 1) continue;
      const x = (v.x + 1) * w / 2, y = (1 - v.y) * h / 2;
      ctx.font = `${l.strong ? 700 : 600} ${l.size || 13}px system-ui, sans-serif`;
      const tw = ctx.measureText(l.text).width + 14, th = (l.size || 13) + 9;
      const b = [x - tw / 2, y - th / 2, x + tw / 2, y + th / 2];
      if (!l.strong && boxes.some(o => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1])) continue;
      boxes.push(b);
      ctx.fillStyle = l.dark ? 'rgba(84,20,32,.9)' : 'rgba(255,250,240,.94)';
      ctx.beginPath(); ctx.roundRect(b[0], b[1], tw, th, th / 2); ctx.fill();
      ctx.fillStyle = l.dark ? '#fff4dc' : '#4a2b22'; ctx.fillText(l.text, x, y + .5);
    }
    renderer.setPixelRatio(ratio); renderer.setSize(size.x, size.y, false);
    camera.aspect = aspect; resize();
    camera.position.copy(pos); controls.target.copy(aim); camera.lookAt(aim);
    marker.visible = wasMarker; beacon.visible = wasBeacon;
    for (const m of overhead) m.visible = true;
    dirty = true;
    return out.toDataURL('image/jpeg', .86);
  }
  function tablePicture(id, w = 900, h = 600) {
    const tb = tableList.find(x => x.id === id);
    if (!tb) return '';
    const labels = [{ point: tb.point, text: tb.name, dark: true, strong: true, size: 16 }];
    for (const g of guestList) if (g.tableId === id && g.name) { const p = chairPos.get(g.chairId); labels.push({ point: new THREE.Vector3(p.x, 1.55, p.z), text: shortName(g.name) }); }
    return shoot(w, h, () => {
      return tableShot(tb, w / h);
    }, labels);
  }
  function topPicture(w = 1400) {
    const h = Math.round(w * Math.min(1.3, Math.max(.5, (H + 2) / (W + 2))));
    const labels = [...tableList.map(tb => ({ point: tb.centre.clone().setY(1), text: tb.name.replace(/^Table\s*/i, ''), dark: true, strong: true, size: 15 })),
      ...landmarks.map(l => ({ point: l.point, text: l.name }))];
    return shoot(w, h, () => {
      const half = THREE.MathUtils.degToRad(camera.fov / 2), across = Math.atan(Math.tan(half) * camera.aspect);
      const d = Math.max((W / 2 + 1) / Math.tan(across), (H / 2 + 1) / Math.tan(half)) * 1.03;
      return [new THREE.Vector3(0, d, .01), new THREE.Vector3(0, 0, 0)];
    }, labels);
  }

  // ---------- Size, visibility and output ----------
  let insets = { left: 0, right: 0, top: 0, bottom: 0 };
  function resize() {
    const w = Math.max(1, host.clientWidth), h = Math.max(1, host.clientHeight);
    renderer.setSize(w, h, false);
    canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
    camera.aspect = w / h;
    // Shift the picture so its centre sits in the middle of the free space between panels.
    const sx = (insets.left - insets.right) / 2, sy = (insets.top - insets.bottom) / 2;
    if (sx || sy) camera.setViewOffset(w + 2 * Math.abs(sx), h + 2 * Math.abs(sy), Math.abs(sx) - sx, Math.abs(sy) - sy, w, h);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
    dirty = true;
  }
  function freeAspect() {
    const w = host.clientWidth - insets.left - insets.right, h = host.clientHeight - insets.top - insets.bottom;
    return w > 80 && h > 80 ? w / h : camera.aspect;
  }
  const sizer = new ResizeObserver(resize); sizer.observe(host);
  const watcher = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; dirty = true; }); watcher.observe(host);
  let applying = false;
  controls.addEventListener('change', () => { dirty = true; if (!applying && !seeing) onCamera?.({ position: camera.position.toArray(), target: controls.target.toArray() }); });
  resize();
  if (startAt) { camera.position.fromArray(startAt.position); controls.target.fromArray(startAt.target); }
  else { camera.aspect = host.clientWidth / Math.max(1, host.clientHeight); const [p, t] = fit(views.overview, 'overview'); camera.position.copy(p); controls.target.copy(t); }
  controls.update();
  frame = requestAnimationFrame(tick);

  function photo() {
    renderer.render(scene, camera);
    const out = document.createElement('canvas');
    out.width = canvas.width; out.height = canvas.height;
    const ctx = out.getContext('2d'), k = canvas.width / host.clientWidth;
    ctx.drawImage(canvas, 0, 0);
    // Repaint the visible tags so the picture carries names.
    ctx.font = `600 ${12 * k}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const el of tagEls.values()) {
      if (el.hidden) continue;
      const m = /translate\((-?\d+)px,(-?\d+)px\)/.exec(el.style.transform);
      if (!m) continue;
      const text = el.textContent, x = +m[1] * k, y = +m[2] * k, w = ctx.measureText(text).width + 14 * k;
      ctx.fillStyle = el.classList.contains('name') ? 'rgba(255,250,240,.92)' : 'rgba(84,20,32,.88)';
      ctx.beginPath(); ctx.roundRect(x - w / 2, y - 10 * k, w, 20 * k, 10 * k); ctx.fill();
      ctx.fillStyle = el.classList.contains('name') ? '#4a2b22' : '#fff4dc'; ctx.fillText(text, x, y);
    }
    if (title) {
      ctx.font = `600 ${18 * k}px Georgia, serif`; ctx.textAlign = 'left';
      const w = ctx.measureText(title).width + 28 * k;
      ctx.fillStyle = 'rgba(84,20,32,.9)'; ctx.beginPath(); ctx.roundRect(14 * k, out.height - 50 * k, w, 36 * k, 18 * k); ctx.fill();
      ctx.fillStyle = '#ffe6ad'; ctx.fillText(title, 28 * k, out.height - 32 * k);
    }
    return out.toDataURL('image/png');
  }

  function record(onDone) {
    const types = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    const type = typeof MediaRecorder !== 'undefined' && types.find(t => MediaRecorder.isTypeSupported(t));
    if (!type || !canvas.captureStream) return false;
    const stream = canvas.captureStream(30), chunks = [];
    const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 6e6 });
    rec.ondataavailable = e => e.data.size && chunks.push(e.data);
    rec.onstop = () => onDone(new Blob(chunks, { type: type.split(';')[0] }), type.includes('mp4') ? 'mp4' : 'webm');
    const prev = onTourEnd;
    onTourEnd = () => { prev?.(); if (rec.state !== 'inactive') rec.stop(); onTourEnd = prev; };
    rec.start(500);
    startTour();
    return true;
  }

  return {
    view, focusGuest, focusTable, clearFocus, showRoute, startTour, stopTour, photo, record,
    seatView, leaveSeatView, setRings, setMarks, markChair, tablePicture, topPicture,
    setBadges(map) { badges = map || new Map(); dirty = true; },
    setInsets(next) {
      const n = { left: 0, right: 0, top: 0, bottom: 0, ...next };
      if (['left', 'right', 'top', 'bottom'].every(k => Math.abs(n[k] - insets[k]) < 2)) return;
      insets = n; resize();
    },
    setEditing(on) { editing = on; if (!on && drag) { drag = null; controls.enabled = true; target.visible = false; placeGuests(); } },
    // New seats from a changed plan, without rebuilding the room.
    setSeating(next) {
      const byChair = new Map([...next.seats.values()].map(c => [c.id, c.guest || null]));
      for (const c of chairList) if (byChair.has(c.id)) c.guest = byChair.get(c.id);
      placeGuests();
      if (focus.guest && !guestIndex.has(focus.guest)) clearFocus();
      dirty = true;
    },
    setCamera(state) {
      if (!state || fly || tour || seeing) return;
      applying = true;
      camera.position.fromArray(state.position); controls.target.fromArray(state.target); controls.update();
      applying = false; dirty = true;
    },
    get touring() { return !!tour; },
    cameraState: () => ({ position: camera.position.toArray(), target: controls.target.toArray() }),
    setColours(map) { palette = map; paint(); },
    spotlight(ids) { spot = ids ? new Set(ids) : null; paint(); },
    setNames(on) { showNames = on; dirty = true; },
    dispose() {
      cancelAnimationFrame(frame); cancelAnimationFrame(hoverFrame);
      sizer.disconnect(); watcher.disconnect(); controls.dispose(); clearRoute();
      scene.traverse(o => { if (o.isInstancedMesh) o.dispose(); });
      for (const x of owned) x.dispose?.();
      renderer.dispose(); renderer.forceContextLoss?.();
      canvas.remove(); tags.remove();
    }
  };
}

// A woven carpet: warm field, fine diamond lattice and a border.
function carpet() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const x = c.getContext('2d');
  x.fillStyle = '#ead9bd'; x.fillRect(0, 0, 256, 256);
  x.strokeStyle = 'rgba(150,90,60,.16)'; x.lineWidth = 2;
  for (let i = -256; i < 512; i += 32) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i + 256, 256); x.stroke(); x.beginPath(); x.moveTo(i, 256); x.lineTo(i + 256, 0); x.stroke(); }
  x.fillStyle = 'rgba(194,120,60,.22)';
  for (let i = 0; i < 256; i += 32) for (let j = 0; j < 256; j += 32) { x.beginPath(); x.arc(i + 16, j + 16, 2.5, 0, 7); x.fill(); }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(6, 6); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function marble() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const x = c.getContext('2d');
  x.fillStyle = '#f4efe8'; x.fillRect(0, 0, 256, 256);
  let seed = 7; const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let v = 0; v < 9; v++) {
    x.strokeStyle = `rgba(150,130,120,${.08 + rand() * .14})`; x.lineWidth = .6 + rand() * 1.4;
    x.beginPath(); let px = rand() * 256, py = 0; x.moveTo(px, py);
    while (py < 256) { px += (rand() - .5) * 26; py += 8 + rand() * 14; x.lineTo(px, py); }
    x.stroke();
  }
  x.strokeStyle = 'rgba(120,100,90,.25)'; x.lineWidth = 1.5; x.strokeRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(8, 8); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function wood() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const x = c.getContext('2d');
  const tones = ['#b07a4a', '#a56f40', '#bb8556', '#9c6a3c'];
  for (let r = 0; r < 8; r++) {
    const off = (r % 2) * 128;
    for (let k = -1; k < 2; k++) {
      x.fillStyle = tones[(r + k + 4) % 4]; x.fillRect(off + k * 128, r * 32, 128, 32);
      x.strokeStyle = 'rgba(60,35,20,.35)'; x.lineWidth = 1.2; x.strokeRect(off + k * 128, r * 32, 128, 32);
    }
    x.strokeStyle = 'rgba(70,40,20,.12)'; x.lineWidth = 1;
    for (let g = 0; g < 5; g++) { x.beginPath(); x.moveTo(0, r * 32 + 4 + g * 6); x.bezierCurveTo(80, r * 32 + 2 + g * 6, 170, r * 32 + 8 + g * 6, 256, r * 32 + 4 + g * 6); x.stroke(); }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(7, 7); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function checker() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d');
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { x.fillStyle = (i + j) % 2 ? '#2a1f22' : '#d9b56a'; x.fillRect(i * 32, j * 32, 32, 32); }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(2, 2); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
