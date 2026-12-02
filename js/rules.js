// Interaction rules, shared by host (to resolve actions) and clients (for hints/highlights).
//
// Teamwork design: ANYONE can carry things (crates, cash bags, trash, the mop) and hand them to a
// teammate, but each job's key action is locked to the player who owns that job:
//   Worker  -> restock shelves, unpack deliveries at the dock, clear expired food
//   Cashier -> scan customers at Till 1 (the Express till is open to everyone, but slower)
//   Cleaner -> mop spills, wipe dusty shelves, bag up the full bin
//   Manager -> bank cash in the safe, order stock, calm customers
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
  if (it.k === 'bag') return 'trash bag';
  return 'trash';
}

export const TILL_NAME = ['Till 1', 'Express till'];

export function frontCustomer(state, lane = 0) {
  const id = state.qs[lane][0];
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
    if (h.k === 'trash') {
      const s = nearStation(p, s => s.type === 'bin');
      if (s) {
        if (state.bin >= CFG.binMax) return { a: 'deny', label: '🗑️ Bin is full! Cleaner must bag it', x: s.cx, z: s.cz };
        return { a: 'bin', label: 'Throw away', x: s.cx, z: s.cz };
      }
    }
    if (h.k === 'bag') { const s = nearStation(p, s => s.type === 'dumpster'); if (s) return { a: 'dump', label: 'Into the dumpster', x: s.cx, z: s.cz }; }
    if (h.k === 'crate') {
      const s = nearStation(p, s => s.type === 'pile' && s.item === h.item);
      if (s && state.storage[h.item] < CFG.storageMax) return { a: 'return', label: 'Put back', x: s.cx, z: s.cz };
    }
    const mate = teammateInFront(state, p);
    if (mate) return { a: 'pass', id: mate.id, label: 'Pass to ' + mate.name, x: mate.x, z: mate.z };
    return { a: 'drop', label: 'Drop ' + itemLabel(h) };
  }
  const r = reach(p);
  // a till's cash takes priority over junk lying next to it
  const regSt = nearStation(p, s => s.type === 'register' && state.regs[s.ri] > 0, 0.6);
  if (regSt) return { a: 'cash', ri: regSt.ri, label: 'Collect $' + state.regs[regSt.ri], x: regSt.cx, z: regSt.cz };
  let best = null, bd = 0.95;
  for (const it of state.items) {
    const d = Math.min(Math.hypot(it.x - r.x, it.z - r.z), Math.hypot(it.x - p.x, it.z - p.z) + 0.2);
    if (d < bd) { bd = d; best = it; }
  }
  if (best) return { a: 'pick', id: best.id, label: 'Pick up ' + itemLabel(best), x: best.x, z: best.z };
  const s = nearStation(p, s => s.type === 'pile' || (s.type === 'register' && state.regs[s.ri] > 0));
  if (s) {
    if (s.type === 'pile') {
      if (state.storage[s.item] <= 0) return { a: 'deny', label: 'No ' + ITEMS[s.item].name + '! ' + (state.dock.includes(s.item) ? 'Unpack the 🚚 dock' : 'Manager must order'), x: s.cx, z: s.cz };
      return { a: 'crate', item: s.item, label: 'Take ' + ITEMS[s.item].name + ' crate', x: s.cx, z: s.cz };
    }
    return { a: 'cash', ri: s.ri, label: 'Collect $' + state.regs[s.ri], x: s.cx, z: s.cz };
  }
  return null;
}

export function useTarget(state, p) {
  const h = p.hold;
  const r = reach(p);
  let fallback = null;   // a "not your job" hint, shown only if nothing else is possible here
  if (h && h.k === 'crate') {
    const s = nearStation(p, s => s.type === 'shelf');
    if (s) {
      if (s.item !== h.item) return { a: 'deny', label: 'Wrong shelf! This is ' + ITEMS[s.item].name, x: s.cx, z: s.cz };
      if (!can(state, p, 'worker')) return only(state, 'worker', { x: s.cx, z: s.cz });
      if (state.exp[s.item]) return { a: 'deny', label: 'Clear the expired food first (drop the crate)', x: s.cx, z: s.cz };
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
    if (can(state, p, 'manager')) return { a: 'calm', key: 'c' + ang.id, id: ang.id, dur: 1.0, label: 'Calm customer', x: ang.x, z: ang.z };
    fallback = only(state, 'manager', { x: ang.x, z: ang.z });
  }
  const reg = nearStation(p, s => s.type === 'register', 0.95);
  if (reg) {
    const lane = reg.ri, c = frontCustomer(state, lane);
    if (c) {
      const cashier = can(state, p, 'cashier');
      if (lane === 0 && !cashier) return only(state, 'cashier', { x: reg.cx, z: reg.cz });
      if (state.regs[lane] >= state.regCap) return { a: 'deny', label: TILL_NAME[lane] + ' is full! Take the cash to the Manager', x: reg.cx, z: reg.cz };
      const dur = (0.5 + 0.45 * Math.max(1, c.n)) * (cashier ? 1 : CFG.expressSlow);
      return { a: 'scan', key: 'k' + c.id, id: c.id, dur, label: 'Scan items' + (lane ? ' (express)' : ''), x: reg.cx, z: reg.cz };
    }
  }
  if (!h) {
    const dock = nearStation(p, s => s.type === 'dock');
    if (dock && state.dock.length) {
      if (!can(state, p, 'worker')) return only(state, 'worker', { x: dock.cx, z: dock.cz });
      return { a: 'unpack', key: 'u', dur: 1.0, label: 'Unpack ' + ITEMS[state.dock[0]].emoji + ' delivery', x: dock.cx, z: dock.cz };
    }
    const bin = nearStation(p, s => s.type === 'bin');
    if (bin && state.bin > 0) {
      if (!can(state, p, 'cleaner')) { if (state.bin >= CFG.binMax) return only(state, 'cleaner', { x: bin.cx, z: bin.cz }); }
      else return { a: 'bag', key: 'b', dur: 1.0, label: 'Bag the trash', x: bin.cx, z: bin.cz };
    }
    const sh = nearStation(p, s => s.type === 'shelf');
    if (sh) {
      const i = sh.item;
      if (state.exp[i]) {
        if (can(state, p, 'worker')) return { a: 'expire', key: 'x' + i, item: i, dur: 1.0, label: 'Clear expired ' + ITEMS[i].name, x: sh.cx, z: sh.cz };
        if (!state.dust[i] || !can(state, p, 'cleaner')) return only(state, 'worker', { x: sh.cx, z: sh.cz });
      }
      if (state.dust[i]) {
        if (can(state, p, 'cleaner')) return { a: 'dust', key: 'w' + i, item: i, dur: 1.2, label: 'Wipe the dusty shelf', x: sh.cx, z: sh.cz };
        fallback = fallback || only(state, 'cleaner', { x: sh.cx, z: sh.cz });
      }
    }
  }
  const comp = nearStation(p, s => s.type === 'computer');
  if (comp) {
    if (!can(state, p, 'manager')) return only(state, 'manager', { x: comp.cx, z: comp.cz });
    return { a: 'computer', label: 'Order stock', x: comp.cx, z: comp.cz };
  }
  return fallback;
}

export function nearComputer(state, p) {
  return !!nearStation(p, s => s.type === 'computer') && can(state, p, 'manager');
}

// Alerts shown on a player's HUD: problems their job (or an unowned job) should fix.
export function alertsFor(state, p) {
  const out = [];
  const mine = r => can(state, p, r);
  if (mine('manager')) {
    if (state.regs.some(r => r >= state.regCap)) out.push('💵 Till full – bank the cash!');
    const empty = state.storage.map((n, i) => n === 0 && !state.dl.some(d => d.item === i) && !state.dock.includes(i) ? ITEMS[i].emoji : null).filter(Boolean);
    if (empty.length) out.push('💻 Order ' + empty.join(''));
    if (state.customers.some(c => c.st === 'angry')) out.push('💢 Calm the angry customer!');
  }
  if (mine('worker')) {
    const ex = state.exp.map((e, i) => e ? ITEMS[i].emoji : null).filter(Boolean);
    if (ex.length) out.push('⚠️ Clear expired ' + ex.join(''));
    if (state.dock.length) out.push('🚚 Unpack the delivery');
    const low = state.shelves.map((n, i) => n <= 1 ? ITEMS[i].emoji : null).filter(Boolean);
    if (low.length) out.push('📦 Restock ' + low.join(''));
  }
  if (mine('cashier') && (frontCustomer(state, 0) || frontCustomer(state, 1))) out.push('🧾 Customer waiting at the till');
  if (mine('cleaner')) {
    if (state.bin >= CFG.binMax) out.push('🗑️ Bin full – bag it!');
    if (state.spills.length) out.push('💦 ' + state.spills.length + ' spill' + (state.spills.length > 1 ? 's' : '') + ' to mop');
    const d = state.dust.filter(Boolean).length;
    if (d) out.push('🕸️ ' + d + ' dusty shel' + (d > 1 ? 'ves' : 'f'));
  }
  if (state.customers.some(c => c.thief && c.st === 'flee')) out.push('🦹 Thief! Run into them!');
  return out.slice(0, 3);
}
