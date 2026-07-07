/**
 * Boomer World - Pickup System
 * Ammo crates spawn high above the ring surface and descend radially by
 * parachute. Parachutes can be shot off; crates that land too fast smash.
 * Collecting a crate refills the finite weapon with the lowest ammo.
 */

import { CRATE, WEAPON_LIST, MAX_HEALTH } from './constants.js';
import { randRange, normaliseAngle, thetaOf, radiusOf, polarToWorld, shadeColour } from './utils.js';
import { gravityScale } from './gravity.js';

function createCrate(x, y, kind) {
    return {
        x, y,
        kind,                 // 'ammo' | 'medkit'
        vRad:         0,      // radial velocity (negative = inward/falling)
        hasParachute: true,
        parachuteHp:  CRATE.PARACHUTE_HP,
        landed:       false,
        collected:    false,
        destroyed:    false,
        age:          0,
    };
}

export class PickupSystem {
    constructor(terrain) {
        this.terrain = terrain;
        this.crates = [];
        this.spawnTimer = CRATE.SPAWN_INTERVAL;
        /** Collection events since last drain: {kind, x, y, playerIndex, amount} */
        this.events = [];
    }

    clear() {
        this.crates = [];
        this.spawnTimer = CRATE.SPAWN_INTERVAL;
        this.events.length = 0;
    }

    /** Spawn a crate at a random angle, away from players. */
    spawnCrate(players) {
        let theta, attempts = 0;
        const minArcRad = CRATE.MIN_PLAYER_ARC / this.terrain.ringR;
        do {
            theta = randRange(-Math.PI, Math.PI);
            attempts++;
        } while (
            attempts < 30 &&
            players.some(p => !p.dead &&
                Math.abs(normaliseAngle(p.theta - theta)) < minArcRad)
        );

        const r = this.terrain.surfaceRAt(theta) + CRATE.SPAWN_ALTITUDE;
        const p = polarToWorld(theta, r);
        const kind = Math.random() < CRATE.MEDKIT_CHANCE ? 'medkit' : 'ammo';
        this.crates.push(createCrate(p.x, p.y, kind));
    }

    spawnInitial(players) {
        for (let i = 0; i < CRATE.INITIAL_CRATES; i++) {
            this.spawnCrate(players);
        }
    }

    /**
     * @param {number} dt
     * @param {import('./player.js').Player[]} players
     */
    update(dt, players) {
        const dtF = dt / 16;
        const dtSec = dt / 1000;
        const terrain = this.terrain;

        this.spawnTimer -= dt;
        if (this.spawnTimer <= 0) {
            this.spawnTimer = CRATE.SPAWN_INTERVAL;
            this.spawnCrate(players);
        }

        for (let i = this.crates.length - 1; i >= 0; i--) {
            const c = this.crates[i];
            if (c.collected || c.destroyed) {
                this.crates.splice(i, 1);
                continue;
            }

            c.age += dt;
            const r = radiusOf(c.x, c.y) || 1;
            const ux = c.x / r, uy = c.y / r;
            const tx = -uy,    ty = ux;

            if (!c.landed) {
                // Descent
                if (c.hasParachute) {
                    c.vRad = -CRATE.PARACHUTE_SPEED;
                } else {
                    c.vRad -= CRATE.FREEFALL_GRAVITY * gravityScale(r) * dtSec * 60;
                    c.vRad = Math.max(c.vRad, -CRATE.TERMINAL_VEL);
                }

                c.x += ux * c.vRad * dtF;
                c.y += uy * c.vRad * dtF;

                // Terrain check under the crate
                const halfW = CRATE.WIDTH / 2;
                const halfH = CRATE.HEIGHT / 2;
                let hitTerrain = false;
                for (let a = -halfW; a <= halfW; a += 4) {
                    if (terrain.isSolidWorld(
                        c.x + tx * a - ux * (halfH + 1),
                        c.y + ty * a - uy * (halfH + 1))) {
                        hitTerrain = true;
                        break;
                    }
                }

                if (hitTerrain) {
                    if (-c.vRad > CRATE.LAND_DESTROY_VEL) {
                        c.destroyed = true;   // smashed on impact
                        continue;
                    }
                    c.landed = true;
                    c.vRad = 0;
                    c.hasParachute = false;
                    // Snap onto the surface
                    const th = thetaOf(c.x, c.y);
                    const surfR = terrain.surfaceRAt(th) + halfH;
                    const p = polarToWorld(th, surfR);
                    c.x = p.x;
                    c.y = p.y;
                }

                // Fell into the core
                if (r < terrain.rMin - 20) {
                    c.destroyed = true;
                    continue;
                }
            } else {
                // Landed — has the ground below been destroyed?
                const halfH = CRATE.HEIGHT / 2;
                if (!terrain.isSolidWorld(
                    c.x - ux * (halfH + 3),
                    c.y - uy * (halfH + 3))) {
                    c.landed = false;
                    c.vRad = 0;
                }
            }

            // Collection: player touches the crate
            if (!c.destroyed) {
                for (const p of players) {
                    if (p.dead) continue;
                    const dx = p.x - c.x;
                    const dy = p.y - c.y;
                    if (dx * dx + dy * dy < 26 * 26) {
                        this._collectCrate(c, p);
                        break;
                    }
                }
            }
        }
    }

    /** Med-kits heal; ammo crates refill the weapon with the lowest ammo. */
    _collectCrate(crate, player) {
        crate.collected = true;

        if (crate.kind === 'medkit') {
            const healed = Math.min(CRATE.MEDKIT_HEAL, MAX_HEALTH - player.health);
            player.health += healed;
            this.events.push({ kind: 'medkit', x: crate.x, y: crate.y,
                playerIndex: player.index, amount: healed });
            return;
        }
        this.events.push({ kind: 'ammo', x: crate.x, y: crate.y,
            playerIndex: player.index, amount: 0 });

        let bestIdx = -1;
        let bestFrac = Infinity;

        for (let i = 0; i < WEAPON_LIST.length; i++) {
            const w = WEAPON_LIST[i];
            if (w.ammo === null) continue;
            const current = player.ammo[w.id] ?? 0;
            const frac = current / w.ammo;
            if (frac < bestFrac) {
                bestFrac = frac;
                bestIdx = i;
            }
        }

        if (bestIdx >= 0) {
            const w = WEAPON_LIST[bestIdx];
            const current = player.ammo[w.id] ?? 0;
            const cap = Math.ceil(w.ammo * 1.5);
            player.ammo[w.id] = Math.min(current + w.ammoPickup, cap);
        }
    }

    /** Apply explosion damage to parachutes. */
    damageParachutes(ex, ey, blastRadius, damage) {
        for (const c of this.crates) {
            if (!c.hasParachute || c.landed || c.collected || c.destroyed) continue;

            const r = radiusOf(c.x, c.y) || 1;
            // Parachute canopy sits outward of (above) the crate
            const px = c.x + (c.x / r) * 15;
            const py = c.y + (c.y / r) * 15;
            const d = Math.sqrt((ex - px) ** 2 + (ey - py) ** 2);

            if (d < blastRadius + 20) {
                const falloff = 1 - Math.min(d / (blastRadius + 20), 1);
                c.parachuteHp -= damage * falloff;
                if (c.parachuteHp <= 0) {
                    c.hasParachute = false;
                }
            }
        }
    }

    /**
     * @param {CanvasRenderingContext2D} ctx
     * @param {import('./camera.js').Camera} cam
     * @param {import('./lights.js').LightSystem} lights
     * @param {number} now
     */
    draw(ctx, cam, lights, now) {
        const halfW = CRATE.WIDTH / 2;
        const halfH = CRATE.HEIGHT / 2;

        for (const c of this.crates) {
            if (c.collected || c.destroyed) continue;
            if (!cam.onScreen(c.x, c.y, 80)) continue;

            const s = cam.worldToScreen(c.x, c.y);
            const rot = cam.screenRot(thetaOf(c.x, c.y));
            const mul = lights.getLightMul(c.x, c.y, now);

            ctx.save();
            ctx.translate(s.x, s.y);
            ctx.rotate(rot);

            // Parachute (if still attached)
            if (c.hasParachute && !c.landed) {
                const sway = Math.sin(c.age * 0.002) * 3;

                ctx.fillStyle = 'rgba(255,255,255,0.85)';
                ctx.beginPath();
                ctx.ellipse(sway, -halfH - 14, 18, 10, 0, Math.PI, 0);
                ctx.fill();

                ctx.strokeStyle = 'rgba(0,0,0,0.3)';
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.ellipse(sway, -halfH - 14, 18, 10, 0, Math.PI, 0);
                ctx.stroke();

                ctx.strokeStyle = 'rgba(180,180,180,0.7)';
                ctx.lineWidth = 0.5;
                for (const dx of [-8, -3, 3, 8]) {
                    ctx.beginPath();
                    ctx.moveTo(sway + dx, -halfH - 14);
                    ctx.lineTo(dx > 0 ? halfW / 2 : -halfW / 2, -halfH);
                    ctx.stroke();
                }
            }

            // Bobble when landed
            const bobble = c.landed ? Math.sin(c.age * 0.003) * 0.5 : 0;

            if (c.kind === 'medkit') {
                // White box with a red cross
                ctx.fillStyle = shadeColour('#e8e8e2', mul);
                ctx.fillRect(-halfW, -halfH + bobble, CRATE.WIDTH, CRATE.HEIGHT);
                ctx.strokeStyle = shadeColour('#b8b8b0', mul);
                ctx.lineWidth = 1;
                ctx.strokeRect(-halfW, -halfH + bobble, CRATE.WIDTH, CRATE.HEIGHT);
                ctx.fillStyle = shadeColour('#d03030', mul);
                ctx.fillRect(-1.5, -halfH + bobble + 2, 3, CRATE.HEIGHT - 4);
                ctx.fillRect(-halfW + 3, bobble - 1.5, CRATE.WIDTH - 6, 3);
            } else {
                ctx.fillStyle = shadeColour('#8B6914', mul);
                ctx.fillRect(-halfW, -halfH + bobble, CRATE.WIDTH, CRATE.HEIGHT);

                ctx.fillStyle = shadeColour('#A67C1A', mul);
                ctx.fillRect(-halfW + 1, -halfH + bobble + 1, CRATE.WIDTH - 2, 3);

                ctx.strokeStyle = shadeColour('#6B4F10', mul);
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(-halfW, -halfH + bobble);
                ctx.lineTo(halfW, halfH + bobble);
                ctx.moveTo(halfW, -halfH + bobble);
                ctx.lineTo(-halfW, halfH + bobble);
                ctx.stroke();

                ctx.fillStyle = shadeColour('#ffffff', mul);
                ctx.font = 'bold 8px monospace';
                ctx.textAlign = 'center';
                ctx.fillText('A', 0, halfH + bobble - 3);
            }

            ctx.restore();
        }
    }
}
