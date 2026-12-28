// Procedural Web Audio sound effects for the 3D Library & Study Timer.
// 100% offline, zero external audio assets, gracefully handles autoplay limits.

const MUTE_KEY = 'almanac-sound-muted';

let audioCtx: AudioContext | null = null;
let noiseBuffer: AudioBuffer | null = null;
let stepParity = 0;

export function isSoundMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setSoundMuted(muted: boolean): void {
  try {
    localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
  } catch {
    // Ignore storage errors in private browsing
  }
}

function getContext(): AudioContext | null {
  if (isSoundMuted()) return null;
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  try {
    if (!audioCtx) {
      audioCtx = new Ctx();
    }
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume().catch(() => undefined);
    }
    return audioCtx;
  } catch {
    return null;
  }
}

function getNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (noiseBuffer && noiseBuffer.sampleRate === ctx.sampleRate) return noiseBuffer;
  const len = Math.floor(ctx.sampleRate * 0.5);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  noiseBuffer = buf;
  return buf;
}

export function playFootstep(onRug = false): void {
  const ctx = getContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  stepParity = 1 - stepParity;

  // Soft heel resonance
  const osc = ctx.createOscillator();
  const oscGain = ctx.createGain();
  const baseFreq = onRug ? 95 : 152;
  const freq = baseFreq + (stepParity ? 12 : -10) + (Math.random() - 0.5) * 18;
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(freq, now);
  osc.frequency.exponentialRampToValueAtTime(onRug ? 48 : 66, now + 0.065);
  oscGain.gain.setValueAtTime(onRug ? 0.045 : 0.055, now);
  oscGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.075);
  osc.connect(oscGain).connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.08);

  // Subtle sole brush noise
  const src = ctx.createBufferSource();
  src.buffer = getNoiseBuffer(ctx);
  const filter = ctx.createBiquadFilter();
  filter.type = onRug ? 'lowpass' : 'bandpass';
  filter.frequency.setValueAtTime(onRug ? 460 + Math.random() * 140 : 1200 + Math.random() * 260, now);
  filter.Q.value = onRug ? 0.8 : 1.7;
  const nGain = ctx.createGain();
  nGain.gain.setValueAtTime(0.001, now);
  nGain.gain.linearRampToValueAtTime(onRug ? 0.028 : 0.024, now + 0.012);
  nGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.07);
  src.connect(filter).connect(nGain).connect(ctx.destination);
  src.start(now, Math.random() * 0.2, 0.08);
}

export function playChairSit(): void {
  const ctx = getContext();
  if (!ctx) return;
  const now = ctx.currentTime;

  // Soft wooden chair scoot
  const src = ctx.createBufferSource();
  src.buffer = getNoiseBuffer(ctx);
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(420, now);
  filter.frequency.exponentialRampToValueAtTime(240, now + 0.19);
  filter.Q.value = 3.2;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.linearRampToValueAtTime(0.055, now + 0.03);
  gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.21);
  src.connect(filter).connect(gain).connect(ctx.destination);
  src.start(now, 0.05, 0.22);

  // Subtle cushion/settle thump
  const osc = ctx.createOscillator();
  const oGain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(115, now + 0.11);
  osc.frequency.exponentialRampToValueAtTime(58, now + 0.24);
  oGain.gain.setValueAtTime(0.001, now + 0.11);
  oGain.gain.linearRampToValueAtTime(0.075, now + 0.13);
  oGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.27);
  osc.connect(oGain).connect(ctx.destination);
  osc.start(now + 0.11);
  osc.stop(now + 0.28);
}

export function playChairStand(): void {
  const ctx = getContext();
  if (!ctx) return;
  const now = ctx.currentTime;

  const src = ctx.createBufferSource();
  src.buffer = getNoiseBuffer(ctx);
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(270, now);
  filter.frequency.exponentialRampToValueAtTime(510, now + 0.16);
  filter.Q.value = 2.8;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.linearRampToValueAtTime(0.04, now + 0.025);
  gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.17);
  src.connect(filter).connect(gain).connect(ctx.destination);
  src.start(now, 0.1, 0.18);
}

export function playBookPull(): void {
  const ctx = getContext();
  if (!ctx) return;
  const now = ctx.currentTime;

  const src = ctx.createBufferSource();
  src.buffer = getNoiseBuffer(ctx);
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(1600, now);
  filter.frequency.exponentialRampToValueAtTime(3400, now + 0.095);
  filter.Q.value = 1.4;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.linearRampToValueAtTime(0.045, now + 0.018);
  gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.125);
  src.connect(filter).connect(gain).connect(ctx.destination);
  src.start(now, Math.random() * 0.15, 0.13);
}

export function playShelfTap(): void {
  const ctx = getContext();
  if (!ctx) return;
  const now = ctx.currentTime;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(220, now);
  osc.frequency.exponentialRampToValueAtTime(92, now + 0.08);
  gain.gain.setValueAtTime(0.065, now);
  gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.09);
  osc.connect(gain).connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.095);
}

export function playFloorTap(): void {
  const ctx = getContext();
  if (!ctx) return;
  const now = ctx.currentTime;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(520, now);
  osc.frequency.exponentialRampToValueAtTime(260, now + 0.04);
  gain.gain.setValueAtTime(0.025, now);
  gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.045);
  osc.connect(gain).connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.05);
}

export function playComputerClick(): void {
  const ctx = getContext();
  if (!ctx) return;
  const now = ctx.currentTime;

  [0, 0.055].forEach((offset, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(i === 0 ? 1180 : 780, now + offset);
    gain.gain.setValueAtTime(0.022, now + offset);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + offset + 0.028);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now + offset);
    osc.stop(now + offset + 0.03);
  });
}

export function playTimerStart(): void {
  const ctx = getContext();
  if (!ctx) return;
  const now = ctx.currentTime;

  // Tactile switch click + warm bell harmonic fifth
  [523.25, 783.99].forEach((freq, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now + idx * 0.05);
    gain.gain.setValueAtTime(0.001, now + idx * 0.05);
    gain.gain.linearRampToValueAtTime(idx === 0 ? 0.055 : 0.038, now + idx * 0.05 + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + idx * 0.05 + 0.55);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now + idx * 0.05);
    osc.stop(now + idx * 0.05 + 0.6);
  });
}

export function playTimerComplete(): void {
  const ctx = getContext();
  if (!ctx) return;
  const now = ctx.currentTime;

  // Warm singing-bowl chord (C5, E5, G5)
  [523.25, 659.25, 783.99].forEach((freq, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    const start = now + idx * 0.08;
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(0.052, start + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0006, start + 1.45);
    osc.connect(gain).connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 1.5);
  });
}

export function playDrawerOpen(): void {
  const ctx = getContext();
  if (!ctx) return;
  const now = ctx.currentTime;

  // Soft oak drawer slide + brass latch tick
  const src = ctx.createBufferSource();
  src.buffer = getNoiseBuffer(ctx);
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(320, now);
  filter.frequency.exponentialRampToValueAtTime(640, now + 0.22);
  filter.Q.value = 2.6;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.linearRampToValueAtTime(0.06, now + 0.03);
  gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.25);
  src.connect(filter).connect(gain).connect(ctx.destination);
  src.start(now, 0.04, 0.27);

  const latch = ctx.createOscillator();
  const lGain = ctx.createGain();
  latch.type = 'triangle';
  latch.frequency.setValueAtTime(840, now);
  latch.frequency.exponentialRampToValueAtTime(420, now + 0.04);
  lGain.gain.setValueAtTime(0.035, now);
  lGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.045);
  latch.connect(lGain).connect(ctx.destination);
  latch.start(now);
  latch.stop(now + 0.05);
}

export function playDrawerClose(): void {
  const ctx = getContext();
  if (!ctx) return;
  const now = ctx.currentTime;

  const src = ctx.createBufferSource();
  src.buffer = getNoiseBuffer(ctx);
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(520, now);
  filter.frequency.exponentialRampToValueAtTime(210, now + 0.16);
  filter.Q.value = 2.8;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.linearRampToValueAtTime(0.048, now + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.18);
  src.connect(filter).connect(gain).connect(ctx.destination);
  src.start(now, 0.08, 0.19);
}

export function playCardFlip(): void {
  const ctx = getContext();
  if (!ctx) return;
  const now = ctx.currentTime;

  const src = ctx.createBufferSource();
  src.buffer = getNoiseBuffer(ctx);
  const filter = ctx.createBiquadFilter();
  filter.type = 'highpass';
  filter.frequency.setValueAtTime(1900, now);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.linearRampToValueAtTime(0.032, now + 0.014);
  gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.085);
  src.connect(filter).connect(gain).connect(ctx.destination);
  src.start(now, Math.random() * 0.2, 0.09);
}

export function playPageFlip(): void {
  const ctx = getContext();
  if (!ctx) return;
  const now = ctx.currentTime;

  const src = ctx.createBufferSource();
  src.buffer = getNoiseBuffer(ctx);
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(2200, now);
  filter.frequency.exponentialRampToValueAtTime(1100, now + 0.15);
  filter.Q.value = 1.2;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.linearRampToValueAtTime(0.038, now + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.17);
  src.connect(filter).connect(gain).connect(ctx.destination);
  src.start(now, Math.random() * 0.15, 0.18);
}

export function playStampMark(): void {
  const ctx = getContext();
  if (!ctx) return;
  const now = ctx.currentTime;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(360, now);
  osc.frequency.exponentialRampToValueAtTime(140, now + 0.07);
  gain.gain.setValueAtTime(0.045, now);
  gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.08);
  osc.connect(gain).connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.085);
}
