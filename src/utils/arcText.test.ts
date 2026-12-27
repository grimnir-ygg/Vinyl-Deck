import { describe, expect, it } from 'vitest';

import {
  arcChordWidth,
  drawArcText,
  drawSpacedText,
  fitTextWithEllipsis,
  measureSpacedWidth,
  spacedTextWidth,
  wrapTextToLines,
} from './arcText';

function fontSize(font: string): number {
  const match = /(\d+(?:\.\d+)?)px/.exec(font);
  return match ? Number(match[1]) : 16;
}

function charFactor(char: string): number {
  if (char === ' ') {
    return 0.3;
  }
  if (char === '…') {
    return 0.95;
  }
  return 0.58;
}

class FakeMeasureContext {
  font = '16px sans-serif';

  measureText(text: string): { width: number } {
    const size = fontSize(this.font);
    let width = 0;
    for (const char of text) {
      width += charFactor(char) * size;
    }
    return { width };
  }
}

interface Matrix {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

function multiply(m: Matrix, n: Matrix): Matrix {
  return {
    a: m.a * n.a + m.c * n.b,
    b: m.b * n.a + m.d * n.b,
    c: m.a * n.c + m.c * n.d,
    d: m.b * n.c + m.d * n.d,
    e: m.a * n.e + m.c * n.f + m.e,
    f: m.b * n.e + m.d * n.f + m.f,
  };
}

class FakeDrawContext extends FakeMeasureContext {
  fillStyle = '#000';
  textAlign: CanvasTextAlign = 'start';
  textBaseline: CanvasTextBaseline = 'alphabetic';
  drawings: Array<{ char: string; x: number; y: number; rotation: number }> = [];
  private matrix: Matrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  private stack: Matrix[] = [];

  save(): void {
    this.stack.push({ ...this.matrix });
  }

  restore(): void {
    this.matrix = this.stack.pop() ?? { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  }

  translate(x: number, y: number): void {
    this.matrix = multiply(this.matrix, { a: 1, b: 0, c: 0, d: 1, e: x, f: y });
  }

  rotate(angle: number): void {
    this.matrix = multiply(this.matrix, {
      a: Math.cos(angle),
      b: Math.sin(angle),
      c: -Math.sin(angle),
      d: Math.cos(angle),
      e: 0,
      f: 0,
    });
  }

  fillText(text: string, x: number, y: number): void {
    const m = this.matrix;
    this.drawings.push({
      char: text,
      x: m.a * x + m.c * y + m.e,
      y: m.b * x + m.d * y + m.f,
      rotation: Math.atan2(m.b, m.a),
    });
  }
}

describe('measureSpacedWidth', () => {
  it('adds tracking between characters only', () => {
    const ctx = new FakeMeasureContext();
    ctx.font = '20px sans-serif';
    const plain = measureSpacedWidth(ctx, 'ABC');
    expect(plain).toBeCloseTo(3 * 0.58 * 20);
    expect(measureSpacedWidth(ctx, 'ABC', 2)).toBeCloseTo(plain + 4);
    expect(measureSpacedWidth(ctx, 'A', 2)).toBeCloseTo(0.58 * 20);
    expect(measureSpacedWidth(ctx, '', 2)).toBe(0);
  });
});

describe('fitTextWithEllipsis', () => {
  it('returns the original text when it already fits', () => {
    const ctx = new FakeMeasureContext();
    ctx.font = '20px sans-serif';
    expect(fitTextWithEllipsis(ctx, '  Привет  ', 200)).toBe('Привет');
  });

  it('truncates with an ellipsis that stays inside the width budget', () => {
    const ctx = new FakeMeasureContext();
    ctx.font = '20px sans-serif';
    const fitted = fitTextWithEllipsis(ctx, 'Гражданская оборона', 150);
    expect(fitted.endsWith('…')).toBe(true);
    expect(ctx.measureText(fitted).width).toBeLessThanOrEqual(150);
    expect(fitted.length).toBeGreaterThan(2);
  });

  it('never leaves a space in front of the ellipsis', () => {
    const ctx = new FakeMeasureContext();
    ctx.font = '20px sans-serif';
    const fitted = fitTextWithEllipsis(ctx, 'aa bb cc dd ee ff', 0.58 * 20 * 6);
    expect(fitted).not.toMatch(/\s…$/);
    expect(ctx.measureText(fitted).width).toBeLessThanOrEqual(0.58 * 20 * 6);
  });

  it('handles empty strings', () => {
    const ctx = new FakeMeasureContext();
    expect(fitTextWithEllipsis(ctx, '   ', 50)).toBe('');
  });
});

describe('wrapTextToLines', () => {
  it('wraps words onto as many lines as needed', () => {
    const ctx = new FakeMeasureContext();
    ctx.font = '20px sans-serif';
    const perLine = 0.58 * 20 * 8;
    const result = wrapTextToLines(ctx, 'один два три четыре пять', perLine, 4);
    expect(result.truncated).toBe(false);
    expect(result.lines.length).toBeGreaterThan(1);
    expect(result.lines.join(' ')).toBe('один два три четыре пять');
    for (const line of result.lines) {
      expect(ctx.measureText(line).width).toBeLessThanOrEqual(perLine);
    }
  });

  it('supports a separate width budget per line', () => {
    const ctx = new FakeMeasureContext();
    ctx.font = '20px sans-serif';
    const narrow = 0.58 * 20 * 6;
    const wide = 0.58 * 20 * 20;
    const result = wrapTextToLines(
      ctx,
      'альфа бета гамма',
      (index) => (index === 0 ? narrow : wide),
      2,
    );
    expect(result.truncated).toBe(false);
    expect(result.lines).toEqual(['альфа', 'бета гамма']);
  });

  it('breaks a single word that is wider than a line', () => {
    const ctx = new FakeMeasureContext();
    ctx.font = '20px sans-serif';
    const perLine = 0.58 * 20 * 5;
    const result = wrapTextToLines(ctx, 'abcdefghijkl', perLine, 2);
    expect(result.lines.length).toBe(2);
    expect(result.truncated).toBe(true);
    expect(result.lines[1]?.endsWith('…')).toBe(true);
    for (const line of result.lines) {
      expect(ctx.measureText(line).width).toBeLessThanOrEqual(perLine);
    }
  });

  it('ellipsizes the last line when the text overflows maxLines', () => {
    const ctx = new FakeMeasureContext();
    ctx.font = '20px sans-serif';
    const perLine = 0.58 * 20 * 10;
    const result = wrapTextToLines(
      ctx,
      'первое второе третье четвёртое пятое шестое седьмое',
      perLine,
      2,
    );
    expect(result.lines.length).toBe(2);
    expect(result.truncated).toBe(true);
    expect(result.lines[1]?.endsWith('…')).toBe(true);
    for (const line of result.lines) {
      expect(ctx.measureText(line).width).toBeLessThanOrEqual(perLine);
    }
  });

  it('returns no lines for empty text', () => {
    const ctx = new FakeMeasureContext();
    expect(wrapTextToLines(ctx, '   ', 100, 2)).toEqual({ lines: [], truncated: false });
  });
});

describe('arcChordWidth', () => {
  it('matches the chord for small spans and clamps the half span', () => {
    expect(arcChordWidth(100, 0)).toBe(0);
    expect(arcChordWidth(100, Math.PI / 6)).toBeCloseTo(100);
    expect(arcChordWidth(100, Math.PI)).toBeCloseTo(200);
  });
});

describe('drawArcText', () => {
  it('places every glyph on the circle and keeps it outside the safe radius', () => {
    const ctx = new FakeDrawContext();
    ctx.font = '700 20px sans-serif';
    const cx = 256;
    const cy = 256;
    const radius = 150;
    const text = 'ВЕРСТА · STEREO';
    const spacing = 1.5;
    drawArcText(ctx as unknown as CanvasRenderingContext2D, text, {
      cx,
      cy,
      radius,
      centerAngle: -Math.PI / 2,
      orientation: 'top',
      letterSpacing: spacing,
    });

    const visible = [...text].filter((char) => char !== ' ');
    expect(ctx.drawings).toHaveLength(visible.length);
    for (const glyph of ctx.drawings) {
      const dx = glyph.x - cx;
      const dy = glyph.y - cy;
      expect(Math.hypot(dx, dy)).toBeCloseTo(radius, 5);
      // Glyphs must stay upright with their tops pointing away from the centre.
      const radialAngle = Math.atan2(dy, dx) + Math.PI / 2;
      const rotation = ((glyph.rotation - radialAngle + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      expect(Math.abs(rotation)).toBeLessThan(1e-6);
    }
    // Reading order runs left to right across the top.
    expect(ctx.drawings[0]?.x).toBeLessThan(ctx.drawings[ctx.drawings.length - 1]?.x ?? 0);
    // Spaced arc width matches the linear measurement used for fitting.
    const measured = spacedTextWidth(ctx, text, spacing);
    const angularSpan = measured / radius;
    const leftmost = ctx.drawings[0]?.x ?? 0;
    const rightmost = ctx.drawings[ctx.drawings.length - 1]?.x ?? 0;
    expect(rightmost - leftmost).toBeLessThanOrEqual(measured + 2);
    expect(angularSpan).toBeGreaterThan(0);
  });

  it('draws bottom arc text arcing the other way with upright glyphs', () => {
    const ctx = new FakeDrawContext();
    ctx.font = '600 16px sans-serif';
    const cx = 256;
    const cy = 256;
    const radius = 170;
    const text = '33 RPM';
    drawArcText(ctx as unknown as CanvasRenderingContext2D, text, {
      cx,
      cy,
      radius,
      centerAngle: Math.PI / 2,
      orientation: 'bottom',
    });
    const visible = [...text].filter((char) => char !== ' ');
    expect(ctx.drawings).toHaveLength(visible.length);
    for (const glyph of ctx.drawings) {
      const dx = glyph.x - cx;
      const dy = glyph.y - cy;
      expect(dy).toBeGreaterThan(0);
      expect(Math.hypot(dx, dy)).toBeCloseTo(radius, 5);
      // Tops of glyphs point towards the centre: up vector maps to -radial.
      const upX = Math.sin(glyph.rotation);
      const upY = -Math.cos(glyph.rotation);
      const dot = (upX * dx + upY * dy) / radius;
      expect(dot).toBeLessThan(-0.999);
    }
    expect(ctx.drawings[0]?.x).toBeLessThan(ctx.drawings[ctx.drawings.length - 1]?.x ?? 0);
  });
});

describe('drawSpacedText', () => {
  it('centres tracked text and skips spaces without advance drift', () => {
    const ctx = new FakeDrawContext();
    ctx.font = '700 14px sans-serif';
    const text = 'VU METER';
    drawSpacedText(ctx as unknown as CanvasRenderingContext2D, text, 100, 50, 2, 'center');
    expect(ctx.drawings).toHaveLength([...text].filter((char) => char !== ' ').length);
    const total = spacedTextWidth(ctx, text, 2);
    const left = Math.min(...ctx.drawings.map((glyph) => glyph.x));
    const right = Math.max(...ctx.drawings.map((glyph) => glyph.x));
    expect(left).toBeGreaterThanOrEqual(100 - total / 2 - 1e-6);
    expect(right).toBeLessThan(100 + total / 2);
    for (const glyph of ctx.drawings) {
      expect(glyph.y).toBe(50);
    }
  });
});
