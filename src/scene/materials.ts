import {
  CanvasTexture,
  Color,
  LinearMipmapLinearFilter,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NoColorSpace,
  RepeatWrapping,
  SRGBColorSpace,
  type Material,
  type Texture,
} from 'three';

import { degToRad } from '../utils/math';

export interface CanvasSurface {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
}

export function createCanvasSurface(width: number, height: number): CanvasSurface {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('2D canvas context is not available');
  }
  return { canvas, ctx };
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function rgba(hex: string, alpha: number): string {
  const value = Number.parseInt(hex.replace('#', ''), 16);
  const r = (value >> 16) & 0xff;
  const g = (value >> 8) & 0xff;
  const b = value & 0xff;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function configureTexture(
  texture: CanvasTexture,
  anisotropy: number,
  options: { srgb: boolean; repeatX?: number; repeatY?: number },
): CanvasTexture {
  texture.colorSpace = options.srgb ? SRGBColorSpace : NoColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.repeat.set(options.repeatX ?? 1, options.repeatY ?? 1);
  texture.anisotropy = Math.max(1, Math.min(8, anisotropy));
  texture.minFilter = LinearMipmapLinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function createWoodTexture(
  anisotropy: number,
  options: {
    base: string;
    dark: string;
    light: string;
    highlight: string;
    seed: number;
    planks: number;
  },
): CanvasTexture {
  const width = 1024;
  const height = 512;
  const { canvas, ctx } = createCanvasSurface(width, height);
  const rng = mulberry32(options.seed);

  ctx.fillStyle = options.base;
  ctx.fillRect(0, 0, width, height);

  // Broad tonal bands that give the veneer its depth.
  for (let index = 0; index < 30; index += 1) {
    const y = rng() * height;
    const bandHeight = 8 + rng() * 36;
    const amplitude = 4 + rng() * 10;
    const phase = rng() * Math.PI * 2;
    const frequency = 0.004 + rng() * 0.005;
    ctx.beginPath();
    for (let x = 0; x <= width; x += 16) {
      const offset = Math.sin(x * frequency + phase) * amplitude;
      if (x === 0) {
        ctx.moveTo(x, y + offset);
      } else {
        ctx.lineTo(x, y + offset);
      }
    }
    for (let x = width; x >= 0; x -= 16) {
      const offset = Math.sin(x * frequency + phase + 0.7) * amplitude;
      ctx.lineTo(x, y + bandHeight + offset);
    }
    ctx.closePath();
    ctx.fillStyle =
      rng() > 0.5
        ? rgba(options.dark, 0.08 + rng() * 0.06)
        : rgba(options.light, 0.06 + rng() * 0.05);
    ctx.fill();
  }

  // Fine grain.
  for (let index = 0; index < 460; index += 1) {
    const baseY = rng() * height;
    const amplitude = 2 + rng() * 9;
    const frequency = 0.003 + rng() * 0.009;
    const phase = rng() * Math.PI * 2;
    const drift = (rng() - 0.5) * 0.0015;
    ctx.beginPath();
    for (let x = 0; x <= width; x += 12) {
      const y =
        baseY +
        Math.sin(x * frequency + phase) * amplitude +
        Math.sin(x * (frequency + drift) * 2.7 + phase * 1.3) * amplitude * 0.35;
      if (x === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.lineWidth = 0.5 + rng() * 1.8;
    ctx.strokeStyle =
      rng() > 0.45
        ? rgba(options.dark, 0.08 + rng() * 0.16)
        : rgba(options.highlight, 0.05 + rng() * 0.1);
    ctx.stroke();
  }

  // A few soft knots.
  for (let index = 0; index < 3; index += 1) {
    const cx = 120 + rng() * (width - 240);
    const cy = 80 + rng() * (height - 160);
    for (let ring = 0; ring < 5; ring += 1) {
      ctx.beginPath();
      ctx.ellipse(cx, cy, 14 + ring * 13, 5 + ring * 5, 0.15, 0, Math.PI * 2);
      ctx.strokeStyle = rgba(options.dark, 0.14 - ring * 0.02);
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
  }

  if (options.planks > 1) {
    const plankHeight = height / options.planks;
    for (let index = 0; index < options.planks; index += 1) {
      const y = index * plankHeight;
      ctx.fillStyle = rgba(index % 2 === 0 ? options.light : options.dark, 0.05);
      ctx.fillRect(0, y, width, plankHeight);
      ctx.fillStyle = rgba('#000000', 0.55);
      ctx.fillRect(0, y, width, 2);
      ctx.fillStyle = rgba(options.highlight, 0.08);
      ctx.fillRect(0, y + 2, width, 1);
    }
  }

  const texture = new CanvasTexture(canvas);
  return configureTexture(texture, anisotropy, { srgb: true });
}

function createBrushedRoughnessTexture(anisotropy: number): CanvasTexture {
  const { canvas, ctx } = createCanvasSurface(256, 256);
  const rng = mulberry32(0x51a7);
  const image = ctx.createImageData(256, 256);
  for (let y = 0; y < 256; y += 1) {
    const rowTone = 150 + (rng() - 0.5) * 26;
    let streak = 0;
    for (let x = 0; x < 256; x += 1) {
      if (x % 32 === 0) {
        streak = (rng() - 0.5) * 38;
      }
      const noise = (rng() - 0.5) * 10;
      const value = Math.max(0, Math.min(255, rowTone + streak + noise));
      const offset = (y * 256 + x) * 4;
      image.data[offset] = value;
      image.data[offset + 1] = value;
      image.data[offset + 2] = value;
      image.data[offset + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  const texture = new CanvasTexture(canvas);
  return configureTexture(texture, anisotropy, { srgb: false, repeatX: 2, repeatY: 1 });
}

function createGrooveTexture(anisotropy: number): CanvasTexture {
  const size = 512;
  const { canvas, ctx } = createCanvasSurface(size, size);
  const rng = mulberry32(0x33d1);
  const center = size / 2;

  ctx.fillStyle = '#08080a';
  ctx.fillRect(0, 0, size, size);

  // Concentric grooves fill the annulus outside the label.
  for (let radius = 82; radius < 254; radius += 0.7) {
    const tone = Math.floor(6 + rng() * 22 + Math.sin(radius * 0.37) * 4);
    ctx.beginPath();
    ctx.arc(center, center, radius, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(${tone + 6}, ${tone + 7}, ${tone + 10}, ${0.35 + rng() * 0.35})`;
    ctx.lineWidth = 0.55;
    ctx.stroke();
  }

  // Track gaps and lead-in/out bands.
  for (const radius of [96, 136, 158, 188, 206, 230, 246]) {
    ctx.beginPath();
    ctx.arc(center, center, radius, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(2, 2, 3, 0.85)';
    ctx.lineWidth = 2.6;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(center, center, radius + 1.7, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(110, 112, 120, 0.16)';
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }

  // A faint highlight arc, like light catching the grooves.
  ctx.beginPath();
  ctx.arc(center, center, 178, degToRad(210), degToRad(255));
  ctx.strokeStyle = 'rgba(150, 152, 160, 0.12)';
  ctx.lineWidth = 18;
  ctx.stroke();

  const texture = new CanvasTexture(canvas);
  return configureTexture(texture, anisotropy, { srgb: true });
}

function track<T extends Texture>(shared: Set<Material | Texture>, texture: T): T {
  shared.add(texture);
  return texture;
}

function own<T extends Material>(shared: Set<Material | Texture>, material: T): T {
  shared.add(material);
  return material;
}

export interface VinylMaterials {
  top: MeshPhysicalMaterial;
  edge: MeshStandardMaterial;
}

export interface MaterialSet {
  walnut: MeshPhysicalMaterial;
  lightWood: MeshPhysicalMaterial;
  table: MeshStandardMaterial;
  blackMetal: MeshStandardMaterial;
  charcoalMetal: MeshStandardMaterial;
  brushedAluminum: MeshStandardMaterial;
  darkAluminum: MeshStandardMaterial;
  chrome: MeshStandardMaterial;
  rubber: MeshStandardMaterial;
  greyPlastic: MeshStandardMaterial;
  ivoryPlastic: MeshStandardMaterial;
  blackPlastic: MeshStandardMaterial;
  felt: MeshStandardMaterial;
  glass: MeshPhysicalMaterial;
  vinyl: VinylMaterials;
  shared: Set<Material | Texture>;
  dispose(): void;
}

/**
 * Builds all shared procedural textures and PBR materials. Texture canvases
 * are generated at runtime so the app ships without external image assets.
 */
export function createMaterials(anisotropy: number): MaterialSet {
  const shared = new Set<Material | Texture>();

  const walnutTexture = track(
    shared,
    createWoodTexture(anisotropy, {
      base: '#4a2e1c',
      dark: '#1f1109',
      light: '#6c4628',
      highlight: '#9a6b42',
      seed: 0x9a1,
      planks: 1,
    }),
  );
  walnutTexture.repeat.set(1.6, 1);

  const lightWoodTexture = track(
    shared,
    createWoodTexture(anisotropy, {
      base: '#c7a170',
      dark: '#8a6236',
      light: '#e2c290',
      highlight: '#f3dfb9',
      seed: 0x71c,
      planks: 1,
    }),
  );
  lightWoodTexture.repeat.set(1.6, 1);

  const tableTexture = track(
    shared,
    createWoodTexture(anisotropy, {
      base: '#1c1512',
      dark: '#080605',
      light: '#2a211c',
      highlight: '#44352b',
      seed: 0x7ab1e,
      planks: 4,
    }),
  );
  tableTexture.repeat.set(2.4, 1.6);

  const metalRoughness = track(shared, createBrushedRoughnessTexture(anisotropy));
  const grooveTexture = track(shared, createGrooveTexture(anisotropy));

  const walnut = own(
    shared,
    new MeshPhysicalMaterial({
      map: walnutTexture,
      roughness: 0.44,
      metalness: 0,
      clearcoat: 0.35,
      clearcoatRoughness: 0.32,
      envMapIntensity: 0.75,
    }),
  );

  const lightWood = own(
    shared,
    new MeshPhysicalMaterial({
      map: lightWoodTexture,
      roughness: 0.4,
      metalness: 0,
      clearcoat: 0.42,
      clearcoatRoughness: 0.26,
      envMapIntensity: 0.75,
    }),
  );

  const table = own(
    shared,
    new MeshStandardMaterial({
      map: tableTexture,
      color: 0x77716b,
      roughness: 0.62,
      metalness: 0.04,
      roughnessMap: metalRoughness,
      envMapIntensity: 0.5,
    }),
  );

  const blackMetal = own(
    shared,
    new MeshStandardMaterial({
      color: 0x121316,
      roughness: 0.52,
      roughnessMap: metalRoughness,
      metalness: 0.78,
      envMapIntensity: 0.9,
    }),
  );

  const charcoalMetal = own(
    shared,
    new MeshStandardMaterial({
      color: 0x25282d,
      roughness: 0.42,
      roughnessMap: metalRoughness,
      metalness: 0.82,
      envMapIntensity: 0.95,
    }),
  );

  const brushedAluminum = own(
    shared,
    new MeshStandardMaterial({
      color: 0xb6bbc0,
      roughness: 0.4,
      roughnessMap: metalRoughness,
      metalness: 1,
      envMapIntensity: 0.95,
    }),
  );

  const darkAluminum = own(
    shared,
    new MeshStandardMaterial({
      color: 0x3a3e44,
      roughness: 0.42,
      roughnessMap: metalRoughness,
      metalness: 0.95,
      envMapIntensity: 0.95,
    }),
  );

  const chrome = own(
    shared,
    new MeshStandardMaterial({
      color: 0xe6e9ec,
      roughness: 0.08,
      metalness: 1,
      envMapIntensity: 1.1,
    }),
  );

  const rubber = own(
    shared,
    new MeshStandardMaterial({
      color: 0x0d0e10,
      roughness: 0.9,
      metalness: 0,
      envMapIntensity: 0.4,
    }),
  );

  const greyPlastic = own(
    shared,
    new MeshStandardMaterial({
      color: 0x70747a,
      roughness: 0.52,
      metalness: 0,
      envMapIntensity: 0.55,
    }),
  );

  const ivoryPlastic = own(
    shared,
    new MeshStandardMaterial({
      color: 0xd6cfbc,
      roughness: 0.44,
      metalness: 0,
      envMapIntensity: 0.6,
    }),
  );

  const blackPlastic = own(
    shared,
    new MeshStandardMaterial({
      color: 0x15161a,
      roughness: 0.56,
      metalness: 0,
      envMapIntensity: 0.55,
    }),
  );

  const felt = own(
    shared,
    new MeshStandardMaterial({
      color: 0x131418,
      roughness: 0.96,
      metalness: 0,
      envMapIntensity: 0.3,
    }),
  );

  const glass = own(
    shared,
    new MeshPhysicalMaterial({
      color: 0xffffff,
      metalness: 0,
      roughness: 0.05,
      transmission: 1,
      thickness: 0.03,
      ior: 1.5,
      transparent: true,
      opacity: 1,
      attenuationColor: new Color(0xbfd2cf),
      attenuationDistance: 6,
      envMapIntensity: 1,
      specularIntensity: 0.9,
    }),
  );

  const vinylTop = own(
    shared,
    new MeshPhysicalMaterial({
      map: grooveTexture,
      color: 0xffffff,
      roughness: 0.3,
      metalness: 0,
      clearcoat: 0.85,
      clearcoatRoughness: 0.16,
      anisotropy: 0.55,
      anisotropyRotation: degToRad(90),
      envMapIntensity: 1.05,
    }),
  );

  const vinylEdge = own(
    shared,
    new MeshStandardMaterial({
      color: 0x0a0a0c,
      roughness: 0.46,
      metalness: 0.12,
      envMapIntensity: 0.8,
    }),
  );

  const materials: MaterialSet = {
    walnut,
    lightWood,
    table,
    blackMetal,
    charcoalMetal,
    brushedAluminum,
    darkAluminum,
    chrome,
    rubber,
    greyPlastic,
    ivoryPlastic,
    blackPlastic,
    felt,
    glass,
    vinyl: { top: vinylTop, edge: vinylEdge },
    shared,
    dispose() {
      for (const asset of shared) {
        asset.dispose();
      }
      shared.clear();
    },
  };

  return materials;
}
