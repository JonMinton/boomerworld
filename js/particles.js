/**
 * Boomer World - Particle Effects System
 * Particles live in world Cartesian space and fall under radial gravity
 * (scaled per particle, negative for buoyant smoke). Drawn on the 2D
 * overlay via the camera transform.
 */

import { MAX_PARTICLES, GRAVITY } from './constants.js';
import { randRange } from './utils.js';
import { gravityScale } from './gravity.js';

export class ParticleSystem {
    constructor() {
        this.particles = [];
    }

    update(dt) {
        const dtF = dt / 16;
        for (let i = this.particles.length - 1; i >= 0; i--) {
            const p = this.particles[i];
            p.life -= dt;
            if (p.life <= 0) {
                this.particles.splice(i, 1);
                continue;
            }

            // Radial gravity towards the ring centre
            const r = Math.sqrt(p.x * p.x + p.y * p.y) || 1;
            const g = GRAVITY * p.gravity * gravityScale(r) * dtF;
            p.vx -= (p.x / r) * g;
            p.vy -= (p.y / r) * g;

            p.x += p.vx * dtF;
            p.y += p.vy * dtF;

            if (p.type === 'smoke') {
                p.vx *= 0.96;
                p.vy *= 0.96;
            }
        }
    }

    /**
     * @param {CanvasRenderingContext2D} ctx
     * @param {import('./camera.js').Camera} cam
     */
    draw(ctx, cam) {
        for (const p of this.particles) {
            const s = cam.worldToScreen(p.x, p.y);
            if (s.x < -20 || s.x > 1220 || s.y < -20 || s.y > 720) continue;
            const alpha = Math.max(0, p.life / p.maxLife);
            const [r, g, b] = p.colour;
            ctx.globalAlpha = alpha;

            if (p.type === 'smoke') {
                const size = p.size * (1 + (1 - alpha) * 2);
                ctx.fillStyle = `rgba(${r},${g},${b},${alpha * 0.4})`;
                ctx.beginPath();
                ctx.arc(s.x, s.y, size, 0, Math.PI * 2);
                ctx.fill();
            } else if (p.type === 'spark') {
                ctx.fillStyle = `rgb(${r},${g},${b})`;
                ctx.fillRect(s.x, s.y, p.size * alpha, p.size * alpha);
            } else {
                ctx.fillStyle = `rgb(${r},${g},${b})`;
                ctx.fillRect(s.x - p.size / 2, s.y - p.size / 2, p.size, p.size);
            }
        }
        ctx.globalAlpha = 1;
    }

    /** Local outward direction at (x, y). */
    _up(x, y) {
        const r = Math.sqrt(x * x + y * y) || 1;
        return { x: x / r, y: y / r };
    }

    /** Spawn an explosion burst. */
    emitExplosion(x, y, radius, baseColour = [255, 160, 50]) {
        const up = this._up(x, y);
        const count = Math.min(30, Math.floor(radius * 1.5));

        // Debris — scattered with a slight outward kick
        for (let i = 0; i < count && this.particles.length < MAX_PARTICLES; i++) {
            const ang = randRange(0, Math.PI * 2);
            const spd = randRange(1, 4 + radius * 0.1);
            const kick = randRange(1, 3);
            this.particles.push({
                x, y,
                vx: Math.cos(ang) * spd + up.x * kick,
                vy: Math.sin(ang) * spd + up.y * kick,
                life: randRange(300, 700),
                maxLife: 700,
                size: randRange(1.5, 3.5),
                colour: [
                    Math.min(255, baseColour[0] + randRange(-30, 30)),
                    Math.min(255, baseColour[1] + randRange(-30, 30)),
                    Math.min(255, baseColour[2] + randRange(-20, 20)),
                ],
                gravity: 0.6,
                type: 'debris',
            });
        }

        // Smoke — buoyant (drifts outward, away from the core)
        const smokeCount = Math.min(12, Math.floor(radius * 0.5));
        for (let i = 0; i < smokeCount && this.particles.length < MAX_PARTICLES; i++) {
            const ang = randRange(0, Math.PI * 2);
            const spd = randRange(0.3, 1.5);
            const rise = randRange(0.5, 2);
            this.particles.push({
                x: x + randRange(-radius * 0.3, radius * 0.3),
                y: y + randRange(-radius * 0.3, radius * 0.3),
                vx: Math.cos(ang) * spd + up.x * rise,
                vy: Math.sin(ang) * spd + up.y * rise,
                life: randRange(500, 1200),
                maxLife: 1200,
                size: randRange(4, 8),
                colour: [80, 80, 80],
                gravity: -0.05,
                type: 'smoke',
            });
        }

        // Sparks
        for (let i = 0; i < 8 && this.particles.length < MAX_PARTICLES; i++) {
            const ang = randRange(0, Math.PI * 2);
            const spd = randRange(3, 7);
            this.particles.push({
                x, y,
                vx: Math.cos(ang) * spd,
                vy: Math.sin(ang) * spd,
                life: randRange(150, 400),
                maxLife: 400,
                size: randRange(1, 2.5),
                colour: [255, 255, randRange(100, 255)],
                gravity: 0.3,
                type: 'spark',
            });
        }
    }

    /** Emit hit/damage particles (arc away from the core). */
    emitHit(x, y) {
        const up = this._up(x, y);
        const upAngle = Math.atan2(up.y, up.x);
        for (let i = 0; i < 6 && this.particles.length < MAX_PARTICLES; i++) {
            const ang = upAngle + randRange(-Math.PI / 2, Math.PI / 2);
            const spd = randRange(1, 3);
            this.particles.push({
                x, y,
                vx: Math.cos(ang) * spd,
                vy: Math.sin(ang) * spd,
                life: randRange(200, 450),
                maxLife: 450,
                size: randRange(1.5, 3),
                colour: [220, 50, 30],
                gravity: 0.5,
                type: 'blood',
            });
        }
    }

    /** Emit a trail puff behind a projectile. */
    emitTrail(x, y, colour = [200, 200, 200]) {
        if (this.particles.length >= MAX_PARTICLES) return;
        this.particles.push({
            x: x + randRange(-1, 1),
            y: y + randRange(-1, 1),
            vx: randRange(-0.3, 0.3),
            vy: randRange(-0.3, 0.3),
            life: randRange(100, 250),
            maxLife: 250,
            size: randRange(2, 4),
            colour,
            gravity: -0.02,
            type: 'smoke',
        });
    }

    clear() {
        this.particles.length = 0;
    }
}
