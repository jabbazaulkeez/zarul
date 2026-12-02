// Three.js renderer: builds the cartoon mini mart and draws the game state.
import * as THREE from 'three';
import { ITEMS, STATIONS, OBSTACLES, WALLS, DOOR, SLOT_COLORS, CFG } from './world.js';
import { LEVELS, THEMES } from './levels.js';

// ---------------------------------------------------------------- materials & helpers
const gradientMap = (() => {
  const t = new THREE.DataTexture(new Uint8Array([110, 190, 255]), 3, 1, THREE.RedFormat);
  t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true; return t;
})();
const matCache = new Map();
function M(color, opts) {
  const key = color + (opts ? JSON.stringify(opts) : '');
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshToonMaterial({ color, gradientMap, ...opts }));
  return matCache.get(key);
}
const geoCache = new Map();
function G(key, make) { if (!geoCache.has(key)) geoCache.set(key, make()); return geoCache.get(key); }

function mesh(geo, mat, x = 0, y = 0, z = 0, shadow = true) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = shadow; m.receiveShadow = true;
  return m;
}
function box(w, h, d, color, x, y, z, shadow = true) {
  return mesh(G(`b${w},${h},${d}`, () => new THREE.BoxGeometry(w, h, d)), M(color), x, y, z, shadow);
}
const EMOJI_FONT = '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji","Twemoji Mozilla",sans-serif';

const texCache = new Map();
function canvasTex(key, w, h, draw) {
  if (texCache.has(key)) return texCache.get(key);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  texCache.set(key, t);
  return t;
}
function roundRect(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
function labelTex(text, { bg = 'rgba(20,24,40,0.78)', fg = '#fff', size = 44 } = {}) {
  const key = `L|${text}|${bg}|${fg}|${size}`;
  if (texCache.has(key)) return texCache.get(key);
  const H = 72, fs = Math.round(size * 1.2);
  const meas = document.createElement('canvas').getContext('2d');
  meas.font = `bold ${fs}px Fredoka, "Trebuchet MS", ${EMOJI_FONT}`;
  const W = Math.min(512, Math.ceil(meas.measureText(text).width) + 34);
  const t = canvasTex(key, W, H, (g, w, h) => {
    g.font = meas.font;
    if (bg) { g.fillStyle = bg; roundRect(g, 2, 4, w - 4, h - 8, 28); g.fill(); }
    g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, w / 2, h / 2 + 3);
  });
  t.userData.aspect = W / H;
  return t;
}
function bubbleTex(emoji, color = '#ffffff') {
  return canvasTex(`B|${emoji}|${color}`, 128, 140, (g) => {
    g.fillStyle = color; g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = 6;
    roundRect(g, 8, 8, 112, 104, 34); g.fill(); g.stroke();
    g.beginPath(); g.moveTo(50, 108); g.lineTo(64, 132); g.lineTo(78, 108); g.closePath(); g.fill();
    g.font = `68px ${EMOJI_FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(emoji, 64, 64);
  });
}
function floatTex(text, color) {
  return canvasTex(`F|${text}|${color}`, 256, 96, (g, w, h) => {
    g.font = `bold 64px Fredoka, "Trebuchet MS", ${EMOJI_FONT}`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 10; g.strokeStyle = 'rgba(0,0,0,0.6)'; g.strokeText(text, w / 2, h / 2);
    g.fillStyle = color; g.fillText(text, w / 2, h / 2);
  });
}
function sprite(tex, w, h, overlay = true) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: !overlay }));
  s.scale.set(tex.userData.aspect ? h * tex.userData.aspect : w, h, 1);
  if (overlay) s.renderOrder = 10;
  return s;
}
function setSpriteTex(s, tex) {
  if (s.material.map !== tex) {
    s.material.map = tex; s.material.needsUpdate = true;
    if (tex.userData.aspect) s.scale.x = s.scale.y * tex.userData.aspect;
  }
}

function makeBar(width = 0.9) {
  const g = new THREE.Group();
  const bg = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0x1b1e2b, depthTest: false, transparent: true, opacity: 0.85 }));
  bg.scale.set(width + 0.06, 0.16, 1); bg.renderOrder = 11;
  const fill = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0x4cd964, depthTest: false }));
  fill.center.set(0, 0.5); fill.position.x = -width / 2; fill.scale.set(width, 0.1, 1); fill.renderOrder = 12;
  g.add(bg, fill); g.userData = { fill, width };
  g.visible = false;
  return g;
}
function setBar(bar, p, color) {
  bar.visible = p > 0.001;
  const { fill, width } = bar.userData;
  fill.scale.x = Math.max(0.001, width * Math.min(1, p));
  if (color !== undefined) fill.material.color.setHex(color);
}

// ---------------------------------------------------------------- characters
const SKINS = [0xffdbbd, 0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524];
const HAIRS = [0x2d1b0e, 0x5b3a1a, 0xe0c068, 0x1a1a1a, 0xb5651d, 0x9aa0a6, 0xd35400];
const CLOTHES = [0x6c5ce7, 0x00b894, 0xe17055, 0x0984e3, 0xfdcb6e, 0xe84393, 0x636e72, 0x55efc4, 0xff7675, 0xa29bfe];

function makeCharacter(o) {
  const root = new THREE.Group();
  const body = new THREE.Group(); root.add(body);
  const inner = new THREE.Group(); body.add(inner);
  const torso = mesh(G('torso', () => new THREE.CapsuleGeometry(0.3, 0.36, 4, 14)), M(o.body), 0, 0.56, 0);
  inner.add(torso);
  const head = mesh(G('head', () => new THREE.SphereGeometry(0.27, 18, 14)), M(o.skin), 0, 1.17, 0);
  inner.add(head);
  const eyeG = G('eye', () => new THREE.SphereGeometry(0.045, 8, 8));
  inner.add(mesh(eyeG, M(0x1a1a1a), -0.1, 1.2, 0.235, false), mesh(eyeG, M(0x1a1a1a), 0.1, 1.2, 0.235, false));
  const handG = G('hand', () => new THREE.SphereGeometry(0.09, 10, 8));
  const handL = mesh(handG, M(o.hands || o.skin), -0.34, 0.58, 0.05);
  const handR = mesh(handG, M(o.hands || o.skin), 0.34, 0.58, 0.05);
  inner.add(handL, handR);
  // hair / hats
  if (o.hat === 'hard') {
    inner.add(mesh(G('hardhat', () => new THREE.SphereGeometry(0.3, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2)), M(0xffd43b), 0, 1.24, 0));
    inner.add(mesh(G('brim', () => new THREE.CylinderGeometry(0.36, 0.36, 0.04, 18)), M(0xffd43b), 0, 1.25, 0.03));
  } else if (o.hat === 'cap') {
    inner.add(mesh(G('cap', () => new THREE.SphereGeometry(0.285, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2.2)), M(o.hatColor), 0, 1.22, 0));
    inner.add(box(0.34, 0.04, 0.22, o.hatColor, 0, 1.27, 0.27));
  } else if (o.hat === 'bandana') {
    inner.add(mesh(G('cap', () => new THREE.SphereGeometry(0.285, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2.2)), M(o.hatColor), 0, 1.22, 0));
    inner.add(mesh(G('knot', () => new THREE.SphereGeometry(0.07, 8, 6)), M(o.hatColor), 0, 1.3, -0.27));
  } else {
    inner.add(mesh(G('hair', () => new THREE.SphereGeometry(0.29, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2.4)), M(o.hair), 0, 1.2, -0.03));
  }
  if (o.tie) {
    inner.add(box(0.2, 0.3, 0.05, 0xffffff, 0, 0.78, 0.27, false));
    inner.add(box(0.07, 0.26, 0.04, 0xd63031, 0, 0.76, 0.3, false));
    inner.add(mesh(G('glasses', () => new THREE.TorusGeometry(0.06, 0.012, 6, 14)), M(0x111111), -0.1, 1.2, 0.25, false));
    inner.add(mesh(G('glasses', () => new THREE.TorusGeometry(0.06, 0.012, 6, 14)), M(0x111111), 0.1, 1.2, 0.25, false));
  }
  if (o.apron) inner.add(box(0.38, 0.42, 0.05, o.apron, 0, 0.55, 0.28, false));
  if (o.vest) {
    inner.add(box(0.06, 0.4, 0.04, 0xf1f3f5, -0.12, 0.62, 0.29, false));
    inner.add(box(0.06, 0.4, 0.04, 0xf1f3f5, 0.12, 0.62, 0.29, false));
  }
  if (o.bag) inner.add(box(0.12, 0.42, 0.24, 0x5d4037, 0.31, 0.62, -0.05));
  if (o.crown) {
    inner.add(mesh(G('crown', () => new THREE.CylinderGeometry(0.17, 0.2, 0.16, 6, 1, true)), M(0xffd700), 0, 1.47, 0));
    for (let i = 0; i < 3; i++) inner.add(mesh(G('gem', () => new THREE.SphereGeometry(0.035, 6, 6)), M(0xe84393), Math.sin(i * 2.1) * 0.18, 1.52, Math.cos(i * 2.1) * 0.18, false));
  }
  if (o.mask) {
    inner.add(box(0.5, 0.11, 0.2, 0x111111, 0, 1.2, 0.17, false));
    const eyeW = G('eyeW', () => new THREE.SphereGeometry(0.035, 8, 8));
    inner.add(mesh(eyeW, M(0xffffff), -0.1, 1.2, 0.28, false), mesh(eyeW, M(0xffffff), 0.1, 1.2, 0.28, false));
  }
  const hold = new THREE.Group(); hold.position.set(0, 0.72, 0.46); inner.add(hold);
  root.userData = { body, inner, handL, handR, head, hold, holdKey: '', t: Math.random() * 10 };
  return root;
}

const ROLE_LOOK = {
  manager: { body: 0x2f3e9e, skin: SKINS[1], hat: 'hair', hair: 0x1a1a1a, tie: true },
  cashier: { body: 0xd63031, skin: SKINS[0], hat: 'cap', hatColor: 0xd63031, apron: 0xffffff },
  cleaner: { body: 0x20a162, skin: SKINS[3], hat: 'bandana', hatColor: 0x74b9ff, hands: 0xffd43b },
  worker: { body: 0xf08c00, skin: SKINS[2], hat: 'hard', vest: true },
};

// ---------------------------------------------------------------- item meshes
function productMesh(item) {
  const c = ITEMS[item].color;
  if (item === 0) return mesh(G('bottle', () => new THREE.CylinderGeometry(0.08, 0.08, 0.3, 10)), M(c), 0, 0.15, 0);
  if (item === 1) return mesh(G('chips', () => new THREE.BoxGeometry(0.22, 0.28, 0.1)), M(c), 0, 0.14, 0);
  if (item === 2) return mesh(G('apple', () => new THREE.SphereGeometry(0.11, 10, 8)), M(c), 0, 0.11, 0);
  return mesh(G('loaf', () => new THREE.CapsuleGeometry(0.09, 0.16, 4, 8).rotateZ(Math.PI / 2)), M(c), 0, 0.1, 0);
}
function crateMesh(item) {
  const g = new THREE.Group();
  g.add(box(0.56, 0.38, 0.44, 0xc08a52, 0, 0.19, 0));
  g.add(box(0.58, 0.1, 0.46, ITEMS[item].color, 0, 0.22, 0, false));
  const ic = sprite(canvasTex('E|' + item, 96, 96, (x) => { x.font = `70px ${EMOJI_FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(ITEMS[item].emoji, 48, 52); }), 0.42, 0.42, false);
  ic.position.y = 0.6; g.add(ic);
  return g;
}
function itemMesh(it) {
  if (it.k === 'crate') return crateMesh(it.item);
  const g = new THREE.Group();
  if (it.k === 'cash') {
    const bag = mesh(G('bag', () => new THREE.SphereGeometry(0.24, 12, 10)), M(0x2e8b57), 0, 0.22, 0); bag.scale.set(1, 0.9, 1);
    g.add(bag, mesh(G('bagtop', () => new THREE.ConeGeometry(0.1, 0.16, 8)), M(0x2e8b57), 0, 0.48, 0));
    const s = sprite(floatTex('$', '#ffe066'), 0.5, 0.2, false); s.position.y = 0.25; s.position.z = 0.26; g.add(s);
  } else if (it.k === 'trash') {
    g.add(mesh(G('paper', () => new THREE.IcosahedronGeometry(0.13, 0)), M(0xdfe6e9), 0, 0.12, 0));
    const can = mesh(G('can', () => new THREE.CylinderGeometry(0.06, 0.06, 0.18, 8)), M(0xb2bec3), 0.16, 0.06, 0.05);
    can.rotation.z = Math.PI / 2; g.add(can);
    g.add(mesh(G('peel', () => new THREE.TorusGeometry(0.07, 0.025, 6, 10, Math.PI)), M(0xfdcb6e), -0.12, 0.04, 0.08));
  } else if (it.k === 'bag') {
    const b = mesh(G('tbag', () => new THREE.SphereGeometry(0.26, 12, 10)), M(0x2d3436), 0, 0.24, 0); b.scale.set(1, 1.1, 0.9);
    g.add(b, mesh(G('tbagtie', () => new THREE.ConeGeometry(0.08, 0.16, 8)), M(0x2d3436), 0, 0.55, 0));
    g.add(mesh(G('tbagknot', () => new THREE.SphereGeometry(0.05, 8, 6)), M(0xfdcb6e), 0, 0.6, 0));
  } else if (it.k === 'mop') {
    const mop = new THREE.Group();
    mop.add(mesh(G('stick', () => new THREE.CylinderGeometry(0.03, 0.03, 1.3, 6)), M(0x8d6e63), 0, 0.65, 0));
    mop.add(box(0.38, 0.08, 0.14, 0x74b9ff, 0, 0.04, 0));
    mop.add(mesh(G('strands', () => new THREE.CylinderGeometry(0.14, 0.18, 0.12, 10)), M(0xf5f6fa), 0, 0.02, 0));
    g.add(mop); g.userData.mop = mop;
  }
  return g;
}

// ---------------------------------------------------------------- renderer
export class Renderer3D {
  constructor(canvas) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x9fd8f5);
    this.camera = new THREE.PerspectiveCamera(36, 1, 0.5, 100);
    this.players = new Map(); this.customers = new Map(); this.items = new Map(); this.spills = new Map();
    this.floaters = [];
    this.time = 0;
    this.follow = false; this.zoom = 1.55;
    this.camTarget = new THREE.Vector3(0, 0, 0.45); this.camDist = 0;
    this.buildWorld();
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    const cam = this.camera;
    cam.aspect = w / h;
    this.pitch = THREE.MathUtils.degToRad(58);
    this.vfov = THREE.MathUtils.degToRad(cam.fov);
    this.hfov = 2 * Math.atan(Math.tan(this.vfov / 2) * cam.aspect);
    const needW = 20.8, needH = 15.0;
    this.fullDist = Math.max((needW / 2) / Math.tan(this.hfov / 2), (needH / 2) / Math.tan(this.vfov / 2));
    cam.updateProjectionMatrix();
    this.updateCamera(1, this.focus, true);
  }

  // Full-store view, or (on phones) a closer camera that follows your character.
  updateCamera(dt, focus, snap = false) {
    this.focus = focus;
    const k = snap ? 1 : 1 - Math.exp(-dt * 5);
    const follow = this.follow && focus;
    const dist = follow ? this.fullDist / this.zoom : this.fullDist;
    this.camDist = this.camDist ? this.camDist + (dist - this.camDist) * k : dist;
    let tx = 0, tz = 0.45;
    if (follow) {
      const halfW = Math.tan(this.hfov / 2) * this.camDist;
      const halfD = Math.tan(this.vfov / 2) * this.camDist / Math.sin(this.pitch);
      const maxX = Math.max(0, 10.7 - halfW);
      tx = Math.max(-maxX, Math.min(maxX, focus.x));
      tz = halfD < 7.7 ? Math.max(-7.4 + halfD, Math.min(7.9 - halfD, focus.z + 0.4)) : 0.45;
    }
    this.camTarget.x += (tx - this.camTarget.x) * k;
    this.camTarget.z += (tz - this.camTarget.z) * k;
    const cam = this.camera, t = this.camTarget;
    cam.position.set(t.x, Math.sin(this.pitch) * this.camDist, t.z + Math.cos(this.pitch) * this.camDist);
    cam.lookAt(t);
  }

  buildWorld() {
    const S = this.scene;
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x8a9bb0, 1.1);
    S.add(this.hemi);
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    this.sun = sun;
    sun.position.set(6, 18, 9);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -14, right: 14, top: 12, bottom: -12, near: 1, far: 50 });
    sun.shadow.bias = -0.0006;
    S.add(sun);

    // outside ground + sidewalk
    const grass = mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshToonMaterial({ color: 0x86cf6a, gradientMap }), 0, -0.03, 0, false);
    this.grass = grass;
    // ceiling lamps (switched on for night levels)
    this.lamps = [[-2, -3], [4, -3], [-2, 3], [4, 3], [-7.5, -3.5], [-7.5, 3.5]].map(([x, z]) => {
      const l = new THREE.PointLight(0xffe2b0, 0, 9, 1.4); l.position.set(x, 3.2, z); S.add(l); return l;
    });
    // rain
    const N = 700, pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) { pos[i * 3] = (Math.random() - 0.5) * 40; pos[i * 3 + 1] = Math.random() * 14; pos[i * 3 + 2] = (Math.random() - 0.5) * 34; }
    const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.rain = new THREE.Points(rg, new THREE.PointsMaterial({ color: 0xcfe3ff, size: 0.13, transparent: true, opacity: 0.7, depthWrite: false }));
    this.rain.visible = false; S.add(this.rain);
    grass.rotation.x = -Math.PI / 2; S.add(grass);
    const walk = mesh(new THREE.PlaneGeometry(26, 3.2), M(0xd5d8dc), 0, -0.02, 8.9, false);
    walk.rotation.x = -Math.PI / 2; S.add(walk);

    // floors
    const tileTex = canvasTex('floor', 256, 256, (g) => {
      g.fillStyle = '#f4f1ea'; g.fillRect(0, 0, 256, 256);
      g.fillStyle = '#dfe6ee'; g.fillRect(0, 0, 128, 128); g.fillRect(128, 128, 128, 128);
      g.strokeStyle = 'rgba(0,0,0,0.06)'; g.lineWidth = 3; g.strokeRect(0, 0, 256, 256);
    });
    const shopTex = tileTex.clone(); shopTex.wrapS = shopTex.wrapT = THREE.RepeatWrapping; shopTex.repeat.set(7.5, 7); shopTex.needsUpdate = true;
    const shop = new THREE.Mesh(new THREE.PlaneGeometry(15, 14), new THREE.MeshToonMaterial({ map: shopTex, gradientMap }));
    shop.rotation.x = -Math.PI / 2; shop.position.set(2.5, 0, 0); shop.receiveShadow = true; S.add(shop);
    const woodTex = canvasTex('wood', 256, 256, (g) => {
      g.fillStyle = '#c99a6b'; g.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#bf8f5f' : '#d2a576'; g.fillRect(0, i * 32, 256, 30); }
      g.fillStyle = 'rgba(0,0,0,0.08)'; for (let i = 0; i < 8; i++) g.fillRect(((i * 97) % 256), i * 32, 3, 30);
    });
    const office = new THREE.Mesh(new THREE.PlaneGeometry(5, 6.7), new THREE.MeshToonMaterial({ map: woodTex, gradientMap }));
    office.rotation.x = -Math.PI / 2; office.position.set(-7.5, 0.005, 3.65); office.receiveShadow = true; S.add(office);
    const storage = mesh(new THREE.PlaneGeometry(5, 7.3), M(0xa4acb6), -7.5, 0.005, -3.35, false);
    storage.rotation.x = -Math.PI / 2; S.add(storage);
    // hazard stripe at storage doorway
    const stripe = mesh(new THREE.PlaneGeometry(0.3, 2.4), M(0xffd43b), -4.85, 0.012, -3.0, false); stripe.rotation.x = -Math.PI / 2; S.add(stripe);

    // outer walls
    const wallC = 0xfff3dc, trim = 0xe0b97f;
    S.add(box(20.6, 2.6, 0.3, wallC, 0, 1.3, -7.15));
    S.add(box(20.6, 0.25, 0.32, trim, 0, 0.12, -7.13));
    S.add(box(0.3, 2.0, 14.3, wallC, -10.15, 1.0, 0));
    S.add(box(0.3, 2.0, 14.3, wallC, 10.15, 1.0, 0));
    // front wall (low, with door gap at DOOR.x ±1.2)
    const dl = DOOR.x - 1.2, dr = DOOR.x + 1.2;
    S.add(box(dl + 10.3, 0.55, 0.3, 0xffe1a8, (-10.3 + dl) / 2, 0.27, 7.15));
    S.add(box(10.3 - dr, 0.55, 0.3, 0xffe1a8, (dr + 10.3) / 2, 0.27, 7.15));
    S.add(box(0.2, 1.3, 0.3, trim, dl - 0.1, 0.65, 7.15), box(0.2, 1.3, 0.3, trim, dr + 0.1, 0.65, 7.15));
    // doors
    const glass = new THREE.MeshToonMaterial({ color: 0xbfe9ff, gradientMap, transparent: true, opacity: 0.55 });
    this.doorL = new THREE.Mesh(G('door', () => new THREE.BoxGeometry(1.2, 1.1, 0.08)), glass);
    this.doorR = new THREE.Mesh(G('door', () => new THREE.BoxGeometry(1.2, 1.1, 0.08)), glass);
    this.doorL.position.set(DOOR.x - 0.6, 0.55, 7.15); this.doorR.position.set(DOOR.x + 0.6, 0.55, 7.15);
    S.add(this.doorL, this.doorR);
    const mat = mesh(new THREE.PlaneGeometry(2.2, 1.0), M(0x2d3436), DOOR.x, 0.012, 6.45, false); mat.rotation.x = -Math.PI / 2; S.add(mat);
    // partitions
    for (const w of WALLS) S.add(box(w.w, 1.4, w.d, 0xf7e6c4, w.cx, 0.7, w.cz));
    // store sign
    const signTex = canvasTex('sign', 1024, 160, (g, w, h) => {
      g.fillStyle = '#e8483b'; roundRect(g, 0, 0, w, h, 40); g.fill();
      g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
      let fs = 104;
      do { g.font = `bold ${fs}px Fredoka, "Trebuchet MS", sans-serif`; fs -= 4; } while (g.measureText('TANAH MERAH MART').width > w - 70 && fs > 40);
      g.fillText('TANAH MERAH MART', w / 2, h / 2 + 6);
    });
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 1.0), new THREE.MeshBasicMaterial({ map: signTex, transparent: true }));
    sign.position.set(0.3, 2.15, -6.99); S.add(sign);
    const roomLabel = (t, x, z) => {
      const tex = canvasTex('room|' + t, 512, 128, (g, w, h) => {
        g.font = 'bold 92px Fredoka, "Trebuchet MS", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillStyle = 'rgba(255,255,255,0.55)'; g.fillText(t, w / 2, h / 2 + 4);
      });
      const m = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 0.9), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
      m.rotation.x = -Math.PI / 2; m.position.set(x, 0.02, z); S.add(m);
    };
    roomLabel('STORAGE', -7.3, -1.0);
    roomLabel('OFFICE', -7.3, 4.2);

    // trees/bushes outside
    for (const [x, z] of [[-12.5, -3], [12.5, -4], [-12.5, 4], [12.6, 3], [-8, 9.8], [9, 9.8]]) {
      S.add(mesh(G('trunk', () => new THREE.CylinderGeometry(0.15, 0.2, 0.9, 8)), M(0x8d6e63), x, 0.45, z));
      S.add(mesh(G('crown', () => new THREE.IcosahedronGeometry(0.9, 1)), M(0x3fae5a), x, 1.4, z));
    }

    this.layoutGroup = new THREE.Group(); S.add(this.layoutGroup);
    this.buildLayout();

    // decor: plants
    for (const [x, z] of [[-9.4, 4.0], [-4.3, 6.4], [9.4, 6.4]]) {
      S.add(mesh(G('pot', () => new THREE.CylinderGeometry(0.25, 0.2, 0.4, 10)), M(0xd35400), x, 0.2, z));
      S.add(mesh(G('bush', () => new THREE.IcosahedronGeometry(0.35, 1)), M(0x2ecc71), x, 0.65, z));
    }

    // target highlight marker
    this.marker = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.35, 12).rotateX(Math.PI), new THREE.MeshBasicMaterial({ color: 0xffe066 }));
    this.marker.visible = false; S.add(this.marker);
  }

  buildLayout() {
    const g = this.layoutGroup;
    while (g.children.length) g.remove(g.children[0]);
    this.stationObjs = {};
    for (const s of STATIONS) this.buildStation(s);
    for (const ob of OBSTACLES) this.buildObstacle(ob);
  }

  buildObstacle(o) {
    const S = this.layoutGroup;
    if (o.type === 'pillar') {
      S.add(box(o.w, 2.4, o.d, 0xfff3dc, o.cx, 1.2, o.cz));
      S.add(box(o.w + 0.06, 0.2, o.d + 0.06, 0xe0b97f, o.cx, 0.1, o.cz));
    } else if (o.type === 'promo') {
      S.add(box(o.w, 0.6, o.d, 0xff7675, o.cx, 0.3, o.cz));
      S.add(box(o.w + 0.06, 0.06, o.d + 0.06, 0xfdcb6e, o.cx, 0.62, o.cz));
      const n = Math.max(2, Math.floor(o.w / 0.45));
      for (let i = 0; i < n; i++) {
        const b = box(0.3, 0.3, 0.3, [0x74b9ff, 0xa29bfe, 0x55efc4, 0xffeaa7][i % 4], o.cx - o.w / 2 + 0.3 + i * (o.w - 0.6) / (n - 1), 0.8, o.cz);
        b.rotation.y = i * 0.7; S.add(b);
      }
      const sg = sprite(labelTex('SALE!', { bg: 'rgba(232,72,59,0.95)', size: 40 }), 1, 0.4, false); sg.position.set(o.cx, 1.35, o.cz); S.add(sg);
    } else if (o.type === 'table') {
      S.add(mesh(G('rtable', () => new THREE.CylinderGeometry(0.8, 0.8, 0.1, 20)), M(0xa0522d), o.cx, 0.75, o.cz));
      S.add(mesh(G('rleg', () => new THREE.CylinderGeometry(0.12, 0.2, 0.75, 10)), M(0x6d3a1d), o.cx, 0.37, o.cz));
      for (let i = 0; i < 6; i++) {
        const a = i / 6 * Math.PI * 2;
        const pm = productMesh(i % 4); pm.scale.setScalar(1.5);
        pm.position.set(o.cx + Math.cos(a) * 0.45, 0.8 + pm.position.y * 1.5, o.cz + Math.sin(a) * 0.45); S.add(pm);
      }
    }
  }

  setLevel(lvl) {
    this.buildLayout();
    const th = THEMES[(LEVELS[lvl] || LEVELS[0]).theme] || THEMES.day;
    this.scene.background = new THREE.Color(th.sky);
    this.grass.material.color.setHex(th.grass);
    this.hemi.intensity = th.hemi;
    this.sun.intensity = th.sun; this.sun.color.setHex(th.sunColor);
    for (const l of this.lamps) l.intensity = th.lamps ? 5 : 0;
    this.rain.visible = !!th.rain;
  }

  buildStation(s) {
    const S = this.layoutGroup, o = {};
    if (s.type === 'pile') {
      S.add(box(s.w, 0.1, s.d, 0x9c6b3e, s.cx, 0.05, s.cz));
      o.crates = [];
      const along = s.w >= s.d;
      for (let i = 0; i < CFG.storageMax; i++) {
        const c = new THREE.Group();
        c.add(box(0.48, 0.34, 0.4, 0xc08a52, 0, 0.17, 0));
        c.add(box(0.5, 0.09, 0.42, ITEMS[s.item].color, 0, 0.2, 0, false));
        const col = i % 2, layer = (i / 2) | 0;
        const off = (col - 0.5) * 0.52;
        c.position.set(s.cx + (along ? off : 0), 0.1 + layer * 0.35, s.cz + (along ? 0 : off));
        if (layer % 2) c.rotation.y = 0.12;
        S.add(c); o.crates.push(c);
      }
      o.label = sprite(labelTex('x'), 2.0, 0.56); o.label.position.set(s.cx, 2.3, s.cz); S.add(o.label);
    } else if (s.type === 'shelf') {
      const wall = s.cz < -4;            // against the back wall: tall unit; otherwise a low display table
      const frameC = s.item === 0 ? 0xdfe6e9 : 0xf5f6fa;
      o.products = [];
      let h;
      if (wall) {
        h = s.item === 0 ? 1.8 : 1.5;
        S.add(box(s.w, 0.12, s.d, 0x95a5a6, s.cx, 0.06, s.cz));
        S.add(box(s.w, h, 0.08, s.item === 0 ? 0x81a1c1 : 0xe9d8c4, s.cx, h / 2, s.cz - s.d / 2 + 0.04));
        S.add(box(0.08, h, s.d, frameC, s.cx - s.w / 2 + 0.04, h / 2, s.cz), box(0.08, h, s.d, frameC, s.cx + s.w / 2 - 0.04, h / 2, s.cz));
        S.add(box(s.w, 0.08, s.d, s.item === 0 ? 0x3a7bd5 : 0xc98a4b, s.cx, h, s.cz));
        const tiers = [0.14, h * 0.5];
        for (const ty of tiers) S.add(box(s.w - 0.1, 0.05, s.d - 0.05, 0xb2bec3, s.cx, ty, s.cz));
        if (s.item === 0) {
          const gl = new THREE.Mesh(new THREE.PlaneGeometry(s.w - 0.1, h - 0.1), new THREE.MeshBasicMaterial({ color: 0xc8f0ff, transparent: true, opacity: 0.18, depthWrite: false }));
          gl.position.set(s.cx, h / 2, s.cz + s.d / 2 + 0.01); S.add(gl);
        }
        for (let i = 0; i < CFG.shelfMax; i++) {
          const grp = new THREE.Group(); grp.add(productMesh(s.item)); grp.scale.setScalar(1.6);
          grp.position.set(s.cx - s.w / 2 + 0.4 + (i % 4) * (s.w - 0.8) / 3, (i < 4 ? tiers[0] : tiers[1]) + 0.03, s.cz + 0.12);
          S.add(grp); o.products.push(grp);
        }
      } else {
        h = 0.7;
        S.add(box(s.w, h, s.d, 0xf5f6fa, s.cx, h / 2, s.cz));
        S.add(box(s.w + 0.08, 0.06, s.d + 0.08, ITEMS[s.item].color, s.cx, h, s.cz));
        S.add(box(s.w - 0.2, 0.18, 0.04, ITEMS[s.item].color, s.cx, 0.35, s.cz + s.d / 2 + 0.01, false));
        for (let i = 0; i < CFG.shelfMax; i++) {
          const grp = new THREE.Group(); grp.add(productMesh(s.item)); grp.scale.setScalar(1.6);
          grp.position.set(s.cx - s.w / 2 + 0.42 + (i % 4) * (s.w - 0.84) / 3, h + 0.03, s.cz + (i < 4 ? 0.2 : -0.2));
          grp.rotation.y = (i * 1.3) % 0.6 - 0.3;
          S.add(grp); o.products.push(grp);
        }
      }
      o.label = sprite(labelTex('x'), 2.0, 0.56); o.label.position.set(s.cx, h + 0.8, s.cz); S.add(o.label);
      o.dust = new THREE.Group(); o.dust.visible = false;
      const dm = new THREE.MeshBasicMaterial({ color: 0xb2a999, transparent: true, opacity: 0.55, depthWrite: false });
      for (let i = 0; i < 5; i++) {
        const d = new THREE.Mesh(G('dustp', () => new THREE.SphereGeometry(0.22, 8, 6)), dm);
        d.position.set(s.cx - s.w / 2 + 0.3 + i * (s.w - 0.6) / 4, h * (wall ? 0.55 : 1) + 0.15 + (i % 2) * 0.12, s.cz + (wall ? 0.3 : 0));
        d.scale.set(1.2, 0.6, 1); o.dust.add(d);
      }
      S.add(o.dust);
    } else if (s.type === 'counter') {
      S.add(box(s.w, 0.9, s.d, 0x8e5b3a, s.cx, 0.45, s.cz));
      S.add(box(s.w + 0.1, 0.06, s.d + 0.1, 0xf5f6fa, s.cx, 0.93, s.cz));
      S.add(box(0.6, 0.03, 1.0, 0x2d3436, s.cx, 0.97, s.cz - 1.75), box(0.6, 0.03, 1.0, 0x2d3436, s.cx, 0.97, s.cz + 0.25));
    } else if (s.type === 'register') {
      S.add(box(0.55, 0.3, 0.45, s.ri ? 0x16a085 : 0x34495e, s.cx, 1.11, s.cz));
      const scr = box(0.4, 0.26, 0.05, 0x81ecec, s.cx + 0.12, 1.42, s.cz, false); scr.rotation.y = Math.PI / 2; scr.rotation.x = -0.3; S.add(scr);
      // little lane light on a pole
      S.add(box(0.05, 0.8, 0.05, 0x7f8c8d, s.cx - 0.35, 1.3, s.cz - 0.3));
      S.add(box(0.26, 0.26, 0.06, s.ri ? 0x2fb36b : 0xe8483b, s.cx - 0.35, 1.8, s.cz - 0.3, false));
      o.label = sprite(labelTex('$0'), 2.6, 0.6); o.label.position.set(s.cx, s.ri ? 2.15 : 2.6, s.cz); S.add(o.label);
    } else if (s.type === 'dock') {
      S.add(box(s.w, 0.12, s.d, 0xb07d4f, s.cx, 0.06, s.cz));
      S.add(box(0.12, 1.9, 1.4, 0x636e72, -10.0, 0.95, s.cz));
      for (let i = 0; i < 5; i++) S.add(box(0.14, 0.05, 1.3, 0x95a5a6, -9.93, 0.25 + i * 0.35, s.cz, false));
      o.boxes = [];
      for (let i = 0; i < 4; i++) {
        const b = new THREE.Group();
        b.add(box(0.42, 0.3, 0.36, 0xd8a86b, 0, 0.15, 0));
        b.add(box(0.44, 0.05, 0.1, 0xc0392b, 0, 0.3, 0, false));
        b.position.set(s.cx + (i % 2 - 0.5) * 0.44, 0.12 + ((i / 2) | 0) * 0.31, s.cz + (i % 2 ? 0.12 : -0.12));
        b.visible = false; S.add(b); o.boxes.push(b);
      }
      o.label = sprite(labelTex('🚚 DOCK'), 2.0, 0.56); o.label.position.set(s.cx + 0.2, 1.9, s.cz); S.add(o.label);
    } else if (s.type === 'dumpster') {
      S.add(box(s.w, 0.85, s.d, 0x1e8449, s.cx, 0.45, s.cz));
      const lid = box(s.w + 0.06, 0.08, s.d + 0.06, 0x145a32, s.cx, 0.9, s.cz - 0.02); lid.rotation.x = -0.08; S.add(lid);
      for (const dx of [-0.4, 0.4]) S.add(mesh(G('wheel', () => new THREE.CylinderGeometry(0.08, 0.08, 0.06, 10).rotateZ(Math.PI / 2)), M(0x2d3436), s.cx + dx, 0.08, s.cz + s.d / 2 - 0.05));
      const l = sprite(labelTex('🚮 DUMPSTER', { size: 34 }), 1.9, 0.46); l.position.set(s.cx - 0.55, 1.3, s.cz + 0.1); S.add(l);
    } else if (s.type === 'computer') {
      S.add(box(s.w, 0.08, s.d, 0xa0522d, s.cx, 0.75, s.cz));
      S.add(box(0.08, 0.75, 0.08, 0x6d3a1d, s.cx - s.w / 2 + 0.1, 0.37, s.cz), box(0.08, 0.75, 0.08, 0x6d3a1d, s.cx + s.w / 2 - 0.1, 0.37, s.cz));
      S.add(box(0.7, 0.45, 0.06, 0x2d3436, s.cx, 1.1, s.cz - 0.1));
      S.add(box(0.62, 0.37, 0.02, 0x74b9ff, s.cx, 1.1, s.cz - 0.06, false));
      S.add(box(0.5, 0.04, 0.18, 0xdfe6e9, s.cx, 0.8, s.cz + 0.2));
      S.add(mesh(G('chair', () => new THREE.CylinderGeometry(0.28, 0.28, 0.12, 12)), M(0x2d3436), s.cx, 0.45, s.cz + 0.75));
      const l = sprite(labelTex('💻 ORDER', { bg: 'rgba(59,91,219,0.9)', size: 38 }), 2.0, 0.56); l.position.set(s.cx, 2.0, s.cz); S.add(l);
    } else if (s.type === 'safe') {
      S.add(box(s.w, 1.0, s.d, 0x4b5563, s.cx, 0.5, s.cz));
      const dial = mesh(G('dial', () => new THREE.CylinderGeometry(0.12, 0.12, 0.05, 14)), M(0xbdc3c7), s.cx + s.w / 2 + 0.01, 0.6, s.cz);
      dial.rotation.z = Math.PI / 2; S.add(dial);
      const l = sprite(labelTex('🔒 SAFE', { bg: 'rgba(46,139,87,0.9)', size: 38 }), 1.8, 0.5); l.position.set(s.cx, 1.8, s.cz); S.add(l);
    } else if (s.type === 'mops') {
      S.add(box(s.w, 1.2, 0.12, 0x95a5a6, s.cx, 0.6, s.cz - 0.2));
      S.add(mesh(G('bucket', () => new THREE.CylinderGeometry(0.25, 0.2, 0.35, 12)), M(0xfdcb6e), s.cx - 0.1, 0.18, s.cz + 0.05));
      const l = sprite(labelTex('🧹 MOP', { size: 36 }), 1.5, 0.42); l.position.set(s.cx - 0.4, 1.7, s.cz); S.add(l);
    } else if (s.type === 'bin') {
      S.add(mesh(G('bin', () => new THREE.CylinderGeometry(0.36, 0.3, 0.8, 14)), M(0x27ae60), s.cx, 0.4, s.cz));
      S.add(mesh(G('lid', () => new THREE.CylinderGeometry(0.38, 0.38, 0.06, 14)), M(0x1e8449), s.cx, 0.82, s.cz));
      o.label = sprite(labelTex('🗑️ BIN', { size: 36 }), 1.5, 0.42); o.label.position.set(s.cx - 0.3, 1.5, s.cz); S.add(o.label);
      o.full = mesh(G('binbag', () => new THREE.SphereGeometry(0.3, 10, 8)), M(0x2d3436), s.cx, 0.9, s.cz); o.full.scale.set(1, 0.6, 1); o.full.visible = false; S.add(o.full);
    }
    this.stationObjs[s.id] = o;
  }

  // -------------------------------------------------------------- state sync
  sync(view, dt, myId, me) {
    this.time += dt;
    const k = 1 - Math.exp(-dt * 14);
    // stations
    for (const s of STATIONS) {
      const o = this.stationObjs[s.id];
      if (s.type === 'pile') {
        const n = view ? view.storage[s.item] : CFG.startStorage;
        o.crates.forEach((c, i) => (c.visible = i < n));
        const incoming = view ? view.dl.filter(d => d.item === s.item).length : 0;
        setSpriteTex(o.label, labelTex(`${ITEMS[s.item].emoji} ${n}${incoming ? ' 🚚' : ''}`, { bg: n === 0 ? 'rgba(214,48,49,0.92)' : 'rgba(20,24,40,0.78)' }));
      } else if (s.type === 'shelf') {
        const n = view ? view.shelves[s.item] : CFG.startShelf;
        const dusty = view && view.dust ? view.dust[s.item] : 0, exp = view && view.exp ? view.exp[s.item] : 0;
        o.products.forEach((p, i) => (p.visible = i < n));
        o.dust.visible = !!dusty;
        const flash = Math.sin(this.time * 8) > 0;
        if (exp) setSpriteTex(o.label, labelTex(`${ITEMS[s.item].emoji} EXPIRED!`, { bg: flash ? 'rgba(130,88,20,0.95)' : 'rgba(214,48,49,0.95)' }));
        else setSpriteTex(o.label, labelTex(`${ITEMS[s.item].emoji} ${n}/${CFG.shelfMax}${dusty ? ' 🕸️' : ''}`, { bg: n === 0 ? 'rgba(214,48,49,0.92)' : n <= 2 ? 'rgba(240,140,0,0.92)' : dusty ? 'rgba(110,96,80,0.92)' : 'rgba(20,24,40,0.7)' }));
      } else if (s.type === 'register') {
        const cap = view ? view.regCap : CFG.regCap;
        const r = view && view.regs ? view.regs[s.ri] : 0, full = r >= cap;
        setSpriteTex(o.label, labelTex(`${s.ri ? 'EXPRESS' : 'TILL 1'} 💵 $${r}/${cap}`, { bg: full ? (Math.sin(this.time * 10) > 0 ? 'rgba(214,48,49,0.95)' : 'rgba(120,20,20,0.95)') : s.ri ? 'rgba(22,110,80,0.85)' : 'rgba(20,24,40,0.78)', size: 34 }));
      } else if (s.type === 'dock') {
        const d = view && view.dock ? view.dock : [];
        o.boxes.forEach((b, i) => (b.visible = i < d.length));
        setSpriteTex(o.label, labelTex(d.length ? '🚚 ' + d.slice(0, 4).map(i => ITEMS[i].emoji).join('') : '🚚 DOCK', { bg: d.length ? (Math.sin(this.time * 6) > 0 ? 'rgba(240,140,0,0.95)' : 'rgba(20,24,40,0.85)') : 'rgba(20,24,40,0.6)' }));
      } else if (s.type === 'bin') {
        const b = view ? view.bin || 0 : 0, full = b >= CFG.binMax;
        o.full.visible = full;
        setSpriteTex(o.label, labelTex(`🗑️ ${b}/${CFG.binMax}`, { bg: full ? (Math.sin(this.time * 8) > 0 ? 'rgba(214,48,49,0.95)' : 'rgba(120,20,20,0.95)') : 'rgba(20,24,40,0.7)', size: 36 }));
      }
    }
    if (!view) return;

    // players
    const seen = new Set();
    for (const p of view.players) {
      seen.add(p.id);
      let e = this.players.get(p.id);
      if (!e) {
        e = makeCharacter(ROLE_LOOK[p.role] || ROLE_LOOK.worker);
        const ring = mesh(G('ring', () => new THREE.RingGeometry(0.42, 0.55, 24).rotateX(-Math.PI / 2)), new THREE.MeshBasicMaterial({ color: SLOT_COLORS[p.slot % 4] }), 0, 0.02, 0, false);
        e.add(ring);
        const lbl = sprite(labelTex(p.name, { bg: SLOT_COLORS[p.slot % 4], fg: '#111', size: 40 }), 2.0, 0.46);
        lbl.position.y = 1.95; e.add(lbl);
        const bar = makeBar(); bar.position.y = 1.65; e.add(bar);
        e.userData.bar = bar; e.userData.role = p.role;
        const pb = sprite(bubbleTex('🙋', '#fff3bf'), 1.0, 1.1); pb.position.y = 2.75; pb.visible = false; e.add(pb);
        e.userData.pingB = pb;
        e.position.set(p.x, 0, p.z);
        this.scene.add(e); this.players.set(p.id, e);
      }
      const isMe = p.id === myId && me;
      const tx = isMe ? me.x : p.x, tz = isMe ? me.z : p.z, try_ = isMe ? me.ry : p.ry;
      if (isMe) e.position.set(tx, 0, tz); else { e.position.x += (tx - e.position.x) * k; e.position.z += (tz - e.position.z) * k; }
      const ud = e.userData;
      ud.body.rotation.y = isMe ? try_ : lerpAngle(ud.body.rotation.y, try_, k);
      const moving = isMe ? me.moving : p.mv;
      const slipping = isMe ? me.slipT > 0 : p.slip;
      this.animChar(e, dt, moving, p.using && p.act > 0, slipping);
      this.setHold(e, p.hold);
      setBar(ud.bar, p.act, 0x4cd964);
      ud.pingB.visible = !!p.ping;
      if (p.ping) { setSpriteTex(ud.pingB, bubbleTex(PING_EMOJI[p.ping] || '❗', '#fff3bf')); ud.pingB.position.y = 2.75 + Math.abs(Math.sin(this.time * 7)) * 0.2; }
    }
    for (const [id, e] of this.players) if (!seen.has(id)) { this.scene.remove(e); this.players.delete(id); }

    // customers
    const cseen = new Set();
    for (const c of view.customers) {
      cseen.add(c.id);
      let e = this.customers.get(c.id);
      if (!e) {
        const L = c.look;
        const look = { body: CLOTHES[L % CLOTHES.length], skin: SKINS[(L >> 3) % SKINS.length], hair: HAIRS[(L >> 5) % HAIRS.length], hat: 'hair', bag: L % 3 === 0 };
        if (c.vip) Object.assign(look, { body: 0xf1c40f, crown: true, bag: false });
        if (c.thief) Object.assign(look, { body: 0x2d3436, hat: 'bandana', hatColor: 0x2d3436, mask: true, bag: true });
        e = makeCharacter(look);
        if (c.thief) {
          const ring = mesh(G('ring', () => new THREE.RingGeometry(0.42, 0.55, 24).rotateX(-Math.PI / 2)), new THREE.MeshBasicMaterial({ color: 0xff2d2d }), 0, 0.02, 0, false);
          ring.visible = false; e.add(ring); e.userData.thiefRing = ring;
        }
        const bub = sprite(bubbleTex('🥤'), 0.85, 0.93); bub.position.y = 2.05; e.add(bub);
        const bar = makeBar(0.8); bar.position.y = 1.62; e.add(bar);
        e.userData.bub = bub; e.userData.bar = bar;
        e.position.set(c.x, 0, c.z); e.scale.setScalar(0.01);
        this.scene.add(e); this.customers.set(c.id, e);
      }
      const ud = e.userData;
      e.position.x += (c.x - e.position.x) * k; e.position.z += (c.z - e.position.z) * k;
      ud.body.rotation.y = lerpAngle(ud.body.rotation.y, c.ry, k);
      const sc = c.st === 'walk' && c.mood && Math.hypot(c.x - DOOR.x, c.z - DOOR.z) < 0.8 ? 0.3 : 0.92;
      e.scale.setScalar(e.scale.x + (sc - e.scale.x) * k);
      const moving = c.st === 'walk' || c.st === 'flee';
      this.animChar(e, dt, moving, c.scan > 0, false, c.st === 'angry');
      // bubble
      let emo = null, col = '#ffffff';
      if (ud.thiefRing) ud.thiefRing.visible = c.st === 'flee';
      if (c.st === 'flee') { emo = '💰'; col = Math.sin(this.time * 12) > 0 ? '#ff6b6b' : '#ffd8d8'; }
      else if (c.mood === 'caught') emo = '😵';
      else if (c.thief && !c.mood) emo = '😏';
      else if (c.st === 'angry') { emo = '💢'; col = '#ff9f9f'; }
      else if (c.mood === 'happy') emo = '😊';
      else if (c.mood === 'mad') { emo = '😠'; col = '#ff9f9f'; }
      else if (c.mood === 'sad') emo = '😞';
      else if (c.st === 'wait') { emo = ITEMS[c.want].emoji; col = Math.sin(this.time * 8) > 0 ? '#fff3bf' : '#ffffff'; }
      else if (c.want >= 0) emo = ITEMS[c.want].emoji;
      else if (c.st === 'queue' || c.st === 'walk') emo = '🛒';
      ud.bub.visible = !!emo;
      if (emo) setSpriteTex(ud.bub, bubbleTex(emo, col));
      ud.bub.position.y = 2.15 + (c.st === 'angry' ? Math.abs(Math.sin(this.time * 9)) * 0.15 : 0);
      // bars: scanning / calming progress or patience
      if (c.st === 'angry') setBar(ud.bar, c.calm > 0 ? c.calm : c.at / 12, c.calm > 0 ? 0x74b9ff : 0xff4d4d);
      else if (c.scan > 0) setBar(ud.bar, c.scan, 0x74b9ff);
      else if (!c.mood && (c.st === 'wait' || c.st === 'queue')) setBar(ud.bar, Math.max(0.02, c.pat), c.pat > 0.5 ? 0x4cd964 : c.pat > 0.25 ? 0xffc93c : 0xff4d4d);
      else ud.bar.visible = false;
    }
    for (const [id, e] of this.customers) if (!cseen.has(id)) { this.scene.remove(e); this.customers.delete(id); }

    // floor items
    const iseen = new Set();
    for (const it of view.items) {
      iseen.add(it.id);
      let e = this.items.get(it.id);
      if (!e) {
        e = itemMesh(it);
        if (e.userData.mop) { e.userData.mop.rotation.z = Math.PI / 2 - 0.1; e.userData.mop.position.y = 0.06; }
        this.scene.add(e); this.items.set(it.id, e);
      }
      e.position.set(it.x, 0, it.z);
      if (it.k === 'cash' || it.k === 'crate') e.position.y = Math.abs(Math.sin(this.time * 3 + it.id)) * 0.05;
    }
    for (const [id, e] of this.items) if (!iseen.has(id)) { this.scene.remove(e); this.items.delete(id); }

    // spills
    const sseen = new Set();
    for (const sp of view.spills) {
      sseen.add(sp.id);
      let e = this.spills.get(sp.id);
      if (!e) {
        e = new THREE.Group();
        const mat = new THREE.MeshBasicMaterial({ color: 0x4aa3df, transparent: true, opacity: 0.8 });
        for (let i = 0; i < 4; i++) {
          const a = (sp.id * 1.7 + i * 2.1), rr = i ? 0.25 + ((sp.id * 13 + i * 7) % 10) / 40 : 0.5;
          const m = new THREE.Mesh(G('blob', () => new THREE.CircleGeometry(1, 20).rotateX(-Math.PI / 2)), mat);
          m.scale.setScalar(rr); m.position.set(i ? Math.cos(a) * 0.4 : 0, 0.015 + i * 0.001, i ? Math.sin(a) * 0.3 : 0);
          e.add(m);
        }
        const shine = new THREE.Mesh(G('blob', () => new THREE.CircleGeometry(1, 20).rotateX(-Math.PI / 2)), new THREE.MeshBasicMaterial({ color: 0xd6f0ff }));
        shine.scale.set(0.12, 1, 0.07); shine.position.set(-0.15, 0.02, -0.1); e.add(shine);
        e.position.set(sp.x, 0, sp.z);
        e.scale.setScalar(0.01);
        this.scene.add(e); this.spills.set(sp.id, e);
      }
      const target = 1 - sp.p * 0.75;
      e.scale.setScalar(e.scale.x + (target - e.scale.x) * k);
    }
    for (const [id, e] of this.spills) if (!sseen.has(id)) { this.scene.remove(e); this.spills.delete(id); }

    // doors open when someone is near
    let open = 0;
    for (const c of view.customers) if (Math.hypot(c.x - DOOR.x, c.z - DOOR.z) < 2.2) open = 1;
    this.doorOpen = (this.doorOpen || 0) + (open - (this.doorOpen || 0)) * k;
    this.doorL.position.x = DOOR.x - 0.6 - this.doorOpen * 1.1;
    this.doorR.position.x = DOOR.x + 0.6 + this.doorOpen * 1.1;
  }

  setHold(e, hold) {
    const ud = e.userData;
    const key = hold ? hold.k + (hold.item ?? '') : '';
    if (ud.holdKey !== key) {
      ud.hold.clear();
      if (hold) {
        const m = itemMesh(hold);
        if (hold.k === 'mop') { m.position.set(0.3, -0.5, -0.1); m.rotation.x = 0.5; }
        else if (hold.k === 'crate') m.position.y = -0.12;
        else if (hold.k === 'trash') m.position.y = -0.05;
        else if (hold.k === 'bag') m.position.y = -0.2;
        ud.hold.add(m);
      }
      ud.holdKey = key;
    }
  }

  animChar(e, dt, moving, working, slipping, angry) {
    const ud = e.userData;
    ud.t += dt * (moving ? 1 : 0.4);
    const t = ud.t;
    const holding = ud.hold.children.length > 0;
    ud.inner.position.y = moving ? Math.abs(Math.sin(t * 13)) * 0.09 : Math.sin(this.time * 2 + t) * 0.015;
    ud.inner.rotation.z = slipping ? Math.sin(this.time * 25) * 0.4 : moving ? Math.sin(t * 13) * 0.06 : 0;
    ud.inner.rotation.x = slipping ? -0.5 : 0;
    if (angry) ud.inner.position.y = Math.abs(Math.sin(this.time * 14)) * 0.12;
    if (holding) {
      ud.handL.position.set(-0.24, 0.72, 0.36); ud.handR.position.set(0.24, 0.72, 0.36);
    } else if (working) {
      const w = Math.sin(this.time * 22) * 0.1;
      ud.handL.position.set(-0.22, 0.75 + w, 0.36); ud.handR.position.set(0.22, 0.75 - w, 0.36);
    } else {
      const s = moving ? Math.sin(t * 13) * 0.15 : 0;
      ud.handL.position.set(-0.34, 0.58, 0.05 + s); ud.handR.position.set(0.34, 0.58, 0.05 - s);
    }
    if (holding && ud.hold.children[0].userData.mop) ud.hold.children[0].rotation.z = working ? Math.sin(this.time * 14) * 0.4 : 0;
  }

  setMarker(t) {
    if (!t || t.x === undefined) { this.marker.visible = false; return; }
    this.marker.visible = true;
    this.marker.material.color.setHex(t.a === 'deny' ? 0xff6b6b : 0xffe066);
    this.marker.position.set(t.x, 2.6 + Math.sin(this.time * 6) * 0.12, t.z);
  }

  floatText(text, x, z, color = '#ffe066', y = 1.8) {
    const s = sprite(floatTex(text, color), 1.5, 0.56);
    s.position.set(x, y, z); this.scene.add(s);
    this.floaters.push({ s, life: 1.4 });
  }

  update(dt) {
    if (this.rain.visible) {
      const a = this.rain.geometry.attributes.position;
      for (let i = 0; i < a.count; i++) { let y = a.getY(i) - dt * 16; if (y < 0) y += 14; a.setY(i, y); }
      a.needsUpdate = true;
    }
    for (const f of this.floaters) {
      f.life -= dt; f.s.position.y += dt * 1.0;
      f.s.material.opacity = Math.min(1, f.life * 1.5);
    }
    this.floaters = this.floaters.filter(f => { if (f.life <= 0) { this.scene.remove(f.s); f.s.material.dispose(); return false; } return true; });
  }

  clearDynamic() {
    for (const map of [this.players, this.customers, this.items, this.spills]) { for (const e of map.values()) this.scene.remove(e); map.clear(); }
    this.marker.visible = false;
  }

  render() {
    if (window.innerWidth !== this._w || window.innerHeight !== this._h) { this._w = window.innerWidth; this._h = window.innerHeight; this.resize(); }
    this.renderer.render(this.scene, this.camera);
  }
}

const PING_EMOJI = { help: '🙋', crates: '📦', cash: '💵', spill: '💦', thief: '🦹', ok: '👍' };

function lerpAngle(a, b, k) {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * k;
}
