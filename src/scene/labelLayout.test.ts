import { describe, expect, it } from 'vitest';

import { arcChordWidth } from '../utils/arcText';
import {
  LABEL_ART,
  LABEL_ARTIST_ARC,
  LABEL_BRAND_ARC,
  LABEL_CENTER,
  LABEL_FOOTER_ARC,
  LABEL_PAPER_RADIUS,
  LABEL_SAFE_RADIUS,
  LABEL_TITLE_ARC,
  layoutLabelText,
  type LabelArcLine,
  type LabelTextInput,
  type LabelTextMeasure,
} from './labelLayout';

/** Deterministic stand-in for canvas text metrics (proportional to font size). */
function makeMeasure(): LabelTextMeasure {
  return (text, font, letterSpacing = 0) => {
    const match = /(\d+(?:\.\d+)?)px/.exec(font);
    const px = match ? Number(match[1]) : 16;
    let total = 0;
    for (const char of text) {
      total += (char === ' ' ? 0.3 : char === '…' ? 0.95 : 0.58) * px;
    }
    return total + letterSpacing * Math.max(0, [...text].length - 1);
  };
}

// Conservative glyph extent metrics used to reason about ink bands.
const ASCENT = 0.78;
const DESCENT = 0.26;

function inkBand(line: LabelArcLine): { top: number; bottom: number } {
  const baseline = LABEL_CENTER + (line.orientation === 'top' ? -line.radius : line.radius);
  return {
    top: baseline - ASCENT * line.fontPx,
    bottom: baseline + DESCENT * line.fontPx,
  };
}

function expectInsideDisc(lines: LabelArcLine[]): void {
  for (const line of lines) {
    // 1. Every line stays inside its allowed angular span.
    const capacity = arcChordWidth(line.radius, line.halfSpan);
    expect(line.width).toBeLessThanOrEqual(capacity + 1e-6);
    // 2. Ink never reaches the printed border ring.
    const outer = line.radius + (line.orientation === 'top' ? ASCENT : DESCENT) * line.fontPx;
    expect(outer).toBeLessThanOrEqual(LABEL_SAFE_RADIUS + 1e-6);
    // 3. Arc direction matches orientation.
    if (line.kind === 'brand') {
      expect(line.orientation).toBe('top');
      expect(line.centerAngle).toBeCloseTo(-Math.PI / 2);
    } else {
      expect(line.orientation).toBe('bottom');
      expect(line.centerAngle).toBeCloseTo(Math.PI / 2);
    }
    // 4. Nothing hangs below the paper disc.
    expect(inkBand(line).bottom).toBeLessThanOrEqual(LABEL_CENTER + LABEL_PAPER_RADIUS - 4);
  }
}

function expectVerticalOrder(lines: LabelArcLine[]): void {
  const brand = lines.find((line) => line.kind === 'brand');
  const artist = lines.find((line) => line.kind === 'artist');
  const footer = lines.find((line) => line.kind === 'footer');
  const titles = lines.filter((line) => line.kind === 'title');
  expect(brand).toBeDefined();
  expect(artist).toBeDefined();
  expect(footer).toBeDefined();
  expect(titles.length).toBeGreaterThanOrEqual(1);
  expect(titles.length).toBeLessThanOrEqual(2);

  const artTop = LABEL_ART.centerY - LABEL_ART.radius;
  const artBottom = LABEL_ART.centerY + LABEL_ART.radius;
  // Art sits comfortably inside the paper disc.
  expect(artTop).toBeGreaterThan(LABEL_CENTER - LABEL_PAPER_RADIUS + 10);
  expect(artBottom).toBeLessThan(LABEL_CENTER + LABEL_PAPER_RADIUS - 10);

  // Brand arc sits above the art, with a clear gap.
  const brandLine = brand as LabelArcLine;
  expect(inkBand(brandLine).bottom).toBeLessThanOrEqual(artTop - 10);

  // Title lines sit below the art and never touch each other.
  let previousBottom = artBottom + 10;
  for (const line of titles) {
    const band = inkBand(line);
    expect(band.top).toBeGreaterThanOrEqual(previousBottom + 1);
    previousBottom = band.bottom;
  }

  const artistBand = inkBand(artist as LabelArcLine);
  expect(artistBand.top).toBeGreaterThanOrEqual(previousBottom + 1);
  const footerBand = inkBand(footer as LabelArcLine);
  expect(footerBand.top).toBeGreaterThanOrEqual(artistBand.bottom + 1);
}

const DEMO: LabelTextInput = {
  brand: 'Vinyl Deck Hi-Fi',
  title: 'Ночной эфир',
  artist: 'Vinyl Deck',
  footer: '33⅓ RPM · STEREO',
};

describe('layoutLabelText', () => {
  it('keeps a short title on a single curved line and preserves the text', () => {
    const lines = layoutLabelText(makeMeasure(), DEMO);
    const titles = lines.filter((line) => line.kind === 'title');
    expect(titles).toHaveLength(1);
    expect(titles[0]?.text).toBe('Ночной эфир');
    expect(titles[0]?.radius).toBe(LABEL_TITLE_ARC.singleRadius);
    expect(titles[0]?.fontPx).toBe(LABEL_TITLE_ARC.fontPx);
    expect(lines.find((line) => line.kind === 'brand')?.text).toBe('VINYL DECK HI-FI');
    expect(lines.find((line) => line.kind === 'artist')?.text).toBe('Vinyl Deck');
    expect(lines.find((line) => line.kind === 'footer')?.text).toBe('33⅓ RPM · STEREO');
    expectInsideDisc(lines);
    expectVerticalOrder(lines);
  });

  it('wraps the long «Гражданская оборона» title onto curved lines inside the disc', () => {
    const measure = makeMeasure();
    const longTitle = 'Гражданская оборона - Реанимация (hitmos.fm)';
    const lines = layoutLabelText(measure, {
      ...DEMO,
      title: longTitle,
      artist: 'Гражданская оборона',
    });
    const titles = lines.filter((line) => line.kind === 'title');
    expect(titles.length).toBeGreaterThanOrEqual(1);
    expect(titles.length).toBeLessThanOrEqual(2);
    if (titles.length === 2) {
      expect(titles[0]?.radius).toBe(LABEL_TITLE_ARC.radii[0]);
      expect(titles[1]?.radius).toBe(LABEL_TITLE_ARC.radii[1]);
    }
    // The whole title is shown; nothing is dropped because of an arbitrary slice.
    const shown = titles.map((line) => line.text).join(' ');
    expect(shown).toBe(longTitle);
    for (const line of titles) {
      expect(line.fontPx).toBeGreaterThanOrEqual(LABEL_TITLE_ARC.minFontPx);
      expect(line.fontPx).toBeLessThanOrEqual(LABEL_TITLE_ARC.fontPx);
    }
    expectInsideDisc(lines);
    expectVerticalOrder(lines);
  });

  it('shrinks/ellipsizes an extremely long unbroken title instead of overflowing', () => {
    const measure = makeMeasure();
    const monster = 'Суперкалифрагилистикэкспиалидоус'.repeat(4);
    const lines = layoutLabelText(measure, { ...DEMO, title: monster });
    const titles = lines.filter((line) => line.kind === 'title');
    expect(titles.length).toBeGreaterThanOrEqual(1);
    expect(titles.length).toBeLessThanOrEqual(2);
    expect(titles[titles.length - 1]?.text.endsWith('…')).toBe(true);
    for (const line of titles) {
      expect(line.fontPx).toBe(LABEL_TITLE_ARC.minFontPx);
    }
    expectInsideDisc(lines);
    expectVerticalOrder(lines);
  });

  it('does not slice artists at 30 characters and fits them inside the disc', () => {
    const measure = makeMeasure();
    const artist = 'Оркестр Государственной филармонии';
    expect(artist.length).toBeGreaterThan(30);
    const lines = layoutLabelText(measure, { ...DEMO, artist });
    const artistLine = lines.find((line) => line.kind === 'artist');
    expect(artistLine?.text).toBe(artist);
    expect(artistLine?.text.length).toBeGreaterThan(30);

    const veryLong = layoutLabelText(measure, {
      ...DEMO,
      artist: 'Очень длинное имя исполнителя, которое заведомо не поместится на дуге',
    });
    const clipped = veryLong.find((line) => line.kind === 'artist');
    expect(clipped?.text.endsWith('…')).toBe(true);
    expectInsideDisc(veryLong);
    expectVerticalOrder(veryLong);
  });

  it('fits very long brand and footer strings with ellipsis and shrinking', () => {
    const lines = layoutLabelText(makeMeasure(), {
      ...DEMO,
      brand: 'Vinyl Deck Reference Series High Fidelity Turntable',
      footer: '33⅓ RPM · STEREO · LONG PLAY · HIGH FIDELITY MASTERING',
    });
    const brand = lines.find((line) => line.kind === 'brand');
    const footer = lines.find((line) => line.kind === 'footer');
    expect(brand?.text.endsWith('…')).toBe(true);
    expect(brand?.fontPx).toBeGreaterThanOrEqual(LABEL_BRAND_ARC.minFontPx);
    expect(footer?.text.endsWith('…')).toBe(true);
    expect(footer?.fontPx).toBeGreaterThanOrEqual(LABEL_FOOTER_ARC.minFontPx);
    expectInsideDisc(lines);
    expectVerticalOrder(lines);
  });

  it('uses the layout constants that keep the artist and footer above the border', () => {
    expect(LABEL_ARTIST_ARC.radius + 0.3 * LABEL_ARTIST_ARC.fontPx).toBeLessThan(
      LABEL_FOOTER_ARC.radius,
    );
    expect(LABEL_FOOTER_ARC.radius + 0.3 * LABEL_FOOTER_ARC.fontPx).toBeLessThan(
      LABEL_SAFE_RADIUS + 2,
    );
  });
});
