// ARUNIKA UPSIDE — hand-in entrypoint.
//
//   MAKEFUN_OUTPUT_DIR=out   node main.ts
//   MAKEFUN_OUTPUT_DIR=out2  node main.ts
//
// Both runs must produce byte-identical trees: this file reads no clock, no
// entropy source and no environment beyond MAKEFUN_OUTPUT_DIR. It copies the
// playable site and the four stills into the output directory, then has the
// vendored make.fun library build dossier.json from that copy, so the dossier
// describes exactly the bytes being handed over.

import { cpSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const OUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const CAPS = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

const refuse = (why: string): never => {
  throw new Error(`ARUNIKA UPSIDE hand-in refused: ${why}`);
};

const demand = (ok: boolean, why: string): void => {
  if (!ok) refuse(why);
};

const siteDir = join(ROOT, 'game');
const stillDir = join(ROOT, 'screenshots');

demand(existsSync(siteDir), 'game/ is missing');
demand(existsSync(join(siteDir, 'index.html')), 'game/index.html is missing');
demand(existsSync(stillDir), 'screenshots/ is missing');

const IMAGE = /\.(png|jpe?g)$/i;
const stills = readdirSync(stillDir).filter((name) => IMAGE.test(name));
demand(
  stills.length >= 3 && stills.length <= CAPS.screenshots.max,
  `screenshots/ holds ${stills.length} images, expected 3 or 4`,
);

for (const name of stills) {
  const bytes = statSync(join(stillDir, name)).size;
  demand(
    bytes <= CAPS.screenshots.max_bytes,
    `screenshots/${name} is ${bytes} bytes, over the ${CAPS.screenshots.max_bytes}-byte cap`,
  );
}

mkdirSync(OUT, { recursive: true });
cpSync(siteDir, join(OUT, 'game'), { recursive: true });
cpSync(stillDir, join(OUT, 'screenshots'), { recursive: true });

const dossier = buildDossier(OUT, CAPS);
writeFileSync(join(OUT, 'dossier.json'), dossier);

console.log(`ARUNIKA UPSIDE handed in: ${dossier.length} dossier bytes in ${OUT}`);
