// ARUNIKA UPSIDE — entry point.
//
// The run: mine the lower island, press F to fall up onto its mirror, mine there too, and build
// across the sky with what you dug. Twelve sky crystals hang on both sides. The clock is ten
// minutes, and the void above and below is what ends a run early.
//
//   ?shot=start|play|flip|end   stage a still scene for a screenshot
//   ?seed=N                     rebuild the islands from another seed (default is fixed)

import * as THREE from 'three';
import { VoxelWorld, MIRROR_Y } from './world.js';
import { Player, PLAYER_HEIGHT } from './player.js';
import { AIR, BLOCKS, blockName } from './blocks.js';
import { Sky } from './sky.js';
import { Effects } from './effects.js';
import { HUD } from './hud.js';
import { AudioEngine } from './audio.js';

const DEFAULT_SEED = 20261128;
const ROUND_SECONDS = 600;
const VOID_LOW = -44;
const VOID_HIGH = 140;
const REACH = 5.2;
const TOTAL_CRYSTALS = 12;

const params = new URLSearchParams(window.location.search);
const shot = params.get('shot');
const seed = Number(params.get('seed')) || DEFAULT_SEED;

const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(shot ? 1 : Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.08, 420);
scene.add(camera);

const sky = new Sky(scene);
const effects = new Effects(scene);
const hud = new HUD();
const audio = new AudioEngine();

let world = new VoxelWorld(seed);
scene.add(world.group);
const player = new Player(world);

const state = {
  phase: 'title',
  elapsed: 0,
  timeLeft: ROUND_SECONDS,
  placed: 0,
  flips: 0,
  selected: 0,
  counts: { 1: 12, 6: 6, 5: 4, 8: 3 },
  frozen: Boolean(shot),
  lastMine: 0,
  lastPlace: 0,
  flipCooldown: 0,
  frame: 0,
  upSign: 1,
  lastHud: 0,
};

if (shot) document.body.classList.add('shot');

const input = { forward: false, back: false, left: false, right: false, jump: false, sprint: false };
const mouse = { left: false, right: false };

// Aim feedback: a wire box around the block under the crosshair, and the block in hand.
const highlight = new THREE.LineSegments(
  new THREE.EdgesGeometry(new THREE.BoxGeometry(1.004, 1.004, 1.004)),
  new THREE.LineBasicMaterial({ color: 0xeaffff, transparent: true, opacity: 0.85 }),
);
highlight.visible = false;
scene.add(highlight);

const heldBlock = new THREE.Mesh(
  new THREE.BoxGeometry(0.26, 0.26, 0.26),
  new THREE.MeshLambertMaterial({ color: BLOCKS[1].hex }),
);
heldBlock.position.set(0.5, -0.4, -1.1);
heldBlock.rotation.set(0.5, 0.7, 0.2);
heldBlock.scale.setScalar(0.62);
heldBlock.visible = false;
camera.add(heldBlock);

function resize() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

// ---------- run lifecycle ----------

function rebuildWorld() {
  scene.remove(world.group);
  world.group.traverse((child) => {
    if (child.geometry) child.geometry.dispose();
  });
  world = new VoxelWorld(seed);
  scene.add(world.group);
  player.world = world;
  player.respawn();
  effects.update(0.001);
}

function startGame({ pointer = true } = {}) {
  state.phase = 'play';
  state.elapsed = 0;
  state.timeLeft = ROUND_SECONDS;
  state.placed = 0;
  state.flips = 0;
  state.selected = 0;
  state.counts = { 1: 12, 6: 6, 5: 4, 8: 3 };
  state.upSign = 1;
  world.resetCrystals();
  player.respawn();
  hud.showScreen('play');
  heldBlock.visible = true;
  hud.setSelected(0);
  hud.toast('Mine the lower isle — then press F to fall up.');
  heldBlock.material.color.setHex(BLOCKS[1].hex);
  audio.startAmbience();
  audio.ui();
  if (pointer) canvas.requestPointerLock?.();
}

function endGame(kind, reason) {
  if (state.phase !== 'play') return;
  if (kind === 'win') {
    state.phase = 'win';
    heldBlock.visible = false;
    document.exitPointerLock?.();
    hud.showWin({ timeLeft: state.timeLeft, built: state.placed, flips: state.flips });
    audio.win();
    return;
  }
  state.phase = 'fail';
  heldBlock.visible = false;
  document.exitPointerLock?.();
  hud.showFail({
    kicker: reason.kicker,
    title: reason.title,
    reason: reason.text,
    crystals: TOTAL_CRYSTALS - world.remainingCrystals(),
    built: state.placed,
    survived: state.elapsed,
  });
  audio.fail();
}

// ---------- input ----------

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
  if (event.code === 'KeyF' && state.phase === 'play') {
    flipGravity();
    return;
  }
  if (event.code === 'KeyR' && state.phase !== 'title') {
    startGame({ pointer: false });
    return;
  }
  if (event.code.startsWith('Digit')) {
    const index = Number(event.code.slice(5)) - 1;
    if (index >= 0 && index < 8) selectSlot(index);
  }
});

window.addEventListener('keyup', (event) => {
  if (MOVE_KEYS[event.code]) input[MOVE_KEYS[event.code]] = false;
  if (event.code === 'Space') input.jump = false;
  if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') input.sprint = false;
});

function selectSlot(index) {
  state.selected = index;
  const block = BLOCKS[index + 1];
  heldBlock.material.color.setHex(block.top ?? block.hex);
  hud.setSelected(index);
  audio.ui();
}

window.addEventListener('mousemove', (event) => {
  if (document.pointerLockElement !== canvas) return;
  const sensitivity = 0.0023;
  player.yaw -= event.movementX * sensitivity;
  player.pitch -= event.movementY * sensitivity;
  player.pitch = Math.max(-1.52, Math.min(1.52, player.pitch));
});

canvas.addEventListener('mousedown', (event) => {
  if (state.phase !== 'play') return;
  if (document.pointerLockElement !== canvas && !shot) {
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

document.getElementById('start-button').addEventListener('click', () => startGame());
document.getElementById('retry-button').addEventListener('click', () => startGame());
document.getElementById('again-button').addEventListener('click', () => startGame());

// ---------- actions ----------

function flipGravity() {
  if (state.flipCooldown > 0) {
    hud.toast('The air is still settling.');
    return;
  }
  state.flipCooldown = 0.75;
  player.flip();
  state.flips += 1;
  state.upSign = player.gravityDir;
  const eye = player.eye;
  effects.flipBurst(eye.x, eye.y, eye.z, player.gravityDir);
  audio.flip();
  hud.flipFlash(player.gravityDir === -1 ? 'GRAVITY INVERTED — FALLING UP' : 'GRAVITY RESTORED');
}

function aim() {
  return world.raycast(camera.position, player.lookDirection, REACH);
}

function mineBlock() {
  if (state.phase !== 'play') return;
  const hit = aim();
  if (!hit) return;
  const id = world.get(hit.x, hit.y, hit.z);
  if (id === AIR) return;

  world.set(hit.x, hit.y, hit.z, AIR);
  state.counts[id] = (state.counts[id] ?? 0) + 1;
  effects.blockBreak(hit.x, hit.y, hit.z, BLOCKS[id].top ?? BLOCKS[id].hex);
  audio.mine(id);
  hud.toast(`+1 ${blockName(id)}`);
  state.lastMine = 0;
}

function placeBlock() {
  if (state.phase !== 'play') return;
  const hit = aim();
  if (!hit) return;

  const id = state.selected + 1;
  if ((state.counts[id] ?? 0) <= 0) {
    hud.toast(`No ${blockName(id)} left — mine more.`);
    audio.deny();
    return;
  }

  const x = hit.x + hit.normal[0];
  const y = hit.y + hit.normal[1];
  const z = hit.z + hit.normal[2];
  if (world.get(x, y, z) !== AIR) return;

  const half = 0.3;
  const insideSelf =
    x + 1 > player.pos.x - half && x < player.pos.x + half &&
    y + 1 > player.pos.y && y < player.pos.y + PLAYER_HEIGHT &&
    z + 1 > player.pos.z - half && z < player.pos.z + half;
  if (insideSelf) {
    hud.toast('Not inside yourself.');
    audio.deny();
    return;
  }

  world.set(x, y, z, id);
  state.counts[id] -= 1;
  state.placed += 1;
  effects.spawn(x + 0.5, y + 0.5, z + 0.5, BLOCKS[id].top ?? BLOCKS[id].hex, {
    count: 5, speed: 1.2, up: 0.2, life: 0.35, gravity: 0,
  });
  audio.place();
  state.lastPlace = 0;
}

function collectNearby() {
  if (state.phase !== 'play') return;
  const cx = player.pos.x;
  const cy = player.pos.y + PLAYER_HEIGHT / 2;
  const cz = player.pos.z;

  for (const crystal of world.crystals) {
    if (crystal.collected) continue;
    const dx = crystal.node.position.x - cx;
    const dy = crystal.node.position.y - cy;
    const dz = crystal.node.position.z - cz;
    if (dx * dx + dy * dy + dz * dz >= 2.3) continue;

    world.collectCrystal(crystal);
    const taken = TOTAL_CRYSTALS - world.remainingCrystals();
    effects.crystalBurst(crystal.node.position.x, crystal.node.position.y, crystal.node.position.z);
    audio.crystal(taken - 1);
    hud.toast(`Sky crystal ${taken}/${TOTAL_CRYSTALS}`);
    if (taken >= TOTAL_CRYSTALS) endGame('win', null);
  }
}

// ---------- screenshot staging ----------

function stageScene() {
  if (!shot) return;
  if (shot === 'start') {
    state.phase = 'title';
    hud.showScreen('title');
    return;
  }

  startGame({ pointer: false });
  state.frozen = true;
  hud.el.loading.classList.add('hidden');

  if (shot === 'play') {
    // A working face on the lower isle: a carved quarry, placed bricks, full HUD.
    player.pos.set(6.5, (world.surfaceTopAt(6, 4) ?? 3) + 1.02, 6.5);
    player.yaw = -2.35;
    player.pitch = -0.22;
    state.selected = 3;
    hud.setSelected(3);
    heldBlock.material.color.setHex(BLOCKS[4].hex);
    state.counts = { 1: 9, 2: 4, 3: 6, 4: 2, 5: 3, 6: 5, 7: 1, 8: 4 };
    state.placed = 17;
    state.timeLeft = 398;
    state.flips = 1;

    for (let i = 0; i < 5; i += 1) {
      const bx = 4 + i;
      const top = world.surfaceTopAt(bx, 4) ?? 3;
      world.set(bx, top, 4, AIR);
      world.set(bx, top - 1, 4, AIR);
    }
    for (let i = 0; i < 3; i += 1) world.set(4 + i, (world.surfaceTopAt(4 + i, 3) ?? 3) + 1, 3, 8);
    world.collectCrystal(world.crystals[0]);
    world.collectCrystal(world.crystals[1]);
    world.collectCrystal(world.crystals[4]);
    world.flushDirty(64);
  }

  if (shot === 'flip') {
    // The twist caught mid-fall: gravity up, the player rising between the islands.
    player.pos.set(-9.0, 30.0, 14.0);
    player.vel.set(0, -6, 0);
    player.gravityDir = -1;
    state.upSign = -1;
    player.yaw = 0.75;
    player.pitch = -0.55;
    state.selected = 5;
    hud.setSelected(5);
    heldBlock.material.color.setHex(BLOCKS[6].hex);
    state.counts = { 1: 7, 2: 2, 3: 3, 4: 1, 5: 6, 6: 4, 7: 0, 8: 5 };
    state.placed = 26;
    state.timeLeft = 301;
    state.flips = 3;
    for (let i = 0; i < 4; i += 1) world.collectCrystal(world.crystals[i]);
    world.collectCrystal(world.crystals[5]);
    world.collectCrystal(world.crystals[8]);
    world.flushDirty(64);
    hud.flipFlash('GRAVITY INVERTED — FALLING UP');
  }

  if (shot === 'end') {
    // Eleven taken; a player-built skyglass bridge runs out to the last crystal.
    const target = world.crystals[8];
    const y = Math.floor(target.baseY + 1.0);
    const startX = target.x - 6;
    for (let i = 0; i < 6; i += 1) {
      const bx = Math.floor(startX + i);
      const bz = Math.floor(target.z);
      world.set(bx, y, bz, i % 2 === 0 ? 8 : 5);
      if (i < 4) world.set(bx, y + 1, bz, 5);
    }
    world.flushDirty(64);

    // Stand beneath the bridge, hanging from it, and look along it to the last crystal.
    player.pos.set(target.x - 5.5, y - 1.7, target.z + 2.5);
    player.gravityDir = -1;
    state.upSign = -1;
    player.vel.set(0, 0, 0);
    player.yaw = -1.1;
    player.pitch = 0.06;
    state.selected = 2;
    hud.setSelected(2);
    heldBlock.material.color.setHex(BLOCKS[3].hex);
    state.counts = { 1: 3, 2: 0, 3: 8, 4: 0, 5: 2, 6: 1, 7: 0, 8: 0 };
    state.placed = 43;
    state.timeLeft = 76;
    state.flips = 5;
    world.crystals.forEach((crystal, index) => {
      if (index !== 8) world.collectCrystal(crystal);
    });
  }
}

// ---------- frame loop ----------

const clock = new THREE.Clock();
const lookTarget = new THREE.Vector3();

function updateCamera(dt) {
  const eye = player.eye;
  const sway = player.onGround ? Math.sin(player.bob * 2.2) * 0.035 : 0;
  camera.position.set(eye.x, eye.y + sway, eye.z);

  // The camera's up vector eases across zero when gravity flips, so the world rolls over.
  state.upSign += (player.gravityDir - state.upSign) * Math.min(1, dt * 9);
  camera.up.set(0, state.upSign, 0);

  lookTarget.copy(player.lookDirection);
  camera.lookAt(eye.x + lookTarget.x, eye.y + lookTarget.y, eye.z + lookTarget.z);
}

function updateAim() {
  const hit = state.phase === 'play' ? aim() : null;
  if (hit) {
    highlight.visible = true;
    highlight.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
  } else {
    highlight.visible = false;
  }
  return hit;
}

function updateCompass() {
  let nearest = null;
  let best = Infinity;
  const eyeY = player.pos.y + PLAYER_HEIGHT / 2;

  for (const crystal of world.crystals) {
    if (crystal.collected) continue;
    const dx = crystal.node.position.x - player.pos.x;
    const dy = crystal.node.position.y - eyeY;
    const dz = crystal.node.position.z - player.pos.z;
    const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (distance < best) {
      best = distance;
      nearest = { dx, dz, distance };
    }
  }

  if (nearest) hud.setCompass(Math.atan2(nearest.dx, -nearest.dz) + player.yaw, nearest.distance);
  else hud.setCompass(0, 0);
}

function tick() {
  const dt = Math.min(clock.getDelta(), 0.05);
  state.frame += 1;
  const playing = state.phase === 'play';

  if (state.phase === 'title') {
    // A slow orbit wide enough to hold both islands in frame.
    const orbit = state.elapsed * 0.055;
    camera.position.set(Math.cos(orbit) * 76, 43 + Math.sin(orbit * 0.7) * 5, Math.sin(orbit) * 76);
    camera.up.set(0, 1, 0);
    camera.lookAt(0, 23, 0);
    state.elapsed += dt;
  } else if (shot && state.frozen) {
    // A staged still: hold the pose and let the sky and crystals breathe.
    if (shot === 'start') {
      const orbit = state.elapsed * 0.02;
      camera.position.set(Math.cos(orbit) * 74, 42, Math.sin(orbit) * 74);
      camera.up.set(0, 1, 0);
      camera.lookAt(0, 23, 0);
      state.elapsed += dt;
    } else {
      updateCamera(dt);
    }
  } else if (playing) {
    player.step(dt, input);
    updateCamera(dt);

    state.flipCooldown = Math.max(0, state.flipCooldown - dt);
    state.lastMine += dt;
    state.lastPlace += dt;
    state.timeLeft -= dt;
    state.elapsed += dt;

    if (mouse.left && state.lastMine > 0.18) mineBlock();
    if (mouse.right && state.lastPlace > 0.2) placeBlock();

    collectNearby();

    if (state.timeLeft <= 0) {
      state.timeLeft = 0;
      endGame('fail', {
        kicker: 'TIME',
        title: 'THE ISLES DRIFTED APART',
        text: 'Ten minutes gone, and the sky let go of both islands. The crystals scatter back into the dark.',
      });
    } else if (player.pos.y < VOID_LOW) {
      endGame('fail', {
        kicker: 'THE VOID BELOW',
        title: 'LOST TO THE VOID',
        text: 'You fell past the lower isle with nowhere left to flip. The sky below has no floor.',
      });
    } else if (player.pos.y > VOID_HIGH) {
      endGame('fail', {
        kicker: 'THE VOID ABOVE',
        title: 'LOST TO THE VOID',
        text: 'You rose past the mirror isle and kept climbing. The sky above has no ceiling.',
      });
    }
  }

  if (state.phase === 'play' || shot) {
    world.flushDirty(6);
    world.updateCrystals(state.elapsed);
    effects.update(dt);
    sky.update(dt, camera.position, state.phase !== 'play' || state.frozen);
    updateAim();

    if (state.phase === 'play') {
      updateCompass();
      state.lastHud += dt;
      if (state.lastHud > 0.1 || shot) {
        state.lastHud = 0;
        hud.update({
          crystals: TOTAL_CRYSTALS - world.remainingCrystals(),
          total: TOTAL_CRYSTALS,
          timeLeft: state.timeLeft,
          placed: state.placed,
          island: player.pos.y > MIRROR_Y / 2 ? 'upper' : 'lower',
          gravityDir: player.gravityDir,
          selected: state.selected,
          counts: state.counts,
          aimHit: highlight.visible,
        });
        hud.drawMinimap(world, player, world.crystals);
      }
    }
  } else {
    world.updateCrystals(state.elapsed);
    effects.update(dt);
    sky.update(dt, camera.position, true);
  }

  heldBlock.position.y = -0.34 + Math.sin(state.elapsed * 2.1) * 0.008;
  renderer.render(scene, camera);

  if (shot && state.frame === 4) window.__shotReady = true;
}

window.__shotReady = false;
renderer.setAnimationLoop(tick);
stageScene();
hud.showScreen(shot && shot !== 'start' ? 'play' : 'title');
