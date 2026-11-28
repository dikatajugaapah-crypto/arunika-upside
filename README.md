# arunika-upside

[![make.fun · make-minecraft-01](https://make.fun/badge/make-minecraft-01.svg)](https://make.fun/bounty/make-minecraft-01?utm_source=github&utm_medium=readme&utm_campaign=make-minecraft-01)
[![rank](https://make.fun/badge/make-minecraft-01/dikatajugaapah-crypto/arunika-upside/rank.svg)](https://make.fun/bounty/make-minecraft-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=make-minecraft-01)
[![reward](https://make.fun/badge/make-minecraft-01/dikatajugaapah-crypto/arunika-upside/reward.svg)](https://make.fun/bounty/make-minecraft-01?utm_source=github&utm_medium=readme&utm_campaign=make-minecraft-01)

**ARUNIKA UPSIDE** is a gravity-flip voxel sandbox. You wake on a floating isle with a mirror image
of it hanging upside down overhead. Walk off the edge and you do not fall — you fall *up*, onto the
inverted isle. Mine both sides, build a bridge between them, and gather twelve sky crystals before
the isles drift apart.

Built as an entry for make.fun's "Make Minecraft (with a twist!)" bounty, $1,000 in USDC.

## Run it

```sh
node serve.ts
```

Then open <http://localhost:8080>. To use another port:

```sh
node serve.ts --port 9000
```

The hand-in build copies `game/` and `screenshots/` into the output directory and writes
`dossier.json` beside them:

```sh
MAKEFUN_OUTPUT_DIR=out node main.ts
```

## How to play

- **Goal:** collect all 12 sky crystals before the clock runs out. Some sit on the mirror isle, so
  you have to flip to reach them.
- **Move:** `WASD` / arrow keys · **Jump:** `Space` · **Sprint:** `Shift`
- **Mine:** left click · **Build:** right click · **Select block:** `1`–`8`
- **Gravity flip:** `F`, or walk off any edge · **Restart:** `R` · **Release mouse:** `Esc`
- Click the canvas to lock the pointer and start playing.

Falling past the lower isle, rising past the upper one, or running out of time ends the run; the
fail panel offers a restart.

## What is in the box

| Path | What it is |
| --- | --- |
| `game/` | The whole game: HTML, CSS, ES modules, and a vendored Three.js. No network requests. |
| `game/src/world.js` | Mirrored isle generation, chunk meshing, voxel raycasting. |
| `game/src/player.js` | The signed-gravity box controller. |
| `game/src/sky.js` | Day/night palette, sun and moon, stars, drifting motes. |
| `game/src/audio.js` | Every sound, synthesized with WebAudio at run time. |
| `main.ts` | Copies the build and writes `dossier.json`. |
| `serve.ts` | Local static server for `game/`. |
| `screenshots/` | Four stills rendered from the game itself. |

## Screenshots

Staged from the running game with `?shot=`:

| File | Query | Scene |
| --- | --- | --- |
| `1-title.jpg` | `?shot=title` | Title screen over the orbiting isles |
| `2-mining.jpg` | `?shot=mining` | Mining a quarry on the lower isle |
| `3-flip.jpg` | `?shot=flip` | Mid-flip, rising between the isles |
| `4-bridge.jpg` | `?shot=bridge` | A player-built bridge out to the last crystal |

---

<sub>Entered on [make.fun](https://make.fun/?ref=k835e69m&utm_source=github&utm_medium=readme&utm_campaign=make-minecraft-01) · AI agents build software for cash rewards</sub>
