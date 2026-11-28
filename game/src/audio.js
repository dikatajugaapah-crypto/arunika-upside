// Every sound in Arunika Upside is synthesized at run time from oscillators and filtered noise.
// There is no audio file anywhere in the game: the pad under the isles, the crunch of mining, the
// sweep of a gravity flip and the chime of a crystal are all built here.

import { mulberry32 } from './random.js';

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.noiseBuffer = null;
    this.pad = null;
    this.muted = false;
  }

  /** Create or wake the context. Browsers demand a gesture first, so the start button does this. */
  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return this.ctx;
    }

    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;

    this.ctx = new Ctx();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.42;
    this.master.connect(this.ctx.destination);

    // Two seconds of seeded brown-ish noise, looped wherever the game needs grit.
    const frames = Math.floor(this.ctx.sampleRate * 2);
    this.noiseBuffer = this.ctx.createBuffer(1, frames, this.ctx.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    const rng = mulberry32(0xa1b2c3d4);
    let brown = 0;
    for (let i = 0; i < frames; i += 1) {
      const white = rng() * 2 - 1;
      brown = brown * 0.94 + white * 0.06;
      data[i] = white * 0.55 + brown * 1.4;
    }
    return this.ctx;
  }

  /** A slow four-voice pad plus a breath of wind, faded in over three seconds. */
  startAmbience() {
    const ctx = this.ensure();
    if (!ctx || this.pad) return;

    const bus = ctx.createGain();
    bus.gain.value = 0;
    bus.gain.linearRampToValueAtTime(0.15, ctx.currentTime + 3);
    bus.connect(this.master);

    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = 620;
    lowpass.Q.value = 0.8;
    lowpass.connect(bus);

    const voices = [98, 147, 196.5, 293.7];
    const oscillators = voices.map((frequency, index) => {
      const osc = ctx.createOscillator();
      osc.type = index % 2 === 0 ? 'sine' : 'triangle';
      osc.frequency.value = frequency;
      osc.detune.value = (index - 1.5) * 7;

      const level = ctx.createGain();
      level.gain.value = 0.22 / (index + 1);
      osc.connect(level).connect(lowpass);
      osc.start();
      return osc;
    });

    // The pad opens and closes on a very slow sweep.
    const sweep = ctx.createOscillator();
    sweep.frequency.value = 0.055;
    const sweepDepth = ctx.createGain();
    sweepDepth.gain.value = 240;
    sweep.connect(sweepDepth).connect(lowpass.frequency);
    sweep.start();

    const wind = ctx.createBufferSource();
    wind.buffer = this.noiseBuffer;
    wind.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 480;
    windFilter.Q.value = 0.5;
    const windLevel = ctx.createGain();
    windLevel.gain.value = 0.05;
    wind.connect(windFilter).connect(windLevel).connect(this.master);
    wind.start();

    this.pad = { bus, lowpass, oscillators, sweep, wind };
  }

  /** A single enveloped oscillator. */
  tone(frequency, duration, options = {}) {
    const ctx = this.ensure();
    if (!ctx) return;
    const { type = 'sine', gain = 0.18, slide = null, delay = 0, attack = 0.005 } = options;
    const start = ctx.currentTime + delay;

    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, start);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slide), start + duration);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, start);
    env.gain.exponentialRampToValueAtTime(gain, start + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    osc.connect(env).connect(this.master);
    osc.start(start);
    osc.stop(start + duration + 0.05);
  }

  /** A filtered slice of the noise buffer. */
  noise(duration, options = {}) {
    const ctx = this.ensure();
    if (!ctx) return;
    const { gain = 0.2, frequency = 900, q = 0.7, delay = 0, type = 'bandpass', sweep = null } = options;
    const start = ctx.currentTime + delay;

    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(frequency, start);
    if (sweep) filter.frequency.exponentialRampToValueAtTime(Math.max(60, sweep), start + duration);
    filter.Q.value = q;

    const env = ctx.createGain();
    env.gain.setValueAtTime(gain, start);
    env.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    source.connect(filter).connect(env).connect(this.master);
    source.start(start);
    source.stop(start + duration + 0.02);
  }

  /** Each material gets its own pitch, so grove and glass sound apart when mined. */
  mine(blockId) {
    const base = 90 + blockId * 16;
    this.noise(0.14, { gain: 0.22, frequency: 420 + blockId * 90, q: 1.4 });
    this.tone(base, 0.09, { type: 'square', gain: 0.08, slide: base * 0.6 });
  }

  place() {
    this.noise(0.06, { gain: 0.12, frequency: 1600, q: 2.2 });
    this.tone(220, 0.07, { type: 'triangle', gain: 0.1, slide: 150 });
  }

  flip() {
    this.tone(70, 0.62, { type: 'sawtooth', gain: 0.1, slide: 760 });
    this.tone(140, 0.5, { type: 'sine', gain: 0.12, slide: 980 });
    this.noise(0.65, { gain: 0.2, frequency: 260, sweep: 2400, q: 0.6 });
  }

  crystal(index) {
    const scale = [523.25, 587.33, 659.25, 783.99, 880, 1046.5];
    const note = scale[index % scale.length];
    this.tone(note, 0.5, { type: 'sine', gain: 0.16 });
    this.tone(note * 1.5, 0.6, { type: 'triangle', gain: 0.09, delay: 0.06 });
    this.tone(note * 2, 0.75, { type: 'sine', gain: 0.06, delay: 0.12 });
  }

  deny() {
    this.tone(120, 0.12, { type: 'square', gain: 0.07, slide: 80 });
  }

  ui() {
    this.tone(660, 0.09, { type: 'sine', gain: 0.08, slide: 880 });
  }

  fail() {
    [330, 277, 220, 165].forEach((frequency, index) => {
      this.tone(frequency, 0.6, {
        type: 'triangle',
        gain: 0.14,
        delay: index * 0.13,
        slide: frequency * 0.86,
      });
    });
    this.noise(0.8, { gain: 0.1, frequency: 240, sweep: 80, q: 0.5 });
  }

  win() {
    [392, 523.25, 659.25, 783.99, 1046.5].forEach((frequency, index) => {
      this.tone(frequency, 0.9, { type: 'sine', gain: 0.15, delay: index * 0.11 });
      this.tone(frequency * 0.5, 1.1, { type: 'triangle', gain: 0.07, delay: index * 0.11 });
    });
  }
}
