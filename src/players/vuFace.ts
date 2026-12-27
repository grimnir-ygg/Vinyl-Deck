import { drawSpacedText } from '../utils/arcText';
import { DEFAULT_NEEDLE_RANGE, clamp01, lerp } from '../utils/math';
import { UI_FONT } from './base';

/** VU face is authored in a 512×256 dial space and rasterised at 2× density. */
export const VU_WIDTH = 512;
export const VU_HEIGHT = 256;
export const VU_SCALE = 2;
export const VU_CX = VU_WIDTH / 2;
export const VU_CY = 221;
export const VU_RADIUS = 113;
export const VU_HUB_RADIUS = 15;
export const VU_NEEDLE_TAIL = 26;
export const VU_TICK_MAJOR = 10;
export const VU_TICK_MINOR = 6;
export const VU_LABEL_RADIUS = 84;
export const VU_RULE_Y = 70;

const SERIF_FONT = "Georgia, 'Times New Roman', serif";
const DB_FLOOR = DEFAULT_NEEDLE_RANGE.floorDb;
const OVERLOAD_START_DB = -3;

const TITLE_FONT = `700 28px ${SERIF_FONT}`;
const SUBTITLE_FONT = `600 11px ${UI_FONT}`;
const CORNER_FONT = `700 15px ${UI_FONT}`;
const LABEL_FONT = `700 17px ${SERIF_FONT}`;
const OVERLOAD_FONT = `700 12px ${UI_FONT}`;
const CAPTION_FONT = `700 13px ${UI_FONT}`;
const FINE_FONT = `700 11px ${UI_FONT}`;

const SUBTITLE_TEXT = 'ИНДИКАТОР УРОВНЯ';
const SUBTITLE_SPACING = 1.6;
const FINE_TEXT = 'ПЕРЕМЕННЫЙ ТОК · 50 ГЦ';
const FINE_SPACING = 0.5;
const OVERLOAD_TEXT = '+3';
const OVERLOAD_ANGLE_DEG = 44;

export const VU_TICKS: Array<{ db: number; label?: string; major: boolean }> = [
  { db: -40, major: true },
  { db: -30, major: false },
  { db: -20, label: '-20', major: true },
  { db: -15, major: false },
  { db: -10, label: '-10', major: true },
  { db: -7, major: false },
  { db: -5, major: true },
  { db: -3, major: true },
  { db: -1, major: false },
  { db: 0, label: '0', major: true },
];

export function vuAngleForDb(db: number): number {
  return lerp(
    DEFAULT_NEEDLE_RANGE.minAngle,
    DEFAULT_NEEDLE_RANGE.maxAngle,
    clamp01((db - DB_FLOOR) / -DB_FLOOR),
  );
}

export function vuPoint(angle: number, radius: number): { x: number; y: number } {
  return {
    x: VU_CX + Math.sin(angle) * radius,
    y: VU_CY - Math.cos(angle) * radius,
  };
}

export interface VuRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface VuTextItem {
  id: string;
  text: string;
  x: number;
  y: number;
  align: 'left' | 'center' | 'right';
  font: string;
  fontPx: number;
  letterSpacing: number;
  /** True when glyphs are placed one by one with manual tracking. */
  spaced: boolean;
  rect: VuRect;
}

export interface VuTickLabel extends VuTextItem {
  db: number;
  angle: number;
}

export interface VuFaceLayout {
  width: number;
  height: number;
  cx: number;
  cy: number;
  radius: number;
  hubRadius: number;
  needleTail: number;
  majorTickLength: number;
  minorTickLength: number;
  ruleY: number;
  arcTop: number;
  header: VuTextItem[];
  tickLabels: VuTickLabel[];
  overloadLabel: VuTextItem;
  cornerCaptions: VuTextItem[];
}

export type VuMeasure = (text: string, font: string) => number;

/** Measures text with a real 2D context, switching the font as needed. */
export function createVuMeasure(ctx: CanvasRenderingContext2D): VuMeasure {
  return (text, font) => {
    ctx.font = font;
    return ctx.measureText(text).width;
  };
}

function fontPxOf(font: string): number {
  const match = /(\d+(?:\.\d+)?)px/.exec(font);
  return match ? Number(match[1]) : 16;
}

function item(
  id: string,
  text: string,
  x: number,
  y: number,
  align: 'left' | 'center' | 'right',
  font: string,
  measure: VuMeasure,
  letterSpacing = 0,
  spaced = false,
): VuTextItem {
  const fontPx = fontPxOf(font);
  const chars = [...text];
  const width =
    measure(text, font) + (letterSpacing > 0 ? letterSpacing * Math.max(0, chars.length - 1) : 0);
  // Conservative vertical box around a middle-baseline text run.
  const halfHeight = 0.55 * fontPx;
  const x0 = align === 'left' ? x : align === 'right' ? x - width : x - width / 2;
  return {
    id,
    text,
    x,
    y,
    align,
    font,
    fontPx,
    letterSpacing,
    spaced,
    rect: { x0, y0: y - halfHeight, x1: x0 + width, y1: y + halfHeight },
  };
}

/**
 * Computes every text box and the key dial geometry of the VU face. Kept pure
 * so layout collisions can be asserted in unit tests.
 */
export function vuFaceLayout(measure: VuMeasure): VuFaceLayout {
  const header: VuTextItem[] = [
    item('title', 'ВЕРСТА', VU_CX, 29, 'center', TITLE_FONT, measure),
    item(
      'subtitle',
      SUBTITLE_TEXT,
      VU_CX,
      55,
      'center',
      SUBTITLE_FONT,
      measure,
      SUBTITLE_SPACING,
      true,
    ),
    item('vu', 'VU', 30, 29, 'left', CORNER_FONT, measure),
    item('stereo', 'СТЕРЕО', VU_WIDTH - 30, 29, 'right', CORNER_FONT, measure),
  ];

  const tickLabels: VuTickLabel[] = [];
  for (const tick of VU_TICKS) {
    if (!tick.label) {
      continue;
    }
    const angle = vuAngleForDb(tick.db);
    const point = vuPoint(angle, VU_LABEL_RADIUS);
    tickLabels.push({
      ...item(`tick-${tick.label}`, tick.label, point.x, point.y, 'center', LABEL_FONT, measure),
      db: tick.db,
      angle,
    });
  }

  const overloadPoint = vuPoint((OVERLOAD_ANGLE_DEG * Math.PI) / 180, VU_RADIUS + 27);
  const overloadLabel = item(
    'overload',
    OVERLOAD_TEXT,
    overloadPoint.x,
    overloadPoint.y,
    'center',
    OVERLOAD_FONT,
    measure,
  );

  const cornerCaptions: VuTextItem[] = [
    item('fine', FINE_TEXT, 30, VU_HEIGHT - 25, 'left', FINE_FONT, measure, FINE_SPACING, true),
    item('db', 'dB', VU_WIDTH - 28, VU_HEIGHT - 25, 'right', CAPTION_FONT, measure),
  ];

  return {
    width: VU_WIDTH,
    height: VU_HEIGHT,
    cx: VU_CX,
    cy: VU_CY,
    radius: VU_RADIUS,
    hubRadius: VU_HUB_RADIUS,
    needleTail: VU_NEEDLE_TAIL,
    majorTickLength: VU_TICK_MAJOR,
    minorTickLength: VU_TICK_MINOR,
    ruleY: VU_RULE_Y,
    arcTop: VU_CY - VU_RADIUS,
    header,
    tickLabels,
    overloadLabel,
    cornerCaptions,
  };
}

// Deterministic paper stock for the dial: a tileable speckle of warm fibres
// and age spots laid over the backlit cream gradient.
let paperTile: HTMLCanvasElement | null = null;
function getPaperTile(): HTMLCanvasElement | null {
  if (paperTile) {
    return paperTile;
  }
  const tile = document.createElement('canvas');
  tile.width = 192;
  tile.height = 96;
  const brush = tile.getContext('2d');
  if (!brush) {
    return null;
  }
  let seed = 0x51f15e;
  const next = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  for (let index = 0; index < 1500; index += 1) {
    const x = next() * tile.width;
    const y = next() * tile.height;
    const length = 0.6 + next() * 2.4;
    const dark = next() > 0.42;
    const alpha = 0.025 + next() * 0.06;
    brush.fillStyle = dark ? `rgba(74, 50, 24, ${alpha})` : `rgba(255, 248, 226, ${alpha})`;
    brush.fillRect(x, y, length, 0.7);
  }
  for (let index = 0; index < 26; index += 1) {
    const x = next() * tile.width;
    const y = next() * tile.height;
    const r = 0.6 + next() * 1.6;
    brush.fillStyle = `rgba(112, 74, 32, ${0.035 + next() * 0.04})`;
    brush.beginPath();
    brush.arc(x, y, r, 0, Math.PI * 2);
    brush.fill();
  }
  paperTile = tile;
  return tile;
}

function drawTextItem(ctx: CanvasRenderingContext2D, text: VuTextItem): void {
  ctx.font = text.font;
  if (text.spaced) {
    drawSpacedText(ctx, text.text, text.x, text.y, text.letterSpacing, text.align);
    return;
  }
  ctx.textAlign = text.align;
  ctx.textBaseline = 'middle';
  ctx.fillText(text.text, text.x, text.y);
}

/** Renders the complete «Верста» VU dial face with the needle at `needleAngle`. */
export function drawVuFace(ctx: CanvasRenderingContext2D, needleAngle: number): void {
  const w = VU_WIDTH;
  const h = VU_HEIGHT;
  const cx = VU_CX;
  const cy = VU_CY;
  const radius = VU_RADIUS;
  const layout = vuFaceLayout(createVuMeasure(ctx));
  ctx.setTransform(VU_SCALE, 0, 0, VU_SCALE, 0, 0);

  // Warm backlit dial glass: cream centre, amber falloff at the edges.
  const glow = ctx.createRadialGradient(w * 0.5, h * 0.36, 18, w * 0.5, h * 0.5, w * 0.62);
  glow.addColorStop(0, '#f0e1c0');
  glow.addColorStop(0.55, '#e2cda2');
  glow.addColorStop(0.86, '#b9965f');
  glow.addColorStop(1, '#74572f');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  // Paper grain and faint age mottling under the printed scale.
  const tile = getPaperTile();
  if (tile && typeof ctx.createPattern === 'function') {
    const pattern = ctx.createPattern(tile, 'repeat');
    if (pattern) {
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, w, h);
    }
  }

  // Header lettering: corner marks, title and tracked subtitle.
  const [title, subtitle, vu, stereo] = layout.header;
  if (vu) {
    ctx.fillStyle = '#46341c';
    drawTextItem(ctx, vu);
  }
  if (stereo) {
    ctx.fillStyle = '#46341c';
    drawTextItem(ctx, stereo);
  }
  if (title) {
    ctx.fillStyle = '#241a0f';
    drawTextItem(ctx, title);
  }
  if (subtitle) {
    ctx.fillStyle = '#4b371d';
    drawTextItem(ctx, subtitle);
  }

  // Hairline rule between header and scale.
  ctx.strokeStyle = 'rgba(46, 32, 16, 0.5)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(26, layout.ruleY);
  ctx.lineTo(w - 26, layout.ruleY);
  ctx.stroke();

  // Scale arc.
  const aMin = DEFAULT_NEEDLE_RANGE.minAngle;
  const aMax = DEFAULT_NEEDLE_RANGE.maxAngle;
  ctx.lineCap = 'butt';
  ctx.beginPath();
  ctx.arc(cx, cy, radius, -Math.PI / 2 + aMin, -Math.PI / 2 + aMax);
  ctx.strokeStyle = '#241a0f';
  ctx.lineWidth = 5;
  ctx.stroke();

  // Red overload zone painted over the last degrees of the arc.
  const redStart = vuAngleForDb(OVERLOAD_START_DB);
  ctx.beginPath();
  ctx.arc(cx, cy, radius, -Math.PI / 2 + redStart, -Math.PI / 2 + aMax);
  ctx.strokeStyle = '#8f2314';
  ctx.lineWidth = 7;
  ctx.stroke();

  // Fine secondary tick comb between the labelled marks.
  ctx.strokeStyle = 'rgba(46, 32, 16, 0.55)';
  ctx.lineWidth = 1.4;
  for (let db = -39; db <= -0.5; db += 1) {
    if (VU_TICKS.some((tick) => Math.abs(tick.db - db) < 0.4)) {
      continue;
    }
    const angle = vuAngleForDb(db);
    const inner = vuPoint(angle, radius - layout.minorTickLength);
    const outer = vuPoint(angle, radius - 1);
    ctx.beginPath();
    ctx.moveTo(inner.x, inner.y);
    ctx.lineTo(outer.x, outer.y);
    ctx.stroke();
  }

  // Major and minor ticks drawn inward from the arc.
  for (const tick of VU_TICKS) {
    const angle = vuAngleForDb(tick.db);
    const inner = vuPoint(
      angle,
      radius - (tick.major ? layout.majorTickLength : layout.minorTickLength),
    );
    const outer = vuPoint(angle, radius);
    const overload = tick.db > OVERLOAD_START_DB;
    ctx.beginPath();
    ctx.moveTo(inner.x, inner.y);
    ctx.lineTo(outer.x, outer.y);
    ctx.strokeStyle = overload ? '#841d10' : '#241a0f';
    ctx.lineWidth = tick.major ? 3 : 1.6;
    ctx.stroke();
  }

  // Figure labels set just inside the tick ends; the needle sweeps over them.
  for (const label of layout.tickLabels) {
    ctx.fillStyle = label.db > 0 ? '#841d10' : '#241a0f';
    drawTextItem(ctx, label);
  }
  ctx.fillStyle = '#7a2415';
  drawTextItem(ctx, layout.overloadLabel);

  // Corner captions: mains legend bottom-left, unit bottom-right.
  for (const caption of layout.cornerCaptions) {
    ctx.fillStyle = caption.id === 'db' ? '#46341c' : 'rgba(56, 40, 20, 0.82)';
    drawTextItem(ctx, caption);
  }

  // Needle with a soft cast shadow.
  ctx.save();
  ctx.lineCap = 'round';
  const tail = vuPoint(needleAngle + Math.PI, layout.needleTail);
  const tip = vuPoint(needleAngle, radius - 4);
  ctx.strokeStyle = 'rgba(40, 25, 10, 0.22)';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(cx + 5, cy + 5);
  ctx.lineTo(tip.x + 6, tip.y + 5);
  ctx.stroke();
  ctx.strokeStyle = '#17120c';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(tail.x, tail.y);
  ctx.lineTo(tip.x, tip.y);
  ctx.stroke();
  ctx.strokeStyle = '#3c2f20';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(tail.x, tail.y);
  ctx.lineTo(cx, cy);
  ctx.stroke();
  ctx.fillStyle = '#211912';
  ctx.beginPath();
  ctx.arc(cx, cy, layout.hubRadius, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#b3924f';
  ctx.beginPath();
  ctx.arc(cx, cy, 5.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Glass sheen across the upper-left corner.
  const sheen = ctx.createLinearGradient(0, 0, w * 0.7, h * 0.9);
  sheen.addColorStop(0, 'rgba(255, 252, 240, 0.2)');
  sheen.addColorStop(0.35, 'rgba(255, 252, 240, 0.04)');
  sheen.addColorStop(1, 'rgba(255, 252, 240, 0)');
  ctx.fillStyle = sheen;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(w * 0.56, 0);
  ctx.lineTo(w * 0.22, h);
  ctx.lineTo(0, h);
  ctx.closePath();
  ctx.fill();

  // Inset bezel shadow and frame.
  const vignette = ctx.createRadialGradient(w / 2, h / 2, h * 0.42, w / 2, h / 2, w * 0.62);
  vignette.addColorStop(0, 'rgba(20, 12, 4, 0)');
  vignette.addColorStop(1, 'rgba(20, 12, 4, 0.34)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#1d1812';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, w - 8, h - 8);
  ctx.strokeStyle = 'rgba(214, 188, 138, 0.52)';
  ctx.lineWidth = 2;
  ctx.strokeRect(11, 11, w - 22, h - 22);
}
