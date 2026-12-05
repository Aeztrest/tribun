import confetti from "canvas-confetti";

// Goal effects: confetti in the scorer's colours, a stadium roar and a whistle made with
// WebAudio (no audio files, nothing to license), and a vibration on phones.

let ctx: AudioContext | null = null;
let soundOn = false;

export function enableSound() {
  if (!ctx) ctx = new AudioContext();
  void ctx.resume();
  soundOn = true;
}
export const isSoundOn = () => soundOn;

function noiseBuffer(ac: AudioContext, seconds: number) {
  const buf = ac.createBuffer(1, ac.sampleRate * seconds, ac.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

export function roar(seconds = 3.5, peak = 0.5) {
  if (!soundOn || !ctx) return;
  const ac = ctx;
  const src = ac.createBufferSource();
  src.buffer = noiseBuffer(ac, seconds);
  const band = ac.createBiquadFilter();
  band.type = "bandpass";
  band.frequency.value = 700;
  band.Q.value = 0.6;
  const g = ac.createGain();
  const t0 = ac.currentTime;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(peak, t0 + 0.35);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + seconds);
  src.connect(band).connect(g).connect(ac.destination);
  src.start();
}

export function whistle(blasts = 1) {
  if (!soundOn || !ctx) return;
  const ac = ctx;
  for (let i = 0; i < blasts; i++) {
    const t0 = ac.currentTime + i * 0.45;
    const o = ac.createOscillator();
    const lfo = ac.createOscillator();
    const lg = ac.createGain();
    const g = ac.createGain();
    o.frequency.value = 2900;
    lfo.frequency.value = 38;
    lg.gain.value = 120;
    lfo.connect(lg).connect(o.frequency);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.12, t0 + 0.03);
    g.gain.setValueAtTime(0.12, t0 + 0.3);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.38);
    o.connect(g).connect(ac.destination);
    o.start(t0);
    lfo.start(t0);
    o.stop(t0 + 0.4);
    lfo.stop(t0 + 0.4);
  }
}

export function coin() {
  if (!soundOn || !ctx) return;
  const ac = ctx;
  [988, 1319].forEach((f, i) => {
    const t0 = ac.currentTime + i * 0.08;
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = "square";
    o.frequency.value = f;
    g.gain.setValueAtTime(0.06, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.25);
    o.connect(g).connect(ac.destination);
    o.start(t0);
    o.stop(t0 + 0.26);
  });
}

export function goalFx(color: string) {
  const colors = [color, "#ffffff", "#ffd24a"];
  const end = Date.now() + 1600;
  const frame = () => {
    confetti({ particleCount: 6, angle: 60, spread: 60, origin: { x: 0, y: 0.7 }, colors, disableForReducedMotion: true });
    confetti({ particleCount: 6, angle: 120, spread: 60, origin: { x: 1, y: 0.7 }, colors, disableForReducedMotion: true });
    if (Date.now() < end) requestAnimationFrame(frame);
  };
  frame();
  confetti({ particleCount: 140, spread: 100, startVelocity: 45, origin: { y: 0.45 }, colors, disableForReducedMotion: true });
  roar();
  whistle(1);
  navigator.vibrate?.([120, 60, 120, 60, 300]);
}

export function cardFx() {
  whistle(2);
  navigator.vibrate?.([80, 40, 80]);
}

// ---- Presentation sounds (all synthesised) --------------------------------------------------

function tone(freq: number, at: number, dur: number, gain: number, type: OscillatorType = "sine", toFreq?: number) {
  if (!soundOn || !ctx) return;
  const ac = ctx;
  const o = ac.createOscillator();
  const g = ac.createGain();
  const t0 = ac.currentTime + at;
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  if (toFreq) o.frequency.exponentialRampToValueAtTime(toFreq, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(ac.destination);
  o.start(t0);
  o.stop(t0 + dur + 0.05);
}

/** Air rushing past: filtered noise sweeping up then down, for the phone spinning in. */
export function whoosh(seconds = 1.3, peak = 0.35) {
  if (!soundOn || !ctx) return;
  const ac = ctx;
  const src = ac.createBufferSource();
  src.buffer = noiseBuffer(ac, seconds);
  const band = ac.createBiquadFilter();
  band.type = "bandpass";
  band.Q.value = 1.2;
  const t0 = ac.currentTime;
  band.frequency.setValueAtTime(300, t0);
  band.frequency.exponentialRampToValueAtTime(2400, t0 + seconds * 0.55);
  band.frequency.exponentialRampToValueAtTime(500, t0 + seconds);
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(peak, t0 + seconds * 0.5);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + seconds);
  src.connect(band).connect(g).connect(ac.destination);
  src.start();
}

/** Deep landing hit. */
export function thud() {
  tone(140, 0, 0.45, 0.6, "sine", 45);
  tone(70, 0, 0.6, 0.35, "triangle", 35);
}

/** Bright two-note chime (a "ready" sound). */
export function chime() {
  tone(880, 0, 0.6, 0.18);
  tone(1320, 0.09, 0.8, 0.14);
  tone(1760, 0.18, 0.9, 0.08);
}

/** Short tick for words and chips appearing. */
export function tick(pitch = 1) {
  tone(1800 * pitch, 0, 0.06, 0.08, "square", 900 * pitch);
}

/** Soft bubble pop. */
export function pop() {
  tone(420, 0, 0.14, 0.2, "sine", 900);
}
