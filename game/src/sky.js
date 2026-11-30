// ARUNIKA UPSIDE — the sky, the light and the weather.
//
// The whole gradient lives in one inverted sphere: a deep zenith, a bright
// band at eye height, a warm horizon wash and a dim floor beneath the isles.
// The sun is painted into that shader rather than drawn as a sprite, so it
// costs no extra draw call. Three lighter things sit around it — a seeded
// star field, drifting cloud banks between the isles, and a low sea of cloud
// that closes the void off at the bottom. A key directional light carries the
// shadows, a cool counter-light lifts the undersides, and the fog takes its
// colour from the horizon every frame.
//
// The one deliberate trick here is the sun: its core is kept small and soft so
// that a staged close-up (the mining still) never turns into a white hole.

import * as THREE from 'three';
import { mulberry32 } from './random.js';

const CYCLE = 300;      // seconds for a full day
const DOME_RADIUS = 460;
const STARS = 1050;

const TONES = {
  nightZenith: 0x060b22,
  dayZenith: 0x1f55b8,
  nightUpper: 0x101d40,
  dayUpper: 0x74b3e7,
  nightHorizon: 0x17264d,
  dayHorizon: 0xdaf4ff,
  duskHorizon: 0xffa46a,
  nightFloor: 0x0a132e,
  dayFloor: 0xa2d5e6,
};

/** One canvas of layered puffs, shared by every cloud sprite. */
function makeCloudSheet() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  const lobes = [
    [52, 84, 38], [84, 68, 46], [118, 76, 42], [150, 66, 38],
    [176, 80, 34], [196, 88, 26], [98, 98, 34], [138, 102, 30],
  ];

  for (const [x, y, r] of lobes) {
    const wash = ctx.createRadialGradient(x, y, 0, x, y, r);
    wash.addColorStop(0, 'rgba(255,255,255,0.96)');
    wash.addColorStop(0.46, 'rgba(255,255,255,0.5)');
    wash.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = wash;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  const sheet = new THREE.CanvasTexture(canvas);
  sheet.colorSpace = THREE.SRGBColorSpace;
  sheet.needsUpdate = true;
  return sheet;
}

/** Points on the dome, warm or icy per star. */
function makeStarGeometry(seed) {
  const rng = mulberry32(seed);
  const positions = new Float32Array(STARS * 3);
  const colors = new Float32Array(STARS * 3);
  const tint = new THREE.Color();

  for (let i = 0; i < STARS; i += 1) {
    const bearing = rng() * Math.PI * 2;
    const polar = Math.acos(rng() * 2 - 1);
    const radius = DOME_RADIUS * 0.95;
    positions[i * 3] = Math.sin(polar) * Math.cos(bearing) * radius;
    positions[i * 3 + 1] = Math.cos(polar) * radius;
    positions[i * 3 + 2] = Math.sin(polar) * Math.sin(bearing) * radius;

    tint.setHSL(0.48 + rng() * 0.16, 0.36 + rng() * 0.2, 0.72 + rng() * 0.26);
    colors[i * 3] = tint.r;
    colors[i * 3 + 1] = tint.g;
    colors[i * 3 + 2] = tint.b;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

const DOME_VERTEX = /* glsl */ `
  varying vec3 vRay;
  void main() {
    vRay = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const DOME_FRAGMENT = /* glsl */ `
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
    float height = ray.y;

    vec3 tone = mix(uHorizon, uUpper, smoothstep(-0.04, 0.36, height));
    tone = mix(tone, uZenith, smoothstep(0.28, 0.92, height));
    tone = mix(uFloor, tone, smoothstep(-0.62, -0.02, height));

    float face = max(dot(ray, normalize(uSunDir)), 0.0);
    float wash = pow(face, 5.0);
    float corona = pow(face, 48.0);

    tone += uSunTint * wash * 0.15 * uHalo;
    tone += uSunTint * corona * 0.22;
    // Small, soft disc: bright enough to read as a sun, never a clipped white hole.
    tone += uSunTint * smoothstep(0.99955, 0.99992, face) * 1.35;

    float veil = sin(height * 54.0 + ray.x * 2.4) * 0.5 + 0.5;
    tone += uHorizon * veil * 0.018 * smoothstep(0.0, 0.42, height);

    gl_FragColor = vec4(tone, 1.0);
  }
`;

export class Sky {
  constructor(scene, seed = 20261129) {
    this.scene = scene;
    this.seed = seed;
    this.day = CYCLE * 0.38;
    this.phase = 0.38;
    this.rng = mulberry32((seed ^ 0x5eed5eed) >>> 0);
    this.puff = makeCloudSheet();
    this.clouds = [];
    this.sea = [];

    this.makeDome();
    this.makeStars();
    this.makeLights();
    this.makeCloudBanks();
    this.makeCloudSea();
    this.paint(0);
  }

  makeDome() {
    const material = new THREE.ShaderMaterial({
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
      vertexShader: DOME_VERTEX,
      fragmentShader: DOME_FRAGMENT,
    });

    this.dome = new THREE.Mesh(new THREE.SphereGeometry(DOME_RADIUS, 40, 24), material);
    this.dome.name = 'arunika-dome';
    this.dome.frustumCulled = false;
    this.scene.add(this.dome);
  }

  makeStars() {
    const material = new THREE.PointsMaterial({
      size: 1.6,
      sizeAttenuation: false,
      vertexColors: true,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.stars = new THREE.Points(makeStarGeometry((this.seed ^ 0x51a2c3) >>> 0), material);
    this.stars.name = 'arunika-stars';
    this.stars.frustumCulled = false;
    this.scene.add(this.stars);
  }

  makeLights() {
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

    // Cool bounce from the underside, so the mirror isle never reads as a silhouette.
    this.fill = new THREE.DirectionalLight(0x8ab9ff, 0.5);
    this.fill.position.set(-40, -36, -28);
    this.scene.add(this.fill);

    // A quiet cool lamp between the two isles. Dimmer than it once was: at full
    // strength it washed the staged close-ups out.
    this.halo = new THREE.PointLight(0x9fe6ff, 34, 86, 1.7);
    this.halo.position.set(0, 30, 0);
    this.scene.add(this.halo);

    this.scene.fog = new THREE.Fog(0xc8eaf8, 96, 300);
  }

  makeCloudBanks() {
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
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
          map: this.puff,
          transparent: true,
          depthWrite: false,
          opacity: 0.28 + rng() * 0.22,
          color: 0xffffff,
        }));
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

  makeCloudSea() {
    const rng = this.rng;

    for (let i = 0; i < 22; i += 1) {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this.puff,
        transparent: true,
        depthWrite: false,
        opacity: 0.32 + rng() * 0.24,
        color: 0xffffff,
      }));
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

  /**
   * Calm one shard's presentation glow while keeping its light pillar.
   *
   * world.js recomputes halo opacity every frame, but never touches the sprite
   * scale or tint, so shrinking and cooling the halo here is what actually
   * removes the blown-out white spot from a still. The pillar is kept, just
   * driven softer through beamBoost.
   */
  calmShard(crystal, { halo = 2.6, tint = 0x8fd2e4, beam = 2.6, up = 11 } = {}) {
    if (!crystal) return;
    crystal.halo.scale.set(halo, halo, 1);
    crystal.halo.material.color.setHex(tint);
    crystal.beamBoost = beam;
    crystal.beam.position.y = up;
  }

  /** Jump to a moment in the cycle (0 is midnight, 0.5 is noon). */
  setPhase(phase) {
    this.phase = ((phase % 1) + 1) % 1;
    this.day = this.phase * CYCLE;
    this.paint(0);
  }

  update(dt, cameraPosition) {
    this.day = (this.day + dt) % CYCLE;
    this.phase = this.day / CYCLE;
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

    const zenith = new THREE.Color(TONES.nightZenith).lerp(new THREE.Color(TONES.dayZenith), daylight);
    const upper = new THREE.Color(TONES.nightUpper).lerp(new THREE.Color(TONES.dayUpper), daylight);
    const horizon = new THREE.Color(TONES.nightHorizon)
      .lerp(new THREE.Color(TONES.dayHorizon), daylight)
      .lerp(new THREE.Color(TONES.duskHorizon), sunset * 0.7);
    const floor = new THREE.Color(TONES.nightFloor).lerp(new THREE.Color(TONES.dayFloor), daylight * 0.78);

    const uniforms = this.dome.material.uniforms;
    uniforms.uZenith.value.copy(zenith);
    uniforms.uUpper.value.copy(upper);
    uniforms.uHorizon.value.copy(horizon);
    uniforms.uFloor.value.copy(floor);
    uniforms.uSunDir.value.copy(sun);
    uniforms.uSunTint.value.setHex(0xfff5d8).lerp(new THREE.Color(0xff9550), sunset);
    uniforms.uHalo.value = 0.42 + sunset * 1.1;

    this.stars.material.opacity = THREE.MathUtils.clamp((1 - daylight) * 1.5 - 0.07, 0, 0.95);
    this.stars.visible = this.stars.material.opacity > 0.02;

    // With the sun under the isles, light them from the opposite side instead.
    const beamDir = elevation > -0.08 ? sun.clone() : sun.clone().negate();
    this.key.position.copy(beamDir).multiplyScalar(132).add(this.key.target.position);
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
