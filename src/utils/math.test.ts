import { describe, expect, it } from 'vitest';
import { clamp } from './math';

describe('clamp', () => {
  it('keeps values inside the range', () => {
    expect(clamp(0.5, 0, 1)).toBe(0.5);
    expect(clamp(-2, 0, 1)).toBe(0);
    expect(clamp(3, 0, 1)).toBe(1);
  });

  it('treats non-finite input as the lower bound', () => {
    expect(clamp(Number.NaN, 2, 5)).toBe(2);
    expect(clamp(Number.NEGATIVE_INFINITY, 2, 5)).toBe(2);
    expect(clamp(Number.POSITIVE_INFINITY, 2, 5)).toBe(5);
  });

  it('returns min when the range is inverted', () => {
    expect(clamp(5, 10, 0)).toBe(10);
  });
});
