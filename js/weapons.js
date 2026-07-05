/**
 * Boomer World - Weapon & Projectile System
 * Projectiles fly in world Cartesian space under radial gravity (towards
 * the ring centre), which makes every trajectory naturally curved. Terrain
 * collision samples the polar grid. Firing and explosions emit point
 * lights — firing in the dark gives away your position.
 */

import { WEAPON_LIST, GRAVITY, MUZZLE_FLASH } from './constants.js';
import { dist, angle, lerp, randRange, normaliseAngle, thetaOf, radiusOf } from './utils.js';
import { gravityScale } from './gravity.js';
import { playExplosion, playShot } from './audio.js';

/** A single in-flight projectile. */
class Projectile {
    constructor(weapon, x, y, vx, vy, ownerIndex, isSub = false) {
        this.weapon     = weapon;
        this.x          = x;
        this.y          = y;
        this.vx         = vx;
        this.vy         = vy;
        this.ownerIndex = ownerIndex;
        this.alive      = true;
        this.age        = 0;
        this.bounces    = 0;
        this.distTravelled = 0;
        this.isSub      = isSub;
        this.isMine     = false;
        this.landed     = false;
        this.mineMode   = false;
    }
}

const MAX_PROJECTILE_AGE = 20000;  // ms — safety cap (orbiting shots eventually die)

export class WeaponSystem {
    /**
     * @param {import('./terrain.js').Terrain} terrain
     * @param {import('./particles.js').ParticleSystem} particles
     * @param {import('./lights.js').LightSystem} lights
     */
    constructor(terrain, particles, lights) {
        this.terrain   = terrain;
        this.particles = particles;
        this.lights    = lights;

        /** @type {Projectile[]} */
        this.projectiles = [];

        /** Pending explosions to process this frame. */
        this.pendingExplosions = [];

        /** Players array — set by Game for hitscan/melee collision checks. */
        this.players = [];

        /** Brief hitscan tracer lines: [{x1,y1,x2,y2,age,maxAge}] (world coords) */
        this.hitscanTracers = [];
    }

    /**
     * Fire a weapon from a world position along a world angle.
     * @param {number} [chargeFraction=1]
     * @param {boolean} [mineMode=false]
     */
    fire(weapon, x, y, aimAngle, ownerIndex, chargeFraction = 1, mineMode = false) {
        playShot(weapon.id);

        // Muzzle flash light — reveals the shooter in darkness
        const flash = MUZZLE_FLASH[weapon.id];
        if (flash) {
            this.lights.addFlash(x, y, flash.radius, flash.intensity,
                flash.colour, flash.duration);
        }

        if (weapon.melee) {
            return this._fireMelee(weapon, x, y, aimAngle, ownerIndex);
        }
        if (weapon.hitscan) {
            this._fireHitscan(weapon, x, y, aimAngle, ownerIndex);
            return;
        }

        let speed = weapon.speed;
        if (weapon.chargeable) {
            speed = lerp(weapon.minSpeed, weapon.maxSpeed, chargeFraction);
        }

        for (let i = 0; i < weapon.pellets; i++) {
            let spreadAngle = aimAngle;
            if (weapon.pellets > 1) {
                spreadAngle += (Math.random() - 0.5) * weapon.spread * 2;
            }
            const proj = new Projectile(
                weapon, x, y,
                Math.cos(spreadAngle) * speed,
                Math.sin(spreadAngle) * speed,
                ownerIndex,
            );
            proj.mineMode = mineMode;
            this.projectiles.push(proj);
        }
    }

    /** Melee dig: destroy terrain in a short arc and damage nearby players. */
    _fireMelee(weapon, x, y, aimAngle, ownerIndex) {
        const range = weapon.meleeRange || 40;
        // Dig disc sits just beyond the muzzle so the bore starts behind the
        // player's leading edge — the space about to be occupied is cleared
        const hitX = x + Math.cos(aimAngle) * (range * 0.1);
        const hitY = y + Math.sin(aimAngle) * (range * 0.1);

        const destructRadius = weapon.blastRadius * weapon.terrainDestruct;
        const power = weapon.digPower || 2;
        const destroyed = this.terrain.destroyDisc(hitX, hitY, destructRadius, power, true);

        this.particles.emitExplosion(hitX, hitY, weapon.blastRadius * 0.5, weapon.trailColour);

        for (let i = 0; i < this.players.length; i++) {
            if (i === ownerIndex) continue;
            const p = this.players[i];
            if (!p || p.dead) continue;

            const d = dist(x, y, p.x, p.y);
            if (d > range) continue;

            const angleToPlayer = angle(x, y, p.x, p.y);
            if (Math.abs(normaliseAngle(angleToPlayer - aimAngle)) > (weapon.meleeArc || 0.8)) continue;

            this.pendingExplosions.push({
                x, y,
                weapon,
                ownerIndex,
                blastRadius: range,
                damage: weapon.damage,
                knockback: weapon.knockback,
                directHitPlayerIdx: i,
            });
        }

        return destroyed;
    }

    /**
     * Hitscan (sniper): instant straight raycast. Light travels straight —
     * only projectiles curve under gravity.
     */
    _fireHitscan(weapon, x, y, aimAngle, ownerIndex) {
        const cosA = Math.cos(aimAngle);
        const sinA = Math.sin(aimAngle);
        const step = 2;
        const maxDist = 1500;
        const rCeil = this.terrain.rMax + 600;

        let hitX = x;
        let hitY = y;
        let hitPlayerIdx = -1;

        for (let d = step; d < maxDist; d += step) {
            const rx = x + cosA * d;
            const ry = y + sinA * d;
            const rr = radiusOf(rx, ry);

            // Flew into space or into the core — end of ray
            if (rr > rCeil || rr < this.terrain.rMin - 20) {
                hitX = rx;
                hitY = ry;
                break;
            }

            if (this.terrain.isSolidWorld(rx, ry)) {
                hitX = rx;
                hitY = ry;
                break;
            }

            for (let pi = 0; pi < this.players.length; pi++) {
                if (pi === ownerIndex) continue;
                const plr = this.players[pi];
                if (!plr || plr.dead) continue;
                if (plr.containsPoint(rx, ry)) {
                    hitX = rx;
                    hitY = ry;
                    hitPlayerIdx = pi;
                    break;
                }
            }
            if (hitPlayerIdx >= 0) break;

            hitX = rx;
            hitY = ry;
        }

        this.hitscanTracers.push({
            x1: x, y1: y,
            x2: hitX, y2: hitY,
            age: 0,
            maxAge: 200,
        });

        const destructRadius = weapon.blastRadius * weapon.terrainDestruct;
        this.terrain.destroyDisc(hitX, hitY, destructRadius, 3);

        const intensity = weapon.blastRadius / 42;
        this.particles.emitExplosion(hitX, hitY, weapon.blastRadius, weapon.trailColour);
        playExplosion(Math.min(1, intensity));

        this.pendingExplosions.push({
            x: hitX,
            y: hitY,
            weapon,
            ownerIndex,
            blastRadius: weapon.blastRadius,
            damage: weapon.damage,
            knockback: weapon.knockback,
            directHitPlayerIdx: hitPlayerIdx,
        });
    }

    /**
     * Update all projectiles.
     * @param {number} dt
     * @param {import('./player.js').Player[]} players
     */
    update(dt, players) {
        const dtF = dt / 16;
        const terrain = this.terrain;

        // Age and cull hitscan tracers
        for (let i = this.hitscanTracers.length - 1; i >= 0; i--) {
            this.hitscanTracers[i].age += dt;
            if (this.hitscanTracers[i].age >= this.hitscanTracers[i].maxAge) {
                this.hitscanTracers.splice(i, 1);
            }
        }

        for (let i = this.projectiles.length - 1; i >= 0; i--) {
            const p = this.projectiles[i];
            if (!p.alive) {
                this.projectiles.splice(i, 1);
                continue;
            }

            // ── Landed mine: proximity + lifetime only ──
            if (p.isMine && p.landed) {
                p.age += dt;
                if (p.age >= (p.weapon.mineLifetime || 10000)) {
                    this._explode(p);
                    continue;
                }
                const proxDist = p.weapon.mineProximity || 30;
                let triggered = false;
                for (let pi = 0; pi < players.length; pi++) {
                    const plr = players[pi];
                    if (!plr || plr.dead) continue;
                    if (dist(p.x, p.y, plr.x, plr.y) < proxDist) {
                        this._explode(p, pi);
                        triggered = true;
                        break;
                    }
                }
                if (triggered) continue;
                continue;
            }

            // Radial gravity towards the ring centre
            const pr = radiusOf(p.x, p.y) || 1;
            const g = p.weapon.gravity * GRAVITY * gravityScale(pr) * dtF * 10;
            p.vx -= (p.x / pr) * g;
            p.vy -= (p.y / pr) * g;

            const oldX = p.x;
            const oldY = p.y;

            p.x += p.vx * dtF;
            p.y += p.vy * dtF;
            p.age += dt;
            p.distTravelled += dist(oldX, oldY, p.x, p.y);

            // Trails (+ moving glow for rockets)
            if (p.weapon.id === 'rocket') {
                this.particles.emitTrail(p.x, p.y, p.weapon.trailColour);
                this.lights.addFrame(p.x, p.y, 70, 0.45, p.weapon.trailColour);
            } else if (p.weapon.id === 'cluster' && !p.isSub) {
                this.particles.emitTrail(p.x, p.y, p.weapon.trailColour);
                this.lights.addFrame(p.x, p.y, 45, 0.3, p.weapon.trailColour);
            } else if ((p.weapon.id === 'grenade' || (p.weapon.id === 'cluster' && p.isSub)) && Math.random() < 0.3) {
                this.particles.emitTrail(p.x, p.y, p.weapon.trailColour);
            }

            // Bounds: swallowed by the core, lost to space, or too old.
            // There is no horizontal "off-screen" on a ring — long shots
            // can orbit all the way around.
            const rNow = radiusOf(p.x, p.y);
            if (rNow < terrain.rMin - 30 || rNow > terrain.rMax + 2500 ||
                p.age > MAX_PROJECTILE_AGE) {
                p.alive = false;
                continue;
            }

            // Max range (shotgun)
            if (p.weapon.maxRange && p.distTravelled > p.weapon.maxRange) {
                p.alive = false;
                continue;
            }

            // Fuse timer (grenades)
            if (p.weapon.fuseTime > 0 && p.age >= p.weapon.fuseTime) {
                this._explode(p);
                continue;
            }

            // Terrain collision via ray-stepping
            if (this._checkTerrainCollision(p, oldX, oldY)) {
                if (p.isMine && p.isSub) {
                    p.landed = true;
                    p.vx = 0;
                    p.vy = 0;
                    p.x = oldX;
                    p.y = oldY;
                    continue;
                }
                if (p.weapon.bounces > 0 && p.bounces < p.weapon.bounces) {
                    this._bounce(p, oldX, oldY);
                } else {
                    this._explode(p);
                }
                continue;
            }

            // Player collision
            for (let pi = 0; pi < players.length; pi++) {
                if (pi === p.ownerIndex && p.age < 200) continue;
                const plr = players[pi];
                if (!plr || plr.dead) continue;
                if (plr.containsPoint(p.x, p.y)) {
                    this._explode(p, pi);
                    break;
                }
            }
        }
    }

    /** Ray-step terrain collision check. */
    _checkTerrainCollision(p, oldX, oldY) {
        const steps = Math.max(1, Math.ceil(dist(oldX, oldY, p.x, p.y)));
        for (let s = 1; s <= steps; s++) {
            const t  = s / steps;
            const sx = oldX + (p.x - oldX) * t;
            const sy = oldY + (p.y - oldY) * t;
            if (this.terrain.isSolidWorld(sx, sy)) {
                p.x = sx;
                p.y = sy;
                return true;
            }
        }
        return false;
    }

    /** Bounce off terrain, reflecting in the local radial frame. */
    _bounce(p, oldX, oldY) {
        p.bounces++;

        const r = radiusOf(p.x, p.y) || 1;
        const ux = p.x / r, uy = p.y / r;
        const tx = -uy,    ty = ux;

        const solidOut  = this.terrain.isSolidWorld(p.x + ux * 2, p.y + uy * 2);
        const solidIn   = this.terrain.isSolidWorld(p.x - ux * 2, p.y - uy * 2);
        const solidFwd  = this.terrain.isSolidWorld(p.x + tx * 2, p.y + ty * 2);
        const solidBack = this.terrain.isSolidWorld(p.x - tx * 2, p.y - ty * 2);

        let vRad = p.vx * ux + p.vy * uy;
        let vTan = p.vx * tx + p.vy * ty;
        if (solidIn || solidOut)  vRad = -vRad * 0.6;
        if (solidFwd || solidBack) vTan = -vTan * 0.6;

        p.vx = ux * vRad + tx * vTan;
        p.vy = uy * vRad + ty * vTan;
        p.x = oldX;
        p.y = oldY;
    }

    /**
     * Explode a projectile.
     * @param {Projectile} p
     * @param {number} [directHitPlayerIdx=-1]
     */
    _explode(p, directHitPlayerIdx = -1) {
        p.alive = false;
        const w = p.weapon;

        // ── Cluster: split into sub-munitions scattered around local "up" ──
        if (w.clusterCount && !p.isSub) {
            this.particles.emitExplosion(p.x, p.y, 10, w.trailColour);
            playExplosion(0.3);

            const r = radiusOf(p.x, p.y) || 1;
            const ux = p.x / r, uy = p.y / r;
            const upAngle = Math.atan2(uy, ux);   // outward = local "up"

            for (let i = 0; i < w.clusterCount; i++) {
                const ang = upAngle + (Math.random() - 0.5) * w.clusterSpread * 2;
                const spd = randRange(3, 6);
                const kick = randRange(1, 3);
                const subProj = new Projectile(
                    w, p.x, p.y,
                    Math.cos(ang) * spd + ux * kick,
                    Math.sin(ang) * spd + uy * kick,
                    p.ownerIndex,
                    true,
                );
                subProj.isMine = p.mineMode;
                this.projectiles.push(subProj);
            }
            return;
        }

        // ── Normal explosion ──
        const radius = p.isSub ? (w.subBlastRadius || w.blastRadius) : w.blastRadius;
        const damage = p.isSub ? (w.subDamage || w.damage) : w.damage;
        const terrainDestruct = p.isSub ? (w.subTerrainDestruct || w.terrainDestruct) : w.terrainDestruct;

        this.terrain.destroyDisc(p.x, p.y, radius * terrainDestruct, 3);

        const intensity = radius / 42;
        this.particles.emitExplosion(p.x, p.y, radius, w.trailColour);
        playExplosion(Math.min(1, intensity));

        // Explosion light: bright, decaying over ~400ms
        this.lights.addFlash(p.x, p.y, radius * 3, 1.1, [255, 170, 60], 400);

        this.pendingExplosions.push({
            x: p.x,
            y: p.y,
            weapon: w,
            ownerIndex: p.ownerIndex,
            blastRadius: radius,
            damage,
            knockback: w.knockback * (p.isSub ? 0.6 : 1),
            directHitPlayerIdx,
        });
    }

    // ── Drawing (2D overlay, via camera transform) ───────────────────

    /**
     * @param {CanvasRenderingContext2D} ctx
     * @param {import('./camera.js').Camera} cam
     */
    draw(ctx, cam) {
        const { ux: cux, uy: cuy, tx: ctx_, ty: cty } = cam.basis();

        for (const p of this.projectiles) {
            if (!p.alive) continue;
            if (!cam.onScreen(p.x, p.y, 40)) continue;
            const w = p.weapon;
            const s = cam.worldToScreen(p.x, p.y);

            // Landed mine: pulsing circle
            if (p.isMine && p.landed) {
                const pulse = 0.7 + 0.3 * Math.sin(p.age * 0.006);
                ctx.save();
                ctx.translate(s.x, s.y);
                ctx.fillStyle = `rgba(255,100,30,${0.2 * pulse})`;
                ctx.beginPath();
                ctx.arc(0, 0, 8, 0, Math.PI * 2);
                ctx.fill();
                ctx.fillStyle = `rgba(255,180,50,${0.7 * pulse})`;
                ctx.beginPath();
                ctx.arc(0, 0, 4, 0, Math.PI * 2);
                ctx.fill();
                ctx.fillStyle = '#f44';
                ctx.beginPath();
                ctx.arc(0, 0, 1.5, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
                continue;
            }

            // Screen-space velocity direction for sprite rotation
            const svx = p.vx * ctx_ + p.vy * cty;
            const svy = -(p.vx * cux + p.vy * cuy);

            ctx.save();
            ctx.translate(s.x, s.y);
            ctx.rotate(Math.atan2(svy, svx));

            if (w.id === 'rocket') {
                ctx.fillStyle = '#c44';
                ctx.fillRect(-6, -2, 12, 4);
                ctx.fillStyle = '#f80';
                ctx.fillRect(-8, -1.5, 3, 3);
            } else if (w.id === 'grenade') {
                ctx.fillStyle = '#4a4';
                ctx.beginPath();
                ctx.arc(0, 0, w.projRadius, 0, Math.PI * 2);
                ctx.fill();
                ctx.fillStyle = '#252';
                ctx.fillRect(-1, -w.projRadius - 2, 2, 3);
            } else if (w.id === 'cluster') {
                if (p.isSub) {
                    ctx.fillStyle = '#fa5';
                    ctx.beginPath();
                    ctx.arc(0, 0, 3, 0, Math.PI * 2);
                    ctx.fill();
                } else {
                    ctx.fillStyle = '#e80';
                    ctx.beginPath();
                    ctx.arc(0, 0, w.projRadius, 0, Math.PI * 2);
                    ctx.fill();
                    ctx.fillStyle = '#a50';
                    ctx.fillRect(-w.projRadius, -1, w.projRadius * 2, 2);
                }
            } else {
                // Shotgun pellet (default)
                ctx.fillStyle = '#ffa';
                ctx.beginPath();
                ctx.arc(0, 0, w.projRadius, 0, Math.PI * 2);
                ctx.fill();
            }

            ctx.restore();
        }

        this._drawHitscanTracers(ctx, cam);
    }

    /** Fading sniper tracer lines. */
    _drawHitscanTracers(ctx, cam) {
        for (const t of this.hitscanTracers) {
            const frac = 1 - t.age / t.maxAge;
            const s1 = cam.worldToScreen(t.x1, t.y1);
            const s2 = cam.worldToScreen(t.x2, t.y2);

            ctx.strokeStyle = `rgba(180,210,255,${frac * 0.7})`;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(s1.x, s1.y);
            ctx.lineTo(s2.x, s2.y);
            ctx.stroke();

            ctx.strokeStyle = `rgba(140,180,255,${frac * 0.2})`;
            ctx.lineWidth = 6;
            ctx.beginPath();
            ctx.moveTo(s1.x, s1.y);
            ctx.lineTo(s2.x, s2.y);
            ctx.stroke();

            if (t.age < 60) {
                const flashAlpha = (1 - t.age / 60) * 0.8;
                ctx.fillStyle = `rgba(220,240,255,${flashAlpha})`;
                ctx.beginPath();
                ctx.arc(s2.x, s2.y, 6 * (1 - t.age / 60), 0, Math.PI * 2);
                ctx.fill();
            }
        }
    }

    /** Clear all projectiles and tracers. */
    clear() {
        this.projectiles.length = 0;
        this.pendingExplosions.length = 0;
        this.hitscanTracers.length = 0;
    }
}
