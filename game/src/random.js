// Deterministic dice for Arunika Upside.
//
// The islands, their groves and the twelve crystals must come out the same on every load, and
// main.ts must write identical bytes on two runs, so nothing here touches Math.random or a clock.
// Everything is integer arithmetic on a 32-bit state.

/**
 * mulberry32: a compact generator that turns a seed into a stream of floats in [0, 1).
 * @param {number} seed
 * @returns {() => number}
 */
export function mulberry32(seed) {
  let state = seed >>> 0;
  return function roll() {
    state = (state + 0x6d2b79f5) | 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A repeatable value for one integer lattice point, in [0, 1). */
export function hash2(x, y, seed) {
  let h = Math.imul((x | 0) ^ 0x9e3779b9, 0x85ebca6b);
  h ^= Math.imul((y | 0) + 0x165667b1, 0xc2b2ae35);
  h ^= Math.imul((seed | 0) + 0x27d4eb2f, 0x27d4eb2f);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

const soften = (t) => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a + (b - a) * t;

/** Smooth value noise over the plane, in [0, 1). */
export function noise2(x, y, seed) {
  const left = Math.floor(x);
  const below = Math.floor(y);
  const fx = soften(x - left);
  const fy = soften(y - below);

  const a = hash2(left, below, seed);
  const b = hash2(left + 1, below, seed);
  const c = hash2(left, below + 1, seed);
  const d = hash2(left + 1, below + 1, seed);

  return lerp(lerp(a, b, fx), lerp(c, d, fx), fy);
}

/** Stacked octaves of value noise, normalised back into [0, 1). */
export function fbm2(x, y, seed, octaves = 4) {
  let sum = 0;
  let norm = 0;
  let amplitude = 0.58;
  let px = x;
  let py = y;

  for (let octave = 0; octave < octaves; octave += 1) {
    sum += noise2(px, py, (seed + octave * 7919) | 0) * amplitude;
    norm += amplitude;
    amplitude *= 0.5;
    // Rotate and scale a little between octaves so the layers do not line up on a grid.
    const nx = px * 1.97 - py * 0.31 + 11.3;
    const ny = py * 1.97 + px * 0.31 - 7.9;
    px = nx;
    py = ny;
  }

  return sum / norm;
}

/** Pick a value from [value, weight] pairs using one roll of the given generator. */
export function pickWeighted(rng, entries) {
  let total = 0;
  for (const [, weight] of entries) total += weight;
  let roll = rng() * total;
  for (const [value, weight] of entries) {
    roll -= weight;
    if (roll <= 0) return value;
  }
  return entries.length > 0 ? entries[entries.length - 1][0] : undefined;
}
