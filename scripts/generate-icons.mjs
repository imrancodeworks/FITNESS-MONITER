// Generates the member-app (PWA) icons into public/icons with no dependencies.
//   node scripts/generate-icons.mjs
// Draws a cyan→emerald dumbbell on the app's navy background, 4× supersampled.
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "icons");
mkdirSync(OUT, { recursive: true });

const NAVY_TOP = [0x0f, 0x17, 0x2a];
const NAVY_BOTTOM = [0x0a, 0x0f, 0x1d];
const CYAN = [0x22, 0xd3, 0xee];
const EMERALD = [0x10, 0xb9, 0x81];

const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));

// Signed distance to a rounded rectangle centred at (cx, cy).
function sdRoundRect(x, y, cx, cy, hw, hh, r) {
  const qx = Math.abs(x - cx) - (hw - r);
  const qy = Math.abs(y - cy) - (hh - r);
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - r;
}

/**
 * @param size  output px
 * @param opts.corner  background corner radius as a fraction of size (0 = square, for maskable/iOS)
 * @param opts.glyph   glyph scale (maskable icons keep it inside the 80% safe zone)
 */
function render(size, { corner, glyph }) {
  const SS = 4;
  const rgba = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          // normalised coordinates in [0, 1]
          const x = (px + (sx + 0.5) / SS) / size;
          const y = (py + (sy + 0.5) / SS) / size;
          const bg = corner > 0 ? sdRoundRect(x, y, 0.5, 0.5, 0.5, 0.5, corner) : -1;
          if (bg > 0) continue;
          let c = mix(NAVY_TOP, NAVY_BOTTOM, y);
          // Soft cyan glow behind the glyph
          const glow = Math.max(0, 1 - Math.hypot(x - 0.5, y - 0.5) / (0.45 * glyph));
          c = mix(c, CYAN, glow * glow * 0.18);
          // Dumbbell: bar + inner plates + outer plates (symmetric)
          const s = glyph;
          const u = (x - 0.5) / s + 0.5;
          const v = (y - 0.5) / s + 0.5;
          const d = Math.min(
            sdRoundRect(u, v, 0.5, 0.5, 0.26, 0.035, 0.035),
            sdRoundRect(u, v, 0.27, 0.5, 0.045, 0.2, 0.03),
            sdRoundRect(u, v, 0.73, 0.5, 0.045, 0.2, 0.03),
            sdRoundRect(u, v, 0.175, 0.5, 0.035, 0.13, 0.025),
            sdRoundRect(u, v, 0.825, 0.5, 0.035, 0.13, 0.025),
          );
          if (d <= 0) c = mix(CYAN, EMERALD, Math.min(1, Math.max(0, (u - 0.12) / 0.76)));
          r += c[0]; g += c[1]; b += c[2]; a += 255;
        }
      }
      const n = SS * SS;
      const i = (py * size + px) * 4;
      rgba[i] = Math.round(r / Math.max(a / 255, 1));
      rgba[i + 1] = Math.round(g / Math.max(a / 255, 1));
      rgba[i + 2] = Math.round(b / Math.max(a / 255, 1));
      rgba[i + 3] = Math.round(a / n);
    }
  }
  return encodePng(size, size, rgba);
}

// ── Minimal PNG encoder (RGBA, filter 0) ──
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePng(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const icons = [
  ["icon-192.png", 192, { corner: 0.22, glyph: 0.9 }],
  ["icon-512.png", 512, { corner: 0.22, glyph: 0.9 }],
  ["maskable-512.png", 512, { corner: 0, glyph: 0.66 }], // safe zone: inner 80%
  ["apple-touch-icon.png", 180, { corner: 0, glyph: 0.8 }], // iOS applies its own mask
];
for (const [name, size, opts] of icons) {
  writeFileSync(join(OUT, name), render(size, opts));
  console.log(`wrote public/icons/${name}`);
}
