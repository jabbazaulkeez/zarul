# 🏪 Tanah Merah Mart

A chaotic **3D online co-op game for 1–4 phones**. You and your friends run Tanah Merah Mart together, one shift
per level. It plays like Overcooked: everybody has a job, customers keep coming, and things get messy fast.

## 🎲 Random jobs

At the start of every shift, each player is **dealt a random job** (the game tries to give you a different
job from last time, so everyone learns all four):

| Job | What only this job can do |
|---|---|
| 👔 **Manager** | Order crates at the 💻 computer (costs money). Put cash in the 🔒 safe. Calm angry 💢 customers. |
| 🧾 **Cashier** | Hold **USE** at **Till 1** to scan the customer at the front of the line. |
| 🧹 **Cleaner** | Mop 💦 spills (hold **USE** with the mop) and never slip. Wipe 🕸️ dusty shelves. Bag up the full 🗑️ bin. |
| 📦 **Mart Worker** | Restock shelves (hold **USE** with a crate at the matching shelf). Unpack deliveries at the 🚚 dock. Clear ⚠️ expired fruit and bread. |

### 🛒 Two checkouts

The shop has **two tills**. Customers join the shorter line. **Till 1** belongs to the Cashier. The green
**Express till** by the door can be used by **anyone**, but non-cashiers scan a bit slower, so free players can jump
in when the lines get long. Each till has its own cash drawer that fills up and must be taken to the Manager.

### 🧽 Extra chores

- **Dusty shelves 🕸️:** shelves slowly gather dust. Dust lowers cleanliness (smaller tips) and annoys shoppers.
  The Cleaner holds **USE** at the shelf to wipe it.
- **Full bin 🗑️:** the bin holds 4 pieces of trash. When it's full, the Cleaner holds **USE** at the bin to tie up the
  bag. Anyone can carry the bag to the 🚮 **dumpster** in the top-right corner.
- **Deliveries 🚚:** ordered crates now arrive at the **dock** in the storage room. The Mart Worker holds **USE**
  there to unpack them onto the storage piles.
- **Expired food ⚠️:** fruit and bread sometimes go off. Customers won't buy from an expired shelf until the Mart Worker
  holds **USE** at it to clear it. The old food becomes trash for the bin.

## 🤝 Teamwork

- **Anyone can carry anything** (crates, cash bags, trash, the mop), but only the right job can finish the task.
  Face a teammate and tap **GRAB** to **pass** them what you're holding. For example, the cashier grabs the full
  till's cash and passes it to the manager, or a free player ferries crates to the worker.
- Tap 📣 to **call your team** ("Need crates!", "Register full!", "Spill here!", "Thief!"…). The message pops up on
  everyone's phone.
- Each player's HUD shows **alerts for their job** ("Order 🍎", "Register full – bank the cash!", "2 spills to mop").
- Serve happy customers in a row to build a 🔥 **combo** that boosts tips. One angry customer breaks it.
- After every shift you see what each teammate did best, plus a 🏆 MVP.
- With fewer than 4 players, jobs nobody has can be done by anyone, and targets scale down.

## 🗓️ 12 levels

Earn at least ★ on a day to unlock the next. Each day changes the store layout (Classic, Long Aisles,
Island Store, Crowded Corner), the time of day and weather (sunny, sunset, rain, night), and the rules:

| Day | Name | What's new |
|---|---|---|
| 1 | Opening Day | Easy start, no spills |
| 2 | Busy Morning | More customers, first spills and dusty shelves |
| 3 | Long Aisles | New layout with promo stands, first rush hour, first expired food |
| 4 | VIP Visit | 👑 VIPs pay double but hate waiting |
| 5 | Rainy Day | Wet floors by the door, island layout |
| 6 | Tiny Till | Each till holds only $30 |
| 7 | Shoplifters! | 🦹 Thieves grab stock and run. Bump into them! |
| 8 | Night Shift | Crowded layout at night |
| 9 | Supply Crisis | Almost empty storage, slow trucks |
| 10 | Weekend Madness | Huge shopping lists, three rush hours |
| 11 | Storm Sale | Rain, thieves, VIPs and a small till |
| 12 | Grand Finale | Everything at once |

## 🎮 Controls (made for phones)

Play with your phone **sideways** (the game asks you to rotate). The camera follows your character so everything
is big enough to see; tap 🔍 / 🔭 to switch between the close-up and the whole shop.

- **Left thumb:** drag anywhere on the left side to move.
- **GRAB:** pick up, drop, or pass to a teammate. **USE** (hold): work. 💨: dash. 📣: call your team.
- The buttons glow and show what they'll do. Phones vibrate when something important happens.
- **Keyboard:** WASD/arrows to move, **Space** to grab, **E** (hold) to use, **Shift** to dash.

## 🌐 Playing online with other phones

1. One player taps **Create Room** and gets a 4-letter room code.
2. Everyone else types the code and taps **Join**, or taps the **Invite friends** link the host shares.
3. The host picks a day (level) and taps **Start**. Jobs are dealt randomly, then a 3-2-1 countdown opens the shop.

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
js/world.js       map layouts, constants, collisions, customer pathfinding (A*)
js/levels.js      the 12 levels and weather themes
js/rules.js       interaction rules (what GRAB/USE does, job locks, alerts), shared by host and clients
js/game.js        host-side game simulation
js/net.js         PeerJS + WebSocket relay transports
js/render.js      Three.js scene, characters, effects
js/input.js       virtual joystick, buttons, keyboard
js/audio.js       synthesized sound effects and music
js/main.js        menus, lobby, levels, random jobs, sessions, game loop
server.mjs        optional static + relay server
```
