// Генерирует процедурные PBR-текстуры (albedo + normal + roughness) для сцены
// Vinyl Deck. Никаких внешних ассетов и зависимостей: только встроенные модули
// Node. Запуск:
//   node scripts/generate-textures.mjs            # записать PNG в src/assets/textures
//   node scripts/generate-textures.mjs --check    # сверить файлы с генератором
//   node scripts/generate-textures.mjs --out DIR  # записать в другую папку
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_OUT = path.join(ROOT, 'src', 'assets', 'textures');
const TAU = Math.PI * 2;

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const outFlag = args.indexOf('--out');
const outDir = outFlag >= 0 && args[outFlag + 1] ? path.resolve(args[outFlag + 1]) : DEFAULT_OUT;

// ---------------------------------------------------------------------------
// Math & deterministic noise
// ---------------------------------------------------------------------------

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp01(value) {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function clamp(value, lo, hi) {
  return value < lo ? lo : value > hi ? hi : value;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function hash2(ix, iy, seed) {
  let h =
    Math.imul(ix | 0, 0x27d4eb2d) ^ Math.imul(iy | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Периодический value-noise: x,y в клетках, px/py — целые периоды. */
function valueNoise(x, y, px, py, seed) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = x - x0;
  const ty = y - y0;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const wx0 = ((x0 % px) + px) % px;
  const wx1 = (wx0 + 1) % px;
  const wy0 = ((y0 % py) + py) % py;
  const wy1 = (wy0 + 1) % py;
  const a = hash2(wx0, wy0, seed);
  const b = hash2(wx1, wy0, seed);
  const c = hash2(wx0, wy1, seed);
  const d = hash2(wx1, wy1, seed);
  return lerp(lerp(a, b, sx), lerp(c, d, sx), sy);
}

/** Тайлящийся fbm: u,v в [0,1), fx/fy — целые базовые частоты. */
function fbm(u, v, fx, fy, seed, octaves = 4, gain = 0.5) {
  let amp = 1;
  let sum = 0;
  let norm = 0;
  let x = fx;
  let y = fy;
  for (let o = 0; o < octaves; o += 1) {
    sum += amp * valueNoise(u * x, v * y, x, y, seed + o * 131);
    norm += amp;
    amp *= gain;
    x *= 2;
    y *= 2;
  }
  return sum / norm;
}

/** Тайлящаяся Worley-дистанция (F1). */
function worley(u, v, cells, seed) {
  const gx = u * cells;
  const gy = v * cells;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  let best = 9;
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      const cx = ix + dx;
      const cy = iy + dy;
      const wx = ((cx % cells) + cells) % cells;
      const wy = ((cy % cells) + cells) % cells;
      const px = cx + 0.12 + 0.76 * hash2(wx, wy, seed);
      const py = cy + 0.12 + 0.76 * hash2(wx, wy, seed + 17);
      const d = (px - gx) * (px - gx) + (py - gy) * (py - gy);
      if (d < best) {
        best = d;
      }
    }
  }
  return Math.sqrt(best);
}

function hex(color) {
  const value = Number.parseInt(color.replace('#', ''), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function mixColor(a, b, t) {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

function rampColor(palette, t) {
  const clamped = clamp01(t);
  return clamped < 0.5
    ? mixColor(palette.dark, palette.mid, clamped * 2)
    : mixColor(palette.mid, palette.light, (clamped - 0.5) * 2);
}

// ---------------------------------------------------------------------------
// PNG encoder (8-bit gray / RGB, filter 0)
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuffer = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function encodePng(width, height, channels, data) {
  const stride = width * channels;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(data.buffer, data.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = channels === 1 ? 0 : 2; // color type: gray / truecolor
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------
// Map conversion helpers
// ---------------------------------------------------------------------------

function clampByte(value) {
  return value < 0 ? 0 : value > 255 ? 255 : Math.round(value);
}

function heightToNormal(heightMap, width, height, strength, wrap = true) {
  const out = new Uint8Array(width * height * 3);
  const sample = (x, y) => {
    let sx = x;
    let sy = y;
    if (wrap) {
      sx = ((x % width) + width) % width;
      sy = ((y % height) + height) % height;
    } else {
      sx = clamp(x, 0, width - 1);
      sy = clamp(y, 0, height - 1);
    }
    return heightMap[sy * width + sx];
  };
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = (sample(x + 1, y) - sample(x - 1, y)) * 0.5 * strength;
      const dy = (sample(x, y + 1) - sample(x, y - 1)) * 0.5 * strength;
      const nx = -dx;
      const ny = dy;
      const nz = 1;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      const offset = (y * width + x) * 3;
      out[offset] = clampByte((nx * inv * 0.5 + 0.5) * 255);
      out[offset + 1] = clampByte((ny * inv * 0.5 + 0.5) * 255);
      out[offset + 2] = clampByte((nz * inv * 0.5 + 0.5) * 255);
    }
  }
  return out;
}

function roughnessToBytes(roughnessMap) {
  const out = new Uint8Array(roughnessMap.length);
  for (let i = 0; i < roughnessMap.length; i += 1) {
    out[i] = clampByte(clamp01(roughnessMap[i]) * 255);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------

function makeWoodSet(options) {
  const {
    id,
    width,
    height,
    palette,
    seed,
    rings,
    warp,
    planks = 0,
    pore = 0.5,
    contrast = 1,
    normalDetail = 1024,
    normalStrength = 3.4,
    baseRough = 0.52,
    gloss = 0.16,
    figure = 1,
  } = options;
  const albedo = new Uint8Array(width * height * 3);
  const heightMap = new Float32Array(width * height);
  const roughness = new Float32Array(width * height);
  const rng = mulberry32(seed ^ 0x51f15e);
  const plankTone = Array.from({ length: Math.max(planks, 1) }, () => rng());
  const plankShift = Array.from({ length: Math.max(planks, 1) }, () => rng());
  const plankJoint = Array.from({ length: Math.max(planks, 1) }, () => 0.12 + rng() * 0.76);
  const plankSeed = Array.from({ length: Math.max(planks, 1) }, () => Math.floor(rng() * 1e6));

  for (let y = 0; y < height; y += 1) {
    const v = (y + 0.5) / height;
    for (let x = 0; x < width; x += 1) {
      const u = (x + 0.5) / width;
      let pv = v;
      let pu = u;
      let seam = 0;
      let joint = 0;
      let toneOff = 0;
      let localSeed = seed;
      if (planks > 0) {
        const pf = v * planks;
        const pi = Math.min(planks - 1, Math.floor(pf));
        pv = pf - pi;
        pu = (u + plankShift[pi]) % 1;
        toneOff = (plankTone[pi] - 0.5) * 2;
        localSeed = seed + plankSeed[pi];
        const edgePx = Math.min(pv, 1 - pv) * (height / planks);
        seam = 1 - smoothstep(0, 3.2, edgePx);
        const jraw = Math.abs(pu - plankJoint[pi]);
        const jdist = Math.min(jraw, 1 - jraw) * width;
        joint = 1 - smoothstep(0, 2.4, jdist);
      }

      const w1 = fbm(u, v, 2, 3, localSeed + 11, 4) - 0.5;
      const w2 = fbm(u, v, 5, 4, localSeed + 23, 3) - 0.5;
      const swirl = Math.sin((u * 2 + 0.22 * Math.sin(v * TAU)) * TAU + w1 * 4);
      const phase =
        pv * rings + w1 * warp + w2 * warp * 0.45 + swirl * (planks > 0 ? 0.25 : 0.85 * figure);
      const band = 0.5 + 0.5 * Math.sin(phase * TAU);
      const line = Math.pow(0.5 + 0.5 * Math.cos(phase * TAU + 0.55), 5);
      const fine = 0.5 + 0.5 * Math.sin(phase * TAU * 3.7 + w2 * 5 + pv * 13);
      const fibre = fbm(pu, pv, 3, 128, localSeed + 37, 3);
      const poreNoise = valueNoise(pu * 128, pv * 448, 128, 448, localSeed + 41);
      const poreMask = smoothstep(0.62, 0.9, poreNoise);
      const tone = fbm(u, v, 2, 2, localSeed + 51, 3);
      const tint = fbm(u, v, 3, 2, localSeed + 61, 2) - 0.5;

      let t =
        0.54 +
        (band - 0.5) * 0.34 +
        (fine - 0.5) * 0.14 * figure +
        (tone - 0.5) * 0.5 +
        (fibre - 0.5) * 0.5 +
        w2 * 0.28 -
        line * 0.42 * contrast -
        poreMask * 0.52 * pore +
        toneOff * 0.16;
      t = clamp01(t);
      const color = rampColor(palette, t);
      const warm = tint * 10;
      const darken = 1 - seam * 0.62 - joint * 0.55 - poreMask * pore * 0.35;
      const offset = (y * width + x) * 3;
      albedo[offset] = clampByte((color[0] + warm) * darken);
      albedo[offset + 1] = clampByte((color[1] + warm * 0.45) * darken);
      albedo[offset + 2] = clampByte((color[2] + warm * 0.15) * darken);

      heightMap[y * width + x] =
        0.52 +
        (fibre - 0.5) * 0.5 +
        (band - 0.5) * 0.2 +
        (tone - 0.5) * 0.12 -
        line * 0.34 * contrast -
        poreMask * 0.62 * pore -
        seam * 0.5 -
        joint * 0.42;

      roughness[y * width + x] = clamp(
        baseRough +
          (fibre - 0.5) * 0.14 +
          poreMask * 0.24 * pore +
          (tone - 0.5) * gloss -
          band * 0.05 +
          seam * 0.3 +
          joint * 0.25,
        0.2,
        0.9,
      );
    }
  }

  return {
    id,
    albedo: { width, height, channels: 3, data: albedo },
    normal: buildDetailNormal(heightMap, width, height, normalDetail, normalStrength),
    roughness: buildDetailRoughness(roughness, width, height, normalDetail),
  };
}

/** Box-фильтр карты высот до квадрата detail×detail. */
function downsampleFloat(heightMap, width, height, detail) {
  const sx = width / detail;
  const sy = height / detail;
  const scaled = new Float32Array(detail * detail);
  for (let y = 0; y < detail; y += 1) {
    for (let x = 0; x < detail; x += 1) {
      // Box-фильтр по области, чтобы нормали не рябили на уменьшенной карте.
      let sum = 0;
      let count = 0;
      const x0 = Math.floor(x * sx);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
      const y0 = Math.floor(y * sy);
      const y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
      for (let yy = y0; yy < y1; yy += 1) {
        for (let xx = x0; xx < x1; xx += 1) {
          sum += heightMap[Math.min(height - 1, yy) * width + Math.min(width - 1, xx)];
          count += 1;
        }
      }
      scaled[y * detail + x] = sum / count;
    }
  }
  return scaled;
}

function buildDetailNormal(heightMap, width, height, detail, strength) {
  const scaled =
    detail === width && detail === height
      ? heightMap
      : downsampleFloat(heightMap, width, height, detail);
  const data = heightToNormal(scaled, detail, detail, strength, true);
  return { width: detail, height: detail, channels: 3, data };
}

function buildDetailRoughness(roughness, width, height, detail) {
  const sx = width / detail;
  const sy = height / detail;
  const out = new Uint8Array(detail * detail);
  for (let y = 0; y < detail; y += 1) {
    for (let x = 0; x < detail; x += 1) {
      let sum = 0;
      let count = 0;
      const x0 = Math.floor(x * sx);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
      const y0 = Math.floor(y * sy);
      const y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
      for (let yy = y0; yy < y1; yy += 1) {
        for (let xx = x0; xx < x1; xx += 1) {
          sum += roughness[Math.min(height - 1, yy) * width + Math.min(width - 1, xx)];
          count += 1;
        }
      }
      out[y * detail + x] = clampByte((sum / count) * 255);
    }
  }
  return { width: detail, height: detail, channels: 1, data: out };
}

function makeBrushedMetal(id, size, seed) {
  const rng = mulberry32(seed ^ 0x77aa11);
  const rows = Array.from({ length: size }, () => []);
  for (let i = 0; i < 150; i += 1) {
    const y = Math.floor(rng() * size);
    rows[y].push({
      x0: rng() * size,
      len: size * (0.02 + rng() * 0.3),
      strength: (rng() < 0.28 ? -1 : 1) * (0.2 + rng() * 0.8),
      width: rng() < 0.86 ? 1 : 2,
    });
  }
  const albedo = new Uint8Array(size * size * 3);
  const heightMap = new Float32Array(size * size);
  const roughness = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) {
    const row = rows[y];
    for (let x = 0; x < size; x += 1) {
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      const streak = fbm(u, v, 2, 512, seed + 1, 3);
      const broad = fbm(u, v, 1, 64, seed + 5, 2);
      const cloud = fbm(u, v, 3, 3, seed + 9, 2);
      let scratch = 0;
      for (const item of row) {
        let dx = x - item.x0;
        if (dx < 0) {
          dx += size;
        }
        if (dx < item.len) {
          const fade = Math.min(1, dx / 5, (item.len - dx) / 5);
          scratch += item.strength * fade * (item.width === 2 ? 0.7 : 1);
        }
      }
      const value =
        202 +
        (streak - 0.5) * 22 +
        (broad - 0.5) * 10 +
        (cloud - 0.5) * 6 -
        Math.max(0, scratch) * 24 +
        Math.min(0, scratch) * 10;
      const offset = (y * size + x) * 3;
      albedo[offset] = clampByte(value - 2);
      albedo[offset + 1] = clampByte(value);
      albedo[offset + 2] = clampByte(value + 4);
      heightMap[y * size + x] = 0.5 + (streak - 0.5) * 0.5 + (broad - 0.5) * 0.28 - scratch * 0.34;
      roughness[y * size + x] = clamp(
        0.32 +
          (streak - 0.5) * 0.16 +
          (broad - 0.5) * 0.1 +
          (cloud - 0.5) * 0.07 +
          Math.abs(scratch) * 0.12,
        0.15,
        0.62,
      );
    }
  }
  return {
    id,
    albedo: { width: size, height: size, channels: 3, data: albedo },
    normal: {
      width: size,
      height: size,
      channels: 3,
      data: heightToNormal(heightMap, size, size, 2.2),
    },
    roughness: { width: size, height: size, channels: 1, data: roughnessToBytes(roughness) },
  };
}

function makeAnodizedMetal(id, size, seed, options = {}) {
  const { grain = 240, baseRough = 0.46, wear = 1, normalStrength = 1.1 } = options;
  const albedo = new Uint8Array(size * size * 3);
  const heightMap = new Float32Array(size * size);
  const roughness = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x += 1) {
      const u = (x + 0.5) / size;
      const g1 = fbm(u, v, grain, grain, seed + 1, 2);
      const g2 = fbm(u, v, 32, 32, seed + 2, 3);
      const cloud = fbm(u, v, 2, 2, seed + 3, 3);
      const smudge = fbm(u, v, 2, 14, seed + 5, 2);
      const value =
        200 + (g1 - 0.5) * 20 + (g2 - 0.5) * 12 + (cloud - 0.5) * 14 * wear + (smudge - 0.5) * 7;
      const offset = (y * size + x) * 3;
      albedo[offset] = clampByte(value - 2);
      albedo[offset + 1] = clampByte(value);
      albedo[offset + 2] = clampByte(value + 3);
      heightMap[y * size + x] = 0.5 + (g1 - 0.5) * 0.7 + (g2 - 0.5) * 0.3;
      roughness[y * size + x] = clamp(
        baseRough + (g1 - 0.5) * 0.14 + (cloud - 0.5) * 0.16 * wear + (smudge - 0.5) * 0.1,
        0.2,
        0.82,
      );
    }
  }
  // Нормали микрошероховатости храним в 512²: при 1024² PNG раздувает бандл,
  // а визуально разницы на анодированном зерне нет.
  const detail = Math.min(512, size);
  const scaled = downsampleFloat(heightMap, size, size, detail);
  return {
    id,
    albedo: { width: size, height: size, channels: 3, data: albedo },
    normal: {
      width: detail,
      height: detail,
      channels: 3,
      data: heightToNormal(scaled, detail, detail, normalStrength),
    },
    roughness: { width: size, height: size, channels: 1, data: roughnessToBytes(roughness) },
  };
}

function makeHammertone(id, size, seed) {
  const albedo = new Uint8Array(size * size * 3);
  const heightMap = new Float32Array(size * size);
  const roughness = new Float32Array(size * size);
  const cells = 26;
  for (let y = 0; y < size; y += 1) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x += 1) {
      const u = (x + 0.5) / size;
      const dimple = worley(u, v, cells, seed + 3);
      const dimpleSmall = worley(u, v, cells * 2, seed + 7);
      const fine = fbm(u, v, 200, 200, seed + 11, 2);
      const cloud = fbm(u, v, 3, 3, seed + 13, 3);
      const height =
        0.55 - Math.pow(dimple, 1.35) * 0.85 + (dimpleSmall - 0.42) * 0.16 + (fine - 0.5) * 0.12;
      heightMap[y * size + x] = height;
      const value = 194 + (dimple - 0.45) * 46 + (fine - 0.5) * 10 + (cloud - 0.5) * 10;
      const offset = (y * size + x) * 3;
      albedo[offset] = clampByte(value - 2);
      albedo[offset + 1] = clampByte(value);
      albedo[offset + 2] = clampByte(value + 2);
      roughness[y * size + x] = clamp(
        0.58 + (dimple - 0.45) * 0.2 + (fine - 0.5) * 0.08 + (cloud - 0.5) * 0.1,
        0.35,
        0.85,
      );
    }
  }
  const detail = Math.min(512, size);
  const scaled = downsampleFloat(heightMap, size, size, detail);
  return {
    id,
    albedo: { width: size, height: size, channels: 3, data: albedo },
    normal: {
      width: detail,
      height: detail,
      channels: 3,
      data: heightToNormal(scaled, detail, detail, 3.4),
    },
    roughness: { width: size, height: size, channels: 1, data: roughnessToBytes(roughness) },
  };
}

function addFibres(heightMap, size, seed, count, minLen, maxLen, amount) {
  const rng = mulberry32(seed);
  for (let n = 0; n < count; n += 1) {
    const x0 = rng() * size;
    const y0 = rng() * size;
    const angle = rng() * TAU;
    const len = minLen + rng() * (maxLen - minLen);
    const value = (rng() - 0.5) * 2 * amount;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    for (let step = 0; step < len; step += 0.5) {
      const x = Math.floor(x0 + dx * step);
      const y = Math.floor(y0 + dy * step);
      const wx = ((x % size) + size) % size;
      const wy = ((y % size) + size) % size;
      const taper = Math.sin((step / len) * Math.PI);
      heightMap[wy * size + wx] += value * taper;
    }
  }
}

function makeGrainSet(id, size, seed, options) {
  const {
    base = 205,
    albedoVar = 8,
    roughBase = 0.5,
    roughVar = 0.1,
    fx = 180,
    fy = 180,
    layerFx = 24,
    layerFy = 24,
    layerAmount = 0.35,
    normalStrength = 1.0,
    pits = 0,
    fibres = 0,
    fibreLen = [4, 16],
    fibreAmount = 0.6,
    cloudAmount = 8,
  } = options;
  const albedo = new Uint8Array(size * size * 3);
  const heightMap = new Float32Array(size * size);
  const roughness = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x += 1) {
      const u = (x + 0.5) / size;
      const fine = fbm(u, v, fx, fy, seed + 1, 2);
      const layer = fbm(u, v, layerFx, layerFy, seed + 3, 3);
      const cloud = fbm(u, v, 3, 3, seed + 5, 3);
      let pit = 0;
      if (pits > 0) {
        const raw = valueNoise(u * fx, v * fy, fx, fy, seed + 9);
        pit = smoothstep(0.78, 0.94, raw) * pits;
      }
      let height = 0.5 + (fine - 0.5) * 0.6 + (layer - 0.5) * 0.7 * layerAmount - pit * 0.7;
      const value = base + (fine - 0.5) * albedoVar + (cloud - 0.5) * cloudAmount - pit * 22;
      const offset = (y * size + x) * 3;
      albedo[offset] = clampByte(value);
      albedo[offset + 1] = clampByte(value);
      albedo[offset + 2] = clampByte(value);
      heightMap[y * size + x] = height;
      roughness[y * size + x] = clamp(
        roughBase + (fine - 0.5) * roughVar + (cloud - 0.5) * roughVar * 0.8 + pit * 0.2,
        0.05,
        0.98,
      );
    }
  }
  if (fibres > 0) {
    addFibres(heightMap, size, seed + 31, fibres, fibreLen[0], fibreLen[1], fibreAmount);
    // Ворсинки влияют и на альбедо: светлее/темнее окружающего фона.
    for (let i = 0; i < heightMap.length; i += 1) {
      const delta = (heightMap[i] - 0.5) * 18;
      const baseValue = albedo[i * 3];
      albedo[i * 3] = clampByte(baseValue + delta);
      albedo[i * 3 + 1] = clampByte(baseValue + delta);
      albedo[i * 3 + 2] = clampByte(baseValue + delta);
      roughness[i] = clamp(roughness[i] + Math.abs(delta) * 0.004, 0.05, 0.98);
    }
  }
  const detail = Math.min(512, size);
  const scaled = downsampleFloat(heightMap, size, size, detail);
  return {
    id,
    albedo: { width: size, height: size, channels: 3, data: albedo },
    normal: {
      width: detail,
      height: detail,
      channels: 3,
      data: heightToNormal(scaled, detail, detail, normalStrength),
    },
    roughness: { width: size, height: size, channels: 1, data: roughnessToBytes(roughness) },
  };
}

function makeVinyl(size, seed) {
  const albedo = new Uint8Array(size * size * 3);
  const heightMap = new Float32Array(size * size);
  const roughness = new Float32Array(size * size);
  const rng = mulberry32(seed ^ 0x33d1);
  const half = size / 2;
  const grooves = 252;
  const labelRadius = 0.32;
  const leadOutInner = 0.345;
  const leadOutOuter = 0.362;
  const tracks = [
    [0.38, 0.5],
    [0.516, 0.632],
    [0.648, 0.762],
    [0.778, 0.9],
  ];
  const leadInInner = 0.916;
  const leadInOuter = 0.976;
  const twoPi = TAU;

  const dust = [];
  for (let i = 0; i < 1500; i += 1) {
    const angle = rng() * twoPi;
    const radius = Math.sqrt(rng()) * 0.98;
    dust.push({
      x: Math.floor((0.5 + Math.cos(angle) * radius * 0.5) * size),
      y: Math.floor((0.5 + Math.sin(angle) * radius * 0.5) * size),
      r2: rng() < 0.75 ? 0 : 1,
      tone: 60 + rng() * 110,
      rough: 0.7 + rng() * 0.2,
    });
  }
  const scratch = new Float32Array(size * size);
  for (let i = 0; i < 16; i += 1) {
    let x = rng() * size;
    let y = rng() * size;
    const angle = rng() * twoPi;
    const len = 30 + rng() * size * 0.18;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    for (let step = 0; step < len; step += 0.5) {
      const px = Math.floor(x + dx * step);
      const py = Math.floor(y + dy * step);
      if (px >= 0 && py >= 0 && px < size && py < size) {
        scratch[py * size + px] = Math.max(
          scratch[py * size + px],
          Math.sin((step / len) * Math.PI),
        );
      }
    }
  }

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const nx = (x + 0.5 - half) / half;
      const ny = (y + 0.5 - half) / half;
      const r = Math.hypot(nx, ny);
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      const band = fbm(u, v, 7, 7, seed + 3, 4);
      const sheen = fbm(u, v, 3, 3, seed + 9, 3);

      let inTrack = false;
      let edgeDist = 1;
      for (const [inner, outer] of tracks) {
        if (r >= inner && r <= outer) {
          inTrack = true;
          edgeDist = Math.min(r - inner, outer - r);
        }
      }

      let albedoValue = 8 + (band - 0.5) * 5 + (sheen - 0.5) * 4;
      let height = 0.42 + (band - 0.5) * 0.05;
      let rough = 0.16 + (band - 0.5) * 0.05 + (sheen - 0.5) * 0.05;

      if (inTrack) {
        const wobble = (fbm(u, v, 4, 4, seed + 17, 2) - 0.5) * 0.006;
        const phase = (r + wobble) * grooves * twoPi;
        const wave = 0.5 + 0.5 * Math.sin(phase);
        const fineWave = 0.5 + 0.5 * Math.sin(phase * 2.03 + 0.4);
        const louder = smoothstep(0.5, 0.82, fbm(u, v, 5, 5, seed + 23, 3));
        const edgeFade = smoothstep(0, 0.006, edgeDist);
        albedoValue =
          9 +
          (band - 0.5) * 11 +
          (sheen - 0.5) * 7 +
          (wave - 0.5) * 13 * (0.65 + louder * 0.6) +
          (fineWave - 0.5) * 4;
        height = 0.42 + (wave - 0.5) * 0.42 + (fineWave - 0.5) * 0.1 + (band - 0.5) * 0.08;
        height = lerp(0.42 + (band - 0.5) * 0.05, height, edgeFade);
        albedoValue = lerp(9 + (band - 0.5) * 5, albedoValue, edgeFade);
        rough = lerp(
          0.2 + (band - 0.5) * 0.05,
          0.33 + (wave - 0.5) * 0.1 + (band - 0.5) * 0.12 + (sheen - 0.5) * 0.1,
          edgeFade,
        );
      } else if (r >= leadInInner && r <= leadInOuter) {
        const t = (r - leadInInner) / (leadInOuter - leadInInner);
        albedoValue = 9 + (band - 0.5) * 6 + Math.sin(t * Math.PI) * 2;
        height = 0.42 + Math.sin(t * Math.PI) * 0.05;
        rough = 0.2 + (band - 0.5) * 0.06;
      } else if (r >= leadOutInner && r <= leadOutOuter) {
        albedoValue = 8 + (band - 0.5) * 5;
        height = 0.42 + (band - 0.5) * 0.04;
        rough = 0.17 + (band - 0.5) * 0.04;
      } else if (r > leadInOuter) {
        // Внешний рант пластинки с фаской.
        const bevel = smoothstep(leadInOuter, 0.994, r);
        albedoValue = 11 + (band - 0.5) * 6 + bevel * 10;
        height = 0.42 + (band - 0.5) * 0.05 + Math.pow(bevel, 2.5) * 0.4;
        rough = 0.18 + (band - 0.5) * 0.05;
      } else if (r < labelRadius) {
        albedoValue = 7 + (band - 0.5) * 4;
        height = 0.4 + (band - 0.5) * 0.04;
        rough = 0.24;
      }

      const sc = scratch[y * size + x];
      if (sc > 0) {
        albedoValue += sc * 34;
        height -= sc * 0.12;
        rough += sc * 0.16;
      }

      const offset = (y * size + x) * 3;
      albedo[offset] = clampByte(albedoValue * 0.94);
      albedo[offset + 1] = clampByte(albedoValue * 0.97);
      albedo[offset + 2] = clampByte(albedoValue * 1.06 + 1);
      heightMap[y * size + x] = height;
      roughness[y * size + x] = clamp(rough, 0.08, 0.95);
    }
  }

  for (const speck of dust) {
    const radius = speck.r2;
    const x0 = Math.max(0, speck.x - radius);
    const x1 = Math.min(size - 1, speck.x + radius);
    const y0 = Math.max(0, speck.y - radius);
    const y1 = Math.min(size - 1, speck.y + radius);
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const index = y * size + x;
        const offset = index * 3;
        albedo[offset] = clampByte(lerp(albedo[offset], speck.tone, 0.7));
        albedo[offset + 1] = clampByte(lerp(albedo[offset + 1], speck.tone, 0.7));
        albedo[offset + 2] = clampByte(lerp(albedo[offset + 2], speck.tone, 0.7));
        roughness[index] = clamp(lerp(roughness[index], speck.rough, 0.8), 0.08, 0.95);
        heightMap[index] += 0.12;
      }
    }
  }

  return {
    id: 'vinyl',
    albedo: { width: size, height: size, channels: 3, data: albedo },
    normal: {
      width: size,
      height: size,
      channels: 3,
      data: heightToNormal(heightMap, size, size, 2.6, false),
    },
    roughness: { width: size, height: size, channels: 1, data: roughnessToBytes(roughness) },
  };
}

// ---------------------------------------------------------------------------
// Texture catalogue
// ---------------------------------------------------------------------------

function buildAll() {
  return [
    makeWoodSet({
      id: 'walnut',
      width: 2048,
      height: 1024,
      seed: 0x9a1,
      rings: 7,
      warp: 2.4,
      pore: 0.55,
      contrast: 1,
      normalDetail: 512,
      normalStrength: 4.2,
      baseRough: 0.48,
      gloss: 0.16,
      palette: {
        dark: hex('#1c0f08'),
        mid: hex('#4a2a16'),
        light: hex('#8a5a34'),
      },
    }),
    makeWoodSet({
      id: 'oak',
      width: 2048,
      height: 1024,
      seed: 0x71c,
      rings: 8,
      warp: 2.8,
      pore: 1.05,
      contrast: 1.15,
      normalDetail: 512,
      normalStrength: 4.6,
      baseRough: 0.5,
      gloss: 0.14,
      palette: {
        dark: hex('#6b4526'),
        mid: hex('#b98a55'),
        light: hex('#e8c894'),
      },
    }),
    makeWoodSet({
      id: 'table',
      width: 2048,
      height: 2048,
      seed: 0x7ab1e,
      rings: 5,
      warp: 2.1,
      planks: 4,
      pore: 0.5,
      contrast: 1.05,
      normalDetail: 512,
      normalStrength: 3.8,
      baseRough: 0.42,
      gloss: 0.24,
      palette: {
        dark: hex('#120b07'),
        mid: hex('#2c1c12'),
        light: hex('#5a3b25'),
      },
    }),
    makeBrushedMetal('aluminum', 1024, 0x51a7),
    makeAnodizedMetal('anodized-dark', 1024, 0x2d4a, {
      grain: 230,
      baseRough: 0.44,
      wear: 1,
      normalStrength: 1.1,
    }),
    makeAnodizedMetal('anodized-black', 1024, 0x0b1a, {
      grain: 200,
      baseRough: 0.5,
      wear: 0.9,
      normalStrength: 1.25,
    }),
    makeHammertone('hammertone', 1024, 0xba11),
    makeGrainSet('plastic', 1024, 0x91a2, {
      base: 212,
      albedoVar: 10,
      roughBase: 0.42,
      roughVar: 0.08,
      fx: 190,
      fy: 190,
      layerFx: 26,
      layerFy: 26,
      layerAmount: 0.55,
      normalStrength: 1.5,
      cloudAmount: 9,
    }),
    makeGrainSet('rubber', 512, 0x7b3c, {
      base: 146,
      albedoVar: 18,
      roughBase: 0.86,
      roughVar: 0.08,
      fx: 110,
      fy: 110,
      layerFx: 14,
      layerFy: 14,
      layerAmount: 0.5,
      normalStrength: 2.4,
      pits: 1,
      cloudAmount: 10,
    }),
    makeGrainSet('felt', 512, 0xfe17, {
      base: 150,
      albedoVar: 26,
      roughBase: 0.95,
      roughVar: 0.04,
      fx: 160,
      fy: 160,
      layerFx: 10,
      layerFy: 10,
      layerAmount: 0.35,
      normalStrength: 2.8,
      fibres: 1500,
      fibreLen: [5, 24],
      fibreAmount: 0.75,
      cloudAmount: 14,
    }),
    makeVinyl(2048, 0x33d1),
    makeGrainSet('paper', 512, 0x9a9e, {
      base: 224,
      albedoVar: 10,
      roughBase: 0.78,
      roughVar: 0.06,
      fx: 150,
      fy: 150,
      layerFx: 14,
      layerFy: 14,
      layerAmount: 0.35,
      normalStrength: 1.1,
      fibres: 650,
      fibreLen: [4, 16],
      fibreAmount: 0.45,
      cloudAmount: 6,
    }),
  ];
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

function main() {
  fs.mkdirSync(outDir, { recursive: true });
  let totalBytes = 0;
  let problems = 0;
  for (const set of buildAll()) {
    for (const kind of ['albedo', 'normal', 'roughness']) {
      const map = set[kind];
      const bytes = encodePng(map.width, map.height, map.channels, map.data);
      const file = path.join(outDir, `${set.id}_${kind}.png`);
      totalBytes += bytes.length;
      if (checkOnly) {
        const current = fs.existsSync(file) ? fs.readFileSync(file) : null;
        if (!current || !current.equals(bytes)) {
          problems += 1;
          console.error(
            `${current ? 'устарел' : 'отсутствует'}: ${path.relative(ROOT, file)} (${(bytes.length / 1024).toFixed(0)} КБ)`,
          );
        }
      } else {
        fs.writeFileSync(file, bytes);
        console.log(
          `${set.id}_${kind}.png`.padEnd(28),
          `${map.width}×${map.height}`.padEnd(10),
          `${(bytes.length / 1024).toFixed(0)} КБ`,
        );
      }
    }
  }
  const megabytes = (totalBytes / (1024 * 1024)).toFixed(1);
  if (checkOnly) {
    if (problems > 0) {
      console.error(
        `Текстуры не соответствуют генератору: ${problems} файл(ов). Запустите: npm run textures:generate`,
      );
      process.exit(1);
    }
    console.log(`Текстуры актуальны: ${megabytes} МБ.`);
  } else {
    console.log(`Готово: ${megabytes} МБ в ${path.relative(ROOT, outDir) || outDir}.`);
  }
}

main();
