import type { Candle } from '../src/types.ts';
/** Deterministic synthetic M5 prices with trends, ranges and spikes (seeded). Used by the engine tests only: it says nothing about real markets. */
export function rng(seed: number) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }
export function synth(n: number, opts: { seed?: number; start?: number; vol?: number; t0?: number; symbol?: string } = {}): Candle[] {
  const r = rng(opts.seed ?? 7), out: Candle[] = []; let p = opts.start ?? 3500, drift = 0; const vol = opts.vol ?? 1.2, t0 = opts.t0 ?? Math.floor(Date.UTC(2026, 0, 5) / 1000);
  for (let i = 0; i < n; i++) {
    if (i % 288 === 0) drift = (r() - 0.5) * vol * 0.25;                      // a new "day": trend up / down / flat
    const wave = Math.sin(i / 37) * vol * 0.35, o = p, step = drift + wave * 0.15 + (r() - 0.5) * vol * 2;
    const c = o + step, h = Math.max(o, c) + r() * vol * 0.8, l = Math.min(o, c) - r() * vol * 0.8; p = c;
    out.push({ symbol: opts.symbol ?? 'XAUUSD', tf: 'M5', ts: t0 + i * 300, o: +o.toFixed(2), h: +h.toFixed(2), l: +l.toFixed(2), c: +c.toFixed(2), source: 'test', closed: true });
  }
  return out;
}
