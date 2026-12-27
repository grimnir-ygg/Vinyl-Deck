import {
  Color,
  DoubleSide,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Vector2,
  type Material,
  type Texture,
} from 'three';

import { degToRad } from '../utils/math';
import { TEXTURE_IDS, type MaterialMaps, type TextureSet } from './textureLib';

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
  oak: MeshPhysicalMaterial;
  /** Alias kept for callers that predate the oak maps. */
  lightWood: MeshPhysicalMaterial;
  table: MeshStandardMaterial;
  blackMetal: MeshStandardMaterial;
  charcoalMetal: MeshStandardMaterial;
  brushedAluminum: MeshStandardMaterial;
  darkAluminum: MeshStandardMaterial;
  hammertone: MeshStandardMaterial;
  chrome: MeshStandardMaterial;
  copper: MeshStandardMaterial;
  brass: MeshStandardMaterial;
  rubber: MeshStandardMaterial;
  greyPlastic: MeshStandardMaterial;
  ivoryPlastic: MeshStandardMaterial;
  blackPlastic: MeshStandardMaterial;
  felt: MeshStandardMaterial;
  glass: MeshPhysicalMaterial;
  /** Thin anti-reflective cover glass over LCD/VU panels. */
  screenGlass: MeshPhysicalMaterial;
  vinyl: VinylMaterials;
  shared: Set<Material | Texture>;
  dispose(): void;
}

function woodMaps(maps: MaterialMaps): {
  map: Texture;
  normalMap: Texture;
  roughnessMap: Texture;
} {
  return {
    map: maps.albedo,
    normalMap: maps.normal,
    roughnessMap: maps.roughness,
  };
}

/**
 * Builds the shared PBR material set from the preloaded procedural texture
 * library. All textures live in `shared`, so per-player disposal never frees
 * maps that other turntables still use.
 */
export function createMaterials(_anisotropy: number, textures: TextureSet): MaterialSet {
  const shared = new Set<Material | Texture>();
  for (const id of TEXTURE_IDS) {
    const maps = textures[id];
    track(shared, maps.albedo);
    track(shared, maps.normal);
    track(shared, maps.roughness);
  }

  const walnut = own(
    shared,
    new MeshPhysicalMaterial({
      name: 'walnut',
      ...woodMaps(textures.walnut),
      roughness: 1,
      metalness: 0,
      clearcoat: 0.42,
      clearcoatRoughness: 0.26,
      normalScale: new Vector2(0.9, 0.9),
      envMapIntensity: 0.85,
    }),
  );

  const oak = own(
    shared,
    new MeshPhysicalMaterial({
      name: 'oak',
      ...woodMaps(textures.oak),
      roughness: 1,
      metalness: 0,
      clearcoat: 0.36,
      clearcoatRoughness: 0.3,
      normalScale: new Vector2(0.95, 0.95),
      envMapIntensity: 0.8,
    }),
  );

  const table = own(
    shared,
    new MeshStandardMaterial({
      name: 'table',
      ...woodMaps(textures.table),
      color: 0x70747c,
      roughness: 1,
      metalness: 0,
      normalScale: new Vector2(0.5, 0.5),
      envMapIntensity: 0.3,
    }),
  );

  const plasticMaps = {
    map: textures.plastic.albedo,
    normalMap: textures.plastic.normal,
    roughnessMap: textures.plastic.roughness,
  };

  const brushedAluminum = own(
    shared,
    new MeshPhysicalMaterial({
      name: 'brushedAluminum',
      map: textures.aluminum.albedo,
      normalMap: textures.aluminum.normal,
      roughnessMap: textures.aluminum.roughness,
      color: 0xd4dae2,
      roughness: 1,
      metalness: 1,
      anisotropy: 0.55,
      anisotropyRotation: 0,
      normalScale: new Vector2(0.55, 0.55),
      envMapIntensity: 1.15,
    }),
  );

  const darkAluminum = own(
    shared,
    new MeshStandardMaterial({
      name: 'darkAluminum',
      map: textures['anodized-dark'].albedo,
      normalMap: textures['anodized-dark'].normal,
      roughnessMap: textures['anodized-dark'].roughness,
      color: 0x4a4f56,
      roughness: 1,
      metalness: 0.95,
      normalScale: new Vector2(0.55, 0.55),
      envMapIntensity: 1.05,
    }),
  );

  const blackMetal = own(
    shared,
    new MeshStandardMaterial({
      name: 'blackMetal',
      map: textures['anodized-black'].albedo,
      normalMap: textures['anodized-black'].normal,
      roughnessMap: textures['anodized-black'].roughness,
      color: 0x3e4149,
      roughness: 1,
      metalness: 0.72,
      normalScale: new Vector2(0.5, 0.5),
      envMapIntensity: 1.0,
    }),
  );

  const charcoalMetal = own(
    shared,
    new MeshStandardMaterial({
      name: 'charcoalMetal',
      map: textures['anodized-black'].albedo,
      normalMap: textures['anodized-black'].normal,
      roughnessMap: textures['anodized-black'].roughness,
      color: 0x5c6068,
      roughness: 1,
      metalness: 0.55,
      normalScale: new Vector2(0.5, 0.5),
      envMapIntensity: 1.0,
    }),
  );

  const hammertone = own(
    shared,
    new MeshStandardMaterial({
      name: 'hammertone',
      map: textures.hammertone.albedo,
      normalMap: textures.hammertone.normal,
      roughnessMap: textures.hammertone.roughness,
      color: 0x8a9097,
      roughness: 1,
      metalness: 0.55,
      normalScale: new Vector2(1.15, 1.15),
      envMapIntensity: 0.85,
    }),
  );

  const chrome = own(
    shared,
    new MeshStandardMaterial({
      name: 'chrome',
      color: 0xf2f4f6,
      roughness: 0.07,
      metalness: 1,
      envMapIntensity: 1.4,
    }),
  );

  const copper = own(
    shared,
    new MeshStandardMaterial({
      name: 'copper',
      color: 0xc27c4f,
      roughness: 0.26,
      metalness: 1,
      envMapIntensity: 1.3,
    }),
  );

  const brass = own(
    shared,
    new MeshStandardMaterial({
      name: 'brass',
      color: 0xc9a257,
      roughness: 0.24,
      metalness: 1,
      envMapIntensity: 1.3,
    }),
  );

  const rubber = own(
    shared,
    new MeshStandardMaterial({
      name: 'rubber',
      map: textures.rubber.albedo,
      normalMap: textures.rubber.normal,
      roughnessMap: textures.rubber.roughness,
      color: 0x1c1d20,
      roughness: 1,
      metalness: 0,
      normalScale: new Vector2(0.9, 0.9),
      envMapIntensity: 0.35,
    }),
  );

  const greyPlastic = own(
    shared,
    new MeshStandardMaterial({
      name: 'greyPlastic',
      ...plasticMaps,
      color: 0x8b8f95,
      roughness: 0.95,
      metalness: 0,
      normalScale: new Vector2(0.45, 0.45),
      envMapIntensity: 0.7,
    }),
  );

  const ivoryPlastic = own(
    shared,
    new MeshStandardMaterial({
      name: 'ivoryPlastic',
      ...plasticMaps,
      color: 0xe4dcc8,
      roughness: 0.95,
      metalness: 0,
      normalScale: new Vector2(0.4, 0.4),
      envMapIntensity: 0.7,
    }),
  );

  const blackPlastic = own(
    shared,
    new MeshStandardMaterial({
      name: 'blackPlastic',
      ...plasticMaps,
      color: 0x2b2d32,
      roughness: 0.95,
      metalness: 0,
      normalScale: new Vector2(0.5, 0.5),
      envMapIntensity: 0.65,
    }),
  );

  const felt = own(
    shared,
    new MeshStandardMaterial({
      name: 'felt',
      map: textures.felt.albedo,
      normalMap: textures.felt.normal,
      roughnessMap: textures.felt.roughness,
      color: 0x4d4f55,
      roughness: 1,
      metalness: 0,
      normalScale: new Vector2(1.0, 1.0),
      envMapIntensity: 0.3,
    }),
  );

  const glass = own(
    shared,
    new MeshPhysicalMaterial({
      name: 'glass',
      color: 0xf0f4f3,
      metalness: 0,
      roughness: 0.03,
      transmission: 0.96,
      thickness: 0.006,
      ior: 1.49,
      transparent: true,
      opacity: 1,
      attenuationColor: new Color(0xe2eae8),
      attenuationDistance: 10,
      envMapIntensity: 1.25,
      specularIntensity: 1,
      clearcoat: 0.6,
      clearcoatRoughness: 0.05,
      side: DoubleSide,
    }),
  );

  const screenGlass = own(
    shared,
    new MeshPhysicalMaterial({
      name: 'screenGlass',
      color: 0xdce6ea,
      metalness: 0,
      roughness: 0.04,
      transparent: true,
      opacity: 0.1,
      depthWrite: false,
      clearcoat: 1,
      clearcoatRoughness: 0.03,
      envMapIntensity: 1.7,
      specularIntensity: 1,
    }),
  );

  const vinylTop = own(
    shared,
    new MeshPhysicalMaterial({
      name: 'vinylTop',
      map: textures.vinyl.albedo,
      normalMap: textures.vinyl.normal,
      roughnessMap: textures.vinyl.roughness,
      color: 0xffffff,
      roughness: 1,
      metalness: 0,
      clearcoat: 0.55,
      clearcoatRoughness: 0.1,
      anisotropy: 0.5,
      anisotropyRotation: degToRad(90),
      normalScale: new Vector2(0.85, 0.85),
      envMapIntensity: 1.3,
    }),
  );

  const vinylEdge = own(
    shared,
    new MeshStandardMaterial({
      name: 'vinylEdge',
      color: 0x08080a,
      roughness: 0.34,
      metalness: 0.15,
      envMapIntensity: 0.9,
    }),
  );

  const materials: MaterialSet = {
    walnut,
    oak,
    lightWood: oak,
    table,
    blackMetal,
    charcoalMetal,
    brushedAluminum,
    darkAluminum,
    hammertone,
    chrome,
    copper,
    brass,
    rubber,
    greyPlastic,
    ivoryPlastic,
    blackPlastic,
    felt,
    glass,
    screenGlass,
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
