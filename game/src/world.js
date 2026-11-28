// Arunika Upside's world: one floating isle and its mirror hanging upside down overhead.
//
// A single surface function carves the lower isle; every column is repeated about MIRROR_Y, so the
// sky holds the same land inverted, with its blocks pointing down. Voxels sit in a sparse map and
// are drawn in 8x8x8 cells, each split into one opaque mesh and one skyglass mesh, so a mined block
// only rebuilds the handful of cells around it.

import * as THREE from 'three';
import { AIR, BLOCKS, BLOCK_TOP, BLOCK_SIDE, BLOCK_BOTTOM, isSolid, isTransparent } from './blocks.js';
import { fbm2, hash2, mulberry32 } from './random.js';

export const CHUNK = 8;
export const MIRROR_Y = 56; // both isles reflect across this height
export const WORLD_LIMIT = 27; // columns are generated in this square
export const EYE_HEIGHT = 1.62;

// The six cube faces: outward normal, corners in winding order, the light each catches, and which
// palette shade it draws from.
const FACES = [
  { normal: [1, 0, 0], corners: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]], light: 0.86, shade: 'side' },
  { normal: [-1, 0, 0], corners: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], light: 0.8, shade: 'side' },
  { normal: [0, 1, 0], corners: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]], light: 1.0, shade: 'top' },
  { normal: [0, -1, 0], corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], light: 0.58, shade: 'bottom' },
  { normal: [0, 0, 1], corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], light: 0.92, shade: 'side' },
  { normal: [0, 0, -1], corners: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]], light: 0.74, shade: 'side' },
];

const SHADE_OF = { top: BLOCK_TOP, side: BLOCK_SIDE, bottom: BLOCK_BOTTOM };

const key3 = (x, y, z) => `${x},${y},${z}`;
const key2 = (x, z) => `${x},${z}`;
const keyCell = (cx, cy, cz) => `${cx},${cy},${cz}`;

// A soft round halo painted into a canvas, used behind every crystal.
function makeHalo() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(232, 255, 255, 0.95)');
  gradient.addColorStop(0.24, 'rgba(152, 242, 255, 0.66)');
  gradient.addColorStop(0.56, 'rgba(110, 202, 255, 0.24)');
  gradient.addColorStop(1, 'rgba(70, 140, 255, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export class VoxelWorld {
  constructor(seed = 20261128) {
    this.seed = seed >>> 0;
    this.blocks = new Map();
    this.columns = new Map(); // surface height per x,z column of the lower isle
    this.chunks = new Map();
    this.dirty = new Set();
    this.crystals = [];

    this.group = new THREE.Group();
    this.group.name = 'isles';

    this.materials = {
      opaque: new THREE.MeshLambertMaterial({ vertexColors: true }),
      glass: new THREE.MeshLambertMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    };

    this.build();
  }

  // ---------- generation ----------

  /** Height of the lower isle's surface in a column, or null where there is only sky. */
  heightAt(x, z) {
    const radius = Math.hypot(x, z);
    const angle = Math.atan2(z, x);

    // A lumpy coastline: three sine lobes give the rim its bays and points.
    const rim =
      20.5 +
      3.4 * Math.sin(angle * 3 + 1.1) +
      2.2 * Math.sin(angle * 5 - 0.6) +
      1.2 * Math.sin(angle * 9 + 2.4);
    if (radius > rim) return null;

    const edge = radius / rim;
    const rolling = fbm2(x * 0.1 + 31.7, z * 0.1 - 17.3, this.seed ^ 0x51ed, 4);
    // The isle thins toward its rim so the edge reads as a cliff over open air.
    const raw = 2.6 + 3.4 * rolling - 4.6 * edge * edge * edge;
    return Math.max(0.35, Math.min(5.0, raw));
  }

  build() {
    const rng = mulberry32(this.seed ^ 0x9e3779b9);

    this.carveIsles();
    this.scatterOres();
    this.scatterGlass(rng);
    this.plantGroves(rng);
    this.hangRoots(rng);
    const shards = this.floatShards();

    this.rebuildEverything();
    this.placeCrystals(shards);
  }

  /** Stamp every column of the lower isle, then its reflection above the sky. */
  carveIsles() {
    for (let x = -WORLD_LIMIT; x <= WORLD_LIMIT; x += 1) {
      for (let z = -WORLD_LIMIT; z <= WORLD_LIMIT; z += 1) {
        const height = this.heightAt(x, z);
        if (height === null) continue;

        const top = Math.floor(height);
        this.columns.set(key2(x, z), top);

        for (let depth = 0; depth <= 5; depth += 1) {
          const y = top - depth;
          const material = depth === 0 ? 1 : depth <= 2 ? 2 : 3;
          this.write(x, y, z, material);
          this.write(x, MIRROR_Y - y, z, material);
        }
      }
    }
  }

  /** Emberlode and bloomstone pockets, chosen by a lattice hash so they never move. */
  scatterOres() {
    for (const [voxel, id] of Array.from(this.blocks.entries())) {
      if (id !== 3) continue;
      const [x, y, z] = voxel.split(',').map(Number);
      const roll = hash2(x * 7 + y * 13, z * 11 - y * 5, this.seed + 77);
      if (roll > 0.972) this.blocks.set(voxel, 4);
      else if (roll > 0.958) this.blocks.set(voxel, 7);
    }
  }

  /** Pale skyglass outcrops around the rims, half of them on the mirrored half. */
  scatterGlass(rng) {
    for (let i = 0; i < 26; i += 1) {
      const angle = rng() * Math.PI * 2;
      const radius = 16 + rng() * 8;
      const x = Math.round(Math.cos(angle) * radius);
      const z = Math.round(Math.sin(angle) * radius);
      if (!this.columns.has(key2(x, z))) continue;

      const cluster = 1 + Math.floor(rng() * 3);
      for (let c = 0; c < cluster; c += 1) {
        const bx = x + Math.round((rng() - 0.5) * 2);
        const bz = z + Math.round((rng() - 0.5) * 2);
        const top = this.columns.get(key2(bx, bz));
        if (top === undefined) continue;
        if (rng() < 0.5) this.write(bx, top + 1, bz, 5);
        else this.write(bx, MIRROR_Y - top - 2, bz, 5);
      }
    }
  }

  /** Cloudbark trunks with bloomstone crowns, standing on the lower isle. */
  plantGroves(rng) {
    const groves = [
      [-6, -9], [8, 5], [-13, 6], [11, -12], [3, 15], [-16, -4], [16, 9], [-3, -17],
    ];

    for (const [gx, gz] of groves) {
      const base = this.columns.get(key2(gx, gz));
      if (base === undefined) continue;

      const trunk = 2 + Math.floor(rng() * 3);
      for (let t = 1; t <= trunk; t += 1) this.write(gx, base + t, gz, 6);

      const crown = base + trunk + 1;
      for (let dx = -2; dx <= 2; dx += 1) {
        for (let dz = -2; dz <= 2; dz += 1) {
          const ring = Math.abs(dx) + Math.abs(dz);
          if (ring > 2 || (dx === 0 && dz === 0)) continue;
          if (ring === 2 && rng() < 0.45) continue;
          this.write(gx + dx, crown, gz + dz, 7);
        }
      }
      this.write(gx, crown + 1, gz, 7);
    }
  }

  /** Cloudbark roots dangling from the mirror isle, some tipped with bloomstone. */
  hangRoots(rng) {
    for (let i = 0; i < 22; i += 1) {
      const angle = rng() * Math.PI * 2;
      const radius = 8 + rng() * 13;
      const x = Math.round(Math.cos(angle) * radius);
      const z = Math.round(Math.sin(angle) * radius);
      const base = this.columns.get(key2(x, z));
      if (base === undefined) continue;

      const underside = MIRROR_Y - base;
      const length = 2 + Math.floor(rng() * 4);
      for (let d = 1; d <= length; d += 1) this.write(x, underside - d, z, 6);
      if (rng() < 0.6) this.write(x, underside - length - 1, z, 7);
    }
  }

  /** Three drifting shards of nightbrick between the isles, each with a crystal beneath. */
  floatShards() {
    const shards = [
      { x: -7, z: 14, y: 25 },
      { x: 15, z: -3, y: 28 },
      { x: -12, z: -12, y: 22 },
    ];

    for (const shard of shards) {
      for (let dx = -2; dx <= 2; dx += 1) {
        for (let dz = -2; dz <= 2; dz += 1) {
          const spread = Math.abs(dx) + Math.abs(dz);
          if (spread > 3 || spread === 4) continue;
          this.write(shard.x + dx, shard.y, shard.z + dz, 8);
          if (Math.abs(dx) < 2 && Math.abs(dz) < 2 && (dx + dz) % 2 === 0) {
            this.write(shard.x + dx, shard.y + 1, shard.z + dz, 5);
          }
        }
      }
      this.write(shard.x, shard.y + 2, shard.z, 4);
    }

    return shards;
  }

  // ---------- crystals ----------

  placeCrystals(shards) {
    const specs = [
      { side: 'lower', r: 6.0, a: 0.55 },
      { side: 'lower', r: 13.5, a: 2.2 },
      { side: 'lower', r: 18.0, a: 4.05 },
      { side: 'lower', r: 10.0, a: 5.35 },
      { side: 'upper', r: 5.0, a: 1.05 },
      { side: 'upper', r: 12.0, a: 2.95 },
      { side: 'upper', r: 18.5, a: 4.95 },
      { side: 'upper', r: 8.0, a: 4.55 },
      { side: 'upper', r: 15.5, a: 0.85 },
      { side: 'shard', shard: shards[0] },
      { side: 'shard', shard: shards[1] },
      { side: 'shard', shard: shards[2] },
    ];

    const halo = makeHalo();
    const gemGeometry = new THREE.OctahedronGeometry(0.34, 0);
    const gemMaterial = new THREE.MeshBasicMaterial({ color: 0xc4fbff });
    const auraMaterial = new THREE.MeshBasicMaterial({ color: 0x7fdcff, transparent: true, opacity: 0.7 });

    specs.forEach((spec, index) => {
      let x;
      let y;
      let z;

      if (spec.side === 'shard') {
        x = spec.shard.x;
        z = spec.shard.z;
        y = spec.shard.y - 1.3;
      } else {
        x = Math.round(Math.cos(spec.a) * spec.r);
        z = Math.round(Math.sin(spec.a) * spec.r);
        const top = this.columns.get(key2(x, z));
        if (top === undefined) y = 10;
        else if (spec.side === 'lower') y = top + 1.25;
        else y = MIRROR_Y - top - 1.15;
      }

      const node = new THREE.Group();
      node.position.set(x + 0.5, y, z + 0.5);
      node.name = `sky-crystal-${index + 1}`;

      const gem = new THREE.Mesh(gemGeometry, gemMaterial);
      gem.scale.set(1, 1.55, 1);
      node.add(gem);

      const aura = new THREE.Mesh(gemGeometry, auraMaterial);
      aura.scale.set(1.65, 2.3, 1.65);
      node.add(aura);

      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: halo,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          opacity: 0.9,
        }),
      );
      sprite.scale.set(2.4, 2.4, 1);
      node.add(sprite);

      this.group.add(node);
      this.crystals.push({
        index,
        x: x + 0.5,
        y,
        z: z + 0.5,
        baseY: y,
        phase: index * 0.73,
        side: spec.side,
        collected: false,
        node,
        gem,
        aura,
        sprite,
      });
    });
  }

  updateCrystals(time) {
    for (const crystal of this.crystals) {
      if (crystal.collected) continue;
      const swing = time * 1.6 + crystal.phase;
      crystal.node.position.y = crystal.baseY + Math.sin(swing) * 0.22;
      crystal.gem.rotation.y = time * 0.9 + crystal.phase;
      crystal.aura.rotation.y = -time * 0.55 + crystal.phase;
      crystal.aura.rotation.z = Math.sin(time * 0.8 + crystal.phase) * 0.35;
      crystal.sprite.material.opacity = 0.65 + Math.sin(time * 2.4 + crystal.phase) * 0.22;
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

  remainingCrystals() {
    return this.crystals.reduce((left, crystal) => left + (crystal.collected ? 0 : 1), 0);
  }

  // ---------- voxel access ----------

  write(x, y, z, id) {
    const voxel = key3(x, y, z);
    if (id === AIR) this.blocks.delete(voxel);
    else this.blocks.set(voxel, id);
  }

  get(x, y, z) {
    const id = this.blocks.get(key3(x, y, z));
    return id === undefined ? AIR : id;
  }

  getSolid(x, y, z) {
    return isSolid(this.get(Math.floor(x), Math.floor(y), Math.floor(z)));
  }

  /** Place or remove a voxel and queue every cell that touches it for a rebuild. */
  set(x, y, z, id) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    this.write(ix, iy, iz, id);

    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dz = -1; dz <= 1; dz += 1) {
          this.dirty.add(this.cellOf(ix + dx, iy + dy, iz + dz));
        }
      }
    }
  }

  surfaceTopAt(x, z) {
    return this.columns.get(key2(Math.floor(x), Math.floor(z)));
  }

  cellOf(x, y, z) {
    return keyCell(Math.floor(x / CHUNK), Math.floor(y / CHUNK), Math.floor(z / CHUNK));
  }

  rebuildEverything() {
    const cells = new Set();
    for (const voxel of this.blocks.keys()) {
      const [x, y, z] = voxel.split(',').map(Number);
      cells.add(this.cellOf(x, y, z));
    }
    for (const cell of cells) this.rebuildCell(cell);
  }

  /** Gather the exposed faces of one cell into fresh geometry, replacing its meshes. */
  rebuildCell(cell) {
    const [cx, cy, cz] = cell.split(',').map(Number);
    const originX = cx * CHUNK;
    const originY = cy * CHUNK;
    const originZ = cz * CHUNK;

    const opaque = { position: [], normal: [], color: [], index: [] };
    const glass = { position: [], normal: [], color: [], index: [] };
    const tint = new THREE.Color();

    for (let lx = 0; lx < CHUNK; lx += 1) {
      for (let ly = 0; ly < CHUNK; ly += 1) {
        for (let lz = 0; lz < CHUNK; lz += 1) {
          const x = originX + lx;
          const y = originY + ly;
          const z = originZ + lz;
          const id = this.get(x, y, z);
          if (id === AIR) continue;

          const target = BLOCKS[id].transparent ? glass : opaque;
          const grain = 0.9 + hash2(x * 5 + 3, z * 7 + y * 11, this.seed) * 0.18;

          for (const face of FACES) {
            const [dx, dy, dz] = face.normal;
            const neighbor = this.get(x + dx, y + dy, z + dz);
            if (!isTransparent(neighbor) || neighbor === id) continue;

            const base = target.position.length / 3;
            tint.setHex(SHADE_OF[face.shade][id]);
            tint.multiplyScalar(face.light * grain);

            for (const [vx, vy, vz] of face.corners) {
              target.position.push(x + vx, y + vy, z + vz);
              target.normal.push(dx, dy, dz);
              target.color.push(tint.r, tint.g, tint.b);
            }
            target.index.push(base, base + 1, base + 2, base, base + 2, base + 3);
          }
        }
      }
    }

    let record = this.chunks.get(cell);
    if (!record) {
      record = { opaqueMesh: null, glassMesh: null };
      this.chunks.set(cell, record);
    }
    record.opaqueMesh = this.swapMesh(record.opaqueMesh, opaque, this.materials.opaque);
    record.glassMesh = this.swapMesh(record.glassMesh, glass, this.materials.glass);
  }

  swapMesh(existing, geometryData, material) {
    if (existing) {
      this.group.remove(existing);
      existing.geometry.dispose();
    }
    if (geometryData.index.length === 0) return null;

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(geometryData.position, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(geometryData.normal, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(geometryData.color, 3));
    geometry.setIndex(geometryData.index);
    geometry.computeBoundingSphere();

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'isle-cell';
    this.group.add(mesh);
    return mesh;
  }

  /** Re-mesh a bounded number of stale cells per frame, so mining never stalls a frame. */
  flushDirty(limit = 8) {
    let done = 0;
    for (const cell of this.dirty) {
      this.dirty.delete(cell);
      this.rebuildCell(cell);
      done += 1;
      if (done >= limit) break;
    }
  }

  /** Voxel DDA: the first solid block along a ray and the face it was entered through. */
  raycast(origin, direction, maxDistance = 6) {
    const dir = direction.clone().normalize();
    let x = Math.floor(origin.x);
    let y = Math.floor(origin.y);
    let z = Math.floor(origin.z);

    const stepX = dir.x >= 0 ? 1 : -1;
    const stepY = dir.y >= 0 ? 1 : -1;
    const stepZ = dir.z >= 0 ? 1 : -1;

    const deltaX = Math.abs(1 / dir.x);
    const deltaY = Math.abs(1 / dir.y);
    const deltaZ = Math.abs(1 / dir.z);

    let edgeX = deltaX * (dir.x >= 0 ? x + 1 - origin.x : origin.x - x);
    let edgeY = deltaY * (dir.y >= 0 ? y + 1 - origin.y : origin.y - y);
    let edgeZ = deltaZ * (dir.z >= 0 ? z + 1 - origin.z : origin.z - z);

    let normal = [0, 0, 0];
    let distance = 0;

    for (let step = 0; step < 256; step += 1) {
      const id = this.get(x, y, z);
      if (isSolid(id)) return { x, y, z, id, normal, distance };
      if (distance > maxDistance) break;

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
      if (distance > maxDistance) break;
    }
    return null;
  }

  /** True when an axis-aligned box overlaps any solid voxel. */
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
