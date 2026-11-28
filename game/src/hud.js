// Everything drawn over the game: the crystal counter, the clock, the island compass, the hotbar
// with what you have mined, the build score, a two-isle minimap, and the title, fail and win
// screens. All of it is plain DOM plus one 2D canvas.

import { BLOCKS, swatchCss } from './blocks.js';

const SPAN = 60; // world units the minimap shows across
const PAD = 10;

export class HUD {
  constructor() {
    const grab = (id) => document.getElementById(id);

    this.el = {
      hud: grab('hud'),
      crystalCount: grab('crystal-count'),
      timer: grab('timer'),
      islandName: grab('island-name'),
      compass: grab('compass'),
      compassDist: grab('compass-dist'),
      minimap: grab('minimap'),
      crosshair: grab('crosshair'),
      toast: grab('toast'),
      flipBanner: grab('flip-banner'),
      hotbar: grab('hotbar'),
      blockName: grab('block-name'),
      score: grab('score'),
      title: grab('title'),
      fail: grab('fail'),
      win: grab('win'),
      failKicker: grab('fail-kicker'),
      failTitle: grab('fail-title'),
      failReason: grab('fail-reason'),
      failCrystals: grab('fail-crystals'),
      failBuilt: grab('fail-built'),
      failTime: grab('fail-time'),
      winTime: grab('win-time'),
      winBuilt: grab('win-built'),
      winFlips: grab('win-flips'),
      loading: grab('loading'),
    };

    this.paint = this.el.minimap.getContext('2d');
    this.slots = [];
    this.counts = [];
    this.selected = -1;
    this.footprint = null;
    this.toastTimer = 0;
    this.bannerTimer = 0;

    this.fillHotbar();
  }

  /** Eight slots, one per solid material, filled from the palette at startup. */
  fillHotbar() {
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
      this.counts.push(count);
    }
  }

  setSelected(index) {
    if (this.selected === index) return;
    this.selected = index;
    this.slots.forEach((slot, i) => slot.classList.toggle('selected', i === index));
    this.el.blockName.textContent = BLOCKS[index + 1] ? BLOCKS[index + 1].name : '';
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

    const safe = Math.max(0, timeLeft);
    const minutes = Math.floor(safe / 60);
    const seconds = Math.floor(safe % 60);
    this.el.timer.textContent = `${minutes}:${String(seconds).padStart(2, '0')}`;
    this.el.timer.classList.toggle('urgent', timeLeft <= 60);

    this.el.islandName.textContent = gravityDir === 1 ? 'LOWER ISLE' : 'UPPER ISLE';
    this.el.islandName.style.color = gravityDir === 1 ? '' : '#f2a2bd';
    this.el.score.textContent = String(placed);
    this.el.crosshair.classList.toggle('hit', Boolean(aimHit));

    this.setSelected(selected);
    for (let i = 0; i < 8; i += 1) {
      const held = counts[i + 1] ?? 0;
      this.counts[i].textContent = String(held);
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

  flash(text = 'GRAVITY INVERTED') {
    const el = this.el.flipBanner;
    el.textContent = text;
    el.classList.add('show');
    window.clearTimeout(this.bannerTimer);
    this.bannerTimer = window.setTimeout(() => el.classList.remove('show'), 850);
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
   * Paint the isle footprint once into an offscreen canvas, then stamp it each frame and draw the
   * live layer: crystals still waiting, the player arrow and the north mark.
   */
  drawMinimap(world, player, crystals) {
    const canvas = this.el.minimap;
    const size = canvas.width;
    const scale = (size - PAD * 2) / SPAN;
    const screenX = (x) => size / 2 + x * scale;
    const screenZ = (z) => size / 2 + z * scale;

    if (!this.footprint || this.footprint.world !== world) {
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
        ctx.arc(size / 2, size / 2, (size / 2 - PAD) * (ring / 2.4), 0, Math.PI * 2);
        ctx.stroke();
      }

      const columns = Array.from(world.columns.keys());

      ctx.fillStyle = 'rgba(118, 168, 108, 0.42)';
      for (const column of columns) {
        const [x, z] = column.split(',').map(Number);
        ctx.fillRect(screenX(x) - 1.6, screenZ(z) - 1.6, 3.2, 3.2);
      }

      // Both isles share this footprint; the rim is traced so the edge is readable.
      ctx.fillStyle = 'rgba(190, 150, 240, 0.85)';
      for (const column of columns) {
        const [x, z] = column.split(',').map(Number);
        const rim =
          !world.columns.has(`${x + 2},${z}`) ||
          !world.columns.has(`${x - 2},${z}`) ||
          !world.columns.has(`${x},${z + 2}`) ||
          !world.columns.has(`${x},${z - 2}`);
        if (rim) ctx.fillRect(screenX(x) - 2, screenZ(z) - 2, 4, 4);
      }

      this.footprint = { world, canvas: base };
    }

    const ctx = this.paint;
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(this.footprint.canvas, 0, 0);

    for (const crystal of crystals) {
      if (crystal.collected) continue;

      const cx = screenX(crystal.x);
      const cz = screenZ(crystal.z);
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

    ctx.save();
    ctx.translate(screenX(player.pos.x), screenZ(player.pos.z));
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
