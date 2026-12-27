/**
 * Pure geometry for the shared volume knob hardware: position on the deck,
 * machined flange, hit volume and the printed scale ring with its tick marks.
 * Both the scene builders and layout tests consume these helpers.
 */

export interface Point2 {
  x: number;
  z: number;
}

/** Shared volume-knob centre, clear of the front trim and the deck edges. */
export const KNOB_POS: { x: number; z: number } = { x: 0.78, z: 0.7 };

/** Turned flange and invisible hit volume, relative to the knob radius. */
export const KNOB_FLANGE_RADIUS = 1.22;
export const KNOB_HIT_RADIUS = 1.22;

/** Machined scale ring profile, relative to the knob radius. */
export const KNOB_SCALE_RING_OUTER = 1.45;
export const KNOB_SCALE_RING_LIP = 1.42;
export const KNOB_SCALE_RING_FLOOR = 1.4;
export const KNOB_SCALE_RING_BORE = 1.25;
export const KNOB_SCALE_RING_CHAMFER = 1.24;
export const KNOB_SCALE_RING_INNER = 1.22;

/** Tick marks, relative to the knob radius (length/width are scene units). */
export const KNOB_SCALE_TICK_RADIUS = 1.6;
export const KNOB_SCALE_TICK_LENGTH = 0.018;
export const KNOB_SCALE_TICK_WIDTH = 0.004;

export const KNOB_SCALE_TICKS = 11;
/** Half-angle of the tick arc. 0 rad points to the back of the deck. */
export const KNOB_SCALE_SPREAD = (135 * Math.PI) / 180;
/** Tighter tick arc for decks with hardware beside the knob (DJ lever gate). */
export const KNOB_SCALE_SPREAD_COMPACT = (110 * Math.PI) / 180;

export interface KnobTickFootprint {
  angle: number;
  center: Point2;
  /** Oriented tick rectangle corners in deck (x, z) coordinates. */
  corners: [Point2, Point2, Point2, Point2];
}

export interface KnobFootprint {
  center: Point2;
  /** Flange radius (the widest rotating part of the knob itself). */
  bodyRadius: number;
  /** Invisible raycast cylinder radius. */
  hitRadius: number;
  ringInnerRadius: number;
  ringOuterRadius: number;
  /** Distance from the knob centre to the farthest tick end. */
  tickMaxRadius: number;
  ticks: KnobTickFootprint[];
}

export interface KnobFootprintOptions {
  ticks?: number;
  spread?: number;
}

/**
 * Computes the footprint of the volume knob and its scale in deck space.
 * `center` defaults to `KNOB_POS`.
 */
export function knobFootprint(
  radius: number,
  center: Point2 = KNOB_POS,
  options: KnobFootprintOptions = {},
): KnobFootprint {
  const count = Math.max(1, options.ticks ?? KNOB_SCALE_TICKS);
  const spread = options.spread ?? KNOB_SCALE_SPREAD;
  const tickRadius = radius * KNOB_SCALE_TICK_RADIUS;
  const halfLength = KNOB_SCALE_TICK_LENGTH / 2;
  const halfWidth = KNOB_SCALE_TICK_WIDTH / 2;
  const ticks: KnobTickFootprint[] = [];
  for (let index = 0; index < count; index += 1) {
    const angle = count === 1 ? 0 : -spread + (2 * spread * index) / (count - 1);
    const sin = Math.sin(angle);
    const cos = Math.cos(angle);
    // 0 rad points toward the back of the deck (-z); ticks fan out to ±spread.
    const radial = { x: sin, z: -cos };
    const tangent = { x: cos, z: sin };
    const tickCenter = {
      x: center.x + radial.x * tickRadius,
      z: center.z + radial.z * tickRadius,
    };
    const corner = (radialOffset: number, tangentOffset: number): Point2 => ({
      x: tickCenter.x + radial.x * radialOffset + tangent.x * tangentOffset,
      z: tickCenter.z + radial.z * radialOffset + tangent.z * tangentOffset,
    });
    ticks.push({
      angle,
      center: tickCenter,
      corners: [
        corner(halfLength, halfWidth),
        corner(halfLength, -halfWidth),
        corner(-halfLength, -halfWidth),
        corner(-halfLength, halfWidth),
      ],
    });
  }
  return {
    center: { x: center.x, z: center.z },
    bodyRadius: radius * KNOB_FLANGE_RADIUS,
    hitRadius: radius * KNOB_HIT_RADIUS,
    ringInnerRadius: radius * KNOB_SCALE_RING_INNER,
    ringOuterRadius: radius * KNOB_SCALE_RING_OUTER,
    tickMaxRadius: tickRadius + halfLength,
    ticks,
  };
}

export interface Rect2 {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

/** Smallest distance between a point and an axis-aligned rectangle. */
export function distancePointToRect(point: Point2, rect: Rect2): number {
  const dx = Math.max(rect.x0 - point.x, 0, point.x - rect.x1);
  const dz = Math.max(rect.z0 - point.z, 0, point.z - rect.z1);
  return Math.hypot(dx, dz);
}

/** True when a circle overlaps (or touches) an axis-aligned rectangle. */
export function circleIntersectsRect(center: Point2, radius: number, rect: Rect2): boolean {
  return distancePointToRect(center, rect) < radius;
}

/** True when a point lies inside an axis-aligned rectangle. */
export function pointInRect(point: Point2, rect: Rect2): boolean {
  return point.x > rect.x0 && point.x < rect.x1 && point.z > rect.z0 && point.z < rect.z1;
}

/** True when an axis-aligned rectangle overlaps another with `gap` clearance. */
export function rectsOverlap2(a: Rect2, b: Rect2, gap = 0): boolean {
  return a.x0 < b.x1 + gap && b.x0 < a.x1 + gap && a.z0 < b.z1 + gap && b.z0 < a.z1 + gap;
}
