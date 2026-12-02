// Host-authoritative game simulation. Only the host runs this.
import { CFG, ITEMS, ROLES, QUEUES, DOOR, MOP_HOME, SHELF_OF, STATIONS, findPath, randomShopPoint, resolve, setLayout } from './world.js';
import { grabTarget, useTarget, reach, nearComputer } from './rules.js';
import { LEVELS, THEMES } from './levels.js';

const r2 = v => Math.round(v * 100) / 100;
const PLAYER_MULT = [1.7, 1.7, 1.35, 1.12, 1.0];
const INTRO = 4;
export const PINGS = ['help', 'crates', 'cash', 'spill', 'thief', 'ok'];
const newStats = () => ({ srv: 0, stock: 0, clean: 0, bank: 0, calm: 0, catch: 0, pass: 0, trash: 0, crates: 0, dust: 0, bags: 0, exp: 0, unpack: 0 });

export class Game {
  constructor(lobbyPlayers, levelIdx = 0) {
    this.L = LEVELS[levelIdx] || LEVELS[0];
    setLayout(this.L.layout);
    const n = Math.max(1, lobbyPlayers.length);
    this.mult = PLAYER_MULT[Math.min(4, n)];
    this.nid = 1;
    this.events = [];
    this.custTimer = 1.5;
    this.spillTimer = 10 + Math.random() * 6;
    this.dustTimer = (22 + Math.random() * 10) / Math.max(0.01, this.L.dust || 0);
    this.expTimer = (30 + Math.random() * 10) / Math.max(0.01, this.L.expire || 0);
    this.bestCombo = 0;
    this.state = {
      ph: 'intro', introT: INTRO, tm: 0, dur: this.L.dur, lvl: levelIdx,
      bank: CFG.startBank, reg: 0, regs: [0, 0], regCap: this.L.regCap, bin: 0,
      dust: [0, 0, 0, 0], exp: [0, 0, 0, 0], dock: [], srv: 0, lost: 0, clean: 100, combo: 0,
      goal: this.computeGoals(n),
      shelves: [0, 1, 2, 3].map(() => CFG.startShelf),
      storage: [0, 1, 2, 3].map(() => this.L.startStorage),
      dl: [], qs: [[], []], rush: 0,
      players: [], customers: [], items: [], spills: [],
    };
    for (const lp of lobbyPlayers) this.addPlayer(lp);
    this.state.items.push({ id: this.nid++, k: 'mop', x: MOP_HOME.x, z: MOP_HOME.z });
  }

  // Star targets: estimate what a perfect team could earn (customer flow, capped by how fast one
  // cashier can scan), then ask for a share of it. Smaller teams get gentler targets.
  computeGoals(nPlayers) {
    const L = this.L;
    let t = 0, n = 0;
    while (t < L.dur - 8) {
      const prog = t / L.dur;
      let iv = (L.rate[0] + (L.rate[1] - L.rate[0]) * prog) * this.mult;
      if (L.rush.some(([f, len]) => t >= f * L.dur && t < f * L.dur + len)) iv *= 0.4;
      t += iv; n++;
    }
    const e = (L.extra[0] + L.extra[1]) / 2;
    const items = 1 + e + e * 0.45;
    const served = Math.min(n * (1 - L.thief), 1.3 * (L.dur - 10) / (1.6 + 0.45 * items));
    const ideal = 20 + served * items * 4 * 1.3 * (1 + L.vip);
    const team = [0.55, 0.55, 0.68, 0.8, 0.88][Math.min(4, nPlayers)];
    return [0.4, 0.62, 0.82].map(f => Math.max(15, Math.round(ideal * team * f / 5) * 5));
  }

  ev(e) { this.events.push(e); }
  player(id) { return this.state.players.find(p => p.id === id); }

  addPlayer(lp) {
    const sp = ROLES[lp.role].spawn;
    const pos = resolve(sp.x + (Math.random() - 0.5) * 0.4, sp.z + (Math.random() - 0.5) * 0.4, CFG.radius);
    this.state.players.push({
      id: lp.id, name: lp.name, role: lp.role, slot: lp.slot,
      x: pos.x, z: pos.z, ry: 0, hold: null, act: 0, using: false, useKey: null, slip: 0, mv: 0,
      ping: null, pingT: 0, pingCd: 0, st: newStats(),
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

  ping(id, k) {
    const p = this.player(id);
    if (!p || !PINGS.includes(k) || p.pingCd > 0) return;
    p.ping = k; p.pingT = 3; p.pingCd = 1;
    this.ev({ e: 'ping', id, k, name: p.name, role: p.role, x: p.x, z: p.z });
  }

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
        s.bank += p.hold.amt; p.st.bank += p.hold.amt;
        this.ev({ e: 'coin', x: t.x, z: t.z, v: p.hold.amt, big: 1 });
        p.hold = null; break;
      case 'bin':
        p.hold = null; p.st.trash++; s.bin++;
        this.ev({ e: 'bin', x: t.x, z: t.z, full: s.bin >= CFG.binMax ? 1 : 0 }); break;
      case 'dump':
        p.hold = null; p.st.bags++; this.ev({ e: 'dump', x: t.x, z: t.z }); break;
      case 'return':
        s.storage[p.hold.item] = Math.min(CFG.storageMax, s.storage[p.hold.item] + 1);
        p.hold = null; this.ev({ e: 'drop', x: t.x, z: t.z }); break;
      case 'pass': {
        const q = this.player(t.id);
        if (!q || q.hold) return;
        q.hold = p.hold; p.hold = null; p.st.pass++;
        this.ev({ e: 'pass', x: q.x, z: q.z, from: p.name, to: q.id });
        break;
      }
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
        s.storage[t.item]--; p.hold = { k: 'crate', item: t.item }; p.st.crates++;
        this.ev({ e: 'pick', x: p.x, z: p.z }); break;
      case 'cash':
        if (!(s.regs[t.ri] > 0)) return;
        p.hold = { k: 'cash', amt: s.regs[t.ri] }; s.regs[t.ri] = 0; this.sumReg();
        this.ev({ e: 'cashup', x: t.x, z: t.z }); break;
    }
  }

  order(id, item) {
    const s = this.state, p = this.player(id);
    if (!p || s.ph !== 'play' || !(item >= 0 && item < 4)) return;
    if (!nearComputer(s, p)) return;
    if (s.bank < CFG.orderCost) { this.ev({ e: 'msg', to: id, text: 'Not enough money in the safe!' }); return; }
    const pending = (s.dl.filter(d => d.item === item).length + s.dock.filter(i => i === item).length) * CFG.orderCrates;
    if (s.storage[item] + pending >= CFG.storageMax) { this.ev({ e: 'msg', to: id, text: 'Storage is full of ' + ITEMS[item].name }); return; }
    s.bank -= CFG.orderCost;
    s.dl.push({ item, t: this.L.delivery });
    this.ev({ e: 'order', x: p.x, z: p.z, v: -CFG.orderCost, item, name: p.name });
  }

  // ---------------- simulation ----------------
  update(dt) {
    const s = this.state, L = this.L;
    for (const p of s.players) { p.pingT = Math.max(0, p.pingT - dt); p.pingCd -= dt; if (p.pingT <= 0) p.ping = null; }
    if (s.ph === 'intro') {
      s.introT -= dt;
      if (s.introT <= 0) { s.ph = 'play'; s.introT = 0; this.ev({ e: 'go' }); }
      return;
    }
    if (s.ph !== 'play') return;
    s.tm += dt;
    const prog = Math.min(1, s.tm / s.dur);
    if (s.tm >= s.dur) { this.finish(); return; }

    // rush hour
    const rushing = L.rush.some(([f, len]) => s.tm >= f * s.dur && s.tm < f * s.dur + len);
    if (rushing && !s.rush) this.ev({ e: 'rush' });
    s.rush = rushing ? 1 : 0;

    // deliveries: the truck drops them at the dock, the Mart Worker unpacks them into storage
    for (const d of s.dl) {
      d.t -= dt;
      if (d.t <= 0) {
        s.dock.push(d.item);
        const dock = STATIONS.find(st => st.type === 'dock');
        this.ev({ e: 'deliver', item: d.item, x: dock.cx, z: dock.cz });
      }
    }
    s.dl = s.dl.filter(d => d.t > 0);

    // shelves gather dust (Cleaner wipes them)
    if (L.dust > 0) {
      this.dustTimer -= dt;
      if (this.dustTimer <= 0) {
        this.dustTimer = (24 - 6 * prog) * (0.8 + Math.random() * 0.4) * (this.mult > 1.3 ? 1.3 : 1) / L.dust;
        const clean = [0, 1, 2, 3].filter(i => !s.dust[i]);
        if (clean.length && s.dust.filter(Boolean).length < 2) {
          const i = clean[(Math.random() * clean.length) | 0];
          s.dust[i] = 1;
          this.ev({ e: 'dusty', item: i, x: SHELF_OF[i].cx, z: SHELF_OF[i].cz });
        }
      }
    }
    // fruit and bread go off (Mart Worker clears them)
    if (L.expire > 0) {
      this.expTimer -= dt;
      if (this.expTimer <= 0) {
        this.expTimer = (34 - 8 * prog) * (0.8 + Math.random() * 0.4) * (this.mult > 1.3 ? 1.3 : 1) / L.expire;
        const fresh = [2, 3].filter(i => !s.exp[i] && s.shelves[i] > 0);
        if (fresh.length) {
          const i = fresh[(Math.random() * fresh.length) | 0];
          s.exp[i] = 1;
          this.ev({ e: 'expired', item: i, x: SHELF_OF[i].cx, z: SHELF_OF[i].cz });
        }
      }
    }

    // customers arrive
    this.custTimer -= dt;
    if (this.custTimer <= 0) {
      this.custTimer = (L.rate[0] + (L.rate[1] - L.rate[0]) * prog) * this.mult * (0.75 + Math.random() * 0.5) * (rushing ? 0.4 : 1);
      if (s.customers.length < CFG.maxCustomers + (rushing ? 2 : 0) && s.tm < s.dur - 8) this.spawnCustomer(prog);
    }

    // random spills
    if (L.spills > 0) {
      this.spillTimer -= dt;
      if (this.spillTimer <= 0) {
        this.spillTimer = (17 - 6 * prog) * (0.8 + Math.random() * 0.4) * (this.mult > 1.3 ? 1.25 : 1) / L.spills;
        if (s.spills.length < 6) {
          const walkers = s.customers.filter(c => c.st === 'walk' && c.x > -4);
          let src;
          if (THEMES[L.theme].rain && Math.random() < 0.5) src = { x: DOOR.x + (Math.random() - 0.5) * 4, z: 4.2 + Math.random() * 1.8 };
          else src = walkers.length && Math.random() < 0.6 ? walkers[(Math.random() * walkers.length) | 0] : randomShopPoint();
          this.addSpill(src.x, src.z);
        }
      }
    }

    this.updatePlayers(dt);
    for (const c of s.customers) this.updateCustomer(c, dt, prog);
    s.customers = s.customers.filter(c => c.st !== 'gone');

    const trash = s.items.filter(i => i.k === 'trash' || i.k === 'bag').length;
    s.clean = Math.max(0, 100 - s.spills.length * 12 - trash * 7 - s.dust.filter(Boolean).length * 8 - (s.bin >= CFG.binMax ? 5 : 0));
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
      p.hold = null; p.st.stock++;
      this.ev({ e: 'stock', x: t.x, z: t.z });
    } else if (t.a === 'clean') {
      s.spills = s.spills.filter(sp => sp !== obj);
      p.st.clean++;
      this.ev({ e: 'clean', x: obj.x, z: obj.z });
    } else if (t.a === 'unpack') {
      const item = s.dock.shift();
      if (item === undefined) return;
      s.storage[item] = Math.min(CFG.storageMax, s.storage[item] + CFG.orderCrates);
      p.st.unpack++;
      const pile = STATIONS.find(st => st.type === 'pile' && st.item === item);
      this.ev({ e: 'unpack', item, x: pile.cx, z: pile.cz });
    } else if (t.a === 'bag') {
      if (!s.bin || p.hold) return;
      s.bin = 0; p.hold = { k: 'bag' };
      this.ev({ e: 'pick', x: t.x, z: t.z });
    } else if (t.a === 'dust') {
      s.dust[t.item] = 0; p.st.dust++;
      this.ev({ e: 'clean', x: t.x, z: t.z });
    } else if (t.a === 'expire') {
      if (!s.exp[t.item] || p.hold) return;
      s.exp[t.item] = 0; s.shelves[t.item] = Math.max(0, s.shelves[t.item] - 2);
      p.hold = { k: 'trash' }; p.st.exp++;
      this.ev({ e: 'fresh', x: t.x, z: t.z });
    } else if (t.a === 'scan') {
      p.st.srv++;
      this.pay(obj);
    } else if (t.a === 'calm') {
      const c = obj;
      c.pat = 0.7; c.calm = 0; p.st.calm++;
      this.ev({ e: 'calm', x: c.x, z: c.z });
      if (c.prev === 'wait') { c.li++; c.want = -1; this.nextGoal(c); }
      else c.st = c.prev || 'queue';
    }
  }

  pay(c) {
    const s = this.state;
    let amount = c.bought.reduce((a, i) => a + ITEMS[i].price, 0);
    if (c.vip) amount *= 2;
    s.combo++;
    this.bestCombo = Math.max(this.bestCombo, s.combo);
    const comboMult = 1 + 0.1 * Math.min(s.combo, 10);
    const tip = Math.round(amount * (0.1 + 0.4 * c.pat) * (s.clean / 100) * comboMult);
    const lane = c.lane || 0;
    s.regs[lane] += amount + tip; this.sumReg();
    s.srv++;
    this.ev({ e: 'coin', x: QUEUES[lane][0][0], z: QUEUES[lane][0][1], v: amount + tip, combo: s.combo >= 3 ? s.combo : 0 });
    s.qs[lane] = s.qs[lane].filter(id => id !== c.id);
    c.mood = 'happy'; c.scan = 0;
    if (Math.random() < 0.2 * this.L.trash) this.dropTrash(c.x - 1.3, c.z + 0.6 + Math.random());
    this.walkTo(c, DOOR.x, DOOR.z, 'exit');
  }

  sumReg() { const s = this.state; s.reg = s.regs[0] + s.regs[1]; }

  breakCombo() {
    const s = this.state;
    if (s.combo >= 3) this.ev({ e: 'combobreak' });
    s.combo = 0;
  }

  dropTrash(x, z) {
    const s = this.state;
    if (s.items.filter(i => i.k === 'trash').length >= 6) return;
    const pos = resolve(x, z, 0.3);
    if (pos.x < -4.4) return;
    s.items.push({ id: this.nid++, k: 'trash', x: r2(pos.x), z: r2(pos.z) });
  }

  spawnCustomer(prog) {
    const s = this.state, L = this.L;
    const e = L.extra[0] + (L.extra[1] - L.extra[0]) * prog;
    const thief = Math.random() < L.thief && !s.customers.some(c => c.thief && c.st !== 'gone');
    const vip = !thief && Math.random() < L.vip;
    const n = thief ? 1 : 1 + (Math.random() < e ? 1 : 0) + (Math.random() < e * 0.45 ? 1 : 0);
    const kinds = [0, 1, 2, 3].sort(() => Math.random() - 0.5).slice(0, n);
    const c = {
      id: this.nid++, x: DOOR.x, z: DOOR.z, ry: Math.PI, st: 'walk', goal: null, path: [],
      list: kinds, li: 0, bought: [], n: 0, pat: 1, scan: 0, calm: 0,
      look: (Math.random() * 1000) | 0, want: -1, ar: false, mood: '', timer: 0, prev: null, angryT: 0,
      vip, thief, stolen: null,
    };
    if (thief) {
      // thieves go for the fullest shelf
      const best = [0, 1, 2, 3].sort((a, b) => s.shelves[b] - s.shelves[a])[0];
      c.list = [best];
    }
    s.customers.push(c);
    this.ev({ e: 'door', vip });
    this.nextGoal(c);
  }

  walkTo(c, x, z, goal) {
    c.path = findPath(c.x, c.z, x, z);
    c.goal = goal; c.st = goal === 'escape' ? 'flee' : 'walk'; c.ar = false;
  }

  nextGoal(c) {
    const s = this.state;
    if (c.li < c.list.length) {
      const item = c.list[c.li];
      const sh = SHELF_OF[item];
      c.want = c.thief ? -1 : item;
      this.walkTo(c, sh.ax + (Math.random() - 0.5) * 1.8, sh.az, 'shelf');
    } else if (c.n === 0) {
      c.want = -1; c.mood = c.thief ? '' : 'sad';
      this.walkTo(c, DOOR.x, DOOR.z, 'exit');
    } else {
      c.want = -1;
      if (!s.qs.some(q => q.includes(c.id))) {
        // pick the shorter line (Till 1 wins ties)
        c.lane = s.qs[1].length < s.qs[0].length ? 1 : 0;
        s.qs[c.lane].push(c.id);
      }
      this.goQueue(c);
    }
  }

  goQueue(c) {
    const Q = QUEUES[c.lane || 0];
    const idx = this.state.qs[c.lane || 0].indexOf(c.id);
    const sl = Q[Math.min(idx, Q.length - 1)];
    c.slot = idx;
    this.walkTo(c, sl[0], sl[1], 'queue');
  }

  nearMess(c) {
    const s = this.state;
    for (const sp of s.spills) if (Math.hypot(sp.x - c.x, sp.z - c.z) < 1.6) return true;
    for (const it of s.items) if ((it.k === 'trash' || it.k === 'bag') && Math.hypot(it.x - c.x, it.z - c.z) < 1.4) return true;
    return false;
  }

  stepPath(c, speed) {
    let step = speed;
    while (step > 0 && c.path.length) {
      const t = c.path[0];
      const dx = t.x - c.x, dz = t.z - c.z, d = Math.hypot(dx, dz);
      if (d > 0.01) c.ry = Math.atan2(dx, dz);
      if (d <= step) { c.x = t.x; c.z = t.z; step -= d; c.path.shift(); }
      else { c.x += dx / d * step; c.z += dz / d * step; step = 0; }
    }
    return !c.path.length;
  }

  updateCustomer(c, dt, prog) {
    const s = this.state, L = this.L;
    const messy = this.nearMess(c);
    const drain = (c.vip ? 1.6 : 1) / L.patience;
    switch (c.st) {
      case 'walk': {
        const sp = (c.goal === 'exit' ? (c.mood === 'caught' ? 4 : 2.6) : 2.2) * (messy ? 0.6 : 1);
        if (this.stepPath(c, sp * dt)) this.arrive(c);
        if (c.goal !== 'exit' && !c.thief && Math.random() < dt * 0.008 * L.trash) this.dropTrash(c.x, c.z);
        break;
      }
      case 'flee': {
        // a thief running for the door: any teammate who bumps into them catches them
        for (const p of s.players) {
          if (Math.hypot(p.x - c.x, p.z - c.z) < 0.95) { this.catchThief(c, p); return; }
        }
        if (this.stepPath(c, 2.35 * dt)) {
          s.lost++; s.bank -= 8; this.breakCombo();
          this.ev({ e: 'escaped', x: c.x, z: c.z, v: -8 });
          c.st = 'gone';
        }
        break;
      }
      case 'pick':
        c.timer -= dt;
        if (c.timer <= 0) this.tryTake(c);
        break;
      case 'wait':
        c.pat -= dt / 22 * drain * (messy ? 1.5 : 1);
        this.tryTake(c);
        break;
      case 'queue': {
        const idx = s.qs[c.lane || 0].indexOf(c.id);
        if (idx !== c.slot) { this.goQueue(c); break; }
        if (idx > 0 || c.scan <= 0) c.pat -= dt / 60 * drain * (messy ? 1.5 : 1) * (1 + prog * 0.5);
        if (idx === 0) c.ry = Math.PI / 2;
        break;
      }
      case 'angry':
        c.angryT -= dt;
        if (c.angryT <= 0) {
          s.lost++; s.bank -= CFG.lostPenalty * (c.vip ? 2 : 1);
          s.qs = s.qs.map(q => q.filter(id => id !== c.id));
          c.mood = 'mad';
          this.ev({ e: 'lost', x: c.x, z: c.z, v: -CFG.lostPenalty * (c.vip ? 2 : 1) });
          this.walkTo(c, DOOR.x, DOOR.z, 'exit');
        }
        break;
    }
    if (c.pat <= 0 && (c.st === 'wait' || c.st === 'queue')) {
      c.prev = c.st; c.st = 'angry'; c.angryT = 12; c.pat = 0; c.calm = 0; c.scan = 0;
      this.breakCombo();
      this.ev({ e: 'angry', x: c.x, z: c.z });
    }
  }

  catchThief(c, p) {
    const s = this.state;
    if (c.stolen) s.shelves[c.stolen.item] = Math.min(CFG.shelfMax, s.shelves[c.stolen.item] + c.stolen.n);
    s.bank += 5; p.st.catch++;
    c.mood = 'caught'; c.stolen = null;
    this.ev({ e: 'caught', x: c.x, z: c.z, v: 5, name: p.name });
    this.walkTo(c, DOOR.x, DOOR.z, 'exit');
  }

  arrive(c) {
    if (c.goal === 'shelf') {
      c.st = 'pick'; c.timer = c.thief ? 1.1 : 0.6 + Math.random() * 0.5;
      const sh = SHELF_OF[c.list[c.li]];
      c.ry = sh.az < sh.cz ? Math.PI : 0;
    } else if (c.goal === 'queue') {
      const idx = this.state.qs[c.lane || 0].indexOf(c.id);
      if (idx !== c.slot) { this.goQueue(c); return; }
      c.st = 'queue'; c.ar = true;
    } else if (c.goal === 'exit') {
      c.st = 'gone';
    }
  }

  tryTake(c) {
    const s = this.state, item = c.list[c.li];
    if (c.thief) {
      const n = Math.min(2, s.shelves[item]);
      if (n <= 0) { c.li++; this.nextGoal(c); return; }
      s.shelves[item] -= n;
      c.stolen = { item, n };
      this.ev({ e: 'theft', x: c.x, z: c.z, item });
      this.walkTo(c, DOOR.x, DOOR.z, 'escape');
      return;
    }
    if (s.shelves[item] > 0 && !s.exp[item]) {
      s.shelves[item]--; c.bought.push(item); c.n++; c.li++; c.want = -1;
      c.pat = s.dust[item] ? Math.max(0.05, c.pat - 0.08) : Math.min(1, c.pat + 0.15);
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
    this.results = {
      score, bank: s.bank, reg: s.reg, srv: s.srv, lost: s.lost, stars, goal: s.goal, lvl: s.lvl,
      combo: this.bestCombo,
      players: s.players.map(p => ({ id: p.id, name: p.name, role: p.role, slot: p.slot, st: p.st })),
    };
    this.ev({ e: 'end' });
  }

  snapshot() {
    const s = this.state;
    return {
      t: 's', ph: s.ph, introT: r2(s.introT), tm: r2(s.tm), dur: s.dur, lvl: s.lvl,
      bank: s.bank, reg: s.reg, regs: s.regs, regCap: s.regCap, bin: s.bin, dust: s.dust, exp: s.exp, dock: s.dock, srv: s.srv, lost: s.lost, clean: s.clean, combo: s.combo, rush: s.rush,
      goal: s.goal, shelves: s.shelves, storage: s.storage, qs: s.qs,
      dl: s.dl.map(d => ({ item: d.item, t: r2(d.t) })),
      players: s.players.map(p => ({ id: p.id, name: p.name, role: p.role, slot: p.slot, x: r2(p.x), z: r2(p.z), ry: r2(p.ry), hold: p.hold, act: r2(p.act), slip: p.slip, mv: p.mv, using: p.using ? 1 : 0, ping: p.ping })),
      customers: s.customers.map(c => ({ id: c.id, x: r2(c.x), z: r2(c.z), ry: r2(c.ry), st: c.st, want: c.want, pat: r2(c.pat), scan: r2(c.scan), calm: r2(c.calm), look: c.look, n: c.n, ar: c.ar, mood: c.mood, at: r2(c.angryT), vip: c.vip ? 1 : 0, thief: c.thief ? 1 : 0 })),
      items: s.items,
      spills: s.spills,
    };
  }
}
