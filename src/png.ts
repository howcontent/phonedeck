import zlib from 'node:zlib';

/**
 * Tiny dependency-free PNG renderer for the home-screen icon
 * (a 2×2 grid of colourful keys on a dark tile).
 */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function encodePng(width: number, height: number, rgba: Uint8Array): Buffer {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0; // filter: none
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const hex = (h: string): [number, number, number] => [
  parseInt(h.slice(1, 3), 16),
  parseInt(h.slice(3, 5), 16),
  parseInt(h.slice(5, 7), 16),
];

/** Signed distance from (px,py) to a rounded rectangle centred at (cx,cy). */
function sdRoundRect(px: number, py: number, cx: number, cy: number, hw: number, hh: number, r: number): number {
  const qx = Math.abs(px - cx) - (hw - r);
  const qy = Math.abs(py - cy) - (hh - r);
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - r;
}

const cache = new Map<number, Buffer>();

export function renderIcon(size: number): Buffer {
  const hit = cache.get(size);
  if (hit) return hit;

  const px = new Uint8Array(size * size * 4);
  const top = hex('#1f2937');
  const bottom = hex('#0b0f19');
  const colors = ['#fb923c', '#38bdf8', '#4ade80', '#a78bfa'].map(hex);

  const region = size * 0.6;
  const gap = size * 0.06;
  const tile = (region - gap) / 2;
  const radius = tile * 0.24;
  const origin = (size - region) / 2;
  const centers = [
    [origin + tile / 2, origin + tile / 2],
    [origin + tile * 1.5 + gap, origin + tile / 2],
    [origin + tile / 2, origin + tile * 1.5 + gap],
    [origin + tile * 1.5 + gap, origin + tile * 1.5 + gap],
  ];

  for (let y = 0; y < size; y++) {
    const t = y / (size - 1);
    const bg = top.map((c, i) => c + (bottom[i] - c) * t);
    for (let x = 0; x < size; x++) {
      let [r, g, b] = bg;
      for (let i = 0; i < 4; i++) {
        const d = sdRoundRect(x + 0.5, y + 0.5, centers[i][0], centers[i][1], tile / 2, tile / 2, radius);
        const a = Math.min(1, Math.max(0, 0.5 - d));
        if (a > 0) {
          // subtle top highlight on each key
          const shade = 1 + 0.12 * (1 - (y - (centers[i][1] - tile / 2)) / tile);
          const [cr, cg, cb] = colors[i].map((c) => Math.min(255, c * shade));
          r = r + (cr - r) * a;
          g = g + (cg - g) * a;
          b = b + (cb - b) * a;
        }
      }
      const o = (y * size + x) * 4;
      px[o] = r;
      px[o + 1] = g;
      px[o + 2] = b;
      px[o + 3] = 255;
    }
  }

  const png = encodePng(size, size, px);
  cache.set(size, png);
  return png;
}
