// ARUNIKA UPSIDE — sound, made on the spot.
//
// There are no audio files. Everything below is oscillators, filtered noise and
// gain envelopes built when the player first clicks. The bed is a four-voice
// drone through a slowly breathing low-pass, wind from looped brown-ish noise,
// and a glass chime that answers while the wanderer is in free fall. One-shots
// are tiny: a thud for mining, a softer knock for placing, a rising sweep for a
// gravity flip, a bell for each crystal. All values live in one table so the
// material voices stay related.

const MATERIAL_VOICE = {
  1: { root: 196, wave: 'triangle', body: 0.09 },
  2: { root: 165, wave: 'triangle', body: 0.1 },
  3: { root: 139, wave: 'square', body: 0.08 },
  4: { root: 92, wave: 'sawtooth', body: 0.12 },
  5: { root: 523, wave: 'sine', body: 0.07 },
  6: { root: 330, wave: 'triangle', body: 0.09 },
  7: { root: 415, wave: 'sine', body: 0.08 },
  8: { root: 118, wave: 'square', body: 0.09 },
  9: { root: 262, wave: 'sine', body: 0.06 },
};

const CRYSTAL_ROOT = 659.25;

/** Looped noise with most of the hiss folded away, so it reads as wind. */
function windLoop(ctx, seconds, salt) {
  const frames = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
  const channel = buffer.getChannelData(0);
  let rng = salt >>> 0;
  let smooth = 0;

  for (let i = 0; i < frames; i += 1) {
    rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
    const white = (rng / 4294967296) * 2 - 1;
    smooth = (smooth + white * 0.021) / 1.021;
    channel[i] = smooth * 3.3;
  }
  return buffer;
}

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.out = null;
    this.bed = null;
    this.muted = false;
    this.nextChime = 1.1;
    this.salt = 0x51f00d;
  }

  // ---------------------------------------------------------------- plumbing

  boot() {
    if (this.ctx) return this.ctx;
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;

    this.ctx = new Ctor();
    const preamp = this.ctx.createGain();
    preamp.gain.value = 0.6;

    const tame = this.ctx.createBiquadFilter();
    tame.type = 'highshelf';
    tame.frequency.value = 5000;
    tame.gain.value = -5.5;

    preamp.connect(tame).connect(this.ctx.destination);
    this.out = preamp;
    return this.ctx;
  }

  resume() {
    const ctx = this.boot();
    if (ctx && ctx.state === 'suspended') void ctx.resume();
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.out) this.out.gain.value = this.muted ? 0 : 0.6;
    return this.muted;
  }

  /** A pitched envelope: sine/triangle/(etc) with optional glide. */
  voice(freq, {
    wave = 'sine',
    hold = 0.28,
    level = 0.14,
    glide = null,
    attack = 0.012,
    when = 0,
  } = {}) {
    const ctx = this.boot();
    if (!ctx) return;
    const t0 = ctx.currentTime + when;

    const osc = ctx.createOscillator();
    osc.type = wave;
    osc.frequency.setValueAtTime(Math.max(20, freq), t0);
    if (glide !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, glide), t0 + hold);
    }

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.exponentialRampToValueAtTime(Math.max(0.0002, level), t0 + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + hold);

    osc.connect(env).connect(this.out);
    osc.start(t0);
    osc.stop(t0 + hold + 0.05);
  }

  /** Filtered noise burst, the percussion of every action. */
  grain({
    hold = 0.15,
    level = 0.2,
    center = 900,
    shape = 'bandpass',
    q = 1.1,
    salt = 0x7f4a1,
    when = 0,
  } = {}) {
    const ctx = this.boot();
    if (!ctx) return;
    const t0 = ctx.currentTime + when;

    const src = ctx.createBufferSource();
    src.buffer = windLoop(ctx, hold, salt);

    const filter = ctx.createBiquadFilter();
    filter.type = shape;
    filter.frequency.value = center;
    filter.Q.value = q;

    const env = ctx.createGain();
    env.gain.value = level;

    src.connect(filter).connect(env).connect(this.out);
    src.start(t0);
    src.stop(t0 + hold + 0.03);
  }

  // ---------------------------------------------------------------- ambience

  startAmbience() {
    const ctx = this.boot();
    if (!ctx || this.bed) return;

    const bus = ctx.createGain();
    bus.gain.value = 0.0001;
    bus.gain.exponentialRampToValueAtTime(0.26, ctx.currentTime + 3.2);
    bus.connect(this.out);

    const breath = ctx.createBiquadFilter();
    breath.type = 'lowpass';
    breath.frequency.value = 540;
    breath.Q.value = 2.2;
    breath.connect(bus);

    const chord = [
      { f: 130.8, wave: 'triangle', gain: 0.23, detune: -9 },
      { f: 196.0, wave: 'sine', gain: 0.17, detune: -3 },
      { f: 261.6, wave: 'sine', gain: 0.1, detune: 4 },
      { f: 392.0, wave: 'triangle', gain: 0.05, detune: 11 },
    ];

    const voices = chord.map((note) => {
      const osc = ctx.createOscillator();
      osc.type = note.wave;
      osc.frequency.value = note.f;
      osc.detune.value = note.detune;
      const level = ctx.createGain();
      level.gain.value = note.gain;
      osc.connect(level).connect(breath);
      osc.start();
      return { osc, level };
    });

    // Very slow filter motion: the pad inhales and exhales.
    const breathLfo = ctx.createOscillator();
    breathLfo.frequency.value = 0.035;
    const breathDepth = ctx.createGain();
    breathDepth.gain.value = 190;
    breathLfo.connect(breathDepth).connect(breath.frequency);
    breathLfo.start();

    const gale = ctx.createBufferSource();
    gale.buffer = windLoop(ctx, 5, 0x1f3a7c);
    gale.loop = true;

    const galeBand = ctx.createBiquadFilter();
    galeBand.type = 'bandpass';
    galeBand.frequency.value = 370;
    galeBand.Q.value = 0.62;

    const galeLevel = ctx.createGain();
    galeLevel.gain.value = 0.13;

    gale.connect(galeBand).connect(galeLevel).connect(bus);
    gale.start();

    const gustLfo = ctx.createOscillator();
    gustLfo.frequency.value = 0.068;
    const gustDepth = ctx.createGain();
    gustDepth.gain.value = 165;
    gustLfo.connect(gustDepth).connect(galeBand.frequency);
    gustLfo.start();

    this.bed = { bus, breath, voices, gale, galeLevel };
  }

  /** Falling opens the pad and wakes the glass chime. */
  setAirborne(airborne, dt) {
    if (!this.bed || !this.ctx) return;
    const target = airborne ? 0.39 : 0.25;
    this.bed.bus.gain.setTargetAtTime(target, this.ctx.currentTime, 0.38);

    this.nextChime -= dt;
    if (!airborne || this.nextChime > 0) return;

    this.salt = (Math.imul(this.salt, 1664525) + 1013904223) >>> 0;
    this.nextChime = 1.5 + (this.salt / 4294967296) * 1.9;
    const note = 784 * ((this.salt & 1) === 0 ? 1 : 1.5);
    this.voice(note, { wave: 'sine', hold: 0.85, level: 0.032, attack: 0.05 });
  }

  // ---------------------------------------------------------------- one-shots

  mine(blockId) {
    const voice = MATERIAL_VOICE[blockId] ?? { root: 180, wave: 'triangle', body: 0.08 };
    this.grain({ center: voice.root * 3.4, hold: 0.11, level: 0.19, salt: 0x2b17 + blockId });
    this.voice(voice.root, {
      wave: voice.wave,
      hold: 0.12,
      level: voice.body,
      glide: voice.root * 0.55,
    });
  }

  place() {
    this.grain({ shape: 'lowpass', center: 440, hold: 0.1, level: 0.23, salt: 0x5c31 });
    this.voice(136, { wave: 'sine', hold: 0.1, level: 0.1, glide: 94 });
    this.voice(272, { wave: 'triangle', hold: 0.06, level: 0.03, glide: 210, when: 0.01 });
  }

  deny() {
    this.voice(162, { wave: 'square', hold: 0.1, level: 0.042, glide: 114 });
  }

  ui() {
    this.voice(742, { wave: 'sine', hold: 0.06, level: 0.045, glide: 986 });
  }

  select() {
    this.voice(524, { wave: 'triangle', hold: 0.05, level: 0.045, glide: 704 });
  }

  step() {
    this.grain({ shape: 'lowpass', center: 300, hold: 0.055, level: 0.055, salt: 0x3a11 });
  }

  flip() {
    this.grain({ center: 290, hold: 0.8, level: 0.25, salt: 0x77c2 });
    this.voice(86, { wave: 'sine', hold: 0.9, level: 0.19, glide: 438 });
    this.voice(172, { wave: 'triangle', hold: 0.78, level: 0.075, glide: 876 });
    for (let i = 0; i < 4; i += 1) {
      this.voice(528 * (1 + i * 0.25), {
        wave: 'sine',
        hold: 0.42,
        level: 0.072,
        attack: 0.02,
        when: i * 0.09,
      });
    }
  }

  crystal(index) {
    const note = CRYSTAL_ROOT * 2 ** (index / 12);
    this.voice(note, { wave: 'sine', hold: 0.55, level: 0.135, glide: note * 1.5 });
    this.voice(note * 1.5, {
      wave: 'triangle',
      hold: 0.7,
      level: 0.065,
      glide: note * 2,
      when: 0.03,
    });
  }

  win() {
    // A rising major run, each note scheduled from the audio clock.
    [0, 4, 7, 12, 16, 19, 24].forEach((semitone, i) => {
      this.voice(523.25 * 2 ** (semitone / 12), {
        wave: 'triangle',
        hold: 0.75,
        level: 0.095,
        when: i * 0.12,
      });
    });
    this.voice(261.63, { wave: 'sine', hold: 2.2, level: 0.06, attack: 0.25 });
  }

  fail() {
    this.grain({ shape: 'lowpass', center: 250, hold: 1.2, level: 0.26, salt: 0x0bad });
    this.voice(194, { wave: 'sine', hold: 1.3, level: 0.15, glide: 54 });
    this.voice(97, { wave: 'triangle', hold: 1.4, level: 0.085, glide: 43 });
  }
}
