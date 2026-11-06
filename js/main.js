// App flow: menus, lobby, host/client sessions, local player movement, HUD.
import { Renderer3D } from './render.js';
import { Input } from './input.js';
import { Game } from './game.js';
import { createHost, createClient } from './net.js';
import { ROLES, ROLE_ORDER, ITEMS, CFG, SLOT_COLORS, moveCircle } from './world.js';
import { grabTarget, useTarget, nearComputer } from './rules.js';
import * as audio from './audio.js';

const $ = s => document.querySelector(s);
const show = (el, on = true) => el.classList.toggle('hidden', !on);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const R = new Renderer3D($('#view'));
const input = new Input(document.body);

const S = {
  mode: null, net: null, myId: null, code: '', name: '',
  lobby: { players: [], inGame: false },
  phase: 'title', game: null, view: null, me: null,
  sendT: 0, hintT: 0, lastHostMsg: 0, lastSeen: new Map(), pendingEv: [], timers: [],
};

// ------------------------------------------------------------------ name / url
try { S.name = localStorage.getItem('mm-name') || ''; } catch {}
if (!S.name) S.name = ['Ali', 'Mei', 'Raju', 'Siti', 'Ken', 'Ana', 'Zack', 'Lina'][(Math.random() * 8) | 0] + ((Math.random() * 90 + 10) | 0);
$('#in-name').value = S.name;
const urlRoom = new URLSearchParams(location.search).get('room');
if (urlRoom) { $('#in-code').value = urlRoom.toUpperCase().slice(0, 4); $('#b-join').classList.add('pulse'); }

function saveName() {
  S.name = ($('#in-name').value || '').trim().slice(0, 12) || S.name;
  $('#in-name').value = S.name;
  try { localStorage.setItem('mm-name', S.name); } catch {}
}

function screen(id) {
  for (const s of document.querySelectorAll('.screen')) show(s, s.id === id);
  const playing = id === null;
  show($('#hud'), playing); show($('#controls'), playing);
  input.enabled = playing;
}

let toastT = null;
function toast(text, ms = 1800) {
  const t = $('#toast');
  t.textContent = text; t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms);
}
function status(el, text, err = false) { el.textContent = text; el.classList.toggle('err', err); }

function goFullscreen() {
  if (!matchMedia('(pointer: coarse)').matches) return;
  const d = document.documentElement;
  try {
    const p = d.requestFullscreen ? d.requestFullscreen({ navigationUI: 'hide' }) : d.webkitRequestFullscreen && d.webkitRequestFullscreen();
    Promise.resolve(p).then(() => window.screen.orientation && window.screen.orientation.lock && window.screen.orientation.lock('landscape').catch(() => {})).catch(() => {});
  } catch {}
}
let wakeLock = null;
async function keepAwake() { try { wakeLock = await navigator.wakeLock.request('screen'); } catch {} }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.phase === 'play') keepAwake(); });

// ------------------------------------------------------------------ messaging
function send(m) {
  if (S.mode === 'host') hostHandle(S.myId, m);
  else if (S.net) S.net.send(m);
}

// ------------------------------------------------------------------ HOST
async function createRoom() {
  saveName(); audio.unlockAudio(); goFullscreen();
  const st = $('#title-status');
  status(st, 'Creating room…');
  $('#b-create').disabled = true;
  try {
    const net = await createHost();
    net.onMsg = (id, m) => hostHandle(id, m);
    net.onLeave = id => hostRemove(id);
    net.onJoin = id => S.lastSeen.set(id, performance.now());
    const code = await net.start();
    Object.assign(S, { mode: 'host', net, myId: 'host', code });
    S.lobby = { players: [{ id: 'host', name: S.name, role: null, slot: 0 }], inGame: false, code };
    S.timers.push(setInterval(hostHeartbeat, 2000));
    status(st, '');
    enterLobby();
  } catch (e) {
    status(st, e.message || 'Could not create room', true);
  }
  $('#b-create').disabled = false;
}

function freeSlot() { for (let i = 0; i < 4; i++) if (!S.lobby.players.some(p => p.slot === i)) return i; return -1; }
function freeRole() { return ROLE_ORDER.find(r => !S.lobby.players.some(p => p.role === r)); }
function broadcastLobby() {
  const m = { t: 'lobby', players: S.lobby.players, inGame: S.lobby.inGame, code: S.code };
  S.net.broadcast(m);
  onLobby(m);
}

function hostHandle(id, m) {
  if (!m || typeof m !== 'object') return;
  if (id !== 'host') S.lastSeen.set(id, performance.now());
  const L = S.lobby, G = S.game;
  const pl = L.players.find(p => p.id === id);
  switch (m.t) {
    case 'hello': {
      if (pl) return;
      const slot = freeSlot();
      if (slot < 0) { S.net.send(id, { t: 'full' }); setTimeout(() => S.net.kick(id), 500); return; }
      const np = { id, name: String(m.name || 'Player').slice(0, 12), role: null, slot };
      L.players.push(np);
      S.net.send(id, { t: 'welcome', id });
      if (L.inGame && G) {
        np.role = freeRole() || ROLE_ORDER[slot];
        G.addPlayer(np);
        S.net.send(id, { t: 'start' });
      }
      broadcastLobby();
      toast(np.name + ' joined!');
      break;
    }
    case 'role':
      if (!pl || L.inGame) return;
      if (m.role === null || (ROLES[m.role] && !L.players.some(p => p.role === m.role && p.id !== id))) { pl.role = m.role; broadcastLobby(); }
      break;
    case 'in': if (G) G.setPos(id, m); break;
    case 'grab': if (G) { if (m.x !== undefined) G.setPos(id, m); G.grab(id); } break;
    case 'use': if (G) { if (m.x !== undefined) G.setPos(id, m); G.setUse(id, m.on); } break;
    case 'order': if (G) G.order(id, m.item | 0); break;
    case 'ping': break;
  }
}

function hostRemove(id) {
  const L = S.lobby, p = L.players.find(p => p.id === id);
  S.lastSeen.delete(id);
  if (!p) return;
  L.players = L.players.filter(q => q !== p);
  if (S.game) S.game.removePlayer(id);
  broadcastLobby();
  toast(p.name + ' left');
}

function hostHeartbeat() {
  const now = performance.now();
  for (const [id, t] of S.lastSeen) if (now - t > 15000) { S.net.kick(id); hostRemove(id); }
  if (!S.lobby.inGame) broadcastLobby();
}

function hostStart() {
  const L = S.lobby;
  for (const p of L.players) if (!p.role) p.role = freeRole();
  S.game = new Game(L.players);
  L.inGame = true;
  broadcastLobby();
  S.net.broadcast({ t: 'start' });
  S.pendingEv = [];
  S.tickN = 0; S.lastTick = performance.now();
  clearInterval(S.simTimer);
  S.simTimer = setInterval(hostTick, 1000 / 30);
  onStart();
}

function hostTick() {
  const G = S.game; if (!G) return;
  const now = performance.now();
  const dt = Math.min(0.25, (now - S.lastTick) / 1000); S.lastTick = now;
  if (S.me && S.phase === 'play') G.setPos(S.myId, meMsg());
  G.update(dt);
  const evs = G.events.splice(0);
  handleEvents(evs);
  S.pendingEv.push(...evs);
  S.view = G.snapshot();
  if (++S.tickN % 2 === 0) { S.net.broadcast({ ...S.view, ev: S.pendingEv }); S.pendingEv = []; }
  if (G.state.ph === 'end' && !S.ended) {
    S.ended = true;
    S.net.broadcast({ ...S.view, ev: S.pendingEv }); S.pendingEv = [];
    S.net.broadcast({ t: 'end', results: G.results });
    clearInterval(S.simTimer);
    onEnd(G.results);
  }
}

function hostAgain() {
  S.game = null; S.lobby.inGame = false; S.view = null;
  S.net.broadcast({ t: 'tolobby' });
  broadcastLobby();
  enterLobby();
}

// ------------------------------------------------------------------ CLIENT
async function joinRoom() {
  saveName(); audio.unlockAudio();
  const code = ($('#in-code').value || '').trim().toUpperCase();
  const st = $('#title-status');
  if (code.length !== 4) { status(st, 'Enter the 4-letter room code', true); return; }
  goFullscreen();
  status(st, 'Joining room ' + code + '…');
  $('#b-join').disabled = true;
  try {
    const net = await createClient();
    net.onMsg = m => clientMsg(m);
    net.onClose = reason => disconnected(reason);
    const id = await net.join(code);
    Object.assign(S, { mode: 'client', net, myId: id, code });
    S.lastHostMsg = performance.now();
    net.send({ t: 'hello', name: S.name });
    S.timers.push(setInterval(() => {
      net.send({ t: 'ping' });
      if (performance.now() - S.lastHostMsg > 15000) disconnected('Lost connection to host');
    }, 2000));
    status(st, '');
    S.lobby = { players: [], inGame: false, code };
    enterLobby();
  } catch (e) {
    status(st, e.message || 'Could not join', true);
  }
  $('#b-join').disabled = false;
}

function clientMsg(m) {
  S.lastHostMsg = performance.now();
  switch (m.t) {
    case 'lobby': onLobby(m); break;
    case 'start': S.ended = false; onStart(); break;
    case 's': S.view = m; if (m.ev) handleEvents(m.ev); break;
    case 'end': onEnd(m.results); break;
    case 'tolobby': S.view = null; enterLobby(); break;
    case 'full': disconnected('That room is full (4 players max)'); break;
  }
}

function disconnected(reason) {
  if (S.mode !== 'client') return;
  leave();
  status($('#title-status'), reason || 'Disconnected', true);
}

function leave() {
  for (const t of S.timers) clearInterval(t);
  clearInterval(S.simTimer);
  if (S.net) S.net.close();
  Object.assign(S, { mode: null, net: null, game: null, view: null, me: null, timers: [], phase: 'title', ended: false });
  S.lastSeen.clear();
  audio.stopMusic();
  R.clearDynamic();
  screen('scr-title');
}

// ------------------------------------------------------------------ LOBBY UI
function enterLobby() {
  S.phase = 'lobby';
  R.clearDynamic(); S.me = null;
  audio.stopMusic();
  screen('scr-lobby');
  $('#l-code').textContent = S.code;
  renderLobby();
}

function onLobby(m) {
  S.lobby = { ...S.lobby, ...m };
  if (S.phase === 'lobby') renderLobby();
}

function renderLobby() {
  const L = S.lobby;
  const mine = L.players.find(p => p.id === S.myId);
  $('#role-grid').innerHTML = ROLE_ORDER.map(r => {
    const R0 = ROLES[r];
    const who = L.players.find(p => p.role === r);
    const isMine = who && who.id === S.myId;
    return `<button class="role-card ${who ? 'taken' : ''} ${isMine ? 'mine' : ''}" data-role="${r}" style="--rc:${R0.color}">
      <div class="r-emoji">${R0.emoji}</div><div class="r-name">${R0.name}</div><div class="r-desc">${R0.short}</div>
      <div class="r-who">${who ? `<span class="dot" style="background:${SLOT_COLORS[who.slot]}"></span>${esc(who.name)}${isMine ? ' (you)' : ''}` : 'Tap to pick'}</div></button>`;
  }).join('');
  $('#l-players').innerHTML = `<div class="pcount">Players ${L.players.length}/4</div>` + L.players.map(p =>
    `<span class="pchip"><span class="dot" style="background:${SLOT_COLORS[p.slot]}"></span>${esc(p.name)}${p.id === 'host' ? ' 👑' : ''}${p.id === S.myId ? ' (you)' : ''}</span>`).join('');
  show($('#b-start'), S.mode === 'host');
  show($('#l-wait'), S.mode !== 'host');
  $('#l-wait').textContent = L.inGame ? 'Game in progress — joining…' : 'Waiting for the host to start the shift…';
  $('#l-note').textContent = L.players.length < 4 ? 'Fewer than 4 players? Jobs nobody picked can be done by anyone!' : 'Full team! Each job can only be done by its owner.';
  void mine;
}

$('#role-grid').addEventListener('click', e => {
  const b = e.target.closest('.role-card'); if (!b) return;
  const role = b.dataset.role;
  const mine = S.lobby.players.find(p => p.id === S.myId);
  send({ t: 'role', role: mine && mine.role === role ? null : role });
});

// ------------------------------------------------------------------ GAME
function onStart() {
  S.phase = 'play'; S.me = null; S.ended = false;
  if (S.mode === 'client') S.view = null;
  R.clearDynamic();
  screen(null);
  audio.unlockAudio(); audio.sfx.start(); audio.startMusic();
  keepAwake();
  S.lastSec = null;
  $('#order-panel').classList.add('hidden');
}

function onEnd(res) {
  S.phase = 'results';
  input.setUse(false, 'touch'); input.setUse(false, 'key');
  audio.stopMusic(); audio.sfx.end();
  screen('scr-results');
  $('#r-stars').innerHTML = [0, 1, 2].map(i => `<span class="${i < res.stars ? 'on' : ''}" style="animation-delay:${0.3 + i * 0.35}s">★</span>`).join('');
  const msg = ['Rough shift… try again!', 'Not bad, team!', 'Great teamwork!', 'Legendary mini mart!'][res.stars];
  $('#r-stats').innerHTML = `<div class="r-msg">${msg}</div>
    <div class="r-score">$${res.score}</div>
    <div class="r-grid"><div>💰 Safe<b>$${res.bank}</b></div><div>💵 Register<b>$${res.reg}</b></div>
    <div>😊 Served<b>${res.srv}</b></div><div>😠 Lost<b>${res.lost}</b></div></div>
    <div class="r-goal">Stars at $${res.goal.join(' / $')}</div>`;
  show($('#b-again'), S.mode === 'host');
  show($('#r-wait'), S.mode !== 'host');
}

function meMsg() {
  const m = S.me;
  return { t: 'in', x: Math.round(m.x * 100) / 100, z: Math.round(m.z * 100) / 100, ry: Math.round(m.ry * 100) / 100, slip: m.slipT > 0 ? 1 : 0, mv: m.moving ? 1 : 0 };
}

input.onGrab = () => { if (S.phase === 'play' && S.me) send({ ...meMsg(), t: 'grab' }); };
input.onUseChange = on => { if (S.phase === 'play' && S.me) send({ ...meMsg(), t: 'use', on }); };

function lerpAngle(a, b, k) {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * k;
}

function updateMe(dt) {
  const view = S.view; if (!view) return null;
  const p = view.players.find(p => p.id === S.myId); if (!p) return null;
  if (!S.me) S.me = { x: p.x, z: p.z, ry: p.ry, vx: 0, vz: 0, slipT: 0, dashT: 0, dashCd: 0, moving: false, lastSpill: null };
  const me = S.me;
  const inp = view.ph === 'play' ? input.read() : { x: 0, z: 0 };
  const speed = p.hold ? CFG.carrySpeed : CFG.speed;
  me.dashCd -= dt;
  if (me.slipT > 0) {
    me.slipT -= dt;
    const f = Math.exp(-dt * 1.4); me.vx *= f; me.vz *= f;
    me.ry += dt * 15;
  } else if (me.dashT > 0) {
    me.dashT -= dt;
  } else if (input.dashQueued && me.dashCd <= 0 && view.ph === 'play') {
    me.dashT = 0.16; me.dashCd = 0.6;
    me.vx = Math.sin(me.ry) * 12; me.vz = Math.cos(me.ry) * 12;
  } else {
    const a = 1 - Math.exp(-dt * 18);
    me.vx += (inp.x * speed - me.vx) * a; me.vz += (inp.z * speed - me.vz) * a;
  }
  input.dashQueued = false;
  const sp = Math.hypot(me.vx, me.vz);
  if (me.slipT <= 0 && sp > 0.3) me.ry = lerpAngle(me.ry, Math.atan2(me.vx, me.vz), 1 - Math.exp(-dt * 20));
  if (p.role !== 'cleaner' && me.slipT <= 0) {
    const spill = view.spills.find(s => Math.hypot(s.x - me.x, s.z - me.z) < 0.6);
    if (spill && spill.id !== me.lastSpill && sp > 2) {
      me.slipT = 0.8; const k = 6.5 / sp; me.vx *= k; me.vz *= k; me.lastSpill = spill.id;
      audio.sfx.slip(); toast('Whoa! Slippery! 💦', 900);
    }
    if (!spill) me.lastSpill = null;
  }
  const np = moveCircle(me.x, me.z, me.vx * dt, me.vz * dt, CFG.radius);
  me.x = np.x; me.z = np.z;
  me.moving = sp > 0.5;
  return p;
}

function handleEvents(evs) {
  for (const e of evs) {
    if (e.to && e.to !== S.myId) continue;
    switch (e.e) {
      case 'coin': R.floatText('+$' + e.v, e.x, e.z); e.big ? audio.sfx.bank() : audio.sfx.coin(); break;
      case 'cashup': audio.sfx.pick(); break;
      case 'lost': R.floatText('-$' + Math.abs(e.v), e.x, e.z, '#ff6b6b'); audio.sfx.lost(); toast('A customer stormed out! 😠'); break;
      case 'order': R.floatText('-$' + Math.abs(e.v), e.x, e.z, '#ff9f43'); audio.sfx.order(); break;
      case 'deliver': R.floatText('+' + CFG.orderCrates + ' ' + ITEMS[e.item].emoji, e.x, e.z, '#7bed9f', 2.4); audio.sfx.deliver(); break;
      case 'spill': audio.sfx.spill(); R.floatText('💦', e.x, e.z, '#74b9ff', 1.0); break;
      case 'clean': audio.sfx.clean(); R.floatText('✨', e.x, e.z, '#fff', 1.0); break;
      case 'angry': audio.sfx.angry(); break;
      case 'calm': audio.sfx.calm(); R.floatText('😌', e.x, e.z, '#fff', 2.2); break;
      case 'stock': audio.sfx.stock(); break;
      case 'pick': audio.sfx.pick(); break;
      case 'drop': case 'bin': audio.sfx.drop(); break;
      case 'door': audio.sfx.door(); break;
      case 'msg': toast(e.text); audio.sfx.deny(); break;
    }
  }
}

// ------------------------------------------------------------------ HUD
const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
function buildOrderPanel() {
  $('#order-items').innerHTML = ITEMS.map((it, i) =>
    `<button class="ord" data-i="${i}"><span class="e">${it.emoji}</span><span class="n">${it.name}</span><span class="c">$${CFG.orderCost}</span><span class="s" id="ord-s${i}"></span></button>`).join('');
  $('#order-items').addEventListener('pointerdown', e => {
    const b = e.target.closest('.ord'); if (!b) return;
    e.preventDefault();
    send({ t: 'order', item: +b.dataset.i });
  });
}
buildOrderPanel();

function updateHud(p) {
  const v = S.view; if (!v) return;
  const left = Math.max(0, v.dur - v.tm);
  $('#h-time').textContent = fmt(Math.ceil(left));
  $('#h-time').parentElement.classList.toggle('warn', left < 30);
  const sec = Math.ceil(left);
  if (left < 10 && sec !== S.lastSec && v.ph === 'play') audio.sfx.tick();
  S.lastSec = sec;
  $('#h-bank').textContent = '$' + v.bank;
  $('#h-bank').classList.toggle('neg', v.bank < 0);
  $('#h-clean').textContent = v.clean + '%';
  $('#h-clean').parentElement.classList.toggle('warn', v.clean < 60);
  $('#h-srv').textContent = v.srv; $('#h-lost').textContent = v.lost;
  const score = v.bank + v.reg, top = v.goal[2];
  $('#h-goalfill').style.width = Math.max(0, Math.min(100, score / top * 100)) + '%';
  $('#h-score').textContent = '$' + score;
  document.querySelectorAll('#h-goal .star').forEach((s, i) => { s.style.left = (v.goal[i] / top * 100) + '%'; s.classList.toggle('on', score >= v.goal[i]); });
  $('#stock-row').innerHTML = '📦 ' + ITEMS.map((it, i) => {
    const inc = v.dl.filter(d => d.item === i).length;
    return `<span class="${v.storage[i] === 0 ? 'out' : ''}">${it.emoji}${v.storage[i]}${inc ? '<i>+' + inc * CFG.orderCrates + '</i>' : ''}</span>`;
  }).join('');
  if (p) {
    const role = ROLES[p.role];
    const key = p.role + p.slot;
    if (S.badgeKey !== key) {
      S.badgeKey = key;
      $('#role-badge').innerHTML = `<span class="dot" style="background:${SLOT_COLORS[p.slot]}"></span>${role.emoji} <b>${role.name}</b> <span class="rb-tip">${role.short}</span>`;
      $('#role-badge').style.setProperty('--rc', role.color);
    }
  }
}

function updateHints(p, dt) {
  S.hintT -= dt;
  if (S.hintT > 0 || !p || !S.me) return;
  S.hintT = 0.1;
  const v = S.view;
  const pp = { ...p, x: S.me.x, z: S.me.z, ry: S.me.ry };
  const g = v.ph === 'play' ? grabTarget(v, pp) : null;
  const u = v.ph === 'play' ? useTarget(v, pp) : null;
  $('#grab-lbl').textContent = g ? (g.a === 'deny' ? '🚫' : g.label) : '';
  $('#use-lbl').textContent = u && u.a !== 'computer' ? (u.a === 'deny' ? '🚫' : u.label) : '';
  $('#btn-grab').classList.toggle('ready', !!g && g.a !== 'deny');
  $('#btn-use').classList.toggle('ready', !!u && u.a !== 'deny' && u.a !== 'computer');
  const hint = (u && u.a === 'deny') ? u.label : (g && g.a === 'deny') ? g.label : '';
  $('#hint').textContent = hint; show($('#hint'), !!hint);
  R.setMarker(u && u.a !== 'computer' ? u : g);
  const nc = v.ph === 'play' && nearComputer(v, pp);
  show($('#order-panel'), nc);
  if (nc) {
    for (let i = 0; i < 4; i++) {
      const inc = v.dl.filter(d => d.item === i).length * CFG.orderCrates;
      $('#ord-s' + i).textContent = `in stock ${v.storage[i]}${inc ? ' +' + inc : ''}`;
    }
    $('#order-items').classList.toggle('poor', v.bank < CFG.orderCost);
  }
}

// ------------------------------------------------------------------ main loop
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  let p = null;
  if (S.phase === 'play') {
    p = updateMe(dt);
    if (S.me) {
      S.sendT -= dt;
      if (S.mode === 'client' && S.sendT <= 0) { S.sendT = 0.05; send(meMsg()); }
      if (S.mode === 'host' && S.game) S.game.setPos(S.myId, meMsg());
    }
    updateHud(p);
    updateHints(p, dt);
  } else R.setMarker(null);
  R.sync(S.phase === 'play' || S.phase === 'results' ? S.view : null, dt, S.myId, S.phase === 'play' ? S.me : null);
  R.update(dt);
  R.render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ------------------------------------------------------------------ buttons
$('#b-create').onclick = createRoom;
$('#b-join').onclick = joinRoom;
$('#in-code').addEventListener('keydown', e => { if (e.key === 'Enter') joinRoom(); });
$('#in-code').addEventListener('input', e => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
$('#b-how').onclick = () => screen('scr-how');
$('#b-how-back').onclick = () => screen(S.mode ? 'scr-lobby' : 'scr-title');
$('#b-lobby-how').onclick = () => screen('scr-how');
$('#b-start').onclick = () => { if (S.mode === 'host') hostStart(); };
$('#b-leave').onclick = leave;
$('#b-quit').onclick = leave;
$('#b-again').onclick = () => { if (S.mode === 'host') hostAgain(); };
$('#b-share').onclick = async () => {
  const url = location.origin + location.pathname + '?room=' + S.code;
  const text = `Join my Mini Mart Mayhem shift! Room code: ${S.code}`;
  try {
    if (navigator.share) await navigator.share({ title: 'Mini Mart Mayhem', text, url });
    else { await navigator.clipboard.writeText(url); toast('Invite link copied!'); }
  } catch {}
};
$('#btn-mute').textContent = audio.isMuted() ? '🔇' : '🔊';
$('#btn-mute').onclick = () => { $('#btn-mute').textContent = audio.toggleMute() ? '🔇' : '🔊'; };
document.addEventListener('contextmenu', e => e.preventDefault());
document.addEventListener('pointerdown', () => audio.unlockAudio(), { once: true });
window.addEventListener('beforeunload', () => { if (S.net) S.net.close(); });

screen('scr-title');
// debug/testing hooks
window.__mm = { S, R };
