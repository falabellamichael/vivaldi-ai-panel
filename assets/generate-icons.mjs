import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = crcTable[(c ^ byte) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const typeBuffer = Buffer.from(type);
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  typeBuffer.copy(out, 4);
  data.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 8 + data.length);
  return out;
}
function roundedRect(x, y, size, radius) {
  const qx = Math.abs(x) - (size / 2 - radius);
  const qy = Math.abs(y) - (size / 2 - radius);
  const ax = Math.max(qx, 0);
  const ay = Math.max(qy, 0);
  return Math.hypot(ax, ay) + Math.min(Math.max(qx, qy), 0) - radius;
}
function mix(a, b, t) {
  return a.map((v, i) => Math.round(v + (b[i] - v) * t));
}
function icon(size) {
  const rows = Buffer.alloc((size * 4 + 1) * size);
  let offset = 0;
  for (let y = 0; y < size; y++) {
    rows[offset++] = 0;
    for (let x = 0; x < size; x++) {
      const nx = (x + 0.5) / size * 2 - 1;
      const ny = (y + 0.5) / size * 2 - 1;
      const inset = size * 0.045;
      const lx = x - inset;
      const ly = y - inset;
      const inner = size - inset * 2;
      const cx = lx - inner / 2;
      const cy = ly - inner / 2;
      const dist = roundedRect(cx, cy, inner, inner * 0.25);
      const inside = dist <= 0;
      let r = 0, g = 0, b = 0, a = 0;
      if (inside) {
        const grad = Math.min(1, Math.max(0, (lx + ly) / (inner * 1.7)));
        const c1 = [16, 30, 65];
        const c2 = [42, 19, 82];
        [r, g, b] = mix(c1, c2, grad);
        const glow = Math.max(0, 1 - Math.hypot(nx + 0.28, ny + 0.34) * 1.5);
        g += Math.round(34 * glow);
        b += Math.round(54 * glow);
        const diamond = Math.abs(nx) * 0.9 + Math.abs(ny) * 1.12;
        if (diamond < 0.68) {
          const t = Math.max(0, Math.min(1, diamond / 0.68));
          const gem = mix([110, 231, 255], [167, 139, 250], (nx + ny + 1.2) / 2.4);
          r = mix([r, g, b], gem, 0.92 - t * 0.18)[0];
          g = mix([r, g, b], gem, 0.92 - t * 0.18)[1];
          b = mix([r, g, b], gem, 0.92 - t * 0.18)[2];
        }
        const spark = Math.max(0, 1 - Math.hypot(nx + 0.24, ny + 0.28) * 6);
        r = Math.min(255, r + Math.round(170 * spark));
        g = Math.min(255, g + Math.round(170 * spark));
        b = Math.min(255, b + Math.round(170 * spark));
        const edge = Math.max(0, Math.min(1, -dist / Math.max(1, size * 0.035)));
        r = Math.round(r * (0.72 + edge * 0.28) + 110 * (1 - edge) * 0.12);
        g = Math.round(g * (0.72 + edge * 0.28) + 231 * (1 - edge) * 0.12);
        b = Math.round(b * (0.72 + edge * 0.28) + 255 * (1 - edge) * 0.12);
        a = 255;
      }
      rows[offset++] = r;
      rows[offset++] = g;
      rows[offset++] = b;
      rows[offset++] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
for (const size of [16, 32, 48, 128]) {
  fs.writeFileSync(path.join(root, `icon${size}.png`), icon(size));
}
console.log('generated icons');
