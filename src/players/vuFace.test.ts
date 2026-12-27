import { describe, expect, it } from 'vitest';

import { DEFAULT_NEEDLE_RANGE } from '../utils/math';
import {
  VU_CX,
  VU_CY,
  VU_HEIGHT,
  VU_RADIUS,
  VU_TICKS,
  VU_WIDTH,
  vuAngleForDb,
  vuFaceLayout,
  vuPoint,
  type VuMeasure,
  type VuRect,
  type VuTextItem,
} from './vuFace';

/** Deterministic stand-in for canvas text metrics (proportional to font size). */
const measure: VuMeasure = (text, font) => {
  const match = /(\d+(?:\.\d+)?)px/.exec(font);
  const px = match ? Number(match[1]) : 16;
  let width = 0;
  for (const char of text) {
    width += (char === ' ' ? 0.3 : 0.58) * px;
  }
  return width;
};

function rectsOverlap(a: VuRect, b: VuRect, gap = 0): boolean {
  return a.x0 < b.x1 + gap && b.x0 < a.x1 + gap && a.y0 < b.y1 + gap && b.y0 < a.y1 + gap;
}

function distanceToRect(px: number, py: number, rect: VuRect): number {
  const dx = Math.max(rect.x0 - px, 0, px - rect.x1);
  const dy = Math.max(rect.y0 - py, 0, py - rect.y1);
  return Math.hypot(dx, dy);
}

function cornerRadii(rect: VuRect): number[] {
  return [
    [rect.x0, rect.y0],
    [rect.x1, rect.y0],
    [rect.x0, rect.y1],
    [rect.x1, rect.y1],
  ].map(([x, y]) => Math.hypot((x ?? 0) - VU_CX, (y ?? 0) - VU_CY));
}

function allItems(layout: ReturnType<typeof vuFaceLayout>): VuTextItem[] {
  return [...layout.header, ...layout.tickLabels, layout.overloadLabel, ...layout.cornerCaptions];
}

describe('vuFaceLayout', () => {
  const layout = vuFaceLayout(measure);

  it('keeps the arc well below the header rule', () => {
    expect(layout.width).toBe(VU_WIDTH);
    expect(layout.height).toBe(VU_HEIGHT);
    expect(layout.arcTop).toBeCloseTo(VU_CY - VU_RADIUS);
    expect(layout.arcTop).toBeGreaterThan(layout.ruleY + 25);
  });

  it('keeps every text box inside the printed inner frame', () => {
    for (const item of allItems(layout)) {
      expect(item.rect.x0, `${item.id} left`).toBeGreaterThanOrEqual(13);
      expect(item.rect.x1, `${item.id} right`).toBeLessThanOrEqual(499);
      expect(item.rect.y0, `${item.id} top`).toBeGreaterThanOrEqual(13);
      expect(item.rect.y1, `${item.id} bottom`).toBeLessThanOrEqual(243);
      expect(item.rect.x1, `${item.id} width`).toBeGreaterThan(item.rect.x0);
    }
  });

  it('stacks header elements without touching each other or the rule', () => {
    for (let i = 0; i < layout.header.length; i += 1) {
      for (let j = i + 1; j < layout.header.length; j += 1) {
        const a = layout.header[i];
        const b = layout.header[j];
        if (a && b) {
          expect(rectsOverlap(a.rect, b.rect, 2), `${a.id} vs ${b.id}`).toBe(false);
        }
      }
    }
    const title = layout.header.find((item) => item.id === 'title');
    const subtitle = layout.header.find((item) => item.id === 'subtitle');
    expect(title).toBeDefined();
    expect(subtitle).toBeDefined();
    expect((title as VuTextItem).rect.y1 + 2).toBeLessThanOrEqual((subtitle as VuTextItem).rect.y0);
    expect((subtitle as VuTextItem).rect.y1 + 4).toBeLessThanOrEqual(layout.ruleY);
  });

  it('places the figure labels inside the tick arc, clear of ticks and hub', () => {
    expect(layout.tickLabels.map((label) => label.text)).toEqual(['-20', '-10', '0']);
    const tickInnerRadius = layout.radius - layout.majorTickLength;
    for (const label of layout.tickLabels) {
      // Entire box lies inside the tick ring (never touches the tick comb).
      expect(Math.max(...cornerRadii(label.rect)), `${label.id} outer`).toBeLessThanOrEqual(
        tickInnerRadius - 2,
      );
      // Well outside the hub and the needle tail sweep.
      expect(distanceToRect(VU_CX, VU_CY, label.rect)).toBeGreaterThanOrEqual(
        layout.needleTail + 20,
      );
    }
    for (let i = 0; i < layout.tickLabels.length; i += 1) {
      for (let j = i + 1; j < layout.tickLabels.length; j += 1) {
        const a = layout.tickLabels[i];
        const b = layout.tickLabels[j];
        if (a && b) {
          expect(rectsOverlap(a.rect, b.rect, 3), `${a.id} vs ${b.id}`).toBe(false);
        }
      }
    }
  });

  it('sets the +3 overload mark outside the arc, clear of the rule and labels', () => {
    const label = layout.overloadLabel;
    expect(Math.min(...cornerRadii(label.rect))).toBeGreaterThan(VU_RADIUS + 12);
    expect(label.rect.y0).toBeGreaterThan(layout.ruleY + 20);
    for (const tick of layout.tickLabels) {
      expect(rectsOverlap(label.rect, tick.rect, 4), `overload vs ${tick.id}`).toBe(false);
    }
    for (const header of layout.header) {
      expect(rectsOverlap(label.rect, header.rect, 4), `overload vs ${header.id}`).toBe(false);
    }
  });

  it('keeps the corner captions clear of the hub, needle tail and arc ends', () => {
    const [fine, db] = layout.cornerCaptions;
    expect(fine?.id).toBe('fine');
    expect(db?.id).toBe('db');
    for (const caption of layout.cornerCaptions) {
      expect(distanceToRect(VU_CX, VU_CY, caption.rect)).toBeGreaterThanOrEqual(
        layout.needleTail + 20,
      );
    }
    expect((fine as VuTextItem).rect.x1).toBeLessThan(VU_CX - layout.needleTail - 20);
    expect((db as VuTextItem).rect.x0).toBeGreaterThan(VU_CX + layout.needleTail + 20);
    // Corner captions sit below the arc endpoints.
    const endPoint = vuPoint(DEFAULT_NEEDLE_RANGE.maxAngle, VU_RADIUS);
    expect((fine as VuTextItem).rect.y0).toBeGreaterThan(endPoint.y + 10);
    expect((db as VuTextItem).rect.y0).toBeGreaterThan(endPoint.y + 10);
    expect(rectsOverlap((fine as VuTextItem).rect, (db as VuTextItem).rect, 8)).toBe(false);
  });

  it('maps the dB floor and full scale onto the needle range ends', () => {
    expect(vuAngleForDb(-40)).toBeCloseTo(DEFAULT_NEEDLE_RANGE.minAngle);
    expect(vuAngleForDb(0)).toBeCloseTo(DEFAULT_NEEDLE_RANGE.maxAngle);
    expect(VU_TICKS.filter((tick) => tick.label).map((tick) => tick.label)).toEqual([
      '-20',
      '-10',
      '0',
    ]);
  });

  it('keeps the needle tip and tail inside the dial at both extremes', () => {
    for (const angle of [DEFAULT_NEEDLE_RANGE.minAngle, DEFAULT_NEEDLE_RANGE.maxAngle]) {
      const tip = vuPoint(angle, VU_RADIUS - 4);
      const tail = vuPoint(angle + Math.PI, layout.needleTail);
      for (const point of [tip, tail]) {
        // Inside the printed inner frame (11..501 × 11..245).
        expect(point.x).toBeGreaterThan(12);
        expect(point.x).toBeLessThan(VU_WIDTH - 12);
        expect(point.y).toBeGreaterThan(12);
        expect(point.y).toBeLessThan(VU_HEIGHT - 12);
      }
      // The tail stays clear of the bottom captions and the frame.
      expect(tail.y + 4).toBeLessThan(VU_HEIGHT - 11);
      expect(Math.abs(tail.x - VU_CX)).toBeGreaterThan(10);
    }
  });
});
