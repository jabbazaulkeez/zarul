# 🏪 Mini Mart Mayhem

A chaotic **3D online co-op game for 1–4 phones**. You and your friends run a mini mart for a 4-minute
shift. It plays like Overcooked: everybody has a job, customers keep coming, and things get messy fast.

Each player picks one of four jobs:

| Job | What you do |
|---|---|
| 👔 **Manager** | Order crates at the 💻 computer (costs money). Carry cash from the 💵 register to the 🔒 safe. Calm angry 💢 customers. |
| 🧾 **Cashier** | Stand behind the counter. Hold **USE** to scan the customer at the front of the line. If the register is full ($50) you can't scan until the Manager empties it. |
| 🧹 **Cleaner** | Grab the mop and hold **USE** on 💦 spills. Pick up trash and put it in the 🗑️ bin. You never slip, but everyone else does! |
| 📦 **Mart Worker** | Take crates from the storage room, carry them to the matching shelf, and hold **USE** to restock. |

The jobs depend on each other. The worker runs out of crates unless the manager orders more. The cashier gets
stuck when the register is full. Spills make people slide around, and a dirty shop makes customers grumpy and
lowers their tips. Customers who wait too long get angry, and if nobody calms them down they storm out and you
lose $5.

With fewer than 4 players, **anyone can do the jobs nobody picked**, so the game still works with 1, 2 or 3 players.
Customer numbers and star targets also scale with the number of players.

## 🎮 Controls

- **Phone:** drag your left thumb to move. Tap **GRAB** to pick up or drop. Hold **USE** to work. Tap 💨 to dash.
  The buttons glow and show a hint when there's something you can do.
- **Keyboard:** WASD or the arrow keys move, **Space** grabs, **E** (hold) works, **Shift** dashes.

Turn your phone sideways (landscape) for the best view.

## 🌐 Playing online with other phones

1. One player taps **Create Room** and gets a 4-letter room code.
2. Everyone else types the code and taps **Join**, or taps the **Invite friends** link the host shares.
3. Everyone picks a job, and the host taps **Start Shift**.

Multiplayer uses **WebRTC peer-to-peer** through [PeerJS](https://peerjs.com). The host's phone runs the game,
and the other phones connect straight to it over the internet, whether they're on Wi-Fi or mobile data. This means
**you don't need your own game server**. You only need to put these files on any static web host with HTTPS:

- **Netlify:** drag the project folder onto <https://app.netlify.com/drop>
- **GitHub Pages:** open repo *Settings → Pages*, set the source to this branch and the `/` (root) folder
- Vercel, Cloudflare Pages, Firebase Hosting and similar hosts work the same way

Then open the URL on every phone. You can also *Add to Home Screen* so the game opens fullscreen like an app.

> The host should keep the game open on screen. If the host's phone locks or switches apps, the shop pauses for everyone.

### Optional: your own server (LAN or cloud)

If peer-to-peer is blocked on your network, run the bundled Node server. It serves the game and relays
multiplayer traffic over WebSockets. The game finds the server by itself.

```bash
npm install
npm start            # http://localhost:3000  (set PORT=xxxx to change)
```

Phones on the same Wi-Fi can open `http://<your-computer-ip>:3000`. You can also deploy `server.mjs` to any Node
host (Render, Railway, Fly.io and so on) to play over the internet.

## 🛠 Tech

- Plain HTML/JS ES modules with no build step. [Three.js](https://threejs.org) r160 (toon shading, shadows) and
  PeerJS 1.5 are bundled in `vendor/`.
- The host runs the simulation (customers, stock, money, messes) at 30 Hz and sends snapshots at about 15 Hz.
  Each phone moves its own character locally so the controls feel responsive.

```
index.html        UI screens, HUD, touch controls
js/world.js       map layout, constants, collisions, customer pathfinding (A*)
js/rules.js       interaction rules (what GRAB/USE does), shared by host and clients
js/game.js        host-side game simulation
js/net.js         PeerJS + WebSocket relay transports
js/render.js      Three.js scene, characters, effects
js/input.js       virtual joystick, buttons, keyboard
js/audio.js       synthesized sound effects and music
js/main.js        menus, lobby, sessions, game loop
server.mjs        optional static + relay server
```
