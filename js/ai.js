/**
 * Boomer World - AI Controller
 * The Boomer 2D state machine (IDLE → ASSESS → MOVE → AIM → CHARGE/SIGHT →
 * FIRE → DODGE) adapted to the ring:
 *   - navigation and aiming work in the local radial frame; "left/right"
 *     become movement along ±theta
 *   - lighting feeds back into behaviour (BOOMER_WORLD.md §AI behaviour in
 *     low light): aim degrades against targets in shadow, reactions slow,
 *     muzzle flashes briefly reveal, laser sights are spotted in the dark,
 *     and high/low skill AIs seek shadow/light respectively.
 */

import {
    AI_DIFFICULTY, AI_LIGHT, WEAPON_LIST, GRAVITY, MAX_HEALTH,
} from './constants.js';
import { dist, randRange, normaliseAngle, clamp, lerp, thetaOf, radiusOf } from './utils.js';
import { gravityScale } from './gravity.js';

const STATE = Object.freeze({
    IDLE:   'idle',
    ASSESS: 'assess',
    MOVE:   'move',
    AIM:    'aim',
    CHARGE: 'charge',
    SIGHT:  'sight',
    FIRE:   'fire',
    DODGE:  'dodge',
});

export class AIController {
    /**
     * @param {import('./player.js').Player} self
     * @param {import('./player.js').Player} target
     * @param {import('./terrain.js').Terrain} terrain
     * @param {import('./weapons.js').WeaponSystem} weaponSystem
     * @param {import('./lights.js').LightSystem} lights
     * @param {string} difficultyKey
     */
    constructor(self, target, terrain, weaponSystem, lights, difficultyKey = 'MEDIUM') {
        this.self    = self;
        this.target  = target;
        this.terrain = terrain;
        this.weapons = weaponSystem;
        this.lights  = lights;
        this.setDifficulty(difficultyKey);

        this.state     = STATE.IDLE;
        this.stateTime = 0;
        this.moveDir   = 0;      // -1 = -theta, +1 = +theta
        this.wantJump  = false;
        this.aimTarget = { x: 0, y: 0 };

        this.reactionTimer     = 0;
        this.weaponSwitchTimer = 0;

        this.lastTargetX = 0;
        this.lastTargetY = 0;
        this.targetVelX  = 0;
        this.targetVelY  = 0;
        this.hasLineOfSight = false;
        this.preferredRange = 250;

        this._now = 0;
    }

    setDifficulty(key) {
        this.difficulty = AI_DIFFICULTY[key] || AI_DIFFICULTY.MEDIUM;
        this.difficultyKey = key;
    }

    update(dt, now) {
        this._now = now;
        if (this.self.dead || this.target.dead) {
            this.moveDir  = 0;
            this.wantJump = false;
            return;
        }

        if (this.difficulty.passive) {
            this.moveDir  = 0;
            this.wantJump = false;
            return;
        }

        this.stateTime += dt;
        this._trackTarget(dt);
        this._checkLineOfSight();

        this.weaponSwitchTimer += dt;
        if (this.weaponSwitchTimer > 2000) {
            this.weaponSwitchTimer = 0;
            if (Math.random() < this.difficulty.weaponSwitch) {
                this._chooseWeapon();
            }
        }

        switch (this.state) {
            case STATE.IDLE:   this._stateIdle(dt, now); break;
            case STATE.ASSESS: this._stateAssess(dt, now); break;
            case STATE.MOVE:   this._stateMove(dt, now); break;
            case STATE.AIM:    this._stateAim(dt, now); break;
            case STATE.CHARGE: this._stateCharge(dt, now); break;
            case STATE.SIGHT:  this._stateSight(dt, now); break;
            case STATE.FIRE:   this._stateFire(dt, now); break;
            case STATE.DODGE:  this._stateDodge(dt, now); break;
        }

        // Clamber: when gripping a wall while pathing, chain wall-jumps
        // over it — higher-skill AI climbs more decisively
        if (this.self.clinging &&
            Math.random() < 0.10 + 0.35 * this.difficulty.moveSkill) {
            this.wantJump = true;
        }

        this.self.applyInput(this.moveDir, this.wantJump);
        this.self.aimAt(this.aimTarget.x, this.aimTarget.y);
        this.wantJump = false;
    }

    // ── Lighting hooks (getLightAt from the design doc) ──────────────

    /** Brightness at the target, with the muzzle-flash reveal window. */
    _targetVisibility() {
        const t = this.target;
        // Firing recently makes you as visible as standing in sunlight
        if (this._now - t.lastFireTime < AI_LIGHT.MUZZLE_REVEAL_MS) return 1;
        return clamp(this.lights.getBrightness(t.x, t.y, this._now), 0, 1);
    }

    _targetInShadow() {
        return this._targetVisibility() < AI_LIGHT.SHADOW_THRESHOLD;
    }

    /** Aim jitter multiplier: 1 in full light, DARK_AIM_MULT in darkness. */
    _lightAimMult() {
        return lerp(AI_LIGHT.DARK_AIM_MULT, 1, this._targetVisibility());
    }

    // ── State handlers ──────────────────────────────────────────────

    _stateIdle(dt, now) {
        this.moveDir = 0;
        this.reactionTimer += dt;

        // Detection is slower when the target lurks in shadow
        let reaction = this.difficulty.reactionTime;
        if (this._targetInShadow()) reaction *= AI_LIGHT.DARK_REACTION_MULT;

        if (this.reactionTimer >= reaction) {
            this.reactionTimer = 0;
            this._transition(STATE.ASSESS);
        }
    }

    _stateAssess(dt, now) {
        const d = this._distToTarget();

        if (this._shouldDodge()) {
            this._transition(STATE.DODGE);
            return;
        }

        if (this.hasLineOfSight && d < 500) {
            this._transition(STATE.AIM);
        } else {
            this._transition(STATE.MOVE);
        }
    }

    _stateMove(dt, now) {
        const d = this._distToTarget();
        const skill = this.difficulty.moveSkill;
        const s = this.self;
        const t = this.target;

        // Direction of the shortest arc towards the target
        const arcSign = Math.sign(normaliseAngle(t.theta - s.theta)) || 1;

        if (d > this.preferredRange + 80) {
            this.moveDir = arcSign;
        } else if (d < this.preferredRange - 60) {
            this.moveDir = -arcSign;
        } else {
            // In range. Skill-dependent lighting preference: HARD retreats
            // into shadow, EASY drifts towards the light.
            const bias = this._lightSeekDir();
            if (bias !== 0 && this.stateTime < 900) {
                this.moveDir = bias;
            } else {
                this.moveDir = 0;
                this._transition(STATE.AIM);
                return;
            }
        }

        if (this._shouldJump()) {
            this.wantJump = true;
        }

        this.aimTarget.x = t.x;
        this.aimTarget.y = t.y;

        if (this.stateTime > 1500 / Math.max(0.2, skill)) {
            this._transition(STATE.ASSESS);
        }

        if (this.hasLineOfSight && d < 500) {
            this._transition(STATE.AIM);
        }
    }

    /** ±1 towards preferred lighting, 0 if content. */
    _lightSeekDir() {
        const diff = this.difficulty;
        if (!diff.seeksShadow && !diff.seeksLight) return 0;
        const s = this.self;
        const { tx, ty } = s.frame();
        const here  = this.lights.getBrightness(s.x, s.y, this._now);
        const ahead = this.lights.getBrightness(s.x + tx * 70, s.y + ty * 70, this._now);
        const behind = this.lights.getBrightness(s.x - tx * 70, s.y - ty * 70, this._now);

        if (diff.seeksShadow && here > 0.5) {
            if (ahead < here - 0.1) return 1;
            if (behind < here - 0.1) return -1;
        } else if (diff.seeksLight && here < 0.35) {
            if (ahead > here + 0.1) return 1;
            if (behind > here + 0.1) return -1;
        }
        return 0;
    }

    _stateAim(dt, now) {
        this.moveDir = 0;
        const s = this.self;
        const t = this.target;
        const w = s.weapon;

        // Predict target position from velocity
        const d = this._distToTarget();
        const predictionTime = d / Math.max(1, w.speed);
        const predMult = clamp(this.difficulty.moveSkill, 0, 1);
        const predX = t.x + this.targetVelX * predictionTime * predMult * 0.5;
        const predY = t.y + this.targetVelY * predictionTime * predMult * 0.5;

        // Inaccuracy: difficulty aim offset, made worse by darkness
        const offset = this.difficulty.aimOffset * this._lightAimMult();
        let noiseX = (Math.random() - 0.5) * offset * 100;
        let noiseY = (Math.random() - 0.5) * offset * 100;

        if (w.id === 'sniper') {
            noiseX *= 0.5;
            noiseY *= 0.5;
        }

        this.aimTarget.x = predX + noiseX;
        this.aimTarget.y = predY + noiseY;

        // Arc compensation: "aim high" means aim outward (away from the core)
        const { ux, uy } = t.frame();
        if (w.id === 'grenade' || w.id === 'cluster') {
            this.aimTarget.x += ux * d * 0.3;
            this.aimTarget.y += uy * d * 0.3;
        } else if (w.id === 'rocket') {
            this.aimTarget.x += ux * d * 0.05;
            this.aimTarget.y += uy * d * 0.05;
        }

        if (this.stateTime > 200 + (1 - this.difficulty.moveSkill) * 400) {
            if (w.sighted) {
                this._transition(STATE.SIGHT);
            } else if (w.chargeable) {
                this._transition(STATE.CHARGE);
            } else {
                this._transition(STATE.FIRE);
            }
        }

        if (this._shouldDodge()) {
            this._transition(STATE.DODGE);
        }
    }

    _stateCharge(dt, now) {
        this.moveDir = 0;
        const s = this.self;
        const w = s.weapon;

        if (!s.charging && s.canFire(now)) {
            s.startCharge(now);
            const d = this._distToTarget();
            const idealCharge = clamp(d / 500, 0.3, 0.95);
            this._targetChargeDuration =
                idealCharge * w.maxChargeTime * lerp(0.5, 1.0, this.difficulty.moveSkill);
        }

        // Track target while charging, aiming outward for the arc
        const t = this.target;
        const d = this._distToTarget();
        const { ux, uy } = t.frame();
        this.aimTarget.x = t.x + ux * d * 0.25;
        this.aimTarget.y = t.y + uy * d * 0.25;

        if (s.charging) {
            const elapsed = now - s.chargeStart;
            if (elapsed >= (this._targetChargeDuration || 500)) {
                if (this._wouldSelfDamage(s.getCharge(now))) {
                    s.releaseCharge(now);
                    this._transition(STATE.ASSESS);
                    return;
                }
                const charge = s.releaseCharge(now);
                const muzzle = s.getMuzzle();
                this.weapons.fire(w, muzzle.x, muzzle.y, s.aimAngle, s.index, charge);
                s.consumeAmmo();
                s.lastFireTime = now;
                this.reactionTimer = -w.cooldown * (1 / this.difficulty.fireRateMult);
                this._transition(STATE.IDLE);
                return;
            }
        } else {
            this._transition(STATE.ASSESS);
        }

        if (this._shouldDodge()) {
            s.charging = false;
            this._transition(STATE.DODGE);
        }
    }

    _stateSight(dt, now) {
        this.moveDir = 0;
        const s = this.self;
        const w = s.weapon;

        if (!s.sighting && s.canFire(now)) {
            s.startSighting(now);
            const baseDuration = lerp(300, 800, this.difficulty.moveSkill);
            this._targetSightDuration = baseDuration + randRange(-150, 200);
        }

        const t = this.target;
        const d = this._distToTarget();
        const predTime = d / Math.max(1, w.speed);
        const predMult = clamp(this.difficulty.moveSkill, 0, 1);
        const offset = this.difficulty.aimOffset * this._lightAimMult();
        const sightFrac = s.getSightFraction(now);
        const jitterReduction = lerp(1, 0.3, clamp(sightFrac * 3, 0, 1));
        this.aimTarget.x = t.x + this.targetVelX * predTime * predMult * 0.5
                         + (Math.random() - 0.5) * offset * 50 * jitterReduction;
        this.aimTarget.y = t.y + this.targetVelY * predTime * predMult * 0.5
                         + (Math.random() - 0.5) * offset * 50 * jitterReduction;

        if (s.sighting) {
            const elapsed = now - s.sightStart;
            if (elapsed >= (this._targetSightDuration || 500)) {
                s.releaseSighting();
                const muzzle = s.getMuzzle();
                this.weapons.fire(w, muzzle.x, muzzle.y, s.aimAngle, s.index);
                s.consumeAmmo();
                s.lastFireTime = now;
                this.reactionTimer = -w.cooldown * (1 / this.difficulty.fireRateMult);
                this._transition(STATE.IDLE);
                return;
            }
        } else {
            this._transition(STATE.ASSESS);
        }

        if (this._shouldDodge()) {
            s.releaseSighting();
            this._transition(STATE.DODGE);
        }
    }

    _stateFire(dt, now) {
        this.moveDir = 0;

        if (this.self.canFire(now)) {
            if (this._wouldSelfDamage()) {
                this._transition(STATE.ASSESS);
                return;
            }

            const muzzle = this.self.getMuzzle();
            this.weapons.fire(
                this.self.weapon,
                muzzle.x, muzzle.y,
                this.self.aimAngle,
                this.self.index,
            );
            this.self.consumeAmmo();
            this.self.lastFireTime = now;

            this.reactionTimer = -this.self.weapon.cooldown * (1 / this.difficulty.fireRateMult);
            this._transition(STATE.IDLE);
        } else {
            this._transition(STATE.ASSESS);
        }
    }

    _stateDodge(dt, now) {
        const nearest = this._nearestIncomingProjectile();
        if (nearest) {
            // Move away along the ring
            const dArc = normaliseAngle(thetaOf(nearest.x, nearest.y) - this.self.theta);
            this.moveDir = dArc > 0 ? -1 : 1;
            if (Math.random() < 0.15) {
                this.wantJump = true;
            }
        } else {
            this.moveDir = Math.random() < 0.5 ? -1 : 1;
        }

        if (this.stateTime > 400 + Math.random() * 300) {
            this._transition(STATE.ASSESS);
        }
    }

    // ── Helpers ──────────────────────────────────────────────────────

    _transition(newState) {
        this.state = newState;
        this.stateTime = 0;
    }

    /** Distance combining arc separation and radial difference. */
    _distToTarget() {
        const s = this.self;
        const t = this.target;
        const rAvg = (s.r + t.r) / 2;
        const arc = normaliseAngle(t.theta - s.theta) * rAvg;
        const radial = t.r - s.r;
        return Math.sqrt(arc * arc + radial * radial);
    }

    _trackTarget(dt) {
        const t = this.target;
        this.targetVelX = (t.x - this.lastTargetX) / (dt / 16 || 1);
        this.targetVelY = (t.y - this.lastTargetY) / (dt / 16 || 1);
        this.lastTargetX = t.x;
        this.lastTargetY = t.y;
    }

    _checkLineOfSight() {
        const s = this.self;
        const t = this.target;
        const d = dist(s.x, s.y, t.x, t.y);
        const steps = Math.ceil(d / 4);

        for (let i = 0; i < steps; i++) {
            const frac = i / steps;
            const x = s.x + (t.x - s.x) * frac;
            const y = s.y + (t.y - s.y) * frac;
            if (this.terrain.isSolidWorld(x, y)) {
                this.hasLineOfSight = false;
                return;
            }
        }
        this.hasLineOfSight = true;
    }

    _shouldJump() {
        const s = this.self;
        if (!s.onGround || this.moveDir === 0) return false;
        const { ux, uy, tx, ty } = s.frame();
        const dir = this.moveDir;

        // Wall ahead at feet height?
        const wx = s.x + tx * dir * (s.halfW * 2 + 4) - ux * (s.halfH - 4);
        const wy = s.y + ty * dir * (s.halfW * 2 + 4) - uy * (s.halfH - 4);
        if (this.terrain.isSolidWorld(wx, wy)) return true;

        // Gap ahead just below the feet?
        const gx = s.x + tx * dir * (s.halfW * 2 + 8) - ux * (s.halfH + 4);
        const gy = s.y + ty * dir * (s.halfW * 2 + 8) - uy * (s.halfH + 4);
        if (!this.terrain.isSolidWorld(gx, gy)) return true;

        return false;
    }

    _shouldDodge() {
        // A laser dot creeping towards you is hard to miss — especially in
        // the dark, where the beam is the brightest thing around.
        if (this.target.sighting && this._laserThreatens()) {
            if (Math.random() < Math.min(0.9, this.difficulty.dodgeChance * 1.5 + 0.15)) {
                return true;
            }
        }

        if (Math.random() > this.difficulty.dodgeChance) return false;

        const proj = this._nearestIncomingProjectile();
        if (!proj) return false;

        return dist(this.self.x, this.self.y, proj.x, proj.y) < 150;
    }

    /** Does the target's laser sight pass near us? */
    _laserThreatens() {
        const t = this.target;
        const muzzle = t.getMuzzle();
        const dx = this.self.x - muzzle.x;
        const dy = this.self.y - muzzle.y;
        const cosA = Math.cos(t.aimAngle);
        const sinA = Math.sin(t.aimAngle);
        const along = dx * cosA + dy * sinA;         // distance along the beam
        if (along < 0 || along > 1500) return false;
        const perp = Math.abs(-dx * sinA + dy * cosA); // distance from the beam
        return perp < 45;
    }

    _nearestIncomingProjectile() {
        let nearest = null;
        let minDist = Infinity;

        for (const p of this.weapons.projectiles) {
            if (p.ownerIndex === this.self.index) continue;
            const d = dist(this.self.x, this.self.y, p.x, p.y);
            if (d < minDist) {
                minDist = d;
                nearest = p;
            }
        }
        return nearest;
    }

    /**
     * Simulate a simplified trajectory under radial gravity and check
     * whether the impact would land within blast radius of ourselves.
     */
    _wouldSelfDamage(chargeFraction = 1) {
        const s = this.self;
        const w = s.weapon;
        if (w.blastRadius < 10) return false;

        const muzzle = s.getMuzzle();
        const speed = w.chargeable
            ? w.minSpeed + (w.maxSpeed - w.minSpeed) * chargeFraction
            : w.speed;

        let px = muzzle.x;
        let py = muzzle.y;
        let vx = Math.cos(s.aimAngle) * speed;
        let vy = Math.sin(s.aimAngle) * speed;
        const grav = w.gravity * GRAVITY * 10;

        for (let step = 0; step < 120; step++) {
            const r = radiusOf(px, py) || 1;
            const g = grav * gravityScale(r);
            vx -= (px / r) * g;
            vy -= (py / r) * g;
            px += vx;
            py += vy;

            // Swallowed by the core or lost to space — no self-damage concern
            const rNow = radiusOf(px, py);
            if (rNow < this.terrain.rMin - 20 || rNow > this.terrain.rMax + 800) return false;

            if (this.terrain.isSolidWorld(px, py)) {
                return dist(s.x, s.y, px, py) < w.blastRadius + 15;
            }
        }
        return false;
    }

    _hasAmmo(idx) {
        const w = WEAPON_LIST[idx];
        const a = this.self.ammo[w.id];
        return a === null || a > 0;
    }

    _trySetWeapon(preferred, ...fallbacks) {
        if (this._hasAmmo(preferred)) {
            this.self.setWeapon(preferred);
            return;
        }
        for (const fb of fallbacks) {
            if (this._hasAmmo(fb)) {
                this.self.setWeapon(fb);
                return;
            }
        }
        this.self.setWeapon(this._hasAmmo(1) ? 1 : 2);
    }

    _chooseWeapon() {
        const d = this._distToTarget();
        // Weapon indices: 0=Dig, 1=Rocket, 2=Shotgun, 3=Grenade, 4=Sniper, 5=Cluster

        // In darkness, sighted weapons give the AI's position away — the
        // sharper the AI, the more it avoids the laser when hiding.
        const selfDark = this.lights.getBrightness(this.self.x, this.self.y, this._now)
                       < AI_LIGHT.SHADOW_THRESHOLD;
        const avoidSniper = selfDark && this.difficulty.seeksShadow;

        if (d < 50) {
            this._trySetWeapon(0, 2, 1);
        } else if (d < 120) {
            this._trySetWeapon(2, 1);
        } else if (d > 500 && this.hasLineOfSight && !avoidSniper) {
            this._trySetWeapon(4, 1, 3);
        } else if (d > 350) {
            if (!this.hasLineOfSight) {
                const pick = Math.random() < 0.5 ? 3 : 5;
                this._trySetWeapon(pick, pick === 3 ? 5 : 3, 1);
            } else {
                const pick = (Math.random() < 0.6 || avoidSniper) ? 1 : 4;
                this._trySetWeapon(pick, pick === 1 ? 4 : 1);
            }
        } else if (d > 200) {
            const roll = Math.random();
            if (roll < 0.4) this._trySetWeapon(1, 3, 5);
            else if (roll < 0.65) this._trySetWeapon(5, 3, 1);
            else if (roll < 0.85) this._trySetWeapon(3, 5, 1);
            else this._trySetWeapon(avoidSniper ? 1 : 4, 1, 3);
        } else {
            const pick = Math.random() < 0.6 ? 2 : 1;
            this._trySetWeapon(pick, pick === 2 ? 1 : 2);
        }

        const wid = this.self.weapon.id;
        if (wid === 'digger')       this.preferredRange = 40;
        else if (wid === 'shotgun') this.preferredRange = 110;
        else if (wid === 'sniper')  this.preferredRange = 400;
        else if (wid === 'cluster') this.preferredRange = 280;
        else if (wid === 'grenade') this.preferredRange = 280;
        else                        this.preferredRange = 230;
    }
}
