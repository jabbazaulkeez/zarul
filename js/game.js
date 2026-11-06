// Host-authoritative game simulation. Only the host runs this.
import { CFG, ITEMS, ROLES, QUEUE, DOOR, MOP_HOME, SHELF_OF, STATIONS, findPath, randomShopPoint, resolve } from './world.js';
import { grabTarget, useTarget, reach, nearComputer } from './rules.js';

const r2 = v => Math.round(v * 100) / 100;
const PLAYER_MULT = [1.7, 1.7, 1.35, 1.12, 1.0];

export class Game {
  constructor(lobbyPlayers) {
    const n = Math.max(1, lobbyPlayers.length);
    this.mult = PLAYER_MULT[Math.min(4, n)];
    this.nid = 1;
    this.events = [];
    this.custTimer = 2.5;
    this.spillTimer = 12;
    this.state = {
      ph: 'play', tm: 0, dur: CFG.duration,
      bank: CFG.startBank, reg: 0, srv: 0, lost: 0, clean: 100,
      goal: CFG.stars.map(v => Math.round(v / this.mult)),
      shelves: [0, 1, 2, 3].map(() => CFG.startShelf),
      storage: [0, 1, 2, 3].map(() => CFG.startStorage),
      dl: [], q: [],
      players: [], customers: [], items: [], spills: [],
    };
    for (const lp of lobbyPlayers) this.addPlayer(lp);
    this.state.items.push({ id: this.nid++, k: 'mop', x: MOP_HOME.x, z: MOP_HOME.z });
  }

  ev(e) { this.events.push(e); }
  player(id) { return this.state.players.find(p => p.id === id); }

  addPlayer(lp) {
    const sp = ROLES[lp.role].spawn;
    const pos = resolve(sp.x + (Math.random() - 0.5) * 0.4, sp.z + (Math.random() - 0.5) * 0.4, CFG.radius);
    this.state.players.push({
      id: lp.id, name: lp.name, role: lp.role, slot: lp.slot,
      x: pos.x, z: pos.z, ry: 0, hold: null, act: 0, using: false, useKey: null, slip: 0, mv: 0,
    });
  }

  removePlayer(id) {
    const s = this.state, p = this.player(id);
    if (!p) return;
    if (p.hold) s.items.push({ id: this.nid++, ...p.hold, x: p.x, z: p.z });
    s.players = s.players.filter(q => q !== p);
  }

  setPos(id, m) {
    const p = this.player(id);
    if (!p || typeof m.x !== 'number' || typeof m.z !== 'number') return;
    const pos = resolve(m.x, m.z, CFG.radius * 0.9);
    p.x = pos.x; p.z = pos.z; p.ry = +m.ry || 0; p.slip = m.slip ? 1 : 0; p.mv = m.mv ? 1 : 0;
  }

  setUse(id, on) { const p = this.player(id); if (p) p.using = !!on; }

  // ---------------- actions ----------------
  grab(id) {
    const s = this.state, p = this.player(id);
    if (!p || s.ph !== 'play') return;
    const t = grabTarget(s, p);
    if (!t) return;
    switch (t.a) {
      case 'deny':
        this.ev({ e: 'msg', to: id, text: t.label }); break;
      case 'bank':
        s.bank += p.hold.amt;
        this.ev({ e: 'coin', x: t.x, z: t.z, v: p.hold.amt, big: 1 });
        p.hold = null; break;
      case 'bin':
        p.hold = null; this.ev({ e: 'bin', x: t.x, z: t.z }); break;
      case 'return':
        s.storage[p.hold.item] = Math.min(CFG.storageMax, s.storage[p.hold.item] + 1);
        p.hold = null; this.ev({ e: 'drop', x: t.x, z: t.z }); break;
      case 'drop': {
        const r = reach(p);
        const pos = resolve(p.x + (r.x - p.x) * 0.9, p.z + (r.z - p.z) * 0.9, 0.25);
        s.items.push({ id: this.nid++, ...p.hold, x: r2(pos.x), z: r2(pos.z) });
        p.hold = null; this.ev({ e: 'drop', x: pos.x, z: pos.z }); break;
      }
      case 'pick': {
        const it = s.items.find(i => i.id === t.id);
        if (!it) return;
        s.items = s.items.filter(i => i !== it);
        p.hold = { k: it.k }; if (it.item !== undefined) p.hold.item = it.item; if (it.amt !== undefined) p.hold.amt = it.amt;
        this.ev({ e: 'pick', x: p.x, z: p.z }); break;
      }
      case 'crate':
        s.storage[t.item]--; p.hold = { k: 'crate', item: t.item };
        this.ev({ e: 'pick', x: p.x, z: p.z }); break;
      case 'cash':
        p.hold = { k: 'cash', amt: s.reg }; s.reg = 0;
        this.ev({ e: 'cashup', x: t.x, z: t.z }); break;
    }
  }

  order(id, item) {
    const s = this.state, p = this.player(id);
    if (!p || s.ph !== 'play' || !(item >= 0 && item < 4)) return;
    if (!nearComputer(s, p)) return;
    if (s.bank < CFG.orderCost) { this.ev({ e: 'msg', to: id, text: 'Not enough money in the safe!' }); return; }
    const pending = s.dl.filter(d => d.item === item).length * CFG.orderCrates;
    if (s.storage[item] + pending >= CFG.storageMax) { this.ev({ e: 'msg', to: id, text: 'Storage is full of ' + ITEMS[item].name }); return; }
    s.bank -= CFG.orderCost;
    s.dl.push({ item, t: CFG.deliveryTime });
    this.ev({ e: 'order', x: p.x, z: p.z, v: -CFG.orderCost });
  }

  // ---------------- simulation ----------------
  update(dt) {
    const s = this.state;
    if (s.ph !== 'play') return;
    s.tm += dt;
    const prog = Math.min(1, s.tm / s.dur);
    if (s.tm >= s.dur) { this.finish(); return; }

    // deliveries
    for (const d of s.dl) {
      d.t -= dt;
      if (d.t <= 0) {
        s.storage[d.item] = Math.min(CFG.storageMax, s.storage[d.item] + CFG.orderCrates);
        const pile = STATIONS.find(st => st.type === 'pile' && st.item === d.item);
        this.ev({ e: 'deliver', item: d.item, x: pile.cx, z: pile.cz });
      }
    }
    s.dl = s.dl.filter(d => d.t > 0);

    // customers arrive
    this.custTimer -= dt;
    if (this.custTimer <= 0) {
      this.custTimer = (6.4 - 3.0 * prog) * this.mult * (0.75 + Math.random() * 0.5);
      if (s.customers.length < CFG.maxCustomers && s.tm < s.dur - 8) this.spawnCustomer(prog);
    }

    // random spills
    this.spillTimer -= dt;
    if (this.spillTimer <= 0) {
      this.spillTimer = (17 - 6 * prog) * (0.8 + Math.random() * 0.4) * (this.mult > 1.3 ? 1.25 : 1);
      if (s.spills.length < 5) {
        const walkers = s.customers.filter(c => c.st === 'walk' && c.x > -4);
        const src = walkers.length && Math.random() < 0.6 ? walkers[(Math.random() * walkers.length) | 0] : randomShopPoint();
        this.addSpill(src.x, src.z);
      }
    }

    this.updatePlayers(dt);
    for (const c of s.customers) this.updateCustomer(c, dt, prog);
    s.customers = s.customers.filter(c => c.st !== 'gone');

    const trash = s.items.filter(i => i.k === 'trash').length;
    s.clean = Math.max(0, 100 - s.spills.length * 12 - trash * 7);
  }

  addSpill(x, z) {
    const s = this.state;
    if (s.spills.some(sp => Math.hypot(sp.x - x, sp.z - z) < 1.2)) return;
    const pos = resolve(x, z, 0.4);
    if (pos.x < -4.4) return;
    s.spills.push({ id: this.nid++, x: r2(pos.x), z: r2(pos.z), p: 0 });
    this.ev({ e: 'spill', x: pos.x, z: pos.z });
  }

  updatePlayers(dt) {
    const s = this.state;
    for (const p of s.players) {
      if (!p.using) { p.useKey = null; p.act = 0; continue; }
      const t = useTarget(s, p);
      if (!t || t.a === 'computer' || t.a === 'deny') {
        if (t && t.a === 'deny' && p.useKey !== 'deny') this.ev({ e: 'msg', to: p.id, text: t.label });
        p.useKey = t && t.a === 'deny' ? 'deny' : null; p.act = 0; continue;
      }
      if (t.key !== p.useKey) { p.useKey = t.key; p.act = 0; }
      let obj = p, field = 'act';
      if (t.a === 'scan') { obj = s.customers.find(c => c.id === t.id); field = 'scan'; }
      else if (t.a === 'clean') { obj = s.spills.find(sp => sp.id === t.id); field = 'p'; }
      else if (t.a === 'calm') { obj = s.customers.find(c => c.id === t.id); field = 'calm'; }
      if (!obj) continue;
      obj[field] = Math.min(1, (obj[field] || 0) + dt / t.dur);
      p.act = obj[field];
      if (obj[field] >= 1) {
        obj[field] = 0; p.act = 0; p.useKey = null;
        this.complete(p, t, obj);
      }
    }
  }

  complete(p, t, obj) {
    const s = this.state;
    if (t.a === 'restock') {
      s.shelves[t.item] = Math.min(CFG.shelfMax, s.shelves[t.item] + CFG.crateFill);
      p.hold = null;
      this.ev({ e: 'stock', x: t.x, z: t.z });
    } else if (t.a === 'clean') {
      s.spills = s.spills.filter(sp => sp !== obj);
      this.ev({ e: 'clean', x: obj.x, z: obj.z });
    } else if (t.a === 'scan') {
      this.pay(obj);
    } else if (t.a === 'calm') {
      const c = obj;
      c.pat = 0.7; c.calm = 0;
      this.ev({ e: 'calm', x: c.x, z: c.z });
      if (c.prev === 'wait') { c.li++; c.want = -1; this.nextGoal(c); }
      else c.st = c.prev || 'queue';
    }
  }

  pay(c) {
    const s = this.state;
    const amount = c.bought.reduce((a, i) => a + ITEMS[i].price, 0);
    const tip = Math.round(amount * (0.1 + 0.4 * c.pat) * (s.clean / 100));
    s.reg += amount + tip;
    s.srv++;
    this.ev({ e: 'coin', x: QUEUE[0][0], z: QUEUE[0][1], v: amount + tip });
    s.q = s.q.filter(id => id !== c.id);
    c.mood = 'happy'; c.scan = 0;
    if (Math.random() < 0.2) this.dropTrash(c.x - 0.5, c.z + (Math.random() - 0.5));
    this.walkTo(c, DOOR.x, DOOR.z, 'exit');
  }

  dropTrash(x, z) {
    const s = this.state;
    if (s.items.filter(i => i.k === 'trash').length >= 6) return;
    const pos = resolve(x, z, 0.3);
    if (pos.x < -4.4) return;
    s.items.push({ id: this.nid++, k: 'trash', x: r2(pos.x), z: r2(pos.z) });
  }

  spawnCustomer(prog) {
    const s = this.state;
    const n = 1 + (Math.random() < 0.35 + 0.4 * prog ? 1 : 0) + (Math.random() < 0.12 + 0.3 * prog ? 1 : 0);
    const kinds = [0, 1, 2, 3].sort(() => Math.random() - 0.5).slice(0, n);
    const c = {
      id: this.nid++, x: DOOR.x, z: DOOR.z, ry: Math.PI, st: 'walk', goal: null, path: [],
      list: kinds, li: 0, bought: [], n: 0, pat: 1, scan: 0, calm: 0,
      look: (Math.random() * 1000) | 0, want: -1, ar: false, mood: '', timer: 0, prev: null, angryT: 0,
    };
    s.customers.push(c);
    this.ev({ e: 'door' });
    this.nextGoal(c);
  }

  walkTo(c, x, z, goal) {
    c.path = findPath(c.x, c.z, x, z);
    c.goal = goal; c.st = 'walk'; c.ar = false;
  }

  nextGoal(c) {
    const s = this.state;
    if (c.li < c.list.length) {
      const item = c.list[c.li];
      const sh = SHELF_OF[item];
      c.want = item;
      this.walkTo(c, sh.ax + (Math.random() - 0.5) * 1.8, sh.az, 'shelf');
    } else if (c.n === 0) {
      c.want = -1; c.mood = 'sad';
      this.walkTo(c, DOOR.x, DOOR.z, 'exit');
    } else {
      c.want = -1;
      if (!s.q.includes(c.id)) s.q.push(c.id);
      this.goQueue(c);
    }
  }

  goQueue(c) {
    const idx = this.state.q.indexOf(c.id);
    const sl = QUEUE[Math.min(idx, QUEUE.length - 1)];
    c.slot = idx;
    this.walkTo(c, sl[0], sl[1], 'queue');
  }

  nearMess(c) {
    const s = this.state;
    for (const sp of s.spills) if (Math.hypot(sp.x - c.x, sp.z - c.z) < 1.6) return true;
    for (const it of s.items) if (it.k === 'trash' && Math.hypot(it.x - c.x, it.z - c.z) < 1.4) return true;
    return false;
  }

  updateCustomer(c, dt, prog) {
    const s = this.state;
    const messy = this.nearMess(c);
    switch (c.st) {
      case 'walk': {
        const sp = (c.goal === 'exit' ? 2.6 : 2.2) * (messy ? 0.6 : 1);
        let step = sp * dt;
        while (step > 0 && c.path.length) {
          const t = c.path[0];
          const dx = t.x - c.x, dz = t.z - c.z, d = Math.hypot(dx, dz);
          if (d > 0.01) c.ry = Math.atan2(dx, dz);
          if (d <= step) { c.x = t.x; c.z = t.z; step -= d; c.path.shift(); }
          else { c.x += dx / d * step; c.z += dz / d * step; step = 0; }
        }
        if (!c.path.length) this.arrive(c);
        if (c.goal !== 'exit' && Math.random() < dt * 0.008) this.dropTrash(c.x, c.z);
        break;
      }
      case 'pick':
        c.timer -= dt;
        if (c.timer <= 0) this.tryTake(c);
        break;
      case 'wait':
        c.pat -= dt / 22 * (messy ? 1.5 : 1);
        this.tryTake(c);
        break;
      case 'queue': {
        const idx = s.q.indexOf(c.id);
        if (idx !== c.slot) { this.goQueue(c); break; }
        if (idx > 0 || c.scan <= 0) c.pat -= dt / 60 * (messy ? 1.5 : 1) * (1 + prog * 0.5);
        if (idx === 0) c.ry = Math.PI / 2;
        break;
      }
      case 'angry':
        c.angryT -= dt;
        if (c.angryT <= 0) {
          s.lost++; s.bank -= CFG.lostPenalty;
          s.q = s.q.filter(id => id !== c.id);
          c.mood = 'mad';
          this.ev({ e: 'lost', x: c.x, z: c.z, v: -CFG.lostPenalty });
          this.walkTo(c, DOOR.x, DOOR.z, 'exit');
        }
        break;
    }
    if (c.pat <= 0 && (c.st === 'wait' || c.st === 'queue')) {
      c.prev = c.st; c.st = 'angry'; c.angryT = 12; c.pat = 0; c.calm = 0; c.scan = 0;
      this.ev({ e: 'angry', x: c.x, z: c.z });
    }
  }

  arrive(c) {
    if (c.goal === 'shelf') {
      c.st = 'pick'; c.timer = 0.6 + Math.random() * 0.5;
      const sh = SHELF_OF[c.list[c.li]];
      c.ry = sh.az < sh.cz ? Math.PI : 0;
    } else if (c.goal === 'queue') {
      const idx = this.state.q.indexOf(c.id);
      if (idx !== c.slot) { this.goQueue(c); return; }
      c.st = 'queue'; c.ar = true;
    } else if (c.goal === 'exit') {
      c.st = 'gone';
    }
  }

  tryTake(c) {
    const s = this.state, item = c.list[c.li];
    if (s.shelves[item] > 0) {
      s.shelves[item]--; c.bought.push(item); c.n++; c.li++; c.want = -1;
      c.pat = Math.min(1, c.pat + 0.15);
      this.ev({ e: 'take', x: c.x, z: c.z });
      this.nextGoal(c);
    } else c.st = 'wait';
  }

  finish() {
    const s = this.state;
    s.ph = 'end'; s.tm = s.dur;
    for (const p of s.players) { p.using = false; p.act = 0; }
    const score = s.bank + s.reg;
    const stars = s.goal.filter(g => score >= g).length;
    this.results = { score, bank: s.bank, reg: s.reg, srv: s.srv, lost: s.lost, stars, goal: s.goal };
    this.ev({ e: 'end' });
  }

  snapshot() {
    const s = this.state;
    return {
      t: 's', ph: s.ph, tm: r2(s.tm), dur: s.dur, bank: s.bank, reg: s.reg, srv: s.srv, lost: s.lost, clean: s.clean,
      goal: s.goal, shelves: s.shelves, storage: s.storage, q: s.q,
      dl: s.dl.map(d => ({ item: d.item, t: r2(d.t) })),
      players: s.players.map(p => ({ id: p.id, name: p.name, role: p.role, slot: p.slot, x: r2(p.x), z: r2(p.z), ry: r2(p.ry), hold: p.hold, act: r2(p.act), slip: p.slip, mv: p.mv, using: p.using ? 1 : 0 })),
      customers: s.customers.map(c => ({ id: c.id, x: r2(c.x), z: r2(c.z), ry: r2(c.ry), st: c.st, want: c.want, pat: r2(c.pat), scan: r2(c.scan), calm: r2(c.calm), look: c.look, n: c.n, ar: c.ar, mood: c.mood, at: r2(c.angryT) })),
      items: s.items,
      spills: s.spills,
    };
  }
}
