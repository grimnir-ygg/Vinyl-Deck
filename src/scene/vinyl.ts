import {
  CanvasTexture,
  CircleGeometry,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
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
  VINYL_BOTTOM,
  VINYL_RADIUS,
  VINYL_THICKNESS,
  VINYL_TOP,
} from '../players/base';
import type { Track } from '../types/track';
import { drawArcText } from '../utils/arcText';
import { latheProfile, planarRadialUVs } from './geometry';
import {
  LABEL_ART,
  LABEL_CENTER,
  LABEL_PAPER_RADIUS,
  createCanvasTextMeasure,
  layoutLabelText,
} from './labelLayout';
import { createCanvasSurface, type MaterialSet } from './materials';

const LABEL_SIZE = 1024;
/** Artwork coordinates are authored in the original 512 px space. */
const LABEL_SCALE = LABEL_SIZE / 512;
const LABEL_PAPER = '#efe4cf';
const LABEL_TEXT = '#221912';
const VINYL_EDGE_BEVEL = 0.004;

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

function paintPaperGrain(ctx: CanvasRenderingContext2D): void {
  // Deterministic paper speckle inside the inner paper disc (512-space).
  let state = 0x1abe1;
  const random = (): number => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
  ctx.save();
  ctx.beginPath();
  ctx.arc(LABEL_CENTER, LABEL_CENTER, LABEL_PAPER_RADIUS, 0, Math.PI * 2);
  ctx.clip();
  for (let index = 0; index < 1400; index += 1) {
    const angle = random() * Math.PI * 2;
    const radius = Math.sqrt(random()) * LABEL_PAPER_RADIUS;
    const x = LABEL_CENTER + Math.cos(angle) * radius;
    const y = LABEL_CENTER + Math.sin(angle) * radius;
    const radiusPx = 0.25 + random() * 0.9;
    const light = random() > 0.5;
    ctx.fillStyle = light
      ? `rgba(255, 252, 242, ${0.12 + random() * 0.18})`
      : `rgba(92, 70, 42, ${0.04 + random() * 0.08})`;
    ctx.beginPath();
    ctx.arc(x, y, radiusPx, 0, Math.PI * 2);
    ctx.fill();
  }
  // A couple of faint paper fibres.
  ctx.lineWidth = 0.35;
  for (let index = 0; index < 34; index += 1) {
    const angle = random() * Math.PI * 2;
    const radius = Math.sqrt(random()) * 176;
    const x = 256 + Math.cos(angle) * radius;
    const y = 256 + Math.sin(angle) * radius;
    const fibreAngle = random() * Math.PI * 2;
    const length = 4 + random() * 9;
    ctx.strokeStyle = `rgba(120, 96, 64, ${0.08 + random() * 0.08})`;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(fibreAngle) * length, y + Math.sin(fibreAngle) * length);
    ctx.stroke();
  }
  ctx.restore();
}

function paintLabel(
  ctx: CanvasRenderingContext2D,
  options: VinylOptions,
  track: Track | null,
  cover: HTMLImageElement | null,
): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, LABEL_SIZE, LABEL_SIZE);
  ctx.save();
  ctx.scale(LABEL_SCALE, LABEL_SCALE);

  const cx = 256;
  const cy = 256;

  // Outer coloured ring.
  ctx.fillStyle = options.labelColor;
  ctx.beginPath();
  ctx.arc(cx, cy, 256, 0, Math.PI * 2);
  ctx.fill();

  // Printed concentric hairlines on the ring.
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.3)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(cx, cy, 250, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.beginPath();
  ctx.arc(cx, cy, 247, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.lineWidth = 4.5;
  ctx.beginPath();
  ctx.arc(cx, cy, 240, 0, Math.PI * 2);
  ctx.stroke();

  // Inner paper disc.
  ctx.fillStyle = LABEL_PAPER;
  ctx.beginPath();
  ctx.arc(cx, cy, LABEL_PAPER_RADIUS, 0, Math.PI * 2);
  ctx.fill();
  paintPaperGrain(ctx);
  ctx.strokeStyle = options.labelColor;
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.arc(cx, cy, LABEL_PAPER_RADIUS, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.arc(cx, cy, LABEL_PAPER_RADIUS - 4.5, 0, Math.PI * 2);
  ctx.stroke();

  // Small tick marks around the ring.
  ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
  for (let index = 0; index < 48; index += 1) {
    const angle = (index / 48) * Math.PI * 2;
    const outer = 236;
    const inner = index % 4 === 0 ? 226 : 231;
    ctx.save();
    ctx.translate(cx + Math.cos(angle) * outer, cy + Math.sin(angle) * outer);
    ctx.rotate(angle + Math.PI / 2);
    ctx.fillRect(-0.6, 0, 1.2, outer - inner);
    ctx.restore();
  }

  // Cover art or procedural record emblem.
  const artY = LABEL_ART.centerY;
  const artR = LABEL_ART.radius;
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
    for (let radius = 12; radius < artR; radius += 3.4) {
      ctx.strokeStyle =
        radius % 17.2 < 1.8 ? 'rgba(220, 210, 190, 0.22)' : 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = 1;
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

  // Curved lettering: brand over the top, title/artist/footer along the
  // bottom arcs. Every line is fitted to its chord budget, so no text can
  // reach the round paper border.
  const lines = layoutLabelText(createCanvasTextMeasure(ctx), {
    brand: options.brand,
    title: track?.title?.trim() || 'Нет трека',
    artist: track?.artist?.trim() || 'Vinyl Deck',
    footer: '33⅓ RPM · STEREO',
  });
  for (const line of lines) {
    ctx.font = line.font;
    ctx.fillStyle =
      line.kind === 'brand'
        ? options.labelColor
        : line.kind === 'title'
          ? LABEL_TEXT
          : line.kind === 'artist'
            ? '#3b3025'
            : 'rgba(59, 48, 37, 0.82)';
    drawArcText(ctx, line.text, {
      cx: LABEL_CENTER,
      cy: LABEL_CENTER,
      radius: line.radius,
      centerAngle: line.centerAngle,
      orientation: line.orientation,
      letterSpacing: line.letterSpacing,
    });
  }

  // Spindle hole.
  ctx.fillStyle = '#08080a';
  ctx.beginPath();
  ctx.arc(cx, cy, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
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
 * Platter + mat + beveled vinyl disc + procedural centre label + lathe
 * spindle. Everything sits in a spinning group whose Y axis passes through
 * the record centre.
 */
export function createVinyl(options: VinylOptions): VinylRecord {
  const root = new Group();
  root.name = 'vinyl';

  const spinGroup = new Group();
  spinGroup.name = 'vinyl-spin';
  root.add(spinGroup);

  // --- Platter: turned metal with chamfers and a shallow recessed well ------
  const platterRadius = options.platterRadius;
  const wellDepth = 0.004;
  const wellRadius = platterRadius * 0.955;
  const platterProfile: Array<[number, number]> = [
    [0, 0],
    [platterRadius - 0.014, 0],
    [platterRadius, 0.01],
    [platterRadius, PLATTER_HEIGHT - 0.01],
    [platterRadius - 0.012, PLATTER_HEIGHT],
    [wellRadius, PLATTER_HEIGHT],
    [wellRadius, PLATTER_HEIGHT - wellDepth],
    [0, PLATTER_HEIGHT - wellDepth],
  ];
  const platter = new Mesh(latheProfile(platterProfile, 96), options.platterMaterial);
  platter.name = 'platter';
  platter.position.y = DECK_TOP;
  platter.castShadow = true;
  platter.receiveShadow = true;
  spinGroup.add(platter);

  // --- Felt slipmat seated in the well; its top meets VINYL_BOTTOM -----------
  const matRadius = platterRadius * 0.932;
  const matHeight = MAT_HEIGHT + wellDepth;
  const mat = new Mesh(
    latheProfile(
      [
        [0, 0],
        [matRadius - 0.008, 0],
        [matRadius, 0.003],
        [matRadius, matHeight - 0.0014],
        [matRadius - 0.004, matHeight],
        [0, matHeight],
      ],
      72,
    ),
    options.matMaterial ?? options.materials.felt,
  );
  mat.name = 'slipmat';
  mat.position.y = PLATTER_TOP - wellDepth;
  mat.castShadow = true;
  mat.receiveShadow = true;
  spinGroup.add(mat);

  // --- Vinyl disc: planar-mapped top, rounded edge, dark underside ----------
  const discTopY = VINYL_TOP;
  const discBottomY = VINYL_BOTTOM;

  const topGeometry = new CircleGeometry(VINYL_RADIUS - VINYL_EDGE_BEVEL + 0.0006, 160);
  planarRadialUVs(topGeometry, VINYL_RADIUS);
  const discTop = new Mesh(topGeometry, options.materials.vinyl.top);
  discTop.name = 'vinyl-top';
  discTop.rotation.x = -Math.PI / 2;
  discTop.position.y = discTopY;
  discTop.castShadow = true;
  discTop.receiveShadow = true;
  spinGroup.add(discTop);

  const bottomGeometry = new CircleGeometry(VINYL_RADIUS - VINYL_EDGE_BEVEL + 0.0006, 96);
  planarRadialUVs(bottomGeometry, VINYL_RADIUS);
  const discBottom = new Mesh(bottomGeometry, options.materials.vinyl.edge);
  discBottom.rotation.x = Math.PI / 2;
  discBottom.position.y = discBottomY;
  discBottom.castShadow = true;
  spinGroup.add(discBottom);

  const side = new Mesh(
    latheProfile(
      [
        [VINYL_RADIUS - VINYL_EDGE_BEVEL, 0],
        [VINYL_RADIUS, VINYL_EDGE_BEVEL],
        [VINYL_RADIUS, VINYL_THICKNESS - VINYL_EDGE_BEVEL],
        [VINYL_RADIUS - VINYL_EDGE_BEVEL, VINYL_THICKNESS],
      ],
      160,
    ),
    options.materials.vinyl.edge,
  );
  side.name = 'vinyl-edge';
  side.position.y = discBottomY;
  side.castShadow = true;
  spinGroup.add(side);

  // --- Centre label: 1024 px canvas with paper grain -------------------------
  const { canvas: labelCanvas, ctx: labelCtx } = createCanvasSurface(LABEL_SIZE, LABEL_SIZE);
  const labelTexture = new CanvasTexture(labelCanvas);
  labelTexture.colorSpace = SRGBColorSpace;
  labelTexture.anisotropy = 16;
  labelTexture.generateMipmaps = true;
  labelTexture.minFilter = LinearMipmapLinearFilter;
  labelTexture.magFilter = LinearFilter;
  const labelMaterial = new MeshStandardMaterial({
    map: labelTexture,
    roughness: 0.58,
    metalness: 0,
    envMapIntensity: 0.5,
  });
  const labelGeometry = new CircleGeometry(VINYL_RADIUS * 0.32, 128);
  planarRadialUVs(labelGeometry, VINYL_RADIUS * 0.32);
  const labelMesh = new Mesh(labelGeometry, labelMaterial);
  labelMesh.name = 'vinyl-label';
  labelMesh.rotation.x = -Math.PI / 2;
  labelMesh.position.y = VINYL_TOP + 0.0012;
  labelMesh.receiveShadow = true;
  spinGroup.add(labelMesh);

  // Thin dark washer under the spindle.
  const washer = new Mesh(
    latheProfile(
      [
        [0.03, 0],
        [0.03, 0.0024],
        [0.02, 0.0024],
        [0.02, 0],
      ],
      32,
    ),
    options.materials.darkAluminum,
  );
  washer.position.y = VINYL_TOP + 0.0026;
  spinGroup.add(washer);

  // --- Polished spindle with a chamfered cap ---------------------------------
  const spindle = new Mesh(
    latheProfile(
      [
        [0, 0],
        [0.028, 0],
        [0.028, 0.008],
        [0.019, 0.013],
        [0.019, 0.052],
        [0.016, 0.058],
        [0.007, 0.062],
        [0, 0.062],
      ],
      36,
    ),
    options.materials.chrome,
  );
  spindle.name = 'spindle';
  spindle.position.y = VINYL_TOP - 0.002;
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
