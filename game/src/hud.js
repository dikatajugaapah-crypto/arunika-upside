// ARUNIKA UPSIDE — live instruments.
//
// The HTML owns the layout; this module owns the numbers inside it and the
// small canvas scan in the corner. The scan has two circular windows, one for
// each island: their terrain is baked once into offscreen tiles, then every
// frame the module blits those tiles, sprinkles the remaining crystals, marks
// the landmarks and finally drops the wanderer in with a heading arrow.

import { BLOCKS, HOTBAR } from './blocks.js';

const CRYSTAL_TOTAL = 12;
const SCAN_HALF = 30;        // world units from centre to scan rim
const SCAN_R = 40;           // canvas pixels of a scan disc
const CANVAS_W = 204;
const CANVAS_H = 138;
const TILE = 140;

const $ = (id) => {
  const found = document.getElementById(id);
  if (!found) throw new Error(`HUD markup is missing #${id}`);
  return found;
};

const cssHex = (n) => `#${(n >>> 0).toString(16).padStart(6, '0')}`;

const pad2 = (n) => String(n).padStart(2, '0');

/** mm:ss from a second count. */
function clockText(seconds) {
  const safe = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(safe / 60)}:${pad2(safe % 60)}`;
}

/** Rounded-rectangle path; the scan frame and toast face both want one. */
function roundRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

/** The four compass faces and the day clock share this vocabulary. */
function daySegment(phase) {
  if (phase < 0.1 || phase >= 0.9) return 'NIGHT';
  if (phase < 0.2) return 'DAWN';
  if (phase < 0.46) return 'MORNING';
  if (phase < 0.62) return 'DAY';
  if (phase < 0.78) return 'DUSK';
  return 'TWILIGHT';
}

export class HUD {
  constructor() {
    this.ui = {
      // frames
      hud: $('hud'),
      title: $('title'),
      lose: $('fail'),
      win: $('win'),
      loading: $('loading'),
      // hotbar rail
      hotbar: $('hotbar'),
      // top row
      crystals: $('crystal-count'),
      pips: $('crystal-pips'),
      timer: $('timer'),
      timerBar: $('timer-bar'),
      dayPhase: $('day-phase'),
      gravity: $('gravity-label'),
      gravityArrow: $('gravity-arrow'),
      gravityRow: $('gravity-row'),
      gauge: $('gravity-gauge'),
      island: $('island-name'),
      needle: $('compass-needle'),
      distance: $('compass-dist'),
      shardName: $('compass-name'),
      // scan
      scan: $('minimap'),
      mapLow: $('map-low-count'),
      mapHigh: $('map-high-count'),
      mapPlayer: $('map-player'),
      // score strip
      score: $('score'),
      built: $('built'),
      flips: $('flips'),
      // transient
      toast: $('toast'),
      banner: $('flip-banner'),
      flare: $('flash'),
      crosshair: $('crosshair'),
      // end cards
      loseKicker: $('fail-kicker'),
      loseTitle: $('fail-title'),
      loseReason: $('fail-reason'),
      loseCrystals: $('fail-crystals'),
      loseBuilt: $('fail-built'),
      loseTime: $('fail-time'),
      loseScore: $('fail-score'),
      winTime: $('win-time'),
      winBuilt: $('win-built'),
      winFlips: $('win-flips'),
      winScore: $('win-score'),
    };

    this.hotbar = [];
    this.pipNodes = [];
    this.toastClock = 0;
    this.bannerClock = 0;
    this.scanClock = 0;
    this.tunnelTint = [];

    this.makeHotbar();
    this.makePips();

    this.scan = this.ui.scan.getContext('2d');
    this.scan.setTransform(2, 0, 0, 2, 0, 0);
    this.tiles = { low: null, high: null };
  }

  // -------------------------------------------------------------- construction

  makeHotbar() {
    const rail = this.ui.hotbar;
    rail.textContent = '';
    this.hotbar = HOTBAR.map((blockId, slotIndex) => {
      const def = BLOCKS[blockId];
      const slot = document.createElement('button');
      slot.type = 'button';
      slot.className = 'slot';
      slot.title = `${def.name} — key ${slotIndex + 1}`;
      slot.dataset.slot = String(slotIndex);

      const key = document.createElement('span');
      key.className = 'slot-key';
      key.textContent = String(slotIndex + 1);

      const swatch = document.createElement('span');
      swatch.className = 'slot-swatch';
      swatch.style.setProperty('--top', cssHex(def.top));
      swatch.style.setProperty('--side', cssHex(def.side));
      swatch.style.setProperty('--edge', cssHex(def.accent));

      const tally = document.createElement('span');
      tally.className = 'slot-count';
      tally.textContent = '0';

      slot.append(key, swatch, tally);
      rail.append(slot);
      return { blockId, slot, tally };
    });
  }

  makePips() {
    const row = this.ui.pips;
    row.textContent = '';
    this.pipNodes = Array.from({ length: CRYSTAL_TOTAL }, () => {
      const pip = document.createElement('i');
      row.append(pip);
      return pip;
    });
  }

  // -------------------------------------------------------------- routes

  setSelected(index) {
    this.hotbar.forEach((entry, i) => {
      entry.slot.classList.toggle('selected', i === index);
    });
    const chosen = BLOCKS[HOTBAR[index]];
    $('block-name').textContent = chosen.name;
    $('block-blurb').textContent = chosen.blurb;
  }

  showScreen(which) {
    this.ui.title.classList.toggle('hidden', which !== 'title');
    this.ui.lose.classList.toggle('hidden', which !== 'fail');
    this.ui.win.classList.toggle('hidden', which !== 'win');
    this.ui.hud.classList.toggle('hidden', which !== 'play');
  }

  hideLoading() {
    this.ui.loading.classList.add('hidden');
  }

  /** Small pill under the top bar. Retriggered even when the words repeat. */
  toast(message, tone = 'info') {
    const node = this.ui.toast;
    node.textContent = message;
    node.dataset.tone = tone;
    node.classList.remove('show');
    void node.offsetWidth;
    node.classList.add('show');
    this.toastClock = 2.7;
  }

  /** Gravity announcement plus the full-screen flare. */
  flash(message, variant = 'flip') {
    const banner = this.ui.banner;
    banner.textContent = message;
    banner.dataset.variant = variant;
    banner.classList.remove('show');
    void banner.offsetWidth;
    banner.classList.add('show');

    const flare = this.ui.flare;
    flare.classList.remove('burst');
    void flare.offsetWidth;
    flare.classList.add('burst');

    this.bannerClock = 1.7;
  }

  // -------------------------------------------------------------- scan tiles

  buildMap(world) {
    this.tiles.low = this.bakeTile(world, true);
    this.tiles.high = this.bakeTile(world, false);
  }

  bakeTile(world, isLow) {
    const canvas = document.createElement('canvas');
    canvas.width = TILE;
    canvas.height = TILE;
    const pen = canvas.getContext('2d');
    const span = SCAN_HALF * 2;

    for (const cell of world.columns.keys()) {
      const [wx, wz] = String(cell).split(',').map(Number);
      if (!Number.isFinite(wx) || !Number.isFinite(wz)) continue;

      const px = ((wx + SCAN_HALF) / span) * TILE;
      const py = ((wz + SCAN_HALF) / span) * TILE;
      const height = world.surfaceTopAt(wx, wz) ?? 6;
      const lift = 0.72 + Math.min(0.4, height / 26);

      if (isLow) {
        const inPool = Math.hypot(wx - world.pool.x, wz - world.pool.z) < world.pool.r - 0.5;
        if (inPool) {
          pen.fillStyle = 'rgba(74, 199, 219, 0.96)';
        } else {
          const grain = ((wx * 11 + wz * 5) % 7) / 70;
          const r = Math.round(116 * lift);
          const g = Math.round(190 * lift + grain * 120);
          const b = Math.round(92 * lift);
          pen.fillStyle = `rgba(${r}, ${g}, ${b}, 0.97)`;
        }
      } else {
        const vein = ((wx * 3 - wz * 9) % 5) / 60;
        const r = Math.round(80 * lift);
        const g = Math.round(94 * lift);
        const b = Math.round(178 * lift + vein * 255);
        pen.fillStyle = `rgba(${r}, ${g}, ${b}, 0.97)`;
      }

      pen.fillRect(px, py, 2, 2);
    }
    return canvas;
  }

  // -------------------------------------------------------------- per-frame

  update(state) {
    const {
      crystals = 0, total = CRYSTAL_TOTAL, timeLeft = 600, placed = 0,
      flips = 0, score = 0, up = 1, selected = 0, counts = {},
      nearest = null, yaw = 0, aiming = false, dt = 0,
    } = state;

    // crystals
    this.ui.crystals.innerHTML = `${crystals}<span>/${total}</span>`;
    this.pipNodes.forEach((pip, i) => pip.classList.toggle('lit', i < crystals));

    // clock
    this.ui.timer.textContent = clockText(timeLeft);
    const lowTime = timeLeft <= 60;
    this.ui.timer.classList.toggle('urgent', lowTime);
    this.ui.timer.parentElement?.classList.toggle('urgent', lowTime);
    this.ui.timerBar.style.transform = `scaleX(${Math.max(0, Math.min(1, timeLeft / 600))})`;
    this.ui.dayPhase.textContent = daySegment(state.phase ?? 0.38);

    // gravity
    const mirrored = up === -1;
    this.ui.gravity.textContent = mirrored ? 'UP' : 'DOWN';
    this.ui.gravityArrow.textContent = mirrored ? '▲' : '▼';
    this.ui.gravityRow.classList.toggle('inverted', mirrored);
    this.ui.gauge.classList.toggle('flipped', mirrored);
    this.ui.island.textContent = mirrored ? 'MIRROR ISLE' : 'LOW ISLE';

    // tally
    this.ui.score.textContent = String(score);
    this.ui.built.textContent = String(placed);
    this.ui.flips.textContent = String(flips);

    // hotbar
    this.hotbar.forEach((entry, i) => {
      const have = counts[entry.blockId] ?? 0;
      entry.tally.textContent = String(have);
      entry.slot.classList.toggle('empty', have <= 0);
      entry.slot.classList.toggle('selected', i === selected);
    });

    // compass
    if (nearest) {
      const bearing = Math.atan2(nearest.dx, -nearest.dz) + yaw;
      this.ui.needle.style.transform = `rotate(${bearing}rad)`;
      this.ui.distance.textContent = `${Math.round(nearest.distance)}m`;
      this.ui.distance.dataset.up = nearest.dy > 2 ? 'above' : nearest.dy < -2 ? 'below' : 'level';
      this.ui.shardName.textContent = nearest.label ?? 'SHARD';
    } else {
      this.ui.distance.textContent = '—';
      this.ui.distance.dataset.up = 'level';
      this.ui.shardName.textContent = 'ALL FOUND';
    }

    this.ui.crosshair.classList.toggle('aiming', Boolean(aiming));

    // transient timers
    if (this.toastClock > 0) {
      this.toastClock -= dt;
      if (this.toastClock <= 0) this.ui.toast.classList.remove('show');
    }
    if (this.bannerClock > 0) {
      this.bannerClock -= dt;
      if (this.bannerClock <= 0) {
        this.ui.banner.classList.remove('show');
        this.ui.flare.classList.remove('burst');
      }
    }
  }

  drawMinimap(world, player, crystals) {
    const pen = this.scan;
    this.scanClock += 0.032;

    pen.clearRect(0, 0, CANVAS_W, CANVAS_H);
    pen.fillStyle = 'rgba(6, 14, 27, 0.76)';
    roundRect(pen, 0, 0, CANVAS_W, CANVAS_H, 10);
    pen.fill();

    const discs = [
      { cx: 53, cy: 58, side: 'low', tile: this.tiles.low, label: 'LOW ISLE', sub: 'SURFACE' },
      { cx: 151, cy: 58, side: 'high', tile: this.tiles.high, label: 'MIRROR', sub: 'INVERTED' },
    ];

    const lowLeft = crystals.filter((c) => !c.collected && c.side !== 'high').length;
    const highLeft = crystals.filter((c) => !c.collected && c.side === 'high').length;

    for (const disc of discs) {
      const standing = disc.side === 'low' ? player.up === 1 : player.up === -1;
      pen.save();
      pen.beginPath();
      pen.arc(disc.cx, disc.cy, SCAN_R, 0, Math.PI * 2);
      pen.clip();

      const bed = pen.createRadialGradient(disc.cx, disc.cy, 2, disc.cx, disc.cy, SCAN_R);
      bed.addColorStop(0, 'rgba(23, 43, 70, 0.92)');
      bed.addColorStop(1, 'rgba(4, 10, 21, 0.96)');
      pen.fillStyle = bed;
      pen.fillRect(disc.cx - SCAN_R, disc.cy - SCAN_R, SCAN_R * 2, SCAN_R * 2);

      if (disc.tile) {
        pen.globalAlpha = standing ? 0.94 : 0.5;
        pen.drawImage(disc.tile, disc.cx - SCAN_R, disc.cy - SCAN_R, SCAN_R * 2, SCAN_R * 2);
        pen.globalAlpha = 1;
      }

      // crosshair graticule
      pen.strokeStyle = 'rgba(190, 228, 255, 0.07)';
      pen.lineWidth = 0.8;
      for (let step = -2; step <= 2; step += 1) {
        if (step === 0) continue;
        const offset = (step / 5) * SCAN_R;
        pen.beginPath();
        pen.moveTo(disc.cx - SCAN_R, disc.cy + offset);
        pen.lineTo(disc.cx + SCAN_R, disc.cy + offset);
        pen.moveTo(disc.cx + offset, disc.cy - SCAN_R);
        pen.lineTo(disc.cx + offset, disc.cy + SCAN_R);
        pen.stroke();
      }

      // landmarks as little diamonds
      const marks = disc.side === 'low'
        ? [world.anchors?.arch, world.anchors?.tower, world.anchors?.shrine, world.anchors?.dock]
        : [world.anchors?.highShrine, world.anchors?.spire];
      pen.fillStyle = 'rgba(228, 246, 255, 0.42)';
      for (const mark of marks) {
        if (!mark) continue;
        const mx = disc.cx + (mark.x / SCAN_HALF) * SCAN_R;
        const my = disc.cy + (mark.z / SCAN_HALF) * SCAN_R;
        pen.save();
        pen.translate(mx, my);
        pen.rotate(Math.PI / 4);
        pen.fillRect(-1.5, -1.5, 3, 3);
        pen.restore();
      }

      // crystals still out there
      crystals.forEach((crystal, i) => {
        if (crystal.collected) return;
        const sameSide = disc.side === 'low' ? crystal.side !== 'high' : crystal.side === 'high';
        if (!sameSide) return;
        const sx = disc.cx + (crystal.x / SCAN_HALF) * SCAN_R;
        const sy = disc.cy + (crystal.z / SCAN_HALF) * SCAN_R;
        const radius = 1.8 + Math.sin(this.scanClock + i * 0.9) * 0.6;
        pen.fillStyle = 'rgba(150, 240, 255, 0.18)';
        pen.beginPath();
        pen.arc(sx, sy, radius + 2.6, 0, Math.PI * 2);
        pen.fill();
        pen.fillStyle = '#d3fbff';
        pen.beginPath();
        pen.arc(sx, sy, radius, 0, Math.PI * 2);
        pen.fill();
      });

      // the wanderer
      if (standing) {
        const px = disc.cx + (player.pos.x / SCAN_HALF) * SCAN_R;
        const py = disc.cy + (player.pos.z / SCAN_HALF) * SCAN_R;
        pen.save();
        pen.translate(px, py);
        pen.rotate(-player.yaw + Math.PI);
        pen.fillStyle = '#fff4d2';
        pen.beginPath();
        pen.moveTo(0, -4.4);
        pen.lineTo(2.9, 3.2);
        pen.lineTo(0, 1.7);
        pen.lineTo(-2.9, 3.2);
        pen.closePath();
        pen.fill();
        pen.restore();
      }

      pen.restore();

      pen.strokeStyle = standing ? 'rgba(160, 236, 255, 0.68)' : 'rgba(150, 200, 240, 0.2)';
      pen.lineWidth = standing ? 1.3 : 0.9;
      pen.beginPath();
      pen.arc(disc.cx, disc.cy, SCAN_R, 0, Math.PI * 2);
      pen.stroke();

      pen.textAlign = 'center';
      pen.fillStyle = standing ? 'rgba(234, 249, 255, 0.95)' : 'rgba(196, 224, 246, 0.5)';
      pen.font = '600 7px ui-monospace, Menlo, monospace';
      pen.fillText(disc.label, disc.cx, 110);
      pen.fillStyle = 'rgba(170, 214, 246, 0.4)';
      pen.font = '500 6px ui-monospace, Menlo, monospace';
      pen.fillText(disc.sub, disc.cx, 120);
    }

    this.ui.mapLow.textContent = String(lowLeft);
    this.ui.mapHigh.textContent = String(highLeft);
    this.ui.mapPlayer.textContent = player.up === 1 ? 'LOWER' : 'UPPER';
    this.ui.mapPlayer.dataset.side = player.up === 1 ? 'low' : 'high';
  }

  // -------------------------------------------------------------- end cards

  showFail({ kicker, title, reason, crystals, total, built, survived, score }) {
    this.ui.loseKicker.textContent = kicker;
    this.ui.loseTitle.textContent = title;
    this.ui.loseReason.textContent = reason;
    this.ui.loseCrystals.textContent = `${crystals}/${total}`;
    this.ui.loseBuilt.textContent = String(built);
    const m = Math.floor(survived / 60);
    const s = Math.floor(survived % 60);
    this.ui.loseTime.textContent = `${m}:${pad2(s)}`;
    this.ui.loseScore.textContent = String(score);
    this.showScreen('fail');
  }

  showWin({ timeLeft, built, flips, score }) {
    const m = Math.floor(timeLeft / 60);
    const s = Math.floor(timeLeft % 60);
    this.ui.winTime.textContent = `${m}:${pad2(s)}`;
    this.ui.winBuilt.textContent = String(built);
    this.ui.winFlips.textContent = String(flips);
    this.ui.winScore.textContent = String(score);
    this.showScreen('win');
  }
}
