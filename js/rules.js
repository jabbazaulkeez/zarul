// Interaction rules, shared by host (to resolve actions) and clients (for hints/highlights).
import { STATIONS, ITEMS, ROLES, CFG, distToRect } from './world.js';

const ROLE_FOR = { crate: 'worker', cash: 'manager', trash: 'cleaner', mop: 'cleaner' };

export function roleTaken(state, role) { return state.players.some(q => q.role === role); }
export function can(state, p, role) { return p.role === role || !roleTaken(state, role); }
export function reach(p) { return { x: p.x + Math.sin(p.ry) * 0.55, z: p.z + Math.cos(p.ry) * 0.55 }; }
const only = role => ({ a: 'deny', label: ROLES[role].name + ' only' });

function nearStation(p, pred, maxd = 0.75) {
  const r = reach(p);
  let best = null, bd = maxd;
  for (const s of STATIONS) {
    if (!pred(s)) continue;
    const d = Math.min(distToRect(r.x, r.z, s), distToRect(p.x, p.z, s) + 0.25);
    if (d < bd) { bd = d; best = s; }
  }
  return best;
}

export function itemLabel(it) {
  if (it.k === 'crate') return ITEMS[it.item].name + ' crate';
  if (it.k === 'cash') return '$' + it.amt;
  if (it.k === 'mop') return 'mop';
  return 'trash';
}

export function frontCustomer(state) {
  const id = state.q[0];
  const c = state.customers.find(c => c.id === id);
  return c && c.ar && c.st === 'queue' ? c : null;
}

export function grabTarget(state, p) {
  const h = p.hold;
  if (h) {
    if (h.k === 'cash') { const s = nearStation(p, s => s.type === 'safe'); if (s) return { a: 'bank', label: 'Deposit $' + h.amt, x: s.cx, z: s.cz }; }
    if (h.k === 'trash') { const s = nearStation(p, s => s.type === 'bin'); if (s) return { a: 'bin', label: 'Throw away', x: s.cx, z: s.cz }; }
    if (h.k === 'crate') {
      const s = nearStation(p, s => s.type === 'pile' && s.item === h.item);
      if (s && state.storage[h.item] < CFG.storageMax) return { a: 'return', label: 'Put back', x: s.cx, z: s.cz };
    }
    return { a: 'drop', label: 'Drop ' + itemLabel(h) };
  }
  const r = reach(p);
  // the register's cash takes priority over junk lying next to it
  const regSt = state.reg > 0 && can(state, p, 'manager') && nearStation(p, s => s.type === 'register', 0.6);
  if (regSt) return { a: 'cash', label: 'Collect $' + state.reg, x: regSt.cx, z: regSt.cz };
  let best = null, bd = 0.95;
  for (const it of state.items) {
    const d = Math.min(Math.hypot(it.x - r.x, it.z - r.z), Math.hypot(it.x - p.x, it.z - p.z) + 0.2);
    if (d < bd) { bd = d; best = it; }
  }
  if (best) {
    const role = ROLE_FOR[best.k];
    if (!can(state, p, role)) return { ...only(role), x: best.x, z: best.z };
    return { a: 'pick', id: best.id, label: 'Pick up ' + itemLabel(best), x: best.x, z: best.z };
  }
  const s = nearStation(p, s => s.type === 'pile' || s.type === 'register');
  if (s) {
    if (s.type === 'pile') {
      if (!can(state, p, 'worker')) return { ...only('worker'), x: s.cx, z: s.cz };
      if (state.storage[s.item] <= 0) return { a: 'deny', label: 'No ' + ITEMS[s.item].name + '! Manager must order', x: s.cx, z: s.cz };
      return { a: 'crate', item: s.item, label: 'Take ' + ITEMS[s.item].name + ' crate', x: s.cx, z: s.cz };
    }
    if (s.type === 'register' && state.reg > 0) {
      if (!can(state, p, 'manager')) return { ...only('manager'), x: s.cx, z: s.cz };
      return { a: 'cash', label: 'Collect $' + state.reg, x: s.cx, z: s.cz };
    }
  }
  return null;
}

export function useTarget(state, p) {
  const h = p.hold;
  const r = reach(p);
  if (h && h.k === 'crate') {
    const s = nearStation(p, s => s.type === 'shelf');
    if (s) {
      if (s.item !== h.item) return { a: 'deny', label: 'Wrong shelf! This is ' + ITEMS[s.item].name, x: s.cx, z: s.cz };
      if (state.shelves[s.item] >= CFG.shelfMax) return { a: 'deny', label: 'Shelf is full', x: s.cx, z: s.cz };
      return { a: 'restock', key: 'r' + s.item, item: s.item, dur: 1.0, label: 'Restock ' + ITEMS[s.item].name, x: s.cx, z: s.cz };
    }
  }
  if (h && h.k === 'mop') {
    let best = null, bd = 1.0;
    for (const sp of state.spills) {
      const d = Math.min(Math.hypot(sp.x - r.x, sp.z - r.z), Math.hypot(sp.x - p.x, sp.z - p.z));
      if (d < bd) { bd = d; best = sp; }
    }
    if (best) return { a: 'clean', key: 's' + best.id, id: best.id, dur: 1.4, label: 'Mop the spill', x: best.x, z: best.z };
  }
  // angry customer nearby
  let ang = null, ad = 1.5;
  for (const c of state.customers) {
    if (c.st !== 'angry') continue;
    const d = Math.hypot(c.x - p.x, c.z - p.z);
    if (d < ad) { ad = d; ang = c; }
  }
  if (ang) {
    if (!can(state, p, 'manager')) return { ...only('manager'), x: ang.x, z: ang.z };
    return { a: 'calm', key: 'c' + ang.id, id: ang.id, dur: 1.0, label: 'Calm customer', x: ang.x, z: ang.z };
  }
  const reg = nearStation(p, s => s.type === 'register', 0.95);
  if (reg) {
    const c = frontCustomer(state);
    if (c) {
      if (!can(state, p, 'cashier')) return { ...only('cashier'), x: reg.cx, z: reg.cz };
      if (state.reg >= CFG.regCap) return { a: 'deny', label: 'Register full! Manager: collect cash', x: reg.cx, z: reg.cz };
      return { a: 'scan', key: 'k' + c.id, id: c.id, dur: 0.5 + 0.45 * Math.max(1, c.n), label: 'Scan items', x: reg.cx, z: reg.cz };
    }
  }
  const comp = nearStation(p, s => s.type === 'computer');
  if (comp) {
    if (!can(state, p, 'manager')) return { ...only('manager'), x: comp.cx, z: comp.cz };
    return { a: 'computer', label: 'Order stock', x: comp.cx, z: comp.cz };
  }
  return null;
}

export function nearComputer(state, p) {
  return !!nearStation(p, s => s.type === 'computer') && can(state, p, 'manager');
}
