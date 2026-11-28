// The interface: crystal count, drift clock, gravity state, compass, both-isle scan, hotbar, score.
//
// Everything is DOM except the minimap, a small canvas. The two isle footprints are baked once into
// offscreen canvases when the world is built, then blitted each update with live crystals,
// structures and the wanderer drawn on top.

import { BLOCKS, HOTBAR } from './blocks.js';

const MAP_HALF = 30;
const DISC = 40;
const MAP_W = 204;
const MAP_H = 138;

const el = (id) => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing HUD element #${id}`);
  return node;
};

const hex = (value) => `#${value.toString(16).padStart(6, '0')}`;

function rounded(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export class HUD {
  constructor() {
    this.el = {
      hud: el('hud'),
      title: el('title'),
      fail: el('fail'),
      win: el('win'),
      loading: el('loading'),
      crystals: el('crystal-count'),
      pips: el('crystal-pips'),
      timer: el('timer'),
      timerBar: el('timer-bar'),
      dayphase: el('day-phase'),
      gravity: el('gravity-label'),
      gravityArrow: el('gravity-arrow'),
      gravityRow: el('gravity-row'),
      gauge: el('gravity-gauge'),
      island: el('island-name'),
      compass: el('compass-needle'),
      compassDistance: el('compass-dist'),
      compassName: el('compass-name'),
      hotbar: el('hotbar'),
      blockName: el('block-name'),
      blockBlurb: el('block-blurb'),
      score: el('score'),
      built: el('built'),
      flips: el('flips'),
      toast: el('toast'),
      banner: el('flip-banner'),
      flash: el('flash'),
      crosshair: el('crosshair'),
      minimap: el('minimap'),
      mapLow: el('map-low-count'),
      mapHigh: el('map-high-count'),
      mapPlayer: el('map-player'),
      failKicker: el('fail-kicker'),
      failTitle: el('fail-title'),
      failReason: el('fail-reason'),
      failCrystals: el('fail-crystals'),
      failBuilt: el('fail-built'),
      failTime: el('fail-time'),
      failScore: el('fail-score'),
      winTime: el('win-time'),
      winBuilt: el('win-built'),
      winFlips: el('win-flips'),
      winScore: el('win-score'),
    };

    this.slots = [];
    this.buildSlots();
    this.buildPips();

    this.mapCtx = this.el.minimap.getContext('2d');
    this.mapCtx.setTransform(2, 0, 0, 2, 0, 0);
    this.mapLow = null;
    this.mapHigh = null;
    this.pulse = 0;
    this.toastTime = 0;
    this.bannerTime = 0;
  }

  buildSlots() {
    this.el.hotbar.innerHTML = '';
    HOTBAR.forEach((id, index) => {
      const def = BLOCKS[id];
      const slot = document.createElement('button');
      slot.type = 'button';
      slot.className = 'slot';
      slot.dataset.index = String(index);
      slot.innerHTML = `
        <span class="slot-key">${index + 1}</span>
        <span class="slot-swatch" style="--top:${hex(def.top)};--side:${hex(def.side)};--edge:${hex(def.accent)}"></span>
        <span class="slot-count">0</span>
      `;
      this.el.hotbar.appendChild(slot);
      this.slots.push({ node: slot, count: slot.querySelector('.slot-count') });
    });
  }

  buildPips() {
    this.el.pips.innerHTML = '';
    this.pips = [];
    for (let i = 0; i < 12; i += 1) {
      const pip = document.createElement('i');
      this.el.pips.appendChild(pip);
      this.pips.push(pip);
    }
  }

  setSelected(index) {
    this.slots.forEach((slot, i) => slot.node.classList.toggle('selected', i === index));
    const def = BLOCKS[HOTBAR[index]];
    this.el.blockName.textContent = def.name;
    this.el.blockBlurb.textContent = def.blurb;
  }

  showScreen(name) {
    this.el.title.classList.toggle('hidden', name !== 'title');
    this.el.fail.classList.toggle('hidden', name !== 'fail');
    this.el.win.classList.toggle('hidden', name !== 'win');
    this.el.hud.classList.toggle('hidden', name !== 'play');
  }

  hideLoading() {
    this.el.loading.classList.add('hidden');
  }

  toast(text, tone = 'info') {
    const node = this.el.toast;
    node.textContent = text;
    node.dataset.tone = tone;
    node.classList.remove('show');
    void node.offsetWidth;
    node.classList.add('show');
    this.toastTime = 2.8;
  }

  /** The big centre banner, plus the full-screen flare that goes with it. */
  flash(text, variant = 'flip') {
    const node = this.el.banner;
    node.textContent = text;
    node.dataset.variant = variant;
    node.classList.remove('show');
    void node.offsetWidth;
    node.classList.add('show');
    this.el.flash.classList.remove('burst');
    void this.el.flash.offsetWidth;
    this.el.flash.classList.add('burst');
    this.bannerTime = 1.7;
  }

  buildMap(world) {
    const size = 140;
    const bake = (low) => {
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      for (const key of world.columns.keys()) {
        const [x, z] = key.split(',').map(Number);
        const px = ((x + MAP_HALF) / (MAP_HALF * 2)) * size;
        const py = ((z + MAP_HALF) / (MAP_HALF * 2)) * size;
        const top = world.surfaceTopAt(x, z) ?? 6;
        const near = 0.78 + Math.min(0.42, top / 24);
        if (low) {
          const lake = Math.hypot(x - world.pool.x, z - world.pool.z) < world.pool.r - 0.5;
          if (lake) {
            ctx.fillStyle = 'rgba(79,196,214,0.96)';
          } else {
            const grit = ((x * 7 + z * 13) % 5) / 40;
            ctx.fillStyle = `rgba(${Math.round(112 * near)}, ${Math.round(186 * near)}, ${Math.round(86 * near + grit * 255)}, 0.97)`;
          }
        } else {
          const glow = ((x * 5 - z * 3) % 7) / 50;
          ctx.fillStyle = `rgba(${Math.round(76 * near)}, ${Math.round(88 * near)}, ${Math.round(170 * near + glow * 255)}, 0.97)`;
        }
        ctx.fillRect(px, py, 2, 2);
      }
      return canvas;
    };
    this.mapLow = bake(true);
    this.mapHigh = bake(false);
  }

  update(state) {
    const { crystals, total, timeLeft, placed, flips, score, up, selected, counts, nearest, yaw } = state;

    this.el.crystals.innerHTML = `${crystals}<span>/${total}</span>`;
    this.pips.forEach((pip, i) => pip.classList.toggle('lit', i < crystals));

    const seconds = Math.max(0, Math.ceil(timeLeft));
    this.el.timer.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    this.el.timer.classList.toggle('urgent', seconds <= 60);
    this.el.timerBar.style.transform = `scaleX(${Math.max(0, Math.min(1, timeLeft / 600))})`;

    const phase = state.phase ?? 0.3;
    this.el.dayphase.textContent = phase < 0.12 || phase > 0.88 ? 'NIGHT'
      : phase < 0.22 ? 'DAWN' : phase < 0.7 ? 'DAY' : 'DUSK';

    this.el.gravity.textContent = up === 1 ? 'DOWN' : 'UP';
    this.el.gravityArrow.textContent = up === 1 ? '▼' : '▲';
    this.el.gravityRow.classList.toggle('inverted', up === -1);
    this.el.island.textContent = up === 1 ? 'LOW ISLE' : 'MIRROR ISLE';
    this.el.gauge.classList.toggle('flipped', up === -1);

    this.el.score.textContent = String(score);
    this.el.built.textContent = String(placed);
    this.el.flips.textContent = String(flips);

    this.slots.forEach((slot, i) => {
      const id = HOTBAR[i];
      const count = counts[id] ?? 0;
      slot.count.textContent = String(count);
      slot.node.classList.toggle('empty', count <= 0);
      slot.node.classList.toggle('selected', i === selected);
    });

    if (nearest) {
      const bearing = Math.atan2(nearest.dx, -nearest.dz) + yaw;
      this.el.compass.style.transform = `rotate(${bearing}rad)`;
      this.el.compassDistance.textContent = `${Math.round(nearest.distance)}m`;
      this.el.compassDistance.dataset.up = nearest.dy > 2 ? 'above' : nearest.dy < -2 ? 'below' : 'level';
      this.el.compassName.textContent = nearest.label ?? 'SHARD';
    } else {
      this.el.compassDistance.textContent = '—';
      this.el.compassDistance.dataset.up = 'level';
      this.el.compassName.textContent = 'ALL FOUND';
    }

    this.el.crosshair.classList.toggle('aiming', Boolean(state.aiming));

    if (this.toastTime > 0) {
      this.toastTime -= state.dt ?? 0;
      if (this.toastTime <= 0) this.el.toast.classList.remove('show');
    }
    if (this.bannerTime > 0) {
      this.bannerTime -= state.dt ?? 0;
      if (this.bannerTime <= 0) {
        this.el.banner.classList.remove('show');
        this.el.flash.classList.remove('burst');
      }
    }
  }

  drawMinimap(world, player, crystals, dt) {
    const ctx = this.mapCtx;
    this.pulse += dt * 2.6;

    ctx.clearRect(0, 0, MAP_W, MAP_H);
    ctx.fillStyle = 'rgba(7,15,30,0.74)';
    rounded(ctx, 0, 0, MAP_W, MAP_H, 10);
    ctx.fill();

    const discs = [
      { cx: 53, cy: 59, image: this.mapLow, side: 'low', rim: 'rgba(146,232,168,0.6)', label: 'LOW ISLE' },
      { cx: 151, cy: 59, image: this.mapHigh, side: 'high', rim: 'rgba(150,186,255,0.62)', label: 'MIRROR' },
    ];

    for (const disc of discs) {
      const here = (disc.side === 'low' && player.up === 1) || (disc.side === 'high' && player.up === -1);

      ctx.save();
      ctx.beginPath();
      ctx.arc(disc.cx, disc.cy, DISC, 0, Math.PI * 2);
      ctx.clip();

      const base = ctx.createRadialGradient(disc.cx, disc.cy, 3, disc.cx, disc.cy, DISC);
      base.addColorStop(0, 'rgba(24,44,72,0.9)');
      base.addColorStop(1, 'rgba(5,11,22,0.95)');
      ctx.fillStyle = base;
      ctx.fillRect(disc.cx - DISC, disc.cy - DISC, DISC * 2, DISC * 2);

      if (disc.image) {
        ctx.globalAlpha = here ? 0.95 : 0.55;
        ctx.drawImage(disc.image, disc.cx - DISC, disc.cy - DISC, DISC * 2, DISC * 2);
        ctx.globalAlpha = 1;
      }

      ctx.strokeStyle = 'rgba(185,226,255,0.08)';
      ctx.lineWidth = 0.8;
      for (let i = -2; i <= 2; i += 1) {
        const off = (i / 5) * DISC;
        ctx.beginPath();
        ctx.moveTo(disc.cx - DISC, disc.cy + off);
        ctx.lineTo(disc.cx + DISC, disc.cy + off);
        ctx.moveTo(disc.cx + off, disc.cy - DISC);
        ctx.lineTo(disc.cx + off, disc.cy + DISC);
        ctx.stroke();
      }

      const marks = disc.side === 'low'
        ? [world.anchors.arch, world.anchors.tower, world.anchors.shrine, world.anchors.dock]
        : [world.anchors.highShrine, world.anchors.spire];
      for (const mark of marks) {
        if (!mark) continue;
        const mx = disc.cx + (mark.x / MAP_HALF) * DISC;
        const my = disc.cy + (mark.z / MAP_HALF) * DISC;
        ctx.save();
        ctx.translate(mx, my);
        ctx.rotate(Math.PI / 4);
        ctx.fillStyle = 'rgba(226,244,255,0.45)';
        ctx.fillRect(-1.6, -1.6, 3.2, 3.2);
        ctx.restore();
      }

      crystals.forEach((crystal, index) => {
        if (crystal.collected) return;
        const onDisc = disc.side === 'low' ? crystal.side !== 'high' : crystal.side === 'high';
        if (!onDisc) return;
        const cx = disc.cx + (crystal.x / MAP_HALF) * DISC;
        const cy = disc.cy + (crystal.z / MAP_HALF) * DISC;
        const r = 1.9 + Math.sin(this.pulse + index) * 0.7;
        ctx.fillStyle = 'rgba(150,240,255,0.2)';
        ctx.beginPath();
        ctx.arc(cx, cy, r + 2.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#c9faff';
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
      });

      if (here) {
        const cx = disc.cx + (player.pos.x / MAP_HALF) * DISC;
        const cy = disc.cy + (player.pos.z / MAP_HALF) * DISC;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(-player.yaw + Math.PI);
        ctx.fillStyle = '#fff5d6';
        ctx.beginPath();
        ctx.moveTo(0, -4.6);
        ctx.lineTo(3, 3.4);
        ctx.lineTo(0, 1.8);
        ctx.lineTo(-3, 3.4);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      ctx.restore();

      ctx.strokeStyle = here ? disc.rim : 'rgba(150,200,240,0.22)';
      ctx.lineWidth = here ? 1.3 : 0.9;
      ctx.beginPath();
      ctx.arc(disc.cx, disc.cy, DISC, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = here ? 'rgba(232,248,255,0.92)' : 'rgba(196,224,246,0.55)';
      ctx.font = '600 7px ui-monospace, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(disc.label, disc.cx, 112);
      ctx.fillStyle = 'rgba(170,214,246,0.42)';
      ctx.font = '500 6px ui-monospace, Menlo, monospace';
      ctx.fillText(disc.side === 'low' ? 'SURFACE' : 'INVERTED', disc.cx, 122);
    }

    const lowLeft = crystals.filter((c) => !c.collected && c.side !== 'high').length;
    const highLeft = crystals.filter((c) => !c.collected && c.side === 'high').length;
    this.el.mapLow.textContent = String(lowLeft);
    this.el.mapHigh.textContent = String(highLeft);
    this.el.mapPlayer.textContent = player.up === 1 ? 'LOWER' : 'UPPER';
    this.el.mapPlayer.dataset.side = player.up === 1 ? 'low' : 'high';
  }

  showFail({ kicker, title, reason, crystals, total, built, survived, score }) {
    this.el.failKicker.textContent = kicker;
    this.el.failTitle.textContent = title;
    this.el.failReason.textContent = reason;
    this.el.failCrystals.textContent = `${crystals}/${total}`;
    this.el.failBuilt.textContent = String(built);
    const m = Math.floor(survived / 60);
    const s = Math.floor(survived % 60);
    this.el.failTime.textContent = `${m}:${String(s).padStart(2, '0')}`;
    this.el.failScore.textContent = String(score);
    this.showScreen('fail');
  }

  showWin({ timeLeft, built, flips, score }) {
    const m = Math.floor(timeLeft / 60);
    const s = Math.floor(timeLeft % 60);
    this.el.winTime.textContent = `${m}:${String(s).padStart(2, '0')}`;
    this.el.winBuilt.textContent = String(built);
    this.el.winFlips.textContent = String(flips);
    this.el.winScore.textContent = String(score);
    this.showScreen('win');
  }
}
