import { describe, expect, it } from 'vitest';

import {
  angleToRatio,
  DEFAULT_NEEDLE_RANGE,
  degToRad,
  KNOB_MAX_ANGLE,
  KNOB_MIN_ANGLE,
  ratioToAngle,
  rmsToNeedle,
  volumeToKnobAngle,
} from './math';

describe('angleToRatio / ratioToAngle', () => {
  const start = degToRad(10);
  const end = degToRad(70);

  it('round-trips a ratio across the tonearm arc', () => {
    expect(angleToRatio(ratioToAngle(0, start, end), start, end)).toBeCloseTo(0);
    expect(angleToRatio(ratioToAngle(0.35, start, end), start, end)).toBeCloseTo(0.35);
    expect(angleToRatio(ratioToAngle(1, start, end), start, end)).toBeCloseTo(1);
  });

  it('clamps out-of-range ratios and angles', () => {
    expect(ratioToAngle(-1, start, end)).toBe(start);
    expect(ratioToAngle(2, start, end)).toBe(end);
    expect(angleToRatio(start - 1, start, end)).toBe(0);
    expect(angleToRatio(end + 1, start, end)).toBe(1);
  });

  it('handles a zero-length arc without NaN', () => {
    expect(angleToRatio(1, 2, 2)).toBe(0);
    expect(ratioToAngle(0.5, 2, 2)).toBe(2);
  });
});

describe('volumeToKnobAngle', () => {
  it('maps volume ends to the knob sweep', () => {
    expect(volumeToKnobAngle(0)).toBeCloseTo(KNOB_MIN_ANGLE);
    expect(volumeToKnobAngle(1)).toBeCloseTo(KNOB_MAX_ANGLE);
    expect(volumeToKnobAngle(0.5)).toBeCloseTo(0);
  });

  it('clamps volume outside 0..1 and supports a custom range', () => {
    expect(volumeToKnobAngle(-2)).toBeCloseTo(KNOB_MIN_ANGLE);
    expect(volumeToKnobAngle(4)).toBeCloseTo(KNOB_MAX_ANGLE);
    expect(volumeToKnobAngle(0.5, 0, Math.PI)).toBeCloseTo(Math.PI / 2);
  });
});

describe('rmsToNeedle', () => {
  it('rests at the left end for silence and invalid input', () => {
    expect(rmsToNeedle(0)).toBe(DEFAULT_NEEDLE_RANGE.minAngle);
    expect(rmsToNeedle(-0.5)).toBe(DEFAULT_NEEDLE_RANGE.minAngle);
    expect(rmsToNeedle(Number.NaN)).toBe(DEFAULT_NEEDLE_RANGE.minAngle);
  });

  it('maps full scale to the right end and clamps above 0 dBFS', () => {
    expect(rmsToNeedle(1)).toBeCloseTo(DEFAULT_NEEDLE_RANGE.maxAngle);
    expect(rmsToNeedle(2)).toBeCloseTo(DEFAULT_NEEDLE_RANGE.maxAngle);
  });

  it('is logarithmic: 0.1 RMS is halfway between -40 dB and 0 dB', () => {
    expect(rmsToNeedle(0.1)).toBeCloseTo(0);
    expect(rmsToNeedle(0.01)).toBeCloseTo(DEFAULT_NEEDLE_RANGE.minAngle);
  });

  it('is monotonic and supports a custom range', () => {
    const quiet = rmsToNeedle(0.03);
    const mid = rmsToNeedle(0.2);
    const loud = rmsToNeedle(0.8);
    expect(quiet).toBeLessThan(mid);
    expect(mid).toBeLessThan(loud);

    const custom = rmsToNeedle(0.1, { minAngle: 0, maxAngle: 1, floorDb: -40 });
    expect(custom).toBeCloseTo(0.5);
  });
});
