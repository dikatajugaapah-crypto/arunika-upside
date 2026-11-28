// The wanderer: a box with a sign on its gravity.
//
// `up` is +1 while walking the low isle and -1 after a flip. Eye height, jump push, camera roll and
// the ground probe are all derived from that sign, so the same controller walks a ceiling exactly as
// it walks a floor. Sunwater slows the fall instead of killing it.

import * as THREE from 'three';
import { PLAYER_HEIGHT } from './world.js';
import { WATER } from './blocks.js';

const HALF = 0.3;
const EYE = 1.62;
const GRAVITY = 29;
const WALK = 5.5;
const SPRINT = 8.6;
const JUMP = 9.1;
const MAX_FALL = 34;
const STEP_UP = 1.02;

export class Player {
  constructor(world) {
    this.world = world;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.yaw = 0.4;
    this.pitch = -0.05;
    this.up = 1;
    this.onGround = false;
    this.inWater = false;
    this.stride = 0;
    this.bob = 0;
    this.anim = 0;
    this.avatar = this.buildAvatar();
    this.respawn();
  }

  respawn() {
    const spawn = this.world.spawn;
    this.pos.set(spawn.x, spawn.y, spawn.z);
    this.vel.set(0, 0, 0);
    this.yaw = 0.34;
    this.pitch = -0.04;
    this.up = 1;
    this.onGround = true;
    this.inWater = false;
    this.stride = 0;
    this.bob = 0;
    this.anim = 0;
    this.syncAvatar();
  }

  get eye() {
    return {
      x: this.pos.x,
      y: this.pos.y + (this.up === 1 ? EYE : PLAYER_HEIGHT - EYE),
      z: this.pos.z,
    };
  }

  /** Unit vector the camera looks along, already inverted for ceiling-walking. */
  get lookDirection() {
    const c = Math.cos(this.pitch);
    return new THREE.Vector3(
      -Math.sin(this.yaw) * c,
      Math.sin(this.pitch) * this.up,
      -Math.cos(this.yaw) * c,
    );
  }

  flip() {
    this.up *= -1;
    this.pos.y -= this.up * 0.12;
    this.vel.y = -this.up * 2.6;
    this.onGround = false;
    this.anim = 0;
  }

  hits(x, y, z) {
    return this.world.boxHitsSolid(
      x - HALF, y + 0.0015, z - HALF,
      x + HALF, y + PLAYER_HEIGHT - 0.0015, z + HALF,
    );
  }

  groundProbe() {
    // A thin slab just outside the feet, on whichever side gravity calls the floor.
    const low = this.up === 1 ? this.pos.y - 0.1 : this.pos.y + PLAYER_HEIGHT;
    return this.world.boxHitsSolid(
      this.pos.x - HALF * 0.9, low, this.pos.z - HALF * 0.9,
      this.pos.x + HALF * 0.9, low + 0.1, this.pos.z + HALF * 0.9,
    );
  }

  step(dt, input) {
    const speed = input.sprint ? SPRINT : WALK;
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);

    let wx = 0;
    let wz = 0;
    if (input.forward) { wx -= sin; wz -= cos; }
    if (input.back) { wx += sin; wz += cos; }
    if (input.right) { wx += cos; wz -= sin; }
    if (input.left) { wx -= cos; wz += sin; }
    const mag = Math.hypot(wx, wz);
    if (mag > 0) { wx /= mag; wz /= mag; }

    const body = this.world.get(
      Math.floor(this.pos.x),
      Math.floor(this.pos.y + PLAYER_HEIGHT * 0.5),
      Math.floor(this.pos.z),
    );
    this.inWater = body === WATER;
    const drag = this.inWater ? 0.5 : 1;

    const grip = this.onGround ? 17 : (this.inWater ? 4 : 5);
    this.vel.x += (wx * speed * drag - this.vel.x) * Math.min(1, grip * dt);
    this.vel.z += (wz * speed * drag - this.vel.z) * Math.min(1, grip * dt);

    this.vel.y -= this.up * GRAVITY * dt * (this.inWater ? 0.28 : 1);
    const terminal = MAX_FALL * (this.inWater ? 0.28 : 1);
    if (this.vel.y * this.up < -terminal) this.vel.y = -terminal * this.up;

    if (input.jump) {
      if (this.onGround) {
        this.vel.y = this.up * JUMP * (this.inWater ? 0.72 : 1);
        this.onGround = false;
      } else if (this.inWater) {
        this.vel.y = this.up * 3.4;
      }
    }

    this.integrate(dt);
    this.onGround = this.groundProbe();

    const walked = Math.hypot(this.vel.x, this.vel.z) * dt;
    this.stride += walked;
    if (this.onGround) {
      this.bob += walked * 2.4;
      this.anim += walked * 2.4;
    }

    this.syncAvatar();
  }

  integrate(dt) {
    const x0 = this.pos.x;
    this.pos.x += this.vel.x * dt;
    if (this.hits(this.pos.x, this.pos.y, this.pos.z)) {
      this.pos.x = x0;
      this.vel.x = 0;
    }

    const z0 = this.pos.z;
    this.pos.z += this.vel.z * dt;
    if (this.hits(this.pos.x, this.pos.y, this.pos.z)) {
      this.pos.z = z0;
      this.vel.z = 0;
    }

    // A single ledge is a step, not a wall.
    if ((this.onGround || this.groundProbe()) && this.hits(this.pos.x, this.pos.y, this.pos.z)) {
      const lifted = this.pos.y + STEP_UP;
      if (!this.hits(this.pos.x, lifted, this.pos.z)) this.pos.y = lifted;
    }

    const y0 = this.pos.y;
    this.pos.y += this.vel.y * dt;
    if (this.hits(this.pos.x, this.pos.y, this.pos.z)) {
      this.pos.y = y0;
      this.vel.y = 0;
    }
  }

  syncAvatar() {
    if (!this.avatar) return;
    this.avatar.position.set(this.pos.x, this.pos.y + PLAYER_HEIGHT / 2, this.pos.z);
    this.avatar.rotation.set(0, this.yaw, this.up === 1 ? 0 : Math.PI);

    const limbs = this.avatar.userData.limbs;
    if (!limbs) return;
    const swing = Math.sin(this.anim) * (this.onGround ? 0.55 : 0.2);
    limbs.legA.rotation.x = swing;
    limbs.legB.rotation.x = -swing;
    limbs.armA.rotation.x = -swing * 0.75;
    limbs.armB.rotation.x = swing * 0.75;
    limbs.body.position.y = 0.06 + Math.abs(Math.sin(this.anim)) * 0.03;
  }

  /** A small voxel explorer; only visible when the camera leaves the eyes. */
  buildAvatar() {
    const group = new THREE.Group();
    group.name = 'wanderer';
    group.rotation.order = 'YXZ';

    const skin = new THREE.MeshLambertMaterial({ color: 0xf2c9a0 });
    const coat = new THREE.MeshLambertMaterial({ color: 0x2d9cb5 });
    const coatDeep = new THREE.MeshLambertMaterial({ color: 0x1e6c80 });
    const scarf = new THREE.MeshLambertMaterial({ color: 0xffd06a });
    const boot = new THREE.MeshLambertMaterial({ color: 0x2a3050 });
    const glass = new THREE.MeshLambertMaterial({ color: 0x9beeff });

    const box = (w, h, d, mat, x, y, z) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      return mesh;
    };

    const body = new THREE.Group();
    group.add(body);

    box(0.56, 0.52, 0.52, skin, 0, 0.68, 0);
    box(0.6, 0.14, 0.56, scarf, 0, 0.42, 0.02);
    box(0.52, 0.62, 0.32, coat, 0, 0.06, 0);
    box(0.56, 0.12, 0.36, coatDeep, 0, -0.3, 0);
    box(0.36, 0.4, 0.18, coatDeep, 0, 0.12, 0.22);
    box(0.16, 0.16, 0.16, glass, 0, 0.24, 0.3);

    const armA = box(0.16, 0.54, 0.18, coat, -0.36, 0.08, 0);
    const armB = box(0.16, 0.54, 0.18, coat, 0.36, 0.08, 0);
    const legA = box(0.2, 0.52, 0.24, boot, -0.14, -0.58, 0);
    const legB = box(0.2, 0.52, 0.24, boot, 0.14, -0.58, 0);

    armA.geometry.translate(0, -0.16, 0);
    armB.geometry.translate(0, -0.16, 0);
    legA.geometry.translate(0, -0.16, 0);
    legB.geometry.translate(0, -0.16, 0);
    armA.position.y = 0.24;
    armB.position.y = 0.24;
    legA.position.y = -0.28;
    legB.position.y = -0.28;

    group.userData.limbs = { armA, armB, legA, legB, body };
    group.visible = false;
    return group;
  }
}
