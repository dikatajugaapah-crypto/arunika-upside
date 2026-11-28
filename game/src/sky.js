// The sky between the islands: a short day/night cycle, a sun and moon that ride it, stars that
// only show at night, and a constant slow weather of luminous motes. All of it is driven from a
// seeded generator so the scene looks the same in every run.

import * as THREE from 'three';
import { mulberry32 } from './random.js';

const CYCLE_SECONDS = 150;

// Stops around the cycle: dawn, morning, noon, dusk, night, before dawn, and back to the start.
const PALETTE = [
  { at: 0.0, sky: 0x4a3d63, fog: 0x5c4b70, light: 0xffb78a, sun: 1.15, ambient: 0.62, stars: 0.35 },
  { at: 0.2, sky: 0x8fc6e4, fog: 0xa3d4e9, light: 0xfff3d6, sun: 2.0, ambient: 0.82, stars: 0.0 },
  { at: 0.5, sky: 0x7fb6d8, fog: 0x93c6df, light: 0xffe7bd, sun: 1.75, ambient: 0.75, stars: 0.0 },
  { at: 0.62, sky: 0x36456c, fog: 0x3f4d70, light: 0xffa471, sun: 1.2, ambient: 0.55, stars: 0.15 },
  { at: 0.78, sky: 0x0a1028, fog: 0x0d1633, light: 0xa9c2ff, sun: 0.55, ambient: 0.4, stars: 1.0 },
  { at: 0.94, sky: 0x1a2140, fog: 0x232a4c, light: 0xcbb6ff, sun: 0.7, ambient: 0.46, stars: 0.65 },
  { at: 1.0, sky: 0x4a3d63, fog: 0x5c4b70, light: 0xffb78a, sun: 1.15, ambient: 0.62, stars: 0.35 },
];

// A round glow painted into a canvas, so the sun and moon need no image files.
function glowSprite(inner, middle, outer) {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, inner);
  gradient.addColorStop(0.28, middle);
  gradient.addColorStop(1, outer);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export class Sky {
  constructor(scene) {
    this.scene = scene;
    this.time = CYCLE_SECONDS * 0.24; // open in the morning
    this.night = 0;

    this.background = new THREE.Color(0x0a1028);
    this.fog = new THREE.Fog(0x0a1028, 55, 240);
    scene.fog = this.fog;

    this.hemi = new THREE.HemisphereLight(0xd6f2ff, 0x30284a, 0.75);
    scene.add(this.hemi);

    this.sunLight = new THREE.DirectionalLight(0xfff1d0, 1.8);
    this.sunLight.position.set(40, 70, 22);
    scene.add(this.sunLight);

    this.fillLight = new THREE.DirectionalLight(0x8fb4ff, 0.35);
    this.fillLight.position.set(-30, -50, -20);
    scene.add(this.fillLight);

    // Stars, scattered over a shell far outside the islands.
    const starGeometry = new THREE.BufferGeometry();
    const starPositions = [];
    const starColors = [];
    const rng = mulberry32(0x5f3759df);
    const tint = new THREE.Color();
    for (let i = 0; i < 900; i += 1) {
      const theta = rng() * Math.PI * 2;
      const phi = Math.acos(2 * rng() - 1);
      const radius = 210 + rng() * 60;
      starPositions.push(
        Math.sin(phi) * Math.cos(theta) * radius,
        Math.cos(phi) * radius,
        Math.sin(phi) * Math.sin(theta) * radius,
      );
      tint.setHSL(0.55 + rng() * 0.12, 0.6, 0.7 + rng() * 0.3);
      starColors.push(tint.r, tint.g, tint.b);
    }
    starGeometry.setAttribute('position', new THREE.Float32BufferAttribute(starPositions, 3));
    starGeometry.setAttribute('color', new THREE.Float32BufferAttribute(starColors, 3));
    this.starMaterial = new THREE.PointsMaterial({
      size: 1.35,
      vertexColors: true,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      sizeAttenuation: true,
      fog: false,
    });
    this.stars = new THREE.Points(starGeometry, this.starMaterial);
    this.stars.frustumCulled = false;
    scene.add(this.stars);

    const sunTexture = glowSprite('rgba(255,255,245,1)', 'rgba(255,226,170,0.85)', 'rgba(255,180,120,0)');
    this.sunSprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: sunTexture, transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending,
    }));
    this.sunSprite.scale.set(52, 52, 1);
    scene.add(this.sunSprite);

    const moonTexture = glowSprite('rgba(240,248,255,1)', 'rgba(180,205,255,0.8)', 'rgba(120,150,255,0)');
    this.moonSprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: moonTexture, transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending,
    }));
    this.moonSprite.scale.set(32, 32, 1);
    scene.add(this.moonSprite);

    this.weather = this.buildWeather();
    scene.add(this.weather.points);
  }

  /** Drifting motes that wrap around the camera in a 80-unit cube. */
  buildWeather() {
    const count = 620;
    const rng = mulberry32(0x1a2b3c4d);
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const speeds = new Float32Array(count);
    const phases = new Float32Array(count);
    const color = new THREE.Color();
    for (let i = 0; i < count; i += 1) {
      positions[i * 3] = (rng() - 0.5) * 80;
      positions[i * 3 + 1] = (rng() - 0.5) * 80;
      positions[i * 3 + 2] = (rng() - 0.5) * 80;
      speeds[i] = 0.25 + rng() * 0.9;
      phases[i] = rng() * Math.PI * 2;
      const pick = rng();
      if (pick > 0.82) color.setHex(0xffc9a0);
      else if (pick > 0.6) color.setHex(0xb9f0ff);
      else color.setHex(0xdfe9ff);
      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const material = new THREE.PointsMaterial({
      size: 0.16,
      vertexColors: true,
      transparent: true,
      opacity: 0.75,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    return { points, positions, speeds, phases, geometry, count };
  }

  /** Blend the palette at a phase in [0, 1). */
  sample(at) {
    const phase = ((at % 1) + 1) % 1;
    let from = PALETTE[0];
    let to = PALETTE[PALETTE.length - 1];
    for (let i = 0; i < PALETTE.length - 1; i += 1) {
      if (phase >= PALETTE[i].at && phase <= PALETTE[i + 1].at) {
        from = PALETTE[i];
        to = PALETTE[i + 1];
        break;
      }
    }
    const span = Math.max(0.0001, to.at - from.at);
    const k = (phase - from.at) / span;
    return {
      sky: new THREE.Color(from.sky).lerp(new THREE.Color(to.sky), k),
      fog: new THREE.Color(from.fog).lerp(new THREE.Color(to.fog), k),
      light: new THREE.Color(from.light).lerp(new THREE.Color(to.light), k),
      sun: from.sun + (to.sun - from.sun) * k,
      ambient: from.ambient + (to.ambient - from.ambient) * k,
      stars: from.stars + (to.stars - from.stars) * k,
    };
  }

  update(dt, cameraPosition, paused = false) {
    if (!paused) this.time += dt;
    const phase = (this.time / CYCLE_SECONDS) % 1;
    const state = this.sample(phase);

    this.background.copy(state.sky);
    this.fog.color.copy(state.fog);
    this.fog.near = 55;
    this.fog.far = 240;
    this.scene.background = this.background;

    this.hemi.intensity = state.ambient;
    this.sunLight.color.copy(state.light);
    this.sunLight.intensity = state.sun;
    this.fillLight.intensity = 0.18 + state.stars * 0.35;

    // The sun travels a tilted circle overhead; the moon rides the opposite point.
    const angle = phase * Math.PI * 2 - Math.PI / 2;
    const sunDir = new THREE.Vector3(
      Math.cos(angle) * 0.7,
      Math.sin(angle),
      Math.cos(angle) * 0.45,
    ).normalize();
    this.sunLight.position.copy(sunDir).multiplyScalar(80).add(cameraPosition);
    this.sunLight.target.position.copy(cameraPosition);
    this.sunLight.target.updateMatrixWorld();

    this.sunSprite.position.copy(sunDir).multiplyScalar(190).add(cameraPosition);
    this.sunSprite.material.opacity = THREE.MathUtils.clamp(0.9 - state.stars * 0.8, 0.05, 1);
    this.moonSprite.position.copy(sunDir).multiplyScalar(-185).add(cameraPosition);
    this.moonSprite.material.opacity = THREE.MathUtils.clamp(state.stars * 0.95, 0, 1);

    this.night = state.stars;
    this.starMaterial.opacity = state.stars;
    this.stars.position.copy(cameraPosition);

    this.updateWeather(dt, cameraPosition);
  }

  updateWeather(dt, center) {
    const { positions, speeds, phases, geometry, count } = this.weather;
    for (let i = 0; i < count; i += 1) {
      const speed = speeds[i];
      positions[i * 3 + 1] -= speed * dt * 0.9;
      positions[i * 3] += Math.sin(this.time * 0.22 + phases[i]) * dt * 0.5;
      positions[i * 3 + 2] += Math.cos(this.time * 0.18 + phases[i]) * dt * 0.5;

      const dx = positions[i * 3] - center.x;
      const dy = positions[i * 3 + 1] - center.y;
      const dz = positions[i * 3 + 2] - center.z;
      if (dx > 40) positions[i * 3] -= 80;
      else if (dx < -40) positions[i * 3] += 80;
      if (dy > 40) positions[i * 3 + 1] -= 80;
      else if (dy < -40) positions[i * 3 + 1] += 80;
      if (dz > 40) positions[i * 3 + 2] -= 80;
      else if (dz < -40) positions[i * 3 + 2] += 80;
    }
    geometry.attributes.position.needsUpdate = true;
  }
}
