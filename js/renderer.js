/**
 * Boomer World - WebGL Terrain Renderer
 * For every screen pixel the fragment shader computes the corresponding
 * world position from the camera transform, converts to polar (theta, r),
 * samples the terrain material texture, and applies lighting:
 *   - solar: brightness from dot(surface normal, sun direction), with a
 *     warm/cool colour temperature shift between day and night sides
 *   - point lights: up to 16 dynamic lights with inverse-square falloff
 *   - depth shading and cheap AO from a per-column surface-height texture
 * Sky, stars, cave darkness, and the glowing core void are also shaded here.
 *
 * Players, projectiles, particles, and UI are drawn on a separate 2D
 * canvas overlay (see game.js).
 */

import { MAT_COLOURS, SUN, MAX_SHADER_LIGHTS } from './constants.js';

const VERT_SRC = `#version 300 es
layout(location = 0) in vec2 aPos;
void main() {
    gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const FRAG_SRC = `#version 300 es
precision highp float;

uniform sampler2D uTerrain;    // R8 material index texture (theta x r)
uniform sampler2D uSurface;    // R8 per-column surface height
uniform vec2  uResolution;
uniform float uCamAngle;
uniform float uAnchorR;
uniform vec2  uAnchorScreen;   // top-down screen px
uniform float uRMin;
uniform float uRSpan;
uniform float uRingR;
uniform float uThetaStepsF;
uniform vec2  uSunDir;
uniform float uAmbient;
uniform vec3  uWarmTint;
uniform vec3  uCoolTint;
uniform vec3  uSkyDay;
uniform vec3  uSkyNight;
uniform vec3  uMatColours[8];
uniform int   uNumLights;
uniform vec3  uLightPosRad[${MAX_SHADER_LIGHTS}];  // x, y, radius
uniform vec4  uLightColInt[${MAX_SHADER_LIGHTS}];  // rgb, intensity
uniform float uTime;

out vec4 fragColour;

const float TWO_PI = 6.28318530718;

float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

vec3 pointLights(vec2 world) {
    vec3 sum = vec3(0.0);
    for (int i = 0; i < ${MAX_SHADER_LIGHTS}; i++) {
        if (i >= uNumLights) break;
        vec3 pr = uLightPosRad[i];
        vec2 d = world - pr.xy;
        float d2 = dot(d, d);
        float r2 = pr.z * pr.z;
        if (d2 < r2) {
            vec4 ci = uLightColInt[i];
            sum += ci.rgb * (ci.a * (1.0 - d2 / r2));
        }
    }
    return sum;
}

void main() {
    vec2 fragPx = vec2(gl_FragCoord.x, uResolution.y - gl_FragCoord.y);
    vec2 u = vec2(cos(uCamAngle), sin(uCamAngle));
    vec2 t = vec2(-u.y, u.x);
    vec2 world = u * uAnchorR
               + (fragPx.x - uAnchorScreen.x) * t
               + (uAnchorScreen.y - fragPx.y) * u;

    float r = length(world);
    float theta = atan(world.y, world.x);
    vec2 normal = world / max(r, 1e-4);
    float sunDot = max(0.0, dot(normal, uSunDir));
    float tu = theta / TWO_PI;          // REPEAT wrapping handles negatives
    float tv = (r - uRMin) / uRSpan;

    float surfR = uRMin + texture(uSurface, vec2(tu, 0.5)).r * uRSpan;

    int mat = 0;
    if (tv >= 0.0 && tv <= 1.0) {
        mat = int(texture(uTerrain, vec2(tu, tv)).r * 255.0 + 0.5);
    }

    vec3 col;

    if (r < uRMin) {
        // ── The core void: dark, with a molten glow towards the centre ──
        float glow = pow(clamp(1.0 - r / uRMin, 0.0, 1.0), 1.6);
        col = mix(vec3(0.035, 0.012, 0.010), vec3(0.95, 0.28, 0.07), glow);
        col *= 0.9 + 0.1 * sin(uTime * 0.0015 + r * 0.01);
    } else if (mat == 0) {
        // ── Sky / cave air ──
        vec3 sky = mix(uSkyNight, uSkyDay, sunDot);
        float altFrac = clamp((r - uRingR) / 900.0, 0.0, 1.0);
        sky = mix(sky, vec3(0.008, 0.008, 0.02), altFrac);

        // Stars: fixed to the world, twinkling, visible on the night side / high up
        vec2 cell = floor(world / 3.0);
        float h = hash(cell);
        if (h > 0.9975) {
            float tw = 0.6 + 0.4 * sin(uTime * 0.002 + h * 6283.0);
            float starVis = max(altFrac, (1.0 - sunDot) * 0.8);
            sky += vec3(0.9) * tw * starVis * smoothstep(0.9975, 1.0, h);
        }

        // Horizon glow on the day side
        sky += uSkyDay * (1.0 - altFrac) * sunDot * 0.10;

        // Cave darkening: air below the local surface darkens with depth
        float depthBelow = surfR - r;
        if (depthBelow > 0.0) {
            float cave = clamp(depthBelow / 80.0, 0.0, 0.92);
            vec3 caveCol = vec3(0.055, 0.045, 0.06)
                         * (uAmbient + (1.0 - uAmbient) * sunDot);
            sky = mix(sky, caveCol, cave);
        }

        col = sky + pointLights(world) * 0.06;
    } else {
        // ── Terrain ──
        vec3 base = uMatColours[mat];

        // Per-cell noise for texture grain
        float n = hash(vec2(floor(tu * uThetaStepsF), floor(r))) - 0.5;
        base *= 1.0 + n * 0.14;

        // Cheap AO: darken when buried, highlight the exposed rim
        float up1 = texture(uTerrain, vec2(tu, tv + 2.0 / uRSpan)).r;
        float up2 = texture(uTerrain, vec2(tu, tv + 5.0 / uRSpan)).r;
        base *= (up1 > 0.0) ? 0.93 : 1.10;
        if (up2 > 0.0) base *= 0.97;

        // Depth shading below the surface
        float depthBelow = max(0.0, surfR - r);
        base *= 1.0 - clamp(depthBelow / 160.0, 0.0, 0.55);

        if (mat == 6) {
            // Lava is emissive — ignores the lighting model
            float pulse = 0.85 + 0.15 * sin(uTime * 0.003 + theta * 40.0 + r * 0.15);
            col = base * (1.1 + 0.5 * pulse);
        } else {
            float solar = uAmbient + (1.0 - uAmbient) * sunDot;
            vec3 tint = mix(uCoolTint, uWarmTint, sunDot);
            col = base * (solar * tint) + base * pointLights(world);
        }
    }

    fragColour = vec4(col, 1.0);
}`;

export class Renderer {
    /** @param {HTMLCanvasElement} canvas */
    constructor(canvas) {
        const gl = canvas.getContext('webgl2', { antialias: false, alpha: false });
        if (!gl) {
            throw new Error('WebGL2 is not available in this browser');
        }
        this.gl = gl;
        this.canvas = canvas;

        this.program = this._buildProgram(VERT_SRC, FRAG_SRC);
        gl.useProgram(this.program);

        // Fullscreen triangle
        const vao = gl.createVertexArray();
        gl.bindVertexArray(vao);
        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        this.vao = vao;

        // Uniform locations
        this.loc = {};
        for (const name of [
            'uTerrain', 'uSurface', 'uResolution', 'uCamAngle', 'uAnchorR',
            'uAnchorScreen', 'uRMin', 'uRSpan', 'uRingR', 'uThetaStepsF',
            'uSunDir', 'uAmbient', 'uWarmTint', 'uCoolTint', 'uSkyDay',
            'uSkyNight', 'uMatColours', 'uNumLights', 'uLightPosRad',
            'uLightColInt', 'uTime',
        ]) {
            this.loc[name] = gl.getUniformLocation(this.program, name);
        }

        // Static uniforms
        gl.uniform1i(this.loc.uTerrain, 0);
        gl.uniform1i(this.loc.uSurface, 1);
        gl.uniform2f(this.loc.uResolution, canvas.width, canvas.height);
        gl.uniform3f(this.loc.uWarmTint, ...SUN.WARM_TINT);
        gl.uniform3f(this.loc.uCoolTint, ...SUN.COOL_TINT);

        const palette = new Float32Array(8 * 3);
        for (let m = 0; m < 8; m++) {
            const c = MAT_COLOURS[m] || [100, 100, 100];
            palette[m * 3]     = c[0] / 255;
            palette[m * 3 + 1] = c[1] / 255;
            palette[m * 3 + 2] = c[2] / 255;
        }
        gl.uniform3fv(this.loc.uMatColours, palette);

        this.terrainTex = null;
        this.surfaceTex = null;
        this.terrain = null;
    }

    _buildProgram(vertSrc, fragSrc) {
        const gl = this.gl;
        const compile = (type, src) => {
            const sh = gl.createShader(type);
            gl.shaderSource(sh, src);
            gl.compileShader(sh);
            if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
                throw new Error('Shader compile error: ' + gl.getShaderInfoLog(sh));
            }
            return sh;
        };
        const prog = gl.createProgram();
        gl.attachShader(prog, compile(gl.VERTEX_SHADER, vertSrc));
        gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fragSrc));
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
            throw new Error('Program link error: ' + gl.getProgramInfoLog(prog));
        }
        return prog;
    }

    _makeTexture(width, height) {
        const gl = this.gl;
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, width, height, 0, gl.RED, gl.UNSIGNED_BYTE, null);
        return tex;
    }

    /** (Re)bind a terrain instance — allocates textures for its dimensions. */
    attachTerrain(terrain) {
        const gl = this.gl;
        this.terrain = terrain;

        if (this.terrainTex) gl.deleteTexture(this.terrainTex);
        if (this.surfaceTex) gl.deleteTexture(this.surfaceTex);

        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.activeTexture(gl.TEXTURE0);
        this.terrainTex = this._makeTexture(terrain.thetaSteps, terrain.rSteps);
        gl.activeTexture(gl.TEXTURE1);
        this.surfaceTex = this._makeTexture(terrain.thetaSteps, 1);

        terrain.dirtyAll = true;
        this.sync();
    }

    /** Upload dirty terrain regions to the GPU. */
    sync() {
        const t = this.terrain;
        if (!t || (!t.dirtyAll && t.dirtyRanges.length === 0)) return;
        const gl = this.gl;
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.terrainTex);
        if (t.dirtyAll) {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, t.thetaSteps, t.rSteps, 0,
                gl.RED, gl.UNSIGNED_BYTE, t.data);
        } else {
            gl.pixelStorei(gl.UNPACK_ROW_LENGTH, t.thetaSteps);
            for (const [c0, c1] of t.dirtyRanges) {
                gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, c0);
                gl.texSubImage2D(gl.TEXTURE_2D, 0, c0, 0, c1 - c0 + 1, t.rSteps,
                    gl.RED, gl.UNSIGNED_BYTE, t.data);
            }
            gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
            gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
        }

        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.surfaceTex);
        if (t.dirtyAll) {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, t.thetaSteps, 1, 0,
                gl.RED, gl.UNSIGNED_BYTE, t.surfaceBytes);
        } else {
            for (const [c0, c1] of t.dirtyRanges) {
                gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, c0);
                gl.texSubImage2D(gl.TEXTURE_2D, 0, c0, 0, c1 - c0 + 1, 1,
                    gl.RED, gl.UNSIGNED_BYTE, t.surfaceBytes);
            }
            gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
        }

        t.clearDirty();
    }

    /**
     * Draw the terrain + sky.
     * @param {import('./camera.js').Camera} cam
     * @param {import('./lights.js').LightSystem} lights
     * @param {{skyDay:number[], skyNight:number[]}} mapLook - 0-1 RGB
     * @param {number} time - ms timestamp
     */
    render(cam, lights, mapLook, time) {
        const gl = this.gl;
        const t = this.terrain;
        if (!t) return;

        this.sync();

        gl.viewport(0, 0, this.canvas.width, this.canvas.height);
        gl.useProgram(this.program);
        gl.bindVertexArray(this.vao);

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.terrainTex);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.surfaceTex);

        gl.uniform1f(this.loc.uCamAngle, cam.angle);
        gl.uniform1f(this.loc.uAnchorR, cam.rAnchor);
        gl.uniform2f(this.loc.uAnchorScreen, cam.anchorX, cam.anchorY);
        gl.uniform1f(this.loc.uRMin, t.rMin);
        gl.uniform1f(this.loc.uRSpan, t.rSteps);
        gl.uniform1f(this.loc.uRingR, t.ringR);
        gl.uniform1f(this.loc.uThetaStepsF, t.thetaSteps);

        const sun = lights.sunDir;
        gl.uniform2f(this.loc.uSunDir, sun.x, sun.y);
        gl.uniform1f(this.loc.uAmbient, lights.ambient);
        gl.uniform3f(this.loc.uSkyDay, ...mapLook.skyDay);
        gl.uniform3f(this.loc.uSkyNight, ...mapLook.skyNight);
        gl.uniform1f(this.loc.uTime, time);

        const { count, posRad, colInt } = lights.collect(cam, time);
        gl.uniform1i(this.loc.uNumLights, count);
        gl.uniform3fv(this.loc.uLightPosRad, posRad);
        gl.uniform4fv(this.loc.uLightColInt, colInt);

        gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
}
