// Touch joystick + buttons, plus keyboard for desktop testing.
export class Input {
  constructor(root) {
    this.x = 0; this.z = 0;
    this.use = false;
    this.dashQueued = false;
    this.grabQueued = false;
    this.keys = new Set();
    this.enabled = false;
    this.onUseChange = () => {};
    this.onGrab = () => {};

    const zone = root.querySelector('#stick-zone');
    const base = root.querySelector('#stick-base');
    const knob = root.querySelector('#stick-knob');
    let stickId = null, cx = 0, cy = 0;
    const R = 55;
    const setStick = (dx, dy) => {
      const d = Math.hypot(dx, dy), m = Math.min(d, R);
      const nx = d ? dx / d : 0, ny = d ? dy / d : 0;
      knob.style.transform = `translate(${nx * m}px, ${ny * m}px)`;
      const mag = m / R < 0.15 ? 0 : Math.min(1, m / R * 1.15);
      this.sx = nx * mag; this.sz = ny * mag;
    };
    this.sx = 0; this.sz = 0;
    zone.addEventListener('pointerdown', e => {
      if (stickId !== null) return;
      stickId = e.pointerId; cx = e.clientX; cy = e.clientY;
      zone.setPointerCapture(e.pointerId);
      base.style.left = cx + 'px'; base.style.top = cy + 'px';
      base.classList.add('active');
      setStick(0, 0);
      e.preventDefault();
    });
    zone.addEventListener('pointermove', e => { if (e.pointerId === stickId) setStick(e.clientX - cx, e.clientY - cy); });
    const end = e => { if (e.pointerId !== stickId) return; stickId = null; setStick(0, 0); base.classList.remove('active'); knob.style.transform = ''; };
    zone.addEventListener('pointerup', end); zone.addEventListener('pointercancel', end);

    const btn = (id, down, up) => {
      const el = root.querySelector(id);
      el.addEventListener('pointerdown', e => { e.preventDefault(); el.setPointerCapture(e.pointerId); el.classList.add('down'); down(); });
      const u = e => { el.classList.remove('down'); up && up(); };
      el.addEventListener('pointerup', u); el.addEventListener('pointercancel', u);
    };
    btn('#btn-grab', () => this.onGrab());
    btn('#btn-use', () => this.setUse(true, 'touch'), () => this.setUse(false, 'touch'));
    btn('#btn-dash', () => { this.dashQueued = true; });

    window.addEventListener('keydown', e => {
      if (e.target.tagName === 'INPUT') return;
      const k = e.key.toLowerCase();
      if (e.repeat) return;
      this.keys.add(k);
      if (k === ' ' || k === 'j') { e.preventDefault(); this.onGrab(); }
      if (k === 'e' || k === 'k') this.setUse(true, 'key');
      if (k === 'shift' || k === 'l') this.dashQueued = true;
    });
    window.addEventListener('keyup', e => {
      const k = e.key.toLowerCase();
      this.keys.delete(k);
      if (k === 'e' || k === 'k') this.setUse(false, 'key');
    });
    window.addEventListener('blur', () => { this.keys.clear(); this.setUse(false, 'key'); this.setUse(false, 'touch'); });
    this.useSrc = new Set();
  }

  setUse(on, src) {
    if (on) this.useSrc.add(src); else this.useSrc.delete(src);
    const v = this.useSrc.size > 0;
    if (v !== this.use) { this.use = v; this.onUseChange(v); }
  }

  read() {
    let x = this.sx, z = this.sz;
    const K = this.keys;
    let kx = (K.has('d') || K.has('arrowright') ? 1 : 0) - (K.has('a') || K.has('arrowleft') ? 1 : 0);
    let kz = (K.has('s') || K.has('arrowdown') ? 1 : 0) - (K.has('w') || K.has('arrowup') ? 1 : 0);
    if (kx || kz) { const d = Math.hypot(kx, kz); x = kx / d; z = kz / d; }
    return { x, z };
  }
}
