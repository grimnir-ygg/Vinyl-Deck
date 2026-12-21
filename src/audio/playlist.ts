export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  if (
    from === to ||
    from < 0 ||
    to < 0 ||
    from >= next.length ||
    to >= next.length ||
    !Number.isInteger(from) ||
    !Number.isInteger(to)
  ) {
    return next;
  }
  const [item] = next.splice(from, 1);
  if (item !== undefined) {
    next.splice(to, 0, item);
  }
  return next;
}

export function nextIndex(current: number, length: number): number {
  if (length <= 0) {
    return -1;
  }
  if (current < 0 || current >= length - 1) {
    return 0;
  }
  return current + 1;
}

export function prevIndex(current: number, length: number): number {
  if (length <= 0) {
    return -1;
  }
  if (current <= 0 || current >= length) {
    return length - 1;
  }
  return current - 1;
}

export class ShuffleBag {
  private readonly length: number;
  private pool: number[] = [];

  constructor(
    length: number,
    private readonly random: () => number = Math.random,
  ) {
    this.length = Math.max(0, Math.floor(length));
  }

  reset(): void {
    this.pool = [];
  }

  next(current = -1): number {
    if (this.length === 0) {
      return -1;
    }
    if (this.pool.length === 0) {
      this.refill(current);
    }
    return this.pool.pop() ?? -1;
  }

  private refill(current: number): void {
    const items = Array.from({ length: this.length }, (_, index) => index);
    for (let i = items.length - 1; i > 0; i -= 1) {
      const raw = this.random();
      const unit = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 0.999999999) : 0;
      const j = Math.floor(unit * (i + 1));
      const tmp = items[i] ?? 0;
      items[i] = items[j] ?? 0;
      items[j] = tmp;
    }
    if (this.length > 1 && items[this.length - 1] === current) {
      const last = this.length - 1;
      const tmp = items[last] ?? 0;
      items[last] = items[0] ?? 0;
      items[0] = tmp;
    }
    this.pool = items;
  }
}
