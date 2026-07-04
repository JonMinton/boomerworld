/**
 * Boomer World - Entry Point
 */

import { Game } from './game.js';

const terrainCanvas = document.getElementById('terrain-canvas');
const overlayCanvas = document.getElementById('overlay-canvas');

try {
    const game = new Game(terrainCanvas, overlayCanvas);
    game.start();
    // Debug handle for testing from the console
    window.__bw = game;
} catch (err) {
    // Most likely: WebGL2 unavailable
    const ctx = overlayCanvas.getContext('2d');
    ctx.fillStyle = '#111';
    ctx.fillRect(0, 0, overlayCanvas.width, overlayCanvas.height);
    ctx.fillStyle = '#f66';
    ctx.font = '20px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('Boomer World needs WebGL2, which this browser does not support.',
        overlayCanvas.width / 2, overlayCanvas.height / 2);
    console.error(err);
}
