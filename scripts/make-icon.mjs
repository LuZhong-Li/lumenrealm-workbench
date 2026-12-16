// 生成 scripts/lumenrealm.ico（256x256，内嵌 PNG），用于桌面快捷方式图标。无第三方依赖。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const SIZE = 256;
const SS = 4; // 4x4 超采样抗锯齿

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

/** 圆角矩形的有符号距离（负值在内部） */
function roundedRectSdf(px, py, hw, hh, r) {
  const qx = Math.abs(px) - (hw - r);
  const qy = Math.abs(py) - (hh - r);
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return outside + inside - r;
}

/** 三角形（play 图标）覆盖判断：重心坐标 */
function insideTriangle(px, py, a, b, c) {
  const d1 = (px - b[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (py - b[1]);
  const d2 = (px - c[0]) * (b[1] - c[1]) - (b[0] - c[0]) * (py - c[1]);
  const d3 = (px - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (py - a[1]);
  const neg = d1 < 0 || d2 < 0 || d3 < 0;
  const pos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(neg && pos);
}

function lerp(a, b, t) {
  return Math.round(a + (b - a) * t);
}

const rgba = Buffer.alloc(SIZE * SIZE * 4);
const half = SIZE / 2;
const margin = 8;
const hw = half - margin;
const hh = half - margin;
const radius = 54;
const triA = [98, 68];
const triB = [98, 188];
const triC = [190, 128];

for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    let r = 0;
    let g = 0;
    let b = 0;
    let a = 0;
    for (let sy = 0; sy < SS; sy++) {
      for (let sx = 0; sx < SS; sx++) {
        const px = x + (sx + 0.5) / SS;
        const py = y + (sy + 0.5) / SS;
        const d = roundedRectSdf(px - half, py - half, hw, hh, radius);
        const shape = d <= 0 ? 1 : 0;
        if (!shape) continue;
        const t = Math.min(1, Math.max(0, (px + py) / (2 * SIZE)));
        let cr = lerp(0x4f, 0xa0, t);
        let cg = lerp(0x7c, 0x5c, t);
        let cb = lerp(0xff, 0xff, t);
        // 右上角高光
        const hx = px - SIZE * 0.72;
        const hy = py - SIZE * 0.26;
        const hl = Math.max(0, 1 - Math.hypot(hx, hy) / 110) * 0.22;
        cr = Math.round(cr + (255 - cr) * hl);
        cg = Math.round(cg + (255 - cg) * hl);
        cb = Math.round(cb + (255 - cb) * hl);
        if (insideTriangle(px, py, triA, triB, triC)) {
          const k = 0.94;
          cr = Math.round(cr + (255 - cr) * k);
          cg = Math.round(cg + (255 - cg) * k);
          cb = Math.round(cb + (255 - cb) * k);
        }
        r += cr;
        g += cg;
        b += cb;
        a += 255;
      }
    }
    const n = SS * SS;
    const idx = (y * SIZE + x) * 4;
    rgba[idx] = Math.round(r / n);
    rgba[idx + 1] = Math.round(g / n);
    rgba[idx + 2] = Math.round(b / n);
    rgba[idx + 3] = Math.round(a / n);
  }
}

// RGBA PNG
const stride = SIZE * 4 + 1;
const raw = Buffer.alloc(stride * SIZE);
for (let y = 0; y < SIZE; y++) {
  raw[y * stride] = 0;
  rgba.copy(raw, y * stride + 1, y * SIZE * 4, (y + 1) * SIZE * 4);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8;
ihdr[9] = 6; // RGBA
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);

// ICO：单个 256x256 PNG 图像（宽高字节写 0 表示 256）
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(1, 4);
const entry = Buffer.alloc(16);
entry[0] = 0;
entry[1] = 0;
entry[2] = 0;
entry[3] = 0;
entry.writeUInt16LE(1, 4);
entry.writeUInt16LE(32, 6);
entry.writeUInt32LE(png.length, 8);
entry.writeUInt32LE(22, 12);

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), 'lumenrealm.ico');
fs.writeFileSync(out, Buffer.concat([header, entry, png]));
console.log(`已生成 ${out}（${header.length + entry.length + png.length} 字节）`);
