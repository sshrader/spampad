'use strict';
// SpamPad's icon (apple-touch-icon and favicon.ico): three coins on an orange tile, drawn pixel by pixel.
const { encodePng } = require('./png');

function render(size) {
  const px = Buffer.alloc(size * size * 3), dots = [[22, 24], [42, 24], [32, 43]];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = (x + 0.5) * 64 / size, v = (y + 0.5) * 64 / size, d = Math.min(...dots.map((p) => Math.hypot(u - p[0], v - p[1])));
    px.set(d < 10 ? [255, 243, 214] : d < 12 ? [140, 42, 16] : [232, 85, 45], (y * size + x) * 3);
  }
  return encodePng(px, size, size);
}
const cache = new Map();
function brandPng(size) { size = size || 180; if (!cache.has(size)) cache.set(size, render(size)); return cache.get(size); }

module.exports = { brandPng };
