// Interaction rules, shared by host (to resolve actions) and clients (for hints/highlights).
//
// Teamwork design: ANYONE can carry things (crates, cash bags, trash, the mop) and hand them to a
// teammate, but each job's key action is locked to the player who owns that job:
//   Worker  -> restock shelves        Cashier -> scan customers
//   Cleaner -> mop spills             Manager -> bank cash in the safe, order stock, calm customers
// Jobs that no player has can be done by anyone (so 1-3 player games still work).
import { STATIONS, ITEMS, ROLES, CFG, distToRect } from './world.js';

export function roleTaken(state, role) { return state.players.some(q => q.role === role); }
export function can(state, p, role) { return p.role === role || !roleTaken(state, role); }
export function reach(p) { return { x: p.x + Math.sin(p.ry) * 0.55, z: p.z + Math.cos(p.ry) * 0.55 }; }

function only(state, role, extra = {}) {
  const who = state.players.find(q => q.role === role);
  return { a: 'deny', role, label: ROLES[role].emoji + ' ' + ROLES[role].name + ' only' + (who ? ' → pass to ' + who.name : ''), ...extra };
}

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

// teammate standing in front of p with empty hands
function teammateInFront(state, p) {
  const r = reach(p);
  let best = null, bd = 0.95;
  for (const q of state.players) {
    if (q.id === p.id || q.hold) continue;
    const d = Math.min(Math.hypot(q.x - r.x, q.z - r.z), Math.hypot(q.x - p.x, q.z - p.z) + 0.15);
    if (d < bd) { bd = d; best = q; }
  }
  return best;
}

export function grabTarget(state, p) {
  const h = p.hold;
  if (h) {
    if (h.k === 'cash') {
      const s = nearStation(p, s => s.type === 'safe');
      if (s) return can(state, p, 'manager') ? { a: 'bank', label: 'Deposit $' + h.amt, x: s.cx, z: s.cz } : only(state, 'manager', { x: s.cx, z: s.cz });
    }
    if (h.k === 'trash') { const s = nearStation(p, s => s.type === 'bin'); if (s) return { a: 'bin', label: 'Throw away', x: s.cx, z: s.cz }; }
    if (h.k === 'crate') {
      const s = nearStation(p, s => s.type === 'pile' && s.item === h.item);
      if (s && state.storage[h.item] < CFG.storageMax) return { a: 'return', label: 'Put back', x: s.cx, z: s.cz };
    }
    const mate = teammateInFront(state, p);
    if (mate) return { a: 'pass', id: mate.id, label: 'Pass to ' + mate.name, x: mate.x, z: mate.z };
    return { a: 'drop', label: 'Drop ' + itemLabel(h) };
  }
  const r = reach(p);
  // the register's cash takes priority over junk lying next to it
  const regSt = state.reg > 0 && nearStation(p, s => s.type === 'register', 0.6);
  if (regSt) return { a: 'cash', label: 'Collect $' + state.reg, x: regSt.cx, z: regSt.cz };
  let best = null, bd = 0.95;
  for (const it of state.items) {
    const d = Math.min(Math.hypot(it.x - r.x, it.z - r.z), Math.hypot(it.x - p.x, it.z - p.z) + 0.2);
    if (d < bd) { bd = d; best = it; }
  }
  if (best) return { a: 'pick', id: best.id, label: 'Pick up ' + itemLabel(best), x: best.x, z: best.z };
  const s = nearStation(p, s => s.type === 'pile' || s.type === 'register');
  if (s) {
    if (s.type === 'pile') {
      if (state.storage[s.item] <= 0) return { a: 'deny', label: 'No ' + ITEMS[s.item].name + '! Manager must order', x: s.cx, z: s.cz };
      return { a: 'crate', item: s.item, label: 'Take ' + ITEMS[s.item].name + ' crate', x: s.cx, z: s.cz };
    }
    if (s.type === 'register' && state.reg > 0) return { a: 'cash', label: 'Collect $' + state.reg, x: s.cx, z: s.cz };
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
      if (!can(state, p, 'worker')) return only(state, 'worker', { x: s.cx, z: s.cz });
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
    if (best) {
      if (!can(state, p, 'cleaner')) return only(state, 'cleaner', { x: best.x, z: best.z });
      return { a: 'clean', key: 's' + best.id, id: best.id, dur: 1.4, label: 'Mop the spill', x: best.x, z: best.z };
    }
  }
  // angry customer nearby
  let ang = null, ad = 1.5;
  for (const c of state.customers) {
    if (c.st !== 'angry') continue;
    const d = Math.hypot(c.x - p.x, c.z - p.z);
    if (d < ad) { ad = d; ang = c; }
  }
  if (ang) {
    if (!can(state, p, 'manager')) return only(state, 'manager', { x: ang.x, z: ang.z });
    return { a: 'calm', key: 'c' + ang.id, id: ang.id, dur: 1.0, label: 'Calm customer', x: ang.x, z: ang.z };
  }
  const reg = nearStation(p, s => s.type === 'register', 0.95);
  if (reg) {
    const c = frontCustomer(state);
    if (c) {
      if (!can(state, p, 'cashier')) return only(state, 'cashier', { x: reg.cx, z: reg.cz });
      if (state.reg >= state.regCap) return { a: 'deny', label: 'Register full! Take the cash to the Manager', x: reg.cx, z: reg.cz };
      return { a: 'scan', key: 'k' + c.id, id: c.id, dur: 0.5 + 0.45 * Math.max(1, c.n), label: 'Scan items', x: reg.cx, z: reg.cz };
    }
  }
  const comp = nearStation(p, s => s.type === 'computer');
  if (comp) {
    if (!can(state, p, 'manager')) return only(state, 'manager', { x: comp.cx, z: comp.cz });
    return { a: 'computer', label: 'Order stock', x: comp.cx, z: comp.cz };
  }
  return null;
}

export function nearComputer(state, p) {
  return !!nearStation(p, s => s.type === 'computer') && can(state, p, 'manager');
}

// Alerts shown on a player's HUD: problems their job (or an unowned job) should fix.
export function alertsFor(state, p) {
  const out = [];
  const mine = r => can(state, p, r);
  if (mine('manager')) {
    if (state.reg >= state.regCap) out.push('💵 Register full – bank the cash!');
    const empty = state.storage.map((n, i) => n === 0 && !state.dl.some(d => d.item === i) ? ITEMS[i].emoji : null).filter(Boolean);
    if (empty.length) out.push('💻 Order ' + empty.join(''));
    if (state.customers.some(c => c.st === 'angry')) out.push('💢 Calm the angry customer!');
  }
  if (mine('worker')) {
    const low = state.shelves.map((n, i) => n <= 1 ? ITEMS[i].emoji : null).filter(Boolean);
    if (low.length) out.push('📦 Restock ' + low.join(''));
  }
  if (mine('cashier') && frontCustomer(state)) out.push('🧾 Customer waiting at the till');
  if (mine('cleaner') && state.spills.length) out.push('💦 ' + state.spills.length + ' spill' + (state.spills.length > 1 ? 's' : '') + ' to mop');
  if (state.customers.some(c => c.thief && c.st === 'flee')) out.push('🦹 Thief! Run into them!');
  return out.slice(0, 3);
}
