import { UI_FONT } from '../players/base';
import {
  arcChordWidth,
  fitTextWithEllipsis,
  measureSpacedWidth,
  wrapTextToLines,
} from '../utils/arcText';
import type { MeasureContext } from '../utils/arcText';
import { DEG_TO_RAD } from '../utils/math';

/**
 * Curved typography layout for the vinyl centre label.
 *
 * The label is painted in a 512 px space (centre 256,256). Everything is laid
 * out along concentric arcs inside the paper disc (r = 188) so that text keeps
 * a constant distance from the round border, no matter how long it is.
 */

export const LABEL_CENTER = 256;
export const LABEL_PAPER_RADIUS = 188;
/** Radius kept clear of text ink; the printed ring covers 184.5..191.5. */
export const LABEL_SAFE_RADIUS = 180;

/** Cover art / record emblem in the middle of the paper disc. */
export const LABEL_ART = { centerY: 206, radius: 80 } as const;

export const LABEL_BRAND_ARC = {
  radius: 164,
  fontPx: 20,
  minFontPx: 13,
  weight: 700,
  letterSpacing: 1.2,
  halfSpanDeg: 55,
} as const;

export const LABEL_TITLE_ARC = {
  /** A one-line title sits on this radius. */
  singleRadius: 130,
  /** Two-line titles: the upper line hugs the emblem, the lower sits outside. */
  radii: [108, 136] as readonly number[],
  fontPx: 25,
  minFontPx: 15,
  weight: 700,
  letterSpacing: 0,
  halfSpanDeg: 54,
} as const;

export const LABEL_ARTIST_ARC = {
  radius: 158,
  fontPx: 18,
  minFontPx: 12,
  weight: 500,
  letterSpacing: 0.2,
  halfSpanDeg: 54,
} as const;

export const LABEL_FOOTER_ARC = {
  radius: 174,
  fontPx: 11,
  minFontPx: 9,
  weight: 600,
  letterSpacing: 0.8,
  halfSpanDeg: 40,
} as const;

export type LabelKind = 'brand' | 'title' | 'artist' | 'footer';

export interface LabelArcLine {
  kind: LabelKind;
  text: string;
  font: string;
  fontPx: number;
  radius: number;
  centerAngle: number;
  orientation: 'top' | 'bottom';
  letterSpacing: number;
  halfSpan: number;
  width: number;
}

export interface LabelTextInput {
  brand: string;
  title: string;
  artist: string;
  footer: string;
}

/** Measures `text` in the given CSS font; tracking is added between characters. */
export type LabelTextMeasure = (text: string, font: string, letterSpacing?: number) => number;

export function createCanvasTextMeasure(ctx: CanvasRenderingContext2D): LabelTextMeasure {
  return (text, font, letterSpacing = 0) => {
    ctx.font = font;
    return measureSpacedWidth(ctx, text, letterSpacing);
  };
}

function cssFont(weight: number, px: number): string {
  return `${weight} ${px}px ${UI_FONT}`;
}

function measureContextFor(measure: LabelTextMeasure, font: string): MeasureContext {
  return {
    font,
    measureText: (text: string) => ({ width: measure(text, font, 0) }),
  };
}

function maxWidthFor(radius: number, halfSpanDeg: number): number {
  return arcChordWidth(radius, halfSpanDeg * DEG_TO_RAD);
}

function fitSingleArc(
  kind: 'brand' | 'artist' | 'footer',
  rawText: string,
  spec: {
    radius: number;
    fontPx: number;
    minFontPx: number;
    weight: number;
    letterSpacing: number;
    halfSpanDeg: number;
  },
  orientation: 'top' | 'bottom',
  fallback: string,
  measure: LabelTextMeasure,
): LabelArcLine {
  const clean = rawText.trim() || fallback;
  const maxWidth = maxWidthFor(spec.radius, spec.halfSpanDeg);
  let px = spec.fontPx;
  let font = cssFont(spec.weight, px);
  while (px > spec.minFontPx && measure(clean, font, spec.letterSpacing) > maxWidth) {
    px -= 1;
    font = cssFont(spec.weight, px);
  }
  const text = fitTextWithEllipsis(
    measureContextFor(measure, font),
    clean,
    maxWidth,
    spec.letterSpacing,
  );
  return {
    kind,
    text,
    font,
    fontPx: px,
    radius: spec.radius,
    centerAngle: orientation === 'top' ? -Math.PI / 2 : Math.PI / 2,
    orientation,
    letterSpacing: spec.letterSpacing,
    halfSpan: spec.halfSpanDeg * DEG_TO_RAD,
    width: measure(text, font, spec.letterSpacing),
  };
}

function layoutTitle(rawTitle: string, measure: LabelTextMeasure): LabelArcLine[] {
  const spec = LABEL_TITLE_ARC;
  const clean = rawTitle.trim() || 'Нет трека';
  const singleMax = maxWidthFor(spec.singleRadius, spec.halfSpanDeg);
  const capacities = spec.radii.map((radius) => maxWidthFor(radius, spec.halfSpanDeg));
  const halfSpan = spec.halfSpanDeg * DEG_TO_RAD;

  for (let px: number = spec.fontPx; px >= spec.minFontPx; px -= 1) {
    const font = cssFont(spec.weight, px);
    const finalPass = px === spec.minFontPx;
    const lineFor = (text: string, radius: number): LabelArcLine => ({
      kind: 'title',
      text,
      font,
      fontPx: px,
      radius,
      centerAngle: Math.PI / 2,
      orientation: 'bottom',
      letterSpacing: spec.letterSpacing,
      halfSpan,
      width: measure(text, font, spec.letterSpacing),
    });

    if (measure(clean, font, spec.letterSpacing) <= singleMax) {
      return [lineFor(clean, spec.singleRadius)];
    }

    const wrapped = wrapTextToLines(
      measureContextFor(measure, font),
      clean,
      (index) => capacities[index] ?? capacities[capacities.length - 1] ?? singleMax,
      spec.radii.length,
      spec.letterSpacing,
    );
    const fits = wrapped.lines.every(
      (line, index) => measure(line, font, spec.letterSpacing) <= (capacities[index] ?? singleMax),
    );
    if ((!wrapped.truncated && fits) || finalPass) {
      const lines = wrapped.lines.length > 0 ? wrapped.lines : ['…'];
      return lines.map((line, index) =>
        lineFor(line, spec.radii[index] ?? spec.radii[spec.radii.length - 1] ?? spec.singleRadius),
      );
    }
  }

  // Unreachable: the minimum font size always returns a line.
  return [];
}

/** Lays out brand, title, artist and footer as curved lines inside the label disc. */
export function layoutLabelText(measure: LabelTextMeasure, input: LabelTextInput): LabelArcLine[] {
  const brand = fitSingleArc(
    'brand',
    input.brand.toUpperCase(),
    LABEL_BRAND_ARC,
    'top',
    'VINYL DECK',
    measure,
  );
  const title = layoutTitle(input.title, measure);
  const artist = fitSingleArc(
    'artist',
    input.artist,
    LABEL_ARTIST_ARC,
    'bottom',
    'Vinyl Deck',
    measure,
  );
  const footer = fitSingleArc(
    'footer',
    input.footer,
    LABEL_FOOTER_ARC,
    'bottom',
    '33 RPM',
    measure,
  );
  return [brand, ...title, artist, footer];
}
