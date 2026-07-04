/**
 * Boomer World - Camera
 * Tracks the human player's angular position around the ring. The world
 * point at (camera angle, anchor radius) maps to a fixed screen anchor,
 * with the local outward radial direction mapped to screen-up. This keeps
 * the player's local "down" pointing at the bottom of the screen.
 *
 * The world→screen mapping is a rigid rotation + translation, so it is
 * exact for sprites; the visible curvature comes from the terrain shader
 * sampling the polar grid per pixel.
 */

import { ANCHOR_SCREEN_X, ANCHOR_SCREEN_Y, CANVAS_WIDTH, CANVAS_HEIGHT } from './constants.js';
import { normaliseAngle, clamp } from './utils.js';

export class Camera {
    constructor(ringR) {
        this.angle   = 0;        // theta the camera is centred on
        this.ringR   = ringR;    // nominal surface radius
        this.rAnchor = ringR;    // radius mapped to the screen anchor (tracks player gently)
        this.shakeX  = 0;
        this.shakeY  = 0;
    }

    /** Jump instantly to a position (round start). */
    snapTo(theta, r) {
        this.angle   = theta;
        this.rAnchor = clamp(r, this.ringR - 200, this.ringR + 120);
    }

    /** Smoothly track a target angle/radius. */
    follow(theta, r, dt) {
        const k = Math.min(1, dt * 0.010);
        this.angle = normaliseAngle(this.angle + normaliseAngle(theta - this.angle) * k);

        const targetR = clamp(r, this.ringR - 200, this.ringR + 120);
        const kr = Math.min(1, dt * 0.004);
        this.rAnchor += (targetR - this.rAnchor) * kr;
    }

    setShake(x, y) {
        this.shakeX = x;
        this.shakeY = y;
    }

    /** Screen anchor including shake. */
    get anchorX() { return ANCHOR_SCREEN_X + this.shakeX; }
    get anchorY() { return ANCHOR_SCREEN_Y + this.shakeY; }

    /** Camera basis vectors: u = outward radial, t = tangent (screen right). */
    basis() {
        const ux = Math.cos(this.angle);
        const uy = Math.sin(this.angle);
        return { ux, uy, tx: -uy, ty: ux };
    }

    /** World position → screen position. */
    worldToScreen(wx, wy) {
        const { ux, uy, tx, ty } = this.basis();
        const ax = ux * this.rAnchor;
        const ay = uy * this.rAnchor;
        const dx = wx - ax;
        const dy = wy - ay;
        return {
            x: this.anchorX + (dx * tx + dy * ty),
            y: this.anchorY - (dx * ux + dy * uy),
        };
    }

    /** Screen position → world position. */
    screenToWorld(sx, sy) {
        const { ux, uy, tx, ty } = this.basis();
        const ax = ux * this.rAnchor;
        const ay = uy * this.rAnchor;
        const along = sx - this.anchorX;         // tangential offset
        const up    = this.anchorY - sy;         // radial offset
        return {
            x: ax + along * tx + up * ux,
            y: ay + along * ty + up * uy,
        };
    }

    /**
     * Rotation (radians) to apply when drawing a sprite whose local "up"
     * is the outward radial at angle theta.
     */
    screenRot(theta) {
        return normaliseAngle(theta - this.angle);
    }

    /** Is a world position within the viewport (with margin px)? */
    onScreen(wx, wy, margin = 60) {
        const s = this.worldToScreen(wx, wy);
        return s.x > -margin && s.x < CANVAS_WIDTH + margin &&
               s.y > -margin && s.y < CANVAS_HEIGHT + margin;
    }
}
