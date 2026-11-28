// Arunika Upside needs one thing from its dice: repeatability. Every island, every grove and every
// crystal is placed from these helpers, so the same seed rebuilds the same sky each time. There is
// no Math.random and no clock in here.

/**
 * A small seeded generator (mulberry32) returning floats in [0, 1).
 * @param {number} seed
 * @returns {() => number}
 */
export function mulberry32(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** A stable pseudo-random value for an integer lattice point, in [0, 1). */
export function hash2(x, y, seed) {
  let h = Math.imul(x | 0, 0x165667b1) ^ Math.imul(y | 0, 0x27d4eb2f) ^ Math.imul(seed | 0, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const smoothStep = (t) => t * t * (3 - 2 * t);
const mix = (a, b, t) => a + (b - a) * t;

/** Value noise in [0, 1) over the plane, smooth between lattice points. */
export function noise2(x, y, seed) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const tx = smoothStep(x - ix);
  const ty = smoothStep(y - iy);
  const lowerLeft = hash2(ix, iy, seed);
  const lowerRight = hash2(ix + 1, iy, seed);
  const upperLeft = hash2(ix, iy + 1, seed);
  const upperRight = hash2(ix + 1, iy + 1, seed);
  return mix(mix(lowerLeft, lowerRight, tx), mix(upperLeft, upperRight, tx), ty);
}

/** Fractal value noise: several octaves stacked and normalised into [0, 1). */
export function fbm2(x, y, seed, octaves = 4) {
  let total = 0;
  let weight = 0.55;
  let weights = 0;
  let px = x;
  let py = y;
  for (let i = 0; i < octaves; i += 1) {
    total += noise2(px, py, seed + i * 4813) * weight;
    weights += weight;
    weight *= 0.5;
    px = px * 2.03 + 13.7;
    py = py * 2.03 - 9.1;
  }
  return total / weights;
}

/** Choose one value from [value, weight] pairs by rolling the given generator. */
export function pickWeighted(rng, entries) {
  let roll = rng();
  for (const [value, weight] of entries) {
    roll -= weight;
    if (roll <= 0) return value;
  }
  return entries[entries.length - 1][0];
}
