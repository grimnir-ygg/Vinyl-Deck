export const DEG_TO_RAD = Math.PI / 180;
export const RAD_TO_DEG = 180 / Math.PI;

export function clamp(value: number, min: number, max: number): number {
  if (min > max || Number.isNaN(value)) {
    return min;
  }
  return Math.min(Math.max(value, min), max);
}

export function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function degToRad(degrees: number): number {
  return degrees * DEG_TO_RAD;
}

export function radToDeg(radians: number): number {
  return radians * RAD_TO_DEG;
}

export function positiveModulo(value: number, modulus: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(modulus) || modulus === 0) {
    return 0;
  }
  return ((value % modulus) + modulus) % modulus;
}

export function smoothstep(edge0: number, edge1: number, value: number): number {
  if (edge0 === edge1) {
    return value < edge0 ? 0 : 1;
  }
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Frame-rate independent exponential smoothing. */
export function damp(current: number, target: number, lambda: number, dt: number): number {
  if (!Number.isFinite(dt) || dt <= 0) {
    return current;
  }
  return lerp(current, target, 1 - Math.exp(-Math.max(0, lambda) * dt));
}

/** Moves a value toward a target by at most `maxDelta`. */
export function moveToward(current: number, target: number, maxDelta: number): number {
  if (!Number.isFinite(maxDelta) || maxDelta < 0) {
    return current;
  }
  const distance = target - current;
  if (Math.abs(distance) <= maxDelta) {
    return target;
  }
  return current + Math.sign(distance) * maxDelta;
}

/** Maps an angle on an arc to 0..1. */
export function angleToRatio(angle: number, startAngle: number, endAngle: number): number {
  if (startAngle === endAngle) {
    return 0;
  }
  return clamp01((angle - startAngle) / (endAngle - startAngle));
}

/** Maps 0..1 to an angle on an arc. */
export function ratioToAngle(ratio: number, startAngle: number, endAngle: number): number {
  return lerp(startAngle, endAngle, clamp01(ratio));
}

export const KNOB_MIN_ANGLE = -135 * DEG_TO_RAD;
export const KNOB_MAX_ANGLE = 135 * DEG_TO_RAD;

/** Maps volume 0..1 to the rotation angle of a rotary volume knob. */
export function volumeToKnobAngle(
  volume: number,
  minAngle: number = KNOB_MIN_ANGLE,
  maxAngle: number = KNOB_MAX_ANGLE,
): number {
  return ratioToAngle(volume, minAngle, maxAngle);
}

export interface NeedleRange {
  minAngle: number;
  maxAngle: number;
  floorDb: number;
}

export const DEFAULT_NEEDLE_RANGE: NeedleRange = {
  minAngle: -48 * DEG_TO_RAD,
  maxAngle: 48 * DEG_TO_RAD,
  floorDb: -40,
};

/**
 * Maps a linear RMS level (0..1, as returned by an AnalyserNode) onto the
 * deflection angle of an analog VU needle: silence rests at minAngle,
 * full scale (0 dBFS) reaches maxAngle.
 */
export function rmsToNeedle(rms: number, range: NeedleRange = DEFAULT_NEEDLE_RANGE): number {
  if (!Number.isFinite(rms) || rms <= 0) {
    return range.minAngle;
  }
  const db = 20 * Math.log10(rms);
  const t = clamp01((db - range.floorDb) / -range.floorDb);
  return lerp(range.minAngle, range.maxAngle, t);
}
