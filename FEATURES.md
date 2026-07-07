# Boomer World — Feature Log

An autonomously proposed, prioritised and implemented feature programme
(July 2026). Abbreviated entries appear in-game under **What's New** on the
main menu (`js/changelog.js` — keep the two in sync when adding entries).

## Design principles used to prioritise

1. **Deepen what is distinctive.** Boomer World's identity is radial
   gravity, solar light, and traversal *choice* (through via dig, over via
   clamber, above via jetpack). Features that exploit those systems beat
   generic genre content.
2. **Leverage before building.** Prefer features that reuse the existing
   explosion, light, crate and particle plumbing.
3. **Defaults stay balanced.** Anything that greatly changes match dynamics
   ships as a menu toggle (like Orbiting Sun and Low-Orbit Gravity), not as
   the default. Skill-depth or economy refinements can be defaults.
4. **Iterate then revise.** Each feature lands as a first-cut commit, gets
   playtested in the browser harness, then receives a tuning commit.

## The slate

| # | Feature | Default? | Status |
|---|---|---|---|
| 1 | Grapple hook | On (it is a tool, with skill + exposure costs) | ✅ Shipped |
| 2 | Meteor storms | Menu toggle, default off | ✅ Shipped |
| 3 | Med-kit crates | On (low frequency) | ✅ Shipped |
| 4 | Headshots | On | ✅ Shipped |

Considered and deferred: weapon upgrade trees and character classes (large
scope, better after multiplayer prerequisites), lava flow simulation
(map-specific payoff), homing missile (overlaps rocket's role), best-of-N
menu option (low gameplay value). Multiplayer groundwork remains logged in
`../boomer/TODO.md`.

---

## 1. Grapple hook — *the swing route*

**What:** Press **F** to fire a hook towards the cursor. If it bites
terrain within range the rope goes taut: you swing as a pendulum under
radial gravity, pumping with A/D. Hold **W** to reel in (climb), press
**F** again (or wall-land) to release, keeping your momentum. Firing the
hook again re-throws it.

**Why first:** a pendulum under *radial* gravity is the most
boomerworld-specific mechanic available — swings curve with the world, and
a well-timed release turns stored swing into a ballistic arc that can
orbit. It also completes the traversal triad on tall Urban towers: dig
through, clamber over, or hook the roof and swing past. Costs that keep it
honest: you are airborne and exposed the whole time, the rope needs a
terrain anchor (no rope in open space), and blasts sever your line.

**Status / tuning notes:** ✅ Shipped (`92748e5` + tuning revision)
- v1: hook range 560, flight 26 px/frame raycast in ≤4 px steps, reel
  2.4 px/frame down to a 40 px minimum, F releases, knockback severs,
  destroyed anchor terrain drops the hook. The taut-rope projection is
  skipped when it would embed the body in terrain (velocity is cut
  instead), so swings cannot phase into walls. AI does not grapple in v1
  (future work, like the jetpack).
- Playtest (scripted harness): anchor bite, 560 px fizzle, reel 100→40,
  F-release momentum carry and knockback sever all verified; rope
  stretched 0.00 px across 240 constrained frames.
- Revision after playtest: generic air friction (0.98/frame) bled ~90% of
  swing speed per pendulum period — swings died mid-arc. While roped,
  tangential drag is now 0.998 (`GRAPPLE.SWING_AIR_FRICTION`); measured
  amplitude retention rose to 76% per period (70 px → 53 px), so a swing
  survives long enough to pump with A/D and release ballistically.

## 2. Meteor storms — *the sky is a weapon* (menu toggle)

**What:** With **Meteors** enabled, every ~25–45 s a storm warning sounds:
a sector of the ring is bombarded by glowing meteors that fall radially
inward, tearing craters, hurting anyone caught in the open, and lighting
the night side as they burn. Storms favour the sector the players occupy —
sheltering (or digging in) matters.

**Why:** it turns the terrain-destruction engine into weather, resculpts
the map over long rounds, and creates forced-movement moments the AI's
dodge logic can already respond to. It rewrites match dynamics wholesale,
so it is a toggle, default off (principle 3).

**Status / tuning notes:** ✅ Shipped
- v1: storms every 25–45 s, 8–12 rocks staggered over 3.2 s across an
  ±420 px arc sector biased to a random living player, warning banner
  2.6 s ahead, blast radius 34, damage 26, terminal velocity 16 px/frame,
  4 px ray-stepped collision (rocks cannot skip thin roofs). Impacts feed
  the standard explosion pipeline, so they also shred crate parachutes.
- Playtest (scripted harness): full lifecycle verified — warning shows
  and clears, 9 rocks spawned (max 6 airborne), sector surface eroded by
  ~15 px on average across 1000 px of arc, storm ended and rescheduled
  within the 25–45 s band; a forced direct hit dealt the full 26 damage.
  Visuals: glowing halos + trails read clearly against the night sky.

## 3. Med-kit crates — *contested healing*

**What:** Some parachute drops (~1 in 3) are white med-kit crates that
restore 35 HP on collection instead of ammo. Same parachute rules — shoot
the chute and the kit smashes on impact.

**Why:** crates are already contested map-control points; adding health to
the drop table gives the losing player a comeback route and a reason for
both players to break cover. Low frequency keeps it a refinement, not a
dynamics change → default on.

**Status / tuning notes:** ✅ Shipped
- v1: 35% of spawns are med-kits, +35 HP capped at max health, green heal
  number on pickup, white/red-cross skin (green dot on the minimap). The
  AI collects by touch — it does not path to crates yet. Crate collection
  now emits typed events (`pickups.events`) drained by game.js, replacing
  the old count-comparison hack for the pickup sound.
- Playtest (scripted harness): heal 50→85, cap 90→100 (wasted overheal is
  intentional, as in Worms), 72/200 spawns were med-kits (36% ≈ target),
  kit + cross legible on the night side next to a wooden ammo crate.

## 4. Headshots — *precision pays*

**What:** A direct hit whose impact point lands in the head zone (top of
the rotated body box) deals **1.4×** damage and shows a gold "HEADSHOT"
number. Applies to any direct-contact hit; the sniper benefits most
(65 → 91, still not a one-shot kill from full health).

**Why:** pure skill depth with zero new content: it differentiates a
carefully sighted sniper shot from a body graze and makes the laser-sight
hold time a real aim-steadying decision. Blast splash is unaffected, so
explosive spam gains nothing.

**Status / tuning notes:** ✅ Shipped
- v1: a direct hit is a headshot when its impact point lies more than
  25% of halfH outward of the body centre (the drawn head spans roughly
  +2 to +16 of ±17, so the zone matches the sprite). Damage ×1.4, gold
  oversized number with a HEADSHOT caption. All direct-contact hits
  qualify — sniper, rockets, even a shovel to the head — but blast
  splash never does. The AI aims at body centre, so the bonus rewards
  human precision without silently buffing Hard difficulty.
- Playtest (scripted harness): sniper to the head 100→9 hp (65 × 1.4 =
  91), to the body 100→35 hp (65); gold HEADSHOT number renders.
