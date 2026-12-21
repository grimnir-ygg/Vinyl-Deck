import { describe, expect, it } from 'vitest';
import { formatTime } from './time';

describe('formatTime', () => {
  it('formats zero and short durations', () => {
    expect(formatTime(0)).toBe('00:00');
    expect(formatTime(9.99)).toBe('00:09');
    expect(formatTime(65)).toBe('01:05');
  });

  it('keeps two-digit minutes beyond one hour', () => {
    expect(formatTime(3599)).toBe('59:59');
    expect(formatTime(3600)).toBe('60:00');
    expect(formatTime(6005.7)).toBe('100:05');
  });

  it('treats negative and non-finite values as zero', () => {
    expect(formatTime(-12)).toBe('00:00');
    expect(formatTime(Number.NaN)).toBe('00:00');
    expect(formatTime(Number.POSITIVE_INFINITY)).toBe('00:00');
  });
});
