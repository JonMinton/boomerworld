/**
 * Boomer World - Gravity Model
 * Default: constant-magnitude radial gravity (matches flat Boomer's feel —
 * no escape velocity exists, every trajectory is bound).
 *
 * Low-orbit mode: gravity falls off with the inverse square of radius,
 * referenced to the nominal ring surface — g_eff = g * (R / r)^2. Feel at
 * the surface is identical, but altitude buys you weaker gravity: shots
 * arc into Keplerian ellipses, and on small rings a full-charge shot can
 * genuinely reach escape velocity and be lost to space.
 *
 * All systems that integrate gravity (players, projectiles, particles,
 * crate freefall, the AI's trajectory simulation) multiply by
 * gravityScale(r) so the world stays physically consistent.
 */

let falloffEnabled = false;
let surfaceR = 1150;

/** Configure at match start. */
export function setGravityFalloff(enabled, ringR) {
    falloffEnabled = enabled;
    surfaceR = ringR;
}

export function isLowOrbit() {
    return falloffEnabled;
}

/** Multiplier on gravitational acceleration at radius r. */
export function gravityScale(r) {
    if (!falloffEnabled) return 1;
    const f = surfaceR / Math.max(r, 1);
    return f * f;
}
