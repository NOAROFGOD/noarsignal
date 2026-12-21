/** Fixed-window limiter. Per-isolate only: a best-effort first line of defence. */
export class RateLimiter {
  private hits = new Map<string, { n: number; reset: number }>();
  private limit: number;
  private windowMs: number;
  constructor(limit: number, windowMs: number) { this.limit = limit; this.windowMs = windowMs; }
  allow(key: string, now = Date.now()): boolean {
    const e = this.hits.get(key);
    if (!e || now >= e.reset) { this.hits.set(key, { n: 1, reset: now + this.windowMs }); this.gc(now); return true; }
    if (e.n >= this.limit) return false;
    e.n++; return true;
  }
  private gc(now: number) {
    if (this.hits.size < 5000) return;
    for (const [k, v] of this.hits) if (now >= v.reset) this.hits.delete(k);
  }
}
