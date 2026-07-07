# Boomer World — Agent Handover Context

## What this is

The polar-coordinate sequel to Boomer (sibling repo `../boomer`): a 1v1
real-time arena shooter played on the inner surface of a ring. Gravity points
at the ring centre; terrain is a destructible polar grid rendered by a WebGL2
fragment shader with solar + point lighting. The design document that drove
this implementation is `../boomer/BOOMER_WORLD.md`.

Vanilla JS ES6 modules, no dependencies, no build step.

## How to run

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

Needs WebGL2 (all modern browsers).

## Architecture

| File | Role |
|---|---|
| `js/constants.js` | All tuning: ring sizes, sun/lighting, physics, weapons, AI presets, crate config |
| `js/utils.js` | Math + polar helpers (`thetaOf`, `radialAt`, `arcDist`, …), colour shading, value noise |
| `js/camera.js` | World↔screen rigid transform; tracks the player's angle so local "down" is screen-down |
| `js/terrain.js` | Polar destructible grid (`theta × r` Uint8Array), `destroyDisc`, surface cache, dirty-range tracking for texture sync |
| `js/renderer.js` | WebGL2: fragment shader samples the polar grid per pixel; solar lighting + colour temperature, ≤16 point lights, depth/AO shading, sky/stars/core |
| `js/lights.js` | Static/transient/per-frame point lights; `getLightMul`/`getBrightness` used for sprite tinting and AI |
| `js/player.js` | Centre-based body, physics in the local radial frame (tangential move/friction, radial gravity/jump), rotated-AABB terrain collision |
| `js/weapons.js` | Projectiles under radial gravity (they can orbit!), hitscan sniper, melee dig, cluster/mines, tracers, muzzle-flash lights |
| `js/ai.js` | Boomer's state machine, polar navigation + the design doc's low-light behaviours (dark aim penalty, muzzle reveal, laser dodge, shadow/light seeking) |
| `js/pickups.js` | Parachute crates descending radially: ammo + med-kits (35%, +35 HP); collection emits typed `events` drained by game.js |
| `js/grapple.js` | Grapple hook (F): straight-flight hook, taut-rope pendulum constraint applied after player integration, reel-in on jump-held |
| `js/meteors.js` | Meteor storms (menu toggle): warned sector bombardments feeding the standard explosion pipeline |
| `js/changelog.js` | Abbreviated feature log for the menu's What's New panel — keep in sync with FEATURES.md |
| `js/particles.js` | World-space particles under radial gravity |
| `js/maps.js` | 4 ring themes (Grasslands, Desert, Urban Ring, Volcanic) generated in polar space; registers static lights |
| `js/ui.js` | HUD, ring minimap, menus (map / difficulty / ring size / three mode toggles / What's New), damage + heal + headshot numbers, screen shake |
| `js/gravity.js` | Gravity model: constant-magnitude by default (no escape velocity); optional inverse-square falloff (low-orbit mode) via `gravityScale(r)`, used by every system that integrates gravity |

Low-orbit mode extras: E toggles slot 0 Dig↔Jetpack (`player.jetpackMode`,
finite `player.fuel`, thrust handled in `game._updatePlaying`); an
atmosphere ceiling (`ATMOSPHERE` in constants) suffocates players above
`ringR + 380` — applies to both players for fairness. The AI does not yet
fly (future work: aerial behaviours + counter-play).
| `js/game.js` | Orchestrator: states, main loop, input→fire branching, explosion processing, round flow |

## Key design decisions

- **Physics is Cartesian, terrain is polar.** Entities store world (x, y) and
  velocities; gravity is `v -= normalize(pos) * G`. This is exactly equivalent
  to polar integration but avoids ω–r coupling bugs. All terrain queries
  convert to (theta, r) at the sampling point.
- **Camera transform is rigid (rotation + translation), not a projection.**
  Sprites are positioned exactly; the visible curvature comes solely from the
  terrain shader sampling the polar grid per pixel.
- **Terrain texture = game state.** The `Uint8Array` material grid is uploaded
  directly as an R8 texture; destruction marks dirty column ranges which are
  re-uploaded via `texSubImage2D` (UNPACK_ROW_LENGTH/SKIP_PIXELS).
- **A second 1-px-high texture carries per-column surface height**, enabling
  cheap depth shading and cave darkening in the shader; it doubles as the
  minimap silhouette source (`terrain.surfaceR`).
- **Lighting is one model used three ways**: shader uniforms (terrain),
  `getLightMul` (sprite tinting), `getBrightness` (AI behaviour). Keep them in
  sync if the falloff formula changes.
- **Weapon/AI tuning carries over from Boomer 2D verbatim** so the two games
  feel related; retune in `constants.js` only.
- Self-damage, finite ammo + crates, sudden-death round timer: same design
  principles as Boomer 2D (see `../boomer/CLAUDE.md`).

## Conventions

- British spellings in comments and user-facing text
- Conventional commits (`feat:`, `fix:`, …)
- Constants centralised in `constants.js`
- No build step or bundling

## Known quirks / open items

- The AI does not use the grapple hook (like the jetpack: future work —
  it would need swing planning and counter-play). Headshots deliberately
  favour the human: the AI aims at body centre.
- Feature programme log: `FEATURES.md` (rationale, prioritisation,
  playtest records). New features get an entry there AND an abbreviated
  one in `js/changelog.js` (What's New panel).

- The AI aims with a locally-flat approximation (plus fixed outward arc
  compensation); at very long arc distances it under-leads. Good enough for
  ≤500 px engagements, which is where the state machine fights.
- Hitscan sniper and its laser sight are straight world lines (light doesn't
  curve); projectiles do curve. Intentional.
- Player movement integration is sub-stepped at ≤4 px per collision check
  (do not revert to single-step: bunny-hop speeds phase through thin walls).
  Clamber (wall-cling/wall-jump) state lives on Player; tuning in `CLAMBER`.
- `boxCollides` samples the box perimeter at 1 px (do not coarsen it: the
  dig push guard relies on it to stop thin slivers being phased through).
  Player movement resolvers still sample every 4 px across the body — same
  tolerance as flat Boomer.
- Dig invariants (mirrored in flat Boomer — keep in sync): the bore
  (blastRadius 20 → 40 px) must exceed the player height (34 px) with
  margin for aim jitter; cumulative digs apply UNIFORM power (no falloff)
  so bores have no impassable rim lips; the push ray-march checks only the
  LEADING half of the body (inset 3 px radially) at 1 px steps; push per
  dig ≤ meleeRange × 0.25 so consecutive bores double-cover multi-hit
  materials at head height. Breaking any of these either re-opens
  phase-through-terrain digging or deadlocks tunnelling.
- Ring size changes rebuild Terrain/Camera at match start
  (`game._startMatch`); the renderer re-allocates its textures via
  `attachTerrain`.
- No responsive canvas scaling (fixed 1200×700), same as Boomer 2D.
