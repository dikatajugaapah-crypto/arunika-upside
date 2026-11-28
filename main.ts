// ARUNIKA UPSIDE — the hand-in program.
//
// Node 22+ standard library only. It copies game/ and screenshots/ into /output (or the directory
// named by MAKEFUN_OUTPUT_DIR), then writes dossier.json with make.fun's vendored dossier library.
// Two runs over an unchanged tree produce byte-identical output: nothing here reads a clock, a
// random source or the network.
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Keep the library's caps in step with the gate's own limits.
const LIMITS = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

function copyInto(name: string, required: boolean): void {
  const from = join(here, name);
  if (!existsSync(from)) {
    if (required) throw new Error(`missing ${name}/ beside main.ts`);
    return;
  }
  cpSync(from, join(outputDir, name), { recursive: true });
}

mkdirSync(outputDir, { recursive: true });
copyInto('game', true);
mkdirSync(join(outputDir, 'screenshots'), { recursive: true });
copyInto('screenshots', false);

// The gate rebuilds this dossier from /output with its own copy of the library and compares the
// bytes, so the only correct dossier is the one buildDossier writes from the copied tree.
const dossier = buildDossier(outputDir, LIMITS);
writeFileSync(join(outputDir, 'dossier.json'), dossier);

console.log(`ARUNIKA UPSIDE handed in: ${dossier.length} bytes of dossier in ${outputDir}`);
