// Shared world definition: map layout, constants, collision and pathfinding.
// Used by the host simulation AND by every client (movement + hints).

export const ITEMS = [
  { key: 'drinks', name: 'Drinks', emoji: '🥤', color: 0x37a7f0, price: 4 },
  { key: 'snacks', name: 'Snacks', emoji: '🍿', color: 0xf6b12b, price: 3 },
  { key: 'fruit',  name: 'Fruit',  emoji: '🍎', color: 0xe8483b, price: 5 },
  { key: 'bread',  name: 'Bread',  emoji: '🍞', color: 0xc98a4b, price: 4 },
];

export const ROLES = {
  manager: {
    name: 'Manager', emoji: '👔', color: '#3b5bdb',
    short: 'Order stock • Bank cash in the safe • Calm angry customers',
    tips: [
      'Stand at the 💻 computer in the office to order crates.',
      'Only YOU can put cash in the 🔒 safe – teammates can bring it to you!',
      'Hold USE next to an angry 💢 customer to calm them down.',
    ],
    spawn: { x: -7.4, z: 3.4 },
  },
  cashier: {
    name: 'Cashier', emoji: '🧾', color: '#e8483b',
    short: 'Scan customers at Till 1 • Help at the Express till',
    tips: [
      'Stand behind the counter. Till 1 is yours, and the Express till needs you too when it gets busy.',
      'Hold USE to scan the customer at the front of each line.',
      'Till full? Grab the cash and pass it to the Manager!',
    ],
    spawn: { x: 8.5, z: -1.0 },
  },
  cleaner: {
    name: 'Cleaner', emoji: '🧹', color: '#2fb36b',
    short: 'Mop spills • Wipe dusty shelves • Take out the trash',
    tips: [
      'Grab the 🧹 mop (top right), then hold USE on 💦 spills. Only you can mop, and you never slip!',
      'Hold USE at a 🕸️ dusty shelf to wipe it. Dust scares customers and shrinks tips.',
      '🗑️ Bin full? Hold USE at the bin to bag it, then carry the bag to the 🚮 dumpster.',
    ],
    spawn: { x: 8.2, z: -5.4 },
  },
  worker: {
    name: 'Mart Worker', emoji: '📦', color: '#f08c00',
    short: 'Restock shelves • Unpack deliveries • Clear expired food',
    tips: [
      'Grab a crate in the 📦 storage room and hold USE at the matching shelf. Teammates can carry crates to you!',
      'New stock arrives at the 🚚 dock (storage room). Hold USE there to unpack it.',
      '⚠️ Expired 🍎/🍞? Hold USE at the shelf to clear it, then bin the trash.',
    ],
    spawn: { x: -7.2, z: -2.6 },
  },
};
export const ROLE_ORDER = ['manager', 'cashier', 'cleaner', 'worker'];
export const SLOT_COLORS = ['#ff5d5d', '#38c6f4', '#ffd23f', '#a37bff'];

export const CFG = {
  duration: 240,       // seconds per shift
  regCap: 50,          // register holds this much cash before it is "full"
  shelfMax: 8,
  crateFill: 4,        // items added per crate
  storageMax: 9,
  orderCost: 6,
  orderCrates: 3,
  deliveryTime: 6,
  startBank: 20,
  startShelf: 5,
  startStorage: 3,
  lostPenalty: 5,
  speed: 4.4,
  carrySpeed: 3.8,
  radius: 0.35,
  maxCustomers: 8,
  stars: [110, 210, 310],
  binMax: 4,           // trash pieces the bin holds before the cleaner must take the bag out
  expressSlow: 1.4,    // non-cashiers scan slower at the express till
};

export const BOUNDS = { minX: -10, maxX: 10, minZ: -7, maxZ: 7 };

function R(cx, cz, w, d, extra = {}) {
  return { x1: cx - w / 2, x2: cx + w / 2, z1: cz - d / 2, z2: cz + d / 2, cx, cz, w, d, ...extra };
}

// Interior partition walls (outer walls are handled by BOUNDS)
export const WALLS = [
  R(-5, -5.6, 0.3, 2.8),   // storage room right wall (top part)
  R(-5, 0.1, 0.3, 3.8),    // between storage & office doorways
  R(-5, 5.7, 0.3, 2.6),    // office right wall (bottom part)
  R(-7.5, 0.3, 5, 0.3),    // storage / office divider
];

// Fixed stations (same in every level)
const BASE_STATIONS = [
  R(-8.3, -6.45, 1.1, 0.9, { id: 'pile0', type: 'pile', item: 0 }),
  R(-6.6, -6.45, 1.1, 0.9, { id: 'pile1', type: 'pile', item: 1 }),
  R(-9.45, -4.5, 0.9, 1.1, { id: 'pile2', type: 'pile', item: 2 }),
  R(-9.45, -2.6, 0.9, 1.1, { id: 'pile3', type: 'pile', item: 3 }),
  R(-2.2, -6.5, 3.2, 0.9, { id: 'shelf0', type: 'shelf', item: 0, ax: -2.2, az: -5.45 }),
  R(2.6, -6.5, 3.0, 0.9, { id: 'shelf3', type: 'shelf', item: 3, ax: 2.6, az: -5.45 }),
  R(7.2, 0.3, 1.0, 4.0, { id: 'counter', type: 'counter' }),
  R(7.2, -0.7, 1.0, 0.9, { id: 'register', type: 'register', ri: 0, noCollide: true }),
  R(7.2, 1.3, 1.0, 0.9, { id: 'register2', type: 'register', ri: 1, noCollide: true }),
  R(-9.45, -0.8, 0.9, 1.0, { id: 'dock', type: 'dock' }),
  R(7.6, -6.55, 1.2, 0.8, { id: 'dumpster', type: 'dumpster' }),
  R(-8.3, 1.0, 1.8, 0.8, { id: 'computer', type: 'computer' }),
  R(-9.45, 6.4, 0.9, 0.9, { id: 'safe', type: 'safe' }),
  R(9.5, -6.55, 0.8, 0.6, { id: 'mops', type: 'mops' }),
  R(9.45, -4.9, 0.8, 0.8, { id: 'bin', type: 'bin' }),
];

// Shop-floor layouts: the two middle shelves move and obstacles appear, so each level plays differently.
const shelfMid = (item, cx, cz) => R(cx, cz, 3.0, 0.9, { id: 'shelf' + item, type: 'shelf', item, ax: cx, az: cz + 1.0 });
export const LAYOUTS = {
  classic: {
    name: 'Classic', stations: [shelfMid(1, -2.2, -2.4), shelfMid(2, 2.6, -2.4)], obstacles: [],
  },
  aisles: {
    name: 'Long Aisles', stations: [shelfMid(1, -2.2, -3.0), shelfMid(2, 2.6, -3.0)],
    obstacles: [
      R(-1.6, 1.2, 3.4, 0.8, { id: 'promo1', type: 'promo' }),
      R(3.0, 1.2, 1.4, 0.8, { id: 'promo2', type: 'promo' }),
      R(-3.6, 4.0, 0.7, 0.7, { id: 'pillar1', type: 'pillar' }),
    ],
  },
  island: {
    name: 'Island Store', stations: [shelfMid(1, -2.4, -0.6), shelfMid(2, 2.6, -3.4)],
    obstacles: [
      R(0.6, 2.9, 1.6, 1.6, { id: 'table1', type: 'table' }),
      R(-3.6, -3.6, 0.7, 0.7, { id: 'pillar1', type: 'pillar' }),
      R(4.4, 0.8, 0.7, 0.7, { id: 'pillar2', type: 'pillar' }),
    ],
  },
  maze: {
    name: 'Crowded Corner', stations: [shelfMid(1, -2.6, -2.6), shelfMid(2, 2.2, -1.2)],
    obstacles: [
      R(-0.2, -4.0, 0.7, 0.7, { id: 'pillar1', type: 'pillar' }),
      R(-2.6, 2.4, 2.6, 0.8, { id: 'promo1', type: 'promo' }),
      R(3.0, 3.0, 0.7, 0.7, { id: 'pillar2', type: 'pillar' }),
      R(5.0, -3.6, 1.2, 0.8, { id: 'promo2', type: 'promo' }),
    ],
  },
};

// Live bindings: reassigned by setLayout(), importers always see the current layout.
export let LAYOUT = 'classic';
export let STATIONS = [];
export let OBSTACLES = [];
export let stationById = {};
export let SHELF_OF = [];
export let COLLIDERS = [];

// Two checkout lines: Till 1 (cashier) queues up the aisle, the Express till queues toward the door.
export const QUEUES = [
  [[6.15, -0.7], [6.15, -1.8], [6.15, -2.9], [6.15, -4.0], [5.05, -4.6], [3.95, -4.6]],
  [[6.15, 1.3], [6.15, 2.4], [6.15, 3.5], [6.15, 4.6], [5.0, 5.0], [3.9, 5.0]],
];
export const DOOR = { x: 1.0, z: 6.55 };
export const MOP_HOME = { x: 9.0, z: -5.8 };

// ---------- geometry helpers ----------
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export function distToRect(px, pz, s) {
  const cx = clamp(px, s.x1, s.x2), cz = clamp(pz, s.z1, s.z2);
  return Math.hypot(px - cx, pz - cz);
}

// Push a circle out of all colliders and keep it inside the store.
export function resolve(x, z, r) {
  for (let iter = 0; iter < 3; iter++) {
    for (const c of COLLIDERS) {
      const cx = clamp(x, c.x1, c.x2), cz = clamp(z, c.z1, c.z2);
      let dx = x - cx, dz = z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= r * r) continue;
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2);
        x = cx + (dx / d) * r; z = cz + (dz / d) * r;
      } else {
        // center inside the box: push out along the smallest penetration
        const pl = x - c.x1, pr = c.x2 - x, pt = z - c.z1, pb = c.z2 - z;
        const m = Math.min(pl, pr, pt, pb);
        if (m === pl) x = c.x1 - r; else if (m === pr) x = c.x2 + r;
        else if (m === pt) z = c.z1 - r; else z = c.z2 + r;
      }
    }
  }
  x = clamp(x, BOUNDS.minX + r, BOUNDS.maxX - r);
  z = clamp(z, BOUNDS.minZ + r, BOUNDS.maxZ - r);
  return { x, z };
}

export function moveCircle(x, z, dx, dz, r) {
  // sub-step for fast movement (dash)
  const len = Math.hypot(dx, dz);
  const steps = Math.max(1, Math.ceil(len / 0.15));
  for (let i = 0; i < steps; i++) {
    const p = resolve(x + dx / steps, z + dz / steps, r);
    x = p.x; z = p.z;
  }
  return { x, z };
}

// ---------- customer navigation grid ----------
const CELL = 0.5;
const GW = Math.round((BOUNDS.maxX - BOUNDS.minX) / CELL);
const GH = Math.round((BOUNDS.maxZ - BOUNDS.minZ) / CELL);
const grid = new Uint8Array(GW * GH);

function customerBlocked(x, z) {
  if (x < -4.6) return true;                                   // staff rooms
  if (x > 7.6 && z > -2.4 && z < 2.9) return true;             // behind the counter
  if (x > 8.6 && z < -3.9) return true;                        // cleaner closet
  return false;
}
function pointFree(x, z, r) {
  if (x < BOUNDS.minX + 0.3 || x > BOUNDS.maxX - 0.3 || z < BOUNDS.minZ + 0.3 || z > BOUNDS.maxZ - 0.3) return false;
  if (customerBlocked(x, z)) return false;
  for (const c of COLLIDERS) if (distToRect(x, z, c) < r) return false;
  return true;
}
function buildGrid() {
  for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
    const x = BOUNDS.minX + (i + 0.5) * CELL, z = BOUNDS.minZ + (j + 0.5) * CELL;
    grid[j * GW + i] = pointFree(x, z, 0.38) ? 1 : 0;
  }
}

export function setLayout(id) {
  if (!LAYOUTS[id]) id = 'classic';
  LAYOUT = id;
  const L = LAYOUTS[id];
  STATIONS = [...BASE_STATIONS, ...L.stations];
  OBSTACLES = L.obstacles;
  stationById = Object.fromEntries(STATIONS.map(s => [s.id, s]));
  SHELF_OF = [0, 1, 2, 3].map(i => STATIONS.find(s => s.type === 'shelf' && s.item === i));
  COLLIDERS = [...WALLS, ...STATIONS.filter(s => !s.noCollide), ...OBSTACLES];
  buildGrid();
}
setLayout('classic');
const cellOf = (x, z) => [clamp(Math.floor((x - BOUNDS.minX) / CELL), 0, GW - 1), clamp(Math.floor((z - BOUNDS.minZ) / CELL), 0, GH - 1)];
const walk = (i, j) => i >= 0 && j >= 0 && i < GW && j < GH && grid[j * GW + i] === 1;
const centerOf = (i, j) => ({ x: BOUNDS.minX + (i + 0.5) * CELL, z: BOUNDS.minZ + (j + 0.5) * CELL });

export function walkable(x, z) { const [i, j] = cellOf(x, z); return walk(i, j); }

function nearestWalkable(i, j) {
  if (walk(i, j)) return [i, j];
  for (let r = 1; r < 8; r++)
    for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++)
      if (Math.max(Math.abs(di), Math.abs(dj)) === r && walk(i + di, j + dj)) return [i + di, j + dj];
  return [i, j];
}

function los(ax, az, bx, bz) {
  const d = Math.hypot(bx - ax, bz - az), n = Math.ceil(d / 0.2);
  for (let k = 1; k < n; k++) {
    const t = k / n;
    if (!walkable(ax + (bx - ax) * t, az + (bz - az) * t)) return false;
  }
  return true;
}

export function findPath(sx, sz, tx, tz) {
  const [si, sj] = nearestWalkable(...cellOf(sx, sz));
  const [ti, tj] = nearestWalkable(...cellOf(tx, tz));
  const N = GW * GH, start = sj * GW + si, goal = tj * GW + ti;
  const g = new Float32Array(N).fill(Infinity), came = new Int32Array(N).fill(-1), closed = new Uint8Array(N);
  const open = [start]; g[start] = 0;
  const h = (k) => { const i = k % GW, j = (k / GW) | 0; const dx = Math.abs(i - ti), dz = Math.abs(j - tj); return Math.max(dx, dz) + 0.414 * Math.min(dx, dz); };
  const f = new Float32Array(N).fill(Infinity); f[start] = h(start);
  let found = false;
  while (open.length) {
    let bi = 0; for (let k = 1; k < open.length; k++) if (f[open[k]] < f[open[bi]]) bi = k;
    const cur = open[bi]; open[bi] = open[open.length - 1]; open.pop();
    if (cur === goal) { found = true; break; }
    if (closed[cur]) continue; closed[cur] = 1;
    const ci = cur % GW, cj = (cur / GW) | 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue;
      const ni = ci + di, nj = cj + dj;
      if (!walk(ni, nj)) continue;
      if (di && dj && (!walk(ci + di, cj) || !walk(ci, cj + dj))) continue;
      const nk = nj * GW + ni; if (closed[nk]) continue;
      const ng = g[cur] + (di && dj ? 1.414 : 1);
      if (ng < g[nk]) { g[nk] = ng; came[nk] = cur; f[nk] = ng + h(nk); open.push(nk); }
    }
  }
  if (!found) return [{ x: tx, z: tz }];
  const cells = [];
  for (let k = goal; k !== -1; k = came[k]) cells.push(centerOf(k % GW, (k / GW) | 0));
  cells.reverse();
  cells[cells.length - 1] = { x: tx, z: tz };
  // string pulling
  const out = []; let ax = sx, az = sz, idx = 0;
  while (idx < cells.length) {
    let far = idx;
    for (let k = cells.length - 1; k > idx; k--) if (los(ax, az, cells[k].x, cells[k].z)) { far = k; break; }
    out.push(cells[far]); ax = cells[far].x; az = cells[far].z; idx = far + 1;
  }
  return out;
}

export function randomShopPoint(rng = Math.random) {
  for (let t = 0; t < 60; t++) {
    const x = -4.2 + rng() * 11.4, z = -5.2 + rng() * 11.2;
    if (walkable(x, z) && pointFree(x, z, 0.6)) return { x, z };
  }
  return { x: 0, z: 2 };
}
