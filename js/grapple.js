/**
 * Boomer World - Grapple Hook
 * F throws a hook towards the cursor. If it bites terrain within range the
 * rope goes taut and the player swings as a pendulum under radial gravity —
 * the third traversal route (dig through, clamber over, swing across).
 * Hold jump (W) to reel in; press F again to release with momentum kept.
 * Explosions and destroyed anchor terrain sever the line.
 */

import { GRAPPLE } from './constants.js';
import { dist } from './utils.js';

export class Grapple {
    constructor() {
        this.state = 'idle';     // 'idle' | 'flying' | 'anchored'
        this.hookX = 0;
        this.hookY = 0;
        this.hookVX = 0;
        this.hookVY = 0;
        this.travelled = 0;
        this.anchorX = 0;
        this.anchorY = 0;
        this.ropeLen = 0;
    }

    /** Throw the hook from a world position along a world angle. */
    fire(x, y, angle) {
        this.state = 'flying';
        this.hookX = x;
        this.hookY = y;
        this.hookVX = Math.cos(angle) * GRAPPLE.HOOK_SPEED;
        this.hookVY = Math.sin(angle) * GRAPPLE.HOOK_SPEED;
        this.travelled = 0;
    }

    release() {
        this.state = 'idle';
    }

    /**
     * Advance the hook / apply the rope constraint. Call AFTER the player's
     * physics update so the constraint acts on the integrated position.
     * @param {number} dt
     * @param {import('./terrain.js').Terrain} terrain
     * @param {import('./player.js').Player} player
     * @param {boolean} reelHeld - jump key held → shorten the rope
     */
    update(dt, terrain, player, reelHeld) {
        if (this.state === 'idle') return;
        const dtF = dt / 16;

        if (this.state === 'flying') {
            // Raycast the flight path in ≤4px steps so thin walls catch
            let move = GRAPPLE.HOOK_SPEED * dtF;
            const ux = this.hookVX / GRAPPLE.HOOK_SPEED;
            const uy = this.hookVY / GRAPPLE.HOOK_SPEED;
            while (move > 0) {
                const step = Math.min(4, move);
                this.hookX += ux * step;
                this.hookY += uy * step;
                this.travelled += step;
                move -= step;
                if (terrain.isSolidWorld(this.hookX, this.hookY)) {
                    this.state = 'anchored';
                    this.anchorX = this.hookX;
                    this.anchorY = this.hookY;
                    this.ropeLen = Math.max(GRAPPLE.MIN_LEN,
                        dist(player.x, player.y, this.anchorX, this.anchorY));
                    break;
                }
                if (this.travelled >= GRAPPLE.MAX_RANGE) {
                    this.release();   // fizzled — nothing to bite
                    break;
                }
            }
            return;
        }

        // ── Anchored ──
        // Anchor terrain destroyed → the hook falls out
        if (!terrain.isSolidWorld(this.anchorX, this.anchorY)) {
            this.release();
            return;
        }

        if (reelHeld && this.ropeLen > GRAPPLE.MIN_LEN) {
            this.ropeLen = Math.max(GRAPPLE.MIN_LEN,
                this.ropeLen - GRAPPLE.REEL_SPEED * dtF);
        }

        const dx = player.x - this.anchorX;
        const dy = player.y - this.anchorY;
        const d = Math.sqrt(dx * dx + dy * dy) || 1;
        if (d > this.ropeLen) {
            const ux = dx / d, uy = dy / d;
            // Project back onto the rope circle — unless that would embed
            // the body in terrain, in which case only the velocity is cut
            const px = this.anchorX + ux * this.ropeLen;
            const py = this.anchorY + uy * this.ropeLen;
            if (!terrain.boxCollides(px, py, player.halfW - 2, player.halfH - 2)) {
                player.x = px;
                player.y = py;
            }
            // Remove the outward (rope-stretching) velocity component
            const along = player.vx * ux + player.vy * uy;
            if (along > 0) {
                player.vx -= along * ux;
                player.vy -= along * uy;
            }
            player.vx *= GRAPPLE.SWING_DAMP;
            player.vy *= GRAPPLE.SWING_DAMP;
        }
    }

    /**
     * @param {CanvasRenderingContext2D} ctx
     * @param {import('./camera.js').Camera} cam
     * @param {import('./player.js').Player} player
     */
    draw(ctx, cam, player) {
        if (this.state === 'idle') return;

        const endX = this.state === 'flying' ? this.hookX : this.anchorX;
        const endY = this.state === 'flying' ? this.hookY : this.anchorY;
        const s1 = cam.worldToScreen(player.x, player.y);
        const s2 = cam.worldToScreen(endX, endY);

        ctx.save();
        ctx.strokeStyle = 'rgba(210,200,170,0.9)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(s1.x, s1.y);
        if (this.state === 'anchored') {
            // Sag towards the core when the rope is slack
            const d = dist(player.x, player.y, endX, endY);
            const slack = Math.max(0, this.ropeLen - d);
            if (slack > 2) {
                const mx = (player.x + endX) / 2;
                const my = (player.y + endY) / 2;
                const mr = Math.sqrt(mx * mx + my * my) || 1;
                const sag = Math.min(26, slack * 0.5);
                const sm = cam.worldToScreen(mx - (mx / mr) * sag, my - (my / mr) * sag);
                ctx.quadraticCurveTo(sm.x, sm.y, s2.x, s2.y);
            } else {
                ctx.lineTo(s2.x, s2.y);
            }
        } else {
            ctx.lineTo(s2.x, s2.y);
        }
        ctx.stroke();

        // Hook head
        ctx.fillStyle = this.state === 'anchored' ? '#dcb' : '#a98';
        ctx.beginPath();
        ctx.arc(s2.x, s2.y, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    }
}
