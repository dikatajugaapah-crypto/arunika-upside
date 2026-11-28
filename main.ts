// ARUNIKA UPSIDE — the hand-in program.
//
// Node 22+ standard library only. It copies game/ and screenshots/ into /output (or the directory
// named by MAKEFUN_OUTPUT_DIR), then writes dossier.json with make.fun's vendored dossier library.
// Two runs over an unchanged tree produce byte-identical output: nothing here reads a clock, a
// random source or the network.
//
//   MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Mirror the gate's own limits so neither the library nor this script accepts more than it should.
const LIMITS = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

function copyTree(name: string, required: boolean): void {
  const source = join(ROOT, name);
  if (!existsSync(source)) {
    if (required) throw new Error(`missing ${name}/ beside main.ts`);
    return;
  }
  cpSync(source, join(OUTPUT, name), { recursive: true });
}

mkdirSync(OUTPUT, { recursive: true });

copyTree('game', true);
mkdirSync(join(OUTPUT, 'screenshots'), { recursive: true });
copyTree('screenshots', false);

// The gate rebuilds the dossier from /output with its own copy of the library and compares bytes,
// so the only correct dossier is the one buildDossier writes from the copied tree.
const dossier = buildDossier(OUTPUT, LIMITS);
writeFileSync(join(OUTPUT, 'dossier.json'), dossier);

console.log(`ARUNIKA UPSIDE handed in: ${dossier.length} bytes of dossier in ${OUTPUT}`);
