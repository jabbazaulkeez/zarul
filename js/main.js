// App flow: menus, lobby, levels, host/client sessions, local player movement, HUD.
import { Renderer3D } from './render.js';
import { Input } from './input.js';
import { Game } from './game.js';
import { createHost, createClient } from './net.js';
import { ROLES, ROLE_ORDER, ITEMS, CFG, SLOT_COLORS, LAYOUTS, moveCircle, setLayout } from './world.js';
import { grabTarget, useTarget, nearComputer, alertsFor } from './rules.js';
import { LEVELS } from './levels.js';
import * as audio from './audio.js';

const $ = s => document.querySelector(s);
const show = (el, on = true) => el.classList.toggle('hidden', !on);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
const isTouch = matchMedia('(pointer: coarse)').matches;
const buzz = ms => { try { navigator.vibrate && navigator.vibrate(ms); } catch {} };

const R = new Renderer3D($('#view'));
const input = new Input(document.body);
R.follow = store.get('mm-follow', isTouch);

const S = {
  mode: null, net: null, myId: null, code: '', name: '',
  lobby: { players: [], inGame: false, lvl: 0, progress: [] },
  phase: 'title', game: null, view: null, me: null, lvl: 0,
  sendT: 0, hintT: 0, lastHostMsg: 0, lastSeen: new Map(), pendingEv: [], timers: [],
};

// ------------------------------------------------------------------ progress (stars per level)
function getProgress() { const p = store.get('mm-progress', []); return Array.isArray(p) ? p : []; }
function saveStars(lvl, stars) {
  const p = getProgress();
  p[lvl] = Math.max(p[lvl] || 0, stars);
  store.set('mm-progress', p);
}
const unlocked = (prog, i) => i === 0 || (prog[i - 1] || 0) >= 1;

// ------------------------------------------------------------------ name / url
S.name = store.get('mm-name', '') || '';
if (!S.name) S.name = ['Ali', 'Mei', 'Raju', 'Siti', 'Ken', 'Ana', 'Zack', 'Lina'][(Math.random() * 8) | 0] + ((Math.random() * 90 + 10) | 0);
$('#in-name').value = S.name;
const urlRoom = new URLSearchParams(location.search).get('room');
if (urlRoom) { $('#in-code').value = urlRoom.toUpperCase().slice(0, 4); $('#b-join').classList.add('pulse'); }

function saveName() {
  S.name = ($('#in-name').value || '').trim().slice(0, 12) || S.name;
  $('#in-name').value = S.name;
  store.set('mm-name', S.name);
}

function screen(id) {
  for (const s of document.querySelectorAll('.screen')) show(s, s.id === id);
  const playing = id === null;
  show($('#hud'), playing); show($('#controls'), playing);
  document.body.classList.toggle('playing', playing);
  if (!playing) { show($('#ping-panel'), false); show($('#intro'), false); }
}

let toastT = null;
function toast(text, ms = 1800, cls = '') {
  const t = $('#toast');
  t.textContent = text; t.className = 'show ' + cls;
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms);
}
function status(el, text, err = false) { el.textContent = text; el.classList.toggle('err', err); }

function goFullscreen() {
  if (!isTouch) return;
  const d = document.documentElement;
  try {
    const p = d.requestFullscreen ? d.requestFullscreen({ navigationUI: 'hide' }) : d.webkitRequestFullscreen && d.webkitRequestFullscreen();
    Promise.resolve(p).then(() => window.screen.orientation && window.screen.orientation.lock && window.screen.orientation.lock('landscape').catch(() => {})).catch(() => {});
  } catch {}
}
async function keepAwake() { try { await navigator.wakeLock.request('screen'); } catch {} }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.phase === 'play') keepAwake(); });

function applyLevel(lvl) {
  S.lvl = lvl;
  setLayout(LEVELS[lvl].layout);
  R.setLevel(lvl);
}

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
    const progress = getProgress();
    let lvl = 0; while (lvl + 1 < LEVELS.length && unlocked(progress, lvl + 1)) lvl++;
    S.lobby = { players: [{ id: 'host', name: S.name, role: null, slot: 0 }], inGame: false, code, lvl, progress };
    S.timers.push(setInterval(hostHeartbeat, 2000));
    status(st, '');
    enterLobby();
  } catch (e) {
    status(st, e.message || 'Could not create room', true);
  }
  $('#b-create').disabled = false;
}

function freeSlot() { for (let i = 0; i < 4; i++) if (!S.lobby.players.some(p => p.slot === i)) return i; return -1; }
function broadcastLobby() {
  const L = S.lobby;
  const m = { t: 'lobby', players: L.players, inGame: L.inGame, code: S.code, lvl: L.lvl, progress: L.progress };
  S.net.broadcast(m);
  onLobby(m);
}

function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; }

// Random jobs every shift — preferring a job you did NOT have last time, so everyone learns every job.
function assignRandomRoles(players) {
  let best = null, bestScore = Infinity;
  for (let k = 0; k < 30; k++) {
    const roles = shuffle(ROLE_ORDER);
    const score = players.reduce((a, p, i) => a + (p.lastRole === roles[i] ? 1 : 0), 0) + Math.random() * 0.5;
    if (score < bestScore) { bestScore = score; best = roles; }
  }
  players.forEach((p, i) => { p.lastRole = best[i]; p.role = best[i]; });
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
        const free = shuffle(ROLE_ORDER.filter(r => !L.players.some(p => p.role === r)));
        np.role = np.lastRole = free[0] || ROLE_ORDER[slot];
        G.addPlayer(np);
        S.net.send(id, { t: 'start', lvl: L.lvl });
      }
      broadcastLobby();
      toast(np.name + ' joined!');
      break;
    }
    case 'in': if (G) G.setPos(id, m); break;
    case 'grab': if (G) { if (m.x !== undefined) G.setPos(id, m); G.grab(id); } break;
    case 'use': if (G) { if (m.x !== undefined) G.setPos(id, m); G.setUse(id, m.on); } break;
    case 'order': if (G) G.order(id, m.item | 0); break;
    case 'qping': if (G) G.ping(id, String(m.k)); break;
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

function hostStart(lvl) {
  const L = S.lobby;
  if (!unlocked(L.progress, lvl)) return;
  L.lvl = lvl;
  assignRandomRoles(L.players);
  applyLevel(lvl);
  S.game = new Game(L.players, lvl);
  L.inGame = true;
  broadcastLobby();
  S.net.broadcast({ t: 'start', lvl });
  S.pendingEv = [];
  S.tickN = 0; S.lastTick = performance.now();
  clearInterval(S.simTimer);
  S.simTimer = setInterval(hostTick, 1000 / 30);
  onStart(lvl);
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
    const L = S.lobby;
    saveStars(G.results.lvl, G.results.stars);
    L.progress = getProgress();
    if (G.results.stars >= 1 && L.lvl + 1 < LEVELS.length) L.lvl++;
    L.inGame = false;
    S.net.broadcast({ t: 'end', results: G.results });
    broadcastLobby();
    clearInterval(S.simTimer);
    onEnd(G.results);
  }
}

function hostToLobby() {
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
    S.lobby = { players: [], inGame: false, code, lvl: 0, progress: [] };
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
    case 'start': S.ended = false; applyLevel(m.lvl | 0); onStart(m.lvl | 0); break;
    case 's': S.view = m; if (m.ev) handleEvents(m.ev); break;
    case 'end': saveStars(m.results.lvl, m.results.stars); onEnd(m.results); break;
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

function levelTags(L) {
  const t = [];
  t.push('🗺️ ' + LAYOUTS[L.layout].name);
  t.push('⏱ ' + Math.floor(L.dur / 60) + ':' + String(L.dur % 60).padStart(2, '0'));
  if (L.spills > 1.5) t.push('💦 Very slippery'); else if (L.spills === 0) t.push('✨ No spills');
  if (L.vip) t.push('👑 VIPs');
  if (L.thief) t.push('🦹 Thieves');
  if (L.rush.length) t.push('🏃 Rush ×' + L.rush.length);
  if (L.regCap < 50) t.push('💵 Till $' + L.regCap);
  if (L.startStorage < 3) t.push('📦 Low stock');
  if (L.theme === 'night') t.push('🌙 Night'); if (L.theme === 'rain') t.push('🌧️ Rain');
  return t;
}

function renderLobby() {
  const L = S.lobby, isHost = S.mode === 'host';
  const prog = L.progress || [];
  $('#level-grid').innerHTML = LEVELS.map((lv, i) => {
    const open = unlocked(prog, i), stars = prog[i] || 0;
    return `<button class="lvl ${i === L.lvl ? 'sel' : ''} ${open ? '' : 'locked'}" data-i="${i}" ${!isHost || !open ? 'tabindex="-1"' : ''}>
      <span class="lv-n">${open ? lv.emoji : '🔒'}</span><span class="lv-num">Day ${i + 1}</span>
      <span class="lv-st">${[0, 1, 2].map(k => `<i class="${k < stars ? 'on' : ''}">★</i>`).join('')}</span></button>`;
  }).join('');
  const lv = LEVELS[L.lvl];
  $('#level-info').innerHTML = `<div class="li-title">${lv.emoji} Day ${L.lvl + 1}: ${esc(lv.name)}</div>
    <div class="li-desc">${esc(lv.desc)}</div><div class="li-tags">${levelTags(lv).map(t => `<span>${t}</span>`).join('')}</div>`;
  const sel = $('#level-grid .sel'); if (sel) sel.scrollIntoView({ block: 'nearest', inline: 'center' });
  $('#l-players').innerHTML = [0, 1, 2, 3].map(slot => {
    const p = L.players.find(q => q.slot === slot);
    return p ? `<span class="pchip" style="--pc:${SLOT_COLORS[slot]}"><span class="dot" style="background:${SLOT_COLORS[slot]}"></span>${esc(p.name)}${p.id === 'host' ? ' 👑' : ''}${p.id === S.myId ? ' <small>(you)</small>' : ''}</span>`
      : `<span class="pchip empty">waiting…</span>`;
  }).join('');
  show($('#b-start'), isHost);
  show($('#l-wait'), !isHost);
  $('#b-start').textContent = `▶ Start Day ${L.lvl + 1}`;
  $('#l-wait').textContent = L.inGame ? 'Game in progress — joining…' : 'The host picks the level and starts the shift…';
  $('#l-note').textContent = L.players.length < 4
    ? `🎲 Jobs are dealt randomly each shift. ${4 - L.players.length} job${L.players.length === 3 ? '' : 's'} without a player can be done by anyone.`
    : '🎲 Jobs are dealt randomly each shift. Full team: only the owner can do each job — work together!';
}

$('#level-grid').addEventListener('click', e => {
  const b = e.target.closest('.lvl'); if (!b || S.mode !== 'host') return;
  const i = +b.dataset.i;
  if (!unlocked(S.lobby.progress, i)) { toast('Earn at least 1 ★ on the day before to unlock'); return; }
  S.lobby.lvl = i; broadcastLobby();
});

// ------------------------------------------------------------------ GAME
function onStart(lvl) {
  S.phase = 'play'; S.me = null; S.ended = false; S.introShown = false; S.badgeKey = null;
  if (S.mode === 'client') S.view = null;
  R.clearDynamic();
  screen(null);
  audio.unlockAudio(); audio.startMusic();
  keepAwake();
  S.lastSec = null;
  $('#order-panel').classList.add('hidden');
  const lv = LEVELS[lvl];
  $('#h-level').textContent = `Day ${lvl + 1} · ${lv.name}`;
}

function renderIntro(p, v) {
  const box = $('#intro');
  if (!p || v.ph !== 'intro') { show(box, false); return; }
  show(box, true);
  if (!S.introShown) {
    S.introShown = true;
    const lv = LEVELS[v.lvl], role = ROLES[p.role];
    const team = v.players.map(q => `<span class="it-mate" style="--pc:${SLOT_COLORS[q.slot]}">${ROLES[q.role].emoji} ${esc(q.name)}</span>`).join('');
    $('#intro-body').innerHTML = `<div class="it-level">Day ${v.lvl + 1} · ${lv.emoji} ${esc(lv.name)}</div>
      <div class="it-sub">🎲 Your job this shift</div>
      <div class="it-role" style="--rc:${role.color}"><span class="it-emoji">${role.emoji}</span>${role.name}</div>
      <ul class="it-tips">${role.tips.map(t => `<li>${t}</li>`).join('')}</ul>
      <div class="it-team">${team}</div>`;
    audio.sfx.start(); buzz(60);
  }
  const n = Math.ceil(v.introT);
  if (n !== S.introN) { S.introN = n; $('#intro-count').textContent = n > 0 ? n : 'GO!'; $('#intro-count').classList.remove('pop'); void $('#intro-count').offsetWidth; $('#intro-count').classList.add('pop'); if (n > 0) audio.sfx.tick(); }
}

const pl = (n, w, ws = w + 's') => `${n} ${n === 1 ? w : ws}`;
const STAT_INFO = {
  srv: ['🧾', 'Scan Machine', n => `scanned ${pl(n, 'customer')}`, 3],
  stock: ['📦', 'Shelf Hero', n => `restocked ${pl(n, 'shelf', 'shelves')}`, 3],
  clean: ['🧹', 'Mop Master', n => `mopped ${pl(n, 'spill')}`, 3],
  bank: ['💰', 'Money Mover', n => `banked $${n}`, 0.1],
  calm: ['😌', 'Peacekeeper', n => `calmed ${pl(n, 'customer')}`, 4],
  catch: ['🚓', 'Thief Catcher', n => `caught ${pl(n, 'thief', 'thieves')}`, 6],
  pass: ['🤝', 'Team Player', n => `passed ${pl(n, 'item')}`, 2],
  trash: ['🗑️', 'Tidy Up', n => `binned ${n} trash`, 2],
  crates: ['💪', 'Crate Carrier', n => `carried ${pl(n, 'crate')}`, 1.5],
  dust: ['🪶', 'Dust Buster', n => `wiped ${pl(n, 'dusty shelf', 'dusty shelves')}`, 3],
  bags: ['🚮', 'Bag Runner', n => `took out ${pl(n, 'trash bag')}`, 3],
  exp: ['🥀', 'Fresh Keeper', n => `cleared ${pl(n, 'expired shelf', 'expired shelves')}`, 3],
  unpack: ['🚚', 'Truck Unloader', n => `unpacked ${pl(n, 'delivery', 'deliveries')}`, 3],
};

function onEnd(res) {
  S.phase = 'results';
  input.setUse(false, 'touch'); input.setUse(false, 'key');
  audio.stopMusic(); audio.sfx.end();
  screen('scr-results');
  const lv = LEVELS[res.lvl];
  $('#r-title').textContent = `Day ${res.lvl + 1} · ${lv.name}`;
  $('#r-stars').innerHTML = [0, 1, 2].map(i => `<span class="${i < res.stars ? 'on' : ''}" style="animation-delay:${0.3 + i * 0.35}s">★</span>`).join('');
  const msg = ['Rough shift… try again!', 'Shop survived! Next day unlocked!', 'Great teamwork!', 'Legendary Tanah Merah Mart team!'][res.stars];
  // per-player highlights + MVP
  let mvp = null, mvpScore = -1;
  const cards = (res.players || []).map(p => {
    let best = null, bs = 0, total = 0;
    for (const [k, [, , , w]] of Object.entries(STAT_INFO)) { const v = (p.st[k] || 0) * w; total += v; if (v > bs) { bs = v; best = k; } }
    if (total > mvpScore) { mvpScore = total; mvp = p.id; }
    return { p, best };
  });
  const team = cards.map(({ p, best }) => {
    const info = best ? STAT_INFO[best] : null;
    return `<div class="tm" style="--pc:${SLOT_COLORS[p.slot]}"><div class="tm-name">${p.id === mvp && mvpScore > 0 ? '🏆 ' : ''}${esc(p.name)}</div>
      <div class="tm-role">${ROLES[p.role].emoji} ${ROLES[p.role].name}</div>
      <div class="tm-stat">${info ? `${info[0]} <b>${info[1]}</b><br>${info[2](p.st[best])}` : '😴 Taking it easy'}</div></div>`;
  }).join('');
  $('#r-stats').innerHTML = `<div class="r-msg">${msg}</div>
    <div class="r-score">$${res.score}<small> / ★ $${res.goal.join(' · $')}</small></div>
    <div class="r-grid"><div>😊 Served<b>${res.srv}</b></div><div>😠 Lost<b>${res.lost}</b></div><div>🔥 Best combo<b>${res.combo || 0}</b></div><div>💵 In the tills<b>$${res.reg}</b></div></div>
    <div class="r-team">${team}</div>`;
  const isHost = S.mode === 'host';
  const hasNext = res.stars >= 1 && res.lvl + 1 < LEVELS.length;
  show($('#b-next'), isHost && hasNext);
  $('#b-next').textContent = `▶ Next: Day ${res.lvl + 2}`;
  show($('#b-retry'), isHost);
  show($('#b-levels'), isHost);
  show($('#r-wait'), !isHost);
  S.lastRes = res;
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
      audio.sfx.slip(); buzz([40, 30, 40]); toast('Whoa! Slippery! 💦 Call the Cleaner!', 1100);
    }
    if (!spill) me.lastSpill = null;
  }
  const np = moveCircle(me.x, me.z, me.vx * dt, me.vz * dt, CFG.radius);
  me.x = np.x; me.z = np.z;
  me.moving = sp > 0.5;
  return p;
}

const PING_TEXT = { help: 'Help me here! 🙋', crates: 'Need crates! 📦', cash: 'Till is full! 💵', spill: 'Spill here! 💦', thief: 'Thief! Catch them! 🦹', ok: 'On it! 👍' };

// true if this job is mine (or nobody has it, so anyone can do it)
function myJob(r) {
  const v = S.view; if (!v) return false;
  const p = v.players.find(q => q.id === S.myId);
  return !!p && (p.role === r || !v.players.some(q => q.role === r));
}

function handleEvents(evs) {
  for (const e of evs) {
    if (e.to && e.e === 'msg' && e.to !== S.myId) continue;
    switch (e.e) {
      case 'coin': R.floatText('+$' + e.v, e.x, e.z); e.big ? audio.sfx.bank() : audio.sfx.coin(); if (e.combo) R.floatText('🔥 COMBO x' + e.combo, e.x, e.z - 0.6, '#ff9f43', 2.6); break;
      case 'combobreak': toast('💔 Combo broken!', 1200); break;
      case 'cashup': audio.sfx.pick(); break;
      case 'lost': R.floatText('-$' + Math.abs(e.v), e.x, e.z, '#ff6b6b'); audio.sfx.lost(); toast('A customer stormed out! 😠'); break;
      case 'order': R.floatText('-$' + Math.abs(e.v), e.x, e.z, '#ff9f43'); audio.sfx.order(); break;
      case 'deliver': R.floatText('🚚 ' + ITEMS[e.item].emoji, e.x, e.z, '#ffd23f', 2.4); audio.sfx.deliver(); if (myJob('worker')) { toast('🚚 Delivery at the dock! Unpack it', 1600); buzz(40); } break;
      case 'unpack': R.floatText('+' + CFG.orderCrates + ' ' + ITEMS[e.item].emoji, e.x, e.z, '#7bed9f', 2.4); audio.sfx.stock(); break;
      case 'dusty': R.floatText('🕸️', e.x, e.z, '#d9d2c5', 1.6); if (myJob('cleaner')) toast('🕸️ A shelf got dusty! Wipe it', 1400); break;
      case 'expired': audio.sfx.angry(); R.floatText('⚠️ ' + ITEMS[e.item].emoji, e.x, e.z, '#ffb142', 2.2); toast('⚠️ ' + ITEMS[e.item].name + ' expired! Mart Worker, clear the shelf', 1800, myJob('worker') ? 'alert' : undefined); break;
      case 'fresh': audio.sfx.clean(); R.floatText('✅', e.x, e.z, '#fff', 1.4); break;
      case 'dump': audio.sfx.drop(); R.floatText('🚮 ✨', e.x, e.z, '#fff', 1.6); break;
      case 'spill': audio.sfx.spill(); R.floatText('💦', e.x, e.z, '#74b9ff', 1.0); break;
      case 'clean': audio.sfx.clean(); R.floatText('✨', e.x, e.z, '#fff', 1.0); break;
      case 'angry': audio.sfx.angry(); break;
      case 'calm': audio.sfx.calm(); R.floatText('😌', e.x, e.z, '#fff', 2.2); break;
      case 'stock': audio.sfx.stock(); break;
      case 'pick': audio.sfx.pick(); break;
      case 'drop': audio.sfx.drop(); break;
      case 'bin': audio.sfx.drop(); if (e.full) toast('🗑️ The bin is full! Cleaner, bag it', 1600); break;
      case 'pass': audio.sfx.stock(); R.floatText('🤝', e.x, e.z, '#fff', 2.2); if (e.to === S.myId) { toast(e.from + ' passed you something! 🤝', 1400); buzz(50); } break;
      case 'door': audio.sfx.door(); if (e.vip) toast('👑 A VIP just walked in!', 1400); break;
      case 'theft': audio.sfx.angry(); toast('🦹 THIEF! Run into them to catch them!', 2200, 'alert'); buzz([80, 40, 80]); break;
      case 'caught': audio.sfx.bank(); R.floatText('🚓 +$' + e.v, e.x, e.z, '#7bed9f', 2.2); toast(e.name + ' caught the thief! 🚓', 1800); buzz(60); break;
      case 'escaped': audio.sfx.lost(); R.floatText('-$' + Math.abs(e.v), e.x, e.z, '#ff6b6b'); toast('The thief got away! 💸', 1800); break;
      case 'rush': audio.sfx.start(); toast('🏃 RUSH HOUR! Customers incoming!', 2200, 'alert'); buzz(100); break;
      case 'go': toast('🔔 The shop is OPEN!', 1300); buzz(80); break;
      case 'ping':
        audio.sfx.order();
        if (e.id !== S.myId) { toast(`${ROLES[e.role].emoji} ${e.name}: ${PING_TEXT[e.k] || '!'}`, 2200, 'ping'); buzz(40); }
        break;
      case 'msg': toast(e.text); audio.sfx.deny(); buzz(25); break;
    }
  }
}

// ------------------------------------------------------------------ HUD
const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
function buildOrderPanel() {
  $('#order-items').innerHTML = ITEMS.map((it, i) =>
    `<button class="ord" data-i="${i}"><span class="e">${it.emoji}</span><span class="n">${it.name}</span><span class="s" id="ord-s${i}"></span></button>`).join('');
  $('#order-items').addEventListener('pointerdown', e => {
    const b = e.target.closest('.ord'); if (!b) return;
    e.preventDefault();
    send({ t: 'order', item: +b.dataset.i });
  });
}
buildOrderPanel();

function buildPingPanel() {
  $('#ping-panel').innerHTML = Object.entries(PING_TEXT).map(([k, t]) => `<button data-k="${k}">${t}</button>`).join('');
  $('#ping-panel').addEventListener('pointerdown', e => {
    const b = e.target.closest('button'); if (!b) return;
    e.preventDefault();
    send({ t: 'qping', k: b.dataset.k });
    show($('#ping-panel'), false);
  });
  $('#btn-ping').addEventListener('pointerdown', e => { e.preventDefault(); $('#ping-panel').classList.toggle('hidden'); });
}
buildPingPanel();

function updateHud(p) {
  const v = S.view; if (!v) return;
  const left = Math.max(0, v.dur - v.tm);
  $('#h-time').textContent = fmt(Math.ceil(left));
  $('#h-time').parentElement.classList.toggle('warn', left < 30 && v.ph === 'play');
  const sec = Math.ceil(left);
  if (left < 10 && sec !== S.lastSec && v.ph === 'play') audio.sfx.tick();
  S.lastSec = sec;
  $('#h-bank').textContent = '$' + v.bank;
  $('#h-bank').classList.toggle('neg', v.bank < 0);
  $('#h-clean').textContent = v.clean + '%';
  $('#h-clean').parentElement.classList.toggle('warn', v.clean < 60);
  const combo = $('#h-combo');
  show(combo, v.combo >= 2);
  if (v.combo >= 2) combo.textContent = `🔥 x${(1 + 0.1 * Math.min(v.combo, 10)).toFixed(1)}`;
  show($('#h-rush'), !!v.rush);
  const score = v.bank + v.reg, top = v.goal[2];
  $('#h-goalfill').style.width = Math.max(0, Math.min(100, score / top * 100)) + '%';
  $('#h-score').textContent = '$' + score;
  document.querySelectorAll('#h-goal .star').forEach((s, i) => { s.style.left = (v.goal[i] / top * 100) + '%'; s.classList.toggle('on', score >= v.goal[i]); });
  const stock = ITEMS.map((it, i) => {
    const inc = v.dl.filter(d => d.item === i).length + (v.dock || []).filter(d => d === i).length;
    return `<span class="${v.storage[i] === 0 ? 'out' : ''}">${it.emoji}${v.storage[i]}${inc ? '<i>+' + inc * CFG.orderCrates + '</i>' : ''}</span>`;
  }).join('');
  if (stock !== S.stockHtml) { S.stockHtml = stock; $('#stock-row').innerHTML = '📦 ' + stock; }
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
  const playing = v.ph === 'play';
  const g = playing ? grabTarget(v, pp) : null;
  const u = playing ? useTarget(v, pp) : null;
  $('#grab-lbl').textContent = g ? (g.a === 'deny' ? '🚫' : g.label) : '';
  $('#use-lbl').textContent = u && u.a !== 'computer' ? (u.a === 'deny' ? '🚫' : u.label) : '';
  $('#btn-grab').classList.toggle('ready', !!g && g.a !== 'deny');
  $('#btn-use').classList.toggle('ready', !!u && u.a !== 'deny' && u.a !== 'computer');
  const hint = (u && u.a === 'deny') ? u.label : (g && g.a === 'deny') ? g.label : '';
  $('#hint').textContent = hint; show($('#hint'), !!hint);
  R.setMarker(u && u.a !== 'computer' ? u : g);
  const nc = playing && nearComputer(v, pp);
  show($('#order-panel'), nc);
  if (nc) {
    for (let i = 0; i < 4; i++) {
      const inc = (v.dl.filter(d => d.item === i).length + (v.dock || []).filter(d => d === i).length) * CFG.orderCrates;
      $('#ord-s' + i).textContent = `${v.storage[i]} left${inc ? ' +' + inc : ''} · $${CFG.orderCost}`;
    }
    $('#order-items').classList.toggle('poor', v.bank < CFG.orderCost);
  }
  const al = playing ? alertsFor(v, pp) : [];
  const html = al.map(a => `<div>${a}</div>`).join('');
  if (html !== S.alertHtml) { S.alertHtml = html; $('#alerts').innerHTML = html; }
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
    if (S.view) renderIntro(p, S.view);
    updateHud(p);
    updateHints(p, dt);
  } else R.setMarker(null);
  R.sync(S.phase === 'play' || S.phase === 'results' ? S.view : null, dt, S.myId, S.phase === 'play' ? S.me : null);
  R.updateCamera(dt, S.phase === 'play' && S.me ? S.me : null);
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
$('#b-start').onclick = () => { if (S.mode === 'host') hostStart(S.lobby.lvl); };
$('#b-leave').onclick = leave;
$('#b-quit').onclick = leave;
$('#b-next').onclick = () => { if (S.mode === 'host' && S.lastRes) hostStart(S.lastRes.lvl + 1); };
$('#b-retry').onclick = () => { if (S.mode === 'host' && S.lastRes) hostStart(S.lastRes.lvl); };
$('#b-levels').onclick = () => { if (S.mode === 'host') hostToLobby(); };
$('#b-share').onclick = async () => {
  const url = location.origin + location.pathname + '?room=' + S.code;
  const text = `Join my Tanah Merah Mart shift! Room code: ${S.code}`;
  try {
    if (navigator.share) await navigator.share({ title: 'Tanah Merah Mart', text, url });
    else { await navigator.clipboard.writeText(url); toast('Invite link copied!'); }
  } catch {}
};
$('#btn-mute').textContent = audio.isMuted() ? '🔇' : '🔊';
$('#btn-mute').onclick = () => { $('#btn-mute').textContent = audio.toggleMute() ? '🔇' : '🔊'; };
const camIcon = () => { $('#btn-cam').textContent = R.follow ? '🔭' : '🔍'; };
camIcon();
$('#btn-cam').onclick = () => { R.follow = !R.follow; store.set('mm-follow', R.follow); camIcon(); toast(R.follow ? 'Camera follows you' : 'Whole shop view', 1000); };
document.addEventListener('contextmenu', e => e.preventDefault());
document.addEventListener('pointerdown', () => audio.unlockAudio(), { once: true });
document.addEventListener('dblclick', e => e.preventDefault());
window.addEventListener('beforeunload', () => { if (S.net) S.net.close(); });

screen('scr-title');
// debug/testing hooks
window.__mm = { S, R };
