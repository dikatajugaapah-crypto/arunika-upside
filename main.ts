// ARUNIKA UPSIDE — hand-in program.
//
// Node 22+ standard library only. It copies the playable game/ bundle and the screenshots/ stills
// into the output directory, then writes dossier.json with make.fun's vendored dossier builder.
//
// Two runs over the same tree write byte-identical files: nothing here reads a clock, a random
// source, the network or the environment beyond MAKEFUN_OUTPUT_DIR.
//
//   MAKEFUN_OUTPUT_DIR=out node main.ts
//   MAKEFUN_OUTPUT_DIR=out2 node main.ts

import { cpSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const OUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// The gate's own caps, passed through so this program refuses what the grader would refuse.
const CAPS = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

function require(condition: boolean, message: string): void {
  if (!condition) throw new Error(`ARUNIKA UPSIDE: ${message}`);
}

const gameDir = join(ROOT, 'game');
const shotsDir = join(ROOT, 'screenshots');
require(existsSync(join(gameDir, 'index.html')), 'game/index.html is missing');
require(existsSync(shotsDir), 'screenshots/ is missing');

const shots = readdirSync(shotsDir).filter((name) => /\.(png|jpe?g)$/i.test(name));
require(shots.length >= 3 && shots.length <= 4, `screenshots/ must hold 3 or 4 stills, found ${shots.length}`);
for (const name of shots) {
  const bytes = statSync(join(shotsDir, name)).size;
  require(bytes <= CAPS.screenshots.max_bytes, `screenshots/${name} is ${bytes} bytes (max ${CAPS.screenshots.max_bytes})`);
}

mkdirSync(OUT, { recursive: true });
cpSync(gameDir, join(OUT, 'game'), { recursive: true });
cpSync(shotsDir, join(OUT, 'screenshots'), { recursive: true });

// The scorer rebuilds the dossier from /output with the same library and compares bytes, so the
// only dossier that can match is the one buildDossier writes from the copied tree.
const dossier = buildDossier(OUT, CAPS);
writeFileSync(join(OUT, 'dossier.json'), dossier);

console.log(`ARUNIKA UPSIDE handed in: ${dossier.length} bytes of dossier in ${OUT}`);
