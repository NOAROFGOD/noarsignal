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
