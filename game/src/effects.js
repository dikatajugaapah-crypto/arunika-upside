// Particles, shockwaves and airborne motes.
//
// Two pools do the work: additive sparks for light and magic, square debris for broken blocks.
// A handful of expanding rings sell the gravity flip. A slow field of motes keeps the gap between
// the isles alive. Every random value comes from one seeded generator, so staged stills repeat.

import * as THREE from 'three';
import { mulberry32 } from './random.js';

const SPARKS = 760;
const DEBRIS = 460;
const RINGS = 10;

const POINT_VERT = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  varying vec3 vTint;
  varying float vAlpha;
  void main() {
    vTint = color;
    vAlpha = aAlpha;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * (330.0 / max(1.0, -mv.z));
    gl_Position = projectionMatrix * mv;
  }
`;

const ROUND_FRAG = /* glsl */ `
  varying vec3 vTint;
  varying float vAlpha;
  void main() {
    vec2 d = gl_PointCoord - vec2(0.5);
    float a = smoothstep(0.5, 0.03, length(d)) * vAlpha;
    if (a < 0.012) discard;
    gl_FragColor = vec4(vTint, a);
  }
`;

const SQUARE_FRAG = /* glsl */ `
  varying vec3 vTint;
  varying float vAlpha;
  void main() {
    vec2 p = gl_PointCoord - vec2(0.5);
    float a = smoothstep(0.5, 0.34, max(abs(p.x), abs(p.y))) * vAlpha;
    if (a < 0.012) discard;
    gl_FragColor = vec4(vTint, a);
  }
`;

class Pool {
  constructor(scene, capacity, blending, fragment) {
    this.capacity = capacity;
    this.cursor = 0;
    this.particles = new Array(capacity).fill(null);

    this.positions = new Float32Array(capacity * 3);
    this.colors = new Float32Array(capacity * 3);
    this.sizes = new Float32Array(capacity);
    this.alphas = new Float32Array(capacity);

    const geometry = new THREE.BufferGeometry();
    const dynamic = (array, size) => new THREE.BufferAttribute(array, size).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', dynamic(this.positions, 3));
    geometry.setAttribute('color', dynamic(this.colors, 3));
    geometry.setAttribute('aSize', dynamic(this.sizes, 1));
    geometry.setAttribute('aAlpha', dynamic(this.alphas, 1));

    this.material = new THREE.ShaderMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending,
      vertexShader: POINT_VERT,
      fragmentShader: fragment,
    });

    this.points = new THREE.Points(geometry, this.material);
    this.points.frustumCulled = false;
    this.points.name = 'particle-pool';
    scene.add(this.points);
    this.geometry = geometry;
  }

  add(particle) {
    this.particles[this.cursor] = particle;
    this.cursor = (this.cursor + 1) % this.capacity;
  }

  clear() {
    this.particles = new Array(this.capacity).fill(null);
    this.alphas.fill(0);
    this.sizes.fill(0);
  }

  update(dt) {
    for (let i = 0; i < this.capacity; i += 1) {
      const p = this.particles[i];
      if (!p) {
        this.alphas[i] = 0;
        this.sizes[i] = 0;
        continue;
      }

      p.life -= dt;
      if (p.life <= 0) {
        this.particles[i] = null;
        this.alphas[i] = 0;
        this.sizes[i] = 0;
        continue;
      }

      p.vy -= p.gravity * dt;
      const drag = Math.exp(-p.drag * dt);
      p.vx *= drag;
      p.vy *= drag;
      p.vz *= drag;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      const fade = p.life / p.maxLife;
      this.positions[i * 3] = p.x;
      this.positions[i * 3 + 1] = p.y;
      this.positions[i * 3 + 2] = p.z;
      this.colors[i * 3] = p.r;
      this.colors[i * 3 + 1] = p.g;
      this.colors[i * 3 + 2] = p.b;
      this.sizes[i] = p.size * (0.4 + 0.6 * fade);
      this.alphas[i] = Math.min(1, fade * 1.9) * p.alpha;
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
    this.sparks = new Pool(scene, SPARKS, THREE.AdditiveBlending, ROUND_FRAG);
    this.debris = new Pool(scene, DEBRIS, THREE.NormalBlending, SQUARE_FRAG);
    this.color = new THREE.Color();
    this.moteData = [];

    const ringGeometry = new THREE.TorusGeometry(1, 0.028, 5, 48);
    this.rings = [];
    for (let i = 0; i < RINGS; i += 1) {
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
      this.rings.push({ mesh, life: 0, maxLife: 1, size: 1, spin: 0, flat: 1 });
    }

    this.motes = this.buildMotes();
    scene.add(this.motes);
  }

  buildMotes() {
    const count = 320;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const rng = this.rng;
    this.color.setHex(0x9ff0ff);

    for (let i = 0; i < count; i += 1) {
      const angle = rng() * Math.PI * 2;
      const radius = 5 + rng() * 42;
      const mote = {
        x: Math.cos(angle) * radius,
        y: -4 + rng() * 76,
        z: Math.sin(angle) * radius,
        rise: 0.18 + rng() * 0.6,
        sway: rng() * Math.PI * 2,
      };
      this.moteData.push(mote);
      positions[i * 3] = mote.x;
      positions[i * 3 + 1] = mote.y;
      positions[i * 3 + 2] = mote.z;
      colors[i * 3] = this.color.r;
      colors[i * 3 + 1] = this.color.g;
      colors[i * 3 + 2] = this.color.b;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3).setUsage(THREE.DynamicDrawUsage));
    const material = new THREE.PointsMaterial({
      size: 0.13,
      vertexColors: true,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
    const points = new THREE.Points(geometry, material);
    points.name = 'motes';
    points.frustumCulled = false;
    this.moteGeometry = geometry;
    this.motePositions = positions;
    return points;
  }

  reset() {
    this.rng = mulberry32(0x51a7c0de);
    this.sparks.clear();
    this.debris.clear();
    for (const ring of this.rings) {
      ring.life = 0;
      ring.mesh.visible = false;
    }
  }

  emit(x, y, z, options = {}) {
    const rng = this.rng;
    const speed = options.speed ?? 2;
    const spread = options.spread ?? Math.PI * 2;
    const angle = (options.angle ?? rng() * Math.PI * 2) + (rng() - 0.5) * spread;
    const jitter = options.jitter ?? 0.2;
    const scale = 0.4 + rng() * 0.9;

    this.color.setHex(options.color ?? 0xffffff);
    const bright = options.brightness ?? 1;

    const particle = {
      x: x + (rng() - 0.5) * jitter,
      y: y + (rng() - 0.5) * jitter,
      z: z + (rng() - 0.5) * jitter,
      vx: Math.cos(angle) * speed * scale,
      vy: (rng() - 0.2) * speed * (options.lift ?? 1),
      vz: Math.sin(angle) * speed * scale,
      gravity: options.gravity ?? 4.5,
      drag: options.drag ?? 1.5,
      life: (options.life ?? 0.8) * (0.72 + rng() * 0.56),
      maxLife: options.life ?? 0.8,
      size: (options.size ?? 0.4) * (0.7 + rng() * 0.7),
      alpha: options.alpha ?? 1,
      r: Math.min(1, this.color.r * bright),
      g: Math.min(1, this.color.g * bright),
      b: Math.min(1, this.color.b * bright),
    };

    if (options.debris) this.debris.add(particle);
    else this.sparks.add(particle);
  }

  blockBreak(x, y, z, color) {
    for (let i = 0; i < 20; i += 1) {
      this.emit(x + 0.5, y + 0.5, z + 0.5, {
        color, debris: true, speed: 5.2, life: 0.8, size: 0.36, gravity: 14, drag: 0.7, alpha: 0.95,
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

  /** The signature burst of a gravity flip: a wide two-tone vortex plus three shockwaves. */
  flipBurst(x, y, z, up, ringScale = 1) {
    for (let i = 0; i < 150; i += 1) {
      const angle = this.rng() * Math.PI * 2;
      const lift = i % 5 === 0 ? -6 : 5 + this.rng() * 11;
      this.emit(x, y, z, {
        color: i % 4 === 0 ? 0xffe3a0 : i % 7 === 0 ? 0xffffff : 0x7fe6ff,
        speed: 3 + this.rng() * 8,
        life: 0.9 + this.rng() * 0.6,
        size: 0.36 + this.rng() * 0.4,
        gravity: -up * lift,
        drag: 1.1,
        lift: 0.3,
        angle,
        spread: 0.7,
      });
    }
    for (let i = 0; i < 40; i += 1) {
      this.emit(x, y, z, {
        color: 0xd8fbff, speed: 1.4, life: 0.6, size: 0.3, gravity: 0, drag: 0,
        lift: 15, spread: 0.8,
      });
    }
    this.ring(x, y, z, 0xcaf8ff, 9.5 * ringScale, 1.0, 1);
    this.ring(x, y, z, 0xffe6a8, 6.2 * ringScale, 0.8, 0.7);
    this.ring(x, y, z, 0x9fe8ff, 13.5 * ringScale, 1.3, 1);
  }

  ring(x, y, z, color, size = 4, life = 0.7, flat = 1) {
    const slot = this.rings.find((ring) => ring.life <= 0) ?? this.rings[0];
    slot.life = life;
    slot.maxLife = life;
    slot.size = size;
    slot.flat = flat;
    slot.spin = (this.rng() - 0.5) * 1.1;
    slot.mesh.position.set(x, y, z);
    slot.mesh.rotation.set(flat > 0.9 ? Math.PI / 2 : this.rng() * 1.4, this.rng() * 0.6, 0);
    slot.mesh.material.color.setHex(color);
    slot.mesh.visible = true;
  }

  update(dt) {
    this.sparks.update(dt);
    this.debris.update(dt);

    for (const ring of this.rings) {
      if (ring.life <= 0) continue;
      ring.life -= dt;
      const t = Math.max(0, ring.life / ring.maxLife);
      const grow = 0.35 + (1 - t) * 1.15;
      ring.mesh.scale.set(ring.size * grow, ring.size * grow, ring.size * (1 + ring.flat * 0.6));
      ring.mesh.material.opacity = t * 0.8;
      ring.mesh.rotation.z += dt * ring.spin;
      if (ring.life <= 0) ring.mesh.visible = false;
    }

    const positions = this.motePositions;
    for (let i = 0; i < this.moteData.length; i += 1) {
      const mote = this.moteData[i];
      mote.y += mote.rise * dt;
      mote.sway += dt * 0.6;
      if (mote.y > 80) mote.y = -8;
      positions[i * 3] = mote.x + Math.sin(mote.sway) * 0.6;
      positions[i * 3 + 1] = mote.y;
      positions[i * 3 + 2] = mote.z + Math.cos(mote.sway * 0.8) * 0.6;
    }
    this.moteGeometry.attributes.position.needsUpdate = true;
  }
}
