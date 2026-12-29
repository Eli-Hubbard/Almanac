import type { AmbientSound } from '../types';

let ctx: AudioContext | null = null;
let gainNode: GainNode | null = null;
let activeSource: AudioNode | null = null;
let pageTimer: number | null = null;
let currentMode: AmbientSound = 'off';

function ensureCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!ctx) ctx = new Ctor();
  if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
  return ctx;
}

function makeNoiseBuffer(audio: AudioContext, type: 'brown' | 'pink', seconds = 3): AudioBuffer {
  const len = audio.sampleRate * seconds;
  const buf = audio.createBuffer(1, len, audio.sampleRate);
  const out = buf.getChannelData(0);
  if (type === 'brown') {
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      out[i] = last * 3.2;
    }
  } else {
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + w * 0.029;
      b1 = 0.985 * b1 + w * 0.032;
      b2 = 0.95 * b2 + w * 0.048;
      out[i] = (b0 + b1 + b2 + w * 0.1) * 0.6;
    }
  }
  return buf;
}

export function stopAmbientSound(): void {
  if (pageTimer !== null) {
    window.clearInterval(pageTimer);
    pageTimer = null;
  }
  if (activeSource && 'stop' in activeSource && typeof (activeSource as AudioBufferSourceNode).stop === 'function') {
    try {
      (activeSource as AudioBufferSourceNode).stop();
    } catch {
      // ignore
    }
  }
  activeSource = null;
  if (gainNode) {
    gainNode.disconnect();
    gainNode = null;
  }
  currentMode = 'off';
}

export function setAmbientSound(mode: AmbientSound, volume = 0.22): void {
  if (mode === currentMode) return;
  stopAmbientSound();
  if (mode === 'off') return;
  const audio = ensureCtx();
  if (!audio) return;

  currentMode = mode;
  const master = audio.createGain();
  master.gain.setValueAtTime(0.001, audio.currentTime);
  master.gain.linearRampToValueAtTime(volume, audio.currentTime + 0.6);
  master.connect(audio.destination);
  gainNode = master;

  if (mode === 'rain') {
    const src = audio.createBufferSource();
    src.buffer = makeNoiseBuffer(audio, 'pink', 3);
    src.loop = true;
    const lp = audio.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1450;
    const hp = audio.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 320;
    src.connect(lp);
    lp.connect(hp);
    hp.connect(master);
    src.start();
    activeSource = src;
  } else if (mode === 'fire') {
    const src = audio.createBufferSource();
    src.buffer = makeNoiseBuffer(audio, 'brown', 4);
    src.loop = true;
    const lp = audio.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 420;
    src.connect(lp);
    lp.connect(master);
    src.start();
    activeSource = src;
  } else if (mode === 'pages') {
    // Gentle soft room bed + occasional distant page turn rustle
    const bed = audio.createBufferSource();
    bed.buffer = makeNoiseBuffer(audio, 'brown', 4);
    bed.loop = true;
    const lp = audio.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 220;
    const bedGain = audio.createGain();
    bedGain.gain.value = 0.25;
    bed.connect(lp);
    lp.connect(bedGain);
    bedGain.connect(master);
    bed.start();
    activeSource = bed;

    pageTimer = window.setInterval(() => {
      if (!ctx || !gainNode || currentMode !== 'pages') return;
      const rustle = ctx.createBufferSource();
      rustle.buffer = makeNoiseBuffer(ctx, 'pink', 0.28);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1800 + Math.random() * 800;
      const rg = ctx.createGain();
      rg.gain.setValueAtTime(0.001, ctx.currentTime);
      rg.gain.linearRampToValueAtTime(0.18, ctx.currentTime + 0.06);
      rg.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.26);
      rustle.connect(bp);
      bp.connect(rg);
      rg.connect(gainNode);
      rustle.start();
    }, 6500);
  }
}
