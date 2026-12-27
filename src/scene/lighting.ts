import { DirectionalLight, Group, HemisphereLight, PointLight, Vector3 } from 'three';

export type LightingStyle = 'hifi' | 'dj' | 'soviet';

interface LightingPalette {
  keyColor: number;
  keyIntensity: number;
  fillColor: number;
  fillIntensity: number;
  rimColor: number;
  rimIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  keyPosition: [number, number, number];
  fillPosition: [number, number, number];
  rimPosition: [number, number, number];
  warmLamp?: {
    position: [number, number, number];
    color: number;
    intensity: number;
    distance: number;
  };
}

const PALETTES: Record<LightingStyle, LightingPalette> = {
  hifi: {
    keyColor: 0xffe9d2,
    keyIntensity: 1.55,
    fillColor: 0xb4c9e2,
    fillIntensity: 0.5,
    rimColor: 0xffc487,
    rimIntensity: 0.62,
    hemiSky: 0xa8b6c8,
    hemiGround: 0x24170f,
    hemiIntensity: 0.32,
    keyPosition: [2.6, 4.3, 2.8],
    fillPosition: [-2.6, 2.4, 3.2],
    rimPosition: [-1.9, 2.8, -3.0],
    warmLamp: { position: [-0.45, 0.55, -0.42], color: 0xffb060, intensity: 0.26, distance: 1.7 },
  },
  dj: {
    keyColor: 0xe2ecff,
    keyIntensity: 1.85,
    fillColor: 0x8fa8ff,
    fillIntensity: 0.5,
    rimColor: 0xff6a58,
    rimIntensity: 0.08,
    hemiSky: 0x9aa9c6,
    hemiGround: 0x0b0d14,
    hemiIntensity: 0.38,
    keyPosition: [-2.3, 4.2, 3.0],
    fillPosition: [2.6, 2.4, 3.2],
    rimPosition: [1.7, 3.0, -3.1],
  },
  soviet: {
    keyColor: 0xffe8c6,
    keyIntensity: 1.55,
    fillColor: 0xe0be96,
    fillIntensity: 0.44,
    rimColor: 0xffb15c,
    rimIntensity: 0.58,
    hemiSky: 0xc2b39c,
    hemiGround: 0x2a1c11,
    hemiIntensity: 0.32,
    keyPosition: [2.2, 4.1, 3.0],
    fillPosition: [-2.8, 2.4, 3.0],
    rimPosition: [-1.5, 2.7, -3.0],
    warmLamp: { position: [0.72, 0.46, -0.6], color: 0xffb062, intensity: 0.4, distance: 2.1 },
  },
};

export interface LightingRig {
  group: Group;
  dispose(): void;
}

/**
 * Key + fill + rim lighting plus a subtle hemisphere bounce. Only the key light
 * casts soft shadows; the shadow camera is fitted around a single turntable.
 */
export function createLighting(style: LightingStyle): LightingRig {
  const palette = PALETTES[style];
  const group = new Group();
  group.name = `lighting-${style}`;

  const target = new Vector3(0, 0.28, 0.08);

  const key = new DirectionalLight(palette.keyColor, palette.keyIntensity);
  key.position.set(...palette.keyPosition);
  key.target.position.copy(target);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.near = 0.8;
  key.shadow.camera.far = 9;
  key.shadow.camera.left = -1.45;
  key.shadow.camera.right = 1.45;
  key.shadow.camera.top = 1.45;
  key.shadow.camera.bottom = -1.45;
  key.shadow.bias = -0.0003;
  key.shadow.normalBias = 0.015;
  key.shadow.radius = 3;
  group.add(key, key.target);

  const fill = new DirectionalLight(palette.fillColor, palette.fillIntensity);
  fill.position.set(...palette.fillPosition);
  fill.target.position.copy(target);
  group.add(fill, fill.target);

  const rim = new DirectionalLight(palette.rimColor, palette.rimIntensity);
  rim.position.set(...palette.rimPosition);
  rim.target.position.copy(target);
  group.add(rim, rim.target);

  const hemi = new HemisphereLight(palette.hemiSky, palette.hemiGround, palette.hemiIntensity);
  group.add(hemi);

  let lamp: PointLight | null = null;
  if (palette.warmLamp) {
    lamp = new PointLight(
      palette.warmLamp.color,
      palette.warmLamp.intensity,
      palette.warmLamp.distance,
      2,
    );
    lamp.position.set(...palette.warmLamp.position);
    group.add(lamp);
  }

  return {
    group,
    dispose() {
      key.shadow.dispose();
      group.clear();
    },
  };
}
