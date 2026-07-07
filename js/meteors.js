/**
 * Boomer World - Meteor Storms (menu toggle, default off)
 * Every so often a sector of the ring is bombarded: glowing rocks fall
 * radially inward, cratering terrain, hurting anyone in the open, and
 * lighting the night side as they burn. Storms favour the sector the
 * players occupy, so sheltering (or digging in) matters. A warning banner
 * gives a couple of seconds to find cover.
 */

import { METEORS, GRAVITY } from './constants.js';
import { randRange, radiusOf } from './utils.js';
import { gravityScale } from './gravity.js';
import { playExplosion } from './audio.js';

export class MeteorSystem {
    /**
     * @param {import('./terrain.js').Terrain} terrain
     * @param {import('./particles.js').ParticleSystem} particles
     * @param {import('./lights.js').LightSystem} lights
     * @param {import('./weapons.js').WeaponSystem} weapons - explosion sink
     */
    constructor(terrain, particles, lights, weapons) {
        this.terrain   = terrain;
        this.particles = particles;
        this.lights    = lights;
        this.weapons   = weapons;

        this.enabled = false;
        this.nextStormIn = 0;
        /** @type {{warnTimer:number, pending:Array, meteors:Array}|null} */
        this.storm = null;
    }

    clear() {
        this.storm = null;
        this.nextStormIn = randRange(METEORS.INTERVAL_MIN, METEORS.INTERVAL_MAX);
    }

    /** Is the pre-storm warning currently showing? */
    get warning() {
        return !!(this.storm && this.storm.warnTimer > 0);
    }

    /**
     * @param {number} dt
     * @param {import('./player.js').Player[]} players
     */
    update(dt, players) {
        if (!this.enabled) return;

        // ── Storm scheduling ──
        if (!this.storm) {
            this.nextStormIn -= dt;
            if (this.nextStormIn <= 0) this._startStorm(players);
            return;
        }

        const s = this.storm;
        if (s.warnTimer > 0) {
            s.warnTimer -= dt;
            return;
        }

        // ── Release pending meteors on their stagger delays ──
        for (let i = s.pending.length - 1; i >= 0; i--) {
            s.pending[i].delay -= dt;
            if (s.pending[i].delay <= 0) {
                s.meteors.push(this._spawn(s.pending[i].theta));
                s.pending.splice(i, 1);
            }
        }

        // ── Fly + collide ──
        const dtF = dt / 16;
        for (let i = s.meteors.length - 1; i >= 0; i--) {
            const m = s.meteors[i];
            const r = radiusOf(m.x, m.y) || 1;
            const g = GRAVITY * gravityScale(r) * dtF;
            m.vx -= (m.x / r) * g;
            m.vy -= (m.y / r) * g;
            // Terminal velocity — meteors are dramatic, not hitscan
            const spd = Math.hypot(m.vx, m.vy);
            if (spd > METEORS.TERMINAL_VEL) {
                m.vx *= METEORS.TERMINAL_VEL / spd;
                m.vy *= METEORS.TERMINAL_VEL / spd;
            }

            // Burning trail + glow
            this.particles.emitTrail(m.x, m.y, [255, 150 + Math.random() * 60, 40]);
            this.lights.addFrame(m.x, m.y, 90, 0.55, [255, 160, 70]);

            // Ray-step so high speeds can't skip terrain or players
            let move = spd * dtF;
            const ux = m.vx / spd, uy = m.vy / spd;
            let hit = false;
            while (move > 0 && !hit) {
                const step = Math.min(4, move);
                m.x += ux * step;
                m.y += uy * step;
                move -= step;

                if (this.terrain.isSolidWorld(m.x, m.y)) {
                    this._impact(m, -1);
                    hit = true;
                    break;
                }
                for (const p of players) {
                    if (p.dead) continue;
                    if (p.containsPoint(m.x, m.y)) {
                        this._impact(m, p.index);
                        hit = true;
                        break;
                    }
                }
            }
            if (hit || radiusOf(m.x, m.y) < this.terrain.rMin - 30) {
                s.meteors.splice(i, 1);
            }
        }

        // Storm over → schedule the next one
        if (s.pending.length === 0 && s.meteors.length === 0) {
            this.storm = null;
            this.nextStormIn = randRange(METEORS.INTERVAL_MIN, METEORS.INTERVAL_MAX);
        }
    }

    _startStorm(players) {
        // Bombard the sector around a random living player
        const alive = players.filter(p => !p.dead);
        const focus = alive.length
            ? alive[Math.floor(Math.random() * alive.length)]
            : { theta: randRange(-Math.PI, Math.PI) };
        const ringR = this.terrain.ringR;
        const centre = focus.theta + randRange(-200, 200) / ringR;

        const count = Math.round(randRange(METEORS.COUNT_MIN, METEORS.COUNT_MAX));
        const pending = [];
        for (let i = 0; i < count; i++) {
            pending.push({
                theta: centre + randRange(-METEORS.SPREAD_ARC, METEORS.SPREAD_ARC) / ringR,
                delay: randRange(0, METEORS.STAGGER_MS),
            });
        }
        this.storm = { warnTimer: METEORS.WARNING_MS, pending, meteors: [] };
    }

    _spawn(theta) {
        const r = this.terrain.surfaceRAt(theta) + METEORS.SPAWN_ALT;
        const x = Math.cos(theta) * r;
        const y = Math.sin(theta) * r;
        const ux = x / r, uy = y / r;
        const tx = -uy,   ty = ux;
        const vIn  = randRange(METEORS.SPEED_MIN, METEORS.SPEED_MAX);
        const vTan = randRange(-METEORS.TANGENT_JITTER, METEORS.TANGENT_JITTER);
        return {
            x, y,
            vx: -ux * vIn + tx * vTan,
            vy: -uy * vIn + ty * vTan,
            size: randRange(4, 7),
        };
    }

    _impact(m, directHitPlayerIdx) {
        this.terrain.destroyDisc(m.x, m.y, METEORS.BLAST_RADIUS, 3);
        this.particles.emitExplosion(m.x, m.y, METEORS.BLAST_RADIUS, [255, 160, 60]);
        this.lights.addFlash(m.x, m.y, METEORS.BLAST_RADIUS * 3, 1.0, [255, 150, 60], 380);
        playExplosion(0.7);

        this.weapons.pendingExplosions.push({
            x: m.x,
            y: m.y,
            weapon: { id: 'meteor' },
            ownerIndex: -1,
            blastRadius: METEORS.BLAST_RADIUS,
            damage: METEORS.DAMAGE,
            knockback: 6,
            directHitPlayerIdx,
        });
    }

    /**
     * @param {CanvasRenderingContext2D} ctx
     * @param {import('./camera.js').Camera} cam
     */
    draw(ctx, cam) {
        if (!this.storm) return;
        for (const m of this.storm.meteors) {
            if (!cam.onScreen(m.x, m.y, 60)) continue;
            const s = cam.worldToScreen(m.x, m.y);

            // Fiery halo
            const grad = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, m.size * 3);
            grad.addColorStop(0, 'rgba(255,220,140,0.9)');
            grad.addColorStop(0.4, 'rgba(255,140,50,0.5)');
            grad.addColorStop(1, 'rgba(255,80,20,0)');
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(s.x, s.y, m.size * 3, 0, Math.PI * 2);
            ctx.fill();

            // Rock core
            ctx.fillStyle = '#54423a';
            ctx.beginPath();
            ctx.arc(s.x, s.y, m.size, 0, Math.PI * 2);
            ctx.fill();
        }
    }
}
