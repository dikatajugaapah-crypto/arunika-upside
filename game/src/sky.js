// Sky, light and weather.
//
// A shader dome paints four bands of sky and both discs; a star layer fades in after dusk; soft
// cloud banks drift between and beneath the isles, and a far cloud sea keeps the void reading as
// distance. A single directional light carries the shadows that give the voxels their edges, while a
// cool rim light keeps the dark side of the isles from going flat.

import * as THREE from 'three';
import { mulberry32 } from './random.js';

const DAY = 300;
const DOME = 460;

function puffTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const puffs = [
    [58, 82, 42], [98, 64, 50], [140, 70, 46], [178, 84, 36],
    [86, 94, 40], [128, 96, 44], [160, 100, 32],
  ];
  for (const [x, y, r] of puffs) {
    const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, 'rgba(255,255,255,0.95)');
    grad.addColorStop(0.5, 'rgba(255,255,255,0.55)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function starGeometry(seed) {
  const rng = mulberry32(seed);
  const positions = [];
  const colors = [];
  const color = new THREE.Color();
  for (let i = 0; i < 1100; i += 1) {
    const theta = rng() * Math.PI * 2;
    const phi = Math.acos(rng() * 2 - 1);
    const radius = DOME * 0.94;
    positions.push(
      Math.sin(phi) * Math.cos(theta) * radius,
      Math.cos(phi) * radius,
      Math.sin(phi) * Math.sin(theta) * radius,
    );
    color.setHSL(0.5 + rng() * 0.14, 0.4, 0.74 + rng() * 0.24);
    colors.push(color.r, color.g, color.b);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geometry;
}

export class Sky {
  constructor(scene, seed = 20261129) {
    this.scene = scene;
    this.seed = seed;
    this.time = DAY * 0.38;
    this.phase = 0.38;
    this.rng = mulberry32(seed ^ 0x5eed);

    this.dome = new THREE.Mesh(
      new THREE.SphereGeometry(DOME, 40, 24),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: {
          uTop: { value: new THREE.Color(0x2456b8) },
          uBand: { value: new THREE.Color(0x7fb6e8) },
          uHorizon: { value: new THREE.Color(0xd8f2ff) },
          uBottom: { value: new THREE.Color(0x8ec7dd) },
          uSunColor: { value: new THREE.Color(0xfff2cc) },
          uSunDir: { value: new THREE.Vector3(0.3, 0.8, 0.4) },
          uGlow: { value: 0 },
        },
        vertexShader: /* glsl */ `
          varying vec3 vDir;
          void main() {
            vDir = position;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 uTop;
          uniform vec3 uBand;
          uniform vec3 uHorizon;
          uniform vec3 uBottom;
          uniform vec3 uSunColor;
          uniform vec3 uSunDir;
          uniform float uGlow;
          varying vec3 vDir;

          void main() {
            vec3 d = normalize(vDir);
            float h = d.y;

            vec3 color = mix(uHorizon, uBand, smoothstep(-0.02, 0.34, h));
            color = mix(color, uTop, smoothstep(0.26, 0.9, h));
            color = mix(uBottom, color, smoothstep(-0.55, -0.03, h));

            float s = max(dot(d, normalize(uSunDir)), 0.0);
            color += uSunColor * pow(s, 6.0) * 0.22 * uGlow;
            color += uSunColor * pow(s, 90.0) * 0.5;
            color += uSunColor * smoothstep(0.99935, 0.99985, s) * 3.4;

            float band = sin(h * 46.0 + d.x * 3.0) * 0.5 + 0.5;
            color += uHorizon * band * 0.025 * smoothstep(0.0, 0.4, h);

            gl_FragColor = vec4(color, 1.0);
          }
        `,
      }),
    );
    this.dome.name = 'sky-dome';
    this.dome.frustumCulled = false;
    scene.add(this.dome);

    this.stars = new THREE.Points(
      starGeometry(seed ^ 0x51a2),
      new THREE.PointsMaterial({
        size: 1.7,
        sizeAttenuation: false,
        vertexColors: true,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      }),
    );
    this.stars.name = 'stars';
    this.stars.frustumCulled = false;
    scene.add(this.stars);

    this.hemi = new THREE.HemisphereLight(0xcdeaff, 0x2f5a3c, 1.1);
    scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(0xfff0d0, 2.7);
    this.sun.name = 'sun-light';
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 320;
    this.sun.shadow.camera.left = -66;
    this.sun.shadow.camera.right = 66;
    this.sun.shadow.camera.top = 68;
    this.sun.shadow.camera.bottom = -68;
    this.sun.shadow.bias = -0.0007;
    this.sun.shadow.normalBias = 0.05;
    this.sun.target.position.set(0, 28, 0);
    scene.add(this.sun);
    scene.add(this.sun.target);

    this.rim = new THREE.DirectionalLight(0x87b8ff, 0.55);
    this.rim.position.set(-42, -38, -26);
    scene.add(this.rim);

    this.lampLight = new THREE.PointLight(0x9fe6ff, 55, 90, 1.6);
    this.lampLight.position.set(0, 30, 0);
    scene.add(this.lampLight);

    scene.fog = new THREE.Fog(0xc6e9f7, 95, 300);

    this.buildCloudBanks();
    this.buildCloudSea();
    this.apply(0);
  }

  buildCloudBanks() {
    const texture = puffTexture();
    this.clouds = [];
    const rng = this.rng;

    for (let i = 0; i < 34; i += 1) {
      const angle = rng() * Math.PI * 2;
      const radius = 24 + rng() * 105;
      const y = 8 + rng() * 84;
      const group = new THREE.Group();
      const puffs = 2 + Math.floor(rng() * 4);
      const size = 9 + rng() * 22;

      for (let p = 0; p < puffs; p += 1) {
        const sprite = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: texture,
            transparent: true,
            depthWrite: false,
            opacity: 0.3 + rng() * 0.24,
            color: 0xffffff,
          }),
        );
        sprite.position.set((p - puffs / 2) * size * 0.6, rng() * 3.5 - 1.7, rng() * size * 0.3);
        sprite.scale.set(size * (0.8 + rng() * 0.6), size * (0.34 + rng() * 0.2), 1);
        group.add(sprite);
      }

      group.position.set(Math.cos(angle) * radius, y, Math.sin(angle) * radius);
      group.name = 'cloud-bank';
      this.scene.add(group);
      this.clouds.push({ group, drift: 0.3 + rng() * 0.55, bob: rng() * Math.PI * 2, baseY: y });
    }
  }

  buildCloudSea() {
    const texture = puffTexture();
    this.sea = [];
    for (let i = 0; i < 24; i += 1) {
      const rng = this.rng;
      const angle = rng() * Math.PI * 2;
      const radius = 18 + rng() * 135;
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: texture,
          transparent: true,
          depthWrite: false,
          opacity: 0.34 + rng() * 0.26,
          color: 0xffffff,
        }),
      );
      sprite.position.set(Math.cos(angle) * radius, -38 - rng() * 14, Math.sin(angle) * radius);
      const scale = 64 + rng() * 100;
      sprite.scale.set(scale, scale * 0.32, 1);
      sprite.name = 'cloud-sea';
      this.scene.add(sprite);
      this.sea.push({ sprite, drift: 0.1 + rng() * 0.22 });
    }
  }

  setPhase(phase) {
    this.phase = ((phase % 1) + 1) % 1;
    this.time = this.phase * DAY;
    this.apply(0);
  }

  update(dt, cameraPosition) {
    this.time = (this.time + dt) % DAY;
    this.phase = this.time / DAY;
    this.apply(dt);
    this.dome.position.copy(cameraPosition);
    this.stars.position.copy(cameraPosition);
    this.stars.rotation.y = this.phase * Math.PI * 2;
  }

  apply(dt) {
    const theta = this.phase * Math.PI * 2 - Math.PI * 0.5;
    const sunDir = new THREE.Vector3(
      Math.cos(theta) * 0.94,
      Math.sin(theta),
      Math.cos(theta) * 0.3 + 0.22,
    ).normalize();

    const height = sunDir.y;
    const day = THREE.MathUtils.clamp(height * 2.3 + 0.16, 0, 1);
    const dusk = THREE.MathUtils.clamp(1 - Math.abs(height) * 4.6, 0, 1);

    const top = new THREE.Color(0x050a1e).lerp(new THREE.Color(0x2457bd), day);
    const band = new THREE.Color(0x101c3c).lerp(new THREE.Color(0x74b2e6), day);
    const horizon = new THREE.Color(0x16244a).lerp(new THREE.Color(0xd9f3ff), day)
      .lerp(new THREE.Color(0xffa068), dusk * 0.72);
    const bottom = new THREE.Color(0x0a132c).lerp(new THREE.Color(0x9fd3e4), day * 0.8);

    this.dome.material.uniforms.uTop.value.copy(top);
    this.dome.material.uniforms.uBand.value.copy(band);
    this.dome.material.uniforms.uHorizon.value.copy(horizon);
    this.dome.material.uniforms.uBottom.value.copy(bottom);
    this.dome.material.uniforms.uSunDir.value.copy(sunDir);
    this.dome.material.uniforms.uSunColor.value
      .setHex(0xfff3d2).lerp(new THREE.Color(0xff9450), dusk);
    this.dome.material.uniforms.uGlow.value = 0.4 + dusk * 1.4;

    this.stars.material.opacity = THREE.MathUtils.clamp((1 - day) * 1.5 - 0.08, 0, 0.96);
    this.stars.visible = this.stars.material.opacity > 0.02;

    const lightDir = height > -0.1 ? sunDir.clone() : sunDir.clone().multiplyScalar(-1);
    this.sun.position.copy(lightDir).multiplyScalar(130).add(this.sun.target.position);
    this.sun.color.setHex(0xfff4dc).lerp(new THREE.Color(0x93aaff), 1 - day);
    this.sun.intensity = 0.4 + day * 2.55;
    this.sun.castShadow = day > 0.2;

    this.hemi.intensity = 0.4 + day * 0.9;
    this.hemi.color.setHex(0xd4ecff).lerp(new THREE.Color(0x2c3f78), 1 - day);
    this.hemi.groundColor.setHex(0x407a4e).lerp(new THREE.Color(0x131a33), 1 - day);

    this.rim.intensity = 0.5 + (1 - day) * 0.4;
    this.rim.color.setHex(0x8fc4ff).lerp(new THREE.Color(0x6d7dff), 1 - day);

    if (this.scene.fog) {
      this.scene.fog.color.copy(horizon);
      this.scene.fog.near = 80 + day * 20;
      this.scene.fog.far = 250 + day * 90;
    }

    const tint = new THREE.Color(0xffffff)
      .lerp(new THREE.Color(0xffcba8), dusk * 0.7)
      .lerp(new THREE.Color(0x4d5a86), (1 - day) * 0.85);

    for (const cloud of this.clouds) {
      cloud.group.position.x += cloud.drift * dt;
      cloud.bob += dt * 0.12;
      cloud.group.position.y = cloud.baseY + Math.sin(cloud.bob) * 0.9;
      if (cloud.group.position.x > 160) cloud.group.position.x -= 320;
      for (const sprite of cloud.group.children) {
        sprite.material.color.copy(tint);
        sprite.material.opacity = 0.22 + day * 0.2;
      }
    }

    for (const entry of this.sea) {
      entry.sprite.position.x += entry.drift * dt;
      if (entry.sprite.position.x > 170) entry.sprite.position.x -= 340;
      entry.sprite.material.color.copy(tint);
      entry.sprite.material.opacity = 0.26 + day * 0.16;
    }
  }
}
