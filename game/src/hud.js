// ARUNIKA UPSIDE — the instrument panel.
//
// index.html supplies the frame; this module only fills it. Two jobs live
// here: routing numbers into the DOM each frame, and painting the twin-disc
// map in the corner. Each isle's terrain is baked once into a small offscreen
// tile, then the map copies those tiles, adds the crystals still hanging, the
// landmark diamonds and the wanderer's arrow.

import { BLOCKS, HOTBAR } from './blocks.js';

const SHARD_TOTAL = 12;
const MAP_SPAN = 30;     // world units from map centre to rim
const DISC_R = 40;       // disc radius in map pixels
const MAP_W = 204;
const MAP_H = 138;
const TILE_PX = 140;

const need = (id) => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`HUD markup is missing #${id}`);
  return node;
};

const hex = (value) => `#${(value >>> 0).toString(16).padStart(6, '0')}`;
const two = (value) => String(value).padStart(2, '0');

function stopwatch(seconds) {
  const whole = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(whole / 60)}:${two(whole % 60)}`;
}

function phaseWord(at) {
  if (at < 0.1 || at >= 0.9) return 'NIGHT';
  if (at < 0.2) return 'DAWN';
  if (at < 0.46) return 'MORNING';
  if (at < 0.62) return 'DAY';
  if (at < 0.78) return 'DUSK';
  return 'TWILIGHT';
}

/** Rounded-rect path, used for the map bed and the toast plate. */
function platePath(ctx, x, y, w, h, radius) {
  const r = Math.min(radius, w / 2, h / 2);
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
      frame: need('hud'),
      title: need('title'),
      lost: need('fail'),
      won: need('win'),
      loading: need('loading'),
      rail: need('hotbar'),
      shards: need('crystal-count'),
      pips: need('crystal-pips'),
      clock: need('timer'),
      clockTrack: need('timer-bar'),
      phase: need('day-phase'),
      gravity: need('gravity-label'),
      gravityArrow: need('gravity-arrow'),
      gravityRow: need('gravity-row'),
      gauge: need('gravity-gauge'),
      isle: need('island-name'),
      needle: need('compass-needle'),
      distance: need('compass-dist'),
      shardName: need('compass-name'),
      map: need('minimap'),
      mapLow: need('map-low-count'),
      mapHigh: need('map-high-count'),
      mapSide: need('map-player'),
      score: need('score'),
      built: need('built'),
      flips: need('flips'),
      toast: need('toast'),
      banner: need('flip-banner'),
      flare: need('flash'),
      reticle: need('crosshair'),
      lostKicker: need('fail-kicker'),
      lostTitle: need('fail-title'),
      lostReason: need('fail-reason'),
      lostShards: need('fail-crystals'),
      lostBuilt: need('fail-built'),
      lostTime: need('fail-time'),
      lostScore: need('fail-score'),
      wonTime: need('win-time'),
      wonBuilt: need('win-built'),
      wonFlips: need('win-flips'),
      wonScore: need('win-score'),
    };

    this.slots = [];
    this.pips = [];
    this.toastLeft = 0;
    this.bannerLeft = 0;
    this.scanPhase = 0;
    this.tiles = { low: null, high: null };

    this.fillRail();
    this.fillPips();

    this.pen = this.el.map.getContext('2d');
    this.pen.setTransform(2, 0, 0, 2, 0, 0);
  }

  // ------------------------------------------------------------- construction

  fillRail() {
    this.el.rail.textContent = '';
    this.slots = HOTBAR.map((blockId, index) => {
      const def = BLOCKS[blockId];
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'slot';
      button.title = `${def.name} — key ${index + 1}`;
      button.dataset.slot = String(index);

      const key = document.createElement('span');
      key.className = 'slot-key';
      key.textContent = String(index + 1);

      const chip = document.createElement('span');
      chip.className = 'slot-swatch';
      chip.style.setProperty('--top', hex(def.top));
      chip.style.setProperty('--side', hex(def.side));
      chip.style.setProperty('--edge', hex(def.accent));

      const count = document.createElement('span');
      count.className = 'slot-count';
      count.textContent = '0';

      button.append(key, chip, count);
      this.el.rail.append(button);
      return { blockId, button, count };
    });
  }

  fillPips() {
    this.el.pips.textContent = '';
    this.pips = [];
    for (let i = 0; i < SHARD_TOTAL; i += 1) {
      const pip = document.createElement('i');
      this.el.pips.append(pip);
      this.pips.push(pip);
    }
  }

  // ------------------------------------------------------------- routing

  setSelected(index) {
    this.slots.forEach((entry, i) => entry.button.classList.toggle('selected', i === index));
    const chosen = BLOCKS[HOTBAR[index]];
    need('block-name').textContent = chosen.name;
    need('block-blurb').textContent = chosen.blurb;
  }

  showScreen(which) {
    this.el.title.classList.toggle('hidden', which !== 'title');
    this.el.lost.classList.toggle('hidden', which !== 'fail');
    this.el.won.classList.toggle('hidden', which !== 'win');
    this.el.frame.classList.toggle('hidden', which !== 'play');
  }

  hideLoading() {
    this.el.loading.classList.add('hidden');
  }

  toast(message, tone = 'info') {
    const node = this.el.toast;
    node.textContent = message;
    node.dataset.tone = tone;
    node.classList.remove('show');
    // Force the entry animation to restart even for identical text.
    void node.offsetWidth;
    node.classList.add('show');
    this.toastLeft = 2.7;
  }

  flash(message, variant = 'flip') {
    const banner = this.el.banner;
    banner.textContent = message;
    banner.dataset.variant = variant;
    banner.classList.remove('show');
    void banner.offsetWidth;
    banner.classList.add('show');

    const flare = this.el.flare;
    flare.classList.remove('burst');
    void flare.offsetWidth;
    flare.classList.add('burst');

    this.bannerLeft = 1.7;
  }

  // ------------------------------------------------------------- map tiles

  buildMap(world) {
    this.tiles.low = this.bakeTile(world, true);
    this.tiles.high = this.bakeTile(world, false);
  }

  bakeTile(world, lowSide) {
    const pad = document.createElement('canvas');
    pad.width = TILE_PX;
    pad.height = TILE_PX;
    const brush = pad.getContext('2d');
    const span = MAP_SPAN * 2;

    for (const cell of world.columns.keys()) {
      const [x, z] = String(cell).split(',').map(Number);
      if (!Number.isFinite(x) || !Number.isFinite(z)) continue;

      const u = ((x + MAP_SPAN) / span) * TILE_PX;
      const v = ((z + MAP_SPAN) / span) * TILE_PX;
      const top = world.surfaceTopAt(x, z) ?? 6;
      const light = 0.72 + Math.min(0.4, top / 26);

      if (lowSide) {
        const inPool = Math.hypot(x - world.pool.x, z - world.pool.z) < world.pool.r - 0.5;
        if (inPool) {
          brush.fillStyle = 'rgba(88, 214, 196, 0.96)';
        } else {
          const fleck = ((x * 11 + z * 5) % 7) / 80;
          const r = Math.round(118 * light);
          const g = Math.round(196 * light + fleck * 110);
          const b = Math.round(104 * light);
          brush.fillStyle = `rgba(${r}, ${g}, ${b}, 0.97)`;
        }
      } else {
        const vein = ((x * 3 - z * 9) % 5) / 55;
        const r = Math.round(96 * light);
        const g = Math.round(110 * light);
        const b = Math.round(196 * light + vein * 220);
        brush.fillStyle = `rgba(${r}, ${g}, ${b}, 0.97)`;
      }

      brush.fillRect(u, v, 2, 2);
    }
    return pad;
  }

  // ------------------------------------------------------------- per frame

  update(state) {
    const {
      crystals = 0,
      total = SHARD_TOTAL,
      timeLeft = 600,
      placed = 0,
      flips = 0,
      score = 0,
      up = 1,
      selected = 0,
      counts = {},
      nearest = null,
      yaw = 0,
      aiming = false,
      dt = 0,
    } = state;

    this.el.shards.innerHTML = `${crystals}<span>/${total}</span>`;
    this.pips.forEach((pip, i) => pip.classList.toggle('lit', i < crystals));

    this.el.clock.textContent = stopwatch(timeLeft);
    const late = timeLeft <= 60;
    this.el.clock.classList.toggle('urgent', late);
    this.el.clock.parentElement?.classList.toggle('urgent', late);
    const fraction = Math.max(0, Math.min(1, timeLeft / 600));
    this.el.clockTrack.style.transform = `scaleX(${fraction})`;
    this.el.phase.textContent = phaseWord(state.phase ?? 0.38);

    const upsideDown = up === -1;
    this.el.gravity.textContent = upsideDown ? 'UP' : 'DOWN';
    this.el.gravityArrow.textContent = upsideDown ? '▲' : '▼';
    this.el.gravityRow.classList.toggle('inverted', upsideDown);
    this.el.gauge.classList.toggle('flipped', upsideDown);
    this.el.isle.textContent = upsideDown ? 'MIRROR ISLE' : 'LOW ISLE';

    this.el.score.textContent = String(score);
    this.el.built.textContent = String(placed);
    this.el.flips.textContent = String(flips);

    this.slots.forEach((entry, i) => {
      const have = counts[entry.blockId] ?? 0;
      entry.count.textContent = String(have);
      entry.button.classList.toggle('empty', have <= 0);
      entry.button.classList.toggle('selected', i === selected);
    });

    if (nearest) {
      const bearing = Math.atan2(nearest.dx, -nearest.dz) + yaw;
      this.el.needle.style.transform = `rotate(${bearing}rad)`;
      this.el.distance.textContent = `${Math.round(nearest.distance)}m`;
      this.el.distance.dataset.up =
        nearest.dy > 2 ? 'above' : nearest.dy < -2 ? 'below' : 'level';
      this.el.shardName.textContent = nearest.label ?? 'SHARD';
    } else {
      this.el.distance.textContent = '—';
      this.el.distance.dataset.up = 'level';
      this.el.shardName.textContent = 'ALL FOUND';
    }

    this.el.reticle.classList.toggle('aiming', Boolean(aiming));

    if (this.toastLeft > 0) {
      this.toastLeft -= dt;
      if (this.toastLeft <= 0) this.el.toast.classList.remove('show');
    }
    if (this.bannerLeft > 0) {
      this.bannerLeft -= dt;
      if (this.bannerLeft <= 0) {
        this.el.banner.classList.remove('show');
        this.el.flare.classList.remove('burst');
      }
    }
  }

  drawMinimap(world, player, crystals) {
    const pen = this.pen;
    this.scanPhase += 0.032;

    pen.clearRect(0, 0, MAP_W, MAP_H);
    pen.fillStyle = 'rgba(12, 9, 22, 0.78)';
    platePath(pen, 0, 0, MAP_W, MAP_H, 10);
    pen.fill();

    const lowLeft = crystals.filter((c) => !c.collected && c.side !== 'high').length;
    const highLeft = crystals.filter((c) => !c.collected && c.side === 'high').length;

    const faces = [
      { cx: 53, cy: 58, low: true, tile: this.tiles.low, title: 'LOW ISLE', note: 'SURFACE' },
      { cx: 151, cy: 58, low: false, tile: this.tiles.high, title: 'MIRROR', note: 'INVERTED' },
    ];

    for (const face of faces) {
      const here = face.low ? player.up === 1 : player.up === -1;
      pen.save();
      pen.beginPath();
      pen.arc(face.cx, face.cy, DISC_R, 0, Math.PI * 2);
      pen.clip();

      const bed = pen.createRadialGradient(face.cx, face.cy, 2, face.cx, face.cy, DISC_R);
      bed.addColorStop(0, 'rgba(40, 31, 60, 0.92)');
      bed.addColorStop(1, 'rgba(7, 5, 15, 0.97)');
      pen.fillStyle = bed;
      pen.fillRect(face.cx - DISC_R, face.cy - DISC_R, DISC_R * 2, DISC_R * 2);

      if (face.tile) {
        pen.globalAlpha = here ? 0.94 : 0.48;
        pen.drawImage(face.tile, face.cx - DISC_R, face.cy - DISC_R, DISC_R * 2, DISC_R * 2);
        pen.globalAlpha = 1;
      }

      // Graticule: thin rings of reference across the disc.
      pen.strokeStyle = 'rgba(210, 200, 255, 0.08)';
      pen.lineWidth = 0.8;
      for (let line = -2; line <= 2; line += 1) {
        if (line === 0) continue;
        const offset = (line / 5) * DISC_R;
        pen.beginPath();
        pen.moveTo(face.cx - DISC_R, face.cy + offset);
        pen.lineTo(face.cx + DISC_R, face.cy + offset);
        pen.moveTo(face.cx + offset, face.cy - DISC_R);
        pen.lineTo(face.cx + offset, face.cy + DISC_R);
        pen.stroke();
      }

      const marks = face.low
        ? [world.anchors?.arch, world.anchors?.tower, world.anchors?.shrine, world.anchors?.dock]
        : [world.anchors?.highShrine, world.anchors?.spire];
      pen.fillStyle = 'rgba(240, 235, 255, 0.42)';
      for (const mark of marks) {
        if (!mark) continue;
        const mx = face.cx + (mark.x / MAP_SPAN) * DISC_R;
        const my = face.cy + (mark.z / MAP_SPAN) * DISC_R;
        pen.save();
        pen.translate(mx, my);
        pen.rotate(Math.PI / 4);
        pen.fillRect(-1.5, -1.5, 3, 3);
        pen.restore();
      }

      crystals.forEach((crystal, i) => {
        if (crystal.collected) return;
        const onThisSide = face.low ? crystal.side !== 'high' : crystal.side === 'high';
        if (!onThisSide) return;
        const sx = face.cx + (crystal.x / MAP_SPAN) * DISC_R;
        const sy = face.cy + (crystal.z / MAP_SPAN) * DISC_R;
        const radius = 1.8 + Math.sin(this.scanPhase + i * 0.9) * 0.6;
        pen.fillStyle = 'rgba(157, 243, 216, 0.2)';
        pen.beginPath();
        pen.arc(sx, sy, radius + 2.6, 0, Math.PI * 2);
        pen.fill();
        pen.fillStyle = '#dbfff5';
        pen.beginPath();
        pen.arc(sx, sy, radius, 0, Math.PI * 2);
        pen.fill();
      });

      if (here) {
        const px = face.cx + (player.pos.x / MAP_SPAN) * DISC_R;
        const py = face.cy + (player.pos.z / MAP_SPAN) * DISC_R;
        pen.save();
        pen.translate(px, py);
        pen.rotate(-player.yaw + Math.PI);
        pen.fillStyle = '#fff1cf';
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

      pen.strokeStyle = here ? 'rgba(157, 243, 216, 0.7)' : 'rgba(200, 190, 235, 0.2)';
      pen.lineWidth = here ? 1.3 : 0.9;
      pen.beginPath();
      pen.arc(face.cx, face.cy, DISC_R, 0, Math.PI * 2);
      pen.stroke();

      pen.textAlign = 'center';
      pen.fillStyle = here ? 'rgba(240, 255, 250, 0.95)' : 'rgba(214, 206, 240, 0.5)';
      pen.font = '600 7px ui-monospace, Menlo, monospace';
      pen.fillText(face.title, face.cx, 110);
      pen.fillStyle = 'rgba(196, 186, 230, 0.42)';
      pen.font = '500 6px ui-monospace, Menlo, monospace';
      pen.fillText(face.note, face.cx, 120);
    }

    this.el.mapLow.textContent = String(lowLeft);
    this.el.mapHigh.textContent = String(highLeft);
    this.el.mapSide.textContent = player.up === 1 ? 'LOWER' : 'UPPER';
    this.el.mapSide.dataset.side = player.up === 1 ? 'low' : 'high';
  }

  // ------------------------------------------------------------- end cards

  showFail({ kicker, title, reason, crystals, total, built, survived, score }) {
    this.el.lostKicker.textContent = kicker;
    this.el.lostTitle.textContent = title;
    this.el.lostReason.textContent = reason;
    this.el.lostShards.textContent = `${crystals}/${total}`;
    this.el.lostBuilt.textContent = String(built);
    this.el.lostTime.textContent =
      `${Math.floor(survived / 60)}:${two(Math.floor(survived % 60))}`;
    this.el.lostScore.textContent = String(score);
    this.showScreen('fail');
  }

  showWin({ timeLeft, built, flips, score }) {
    this.el.wonTime.textContent =
      `${Math.floor(timeLeft / 60)}:${two(Math.floor(timeLeft % 60))}`;
    this.el.wonBuilt.textContent = String(built);
    this.el.wonFlips.textContent = String(flips);
    this.el.wonScore.textContent = String(score);
    this.showScreen('win');
  }
}
