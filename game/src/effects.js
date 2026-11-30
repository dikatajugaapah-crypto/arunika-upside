// Sparks, debris, motes — and the vortex that sells the gravity flip.
//
// Two fixed pools keep the draw calls flat: an additive spark pool for light
// and magic, and a normal-blended debris pool for the square chips thrown off
// broken blocks. Expanding torus rings finish the job. Everything random comes
// from one seeded generator so a staged still is byte-for-byte repeatable.
//
// The flip burst is the money effect. It throws a dense two-tone helical vortex
// upward (downward when gravity points up), adds a bright core, and fires four
// concentric rings — the outermost rotating faster than the rest — so the
// moment reads as a shockwave even at thumbnail size.

import * as THREE from 'three';
import { mulberry32 } from './random.js';

const SPARK_CAPACITY = 900;
const DEBRIS_CAPACITY = 480;
const RING_CAPACITY = 12;
const MOTE_COUNT = 320;

const POINT_VERTEX = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vColor = color;
    vAlpha = aAlpha;
    vec4 view = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * (330.0 / max(1.0, -view.z));
    gl_Position = projectionMatrix * view;
  }
`;

const SOFT_POINT = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 offset = gl_PointCoord - vec2(0.5);
    float disc = smoothstep(0.5, 0.03, length(offset));
    float alpha = disc * vAlpha;
    if (alpha < 0.012) discard;
    gl_FragColor = vec4(vColor, alpha);
  }
`;

const SQUARE_POINT = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 offset = gl_PointCoord - vec2(0.5);
    float box = max(abs(offset.x), abs(offset.y));
    float alpha = smoothstep(0.5, 0.34, box) * vAlpha;
    if (alpha < 0.012) discard;
    gl_FragColor = vec4(vColor, alpha);
  }
`;

class ParticlePool {
  constructor(scene, capacity, blending, fragmentShader, name) {
    this.capacity = capacity;
    this.cursor = 0;
    this.slots = new Array(capacity).fill(null);

    this.positionArray = new Float32Array(capacity * 3);
    this.colorArray = new Float32Array(capacity * 3);
    this.sizeArray = new Float32Array(capacity);
    this.alphaArray = new Float32Array(capacity);

    this.geometry = new THREE.BufferGeometry();
    const attach = (array, width) =>
      new THREE.BufferAttribute(array, width).setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', attach(this.positionArray, 3));
    this.geometry.setAttribute('color', attach(this.colorArray, 3));
    this.geometry.setAttribute('aSize', attach(this.sizeArray, 1));
    this.geometry.setAttribute('aAlpha', attach(this.alphaArray, 1));

    this.material = new THREE.ShaderMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending,
      vertexShader: POINT_VERTEX,
      fragmentShader,
    });

    this.points = new THREE.Points(this.geometry, this.material);
    this.points.name = name;
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  push(particle) {
    this.slots[this.cursor] = particle;
    this.cursor = (this.cursor + 1) % this.capacity;
  }

  wipe() {
    this.slots.fill(null);
    this.alphaArray.fill(0);
    this.sizeArray.fill(0);
  }

  step(dt) {
    const { slots, positionArray, colorArray, sizeArray, alphaArray, capacity } = this;

    for (let i = 0; i < capacity; i += 1) {
      const p = slots[i];
      if (!p) {
        alphaArray[i] = 0;
        sizeArray[i] = 0;
        continue;
      }

      p.life -= dt;
      if (p.life <= 0) {
        slots[i] = null;
        alphaArray[i] = 0;
        sizeArray[i] = 0;
        continue;
      }

      p.vy -= p.gravity * dt;
      const drag = Math.exp(-p.drag * dt);
      p.vx *= drag;
      p.vz *= drag;
      p.vy *= drag;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      const remaining = p.life / p.maxLife;
      positionArray[i * 3] = p.x;
      positionArray[i * 3 + 1] = p.y;
      positionArray[i * 3 + 2] = p.z;
      colorArray[i * 3] = p.r;
      colorArray[i * 3 + 1] = p.g;
      colorArray[i * 3 + 2] = p.b;
      sizeArray[i] = p.size * (0.4 + remaining * 0.6);
      alphaArray[i] = Math.min(1, remaining * 1.9) * p.alpha;
    }

    const { attributes } = this.geometry;
    attributes.position.needsUpdate = true;
    attributes.color.needsUpdate = true;
    attributes.aSize.needsUpdate = true;
    attributes.aAlpha.needsUpdate = true;
  }
}

export class Effects {
  constructor(scene) {
    this.scene = scene;
    this.rng = mulberry32(0x51a7c0de);
    this.sparkTint = new THREE.Color();

    this.sparks = new ParticlePool(scene, SPARK_CAPACITY, THREE.AdditiveBlending, SOFT_POINT, 'spark-pool');
    this.debris = new ParticlePool(scene, DEBRIS_CAPACITY, THREE.NormalBlending, SQUARE_POINT, 'debris-pool');

    // A thin tube, because the mesh is scaled by the ring radius; a thick tube
    // turns into a fat white band once the shockwave grows.
    const ringGeometry = new THREE.TorusGeometry(1, 0.016, 5, 72);
    this.rings = [];
    for (let i = 0; i < RING_CAPACITY; i += 1) {
      const mesh = new THREE.Mesh(ringGeometry, new THREE.MeshBasicMaterial({
        color: 0xa8eeff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }));
      mesh.visible = false;
      mesh.name = 'shockwave';
      scene.add(mesh);
      this.rings.push({ mesh, life: 0, span: 1, radius: 1, twist: 0, flat: 1 });
    }

    this.moteField = this.createMotes();
    scene.add(this.moteField.points);
  }

  createMotes() {
    const rng = this.rng;
    const positions = new Float32Array(MOTE_COUNT * 3);
    const colors = new Float32Array(MOTE_COUNT * 3);
    const drift = [];
    this.sparkTint.setHex(0x9ff0ff);

    for (let i = 0; i < MOTE_COUNT; i += 1) {
      const bearing = rng() * Math.PI * 2;
      const radius = 5 + rng() * 42;
      const mote = {
        x: Math.cos(bearing) * radius,
        y: -4 + rng() * 76,
        z: Math.sin(bearing) * radius,
        rise: 0.18 + rng() * 0.6,
        sway: rng() * Math.PI * 2,
      };
      drift.push(mote);
      positions[i * 3] = mote.x;
      positions[i * 3 + 1] = mote.y;
      positions[i * 3 + 2] = mote.z;
      colors[i * 3] = this.sparkTint.r;
      colors[i * 3 + 1] = this.sparkTint.g;
      colors[i * 3 + 2] = this.sparkTint.b;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const points = new THREE.Points(geometry, new THREE.PointsMaterial({
      size: 0.13,
      vertexColors: true,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    }));
    points.name = 'motes';
    points.frustumCulled = false;

    return { points, geometry, positions, drift };
  }

  reset() {
    this.rng = mulberry32(0x51a7c0de);
    this.sparks.wipe();
    this.debris.wipe();
    for (const ring of this.rings) {
      ring.life = 0;
      ring.mesh.visible = false;
    }
  }

  emit(x, y, z, options = {}) {
    const rng = this.rng;
    const spread = options.spread ?? Math.PI * 2;
    const heading = (options.angle ?? rng() * Math.PI * 2) + (rng() - 0.5) * spread;
    const speed = options.speed ?? 2;
    const reach = speed * (0.4 + rng() * 0.9);
    const jitter = options.jitter ?? 0.2;
    const brightness = options.brightness ?? 1;

    this.sparkTint.setHex(options.color ?? 0xffffff);

    const particle = {
      x: x + (rng() - 0.5) * jitter,
      y: y + (rng() - 0.5) * jitter,
      z: z + (rng() - 0.5) * jitter,
      vx: Math.cos(heading) * reach,
      vy: (rng() - 0.2) * speed * (options.lift ?? 1),
      vz: Math.sin(heading) * reach,
      gravity: options.gravity ?? 4.5,
      drag: options.drag ?? 1.5,
      life: (options.life ?? 0.8) * (0.72 + rng() * 0.56),
      maxLife: options.life ?? 0.8,
      size: (options.size ?? 0.4) * (0.7 + rng() * 0.7),
      alpha: options.alpha ?? 1,
      r: Math.min(1, this.sparkTint.r * brightness),
      g: Math.min(1, this.sparkTint.g * brightness),
      b: Math.min(1, this.sparkTint.b * brightness),
    };

    (options.debris ? this.debris : this.sparks).push(particle);
  }

  blockBreak(x, y, z, color) {
    for (let i = 0; i < 20; i += 1) {
      this.emit(x + 0.5, y + 0.5, z + 0.5, {
        color, debris: true, speed: 5.2, life: 0.8, size: 0.36,
        gravity: 14, drag: 0.7, alpha: 0.95,
      });
    }
    for (let i = 0; i < 8; i += 1) {
      this.emit(x + 0.5, y + 0.5, z + 0.5, {
        color: 0xfff1c2, speed: 3, life: 0.36, size: 0.28, gravity: 2.5,
      });
    }
  }

  placeBlock(x, y, z, color) {
    for (let i = 0; i < 10; i += 1) {
      this.emit(x + 0.5, y + 0.5, z + 0.5, {
        color, speed: 2.6, life: 0.4, size: 0.24, gravity: 5, jitter: 0.8,
      });
    }
  }

  crystalBurst(x, y, z) {
    for (let i = 0; i < 54; i += 1) {
      this.emit(x, y, z, {
        color: i % 4 === 0 ? 0xfff0b4 : i % 3 === 0 ? 0xffffff : 0x7fe6ff,
        speed: 7.2, life: 1.2, size: 0.44, gravity: 0.8, drag: 0.85, lift: 1.5,
      });
    }
    this.ring(x, y, z, 0xb6f2ff, 6.5, 0.9, 1);
    this.ring(x, y, z, 0xffeeb8, 4.2, 1.2, 0.6);
  }

  /**
   * The gravity-flip vortex.
   *
   * Three layers: a helical spiral of fast two-tone sparks, a slow bright core,
   * and four expanding shockwaves. `ringScale` widens the rings for staged
   * replays of the burst, without touching the particle count.
   */
  flipBurst(x, y, z, up, ringScale = 1) {
    const rng = this.rng;
    const arms = 5;

    // The spiral: particles leave along arm tangents and drift along the flip axis.
    for (let i = 0; i < 185; i += 1) {
      const arm = i % arms;
      const phase = (arm / arms) * Math.PI * 2 + rng() * 0.55;
      const radius = 0.5 + rng() * 2.6;
      const speed = 4.5 + rng() * 9.5;
      const tint = i % 5 === 0 ? 0xffe3a0 : i % 11 === 0 ? 0xffffff : 0x7fe6ff;

      this.emit(x + Math.cos(phase) * radius * 0.4, y, z + Math.sin(phase) * radius * 0.4, {
        color: tint,
        angle: phase,
        spread: 0.5,
        speed,
        life: 1.0 + rng() * 0.7,
        size: 0.3 + rng() * 0.36,
        gravity: -up * (5 + rng() * 13),
        drag: 0.9,
        lift: 0.55,
        alpha: 0.78,
      });
    }

    // The core: slower, softer, keeps the middle from going hollow.
    for (let i = 0; i < 48; i += 1) {
      this.emit(x, y, z, {
        color: i % 3 === 0 ? 0xffffff : 0xd8fbff,
        speed: 1.2 + rng() * 1.6,
        life: 0.55 + rng() * 0.35,
        size: 0.42 + rng() * 0.5,
        gravity: 0,
        drag: 0.2,
        lift: 4,
        spread: Math.PI * 2,
        alpha: 0.9,
      });
    }

    // Three shockwaves: one tight, one mid, one broad and slow.
    this.ring(x, y, z, 0xe6fdff, 6.4 * ringScale, 0.95, 1);
    this.ring(x, y, z, 0xffe6a8, 9.6 * ringScale, 0.85, 0.75);
    this.ring(x, y, z, 0x9fe8ff, 13.5 * ringScale, 1.2, 1);
  }

  ring(x, y, z, color, radius = 4, life = 0.7, flat = 1) {
    const rng = this.rng;
    const slot = this.rings.find((entry) => entry.life <= 0) ?? this.rings[0];
    slot.life = life;
    slot.span = life;
    slot.radius = radius;
    slot.flat = flat;
    slot.twist = (rng() - 0.5) * 1.2;
    slot.mesh.position.set(x, y, z);
    slot.mesh.rotation.set(flat > 0.9 ? Math.PI / 2 : rng() * 1.4, rng() * 0.6, 0);
    slot.mesh.material.color.setHex(color);
    slot.mesh.material.opacity = 0.6;
    slot.mesh.visible = true;
  }

  update(dt) {
    this.sparks.step(dt);
    this.debris.step(dt);

    for (const ring of this.rings) {
      if (ring.life <= 0) continue;
      ring.life -= dt;
      const t = Math.max(0, ring.life / ring.span);
      const grow = 0.35 + (1 - t) * 1.2;
      ring.mesh.scale.set(
        ring.radius * grow,
        ring.radius * grow,
        ring.radius * (1 + ring.flat * 0.7),
      );
      ring.mesh.material.opacity = t * 0.62;
      ring.mesh.rotation.z += dt * ring.twist;
      if (ring.life <= 0) ring.mesh.visible = false;
    }

    const { drift, positions, geometry } = this.moteField;
    for (let i = 0; i < drift.length; i += 1) {
      const mote = drift[i];
      mote.y += mote.rise * dt;
      mote.sway += dt * 0.6;
      if (mote.y > 80) mote.y = -8;
      positions[i * 3] = mote.x + Math.sin(mote.sway) * 0.6;
      positions[i * 3 + 1] = mote.y;
      positions[i * 3 + 2] = mote.z + Math.cos(mote.sway * 0.8) * 0.6;
    }
    geometry.attributes.position.needsUpdate = true;
  }
}
