// Every sound in Arunika Upside is built from oscillators and filtered noise at run time. There is
// no audio file anywhere in the game: the drone under the islands, the crunch of mining, the sweep
// of a gravity flip and the chime of a crystal are all made here.

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.drone = null;
    this.noiseBuffer = null;
    this.muted = false;
  }

  /** Create (or wake) the context. Browsers only allow this from a gesture, so the first call
   *  happens when the player presses the start button. */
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

    // Two seconds of coloured noise, looped wherever the game needs grit.
    const frames = this.ctx.sampleRate * 2;
    this.noiseBuffer = this.ctx.createBuffer(1, frames, this.ctx.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    let brown = 0;
    for (let i = 0; i < frames; i += 1) {
      const white = Math.random() * 2 - 1;
      brown = brown * 0.94 + white * 0.06;
      data[i] = white * 0.55 + brown * 1.4;
    }
    return this.ctx;
  }

  /** A slow four-voice pad plus a breath of wind, faded in over three seconds. */
  startAmbience() {
    const ctx = this.ensure();
    if (!ctx || this.drone) return;

    const out = ctx.createGain();
    out.gain.value = 0;
    out.gain.linearRampToValueAtTime(0.15, ctx.currentTime + 3);
    out.connect(this.master);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 620;
    filter.Q.value = 0.8;
    filter.connect(out);

    const voices = [98, 147, 196.5, 293.7];
    const oscillators = voices.map((freq, index) => {
      const osc = ctx.createOscillator();
      osc.type = index % 2 === 0 ? 'sine' : 'triangle';
      osc.frequency.value = freq;
      osc.detune.value = (index - 1.5) * 7;
      const gain = ctx.createGain();
      gain.gain.value = 0.22 / (index + 1);
      osc.connect(gain).connect(filter);
      osc.start();
      return osc;
    });

    // The pad opens and closes on a very slow sweep.
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.055;
    const lfoDepth = ctx.createGain();
    lfoDepth.gain.value = 240;
    lfo.connect(lfoDepth).connect(filter.frequency);
    lfo.start();

    const wind = ctx.createBufferSource();
    wind.buffer = this.noiseBuffer;
    wind.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 480;
    windFilter.Q.value = 0.5;
    const windGain = ctx.createGain();
    windGain.gain.value = 0.05;
    wind.connect(windFilter).connect(windGain).connect(this.master);
    wind.start();

    this.drone = { out, filter, oscillators, wind };
  }

  tone(freq, duration, options = {}) {
    const ctx = this.ensure();
    if (!ctx) return;
    const { type = 'sine', gain = 0.18, slide = null, delay = 0, attack = 0.005 } = options;
    const start = ctx.currentTime + delay;

    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slide), start + duration);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, start);
    env.gain.exponentialRampToValueAtTime(gain, start + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    osc.connect(env).connect(this.master);
    osc.start(start);
    osc.stop(start + duration + 0.05);
  }

  noise(duration, options = {}) {
    const ctx = this.ensure();
    if (!ctx) return;
    const { gain = 0.2, frequency = 900, q = 0.7, delay = 0, type = 'bandpass', sweep = null } = options;
    const start = ctx.currentTime + delay;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(frequency, start);
    if (sweep) filter.frequency.exponentialRampToValueAtTime(Math.max(60, sweep), start + duration);
    filter.Q.value = q;

    const env = ctx.createGain();
    env.gain.setValueAtTime(gain, start);
    env.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    src.connect(filter).connect(env).connect(this.master);
    src.start(start);
    src.stop(start + duration + 0.02);
  }

  /** Each material has its own pitch, so mining a grove and mining glass sound apart. */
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
    [330, 277, 220, 165].forEach((freq, i) => {
      this.tone(freq, 0.6, { type: 'triangle', gain: 0.14, delay: i * 0.13, slide: freq * 0.86 });
    });
    this.noise(0.8, { gain: 0.1, frequency: 240, sweep: 80, q: 0.5 });
  }

  win() {
    [392, 523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
      this.tone(freq, 0.9, { type: 'sine', gain: 0.15, delay: i * 0.11 });
      this.tone(freq * 0.5, 1.1, { type: 'triangle', gain: 0.07, delay: i * 0.11 });
    });
  }
}
