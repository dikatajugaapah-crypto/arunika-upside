// The body you walk around in. It is an axis-aligned box 0.6 wide and 1.7 tall whose pos is its
// lowest corner. Gravity is a single sign: when it turns negative the box falls upward, the camera
// hangs from the box's top face, and the world rolls over without a single block moving.

import * as THREE from 'three';

export const PLAYER_WIDTH = 0.6;
export const PLAYER_HEIGHT = 1.7;

const HALF = PLAYER_WIDTH / 2;
const GRAVITY = 22;
const MAX_FALL = 32;
const WALK = 4.6;
const SPRINT = 7.1;
const JUMP = 8.2;

export class Player {
  constructor(world) {
    this.world = world;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.yaw = 0;
    this.pitch = -0.12;
    this.gravityDir = 1; // 1 = falling down, -1 = falling up
    this.onGround = false;
    this.bob = 0;
    this.respawn();
  }

  respawn() {
    const top = this.world.surfaceTopAt(0, 0) ?? 3;
    this.pos.set(0.5, top + 1.02, 0.5);
    this.vel.set(0, 0, 0);
    this.yaw = Math.PI * 0.15;
    this.pitch = -0.1;
    this.gravityDir = 1;
    this.onGround = false;
    this.bob = 0;
  }

  /** The camera sits at the head: the top of the box when falling down, the bottom when falling up. */
  get eye() {
    return new THREE.Vector3(
      this.pos.x,
      this.pos.y + (this.gravityDir === 1 ? 1.62 : 0.12),
      this.pos.z,
    );
  }

  get lookDirection() {
    const flat = Math.cos(this.pitch);
    return new THREE.Vector3(
      -Math.sin(this.yaw) * flat,
      Math.sin(this.pitch),
      -Math.cos(this.yaw) * flat,
    ).normalize();
  }

  /** The twist: turn gravity over. Velocity is dropped in y so the fall starts clean. */
  flip() {
    this.gravityDir *= -1;
    this.vel.y = 0;
    this.onGround = false;
  }

  boxFree(x, y, z) {
    return !this.world.boxHitsSolid(
      x - HALF + 0.001,
      y + 0.001,
      z - HALF + 0.001,
      x + HALF - 0.001,
      y + PLAYER_HEIGHT - 0.001,
      z + HALF - 0.001,
    );
  }

  /** Move along one axis; returns true when the move was blocked. */
  moveAxis(axis, amount) {
    if (amount === 0) return false;
    const next = this.pos.clone();
    next[axis] += amount;
    if (this.boxFree(next.x, next.y, next.z)) {
      this.pos.copy(next);
      return false;
    }
    // Step up single-block lips while walking, in whichever direction is "up" just now.
    if (axis !== 'y' && this.onGround) {
      const stepped = this.pos.clone();
      stepped[axis] += amount;
      stepped.y += this.gravityDir === 1 ? 1.02 : -1.02;
      if (this.boxFree(stepped.x, stepped.y, stepped.z)) {
        this.pos.copy(stepped);
        return false;
      }
    }
    return true;
  }

  step(dt, input) {
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    let wishX = 0;
    let wishZ = 0;
    if (input.forward) {
      wishX -= sin;
      wishZ -= cos;
    }
    if (input.back) {
      wishX += sin;
      wishZ += cos;
    }
    if (input.left) {
      wishX -= cos;
      wishZ += sin;
    }
    if (input.right) {
      wishX += cos;
      wishZ -= sin;
    }
    const wishLength = Math.hypot(wishX, wishZ);
    if (wishLength > 0) {
      wishX /= wishLength;
      wishZ /= wishLength;
    }

    const speed = input.sprint ? SPRINT : WALK;
    const grip = this.onGround ? 14 : 5;
    this.vel.x += (wishX * speed - this.vel.x) * Math.min(1, dt * grip);
    this.vel.z += (wishZ * speed - this.vel.z) * Math.min(1, dt * grip);

    if (input.jump && this.onGround) {
      this.vel.y = -this.gravityDir * JUMP;
      this.onGround = false;
    }

    this.vel.y += GRAVITY * this.gravityDir * dt;
    this.vel.y = Math.max(-MAX_FALL, Math.min(MAX_FALL, this.vel.y));

    const fastest = Math.max(Math.abs(this.vel.x), Math.abs(this.vel.y), Math.abs(this.vel.z));
    const slices = Math.max(1, Math.ceil((fastest * dt) / 0.25));
    const slice = dt / slices;
    const wasOnGround = this.onGround;
    this.onGround = false;

    for (let i = 0; i < slices; i += 1) {
      if (this.moveAxis('x', this.vel.x * slice)) this.vel.x = 0;
      if (this.moveAxis('z', this.vel.z * slice)) this.vel.z = 0;
      if (this.moveAxis('y', this.vel.y * slice)) {
        if (this.vel.y * this.gravityDir > 0) this.onGround = true;
        this.vel.y = 0;
      }
    }

    // A frame that only grazes the surface would otherwise read as airborne for a tick.
    if (!this.onGround && wasOnGround && Math.abs(this.vel.y) < 0.6) {
      if (!this.boxFree(this.pos.x, this.pos.y + 0.06 * this.gravityDir, this.pos.z)) this.onGround = true;
    }

    const moving = Math.hypot(this.vel.x, this.vel.z);
    if (this.onGround && moving > 0.6) this.bob += dt * moving * 1.9;
    else this.bob += dt * 0.6;

    // If a flip or a placed block leaves us inside geometry, ease out along gravity.
    if (!this.boxFree(this.pos.x, this.pos.y, this.pos.z)) {
      this.pos.y += this.gravityDir * 0.08;
    }
  }
}
