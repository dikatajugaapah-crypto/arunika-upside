// ARUNIKA UPSIDE — the sky isles and every voxel that hangs on them.
//
// A single height field is laid down for the low isle. Its columns are then
// folded over MIRROR_Y, which grows the inverted isle overhead: same skyline,
// colder masonry. Both crusts receive a quarry of ruins, a watchtower, two
// shrines, a snapped span, a lake pier, trees that grow away from their own
// ground, and the loose dressing of grass, bloom, reed and vine.
//
// Voxels sit in a sparse Map and are meshed in 16-cube cells grouped into
// opaque, glass and water draws. Hidden faces are dropped, faces are shaded by
// which way they point, and corner darkening is baked with a small ambient
// occlusion table. Every draw is seeded: no clock, no Math.random.

import * as THREE from 'three';
import { AIR, BLOCKS, WATER, isSolid, isTransparent } from './blocks.js';
import { fbm2, hash2, hash3, mulberry32, ridge2 } from './random.js';

export const CHUNK = 16;
export const MIRROR_Y = 62;
export const PLAYER_HEIGHT = 1.8;

const REACH = 34;
const join3 = (x, y, z) => `${x},${y},${z}`;
const join2 = (x, z) => `${x},${z}`;
const cellId = (cx, cy, cz) => `${cx},${cy},${cz}`;

// ---- cube faces ---------------------------------------------------------------------------

// One entry per direction. `span` holds the two in-plane axes, `lit` the shade
// this face receives, and `band` tells the mesher which block colour to use.
const DIRECTIONS = [
  { normal: [1, 0, 0], span: [[0, 1, 0], [0, 0, 1]], lit: 0.88, band: 'side' },
  { normal: [-1, 0, 0], span: [[0, 0, 1], [0, 1, 0]], lit: 0.74, band: 'side' },
  { normal: [0, 1, 0], span: [[0, 0, 1], [1, 0, 0]], lit: 1, band: 'top' },
  { normal: [0, -1, 0], span: [[1, 0, 0], [0, 0, 1]], lit: 0.5, band: 'bottom' },
  { normal: [0, 0, 1], span: [[1, 0, 0], [0, 1, 0]], lit: 0.96, band: 'side' },
  { normal: [0, 0, -1], span: [[0, 1, 0], [1, 0, 0]], lit: 0.66, band: 'side' },
];

const FACES = DIRECTIONS.map(({ normal, span, lit, band }) => {
  // The cube corner sits one step along the normal; the two span axes then
  // walk the four corners of that face in winding order.
  const anchor = normal.map((n) => (n > 0 ? 1 : 0));
  const corners = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => ({
    u,
    v,
    at: [
      anchor[0] + span[0][0] * u + span[1][0] * v,
      anchor[1] + span[0][1] * u + span[1][1] * v,
      anchor[2] + span[0][2] * u + span[1][2] * v,
    ],
  }));
  return { normal, uAxis: span[0], vAxis: span[1], corners, light: lit, band };
});

// Darkening for a corner that touches 0..3 solid blocks.
const CORNER_SHADE = [0.42, 0.6, 0.79, 1];

function glowTexture(core, rim, bands = []) {
  const dim = 128;
  const pad = document.createElement('canvas');
  pad.width = dim;
  pad.height = dim;
  const pen = pad.getContext('2d');
  const wash = pen.createRadialGradient(64, 64, 0, 64, 64, 64);
  wash.addColorStop(0, core);
  for (const [stop, colour] of bands) wash.addColorStop(stop, colour);
  wash.addColorStop(1, rim);
  pen.fillStyle = wash;
  pen.fillRect(0, 0, dim, dim);
  const tex = new THREE.CanvasTexture(pad);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---- world --------------------------------------------------------------------------------

export class VoxelWorld {
  constructor(seed = 20261129) {
    this.seed = seed >>> 0;
    this.blocks = new Map();
    this.columns = new Map();
    this.chunks = new Map();
    this.dirty = new Set();
    this.crystals = [];
    this.anchors = {};
    this.shards = [];
    this.pool = { x: -9, z: 6, r: 6.4, level: 4 };
    this.spawn = { x: 2.5, y: 14, z: 10.5 };

    this.group = new THREE.Group();
    this.group.name = 'isles';
    this.decor = new THREE.Group();
    this.decor.name = 'decor';
    this.group.add(this.decor);

    this.haloTexture = glowTexture(
      'rgba(255,255,255,0.95)',
      'rgba(120,220,255,0)',
      [[0.16, 'rgba(214,251,255,0.9)'], [0.42, 'rgba(120,220,255,0.3)']],
    );
    this.lampTexture = glowTexture(
      'rgba(255,248,214,1)',
      'rgba(255,170,80,0)',
      [[0.22, 'rgba(255,226,150,0.85)'], [0.5, 'rgba(255,168,88,0.28)']],
    );

    const skin = (extra = {}) => new THREE.MeshLambertMaterial({ vertexColors: true, ...extra });
    this.materials = {
      opaque: skin(),
      glass: skin({ transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide }),
      water: skin({ transparent: true, opacity: 0.74, depthWrite: false, side: THREE.DoubleSide }),
    };
    this.materials.opaque.name = 'voxel-opaque';
    this.materials.glass.name = 'voxel-glass';
    this.materials.water.name = 'voxel-water';

    this.build();
  }

  // ---- silhouette -----------------------------------------------------------------------

  /** Height of the low isle at a column, or null where the isle has ended. */
  heightAt(x, z) {
    const span = Math.hypot(x, z);
    const turn = Math.atan2(z, x);
    const coast =
      25.4
      + 3.1 * Math.sin(turn * 3 + 0.7)
      + 2.0 * Math.sin(turn * 5 - 1.15)
      + 0.9 * Math.sin(turn * 9 + 2.1)
      + 1.5 * (coastNoise(x, z, this.seed) - 0.5);
    if (span > coast) return null;

    const shore = span / coast;
    const rolling = fbm2(x * 0.075 + 13.7, z * 0.075 - 8.1, this.seed, 4);
    const spurs = ridge2(x * 0.052 - 3.3, z * 0.048 + 7.7, this.seed ^ 0x51ed, 3);

    // Order of these terms is fixed: the surface heights are part of the seed.
    let h = 5.3 + 5.1 * rolling;
    h = h + 1.7 * (spurs - 0.5) * (1 - shore * shore);
    h = h - 3.5 * shore * shore * shore;
    h = h + 3.1 * Math.exp(-(((x - 11) ** 2 + (z - 15) ** 2) / 34));
    h = h - 2.1 * Math.exp(-(((x + 9) ** 2 + (z - 6) ** 2) / 58));
    h = h + 1.2 * Math.exp(-(((x - 12) ** 2 + (z + 13) ** 2) / 40));
    h = h - 1.0 * Math.exp(-(((x + 17) ** 2 + (z + 12) ** 2) / 46));
    return h < 2.2 ? 2.2 : h > 12.4 ? 12.4 : h;
  }

  /** Rounded surface height of a column, or undefined off the isle. */
  surfaceTopAt(x, z) {
    return this.columns.get(join2(Math.floor(x), Math.floor(z)));
  }

  /** World y of the mirror isle's underside above a column. */
  surfaceUnderAt(x, z) {
    const top = this.surfaceTopAt(x, z);
    return top === undefined ? undefined : MIRROR_Y - 1 - top;
  }

  mirrorY(y) {
    return MIRROR_Y - 1 - y;
  }

  // ---- generation -----------------------------------------------------------------------

  build() {
    const rng = mulberry32(this.seed ^ 0x9e3779b9);
    this.raiseBedrock();
    this.raiseStructures(rng);
    this.raiseGroves(rng);
    this.threadVeins(rng);
    this.hangFloatIsles(rng);
    this.sowDistantIsles(rng);
    this.rebuildAll();
    this.hangCrystals();
    this.scatterDressing();
    this.spawn = this.findSpawn();
  }

  raiseBedrock() {
    const heights = new Map();
    for (let x = -REACH; x <= REACH; x += 1) {
      for (let z = -REACH; z <= REACH; z += 1) {
        const h = this.heightAt(x, z);
        if (h === null) continue;
        heights.set(join2(x, z), Math.floor(h));
      }
    }

    // Scoop the pond out of the turf and give it a clay bottom.
    for (const [key, top] of Array.from(heights.entries())) {
      const [x, z] = key.split(',').map(Number);
      const fromPond = Math.hypot(x - this.pool.x, z - this.pool.z);
      if (fromPond > this.pool.r + 1.6) continue;
      if (fromPond < this.pool.r - 1) {
        heights.set(key, 1 + (hash2(x, z, this.seed + 4) > 0.55 ? 1 : 0));
      } else {
        heights.set(key, Math.min(top, this.pool.level - 1));
      }
    }
    this.columns = heights;

    // Fill both crusts: turf, clay, deepstone, ember and glass.
    for (const [key, top] of heights.entries()) {
      const [x, z] = key.split(',').map(Number);
      const wet = Math.hypot(x - this.pool.x, z - this.pool.z) < this.pool.r + 1.4;
      const towardRim = Math.hypot(x, z) / 25.5;
      const depth = 6 + Math.floor(hash2(x, z, this.seed + 12) * 4 + Math.max(0, 1 - towardRim) * 3);

      for (let level = 0; level <= depth; level += 1) {
        const y = top - level;
        const high = this.mirrorY(y);

        let lowId;
        if (level === 0) {
          const pick = hash2(x, z, this.seed + 31);
          lowId = wet || pick < 0.16 ? 2 : 1;
        } else if (level <= 2) {
          lowId = 2;
        } else {
          lowId = 3;
          const seam = hash3(x, y, z, this.seed + 44);
          if (seam < 0.035) lowId = 4;
          else if (seam > 0.982) lowId = 5;
        }
        this.write(x, y, z, lowId);

        let highId;
        if (level === 0) {
          const pick = hash3(x, high, z, this.seed + 58);
          highId = pick < 0.16 ? 5 : pick < 0.34 ? 3 : 8;
        } else if (level === 1) {
          highId = hash3(x, high, z, this.seed + 61) < 0.12 ? 5 : 8;
        } else {
          highId = 3;
          const seam = hash3(x, high, z, this.seed + 67);
          if (seam < 0.024) highId = 4;
          else if (seam > 0.986) highId = 8;
        }
        this.write(x, high, z, highId);
      }

      // Torn rock hanging off the underside of both crusts.
      if (hash2(x, z, this.seed + 81) < 0.22) {
        const teeth = 1 + Math.floor(hash2(x, z, this.seed + 83) * 4);
        for (let d = 1; d <= teeth; d += 1) {
          this.write(x, top - depth - d, z, 3);
          this.write(x, this.mirrorY(top - depth) + d, z, 3);
        }
      }
    }

    // Sunwater resting in the bowl.
    for (const [key, top] of heights.entries()) {
      const [x, z] = key.split(',').map(Number);
      if (Math.hypot(x - this.pool.x, z - this.pool.z) > this.pool.r - 0.6) continue;
      for (let y = top + 1; y <= this.pool.level; y += 1) this.write(x, y, z, WATER);
    }
  }

  threadVeins(rng) {
    // Speckle the deepstone with ember and skyglass.
    for (const [spot, id] of Array.from(this.blocks.entries())) {
      if (id !== 3) continue;
      const [x, y, z] = spot.split(',').map(Number);
      const speck = hash3(x, y, z, this.seed + 77);
      if (speck < 0.028) this.blocks.set(spot, 4);
      else if (speck > 0.987) this.blocks.set(spot, 5);
    }

    // Two wandering ore seams, one on each crust.
    for (const lift of [1, -1]) {
      let x = -14 + Math.floor(rng() * 7);
      let z = -12 + Math.floor(rng() * 7);
      let y = (this.surfaceTopAt(x, z) ?? 6) - 2;
      if (lift < 0) y = this.mirrorY(y);
      for (let tick = 0; tick < 30; tick += 1) {
        this.write(x, y, z, 4);
        x += Math.floor(rng() * 3) - 1;
        z += Math.floor(rng() * 3) - 1;
        if (rng() < 0.42) y += lift;
      }
    }
  }

  // ---- landmarks ------------------------------------------------------------------------

  /** Highest column inside a square patch, used to seat a structure. */
  padTop(cx, cz, radius) {
    let best = null;
    for (let x = cx - radius; x <= cx + radius; x += 1) {
      for (let z = cz - radius; z <= cz + radius; z += 1) {
        const top = this.surfaceTopAt(x, z);
        if (top === undefined) continue;
        if (best === null || top > best) best = top;
      }
    }
    return best ?? 6;
  }

  raiseStructures(rng) {
    this.anchors.arch = this.raiseArch(-16, -11, rng);
    this.anchors.tower = this.raiseTower(11, 15, rng);
    this.anchors.shrine = this.raiseShrine(12, -14, rng);
    this.anchors.highShrine = this.raiseMirrorShrine(12, -14);
    this.anchors.spire = this.raiseMirrorSpire(11, 15);
    this.anchors.span = this.raiseBrokenSpan(19, -3);
    this.anchors.dock = this.raisePier();
  }

  raiseArch(cx, cz, rng) {
    const seat = this.padTop(cx, cz, 8) + 1;
    const tall = 9;

    for (const legX of [cx - 7, cx - 6, cx + 6, cx + 7]) {
      for (let z = cz - 1; z <= cz + 1; z += 1) {
        for (let y = seat; y < seat + tall; y += 1) {
          const worn = hash3(legX, y, z, this.seed + 91) < 0.14;
          this.write(legX, y, z, worn ? 1 : 8);
        }
      }
      this.write(legX, seat - 1, cz - 2, 3);
      this.write(legX, seat - 1, cz + 2, 3);
    }

    // The lintel: an ellipse of nightbrick with the windward side eaten away.
    for (let step = -7; step <= 7; step += 1) {
      const arc = Math.round(3.4 * Math.sqrt(Math.max(0, 1 - (step / 8) ** 2)));
      const y = seat + tall + arc;
      if (step < -2 && hash2(step, 5, this.seed + 17) < 0.3) continue;
      for (let z = cz - 1; z <= cz + 1; z += 1) {
        this.write(cx + step, y, z, hash2(step, z, this.seed + 5) < 0.2 ? 1 : 8);
        if (arc > 2) {
          this.write(cx + step, y - 1, z, hash2(step, z, this.seed + 9) < 0.3 ? 1 : 8);
        }
      }
    }

    // Rubble across the floor of the ruin.
    for (let piece = 0; piece < 26; piece += 1) {
      const x = cx - 10 + Math.floor(rng() * 21);
      const z = cz - 5 + Math.floor(rng() * 11);
      const top = this.surfaceTopAt(x, z);
      if (top === undefined) continue;
      this.write(x, top + 1, z, rng() < 0.6 ? 8 : 1);
    }

    this.lamp(cx - 6, seat + tall - 1, cz + 2, 0xffd486, 0.9);
    this.lamp(cx + 6, seat + tall - 1, cz - 2, 0xffd486, 0.9);
    return { x: cx + 0.5, y: seat + tall + 5.4, z: cz + 0.5, base: seat };
  }

  raiseTower(cx, cz, rng) {
    const seat = this.padTop(cx, cz, 4) + 1;
    const tall = 13;
    const deck = seat + tall;

    // Four walls of banded stone, with arrow slits already punched out.
    for (let x = cx - 2; x <= cx + 2; x += 1) {
      for (let z = cz - 2; z <= cz + 2; z += 1) {
        const wall = Math.abs(x - cx) === 2 || Math.abs(z - cz) === 2;
        if (!wall) continue;
        for (let y = seat; y <= deck; y += 1) {
          let id = (y - seat) % 4 === 0 ? 1 : 8;
          if (hash3(x, y, z, this.seed + 31) < 0.08) id = 3;
          if (hash3(x, y, z, this.seed + 33) > 0.965) id = 6;
          this.write(x, y, z, id);
        }
      }
    }

    for (const y of [seat + 4, seat + 8, seat + 11]) {
      for (let d = -1; d <= 1; d += 1) {
        this.write(cx + d, y, cz + 2, AIR);
        this.write(cx + d, y, cz - 2, AIR);
        this.write(cx + 2, y, cz + d, AIR);
        this.write(cx - 2, y, cz + d, AIR);
      }
    }

    // Ground-floor doorway on the south wall.
    for (let y = seat; y <= seat + 2; y += 1) {
      for (let d = -1; d <= 1; d += 1) this.write(cx + d, y, cz + 2, AIR);
    }

    for (let x = cx - 3; x <= cx + 3; x += 1) {
      for (let z = cz - 3; z <= cz + 3; z += 1) {
        this.write(x, deck + 1, z, 8);
        const rim = Math.abs(x - cx) === 3 || Math.abs(z - cz) === 3;
        if (rim && (x + z) % 2 === 0) this.write(x, deck + 2, z, 3);
      }
    }

    for (let storey = 1; storey <= 2; storey += 1) {
      const r = 3 - storey;
      for (let x = cx - r; x <= cx + r; x += 1) {
        for (let z = cz - r; z <= cz + r; z += 1) this.write(x, deck + 2 + storey, z, 8);
      }
    }

    // Spire and its two flapping cloudbark flags.
    for (let y = deck + 4; y <= deck + 7; y += 1) this.write(cx, y, cz, 6);
    this.write(cx + 1, deck + 7, cz, 7);
    this.write(cx + 2, deck + 7, cz, 7);
    this.write(cx, deck + 8, cz, 7);

    this.lamp(cx, deck + 5, cz + 1, 0xffdc94, 1.15);
    this.lamp(cx - 2, seat + 2, cz + 3, 0xffc46a, 0.7);
    return { x: cx + 0.5, y: deck + 3.4, z: cz + 0.5, base: seat, deck };
  }

  raiseShrine(cx, cz, rng) {
    const seat = this.padTop(cx, cz, 5) + 1;
    const rings = [5, 4, 3, 2];

    rings.forEach((radius, level) => {
      for (let x = cx - radius; x <= cx + radius; x += 1) {
        for (let z = cz - radius; z <= cz + radius; z += 1) {
          const vein = hash3(x, level * 3, z, this.seed + 55) < 0.18;
          this.write(x, seat + level, z, vein ? 1 : 8);
        }
      }
    });

    for (const [dx, dz] of [[-3, -3], [3, -3], [-3, 3], [3, 3]]) {
      for (let y = seat + 4; y <= seat + 7; y += 1) this.write(cx + dx, y, cz + dz, 5);
      this.write(cx + dx, seat + 8, cz + dz, 4);
    }

    for (let y = seat + 4; y <= seat + 5; y += 1) this.write(cx, y, cz, 4);
    this.write(cx, seat + 6, cz, 5);
    this.write(cx, seat + 7, cz, 5);

    for (let stone = 0; stone < 18; stone += 1) {
      const x = cx - 5 + Math.floor(rng() * 11);
      const z = cz - 5 + Math.floor(rng() * 11);
      if (Math.abs(x - cx) === 5 || Math.abs(z - cz) === 5) this.write(x, seat, z, 1);
    }

    this.lamp(cx, seat + 9, cz, 0xffe0a0, 1.4);
    return { x: cx + 0.5, y: seat + 11.4, z: cz + 0.5, base: seat };
  }

  raiseMirrorShrine(cx, cz) {
    const roof = this.surfaceUnderAt(cx, cz) ?? MIRROR_Y - 10;
    const rings = [5, 4, 3, 2];

    rings.forEach((radius, level) => {
      const y = roof - 1 - level;
      for (let x = cx - radius; x <= cx + radius; x += 1) {
        for (let z = cz - radius; z <= cz + radius; z += 1) {
          const vein = hash3(x, level * 5, z, this.seed + 61) < 0.2;
          this.write(x, y, z, vein ? 5 : 3);
        }
      }
    });

    for (const [dx, dz] of [[-3, -3], [3, -3], [-3, 3], [3, 3]]) {
      for (let y = roof - 4; y >= roof - 7; y -= 1) this.write(cx + dx, y, cz + dz, 8);
      this.write(cx + dx, roof - 8, cz + dz, 4);
    }
    for (let y = roof - 4; y >= roof - 5; y -= 1) this.write(cx, y, cz, 4);
    this.write(cx, roof - 6, cz, 8);
    this.write(cx, roof - 7, cz, 5);

    this.lamp(cx, roof - 10, cz, 0xb9e6ff, 1.2);
    return { x: cx + 0.5, y: roof - 12.4, z: cz + 0.5, under: roof };
  }

  raiseMirrorSpire(cx, cz) {
    const roof = this.surfaceUnderAt(cx, cz) ?? MIRROR_Y - 8;
    for (let level = 1; level <= 8; level += 1) {
      const radius = Math.max(0, 3 - Math.floor(level / 2));
      for (let dx = -radius; dx <= radius; dx += 1) {
        for (let dz = -radius; dz <= radius; dz += 1) {
          if (Math.abs(dx) + Math.abs(dz) > radius + 0.5) continue;
          const id = level === 4 ? 5 : level < 3 ? 8 : 3;
          this.write(cx + dx, roof - level, cz + dz, id);
        }
      }
    }
    return { x: cx + 0.5, y: roof - 10.2, z: cz + 0.5, under: roof };
  }

  raiseBrokenSpan(cx, cz) {
    let y = this.padTop(cx, cz, 2) + 9;
    for (let step = 0; step < 18; step += 1) {
      if (hash2(step, 7, this.seed + 3) < 0.18) continue;
      const x = cx + step;
      this.write(x, y, cz, 8);
      if (step % 3 === 0) this.write(x, y - 1, cz, 3);
      if (step % 6 === 2) this.write(x, y + 1, cz, 1);
      if (hash2(step, 9, this.seed + 4) < 0.35) y -= 1;
    }
    this.lamp(cx + 9, y + 1, cz, 0xffd486, 0.8);
    return { x: cx, y, z: cz };
  }

  raisePier() {
    const x0 = this.pool.x + 5;
    const z0 = this.pool.z - 1;
    const y = this.pool.level + 1;
    for (let plank = 0; plank < 6; plank += 1) {
      this.write(x0 + plank, y, z0, 6);
      this.write(x0 + plank, y, z0 + 1, 6);
      if (plank % 3 === 0) {
        this.write(x0 + plank, y - 1, z0 - 1, 8);
        this.write(x0 + plank, y + 1, z0 - 1, 6);
      }
    }
    this.write(x0 + 5, y, z0 + 2, 8);
    this.lamp(x0 + 5, y + 2.2, z0 + 2, 0xffcf7e, 1.0);
    return { x: x0, y: y + 1, z: z0 };
  }

  // ---- planting -------------------------------------------------------------------------

  raiseGroves(rng) {
    const lowGrove = [
      [-19, 2, 1], [-4, -18, 1], [16, 3, 1], [4, 12, 1], [-21, -7, 1],
      [20, -8, 1], [-2, 20, 1], [13, 20, 1], [-13, 17, 1], [21, 12, 1],
    ];
    const highGrove = [
      [-6, 11, -1], [15, -11, -1], [-17, -9, -1], [6, -19, -1],
      [21, 9, -1], [-21, 14, -1], [-1, 2, -1],
    ];

    for (const [x, z, rise] of lowGrove) this.raiseTree(x, z, rise, rng);
    for (const [x, z, rise] of highGrove) this.raiseTree(x, z, rise, rng);
  }

  /** A tree grows away from its own isle: up on the low crust, down under the mirror. */
  raiseTree(x, z, rise, rng) {
    const top = this.surfaceTopAt(x, z);
    if (top === undefined) return;
    const root = rise > 0 ? top + 1 : this.mirrorY(top) - 1;
    const height = 3 + Math.floor(rng() * 3);

    for (let step = 0; step < height; step += 1) this.write(x, root + rise * step, z, 6);

    const crown = root + rise * height;
    const spread = 2 + (rng() < 0.4 ? 1 : 0);
    for (let dx = -spread; dx <= spread; dx += 1) {
      for (let dz = -spread; dz <= spread; dz += 1) {
        for (let dy = -1; dy <= 2; dy += 1) {
          const reach2 = dx * dx + dz * dz + dy * dy * 1.5;
          if (reach2 > spread * spread + 2.4) continue;
          const outside = reach2 > spread * spread;
          if (outside && hash3(x + dx, crown + dy, z + dz, this.seed + 41) < 0.45) continue;
          this.write(x + dx, crown + rise * dy, z + dz, 7);
        }
      }
    }
    this.write(x, crown + rise, z, 7);

    // One leaning limb, so no two canopies read the same.
    const limb = x + (rng() < 0.5 ? -1 : 1);
    this.write(limb, root + rise * (height - 1), z, 6);
    this.write(limb, root + rise * height, z, 6);
  }

  hangFloatIsles(rng) {
    const specs = [
      { x: -6, y: 28, z: 18, r: 3.2, tree: -1 },
      { x: 19, y: 36, z: 9, r: 2.8, tree: 1 },
      { x: -20, y: 33, z: -8, r: 2.5, tree: -1 },
      { x: 4, y: 42, z: -20, r: 3.3, tree: 1 },
      { x: 24, y: 24, z: -17, r: 2.4, tree: 0 },
    ];

    for (const shard of specs) {
      for (let dx = -3; dx <= 3; dx += 1) {
        for (let dz = -3; dz <= 3; dz += 1) {
          const span = Math.hypot(dx, dz);
          if (span > shard.r) continue;
          const rim = span > shard.r - 0.9;
          this.write(shard.x + dx, shard.y, shard.z + dz, rim ? 5 : 1);
          this.write(
            shard.x + dx,
            shard.y - 1,
            shard.z + dz,
            hash2(dx, dz, this.seed) < 0.3 ? 4 : 3,
          );
          if (hash2(dx, dz, this.seed + 2) < 0.5) {
            this.write(shard.x + dx, shard.y - 2, shard.z + dz, 3);
          }
        }
      }

      // Roots trailing into the air.
      for (let root = 0; root < 4; root += 1) {
        const dx = Math.round((rng() - 0.5) * 5);
        const dz = Math.round((rng() - 0.5) * 5);
        const len = 1 + Math.floor(rng() * 3);
        for (let d = 0; d < len; d += 1) {
          this.write(shard.x + dx, shard.y - 3 - d, shard.z + dz, 3);
        }
      }

      if (shard.tree !== 0) {
        const tx = shard.x + 1;
        const tz = shard.z;
        for (let step = 1; step <= 3; step += 1) {
          this.write(tx, shard.y + shard.tree * step, tz, 6);
        }
        const crown = shard.y + shard.tree * 4;
        for (let dx = -1; dx <= 1; dx += 1) {
          for (let dz = -1; dz <= 1; dz += 1) {
            this.write(tx + dx, crown, tz + dz, 7);
            if (dx === 0 && dz === 0) this.write(tx, crown + shard.tree, tz, 7);
          }
        }
      }
    }
    this.shards = specs;
  }

  sowDistantIsles(rng) {
    for (let i = 0; i < 10; i += 1) {
      const angle = (i / 10) * Math.PI * 2 + 0.35;
      const away = 64 + rng() * 42;
      const cx = Math.round(Math.cos(angle) * away);
      const cz = Math.round(Math.sin(angle) * away);
      const cy = 6 + Math.round(rng() * 50);
      const size = 2 + Math.floor(rng() * 4);

      for (let dx = -size; dx <= size; dx += 1) {
        for (let dz = -size; dz <= size; dz += 1) {
          if (dx * dx + dz * dz > size * size) continue;
          const id = hash3(cx + dx, cy, cz + dz, this.seed + 7) < 0.2 ? 8 : 3;
          this.write(cx + dx, cy, cz + dz, id);
          if (hash3(cx + dx, cy - 1, cz + dz, this.seed + 8) < 0.5) {
            this.write(cx + dx, cy - 1, cz + dz, 3);
          }
          if (dx * dx + dz * dz < size * size - 2) {
            this.write(cx + dx, cy + 1, cz + dz, hash2(dx, dz, this.seed + 9) < 0.3 ? 7 : 1);
          }
        }
      }
    }
  }

  // ---- dressing -------------------------------------------------------------------------

  scatterDressing() {
    const rng = mulberry32(this.seed ^ 0x2f11a3);
    const grass = [];
    const bloom = [];
    const reed = [];
    const vine = [];
    const fringe = [];

    for (const [key, top] of this.columns.entries()) {
      const [x, z] = key.split(',').map(Number);
      const surface = this.get(x, top, z);
      const nearPool = Math.hypot(x - this.pool.x, z - this.pool.z) < this.pool.r + 1.8;

      if (surface === 1 && !nearPool && this.get(x, top + 1, z) === AIR) {
        if (hash2(x, z, this.seed + 102) > 0.32) {
          const count = 1 + Math.floor(hash2(x, z, this.seed + 103) * 3);
          for (let blade = 0; blade < count; blade += 1) {
            grass.push({
              x: x + 0.15 + rng() * 0.7,
              y: top + 1,
              z: z + 0.15 + rng() * 0.7,
              h: 0.28 + rng() * 0.42,
              w: 0.05 + rng() * 0.05,
              r: rng() * Math.PI,
              color: 0x8fce58,
              tone: rng(),
            });
          }
        }
        if (hash2(x, z, this.seed + 108) > 0.945) {
          bloom.push({
            x: x + 0.2 + rng() * 0.6,
            y: top + 1.12,
            z: z + 0.2 + rng() * 0.6,
            color: rng() < 0.5 ? 0xffd06a : rng() < 0.6 ? 0xd79bff : 0x9beeff,
            scale: 0.09 + rng() * 0.05,
          });
        }
      }

      if (nearPool && surface === 2) {
        const fromPool = Math.hypot(x - this.pool.x, z - this.pool.z);
        if (fromPool > this.pool.r - 2 && fromPool < this.pool.r + 1 && rng() < 0.35) {
          reed.push({
            x: x + 0.2 + rng() * 0.6,
            y: top + 1,
            z: z + 0.2 + rng() * 0.6,
            h: 0.8 + rng() * 0.9,
          });
        }
      }

      const under = this.surfaceUnderAt(x, z);
      if (under !== undefined) {
        if (hash2(x, z, this.seed + 118) > 0.82) {
          vine.push({ x: x + 0.5, y: under, z: z + 0.5, len: 1.2 + rng() * 3.4 });
        }
        if (hash2(x, z, this.seed + 120) > 0.93) {
          grass.push({
            x: x + 0.3 + rng() * 0.4,
            y: under - 0.7,
            z: z + 0.3 + rng() * 0.4,
            h: 0.35,
            w: 0.05,
            r: rng() * Math.PI,
            color: 0x6fbf8a,
            tone: rng(),
          });
        }
      }

      if (Math.hypot(x, z) > 22 && hash2(x, z, this.seed + 130) > 0.86) {
        fringe.push({ x: x + 0.5, y: top - 3, z: z + 0.5, len: 1 + rng() * 3 });
      }
    }

    this.drawGrass(grass);
    this.drawBloom(bloom);
    this.drawReeds(reed);
    this.drawVines(vine, fringe);
  }

  drawGrass(list) {
    if (list.length === 0) return;
    const blade = new THREE.BoxGeometry(1, 1, 1);
    blade.translate(0, 0.5, 0);
    const mesh = new THREE.InstancedMesh(
      blade,
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      list.length,
    );
    mesh.name = 'grass-tufts';

    const place = new THREE.Matrix4();
    const spin = new THREE.Quaternion();
    const size = new THREE.Vector3();
    const spot = new THREE.Vector3();
    const tint = new THREE.Color();
    const upright = new THREE.Vector3(0, 1, 0);

    list.forEach((tuft, i) => {
      spot.set(tuft.x, tuft.y, tuft.z);
      spin.setFromAxisAngle(upright, tuft.r);
      size.set(tuft.w, tuft.h, tuft.w);
      place.compose(spot, spin, size);
      mesh.setMatrixAt(i, place);
      tint.setHex(tuft.color).offsetHSL(0, 0, (tuft.tone - 0.5) * 0.16);
      mesh.setColorAt(i, tint);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.decor.add(mesh);
  }

  drawBloom(list) {
    if (list.length === 0) return;
    const mesh = new THREE.InstancedMesh(
      new THREE.OctahedronGeometry(1, 0),
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      list.length,
    );
    mesh.name = 'flowers';
    const place = new THREE.Matrix4();
    const spin = new THREE.Quaternion();
    const size = new THREE.Vector3();
    const spot = new THREE.Vector3();
    const tint = new THREE.Color();

    list.forEach((petal, i) => {
      spot.set(petal.x, petal.y, petal.z);
      spin.setFromEuler(new THREE.Euler(0.4, petal.x, 0.2));
      size.setScalar(petal.scale);
      size.y *= 1.4;
      place.compose(spot, spin, size);
      mesh.setMatrixAt(i, place);
      tint.setHex(petal.color);
      mesh.setColorAt(i, tint);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.decor.add(mesh);
  }

  drawReeds(list) {
    if (list.length === 0) return;
    const stalk = new THREE.BoxGeometry(0.055, 1, 0.055);
    stalk.translate(0, 0.5, 0);
    const mesh = new THREE.InstancedMesh(
      stalk,
      new THREE.MeshLambertMaterial({ color: 0x7fae5c }),
      list.length,
    );
    mesh.name = 'reeds';
    const place = new THREE.Matrix4();
    list.forEach((reed, i) => {
      place.makeScale(1, reed.h, 1);
      place.setPosition(reed.x, reed.y, reed.z);
      mesh.setMatrixAt(i, place);
    });
    mesh.instanceMatrix.needsUpdate = true;
    this.decor.add(mesh);
  }

  drawVines(fromRoof, fromRim) {
    const strands = [
      ...fromRoof.map((v) => ({ ...v, tone: 0x6f5a8c })),
      ...fromRim.map((v) => ({ ...v, tone: 0x55704a })),
    ];
    if (strands.length === 0) return;
    const cord = new THREE.BoxGeometry(0.085, 1, 0.085);
    cord.translate(0, -0.5, 0);
    const mesh = new THREE.InstancedMesh(
      cord,
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      strands.length,
    );
    mesh.name = 'vines';
    const place = new THREE.Matrix4();
    const tint = new THREE.Color();
    strands.forEach((strand, i) => {
      place.makeScale(1, strand.len, 1);
      place.setPosition(strand.x, strand.y, strand.z);
      mesh.setMatrixAt(i, place);
      tint.setHex(strand.tone);
      mesh.setColorAt(i, tint);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.decor.add(mesh);
  }

  lamp(x, y, z, color, scale) {
    const flare = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.lampTexture,
        color,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        opacity: 0.85,
      }),
    );
    flare.position.set(x + 0.5, y + 0.5, z + 0.5);
    flare.scale.setScalar(scale * 3.2);
    flare.name = 'lamp';
    this.group.add(flare);

    const glow = new THREE.PointLight(color, 22 * scale, 20, 1.7);
    glow.position.set(x + 0.5, y + 0.5, z + 0.5);
    this.group.add(glow);
  }

  findSpawn() {
    for (let ring = 0; ring < 8; ring += 1) {
      for (let dx = -ring; dx <= ring; dx += 1) {
        for (let dz = -ring; dz <= ring; dz += 1) {
          const x = dx + 2;
          const z = dz + 10;
          const top = this.surfaceTopAt(x, z);
          if (top === undefined) continue;
          if (this.get(x, top + 1, z) !== AIR || this.get(x, top + 2, z) !== AIR) continue;
          return { x: x + 0.5, y: top + 1.02, z: z + 0.5 };
        }
      }
    }
    return { x: 0.5, y: 14, z: 0.5 };
  }

  // ---- crystals -------------------------------------------------------------------------

  hangCrystals() {
    const { arch, tower, shrine, highShrine, spire } = this.anchors;
    const lowMark = (x, z, lift = 1.5) => (this.surfaceTopAt(x, z) ?? 6) + lift;
    const highMark = (x, z, drop = 1.8) => (this.surfaceUnderAt(x, z) ?? MIRROR_Y - 8) - drop;

    const specs = [
      { x: shrine.x, y: shrine.y, z: shrine.z, side: 'low', label: 'Shrine Crown' },
      { x: tower.x, y: tower.y, z: tower.z, side: 'low', label: 'Tower Beacon' },
      { x: this.pool.x + 0.5, y: this.pool.level + 2.1, z: this.pool.z + 0.5, side: 'low', label: 'Lake Light' },
      { x: arch.x, y: arch.y, z: arch.z, side: 'low', label: 'Arch Keystone' },
      { x: 20.5, y: lowMark(20, 6, 1.4), z: 6.5, side: 'low', label: 'Rim Shard' },
      { x: -3.5, y: lowMark(-3, 19, 3.2), z: 19.5, side: 'low', label: 'Grove Shard' },
      { x: highShrine.x, y: highShrine.y, z: highShrine.z, side: 'high', label: 'Mirror Crown' },
      { x: spire.x, y: spire.y, z: spire.z, side: 'high', label: 'Spire Tear' },
      { x: 12.5, y: highMark(12, 7, 2.2), z: 7.5, side: 'high', label: 'Hanging Shard' },
      { x: -9.5, y: highMark(-9, -15, 2.2), z: -14.5, side: 'high', label: 'Far Shard' },
      { x: 20.5, y: highMark(20, -5, 2.2), z: -4.5, side: 'high', label: 'Edge Shard' },
      { x: this.shards[0].x + 0.5, y: this.shards[0].y + 2.2, z: this.shards[0].z + 0.5, side: 'high', label: 'Drift Shard' },
    ];

    const core = new THREE.OctahedronGeometry(0.4, 0);
    const auraSkin = () => new THREE.SpriteMaterial({
      map: this.haloTexture,
      color: 0xbdf6ff,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      opacity: 0.9,
    });
    const auraTemplate = auraSkin();

    specs.forEach((spec, index) => {
      const node = new THREE.Group();
      node.position.set(spec.x, spec.y, spec.z);
      node.name = `crystal-${spec.label.replace(/\s+/g, '-').toLowerCase()}`;

      const gem = new THREE.Mesh(core, new THREE.MeshBasicMaterial({ color: 0xeaffff }));
      gem.scale.set(1, 1.85, 1);
      node.add(gem);

      const aura = new THREE.Mesh(
        core,
        new THREE.MeshBasicMaterial({
          color: 0x7bdcff,
          transparent: true,
          opacity: 0.36,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      aura.scale.set(2.1, 3.2, 2.1);
      node.add(aura);

      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.7, 0.035, 4, 22),
        new THREE.MeshBasicMaterial({
          color: 0xd2fbff,
          transparent: true,
          opacity: 0.65,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      ring.rotation.x = Math.PI / 2.3;
      node.add(ring);

      const halo = new THREE.Sprite(auraTemplate.clone());
      halo.scale.set(3.6, 3.6, 1);
      node.add(halo);

      const beam = new THREE.Mesh(
        new THREE.CylinderGeometry(0.12, 0.55, 22, 6, 1, true),
        new THREE.MeshBasicMaterial({
          color: 0x8fe6ff,
          transparent: true,
          opacity: 0.085,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      );
      beam.position.y = 11;
      node.add(beam);

      this.group.add(node);
      this.crystals.push({
        index,
        ...spec,
        baseY: spec.y,
        phase: index * 0.73,
        collected: false,
        node,
        gem,
        aura,
        ring,
        halo,
        beam,
      });
    });
  }

  updateCrystals(time) {
    for (const shard of this.crystals) {
      if (shard.collected) continue;
      const beat = time * 1.25 + shard.phase;

      shard.node.position.y = shard.baseY + Math.sin(beat) * 0.26;
      shard.gem.rotation.y = time * 0.85 + shard.phase;
      shard.gem.rotation.z = Math.sin(beat * 0.7) * 0.22;
      shard.aura.rotation.y = -time * 0.55 + shard.phase;
      shard.aura.rotation.z = Math.sin(beat * 0.5) * 0.3;
      shard.ring.rotation.z = time * 0.9 + shard.phase;
      shard.halo.material.opacity = 0.66 + Math.sin(time * 2.1 + shard.phase) * 0.2;

      const boost = shard.beamBoost ?? 1;
      shard.beam.material.opacity =
        (0.06 + Math.sin(time * 1.1 + shard.phase) * 0.025) * boost;
    }
  }

  collectCrystal(shard) {
    shard.collected = true;
    shard.node.visible = false;
  }

  resetCrystals() {
    for (const shard of this.crystals) {
      shard.collected = false;
      shard.node.visible = true;
    }
  }

  nearestCrystal(x, y, z) {
    let closest = null;
    for (const shard of this.crystals) {
      if (shard.collected) continue;
      const dx = shard.x - x;
      const dy = shard.y - y;
      const dz = shard.z - z;
      const distance = Math.hypot(dx, dy, dz);
      if (!closest || distance < closest.distance) {
        closest = { dx, dy, dz, distance, label: shard.label };
      }
    }
    return closest;
  }

  // ---- voxels ---------------------------------------------------------------------------

  write(x, y, z, id) {
    const spot = join3(x, y, z);
    if (id === AIR) this.blocks.delete(spot);
    else this.blocks.set(spot, id);
  }

  get(x, y, z) {
    return this.blocks.get(join3(x, y, z)) ?? AIR;
  }

  set(x, y, z, id) {
    const px = Math.floor(x);
    const py = Math.floor(y);
    const pz = Math.floor(z);
    this.write(px, py, pz, id);

    // The edited voxel and every neighbour belong to a changed cell.
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dz = -1; dz <= 1; dz += 1) {
          this.dirty.add(cellId(
            Math.floor((px + dx) / CHUNK),
            Math.floor((py + dy) / CHUNK),
            Math.floor((pz + dz) / CHUNK),
          ));
        }
      }
    }
  }

  cellOf(x, y, z) {
    return cellId(Math.floor(x / CHUNK), Math.floor(y / CHUNK), Math.floor(z / CHUNK));
  }

  rebuildAll() {
    const cells = new Set();
    for (const spot of this.blocks.keys()) {
      const [x, y, z] = spot.split(',').map(Number);
      cells.add(this.cellOf(x, y, z));
    }
    for (const cell of cells) this.rebuildCell(cell);
    this.dirty.clear();
  }

  opaqueAt(x, y, z) {
    const id = this.get(x, y, z);
    return id !== AIR && !isTransparent(id);
  }

  rebuildCell(cell) {
    const [cx, cy, cz] = cell.split(',').map(Number);
    const originX = cx * CHUNK;
    const originY = cy * CHUNK;
    const originZ = cz * CHUNK;

    const bucket = () => ({ p: [], n: [], c: [], i: [] });
    const opaque = bucket();
    const glass = bucket();
    const water = bucket();
    const shade = new THREE.Color();

    for (let lx = 0; lx < CHUNK; lx += 1) {
      for (let ly = 0; ly < CHUNK; ly += 1) {
        for (let lz = 0; lz < CHUNK; lz += 1) {
          const x = originX + lx;
          const y = originY + ly;
          const z = originZ + lz;
          const id = this.get(x, y, z);
          if (id === AIR) continue;

          const def = BLOCKS[id];
          const sink = id === WATER ? water : def.transparent ? glass : opaque;
          const grain = 0.93 + hash3(x, y, z, this.seed + 13) * 0.14;

          for (const face of FACES) {
            const [nx, ny, nz] = face.normal;
            const beside = this.get(x + nx, y + ny, z + nz);
            if (beside === id) continue;
            if (!isTransparent(beside)) continue;

            const tintBase = def[face.band];
            const first = sink.p.length / 3;

            for (const corner of face.corners) {
              // Look at the three neighbours that share this corner.
              const su = corner.u === 1 ? 1 : -1;
              const sv = corner.v === 1 ? 1 : -1;
              const alongU = [
                nx + face.uAxis[0] * su,
                ny + face.uAxis[1] * su,
                nz + face.uAxis[2] * su,
              ];
              const alongV = [
                nx + face.vAxis[0] * sv,
                ny + face.vAxis[1] * sv,
                nz + face.vAxis[2] * sv,
              ];
              const across = [
                alongU[0] + alongV[0] - nx,
                alongU[1] + alongV[1] - ny,
                alongU[2] + alongV[2] - nz,
              ];

              const solidU = this.opaqueAt(x + alongU[0], y + alongU[1], z + alongU[2]) ? 1 : 0;
              const solidV = this.opaqueAt(x + alongV[0], y + alongV[1], z + alongV[2]) ? 1 : 0;
              const solidW = this.opaqueAt(x + across[0], y + across[1], z + across[2]) ? 1 : 0;
              const corners = solidU && solidV ? 0 : 3 - (solidU + solidV + solidW);

              shade.setHex(tintBase);
              shade.multiplyScalar(face.light * CORNER_SHADE[corners] * grain);

              sink.p.push(x + corner.at[0], y + corner.at[1], z + corner.at[2]);
              sink.n.push(nx, ny, nz);
              sink.c.push(shade.r, shade.g, shade.b);
            }

            sink.i.push(first, first + 1, first + 2, first, first + 2, first + 3);
          }
        }
      }
    }

    let record = this.chunks.get(cell);
    if (!record) {
      record = { opaque: null, glass: null, water: null };
      this.chunks.set(cell, record);
    }
    record.opaque = this.swapMesh(record.opaque, opaque, this.materials.opaque, true);
    record.glass = this.swapMesh(record.glass, glass, this.materials.glass, false);
    record.water = this.swapMesh(record.water, water, this.materials.water, false);
  }

  swapMesh(mesh, data, material, shadows) {
    if (mesh) {
      this.group.remove(mesh);
      mesh.geometry.dispose();
    }
    if (data.i.length === 0) return null;

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(data.p, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(data.n, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(data.c, 3));
    geometry.setIndex(data.i);
    geometry.computeBoundingSphere();

    const built = new THREE.Mesh(geometry, material);
    built.name = material === this.materials.water
      ? 'water-cell'
      : material === this.materials.glass
        ? 'glass-cell'
        : 'isle-cell';
    built.castShadow = shadows;
    built.receiveShadow = true;
    this.group.add(built);
    return built;
  }

  flushDirty(limit = 6) {
    let done = 0;
    for (const cell of this.dirty) {
      this.dirty.delete(cell);
      this.rebuildCell(cell);
      done += 1;
      if (done >= limit) break;
    }
  }

  /** Voxel DDA: first solid block along a ray, with the face it was entered through. */
  raycast(origin, direction, reach = 6) {
    const ray = direction.clone().normalize();
    let ix = Math.floor(origin.x);
    let iy = Math.floor(origin.y);
    let iz = Math.floor(origin.z);

    const stepX = ray.x >= 0 ? 1 : -1;
    const stepY = ray.y >= 0 ? 1 : -1;
    const stepZ = ray.z >= 0 ? 1 : -1;

    const strideX = Math.abs(1 / (ray.x || 1e-9));
    const strideY = Math.abs(1 / (ray.y || 1e-9));
    const strideZ = Math.abs(1 / (ray.z || 1e-9));

    let nextX = strideX * (ray.x >= 0 ? ix + 1 - origin.x : origin.x - ix);
    let nextY = strideY * (ray.y >= 0 ? iy + 1 - origin.y : origin.y - iy);
    let nextZ = strideZ * (ray.z >= 0 ? iz + 1 - origin.z : origin.z - iz);

    let face = [0, 0, 0];
    let walked = 0;

    for (let step = 0; step < 280; step += 1) {
      const id = this.get(ix, iy, iz);
      if (isSolid(id)) return { x: ix, y: iy, z: iz, id, normal: face, distance: walked };
      if (walked > reach) break;

      if (nextX <= nextY && nextX <= nextZ) {
        ix += stepX;
        walked = nextX;
        nextX += strideX;
        face = [-stepX, 0, 0];
      } else if (nextY <= nextZ) {
        iy += stepY;
        walked = nextY;
        nextY += strideY;
        face = [0, -stepY, 0];
      } else {
        iz += stepZ;
        walked = nextZ;
        nextZ += strideZ;
        face = [0, 0, -stepZ];
      }
      if (walked > reach) break;
    }
    return null;
  }

  boxHitsSolid(minX, minY, minZ, maxX, maxY, maxZ) {
    for (let x = Math.floor(minX); x <= Math.floor(maxX); x += 1) {
      for (let y = Math.floor(minY); y <= Math.floor(maxY); y += 1) {
        for (let z = Math.floor(minZ); z <= Math.floor(maxZ); z += 1) {
          if (isSolid(this.get(x, y, z))) return true;
        }
      }
    }
    return false;
  }
}

function coastNoise(x, z, seed) {
  return fbm2(x * 0.11 + 4.7, z * 0.11 - 3.1, seed ^ 0x77aa, 3);
}
