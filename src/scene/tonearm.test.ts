import { describe, expect, it } from 'vitest';

import {
  GROOVE_INNER_RADIUS,
  GROOVE_OUTER_RADIUS,
  TONEARM_ANGLES,
  TONEARM_HEIGHT_ABOVE_RECORD,
  TONEARM_LENGTH,
  grooveAngleForProgress,
  progressForTonearmAngle,
  stylusRadiusAtAngle,
  stylusRestPosition,
  stylusTipLocalPosition,
} from './tonearm';

describe('tonearm geometry', () => {
  it('places the stylus on the outer and inner groove at the arc ends', () => {
    expect(stylusRadiusAtAngle(TONEARM_ANGLES.grooveStart)).toBeCloseTo(GROOVE_OUTER_RADIUS, 2);
    expect(stylusRadiusAtAngle(TONEARM_ANGLES.grooveEnd)).toBeCloseTo(GROOVE_INNER_RADIUS, 2);
  });

  it('parks the arm outside the record when at rest', () => {
    expect(stylusRadiusAtAngle(TONEARM_ANGLES.rest)).toBeGreaterThan(0.8);
    const rest = stylusRestPosition();
    expect(Number.isFinite(rest.x)).toBe(true);
    expect(Number.isFinite(rest.z)).toBe(true);
  });

  it('moves the stylus inward monotonically across the groove', () => {
    const samples = [0, 0.25, 0.5, 0.75, 1].map((progress) =>
      stylusRadiusAtAngle(grooveAngleForProgress(progress)),
    );
    for (let index = 1; index < samples.length; index += 1) {
      expect(samples[index]).toBeLessThan(samples[index - 1] ?? Number.POSITIVE_INFINITY);
    }
    expect(samples[0]).toBeCloseTo(GROOVE_OUTER_RADIUS, 2);
    expect(samples[samples.length - 1]).toBeCloseTo(GROOVE_INNER_RADIUS, 2);
  });

  it('round-trips progress and arm angle', () => {
    expect(grooveAngleForProgress(0)).toBeCloseTo(TONEARM_ANGLES.grooveStart, 6);
    expect(grooveAngleForProgress(1)).toBeCloseTo(TONEARM_ANGLES.grooveEnd, 6);
    expect(progressForTonearmAngle(grooveAngleForProgress(0.4))).toBeCloseTo(0.4, 6);
    expect(progressForTonearmAngle(TONEARM_ANGLES.rest)).toBe(0);
  });

  it('clamps progress outside 0..1', () => {
    expect(grooveAngleForProgress(-1)).toBeCloseTo(TONEARM_ANGLES.grooveStart, 6);
    expect(grooveAngleForProgress(2)).toBeCloseTo(TONEARM_ANGLES.grooveEnd, 6);
  });

  it('keeps the stylus tip at the end of the arm, one height above the record', () => {
    const [x, y, z] = stylusTipLocalPosition();
    expect(x).toBe(TONEARM_LENGTH);
    expect(y).toBe(-TONEARM_HEIGHT_ABOVE_RECORD);
    expect(z).toBe(0);
  });
});
