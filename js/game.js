/**
 * Boomer World - Main Game Controller
 * Owns game states, the main loop, and wires all systems together.
 * Rendering is split across two stacked canvases:
 *   - terrain-canvas: WebGL shader (terrain, sky, lighting) — renderer.js
 *   - overlay-canvas: 2D context (sprites, particles, UI) — drawn here
 */

import {
    CANVAS_WIDTH, CANVAS_HEIGHT,
    MAX_HEALTH, ROUNDS_TO_WIN, ROUND_START_DELAY,
    ROUND_TIME_LIMIT, SUDDEN_DEATH_DRAW_DELAY,
    AI_DIFFICULTY, RING_SIZES, DEFAULT_RING, SUN,
    JETPACK, ATMOSPHERE, HEADSHOT,
} from './constants.js';
import { dist, clamp, randRange, normaliseAngle } from './utils.js';
import { InputManager } from './input.js';
import { Terrain } from './terrain.js';
import { Renderer } from './renderer.js';
import { Camera } from './camera.js';
import { LightSystem } from './lights.js';
import { ParticleSystem } from './particles.js';
import { WeaponSystem } from './weapons.js';
import { MeteorSystem } from './meteors.js';
import { Player } from './player.js';
import { AIController } from './ai.js';
import { PickupSystem } from './pickups.js';
import { MAP_DEFS, generateMap, findSpawn } from './maps.js';
import {
    drawHUD, drawMainMenu, drawRoundOver, drawMatchOver,
    drawCountdown, drawTimesUp, drawChargeIndicator,
    spawnDamageNumber, spawnHealNumber, clearDamageNumbers,
    triggerScreenShake, getScreenShake, updateScreenShake,
} from './ui.js';
import { resumeAudio, playHit, playVictory, playPickup } from './audio.js';
import { setGravityFalloff, isLowOrbit } from './gravity.js';

const STATE = Object.freeze({
    MENU:       'menu',
    COUNTDOWN:  'countdown',
    PLAYING:    'playing',
    ROUND_OVER: 'round_over',
    MATCH_OVER: 'match_over',
});

export class Game {
    /**
     * @param {HTMLCanvasElement} terrainCanvas
     * @param {HTMLCanvasElement} overlayCanvas
     */
    constructor(terrainCanvas, overlayCanvas) {
        this.overlay = overlayCanvas;
        this.ctx = overlayCanvas.getContext('2d');

        this.renderer = new Renderer(terrainCanvas);

        // Core systems (terrain is created per match for the chosen ring size)
        this.input     = new InputManager(overlayCanvas);
        this.lights    = new LightSystem();
        this.particles = new ParticleSystem();

        this.ringKey = DEFAULT_RING;
        this.terrain = new Terrain(RING_SIZES[this.ringKey].R);
        this.camera  = new Camera(this.terrain.ringR);
        this.weapons = new WeaponSystem(this.terrain, this.particles, this.lights);
        this.pickups = new PickupSystem(this.terrain);
        this.meteors = new MeteorSystem(this.terrain, this.particles, this.lights, this.weapons);

        // Players
        this.players = [
            new Player(0, '#4488ff', 'You'),
            new Player(1, '#ff4444', 'Bot'),
        ];
        this.weapons.players = this.players;

        // AI
        this.ai = new AIController(
            this.players[1], this.players[0],
            this.terrain, this.weapons, this.lights, 'MEDIUM'
        );

        // Game state
        this.state       = STATE.MENU;
        this.lastTime    = 0;
        this.roundWinner = null;

        // Menu state
        this.sel = {
            map: 0,
            difficulty: 'MEDIUM',
            ring: DEFAULT_RING,
            orbitSun: false,
            lowOrbit: false,
            meteors: false,
        };
        this.menuHover = {};
        this.menuRegions = null;
        this.showChangelog = false;

        // Timers
        this.countdownTimer = 0;
        this.countdownText  = '';
        this.roundOverTimer = 0;
        this.roundTimer = 0;
        this.timesUp = false;
        this.timesUpDraw = false;

        // Training mode heal tracking
        this._trainingHealTimer = 0;
        this._trainingLastHP    = MAX_HEALTH;

        this._loop = this._loop.bind(this);
    }

    start() {
        this.lastTime = performance.now();
        requestAnimationFrame(this._loop);
    }

    _loop(timestamp) {
        const dt = Math.min(timestamp - this.lastTime, 50);
        this.lastTime = timestamp;

        this._update(dt, timestamp);
        this._draw(timestamp);

        this.input.endFrame();
        requestAnimationFrame(this._loop);
    }

    // ── Update ──────────────────────────────────────────────────────

    _update(dt, now) {
        switch (this.state) {
            case STATE.MENU:       this._updateMenu(dt, now); break;
            case STATE.COUNTDOWN:  this._updateCountdown(dt, now); break;
            case STATE.PLAYING:    this._updatePlaying(dt, now); break;
            case STATE.ROUND_OVER: this._updateRoundOver(dt, now); break;
            case STATE.MATCH_OVER: this._updateMatchOver(dt, now); break;
        }
    }

    _updateMenu(dt, now) {
        if (this.menuRegions) {
            const mx = this.input.mouseX;
            const my = this.input.mouseY;
            const inside = (r) => r && mx >= r.x && mx <= r.x + r.w && my >= r.y && my <= r.y + r.h;
            this.menuHover = { map: null, diff: null, ring: null, sun: false, grav: false,
                meteor: false, start: false, news: false, newsClose: false };

            // While the What's New panel is open it swallows all clicks
            if (this.showChangelog) {
                if (inside(this.menuRegions.newsCloseRegion)) {
                    this.menuHover.newsClose = true;
                    if (this.input.mouseJustPressed) this.showChangelog = false;
                } else if (this.input.mouseJustPressed || this.input.wasPressed('escape')) {
                    this.showChangelog = false;
                }
                return;
            }
            if (inside(this.menuRegions.newsRegion)) {
                this.menuHover.news = true;
                if (this.input.mouseJustPressed) {
                    this.showChangelog = true;
                    return;
                }
            }

            for (const r of this.menuRegions.mapRegions) {
                if (inside(r)) {
                    this.menuHover.map = r.index;
                    if (this.input.mouseJustPressed) {
                        this.sel.map = r.index;
                        resumeAudio();
                    }
                }
            }
            for (const r of this.menuRegions.diffRegions) {
                if (inside(r)) {
                    this.menuHover.diff = r.key;
                    if (this.input.mouseJustPressed) {
                        this.sel.difficulty = r.key;
                        resumeAudio();
                    }
                }
            }
            for (const r of this.menuRegions.ringRegions) {
                if (inside(r)) {
                    this.menuHover.ring = r.key;
                    if (this.input.mouseJustPressed) {
                        this.sel.ring = r.key;
                        resumeAudio();
                    }
                }
            }
            if (inside(this.menuRegions.sunRegion)) {
                this.menuHover.sun = true;
                if (this.input.mouseJustPressed) {
                    this.sel.orbitSun = !this.sel.orbitSun;
                    resumeAudio();
                }
            }
            if (inside(this.menuRegions.gravRegion)) {
                this.menuHover.grav = true;
                if (this.input.mouseJustPressed) {
                    this.sel.lowOrbit = !this.sel.lowOrbit;
                    resumeAudio();
                }
            }
            if (inside(this.menuRegions.meteorRegion)) {
                this.menuHover.meteor = true;
                if (this.input.mouseJustPressed) {
                    this.sel.meteors = !this.sel.meteors;
                    resumeAudio();
                }
            }
            if (inside(this.menuRegions.startRegion)) {
                this.menuHover.start = true;
                if (this.input.mouseJustPressed) {
                    resumeAudio();
                    this._startMatch();
                }
            }
        }

        if (this.input.wasPressed('enter')) {
            resumeAudio();
            this._startMatch();
        }
    }

    _updateCountdown(dt, now) {
        if (this.input.wasPressed('escape')) {
            this._returnToMenu();
            return;
        }

        this._updateWorldAmbience(dt, now);

        this.countdownTimer -= dt;
        if (this.countdownTimer > 1500)      this.countdownText = '3';
        else if (this.countdownTimer > 1000) this.countdownText = '2';
        else if (this.countdownTimer > 500)  this.countdownText = '1';
        else if (this.countdownTimer > 0)    this.countdownText = 'FIGHT!';
        else this.state = STATE.PLAYING;
    }

    /** Sun orbit + camera tracking + light bookkeeping (shared by states). */
    _updateWorldAmbience(dt, now) {
        if (this.sel.orbitSun) {
            this.lights.sunAngle = normaliseAngle(
                this.lights.sunAngle + (dt / SUN.ORBIT_PERIOD) * Math.PI * 2);
        }
        const human = this.players[0];
        if (!human.dead) {
            this.camera.follow(human.theta, human.r, dt);
        }
        const shake = getScreenShake();
        this.camera.setShake(shake.x, shake.y);
        updateScreenShake(dt);
    }

    _updatePlaying(dt, now) {
        // ── Human input ─────────────────────────────────────────────
        const human = this.players[0];
        let moveDir = 0;
        if (this.input.isDown('a') || this.input.isDown('arrowleft'))  moveDir -= 1;
        if (this.input.isDown('d') || this.input.isDown('arrowright')) moveDir += 1;
        const jump = this.input.isDown('w') || this.input.isDown('arrowup') || this.input.isDown(' ');
        human.applyInput(moveDir, jump);

        // Aim at the mouse (converted into world coordinates)
        const aimWorld = this.camera.screenToWorld(this.input.mouseX, this.input.mouseY);
        human.aimAt(aimWorld.x, aimWorld.y);

        // Fire — branched by weapon type (identical flow to Boomer 2D)
        if (human.weapon.sighted) {
            if (this.input.mouseJustPressed && human.canFire(now)) {
                human.startSighting(now);
            }
            if (human.sighting) {
                const frac = human.getSightFraction(now);
                if (!this.input.mouseDown || frac >= 1) {
                    human.releaseSighting();
                    const muzzle = human.getMuzzle();
                    this.weapons.fire(human.weapon, muzzle.x, muzzle.y, human.aimAngle, human.index);
                    human.consumeAmmo();
                    human.lastFireTime = now;
                }
            }
        } else if (human.weapon.chargeable) {
            if (this.input.mouseJustPressed && human.canFire(now)) {
                human.startCharge(now);
            }
            if (human.charging && !this.input.mouseDown) {
                const charge = human.releaseCharge(now);
                const muzzle = human.getMuzzle();
                this.weapons.fire(human.weapon, muzzle.x, muzzle.y, human.aimAngle,
                    human.index, charge, human.clusterMineMode);
                human.consumeAmmo();
                human.lastFireTime = now;
            }
        } else if (human.weapon.melee && human.jetpackMode) {
            // ── Jetpack: hold fire to thrust towards the cursor ──
            if (this.input.mouseDown && human.fuel > 0) {
                const dtF = dt / 16;
                human.fuel = Math.max(0, human.fuel - JETPACK.BURN_PER_SEC * dt / 1000);
                const ax = Math.cos(human.aimAngle);
                const ay = Math.sin(human.aimAngle);
                human.vx += ax * JETPACK.THRUST * dtF;
                human.vy += ay * JETPACK.THRUST * dtF;
                human.onGround = false;

                // Exhaust flame + thruster glow — flying at night gives you away
                for (let i = 0; i < 2; i++) {
                    this.particles.emitTrail(
                        human.x - ax * 16, human.y - ay * 16,
                        [255, 170 + Math.random() * 60, 60]);
                }
                this.lights.addFrame(human.x, human.y, 75, 0.5, [255, 190, 110]);
            }
        } else if (human.weapon.melee) {
            if (this.input.mouseDown && human.canFire(now)) {
                const muzzle = human.getMuzzle();
                const destroyed = this.weapons.fire(human.weapon, muzzle.x, muzzle.y,
                    human.aimAngle, human.index);
                human.consumeAmmo();
                human.lastFireTime = now;

                // Push forward through freshly dug tunnels (tangential digs only)
                if (destroyed > 0) {
                    const f = human.frame();
                    const ax = Math.cos(human.aimAngle);
                    const ay = Math.sin(human.aimAngle);
                    const localAim = Math.atan2(-(ax * f.ux + ay * f.uy), ax * f.tx + ay * f.ty);
                    const absLocal = Math.abs(localAim);
                    const nearHorizontal = absLocal < Math.PI / 6 || absLocal > Math.PI - Math.PI / 6;
                    if (nearHorizontal) {
                        // Push per dig is capped so consecutive dig discs
                        // (R = 18 bore radius, h = 15 corridor half-height)
                        // so every corridor cell lies inside TWO consecutive
                        // dig discs — multi-hit materials (rock, brick) are
                        // then fully cleared at head/foot height and never
                        // leave single-hit rim crumbs that jam the tunnel.
                        const maxPush = human.weapon.meleeRange * 0.25;
                        // Ray-march in 1px steps — stop before entering solid
                        // terrain. Only the LEADING half of the body is
                        // checked (inset 2px radially, like the walking
                        // collision checks): the circular bore tapers at the
                        // tunnel mouth, so a rim lip grazing the trailing
                        // half must not veto progress into cleared space.
                        // Re-checking every 1px step means nothing can reach
                        // the trailing half without first crossing the
                        // leading-half check, so this cannot phase through
                        // intact material.
                        let pushDist = 0;
                        const step = 1;
                        while (pushDist + step <= maxPush) {
                            const nx = human.x + ax * (pushDist + step);
                            const ny = human.y + ay * (pushDist + step);
                            const fx = nx + ax * (human.halfW / 2);
                            const fy = ny + ay * (human.halfW / 2);
                            if (this.terrain.boxCollides(fx, fy, human.halfW / 2, human.halfH - 3)) break;
                            pushDist += step;
                        }
                        if (pushDist > 0) {
                            human.x += ax * pushDist;
                            human.y += ay * pushDist;
                        }
                    }
                }
            }
        } else {
            if (this.input.mouseDown && human.canFire(now)) {
                const muzzle = human.getMuzzle();
                this.weapons.fire(human.weapon, muzzle.x, muzzle.y, human.aimAngle, human.index);
                human.consumeAmmo();
                human.lastFireTime = now;
            }
        }

        // Weapon switching
        const switchWeapon = (idx) => {
            if (idx !== human.weaponIndex) { human.charging = false; human.sighting = false; }
            human.setWeapon(idx);
        };
        if (this.input.wasPressed('1')) switchWeapon(1);
        if (this.input.wasPressed('2')) switchWeapon(2);
        if (this.input.wasPressed('3')) switchWeapon(3);
        if (this.input.wasPressed('4')) switchWeapon(4);
        if (this.input.wasPressed('5')) switchWeapon(5);
        if (this.input.wasPressed('e')) switchWeapon(0);
        if (this.input.wasPressed('q')) { human.charging = false; human.sighting = false; human.nextWeapon(); }

        // Grapple hook: F throws towards the cursor / releases
        if (this.input.wasPressed('f') && !human.dead) {
            if (human.grapple.state !== 'idle') {
                human.grapple.release();
            } else {
                const m = human.getMuzzle();
                human.grapple.fire(m.x, m.y, human.aimAngle);
            }
        }

        // ── AI ──────────────────────────────────────────────────────
        this.ai.update(dt, now);

        // ── Physics ─────────────────────────────────────────────────
        for (const p of this.players) {
            p.updatePhysics(dt, this.terrain);

            // Rope constraint after integration (reel-in = jump held)
            p.grapple.update(dt, this.terrain, p, p._prevJumpHeld);

            // Scrape dust while wall-clinging (telegraphs the grip)
            if (p.clinging && Math.random() < 0.35) {
                const f = p.frame();
                this.particles.emitTrail(
                    p.x + f.tx * p.clingDir * p.halfW + f.ux * (Math.random() - 0.5) * 16,
                    p.y + f.ty * p.clingDir * p.halfW + f.uy * (Math.random() - 0.5) * 16,
                    [150, 140, 120]);
            }
        }
        this.terrain.decayDigDamage(dt);

        // ── Atmosphere: above the ceiling the air runs out ─────────
        if (isLowOrbit()) {
            for (const p of this.players) {
                if (p.dead) continue;
                const alt = p.r - this.terrain.ringR;
                if (alt > ATMOSPHERE.CEILING) {
                    p.thinAirTimer += dt;
                    if (p.thinAirTimer >= ATMOSPHERE.TICK_MS) {
                        p.thinAirTimer = 0;
                        p.takeDamage(ATMOSPHERE.TICK_DMG);
                        spawnDamageNumber(p.x, p.y, ATMOSPHERE.TICK_DMG);
                        playHit();
                    }
                } else {
                    p.thinAirTimer = 0;
                }
            }
        }

        // ── Lights & projectiles ────────────────────────────────────
        // Lights first: clears per-frame lights that weapons re-add below.
        this.lights.update(dt);
        this.weapons.update(dt, this.players);
        this.meteors.update(dt, this.players);

        // Process explosions → damage + knockback
        for (const exp of this.weapons.pendingExplosions) {
            const blastR = exp.blastRadius;
            for (const p of this.players) {
                if (p.dead) continue;
                const d = dist(exp.x, exp.y, p.x, p.y);
                const isDirectHit = exp.directHitPlayerIdx === p.index;

                if (isDirectHit || d < blastR) {
                    const falloff = isDirectHit ? 1 : 1 - (d / blastR);
                    let dmg = exp.damage * falloff;

                    // Headshot: the impact point of a direct hit lands in
                    // the head zone of the (rotated) body box
                    let headshot = false;
                    if (isDirectHit) {
                        const f = p.frame();
                        const b = (exp.x - p.x) * f.ux + (exp.y - p.y) * f.uy;
                        if (b > p.halfH * HEADSHOT.ZONE) {
                            headshot = true;
                            dmg *= HEADSHOT.MULT;
                        }
                    }

                    p.takeDamage(dmg);
                    p.applyKnockback(exp.x, exp.y, exp.knockback, blastR);
                    spawnDamageNumber(p.x, p.y, dmg, headshot);
                    playHit();
                    this.particles.emitHit(p.x, p.y);
                }
            }

            this.pickups.damageParachutes(exp.x, exp.y, blastR, exp.damage);
            triggerScreenShake(blastR * 0.15, 200);
        }
        this.weapons.pendingExplosions.length = 0;

        // ── Pickups ─────────────────────────────────────────────────
        this.pickups.update(dt, this.players);
        for (const ev of this.pickups.events) {
            playPickup();
            if (ev.kind === 'medkit' && ev.amount > 0) {
                spawnHealNumber(ev.x, ev.y, ev.amount);
            }
        }
        this.pickups.events.length = 0;

        // ── Particles / camera / sun ────────────────────────────────
        this.particles.update(dt);
        this._updateWorldAmbience(dt, now);

        // ── Training mode: restore bot HP after heal delay ──────────
        const diff = AI_DIFFICULTY[this.sel.difficulty];
        if (diff && diff.passive) {
            const bot = this.players[1];
            if (!bot.dead && bot.health < MAX_HEALTH) {
                if (bot.health < this._trainingLastHP) {
                    this._trainingHealTimer = 0;
                }
                this._trainingHealTimer += dt;
                if (this._trainingHealTimer >= (diff.healDelay || 2000)) {
                    bot.health = MAX_HEALTH;
                    this._trainingHealTimer = 0;
                }
            }
            this._trainingLastHP = bot.health;
        }

        // ── Round timer / sudden death ──────────────────────────────
        this.roundTimer -= dt;
        if (this.roundTimer <= 0 && !this.players.some(p => p.dead)) {
            this.roundTimer = 0;
            this.timesUp = true;
            const [p0, p1] = this.players;

            if (p0.health === p1.health) {
                this.timesUpDraw = true;
                this.roundWinner = null;
                this.state = STATE.ROUND_OVER;
                this.roundOverTimer = SUDDEN_DEATH_DRAW_DELAY;
            } else {
                const loser  = p0.health < p1.health ? p0 : p1;
                const winner = p0.health < p1.health ? p1 : p0;
                loser.health = 0;
                loser.dead = true;
                winner.wins++;
                this.roundWinner = winner;
                this.timesUpDraw = false;

                if (winner.wins >= ROUNDS_TO_WIN) {
                    this.state = STATE.MATCH_OVER;
                    playVictory();
                } else {
                    this.state = STATE.ROUND_OVER;
                    this.roundOverTimer = ROUND_START_DELAY;
                }
            }
        }

        // ── Check round end ─────────────────────────────────────────
        if (this.state === STATE.PLAYING) {
            for (const p of this.players) {
                if (p.dead) {
                    const winner = this.players.find(pl => !pl.dead);
                    if (winner) {
                        winner.wins++;
                        this.roundWinner = winner;

                        if (winner.wins >= ROUNDS_TO_WIN) {
                            this.state = STATE.MATCH_OVER;
                            playVictory();
                        } else {
                            this.state = STATE.ROUND_OVER;
                            this.roundOverTimer = ROUND_START_DELAY;
                        }
                    }
                    break;
                }
            }
        }

        // ── Restart / exit ──────────────────────────────────────────
        if (this.input.wasPressed('r')) {
            this._startRound();
        }
        if (this.input.wasPressed('escape')) {
            this._returnToMenu();
        }
    }

    _updateRoundOver(dt, now) {
        if (this.input.wasPressed('escape')) {
            this._returnToMenu();
            return;
        }

        this.roundOverTimer -= dt;
        this.particles.update(dt);
        this.lights.update(dt);
        this._updateWorldAmbience(dt, now);

        if (this.roundOverTimer <= 0) {
            this._startRound();
        }
    }

    _updateMatchOver(dt, now) {
        this.particles.update(dt);
        this.lights.update(dt);
        this._updateWorldAmbience(dt, now);

        if (this.input.mouseJustPressed || this.input.wasPressed('enter') ||
            this.input.wasPressed('escape')) {
            this._returnToMenu();
        }
    }

    _returnToMenu() {
        for (const p of this.players) p.wins = 0;
        this.weapons.clear();
        this.particles.clear();
        this.pickups.clear();
        this.lights.clearDynamic();
        clearDamageNumbers();
        this.roundWinner = null;
        this.state = STATE.MENU;
    }

    // ── Drawing ─────────────────────────────────────────────────────

    _draw(now) {
        const ctx = this.ctx;

        if (this.state === STATE.MENU) {
            this.menuRegions = drawMainMenu(ctx, this.sel, this.menuHover, this.showChangelog);
            return;
        }

        const mapDef = MAP_DEFS[this.sel.map];

        // Terrain + sky + lighting (WebGL)
        this.renderer.render(this.camera, this.lights, mapDef, now);

        // Overlay: sprites + UI
        ctx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

        // Laser sights (behind players)
        for (const p of this.players) {
            if (p.sighting && !p.dead) {
                this._drawLaserSight(ctx, p, now);
            }
        }

        // Grapple ropes (behind their owners)
        for (const p of this.players) {
            if (!p.dead) p.grapple.draw(ctx, this.camera, p);
        }

        // Players, tinted by local light
        for (const p of this.players) {
            if (p.dead) continue;
            const mul = this.lights.getLightMul(p.x, p.y, now);
            p.draw(ctx, this.camera, now, mul);
        }

        // Pickups
        this.pickups.draw(ctx, this.camera, this.lights, now);

        // Projectiles
        this.weapons.draw(ctx, this.camera);

        // Meteors
        this.meteors.draw(ctx, this.camera);

        // Particles
        this.particles.draw(ctx, this.camera);

        // Charge indicators
        for (const p of this.players) {
            if (!p.dead) drawChargeIndicator(ctx, p, this.camera, now);
        }

        // HUD
        drawHUD(ctx, this.players, this.roundTimer, this.camera,
            this.terrain, this.pickups, this.lights, 16);

        // Thin-air warning (low-orbit mode)
        this._drawAtmosphereWarning(ctx, now);

        // Incoming-storm warning (meteors mode)
        if (this.meteors.warning) {
            const pulse = 0.5 + 0.5 * Math.abs(Math.sin(now * 0.009));
            ctx.fillStyle = `rgba(255,120,40,${pulse})`;
            ctx.font = 'bold 24px monospace';
            ctx.textAlign = 'center';
            ctx.fillText('⚠ METEOR STORM INBOUND ⚠', CANVAS_WIDTH / 2, 120);
        }

        // State overlays
        if (this.state === STATE.COUNTDOWN) {
            drawCountdown(ctx, this.countdownText);
        } else if (this.state === STATE.ROUND_OVER) {
            if (this.timesUp) {
                drawTimesUp(ctx, this.roundWinner, this.timesUpDraw);
            } else {
                drawRoundOver(ctx, this.roundWinner);
            }
        } else if (this.state === STATE.MATCH_OVER) {
            drawMatchOver(ctx, this.roundWinner);
        }
    }

    /** Altitude warning when the human climbs out of the atmosphere. */
    _drawAtmosphereWarning(ctx, now) {
        if (!isLowOrbit()) return;
        const human = this.players[0];
        if (human.dead) return;
        const alt = human.r - this.terrain.ringR;

        if (alt > ATMOSPHERE.CEILING) {
            const pulse = 0.55 + 0.45 * Math.abs(Math.sin(now * 0.008));
            ctx.fillStyle = `rgba(255,60,40,${pulse})`;
            ctx.font = 'bold 22px monospace';
            ctx.textAlign = 'center';
            ctx.fillText('THIN AIR — DESCEND!', CANVAS_WIDTH / 2, 92);
        } else if (alt > ATMOSPHERE.CEILING - ATMOSPHERE.WARN_MARGIN) {
            ctx.fillStyle = 'rgba(255,170,60,0.8)';
            ctx.font = 'bold 14px monospace';
            ctx.textAlign = 'center';
            ctx.fillText('air thinning...', CANVAS_WIDTH / 2, 92);
        }
    }

    /** Red laser sight ray from muzzle to first obstruction. */
    _drawLaserSight(ctx, player, now) {
        const muzzle = player.getMuzzle();
        const cosA = Math.cos(player.aimAngle);
        const sinA = Math.sin(player.aimAngle);
        const step = 3;
        const maxDist = 1400;
        const rCeil = this.terrain.rMax + 600;

        let endX = muzzle.x;
        let endY = muzzle.y;
        for (let d = 0; d < maxDist; d += step) {
            const rx = muzzle.x + cosA * d;
            const ry = muzzle.y + sinA * d;
            const rr = Math.sqrt(rx * rx + ry * ry);
            if (rr > rCeil || rr < this.terrain.rMin - 20 ||
                this.terrain.isSolidWorld(rx, ry)) {
                endX = rx;
                endY = ry;
                break;
            }
            endX = rx;
            endY = ry;
        }

        const s1 = this.camera.worldToScreen(muzzle.x, muzzle.y);
        const s2 = this.camera.worldToScreen(endX, endY);

        const frac = player.getSightFraction(now);
        const pulse = 0.85 + 0.15 * Math.sin(now * 0.008);
        const baseAlpha = clamp(0.2 + frac * 0.6, 0, 1) * pulse;

        ctx.save();
        ctx.strokeStyle = `rgba(255,40,30,${baseAlpha})`;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(s1.x, s1.y);
        ctx.lineTo(s2.x, s2.y);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.strokeStyle = `rgba(255,80,60,${baseAlpha * 0.3})`;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(s1.x, s1.y);
        ctx.lineTo(s2.x, s2.y);
        ctx.stroke();

        ctx.fillStyle = `rgba(255,60,40,${baseAlpha * 0.9})`;
        ctx.beginPath();
        ctx.arc(s2.x, s2.y, 3 + frac * 2, 0, Math.PI * 2);
        ctx.fill();

        ctx.restore();
    }

    // ── Game flow ───────────────────────────────────────────────────

    _startMatch() {
        for (const p of this.players) p.wins = 0;

        // Rebuild the world for the selected ring size
        if (this.sel.ring !== this.ringKey || !this.terrain) {
            this.ringKey = this.sel.ring;
        }
        this.terrain = new Terrain(RING_SIZES[this.ringKey].R);
        this.camera  = new Camera(this.terrain.ringR);
        this.weapons.terrain = this.terrain;
        this.pickups.terrain = this.terrain;
        this.meteors.terrain = this.terrain;
        this.meteors.enabled = this.sel.meteors;
        this.ai.terrain = this.terrain;
        this.renderer.attachTerrain(this.terrain);

        this.ai.setDifficulty(this.sel.difficulty);
        this.lights.sunAngle = SUN.DEFAULT_ANGLE;
        setGravityFalloff(this.sel.lowOrbit, this.terrain.ringR);

        this._startRound();
    }

    _startRound() {
        const mapDef = MAP_DEFS[this.sel.map];

        generateMap(mapDef, this.terrain, this.lights);

        // Spawn players on opposite sides of the ring
        const baseTheta = randRange(-Math.PI, Math.PI);
        const [p0, p1] = this.players;
        const s0 = findSpawn(this.terrain, baseTheta, p0.halfH);
        const s1 = findSpawn(this.terrain, baseTheta + Math.PI, p1.halfH);
        p0.reset(s0.x, s0.y);
        p1.reset(s1.x, s1.y);

        // Camera starts on the human
        this.camera.snapTo(p0.theta, p0.r);

        this._trainingHealTimer = 0;
        this._trainingLastHP    = MAX_HEALTH;

        this.weapons.clear();
        this.particles.clear();
        this.pickups.clear();
        this.meteors.clear();
        clearDamageNumbers();
        this.roundWinner = null;

        // Re-link AI
        this.ai.self    = p1;
        this.ai.target  = p0;
        this.ai.terrain = this.terrain;
        this.ai.weapons = this.weapons;

        this.pickups.spawnInitial(this.players);

        this.roundTimer = ROUND_TIME_LIMIT;
        this.timesUp = false;
        this.timesUpDraw = false;

        this.state = STATE.COUNTDOWN;
        this.countdownTimer = 2500;
    }
}
