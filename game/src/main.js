// ARUNIKA UPSIDE — entry point.
//
// You wake on a floating isle with its mirror hanging upside down overhead. Walk off the edge and
// the void throws you upward onto that mirror; press F to fall either way at will. Twelve sky
// crystals are spread across both sides. Ten minutes, then the isles drift apart for good.
//
//   ?shot=title|mining|flip|bridge   stage one of the four hand-in stills
//   ?seed=N                          rebuild from another seed (the hand-in seed is fixed)

import * as THREE from 'three';
import { VoxelWorld, PLAYER_HEIGHT } from './world.js';
import { Player } from './player.js';
import { AIR, BLOCKS, HOTBAR, WATER, blockName } from './blocks.js';
import { Sky } from './sky.js';
import { Effects } from './effects.js';
import { HUD } from './hud.js';
import { AudioEngine } from './audio.js';
import { damp } from './random.js';

const DEFAULT_SEED = 20261129;
const ROUND_SECONDS = 600;
const TOTAL_CRYSTALS = 12;
const REACH = 6.2;
const VOID_LOW = -20;
const VOID_HIGH = 104;
const START_STOCK = { 1: 18, 2: 10, 3: 14, 4: 5, 5: 10, 6: 8, 7: 8, 8: 12 };

window.addEventListener('error', (event) => {
  window.__err = String(event.message ?? event.error ?? 'error');
});

const params = new URLSearchParams(window.location.search);
const shot = params.get('shot');
const seed = Number(params.get('seed')) || DEFAULT_SEED;

const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
  stencil: false,
});
renderer.setPixelRatio(shot ? 1 : Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(74, window.innerWidth / window.innerHeight, 0.08, 520);
scene.add(camera);

const sky = new Sky(scene, seed);
sky.setPhase(0.38);

const world = new VoxelWorld(seed);
scene.add(world.group);

const player = new Player(world);
scene.add(player.avatar);

const effects = new Effects(scene);
const hud = new HUD();
const audio = new AudioEngine();
hud.buildMap(world);

const input = { forward: false, back: false, left: false, right: false, jump: false, sprint: false };
const mouse = { left: false, right: false };

const state = {
  phase: 'title',
  shot,
  frozen: Boolean(shot),
  elapsed: 0,
  timeLeft: ROUND_SECONDS,
  placed: 0,
  flips: 0,
  collected: 0,
  selected: 0,
  counts: { ...START_STOCK },
  sinceMine: 0,
  sincePlace: 0,
  sinceHud: 1,
  flipCooldown: 0,
  flipSpin: 0,
  shake: 0,
  roll: 0,
  frame: 0,
  pointer: false,
  stepMark: 0,
  cine: null,
  readyFrames: 0,
};

if (shot) document.body.classList.add('shot');

// ---- camera furniture ----------------------------------------------------------------

const highlight = new THREE.LineSegments(
  new THREE.EdgesGeometry(new THREE.BoxGeometry(1.01, 1.01, 1.01)),
  new THREE.LineBasicMaterial({ color: 0xf2ffff, transparent: true, opacity: 0.9 }),
);
highlight.visible = false;
scene.add(highlight);

const held = new THREE.Group();
const heldCube = new THREE.Mesh(
  new THREE.BoxGeometry(0.3, 0.3, 0.3),
  new THREE.MeshLambertMaterial({ color: 0x7ec95a }),
);
heldCube.rotation.set(0.5, 0.7, 0.15);
const heldEdge = new THREE.LineSegments(
  new THREE.EdgesGeometry(new THREE.BoxGeometry(0.302, 0.302, 0.302)),
  new THREE.LineBasicMaterial({ color: 0x0b1826, transparent: true, opacity: 0.4 }),
);
heldCube.add(heldEdge);
held.add(heldCube);
held.position.set(0.52, -0.44, -1.2);
held.scale.setScalar(0.62);
camera.add(held);

const heldLight = new THREE.PointLight(0x9fe9ff, 0, 6);
camera.add(heldLight);
heldLight.position.set(0.4, -0.3, -0.8);

// Hero light and aura for the staged stills: the wanderer reads against the dark mirror isle.
const heroLight = new THREE.PointLight(0xfff0d4, 0, 20, 1.5);
heroLight.visible = false;
scene.add(heroLight);

const heroGlow = new THREE.Sprite(new THREE.SpriteMaterial({
  map: world.haloTexture,
  color: 0x9fe9ff,
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  opacity: 0.3,
}));
heroGlow.scale.set(2.5, 2.5, 1);
heroGlow.visible = false;
scene.add(heroGlow);

function resize() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

// ---- run lifecycle -------------------------------------------------------------------

function resetRun() {
  state.phase = 'play';
  state.frozen = false;
  state.elapsed = 0;
  state.timeLeft = ROUND_SECONDS;
  state.placed = 0;
  state.flips = 0;
  state.collected = 0;
  state.selected = 0;
  state.counts = { ...START_STOCK };
  state.sinceMine = 0;
  state.sincePlace = 0;
  state.flipCooldown = 0;
  state.flipSpin = 0;
  state.shake = 0;
  state.roll = 0;
  state.stepMark = 0;
  state.cine = null;

  world.resetCrystals();
  effects.reset();
  heroLight.visible = false;
  heroGlow.visible = false;
  player.respawn();
  player.avatar.visible = false;
  held.visible = true;
  heldCube.material.color.setHex(BLOCKS[HOTBAR[0]].top);
  hud.setSelected(0);
  hud.showScreen('play');
  hud.hideLoading();
}

function startGame({ pointer = true } = {}) {
  resetRun();
  audio.resume();
  audio.startAmbience();
  audio.ui();
  hud.toast('Mine the low isle, then press F to fall up.', 'info');
  if (pointer) canvas.requestPointerLock?.();
}

function finish(kind, detail) {
  if (state.phase !== 'play') return;
  held.visible = false;
  document.exitPointerLock?.();

  const score = state.collected * 100 + state.placed * 5;

  if (kind === 'win') {
    state.phase = 'win';
    player.avatar.visible = false;
    hud.showWin({ timeLeft: state.timeLeft, built: state.placed, flips: state.flips, score });
    audio.win();
    return;
  }

  state.phase = 'fail';
  player.avatar.visible = false;
  hud.showFail({
    kicker: detail.kicker,
    title: detail.title,
    reason: detail.reason,
    crystals: state.collected,
    total: TOTAL_CRYSTALS,
    built: state.placed,
    survived: state.elapsed,
    score,
  });
  audio.fail();
}

// ---- input ---------------------------------------------------------------------------

const MOVE_KEYS = {
  KeyW: 'forward', ArrowUp: 'forward',
  KeyS: 'back', ArrowDown: 'back',
  KeyA: 'left', ArrowLeft: 'left',
  KeyD: 'right', ArrowRight: 'right',
};

window.addEventListener('keydown', (event) => {
  if (MOVE_KEYS[event.code]) {
    input[MOVE_KEYS[event.code]] = true;
    if (event.code.startsWith('Arrow')) event.preventDefault();
    return;
  }
  if (event.code === 'Space') {
    input.jump = true;
    if (state.phase === 'play') event.preventDefault();
    return;
  }
  if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') {
    input.sprint = true;
    return;
  }
  if (event.code === 'KeyM') {
    const muted = audio.toggleMute();
    hud.toast(muted ? 'Sound muted.' : 'Sound on.', 'info');
    return;
  }
  if (event.code === 'KeyF' && state.phase === 'play') {
    flipGravity(false);
    return;
  }
  if (event.code === 'KeyR' && state.phase !== 'title') {
    startGame({ pointer: false });
    return;
  }
  if (event.code.startsWith('Digit')) {
    const index = Number(event.code.slice(5)) - 1;
    if (index >= 0 && index < HOTBAR.length) selectSlot(index);
  }
});

window.addEventListener('keyup', (event) => {
  if (MOVE_KEYS[event.code]) input[MOVE_KEYS[event.code]] = false;
  if (event.code === 'Space') input.jump = false;
  if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') input.sprint = false;
});

function selectSlot(index) {
  state.selected = index;
  heldCube.material.color.setHex(BLOCKS[HOTBAR[index]].top);
  hud.setSelected(index);
  audio.select();
}

window.addEventListener('mousemove', (event) => {
  if (document.pointerLockElement !== canvas) return;
  player.yaw -= event.movementX * 0.0022;
  player.pitch -= event.movementY * 0.0022;
  player.pitch = Math.max(-1.5, Math.min(1.5, player.pitch));
});

canvas.addEventListener('mousedown', (event) => {
  if (state.phase !== 'play' || state.frozen) return;
  if (document.pointerLockElement !== canvas) {
    canvas.requestPointerLock?.();
    return;
  }
  if (event.button === 0) {
    mouse.left = true;
    mineBlock();
  } else if (event.button === 2) {
    mouse.right = true;
    placeBlock();
  }
});

window.addEventListener('mouseup', (event) => {
  if (event.button === 0) mouse.left = false;
  if (event.button === 2) mouse.right = false;
});

canvas.addEventListener('contextmenu', (event) => event.preventDefault());
document.addEventListener('pointerlockchange', () => {
  state.pointer = document.pointerLockElement === canvas;
  document.body.classList.toggle('locked', state.pointer);
});

document.getElementById('start-button').addEventListener('click', () => startGame());
document.getElementById('retry-button').addEventListener('click', () => startGame());
document.getElementById('again-button').addEventListener('click', () => startGame());

// ---- actions -------------------------------------------------------------------------

function flipGravity(auto) {
  if (state.flipCooldown > 0) {
    if (!auto) hud.toast('The air is still settling.', 'warn');
    return;
  }

  state.flipCooldown = 0.9;
  state.flipSpin = 1;
  state.shake = auto ? 0.9 : 0.5;
  player.flip();
  state.flips += 1;

  const eye = player.eye;
  effects.flipBurst(eye.x, eye.y, eye.z, player.up);
  audio.flip();
  hud.flash(auto ? 'THE EDGE LETS GO — FALLING UP' : 'GRAVITY INVERTED — FALLING UP');
}

function aim() {
  return world.raycast(camera.position, player.lookDirection, REACH);
}

function mineBlock() {
  const hit = aim();
  if (!hit) return;
  if (hit.id === WATER) {
    hud.toast('Sunwater slips through your hands.', 'warn');
    audio.deny();
    return;
  }

  world.set(hit.x, hit.y, hit.z, AIR);
  state.counts[hit.id] = (state.counts[hit.id] ?? 0) + 1;
  state.sinceMine = 0;
  effects.blockBreak(hit.x, hit.y, hit.z, BLOCKS[hit.id].top);
  audio.mine(hit.id);
  hud.toast(`+1 ${blockName(hit.id)}`, 'gain');
}

function placeBlock() {
  const hit = aim();
  if (!hit) return;

  const id = HOTBAR[state.selected];
  if ((state.counts[id] ?? 0) <= 0) {
    hud.toast(`No ${BLOCKS[id].name} left — mine more.`, 'warn');
    audio.deny();
    return;
  }

  const x = hit.x + hit.normal[0];
  const y = hit.y + hit.normal[1];
  const z = hit.z + hit.normal[2];
  if (world.get(x, y, z) !== AIR) return;

  const half = 0.3;
  const overlaps =
    x + 1 > player.pos.x - half && x < player.pos.x + half &&
    y + 1 > player.pos.y && y < player.pos.y + PLAYER_HEIGHT &&
    z + 1 > player.pos.z - half && z < player.pos.z + half;
  if (overlaps) {
    hud.toast('Not inside yourself.', 'warn');
    audio.deny();
    return;
  }

  world.set(x, y, z, id);
  state.counts[id] -= 1;
  state.placed += 1;
  state.sincePlace = 0;
  effects.placeBlock(x, y, z, BLOCKS[id].top);
  audio.place();
}

function collectNearby() {
  const cx = player.pos.x;
  const cy = player.pos.y + PLAYER_HEIGHT / 2;
  const cz = player.pos.z;

  for (const crystal of world.crystals) {
    if (crystal.collected) continue;
    const dx = crystal.x - cx;
    const dy = crystal.y - cy;
    const dz = crystal.z - cz;
    if (dx * dx + dy * dy + dz * dz > 4.1) continue;

    world.collectCrystal(crystal);
    state.collected += 1;
    effects.crystalBurst(crystal.node.position.x, crystal.node.position.y, crystal.node.position.z);
    audio.crystal(state.collected - 1);
    hud.toast(`Sky crystal ${state.collected}/${TOTAL_CRYSTALS}`, 'gain');
    if (state.collected >= TOTAL_CRYSTALS) finish('win', null);
  }
}

// ---- camera --------------------------------------------------------------------------

function updateCamera(dt) {
  if (state.cine) {
    const { position, look, fov = 74, roll = 0 } = state.cine;
    camera.position.set(position[0], position[1], position[2]);
    camera.up.set(0, 1, 0);
    camera.lookAt(look[0], look[1], look[2]);
    camera.rotateZ(roll);
    if (camera.fov !== fov) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    return;
  }

  const eye = player.eye;
  const bob = player.onGround ? Math.sin(player.bob * 1.9) * 0.03 : 0;
  const targetRoll = player.up === 1 ? 0 : Math.PI;
  state.roll = damp(state.roll, targetRoll, 8.5, dt);
  state.shake = Math.max(0, state.shake - dt * 2.6);

  const shake = state.shake * 0.035;
  camera.position.set(
    eye.x + Math.sin(state.elapsed * 41) * shake,
    eye.y + bob + Math.cos(state.elapsed * 37) * shake,
    eye.z,
  );
  camera.up.set(0, 1, 0);

  const direction = player.lookDirection;
  camera.lookAt(eye.x + direction.x, eye.y + direction.y, eye.z + direction.z);
  camera.rotateZ(state.roll + Math.sin(state.elapsed * 33) * shake);

  const targetFov = player.inWater ? 70 : 74 + state.flipSpin * 9;
  if (Math.abs(camera.fov - targetFov) > 0.01) {
    camera.fov = damp(camera.fov, targetFov, 6, dt);
    camera.updateProjectionMatrix();
  }
}

function updateAim() {
  if (state.phase !== 'play' || state.frozen) {
    highlight.visible = false;
    return;
  }
  const hit = aim();
  if (hit) {
    highlight.visible = true;
    highlight.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
  } else {
    highlight.visible = false;
  }
}

function nearestCrystal() {
  return world.nearestCrystal(
    player.pos.x,
    player.pos.y + PLAYER_HEIGHT / 2,
    player.pos.z,
  );
}

function hudState(dt) {
  return {
    crystals: state.collected,
    total: TOTAL_CRYSTALS,
    timeLeft: state.timeLeft,
    placed: state.placed,
    flips: state.flips,
    score: state.collected * 100 + state.placed * 5,
    up: player.up,
    selected: state.selected,
    counts: state.counts,
    nearest: nearestCrystal(),
    aiming: highlight.visible,
    yaw: player.yaw,
    phase: sky.phase,
    dt,
  };
}

// ---- screenshot staging --------------------------------------------------------------

function lightHero(camPos) {
  const p = player.pos;
  const dx = camPos[0] - p.x;
  const dy = camPos[1] - (p.y + 1);
  const dz = camPos[2] - p.z;
  const len = Math.hypot(dx, dy, dz) || 1;
  heroLight.position.set(p.x + (dx / len) * 3.6, p.y + 1 + (dy / len) * 3.6, p.z + (dz / len) * 3.6);
  heroLight.visible = true;
  heroGlow.position.set(p.x, p.y + 0.9, p.z);
  heroGlow.visible = true;
}

/** A crystal made louder for the stills: a brighter halo and a long pillar of light. */
function beacon(crystal, strength = 5, downward = false) {
  if (!crystal) return;
  crystal.beamBoost = strength;
  crystal.beam.position.y = downward ? -11 : 11;
  crystal.halo.scale.set(5.2, 5.2, 1);
}

function carveQuarry() {
  const top = world.surfaceTopAt(18, 7) ?? 6;
  // A shallow stepped quarry in the mossgrove, with ember and skyglass in the cut faces.
  for (let x = 15; x <= 20; x += 1) {
    for (let z = 4; z <= 9; z += 1) world.set(x, top, z, AIR);
  }
  for (let x = 16; x <= 19; x += 1) {
    for (let z = 5; z <= 8; z += 1) world.set(x, top - 1, z, AIR);
  }
  world.set(15, top - 1, 5, 2);
  world.set(17, top - 1, 5, 4);
  world.set(20, top - 1, 7, 4);
  world.set(18, top - 2, 6, 5);
  world.set(14, top, 7, 5);
  world.set(15, top, 6, 1);
  return top;
}

function stageShot() {
  if (!shot) return;

  hud.hideLoading();
  document.body.classList.add('shot');
  state.frozen = true;
  state.readyFrames = 0;

  if (shot === 'title') {
    state.phase = 'title';
    hud.showScreen('title');
    sky.setPhase(0.4);
    state.elapsed = 2.2;
    return;
  }

  resetRun();
  state.frozen = true;
  state.readyFrames = 0;
  hud.showScreen('play');

  if (shot === 'mining') {
    sky.setPhase(0.44);
    state.timeLeft = 421;
    state.collected = 4;
    state.placed = 23;
    state.flips = 1;
    state.counts = { 1: 12, 2: 6, 3: 9, 4: 3, 5: 7, 6: 4, 7: 3, 8: 8 };
    state.selected = 3;
    hud.setSelected(3);
    heldCube.material.color.setHex(BLOCKS[4].top);

    const top = carveQuarry();
    player.pos.set(18.5, top + 1.02, 2.5);
    player.vel.set(0, 0, 0);
    player.up = 1;
    player.yaw = 3.06;
    player.pitch = -0.3;
    player.onGround = true;
    player.syncAvatar();
    player.avatar.visible = false;
    held.visible = true;

    [0, 1, 3, 5].forEach((index) => world.collectCrystal(world.crystals[index]));
    world.flushDirty(600);
    highlight.visible = true;
    highlight.position.set(17.5, top - 0.5, 5.5);
    effects.blockBreak(17, top - 1, 5, 0x7d3524);
    hud.toast('+1 Emberlode', 'gain');
    camera.fov = 70;
    camera.updateProjectionMatrix();
    return;
  }

  if (shot === 'flip') {
    sky.setPhase(0.47);
    state.timeLeft = 286;
    state.collected = 7;
    state.placed = 41;
    state.flips = 3;
    state.counts = { 1: 6, 2: 3, 3: 7, 4: 1, 5: 6, 6: 3, 7: 2, 8: 7 };
    state.selected = 5;
    hud.setSelected(5);
    heldCube.material.color.setHex(BLOCKS[6].top);
    [0, 1, 2, 3, 5, 7, 9].forEach((index) => world.collectCrystal(world.crystals[index]));

    player.pos.set(24, 26, 10);
    player.vel.set(0, -3.4, 0);
    player.up = -1;
    player.yaw = 2.5;
    player.pitch = 0.15;
    player.onGround = false;
    player.syncAvatar();
    player.avatar.visible = true;
    held.visible = false;

    beacon(world.crystals[6], 6, true);
    beacon(world.crystals[10], 5, true);
    beacon(world.crystals[4], 3.5);
    world.flushDirty(600);
    state.roll = Math.PI;
    // Rings the wanderer has already climbed through, plus the burst at their feet.
    for (let i = 1; i <= 5; i += 1) {
      effects.flipBurst(player.pos.x - i * 0.5, player.pos.y - 2 - i * 5.2, player.pos.z - i * 0.4, -1, 0.55);
    }
    state.cine = {
      position: [40, 18, 38],
      look: [8, 33, 2],
      fov: 76,
      roll: 0.06,
    };
    lightHero(state.cine.position);
    hud.flash('GRAVITY INVERTED — FALLING UP');
    document.getElementById('flash').classList.add('flare');
    return;
  }

  if (shot === 'bridge') {
    sky.setPhase(0.53);
    state.timeLeft = 96;
    state.collected = 11;
    state.placed = 99;
    state.flips = 5;
    state.counts = { 1: 2, 2: 0, 3: 4, 4: 0, 5: 3, 6: 1, 7: 0, 8: 2 };
    state.selected = 4;
    hud.setSelected(4);
    heldCube.material.color.setHex(BLOCKS[5].top);

    // A two-wide skyglass stair the wanderer laid from the low isle's rim up across the void to
    // the far shard hanging under the mirror isle.
    const from = { x: 22, y: 8, z: 9 };
    const to = { x: -7, y: 47, z: -11 };
    const steps = to.y - from.y;
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      const x = Math.round(from.x + (to.x - from.x) * t);
      const z = Math.round(from.z + (to.z - from.z) * t);
      const y = from.y + i;
      world.set(x, y, z, i % 4 === 0 ? 6 : 5);
      world.set(x, y, z + 1, i % 4 === 0 ? 5 : 6);
      if (i % 4 === 0) world.set(x, y + 1, z + 1, i % 8 === 0 ? 4 : 8);
      if (i % 7 === 0) world.set(x, y - 1, z, 3);
      if (i % 9 === 4) world.set(x + 1, y, z + 1, 4);
    }
    world.lamp(to.x, to.y + 2, to.z + 1, 0xffe0a0, 1.25);

    const stand = 30;
    const sx = Math.round(from.x + (to.x - from.x) * (stand / steps));
    const sz = Math.round(from.z + (to.z - from.z) * (stand / steps));
    player.pos.set(sx + 0.5, from.y + stand + 1.02, sz + 0.5);
    player.vel.set(0, 0, 0);
    player.up = 1;
    player.yaw = 0.94;
    player.pitch = 0.22;
    player.onGround = true;
    player.syncAvatar();
    player.avatar.visible = true;
    held.visible = false;

    world.crystals.forEach((crystal, index) => {
      if (index !== 9) world.collectCrystal(crystal);
    });
    beacon(world.crystals[9], 7, true);
    world.flushDirty(900);
    state.cine = {
      position: [2, 30, 30],
      look: [-2, 38, -8],
      fov: 78,
      roll: 0,
    };
    lightHero(state.cine.position);
    hud.toast('The last shard, one step above.', 'gain');
  }
}

// ---- frame loop ----------------------------------------------------------------------

const clock = new THREE.Clock();
const orbitTarget = new THREE.Vector3();

function orbitTitle(dt) {
  state.elapsed += dt;
  const t = state.elapsed;
  const radius = 80;
  camera.position.set(
    Math.cos(t * 0.07 + 0.6) * radius,
    33 + Math.sin(t * 0.09) * 5,
    Math.sin(t * 0.07 + 0.6) * radius,
  );
  camera.up.set(0, 1, 0);
  orbitTarget.set(0, 28, 0);
  camera.lookAt(orbitTarget);
  // Turn the camera left of the isles so they sit in the open right of the title card.
  camera.rotateY(0.42);
  camera.rotateZ(Math.sin(t * 0.05) * 0.03);
  if (camera.fov !== 58) {
    camera.fov = 58;
    camera.updateProjectionMatrix();
  }
}

function tick() {
  const dt = Math.min(clock.getDelta(), 0.05);
  const simDt = shot ? 1 / 60 : dt;
  state.frame += 1;
  if (shot) window.__frameCount = state.frame;

  heldCube.rotation.y += simDt * 0.6;
  held.position.y = -0.4 + Math.sin(state.elapsed * 2.1) * 0.012;
  held.visible = state.frozen
    ? shot === 'mining'
    : state.phase === 'play' && player.up === 1;

  if (state.phase === 'title') {
    orbitTitle(simDt);
    world.updateCrystals(state.elapsed);
    effects.update(simDt);
    sky.update(simDt, camera.position);
    renderer.render(scene, camera);
    if (state.frame > 6) hud.hideLoading();
    if (shot) {
      state.readyFrames += 1;
      if (state.readyFrames === 22) window.__shotReady = true;
    }
    return;
  }

  if (state.frozen) {
    state.elapsed += simDt;
    updateCamera(simDt);
    world.updateCrystals(state.elapsed);
    effects.update(simDt);
    sky.update(simDt, camera.position);
    world.flushDirty(64);
    hud.update(hudState(simDt));
    hud.drawMinimap(world, player, world.crystals, simDt);
    renderer.render(scene, camera);
    state.readyFrames += 1;
    if (state.readyFrames === 22) window.__shotReady = true;
    return;
  }

  if (state.phase === 'play') {
    player.step(simDt, input);

    if (state.flipCooldown > 0) state.flipCooldown = Math.max(0, state.flipCooldown - simDt);
    state.flipSpin = Math.max(0, state.flipSpin - simDt * 1.6);
    state.elapsed += simDt;
    state.timeLeft -= simDt;
    state.sinceMine += simDt;
    state.sincePlace += simDt;

    if (mouse.left && state.sinceMine > 0.17) mineBlock();
    if (mouse.right && state.sincePlace > 0.19) placeBlock();

    collectNearby();

    if (player.onGround && player.stride - state.stepMark > 2.1) {
      state.stepMark = player.stride;
      if (Math.hypot(player.vel.x, player.vel.z) > 1.5) audio.step();
    }

    // The twist: fall off the low isle and the void throws you up instead of swallowing you.
    if (player.up === 1 && player.pos.y < VOID_LOW && player.vel.y < 0) {
      flipGravity(true);
      hud.toast('You fell up. The mirror is reaching for you.', 'info');
    }

    if (state.timeLeft <= 0) {
      state.timeLeft = 0;
      finish('fail', {
        kicker: 'TIME',
        title: 'THE ISLES DRIFTED APART',
        reason: 'Ten minutes gone. The two isles let go of each other and the crystals scatter into the dark.',
      });
    } else if (player.up === -1 && player.pos.y > VOID_HIGH) {
      finish('fail', {
        kicker: 'THE VOID ABOVE',
        title: 'LOST TO THE OPEN SKY',
        reason: 'You rose past the mirror isle with nothing above to catch you. Press F next time.',
      });
    } else if (Math.hypot(player.pos.x, player.pos.z) > 96) {
      finish('fail', {
        kicker: 'THE DRIFT',
        title: 'CARRIED PAST THE ISLES',
        reason: 'The wind took you beyond both isles. There is nothing out here but cloud.',
      });
    }
  }

  updateCamera(simDt);
  world.flushDirty(6);
  world.updateCrystals(state.elapsed);
  effects.update(simDt);
  sky.update(simDt, camera.position);
  updateAim();

  if (state.phase === 'play') {
    state.sinceHud += simDt;
    if (state.sinceHud > 0.08) {
      state.sinceHud = 0;
      hud.update(hudState(0.08));
      hud.drawMinimap(world, player, world.crystals, 0.08);
    }
    audio.setAirborne(!player.onGround, simDt);
  }

  renderer.render(scene, camera);
}

stageShot();
hud.showScreen(shot && shot !== 'title' ? 'play' : 'title');
if (shot) window.__stage = { state, player, camera, world, effects, sky, hud, scene, renderer };
renderer.setAnimationLoop(tick);
