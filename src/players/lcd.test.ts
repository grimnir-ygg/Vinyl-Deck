import { describe, expect, it } from 'vitest';

import type { Track } from '../types/track';
import { drawLcdScreen, lcdStatusText, type LcdPalette, type SceneView } from './base';

const PALETTE: LcdPalette = {
  background: '#f0a52c',
  backgroundEdge: '#bf7412',
  ink: '#241403',
  softInk: '#55300a',
  accent: '#5f2004',
  line: 'rgba(70, 35, 5, 0.08)',
};

const WIDTH = 512;
const HEIGHT = 128;
const PAD = 20;
const BAR_TOP = HEIGHT - 10;

function fontPx(font: string): number {
  const match = /(\d+(?:\.\d+)?)px/.exec(font);
  return match ? Number(match[1]) : 16;
}

interface DrawnText {
  text: string;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  baselineY: number;
  fontPx: number;
}

class FakeLcdContext {
  fillStyle: string | CanvasGradient = '#000';
  strokeStyle = '#000';
  lineWidth = 1;
  font = '16px sans-serif';
  textAlign: CanvasTextAlign = 'left';
  textBaseline: CanvasTextBaseline = 'alphabetic';
  drawings: DrawnText[] = [];
  rects: Array<{ x: number; y: number; w: number; h: number }> = [];

  createLinearGradient(): { addColorStop(stop: number, color: string): void } {
    return { addColorStop() {} };
  }

  fillRect(x: number, y: number, w: number, h: number): void {
    this.rects.push({ x, y, w, h });
  }

  strokeRect(): void {}

  measureText(text: string): { width: number } {
    const px = fontPx(this.font);
    let width = 0;
    for (const char of text) {
      width += (char === ' ' ? 0.3 : 0.58) * px;
    }
    return { width };
  }

  fillText(text: string, x: number, y: number): void {
    const px = fontPx(this.font);
    const width = this.measureText(text).width;
    const x0 =
      this.textAlign === 'right' ? x - width : this.textAlign === 'center' ? x - width / 2 : x;
    const half = 0.55 * px;
    this.drawings.push({
      text,
      x0,
      x1: x0 + width,
      y0: y - half,
      y1: y + half,
      baselineY: y,
      fontPx: px,
    });
  }
}

function makeView(overrides: Partial<SceneView> = {}): SceneView {
  const track: Track = {
    id: 'test',
    title: 'Ночной эфир',
    artist: 'Vinyl Deck',
    durationSec: 214,
    source: { kind: 'demo' },
    fileName: 'demo.mp3',
  };
  return {
    track,
    progress: 0.42,
    duration: 214,
    time: 90,
    rpm: 33,
    isPlaying: true,
    volume: 0.7,
    level: 0.3,
    muted: false,
    fpsCap: 60,
    reducedMotion: false,
    ...overrides,
  };
}

function draw(view: SceneView, brand = 'VINYL DECK · HI-FI'): FakeLcdContext {
  const ctx = new FakeLcdContext();
  drawLcdScreen(ctx as unknown as CanvasRenderingContext2D, WIDTH, HEIGHT, view, PALETTE, brand);
  return ctx;
}

function textOf(ctx: FakeLcdContext, y: number): DrawnText {
  // Left-aligned row text (rows draw their left item first or only).
  const item = ctx.drawings.find(
    (drawing) => Math.abs(drawing.baselineY - y) < 0.01 && Math.abs(drawing.x0 - PAD) < 1e-6,
  );
  if (!item) {
    throw new Error(`no left-aligned text at y=${y}`);
  }
  return item;
}

function rightTextOf(ctx: FakeLcdContext, y: number): DrawnText {
  const item = ctx.drawings.find(
    (drawing) =>
      Math.abs(drawing.baselineY - y) < 0.01 && Math.abs(drawing.x1 - (WIDTH - PAD)) < 1e-6,
  );
  if (!item) {
    throw new Error(`no right-aligned text at y=${y}`);
  }
  return item;
}

function overlaps(a: DrawnText, b: DrawnText): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
}

describe('drawLcdScreen', () => {
  it('keeps all four text rows inside the screen and clear of each other', () => {
    const ctx = draw(makeView());
    // Brand, speed, status, title, artist, time.
    expect(ctx.drawings).toHaveLength(6);
    for (const text of ctx.drawings) {
      expect(text.x0, `${text.text} left`).toBeGreaterThanOrEqual(PAD - 0.01);
      expect(text.x1, `${text.text} right`).toBeLessThanOrEqual(WIDTH - PAD + 0.01);
      expect(text.y0, `${text.text} top`).toBeGreaterThanOrEqual(4);
      expect(text.y1 + 4, `${text.text} clear of progress bar`).toBeLessThanOrEqual(BAR_TOP);
    }
    for (let i = 0; i < ctx.drawings.length; i += 1) {
      for (let j = i + 1; j < ctx.drawings.length; j += 1) {
        const a = ctx.drawings[i];
        const b = ctx.drawings[j];
        if (a && b) {
          expect(overlaps(a, b), `${a.text} vs ${b.text}`).toBe(false);
        }
      }
    }
  });

  it('ellipsizes a long title on a single line without touching the edges', () => {
    const longTitle = 'Гражданская оборона - Реанимация (hitmos.fm)';
    const ctx = draw(
      makeView({
        track: {
          id: 'long',
          title: longTitle,
          artist: 'Гражданская оборона',
          durationSec: 238,
          source: { kind: 'file', path: 'long.mp3' },
          fileName: 'long.mp3',
        },
        duration: 238,
        time: 125,
      }),
    );
    const title = textOf(ctx, 72);
    expect(title.text.endsWith('…')).toBe(true);
    expect(title.text.length).toBeGreaterThan(10);
    expect(title.text.startsWith('Гражданская оборона')).toBe(true);
    expect(title.x1).toBeLessThanOrEqual(WIDTH - PAD + 0.01);
  });

  it('fits the artist between the left pad and the time readout', () => {
    const ctx = draw(
      makeView({
        track: {
          id: 'long',
          title: 'Реанимация',
          artist: 'Оркестр Государственной филармонии и приглашённые солисты',
          durationSec: 3600,
          source: { kind: 'demo' },
          fileName: 'demo.mp3',
        },
        duration: 3600,
        time: 3599,
      }),
    );
    const artist = textOf(ctx, 99);
    const timeText = rightTextOf(ctx, 99);
    expect(timeText.text).toBe('59:59 / 60:00');
    expect(artist.text.endsWith('…')).toBe(true);
    expect(artist.x1).toBeLessThanOrEqual(timeText.x0 - 16 + 0.01);
  });

  it('shows the placeholder when there is no track', () => {
    const view = makeView({ track: null, duration: 0, time: 0, isPlaying: false });
    const ctx = draw(view);
    expect(textOf(ctx, 72).text).toBe('Нет трека — добавьте музыку');
    expect(textOf(ctx, 99).text).toBe('Vinyl Deck');
    expect(textOf(ctx, 42).text).toBe('ОЖИДАНИЕ');
  });

  it('fits long brand names without colliding with the speed readout', () => {
    const ctx = draw(makeView({ rpm: 45 }), 'VINYL DECK · REFERENCE SERIES HI-FI');
    const brand = ctx.drawings[0];
    const speed = ctx.drawings[1];
    expect(brand && speed && brand.x1 < speed.x0 - 8).toBe(true);
  });
});

describe('lcdStatusText', () => {
  it('reports transport state in Russian', () => {
    expect(lcdStatusText(makeView())).toBe('ИГРАЕТ');
    expect(lcdStatusText(makeView({ isPlaying: false }))).toBe('ПАУЗА');
    expect(lcdStatusText(makeView({ track: null, isPlaying: false }))).toBe('ОЖИДАНИЕ');
    expect(lcdStatusText(makeView({ muted: true }))).toBe('БЕЗ ЗВУКА');
    expect(lcdStatusText(makeView({ muted: true, isPlaying: false }))).toBe('ЗВУК ВЫКЛ');
  });
});
