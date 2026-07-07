/**
 * Boomer World - UI System
 * Health bars, weapon HUD, minimap, menus, damage numbers, screen shake.
 * All UI is drawn on the 2D overlay canvas. World-anchored elements
 * (health bars, damage numbers) are projected via the camera.
 */

import {
    CANVAS_WIDTH, CANVAS_HEIGHT, MAX_HEALTH, WEAPON_LIST,
    AI_DIFFICULTY, RING_SIZES, ROUNDS_TO_WIN, JETPACK,
} from './constants.js';
import { MAP_DEFS } from './maps.js';
import { CHANGELOG } from './changelog.js';
import { clamp, lerp, normaliseAngle } from './utils.js';
import { isLowOrbit } from './gravity.js';

// ── Damage Numbers (world-anchored) ─────────────────────────────────

let damageNumbers = [];

export function spawnDamageNumber(x, y, amount, headshot = false) {
    damageNumbers.push({
        x, y,
        text: `-${Math.round(amount)}`,
        rgb: headshot ? [255, 210, 80] : [255, 80, 60],
        headshot,
        life: headshot ? 1000 : 800,
        maxLife: headshot ? 1000 : 800,
    });
}

export function spawnHealNumber(x, y, amount) {
    damageNumbers.push({
        x, y,
        text: `+${Math.round(amount)}`,
        rgb: [90, 230, 110],
        life: 900,
        maxLife: 900,
    });
}

function updateDamageNumbers(dt) {
    for (let i = damageNumbers.length - 1; i >= 0; i--) {
        damageNumbers[i].life -= dt;
        if (damageNumbers[i].life <= 0) damageNumbers.splice(i, 1);
    }
}

function drawDamageNumbers(ctx, cam) {
    ctx.textAlign = 'center';
    for (const d of damageNumbers) {
        const alpha = clamp(d.life / d.maxLife, 0, 1);
        const s = cam.worldToScreen(d.x, d.y);
        const rise = (1 - alpha) * 34;   // float upward in screen space
        const [r, g, b] = d.rgb || [255, 80, 60];
        ctx.fillStyle = `rgba(${r},${g},${b},${alpha})`;
        if (d.headshot) {
            ctx.font = 'bold 16px monospace';
            ctx.fillText(d.text, s.x, s.y - 24 - rise);
            ctx.font = 'bold 8px monospace';
            ctx.fillText('HEADSHOT', s.x, s.y - 38 - rise);
        } else {
            ctx.font = 'bold 14px monospace';
            ctx.fillText(d.text, s.x, s.y - 24 - rise);
        }
    }
}

export function clearDamageNumbers() {
    damageNumbers = [];
}

// ── Screen Shake ────────────────────────────────────────────────────

let shakeIntensity = 0;
let shakeDuration  = 0;
let shakeTimer     = 0;

export function triggerScreenShake(intensity, duration) {
    shakeIntensity = intensity;
    shakeDuration  = duration;
    shakeTimer     = duration;
}

export function getScreenShake() {
    if (shakeTimer <= 0) return { x: 0, y: 0 };
    const frac = shakeTimer / shakeDuration;
    return {
        x: (Math.random() - 0.5) * shakeIntensity * frac * 2,
        y: (Math.random() - 0.5) * shakeIntensity * frac * 2,
    };
}

export function updateScreenShake(dt) {
    if (shakeTimer > 0) shakeTimer -= dt;
}

// ── HUD ─────────────────────────────────────────────────────────────

/**
 * Draw the in-game HUD.
 */
export function drawHUD(ctx, players, roundTimer, cam, terrain, pickups, lights, dt) {
    updateDamageNumbers(dt);
    drawDamageNumbers(ctx, cam);

    for (const p of players) {
        if (p.dead) continue;
        _drawPlayerTag(ctx, p, cam);
    }

    _drawOffscreenIndicator(ctx, players[1], cam);
    _drawWeaponHUD(ctx, players[0]);
    _drawScore(ctx, players);
    _drawRoundTimer(ctx, roundTimer);
    _drawMinimap(ctx, terrain, players, pickups, lights, cam);

    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.font = '11px monospace';
    ctx.textAlign = 'left';
    ctx.fillText('ESC: Menu', 10, 18);
}

/** Name + health bar floating above a player (screen-aligned). */
function _drawPlayerTag(ctx, player, cam) {
    const f = player.frame();
    const head = cam.worldToScreen(
        player.x + f.ux * (player.halfH + 10),
        player.y + f.uy * (player.halfH + 10));

    const barW = 40;
    const barH = 5;
    const x = head.x - barW / 2;
    const y = head.y - 8;
    const frac = clamp(player.health / MAX_HEALTH, 0, 1);

    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(x - 1, y - 1, barW + 2, barH + 2);

    const r = Math.round(lerp(220, 60, frac));
    const g = Math.round(lerp(40, 200, frac));
    ctx.fillStyle = `rgb(${r},${g},40)`;
    ctx.fillRect(x, y, barW * frac, barH);

    ctx.fillStyle = '#fff';
    ctx.font = '9px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`${Math.ceil(player.health)}`, head.x, y - 3);

    ctx.font = '10px monospace';
    ctx.fillText(player.name, head.x, y - 13);
}

/** Edge arrow pointing the short way round to an off-screen opponent. */
function _drawOffscreenIndicator(ctx, opponent, cam) {
    if (!opponent || opponent.dead) return;
    const s = cam.worldToScreen(opponent.x, opponent.y);
    if (s.x > -20 && s.x < CANVAS_WIDTH + 20 && s.y > -20 && s.y < CANVAS_HEIGHT + 20) return;

    const dArc = normaliseAngle(opponent.theta - cam.angle);
    const right = dArc > 0;
    const x = right ? CANVAS_WIDTH - 26 : 26;
    const y = 300;
    const arcPx = Math.abs(dArc) * opponent.r;

    ctx.save();
    ctx.globalAlpha = 0.75;
    ctx.fillStyle = opponent.colour;
    ctx.beginPath();
    if (right) {
        ctx.moveTo(x + 12, y);
        ctx.lineTo(x - 4, y - 9);
        ctx.lineTo(x - 4, y + 9);
    } else {
        ctx.moveTo(x - 12, y);
        ctx.lineTo(x + 4, y - 9);
        ctx.lineTo(x + 4, y + 9);
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = '10px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`${Math.round(arcPx)}`, x, y + 22);
    ctx.restore();
}

function _drawWeaponHUD(ctx, player) {
    const count = WEAPON_LIST.length;
    const totalW = CANVAS_WIDTH - 20;
    const slotW = Math.min(140, Math.floor(totalW / count) - 4);
    const startX = 10;
    const y = CANVAS_HEIGHT - 50;

    ctx.textAlign = 'left';

    for (let i = 0; i < count; i++) {
        const w = WEAPON_LIST[i];
        const isActive = i === player.weaponIndex;
        const bx = startX + i * (slotW + 4);
        const ammoCount = player.ammo[w.id];
        const hasAmmo = ammoCount === null || ammoCount > 0;
        const isEmpty = !hasAmmo;

        if (isEmpty) {
            ctx.fillStyle = 'rgba(0,0,0,0.5)';
        } else {
            ctx.fillStyle = isActive ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.3)';
        }
        ctx.fillRect(bx, y, slotW, 36);

        if (isActive) {
            ctx.strokeStyle = isEmpty ? '#600' : w.colour;
            ctx.lineWidth = 2;
            ctx.strokeRect(bx, y, slotW, 36);
        }

        ctx.fillStyle = isEmpty ? '#555' : (isActive ? '#fff' : '#999');
        ctx.font = 'bold 10px monospace';
        const keyLabel = i === 0 ? 'E' : `${i}`;
        ctx.fillText(`[${keyLabel}]`, bx + 3, y + 13);

        ctx.font = '10px monospace';
        const isJetpack = w.id === 'digger' && player.jetpackMode;
        const displayName = isJetpack ? 'Jetpack'
            : (w.id === 'cluster' && player.clusterMineMode) ? 'Cluster Mine' : w.name;
        ctx.fillText(displayName, bx + 26, y + 13);

        ctx.textAlign = 'right';
        ctx.font = 'bold 10px monospace';
        if (isJetpack) {
            const fuel = Math.ceil(player.fuel);
            ctx.fillStyle = fuel <= 15 ? '#f44' : '#ccc';
            ctx.fillText(`${fuel}`, bx + slotW - 3, y + 13);
        } else if (ammoCount === null) {
            ctx.fillStyle = '#666';
            ctx.fillText('∞', bx + slotW - 3, y + 13);
        } else if (ammoCount > 0) {
            ctx.fillStyle = ammoCount <= 1 ? '#f44' : '#ccc';
            ctx.fillText(`${ammoCount}`, bx + slotW - 3, y + 13);
        } else {
            ctx.fillStyle = '#600';
            ctx.fillText('0', bx + slotW - 3, y + 13);
        }
        ctx.textAlign = 'left';

        if (w.chargeable && hasAmmo) {
            ctx.fillStyle = 'rgba(255,200,50,0.5)';
            ctx.font = '8px monospace';
            ctx.fillText('HOLD', bx + 26, y + 32);
        }

        if (w.id === 'cluster' && hasAmmo) {
            const modeLabel = player.clusterMineMode ? 'MINE' : 'BOMB';
            ctx.fillStyle = player.clusterMineMode ? 'rgba(255,100,30,0.7)' : 'rgba(255,200,50,0.4)';
            ctx.font = 'bold 8px monospace';
            ctx.textAlign = 'right';
            ctx.fillText(modeLabel, bx + slotW - 3, y + 32);
            ctx.textAlign = 'left';
        }

        // In low-orbit mode E toggles slot 0 between digging and flying
        if (w.id === 'digger' && isLowOrbit()) {
            ctx.fillStyle = player.jetpackMode ? 'rgba(255,190,110,0.8)' : 'rgba(200,180,140,0.5)';
            ctx.font = 'bold 8px monospace';
            ctx.textAlign = 'right';
            ctx.fillText(player.jetpackMode ? 'JET' : 'DIG', bx + slotW - 3, y + 32);
            ctx.textAlign = 'left';
        }

        if (w.sighted && hasAmmo) {
            ctx.fillStyle = 'rgba(255,80,60,0.5)';
            ctx.font = '8px monospace';
            ctx.fillText('SIGHT', bx + 26, y + 32);
        }

        if (isActive && isJetpack) {
            // Fuel bar instead of cooldown
            const frac = clamp(player.fuel / JETPACK.FUEL_MAX, 0, 1);
            const r = Math.round(lerp(220, 90, frac));
            const gCol = Math.round(lerp(60, 200, frac));
            ctx.fillStyle = `rgb(${r},${gCol},40)`;
            ctx.fillRect(bx + 3, y + 28, (slotW - 6) * frac, 4);
        } else if (isActive && hasAmmo) {
            const now = performance.now();
            const coolFrac = clamp((now - player.lastFireTime) / w.cooldown, 0, 1);
            ctx.fillStyle = coolFrac >= 1 ? '#4f4' : '#f44';
            ctx.fillRect(bx + 3, y + 28, (slotW - 6) * coolFrac, 4);
        }

        if (isEmpty) {
            ctx.strokeStyle = 'rgba(255,60,60,0.4)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(bx + 2, y + 18);
            ctx.lineTo(bx + slotW - 2, y + 18);
            ctx.stroke();
        }
    }
}

/** Charge bar shown above the charging player. */
export function drawChargeIndicator(ctx, player, cam, now) {
    if (!player.charging || !player.weapon.chargeable) return;
    const charge = player.getCharge(now);
    const f = player.frame();
    const head = cam.worldToScreen(
        player.x + f.ux * (player.halfH + 26),
        player.y + f.uy * (player.halfH + 26));

    const barW = 80;
    const barH = 10;
    const barX = head.x - barW / 2;
    const barY = head.y;

    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(barX - 1, barY - 1, barW + 2, barH + 2);

    const g = Math.round(lerp(220, 50, charge));
    const b = Math.round(lerp(50, 20, charge));
    ctx.fillStyle = `rgb(255,${g},${b})`;
    ctx.fillRect(barX, barY, barW * charge, barH);

    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1;
    ctx.strokeRect(barX, barY, barW, barH);

    ctx.fillStyle = '#fff';
    ctx.font = 'bold 9px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`${Math.round(charge * 100)}%`, head.x, barY - 2);
}

function _drawScore(ctx, players) {
    ctx.font = 'bold 16px monospace';
    ctx.textAlign = 'center';

    ctx.fillStyle = players[0].colour;
    ctx.fillText(`${players[0].name}: ${players[0].wins}`, CANVAS_WIDTH * 0.25, 28);

    ctx.fillStyle = players[1].colour;
    ctx.fillText(`${players[1].name}: ${players[1].wins}`, CANVAS_WIDTH * 0.62, 28);

    ctx.fillStyle = '#ccc';
    ctx.font = '12px monospace';
    ctx.fillText(`First to ${ROUNDS_TO_WIN}`, CANVAS_WIDTH * 0.44, 28);
}

function _drawRoundTimer(ctx, roundTimer) {
    const totalSec = Math.max(0, Math.ceil(roundTimer / 1000));
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    const display = `${min}:${sec.toString().padStart(2, '0')}`;

    ctx.font = 'bold 20px monospace';
    ctx.textAlign = 'center';

    if (totalSec <= 5) {
        const pulse = 0.6 + 0.4 * Math.abs(Math.sin(performance.now() * 0.006));
        ctx.fillStyle = `rgba(255,50,30,${pulse})`;
    } else if (totalSec <= 15) {
        ctx.fillStyle = '#ffa030';
    } else {
        ctx.fillStyle = 'rgba(255,255,255,0.7)';
    }

    ctx.fillText(display, CANVAS_WIDTH * 0.44, 52);
}

/**
 * Minimap: the whole ring at a glance — terrain silhouette, players,
 * crates, the sun's direction, and the camera position.
 */
function _drawMinimap(ctx, terrain, players, pickups, lights, cam) {
    const cx = CANVAS_WIDTH - 84;
    const cy = 92;
    const rad = 56;
    const k = rad / terrain.rMax;

    ctx.save();

    // Backing disc
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath();
    ctx.arc(cx, cy, rad + 10, 0, Math.PI * 2);
    ctx.fill();

    // Terrain silhouette: polygon of the surface radius, core carved out
    const samples = 120;
    ctx.fillStyle = '#6b6152';
    ctx.beginPath();
    for (let i = 0; i <= samples; i++) {
        const th = (i / samples) * Math.PI * 2;
        const rr = terrain.surfaceRAt(th) * k;
        const px = cx + Math.cos(th) * rr;
        const py = cy + Math.sin(th) * rr;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = 'rgba(20,8,6,0.95)';
    ctx.beginPath();
    ctx.arc(cx, cy, terrain.rMin * k, 0, Math.PI * 2);
    ctx.fill();

    // Night-side shading: half-disc facing away from the sun
    const sunA = lights.sunAngle;
    ctx.fillStyle = 'rgba(0,0,30,0.42)';
    ctx.beginPath();
    ctx.arc(cx, cy, rad + 2, sunA + Math.PI / 2, sunA + Math.PI * 1.5);
    ctx.closePath();
    ctx.fill();

    // Sun marker just outside the ring
    const sx = cx + Math.cos(sunA) * (rad + 6);
    const sy = cy + Math.sin(sunA) * (rad + 6);
    ctx.fillStyle = '#ffd75e';
    ctx.beginPath();
    ctx.arc(sx, sy, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,215,94,0.5)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(sx, sy, 5.5, 0, Math.PI * 2);
    ctx.stroke();

    // Camera direction tick
    const camX = cx + Math.cos(cam.angle) * (rad + 2);
    const camY = cy + Math.sin(cam.angle) * (rad + 2);
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.beginPath();
    ctx.arc(camX, camY, 1.6, 0, Math.PI * 2);
    ctx.fill();

    // Crates (ammo gold, med-kits green)
    for (const c of pickups.crates) {
        if (c.collected || c.destroyed) continue;
        ctx.fillStyle = c.kind === 'medkit' ? '#7dff8e' : '#ffd75e';
        ctx.fillRect(cx + c.x * k - 1, cy + c.y * k - 1, 2.5, 2.5);
    }

    // Players
    for (const p of players) {
        if (p.dead) continue;
        ctx.fillStyle = p.colour;
        ctx.beginPath();
        ctx.arc(cx + p.x * k, cy + p.y * k, 3, 0, Math.PI * 2);
        ctx.fill();
    }

    ctx.restore();
}

// ── Menus ───────────────────────────────────────────────────────────

/** What's New panel drawn over the menu; returns its close region. */
function drawChangelogPanel(ctx, hover) {
    ctx.fillStyle = 'rgba(0,0,0,0.72)';
    ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

    const pw = 560;
    const ph = 150 + CHANGELOG.length * 58;
    const px = CANVAS_WIDTH / 2 - pw / 2;
    const py = Math.max(50, CANVAS_HEIGHT / 2 - ph / 2);

    ctx.fillStyle = '#141428';
    ctx.fillRect(px, py, pw, ph);
    ctx.strokeStyle = '#ff6b35';
    ctx.lineWidth = 2;
    ctx.strokeRect(px, py, pw, ph);

    ctx.fillStyle = '#ff6b35';
    ctx.font = 'bold 22px monospace';
    ctx.textAlign = 'center';
    ctx.fillText("WHAT'S NEW", CANVAS_WIDTH / 2, py + 34);

    const tagColours = { new: '#6c4', toggle: '#4af', fix: '#fa5' };
    let ey = py + 66;
    for (const e of CHANGELOG) {
        ctx.textAlign = 'left';
        ctx.fillStyle = tagColours[e.tag] || '#888';
        ctx.font = 'bold 9px monospace';
        ctx.fillText(e.tag.toUpperCase(), px + 22, ey);
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 14px monospace';
        ctx.fillText(e.title, px + 74, ey);
        ctx.fillStyle = '#777';
        ctx.font = '10px monospace';
        ctx.textAlign = 'right';
        ctx.fillText(e.date, px + pw - 22, ey);
        ctx.textAlign = 'left';
        ctx.fillStyle = '#aaa';
        ctx.font = '11px monospace';
        ctx.fillText(e.blurb, px + 74, ey + 17);
        ey += 58;
    }

    // Close button
    const cw = 120, chh = 32;
    const cxB = CANVAS_WIDTH / 2 - cw / 2;
    const cyB = py + ph - 46;
    ctx.fillStyle = hover.newsClose ? '#ff8c55' : '#ff6b35';
    ctx.fillRect(cxB, cyB, cw, chh);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 14px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('CLOSE', CANVAS_WIDTH / 2, cyB + 21);

    ctx.fillStyle = '#555';
    ctx.font = '10px monospace';
    ctx.fillText('full log: FEATURES.md in the repo', CANVAS_WIDTH / 2, py + ph - 56);

    return { x: cxB, y: cyB, w: cw, h: chh };
}

/**
 * Draw the main menu; returns clickable regions.
 * @param {boolean} showNews - render the What's New panel over the menu
 */
export function drawMainMenu(ctx, sel, hover, showNews = false) {
    ctx.fillStyle = '#0c0c1c';
    ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

    // Decorative ring with an orbiting sun
    const t = performance.now();
    const rcx = CANVAS_WIDTH / 2;
    const rcy = CANVAS_HEIGHT / 2 + 40;
    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    ctx.lineWidth = 26;
    ctx.beginPath();
    ctx.arc(rcx, rcy, 300, 0, Math.PI * 2);
    ctx.stroke();
    const sunA = t * 0.00025;
    const gx = rcx + Math.cos(sunA) * 300;
    const gy = rcy + Math.sin(sunA) * 300;
    const grad = ctx.createRadialGradient(gx, gy, 0, gx, gy, 130);
    grad.addColorStop(0, 'rgba(255,200,90,0.12)');
    grad.addColorStop(1, 'rgba(255,200,90,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

    // Title
    ctx.fillStyle = '#ff6b35';
    ctx.font = 'bold 58px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('BOOMER WORLD', CANVAS_WIDTH / 2, 92);

    ctx.fillStyle = '#aaa';
    ctx.font = '14px monospace';
    ctx.fillText('1 vs 1 on the inside of a ring — gravity points at the core', CANVAS_WIDTH / 2, 120);

    // ── Map selection ──
    ctx.fillStyle = '#ddd';
    ctx.font = 'bold 16px monospace';
    ctx.fillText('Map', CANVAS_WIDTH / 2, 168);

    const mapStartX = CANVAS_WIDTH / 2 - (MAP_DEFS.length * 140) / 2;
    const mapY = 180;
    for (let i = 0; i < MAP_DEFS.length; i++) {
        const m = MAP_DEFS[i];
        const bx = mapStartX + i * 140;
        const isSelected = i === sel.map;
        const isHovered  = hover.map === i;

        ctx.fillStyle = isSelected ? 'rgba(255,107,53,0.3)' : isHovered ? 'rgba(255,255,255,0.1)' : 'rgba(255,255,255,0.05)';
        ctx.fillRect(bx, mapY, 125, 60);

        if (isSelected) {
            ctx.strokeStyle = '#ff6b35';
            ctx.lineWidth = 2;
            ctx.strokeRect(bx, mapY, 125, 60);
        }

        const grad2 = ctx.createLinearGradient(bx, mapY, bx, mapY + 25);
        grad2.addColorStop(0, m.cardTop);
        grad2.addColorStop(1, m.cardBottom);
        ctx.fillStyle = grad2;
        ctx.fillRect(bx + 4, mapY + 4, 117, 25);

        ctx.fillStyle = isSelected ? '#fff' : '#aaa';
        ctx.font = '12px monospace';
        ctx.fillText(m.name, bx + 62, mapY + 50);
    }

    // ── Difficulty ──
    ctx.fillStyle = '#ddd';
    ctx.font = 'bold 16px monospace';
    ctx.fillText('AI Difficulty', CANVAS_WIDTH / 2, 292);

    const diffKeys = Object.keys(AI_DIFFICULTY);
    const diffStartX = CANVAS_WIDTH / 2 - (diffKeys.length * 150) / 2;
    const diffY = 304;
    for (let i = 0; i < diffKeys.length; i++) {
        const key = diffKeys[i];
        const bx = diffStartX + i * 150;
        const isSelected = key === sel.difficulty;
        const isHovered  = hover.diff === key;

        ctx.fillStyle = isSelected ? 'rgba(255,107,53,0.3)' : isHovered ? 'rgba(255,255,255,0.1)' : 'rgba(255,255,255,0.05)';
        ctx.fillRect(bx, diffY, 135, 44);
        if (isSelected) {
            ctx.strokeStyle = '#ff6b35';
            ctx.lineWidth = 2;
            ctx.strokeRect(bx, diffY, 135, 44);
        }
        ctx.fillStyle = isSelected ? '#fff' : '#aaa';
        ctx.font = 'bold 14px monospace';
        ctx.fillText(AI_DIFFICULTY[key].label, bx + 67, diffY + 27);
    }

    // ── Ring size ──
    ctx.fillStyle = '#ddd';
    ctx.font = 'bold 16px monospace';
    ctx.fillText('Ring Size', CANVAS_WIDTH / 2, 402);

    const ringKeys = Object.keys(RING_SIZES);
    const ringStartX = CANVAS_WIDTH / 2 - (ringKeys.length * 150) / 2;
    const ringY = 414;
    for (let i = 0; i < ringKeys.length; i++) {
        const key = ringKeys[i];
        const rs = RING_SIZES[key];
        const bx = ringStartX + i * 150;
        const isSelected = key === sel.ring;
        const isHovered  = hover.ring === key;

        ctx.fillStyle = isSelected ? 'rgba(255,107,53,0.3)' : isHovered ? 'rgba(255,255,255,0.1)' : 'rgba(255,255,255,0.05)';
        ctx.fillRect(bx, ringY, 135, 44);
        if (isSelected) {
            ctx.strokeStyle = '#ff6b35';
            ctx.lineWidth = 2;
            ctx.strokeRect(bx, ringY, 135, 44);
        }
        ctx.fillStyle = isSelected ? '#fff' : '#aaa';
        ctx.font = 'bold 13px monospace';
        ctx.fillText(rs.label, bx + 67, ringY + 20);
        ctx.fillStyle = '#777';
        ctx.font = '9px monospace';
        ctx.fillText(rs.blurb, bx + 67, ringY + 34);
    }

    // ── Mode toggles: orbiting sun, low-orbit gravity ──
    const togW = 250;
    const togH = 38;
    const togY = 486;
    const drawToggle = (x, checked, hovered, label, blurb) => {
        ctx.fillStyle = hovered ? 'rgba(255,255,255,0.15)' : 'rgba(255,255,255,0.05)';
        ctx.fillRect(x, togY, togW, togH);
        if (checked) {
            ctx.strokeStyle = '#ff6b35';
            ctx.lineWidth = 2;
            ctx.strokeRect(x, togY, togW, togH);
        }
        const cbX = x + 12;
        const cbY = togY + 11;
        const cbS = 16;
        ctx.strokeStyle = checked ? '#ff6b35' : '#777';
        ctx.lineWidth = 2;
        ctx.strokeRect(cbX, cbY, cbS, cbS);
        if (checked) {
            ctx.fillStyle = '#ff6b35';
            ctx.fillRect(cbX + 3, cbY + 3, cbS - 6, cbS - 6);
        }
        ctx.textAlign = 'left';
        ctx.fillStyle = checked ? '#fff' : '#aaa';
        ctx.font = 'bold 14px monospace';
        ctx.fillText(label, cbX + cbS + 10, togY + 20);
        ctx.fillStyle = '#666';
        ctx.font = '9px monospace';
        ctx.fillText(blurb, cbX + cbS + 10, togY + 32);
        ctx.textAlign = 'center';
    };
    const sunX    = CANVAS_WIDTH / 2 - togW * 1.5 - 14;
    const gravX   = CANVAS_WIDTH / 2 - togW / 2;
    const meteorX = CANVAS_WIDTH / 2 + togW / 2 + 14;
    drawToggle(sunX, sel.orbitSun, hover.sun,
        'Orbiting Sun', 'day and night shift mid-match');
    drawToggle(gravX, sel.lowOrbit, hover.grav,
        'Low-Orbit Gravity', 'gravity fades aloft · E toggles dig/jetpack');
    drawToggle(meteorX, sel.meteors, hover.meteor,
        'Meteor Storms', 'the sky falls in — take cover or dig');

    // ── Start button ──
    const startX = CANVAS_WIDTH / 2 - 100;
    const startY = 548;
    const startW = 200;
    const startH = 48;

    ctx.fillStyle = hover.start ? '#ff8c55' : '#ff6b35';
    ctx.fillRect(startX, startY, startW, startH);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 20px monospace';
    ctx.fillText('START GAME', CANVAS_WIDTH / 2, startY + 31);

    // Controls
    ctx.fillStyle = '#666';
    ctx.font = '12px monospace';
    ctx.fillText('A/D: Run around the ring  |  Mouse: Aim  |  Click: Fire  |  W/Space: Jump (tap at walls to clamber)', CANVAS_WIDTH / 2, 636);
    ctx.fillText('E: Dig  |  F: Grapple hook (W reels in)  |  1-5: Weapons  |  Q: Next  |  Hold: Charge / Sight', CANVAS_WIDTH / 2, 656);
    ctx.fillText('Fire in the dark and your muzzle flash gives you away...', CANVAS_WIDTH / 2, 682);

    // What's New button (top-right)
    const newsW = 130, newsH = 30;
    const newsX = CANVAS_WIDTH - newsW - 24;
    const newsY = 24;
    ctx.fillStyle = hover.news ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.07)';
    ctx.fillRect(newsX, newsY, newsW, newsH);
    ctx.strokeStyle = 'rgba(255,107,53,0.6)';
    ctx.lineWidth = 1;
    ctx.strokeRect(newsX, newsY, newsW, newsH);
    ctx.fillStyle = hover.news ? '#fff' : '#bbb';
    ctx.font = 'bold 12px monospace';
    ctx.fillText("WHAT'S NEW", newsX + newsW / 2, newsY + 20);

    let newsCloseRegion = null;
    if (showNews) {
        newsCloseRegion = drawChangelogPanel(ctx, hover);
    }

    return {
        newsRegion: { x: newsX, y: newsY, w: newsW, h: newsH },
        newsCloseRegion,
        mapRegions: MAP_DEFS.map((_, i) => ({
            x: mapStartX + i * 140, y: mapY, w: 125, h: 60, index: i,
        })),
        diffRegions: diffKeys.map((key, i) => ({
            x: diffStartX + i * 150, y: diffY, w: 135, h: 44, key,
        })),
        ringRegions: ringKeys.map((key, i) => ({
            x: ringStartX + i * 150, y: ringY, w: 135, h: 44, key,
        })),
        sunRegion:    { x: sunX,    y: togY, w: togW, h: togH },
        gravRegion:   { x: gravX,   y: togY, w: togW, h: togH },
        meteorRegion: { x: meteorX, y: togY, w: togW, h: togH },
        startRegion: { x: startX, y: startY, w: startW, h: startH },
    };
}

export function drawRoundOver(ctx, winner) {
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

    ctx.fillStyle = winner.colour;
    ctx.font = 'bold 48px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`${winner.name} WINS THE ROUND!`, CANVAS_WIDTH / 2, CANVAS_HEIGHT / 2 - 20);

    ctx.fillStyle = '#aaa';
    ctx.font = '18px monospace';
    ctx.fillText('Next round starting...', CANVAS_WIDTH / 2, CANVAS_HEIGHT / 2 + 30);
}

export function drawTimesUp(ctx, winner, isDraw) {
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

    ctx.font = 'bold 48px monospace';
    ctx.textAlign = 'center';

    if (isDraw) {
        ctx.fillStyle = '#ffa030';
        ctx.fillText("TIME'S UP — DRAW!", CANVAS_WIDTH / 2, CANVAS_HEIGHT / 2 - 20);
        ctx.fillStyle = '#aaa';
        ctx.font = '18px monospace';
        ctx.fillText('Equal health — no winner this round', CANVAS_WIDTH / 2, CANVAS_HEIGHT / 2 + 30);
    } else {
        ctx.fillStyle = winner.colour;
        ctx.fillText(`TIME'S UP — ${winner.name} WINS!`, CANVAS_WIDTH / 2, CANVAS_HEIGHT / 2 - 20);
        ctx.fillStyle = '#aaa';
        ctx.font = '18px monospace';
        ctx.fillText('Next round starting...', CANVAS_WIDTH / 2, CANVAS_HEIGHT / 2 + 30);
    }
}

export function drawMatchOver(ctx, winner) {
    ctx.fillStyle = 'rgba(0,0,0,0.75)';
    ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

    ctx.fillStyle = '#ff6b35';
    ctx.font = 'bold 56px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('MATCH OVER', CANVAS_WIDTH / 2, CANVAS_HEIGHT / 2 - 60);

    ctx.fillStyle = winner.colour;
    ctx.font = 'bold 36px monospace';
    ctx.fillText(`${winner.name} WINS!`, CANVAS_WIDTH / 2, CANVAS_HEIGHT / 2);

    ctx.fillStyle = '#ccc';
    ctx.font = '18px monospace';
    ctx.fillText('Click / ENTER / ESC to return to menu', CANVAS_WIDTH / 2, CANVAS_HEIGHT / 2 + 60);
}

export function drawCountdown(ctx, text) {
    ctx.fillStyle = 'rgba(0,0,0,0.4)';
    ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

    ctx.fillStyle = '#fff';
    ctx.font = 'bold 72px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(text, CANVAS_WIDTH / 2, CANVAS_HEIGHT / 2);
}
