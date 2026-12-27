/**
 * Text measuring, fitting and curved (arc) rendering helpers shared by the
 * vinyl centre label and callers that need predictable text fitting.
 *
 * All helpers only rely on `measureText`, so they can be unit-tested with a
 * lightweight fake context.
 */

export interface MeasureContext {
  font: string;
  measureText(text: string): { width: number };
}

/** Linear width of `text` including optional tracking between characters. */
export function measureSpacedWidth(ctx: MeasureContext, text: string, letterSpacing = 0): number {
  if (text.length === 0) {
    return 0;
  }
  if (letterSpacing === 0) {
    return ctx.measureText(text).width;
  }
  const chars = [...text];
  let total = 0;
  for (const char of chars) {
    total += ctx.measureText(char).width;
  }
  return total + letterSpacing * Math.max(0, chars.length - 1);
}

function trimTrailingSpaces(text: string): string {
  return text.replace(/\s+$/u, '');
}

function longestPrefix(
  ctx: MeasureContext,
  text: string,
  maxWidth: number,
  letterSpacing: number,
  reserveEllipsis: boolean,
): string {
  const chars = [...text];
  let count = chars.length;
  const width = (length: number): number => {
    const body = trimTrailingSpaces(chars.slice(0, length).join(''));
    const label = reserveEllipsis && body.length > 0 ? `${body}…` : body;
    return measureSpacedWidth(ctx, label, letterSpacing);
  };
  while (count > 0 && width(count) > maxWidth) {
    count -= 1;
  }
  return chars.slice(0, count).join('');
}

/** Shortens `text` with an ellipsis until it fits within `maxWidth`. */
export function fitTextWithEllipsis(
  ctx: MeasureContext,
  text: string,
  maxWidth: number,
  letterSpacing = 0,
): string {
  const clean = trimTrailingSpaces(text.trim());
  if (clean.length === 0) {
    return '';
  }
  if (measureSpacedWidth(ctx, clean, letterSpacing) <= maxWidth) {
    return clean;
  }
  const prefix = trimTrailingSpaces(longestPrefix(ctx, clean, maxWidth, letterSpacing, true));
  if (prefix.length === 0) {
    return '…';
  }
  return `${prefix}…`;
}

export interface WrappedText {
  lines: string[];
  truncated: boolean;
}

export type LineWidth = number | ((lineIndex: number) => number);

/**
 * Word-wraps `text` into at most `maxLines` lines. Each line may have its own
 * width budget. When the text does not fit, the last line is ellipsized.
 * Words wider than a line are broken mid-word.
 */
export function wrapTextToLines(
  ctx: MeasureContext,
  text: string,
  width: LineWidth,
  maxLines: number,
  letterSpacing = 0,
): WrappedText {
  const clean = text.trim().replace(/\s+/gu, ' ');
  if (clean.length === 0 || maxLines <= 0) {
    return { lines: [], truncated: false };
  }
  const widthAt = typeof width === 'function' ? width : (_index: number): number => width;
  const words = clean.split(' ');
  const lines: string[] = [];
  let wi = 0;

  while (wi < words.length && lines.length < maxLines) {
    const limit = widthAt(lines.length);
    let line = '';
    while (wi < words.length) {
      const word = words[wi] ?? '';
      const candidate = line ? `${line} ${word}` : word;
      if (measureSpacedWidth(ctx, candidate, letterSpacing) <= limit) {
        line = candidate;
        wi += 1;
        continue;
      }
      if (line) {
        break;
      }
      // A single word is wider than the line: break it mid-word and keep the
      // remainder as the next "word".
      const prefix = longestPrefix(ctx, word, limit, letterSpacing, false);
      if (prefix.length === 0) {
        // Not even one character fits: skip the word to guarantee progress.
        wi += 1;
        break;
      }
      line = trimTrailingSpaces(prefix);
      const rest = word.slice(prefix.length).trimStart();
      if (rest.length > 0) {
        words[wi] = rest;
      } else {
        wi += 1;
      }
      break;
    }
    if (line.length > 0) {
      lines.push(line);
    }
  }

  const truncated = wi < words.length;
  if (truncated && lines.length > 0) {
    const lastIndex = lines.length - 1;
    const limit = widthAt(lastIndex);
    let last = lines[lastIndex] ?? '';
    if (measureSpacedWidth(ctx, `${last}…`, letterSpacing) > limit) {
      last = trimTrailingSpaces(longestPrefix(ctx, last, limit, letterSpacing, true));
    }
    lines[lastIndex] = `${last}…`;
  }
  return { lines, truncated };
}

/** Horizontal width of text spanning `±halfSpan` on a circle of `radius`. */
export function arcChordWidth(radius: number, halfSpan: number): number {
  return 2 * radius * Math.sin(Math.min(Math.max(halfSpan, 0), Math.PI / 2));
}

export interface ArcTextOptions {
  cx: number;
  cy: number;
  /** Baseline radius. */
  radius: number;
  /** Canvas angle of the arc centre (top = -π/2, bottom = π/2). */
  centerAngle: number;
  /** `top`: upright text arching over the top; `bottom`: upright text along the bottom. */
  orientation: 'top' | 'bottom';
  letterSpacing?: number;
}

/**
 * Draws `text` character by character along a circle. Characters stay upright
 * relative to the arc, so the line keeps a constant distance from the circle
 * and never runs across it. The caller is responsible for setting `ctx.font`
 * and `ctx.fillStyle`.
 */
export function drawArcText(
  ctx: CanvasRenderingContext2D,
  text: string,
  options: ArcTextOptions,
): void {
  const chars = [...text];
  if (chars.length === 0 || options.radius <= 0) {
    return;
  }
  const spacing = options.letterSpacing ?? 0;
  const advances = chars.map((char) => ctx.measureText(char).width + spacing);
  const total = advances.reduce((sum, value) => sum + value, 0) - spacing;
  if (!(total > 0)) {
    return;
  }
  const direction = options.orientation === 'top' ? 1 : -1;
  const totalAngle = total / options.radius;
  let cursor = 0;
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  for (let index = 0; index < chars.length; index += 1) {
    const advance = advances[index] ?? 0;
    const centerDistance = cursor + (advance - spacing) / 2;
    cursor += advance;
    const char = chars[index] ?? ' ';
    if (char === ' ') {
      continue;
    }
    const angle =
      options.centerAngle + direction * (centerDistance / options.radius - totalAngle / 2);
    const x = options.cx + Math.cos(angle) * options.radius;
    const y = options.cy + Math.sin(angle) * options.radius;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(options.orientation === 'top' ? angle + Math.PI / 2 : angle - Math.PI / 2);
    ctx.fillText(char, 0, 0);
    ctx.restore();
  }
  ctx.restore();
}

/** Centered text with manual tracking, used by dial lettering. */
export function drawSpacedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  letterSpacing: number,
  align: 'left' | 'center' | 'right' = 'center',
): void {
  const chars = [...text];
  if (chars.length === 0) {
    return;
  }
  const widths = chars.map((char) => ctx.measureText(char).width);
  const total = widths.reduce((sum, value) => sum + value, 0) + letterSpacing * (chars.length - 1);
  let cursor = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x;
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (let index = 0; index < chars.length; index += 1) {
    const char = chars[index] ?? ' ';
    if (char !== ' ') {
      ctx.fillText(char, cursor, y);
    }
    cursor += (widths[index] ?? 0) + letterSpacing;
  }
  ctx.restore();
}

/** Width of centered/left/right tracked text. */
export function spacedTextWidth(ctx: MeasureContext, text: string, letterSpacing: number): number {
  const chars = [...text];
  if (chars.length === 0) {
    return 0;
  }
  let total = 0;
  for (const char of chars) {
    total += ctx.measureText(char).width;
  }
  return total + letterSpacing * (chars.length - 1);
}
