// Networking: two interchangeable transports.
//  - PeerJS (WebRTC peer-to-peer, works from any static web host, phones on any network)
//  - WebSocket relay (when the page is served by the bundled `server.mjs`)
// Host API:   start() -> code, onJoin(id), onLeave(id), onMsg(id, m), send(id, m), broadcast(m), close()
// Client API: join(code) -> myId, onMsg(m), onClose(reason), send(m), close()

const PREFIX = 'tanahmerah-mart-v2-';
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const makeCode = () => Array.from({ length: 4 }, () => ALPHA[(Math.random() * ALPHA.length) | 0]).join('');

let relayMode = null;
export async function detectRelay() {
  if (relayMode !== null) return relayMode;
  try {
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), 1500);
    const r = await fetch('relay-info', { cache: 'no-store', signal: ctl.signal });
    clearTimeout(to);
    const j = r.ok ? await r.json() : null;
    relayMode = !!(j && j.relay);
  } catch { relayMode = false; }
  return relayMode;
}

const noop = () => {};

// ------------------------------------------------------------------ PeerJS
class PeerHost {
  constructor() { this.conns = new Map(); this.onJoin = this.onLeave = this.onMsg = noop; }
  start() {
    return new Promise((resolve, reject) => {
      const attempt = (n) => {
        const code = makeCode();
        const peer = new window.Peer(PREFIX + code, { debug: 1 });
        let opened = false;
        peer.on('open', () => { opened = true; this.peer = peer; this.code = code; resolve(code); });
        peer.on('connection', conn => this._wire(conn));
        peer.on('disconnected', () => { if (!peer.destroyed) setTimeout(() => { try { peer.reconnect(); } catch {} }, 1000); });
        peer.on('error', e => {
          if (!opened) {
            peer.destroy();
            if (e.type === 'unavailable-id' && n < 5) attempt(n + 1);
            else reject(new Error(e.type === 'network' || e.type === 'server-error' ? 'Cannot reach the online server. Check your internet.' : (e.message || String(e))));
          } else console.warn('peer error', e.type, e);
        });
      };
      attempt(0);
    });
  }
  _wire(conn) {
    conn.on('open', () => { this.conns.set(conn.peer, conn); this.onJoin(conn.peer); });
    conn.on('data', d => this.onMsg(conn.peer, d));
    const gone = () => { if (this.conns.get(conn.peer) === conn) { this.conns.delete(conn.peer); this.onLeave(conn.peer); } };
    conn.on('close', gone);
    conn.on('error', gone);
  }
  send(id, m) { const c = this.conns.get(id); if (c && c.open) try { c.send(m); } catch {} }
  broadcast(m) { for (const c of this.conns.values()) if (c.open) try { c.send(m); } catch {} }
  kick(id) { const c = this.conns.get(id); if (c) { this.conns.delete(id); try { c.close(); } catch {} } }
  close() { try { this.peer && this.peer.destroy(); } catch {} }
}

class PeerClient {
  constructor() { this.onMsg = this.onClose = noop; }
  join(code) {
    code = code.trim().toUpperCase();
    return new Promise((resolve, reject) => {
      const peer = new window.Peer({ debug: 1 });
      this.peer = peer;
      let done = false;
      const fail = (msg) => { if (!done) { done = true; clearTimeout(to); peer.destroy(); reject(new Error(msg)); } };
      const to = setTimeout(() => fail('Could not connect to room ' + code + '. Check the code and try again.'), 20000);
      peer.on('open', () => {
        const conn = peer.connect(PREFIX + code, { reliable: true, serialization: 'json' });
        this.conn = conn;
        conn.on('open', () => { if (done) return; done = true; clearTimeout(to); resolve(peer.id); });
        conn.on('data', d => this.onMsg(d));
        conn.on('close', () => { if (done) this.onClose('Disconnected from host'); });
        conn.on('error', () => { if (done) this.onClose('Connection error'); });
      });
      peer.on('error', e => {
        if (e.type === 'peer-unavailable') fail('Room ' + code + ' not found.');
        else if (!done) fail(e.type === 'network' || e.type === 'server-error' ? 'Cannot reach the online server. Check your internet.' : (e.message || String(e)));
        else console.warn('peer error', e.type);
      });
    });
  }
  send(m) { if (this.conn && this.conn.open) try { this.conn.send(m); } catch {} }
  close() { try { this.peer && this.peer.destroy(); } catch {} }
}

// ------------------------------------------------------------------ WebSocket relay
function wsUrl() {
  const u = new URL('ws', location.href);
  u.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return u.href;
}

class RelayHost {
  constructor() { this.onJoin = this.onLeave = this.onMsg = noop; }
  start() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl());
      this.ws = ws;
      ws.onopen = () => ws.send(JSON.stringify({ t: '_host' }));
      ws.onerror = () => reject(new Error('Cannot reach the game server.'));
      ws.onmessage = ev => {
        const m = JSON.parse(ev.data);
        if (m.t === '_room') { this.code = m.code; resolve(m.code); }
        else if (m.t === '_peer') { if (m.ev === 'join') this.onJoin(m.id); else this.onLeave(m.id); }
        else if (m._from) this.onMsg(m._from, m.m);
      };
    });
  }
  _raw(o) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(o)); }
  send(id, m) { this._raw({ _to: id, m }); }
  broadcast(m) { this._raw({ _to: '*', m }); }
  kick(id) { this._raw({ _kick: id }); }
  close() { try { this.ws.close(); } catch {} }
}

class RelayClient {
  constructor() { this.onMsg = this.onClose = noop; }
  join(code) {
    code = code.trim().toUpperCase();
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl());
      this.ws = ws;
      let done = false;
      ws.onopen = () => ws.send(JSON.stringify({ t: '_join', code }));
      ws.onerror = () => { if (!done) reject(new Error('Cannot reach the game server.')); };
      ws.onclose = () => { if (done) this.onClose('Disconnected from host'); };
      ws.onmessage = ev => {
        const m = JSON.parse(ev.data);
        if (m.t === '_joined') { done = true; resolve(m.id); }
        else if (m.t === '_err') { reject(new Error(m.msg)); ws.close(); }
        else if (m.t === '_hostleft') { this.onClose('The host left the game'); }
        else this.onMsg(m);
      };
    });
  }
  send(m) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(m)); }
  close() { try { this.ws.close(); } catch {} }
}

export async function createHost() {
  return (await detectRelay()) ? new RelayHost() : new PeerHost();
}
export async function createClient() {
  return (await detectRelay()) ? new RelayClient() : new PeerClient();
}
