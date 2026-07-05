/**
 * Boomer World - Polar Destructible Terrain
 * The terrain is a 2D grid indexed by (theta index, radial index) covering
 * the full ring. Each cell holds a material type (see MAT in constants.js).
 * Column ci spans theta = ci/thetaSteps * 2PI; row ri spans
 * r = rMin + ri (1 px radial resolution).
 *
 * The grid doubles as the WebGL terrain texture (one byte per cell); the
 * renderer re-uploads dirty column ranges after destruction.
 */

import {
    MAT, MAT_RESISTANCE, DIG_DAMAGE_DECAY,
    TERRAIN_DEPTH, TERRAIN_HEADROOM, ARC_PER_TEXEL, MAX_THETA_STEPS,
} from './constants.js';

const TWO_PI = Math.PI * 2;

export class Terrain {
    /** @param {number} ringR - Nominal surface radius (px). */
    constructor(ringR) {
        this.ringR = ringR;
        this.rMin  = ringR - TERRAIN_DEPTH;
        this.rMax  = ringR + TERRAIN_HEADROOM;
        this.rSteps = Math.round(this.rMax - this.rMin);   // 1 px per radial texel

        this.thetaSteps = Math.min(
            MAX_THETA_STEPS,
            Math.round((TWO_PI * ringR) / ARC_PER_TEXEL)
        );
        /** Arc length (px) covered by one column at the nominal surface. */
        this.arcPerCol = (TWO_PI * ringR) / this.thetaSteps;

        /** Material data: one byte per cell, row-major (row = radial index). */
        this.data = new Uint8Array(this.thetaSteps * this.rSteps);

        /** Topmost solid r per column (world radius). */
        this.surfaceR = new Float32Array(this.thetaSteps);
        /** Surface encoded for the shader: (surfaceR - rMin) / rSteps * 255. */
        this.surfaceBytes = new Uint8Array(this.thetaSteps);

        /** Sparse cumulative dig damage per cell index. */
        this.digDamage = new Map();

        /** Texture sync state, consumed by the renderer. */
        this.dirtyAll = true;
        /** @type {Array<[number, number]>} inclusive column ranges (never wrapping). */
        this.dirtyRanges = [];
    }

    // ── Indexing ─────────────────────────────────────────────────────

    /** Wrap a column index into [0, thetaSteps). */
    wrapCol(ci) {
        const n = this.thetaSteps;
        return ((ci % n) + n) % n;
    }

    /** Column index for an angle. */
    colOf(theta) {
        return this.wrapCol(Math.floor((theta / TWO_PI) * this.thetaSteps));
    }

    /** Row index for a radius, or -1 if outside the terrain band. */
    rowOf(r) {
        const ri = Math.floor(r - this.rMin);
        return (ri < 0 || ri >= this.rSteps) ? -1 : ri;
    }

    /** Angle at the centre of a column. */
    thetaOfCol(ci) {
        return ((ci + 0.5) / this.thetaSteps) * TWO_PI;
    }

    /** Radius at the centre of a row. */
    rOfRow(ri) {
        return this.rMin + ri + 0.5;
    }

    // ── Cell access ──────────────────────────────────────────────────

    getCell(ci, ri) {
        if (ri < 0 || ri >= this.rSteps) return MAT.AIR;
        return this.data[ri * this.thetaSteps + this.wrapCol(ci)];
    }

    setCell(ci, ri, mat) {
        if (ri < 0 || ri >= this.rSteps) return;
        this.data[ri * this.thetaSteps + this.wrapCol(ci)] = mat;
    }

    /** Material at a world position. AIR outside the terrain band. */
    getMatWorld(x, y) {
        const r = Math.sqrt(x * x + y * y);
        const ri = this.rowOf(r);
        if (ri < 0) return MAT.AIR;
        const ci = this.colOf(Math.atan2(y, x));
        return this.data[ri * this.thetaSteps + ci];
    }

    /** Is the world position solid (not air, not lava)? */
    isSolidWorld(x, y) {
        const mat = this.getMatWorld(x, y);
        return mat !== MAT.AIR && mat !== MAT.LAVA;
    }

    /** Is the world position lava? */
    isLavaWorld(x, y) {
        return this.getMatWorld(x, y) === MAT.LAVA;
    }

    /** Clear all terrain to air. */
    clear() {
        this.data.fill(MAT.AIR);
        this.digDamage.clear();
        this.surfaceR.fill(this.rMin);
        this.surfaceBytes.fill(0);
        this.dirtyAll = true;
        this.dirtyRanges.length = 0;
    }

    // ── Destruction ──────────────────────────────────────────────────

    /**
     * Destroy terrain in a world-space circle (the polar analogue of
     * Boomer 2D's destroyCircle).
     * @param {number} cx - Blast centre world x
     * @param {number} cy - Blast centre world y
     * @param {number} radius - Blast radius (px)
     * @param {number} power - Destruction power vs material resistance
     * @param {boolean} [cumulative=false] - Accumulate damage across calls (digging)
     * @returns {number} Number of cells destroyed
     */
    destroyDisc(cx, cy, radius, power, cumulative = false) {
        const rc = Math.sqrt(cx * cx + cy * cy);
        if (rc - radius > this.rMax || rc + radius < this.rMin) return 0;

        const thetaC = Math.atan2(cy, cx);
        const span = Math.asin(Math.min(1, radius / Math.max(1, rc))) * 1.05 + 0.002;
        const c0 = Math.floor(((thetaC - span) / TWO_PI) * this.thetaSteps);
        const c1 = Math.ceil(((thetaC + span) / TWO_PI) * this.thetaSteps);

        const ri0 = Math.max(0, Math.floor(rc - radius - this.rMin));
        const ri1 = Math.min(this.rSteps - 1, Math.ceil(rc + radius - this.rMin));

        const r2 = radius * radius;
        let destroyed = 0;

        for (let c = c0; c <= c1; c++) {
            const ci = this.wrapCol(c);
            const th = this.thetaOfCol(ci);
            const cosT = Math.cos(th);
            const sinT = Math.sin(th);

            for (let ri = ri0; ri <= ri1; ri++) {
                const r = this.rOfRow(ri);
                const wx = cosT * r;
                const wy = sinT * r;
                const dx = wx - cx;
                const dy = wy - cy;
                const d2 = dx * dx + dy * dy;
                if (d2 > r2) continue;

                const idx = ri * this.thetaSteps + ci;
                const mat = this.data[idx];
                if (mat === MAT.AIR || mat === MAT.LAVA) continue;

                const resistance = MAT_RESISTANCE[mat] || 1;
                // Explosions weaken towards the blast edge; digs apply uniform
                // power so a cleared bore is consistent (no impassable lips)
                const distFrac = Math.sqrt(d2) / radius;
                const effectivePower = cumulative ? power : power * (1 - distFrac * 0.6);

                if (cumulative) {
                    const dmg = (this.digDamage.get(idx) || 0) + effectivePower;
                    if (dmg >= resistance) {
                        this.data[idx] = MAT.AIR;
                        this.digDamage.delete(idx);
                        destroyed++;
                    } else {
                        this.digDamage.set(idx, dmg);
                    }
                } else if (effectivePower >= resistance) {
                    this.data[idx] = MAT.AIR;
                    destroyed++;
                }
            }
        }

        if (destroyed > 0) {
            this.markDirty(c0, c1);
            this.recomputeSurface(c0, c1);
        }
        return destroyed;
    }

    /** Fill a world-space circle with a material (map generation helper). */
    fillDisc(cx, cy, radius, mat) {
        const rc = Math.sqrt(cx * cx + cy * cy);
        if (rc - radius > this.rMax || rc + radius < this.rMin) return;

        const thetaC = Math.atan2(cy, cx);
        const span = Math.asin(Math.min(1, radius / Math.max(1, rc))) * 1.05 + 0.002;
        const c0 = Math.floor(((thetaC - span) / TWO_PI) * this.thetaSteps);
        const c1 = Math.ceil(((thetaC + span) / TWO_PI) * this.thetaSteps);
        const ri0 = Math.max(0, Math.floor(rc - radius - this.rMin));
        const ri1 = Math.min(this.rSteps - 1, Math.ceil(rc + radius - this.rMin));
        const r2 = radius * radius;

        for (let c = c0; c <= c1; c++) {
            const ci = this.wrapCol(c);
            const th = this.thetaOfCol(ci);
            const cosT = Math.cos(th);
            const sinT = Math.sin(th);
            for (let ri = ri0; ri <= ri1; ri++) {
                const r = this.rOfRow(ri);
                const dx = cosT * r - cx;
                const dy = sinT * r - cy;
                if (dx * dx + dy * dy <= r2) {
                    this.data[ri * this.thetaSteps + ci] = mat;
                }
            }
        }
        this.markDirty(c0, c1);
        this.recomputeSurface(c0, c1);
    }

    /**
     * Decay accumulated dig damage over time so abandoned dig sites reset.
     * Sparse: only touched cells are tracked.
     */
    decayDigDamage(dt) {
        if (this.digDamage.size === 0) return;
        const decay = DIG_DAMAGE_DECAY * dt / 1000;
        for (const [idx, val] of this.digDamage) {
            const v = val - decay;
            if (v <= 0) this.digDamage.delete(idx);
            else this.digDamage.set(idx, v);
        }
    }

    // ── Surface queries ──────────────────────────────────────────────

    /** Recompute surfaceR for a (possibly unwrapped) column range. */
    recomputeSurface(c0, c1) {
        for (let c = c0; c <= c1; c++) {
            const ci = this.wrapCol(c);
            let surf = this.rMin;
            for (let ri = this.rSteps - 1; ri >= 0; ri--) {
                const mat = this.data[ri * this.thetaSteps + ci];
                if (mat !== MAT.AIR && mat !== MAT.LAVA) {
                    surf = this.rMin + ri + 1;   // top edge of the solid cell
                    break;
                }
            }
            this.surfaceR[ci] = surf;
            this.surfaceBytes[ci] = Math.max(0, Math.min(255,
                Math.round(((surf - this.rMin) / this.rSteps) * 255)));
        }
    }

    recomputeSurfaceAll() {
        this.recomputeSurface(0, this.thetaSteps - 1);
    }

    /** World radius of the terrain surface at an angle. rMin if no ground. */
    surfaceRAt(theta) {
        return this.surfaceR[this.colOf(theta)];
    }

    // ── Collision helpers ────────────────────────────────────────────

    /**
     * Does a player-sized rotated AABB (aligned to the local radial frame)
     * centred at (cx, cy) overlap solid terrain? Samples the box perimeter
     * at 1px density — coarser sampling lets thin terrain slivers slip
     * between sample points and be phased through during the dig push.
     */
    boxCollides(cx, cy, halfW, halfH) {
        const r = Math.sqrt(cx * cx + cy * cy) || 1;
        const ux = cx / r, uy = cy / r;
        const tx = -uy,   ty = ux;

        // Top and bottom edges
        for (let a = -halfW; a <= halfW; a += 1) {
            if (this.isSolidWorld(cx + tx * a - ux * halfH, cy + ty * a - uy * halfH)) return true;
            if (this.isSolidWorld(cx + tx * a + ux * halfH, cy + ty * a + uy * halfH)) return true;
        }
        // Left and right edges
        for (let b = -halfH + 1; b <= halfH - 1; b += 1) {
            if (this.isSolidWorld(cx - tx * halfW + ux * b, cy - ty * halfW + uy * b)) return true;
            if (this.isSolidWorld(cx + tx * halfW + ux * b, cy + ty * halfW + uy * b)) return true;
        }
        return false;
    }

    // ── Texture sync bookkeeping ─────────────────────────────────────

    /** Mark a column range dirty (splits ranges that wrap the seam). */
    markDirty(c0, c1) {
        if (this.dirtyAll) return;
        if (c1 - c0 + 1 >= this.thetaSteps) {
            this.dirtyAll = true;
            this.dirtyRanges.length = 0;
            return;
        }
        const n = this.thetaSteps;
        const w0 = this.wrapCol(c0);
        const w1 = this.wrapCol(c1);
        if (w0 <= w1) {
            this.dirtyRanges.push([w0, w1]);
        } else {
            this.dirtyRanges.push([w0, n - 1]);
            this.dirtyRanges.push([0, w1]);
        }
        // Cap fragmentation — fall back to a full upload
        if (this.dirtyRanges.length > 8) {
            this.dirtyAll = true;
            this.dirtyRanges.length = 0;
        }
    }

    /** Called by the renderer after uploading. */
    clearDirty() {
        this.dirtyAll = false;
        this.dirtyRanges.length = 0;
    }
}
