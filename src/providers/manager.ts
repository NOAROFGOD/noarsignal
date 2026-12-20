import type { Candle, Timeframe } from '../types.ts';
import { ProviderError, type FetchLike, type MarketProvider } from './types.ts';

export async function withBackoff<T>(fn: () => Promise<T>, opts: { retries: number; baseMs: number; sleep: (ms: number) => Promise<void>; rand?: () => number }): Promise<T> {
  let attempt = 0;
  for (;;) {
    try { return await fn(); }
    catch (e) {
      // Never retry auth/bad-data/rate-limit hammering; only transient unavailability.
      const retryable = e instanceof ProviderError && e.kind === 'unavailable';
      if (!retryable || attempt >= opts.retries) throw e;
      const jitter = (opts.rand ?? Math.random)() * 0.25 + 0.875;
      await opts.sleep(Math.round(opts.baseMs * 2 ** attempt * jitter));
      attempt++;
    }
  }
}

/** Daily budget guard so we never exceed a documented free-tier cap. Resets at UTC midnight. */
export class DailyBudget {
  private day = -1; private used = 0; private cap: number;
  constructor(cap: number) { this.cap = cap; }
  tryConsume(nowTs: number, n = 1): boolean {
    const d = Math.floor(nowTs / 86400);
    if (d !== this.day) { this.day = d; this.used = 0; }
    if (this.used + n > this.cap) return false;
    this.used += n; return true;
  }
  remaining(nowTs: number): number { return Math.floor(nowTs / 86400) === this.day ? this.cap - this.used : this.cap; }
}

export interface ProviderState { cooldownUntil: number; consecutiveFailures: number; lastError?: string; lastOkTs?: number; }

export interface FetchOutcome {
  provider: string; signalEligible: boolean; candles: Candle[]; attempts: Array<{ provider: string; ok: boolean; error?: string }>;
}

export class ProviderManager {
  private providers: MarketProvider[];
  private state = new Map<string, ProviderState>();
  private budgets = new Map<string, DailyBudget>();
  private f: FetchLike;
  private sleep: (ms: number) => Promise<void>;

  constructor(providers: MarketProvider[], f: FetchLike, sleep: (ms: number) => Promise<void>, budgets: Record<string, number> = {}) {
    this.providers = providers; this.f = f; this.sleep = sleep;
    for (const p of providers) this.state.set(p.id, { cooldownUntil: 0, consecutiveFailures: 0 });
    for (const [id, cap] of Object.entries(budgets)) this.budgets.set(id, new DailyBudget(cap));
  }

  health(): Record<string, ProviderState> { return Object.fromEntries(this.state); }

  /** Try providers in order; fail over only on errors that are safe to fail over from. */
  async fetch(symbol: string, tf: Timeframe, count: number, nowTs: number): Promise<FetchOutcome> {
    const attempts: FetchOutcome['attempts'] = [];
    for (const p of this.providers) {
      const st = this.state.get(p.id)!;
      if (nowTs < st.cooldownUntil) { attempts.push({ provider: p.id, ok: false, error: 'cooling down' }); continue; }
      const budget = this.budgets.get(p.id);
      if (budget && !budget.tryConsume(nowTs)) { attempts.push({ provider: p.id, ok: false, error: 'daily budget exhausted' }); continue; }
      try {
        const candles = await withBackoff(() => p.fetchCandles(symbol, tf, count, nowTs, this.f), { retries: 2, baseMs: 500, sleep: this.sleep });
        if (candles.length === 0) throw new ProviderError('bad_data', 'empty result');
        st.consecutiveFailures = 0; st.lastOkTs = nowTs; st.lastError = undefined;
        attempts.push({ provider: p.id, ok: true });
        return { provider: p.id, signalEligible: p.signalEligible, candles, attempts };
      } catch (e) {
        const err = e instanceof ProviderError ? e : new ProviderError('unavailable', 'unexpected');
        st.consecutiveFailures++; st.lastError = err.kind;
        if (err.kind === 'rate_limited') st.cooldownUntil = (Math.floor(nowTs / 60) + 1) * 60 + 1;   // next minute window
        else if (err.kind === 'auth') st.cooldownUntil = nowTs + 3600;
        else st.cooldownUntil = nowTs + Math.min(30 * 2 ** (st.consecutiveFailures - 1), 600);
        attempts.push({ provider: p.id, ok: false, error: err.kind });
      }
    }
    throw new ProviderError('unavailable', 'all providers failed: ' + attempts.map((a) => `${a.provider}:${a.error}`).join(','));
  }
}

export interface Discrepancy { ts: number; mt5Close: number; otherClose: number; diff: number; }

/** Compare overlapping CLOSED candles. Any diff over tolerance must suspend new signals. */
export function compareFeeds(mt5: Candle[], other: Candle[], tolerance: number): { compared: number; discrepancies: Discrepancy[] } {
  const o = new Map(other.filter((c) => c.closed).map((c) => [c.ts, c]));
  let compared = 0; const discrepancies: Discrepancy[] = [];
  for (const m of mt5) {
    if (!m.closed) continue;
    const x = o.get(m.ts); if (!x) continue;
    compared++;
    const diff = Math.abs(m.c - x.c);
    if (diff > tolerance) discrepancies.push({ ts: m.ts, mt5Close: m.c, otherClose: x.c, diff });
  }
  return { compared, discrepancies };
}

export interface OffsetDiscrepancy { ts: number; primaryClose: number; otherClose: number; diff: number; }

/**
 * Cross-check two feeds that quote slightly different instruments (spot vs perpetual, so a steady basis exists).
 * The steady part is removed: each bar's offset is compared with the median offset over all shared bars, and only the
 * newest `recent` shared bars can raise a discrepancy. Fewer than `minShared` shared bars means "cannot judge", never "agree".
 */
export function compareOffsets(primary: Array<{ ts: number; c: number }>, other: Array<{ ts: number; c: number }>, tolerance: number, recent = 3, minShared = 6):
  { compared: number; medianOffset: number | null; discrepancies: OffsetDiscrepancy[] } {
  const o = new Map(other.map((x) => [x.ts, x.c]));
  const pairs = primary.filter((p) => o.has(p.ts)).sort((a, b) => a.ts - b.ts).map((p) => ({ ts: p.ts, p: p.c, o: o.get(p.ts)!, off: p.c - o.get(p.ts)! }));
  if (pairs.length < minShared) return { compared: pairs.length, medianOffset: null, discrepancies: [] };
  const sorted = pairs.map((x) => x.off).sort((a, b) => a - b); const mid = sorted.length >> 1;
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const discrepancies = pairs.slice(-recent).filter((x) => Math.abs(x.off - median) > tolerance).map((x) => ({ ts: x.ts, primaryClose: x.p, otherClose: x.o, diff: x.off - median }));
  return { compared: pairs.length, medianOffset: median, discrepancies };
}

/** Policy: signals require MT5-sourced, fresh, non-conflicting data. External data alone is never enough. */
export function signalsAllowed(input: { hasFreshMt5: boolean; unresolvedDiscrepancies: number }): { allowed: boolean; reason?: string } {
  if (!input.hasFreshMt5) return { allowed: false, reason: 'NO_FRESH_MT5_DATA' };
  if (input.unresolvedDiscrepancies > 0) return { allowed: false, reason: 'FEED_DISCREPANCY' };
  return { allowed: true };
}
