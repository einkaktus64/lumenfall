/** Simple object pool to avoid GC churn in the hot loop. */
export class Pool<T> {
  private free: T[] = [];
  private active = 0;

  constructor(
    private readonly factory: () => T,
    private readonly reset?: (item: T) => void,
  ) {}

  acquire(): T {
    const item = this.free.pop() ?? this.factory();
    this.reset?.(item);
    this.active++;
    return item;
  }

  release(item: T): void {
    this.active--;
    this.free.push(item);
  }

  get activeCount(): number {
    return this.active;
  }

  get freeCount(): number {
    return this.free.length;
  }
}

/** A fixed-capacity ring of reusable slots (for particles / trails). */
export class SlotRing<T> {
  private items: T[];
  private cursor = 0;

  constructor(capacity: number, factory: () => T) {
    this.items = Array.from({ length: capacity }, factory);
  }

  /** Grab the next slot (overwrites the oldest if saturated). */
  next(): T {
    const item = this.items[this.cursor] as T;
    this.cursor = (this.cursor + 1) % this.items.length;
    return item;
  }

  forEach(fn: (item: T, index: number) => void): void {
    for (let i = 0; i < this.items.length; i++) fn(this.items[i] as T, i);
  }
}