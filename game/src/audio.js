// Every sound in ARUNIKA UPSIDE is synthesised at run time with WebAudio. No samples, no files, no
// network. The ambience is a slow four-note pad under a breathing filter, wind from filtered noise,
// and a glass chime that rises while the wanderer is weightless. Action sounds are short envelopes
// of noise and sine partials, tuned per material so stone thuds and skyglass rings.

const PITCH = { 1: 196, 2: 164, 3: 138, 4: 92, 5: 523, 6: 330, 7: 415, 8: 118, 9: 262 };

function noiseBuffer(ctx, seconds, seed) {
  const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let state = seed >>> 0;
  let slow = 0;
  for (let i = 0; i < length; i += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const white = (state / 4294967296) * 2 - 1;
    slow = (slow + 0.02 * white) / 1.02;
    data[i] = slow * 3.4;
  }
  return buffer;
}

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.pad = null;
    this.muted = false;
    this.chimeTimer = 1.2;
    this.seed = 0x1f3a7c;
  }

  boot() {
    if (this.ctx) return this.ctx;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    this.ctx = new Ctx();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.6;
    const soften = this.ctx.createBiquadFilter();
    soften.type = 'highshelf';
    soften.frequency.value = 5200;
    soften.gain.value = -5;
    this.master.connect(soften).connect(this.ctx.destination);
    return this.ctx;
  }

  resume() {
    const ctx = this.boot();
    if (ctx && ctx.state === 'suspended') ctx.resume();
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.6;
    return this.muted;
  }

  startAmbience() {
    const ctx = this.boot();
    if (!ctx || this.pad) return;

    const bus = ctx.createGain();
    bus.gain.value = 0.0001;
    bus.gain.exponentialRampToValueAtTime(0.27, ctx.currentTime + 3.5);
    bus.connect(this.master);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 560;
    filter.Q.value = 2.4;
    filter.connect(bus);

    const voices = [
      [130.8, 'triangle', 0.24],
      [196.0, 'sine', 0.18],
      [261.6, 'sine', 0.1],
      [392.0, 'triangle', 0.05],
    ].map(([freq, type, gain], index) => {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = freq;
      osc.detune.value = (index - 1.5) * 7;
      const amp = ctx.createGain();
      amp.gain.value = gain;
      osc.connect(amp).connect(filter);
      osc.start();
      return { osc, amp };
    });

    const sweep = ctx.createOscillator();
    sweep.frequency.value = 0.037;
    const sweepGain = ctx.createGain();
    sweepGain.gain.value = 210;
    sweep.connect(sweepGain).connect(filter.frequency);
    sweep.start();

    const wind = ctx.createBufferSource();
    wind.buffer = noiseBuffer(ctx, 5, 0x1f3a7c);
    wind.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 380;
    windFilter.Q.value = 0.65;
    const windGain = ctx.createGain();
    windGain.gain.value = 0.14;
    wind.connect(windFilter).connect(windGain).connect(bus);
    wind.start();

    const gust = ctx.createOscillator();
    gust.frequency.value = 0.07;
    const gustGain = ctx.createGain();
    gustGain.gain.value = 170;
    gust.connect(gustGain).connect(windFilter.frequency);
    gust.start();

    this.pad = { bus, filter, voices, wind, windGain };
  }

  /** Weightlessness opens the pad and quickens the glass chime. */
  setAirborne(airborne, dt) {
    if (!this.pad || !this.ctx) return;
    this.pad.bus.gain.setTargetAtTime(airborne ? 0.4 : 0.26, this.ctx.currentTime, 0.4);
    this.chimeTimer -= dt;
    if (airborne && this.chimeTimer <= 0) {
      this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
      this.chimeTimer = 1.6 + (this.seed / 4294967296) * 1.8;
      this.tone(784 * ((this.seed & 1) ? 1 : 1.5), {
        type: 'sine', duration: 0.9, gain: 0.035, attack: 0.05,
      });
    }
  }

  tone(freq, opts = {}) {
    const ctx = this.boot();
    if (!ctx) return;
    const now = ctx.currentTime;
    const dur = opts.duration ?? 0.3;
    const osc = ctx.createOscillator();
    osc.type = opts.type ?? 'sine';
    osc.frequency.setValueAtTime(freq, now);
    if (opts.slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.slideTo), now + dur);

    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.exponentialRampToValueAtTime(opts.gain ?? 0.16, now + (opts.attack ?? 0.012));
    amp.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc.connect(amp).connect(this.master);
    osc.start(now);
    osc.stop(now + dur + 0.06);
  }

  noise(opts = {}) {
    const ctx = this.boot();
    if (!ctx) return;
    const dur = opts.duration ?? 0.16;
    const source = ctx.createBufferSource();
    source.buffer = noiseBuffer(ctx, dur, opts.seed ?? 0x7f4a1);
    const filter = ctx.createBiquadFilter();
    filter.type = opts.filter ?? 'bandpass';
    filter.frequency.value = opts.frequency ?? 900;
    filter.Q.value = opts.q ?? 1.2;
    const amp = ctx.createGain();
    amp.gain.value = opts.gain ?? 0.22;
    source.connect(filter).connect(amp).connect(this.master);
    source.start(ctx.currentTime);
  }

  mine(id) {
    const pitch = PITCH[id] ?? 180;
    this.noise({ frequency: pitch * 3.6, duration: 0.12, gain: 0.2 });
    this.tone(pitch, { type: 'triangle', duration: 0.11, gain: 0.07, slideTo: pitch * 0.55 });
  }

  place() {
    this.noise({ filter: 'lowpass', frequency: 460, duration: 0.11, gain: 0.24 });
    this.tone(138, { type: 'sine', duration: 0.1, gain: 0.11, slideTo: 96 });
  }

  deny() {
    this.tone(164, { type: 'square', duration: 0.1, gain: 0.045, slideTo: 116 });
  }

  ui() {
    this.tone(760, { type: 'sine', duration: 0.06, gain: 0.05, slideTo: 980 });
  }

  select() {
    this.tone(520, { type: 'triangle', duration: 0.05, gain: 0.05, slideTo: 700 });
  }

  step() {
    this.noise({ filter: 'lowpass', frequency: 320, duration: 0.06, gain: 0.06, seed: 0x3a11 });
  }

  flip() {
    const ctx = this.boot();
    if (!ctx) return;
    this.noise({ filter: 'bandpass', frequency: 300, duration: 0.8, gain: 0.26 });
    this.tone(88, { type: 'sine', duration: 0.9, gain: 0.2, slideTo: 440 });
    this.tone(176, { type: 'triangle', duration: 0.8, gain: 0.08, slideTo: 880 });
    [0, 0.09, 0.18, 0.28].forEach((offset, i) => {
      const now = ctx.currentTime + offset;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = 528 * (1 + i * 0.25);
      const amp = ctx.createGain();
      amp.gain.setValueAtTime(0.0001, now);
      amp.gain.exponentialRampToValueAtTime(0.08, now + 0.02);
      amp.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);
      osc.connect(amp).connect(this.master);
      osc.start(now);
      osc.stop(now + 0.46);
    });
  }

  crystal(index) {
    const base = 659.25 * 2 ** (index / 12);
    this.tone(base, { type: 'sine', duration: 0.55, gain: 0.14, slideTo: base * 1.5 });
    this.tone(base * 1.5, { type: 'triangle', duration: 0.7, gain: 0.07, slideTo: base * 2 });
  }

  win() {
    const notes = [0, 4, 7, 12, 16, 19, 24];
    notes.forEach((semitone, i) => {
      window.setTimeout(() => {
        this.tone(523.25 * 2 ** (semitone / 12), { type: 'triangle', duration: 0.75, gain: 0.1 });
      }, i * 120);
    });
  }

  fail() {
    this.noise({ filter: 'lowpass', frequency: 260, duration: 1.2, gain: 0.28 });
    this.tone(196, { type: 'sine', duration: 1.3, gain: 0.16, slideTo: 55 });
    this.tone(98, { type: 'triangle', duration: 1.4, gain: 0.09, slideTo: 44 });
  }
}
