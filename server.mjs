// Optional self-hosted server: serves the game files AND relays multiplayer traffic over WebSockets.
// Usage:  npm install && npm start   ->  open http://<your-ip>:3000 on every phone
// (Without this server the game uses PeerJS peer-to-peer, so any static host works too.)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
};
const PUBLIC = new Set(['index.html', 'manifest.webmanifest', 'icon.svg']);
const PUBLIC_DIRS = ['js/', 'css/', 'vendor/'];

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
  if (rel === 'relay-info') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    return res.end(JSON.stringify({ relay: true }));
  }
  if (rel === '') rel = 'index.html';
  const file = path.normalize(path.join(ROOT, rel));
  const allowed = !rel.includes('..') && (PUBLIC.has(rel) || PUBLIC_DIRS.some(d => rel.startsWith(d)));
  if (!allowed || !file.startsWith(ROOT)) { res.writeHead(404); return res.end('Not found'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
});

const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const rooms = new Map(); // code -> { host, clients: Map<id, ws> }
let nextId = 1;
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', ws => {
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.t === '_host') {
      let code; do { code = Array.from({ length: 4 }, () => ALPHA[(Math.random() * ALPHA.length) | 0]).join(''); } while (rooms.has(code));
      rooms.set(code, { host: ws, clients: new Map() });
      ws.room = code; ws.isHost = true;
      ws.send(JSON.stringify({ t: '_room', code }));
    } else if (m.t === '_join') {
      const room = rooms.get(String(m.code || '').toUpperCase());
      if (!room) return ws.send(JSON.stringify({ t: '_err', msg: 'Room ' + m.code + ' not found.' }));
      ws.id = 'c' + nextId++; ws.room = String(m.code).toUpperCase();
      room.clients.set(ws.id, ws);
      ws.send(JSON.stringify({ t: '_joined', id: ws.id }));
      room.host.send(JSON.stringify({ t: '_peer', ev: 'join', id: ws.id }));
    } else {
      const room = rooms.get(ws.room);
      if (!room) return;
      if (ws.isHost) {
        if (m._kick) { const c = room.clients.get(m._kick); if (c) c.close(); return; }
        const payload = JSON.stringify(m.m);
        if (m._to === '*') for (const c of room.clients.values()) { if (c.readyState === 1) c.send(payload); }
        else { const c = room.clients.get(m._to); if (c && c.readyState === 1) c.send(payload); }
      } else if (room.host.readyState === 1) {
        room.host.send(JSON.stringify({ _from: ws.id, m }));
      }
    }
  });
  ws.on('close', () => {
    const room = rooms.get(ws.room);
    if (!room) return;
    if (ws.isHost) {
      for (const c of room.clients.values()) { try { c.send(JSON.stringify({ t: '_hostleft' })); c.close(); } catch {} }
      rooms.delete(ws.room);
    } else if (room.clients.delete(ws.id) && room.host.readyState === 1) {
      room.host.send(JSON.stringify({ t: '_peer', ev: 'leave', id: ws.id }));
    }
  });
});

server.listen(PORT, () => console.log(`Tanah Merah Mart running on http://localhost:${PORT}`));
