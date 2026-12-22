import {
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  RepeatWrapping,
  SRGBColorSpace,
  Texture,
} from 'three';

/** Every procedural PBR set committed in `src/assets/textures`. */
export const TEXTURE_IDS = [
  'walnut',
  'oak',
  'table',
  'aluminum',
  'anodized-dark',
  'anodized-black',
  'hammertone',
  'plastic',
  'rubber',
  'felt',
  'vinyl',
  'paper',
] as const;

export type TextureId = (typeof TEXTURE_IDS)[number];

export const MAP_KINDS = ['albedo', 'normal', 'roughness'] as const;

export type MapKind = (typeof MAP_KINDS)[number];

export interface MaterialMaps {
  albedo: Texture;
  normal: Texture;
  roughness: Texture;
}

export type TextureSet = Record<TextureId, MaterialMaps>;

interface TextureSource {
  image: HTMLImageElement;
}

const files = import.meta.glob('../assets/textures/*.png', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

function mapKey(id: TextureId, kind: MapKind): string {
  return `${id}_${kind}`;
}

function mapUrl(id: TextureId, kind: MapKind): string {
  const url = files[`../assets/textures/${id}_${kind}.png`];
  if (typeof url !== 'string' || url.length === 0) {
    throw new Error(`Vinyl Deck: отсутствует текстура ${id}_${kind}.png`);
  }
  return url;
}

let preloadPromise: Promise<void> | null = null;
const sources = new Map<string, TextureSource>();
let cachedSet: TextureSet | null = null;

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Vinyl Deck: не удалось загрузить текстуру (${url})`));
    image.src = url;
  });
}

/**
 * Decodes every texture map once. Calls are idempotent; a failed attempt is
 * not cached, so a later retry can succeed. The returned promise is resolved
 * only after all images are ready to upload to the GPU.
 */
export function preloadSceneTextures(): Promise<void> {
  if (preloadPromise) {
    return preloadPromise;
  }
  preloadPromise = (async () => {
    const requests: Array<Promise<void>> = [];
    for (const id of TEXTURE_IDS) {
      for (const kind of MAP_KINDS) {
        const key = mapKey(id, kind);
        const url = mapUrl(id, kind);
        requests.push(
          loadImage(url).then((image) => {
            sources.set(key, { image });
          }),
        );
      }
    }
    await Promise.all(requests);
  })().catch((error: unknown) => {
    preloadPromise = null;
    sources.clear();
    throw error;
  });
  return preloadPromise;
}

function configureTexture(image: HTMLImageElement, kind: MapKind, anisotropy: number): Texture {
  const texture = new Texture(image);
  texture.name = `procedural-${kind}`;
  texture.colorSpace = kind === 'albedo' ? SRGBColorSpace : NoColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Returns the shared `TextureSet` for the loaded images. Must be called after
 * `preloadSceneTextures()` has resolved. Anisotropy is refreshed on every call
 * so the set can follow the renderer's maximum supported value.
 */
export function getTextureSet(anisotropy: number): TextureSet {
  const level = Math.max(1, Math.min(16, Math.floor(anisotropy)));
  if (cachedSet) {
    for (const id of TEXTURE_IDS) {
      const maps = cachedSet[id];
      maps.albedo.anisotropy = level;
      maps.normal.anisotropy = level;
      maps.roughness.anisotropy = level;
    }
    return cachedSet;
  }

  if (sources.size === 0) {
    throw new Error('Vinyl Deck: текстуры сцены не предзагружены (preloadSceneTextures)');
  }

  const set = {} as TextureSet;
  for (const id of TEXTURE_IDS) {
    const maps = {} as MaterialMaps;
    for (const kind of MAP_KINDS) {
      const source = sources.get(mapKey(id, kind));
      if (!source) {
        throw new Error(`Vinyl Deck: отсутствует текстура ${id}_${kind}.png`);
      }
      maps[kind] = configureTexture(source.image, kind, level);
    }
    set[id] = maps;
  }
  cachedSet = set;
  return set;
}

/** Test-only hook: forgets preloaded images and built textures. */
export function resetSceneTexturesForTests(): void {
  preloadPromise = null;
  sources.clear();
  cachedSet = null;
}
