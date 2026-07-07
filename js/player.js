/**
 * Boomer World - Player Entity
 * Positions are world Cartesian (centre of the body); physics runs in the
 * local radial frame: gravity acts along -u (towards the ring centre),
 * movement and friction along the tangent t. The body is an AABB in the
 * local frame (i.e. rotated so "up" is radially outward).
 */

import {
    PLAYER_WIDTH, PLAYER_HEIGHT, PLAYER_SPEED, JUMP_SPEED,
    MAX_HEALTH, GRAVITY, TERMINAL_VELOCITY, FRICTION, AIR_FRICTION,
    WEAPON_LIST, DAMAGE_FLASH_DURATION, MAT, JETPACK, CLAMBER, GRAPPLE,
} from './constants.js';
import { clamp, shadeColour } from './utils.js';
import { gravityScale, isLowOrbit } from './gravity.js';
import { Grapple } from './grapple.js';
import { playJump, playSwitch } from './audio.js';

export class Player {
    /**
     * @param {number} index - 0 = human, 1 = AI
     * @param {string} colour - CSS colour
     * @param {string} name
     */
    constructor(index, colour, name) {
        this.index  = index;
        this.name   = name;
        this.colour = colour;

        this.halfW = PLAYER_WIDTH / 2;
        this.halfH = PLAYER_HEIGHT / 2;

        // Position (body centre) & velocity, world Cartesian
        this.x = 0;
        this.y = 0;
        this.vx = 0;
        this.vy = 0;
        this.onGround = false;

        // Health
        this.health = MAX_HEALTH;
        this.dead   = false;

        // Weapon state (identical to Boomer 2D)
        this.weaponIndex  = 0;
        this.weapon       = WEAPON_LIST[0];
        this.lastFireTime = 0;
        this.charging     = false;
        this.chargeStart  = 0;
        this.sighting     = false;
        this.sightStart   = 0;
        this.clusterMineMode = false;
        this.jetpackMode = false;              // slot 0 as jetpack (low-orbit only)
        this.fuel = JETPACK.FUEL_MAX;
        this.thinAirTimer = 0;
        this.ammo = {};
        this._initAmmo();

        // Aiming (world angle)
        this.aimAngle  = 0;
        this.facingDir = 1;   // +1 = facing increasing theta (screen right)

        // Grapple hook (human-fired via F; the AI does not grapple yet)
        this.grapple = new Grapple();

        // Clamber state (wall-cling + wall-jump)
        this.clinging = false;
        this.clingDir = 0;          // -1 wall towards -theta, +1 towards +theta
        this.clingTimer = 0;
        this.clingExhausted = false;
        this._moveDirInput = 0;
        this._prevJumpHeld = false;

        // Visual / misc
        this.damageFlashEnd = 0;
        this.surfaceSpeedMod = 1.0;
        this.wins = 0;
    }

    _initAmmo() {
        this.ammo = {};
        for (const w of WEAPON_LIST) {
            this.ammo[w.id] = w.ammo;
        }
    }

    // ── Polar accessors ──────────────────────────────────────────────

    get theta() { return Math.atan2(this.y, this.x); }
    get r()     { return Math.sqrt(this.x * this.x + this.y * this.y); }

    /** Local frame at the player's position: u = outward, t = tangent. */
    frame() {
        const r = this.r || 1;
        const ux = this.x / r, uy = this.y / r;
        return { ux, uy, tx: -uy, ty: ux, r };
    }

    /** Reset for a new round (keep score). */
    reset(x, y) {
        this.x = x;
        this.y = y;
        this.vx = 0;
        this.vy = 0;
        this.health = MAX_HEALTH;
        this.dead = false;
        this.weaponIndex = 0;
        this.weapon = WEAPON_LIST[0];
        this.lastFireTime = 0;
        this.charging = false;
        this.chargeStart = 0;
        this.sighting = false;
        this.sightStart = 0;
        this.clusterMineMode = false;
        this.jetpackMode = false;
        this.fuel = JETPACK.FUEL_MAX;
        this.thinAirTimer = 0;
        this.damageFlashEnd = 0;
        this.onGround = false;
        this.grapple.release();
        this.clinging = false;
        this.clingDir = 0;
        this.clingTimer = 0;
        this.clingExhausted = false;
        this._prevJumpHeld = false;
        this._initAmmo();
        this.aimAngle = Math.atan2(this.x, -this.y); // face +theta initially
        this.facingDir = 1;
    }

    // ── Weapons (unchanged from Boomer 2D) ───────────────────────────

    nextWeapon() {
        this.weaponIndex = (this.weaponIndex + 1) % WEAPON_LIST.length;
        this.weapon = WEAPON_LIST[this.weaponIndex];
        playSwitch();
    }

    setWeapon(idx) {
        if (idx >= 0 && idx < WEAPON_LIST.length && idx !== this.weaponIndex) {
            this.weaponIndex = idx;
            this.weapon = WEAPON_LIST[idx];
            playSwitch();
        } else if (idx === this.weaponIndex && this.weapon.id === 'cluster') {
            this.clusterMineMode = !this.clusterMineMode;
            playSwitch();
        } else if (idx === this.weaponIndex && this.weapon.id === 'digger' && isLowOrbit()) {
            // In low-orbit mode E toggles the tool: tunnel under the world
            // or fly above it
            this.jetpackMode = !this.jetpackMode;
            playSwitch();
        }
    }

    hasAmmo() {
        const a = this.ammo[this.weapon.id];
        return a === null || a > 0;
    }

    consumeAmmo() {
        const id = this.weapon.id;
        if (this.ammo[id] !== null && this.ammo[id] > 0) {
            this.ammo[id]--;
        }
    }

    canFire(now) {
        return !this.dead &&
            (now - this.lastFireTime) >= this.weapon.cooldown &&
            this.hasAmmo();
    }

    startCharge(now) {
        if (this.weapon.chargeable && !this.charging) {
            this.charging = true;
            this.chargeStart = now;
        }
    }

    getCharge(now) {
        if (!this.charging || !this.weapon.chargeable) return 0;
        return clamp((now - this.chargeStart) / this.weapon.maxChargeTime, 0, 1);
    }

    releaseCharge(now) {
        if (!this.weapon.chargeable) {
            this.charging = false;
            return 1;
        }
        const charge = this.getCharge(now);
        this.charging = false;
        this.chargeStart = 0;
        return charge;
    }

    startSighting(now) {
        if (this.weapon.sighted && !this.sighting) {
            this.sighting = true;
            this.sightStart = now;
        }
    }

    getSightFraction(now) {
        if (!this.sighting || !this.weapon.sighted) return 0;
        return clamp((now - this.sightStart) / this.weapon.maxSightTime, 0, 1);
    }

    releaseSighting() {
        this.sighting = false;
        this.sightStart = 0;
    }

    // ── Movement & physics ───────────────────────────────────────────

    /**
     * @param {number} moveDir - -1 (towards -theta / screen left), 0, +1
     * @param {boolean} jump
     */
    applyInput(moveDir, jump) {
        if (this.dead) return;
        const { ux, uy, tx, ty } = this.frame();
        this._moveDirInput = moveDir;

        if (moveDir !== 0) {
            const a = moveDir * PLAYER_SPEED * 0.4 * this.surfaceSpeedMod;
            this.vx += tx * a;
            this.vy += ty * a;
            this.facingDir = moveDir;
        }

        // Jump (held key keeps bunny-hopping from the ground; wall-jumps
        // need a fresh press so clambering is a deliberate rhythm)
        const jumpPressed = jump && !this._prevJumpHeld;
        if (jump && this.onGround) {
            this.vx += ux * JUMP_SPEED;
            this.vy += uy * JUMP_SPEED;
            this.onGround = false;
            playJump();
        } else if (jumpPressed && this.clinging) {
            // Wall-jump: outward and away from the gripped face
            this.vx = ux * JUMP_SPEED - tx * this.clingDir * CLAMBER.JUMP_PUSH;
            this.vy = uy * JUMP_SPEED - ty * this.clingDir * CLAMBER.JUMP_PUSH;
            this.clinging = false;
            this.clingExhausted = false;
            playJump();
        }
        this._prevJumpHeld = jump;
    }

    /**
     * Physics update: radial gravity, tangential friction, terrain collision.
     * @param {number} dt - ms
     * @param {import('./terrain.js').Terrain} terrain
     */
    updatePhysics(dt, terrain) {
        if (this.dead) return;
        const dtF = dt / 16;

        let { ux, uy, tx, ty, r } = this.frame();

        // Radial gravity (weakens with altitude in low-orbit mode)
        const g = GRAVITY * gravityScale(r) * dtF;
        this.vx -= ux * g;
        this.vy -= uy * g;

        // Decompose into the local frame
        let vTan = this.vx * tx + this.vy * ty;
        let vRad = clamp(this.vx * ux + this.vy * uy, -TERMINAL_VELOCITY, TERMINAL_VELOCITY);

        // Clamber: catch/hold/release the wall, then wall friction slows
        // the inward slide while the grip window lasts
        this._updateCling(dt, terrain, vRad);
        if (this.clinging && vRad < -CLAMBER.SLIDE_SPEED) {
            vRad = -CLAMBER.SLIDE_SPEED;
        }

        // Surface material effects (sample just below the feet)
        const surfaceMat = this.onGround
            ? terrain.getMatWorld(this.x - ux * (this.halfH + 1), this.y - uy * (this.halfH + 1))
            : MAT.AIR;
        let frictionMod = 1.0;
        this.surfaceSpeedMod = 1.0;
        if (surfaceMat === MAT.SAND) {
            this.surfaceSpeedMod = 0.6;
            frictionMod = 1.2;
        } else if (surfaceMat === MAT.SNOW) {
            this.surfaceSpeedMod = 1.1;
            frictionMod = 0.4;
        }

        // Friction (a taut rope carries you — swings keep their energy)
        if (this.onGround) {
            vTan *= Math.pow(FRICTION, frictionMod);
        } else if (this.grapple.state === 'anchored') {
            vTan *= GRAPPLE.SWING_AIR_FRICTION;
        } else {
            vTan *= AIR_FRICTION;
        }

        // Tangential movement + collision, in ≤4px sub-steps — high
        // bunny-hop speeds must not phase through thin walls
        let dT = vTan * dtF;
        while (Math.abs(dT) > 0.0001) {
            const step = clamp(dT, -4, 4);
            ({ ux, uy, tx, ty } = this.frame());
            this.x += tx * step;
            this.y += ty * step;
            dT -= step;
            if (this._resolveTangential(terrain, Math.sign(step))) {
                vTan = 0;
                break;
            }
        }

        // Radial movement, likewise sub-stepped (always resolve at least
        // once so standing contact keeps onGround up to date)
        let dR = vRad * dtF;
        do {
            const step = clamp(dR, -4, 4);
            ({ ux, uy, tx, ty } = this.frame());
            this.x += ux * step;
            this.y += uy * step;
            dR -= step;
            const res = this._resolveRadial(terrain, vRad);
            if (res !== vRad) { vRad = res; break; }      // landed / bonked
        } while (Math.abs(dR) > 0.0001);

        // Recompose velocity in the final frame
        ({ ux, uy, tx, ty } = this.frame());
        this.vx = tx * vTan + ux * vRad;
        this.vy = ty * vTan + uy * vRad;

        // Fell through the crust into the core
        if (this.r < terrain.rMin - 40) {
            this.takeDamage(MAX_HEALTH);
        }

        this._checkLava(terrain);
    }

    /**
     * Clamber state machine. Airborne + falling + pressing into a
     * near-vertical face → grip for CLAMBER.GRIP_TIME. When the grip
     * expires the player slides off and cannot re-catch until contact
     * with the wall is broken (or they wall-jump).
     */
    _updateCling(dt, terrain, vRad) {
        if (this.onGround) {
            this.clinging = false;
            this.clingExhausted = false;
            return;
        }
        const dir = this._moveDirInput;

        if (this.clinging) {
            this.clingTimer -= dt;
            const holding = dir === this.clingDir && this._wallContact(terrain, this.clingDir);
            if (!holding) {
                this.clinging = false;
                this.clingExhausted = false;   // left the wall — may re-catch
            } else if (this.clingTimer <= 0) {
                this.clinging = false;
                this.clingExhausted = true;    // grip spent — slide off
            }
            return;
        }

        if (this.clingExhausted) {
            if (dir !== this.clingDir || !this._wallContact(terrain, this.clingDir)) {
                this.clingExhausted = false;
            }
            return;
        }

        if (dir !== 0 && vRad <= 0 && this._wallContact(terrain, dir)) {
            this.clinging = true;
            this.clingDir = dir;
            this.clingTimer = CLAMBER.GRIP_TIME;
        }
    }

    /**
     * Is there a near-vertical face against the player's tangential side?
     * Requires 2 of 3 body-height samples solid so low steps and gentle
     * slopes don't count as walls.
     */
    _wallContact(terrain, dir) {
        const { ux, uy, tx, ty } = this.frame();
        const ex = this.x + tx * dir * (this.halfW + 1);
        const ey = this.y + ty * dir * (this.halfW + 1);
        let hits = 0;
        if (terrain.isSolidWorld(ex + ux * (this.halfH - 4), ey + uy * (this.halfH - 4))) hits++;
        if (terrain.isSolidWorld(ex, ey)) hits++;
        if (terrain.isSolidWorld(ex - ux * (this.halfH - 6), ey - uy * (this.halfH - 6))) hits++;
        return hits >= 2;
    }

    /** Push back out of terrain along the tangent. Returns true if we hit. */
    _resolveTangential(terrain, dir) {
        if (dir === 0) return false;
        const { ux, uy, tx, ty } = this.frame();
        const checks = [-this.halfH + 3, 0, this.halfH - 2];
        const solidAtEdge = () => {
            const ex = this.x + tx * dir * this.halfW;
            const ey = this.y + ty * dir * this.halfW;
            for (const b of checks) {
                if (terrain.isSolidWorld(ex + ux * b, ey + uy * b)) return true;
            }
            return false;
        };
        let hit = false;
        for (let i = 0; i < 10 && solidAtEdge(); i++) {
            this.x -= tx * dir;
            this.y -= ty * dir;
            hit = true;
        }
        return hit;
    }

    /** Resolve radial collisions. Returns the (possibly zeroed) vRad. */
    _resolveRadial(terrain, vRad) {
        this.onGround = false;
        const { ux, uy, tx, ty } = this.frame();

        const solidAt = (b) => {
            for (let a = -this.halfW + 2; a <= this.halfW - 2; a += 4) {
                if (terrain.isSolidWorld(
                    this.x + tx * a + ux * b,
                    this.y + ty * a + uy * b)) return true;
            }
            return false;
        };

        if (vRad <= 0) {
            // Falling — feet
            if (solidAt(-this.halfH)) {
                for (let i = 0; i < 16 && solidAt(-this.halfH); i++) {
                    this.x += ux;
                    this.y += uy;
                }
                this.onGround = true;
                return 0;
            }
        } else {
            // Rising — head
            if (solidAt(this.halfH)) {
                for (let i = 0; i < 16 && solidAt(this.halfH); i++) {
                    this.x -= ux;
                    this.y -= uy;
                }
                return 0;
            }
        }
        return vRad;
    }

    _checkLava(terrain) {
        const { ux, uy, tx, ty } = this.frame();
        for (let a = -this.halfW; a <= this.halfW; a += 4) {
            const fx = this.x + tx * a - ux * (this.halfH + 1);
            const fy = this.y + ty * a - uy * (this.halfH + 1);
            if (terrain.isLavaWorld(fx, fy) ||
                terrain.isLavaWorld(fx + ux, fy + uy)) {
                this.takeDamage(0.5);
            }
        }
    }

    // ── Combat ───────────────────────────────────────────────────────

    takeDamage(amount) {
        if (this.dead) return;
        this.health -= amount;
        this.damageFlashEnd = performance.now() + DAMAGE_FLASH_DURATION;
        if (this.health <= 0) {
            this.health = 0;
            this.dead = true;
        }
    }

    /** Explosion knockback with a slight outward bias. */
    applyKnockback(ex, ey, force, radius) {
        if (this.dead) return;
        const dx = this.x - ex;
        const dy = this.y - ey;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d > radius || d === 0) return;

        const falloff = 1 - (d / radius);
        const { ux, uy } = this.frame();
        this.vx += (dx / d) * force * falloff + ux * 2;
        this.vy += (dy / d) * force * falloff + uy * 2;
        this.onGround = false;
        this.clinging = false;               // blasts break your grip
        this.clingExhausted = false;
        this.grapple.release();              // ...and sever your rope
    }

    /** Aim towards a world point. */
    aimAt(wx, wy) {
        this.aimAngle = Math.atan2(wy - this.y, wx - this.x);
        const { tx, ty } = this.frame();
        this.facingDir = (Math.cos(this.aimAngle) * tx + Math.sin(this.aimAngle) * ty) >= 0 ? 1 : -1;
    }

    /** Muzzle position (tip of the gun), world coordinates. */
    getMuzzle() {
        return {
            x: this.x + Math.cos(this.aimAngle) * 18,
            y: this.y + Math.sin(this.aimAngle) * 18,
        };
    }

    /** Does a world point lie inside the (rotated) body box? */
    containsPoint(px, py) {
        const { ux, uy, tx, ty } = this.frame();
        const dx = px - this.x;
        const dy = py - this.y;
        const a = dx * tx + dy * ty;
        const b = dx * ux + dy * uy;
        return Math.abs(a) <= this.halfW && Math.abs(b) <= this.halfH;
    }

    // ── Drawing ──────────────────────────────────────────────────────

    /**
     * @param {CanvasRenderingContext2D} ctx
     * @param {import('./camera.js').Camera} cam
     * @param {number} now
     * @param {number[]} lightMul - per-channel light multiplier at this position
     */
    draw(ctx, cam, now, lightMul = [1, 1, 1]) {
        if (this.dead) return;

        const s = cam.worldToScreen(this.x, this.y);
        const rot = cam.screenRot(this.theta);
        const flashing = now < this.damageFlashEnd;
        const shade = (c) => flashing ? '#fff' : shadeColour(c, lightMul);

        ctx.save();
        ctx.translate(s.x, s.y);
        ctx.rotate(rot);

        // Body
        ctx.fillStyle = shade(this.colour);
        ctx.fillRect(-this.halfW, -this.halfH, this.halfW * 2, this.halfH * 2);

        // Head
        const headR = 7;
        const headY = -this.halfH + headR + 1;
        ctx.beginPath();
        ctx.arc(0, headY, headR, 0, Math.PI * 2);
        ctx.fill();

        // Eyes
        const eyeDir = this.facingDir;
        ctx.fillStyle = shade('#ffffff');
        ctx.fillRect(eyeDir * 2 - 1.5, headY - 2, 3, 3);
        ctx.fillStyle = '#000';
        ctx.fillRect(eyeDir * 3 - 1, headY - 1, 2, 2);

        // Gun arm — convert the world aim angle into the local frame
        const { ux, uy, tx, ty } = this.frame();
        const ax = Math.cos(this.aimAngle);
        const ay = Math.sin(this.aimAngle);
        const localAim = Math.atan2(-(ax * ux + ay * uy), ax * tx + ay * ty);
        const mx = Math.cos(localAim) * 18;
        const my = Math.sin(localAim) * 18;

        ctx.strokeStyle = shade('#555555');
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(0, -2);
        ctx.lineTo(mx, my);
        ctx.stroke();

        // Gun tip
        ctx.fillStyle = shade(this.weapon.colour);
        ctx.beginPath();
        ctx.arc(mx, my, 3, 0, Math.PI * 2);
        ctx.fill();

        ctx.restore();
    }
}
