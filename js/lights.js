/**
 * Boomer World - Light System
 * A fixed Sun plus dynamic point lights (muzzle flashes, explosions,
 * projectile trails, lava glow, lit windows). The same light model is
 * used three ways:
 *   1. Uploaded as shader uniforms for terrain lighting
 *   2. Sampled via getLightMul() to tint sprites
 *   3. Sampled via getBrightness() by the AI (aim/detection penalties)
 */

import { SUN, MAX_SHADER_LIGHTS, CANVAS_WIDTH, CANVAS_HEIGHT } from './constants.js';
import { clamp } from './utils.js';

export class LightSystem {
    constructor() {
        /** Permanent map lights: {x, y, radius, intensity, colour, flicker} */
        this.staticLights = [];
        /** Timed lights (flashes/explosions): + {age, duration} */
        this.transientLights = [];
        /** Re-added every frame (e.g. rocket trails). Cleared each update. */
        this.frameLights = [];

        this.sunAngle = SUN.DEFAULT_ANGLE;
        this.ambient  = SUN.AMBIENT;
    }

    get sunDir() {
        return { x: Math.cos(this.sunAngle), y: Math.sin(this.sunAngle) };
    }

    clearDynamic() {
        this.transientLights.length = 0;
        this.frameLights.length = 0;
    }

    clearAll() {
        this.staticLights.length = 0;
        this.clearDynamic();
    }

    addStatic(x, y, radius, intensity, colour, flicker = 0) {
        this.staticLights.push({ x, y, radius, intensity, colour, flicker });
    }

    /** Short-lived light that fades out over its duration. */
    addFlash(x, y, radius, intensity, colour, duration) {
        this.transientLights.push({ x, y, radius, intensity, colour, duration, age: 0 });
    }

    /** Light that exists for this frame only (moving sources). */
    addFrame(x, y, radius, intensity, colour) {
        this.frameLights.push({ x, y, radius, intensity, colour });
    }

    /** Advance transient lights. Call once per frame BEFORE addFrame() calls. */
    update(dt) {
        this.frameLights.length = 0;
        for (let i = this.transientLights.length - 1; i >= 0; i--) {
            const l = this.transientLights[i];
            l.age += dt;
            if (l.age >= l.duration) this.transientLights.splice(i, 1);
        }
    }

    /** Effective intensity of a light right now (fade + flicker). */
    _effIntensity(l, now) {
        let intensity = l.intensity;
        if (l.duration) {
            const frac = 1 - l.age / l.duration;
            intensity *= frac * frac;      // quadratic fade-out
        }
        if (l.flicker) {
            intensity *= 1 + l.flicker * Math.sin(now * 0.011 + (l.x + l.y) * 0.13)
                           * (0.6 + 0.4 * Math.sin(now * 0.037 + l.x * 0.7));
        }
        return intensity;
    }

    /**
     * Collect up to MAX_SHADER_LIGHTS lights visible in the viewport,
     * as flat arrays ready for uniform upload.
     * @returns {{count:number, posRad:Float32Array, colInt:Float32Array}}
     */
    collect(cam, now) {
        const candidates = [];
        const consider = (l) => {
            const s = cam.worldToScreen(l.x, l.y);
            const m = l.radius + 40;
            if (s.x < -m || s.x > CANVAS_WIDTH + m || s.y < -m || s.y > CANVAS_HEIGHT + m) return;
            const intensity = this._effIntensity(l, now);
            if (intensity <= 0.01) return;
            candidates.push({ l, intensity });
        };
        for (const l of this.staticLights)    consider(l);
        for (const l of this.transientLights) consider(l);
        for (const l of this.frameLights)     consider(l);

        // Strongest lights first if over the cap
        candidates.sort((a, b) => b.intensity * b.l.radius - a.intensity * a.l.radius);
        const count = Math.min(MAX_SHADER_LIGHTS, candidates.length);

        const posRad = new Float32Array(MAX_SHADER_LIGHTS * 3);
        const colInt = new Float32Array(MAX_SHADER_LIGHTS * 4);
        for (let i = 0; i < count; i++) {
            const { l, intensity } = candidates[i];
            posRad[i * 3]     = l.x;
            posRad[i * 3 + 1] = l.y;
            posRad[i * 3 + 2] = l.radius;
            colInt[i * 4]     = l.colour[0] / 255;
            colInt[i * 4 + 1] = l.colour[1] / 255;
            colInt[i * 4 + 2] = l.colour[2] / 255;
            colInt[i * 4 + 3] = intensity;
        }
        return { count, posRad, colInt };
    }

    /**
     * Per-channel light multiplier at a world position (solar + point
     * lights), for tinting sprites. Mirrors the terrain shader maths.
     * @returns {number[]} [mr, mg, mb]
     */
    getLightMul(x, y, now = 0) {
        const r = Math.sqrt(x * x + y * y) || 1;
        const nx = x / r, ny = y / r;
        const sun = this.sunDir;
        const sunDot = Math.max(0, nx * sun.x + ny * sun.y);
        const solar = this.ambient + (1 - this.ambient) * sunDot;

        const warm = SUN.WARM_TINT, cool = SUN.COOL_TINT;
        const mul = [
            solar * (cool[0] + (warm[0] - cool[0]) * sunDot),
            solar * (cool[1] + (warm[1] - cool[1]) * sunDot),
            solar * (cool[2] + (warm[2] - cool[2]) * sunDot),
        ];

        const addLight = (l) => {
            const dx = x - l.x, dy = y - l.y;
            const d2 = dx * dx + dy * dy;
            if (d2 > l.radius * l.radius) return;
            const falloff = 1 - d2 / (l.radius * l.radius);
            const k = this._effIntensity(l, now) * falloff;
            mul[0] += (l.colour[0] / 255) * k;
            mul[1] += (l.colour[1] / 255) * k;
            mul[2] += (l.colour[2] / 255) * k;
        };
        for (const l of this.staticLights)    addLight(l);
        for (const l of this.transientLights) addLight(l);
        for (const l of this.frameLights)     addLight(l);

        mul[0] = clamp(mul[0], 0, 1.5);
        mul[1] = clamp(mul[1], 0, 1.5);
        mul[2] = clamp(mul[2], 0, 1.5);
        return mul;
    }

    /**
     * Scalar brightness (0..~1.2) at a world position — the AI's
     * getLightAt() hook from the design doc.
     */
    getBrightness(x, y, now = 0) {
        const mul = this.getLightMul(x, y, now);
        return clamp(0.299 * mul[0] + 0.587 * mul[1] + 0.114 * mul[2], 0, 1.2);
    }
}
