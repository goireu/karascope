import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT_DIR = resolve(ROOT, 'public', 'icons');

const CRC_TABLE = new Uint32Array(256);
for (let index = 0; index < 256; index += 1) {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) {
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  CRC_TABLE[index] = value >>> 0;
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])), 0);
  return Buffer.concat([length, typeBytes, data, crc]);
}

/** Encode un PNG RGBA 8 bits avec filtre 0 par ligne. */
function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

function smoothEdge(distance, width) {
  return clamp01(0.5 - distance / width);
}

function distanceToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  const t =
    lengthSquared === 0
      ? 0
      : Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / lengthSquared));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}

function roundedRectDistance(x, y, left, top, right, bottom, radius) {
  const cx = Math.max(left + radius, Math.min(x, right - radius));
  const cy = Math.max(top + radius, Math.min(y, bottom - radius));
  const dx = x - cx;
  const dy = y - cy;
  if (x >= left + radius && x <= right - radius) return Math.max(top - y, y - bottom);
  if (y >= top + radius && y <= bottom - radius) return Math.max(left - x, x - right);
  return Math.hypot(dx, dy) - radius;
}

function mixColor(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

function renderIcon(size, { maskable = false } = {}) {
  const supersample = 2;
  const rgba = Buffer.alloc(size * size * 4);
  const topColor = [27, 36, 64];
  const bottomColor = [11, 16, 32];
  const waveColor = [142, 166, 255];
  const accentColor = [255, 194, 102];
  const points = [
    [12, 38],
    [20, 38],
    [25, 24],
    [32, 46],
    [38, 28],
    [43, 38],
    [52, 38],
  ];
  const cornerRadius = maskable ? 0 : 14;
  const scale = 64 / size;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < supersample; sy += 1) {
        for (let sx = 0; sx < supersample; sx += 1) {
          const px = x + (sx + 0.5) / supersample;
          const py = y + (sy + 0.5) / supersample;
          const ux = px * scale;
          const uy = py * scale;
          const gradientT = clamp01((ux + uy) / 128);
          let color = mixColor(topColor, bottomColor, gradientT);
          let alpha = 1;
          if (!maskable) {
            const inside = smoothEdge(roundedRectDistance(ux, uy, 0, 0, 64, 64, cornerRadius), 0.9);
            alpha = inside;
          }
          if (alpha > 0) {
            let waveDistance = Number.POSITIVE_INFINITY;
            for (let index = 0; index < points.length - 1; index += 1) {
              const [ax, ay] = points[index];
              const [bx, by] = points[index + 1];
              waveDistance = Math.min(waveDistance, distanceToSegment(ux, uy, ax, ay, bx, by));
            }
            const waveAlpha = smoothEdge(waveDistance - 2, 1.1);
            if (waveAlpha > 0) color = mixColor(color, waveColor, waveAlpha);
            const noteDistance = Math.hypot(ux - 47, uy - 21) - 6;
            const stemDistance = distanceToSegment(ux, uy, 47, 27, 47, 37);
            const noteAlpha = Math.max(
              smoothEdge(noteDistance, 1.1),
              smoothEdge(stemDistance - 1.5, 1.1),
            );
            if (noteAlpha > 0) color = mixColor(color, accentColor, noteAlpha);
            r += color[0] * alpha;
            g += color[1] * alpha;
            b += color[2] * alpha;
            a += alpha;
          }
        }
      }
      const samples = supersample * supersample;
      const offset = (y * size + x) * 4;
      const alphaValue = a / samples;
      if (alphaValue > 0) {
        rgba[offset] = Math.round(r / a);
        rgba[offset + 1] = Math.round(g / a);
        rgba[offset + 2] = Math.round(b / a);
        rgba[offset + 3] = Math.round(clamp01(alphaValue) * 255);
      }
    }
  }
  return encodePng(size, size, rgba);
}

function main() {
  mkdirSync(OUTPUT_DIR, { recursive: true });
  const icons = [
    ['icon-192.png', 192, { maskable: false }],
    ['icon-512.png', 512, { maskable: false }],
    ['icon-maskable-512.png', 512, { maskable: true }],
  ];
  for (const [fileName, size, options] of icons) {
    const png = renderIcon(size, options);
    writeFileSync(resolve(OUTPUT_DIR, fileName), png);
    console.log(`Icône générée : public/icons/${fileName} (${png.length} octets)`);
  }
}

main();
