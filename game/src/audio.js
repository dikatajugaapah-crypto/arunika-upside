// ARUNIKA UPSIDE — procedural sound.
//
// No samples ship with the game. The bed is four detuned oscillators through a
// breathing low-pass, plus looped soft noise standing in for wind. One-shots
// are short envelopes: a knock per block broken, a lighter tap for building, a
// rising sweep on a flip and a bell for each sky crystal. The per-material
// table lives in one place so the whole palette stays coherent.

const BLOCK_VOICE = {
  1: { pitch: 196, shape: 'triangle', level: 0.09 },
  2: { pitch: 165, shape: 'triangle', level: 0.1 },
  3: { pitch: 139, shape: 'square', level: 0.08 },
  4: { pitch: 92, shape: 'sawtooth', level: 0.12 },
  5: { pitch: 523, shape: 'sine', level: 0.07 },
  6: { pitch: 330, shape: 'triangle', level: 0.09 },
  7: { pitch: 415, shape: 'sine', level: 0.08 },
  8: { pitch: 118, shape: 'square', level: 0.09 },
  9: { pitch: 262, shape: 'sine', level: 0.06 },
};

const BELL = 659.25;
const PREAMP = 0.6;

/** A loop-ready noise buffer with the top end shaved off, so it reads as air. */
function airBuffer(ctx, seconds, salt) {
  const count = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(1, count, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let state = salt >>> 0;
  let running = 0;

  for (let i = 0; i < count; i += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const white = (state / 4294967296) * 2 - 1;
    running = (running + white * 0.021) / 1.021;
    data[i] = running * 3.3;
  }
  return buffer;
}

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.ambience = null;
    this.muted = false;
    this.chimeIn = 1.1;
    this.seed = 0x51f00d;
  }

  // --------------------------------------------------------------- plumbing

  boot() {
    if (this.ctx) return this.ctx;
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;

    this.ctx = new Ctor();
    const master = this.ctx.createGain();
    master.gain.value = PREAMP;

    const tame = this.ctx.createBiquadFilter();
    tame.type = 'highshelf';
    tame.frequency.value = 5000;
    tame.gain.value = -5.5;

    master.connect(tame).connect(this.ctx.destination);
    this.master = master;
    return this.ctx;
  }

  resume() {
    const ctx = this.boot();
    if (ctx && ctx.state === 'suspended') void ctx.resume();
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : PREAMP;
    return this.muted;
  }

  /** A pitched blip with an optional glide down (or up) the scale. */
  tone(pitch, {
    shape = 'sine',
    length = 0.28,
    level = 0.14,
    glide = null,
    fadeIn = 0.012,
    delay = 0,
  } = {}) {
    const ctx = this.boot();
    if (!ctx) return;
    const start = ctx.currentTime + delay;
    const floor = Math.max(20, pitch);

    const osc = ctx.createOscillator();
    osc.type = shape;
    osc.frequency.setValueAtTime(floor, start);
    if (glide !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, glide), start + length);
    }

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, level), start + fadeIn);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + length);

    osc.connect(gain).connect(this.master);
    osc.start(start);
    osc.stop(start + length + 0.05);
  }

  /** A shaped burst of soft noise — the percussion layer under every action. */
  knock({
    length = 0.15,
    level = 0.2,
    centre = 900,
    shape = 'bandpass',
    q = 1.1,
    salt = 0x7f4a1,
    delay = 0,
  } = {}) {
    const ctx = this.boot();
    if (!ctx) return;
    const start = ctx.currentTime + delay;

    const source = ctx.createBufferSource();
    source.buffer = airBuffer(ctx, length, salt);

    const sieve = ctx.createBiquadFilter();
    sieve.type = shape;
    sieve.frequency.value = centre;
    sieve.Q.value = q;

    const gain = ctx.createGain();
    gain.gain.value = level;

    source.connect(sieve).connect(gain).connect(this.master);
    source.start(start);
    source.stop(start + length + 0.03);
  }

  // --------------------------------------------------------------- ambience

  startAmbience() {
    const ctx = this.boot();
    if (!ctx || this.ambience) return;

    const bus = ctx.createGain();
    bus.gain.value = 0.0001;
    bus.gain.exponentialRampToValueAtTime(0.26, ctx.currentTime + 3.2);
    bus.connect(this.master);

    // The pad's door: a low-pass that slowly opens and closes.
    const veil = ctx.createBiquadFilter();
    veil.type = 'lowpass';
    veil.frequency.value = 540;
    veil.Q.value = 2.2;
    veil.connect(bus);

    const chord = [
      { hz: 130.8, shape: 'triangle', gain: 0.23, drift: -9 },
      { hz: 196.0, shape: 'sine', gain: 0.17, drift: -3 },
      { hz: 261.6, shape: 'sine', gain: 0.1, drift: 4 },
      { hz: 392.0, shape: 'triangle', gain: 0.05, drift: 11 },
    ];

    const voices = chord.map((note) => {
      const osc = ctx.createOscillator();
      osc.type = note.shape;
      osc.frequency.value = note.hz;
      osc.detune.value = note.drift;
      const gain = ctx.createGain();
      gain.gain.value = note.gain;
      osc.connect(gain).connect(veil);
      osc.start();
      return { osc, gain };
    });

    const breath = ctx.createOscillator();
    breath.frequency.value = 0.035;
    const breathDepth = ctx.createGain();
    breathDepth.gain.value = 190;
    breath.connect(breathDepth).connect(veil.frequency);
    breath.start();

    const wind = ctx.createBufferSource();
    wind.buffer = airBuffer(ctx, 5, 0x1f3a7c);
    wind.loop = true;

    const windBand = ctx.createBiquadFilter();
    windBand.type = 'bandpass';
    windBand.frequency.value = 370;
    windBand.Q.value = 0.62;

    const windGain = ctx.createGain();
    windGain.gain.value = 0.13;

    wind.connect(windBand).connect(windGain).connect(bus);
    wind.start();

    const gust = ctx.createOscillator();
    gust.frequency.value = 0.068;
    const gustDepth = ctx.createGain();
    gustDepth.gain.value = 165;
    gust.connect(gustDepth).connect(windBand.frequency);
    gust.start();

    this.ambience = { bus, veil, voices, wind, windGain };
  }

  /** Free fall opens the pad and lets the glass chime answer now and then. */
  setAirborne(airborne, dt) {
    if (!this.ambience || !this.ctx) return;
    const open = airborne ? 0.39 : 0.25;
    this.ambience.bus.gain.setTargetAtTime(open, this.ctx.currentTime, 0.38);

    this.chimeIn -= dt;
    if (!airborne || this.chimeIn > 0) return;

    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    this.chimeIn = 1.5 + (this.seed / 4294967296) * 1.9;
    const note = 784 * ((this.seed & 1) === 0 ? 1 : 1.5);
    this.tone(note, { shape: 'sine', length: 0.85, level: 0.032, fadeIn: 0.05 });
  }

  // --------------------------------------------------------------- one-shots

  mine(blockId) {
    const voice = BLOCK_VOICE[blockId] ?? { pitch: 180, shape: 'triangle', level: 0.08 };
    this.knock({ centre: voice.pitch * 3.4, length: 0.11, level: 0.19, salt: 0x2b17 + blockId });
    this.tone(voice.pitch, {
      shape: voice.shape,
      length: 0.12,
      level: voice.level,
      glide: voice.pitch * 0.55,
    });
  }

  place() {
    this.knock({ shape: 'lowpass', centre: 440, length: 0.1, level: 0.23, salt: 0x5c31 });
    this.tone(136, { shape: 'sine', length: 0.1, level: 0.1, glide: 94 });
    this.tone(272, { shape: 'triangle', length: 0.06, level: 0.03, glide: 210, delay: 0.01 });
  }

  deny() {
    this.tone(162, { shape: 'square', length: 0.1, level: 0.042, glide: 114 });
  }

  ui() {
    this.tone(742, { shape: 'sine', length: 0.06, level: 0.045, glide: 986 });
  }

  select() {
    this.tone(524, { shape: 'triangle', length: 0.05, level: 0.045, glide: 704 });
  }

  step() {
    this.knock({ shape: 'lowpass', centre: 300, length: 0.055, level: 0.055, salt: 0x3a11 });
  }

  flip() {
    this.knock({ centre: 290, length: 0.8, level: 0.25, salt: 0x77c2 });
    this.tone(86, { shape: 'sine', length: 0.9, level: 0.19, glide: 438 });
    this.tone(172, { shape: 'triangle', length: 0.78, level: 0.075, glide: 876 });
    for (let i = 0; i < 4; i += 1) {
      this.tone(528 * (1 + i * 0.25), {
        shape: 'sine',
        length: 0.42,
        level: 0.072,
        fadeIn: 0.02,
        delay: i * 0.09,
      });
    }
  }

  crystal(index) {
    const note = BELL * 2 ** (index / 12);
    this.tone(note, { shape: 'sine', length: 0.55, level: 0.135, glide: note * 1.5 });
    this.tone(note * 1.5, {
      shape: 'triangle',
      length: 0.7,
      level: 0.065,
      glide: note * 2,
      delay: 0.03,
    });
  }

  win() {
    // A major run up the octave, each note queued off the audio clock.
    [0, 4, 7, 12, 16, 19, 24].forEach((step, i) => {
      this.tone(523.25 * 2 ** (step / 12), {
        shape: 'triangle',
        length: 0.75,
        level: 0.095,
        delay: i * 0.12,
      });
    });
    this.tone(261.63, { shape: 'sine', length: 2.2, level: 0.06, fadeIn: 0.25 });
  }

  fail() {
    this.knock({ shape: 'lowpass', centre: 250, length: 1.2, level: 0.26, salt: 0x0bad });
    this.tone(194, { shape: 'sine', length: 1.3, level: 0.15, glide: 54 });
    this.tone(97, { shape: 'triangle', length: 1.4, level: 0.085, glide: 43 });
  }
}
