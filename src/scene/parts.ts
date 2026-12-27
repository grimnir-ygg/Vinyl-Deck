import {
  BoxGeometry,
  CanvasTexture,
  CylinderGeometry,
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  type BufferGeometry,
  type Material,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import { latheProfile } from './geometry';
import { createCanvasSurface } from './materials';

export interface FootOptions {
  x: number;
  z: number;
  radius: number;
  height: number;
  rubber: Material;
  cap?: Material;
}

/** Rubber isolation foot with a bevelled metal trim ring. Origin at floor. */
export function createFoot(options: FootOptions): Group {
  const group = new Group();
  group.position.set(options.x, 0, options.z);
  const r = options.radius;
  const h = options.height;

  const body = new Mesh(
    latheProfile(
      [
        [0, 0],
        [r * 0.78, 0],
        [r * 0.94, h * 0.15],
        [r, h * 0.45],
        [r * 0.98, h * 0.72],
        [r * 0.86, h],
        [r * 0.6, h + 0.002],
        [0, h + 0.002],
      ],
      40,
    ),
    options.rubber,
  );
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  if (options.cap) {
    const cap = new Mesh(
      latheProfile(
        [
          [r * 0.88, h * 0.62],
          [r * 0.93, h * 0.68],
          [r * 0.93, h * 0.9],
          [r * 0.85, h * 0.96],
          [0, h * 0.96],
        ],
        40,
      ),
      options.cap,
    );
    cap.castShadow = true;
    group.add(cap);
  }
  return group;
}

/** Turned metal bezel that seats an LED or pilot lamp on the panel. */
export function createLedBezel(material: Material, radius: number, height = 0.006): Mesh {
  const bezel = new Mesh(
    latheProfile(
      [
        [radius * 1.04, 0],
        [radius * 1.22, 0],
        [radius * 1.38, height * 0.34],
        [radius * 1.32, height * 0.8],
        [radius * 1.12, height],
        [radius * 1.04, height * 0.86],
      ],
      32,
    ),
    material,
  );
  bezel.castShadow = true;
  bezel.receiveShadow = true;
  return bezel;
}

export interface ScrewOptions {
  x: number;
  y: number;
  z: number;
  radius: number;
  height: number;
  material: Material;
  style?: 'slot' | 'hex';
  rotationY?: number;
  slotMaterial?: Material;
}

/** Hex bolt or slotted screw head with a small washer. Origin at base. */
export function createScrew(options: ScrewOptions): Group {
  const group = new Group();
  group.position.set(options.x, options.y, options.z);
  group.rotation.y = options.rotationY ?? 0;
  const r = options.radius;
  const h = options.height;

  const washer = new Mesh(
    new CylinderGeometry(r * 1.42, r * 1.46, Math.min(h * 0.28, 0.0025), 24),
    options.material,
  );
  washer.position.y = Math.min(h * 0.28, 0.0025) / 2;
  washer.castShadow = true;
  washer.receiveShadow = true;
  group.add(washer);

  if (options.style === 'hex') {
    const head = new Mesh(new CylinderGeometry(r, r * 1.04, h, 6), options.material);
    head.position.y = h / 2 + 0.001;
    head.castShadow = true;
    head.receiveShadow = true;
    group.add(head);
  } else {
    const head = new Mesh(
      latheProfile(
        [
          [0, 0],
          [r, 0],
          [r * 1.02, h * 0.55],
          [r * 0.88, h],
          [0, h],
        ],
        20,
      ),
      options.material,
    );
    head.position.y = 0.001;
    head.castShadow = true;
    head.receiveShadow = true;
    group.add(head);
    if (options.slotMaterial) {
      const slot = new Mesh(new BoxGeometry(r * 1.62, 0.0012, r * 0.3), options.slotMaterial);
      slot.position.y = h + 0.0018;
      slot.rotation.y = 0.5;
      group.add(slot);
    }
  }
  return group;
}

/**
 * Soft elliptical ambient-occlusion blob laid on the tabletop under a deck.
 * It is not a control: raycasting is disabled and it never casts shadows.
 */
export function createContactShadow(width: number, depth: number, opacity = 0.6): Mesh {
  const size = 256;
  const { canvas, ctx } = createCanvasSurface(size, size);
  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.translate(size / 2, size / 2);
  ctx.scale(1, depth / width);
  const extent = width / Math.min(width, depth);
  const gradient = ctx.createRadialGradient(0, 0, size * 0.06, 0, 0, size * 0.5);
  gradient.addColorStop(0, 'rgba(0, 0, 0, 0.92)');
  gradient.addColorStop(0.52, 'rgba(0, 0, 0, 0.62)');
  gradient.addColorStop(0.8, 'rgba(0, 0, 0, 0.2)');
  gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = gradient;
  const half = (size / 2) * extent;
  ctx.fillRect(-size / 2, -half, size, half * 2);
  ctx.restore();

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  const material = new MeshBasicMaterial({
    map: texture,
    transparent: true,
    opacity,
    depthWrite: false,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const mesh = new Mesh(new PlaneGeometry(width, depth), material);
  mesh.name = 'contact-shadow';
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.0015;
  mesh.renderOrder = 1;
  mesh.raycast = () => undefined;
  return mesh;
}

export interface KnurlOptions {
  radius: number;
  height: number;
  ribs: number;
  depth?: number;
  ribWidth?: number;
}

/** Ring of radial ribs that gives a knob a real machined grip. */
export function createKnurlGeometry(options: KnurlOptions): BufferGeometry {
  const { radius, height, ribs, depth = 0.004, ribWidth = 0.005 } = options;
  const pieces: BufferGeometry[] = [];
  for (let index = 0; index < ribs; index += 1) {
    const angle = (index / ribs) * Math.PI * 2;
    const rib = new BoxGeometry(depth, height, ribWidth);
    const matrix = new Matrix4()
      .makeRotationY(angle)
      .setPosition(Math.cos(angle) * radius, 0, -Math.sin(angle) * radius);
    rib.applyMatrix4(matrix);
    pieces.push(rib);
  }
  const merged = mergeGeometries(pieces, false);
  for (const piece of pieces) {
    piece.dispose();
  }
  if (!merged) {
    return new BoxGeometry(0.001, 0.001, 0.001);
  }
  return merged;
}
