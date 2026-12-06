/** Keep the active asset until a replacement is prepared and its selection saved. */
export class PreparedSlot<T> {
  private attempt = 0;
  private closed = false;
  private active: T | null = null;

  constructor(private readonly disposeAsset: (asset: T) => void) {}

  async replace(prepare: () => Promise<T | null>, commit: () => Promise<void>, activate: (asset: T | null) => void) {
    if (this.closed) return false;
    const attempt = ++this.attempt;
    const current = () => !this.closed && attempt === this.attempt;
    let next: T | null = null;
    try {
      next = await prepare();
      if (!current()) return false;
      await commit();
      if (!current()) return false;
      activate(next);
      if (this.active) this.disposeAsset(this.active);
      this.active = next;
      next = null;
      return true;
    } finally {
      if (next) this.disposeAsset(next);
    }
  }

  invalidate() { this.attempt++; }

  dispose() {
    this.closed = true;
    this.invalidate();
    if (this.active) this.disposeAsset(this.active);
    this.active = null;
  }
}
