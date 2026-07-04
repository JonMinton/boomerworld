/**
 * Boomer World - Ring Map Definitions & Generator
 * Boomer 2D's map themes reinterpreted for a circular world. Generators
 * write directly into the polar terrain grid and register static point
 * lights (lava glow, lit windows) with the light system.
 */

import { MAT, HEIGHT_VARIATION } from './constants.js';
import { generateHeightmap, randRange, randInt, polarToWorld } from './utils.js';

const TWO_PI = Math.PI * 2;

// ── Generation helpers ──────────────────────────────────────────────

/**
 * Fill a polar-aligned rectangle: `width` px of arc centred on theta,
 * radial range [r0, r1].
 */
function fillPolarRect(terrain, theta, r0, r1, width, mat) {
    const rMid = Math.max(1, (r0 + r1) / 2);
    const halfSpan = (width / 2) / rMid;
    const c0 = Math.floor(((theta - halfSpan) / TWO_PI) * terrain.thetaSteps);
    const c1 = Math.ceil(((theta + halfSpan) / TWO_PI) * terrain.thetaSteps);
    const ri0 = Math.max(0, Math.floor(r0 - terrain.rMin));
    const ri1 = Math.min(terrain.rSteps - 1, Math.ceil(r1 - terrain.rMin));
    for (let c = c0; c <= c1; c++) {
        for (let ri = ri0; ri <= ri1; ri++) {
            terrain.setCell(c, ri, mat);
        }
    }
}

/** Fill terrain columns from a heightmap; matFn(depthBelowSurface, rIdx) → MAT. */
function fillFromHeightmap(terrain, heights, amplitude, matFn) {
    const { thetaSteps, rSteps, ringR, rMin } = terrain;
    for (let ci = 0; ci < thetaSteps; ci++) {
        const surfR = ringR + heights[ci] * amplitude;
        const surfRi = Math.min(rSteps - 1, Math.floor(surfR - rMin));
        for (let ri = 0; ri <= surfRi; ri++) {
            terrain.setCell(ci, ri, matFn(surfRi - ri, ri));
        }
    }
}

/** Carve a rough tunnel along the ring at depth, with vertical wobble. */
function carveTunnel(terrain, theta, r, lengthPx, heightPx) {
    const dir = Math.random() < 0.5 ? 1 : -1;
    for (let s = 0; s < lengthPx; s += 3) {
        const th = theta + dir * (s / r);
        const wobble = Math.sin(s * 0.08) * 4;
        const p = polarToWorld(th, r + wobble);
        terrain.fillDisc(p.x, p.y, heightPx / 2, MAT.AIR);
    }
}

/** Heightmap wavelength given in px of arc, converted to columns. */
function wavelengthCols(terrain, px) {
    return px / terrain.arcPerCol;
}

// ── Map definitions ─────────────────────────────────────────────────

/**
 * @typedef {Object} MapDef
 * @property {string} id
 * @property {string} name
 * @property {number[]} skyDay - RGB 0-1
 * @property {number[]} skyNight - RGB 0-1
 * @property {number} ambient - dark-side ambient level
 * @property {string} cardTop / cardBottom - menu preview gradient
 * @property {function} generate - (terrain, lights) => void
 */

export const MAP_DEFS = [

    // ── 1. Grasslands ───────────────────────────────────────────────
    {
        id: 'grasslands',
        name: 'Grasslands',
        skyDay:   [0.53, 0.81, 0.92],
        skyNight: [0.04, 0.05, 0.13],
        ambient:  0.24,
        cardTop: '#87ceeb',
        cardBottom: '#d4e6b5',
        generate(terrain, lights) {
            const heights = generateHeightmap(
                terrain.thetaSteps, 5, wavelengthCols(terrain, 250), 0.45, true);

            fillFromHeightmap(terrain, heights, HEIGHT_VARIATION, (depth, ri) =>
                depth < 3 ? MAT.GRASS : (ri < 30 ? MAT.ROCK : MAT.DIRT));
            terrain.recomputeSurfaceAll();

            // Rock outcrops near the surface
            for (let i = 0; i < 5; i++) {
                const th = randRange(0, TWO_PI);
                const surfR = terrain.surfaceRAt(th);
                const p = polarToWorld(th, surfR - randInt(8, 25));
                terrain.fillDisc(p.x, p.y, randInt(14, 30), MAT.ROCK);
            }

            // Underground tunnels
            for (let i = 0; i < 3; i++) {
                const th = randRange(0, TWO_PI);
                const surfR = terrain.surfaceRAt(th);
                carveTunnel(terrain, th, surfR - randInt(45, 85),
                    randInt(80, 160), randInt(12, 20));
            }
        },
    },

    // ── 2. Desert ───────────────────────────────────────────────────
    {
        id: 'desert',
        name: 'Desert',
        skyDay:   [0.98, 0.72, 0.38],
        skyNight: [0.09, 0.05, 0.11],
        ambient:  0.26,
        cardTop: '#ffa94d',
        cardBottom: '#f5deb3',
        generate(terrain, lights) {
            const heights = generateHeightmap(
                terrain.thetaSteps, 4, wavelengthCols(terrain, 300), 0.3, true);

            fillFromHeightmap(terrain, heights, HEIGHT_VARIATION * 0.85, (depth, ri) =>
                ri < 30 ? MAT.ROCK : MAT.SAND);
            terrain.recomputeSurfaceAll();

            // Rocky pillars rising from the sand
            for (let i = 0; i < 7; i++) {
                const th = randRange(0, TWO_PI);
                const surfR = terrain.surfaceRAt(th);
                fillPolarRect(terrain, th, surfR - 6, surfR + randInt(40, 90),
                    randInt(12, 25), MAT.ROCK);
            }

            // Cacti (grass-coloured, destructible)
            for (let i = 0; i < 6; i++) {
                const th = randRange(0, TWO_PI);
                const surfR = terrain.surfaceRAt(th);
                const h = randInt(15, 30);
                fillPolarRect(terrain, th, surfR, surfR + h, 3, MAT.GRASS);
                const armLen = randInt(5, 10);
                const armTh = th + (armLen / 2 + 2) / surfR;
                fillPolarRect(terrain, armTh, surfR + h * 0.6, surfR + h * 0.6 + 2,
                    armLen, MAT.GRASS);
            }
        },
    },

    // ── 3. Urban Ring ───────────────────────────────────────────────
    {
        id: 'urban',
        name: 'Urban Ring',
        skyDay:   [0.45, 0.47, 0.56],
        skyNight: [0.05, 0.05, 0.09],
        ambient:  0.20,
        cardTop: '#555566',
        cardBottom: '#333344',
        generate(terrain, lights) {
            const heights = generateHeightmap(
                terrain.thetaSteps, 3, wavelengthCols(terrain, 400), 0.3, true);

            fillFromHeightmap(terrain, heights, 8, (depth, ri) =>
                ri < 15 ? MAT.ROCK : MAT.BRICK);
            terrain.recomputeSurfaceAll();

            // Buildings all the way around the ring
            const R = terrain.ringR;
            const circumference = TWO_PI * R;
            let windowLights = 0;
            let arc = randRange(30, 80);
            while (arc < circumference - 110) {
                const bw = randInt(50, 100);
                const bh = randInt(60, 170);
                const thC = ((arc + bw / 2) / circumference) * TWO_PI;
                const groundR = terrain.surfaceRAt(thC);

                // Walls
                fillPolarRect(terrain, thC, groundR - 4, groundR + bh, bw, MAT.BRICK);

                // Windows (some lit — the doc's dark-side illumination)
                for (let wy = 12; wy < bh - 15; wy += 22) {
                    for (let wx = 8; wx < bw - 8; wx += 18) {
                        const wTh = ((arc + wx + 4) / circumference) * TWO_PI;
                        fillPolarRect(terrain, wTh, groundR + wy, groundR + wy + 10,
                            8, MAT.AIR);
                        if (Math.random() < 0.3 && windowLights < 22) {
                            const p = polarToWorld(wTh, groundR + wy + 5);
                            lights.addStatic(p.x, p.y, 55, 0.5, [255, 190, 110], 0.15);
                            windowLights++;
                        }
                    }
                }

                // Doorway at ground level
                fillPolarRect(terrain, thC, groundR - 2, groundR + 22, 12, MAT.AIR);

                arc += bw + randRange(50, 110);
            }
            terrain.recomputeSurfaceAll();

            // Rubble piles between buildings
            for (let i = 0; i < 8; i++) {
                const th = randRange(0, TWO_PI);
                const surfR = terrain.surfaceRAt(th);
                const p = polarToWorld(th, surfR - 2);
                terrain.fillDisc(p.x, p.y, randInt(8, 16), MAT.ROCK);
            }
        },
    },

    // ── 4. Volcanic ─────────────────────────────────────────────────
    {
        id: 'volcanic',
        name: 'Volcanic',
        skyDay:   [0.30, 0.12, 0.09],
        skyNight: [0.05, 0.012, 0.01],
        ambient:  0.14,
        cardTop: '#1a0a0a',
        cardBottom: '#3a1515',
        generate(terrain, lights) {
            const heights = generateHeightmap(
                terrain.thetaSteps, 5, wavelengthCols(terrain, 180), 0.5, true);

            fillFromHeightmap(terrain, heights, HEIGHT_VARIATION * 1.2, (depth, ri) =>
                ri < 18 ? MAT.LAVA : MAT.ROCK);
            terrain.recomputeSurfaceAll();

            // Lava pools in valleys (local surface minima), each emitting light
            const steps = terrain.thetaSteps;
            const look = Math.round(wavelengthCols(terrain, 50));
            let lastPool = -Infinity;
            for (let ci = 0; ci < steps; ci += 4) {
                const sr = terrain.surfaceR[ci];
                const left  = terrain.surfaceR[terrain.wrapCol(ci - look)];
                const right = terrain.surfaceR[terrain.wrapCol(ci + look)];
                if (sr < left - 15 && sr < right - 15 && ci - lastPool > look * 2.5) {
                    lastPool = ci;
                    const thC = terrain.thetaOfCol(ci);
                    // Replace the surface layer with lava across the valley
                    for (let dc = -look; dc <= look; dc++) {
                        const c = terrain.wrapCol(ci + dc);
                        const csr = terrain.surfaceR[c];
                        if (csr <= terrain.rMin + 2) continue;
                        const topRi = Math.floor(csr - terrain.rMin) - 1;
                        for (let d = 0; d < 8; d++) {
                            const ri = topRi - d;
                            if (ri >= 0 && terrain.getCell(c, ri) === MAT.ROCK) {
                                terrain.setCell(c, ri, MAT.LAVA);
                            }
                        }
                    }
                    const p = polarToWorld(thC, sr + 6);
                    lights.addStatic(p.x, p.y, 95, 0.85, [255, 120, 40], 0.25);
                }
            }
            terrain.recomputeSurfaceAll();

            // Jagged rock spires
            for (let i = 0; i < 8; i++) {
                const th = randRange(0, TWO_PI);
                const surfR = terrain.surfaceRAt(th);
                const spireH = randInt(30, 70);
                const spireW = randInt(6, 14);
                for (let dy = 0; dy < spireH; dy += 3) {
                    const taper = 1 - (dy / spireH) * 0.7;
                    fillPolarRect(terrain, th, surfR + dy, surfR + dy + 3,
                        Math.max(2, spireW * taper), MAT.ROCK);
                }
            }
        },
    },
];

// ── Application ─────────────────────────────────────────────────────

/**
 * Generate a map onto a terrain instance and register its static lights.
 */
export function generateMap(mapDef, terrain, lights) {
    terrain.clear();
    lights.clearAll();
    lights.ambient = mapDef.ambient;
    mapDef.generate(terrain, lights);
    terrain.recomputeSurfaceAll();
    terrain.dirtyAll = true;
}

/**
 * Find a safe spawn world position standing on the surface at (or near)
 * the given angle.
 * @returns {{x:number, y:number, theta:number, r:number}}
 */
export function findSpawn(terrain, theta, playerHalfH) {
    let th = theta;
    // If there's no ground here (hole to the core), walk sideways until there is
    for (let attempt = 0; attempt < 40; attempt++) {
        const surfR = terrain.surfaceRAt(th);
        if (surfR > terrain.rMin + 8) {
            const r = surfR + playerHalfH + 2;
            const p = polarToWorld(th, r);
            return { x: p.x, y: p.y, theta: th, r };
        }
        th = theta + (attempt + 1) * 0.05 * (attempt % 2 === 0 ? 1 : -1);
    }
    const p = polarToWorld(theta, terrain.ringR + playerHalfH + 40);
    return { x: p.x, y: p.y, theta, r: terrain.ringR + playerHalfH + 40 };
}
