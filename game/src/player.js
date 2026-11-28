// The body you walk around in.
//
// It is an axis-aligned box whose `pos` is its lowest corner. Gravity is a single sign: +1 pulls the
// box down, -1 pulls it up. When the sign turns over the camera hangs from the other end of the box
// and the whole world appears to roll, without a single block moving.

import * as THREE from 'three';

export const PLAYER_WIDTH = 0.6;
export const PLAYER_HEIGHT = 1.7;

const HALF = PLAYER_WIDTH / 2;
const FALL_ACCEL = 22;
const TERMINAL = 32;
const WALK_SPEED = 4.6;
const SPRINT_SPEED = 7.1;
const JUMP_SPEED = 8.2;
const EYE_UP = 1.62; // eye height above pos while falling down
const EYE_DOWN = 0.12; // eye height above pos while falling up

export class Player {
  constructor(world) {
    this.world = world;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.yaw = 0;
    this.pitch = -0.12;
    this.gravityDir = 1;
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

  /** The camera sits at the head — the top of the box falling down, the bottom falling up. */
  get eye() {
    return new THREE.Vector3(this.pos.x, this.pos.y + (this.gravityDir === 1 ? EYE_UP : EYE_DOWN), this.pos.z);
  }

  get lookDirection() {
    const flat = Math.cos(this.pitch);
    return new THREE.Vector3(
      -Math.sin(this.yaw) * flat,
      Math.sin(this.pitch),
      -Math.cos(this.yaw) * flat,
    ).normalize();
  }

  /** The twist: turn gravity over. Vertical speed is dropped so the new fall starts clean. */
  flip() {
    this.gravityDir = -this.gravityDir;
    this.vel.y = 0;
    this.onGround = false;
  }

  /** True when the box at this corner position touches nothing solid. */
  isFree(x, y, z) {
    return !this.world.boxHitsSolid(
      x - HALF + 0.001,
      y + 0.001,
      z - HALF + 0.001,
      x + HALF - 0.001,
      y + PLAYER_HEIGHT - 0.001,
      z + HALF - 0.001,
    );
  }

  /** Slide along one axis. Returns true when the move was blocked. */
  slide(axis, amount) {
    if (amount === 0) return false;

    const next = this.pos.clone();
    next[axis] += amount;
    if (this.isFree(next.x, next.y, next.z)) {
      this.pos.copy(next);
      return false;
    }

    // Step over a single-block lip while walking, in whichever direction is "up" right now.
    if (axis !== 'y' && this.onGround) {
      const step = this.pos.clone();
      step[axis] += amount;
      step.y += this.gravityDir === 1 ? 1.02 : -1.02;
      if (this.isFree(step.x, step.y, step.z)) {
        this.pos.copy(step);
        return false;
      }
    }
    return true;
  }

  /** One physics tick. `input` carries the six held controls. */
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

    const targetSpeed = input.sprint ? SPRINT_SPEED : WALK_SPEED;
    const grip = this.onGround ? 14 : 5;
    const blend = Math.min(1, dt * grip);
    this.vel.x += (wishX * targetSpeed - this.vel.x) * blend;
    this.vel.z += (wishZ * targetSpeed - this.vel.z) * blend;

    if (input.jump && this.onGround) {
      this.vel.y = -this.gravityDir * JUMP_SPEED;
      this.onGround = false;
    }

    this.vel.y += FALL_ACCEL * this.gravityDir * dt;
    this.vel.y = Math.max(-TERMINAL, Math.min(TERMINAL, this.vel.y));

    // Split fast frames into small slices so the box cannot tunnel through a floor.
    const fastest = Math.max(Math.abs(this.vel.x), Math.abs(this.vel.y), Math.abs(this.vel.z));
    const slices = Math.max(1, Math.ceil((fastest * dt) / 0.25));
    const slice = dt / slices;
    const wasGround = this.onGround;
    this.onGround = false;

    for (let i = 0; i < slices; i += 1) {
      if (this.slide('x', this.vel.x * slice)) this.vel.x = 0;
      if (this.slide('z', this.vel.z * slice)) this.vel.z = 0;
      if (this.slide('y', this.vel.y * slice)) {
        if (this.vel.y * this.gravityDir > 0) this.onGround = true;
        this.vel.y = 0;
      }
    }

    // A frame that just grazes the surface must not read as airborne for a tick.
    if (!this.onGround && wasGround && Math.abs(this.vel.y) < 0.6) {
      if (!this.isFree(this.pos.x, this.pos.y + 0.06 * this.gravityDir, this.pos.z)) this.onGround = true;
    }

    const speed = Math.hypot(this.vel.x, this.vel.z);
    this.bob += dt * (this.onGround && speed > 0.6 ? speed * 1.9 : 0.6);

    // A flip or a freshly placed block can trap the box; ease it out along gravity.
    if (!this.isFree(this.pos.x, this.pos.y, this.pos.z)) {
      this.pos.y += this.gravityDir * 0.08;
    }
  }
}
