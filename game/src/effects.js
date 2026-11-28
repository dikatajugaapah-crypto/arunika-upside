// Short-lived light: chips when a block breaks, sparks when a crystal is taken, and a ring of
// motes when gravity turns over. One pooled Points cloud holds every particle, so spawning never
// allocates a geometry mid-frame.

import * as THREE from 'three';
import { mulberry32 } from './random.js';

const MAX = 420;

export class Effects {
  constructor(scene) {
    this.positions = new Float32Array(MAX * 3);
    this.colors = new Float32Array(MAX * 3);
    this.velocities = new Float32Array(MAX * 3);
    this.life = new Float32Array(MAX);
    this.maxLife = new Float32Array(MAX);
    this.drag = new Float32Array(MAX);
    this.gravity = new Float32Array(MAX);
    this.cursor = 0;
    this.rng = mulberry32(0x51f15e11);

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(this.colors, 3));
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

    this.color = new THREE.Color();
    for (let i = 0; i < MAX; i += 1) {
      this.positions[i * 3 + 1] = -999;
      this.colors[i * 3] = 0;
      this.colors[i * 3 + 1] = 0;
      this.colors[i * 3 + 2] = 0;
    }
  }

  spawn(x, y, z, hex, options = {}) {
    const {
      count = 12,
      speed = 2.6,
      up = 1.4,
      life = 0.8,
      drag = 0.9,
      spread = 1,
      gravity = -9,
    } = options;
    const rng = this.rng;
    this.color.setHex(hex);

    for (let i = 0; i < count; i += 1) {
      const slot = this.cursor;
      this.cursor = (this.cursor + 1) % MAX;

      const theta = rng() * Math.PI * 2;
      const phi = Math.acos(2 * rng() - 1);
      const power = speed * (0.35 + rng() * 0.9);

      this.positions[slot * 3] = x + (rng() - 0.5) * 0.35 * spread;
      this.positions[slot * 3 + 1] = y + (rng() - 0.5) * 0.35 * spread;
      this.positions[slot * 3 + 2] = z + (rng() - 0.5) * 0.35 * spread;
      this.velocities[slot * 3] = Math.sin(phi) * Math.cos(theta) * power;
      this.velocities[slot * 3 + 1] = Math.cos(phi) * power + up;
      this.velocities[slot * 3 + 2] = Math.sin(phi) * Math.sin(theta) * power;

      this.life[slot] = life * (0.6 + rng() * 0.7);
      this.maxLife[slot] = this.life[slot];
      this.drag[slot] = drag;
      this.gravity[slot] = gravity;

      const tint = 0.75 + rng() * 0.45;
      this.colors[slot * 3] = this.color.r * tint;
      this.colors[slot * 3 + 1] = this.color.g * tint;
      this.colors[slot * 3 + 2] = this.color.b * tint;
    }
  }

  blockBreak(x, y, z, hex) {
    this.spawn(x + 0.5, y + 0.5, z + 0.5, hex, {
      count: 18, speed: 3.4, up: 1.6, life: 0.75, gravity: -13,
    });
  }

  crystalBurst(x, y, z) {
    this.spawn(x, y, z, 0xbdf9ff, { count: 34, speed: 3.6, up: 0.6, life: 1.25, gravity: 1.5 });
    this.spawn(x, y, z, 0xf2a2bd, { count: 14, speed: 2.0, up: 0.2, life: 1.5, gravity: 0.6 });
  }

  /** When gravity flips, the light leans the new way too. */
  flipBurst(x, y, z, direction) {
    this.spawn(x, y, z, 0x8fe6ef, {
      count: 40,
      speed: 2.2,
      up: -direction * 2.4,
      life: 1.0,
      gravity: direction * 6,
      spread: 3,
    });
  }

  update(dt) {
    for (let i = 0; i < MAX; i += 1) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;

      if (this.life[i] <= 0) {
        this.positions[i * 3 + 1] = -999;
        this.colors[i * 3] = 0;
        this.colors[i * 3 + 1] = 0;
        this.colors[i * 3 + 2] = 0;
        continue;
      }

      const fade = Math.max(0, this.life[i] / this.maxLife[i]);
      const damping = Math.pow(this.drag[i], dt * 60);
      this.velocities[i * 3] *= damping;
      this.velocities[i * 3 + 1] *= damping;
      this.velocities[i * 3 + 2] *= damping;
      this.velocities[i * 3 + 1] += this.gravity[i] * dt;

      this.positions[i * 3] += this.velocities[i * 3] * dt;
      this.positions[i * 3 + 1] += this.velocities[i * 3 + 1] * dt;
      this.positions[i * 3 + 2] += this.velocities[i * 3 + 2] * dt;

      // Damp the colour as the mote dies so the whole cloud cools at the same rate.
      const keep = 0.988 + fade * fade * 0.012;
      this.colors[i * 3] *= keep;
      this.colors[i * 3 + 1] *= keep;
      this.colors[i * 3 + 2] *= keep;
    }
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.color.needsUpdate = true;
  }
}
