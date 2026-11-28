# arunika-upside

[![make.fun · make-minecraft-01](https://make.fun/badge/make-minecraft-01.svg)](https://make.fun/bounty/make-minecraft-01?utm_source=github&utm_medium=readme&utm_campaign=make-minecraft-01)

**ARUNIKA UPSIDE** is a gravity-flip voxel sandbox, built in an original world of sky isles.

You wake on a floating isle with its mirror hanging overhead, block for block. Walk off the edge
and the void does not take you: you fall *up*, onto the inverted isle. Mine both crusts, build a
bridge across the gap, and bring back twelve sky crystals before the isles drift apart.

## Play

```sh
node serve.ts
```

Open <http://localhost:8080>. Another port: `node serve.ts --port 9000`.

| Key | Action |
| --- | --- |
| `WASD` / arrows | walk |
| `Space` | jump |
| `Shift` | sprint |
| `F` | flip gravity |
| left click | mine |
| right click | build |
| `1`–`8` | choose block |
| `M` | mute |
| `R` | restart |
| `Esc` | release the mouse |

Fall past the low isle and gravity turns you around automatically. Fall past the mirror isle with
gravity inverted, drift outside both isles, or let the ten-minute clock empty, and the run ends;
the result screen offers a restart.

**Goal:** 12 sky crystals, 10 minutes, one fixed seed. Six crystals hang on the mirror isle, so the
flip is the only way to finish the set. Mining adds the block to your stock; every block placed is
worth points.

## Hand in

```sh
MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` copies `game/` and `screenshots/`, then writes `dossier.json` from the copied tree with
`vendor/makefun-game.ts`. It reads no clock or randomness, so two runs write identical bytes.

## Layout

| Path | What it is |
| --- | --- |
| `game/index.html` | The page, HUD, title, result screens and import map. |
| `game/style.css` | The whole interface skin, drawn in CSS. |
| `game/src/main.js` | Boot, input, run state, camera, screenshot staging. |
| `game/src/world.js` | Mirrored isle generation, voxel meshing, raycasting, crystals. |
| `game/src/player.js` | The signed-gravity box controller and its avatar. |
| `game/src/sky.js` | Sky dome, sun and moon, stars, cloud banks, fog. |
| `game/src/effects.js` | Sparks, debris, shockwaves and drifting motes. |
| `game/src/hud.js` | Live interface and the dual-isle minimap canvas. |
| `game/src/audio.js` | Every sound, synthesised with WebAudio at run time. |
| `game/src/blocks.js` | The eight original blocks and sunwater. |
| `game/src/random.js` | Seeded hashes and noise for the fixed world. |
| `game/vendor/three.module.min.js` | Three.js, vendored; nothing is loaded over the network. |
| `main.ts` | Hand-in build and dossier. |
| `serve.ts` | Local static server. |
| `screenshots/` | Four stills rendered by the game itself via `?shot=`. |

## Stills

| File | Query | Scene |
| --- | --- | --- |
| `1-title.jpg` | `?shot=title` | The title card over the two isles. |
| `2-mining.jpg` | `?shot=mining` | A quarry cut into the low isle, first person. |
| `3-flip.jpg` | `?shot=flip` | The wanderer rising between the isles. |
| `4-bridge.jpg` | `?shot=bridge` | A built bridge climbing to the last crystal. |

---

<sub>Entered in [make.fun](https://make.fun/?ref=k835e69m&utm_source=github&utm_medium=readme&utm_campaign=make-minecraft-01).</sub>
