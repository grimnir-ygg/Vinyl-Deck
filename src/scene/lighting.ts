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
    keyColor: 0xffe2c0,
    keyIntensity: 1.62,
    fillColor: 0xa9c2dd,
    fillIntensity: 0.36,
    rimColor: 0xffc487,
    rimIntensity: 0.85,
    hemiSky: 0xa9b6c6,
    hemiGround: 0x24170f,
    hemiIntensity: 0.27,
    keyPosition: [2.4, 4.2, 2.7],
    fillPosition: [-2.9, 2.1, 1.9],
    rimPosition: [-1.8, 2.7, -3.0],
    warmLamp: { position: [-0.45, 0.52, -0.45], color: 0xffb060, intensity: 0.35, distance: 1.8 },
  },
  dj: {
    keyColor: 0xdde9ff,
    keyIntensity: 1.95,
    fillColor: 0x6f8cff,
    fillIntensity: 0.6,
    rimColor: 0xff5348,
    rimIntensity: 1.05,
    hemiSky: 0x8b9cc0,
    hemiGround: 0x0b0d14,
    hemiIntensity: 0.32,
    keyPosition: [-2.1, 4.1, 2.9],
    fillPosition: [2.9, 1.9, 1.6],
    rimPosition: [1.6, 2.9, -3.1],
  },
  soviet: {
    keyColor: 0xffe7c4,
    keyIntensity: 1.7,
    fillColor: 0xd8b48c,
    fillIntensity: 0.42,
    rimColor: 0xffb15c,
    rimIntensity: 0.85,
    hemiSky: 0xc2b39c,
    hemiGround: 0x2a1c11,
    hemiIntensity: 0.29,
    keyPosition: [2.0, 4.0, 3.0],
    fillPosition: [-3.0, 2.2, 1.5],
    rimPosition: [-1.4, 2.6, -3.0],
    warmLamp: { position: [0.72, 0.44, -0.6], color: 0xffb062, intensity: 0.52, distance: 2.2 },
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
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.near = 0.6;
  key.shadow.camera.far = 12;
  key.shadow.camera.left = -2.5;
  key.shadow.camera.right = 2.5;
  key.shadow.camera.top = 2.5;
  key.shadow.camera.bottom = -2.5;
  key.shadow.bias = -0.0005;
  key.shadow.normalBias = 0.025;
  key.shadow.radius = 2.5;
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
