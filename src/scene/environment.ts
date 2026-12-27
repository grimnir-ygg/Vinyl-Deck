import {
  BackSide,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  SphereGeometry,
  type Object3D,
  type Texture,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';

import type { LightingStyle } from './lighting';
import type { MaterialSet } from './materials';

type Vec3 = readonly [number, number, number];

interface SoftboxSpec {
  position: Vec3;
  size: readonly [number, number];
  /** sRGB colour; multiplied by `intensity` to get an HDR emitter. */
  color: number;
  intensity: number;
  /** Local roll applied after the panel is aimed at the stage centre. */
  roll?: number;
}

interface DomeBand {
  color: number;
  intensity: number;
}

interface StudioPalette {
  domeTop: DomeBand;
  domeHorizon: DomeBand;
  domeBottom: DomeBand;
  /** Horizontal direction (x, z, normalised) of the brightest horizon band. */
  domeDirection: readonly [number, number];
  softboxes: SoftboxSpec[];
  lamp?: { position: Vec3; color: number; intensity: number; radius: number };
}

const DOME_RADIUS = 30;
const PMREM_SIGMA = 0.03;

/**
 * Miniature photo studios baked to PMREM cube maps. Each scene is a dark room
 * with a tinted gradient dome, HDR softbox panels and an optional practical
 * lamp; nothing is loaded from disk.
 */
const STUDIOS: Record<LightingStyle, StudioPalette> = {
  hifi: {
    domeTop: { color: 0x1a2232, intensity: 0.5 },
    domeHorizon: { color: 0x3b2e25, intensity: 0.55 },
    domeBottom: { color: 0x0c0806, intensity: 0.4 },
    domeDirection: [0.62, 0.78],
    softboxes: [
      // Warm key softbox, upper front right.
      { position: [3.4, 4.3, 3.0], size: [4.2, 3.2], color: 0xfff0dc, intensity: 7.4 },
      // Cool fill panel, left.
      { position: [-4.2, 2.3, 1.7], size: [3.4, 2.4], color: 0xcfe0ff, intensity: 2.4 },
      // Long overhead strip for crisp chrome and vinyl highlights.
      { position: [0.2, 5.4, -0.7], size: [5.2, 0.85], color: 0xfff4e6, intensity: 4.6 },
      // Warm rim strip behind the deck.
      { position: [-2.2, 2.8, -4.2], size: [4.0, 0.7], color: 0xffcf9c, intensity: 5.2 },
      // Tall front bounce card to open up the key beds, badge plate and glass.
      { position: [0.5, 2.6, 5.2], size: [5.8, 3.6], color: 0xc8d0dc, intensity: 1.8 },
    ],
    lamp: { position: [-1.6, 1.2, -1.2], color: 0xff9a4a, intensity: 5.5, radius: 0.34 },
  },
  dj: {
    domeTop: { color: 0x111a2c, intensity: 0.5 },
    domeHorizon: { color: 0x1d1c2b, intensity: 0.55 },
    domeBottom: { color: 0x06070c, intensity: 0.4 },
    domeDirection: [-0.6, 0.8],
    softboxes: [
      // Cool white key softbox, upper front left.
      { position: [-3.4, 4.3, 3.1], size: [4.0, 3.0], color: 0xe8f1ff, intensity: 7.2 },
      // Blue fill panel, right.
      { position: [3.9, 2.2, 1.8], size: [3.2, 2.4], color: 0x7c9cff, intensity: 2.2 },
      // Cool overhead strip.
      { position: [0, 5.4, -0.3], size: [5.2, 0.8], color: 0xf2f6ff, intensity: 4.4 },
      // Red rim strip behind the deck.
      { position: [2.2, 2.8, -4.0], size: [3.6, 0.65], color: 0xff4a3c, intensity: 4.6 },
      // Blue accent tube low on the left.
      { position: [-4.1, 1.3, -2.2], size: [1.8, 0.9], color: 0x4f7dff, intensity: 2.6 },
      // Tall cool front bounce card for the front panel and badge.
      { position: [0.2, 2.6, 5.2], size: [5.8, 3.6], color: 0xc4d4f4, intensity: 1.7 },
    ],
  },
  soviet: {
    domeTop: { color: 0x241f1a, intensity: 0.5 },
    domeHorizon: { color: 0x3d3020, intensity: 0.55 },
    domeBottom: { color: 0x110c07, intensity: 0.4 },
    domeDirection: [0.58, 0.81],
    softboxes: [
      // Warm amber key softbox, upper front right.
      { position: [2.9, 4.2, 3.2], size: [4.2, 3.2], color: 0xffe6bd, intensity: 7.0 },
      // Warm fill panel, left.
      { position: [-4.0, 2.3, 1.5], size: [3.2, 2.4], color: 0xffd7a8, intensity: 2.2 },
      // Overhead strip.
      { position: [0, 5.2, -0.4], size: [4.8, 0.9], color: 0xffe9c8, intensity: 4.2 },
      // Amber rim strip behind the deck.
      { position: [-1.7, 2.7, -4.0], size: [3.6, 0.75], color: 0xffb15c, intensity: 4.8 },
      // Tall warm front bounce card.
      { position: [-0.3, 2.6, 5.2], size: [5.8, 3.6], color: 0xe6d4b8, intensity: 1.7 },
    ],
    lamp: { position: [1.4, 1.1, -1.4], color: 0xff9f4d, intensity: 5.0, radius: 0.32 },
  },
};

function hdr(hex: number, intensity: number): Color {
  return new Color(hex).multiplyScalar(intensity);
}

function createDome(palette: StudioPalette): Mesh {
  const geometry = new SphereGeometry(DOME_RADIUS, 48, 24);
  const position = geometry.getAttribute('position');
  const colors = new Float32Array(position.count * 3);
  const top = hdr(palette.domeTop.color, palette.domeTop.intensity);
  const horizon = hdr(palette.domeHorizon.color, palette.domeHorizon.intensity);
  const bottom = hdr(palette.domeBottom.color, palette.domeBottom.intensity);
  const [dirX, dirZ] = palette.domeDirection;
  const sample = new Color();

  for (let index = 0; index < position.count; index += 1) {
    const x = position.getX(index) / DOME_RADIUS;
    const y = position.getY(index) / DOME_RADIUS;
    const z = position.getZ(index) / DOME_RADIUS;
    const horizontal = Math.hypot(x, z) || 1;
    // Brighten the horizon toward the key softbox so chrome picks up a
    // directional sweep instead of a uniform band.
    const facing = Math.max(-1, Math.min(1, (x / horizontal) * dirX + (z / horizontal) * dirZ));
    const side = 0.74 + 0.36 * facing;
    const vertical = Math.max(-1, Math.min(1, y));
    if (vertical >= 0) {
      sample.copy(horizon).lerp(top, Math.pow(vertical, 0.65));
    } else {
      sample.copy(horizon).lerp(bottom, Math.pow(-vertical, 0.55));
    }
    const gain = side * (1 - Math.abs(vertical) * 0.22);
    colors[index * 3] = sample.r * gain;
    colors[index * 3 + 1] = sample.g * gain;
    colors[index * 3 + 2] = sample.b * gain;
  }
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  const material = new MeshBasicMaterial({
    vertexColors: true,
    side: BackSide,
    fog: false,
    depthWrite: false,
  });
  const dome = new Mesh(geometry, material);
  dome.name = 'studio-dome';
  return dome;
}

function buildStudioScene(style: LightingStyle): Scene {
  const palette = STUDIOS[style];
  const stage = new Scene();
  stage.name = `studio-${style}`;
  stage.add(createDome(palette));

  for (const spec of palette.softboxes) {
    const panel = new Mesh(
      new PlaneGeometry(spec.size[0], spec.size[1]),
      new MeshBasicMaterial({
        color: hdr(spec.color, spec.intensity),
        side: DoubleSide,
        fog: false,
      }),
    );
    panel.position.set(...spec.position);
    panel.lookAt(0, 0.25, 0.05);
    if (spec.roll) {
      panel.rotateZ(spec.roll);
    }
    stage.add(panel);
  }

  if (palette.lamp) {
    const lamp = new Mesh(
      new SphereGeometry(palette.lamp.radius, 16, 12),
      new MeshBasicMaterial({
        color: hdr(palette.lamp.color, palette.lamp.intensity),
        fog: false,
      }),
    );
    lamp.position.set(...palette.lamp.position);
    stage.add(lamp);
  }

  return stage;
}

function disposeScene(root: Object3D): void {
  root.traverse((object) => {
    const mesh = object as Mesh;
    if (!mesh.isMesh) {
      return;
    }
    mesh.geometry.dispose();
    const material = mesh.material;
    if (Array.isArray(material)) {
      for (const entry of material) {
        entry.dispose();
      }
    } else {
      material.dispose();
    }
  });
}

export interface SceneEnvironment {
  /** Texture for the currently selected style. */
  readonly texture: Texture;
  /** Selects (and lazily bakes) the studio palette for a player. */
  setStyle(style: LightingStyle): Texture;
  dispose(): void;
}

/**
 * Image-based lighting from procedurally built studio scenes. Only the active
 * style is baked at startup; the other two are generated on first switch.
 */
export function createEnvironment(
  renderer: WebGLRenderer,
  initialStyle: LightingStyle = 'hifi',
): SceneEnvironment {
  const pmrem = new PMREMGenerator(renderer);
  const targets = new Map<LightingStyle, WebGLRenderTarget>();
  let current = initialStyle;

  const ensure = (style: LightingStyle): WebGLRenderTarget => {
    const existing = targets.get(style);
    if (existing) {
      return existing;
    }
    const studio = buildStudioScene(style);
    const target = pmrem.fromScene(studio, PMREM_SIGMA);
    disposeScene(studio);
    targets.set(style, target);
    return target;
  };

  ensure(current);

  return {
    get texture() {
      return ensure(current).texture;
    },
    setStyle(style) {
      current = style;
      return ensure(style).texture;
    },
    dispose() {
      for (const target of targets.values()) {
        target.dispose();
      }
      targets.clear();
      pmrem.dispose();
    },
  };
}

/** World size of one tabletop texture tile (metres per repeat). */
export const TABLE_TILE = 1.5;

/** Dark tabletop shared by all three turntables. */
export function createTable(materials: MaterialSet): Mesh {
  const geometry = new PlaneGeometry(18, 12);
  // Scale UVs to world size so the shared texture keeps one repeat per tile.
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < uv.count; i += 1) {
    uv.setXY(i, uv.getX(i) * (18 / TABLE_TILE), uv.getY(i) * (12 / TABLE_TILE));
  }
  uv.needsUpdate = true;
  const table = new Mesh(geometry, materials.table);
  table.name = 'tabletop';
  table.rotation.x = -Math.PI / 2;
  table.position.y = 0;
  table.receiveShadow = true;
  table.matrixAutoUpdate = false;
  table.updateMatrix();
  return table;
}
