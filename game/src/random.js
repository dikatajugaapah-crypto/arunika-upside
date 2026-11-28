// Deterministic number craft for ARUNIKA UPSIDE.
//
// The isles, their trees, every ruin and every crystal are grown from these helpers. None of them
// touch Math.random, Date or the browser, so one seed always produces one world. The staging of the
// hand-in stills leans on the same guarantee: same seed, same particles, same frame.

/** Mulberry32: a tiny 32-bit generator returning floats in [0, 1). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a = (a + 0x6d2b79f5) | 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), 1 | t);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Integer lattice hash, stable for any (x, z, seed) triple. */
export function hash2(x, z, seed = 0) {
  let h = Math.imul(x | 0, 0x85ebca6b) ^ Math.imul(z | 0, 0x27d4eb2d) ^ Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 16), 0x165667b1);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** Integer lattice hash over three coordinates. */
export function hash3(x, y, z, seed = 0) {
  let h = Math.imul(x | 0, 0x85ebca6b)
    ^ Math.imul(y | 0, 0xc2b2ae35)
    ^ Math.imul(z | 0, 0x27d4eb2d)
    ^ Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x165667b1);
  h = Math.imul(h ^ (h >>> 13), 0x1b873593);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
const mix = (a, b, t) => a + (b - a) * t;

/** Smooth 2D value noise in [0, 1]. */
export function noise2(x, z, seed = 0) {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const fx = fade(x - xi);
  const fz = fade(z - zi);
  const a = hash2(xi, zi, seed);
  const b = hash2(xi + 1, zi, seed);
  const c = hash2(xi, zi + 1, seed);
  const d = hash2(xi + 1, zi + 1, seed);
  return mix(mix(a, b, fx), mix(c, d, fx), fz);
}

/** Four-octave fractal noise, normalised to [0, 1]. */
export function fbm2(x, z, seed = 0, octaves = 4) {
  let total = 0;
  let weight = 0;
  let energy = 1;
  let px = x;
  let pz = z;
  for (let i = 0; i < octaves; i += 1) {
    total += noise2(px, pz, seed + i * 1013) * energy;
    weight += energy;
    energy *= 0.5;
    px *= 2.07;
    pz *= 2.07;
  }
  return total / weight;
}

/** Ridged noise: sharp crests for coastlines and stone seams. */
export function ridge2(x, z, seed = 0, octaves = 3) {
  let total = 0;
  let weight = 0;
  let energy = 1;
  let px = x;
  let pz = z;
  for (let i = 0; i < octaves; i += 1) {
    total += (1 - Math.abs(noise2(px, pz, seed + i * 733) * 2 - 1)) * energy;
    weight += energy;
    energy *= 0.5;
    px *= 2.13;
    pz *= 2.13;
  }
  return total / weight;
}

export function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

/** Frame-rate independent approach toward a target. */
export function damp(current, target, rate, dt) {
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}
