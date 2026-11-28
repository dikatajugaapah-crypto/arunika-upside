// Everything drawn over the game: the crystal counter, the clock, the island compass, the hotbar
// with what you have mined, the build score, a two-island minimap, and the title, fail and win
// screens. All of it is plain DOM and one 2D canvas.

import { BLOCKS, swatchCss } from './blocks.js';

const MINIMAP_SPAN = 60; // world units the minimap shows across
const MINIMAP_PAD = 10;

export class HUD {
  constructor() {
    const byId = (name) => document.getElementById(name);
    this.el = {
      hud: byId('hud'),
      crystalCount: byId('crystal-count'),
      timer: byId('timer'),
      islandName: byId('island-name'),
      compass: byId('compass'),
      compassDist: byId('compass-dist'),
      minimap: byId('minimap'),
      crosshair: byId('crosshair'),
      toast: byId('toast'),
      flipBanner: byId('flip-banner'),
      hotbar: byId('hotbar'),
      blockName: byId('block-name'),
      score: byId('score'),
      title: byId('title'),
      fail: byId('fail'),
      win: byId('win'),
      failTitle: byId('fail-title'),
      failKicker: byId('fail-kicker'),
      failReason: byId('fail-reason'),
      failCrystals: byId('fail-crystals'),
      failBuilt: byId('fail-built'),
      failTime: byId('fail-time'),
      winTime: byId('win-time'),
      winBuilt: byId('win-built'),
      winFlips: byId('win-flips'),
      loading: byId('loading'),
    };

    this.ctx = this.el.minimap.getContext('2d');
    this.slots = [];
    this.countEls = [];
    this.selected = -1;
    this.terrainCache = null;
    this.toastTimer = 0;
    this.flipTimer = 0;
    this.buildHotbar();
  }

  /** Eight slots, one for each solid material, filled from the palette at startup. */
  buildHotbar() {
    for (let index = 0; index < 8; index += 1) {
      const block = BLOCKS[index + 1];
      const slot = document.createElement('div');
      slot.className = 'slot';

      const cube = document.createElement('span');
      cube.className = 'cube';
      cube.style.background = `linear-gradient(155deg, ${swatchCss(block.id)}, rgba(10, 14, 24, 0.35))`;

      const number = document.createElement('span');
      number.className = 'num';
      number.textContent = String(index + 1);

      const count = document.createElement('span');
      count.className = 'count';
      count.textContent = '0';

      slot.append(cube, number, count);
      slot.dataset.id = String(block.id);
      this.el.hotbar.append(slot);
      this.slots.push(slot);
      this.countEls.push(count);
    }
  }

  setSelected(index) {
    if (this.selected === index) return;
    this.selected = index;
    this.slots.forEach((slot, i) => slot.classList.toggle('selected', i === index));
    this.el.blockName.textContent = BLOCKS[index + 1]?.name ?? '';
  }

  showScreen(name) {
    this.el.title.classList.toggle('hidden', name !== 'title');
    this.el.fail.classList.toggle('hidden', name !== 'fail');
    this.el.win.classList.toggle('hidden', name !== 'win');
    this.el.hud.classList.toggle('hidden', name !== 'play');
    this.el.loading.classList.add('hidden');
  }

  update(state) {
    const { crystals, total, timeLeft, placed, gravityDir, selected, counts, aimHit } = state;

    this.el.crystalCount.textContent = `${crystals}/${total}`;

    const minutes = Math.floor(Math.max(0, timeLeft) / 60);
    const seconds = Math.floor(Math.max(0, timeLeft) % 60);
    this.el.timer.textContent = `${minutes}:${String(seconds).padStart(2, '0')}`;
    this.el.timer.classList.toggle('urgent', timeLeft <= 60);

    this.el.islandName.textContent = gravityDir === 1 ? 'LOWER ISLE' : 'UPPER ISLE';
    this.el.islandName.style.color = gravityDir === 1 ? '' : '#f2a2bd';
    this.el.score.textContent = String(placed);
    this.el.crosshair.classList.toggle('hit', Boolean(aimHit));

    this.setSelected(selected);
    for (let i = 0; i < 8; i += 1) {
      const held = counts[i + 1] ?? 0;
      this.countEls[i].textContent = String(held);
      this.slots[i].classList.toggle('empty', held === 0);
    }
  }

  setCompass(angleRadians, distance) {
    const degrees = (angleRadians * 180) / Math.PI;
    this.el.compass.style.transform = `rotate(${degrees.toFixed(1)}deg)`;
    this.el.compassDist.textContent = distance > 0 ? `${Math.round(distance)}m` : '--';
  }

  toast(message) {
    const el = this.el.toast;
    el.textContent = message;
    el.classList.add('show');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => el.classList.remove('show'), 1700);
  }

  flipFlash(text = 'GRAVITY INVERTED') {
    const el = this.el.flipBanner;
    el.textContent = text;
    el.classList.add('show');
    window.clearTimeout(this.flipTimer);
    this.flipTimer = window.setTimeout(() => el.classList.remove('show'), 850);
  }

  showFail({ title, kicker, reason, crystals, built, survived }) {
    this.el.failTitle.textContent = title;
    this.el.failKicker.textContent = kicker;
    this.el.failReason.textContent = reason;
    this.el.failCrystals.textContent = `${crystals}/12`;
    this.el.failBuilt.textContent = String(built);
    this.el.failTime.textContent = formatClock(survived);
    this.showScreen('fail');
  }

  showWin({ timeLeft, built, flips }) {
    this.el.winTime.textContent = formatClock(timeLeft);
    this.el.winBuilt.textContent = String(built);
    this.el.winFlips.textContent = String(flips);
    this.showScreen('win');
  }

  /**
   * Paint the isle footprint once into an offscreen canvas, then each frame stamp it and draw the
   * live layer: uncollected crystals, the player arrow and the compass letter.
   */
  drawMinimap(world, player, crystals) {
    const canvas = this.el.minimap;
    const size = canvas.width;
    const scale = (size - MINIMAP_PAD * 2) / MINIMAP_SPAN;
    const sx = (x) => size / 2 + x * scale;
    const sz = (z) => size / 2 + z * scale;

    if (!this.terrainCache || this.terrainCache.world !== world) {
      const base = document.createElement('canvas');
      base.width = size;
      base.height = size;
      const ctx = base.getContext('2d');

      ctx.fillStyle = 'rgba(7, 12, 24, 0.65)';
      ctx.fillRect(0, 0, size, size);

      ctx.strokeStyle = 'rgba(120, 160, 190, 0.16)';
      ctx.lineWidth = 1;
      for (let ring = 1; ring <= 2; ring += 1) {
        ctx.beginPath();
        ctx.arc(size / 2, size / 2, (size / 2 - MINIMAP_PAD) * (ring / 2.4), 0, Math.PI * 2);
        ctx.stroke();
      }

      const columns = Array.from(world.columns.keys());
      ctx.fillStyle = 'rgba(118, 168, 108, 0.42)';
      for (const key of columns) {
        const [x, z] = key.split(',').map(Number);
        ctx.fillRect(sx(x) - 1.6, sz(z) - 1.6, 3.2, 3.2);
      }

      // Both islands share this footprint; the rim is traced so a player can read the edge.
      ctx.fillStyle = 'rgba(190, 150, 240, 0.85)';
      for (const key of columns) {
        const [x, z] = key.split(',').map(Number);
        const onRim =
          !world.columns.has(`${x + 2},${z}`) ||
          !world.columns.has(`${x - 2},${z}`) ||
          !world.columns.has(`${x},${z + 2}`) ||
          !world.columns.has(`${x},${z - 2}`);
        if (onRim) ctx.fillRect(sx(x) - 2, sz(z) - 2, 4, 4);
      }

      this.terrainCache = { world, canvas: base };
    }

    const ctx = this.ctx;
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(this.terrainCache.canvas, 0, 0);

    // Crystals: little diamonds, glowing while they wait to be taken.
    for (const crystal of crystals) {
      if (crystal.collected) continue;
      const cx = sx(crystal.x);
      const cz = sz(crystal.z);
      ctx.fillStyle = '#bdf9ff';
      ctx.shadowColor = '#8fe6ef';
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.moveTo(cx, cz - 3.2);
      ctx.lineTo(cx + 2.6, cz);
      ctx.lineTo(cx, cz + 3.2);
      ctx.lineTo(cx - 2.6, cz);
      ctx.closePath();
      ctx.fill();
      ctx.shadowBlur = 0;
    }

    // The player, as an arrow pointing where the camera looks.
    ctx.save();
    ctx.translate(sx(player.pos.x), sz(player.pos.z));
    ctx.rotate(-player.yaw);
    ctx.fillStyle = player.gravityDir === 1 ? '#b8f2c9' : '#f2a2bd';
    ctx.beginPath();
    ctx.moveTo(0, -5.5);
    ctx.lineTo(4, 4.5);
    ctx.lineTo(0, 2.4);
    ctx.lineTo(-4, 4.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = 'rgba(190, 220, 235, 0.6)';
    ctx.font = '9px monospace';
    ctx.fillText('N', size / 2 - 3, 11);
  }
}

export function formatClock(seconds) {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}
