'use strict';
// SpamPad's icon (apple-touch-icon and favicon.ico): three rising bars on a seared-slice tile, drawn pixel by pixel.
const { encodePng } = require('./png');

function render(size) {
  const px = Buffer.alloc(size * size * 3), bars = [[18, 35, 46, [255, 246, 227]], [32, 18, 46, [255, 246, 227]], [46, 27, 46, [248, 173, 29]]];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = (x + 0.5) * 64 / size, v = (y + 0.5) * 64 / size;
    const bar = bars.find(([cx, top, bottom]) => Math.hypot(u - cx, v - Math.max(top, Math.min(bottom, v))) <= 5);
    px.set(bar ? bar[3] : [164, 80, 63], (y * size + x) * 3);
  }
  return encodePng(px, size, size);
}
const cache = new Map();
function brandPng(size) { size = size || 180; if (!cache.has(size)) cache.set(size, render(size)); return cache.get(size); }

module.exports = { brandPng };
