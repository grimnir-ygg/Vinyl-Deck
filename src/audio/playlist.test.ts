import { describe, expect, it } from 'vitest';
import { ShuffleBag, moveItem, nextIndex, prevIndex } from './playlist';

describe('moveItem', () => {
  it('moves an item to the requested final position', () => {
    expect(moveItem(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveItem(['a', 'b', 'c', 'd'], 3, 1)).toEqual(['a', 'd', 'b', 'c']);
  });

  it('returns a copy for no-op and out-of-range moves', () => {
    const source = ['a', 'b'];
    const same = moveItem(source, 1, 1);
    expect(same).toEqual(source);
    expect(same).not.toBe(source);
    expect(moveItem(source, -1, 0)).toEqual(source);
    expect(moveItem(source, 0, 9)).toEqual(source);
  });
});

describe('nextIndex and prevIndex', () => {
  it('wraps around a non-empty list', () => {
    expect(nextIndex(-1, 3)).toBe(0);
    expect(nextIndex(0, 3)).toBe(1);
    expect(nextIndex(2, 3)).toBe(0);
    expect(prevIndex(0, 3)).toBe(2);
    expect(prevIndex(2, 3)).toBe(1);
    expect(prevIndex(-1, 3)).toBe(2);
  });

  it('returns -1 for an empty list', () => {
    expect(nextIndex(0, 0)).toBe(-1);
    expect(prevIndex(0, 0)).toBe(-1);
  });

  it('treats an out-of-range current index as before the start', () => {
    expect(nextIndex(9, 3)).toBe(0);
    expect(prevIndex(9, 3)).toBe(2);
  });
});

describe('ShuffleBag', () => {
  it('plays every track exactly once per round', () => {
    const bag = new ShuffleBag(6, () => 0.42);
    const firstRound = Array.from({ length: 6 }, () => bag.next());
    expect([...firstRound].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5]);

    const secondRound = Array.from({ length: 6 }, () => bag.next());
    expect([...secondRound].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('does not immediately repeat the current track between rounds', () => {
    for (let seed = 0; seed < 20; seed += 1) {
      let state = seed + 1;
      const random = () => {
        state = (state * 9301 + 49297) % 233280;
        return state / 233280;
      };
      const bag = new ShuffleBag(5, random);
      let previous = -1;
      for (let round = 0; round < 4; round += 1) {
        for (let step = 0; step < 5; step += 1) {
          const current = bag.next(previous);
          if (step === 0 && round > 0) {
            expect(current).not.toBe(previous);
          }
          previous = current;
        }
      }
    }
  });

  it('handles a single track and an empty list', () => {
    const single = new ShuffleBag(1);
    expect(single.next()).toBe(0);
    expect(single.next(0)).toBe(0);

    expect(new ShuffleBag(0).next()).toBe(-1);
    expect(new ShuffleBag(-4).next()).toBe(-1);
  });

  it('reset starts a new round', () => {
    const bag = new ShuffleBag(3, () => 0.2);
    expect(bag.next()).toBeGreaterThanOrEqual(0);
    bag.reset();
    const round = [bag.next(), bag.next(), bag.next()];
    expect([...round].sort((a, b) => a - b)).toEqual([0, 1, 2]);
  });
});
