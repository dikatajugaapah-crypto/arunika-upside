// The two isles of ARUNIKA UPSIDE and everything standing on them.
//
// One height field shapes the low isle. Every column is reflected across MIRROR_Y to grow the
// inverted isle overhead, so the pair shares a silhouette while wearing different stone: mossgrove,
// clay and ember below; nightbrick, deepstone and skyglass above. Both crusts are then cut, built on
// and dressed: a ruined arch, a watchtower, a crystal shrine, a broken span, a lake dock, trees that
// grow in the direction of their own gravity, grass, flowers, reeds and hanging vines.
//
// Voxels live in a sparse map and are drawn in 16-cube cells split into opaque, glass and water
// meshes. Faces are culled against neighbours, shaded by facing and darkened at the corners by baked
// ambient occlusion. All of it is seeded; no call here reads a clock or a random source.

import * as THREE from 'three';
import { AIR, BLOCKS, WATER, isSolid, isTransparent } from './blocks.js';
import { fbm2, hash2, hash3, mulberry32, ridge2 } from './random.js';

export const CHUNK = 16;
export const MIRROR_Y = 62;
export const PLAYER_HEIGHT = 1.8;

const LIMIT = 34;
const key3 = (x, y, z) => `${x},${y},${z}`;
const key2 = (x, z) => `${x},${z}`;
const cellKey = (cx, cy, cz) => `${cx},${cy},${cz}`;

// ---- face table ---------------------------------------------------------------------------

const FACES = [];
{
  const tangents = {
    '1,0,0': [[0, 1, 0], [0, 0, 1]],
    '-1,0,0': [[0, 0, 1], [0, 1, 0]],
    '0,1,0': [[0, 0, 1], [1, 0, 0]],
    '0,-1,0': [[1, 0, 0], [0, 0, 1]],
    '0,0,1': [[1, 0, 0], [0, 1, 0]],
    '0,0,-1': [[0, 1, 0], [1, 0, 0]],
  };
  const light = {
    '1,0,0': 0.88, '-1,0,0': 0.74, '0,1,0': 1, '0,-1,0': 0.5, '0,0,1': 0.96, '0,0,-1': 0.66,
  };
  for (let axis = 0; axis < 3; axis += 1) {
    for (const sign of [1, -1]) {
      const normal = [0, 0, 0];
      normal[axis] = sign;
      const nk = normal.join(',');
      const [t1, t2] = tangents[nk];
      const base = [0, 0, 0];
      base[axis] = sign > 0 ? 1 : 0;
      const corners = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([a, b]) => ({
        a,
        b,
        p: [
          base[0] + t1[0] * a + t2[0] * b,
          base[1] + t1[1] * a + t2[1] * b,
          base[2] + t1[2] * a + t2[2] * b,
        ],
      }));
      FACES.push({
        normal,
        t1,
        t2,
        corners,
        light: light[nk],
        shade: axis === 1 ? (sign > 0 ? 'top' : 'bottom') : 'side',
      });
    }
  }
}

const AO = [0.42, 0.6, 0.79, 1];

function radialTexture(inner, outer, stops = []) {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, inner);
  for (const [at, color] of stops) grad.addColorStop(at, color);
  grad.addColorStop(1, outer);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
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

    this.haloTexture = radialTexture(
      'rgba(255,255,255,0.95)',
      'rgba(120,220,255,0)',
      [[0.16, 'rgba(214,251,255,0.9)'], [0.42, 'rgba(120,220,255,0.3)']],
    );
    this.lampTexture = radialTexture(
      'rgba(255,248,214,1)',
      'rgba(255,170,80,0)',
      [[0.22, 'rgba(255,226,150,0.85)'], [0.5, 'rgba(255,168,88,0.28)']],
    );

    const material = (extra = {}) => new THREE.MeshLambertMaterial({ vertexColors: true, ...extra });
    this.materials = {
      opaque: material(),
      glass: material({ transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide }),
      water: material({ transparent: true, opacity: 0.74, depthWrite: false, side: THREE.DoubleSide }),
    };
    this.materials.opaque.name = 'voxel-opaque';
    this.materials.glass.name = 'voxel-glass';
    this.materials.water.name = 'voxel-water';

    this.build();
  }

  // ---- height field -----------------------------------------------------------------------

  heightAt(x, z) {
    const radius = Math.hypot(x, z);
    const angle = Math.atan2(z, x);
    const rim =
      25.4 +
      3.1 * Math.sin(angle * 3 + 0.7) +
      2.0 * Math.sin(angle * 5 - 1.15) +
      0.9 * Math.sin(angle * 9 + 2.1) +
      1.5 * (noiseCoast(x, z, this.seed) - 0.5);
    if (radius > rim) return null;

    const edge = radius / rim;
    const rolling = fbm2(x * 0.075 + 13.7, z * 0.075 - 8.1, this.seed, 4);
    const spurs = ridge2(x * 0.052 - 3.3, z * 0.048 + 7.7, this.seed ^ 0x51ed, 3);

    let h = 5.3 + 5.1 * rolling + 1.7 * (spurs - 0.5) * (1 - edge * edge);
    h -= 3.5 * edge * edge * edge;
    h += 3.1 * Math.exp(-(((x - 11) ** 2 + (z - 15) ** 2) / 34));
    h -= 2.1 * Math.exp(-(((x + 9) ** 2 + (z - 6) ** 2) / 58));
    h += 1.2 * Math.exp(-(((x - 12) ** 2 + (z + 13) ** 2) / 40));
    h -= 1.0 * Math.exp(-(((x + 17) ** 2 + (z + 12) ** 2) / 46));
    return Math.max(2.2, Math.min(12.4, h));
  }

  surfaceTopAt(x, z) {
    return this.columns.get(key2(Math.floor(x), Math.floor(z)));
  }

  /** World y of the mirror isle's hanging face above a column. */
  surfaceUnderAt(x, z) {
    const top = this.surfaceTopAt(x, z);
    return top === undefined ? undefined : MIRROR_Y - 1 - top;
  }

  mirrorY(y) {
    return MIRROR_Y - 1 - y;
  }

  // ---- generation -------------------------------------------------------------------------

  build() {
    const rng = mulberry32(this.seed ^ 0x9e3779b9);
    this.shapeLowIsle();
    this.raiseStructures(rng);
    this.growGroves(rng);
    this.seedVeins(rng);
    this.floatShards(rng);
    this.distantIsles(rng);
    this.rebuildAll();
    this.placeCrystals();
    this.dress();
    this.spawn = this.findSpawn();
  }

  shapeLowIsle() {
    const tops = new Map();
    for (let x = -LIMIT; x <= LIMIT; x += 1) {
      for (let z = -LIMIT; z <= LIMIT; z += 1) {
        const h = this.heightAt(x, z);
        if (h === null) continue;
        tops.set(key2(x, z), Math.floor(h));
      }
    }

    // Bend the lake hollow into a basin with a clay floor.
    for (const [key, top] of Array.from(tops.entries())) {
      const [x, z] = key.split(',').map(Number);
      const d = Math.hypot(x - this.pool.x, z - this.pool.z);
      if (d > this.pool.r + 1.6) continue;
      if (d < this.pool.r - 1) tops.set(key, 1 + (hash2(x, z, this.seed + 4) > 0.55 ? 1 : 0));
      else tops.set(key, Math.min(top, this.pool.level - 1));
    }
    this.columns = tops;

    for (const [key, top] of tops.entries()) {
      const [x, z] = key.split(',').map(Number);
      const lake = Math.hypot(x - this.pool.x, z - this.pool.z) < this.pool.r + 1.4;
      const edge = Math.hypot(x, z) / 25.5;
      const depth = 6 + Math.floor(hash2(x, z, this.seed + 12) * 4 + Math.max(0, 1 - edge) * 3);

      for (let d = 0; d <= depth; d += 1) {
        const y = top - d;
        let id;
        if (d === 0) {
          const roll = hash2(x, z, this.seed + 31);
          id = lake ? 2 : roll < 0.16 ? 2 : 1;
        } else if (d <= 2) {
          id = 2;
        } else {
          id = 3;
          const seam = hash3(x, y, z, this.seed + 44);
          if (seam < 0.035) id = 4;
          else if (seam > 0.982) id = 5;
        }
        this.write(x, y, z, id);

        // The mirror above: same silhouette, colder stone, seams of skyglass.
        const my = this.mirrorY(y);
        let high;
        if (d === 0) {
          const roll = hash3(x, my, z, this.seed + 58);
          high = roll < 0.16 ? 5 : roll < 0.34 ? 3 : 8;
        } else if (d === 1) {
          high = hash3(x, my, z, this.seed + 61) < 0.12 ? 5 : 8;
        } else {
          high = 3;
          const seam = hash3(x, my, z, this.seed + 67);
          if (seam < 0.024) high = 4;
          else if (seam > 0.986) high = 8;
        }
        this.write(x, my, z, high);
      }

      // A ragged spike under both crusts so the isles hang like torn rock.
      if (hash2(x, z, this.seed + 81) < 0.22) {
        const drop = 1 + Math.floor(hash2(x, z, this.seed + 83) * 4);
        for (let d = 1; d <= drop; d += 1) {
          this.write(x, top - depth - d, z, 3);
          this.write(x, this.mirrorY(top - depth) + d, z, 3);
        }
      }
    }

    // Sunwater in the basin.
    for (const [key, top] of tops.entries()) {
      const [x, z] = key.split(',').map(Number);
      if (Math.hypot(x - this.pool.x, z - this.pool.z) > this.pool.r - 0.6) continue;
      for (let y = top + 1; y <= this.pool.level; y += 1) this.write(x, y, z, WATER);
    }
  }

  seedVeins(rng) {
    for (const [voxel, id] of Array.from(this.blocks.entries())) {
      if (id !== 3) continue;
      const [x, y, z] = voxel.split(',').map(Number);
      const roll = hash3(x, y, z, this.seed + 77);
      if (roll < 0.028) this.blocks.set(voxel, 4);
      else if (roll > 0.987) this.blocks.set(voxel, 5);
    }
    for (const side of [1, -1]) {
      let x = -14 + Math.floor(rng() * 7);
      let z = -12 + Math.floor(rng() * 7);
      let y = (this.surfaceTopAt(x, z) ?? 6) - 2;
      if (side === -1) y = this.mirrorY(y);
      for (let i = 0; i < 30; i += 1) {
        this.write(x, y, z, 4);
        x += Math.floor(rng() * 3) - 1;
        z += Math.floor(rng() * 3) - 1;
        if (rng() < 0.42) y += side;
      }
    }
  }

  // ---- architecture ----------------------------------------------------------------------

  padTop(cx, cz, radius) {
    let high = null;
    for (let x = cx - radius; x <= cx + radius; x += 1) {
      for (let z = cz - radius; z <= cz + radius; z += 1) {
        const top = this.surfaceTopAt(x, z);
        if (top !== undefined && (high === null || top > high)) high = top;
      }
    }
    return high ?? 6;
  }

  raiseStructures(rng) {
    this.anchors.arch = this.ruinedArch(-16, -11, rng);
    this.anchors.tower = this.watchtower(11, 15, rng);
    this.anchors.shrine = this.crystalShrine(12, -14, rng);
    this.anchors.highShrine = this.hangingShrine(12, -14);
    this.anchors.spire = this.hangingSpire(11, 15);
    this.anchors.span = this.brokenSpan(19, -3);
    this.anchors.dock = this.lakeDock();
  }

  ruinedArch(cx, cz, rng) {
    const base = this.padTop(cx, cz, 8) + 1;
    const height = 9;

    for (const px of [cx - 7, cx - 6, cx + 6, cx + 7]) {
      for (let z = cz - 1; z <= cz + 1; z += 1) {
        for (let y = base; y < base + height; y += 1) {
          const worn = hash3(px, y, z, this.seed + 91) < 0.14;
          this.write(px, y, z, worn ? 1 : 8);
        }
      }
      this.write(px, base - 1, cz - 2, 3);
      this.write(px, base - 1, cz + 2, 3);
    }

    for (let i = -7; i <= 7; i += 1) {
      const lift = Math.round(3.4 * Math.sqrt(Math.max(0, 1 - (i / 8) ** 2)));
      const y = base + height + lift;
      if (i < -2 && hash2(i, 5, this.seed + 17) < 0.3) continue;
      for (let z = cz - 1; z <= cz + 1; z += 1) {
        this.write(cx + i, y, z, hash2(i, z, this.seed + 5) < 0.2 ? 1 : 8);
        if (lift > 2) this.write(cx + i, y - 1, z, hash2(i, z, this.seed + 9) < 0.3 ? 1 : 8);
      }
    }

    for (let i = 0; i < 26; i += 1) {
      const x = cx - 10 + Math.floor(rng() * 21);
      const z = cz - 5 + Math.floor(rng() * 11);
      const top = this.surfaceTopAt(x, z);
      if (top === undefined) continue;
      this.write(x, top + 1, z, rng() < 0.6 ? 8 : 1);
    }

    this.lamp(cx - 6, base + height - 1, cz + 2, 0xffd486, 0.9);
    this.lamp(cx + 6, base + height - 1, cz - 2, 0xffd486, 0.9);
    return { x: cx + 0.5, y: base + height + 5.4, z: cz + 0.5, base };
  }

  watchtower(cx, cz, rng) {
    const base = this.padTop(cx, cz, 4) + 1;
    const height = 13;
    const deck = base + height;

    for (let x = cx - 2; x <= cx + 2; x += 1) {
      for (let z = cz - 2; z <= cz + 2; z += 1) {
        const edge = Math.abs(x - cx) === 2 || Math.abs(z - cz) === 2;
        if (!edge) continue;
        for (let y = base; y <= deck; y += 1) {
          const band = (y - base) % 4 === 0;
          let id = band ? 1 : 8;
          if (hash3(x, y, z, this.seed + 31) < 0.08) id = 3;
          if (hash3(x, y, z, this.seed + 33) > 0.965) id = 6;
          this.write(x, y, z, id);
        }
      }
    }

    for (const y of [base + 4, base + 8, base + 11]) {
      for (let d = -1; d <= 1; d += 1) {
        this.write(cx + d, y, cz + 2, AIR);
        this.write(cx + d, y, cz - 2, AIR);
        this.write(cx + 2, y, cz + d, AIR);
        this.write(cx - 2, y, cz + d, AIR);
      }
    }
    for (let y = base; y <= base + 2; y += 1) {
      for (let d = -1; d <= 1; d += 1) this.write(cx + d, y, cz + 2, AIR);
    }

    for (let x = cx - 3; x <= cx + 3; x += 1) {
      for (let z = cz - 3; z <= cz + 3; z += 1) {
        this.write(x, deck + 1, z, 8);
        const rim = Math.abs(x - cx) === 3 || Math.abs(z - cz) === 3;
        if (rim && (x + z) % 2 === 0) this.write(x, deck + 2, z, 3);
      }
    }

    for (let level = 1; level <= 2; level += 1) {
      const r = 3 - level;
      for (let x = cx - r; x <= cx + r; x += 1) {
        for (let z = cz - r; z <= cz + r; z += 1) this.write(x, deck + 2 + level, z, 8);
      }
    }
    for (let y = deck + 4; y <= deck + 7; y += 1) this.write(cx, y, cz, 6);
    this.write(cx + 1, deck + 7, cz, 7);
    this.write(cx + 2, deck + 7, cz, 7);
    this.write(cx, deck + 8, cz, 7);

    this.lamp(cx, deck + 5, cz + 1, 0xffdc94, 1.15);
    this.lamp(cx - 2, base + 2, cz + 3, 0xffc46a, 0.7);
    return { x: cx + 0.5, y: deck + 3.4, z: cz + 0.5, base, deck };
  }

  crystalShrine(cx, cz, rng) {
    const base = this.padTop(cx, cz, 5) + 1;
    const tiers = [5, 4, 3, 2];

    tiers.forEach((radius, level) => {
      for (let x = cx - radius; x <= cx + radius; x += 1) {
        for (let z = cz - radius; z <= cz + radius; z += 1) {
          const accent = hash3(x, level * 3, z, this.seed + 55) < 0.18;
          this.write(x, base + level, z, accent ? 1 : 8);
        }
      }
    });

    for (const [dx, dz] of [[-3, -3], [3, -3], [-3, 3], [3, 3]]) {
      for (let y = base + 4; y <= base + 7; y += 1) this.write(cx + dx, y, cz + dz, 5);
      this.write(cx + dx, base + 8, cz + dz, 4);
    }

    for (let y = base + 4; y <= base + 5; y += 1) this.write(cx, y, cz, 4);
    this.write(cx, base + 6, cz, 5);
    this.write(cx, base + 7, cz, 5);

    for (let i = 0; i < 18; i += 1) {
      const x = cx - 5 + Math.floor(rng() * 11);
      const z = cz - 5 + Math.floor(rng() * 11);
      if (Math.abs(x - cx) === 5 || Math.abs(z - cz) === 5) this.write(x, base, z, 1);
    }

    this.lamp(cx, base + 9, cz, 0xffe0a0, 1.4);
    return { x: cx + 0.5, y: base + 11.4, z: cz + 0.5, base };
  }

  hangingShrine(cx, cz) {
    const under = this.surfaceUnderAt(cx, cz) ?? MIRROR_Y - 10;
    const tiers = [5, 4, 3, 2];

    tiers.forEach((radius, level) => {
      const y = under - 1 - level;
      for (let x = cx - radius; x <= cx + radius; x += 1) {
        for (let z = cz - radius; z <= cz + radius; z += 1) {
          const accent = hash3(x, level * 5, z, this.seed + 61) < 0.2;
          this.write(x, y, z, accent ? 5 : 3);
        }
      }
    });

    for (const [dx, dz] of [[-3, -3], [3, -3], [-3, 3], [3, 3]]) {
      for (let y = under - 4; y >= under - 7; y -= 1) this.write(cx + dx, y, cz + dz, 8);
      this.write(cx + dx, under - 8, cz + dz, 4);
    }
    for (let y = under - 4; y >= under - 5; y -= 1) this.write(cx, y, cz, 4);
    this.write(cx, under - 6, cz, 8);
    this.write(cx, under - 7, cz, 5);

    this.lamp(cx, under - 10, cz, 0xb9e6ff, 1.2);
    return { x: cx + 0.5, y: under - 12.4, z: cz + 0.5, under };
  }

  hangingSpire(cx, cz) {
    const under = this.surfaceUnderAt(cx, cz) ?? MIRROR_Y - 8;
    for (let level = 1; level <= 8; level += 1) {
      const radius = Math.max(0, 3 - Math.floor(level / 2));
      for (let dx = -radius; dx <= radius; dx += 1) {
        for (let dz = -radius; dz <= radius; dz += 1) {
          if (Math.abs(dx) + Math.abs(dz) > radius + 0.5) continue;
          this.write(cx + dx, under - level, cz + dz, level === 4 ? 5 : level < 3 ? 8 : 3);
        }
      }
    }
    return { x: cx + 0.5, y: under - 10.2, z: cz + 0.5, under };
  }

  brokenSpan(cx, cz) {
    let y = this.padTop(cx, cz, 2) + 9;
    for (let i = 0; i < 18; i += 1) {
      if (hash2(i, 7, this.seed + 3) < 0.18) continue;
      const x = cx + i;
      this.write(x, y, cz, 8);
      if (i % 3 === 0) this.write(x, y - 1, cz, 3);
      if (i % 6 === 2) this.write(x, y + 1, cz, 1);
      y += hash2(i, 9, this.seed + 4) < 0.35 ? -1 : 0;
    }
    this.lamp(cx + 9, y + 1, cz, 0xffd486, 0.8);
    return { x: cx, y, z: cz };
  }

  lakeDock() {
    const x0 = this.pool.x + 5;
    const z0 = this.pool.z - 1;
    const y = this.pool.level + 1;
    for (let i = 0; i < 6; i += 1) {
      this.write(x0 + i, y, z0, 6);
      this.write(x0 + i, y, z0 + 1, 6);
      if (i % 3 === 0) {
        this.write(x0 + i, y - 1, z0 - 1, 8);
        this.write(x0 + i, y + 1, z0 - 1, 6);
      }
    }
    this.write(x0 + 5, y, z0 + 2, 8);
    this.lamp(x0 + 5, y + 2.2, z0 + 2, 0xffcf7e, 1.0);
    return { x: x0, y: y + 1, z: z0 };
  }

  // ---- planting --------------------------------------------------------------------------

  growGroves(rng) {
    const low = [
      [-19, 2, 1], [-4, -18, 1], [16, 3, 1], [4, 12, 1], [-21, -7, 1],
      [20, -8, 1], [-2, 20, 1], [13, 20, 1], [-13, 17, 1], [21, 12, 1],
    ];
    const high = [
      [-6, 11, -1], [15, -11, -1], [-17, -9, -1], [6, -19, -1],
      [21, 9, -1], [-21, 14, -1], [-1, 2, -1],
    ];

    for (const [x, z, dir] of low) this.growTree(x, z, dir, rng);
    for (const [x, z, dir] of high) this.growTree(x, z, dir, rng);
  }

  /** A tree grows away from its own isle: up on the low isle, down under the mirror. */
  growTree(x, z, dir, rng) {
    const top = this.surfaceTopAt(x, z);
    if (top === undefined) return;
    const ground = dir > 0 ? top + 1 : this.mirrorY(top) - 1;
    const trunk = 3 + Math.floor(rng() * 3);

    for (let i = 0; i < trunk; i += 1) this.write(x, ground + dir * i, z, 6);

    const crown = ground + dir * trunk;
    const radius = 2 + (rng() < 0.4 ? 1 : 0);
    for (let dx = -radius; dx <= radius; dx += 1) {
      for (let dz = -radius; dz <= radius; dz += 1) {
        for (let dy = -1; dy <= 2; dy += 1) {
          const spread = dx * dx + dz * dz + dy * dy * 1.5;
          if (spread > radius * radius + 2.4) continue;
          if (spread > radius * radius && hash3(x + dx, crown + dy, z + dz, this.seed + 41) < 0.45) continue;
          this.write(x + dx, crown + dir * dy, z + dz, 7);
        }
      }
    }
    this.write(x, crown + dir, z, 7);

    const bx = x + (rng() < 0.5 ? -1 : 1);
    this.write(bx, ground + dir * (trunk - 1), z, 6);
    this.write(bx, ground + dir * trunk, z, 6);
  }

  floatShards(rng) {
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
          const d = Math.hypot(dx, dz);
          if (d > shard.r) continue;
          const rim = d > shard.r - 0.9;
          this.write(shard.x + dx, shard.y, shard.z + dz, rim ? 5 : 1);
          this.write(shard.x + dx, shard.y - 1, shard.z + dz, hash2(dx, dz, this.seed) < 0.3 ? 4 : 3);
          if (hash2(dx, dz, this.seed + 2) < 0.5) this.write(shard.x + dx, shard.y - 2, shard.z + dz, 3);
        }
      }
      for (let i = 0; i < 4; i += 1) {
        const dx = Math.round((rng() - 0.5) * 5);
        const dz = Math.round((rng() - 0.5) * 5);
        const len = 1 + Math.floor(rng() * 3);
        for (let d = 0; d < len; d += 1) this.write(shard.x + dx, shard.y - 3 - d, shard.z + dz, 3);
      }
      if (shard.tree !== 0) {
        const tx = shard.x + 1;
        const tz = shard.z;
        for (let i = 1; i <= 3; i += 1) this.write(tx, shard.y + shard.tree * i, tz, 6);
        const cy = shard.y + shard.tree * 4;
        for (let dx = -1; dx <= 1; dx += 1) {
          for (let dz = -1; dz <= 1; dz += 1) {
            this.write(tx + dx, cy, tz + dz, 7);
            if (dx === 0 && dz === 0) this.write(tx, cy + shard.tree, tz, 7);
          }
        }
      }
    }
    this.shards = specs;
  }

  distantIsles(rng) {
    for (let i = 0; i < 10; i += 1) {
      const angle = (i / 10) * Math.PI * 2 + 0.35;
      const radius = 64 + rng() * 42;
      const cx = Math.round(Math.cos(angle) * radius);
      const cz = Math.round(Math.sin(angle) * radius);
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

  // ---- dressing --------------------------------------------------------------------------

  dress() {
    const rng = mulberry32(this.seed ^ 0x2f11a3);
    const tufts = [];
    const flowers = [];
    const reeds = [];
    const hanging = [];
    const rim = [];

    for (const [key, top] of this.columns.entries()) {
      const [x, z] = key.split(',').map(Number);
      const surface = this.get(x, top, z);
      const inLake = Math.hypot(x - this.pool.x, z - this.pool.z) < this.pool.r + 1.8;

      if (surface === 1 && !inLake && this.get(x, top + 1, z) === AIR) {
        const density = hash2(x, z, this.seed + 102);
        if (density > 0.32) {
          const count = 1 + Math.floor(hash2(x, z, this.seed + 103) * 3);
          for (let i = 0; i < count; i += 1) {
            tufts.push({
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
          flowers.push({
            x: x + 0.2 + rng() * 0.6,
            y: top + 1.12,
            z: z + 0.2 + rng() * 0.6,
            color: rng() < 0.5 ? 0xffd06a : rng() < 0.6 ? 0xd79bff : 0x9beeff,
            scale: 0.09 + rng() * 0.05,
          });
        }
      }

      if (inLake && surface === 2) {
        const d = Math.hypot(x - this.pool.x, z - this.pool.z);
        if (d > this.pool.r - 2 && d < this.pool.r + 1 && rng() < 0.35) {
          reeds.push({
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
          hanging.push({ x: x + 0.5, y: under, z: z + 0.5, len: 1.2 + rng() * 3.4 });
        }
        if (hash2(x, z, this.seed + 120) > 0.93) {
          tufts.push({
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
        rim.push({ x: x + 0.5, y: top - 3, z: z + 0.5, len: 1 + rng() * 3 });
      }
    }

    this.buildTufts(tufts);
    this.buildFlowers(flowers);
    this.buildReeds(reeds);
    this.buildVines(hanging, rim);
  }

  buildTufts(list) {
    if (!list.length) return;
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    geometry.translate(0, 0.5, 0);
    const mesh = new THREE.InstancedMesh(
      geometry,
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      list.length,
    );
    mesh.name = 'grass-tufts';

    const matrix = new THREE.Matrix4();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const pos = new THREE.Vector3();
    const color = new THREE.Color();
    const up = new THREE.Vector3(0, 1, 0);

    list.forEach((tuft, i) => {
      pos.set(tuft.x, tuft.y, tuft.z);
      quat.setFromAxisAngle(up, tuft.r);
      scale.set(tuft.w, tuft.h, tuft.w);
      matrix.compose(pos, quat, scale);
      mesh.setMatrixAt(i, matrix);
      color.setHex(tuft.color).offsetHSL(0, 0, (tuft.tone - 0.5) * 0.16);
      mesh.setColorAt(i, color);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.decor.add(mesh);
  }

  buildFlowers(list) {
    if (!list.length) return;
    const mesh = new THREE.InstancedMesh(
      new THREE.OctahedronGeometry(1, 0),
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      list.length,
    );
    mesh.name = 'flowers';
    const matrix = new THREE.Matrix4();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const pos = new THREE.Vector3();
    const color = new THREE.Color();
    list.forEach((flower, i) => {
      pos.set(flower.x, flower.y, flower.z);
      quat.setFromEuler(new THREE.Euler(0.4, flower.x, 0.2));
      scale.setScalar(flower.scale);
      scale.y *= 1.4;
      matrix.compose(pos, quat, scale);
      mesh.setMatrixAt(i, matrix);
      color.setHex(flower.color);
      mesh.setColorAt(i, color);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.decor.add(mesh);
  }

  buildReeds(list) {
    if (!list.length) return;
    const geometry = new THREE.BoxGeometry(0.055, 1, 0.055);
    geometry.translate(0, 0.5, 0);
    const mesh = new THREE.InstancedMesh(
      geometry,
      new THREE.MeshLambertMaterial({ color: 0x7fae5c }),
      list.length,
    );
    mesh.name = 'reeds';
    const matrix = new THREE.Matrix4();
    list.forEach((reed, i) => {
      matrix.makeScale(1, reed.h, 1);
      matrix.setPosition(reed.x, reed.y, reed.z);
      mesh.setMatrixAt(i, matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    this.decor.add(mesh);
  }

  buildVines(hanging, rim) {
    const all = [
      ...hanging.map((v) => ({ ...v, tone: 0x6f5a8c })),
      ...rim.map((v) => ({ ...v, tone: 0x55704a })),
    ];
    if (!all.length) return;
    const geometry = new THREE.BoxGeometry(0.085, 1, 0.085);
    geometry.translate(0, -0.5, 0);
    const mesh = new THREE.InstancedMesh(
      geometry,
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      all.length,
    );
    mesh.name = 'vines';
    const matrix = new THREE.Matrix4();
    const color = new THREE.Color();
    all.forEach((vine, i) => {
      matrix.makeScale(1, vine.len, 1);
      matrix.setPosition(vine.x, vine.y, vine.z);
      mesh.setMatrixAt(i, matrix);
      color.setHex(vine.tone);
      mesh.setColorAt(i, color);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.decor.add(mesh);
  }

  lamp(x, y, z, color, scale) {
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.lampTexture,
        color,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        opacity: 0.85,
      }),
    );
    sprite.position.set(x + 0.5, y + 0.5, z + 0.5);
    sprite.scale.setScalar(scale * 3.2);
    sprite.name = 'lamp';
    this.group.add(sprite);

    const light = new THREE.PointLight(color, 22 * scale, 20, 1.7);
    light.position.set(x + 0.5, y + 0.5, z + 0.5);
    this.group.add(light);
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

  // ---- crystals --------------------------------------------------------------------------

  placeCrystals() {
    const { arch, tower, shrine, highShrine, spire } = this.anchors;
    const low = (x, z, lift = 1.5) => (this.surfaceTopAt(x, z) ?? 6) + lift;
    const high = (x, z, drop = 1.8) => (this.surfaceUnderAt(x, z) ?? MIRROR_Y - 8) - drop;

    const specs = [
      { x: shrine.x, y: shrine.y, z: shrine.z, side: 'low', label: 'Shrine Crown' },
      { x: tower.x, y: tower.y, z: tower.z, side: 'low', label: 'Tower Beacon' },
      { x: this.pool.x + 0.5, y: this.pool.level + 2.1, z: this.pool.z + 0.5, side: 'low', label: 'Lake Light' },
      { x: arch.x, y: arch.y, z: arch.z, side: 'low', label: 'Arch Keystone' },
      { x: 20.5, y: low(20, 6, 1.4), z: 6.5, side: 'low', label: 'Rim Shard' },
      { x: -3.5, y: low(-3, 19, 3.2), z: 19.5, side: 'low', label: 'Grove Shard' },
      { x: highShrine.x, y: highShrine.y, z: highShrine.z, side: 'high', label: 'Mirror Crown' },
      { x: spire.x, y: spire.y, z: spire.z, side: 'high', label: 'Spire Tear' },
      { x: 12.5, y: high(12, 7, 2.2), z: 7.5, side: 'high', label: 'Hanging Shard' },
      { x: -9.5, y: high(-9, -15, 2.2), z: -14.5, side: 'high', label: 'Far Shard' },
      { x: 20.5, y: high(20, -5, 2.2), z: -4.5, side: 'high', label: 'Edge Shard' },
      { x: this.shards[0].x + 0.5, y: this.shards[0].y + 2.2, z: this.shards[0].z + 0.5, side: 'high', label: 'Drift Shard' },
    ];

    const gemGeometry = new THREE.OctahedronGeometry(0.4, 0);
    const haloMaterial = new THREE.SpriteMaterial({
      map: this.haloTexture,
      color: 0xbdf6ff,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      opacity: 0.9,
    });

    specs.forEach((spec, index) => {
      const node = new THREE.Group();
      node.position.set(spec.x, spec.y, spec.z);
      node.name = `crystal-${spec.label.replace(/\s+/g, '-').toLowerCase()}`;

      const gem = new THREE.Mesh(gemGeometry, new THREE.MeshBasicMaterial({ color: 0xeaffff }));
      gem.scale.set(1, 1.85, 1);
      node.add(gem);

      const aura = new THREE.Mesh(
        gemGeometry,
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

      const halo = new THREE.Sprite(haloMaterial.clone());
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
    for (const crystal of this.crystals) {
      if (crystal.collected) continue;
      const swing = time * 1.25 + crystal.phase;
      crystal.node.position.y = crystal.baseY + Math.sin(swing) * 0.26;
      crystal.gem.rotation.y = time * 0.85 + crystal.phase;
      crystal.gem.rotation.z = Math.sin(swing * 0.7) * 0.22;
      crystal.aura.rotation.y = -time * 0.55 + crystal.phase;
      crystal.aura.rotation.z = Math.sin(swing * 0.5) * 0.3;
      crystal.ring.rotation.z = time * 0.9 + crystal.phase;
      crystal.halo.material.opacity = 0.66 + Math.sin(time * 2.1 + crystal.phase) * 0.2;
      const boost = crystal.beamBoost ?? 1;
      crystal.beam.material.opacity = (0.06 + Math.sin(time * 1.1 + crystal.phase) * 0.025) * boost;
    }
  }

  collectCrystal(crystal) {
    crystal.collected = true;
    crystal.node.visible = false;
  }

  resetCrystals() {
    for (const crystal of this.crystals) {
      crystal.collected = false;
      crystal.node.visible = true;
    }
  }

  nearestCrystal(x, y, z) {
    let best = null;
    for (const crystal of this.crystals) {
      if (crystal.collected) continue;
      const dx = crystal.x - x;
      const dy = crystal.y - y;
      const dz = crystal.z - z;
      const distance = Math.hypot(dx, dy, dz);
      if (!best || distance < best.distance) best = { dx, dy, dz, distance, label: crystal.label };
    }
    return best;
  }

  // ---- voxels ----------------------------------------------------------------------------

  write(x, y, z, id) {
    const voxel = key3(x, y, z);
    if (id === AIR) this.blocks.delete(voxel);
    else this.blocks.set(voxel, id);
  }

  get(x, y, z) {
    return this.blocks.get(key3(x, y, z)) ?? AIR;
  }

  set(x, y, z, id) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    this.write(ix, iy, iz, id);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dz = -1; dz <= 1; dz += 1) {
          this.dirty.add(cellKey(
            Math.floor((ix + dx) / CHUNK),
            Math.floor((iy + dy) / CHUNK),
            Math.floor((iz + dz) / CHUNK),
          ));
        }
      }
    }
  }

  cellOf(x, y, z) {
    return cellKey(Math.floor(x / CHUNK), Math.floor(y / CHUNK), Math.floor(z / CHUNK));
  }

  rebuildAll() {
    const cells = new Set();
    for (const voxel of this.blocks.keys()) {
      const [x, y, z] = voxel.split(',').map(Number);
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
    const ox = cx * CHUNK;
    const oy = cy * CHUNK;
    const oz = cz * CHUNK;

    const opaque = { p: [], n: [], c: [], i: [] };
    const glass = { p: [], n: [], c: [], i: [] };
    const water = { p: [], n: [], c: [], i: [] };
    const tint = new THREE.Color();

    for (let lx = 0; lx < CHUNK; lx += 1) {
      for (let ly = 0; ly < CHUNK; ly += 1) {
        for (let lz = 0; lz < CHUNK; lz += 1) {
          const x = ox + lx;
          const y = oy + ly;
          const z = oz + lz;
          const id = this.get(x, y, z);
          if (id === AIR) continue;

          const def = BLOCKS[id];
          const target = id === WATER ? water : def.transparent ? glass : opaque;
          const grain = 0.93 + hash3(x, y, z, this.seed + 13) * 0.14;

          for (const face of FACES) {
            const neighbour = this.get(
              x + face.normal[0],
              y + face.normal[1],
              z + face.normal[2],
            );
            if (neighbour === id) continue;
            if (!isTransparent(neighbour)) continue;

            const shade = def[face.shade];
            const cornerStart = target.p.length / 3;

            for (const corner of face.corners) {
              const s1 = corner.a === 1 ? 1 : -1;
              const s2 = corner.b === 1 ? 1 : -1;
              const o1 = [
                face.normal[0] + face.t1[0] * s1,
                face.normal[1] + face.t1[1] * s1,
                face.normal[2] + face.t1[2] * s1,
              ];
              const o2 = [
                face.normal[0] + face.t2[0] * s2,
                face.normal[1] + face.t2[1] * s2,
                face.normal[2] + face.t2[2] * s2,
              ];
              const o3 = [
                o1[0] + o2[0] - face.normal[0],
                o1[1] + o2[1] - face.normal[1],
                o1[2] + o2[2] - face.normal[2],
              ];

              const a = this.opaqueAt(x + o1[0], y + o1[1], z + o1[2]) ? 1 : 0;
              const b = this.opaqueAt(x + o2[0], y + o2[1], z + o2[2]) ? 1 : 0;
              const c = this.opaqueAt(x + o3[0], y + o3[1], z + o3[2]) ? 1 : 0;
              const level = a && b ? 0 : 3 - (a + b + c);

              tint.setHex(shade);
              tint.multiplyScalar(face.light * AO[level] * grain);

              target.p.push(x + corner.p[0], y + corner.p[1], z + corner.p[2]);
              target.n.push(face.normal[0], face.normal[1], face.normal[2]);
              target.c.push(tint.r, tint.g, tint.b);
            }

            target.i.push(
              cornerStart, cornerStart + 1, cornerStart + 2,
              cornerStart, cornerStart + 2, cornerStart + 3,
            );
          }
        }
      }
    }

    let record = this.chunks.get(cell);
    if (!record) {
      record = { opaque: null, glass: null, water: null };
      this.chunks.set(cell, record);
    }
    record.opaque = this.swap(record.opaque, opaque, this.materials.opaque, true);
    record.glass = this.swap(record.glass, glass, this.materials.glass, false);
    record.water = this.swap(record.water, water, this.materials.water, false);
  }

  swap(mesh, data, material, shadows) {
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

    const next = new THREE.Mesh(geometry, material);
    next.name = material === this.materials.water ? 'water-cell'
      : material === this.materials.glass ? 'glass-cell' : 'isle-cell';
    next.castShadow = shadows;
    next.receiveShadow = true;
    this.group.add(next);
    return next;
  }

  flushDirty(limit = 6) {
    let built = 0;
    for (const cell of this.dirty) {
      this.dirty.delete(cell);
      this.rebuildCell(cell);
      built += 1;
      if (built >= limit) break;
    }
  }

  /** Voxel DDA: the first solid block along a ray and the face it was entered through. */
  raycast(origin, direction, reach = 6) {
    const dir = direction.clone().normalize();
    let x = Math.floor(origin.x);
    let y = Math.floor(origin.y);
    let z = Math.floor(origin.z);

    const stepX = dir.x >= 0 ? 1 : -1;
    const stepY = dir.y >= 0 ? 1 : -1;
    const stepZ = dir.z >= 0 ? 1 : -1;

    const deltaX = Math.abs(1 / (dir.x || 1e-9));
    const deltaY = Math.abs(1 / (dir.y || 1e-9));
    const deltaZ = Math.abs(1 / (dir.z || 1e-9));

    let edgeX = deltaX * (dir.x >= 0 ? x + 1 - origin.x : origin.x - x);
    let edgeY = deltaY * (dir.y >= 0 ? y + 1 - origin.y : origin.y - y);
    let edgeZ = deltaZ * (dir.z >= 0 ? z + 1 - origin.z : origin.z - z);

    let normal = [0, 0, 0];
    let distance = 0;

    for (let step = 0; step < 280; step += 1) {
      const id = this.get(x, y, z);
      if (isSolid(id)) return { x, y, z, id, normal, distance };
      if (distance > reach) break;

      if (edgeX <= edgeY && edgeX <= edgeZ) {
        x += stepX;
        distance = edgeX;
        edgeX += deltaX;
        normal = [-stepX, 0, 0];
      } else if (edgeY <= edgeZ) {
        y += stepY;
        distance = edgeY;
        edgeY += deltaY;
        normal = [0, -stepY, 0];
      } else {
        z += stepZ;
        distance = edgeZ;
        edgeZ += deltaZ;
        normal = [0, 0, -stepZ];
      }
      if (distance > reach) break;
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

function noiseCoast(x, z, seed) {
  return fbm2(x * 0.11 + 4.7, z * 0.11 - 3.1, seed ^ 0x77aa, 3);
}
