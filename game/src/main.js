// ARUNIKA UPSIDE — entry point.
//
// A wandering builder wakes on a floating island whose mirror hangs overhead.
// Step off the edge and the void throws you up instead of swallowing you; F
// swaps which way "down" points. Twelve sky crystals hang across both sides.
// Ten minutes later the isles drift apart for good.
//
//   ?shot=title|mining|flip|bridge   stage one of the four hand-in stills
//   ?seed=N                          rebuild from another seed (hand-in seed fixed)

import * as THREE from 'three';
import { VoxelWorld, PLAYER_HEIGHT } from './world.js';
import { Player } from './player.js';
import { AIR, BLOCKS, HOTBAR, WATER, blockName } from './blocks.js';
import { Sky } from './sky.js';
import { Effects } from './effects.js';
import { HUD } from './hud.js';
import { AudioEngine } from './audio.js';
import { damp } from './random.js';

const HAND_IN_SEED = 20261129;
const ROUND_LENGTH = 600;
const CRYSTAL_TOTAL = 12;
const BUILD_REACH = 6.2;
const VOID_CEILING = 104;
const VOID_FLOOR = -20;
const STARTING_STOCK = { 1: 18, 2: 10, 3: 14, 4: 5, 5: 10, 6: 8, 7: 8, 8: 12 };

window.addEventListener('error', (event) => {
  window.__err = String(event.message ?? event.error ?? 'error');
});

const query = new URLSearchParams(window.location.search);
const still = query.get('shot');
const seedOverride = Number(query.get('seed')) || HAND_IN_SEED;

// ---- renderer and scene ----------------------------------------------------------------

const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
  stencil: false,
});
renderer.setPixelRatio(still ? 1 : Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(74, window.innerWidth / window.innerHeight, 0.08, 520);
scene.add(camera);

const sky = new Sky(scene, seedOverride);
sky.setPhase(0.38);

const world = new VoxelWorld(seedOverride);
scene.add(world.group);

const player = new Player(world);
scene.add(player.avatar);

const effects = new Effects(scene);
const hud = new HUD();
const audio = new AudioEngine();
hud.buildMap(world);

const keys = { forward: false, back: false, left: false, right: false, jump: false, sprint: false };
const buttons = { mine: false, build: false };

const state = {
  phase: 'title',
  shot: still,
  frozen: Boolean(still),
  elapsed: 0,
  timeLeft: ROUND_LENGTH,
  placed: 0,
  flips: 0,
  collected: 0,
  selected: 0,
  counts: { ...STARTING_STOCK },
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

if (still) document.body.classList.add('shot');

// ---- held block and aim outline ---------------------------------------------------------

const aimOutline = new THREE.LineSegments(
  new THREE.EdgesGeometry(new THREE.BoxGeometry(1.01, 1.01, 1.01)),
  new THREE.LineBasicMaterial({ color: 0xf2ffff, transparent: true, opacity: 0.9 }),
);
aimOutline.visible = false;
scene.add(aimOutline);

const heldRig = new THREE.Group();
const heldBlock = new THREE.Mesh(
  new THREE.BoxGeometry(0.3, 0.3, 0.3),
  new THREE.MeshLambertMaterial({ color: 0x7ec95a }),
);
heldBlock.rotation.set(0.5, 0.7, 0.15);
heldBlock.add(new THREE.LineSegments(
  new THREE.EdgesGeometry(new THREE.BoxGeometry(0.302, 0.302, 0.302)),
  new THREE.LineBasicMaterial({ color: 0x0b1826, transparent: true, opacity: 0.4 }),
));
heldRig.add(heldBlock);
heldRig.position.set(0.52, -0.44, -1.2);
heldRig.scale.setScalar(0.62);
camera.add(heldRig);

const heldLamp = new THREE.PointLight(0x9fe9ff, 0, 6);
heldLamp.position.set(0.4, -0.3, -0.8);
camera.add(heldLamp);

// Make the staged wanderer read against a dark mirror isle.
const heroLamp = new THREE.PointLight(0xfff0d4, 0, 20, 1.5);
heroLamp.visible = false;
scene.add(heroLamp);

const heroAura = new THREE.Sprite(new THREE.SpriteMaterial({
  map: world.haloTexture,
  color: 0x9fe9ff,
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  opacity: 0.3,
}));
heroAura.scale.set(2.5, 2.5, 1);
heroAura.visible = false;
scene.add(heroAura);

function onResize() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', onResize);
onResize();

// ---- run lifecycle ---------------------------------------------------------------------

function resetRun() {
  state.phase = 'play';
  state.frozen = false;
  state.elapsed = 0;
  state.timeLeft = ROUND_LENGTH;
  state.placed = 0;
  state.flips = 0;
  state.collected = 0;
  state.selected = 0;
  state.counts = { ...STARTING_STOCK };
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
  heroLamp.visible = false;
  heroAura.visible = false;
  player.respawn();
  player.avatar.visible = false;
  heldRig.visible = true;
  heldBlock.material.color.setHex(BLOCKS[HOTBAR[0]].top);
  hud.setSelected(0);
  hud.showScreen('play');
  hud.hideLoading();
}

function startRun({ pointer = true } = {}) {
  resetRun();
  audio.resume();
  audio.startAmbience();
  audio.ui();
  hud.toast('Mine the low isle, then press F to fall up.', 'info');
  if (pointer) canvas.requestPointerLock?.();
}

function scoreNow() {
  return state.collected * 100 + state.placed * 5;
}

function endRun(kind, detail) {
  if (state.phase !== 'play') return;
  heldRig.visible = false;
  document.exitPointerLock?.();

  if (kind === 'win') {
    state.phase = 'win';
    player.avatar.visible = false;
    hud.showWin({
      timeLeft: state.timeLeft,
      built: state.placed,
      flips: state.flips,
      score: scoreNow(),
    });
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
    total: CRYSTAL_TOTAL,
    built: state.placed,
    survived: state.elapsed,
    score: scoreNow(),
  });
  audio.fail();
}

// ---- input -----------------------------------------------------------------------------

const MOVE_BINDINGS = {
  KeyW: 'forward', ArrowUp: 'forward',
  KeyS: 'back', ArrowDown: 'back',
  KeyA: 'left', ArrowLeft: 'left',
  KeyD: 'right', ArrowRight: 'right',
};

window.addEventListener('keydown', (event) => {
  const move = MOVE_BINDINGS[event.code];
  if (move) {
    keys[move] = true;
    if (event.code.startsWith('Arrow')) event.preventDefault();
    return;
  }
  if (event.code === 'Space') {
    keys.jump = true;
    if (state.phase === 'play') event.preventDefault();
    return;
  }
  if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') {
    keys.sprint = true;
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
    startRun({ pointer: false });
    return;
  }
  if (event.code.startsWith('Digit')) {
    const slot = Number(event.code.slice(5)) - 1;
    if (slot >= 0 && slot < HOTBAR.length) chooseSlot(slot);
  }
});

window.addEventListener('keyup', (event) => {
  const move = MOVE_BINDINGS[event.code];
  if (move) keys[move] = false;
  if (event.code === 'Space') keys.jump = false;
  if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') keys.sprint = false;
});

function chooseSlot(index) {
  state.selected = index;
  heldBlock.material.color.setHex(BLOCKS[HOTBAR[index]].top);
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
    buttons.mine = true;
    mineAtAim();
  } else if (event.button === 2) {
    buttons.build = true;
    placeAtAim();
  }
});

window.addEventListener('mouseup', (event) => {
  if (event.button === 0) buttons.mine = false;
  if (event.button === 2) buttons.build = false;
});

canvas.addEventListener('contextmenu', (event) => event.preventDefault());
document.addEventListener('pointerlockchange', () => {
  state.pointer = document.pointerLockElement === canvas;
  document.body.classList.toggle('locked', state.pointer);
});

document.getElementById('start-button').addEventListener('click', () => startRun());
document.getElementById('retry-button').addEventListener('click', () => startRun());
document.getElementById('again-button').addEventListener('click', () => startRun());

// ---- world actions ---------------------------------------------------------------------

function flipGravity(automatic) {
  if (state.flipCooldown > 0) {
    if (!automatic) hud.toast('The air is still settling.', 'warn');
    return;
  }

  state.flipCooldown = 0.9;
  state.flipSpin = 1;
  state.shake = automatic ? 0.9 : 0.5;
  player.flip();
  state.flips += 1;

  const eye = player.eye;
  effects.flipBurst(eye.x, eye.y, eye.z, player.up);
  audio.flip();
  hud.flash(automatic ? 'THE EDGE LETS GO — FALLING UP' : 'GRAVITY INVERTED — FALLING UP');
}

function rayTarget() {
  return world.raycast(camera.position, player.lookDirection, BUILD_REACH);
}

function mineAtAim() {
  const hit = rayTarget();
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

function placeAtAim() {
  const hit = rayTarget();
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

function gatherCrystals() {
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
    hud.toast(`Sky crystal ${state.collected}/${CRYSTAL_TOTAL}`, 'gain');
    if (state.collected >= CRYSTAL_TOTAL) endRun('win', null);
  }
}

// ---- camera ----------------------------------------------------------------------------

function frameCamera(dt) {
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
  const wantedRoll = player.up === 1 ? 0 : Math.PI;
  state.roll = damp(state.roll, wantedRoll, 8.5, dt);
  state.shake = Math.max(0, state.shake - dt * 2.6);

  const wobble = state.shake * 0.035;
  camera.position.set(
    eye.x + Math.sin(state.elapsed * 41) * wobble,
    eye.y + bob + Math.cos(state.elapsed * 37) * wobble,
    eye.z,
  );
  camera.up.set(0, 1, 0);

  const forward = player.lookDirection;
  camera.lookAt(eye.x + forward.x, eye.y + forward.y, eye.z + forward.z);
  camera.rotateZ(state.roll + Math.sin(state.elapsed * 33) * wobble);

  const wantedFov = player.inWater ? 70 : 74 + state.flipSpin * 9;
  if (Math.abs(camera.fov - wantedFov) > 0.01) {
    camera.fov = damp(camera.fov, wantedFov, 6, dt);
    camera.updateProjectionMatrix();
  }
}

function updateAimOutline() {
  if (state.phase !== 'play' || state.frozen) {
    aimOutline.visible = false;
    return;
  }
  const hit = rayTarget();
  if (!hit) {
    aimOutline.visible = false;
    return;
  }
  aimOutline.visible = true;
  aimOutline.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
}

function crystalCompass() {
  return world.nearestCrystal(
    player.pos.x,
    player.pos.y + PLAYER_HEIGHT / 2,
    player.pos.z,
  );
}

function hudSnapshot(dt) {
  return {
    crystals: state.collected,
    total: CRYSTAL_TOTAL,
    timeLeft: state.timeLeft,
    placed: state.placed,
    flips: state.flips,
    score: scoreNow(),
    up: player.up,
    selected: state.selected,
    counts: state.counts,
    nearest: crystalCompass(),
    aiming: aimOutline.visible,
    yaw: player.yaw,
    phase: sky.phase,
    dt,
  };
}

// ---- still staging ---------------------------------------------------------------------
//
// Each still gets its own little set: the quarry is carved for the mining frame, the
// shards are calmed so their glows never clip to white, and the flip frame is posed with
// the wanderer climbing a column of shockwaves. Title and bridge keep their round-3 look.

function lightTheHero(cameraPos, power = 0) {
  const p = player.pos;
  const dx = cameraPos[0] - p.x;
  const dy = cameraPos[1] - (p.y + 1);
  const dz = cameraPos[2] - p.z;
  const span = Math.hypot(dx, dy, dz) || 1;

  heroLamp.position.set(
    p.x + (dx / span) * 3.6,
    p.y + 1 + (dy / span) * 3.6,
    p.z + (dz / span) * 3.6,
  );
  heroLamp.intensity = power;
  heroLamp.visible = true;

  heroAura.position.set(p.x, p.y + 0.9, p.z);
  heroAura.visible = true;
}

/** Cool every shard that is still hanging in the scene, keeping its light pillar. */
function calmAllShards() {
  for (const crystal of world.crystals) {
    if (!crystal.collected) sky.calmShard(crystal, { halo: 2.3, tint: 0x7fc4d8, beam: 1.5 });
  }
}

/**
 * A stepped quarry cut into the mossgrove in front of the camera.
 *
 * Layer one is a wide shallow bowl, layer two a smaller shelf inside it, and
 * layer three a narrow sump. Emberlode is bedded into the far cut face and the
 * sump lip — the red blocks the camera is aimed at — with a few skyglass
 * accents around the rim.
 */
function carveQuarry() {
  const top = world.surfaceTopAt(18, 7) ?? 6;
  const cut = (id, fromX, toX, fromZ, toZ, y) => {
    for (let x = fromX; x <= toX; x += 1) {
      for (let z = fromZ; z <= toZ; z += 1) world.set(x, y, z, id);
    }
  };

  cut(AIR, 15, 20, 4, 9, top);
  cut(AIR, 16, 19, 5, 8, top - 1);
  cut(AIR, 17, 18, 6, 7, top - 2);
  // Clear the near rim too, so no block face sits against the camera lens.
  cut(AIR, 15, 20, 10, 12, top);

  // Emberlode in the exposed faces and the sump.
  world.set(16, top - 1, 5, 4);
  world.set(17, top - 2, 6, 4);
  world.set(18, top - 2, 7, 4);
  world.set(19, top - 1, 8, 4);
  world.set(20, top - 1, 5, 4);

  // Skyglass and clay trim on the rim, so the cut reads as worked ground.
  world.set(14, top, 6, 5);
  world.set(15, top, 5, 2);
  world.set(20, top, 9, 5);
  world.set(14, top, 9, 3);

  return top;
}

function resetWorldForStill() {
  world.resetCrystals();
  effects.reset();
  heroLamp.visible = false;
  heroAura.visible = false;
}

function stageStill() {
  if (!still) return;

  hud.hideLoading();
  document.body.classList.add('shot');
  state.frozen = true;
  state.readyFrames = 0;

  if (still === 'title') {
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

  if (still === 'mining') {
    stageMining();
    return;
  }
  if (still === 'flip') {
    stageFlip();
    return;
  }
  if (still === 'bridge') {
    stageBridge();
  }
}

/** Standing on the near rim of the quarry, looking down its cut faces. */
function stageMining() {
  sky.setPhase(0.44);
  state.timeLeft = 421;
  state.collected = 4;
  state.placed = 23;
  state.flips = 1;
  state.counts = { 1: 12, 2: 6, 3: 9, 4: 3, 5: 7, 6: 4, 7: 3, 8: 8 };
  state.selected = 3;
  hud.setSelected(3);
  heldBlock.material.color.setHex(BLOCKS[4].top);

  const top = carveQuarry();
  player.pos.set(18.4, top + 1.02, 13.6);
  player.vel.set(0, 0, 0);
  player.up = 1;
  player.yaw = 0.06;
  player.pitch = -0.32;
  player.onGround = true;
  player.syncAvatar();
  player.avatar.visible = false;
  heldRig.visible = true;

  // Clear the crystals that would sit between the camera and the quarry.
  [0, 1, 2, 4].forEach((index) => world.collectCrystal(world.crystals[index]));
  calmAllShards();
  world.flushDirty(600);

  // Aim at the emberlode bedded in the far face.
  aimOutline.visible = true;
  aimOutline.position.set(17.5, top - 1.5, 5.5);
  effects.blockBreak(17, top - 1, 5, 0x7d3524);
  hud.toast('+1 Emberlode', 'gain');

  camera.up.set(0, 1, 0);
  camera.fov = 68;
  camera.updateProjectionMatrix();
}

/**
 * The money shot: mid-flip above the low isle, the wanderer climbing a column
 * of shockwaves with the mirror isle behind. The camera sits close and low so
 * both the figure and the vortex stay large and centred.
 */
function stageFlip() {
  sky.setPhase(0.47);
  state.timeLeft = 286;
  state.collected = 7;
  state.placed = 41;
  state.flips = 3;
  state.counts = { 1: 6, 2: 3, 3: 7, 4: 1, 5: 6, 6: 3, 7: 2, 8: 7 };
  state.selected = 5;
  hud.setSelected(5);
  heldBlock.material.color.setHex(BLOCKS[6].top);
  [0, 1, 2, 3, 5, 7, 9].forEach((index) => world.collectCrystal(world.crystals[index]));

  player.pos.set(-19, 34, 9);
  player.vel.set(0, 4.2, 0);
  player.up = -1;
  player.yaw = 0.7;
  player.pitch = 0.15;
  player.onGround = false;
  player.syncAvatar();
  player.avatar.visible = true;
  heldRig.visible = false;

  // Three shards stay lit as depth markers; calmed so none of them blooms white.
  sky.calmShard(world.crystals[6], { halo: 2.8, tint: 0x8fd2e4, beam: 2.4, up: -11 });
  sky.calmShard(world.crystals[10], { halo: 2.6, tint: 0x8fd2e4, beam: 2.0, up: -11 });
  sky.calmShard(world.crystals[4], { halo: 2.4, tint: 0x8fd2e4, beam: 1.8 });
  world.flushDirty(600);

  state.roll = Math.PI;

  // A tight column: the newest burst at the feet, four older ones stepping down
  // toward the isle. Small scales keep each ring inside the frame.
  effects.flipBurst(player.pos.x, 31.2, player.pos.z, -1, 0.85);
  for (let step = 1; step <= 4; step += 1) {
    effects.flipBurst(
      player.pos.x - step * 0.25,
      31.2 - step * 1.9,
      player.pos.z - step * 0.2,
      -1,
      0.34,
    );
  }

  state.cine = {
    position: [-27.5, 26.0, 20.5],
    look: [-19, 33.4, 9],
    fov: 62,
    roll: 0.05,
  };
  lightTheHero(state.cine.position, 9);
  hud.flash('GRAVITY INVERTED — FALLING UP');
  document.getElementById('flash').classList.add('flare');
}

/** The skyglass stair from the low isle rim toward the last shard. */
function stageBridge() {
  sky.setPhase(0.53);
  state.timeLeft = 96;
  state.collected = 11;
  state.placed = 99;
  state.flips = 5;
  state.counts = { 1: 2, 2: 0, 3: 4, 4: 0, 5: 3, 6: 1, 7: 0, 8: 2 };
  state.selected = 4;
  hud.setSelected(4);
  heldBlock.material.color.setHex(BLOCKS[5].top);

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
  heldRig.visible = false;

  world.crystals.forEach((crystal, index) => {
    if (index !== 9) world.collectCrystal(crystal);
  });
  sky.calmShard(world.crystals[9], { halo: 5.2, tint: 0xbdf6ff, beam: 7, up: -11 });
  world.flushDirty(900);

  state.cine = {
    position: [2, 30, 30],
    look: [-2, 38, -8],
    fov: 78,
    roll: 0,
  };
  lightTheHero(state.cine.position);
  hud.toast('The last shard, one step above.', 'gain');
}

// ---- frame loop ------------------------------------------------------------------------

const clock = new THREE.Clock();
const orbitFocus = new THREE.Vector3();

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
  orbitFocus.set(0, 28, 0);
  camera.lookAt(orbitFocus);
  // Swing the isles to the open right of the title card.
  camera.rotateY(0.42);
  camera.rotateZ(Math.sin(t * 0.05) * 0.03);
  if (camera.fov !== 58) {
    camera.fov = 58;
    camera.updateProjectionMatrix();
  }
}

function tick() {
  const dt = Math.min(clock.getDelta(), 0.05);
  const simDt = still ? 1 / 60 : dt;
  state.frame += 1;
  if (still) window.__frameCount = state.frame;

  heldBlock.rotation.y += simDt * 0.6;
  heldRig.position.y = -0.4 + Math.sin(state.elapsed * 2.1) * 0.012;
  heldRig.visible = state.frozen
    ? still === 'mining'
    : state.phase === 'play' && player.up === 1;

  if (state.phase === 'title') {
    orbitTitle(simDt);
    world.updateCrystals(state.elapsed);
    effects.update(simDt);
    sky.update(simDt, camera.position);
    renderer.render(scene, camera);
    if (state.frame > 6) hud.hideLoading();
    if (still) {
      state.readyFrames += 1;
      if (state.readyFrames === 22) window.__shotReady = true;
    }
    return;
  }

  if (state.frozen) {
    state.elapsed += simDt;
    frameCamera(simDt);
    world.updateCrystals(state.elapsed);
    effects.update(simDt);
    sky.update(simDt, camera.position);
    world.flushDirty(64);
    hud.update(hudSnapshot(simDt));
    hud.drawMinimap(world, player, world.crystals, simDt);
    renderer.render(scene, camera);
    state.readyFrames += 1;
    if (state.readyFrames === 22) window.__shotReady = true;
    return;
  }

  if (state.phase === 'play') {
    player.step(simDt, keys);

    if (state.flipCooldown > 0) state.flipCooldown = Math.max(0, state.flipCooldown - simDt);
    state.flipSpin = Math.max(0, state.flipSpin - simDt * 1.6);
    state.elapsed += simDt;
    state.timeLeft -= simDt;
    state.sinceMine += simDt;
    state.sincePlace += simDt;

    if (buttons.mine && state.sinceMine > 0.17) mineAtAim();
    if (buttons.build && state.sincePlace > 0.19) placeAtAim();

    gatherCrystals();

    if (player.onGround && player.stride - state.stepMark > 2.1) {
      state.stepMark = player.stride;
      if (Math.hypot(player.vel.x, player.vel.z) > 1.5) audio.step();
    }

    // The twist: fall off the low isle and the void throws you up instead.
    if (player.up === 1 && player.pos.y < VOID_FLOOR && player.vel.y < 0) {
      flipGravity(true);
      hud.toast('You fell up. The mirror is reaching for you.', 'info');
    }

    if (state.timeLeft <= 0) {
      state.timeLeft = 0;
      endRun('fail', {
        kicker: 'TIME',
        title: 'THE ISLES DRIFTED APART',
        reason: 'Ten minutes gone. The two isles let go of each other and the crystals scatter into the dark.',
      });
    } else if (player.up === -1 && player.pos.y > VOID_CEILING) {
      endRun('fail', {
        kicker: 'THE VOID ABOVE',
        title: 'LOST TO THE OPEN SKY',
        reason: 'You rose past the mirror isle with nothing above to catch you. Press F next time.',
      });
    } else if (Math.hypot(player.pos.x, player.pos.z) > 96) {
      endRun('fail', {
        kicker: 'THE DRIFT',
        title: 'CARRIED PAST THE ISLES',
        reason: 'The wind took you beyond both isles. There is nothing out here but cloud.',
      });
    }
  }

  frameCamera(simDt);
  world.flushDirty(6);
  world.updateCrystals(state.elapsed);
  effects.update(simDt);
  sky.update(simDt, camera.position);
  updateAimOutline();

  if (state.phase === 'play') {
    state.sinceHud += simDt;
    if (state.sinceHud > 0.08) {
      state.sinceHud = 0;
      hud.update(hudSnapshot(0.08));
      hud.drawMinimap(world, player, world.crystals, 0.08);
    }
    audio.setAirborne(!player.onGround, simDt);
  }

  renderer.render(scene, camera);
}

stageStill();
hud.showScreen(still && still !== 'title' ? 'play' : 'title');
if (still) window.__stage = { state, player, camera, world, effects, sky, hud, scene, renderer };
renderer.setAnimationLoop(tick);
