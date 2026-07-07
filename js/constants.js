/**
 * Boomer World - Game Constants & Configuration
 * All tuneable values live here for easy balancing.
 *
 * The world is the inner surface of a ring. Positions are world Cartesian
 * coordinates centred on the ring's centre; gravity points towards (0,0).
 * Terrain is stored in a polar (theta, r) grid — see terrain.js.
 */

// ── Canvas / Viewport ───────────────────────────────────────────────
export const CANVAS_WIDTH  = 1200;
export const CANVAS_HEIGHT = 700;

// Screen anchor: the world point at (camera angle, anchor radius) maps here.
export const ANCHOR_SCREEN_X = CANVAS_WIDTH / 2;
export const ANCHOR_SCREEN_Y = 520;

// ── Ring geometry ───────────────────────────────────────────────────
// R is the nominal terrain surface radius. Terrain occupies
// [R - TERRAIN_DEPTH, R + TERRAIN_HEADROOM].
export const RING_SIZES = Object.freeze({
    SMALL:  { key: 'SMALL',  label: 'Small',  R: 750,  blurb: 'tight curves' },
    MEDIUM: { key: 'MEDIUM', label: 'Medium', R: 1150, blurb: 'balanced' },
    LARGE:  { key: 'LARGE',  label: 'Large',  R: 1750, blurb: 'gentle arc' },
});
export const DEFAULT_RING = 'MEDIUM';

export const TERRAIN_DEPTH    = 280;  // px of terrain below the nominal surface
export const TERRAIN_HEADROOM = 160;  // px of buildable space above nominal surface
export const HEIGHT_VARIATION = 90;   // heightmap amplitude (px)

// Angular resolution: target arc length per terrain texel (px)
export const ARC_PER_TEXEL = 1.6;
export const MAX_THETA_STEPS = 8192;

// ── Solar lighting ──────────────────────────────────────────────────
export const SUN = Object.freeze({
    AMBIENT:       0.22,   // base brightness on the dark side (overridden per map)
    WARM_TINT:     [1.0, 0.95, 0.85],  // sunlit side colour multiplier
    COOL_TINT:     [0.70, 0.75, 0.90], // shadow side colour multiplier
    ORBIT_PERIOD:  240000, // ms for a full orbit when dynamic sun is enabled
    DEFAULT_ANGLE: -Math.PI / 3,
});

export const MAX_SHADER_LIGHTS = 16;

// ── Physics ─────────────────────────────────────────────────────────
// Same tuning as flat Boomer: gravity is applied radially towards the
// ring centre, movement/friction act along the local tangent.
export const GRAVITY          = 0.35;
export const TERMINAL_VELOCITY = 12;
export const FRICTION         = 0.85;
export const AIR_FRICTION     = 0.98;

// ── Player ──────────────────────────────────────────────────────────
export const PLAYER_WIDTH   = 20;
export const PLAYER_HEIGHT  = 34;
export const PLAYER_SPEED   = 2.8;
export const JUMP_SPEED     = 7.5;   // outward (radial) jump impulse
export const MAX_HEALTH     = 100;
export const DAMAGE_FLASH_DURATION = 150;  // ms

// ── Clamber (wall-cling + wall-jump) ────────────────────────────────
// Jumping onto a near-vertical face while pressing towards it grants a
// brief grip window: fall is slowed to a wall-slide, and a fresh jump
// press launches up and away. Chain jumps to clamber over buildings —
// the "over" alternative to digging "through".
export const CLAMBER = Object.freeze({
    GRIP_TIME:   450,  // ms of grip per catch; expires → slide off, re-catch needs broken contact
    SLIDE_SPEED: 1.2,  // max inward slide speed while gripping (px/frame)
    JUMP_PUSH:   3.5,  // tangential push-off on a wall-jump (px/frame)
});

// ── Grapple hook (F key) ────────────────────────────────────────────
// A pendulum under radial gravity: the third traversal route.
export const GRAPPLE = Object.freeze({
    MAX_RANGE:  560,    // rope length budget — hooks that don't bite fizzle
    HOOK_SPEED: 26,     // px/frame hook flight speed (straight line)
    REEL_SPEED: 2.4,    // px/frame reel-in while holding jump
    MIN_LEN:    40,     // cannot reel closer to the anchor than this
    // Tangential drag while roped. Ordinary AIR_FRICTION (0.98) bleeds ~90%
    // of swing speed per pendulum period — swings died before completing an
    // arc. The rope carries you: swings must keep their energy.
    SWING_AIR_FRICTION: 0.998,
});

// ── Material types (terrain) ────────────────────────────────────────
export const MAT = Object.freeze({
    AIR:   0,
    DIRT:  1,
    ROCK:  2,
    GRASS: 3,
    SAND:  4,
    BRICK: 5,
    LAVA:  6,
    SNOW:  7,
});

// Destruction resistance per material (higher = harder to destroy)
export const MAT_RESISTANCE = Object.freeze({
    [MAT.AIR]:   0,
    [MAT.DIRT]:  1.0,
    [MAT.ROCK]:  2.5,
    [MAT.GRASS]: 0.8,
    [MAT.SAND]:  0.6,
    [MAT.BRICK]: 2.0,
    [MAT.LAVA]:  0,     // lava is not destructible but is passable (damages)
    [MAT.SNOW]:  0.4,
});

// Material colours (RGB 0-255) — uploaded to the terrain shader palette
export const MAT_COLOURS = Object.freeze({
    [MAT.AIR]:   [0, 0, 0],
    [MAT.DIRT]:  [139, 90, 43],
    [MAT.ROCK]:  [128, 128, 128],
    [MAT.GRASS]: [60, 150, 40],
    [MAT.SAND]:  [210, 190, 130],
    [MAT.BRICK]: [180, 80, 60],
    [MAT.LAVA]:  [230, 60, 20],
    [MAT.SNOW]:  [235, 240, 248],
});

// ── Weapon definitions (carried over from Boomer 2D) ────────────────
export const WEAPONS = Object.freeze({
    DIGGER: {
        id:              'digger',
        name:            'Dig',
        damage:          20,
        blastRadius:     20,   // bore diameter 40px — big enough that jittered digs still clear a passable tunnel
        terrainDestruct: 1.0,
        speed:           0,
        gravity:         0,
        cooldown:        400,
        knockback:       3,
        pellets:         1,
        spread:          0,
        bounces:         0,
        fuseTime:        0,
        trailColour:     [180, 140, 100],
        projRadius:      0,
        colour:          '#a86',
        ammo:            null,
        melee:           true,
        meleeRange:      40,
        meleeArc:        0.8,
        digPower:        1.8,
    },
    ROCKET_LAUNCHER: {
        id:              'rocket',
        name:            'Rocket Launcher',
        damage:          35,
        blastRadius:     42,
        terrainDestruct: 1.0,
        speed:           9,
        gravity:         0.08,
        cooldown:        1400,
        knockback:       8,
        pellets:         1,
        spread:          0,
        bounces:         0,
        fuseTime:        0,
        trailColour:     [255, 150, 50],
        projRadius:      4,
        colour:          '#e84',
        ammo:            null,
    },
    SHOTGUN: {
        id:              'shotgun',
        name:            'Shotgun',
        damage:          9,
        blastRadius:     6,
        terrainDestruct: 0.5,
        speed:           12,
        gravity:         0.05,
        cooldown:        800,
        knockback:       2.5,
        pellets:         8,
        spread:          0.26,
        bounces:         0,
        fuseTime:        0,
        trailColour:     [255, 255, 180],
        projRadius:      2,
        maxRange:        400,
        colour:          '#cc8',
        ammo:            null,
    },
    GRENADE_LAUNCHER: {
        id:              'grenade',
        name:            'Grenade',
        damage:          56,
        blastRadius:     48,
        terrainDestruct: 0.85,
        speed:           12,
        gravity:         0.07,
        cooldown:        1100,
        knockback:       6,
        pellets:         1,
        spread:          0,
        bounces:         3,
        fuseTime:        2500,
        trailColour:     [100, 200, 100],
        projRadius:      5,
        colour:          '#6b4',
        chargeable:      true,
        minSpeed:        1.5,
        maxSpeed:        22,
        maxChargeTime:   1500,
        ammo:            8,
        ammoPickup:      4,
    },
    SNIPER_RIFLE: {
        id:              'sniper',
        name:            'Sniper',
        damage:          65,
        blastRadius:     3,
        terrainDestruct: 0.1,
        speed:           32,
        gravity:         0.005,
        cooldown:        2000,
        knockback:       3,
        pellets:         1,
        spread:          0,
        bounces:         0,
        fuseTime:        0,
        trailColour:     [180, 210, 255],
        projRadius:      1.5,
        sighted:         true,
        maxSightTime:    3000,
        hitscan:         true,
        colour:          '#8af',
        ammo:            3,
        ammoPickup:      2,
    },
    CLUSTER_BOMB: {
        id:              'cluster',
        name:            'Cluster Bomb',
        damage:          15,
        blastRadius:     18,
        terrainDestruct: 0.7,
        speed:           12,
        gravity:         0.08,
        cooldown:        1800,
        knockback:       4,
        pellets:         1,
        spread:          0,
        bounces:         0,
        fuseTime:        0,
        trailColour:     [255, 200, 50],
        projRadius:      5,
        colour:          '#fa5',
        chargeable:      true,
        minSpeed:        1.5,
        maxSpeed:        23,
        maxChargeTime:   1500,
        clusterCount:    5,
        clusterSpread:   0.8,
        subBlastRadius:  14,
        subDamage:       15,
        subTerrainDestruct: 0.5,
        ammo:            2,
        ammoPickup:      1,
        mineProximity:   30,
        mineLifetime:    10000,
    },
});

export const WEAPON_LIST = [
    WEAPONS.DIGGER,
    WEAPONS.ROCKET_LAUNCHER,
    WEAPONS.SHOTGUN,
    WEAPONS.GRENADE_LAUNCHER,
    WEAPONS.SNIPER_RIFLE,
    WEAPONS.CLUSTER_BOMB,
];

// Muzzle flash light per weapon: [radius, intensity, r, g, b, duration ms]
export const MUZZLE_FLASH = Object.freeze({
    digger:  null,
    rocket:  { radius: 100, intensity: 0.9, colour: [255, 180, 90],  duration: 220 },
    shotgun: { radius: 120, intensity: 0.8, colour: [255, 225, 150], duration: 130 },
    grenade: { radius: 60,  intensity: 0.5, colour: [200, 255, 180], duration: 150 },
    sniper:  { radius: 70,  intensity: 1.0, colour: [255, 255, 255], duration: 120 },
    cluster: { radius: 60,  intensity: 0.5, colour: [255, 210, 120], duration: 150 },
});

// ── AI difficulty presets ───────────────────────────────────────────
export const AI_DIFFICULTY = Object.freeze({
    TRAINING: {
        label:        'Training',
        passive:       true,
        aimOffset:     1.0,
        reactionTime:  99999,
        fireRateMult:  0,
        moveSkill:     0,
        dodgeChance:   0,
        weaponSwitch:  0,
        healDelay:     2000,
    },
    EASY: {
        label:        'Easy',
        aimOffset:     0.45,
        reactionTime:  1400,
        fireRateMult:  0.5,
        moveSkill:     0.3,
        dodgeChance:   0.1,
        weaponSwitch:  0.05,
        seeksLight:    true,   // low-skill AI drifts towards lit areas
    },
    MEDIUM: {
        label:        'Medium',
        aimOffset:     0.18,
        reactionTime:  700,
        fireRateMult:  0.8,
        moveSkill:     0.6,
        dodgeChance:   0.35,
        weaponSwitch:  0.15,
    },
    HARD: {
        label:        'Hard',
        aimOffset:     0.06,
        reactionTime:  250,
        fireRateMult:  1.0,
        moveSkill:     0.9,
        dodgeChance:   0.65,
        weaponSwitch:  0.3,
        seeksShadow:   true,   // high-skill AI prefers fighting from the dark
    },
});

// ── AI lighting behaviour (see BOOMER_WORLD.md §AI behaviour in low light)
export const AI_LIGHT = Object.freeze({
    // aim jitter multiplier at full darkness (lerps to 1.0 in full light)
    DARK_AIM_MULT:      2.2,
    // reaction time multiplier when the target is in shadow
    DARK_REACTION_MULT: 1.6,
    // ms after the target fires during which the darkness penalty is waived
    MUZZLE_REVEAL_MS:   350,
    // brightness below which a target counts as "in shadow"
    SHADOW_THRESHOLD:   0.42,
});

// ── Jetpack (low-orbit mode only; E toggles slot 0 between Dig and Jetpack)
export const JETPACK = Object.freeze({
    FUEL_MAX:     100,   // per round — a finite resource, like ammo
    BURN_PER_SEC: 26,    // ≈3.8s of total thrust
    THRUST:       0.55,  // px/frame² towards the cursor (surface gravity is 0.35)
});

// ── Atmosphere (low-orbit mode) ────────────────────────────────────
// Fly too far above the ring surface and the air runs out.
export const ATMOSPHERE = Object.freeze({
    CEILING:     380,   // px above the nominal surface where the air ends
    WARN_MARGIN: 80,    // amber warning starts this far below the ceiling
    TICK_MS:     600,   // suffocation damage cadence
    TICK_DMG:    4,     // hp per tick above the ceiling
});

// ── Headshots ───────────────────────────────────────────────────────
// Direct hits whose impact point lands in the head zone (upper part of
// the rotated body box) deal bonus damage. Blast splash is unaffected.
export const HEADSHOT = Object.freeze({
    MULT: 1.4,   // sniper 65 → 91: still not a one-shot from full health
    ZONE: 0.25,  // impact offset above this fraction of halfH = headshot
});

// ── Meteor storms (menu toggle, default off) ───────────────────────
export const METEORS = Object.freeze({
    INTERVAL_MIN: 25000,  // ms between storms (randomised in this band)
    INTERVAL_MAX: 45000,
    WARNING_MS:   2600,   // banner lead time before the first rock
    COUNT_MIN:    8,
    COUNT_MAX:    12,
    SPREAD_ARC:   420,    // arc px half-width of the bombarded sector
    SPAWN_ALT:    700,    // spawn height above the local surface
    SPEED_MIN:    7,      // initial inward speed (px/frame)
    SPEED_MAX:    11,
    TERMINAL_VEL: 16,     // gravity accelerates them to at most this
    TANGENT_JITTER: 2.5,  // sideways velocity component
    BLAST_RADIUS: 34,
    DAMAGE:       26,
    STAGGER_MS:   3200,   // impacts spread over this window
});

// ── Dig damage decay ───────────────────────────────────────────────
export const DIG_DAMAGE_DECAY = 0.3;  // damage units per second

// ── Particle presets ────────────────────────────────────────────────
export const MAX_PARTICLES = 300;

// ── Ammo crate config ──────────────────────────────────────────────
export const CRATE = Object.freeze({
    WIDTH:            16,
    HEIGHT:           12,
    SPAWN_ALTITUDE:   380,    // px above the local surface at spawn
    PARACHUTE_SPEED:  0.4,    // radial descent px per frame-unit (dt/16)
    FREEFALL_GRAVITY: 0.25,
    TERMINAL_VEL:     6,
    PARACHUTE_HP:     10,
    SPAWN_INTERVAL:   18000,
    INITIAL_CRATES:   2,
    MIN_PLAYER_ARC:   180,    // min arc px from any player when spawning
    LAND_DESTROY_VEL: 4,
    MEDKIT_CHANCE:    0.35,   // share of drops that are med-kits, not ammo
    MEDKIT_HEAL:      35,     // hp restored on collection (capped at max)
});

// ── Round / scoring ─────────────────────────────────────────────────
export const ROUNDS_TO_WIN = 3;
export const ROUND_START_DELAY = 2000;
export const ROUND_TIME_LIMIT = 90000;  // ring maps are bigger — 90s rounds
export const SUDDEN_DEATH_DRAW_DELAY = 2000;
