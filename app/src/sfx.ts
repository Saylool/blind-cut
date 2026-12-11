// Small synthesized table sounds (no audio files): a rubber-stamp thump and a wooden
// lid creak. Played only after a user gesture; a header toggle mutes them.
let ctx: AudioContext | null = null;
let muted = localStorage.getItem("blindcut-muted") === "1";

export const isMuted = () => muted;
export function setMuted(m: boolean) {
  muted = m;
  localStorage.setItem("blindcut-muted", m ? "1" : "0");
}

function ac(): AudioContext | null {
  if (muted) return null;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function noiseBurst(a: AudioContext, at: number, dur: number, freq: number, q: number, gain: number) {
  const len = Math.floor(a.sampleRate * dur);
  const buf = a.createBuffer(1, len, a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
  const src = a.createBufferSource();
  src.buffer = buf;
  const f = a.createBiquadFilter();
  f.type = "bandpass";
  f.frequency.value = freq;
  f.Q.value = q;
  const g = a.createGain();
  g.gain.value = gain;
  src.connect(f).connect(g).connect(a.destination);
  src.start(at);
}

/** Rubber stamp hitting paper on a wooden table. */
export function stampSound() {
  const a = ac();
  if (!a) return;
  const t = a.currentTime + 0.01;
  const o = a.createOscillator();
  const g = a.createGain();
  o.frequency.setValueAtTime(120, t);
  o.frequency.exponentialRampToValueAtTime(55, t + 0.12);
  g.gain.setValueAtTime(0.35, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
  o.connect(g).connect(a.destination);
  o.start(t);
  o.stop(t + 0.2);
  noiseBurst(a, t, 0.06, 1800, 0.8, 0.25);
}

/** A crate lid being pried up. */
export function lidSound() {
  const a = ac();
  if (!a) return;
  const t = a.currentTime + 0.01;
  noiseBurst(a, t, 0.18, 700, 4, 0.18);
  noiseBurst(a, t + 0.12, 0.1, 380, 2, 0.12);
}
