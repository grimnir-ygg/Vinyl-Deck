import { describe, expect, it } from 'vitest';

import {
  KEY_ROW_X,
  KNOB_POS,
  PROGRESS_X_MAX,
  PROGRESS_X_MIN,
  PROGRESS_Z,
  RPM_33_POS,
  RPM_45_POS,
  knobFootprint,
  type KnobFootprint,
} from './base';
import { DJ_LAYOUT } from './dj';
import { HIFI_LAYOUT } from './hi-fi';
import {
  circleIntersectsRect,
  distancePointToRect,
  pointInRect,
  rectsOverlap2,
  type Point2,
  type Rect2,
} from './knobFootprint';
import { SOVIET_LAYOUT } from './soviet';

interface CommonLayout {
  deckHalfWidth: number;
  deckHalfDepth: number;
  deckCenterZ: number;
  knobRadius: number;
  knobSpread: number;
  knobTicks: number;
  keyBedZ: number;
  keyBedHalfWidth: number;
  keyBedHalfDepth: number;
  rpmSeatRadius: number;
}

function deckRect(layout: CommonLayout): Rect2 {
  return {
    x0: -layout.deckHalfWidth,
    x1: layout.deckHalfWidth,
    z0: layout.deckCenterZ - layout.deckHalfDepth,
    z1: layout.deckCenterZ + layout.deckHalfDepth,
  };
}

function expanded(rect: Rect2, margin: number): Rect2 {
  return {
    x0: rect.x0 - margin,
    x1: rect.x1 + margin,
    z0: rect.z0 - margin,
    z1: rect.z1 + margin,
  };
}

function insideRect(point: Point2, rect: Rect2, margin = 0): boolean {
  return (
    point.x > rect.x0 + margin &&
    point.x < rect.x1 - margin &&
    point.z > rect.z0 + margin &&
    point.z < rect.z1 - margin
  );
}

function footprintFor(layout: CommonLayout): KnobFootprint {
  return knobFootprint(layout.knobRadius, KNOB_POS, {
    ticks: layout.knobTicks,
    spread: layout.knobSpread,
  });
}

function expectKnobInsideDeck(id: string, layout: CommonLayout, footprint: KnobFootprint): void {
  const deck = deckRect(layout);
  const { x, z } = KNOB_POS;
  // Scale ring and knob body/flange stay on the deck plate.
  expect(x - footprint.ringOuterRadius, `${id} ring left`).toBeGreaterThan(deck.x0 + 0.02);
  expect(x + footprint.ringOuterRadius, `${id} ring right`).toBeLessThan(deck.x1 - 0.02);
  expect(z - footprint.ringOuterRadius, `${id} ring back`).toBeGreaterThan(deck.z0 + 0.02);
  expect(z + footprint.ringOuterRadius, `${id} ring front`).toBeLessThan(deck.z1 - 0.02);
  expect(footprint.bodyRadius, `${id} flange`).toBeLessThan(footprint.ringOuterRadius);
  expect(footprint.hitRadius, `${id} hit`).toBeLessThanOrEqual(footprint.ringOuterRadius);
  // Every tick rectangle stays on the deck plate.
  for (const tick of footprint.ticks) {
    for (const corner of tick.corners) {
      expect(insideRect(corner, deck, 0.01), `${id} tick corner ${JSON.stringify(corner)}`).toBe(
        true,
      );
    }
  }
  // Tick arc never wraps past the front of the knob.
  expect(layout.knobSpread).toBeLessThanOrEqual((135 * Math.PI) / 180 + 1e-9);
  expect(footprint.ticks.length).toBeGreaterThanOrEqual(2);
}

function expectKnobClearOfControls(
  id: string,
  layout: CommonLayout,
  footprint: KnobFootprint,
): void {
  const { x, z } = KNOB_POS;
  const center: Point2 = { x, z };

  // Key beds.
  for (const [key, keyX] of Object.entries(KEY_ROW_X)) {
    const bed: Rect2 = {
      x0: keyX - layout.keyBedHalfWidth,
      x1: keyX + layout.keyBedHalfWidth,
      z0: layout.keyBedZ - layout.keyBedHalfDepth,
      z1: layout.keyBedZ + layout.keyBedHalfDepth,
    };
    expect(distancePointToRect(center, bed), `${id} knob ring vs ${key} bed`).toBeGreaterThan(
      footprint.ringOuterRadius + 0.015,
    );
    const bedOuter = expanded(bed, 0.006);
    for (const tick of footprint.ticks) {
      for (const corner of tick.corners) {
        expect(pointInRect(corner, bedOuter), `${id} tick vs ${key} bed`).toBe(false);
      }
    }
  }

  // Speed buttons / seats.
  for (const [name, pos] of [
    ['33', RPM_33_POS],
    ['45', RPM_45_POS],
  ] as const) {
    const seatCenter: Point2 = { x: pos.x, z: pos.z };
    const centerDistance = Math.hypot(seatCenter.x - x, seatCenter.z - z);
    expect(centerDistance, `${id} knob ring vs ${name} seat`).toBeGreaterThan(
      footprint.ringOuterRadius + layout.rpmSeatRadius + 0.02,
    );
    for (const tick of footprint.ticks) {
      for (const corner of tick.corners) {
        expect(
          Math.hypot(corner.x - seatCenter.x, corner.z - seatCenter.z),
          `${id} tick vs ${name} seat`,
        ).toBeGreaterThan(layout.rpmSeatRadius + 0.008);
      }
    }
  }

  // Progress bar frame (depth 0.05 * 0.9 with 0.022 overhang on each side).
  const progressFrame: Rect2 = {
    x0: PROGRESS_X_MIN - 0.022,
    x1: PROGRESS_X_MAX + 0.022,
    z0: PROGRESS_Z - 0.023,
    z1: PROGRESS_Z + 0.023,
  };
  expect(progressFrame.x1, `${id} progress right edge`).toBeLessThan(
    x - footprint.ringOuterRadius - 0.05,
  );
  for (const tick of footprint.ticks) {
    for (const corner of tick.corners) {
      expect(pointInRect(corner, expanded(progressFrame, 0.01)), `${id} tick vs progress`).toBe(
        false,
      );
    }
  }
}

const PLAYERS: Array<{ id: string; layout: CommonLayout }> = [
  { id: 'hi-fi', layout: HIFI_LAYOUT },
  { id: 'dj', layout: DJ_LAYOUT },
  { id: 'soviet', layout: SOVIET_LAYOUT },
];

describe.each(PLAYERS)('$id knob layout', ({ id, layout }) => {
  const footprint = footprintFor(layout);
  const center: Point2 = { x: KNOB_POS.x, z: KNOB_POS.z };

  it('fits the knob, ring and ticks on the deck plate', () => {
    expectKnobInsideDeck(id, layout, footprint);
  });

  it('keeps the knob clear of key beds, speed seats and the progress bar', () => {
    expectKnobClearOfControls(id, layout, footprint);
  });

  it('keeps the rotating body and hit volume inside the scale ring', () => {
    expect(footprint.bodyRadius).toBeLessThanOrEqual(footprint.ringInnerRadius + 1e-9);
    const deck = deckRect(layout);
    expect(center.x - footprint.ringOuterRadius).toBeGreaterThan(deck.x0);
    expect(center.x + footprint.ringOuterRadius).toBeLessThan(deck.x1);
    expect(center.z - footprint.ringOuterRadius).toBeGreaterThan(deck.z0);
    expect(center.z + footprint.ringOuterRadius).toBeLessThan(deck.z1);
  });
});

describe('Hi-Fi trims', () => {
  const layout = HIFI_LAYOUT;
  const footprint = footprintFor(layout);
  const center: Point2 = { x: KNOB_POS.x, z: KNOB_POS.z };
  const frontTrim: Rect2 = {
    x0: -layout.frontTrimHalfWidth,
    x1: layout.frontTrimHalfWidth,
    z0: layout.frontTrimZ - layout.frontTrimHalfDepth,
    z1: layout.frontTrimZ + layout.frontTrimHalfDepth,
  };
  const sideTrim: Rect2 = {
    x0: layout.sideTrimX - layout.sideTrimHalfWidth,
    x1: layout.sideTrimX + layout.sideTrimHalfWidth,
    z0: layout.sideTrimZMin,
    z1: layout.sideTrimZMax,
  };

  it('keeps the knob ring and ticks well behind the chrome front beading', () => {
    expect(distancePointToRect(center, frontTrim)).toBeGreaterThan(
      footprint.ringOuterRadius + 0.06,
    );
    expect(frontTrim.z0).toBeGreaterThan(KNOB_POS.z + footprint.tickMaxRadius + 0.05);
    for (const tick of footprint.ticks) {
      for (const corner of tick.corners) {
        expect(pointInRect(corner, expanded(frontTrim, 0.03))).toBe(false);
      }
    }
  });

  it('separates the front beading from the key beds and speed seats', () => {
    const keyBedZMax = layout.keyBedZ + layout.keyBedHalfDepth;
    expect(frontTrim.z0).toBeGreaterThan(keyBedZMax + 0.01);
    for (const pos of [RPM_33_POS, RPM_45_POS]) {
      expect(frontTrim.z0).toBeGreaterThan(pos.z + layout.rpmSeatRadius + 0.01);
    }
    expect(frontTrim.z0).toBeLessThan(deckRect(layout).z1);
    expect(frontTrim.z1).toBeGreaterThanOrEqual(deckRect(layout).z1 - 0.002);
  });

  it('keeps the side beading clear of the tick marks', () => {
    expect(distancePointToRect(center, sideTrim)).toBeGreaterThan(footprint.ringOuterRadius + 0.04);
    for (const tick of footprint.ticks) {
      for (const corner of tick.corners) {
        expect(pointInRect(corner, expanded(sideTrim, 0.02)), 'tick vs side trim').toBe(false);
      }
    }
  });
});

describe('soviet front lip and side bindings', () => {
  const layout = SOVIET_LAYOUT;
  const footprint = footprintFor(layout);
  const center: Point2 = { x: KNOB_POS.x, z: KNOB_POS.z };
  const frontLip: Rect2 = {
    x0: -layout.trim.frontHalfWidth,
    x1: layout.trim.frontHalfWidth,
    z0: layout.trim.frontZ - layout.trim.frontHalfDepth,
    z1: layout.trim.frontZ + layout.trim.frontHalfDepth,
  };
  const sideTrim: Rect2 = {
    x0: layout.trim.sideX - layout.trim.sideHalfWidth,
    x1: layout.trim.sideX + layout.trim.sideHalfWidth,
    z0: layout.trim.sideZMin,
    z1: layout.trim.sideZMax,
  };

  it('sits on the front edge face, away from the knob, ring and ticks', () => {
    const deck = deckRect(layout);
    expect(frontLip.z0).toBeLessThan(deck.z1);
    expect(frontLip.z1).toBeGreaterThan(deck.z1);
    expect(frontLip.z0).toBeGreaterThan(deck.z1 - 0.012);
    expect(distancePointToRect(center, frontLip)).toBeGreaterThan(footprint.ringOuterRadius + 0.06);
    expect(frontLip.z0).toBeGreaterThan(KNOB_POS.z + footprint.tickMaxRadius + 0.05);
    for (const tick of footprint.ticks) {
      for (const corner of tick.corners) {
        expect(pointInRect(corner, expanded(frontLip, 0.03))).toBe(false);
      }
    }
  });

  it('no longer crosses the key beds or speed seats', () => {
    const keyBedZMax = layout.keyBedZ + layout.keyBedHalfDepth;
    expect(frontLip.z0).toBeGreaterThan(keyBedZMax + 0.002);
    for (const pos of [RPM_33_POS, RPM_45_POS]) {
      expect(frontLip.z0).toBeGreaterThan(pos.z + layout.rpmSeatRadius + 0.002);
    }
  });

  it('keeps the side bindings clear of the knob ring and ticks', () => {
    expect(distancePointToRect(center, sideTrim)).toBeGreaterThan(footprint.ringOuterRadius + 0.03);
    for (const tick of footprint.ticks) {
      for (const corner of tick.corners) {
        expect(pointInRect(corner, expanded(sideTrim, 0.004)), 'tick vs side binding').toBe(false);
      }
    }
  });
});

describe('DJ lever gate and hit volume', () => {
  const layout = DJ_LAYOUT;
  const footprint = footprintFor(layout);
  const center: Point2 = { x: KNOB_POS.x, z: KNOB_POS.z };
  const gateRect: Rect2 = {
    x0: layout.gate.x - layout.gate.halfWidth,
    x1: layout.gate.x + layout.gate.halfWidth,
    z0: layout.gate.z - layout.gate.halfDepth,
    z1: layout.gate.z + layout.gate.halfDepth,
  };
  const leverHitRect: Rect2 = {
    x0: layout.leverHit.x - layout.leverHit.halfWidth,
    x1: layout.leverHit.x + layout.leverHit.halfWidth,
    z0: layout.leverHit.z - layout.leverHit.halfDepth,
    z1: layout.leverHit.z + layout.leverHit.halfDepth,
  };

  it('keeps the knob ring and ticks clear of the lever gate', () => {
    expect(
      circleIntersectsRect(center, footprint.ringOuterRadius + 0.005, gateRect),
      'ring vs gate',
    ).toBe(false);
    for (const tick of footprint.ticks) {
      for (const corner of tick.corners) {
        expect(pointInRect(corner, expanded(gateRect, 0.006)), 'tick vs gate').toBe(false);
      }
    }
  });

  it('keeps the knob hit volume clear of the lever hit volume', () => {
    expect(circleIntersectsRect(center, footprint.hitRadius, leverHitRect)).toBe(false);
    expect(circleIntersectsRect(center, footprint.ringOuterRadius, leverHitRect)).toBe(false);
    expect(rectsOverlap2(leverHitRect, gateRect, 0)).toBe(true);
  });

  it('keeps the narrower gate and lever hit volume off the 45 RPM button', () => {
    // RPM ring outer radius is 1.27 * 0.044 ≈ 0.056; the cap is 0.044.
    expect(distancePointToRect(RPM_45_POS, gateRect)).toBeGreaterThan(layout.rpmSeatRadius + 0.001);
    expect(distancePointToRect(RPM_45_POS, leverHitRect)).toBeGreaterThan(0.044 + 0.01);
  });
});
