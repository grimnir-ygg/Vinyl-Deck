import { describe, expect, it } from 'vitest';

import { FrameLimiter, normalizeFpsCap } from './frameLimiter';

describe('FrameLimiter', () => {
  it('renders the first frame and then waits for a full interval', () => {
    const limiter = new FrameLimiter(60);

    expect(limiter.consume(0)).toBe(true);
    expect(limiter.consume(8)).toBe(false);
    expect(limiter.consume(16.6)).toBe(false);
    expect(limiter.consume(17)).toBe(true);
  });

  it('keeps sub-frame remainder so 30 fps averages out over 60 Hz input', () => {
    const limiter = new FrameLimiter(30);
    let rendered = 0;

    for (let frame = 0; frame < 90; frame += 1) {
      if (limiter.consume(frame * (1000 / 60))) {
        rendered += 1;
      }
    }

    // First frame is immediate, then one render per ~33.3 ms over 1.483 s.
    expect(rendered).toBeGreaterThanOrEqual(44);
    expect(rendered).toBeLessThanOrEqual(46);
  });

  it('renders every frame for a 120 fps cap on 60 Hz input', () => {
    const limiter = new FrameLimiter(120);
    const decisions = Array.from({ length: 6 }, (_, frame) => limiter.consume(frame * 16.67));

    expect(decisions.every(Boolean)).toBe(true);
  });

  it('skips accumulated time after hidden tabs so a single frame is rendered', () => {
    const limiter = new FrameLimiter(60);
    expect(limiter.consume(0)).toBe(true);
    expect(limiter.consume(1_000)).toBe(true);
    expect(limiter.consume(1_008)).toBe(false);
    expect(limiter.consume(1_017)).toBe(true);
  });

  it('reset makes the next call render immediately', () => {
    const limiter = new FrameLimiter(30);
    limiter.consume(0);
    limiter.reset();

    expect(limiter.consume(0)).toBe(true);
    expect(limiter.consume(10)).toBe(false);
  });

  it('setCap applies the new interval and clears the accumulator', () => {
    const limiter = new FrameLimiter(30);
    limiter.consume(0);
    expect(limiter.consume(16)).toBe(false);

    limiter.setCap(60);
    expect(limiter.consume(17)).toBe(false);
    expect(limiter.cap).toBe(60);
    expect(limiter.consume(34)).toBe(true);
  });

  it('normalizes unsupported caps to 60', () => {
    expect(normalizeFpsCap(30)).toBe(30);
    expect(normalizeFpsCap(60)).toBe(60);
    expect(normalizeFpsCap(120)).toBe(120);
    expect(normalizeFpsCap(144)).toBe(60);
    expect(normalizeFpsCap(Number.NaN)).toBe(60);
  });
});
