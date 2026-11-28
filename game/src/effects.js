// Short-lived light: chips when a block breaks, sparks when a crystal is taken, and a ring of motes
// when gravity turns over. One pooled Points cloud holds every particle, so a burst never allocates
// geometry mid-frame.

import * as THREE from 'three';
import { mulberry32 } from './random.js';

const POOL = 420;

export class Effects {
  constructor(scene) {
    this.position = new Float32Array(POOL * 3);
    this.color = new Float32Array(POOL * 3);
    this.velocity = new Float32Array(POOL * 3);
    this.remaining = new Float32Array(POOL);
    this.lifespan = new Float32Array(POOL);
    this.friction = new Float32Array(POOL);
    this.pull = new Float32Array(POOL);
    this.next = 0;
    this.rng = mulberry32(0x51f15e11);
    this.tint = new THREE.Color();

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.position, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(this.color, 3));
    this.geometry = geometry;

    this.material = new THREE.PointsMaterial({
      size: 0.17,
      vertexColors: true,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });

    this.points = new THREE.Points(geometry, this.material);
    this.points.frustumCulled = false;
    scene.add(this.points);

    for (let i = 0; i < POOL; i += 1) this.retire(i);
  }

  /** Park a dead particle far below the world with no colour, so it draws nothing. */
  retire(slot) {
    this.position[slot * 3 + 1] = -999;
    this.color[slot * 3] = 0;
    this.color[slot * 3 + 1] = 0;
    this.color[slot * 3 + 2] = 0;
    this.remaining[slot] = 0;
  }

  spawn(x, y, z, hex, options = {}) {
    const {
      count = 12,
      speed = 2.6,
      lift = 1.4,
      life = 0.8,
      friction = 0.9,
      spread = 1,
      pull = -9,
    } = options;

    this.tint.setHex(hex);
    const rng = this.rng;

    for (let n = 0; n < count; n += 1) {
      const slot = this.next;
      this.next = (this.next + 1) % POOL;

      const around = rng() * Math.PI * 2;
      const up = Math.acos(2 * rng() - 1);
      const power = speed * (0.35 + rng() * 0.9);

      this.position[slot * 3] = x + (rng() - 0.5) * 0.35 * spread;
      this.position[slot * 3 + 1] = y + (rng() - 0.5) * 0.35 * spread;
      this.position[slot * 3 + 2] = z + (rng() - 0.5) * 0.35 * spread;

      this.velocity[slot * 3] = Math.sin(up) * Math.cos(around) * power;
      this.velocity[slot * 3 + 1] = Math.cos(up) * power + lift;
      this.velocity[slot * 3 + 2] = Math.sin(up) * Math.sin(around) * power;

      this.lifespan[slot] = life * (0.6 + rng() * 0.7);
      this.remaining[slot] = this.lifespan[slot];
      this.friction[slot] = friction;
      this.pull[slot] = pull;

      const bright = 0.75 + rng() * 0.45;
      this.color[slot * 3] = this.tint.r * bright;
      this.color[slot * 3 + 1] = this.tint.g * bright;
      this.color[slot * 3 + 2] = this.tint.b * bright;
    }
  }

  blockBreak(x, y, z, hex) {
    this.spawn(x + 0.5, y + 0.5, z + 0.5, hex, {
      count: 18, speed: 3.4, lift: 1.6, life: 0.75, pull: -13,
    });
  }

  crystalBurst(x, y, z) {
    this.spawn(x, y, z, 0xbdf9ff, { count: 34, speed: 3.6, lift: 0.6, life: 1.25, pull: 1.5 });
    this.spawn(x, y, z, 0xf2a2bd, { count: 14, speed: 2.0, lift: 0.2, life: 1.5, pull: 0.6 });
  }

  /** When gravity flips, the light leans the new way too. */
  flipBurst(x, y, z, direction) {
    this.spawn(x, y, z, 0x8fe6ef, {
      count: 40,
      speed: 2.2,
      lift: -direction * 2.4,
      life: 1.0,
      pull: direction * 6,
      spread: 3,
    });
  }

  update(dt) {
    for (let slot = 0; slot < POOL; slot += 1) {
      if (this.remaining[slot] <= 0) continue;

      this.remaining[slot] -= dt;
      if (this.remaining[slot] <= 0) {
        this.retire(slot);
        continue;
      }

      const fade = Math.max(0, this.remaining[slot] / this.lifespan[slot]);
      const damping = Math.pow(this.friction[slot], dt * 60);

      this.velocity[slot * 3] *= damping;
      this.velocity[slot * 3 + 1] = this.velocity[slot * 3 + 1] * damping + this.pull[slot] * dt;
      this.velocity[slot * 3 + 2] *= damping;

      this.position[slot * 3] += this.velocity[slot * 3] * dt;
      this.position[slot * 3 + 1] += this.velocity[slot * 3 + 1] * dt;
      this.position[slot * 3 + 2] += this.velocity[slot * 3 + 2] * dt;

      // Cool the mote as it dies, so a burst fades instead of popping out.
      const keep = 0.988 + fade * fade * 0.012;
      this.color[slot * 3] *= keep;
      this.color[slot * 3 + 1] *= keep;
      this.color[slot * 3 + 2] *= keep;
    }

    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.color.needsUpdate = true;
  }
}
