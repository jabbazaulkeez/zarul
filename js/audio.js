// Tiny WebAudio synth: sound effects + a cheerful background loop. No asset files needed.
let ctx = null, master = null, musicGain = null, musicTimer = null;
let muted = false;
try { muted = localStorage.getItem('mm-muted') === '1'; } catch {}

export function unlockAudio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = muted ? 0 : 0.6; master.connect(ctx.destination);
    musicGain = ctx.createGain(); musicGain.gain.value = 0.16; musicGain.connect(master);
  }
  if (ctx.state === 'suspended') ctx.resume();
}
export function isMuted() { return muted; }
export function toggleMute() {
  muted = !muted;
  try { localStorage.setItem('mm-muted', muted ? '1' : '0'); } catch {}
  if (master) master.gain.value = muted ? 0 : 0.6;
  return muted;
}

function tone(freq, dur, { type = 'square', vol = 0.25, slide = 0, delay = 0, dest } = {}) {
  if (!ctx) return;
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g); g.connect(dest || master);
  o.start(t); o.stop(t + dur + 0.02);
}
function noise(dur, vol = 0.2, freq = 1200) {
  if (!ctx) return;
  const len = Math.floor(ctx.sampleRate * dur);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource(); src.buffer = buf;
  const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq;
  const g = ctx.createGain(); g.gain.value = vol;
  src.connect(f); f.connect(g); g.connect(master); src.start();
}

export const sfx = {
  coin() { tone(988, 0.08, { vol: 0.18 }); tone(1319, 0.25, { vol: 0.18, delay: 0.07 }); },
  bank() { [784, 988, 1175, 1568].forEach((f, i) => tone(f, 0.15, { vol: 0.15, delay: i * 0.06 })); },
  pick() { tone(520, 0.08, { type: 'triangle', vol: 0.3, slide: 300 }); },
  drop() { tone(300, 0.1, { type: 'triangle', vol: 0.3, slide: -150 }); },
  stock() { tone(660, 0.07, { type: 'triangle', vol: 0.25 }); tone(880, 0.12, { type: 'triangle', vol: 0.25, delay: 0.07 }); },
  slip() { tone(900, 0.35, { type: 'sawtooth', vol: 0.12, slide: -700 }); noise(0.2, 0.15, 2500); },
  spill() { noise(0.25, 0.25, 800); tone(200, 0.15, { type: 'sine', vol: 0.3, slide: -100 }); },
  clean() { noise(0.15, 0.15, 3000); tone(1200, 0.15, { type: 'sine', vol: 0.15, slide: 600, delay: 0.1 }); },
  angry() { tone(180, 0.18, { type: 'sawtooth', vol: 0.18 }); tone(150, 0.25, { type: 'sawtooth', vol: 0.18, delay: 0.15 }); },
  calm() { tone(523, 0.1, { type: 'sine', vol: 0.25 }); tone(784, 0.2, { type: 'sine', vol: 0.25, delay: 0.1 }); },
  lost() { tone(400, 0.2, { type: 'square', vol: 0.12, slide: -250 }); tone(250, 0.35, { type: 'square', vol: 0.12, slide: -120, delay: 0.18 }); },
  deny() { tone(150, 0.12, { type: 'square', vol: 0.12 }); },
  order() { tone(700, 0.06, { vol: 0.12 }); tone(700, 0.06, { vol: 0.12, delay: 0.09 }); },
  deliver() { tone(392, 0.1, { type: 'triangle', vol: 0.3 }); tone(523, 0.1, { type: 'triangle', vol: 0.3, delay: 0.1 }); tone(659, 0.2, { type: 'triangle', vol: 0.3, delay: 0.2 }); },
  door() { tone(1046, 0.12, { type: 'sine', vol: 0.12 }); tone(784, 0.2, { type: 'sine', vol: 0.12, delay: 0.12 }); },
  tick() { tone(1500, 0.04, { type: 'square', vol: 0.08 }); },
  start() { [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.18, { type: 'square', vol: 0.15, delay: i * 0.1 })); },
  end() { [1046, 784, 659, 523, 784, 1046].forEach((f, i) => tone(f, 0.2, { type: 'square', vol: 0.15, delay: i * 0.12 })); },
};

// background music: simple bouncy chord progression + bass + melody
const PROG = [[0, 4, 7], [5, 9, 12], [7, 11, 14], [5, 9, 12]];
const MEL = [12, 14, 16, 19, 16, 14, 12, 7, 9, 12, 14, 12, 11, 7, 9, 11];
export function startMusic() {
  if (!ctx || musicTimer) return;
  let step = 0;
  const base = 261.63;
  const f = st => base * Math.pow(2, st / 12);
  const beat = 0.2;
  let next = ctx.currentTime + 0.05;
  musicTimer = setInterval(() => {
    while (next < ctx.currentTime + 0.3) {
      const bar = Math.floor(step / 8) % 4, chord = PROG[bar];
      const delay = next - ctx.currentTime;
      if (step % 2 === 0) tone(f(chord[0] - 12), beat * 1.6, { type: 'triangle', vol: 0.5, delay, dest: musicGain });
      if (step % 4 === 2) chord.forEach(n => tone(f(n), beat * 0.8, { type: 'square', vol: 0.08, delay, dest: musicGain }));
      if (step % 2 === 1 || step % 8 === 0) tone(f(MEL[(step >> 1) % MEL.length] + (bar === 2 ? 2 : 0)), beat * 0.9, { type: 'square', vol: 0.12, delay, dest: musicGain });
      next += beat; step++;
    }
  }, 100);
}
export function stopMusic() { clearInterval(musicTimer); musicTimer = null; }
