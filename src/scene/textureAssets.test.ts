// @vitest-environment node
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

const TEXTURE_DIR = fileURLToPath(new URL('../assets/textures', import.meta.url));

/** Ожидаемые размеры albedo для каждого набора; normal/roughness — квадратные. */
const ALBEDO_SIZES: Record<string, [number, number]> = {
  walnut: [2048, 1024],
  oak: [2048, 1024],
  table: [2048, 2048],
  aluminum: [1024, 1024],
  'anodized-dark': [1024, 1024],
  'anodized-black': [1024, 1024],
  hammertone: [1024, 1024],
  plastic: [1024, 1024],
  rubber: [512, 512],
  felt: [512, 512],
  vinyl: [2048, 2048],
  paper: [512, 512],
};

interface DecodedPng {
  width: number;
  height: number;
  channels: 1 | 3;
  pixels: Uint8Array;
}

function decodePng(buffer: Buffer): DecodedPng {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  expect(buffer.subarray(0, 8).equals(signature)).toBe(true);
  let offset = 8;
  let width = 0;
  let height = 0;
  let channels: 1 | 3 = 3;
  const idat: Buffer[] = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      expect(data[8]).toBe(8);
      const colorType = data[9];
      expect([0, 2]).toContain(colorType);
      channels = colorType === 0 ? 1 : 3;
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  expect(width).toBeGreaterThan(0);
  expect(height).toBeGreaterThan(0);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const pixels = new Uint8Array(width * height * channels);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    expect(raw[rowStart]).toBe(0);
    pixels.set(raw.subarray(rowStart + 1, rowStart + 1 + stride), y * stride);
  }
  return { width, height, channels, pixels };
}

function channelStats(
  png: DecodedPng,
  channel: number,
): { mean: number; std: number; range: number } {
  const { pixels, channels, width, height } = png;
  const count = width * height;
  let sum = 0;
  let min = 255;
  let max = 0;
  for (let i = 0; i < count; i += 1) {
    const value = pixels[i * channels + channel] ?? 0;
    sum += value;
    if (value < min) {
      min = value;
    }
    if (value > max) {
      max = value;
    }
  }
  const mean = sum / count;
  let variance = 0;
  for (let i = 0; i < count; i += 1) {
    const delta = (pixels[i * channels + channel] ?? 0) - mean;
    variance += delta * delta;
  }
  return { mean, std: Math.sqrt(variance / count), range: max - min };
}

function readMap(id: string, kind: 'albedo' | 'normal' | 'roughness'): DecodedPng {
  const file = path.join(TEXTURE_DIR, `${id}_${kind}.png`);
  return decodePng(readFileSync(file));
}

describe('procedural texture library', () => {
  it('contains exactly the declared map set', () => {
    const files = readdirSync(TEXTURE_DIR)
      .filter((name) => name.endsWith('.png'))
      .sort();
    const expected = Object.keys(ALBEDO_SIZES)
      .flatMap((id) => ['albedo', 'normal', 'roughness'].map((kind) => `${id}_${kind}.png`))
      .sort();
    expect(files).toEqual(expected);
  });

  it('keeps the generated assets within the size budget', () => {
    let total = 0;
    for (const id of Object.keys(ALBEDO_SIZES)) {
      for (const kind of ['albedo', 'normal', 'roughness'] as const) {
        const file = path.join(TEXTURE_DIR, `${id}_${kind}.png`);
        const size = statSync(file).size;
        expect(size).toBeLessThan(8 * 1024 * 1024);
        total += size;
      }
    }
    expect(total).toBeLessThan(26 * 1024 * 1024);
  });

  for (const [id, size] of Object.entries(ALBEDO_SIZES)) {
    it(`${id}: maps have valid dimensions and real detail`, () => {
      const albedo = readMap(id, 'albedo');
      const normal = readMap(id, 'normal');
      const roughness = readMap(id, 'roughness');

      expect([albedo.width, albedo.height]).toEqual(size);
      expect(albedo.channels).toBe(3);
      expect(normal.channels).toBe(3);
      expect(roughness.channels).toBe(1);
      expect(normal.width).toBe(normal.height);
      expect(roughness.width).toBe(roughness.height);
      expect([512, 1024, 2048]).toContain(normal.width);
      expect([512, 1024, 2048]).toContain(roughness.width);
      if (id === 'vinyl') {
        expect(normal.width).toBe(2048);
        expect(roughness.width).toBe(2048);
      }

      const albedoLuma = channelStats(albedo, 1);
      expect(albedoLuma.range).toBeGreaterThan(12);

      const normalRed = channelStats(normal, 0);
      const normalGreen = channelStats(normal, 1);
      const normalBlue = channelStats(normal, 2);
      expect(normalBlue.mean).toBeGreaterThan(170);
      expect(normalBlue.mean).toBeGreaterThan(normalRed.mean);
      expect(normalBlue.mean).toBeGreaterThan(normalGreen.mean);
      expect(Math.max(normalRed.std, normalGreen.std)).toBeGreaterThan(1.5);

      const rough = channelStats(roughness, 0);
      expect(rough.mean).toBeGreaterThan(10);
      expect(rough.mean).toBeLessThan(250);
      expect(rough.range).toBeGreaterThan(10);
    });
  }
});
