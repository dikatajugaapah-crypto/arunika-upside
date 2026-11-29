// ARUNIKA UPSIDE — the sky itself.
//
// One inverted sphere carries the whole gradient: a deep zenith, a bright band
// at eye level, a warmer horizon and a dim floor under the isles. The sun is
// painted into that same shader (core, halo, broad warm wash), so it costs no
// extra draw call. Around it live three quieter things: a seeded star field, a
// few dozen puffed cloud clusters drifting between the isles, and a low sea of
// cloud that gives the void a bottom. A key directional light throws the
// shadows, a cool counter-light lifts the dark faces, and the fog colour is
// taken from the horizon every frame.

import * as THREE from 'three';
import { mulberry32 } from './random.js';

const DAY_LENGTH = 300;   // seconds for one full cycle
const SHELL = 460;        // sky dome radius
const STAR_COUNT = 1050;

/** A canvas of overlapping white puffs, used for every cloud sprite. */
function cloudPuffTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const pen = canvas.getContext('2d');

  const puffs = [
    [52, 84, 38], [84, 68, 46], [118, 76, 42], [150, 66, 38],
    [176, 80, 34], [196, 88, 26], [98, 98, 34], [138, 102, 30],
  ];

  for (const [x, y, r] of puffs) {
    const bloom = pen.createRadialGradient(x, y, 0, x, y, r);
    bloom.addColorStop(0, 'rgba(255, 255, 255, 0.96)');
    bloom.addColorStop(0.46, 'rgba(255, 255, 255, 0.5)');
    bloom.addColorStop(1, 'rgba(255, 255, 255, 0)');
    pen.fillStyle = bloom;
    pen.fillRect(x - r, y - r, r * 2, r * 2);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** Points spread evenly over the dome, each with its own warm or icy tint. */
function starField(seed) {
  const rng = mulberry32(seed);
  const positions = new Float32Array(STAR_COUNT * 3);
  const colors = new Float32Array(STAR_COUNT * 3);
  const tint = new THREE.Color();

  for (let i = 0; i < STAR_COUNT; i += 1) {
    const azimuth = rng() * Math.PI * 2;
    const polar = Math.acos(rng() * 2 - 1);
    const radius = SHELL * 0.95;
    positions[i * 3] = Math.sin(polar) * Math.cos(azimuth) * radius;
    positions[i * 3 + 1] = Math.cos(polar) * radius;
    positions[i * 3 + 2] = Math.sin(polar) * Math.sin(azimuth) * radius;

    const hue = 0.48 + rng() * 0.16;
    tint.setHSL(hue, 0.36 + rng() * 0.2, 0.72 + rng() * 0.26);
    colors[i * 3] = tint.r;
    colors[i * 3 + 1] = tint.g;
    colors[i * 3 + 2] = tint.b;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

const domeVertex = /* glsl */ `
  varying vec3 vRay;
  void main() {
    vRay = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const domeFragment = /* glsl */ `
  uniform vec3 uZenith;
  uniform vec3 uUpper;
  uniform vec3 uHorizon;
  uniform vec3 uFloor;
  uniform vec3 uSunTint;
  uniform vec3 uSunDir;
  uniform float uHalo;

  varying vec3 vRay;

  void main() {
    vec3 ray = normalize(vRay);
    float h = ray.y;

    vec3 tone = mix(uHorizon, uUpper, smoothstep(-0.04, 0.36, h));
    tone = mix(tone, uZenith, smoothstep(0.28, 0.92, h));

    float below = smoothstep(-0.62, -0.02, h);
    tone = mix(uFloor, tone, below);

    float face = max(dot(ray, normalize(uSunDir)), 0.0);
    tone += uSunTint * pow(face, 5.0) * 0.16 * uHalo;
    tone += uSunTint * pow(face, 48.0) * 0.24;
    tone += uSunTint * smoothstep(0.9991, 0.9998, face) * 3.1;

    float veil = sin(h * 54.0 + ray.x * 2.4) * 0.5 + 0.5;
    tone += uHorizon * veil * 0.018 * smoothstep(0.0, 0.42, h);

    gl_FragColor = vec4(tone, 1.0);
  }
`;

export class Sky {
  constructor(scene, seed = 20261129) {
    this.scene = scene;
    this.seed = seed;
    this.day = DAY_LENGTH * 0.38;
    this.phase = 0.38;
    this.rng = mulberry32((seed ^ 0x5eed5eed) >>> 0);

    this.puff = cloudPuffTexture();
    this.clouds = [];
    this.sea = [];

    this.buildDome();
    this.buildStars();
    this.buildLights();
    this.buildCloudBanks();
    this.buildCloudSea();

    this.paint(0);
  }

  buildDome() {
    this.dome = new THREE.Mesh(
      new THREE.SphereGeometry(SHELL, 40, 24),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: {
          uZenith: { value: new THREE.Color(0x0a2a7a) },
          uUpper: { value: new THREE.Color(0x5aa6e0) },
          uHorizon: { value: new THREE.Color(0xd8f3ff) },
          uFloor: { value: new THREE.Color(0x8ec8dc) },
          uSunTint: { value: new THREE.Color(0xfff4d0) },
          uSunDir: { value: new THREE.Vector3(0.3, 0.85, 0.35) },
          uHalo: { value: 1 },
        },
        vertexShader: domeVertex,
        fragmentShader: domeFragment,
      }),
    );
    this.dome.name = 'arunika-dome';
    this.dome.frustumCulled = false;
    this.scene.add(this.dome);
  }

  buildStars() {
    this.stars = new THREE.Points(
      starField((this.seed ^ 0x51a2c3) >>> 0),
      new THREE.PointsMaterial({
        size: 1.6,
        sizeAttenuation: false,
        vertexColors: true,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      }),
    );
    this.stars.name = 'arunika-stars';
    this.stars.frustumCulled = false;
    this.scene.add(this.stars);
  }

  buildLights() {
    this.ambient = new THREE.HemisphereLight(0xcfeaff, 0x315c41, 1.15);
    this.scene.add(this.ambient);

    this.key = new THREE.DirectionalLight(0xfff1d2, 2.6);
    this.key.name = 'arunika-sun';
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    this.key.shadow.camera.near = 1;
    this.key.shadow.camera.far = 320;
    this.key.shadow.camera.left = -66;
    this.key.shadow.camera.right = 66;
    this.key.shadow.camera.top = 68;
    this.key.shadow.camera.bottom = -68;
    this.key.shadow.bias = -0.0007;
    this.key.shadow.normalBias = 0.05;
    this.key.target.position.set(0, 28, 0);
    this.scene.add(this.key, this.key.target);

    // Cool bounce from below so the undersides of the mirror isle stay legible.
    this.fill = new THREE.DirectionalLight(0x8ab9ff, 0.5);
    this.fill.position.set(-40, -36, -28);
    this.scene.add(this.fill);

    // A soft cool lamp hanging in the middle of the two isles.
    this.halo = new THREE.PointLight(0x9fe6ff, 52, 92, 1.6);
    this.halo.position.set(0, 30, 0);
    this.scene.add(this.halo);

    this.scene.fog = new THREE.Fog(0xc8eaf8, 96, 300);
  }

  buildCloudBanks() {
    const rng = this.rng;

    for (let i = 0; i < 32; i += 1) {
      const cluster = new THREE.Group();
      cluster.name = 'cloud-bank';
      const bearing = rng() * Math.PI * 2;
      const distance = 26 + rng() * 104;
      const altitude = 9 + rng() * 82;
      const lobes = 2 + Math.floor(rng() * 4);
      const bulk = 10 + rng() * 20;

      for (let lobe = 0; lobe < lobes; lobe += 1) {
        const sprite = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: this.puff,
            transparent: true,
            depthWrite: false,
            opacity: 0.28 + rng() * 0.22,
            color: 0xffffff,
          }),
        );
        sprite.position.set(
          (lobe - lobes / 2) * bulk * 0.58,
          rng() * 3.4 - 1.6,
          rng() * bulk * 0.3,
        );
        sprite.scale.set(
          bulk * (0.78 + rng() * 0.55),
          bulk * (0.32 + rng() * 0.19),
          1,
        );
        cluster.add(sprite);
      }

      cluster.position.set(Math.cos(bearing) * distance, altitude, Math.sin(bearing) * distance);
      this.scene.add(cluster);
      this.clouds.push({
        cluster,
        speed: 0.28 + rng() * 0.5,
        sway: rng() * Math.PI * 2,
        restY: altitude,
      });
    }
  }

  buildCloudSea() {
    const rng = this.rng;

    for (let i = 0; i < 22; i += 1) {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.puff,
          transparent: true,
          depthWrite: false,
          opacity: 0.32 + rng() * 0.24,
          color: 0xffffff,
        }),
      );
      const bearing = rng() * Math.PI * 2;
      const distance = 20 + rng() * 132;
      const width = 62 + rng() * 96;
      sprite.position.set(Math.cos(bearing) * distance, -36 - rng() * 15, Math.sin(bearing) * distance);
      sprite.scale.set(width, width * 0.31, 1);
      sprite.name = 'cloud-sea';
      this.scene.add(sprite);
      this.sea.push({ sprite, speed: 0.08 + rng() * 0.2 });
    }
  }

  /** Jump straight to a moment in the cycle (0 is midnight, 0.5 is noon). */
  setPhase(phase) {
    this.phase = ((phase % 1) + 1) % 1;
    this.day = this.phase * DAY_LENGTH;
    this.paint(0);
  }

  update(dt, cameraPosition) {
    this.day = (this.day + dt) % DAY_LENGTH;
    this.phase = this.day / DAY_LENGTH;
    this.paint(dt);
    this.dome.position.copy(cameraPosition);
    this.stars.position.copy(cameraPosition);
    this.stars.rotation.y = this.phase * Math.PI * 2;
  }

  paint(dt) {
    const arc = this.phase * Math.PI * 2 - Math.PI / 2;
    const sun = new THREE.Vector3(
      Math.cos(arc) * 0.93,
      Math.sin(arc),
      Math.cos(arc) * 0.28 + 0.2,
    ).normalize();

    const elevation = sun.y;
    const daylight = THREE.MathUtils.clamp(elevation * 2.2 + 0.17, 0, 1);
    const sunset = THREE.MathUtils.clamp(1 - Math.abs(elevation) * 4.4, 0, 1);

    const zenith = new THREE.Color(0x060b22).lerp(new THREE.Color(0x1f55b8), daylight);
    const upper = new THREE.Color(0x101d40).lerp(new THREE.Color(0x74b3e7), daylight);
    const horizon = new THREE.Color(0x17264d)
      .lerp(new THREE.Color(0xdaf4ff), daylight)
      .lerp(new THREE.Color(0xffa46a), sunset * 0.7);
    const floor = new THREE.Color(0x0a132e).lerp(new THREE.Color(0xa2d5e6), daylight * 0.78);

    const uniforms = this.dome.material.uniforms;
    uniforms.uZenith.value.copy(zenith);
    uniforms.uUpper.value.copy(upper);
    uniforms.uHorizon.value.copy(horizon);
    uniforms.uFloor.value.copy(floor);
    uniforms.uSunDir.value.copy(sun);
    uniforms.uSunTint.value.setHex(0xfff5d8).lerp(new THREE.Color(0xff9550), sunset);
    uniforms.uHalo.value = 0.45 + sunset * 1.3;

    this.stars.material.opacity = THREE.MathUtils.clamp((1 - daylight) * 1.5 - 0.07, 0, 0.95);
    this.stars.visible = this.stars.material.opacity > 0.02;

    // When the sun is under the isles, light them from the opposite side so the
    // voxels never read as unlit silhouettes.
    const beam = elevation > -0.08 ? sun.clone() : sun.clone().negate();
    this.key.position.copy(beam).multiplyScalar(132).add(this.key.target.position);
    this.key.color.setHex(0xfff3da).lerp(new THREE.Color(0x94aaff), 1 - daylight);
    this.key.intensity = 0.42 + daylight * 2.5;
    this.key.castShadow = daylight > 0.22;

    this.ambient.intensity = 0.42 + daylight * 0.88;
    this.ambient.color.setHex(0xd6edff).lerp(new THREE.Color(0x2b3e76), 1 - daylight);
    this.ambient.groundColor.setHex(0x3f7a4d).lerp(new THREE.Color(0x121a34), 1 - daylight);

    this.fill.intensity = 0.46 + (1 - daylight) * 0.4;
    this.fill.color.setHex(0x92c6ff).lerp(new THREE.Color(0x6f7fff), 1 - daylight);

    if (this.scene.fog) {
      this.scene.fog.color.copy(horizon);
      this.scene.fog.near = 82 + daylight * 18;
      this.scene.fog.far = 248 + daylight * 92;
    }

    const cloudTint = new THREE.Color(0xffffff)
      .lerp(new THREE.Color(0xffd0ad), sunset * 0.68)
      .lerp(new THREE.Color(0x4d5b88), (1 - daylight) * 0.82);

    for (const bank of this.clouds) {
      bank.cluster.position.x += bank.speed * dt;
      if (bank.cluster.position.x > 158) bank.cluster.position.x -= 320;
      bank.sway += dt * 0.11;
      bank.cluster.position.y = bank.restY + Math.sin(bank.sway) * 0.85;
      for (const sprite of bank.cluster.children) {
        sprite.material.color.copy(cloudTint);
        sprite.material.opacity = 0.2 + daylight * 0.22;
      }
    }

    for (const drift of this.sea) {
      drift.sprite.position.x += drift.speed * dt;
      if (drift.sprite.position.x > 168) drift.sprite.position.x -= 338;
      drift.sprite.material.color.copy(cloudTint);
      drift.sprite.material.opacity = 0.24 + daylight * 0.17;
    }
  }
}
