/**
 * Boomer World - Utility Functions
 * Math helpers, polar-coordinate helpers, noise generation.
 */

/** Clamp value between min and max. */
export function clamp(val, min, max) {
    return val < min ? min : val > max ? max : val;
}

/** Linear interpolation. */
export function lerp(a, b, t) {
    return a + (b - a) * t;
}

/** Distance between two points. */
export function dist(x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    return Math.sqrt(dx * dx + dy * dy);
}

/** Angle from (x1,y1) to (x2,y2) in radians. */
export function angle(x1, y1, x2, y2) {
    return Math.atan2(y2 - y1, x2 - x1);
}

/** Random float in [min, max). */
export function randRange(min, max) {
    return min + Math.random() * (max - min);
}

/** Random integer in [min, max]. */
export function randInt(min, max) {
    return Math.floor(min + Math.random() * (max - min + 1));
}

/** Random item from array. */
export function randChoice(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
}

/** Normalise an angle to [-PI, PI]. */
export function normaliseAngle(a) {
    while (a > Math.PI) a -= 2 * Math.PI;
    while (a < -Math.PI) a += 2 * Math.PI;
    return a;
}

// ── Polar helpers ───────────────────────────────────────────────────
// World coordinates are Cartesian, centred on the ring centre.
// theta = atan2(y, x); r = |pos|. The outward radial unit vector at a
// point is u = (cos theta, sin theta); the tangent (direction of
// increasing theta, i.e. local "right" on screen) is t = (-u.y, u.x).

/** Angle of a world position around the ring. */
export function thetaOf(x, y) {
    return Math.atan2(y, x);
}

/** Radius of a world position. */
export function radiusOf(x, y) {
    return Math.sqrt(x * x + y * y);
}

/** Outward radial unit vector at a world position. */
export function radialAt(x, y) {
    const r = Math.sqrt(x * x + y * y) || 1;
    return { x: x / r, y: y / r };
}

/** Tangent unit vector (direction of increasing theta) at a world position. */
export function tangentAt(x, y) {
    const r = Math.sqrt(x * x + y * y) || 1;
    return { x: -y / r, y: x / r };
}

/** World position from polar coordinates. */
export function polarToWorld(theta, r) {
    return { x: Math.cos(theta) * r, y: Math.sin(theta) * r };
}

/**
 * Signed shortest arc distance (px) from a to b along the ring at radius r.
 * Positive = b is in the +theta direction from a.
 */
export function arcDist(thetaA, thetaB, r) {
    return normaliseAngle(thetaB - thetaA) * r;
}

// ── Colour helpers ──────────────────────────────────────────────────

/** Parse '#rgb' / '#rrggbb' / 'rgb(r,g,b)' into [r, g, b]. */
export function parseColour(c) {
    if (Array.isArray(c)) return c;
    if (c[0] === '#') {
        if (c.length === 4) {
            return [
                parseInt(c[1] + c[1], 16),
                parseInt(c[2] + c[2], 16),
                parseInt(c[3] + c[3], 16),
            ];
        }
        return [
            parseInt(c.slice(1, 3), 16),
            parseInt(c.slice(3, 5), 16),
            parseInt(c.slice(5, 7), 16),
        ];
    }
    const m = c.match(/(\d+)[,\s]+(\d+)[,\s]+(\d+)/);
    return m ? [+m[1], +m[2], +m[3]] : [255, 255, 255];
}

/**
 * Apply a per-channel light multiplier to a colour, returning a CSS string.
 * @param {string|number[]} colour
 * @param {number[]} mul - [mr, mg, mb] multipliers (from lights.getLightMul)
 */
export function shadeColour(colour, mul) {
    const [r, g, b] = parseColour(colour);
    return `rgb(${clamp(Math.round(r * mul[0]), 0, 255)},` +
           `${clamp(Math.round(g * mul[1]), 0, 255)},` +
           `${clamp(Math.round(b * mul[2]), 0, 255)})`;
}

/** Create an RGBA colour string. */
export function rgba(r, g, b, a = 1) {
    return `rgba(${r},${g},${b},${a})`;
}

// ── Simple 1D value noise (from Boomer 2D) ──────────────────────────

/**
 * Generate a smooth heightmap array of the given width.
 * @param {number} width - Number of samples
 * @param {number} octaves - Layers of noise
 * @param {number} baseWavelength - Wavelength of the lowest frequency (in samples)
 * @param {number} persistence - Amplitude falloff per octave
 * @param {boolean} wrap - Ensure heights[0] ≈ heights[width-1] (always true for rings)
 * @returns {Float64Array}
 */
export function generateHeightmap(width, octaves = 5, baseWavelength = 200, persistence = 0.5, wrap = true) {
    const result = new Float64Array(width);

    for (let o = 0; o < octaves; o++) {
        const wavelength = baseWavelength / Math.pow(2, o);
        const amplitude  = Math.pow(persistence, o);
        const nSamples   = Math.ceil(width / wavelength) + 2;
        const samples    = new Float64Array(nSamples);

        for (let i = 0; i < nSamples; i++) {
            samples[i] = Math.random() * 2 - 1;
        }

        for (let x = 0; x < width; x++) {
            const pos   = x / wavelength;
            const index = Math.floor(pos);
            const frac  = pos - index;
            const p0 = samples[Math.max(0, index - 1)];
            const p1 = samples[index];
            const p2 = samples[Math.min(nSamples - 1, index + 1)];
            const p3 = samples[Math.min(nSamples - 1, index + 2)];
            const t = frac;
            const t2 = t * t;
            const t3 = t2 * t;
            const v = 0.5 * (
                (2 * p1) +
                (-p0 + p2) * t +
                (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
                (-p0 + 3 * p1 - 3 * p2 + p3) * t3
            );
            result[x] += v * amplitude;
        }
    }

    // Blend edges so the ring wraps smoothly with no discontinuity
    if (wrap) {
        const blendW = Math.min(120, Math.floor(width / 6));
        const leftOrig  = new Float64Array(blendW);
        const rightOrig = new Float64Array(blendW);
        for (let i = 0; i < blendW; i++) {
            leftOrig[i]  = result[i];
            rightOrig[i] = result[width - 1 - i];
        }
        for (let i = 0; i < blendW; i++) {
            const t = i / blendW;
            const smooth = t * t * (3 - 2 * t);
            const avg = (leftOrig[0] + rightOrig[0]) / 2;
            result[i]             = lerp(avg, leftOrig[i],  smooth);
            result[width - 1 - i] = lerp(avg, rightOrig[i], smooth);
        }
    }

    return result;
}
