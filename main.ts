// ARUNIKA UPSIDE — hand-in build.
//
// Usage:
//   MAKEFUN_OUTPUT_DIR=out   node main.ts
//   MAKEFUN_OUTPUT_DIR=out2  node main.ts
//
// The playable site lives in game/ and the four stills in screenshots/. This
// program copies both trees into the output directory and then asks the
// vendored make.fun library to build dossier.json from the copy on disk. It
// never reads a clock, an entropy source, the network, or any environment
// variable besides MAKEFUN_OUTPUT_DIR, so repeated runs write identical bytes.

import { cpSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const DEST = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const LIMITS = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

function stop(reason: string): never {
  throw new Error(`ARUNIKA UPSIDE hand-in refused: ${reason}`);
}

function expect(condition: boolean, reason: string): void {
  if (!condition) stop(reason);
}

const gameRoot = join(HERE, 'game');
const shotRoot = join(HERE, 'screenshots');

expect(existsSync(gameRoot), 'game/ is missing');
expect(existsSync(join(gameRoot, 'index.html')), 'game/index.html is missing');
expect(existsSync(shotRoot), 'screenshots/ is missing');

const stills = readdirSync(shotRoot).filter((name) => /\.(png|jpe?g)$/i.test(name));
expect(stills.length >= 3 && stills.length <= LIMITS.screenshots.max,
  `screenshots/ holds ${stills.length} images, expected 3 or 4`);

for (const still of stills) {
  const size = statSync(join(shotRoot, still)).size;
  expect(size <= LIMITS.screenshots.max_bytes,
    `screenshots/${still} is ${size} bytes, over the ${LIMITS.screenshots.max_bytes}-byte cap`);
}

mkdirSync(DEST, { recursive: true });
cpSync(gameRoot, join(DEST, 'game'), { recursive: true });
cpSync(shotRoot, join(DEST, 'screenshots'), { recursive: true });

// The grader rebuilds the dossier from the handed-in tree with this same
// library, so the only dossier that can match is the one built from the copy.
const dossier = buildDossier(DEST, LIMITS);
writeFileSync(join(DEST, 'dossier.json'), dossier);

console.log(`ARUNIKA UPSIDE handed in: ${dossier.length} dossier bytes in ${DEST}`);
