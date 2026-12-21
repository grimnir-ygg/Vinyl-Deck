import {
  CanvasTexture,
  CircleGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  SRGBColorSpace,
  type Material,
} from 'three';

import {
  DECK_TOP,
  MAT_HEIGHT,
  PLATTER_HEIGHT,
  PLATTER_TOP,
  UI_FONT,
  VINYL_BOTTOM,
  VINYL_RADIUS,
  VINYL_THICKNESS,
  VINYL_TOP,
  drawWrappedCenteredText,
} from '../players/base';
import type { Track } from '../types/track';
import { createCanvasSurface, type MaterialSet } from './materials';

const LABEL_SIZE = 512;
const LABEL_PAPER = '#efe4cf';
const LABEL_TEXT = '#221912';

const coverCache = new Map<string, HTMLImageElement>();
const failedCovers = new Set<string>();
const coverWaiters = new Map<string, Set<() => void>>();

function resolveCover(url: string, onReady: () => void): HTMLImageElement | null {
  const cached = coverCache.get(url);
  if (cached) {
    if (cached.complete && cached.naturalWidth > 0) {
      return cached;
    }
    const waiters = coverWaiters.get(url) ?? new Set<() => void>();
    waiters.add(onReady);
    coverWaiters.set(url, waiters);
    return null;
  }
  if (failedCovers.has(url)) {
    return null;
  }

  const image = new Image();
  coverCache.set(url, image);
  const waiters = new Set<() => void>([onReady]);
  coverWaiters.set(url, waiters);
  image.onload = () => {
    const pending = coverWaiters.get(url);
    coverWaiters.delete(url);
    pending?.forEach((callback) => callback());
  };
  image.onerror = () => {
    failedCovers.add(url);
    coverCache.delete(url);
    const pending = coverWaiters.get(url);
    coverWaiters.delete(url);
    pending?.forEach((callback) => callback());
  };
  image.src = url;
  return null;
}

function paintLabel(
  ctx: CanvasRenderingContext2D,
  options: VinylOptions,
  track: Track | null,
  cover: HTMLImageElement | null,
): void {
  const size = LABEL_SIZE;
  const cx = size / 2;
  const cy = size / 2;
  ctx.clearRect(0, 0, size, size);

  // Outer coloured ring.
  ctx.fillStyle = options.labelColor;
  ctx.beginPath();
  ctx.arc(cx, cy, 256, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.arc(cx, cy, 246, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, 232, 0, Math.PI * 2);
  ctx.stroke();

  // Inner paper disc.
  ctx.fillStyle = LABEL_PAPER;
  ctx.beginPath();
  ctx.arc(cx, cy, 188, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = options.labelColor;
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(cx, cy, 188, 0, Math.PI * 2);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = options.labelInk;
  ctx.font = `700 20px ${UI_FONT}`;
  ctx.fillText(options.brand.toUpperCase(), cx, 94);

  // Cover art or procedural record emblem.
  const artY = 208;
  const artR = 82;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, artY, artR, 0, Math.PI * 2);
  ctx.clip();
  if (cover) {
    const scale = Math.max((artR * 2) / cover.naturalWidth, (artR * 2) / cover.naturalHeight);
    const sw = (artR * 2) / scale;
    const sh = (artR * 2) / scale;
    ctx.drawImage(
      cover,
      (cover.naturalWidth - sw) / 2,
      (cover.naturalHeight - sh) / 2,
      sw,
      sh,
      cx - artR,
      artY - artR,
      artR * 2,
      artR * 2,
    );
  } else {
    ctx.fillStyle = '#151619';
    ctx.fillRect(cx - artR, artY - artR, artR * 2, artR * 2);
    for (let radius = 12; radius < artR; radius += 5) {
      ctx.strokeStyle =
        radius % 20 === 2 ? 'rgba(220, 210, 190, 0.22)' : 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(cx, artY, radius, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = options.labelColor;
    ctx.beginPath();
    ctx.arc(cx, artY, 27, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = LABEL_PAPER;
    ctx.beginPath();
    ctx.arc(cx, artY, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, artY, artR - 6, -2.4, -1.5);
    ctx.stroke();
  }
  ctx.restore();
  ctx.strokeStyle = options.labelColor;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(cx, artY, artR, 0, Math.PI * 2);
  ctx.stroke();

  // Title, artist and footer.
  ctx.fillStyle = LABEL_TEXT;
  ctx.font = `700 33px ${UI_FONT}`;
  const title = track?.title?.trim() || 'Нет трека';
  const lineCount = drawWrappedCenteredText(ctx, title, cx, 338, 318, 34, 2);
  ctx.font = `500 23px ${UI_FONT}`;
  ctx.fillStyle = '#3b3025';
  const artist = track?.artist?.trim() || 'Vinyl Deck';
  ctx.fillText(artist.slice(0, 30), cx, 338 + (lineCount - 1) * 34 + 40);

  ctx.font = `600 15px ${UI_FONT}`;
  ctx.fillStyle = options.labelInk;
  ctx.fillText('33⅓ RPM · STEREO', cx, 462);

  // Spindle hole.
  ctx.fillStyle = '#08080a';
  ctx.beginPath();
  ctx.arc(cx, cy, 10, 0, Math.PI * 2);
  ctx.fill();
}

export interface VinylOptions {
  materials: MaterialSet;
  platterRadius: number;
  platterMaterial: Material;
  matMaterial?: Material;
  labelColor: string;
  labelInk: string;
  brand: string;
}

export interface VinylRecord {
  root: Group;
  spinGroup: Group;
  labelTexture: CanvasTexture;
  labelCtx: CanvasRenderingContext2D;
  redrawLabel(track: Track | null): void;
}

/**
 * Platter + mat + grooved vinyl disc + procedural centre label. Everything is
 * placed in a spinning group whose Y axis passes through the record centre.
 */
export function createVinyl(options: VinylOptions): VinylRecord {
  const root = new Group();
  root.name = 'vinyl';

  const spinGroup = new Group();
  spinGroup.name = 'vinyl-spin';
  root.add(spinGroup);

  const platter = new Mesh(
    new CylinderGeometry(options.platterRadius, options.platterRadius * 0.99, PLATTER_HEIGHT, 72),
    options.platterMaterial,
  );
  platter.position.y = DECK_TOP + PLATTER_HEIGHT / 2;
  platter.castShadow = true;
  platter.receiveShadow = true;
  spinGroup.add(platter);

  const mat = new Mesh(
    new CylinderGeometry(
      options.platterRadius * 0.935,
      options.platterRadius * 0.935,
      MAT_HEIGHT,
      64,
    ),
    options.matMaterial ?? options.materials.felt,
  );
  mat.position.y = PLATTER_TOP + MAT_HEIGHT / 2;
  mat.receiveShadow = true;
  spinGroup.add(mat);

  const disc = new Mesh(new CylinderGeometry(VINYL_RADIUS, VINYL_RADIUS, VINYL_THICKNESS, 96), [
    options.materials.vinyl.edge,
    options.materials.vinyl.top,
    options.materials.vinyl.edge,
  ]);
  disc.position.y = VINYL_BOTTOM + VINYL_THICKNESS / 2;
  disc.castShadow = true;
  disc.receiveShadow = true;
  spinGroup.add(disc);

  const { canvas: labelCanvas, ctx: labelCtx } = createCanvasSurface(LABEL_SIZE, LABEL_SIZE);
  const labelTexture = new CanvasTexture(labelCanvas);
  labelTexture.colorSpace = SRGBColorSpace;
  labelTexture.anisotropy = 4;
  const labelMaterial = new MeshStandardMaterial({
    map: labelTexture,
    roughness: 0.56,
    metalness: 0,
    envMapIntensity: 0.5,
  });
  const labelMesh = new Mesh(new CircleGeometry(VINYL_RADIUS * 0.32, 64), labelMaterial);
  labelMesh.rotation.x = -Math.PI / 2;
  labelMesh.position.y = VINYL_TOP + 0.0014;
  labelMesh.receiveShadow = true;
  spinGroup.add(labelMesh);

  const spindle = new Mesh(new CylinderGeometry(0.018, 0.02, 0.06, 24), options.materials.chrome);
  spindle.position.y = VINYL_TOP + 0.016;
  spindle.castShadow = true;
  spinGroup.add(spindle);

  let currentTrack: Track | null = null;

  const redrawLabel = (track: Track | null): void => {
    currentTrack = track;
    const coverUrl = track?.coverUrl ?? null;
    let cover: HTMLImageElement | null = null;
    if (coverUrl) {
      cover = resolveCover(coverUrl, () => {
        if (currentTrack?.coverUrl === coverUrl) {
          redrawLabel(currentTrack);
        }
      });
    }
    paintLabel(labelCtx, options, track, cover);
    labelTexture.needsUpdate = true;
  };

  redrawLabel(null);

  return { root, spinGroup, labelTexture, labelCtx, redrawLabel };
}
