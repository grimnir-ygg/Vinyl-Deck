import {
  BoxGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  Texture,
  type Material,
  type Object3D,
  type Points,
} from 'three';

import { applyBoxUVs, createRoundedBox, latheProfile } from '../scene/geometry';
import { createCanvasSurface, type MaterialSet } from '../scene/materials';
import { createKnurlGeometry } from '../scene/parts';
import {
  MAX_LIFT,
  TONEARM_ANGLES,
  TONEARM_HEIGHT_ABOVE_RECORD,
  TONEARM_PIVOT_X,
  TONEARM_PIVOT_Z,
} from '../scene/tonearm';
import type { TonearmAnimator, TonearmRig } from '../scene/tonearm';
import type { FpsCap, PlayerCommand, PlayerId, Rpm } from '../types/player';
import type { Track } from '../types/track';
import { clamp01, damp, positiveModulo } from '../utils/math';
import { formatTime } from '../utils/time';

// ---------------------------------------------------------------------------
// Dimensions shared by all turntable models (scene units, Y is up)
// ---------------------------------------------------------------------------

export const PLINTH_WIDTH = 2.0;
export const PLINTH_DEPTH = 1.8;
export const PLINTH_HEIGHT = 0.16;
export const PLINTH_CENTER_Y = 0.11;
export const PLINTH_TOP = 0.19;
export const DECK_PLATE_HEIGHT = 0.014;
export const DECK_TOP = PLINTH_TOP + DECK_PLATE_HEIGHT;

export const PLATTER_HEIGHT = 0.05;
export const PLATTER_TOP = DECK_TOP + PLATTER_HEIGHT;
export const PLATTER_RADIUS = 0.68;
export const MAT_HEIGHT = 0.008;
export const VINYL_BOTTOM = PLATTER_TOP + MAT_HEIGHT;
export const VINYL_THICKNESS = 0.012;
export const VINYL_TOP = VINYL_BOTTOM + VINYL_THICKNESS;
export const VINYL_RADIUS = 0.62;
export const TONEARM_PIVOT_Y = VINYL_TOP + TONEARM_HEIGHT_ABOVE_RECORD;

export const PROGRESS_X_MIN = -0.9;
export const PROGRESS_X_MAX = 0.34;
export const PROGRESS_LENGTH = PROGRESS_X_MAX - PROGRESS_X_MIN;
export const PROGRESS_CENTER_X = (PROGRESS_X_MIN + PROGRESS_X_MAX) / 2;
export const PROGRESS_Z = 0.735;

export const KEY_ROW_Z = 0.855;
export const KEY_ROW_X: Record<PlayerCommand, number> = {
  'play-pause': -0.85,
  prev: -0.67,
  next: -0.49,
  stop: -0.31,
  mute: -0.13,
};
export const RPM_33_POS = { x: 0.36, z: 0.845 };
export const RPM_45_POS = { x: 0.52, z: 0.845 };
export const KNOB_POS = { x: 0.8, z: 0.8 };

export const DISPLAY_POS = { x: -0.73, y: DECK_TOP + 0.032, z: -0.665 };
export const DISPLAY_TILT = 0.38;

export const MAX_DT = 0.1;

// ---------------------------------------------------------------------------
// Shared scene contracts
// ---------------------------------------------------------------------------

export interface SceneView {
  track: Track | null;
  progress: number;
  duration: number;
  time: number;
  rpm: Rpm;
  isPlaying: boolean;
  volume: number;
  level: number;
  muted: boolean;
  fpsCap: FpsCap;
  reducedMotion: boolean;
}

export interface CameraPose {
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
}

export type ControlId = PlayerCommand | 'tonearm' | 'volume' | 'rpm' | 'motor' | 'progress';

export type ControlKind = 'button' | 'knob' | 'tonearm' | 'lever' | 'progress' | 'rpm';

export interface PlayerAnchors {
  lcd: CanvasTexture | null;
  lcdCtx: CanvasRenderingContext2D | null;
  label: CanvasTexture;
  labelCtx: CanvasRenderingContext2D;
  vu: CanvasTexture | null;
  vuCtx: CanvasRenderingContext2D | null;
  strobe: Points | null;
  progressFill: Mesh;
  progressBg: Mesh;
}

export interface PlayerRefs {
  anchors: PlayerAnchors;
  interactive: Map<string, Object3D[]>;
  bloom: Object3D[];
}

export interface PlayerBuild {
  readonly id: PlayerId;
  readonly root: Group;
  readonly refs: PlayerRefs;
  readonly camera: CameraPose;
  readonly hoverColor: number;
  readonly tonearm: TonearmAnimator;
  update(view: SceneView, dt: number): void;
  press(controlId: ControlId): void;
  setHover(controlId: ControlId | null): void;
  dispose(): void;
}

export function registerControl(refs: PlayerRefs, id: ControlId, ...objects: Object3D[]): void {
  const list = refs.interactive.get(id) ?? [];
  for (const object of objects) {
    object.userData.vinylControl = id;
    list.push(object);
  }
  refs.interactive.set(id, list);
}

export function collectInteractiveMeshes(refs: PlayerRefs): Object3D[] {
  const meshes: Object3D[] = [];
  for (const list of refs.interactive.values()) {
    for (const object of list) {
      meshes.push(object);
    }
  }
  return meshes;
}

// ---------------------------------------------------------------------------
// Programmatic textures & text
// ---------------------------------------------------------------------------

export const UI_FONT = "'Segoe UI', 'Segoe UI Variable', Tahoma, sans-serif";

export interface TextTextureOptions {
  width?: number;
  height?: number;
  fontPx?: number;
  weight?: number;
  color?: string;
  background?: string | null;
  border?: string | null;
  round?: boolean;
  maxWidth?: number;
  letterSpacing?: number;
  /** CSS font stack; defaults to the shared UI sans. */
  font?: string;
}

export function createTextTexture(text: string, options: TextTextureOptions = {}): CanvasTexture {
  const width = options.width ?? 256;
  const height = options.height ?? 96;
  const { canvas, ctx } = createCanvasSurface(width, height);
  const round = options.round ?? false;
  const background = options.background ?? null;

  if (background) {
    ctx.fillStyle = background;
    if (round) {
      ctx.beginPath();
      ctx.arc(width / 2, height / 2, Math.min(width, height) / 2 - 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillRect(0, 0, width, height);
    }
  }

  if (options.border && round) {
    ctx.strokeStyle = options.border;
    ctx.lineWidth = Math.max(2, width * 0.035);
    ctx.beginPath();
    ctx.arc(width / 2, height / 2, Math.min(width, height) / 2 - 4, 0, Math.PI * 2);
    ctx.stroke();
  } else if (options.border) {
    ctx.strokeStyle = options.border;
    ctx.lineWidth = Math.max(2, width * 0.02);
    ctx.strokeRect(2, 2, width - 4, height - 4);
  }

  const fontPx = options.fontPx ?? 42;
  ctx.font = `${options.weight ?? 600} ${fontPx}px ${options.font ?? UI_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = options.color ?? '#e8e0d2';

  let label = text;
  const maxWidth = options.maxWidth ?? width * (round ? 0.62 : 0.86);
  if (ctx.measureText(label).width > maxWidth) {
    while (label.length > 1 && ctx.measureText(`${label}…`).width > maxWidth) {
      label = label.slice(0, -1);
    }
    label = `${label}…`;
  }
  ctx.fillText(label, width / 2, height / 2 + fontPx * 0.04);

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 16;
  texture.generateMipmaps = true;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function createFlatLabelMesh(
  texture: Texture,
  width: number,
  height: number,
  color = 0xffffff,
): Mesh {
  const material = new MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    color,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const mesh = new Mesh(new PlaneGeometry(width, height), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = 2;
  return mesh;
}

export function drawWrappedCenteredText(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  startY: number,
  maxWidth: number,
  lineHeight: number,
  maxLines: number,
): number {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth || !current) {
      if (!current && ctx.measureText(word).width > maxWidth) {
        let cut = word;
        while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxWidth) {
          cut = cut.slice(0, -1);
        }
        lines.push(`${cut}…`);
        current = '';
      } else {
        current = candidate;
      }
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) {
    lines.push(current);
  }

  const visible = lines.slice(0, maxLines);
  if (lines.length > maxLines && visible.length > 0) {
    let last = visible[visible.length - 1] ?? '';
    while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
      last = last.slice(0, -1);
    }
    visible[visible.length - 1] = `${last}…`;
  }

  visible.forEach((line, index) => {
    ctx.fillText(line, cx, startY + index * lineHeight);
  });
  return visible.length;
}

// ---------------------------------------------------------------------------
// Shared mechanical helpers
// ---------------------------------------------------------------------------

export class PressRegistry {
  private readonly items = new Map<
    string,
    Array<{ object: Object3D; baseY: number; depth: number; age: number; active: boolean }>
  >();

  register(object: Object3D, controlId: string, depth = 0.012): void {
    const list = this.items.get(controlId) ?? [];
    list.push({ object, baseY: object.position.y, depth, age: 0, active: false });
    this.items.set(controlId, list);
  }

  press(controlId: string): void {
    const list = this.items.get(controlId);
    if (!list) {
      return;
    }
    for (const item of list) {
      item.age = 0;
      item.active = true;
    }
  }

  update(dt: number): void {
    for (const list of this.items.values()) {
      for (const item of list) {
        if (!item.active) {
          continue;
        }
        item.age += dt;
        const phase = Math.min(item.age / 0.18, 1);
        const offset = Math.sin(phase * Math.PI) * item.depth;
        item.object.position.y = item.baseY - offset;
        if (phase >= 1) {
          item.active = false;
          item.object.position.y = item.baseY;
        }
      }
    }
  }
}

/** 33/45 rpm platter inertia with spin-up and run-down. */
export class PlatterMotor {
  angle = 0;
  private velocity = 0;

  constructor(
    private readonly spinUpLambda = 6,
    private readonly runDownLambda = 4,
  ) {}

  get angularVelocity(): number {
    return this.velocity;
  }

  update(view: SceneView, dt: number): number {
    const rpm = view.rpm === 45 ? 45 : 33;
    const target = view.isPlaying ? (rpm * Math.PI * 2) / 60 : 0;
    const lambda = view.isPlaying ? this.spinUpLambda : this.runDownLambda;
    this.velocity = damp(this.velocity, target, lambda, dt);
    if (Math.abs(this.velocity) < 0.002) {
      this.velocity = 0;
    }
    this.angle = positiveModulo(this.angle + this.velocity * dt, Math.PI * 32);
    return this.angle;
  }
}

// ---------------------------------------------------------------------------
// Hover highlighting
// ---------------------------------------------------------------------------

const hoverOriginals = new WeakMap<Material, { color: number; intensity: number }>();

export function setControlHighlight(
  meshes: Object3D[] | undefined,
  active: boolean,
  hoverColor: number,
): void {
  if (!meshes) {
    return;
  }
  for (const root of meshes) {
    root.traverse((object) => {
      const mesh = object as Mesh;
      if (!mesh.isMesh) {
        return;
      }
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const material of materials) {
        if (!(material instanceof MeshStandardMaterial)) {
          continue;
        }
        let original = hoverOriginals.get(material);
        if (!original) {
          original = { color: material.emissive.getHex(), intensity: material.emissiveIntensity };
          hoverOriginals.set(material, original);
        }
        if (active) {
          material.emissive.setHex(hoverColor);
          material.emissiveIntensity = Math.max(original.intensity, 0.42);
        } else {
          material.emissive.setHex(original.color);
          material.emissiveIntensity = original.intensity;
        }
      }
    });
  }
}

// ---------------------------------------------------------------------------
// Widgets built from primitives
// ---------------------------------------------------------------------------

export interface LedHandle {
  mesh: Mesh;
  material: MeshStandardMaterial;
}

export function createLed(color: number, radius: number, height: number): LedHandle {
  const material = new MeshStandardMaterial({
    color: 0x0b0b0c,
    emissive: color,
    emissiveIntensity: 0.06,
    roughness: 0.18,
    metalness: 0.15,
  });
  const half = height / 2;
  const profile: Array<[number, number]> = [
    [radius * 0.98, -half],
    [radius * 1.03, -half + height * 0.14],
    [radius, half - radius * 0.72],
    [radius * 0.82, half - radius * 0.28],
    [radius * 0.45, half - radius * 0.04],
    [0, half],
  ];
  const mesh = new Mesh(latheProfile(profile, 24), material);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return { mesh, material };
}

export function setLed(material: MeshStandardMaterial, on: boolean, onIntensity = 2.4): void {
  material.emissiveIntensity = on ? onIntensity : 0.06;
}

export interface KeyButtonOptions {
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  label: string;
  baseMaterial: Material;
  capColor: string;
  textColor: string;
  fontPx?: number;
  round?: boolean;
  radius?: number;
  accentBorder?: string;
  /** Metal ring around a round key (33/45 buttons). */
  ringMaterial?: Material;
}

export interface KeyButton {
  group: Group;
  hit: Mesh;
}

export function createKeyButton(options: KeyButtonOptions): KeyButton {
  const group = new Group();
  group.position.set(options.x, DECK_TOP, options.z);

  const material = (options.baseMaterial as MeshStandardMaterial).clone();
  let hit: Mesh;

  if (options.round) {
    const radius = options.radius ?? 0.045;
    if (options.ringMaterial) {
      const ring = new Mesh(
        latheProfile(
          [
            [radius * 1.02, 0],
            [radius * 1.2, 0],
            [radius * 1.27, options.height * 0.2],
            [radius * 1.24, options.height * 0.36],
            [radius * 1.02, options.height * 0.4],
          ],
          40,
        ),
        options.ringMaterial,
      );
      ring.castShadow = true;
      ring.receiveShadow = true;
      group.add(ring);
    }
    hit = new Mesh(
      latheProfile(
        [
          [0, 0],
          [radius * 0.94, 0],
          [radius, options.height * 0.16],
          [radius, options.height * 0.84],
          [radius * 0.9, options.height],
          [0, options.height],
        ],
        40,
      ),
      material,
    );
    const texture = createTextTexture(options.label, {
      width: 256,
      height: 256,
      round: true,
      background: options.capColor,
      border: options.accentBorder ?? null,
      color: options.textColor,
      fontPx: (options.fontPx ?? 46) * 2,
      weight: 700,
    });
    const label = createFlatLabelMesh(texture, radius * 1.64, radius * 1.64);
    label.position.y = options.height + 0.0012;
    group.add(hit, label);
  } else {
    const corner = Math.min(options.height * 0.4, 0.009);
    const body = createRoundedBox(options.width, options.height, options.depth, corner, 3);
    applyBoxUVs(body, 0.32);
    hit = new Mesh(body, material);
    hit.position.y = options.height / 2;
    const texture = createTextTexture(options.label, {
      width: 512,
      height: 192,
      background: null,
      color: options.textColor,
      fontPx: (options.fontPx ?? 46) * 2,
      weight: 700,
    });
    const labelWidth = options.width * 0.9;
    const label = createFlatLabelMesh(texture, labelWidth, labelWidth * (192 / 512));
    label.position.y = options.height + 0.0012;
    group.add(hit, label);
  }

  hit.castShadow = true;
  hit.receiveShadow = true;
  return { group, hit };
}

export function createBaseRefs(
  label: { labelTexture: CanvasTexture; labelCtx: CanvasRenderingContext2D },
  progressBar: ProgressBarHandle,
): PlayerRefs {
  return {
    anchors: {
      lcd: null,
      lcdCtx: null,
      label: label.labelTexture,
      labelCtx: label.labelCtx,
      vu: null,
      vuCtx: null,
      strobe: null,
      progressFill: progressBar.fill,
      progressBg: progressBar.bg,
    },
    interactive: new Map(),
    bloom: [progressBar.fill],
  };
}

export interface KnobHandle {
  group: Group;
  hit: Mesh;
  indicatorMaterial: MeshStandardMaterial;
}

export interface KnobOptions {
  x: number;
  z: number;
  radius: number;
  height: number;
  material: Material;
  indicatorColor: number;
  flatShading?: boolean;
  segments?: number;
}

export function createKnob(options: KnobOptions): KnobHandle {
  const group = new Group();
  group.position.set(options.x, DECK_TOP, options.z);
  const r = options.radius;
  const h = options.height;

  const bodyMaterial = (options.material as MeshStandardMaterial).clone();
  if (options.flatShading) {
    bodyMaterial.flatShading = true;
    bodyMaterial.needsUpdate = true;
  }

  // Turned base flange seated on the panel.
  const flange = new Mesh(
    latheProfile(
      [
        [0, 0],
        [r * 1.18, 0],
        [r * 1.22, h * 0.05],
        [r * 1.18, h * 0.12],
        [r * 1.02, h * 0.14],
      ],
      48,
    ),
    bodyMaterial,
  );
  flange.castShadow = true;
  flange.receiveShadow = true;
  group.add(flange);

  if (options.flatShading) {
    // Faceted bakelite-style knob (the «Верста» deck).
    const body = new Mesh(
      latheProfile(
        [
          [0, h * 0.12],
          [r * 0.98, h * 0.12],
          [r * 1.02, h * 0.3],
          [r, h * 0.64],
          [r * 0.84, h * 0.76],
          [r * 0.84, h * 0.86],
          [r * 0.94, h * 0.97],
          [r * 0.78, h],
          [0, h],
        ],
        options.segments ?? 10,
      ),
      bodyMaterial,
    );
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);
  } else {
    const body = new Mesh(
      latheProfile(
        [
          [0, h * 0.12],
          [r * 0.94, h * 0.12],
          [r * 0.95, h * 0.66],
          [r * 0.86, h * 0.72],
          [r * 0.86, h * 0.82],
          [r * 0.95, h * 0.95],
          [r * 0.8, h],
          [0, h],
        ],
        options.segments ?? 48,
      ),
      bodyMaterial,
    );
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);

    const gripHeight = h * 0.52;
    const knurl = new Mesh(
      createKnurlGeometry({
        radius: r * 0.965,
        height: gripHeight,
        ribs: 36,
        depth: 0.007,
        ribWidth: 0.0055,
      }),
      bodyMaterial,
    );
    knurl.position.y = h * 0.13 + gripHeight / 2;
    knurl.castShadow = true;
    group.add(knurl);
  }

  const indicatorMaterial = new MeshStandardMaterial({
    color: 0x111111,
    emissive: options.indicatorColor,
    emissiveIntensity: 0.75,
    roughness: 0.35,
    metalness: 0,
  });
  const indicator = new Mesh(new BoxGeometry(r * 0.14, 0.006, r * 0.66), indicatorMaterial);
  indicator.position.set(0, h + 0.003, -r * 0.5);
  indicator.castShadow = false;

  const hitMaterial = new MeshBasicMaterial({ visible: false });
  const hit = new Mesh(new CylinderGeometry(r * 1.22, r * 1.22, 0.12, 12), hitMaterial);
  hit.position.y = 0.05;

  group.add(indicator, hit);
  return { group, hit, indicatorMaterial };
}

export interface ProgressBarOptions {
  z: number;
  depth: number;
  height: number;
  slotMaterial: Material;
  fillColor: number;
}

export interface ProgressBarHandle {
  group: Group;
  bg: Mesh;
  fill: Mesh;
  fillMaterial: MeshStandardMaterial;
}

export function createProgressBar(options: ProgressBarOptions): ProgressBarHandle {
  const group = new Group();
  const frameMaterial = (options.slotMaterial as MeshStandardMaterial).clone();
  const slotMaterial = (options.slotMaterial as MeshStandardMaterial).clone();
  slotMaterial.color.multiplyScalar(0.22);

  // Machined frame sitting proud of the panel with a dark slot and a glowing
  // inlay. The frame stays compact so it never collides with the LED bezels
  // at the row below.
  const frameGeometry = createRoundedBox(
    PROGRESS_LENGTH + 0.044,
    0.012,
    options.depth * 0.9,
    0.004,
    2,
  );
  applyBoxUVs(frameGeometry, 0.32);
  const frame = new Mesh(frameGeometry, frameMaterial);
  frame.position.set(PROGRESS_CENTER_X, DECK_TOP + 0.004, options.z);
  frame.castShadow = true;
  frame.receiveShadow = true;
  group.add(frame);

  const slugGeometry = applyBoxUVs(
    new BoxGeometry(PROGRESS_LENGTH, 0.003, options.depth * 0.5),
    0.32,
  );
  const bg = new Mesh(slugGeometry, slotMaterial);
  bg.position.set(PROGRESS_CENTER_X, DECK_TOP + 0.0105, options.z);
  bg.receiveShadow = true;

  const fillHeight = options.height * 0.55;
  const fillMaterial = new MeshStandardMaterial({
    color: 0x050505,
    emissive: options.fillColor,
    emissiveIntensity: 1.55,
    roughness: 0.45,
    metalness: 0,
  });
  const fill = new Mesh(
    new BoxGeometry(PROGRESS_LENGTH, fillHeight, options.depth * 0.28),
    fillMaterial,
  );
  fill.position.set(
    PROGRESS_X_MIN + PROGRESS_LENGTH * 0.0005,
    DECK_TOP + 0.0125 + fillHeight * 0.3,
    options.z,
  );
  fill.scale.x = 0.001;
  fill.castShadow = false;

  group.add(bg, fill);
  return { group, bg, fill, fillMaterial };
}

export function setProgressFill(fill: Mesh, progress: number): void {
  const value = Math.max(clamp01(progress), 0.001);
  fill.scale.x = value;
  fill.position.x = PROGRESS_X_MIN + (PROGRESS_LENGTH * value) / 2;
}

export function setProgressBar(refs: PlayerRefs, progress: number): void {
  setProgressFill(refs.anchors.progressFill, progress);
}

/** Invisible, generously sized hit volume used for raycasting controls. */
export function createHitVolume(geometry: BoxGeometry | CylinderGeometry): Mesh {
  const mesh = new Mesh(geometry, new MeshBasicMaterial({ visible: false }));
  mesh.userData.vinylHit = true;
  return mesh;
}

// ---------------------------------------------------------------------------
// Shared LCD screen renderer (Hi-Fi and DJ)
// ---------------------------------------------------------------------------

export interface LcdPalette {
  background: string;
  backgroundEdge: string;
  ink: string;
  softInk: string;
  accent: string;
  line: string;
}

export function lcdStatusText(view: SceneView): string {
  if (view.muted) {
    return view.isPlaying ? 'БЕЗ ЗВУКА' : 'ЗВУК ВЫКЛ';
  }
  if (view.isPlaying) {
    return 'ИГРАЕТ';
  }
  return view.track ? 'ПАУЗА' : 'ОЖИДАНИЕ';
}

export function drawLcdScreen(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  view: SceneView,
  palette: LcdPalette,
  brand: string,
): void {
  const gradient = ctx.createLinearGradient(0, 0, 0, height);
  gradient.addColorStop(0, palette.backgroundEdge);
  gradient.addColorStop(0.18, palette.background);
  gradient.addColorStop(0.86, palette.background);
  gradient.addColorStop(1, palette.backgroundEdge);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);

  // Scanline texture, kept very light so the screen stays legible.
  ctx.fillStyle = palette.line;
  for (let y = 2; y < height; y += 4) {
    ctx.fillRect(0, y, width, 1);
  }

  ctx.strokeStyle = palette.line;
  ctx.lineWidth = 3;
  ctx.strokeRect(1.5, 1.5, width - 3, height - 3);

  ctx.textBaseline = 'middle';

  const pad = 20;
  const fit = (text: string, maxWidth: number): string => {
    if (ctx.measureText(text).width <= maxWidth) {
      return text;
    }
    let fitted = text;
    while (fitted.length > 1 && ctx.measureText(`${fitted}…`).width > maxWidth) {
      fitted = fitted.slice(0, -1);
    }
    return `${fitted}…`;
  };

  // Row 1: device brand and selected speed.
  ctx.textAlign = 'left';
  ctx.font = `700 16px ${UI_FONT}`;
  ctx.fillStyle = palette.ink;
  ctx.fillText(brand, pad, 20);
  ctx.textAlign = 'right';
  ctx.fillStyle = palette.accent;
  ctx.fillText(view.rpm === 45 ? '45 RPM' : '33⅓ RPM', width - pad, 20);

  // Row 2: transport status.
  ctx.textAlign = 'left';
  ctx.font = `600 15px ${UI_FONT}`;
  ctx.fillStyle = palette.softInk;
  ctx.fillText(lcdStatusText(view), pad, 42);

  // Row 3: track title, single line, ellipsized.
  const title = view.track?.title ?? 'Нет трека — добавьте музыку';
  ctx.font = `700 30px ${UI_FONT}`;
  ctx.fillStyle = palette.ink;
  ctx.fillText(fit(title, width - pad * 2), pad, 72);

  // Row 4: artist on the left, elapsed / total on the right.
  const timeText = `${formatTime(view.time)} / ${formatTime(view.duration)}`;
  ctx.textAlign = 'right';
  ctx.font = `700 18px ${UI_FONT}`;
  const timeWidth = ctx.measureText(timeText).width;
  ctx.fillStyle = palette.accent;
  ctx.fillText(timeText, width - pad, 99);

  ctx.textAlign = 'left';
  ctx.font = `500 17px ${UI_FONT}`;
  ctx.fillStyle = palette.softInk;
  ctx.fillText(fit(view.track?.artist ?? 'Vinyl Deck', width - pad * 2 - timeWidth - 16), pad, 99);

  // Bottom progress strip.
  const barX = pad;
  const barY = height - 10;
  const barW = width - pad * 2;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
  ctx.fillRect(barX, barY, barW, 5);
  ctx.fillStyle = palette.accent;
  ctx.fillRect(barX, barY, barW * clamp01(view.progress), 5);

  ctx.textAlign = 'left';
}

// ---------------------------------------------------------------------------
// Disposal
// ---------------------------------------------------------------------------

export function disposePlayerTree(root: Object3D, shared: Set<Material | Texture>): void {
  const geometries = new Set<{ dispose(): void }>();
  const materials = new Set<Material>();
  const textures = new Set<Texture>();

  root.traverse((object) => {
    const candidate = object as {
      isMesh?: boolean;
      isPoints?: boolean;
      geometry?: { dispose(): void };
      material?: Material | Material[];
    };
    if (!candidate.isMesh && !candidate.isPoints) {
      return;
    }
    if (candidate.geometry) {
      geometries.add(candidate.geometry);
    }
    const list = Array.isArray(candidate.material)
      ? candidate.material
      : candidate.material
        ? [candidate.material]
        : [];
    for (const material of list) {
      if (material && !shared.has(material)) {
        materials.add(material);
      }
    }
  });

  for (const material of materials) {
    for (const value of Object.values(material)) {
      if (value instanceof Texture && !shared.has(value)) {
        textures.add(value);
      }
    }
  }

  for (const geometry of geometries) {
    geometry.dispose();
  }
  for (const texture of textures) {
    texture.dispose();
  }
  for (const material of materials) {
    material.dispose();
  }
}

/** Shared helper to assemble the player build object. */
export function makePlayerBuild(params: {
  id: PlayerId;
  root: Group;
  refs: PlayerRefs;
  camera: CameraPose;
  hoverColor: number;
  tonearm: TonearmAnimator;
  update: (view: SceneView, dt: number) => void;
  press: (controlId: ControlId) => void;
  materials: MaterialSet;
}): PlayerBuild {
  return {
    id: params.id,
    root: params.root,
    refs: params.refs,
    camera: params.camera,
    hoverColor: params.hoverColor,
    tonearm: params.tonearm,
    update: params.update,
    press: params.press,
    setHover(controlId) {
      for (const [id, meshes] of params.refs.interactive) {
        setControlHighlight(meshes, id === controlId, params.hoverColor);
      }
    },
    dispose() {
      disposePlayerTree(params.root, params.materials.shared);
      params.root.clear();
    },
  };
}

/** Hides internal tonearm state type re-exports from player modules. */
export type { TonearmRig };

/** Creates a simple solid-colour accent material that is owned by one player. */
export function accentMaterial(color: number, emissive = 0.4): MeshStandardMaterial {
  return new MeshStandardMaterial({
    color: new Color(color).multiplyScalar(0.35),
    emissive: color,
    emissiveIntensity: emissive,
    roughness: 0.45,
    metalness: 0.1,
  });
}

/** Freezes an already positioned subtree whose transforms never animate. */
export function freezeStatic(root: Object3D): void {
  root.updateMatrixWorld(true);
  root.traverse((child) => {
    if (child === root) {
      return;
    }
    child.matrixAutoUpdate = false;
    child.updateMatrix();
  });
}

export interface LcdHandle {
  mesh: Mesh;
  material: MeshBasicMaterial;
  texture: CanvasTexture;
  ctx: CanvasRenderingContext2D;
}

/** Flat canvas-backed screen that lies on the panel (local +Y normal). */
export function createCanvasPanel(
  pixelWidth: number,
  pixelHeight: number,
  planeWidth: number,
  planeHeight: number,
  brightness: [number, number, number],
): LcdHandle {
  const { canvas, ctx } = createCanvasSurface(pixelWidth, pixelHeight);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 16;
  texture.generateMipmaps = true;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  const material = new MeshBasicMaterial({ map: texture, toneMapped: false });
  material.color.setRGB(brightness[0], brightness[1], brightness[2]);
  const mesh = new Mesh(new PlaneGeometry(planeWidth, planeHeight), material);
  mesh.rotation.x = -Math.PI / 2;
  return { mesh, material, texture, ctx };
}

// ---------------------------------------------------------------------------
// Assembled hardware: display console, knob scale, tonearm rest
// ---------------------------------------------------------------------------

export interface DisplayConsoleOptions {
  /** Already tilted LCD/VU plane (`createCanvasPanel`), positioned by the console. */
  screen: Mesh;
  screenWidth: number;
  screenHeight: number;
  housingMaterial: Material;
  frameMaterial: Material;
  screwMaterial?: Material;
  glassMaterial?: Material;
  width?: number;
  depth?: number;
  height?: number;
}

/**
 * Beveled console housing with a raised bezel, recessed screen, corner screws
 * and an optional flush cover glass. Origin is the housing centre; the caller
 * places the group at `DISPLAY_POS` and applies `DISPLAY_TILT`.
 */
export function createDisplayConsole(options: DisplayConsoleOptions): Group {
  const width = options.width ?? 0.5;
  const depth = options.depth ?? 0.25;
  const height = options.height ?? 0.054;
  const top = height / 2;
  const group = new Group();
  group.name = 'display-console';

  const housingGeometry = createRoundedBox(width, height, depth, 0.011, 3);
  applyBoxUVs(housingGeometry, 0.4);
  const housing = new Mesh(housingGeometry, options.housingMaterial);
  housing.castShadow = true;
  housing.receiveShadow = true;
  group.add(housing);

  // Raised bezel framing the recessed screen.
  const bar = 0.022;
  const frameHeight = 0.012;
  const frameY = top + 0.004;
  const outerWidth = options.screenWidth + bar * 2;
  const halfX = options.screenWidth / 2 + bar / 2;
  const halfZ = options.screenHeight / 2 + bar / 2;
  for (const z of [-halfZ, halfZ]) {
    const geometry = createRoundedBox(outerWidth, frameHeight, bar, 0.004, 2);
    applyBoxUVs(geometry, 0.25);
    const mesh = new Mesh(geometry, options.frameMaterial);
    mesh.position.set(0, frameY, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  for (const x of [-halfX, halfX]) {
    const geometry = createRoundedBox(bar, frameHeight, options.screenHeight, 0.004, 2);
    applyBoxUVs(geometry, 0.25);
    const mesh = new Mesh(geometry, options.frameMaterial);
    mesh.position.set(x, frameY, 0);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  options.screen.position.set(0, top + 0.001, 0);
  group.add(options.screen);

  if (options.glassMaterial) {
    const glass = new Mesh(
      new PlaneGeometry(options.screenWidth + 0.028, options.screenHeight + 0.028),
      options.glassMaterial,
    );
    glass.rotation.x = -Math.PI / 2;
    glass.position.y = top + 0.0105;
    glass.renderOrder = 3;
    glass.raycast = () => undefined;
    group.add(glass);
  }

  if (options.screwMaterial) {
    const screwX = width / 2 - 0.024;
    const screwZ = depth / 2 - 0.02;
    for (const [x, z] of [
      [-screwX, -screwZ],
      [screwX, -screwZ],
      [-screwX, screwZ],
      [screwX, screwZ],
    ] as const) {
      const screw = new Mesh(
        latheProfile(
          [
            [0, 0],
            [0.0065, 0],
            [0.0065, 0.002],
            [0.0048, 0.0034],
            [0, 0.0034],
          ],
          16,
        ),
        options.screwMaterial,
      );
      screw.position.set(x, top - 0.0005, z);
      group.add(screw);
    }
  }

  return group;
}

export interface KnobScaleOptions {
  x: number;
  z: number;
  /** Radius of the knob the scale surrounds. */
  radius: number;
  ringMaterial: Material;
  tickMaterial: Material;
  ticks?: number;
  /** Half-angle of the tick arc in radians; the front arc stays open. */
  spread?: number;
}

/** Machined ring and engraved tick marks printed around the volume knob. */
export function createKnobScale(options: KnobScaleOptions): Group {
  const group = new Group();
  group.name = 'knob-scale';
  group.position.set(options.x, DECK_TOP, options.z);
  const r = options.radius;

  const ring = new Mesh(
    latheProfile(
      [
        [r * 1.24, 0],
        [r * 1.42, 0],
        [r * 1.45, 0.0028],
        [r * 1.4, 0.0055],
        [r * 1.25, 0.0055],
        [r * 1.22, 0.003],
      ],
      64,
    ),
    options.ringMaterial,
  );
  ring.receiveShadow = true;
  group.add(ring);

  const count = options.ticks ?? 11;
  const spread = options.spread ?? (135 * Math.PI) / 180;
  const tickRadius = r * 1.6;
  for (let index = 0; index < count; index += 1) {
    const angle = -spread + (2 * spread * index) / (count - 1);
    const tick = new Mesh(new BoxGeometry(0.004, 0.003, 0.018), options.tickMaterial);
    // 0 rad points toward the back of the deck; ticks fan out to ±spread.
    tick.position.set(Math.sin(angle) * tickRadius, 0.0016, -Math.cos(angle) * tickRadius);
    tick.rotation.y = Math.PI - angle;
    group.add(tick);
  }
  return group;
}

export interface TonearmRestOptions {
  material: Material;
  padMaterial: Material;
  accentMaterial?: Material;
}

/**
 * Tonearm parking post: turned base and pillar, U-shaped cradle with a rubber
 * pad and prongs, placed where the tube actually rests when the arm is parked
 * (radius 0.70 along the rest angle, lifted by `MAX_LIFT`).
 */
export function createTonearmRest(options: TonearmRestOptions): Group {
  const angle = TONEARM_ANGLES.rest;
  const distance = 0.7;
  const group = new Group();
  group.name = 'tonearm-rest';
  group.position.set(
    TONEARM_PIVOT_X + distance * Math.cos(angle),
    DECK_TOP,
    TONEARM_PIVOT_Z - distance * Math.sin(angle),
  );
  group.rotation.y = angle;

  const tubeY = TONEARM_PIVOT_Y + distance * Math.sin(MAX_LIFT) - DECK_TOP;
  const saddleHeight = 0.018;
  const saddleTop = tubeY - 0.016;
  const postTop = saddleTop - saddleHeight;

  const base = new Mesh(
    latheProfile(
      [
        [0, 0],
        [0.062, 0],
        [0.066, 0.004],
        [0.06, 0.009],
        [0.042, 0.011],
        [0, 0.011],
      ],
      40,
    ),
    options.material,
  );
  base.castShadow = true;
  base.receiveShadow = true;
  group.add(base);

  const post = new Mesh(
    latheProfile(
      [
        [0, 0.009],
        [0.034, 0.009],
        [0.034, 0.018],
        [0.026, 0.026],
        [0.019, postTop * 0.5],
        [0.017, postTop - 0.016],
        [0.024, postTop - 0.01],
        [0.024, postTop],
        [0, postTop],
      ],
      32,
    ),
    options.material,
  );
  post.castShadow = true;
  post.receiveShadow = true;
  group.add(post);

  if (options.accentMaterial) {
    const collar = new Mesh(
      latheProfile(
        [
          [0.024, postTop * 0.5 - 0.008],
          [0.028, postTop * 0.5 - 0.006],
          [0.028, postTop * 0.5 + 0.006],
          [0.024, postTop * 0.5 + 0.008],
        ],
        32,
      ),
      options.accentMaterial,
    );
    collar.castShadow = true;
    group.add(collar);
  }

  const saddleGeometry = createRoundedBox(0.105, saddleHeight, 0.07, 0.006, 3);
  applyBoxUVs(saddleGeometry, 0.25);
  const saddle = new Mesh(saddleGeometry, options.material);
  saddle.position.set(0, saddleTop - saddleHeight / 2, 0);
  saddle.castShadow = true;
  saddle.receiveShadow = true;
  group.add(saddle);

  const padGeometry = createRoundedBox(0.086, 0.006, 0.05, 0.0025, 2);
  applyBoxUVs(padGeometry, 0.2);
  const pad = new Mesh(padGeometry, options.padMaterial);
  pad.position.set(0, saddleTop + 0.002, 0);
  pad.receiveShadow = true;
  group.add(pad);

  for (const z of [-0.037, 0.037]) {
    const prongGeometry = createRoundedBox(0.06, 0.052, 0.012, 0.004, 2);
    applyBoxUVs(prongGeometry, 0.2);
    const prong = new Mesh(prongGeometry, options.material);
    prong.position.set(-0.008, saddleTop + 0.014, z);
    prong.castShadow = true;
    prong.receiveShadow = true;
    group.add(prong);
  }

  return group;
}
