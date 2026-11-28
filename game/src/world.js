// The world of Arunika Upside: one island, and its mirror hanging upside down overhead.
//
// A single height function carves the lower island out of the sky; every column of it is repeated
// at MIRROR_Y minus its height, which puts the same island above the player with its blocks
// pointing down. Voxels live in a sparse map, and each 8x8x8 cell is drawn as two merged meshes
// (opaque and skyglass) so a mined block only rebuilds the cells around it.

import * as THREE from 'three';
import { AIR, BLOCKS, BLOCK_TOP, BLOCK_SIDE, BLOCK_BOTTOM, isSolid, isTransparent } from './blocks.js';
import { fbm2, hash2, mulberry32 } from './random.js';

export const CHUNK = 8;
export const MIRROR_Y = 56; // the plane the two islands mirror across
export const WORLD_LIMIT = 27;
export const EYE_HEIGHT = 1.62;

// One quad per cube face: its outward direction, the four corners in winding order, and how much
// light that face catches. `layer` picks which palette shade the face is tinted with.
const FACES = [
  { dir: [1, 0, 0], corners: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]], shade: 0.86, layer: 'side' },
  { dir: [-1, 0, 0], corners: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], shade: 0.80, layer: 'side' },
  { dir: [0, 1, 0], corners: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]], shade: 1.0, layer: 'top' },
  { dir: [0, -1, 0], corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], shade: 0.58, layer: 'bottom' },
  { dir: [0, 0, 1], corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], shade: 0.92, layer: 'side' },
  { dir: [0, 0, -1], corners: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]], shade: 0.74, layer: 'side' },
];

const LAYER_COLOR = { top: BLOCK_TOP, side: BLOCK_SIDE, bottom: BLOCK_BOTTOM };

const voxelKey = (x, y, z) => `${x},${y},${z}`;
const columnKey = (x, z) => `${x},${z}`;
const chunkKey = (cx, cy, cz) => `${cx},${cy},${cz}`;

// A soft radial sprite used for the halo around a sky crystal.
function haloTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(228, 255, 255, 0.95)');
  gradient.addColorStop(0.22, 'rgba(150, 240, 255, 0.68)');
  gradient.addColorStop(0.55, 'rgba(112, 200, 255, 0.24)');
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
    this.columns = new Map();
    this.chunks = new Map();
    this.dirty = new Set();
    this.crystals = [];
    this.group = new THREE.Group();
    this.group.name = 'islands';

    this.materials = {
      solid: new THREE.MeshLambertMaterial({ vertexColors: true }),
      glass: new THREE.MeshLambertMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    };

    this.generate();
  }

  /** Surface height of the lower island in a column, or null where only sky exists. */
  heightAt(x, z) {
    const radius = Math.hypot(x, z);
    const angle = Math.atan2(z, x);
    const rim =
      20.5 +
      3.4 * Math.sin(angle * 3 + 1.1) +
      2.2 * Math.sin(angle * 5 - 0.6) +
      1.2 * Math.sin(angle * 9 + 2.4);
    if (radius > rim) return null;
    const towardEdge = radius / rim;
    const rolling = fbm2(x * 0.1 + 31.7, z * 0.1 - 17.3, this.seed ^ 0x51ed, 4);
    const raw = 2.6 + 3.4 * rolling - 4.6 * towardEdge * towardEdge * towardEdge;
    return Math.max(0.35, Math.min(5.0, raw));
  }

  generate() {
    const rng = mulberry32(this.seed ^ 0x9e3779b9);

    // Islands: build each column downward, then stamp its mirror above the sky.
    for (let x = -WORLD_LIMIT; x <= WORLD_LIMIT; x += 1) {
      for (let z = -WORLD_LIMIT; z <= WORLD_LIMIT; z += 1) {
        const height = this.heightAt(x, z);
        if (height === null) continue;
        const top = Math.floor(height);
        this.columns.set(columnKey(x, z), top);

        for (let depth = 0; depth <= 5; depth += 1) {
          const below = top - depth;
          this.setRaw(x, below, z, this.terrainBlock(depth, false));
          this.setRaw(x, MIRROR_Y - below, z, this.terrainBlock(depth, true));
        }
      }
    }

    // Emberlode and bloomstone veins, drawn as a few scattered seeds and grown a little.
    for (const [key, id] of Array.from(this.blocks.entries())) {
      if (id !== 3) continue;
      const [x, y, z] = key.split(',').map(Number);
      const roll = hash2(x * 7 + y * 13, z * 11 - y * 5, this.seed + 77);
      if (roll > 0.972) this.blocks.set(key, 4);
      else if (roll > 0.958) this.blocks.set(key, 7);
    }

    // Skyglass outcrops near the rims, half of them on the mirror side.
    for (let i = 0; i < 26; i += 1) {
      const angle = rng() * Math.PI * 2;
      const radius = 16 + rng() * 8;
      const x = Math.round(Math.cos(angle) * radius);
      const z = Math.round(Math.sin(angle) * radius);
      if (!this.columns.has(columnKey(x, z))) continue;
      const cluster = 1 + Math.floor(rng() * 3);
      for (let c = 0; c < cluster; c += 1) {
        const bx = x + Math.round((rng() - 0.5) * 2);
        const bz = z + Math.round((rng() - 0.5) * 2);
        const baseTop = this.columns.get(columnKey(bx, bz));
        if (baseTop === undefined) continue;
        if (rng() < 0.5) this.setRaw(bx, baseTop + 1, bz, 5);
        else this.setRaw(bx, MIRROR_Y - baseTop - 2, bz, 5);
      }
    }

    // Cloudbark groves with bloomstone crowns, standing on the lower island.
    const groves = [
      [-6, -9], [8, 5], [-13, 6], [11, -12], [3, 15], [-16, -4], [16, 9], [-3, -17],
    ];
    for (const [gx, gz] of groves) {
      const base = this.columns.get(columnKey(gx, gz));
      if (base === undefined) continue;
      const trunk = 2 + Math.floor(rng() * 3);
      for (let t = 1; t <= trunk; t += 1) this.setRaw(gx, base + t, gz, 6);
      const crownY = base + trunk + 1;
      for (let dx = -2; dx <= 2; dx += 1) {
        for (let dz = -2; dz <= 2; dz += 1) {
          const ring = Math.abs(dx) + Math.abs(dz);
          if (ring > 2) continue;
          if (ring === 2 && rng() < 0.45) continue;
          if (dx === 0 && dz === 0) continue;
          this.setRaw(gx + dx, crownY, gz + dz, 7);
        }
      }
      this.setRaw(gx, crownY + 1, gz, 7);
    }

    // Roots dangling from the mirror island: cloudbark, sometimes tipped with bloom.
    for (let i = 0; i < 22; i += 1) {
      const angle = rng() * Math.PI * 2;
      const radius = 8 + rng() * 13;
      const x = Math.round(Math.cos(angle) * radius);
      const z = Math.round(Math.sin(angle) * radius);
      const base = this.columns.get(columnKey(x, z));
      if (base === undefined) continue;
      const underside = MIRROR_Y - base;
      const length = 2 + Math.floor(rng() * 4);
      for (let d = 1; d <= length; d += 1) this.setRaw(x, underside - d, z, 6);
      if (rng() < 0.6) this.setRaw(x, underside - length - 1, z, 7);
    }

    // Three drifting shards between the islands, each carrying a crystal beneath it.
    const platforms = [
      { x: -7, z: 14, y: 25 },
      { x: 15, z: -3, y: 28 },
      { x: -12, z: -12, y: 22 },
    ];
    for (const platform of platforms) {
      for (let dx = -2; dx <= 2; dx += 1) {
        for (let dz = -2; dz <= 2; dz += 1) {
          if (Math.abs(dx) + Math.abs(dz) > 3) continue;
          if (Math.abs(dx) === 2 && Math.abs(dz) === 2) continue;
          this.setRaw(platform.x + dx, platform.y, platform.z + dz, 8);
          if (Math.abs(dx) < 2 && Math.abs(dz) < 2 && (dx + dz) % 2 === 0) {
            this.setRaw(platform.x + dx, platform.y + 1, platform.z + dz, 5);
          }
        }
      }
      this.setRaw(platform.x, platform.y + 2, platform.z, 4);
    }

    this.buildAllChunks();
    this.placeCrystals(platforms);
  }

  /** 0 at the surface, 1-2 just under it, palevault deeper down. Mirror side counts inward. */
  terrainBlock(depth, mirrored) {
    if (depth === 0) return 1;
    if (depth <= 2) return 2;
    return 3;
  }

  placeCrystals(platforms) {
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
      { side: 'platform', platform: platforms[0] },
      { side: 'platform', platform: platforms[1] },
      { side: 'platform', platform: platforms[2] },
    ];

    const halo = haloTexture();
    const shardGeometry = new THREE.OctahedronGeometry(0.34, 0);
    const shardMaterial = new THREE.MeshBasicMaterial({ color: 0xc4fbff });
    const auraMaterial = new THREE.MeshBasicMaterial({ color: 0x7fdcff, transparent: true, opacity: 0.7 });

    specs.forEach((spec, index) => {
      let x;
      let y;
      let z;
      if (spec.side === 'platform') {
        x = spec.platform.x;
        z = spec.platform.z;
        y = spec.platform.y - 1.3;
      } else {
        x = Math.round(Math.cos(spec.a) * spec.r);
        z = Math.round(Math.sin(spec.a) * spec.r);
        const top = this.columns.get(columnKey(x, z));
        if (top === undefined) y = 10;
        else if (spec.side === 'lower') y = top + 1.25;
        else y = MIRROR_Y - top - 1.15;
      }

      const node = new THREE.Group();
      node.position.set(x + 0.5, y, z + 0.5);
      node.name = `sky-crystal-${index + 1}`;

      const shard = new THREE.Mesh(shardGeometry, shardMaterial);
      shard.scale.set(1, 1.55, 1);
      node.add(shard);

      const aura = new THREE.Mesh(shardGeometry, auraMaterial);
      aura.scale.set(1.65, 2.3, 1.65);
      node.add(aura);

      const glow = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: halo,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          opacity: 0.9,
        }),
      );
      glow.scale.set(2.4, 2.4, 1);
      node.add(glow);

      this.group.add(node);
      this.crystals.push({
        index,
        x: x + 0.5,
        y,
        z: z + 0.5,
        baseY: y,
        phase: index * 0.73,
        collected: false,
        node,
        gem: shard,
        core: aura,
        sprite: glow,
        side: spec.side,
      });
    });
  }

  setRaw(x, y, z, id) {
    if (id === AIR) this.blocks.delete(voxelKey(x, y, z));
    else this.blocks.set(voxelKey(x, y, z), id);
  }

  get(x, y, z) {
    return this.blocks.get(voxelKey(x, y, z)) ?? AIR;
  }

  getSolid(x, y, z) {
    return isSolid(this.get(Math.floor(x), Math.floor(y), Math.floor(z)));
  }

  /** Write a voxel and mark the cells around it for rebuild. */
  set(x, y, z, id) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    this.setRaw(ix, iy, iz, id);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dz = -1; dz <= 1; dz += 1) {
          this.dirty.add(this.chunkOf(ix + dx, iy + dy, iz + dz));
        }
      }
    }
  }

  surfaceTopAt(x, z) {
    return this.columns.get(columnKey(Math.floor(x), Math.floor(z)));
  }

  chunkOf(x, y, z) {
    return chunkKey(Math.floor(x / CHUNK), Math.floor(y / CHUNK), Math.floor(z / CHUNK));
  }

  buildAllChunks() {
    const touched = new Set();
    for (const key of this.blocks.keys()) {
      const [x, y, z] = key.split(',').map(Number);
      touched.add(this.chunkOf(x, y, z));
    }
    for (const key of touched) this.rebuildChunk(key);
  }

  /** Collect the visible faces of one cell into fresh geometry, replacing its old meshes. */
  rebuildChunk(key) {
    const [cx, cy, cz] = key.split(',').map(Number);
    const baseX = cx * CHUNK;
    const baseY = cy * CHUNK;
    const baseZ = cz * CHUNK;

    const solid = { pos: [], norm: [], color: [], index: [] };
    const glass = { pos: [], norm: [], color: [], index: [] };
    const tint = new THREE.Color();

    for (let lx = 0; lx < CHUNK; lx += 1) {
      for (let ly = 0; ly < CHUNK; ly += 1) {
        for (let lz = 0; lz < CHUNK; lz += 1) {
          const x = baseX + lx;
          const y = baseY + ly;
          const z = baseZ + lz;
          const id = this.get(x, y, z);
          if (id === AIR) continue;

          const target = BLOCKS[id]?.transparent ? glass : solid;
          const variation = 0.9 + hash2(x * 5 + 3, z * 7 + y * 11, this.seed) * 0.18;

          for (const face of FACES) {
            const [dx, dy, dz] = face.dir;
            const neighbor = this.get(x + dx, y + dy, z + dz);
            if (!isTransparent(neighbor) || neighbor === id) continue;

            const start = target.pos.length / 3;
            tint.setHex(LAYER_COLOR[face.layer][id]);
            tint.multiplyScalar(face.shade * variation);

            for (const [vx, vy, vz] of face.corners) {
              target.pos.push(x + vx, y + vy, z + vz);
              target.norm.push(dx, dy, dz);
              target.color.push(tint.r, tint.g, tint.b);
            }
            target.index.push(start, start + 1, start + 2, start, start + 2, start + 3);
          }
        }
      }
    }

    let entry = this.chunks.get(key);
    if (!entry) {
      entry = { solidMesh: null, glassMesh: null };
      this.chunks.set(key, entry);
    }
    entry.solidMesh = this.swapMesh(entry.solidMesh, solid, this.materials.solid);
    entry.glassMesh = this.swapMesh(entry.glassMesh, glass, this.materials.glass);
  }

  swapMesh(existing, data, material) {
    if (existing) {
      this.group.remove(existing);
      existing.geometry.dispose();
    }
    if (data.index.length === 0) return null;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(data.pos, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(data.norm, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(data.color, 3));
    geometry.setIndex(data.index);
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'island-chunk';
    this.group.add(mesh);
    return mesh;
  }

  /** Rebuild a bounded number of stale cells per frame so mining never stalls a frame. */
  flushDirty(limit = 8) {
    let done = 0;
    for (const key of this.dirty) {
      this.dirty.delete(key);
      this.rebuildChunk(key);
      done += 1;
      if (done >= limit) break;
    }
  }

  /** Voxel DDA: the first solid block along a ray, plus the face it was entered through. */
  raycast(origin, direction, maxDistance = 6) {
    const dir = direction.clone().normalize();
    let x = Math.floor(origin.x);
    let y = Math.floor(origin.y);
    let z = Math.floor(origin.z);

    const stepX = dir.x > 0 ? 1 : -1;
    const stepY = dir.y > 0 ? 1 : -1;
    const stepZ = dir.z > 0 ? 1 : -1;

    const deltaX = Math.abs(1 / dir.x);
    const deltaY = Math.abs(1 / dir.y);
    const deltaZ = Math.abs(1 / dir.z);

    let tMaxX = deltaX * (dir.x > 0 ? x + 1 - origin.x : origin.x - x);
    let tMaxY = deltaY * (dir.y > 0 ? y + 1 - origin.y : origin.y - y);
    let tMaxZ = deltaZ * (dir.z > 0 ? z + 1 - origin.z : origin.z - z);

    let normal = [0, 0, 0];
    let distance = 0;

    for (let i = 0; i < 256; i += 1) {
      const id = this.get(x, y, z);
      if (isSolid(id)) return { x, y, z, id, normal, distance };
      if (distance > maxDistance) break;

      if (tMaxX < tMaxY && tMaxX < tMaxZ) {
        x += stepX;
        distance = tMaxX;
        tMaxX += deltaX;
        normal = [-stepX, 0, 0];
      } else if (tMaxY < tMaxZ) {
        y += stepY;
        distance = tMaxY;
        tMaxY += deltaY;
        normal = [0, -stepY, 0];
      } else {
        z += stepZ;
        distance = tMaxZ;
        tMaxZ += deltaZ;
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

  updateCrystals(time) {
    for (const crystal of this.crystals) {
      if (crystal.collected) continue;
      crystal.node.position.y = crystal.baseY + Math.sin(time * 1.6 + crystal.phase) * 0.22;
      crystal.gem.rotation.y = time * 0.9 + crystal.phase;
      crystal.core.rotation.y = -time * 0.55 + crystal.phase;
      crystal.core.rotation.z = Math.sin(time * 0.8 + crystal.phase) * 0.35;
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
    return this.crystals.filter((crystal) => !crystal.collected).length;
  }
}
