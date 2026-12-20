/**
 * News page maths: indicators, a bias score and a probability model for ANY instrument Yahoo has daily bars for
 * (forex pairs, stocks, crypto, commodities, indices). Pure functions, no I/O, deterministic (seeded PRNG), so every number is testable.
 *
 * The probabilities are MODEL OUTPUT, not predictions of fact: filtered historical simulation (EWMA volatility, bootstrap of the
 * instrument's own standardised returns, drift shrunk hard towards zero). They describe "what the last ~2 years of behaviour implies",
 * and say nothing about news that has not happened yet.
 */
export interface Bar { t: number; o: number; h: number; l: number; c: number; v?: number }

const avg = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
const std = (a: number[]) => { if (a.length < 2) return 0; const m = avg(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
export const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;

// ---------- indicators ----------
export function sma(a: number[], n: number): number | null { return a.length < n ? null : avg(a.slice(-n)); }

export function smaSeries(a: number[], n: number): (number | null)[] {
  const out: (number | null)[] = []; let sum = 0;
  for (let i = 0; i < a.length; i++) { sum += a[i]; if (i >= n) sum -= a[i - n]; out.push(i >= n - 1 ? sum / n : null); }
  return out;
}

export function emaSeries(a: number[], n: number): number[] {
  const k = 2 / (n + 1); const out: number[] = [];
  for (let i = 0; i < a.length; i++) out.push(i === 0 ? a[0] : a[i] * k + out[i - 1] * (1 - k));
  return out;
}

/** Wilder RSI. */
export function rsi(c: number[], n = 14): number | null {
  if (c.length < n + 1) return null;
  let g = 0, l = 0;
  for (let i = 1; i <= n; i++) { const d = c[i] - c[i - 1]; if (d >= 0) g += d; else l -= d; }
  g /= n; l /= n;
  for (let i = n + 1; i < c.length; i++) { const d = c[i] - c[i - 1]; g = (g * (n - 1) + Math.max(d, 0)) / n; l = (l * (n - 1) + Math.max(-d, 0)) / n; }
  return l === 0 ? (g === 0 ? 50 : 100) : 100 - 100 / (1 + g / l);
}

export function atr(b: Bar[], n = 14): number | null {
  if (b.length < n + 1) return null;
  const tr = (i: number) => Math.max(b[i].h - b[i].l, Math.abs(b[i].h - b[i - 1].c), Math.abs(b[i].l - b[i - 1].c));
  let a = 0; for (let i = 1; i <= n; i++) a += tr(i); a /= n;
  for (let i = n + 1; i < b.length; i++) a = (a * (n - 1) + tr(i)) / n;
  return a;
}

export function macd(c: number[]): { macd: number; signal: number; hist: number } | null {
  if (c.length < 35) return null;
  const e12 = emaSeries(c, 12), e26 = emaSeries(c, 26); const line = c.map((_, i) => e12[i] - e26[i]);
  const sig = emaSeries(line, 9); const i = c.length - 1;
  return { macd: line[i], signal: sig[i], hist: line[i] - sig[i] };
}

export function bollinger(c: number[], n = 20, k = 2): { mid: number; upper: number; lower: number; pctB: number } | null {
  if (c.length < n) return null;
  const w = c.slice(-n), mid = avg(w), sd = std(w), upper = mid + k * sd, lower = mid - k * sd;
  return { mid, upper, lower, pctB: upper === lower ? 0.5 : (c[c.length - 1] - lower) / (upper - lower) };
}

export const logReturns = (c: number[]): number[] => { const r: number[] = []; for (let i = 1; i < c.length; i++) if (c[i] > 0 && c[i - 1] > 0) r.push(Math.log(c[i] / c[i - 1])); return r; };

export function maxDrawdown(c: number[]): number {
  let peak = c[0] ?? 0, mdd = 0;
  for (const x of c) { if (x > peak) peak = x; if (peak > 0) mdd = Math.min(mdd, x / peak - 1); }
  return mdd;
}

/** Fractal swing highs/lows (k bars each side) -> nearest levels around the current price. */
export function swingLevels(b: Bar[], price: number, k = 5): { supports: number[]; resistances: number[] } {
  const hi: number[] = [], lo: number[] = [];
  for (let i = k; i < b.length - k; i++) {
    let isH = true, isL = true;
    for (let j = 1; j <= k; j++) { if (b[i].h <= b[i - j].h || b[i].h <= b[i + j].h) isH = false; if (b[i].l >= b[i - j].l || b[i].l >= b[i + j].l) isL = false; }
    if (isH) hi.push(b[i].h); if (isL) lo.push(b[i].l);
  }
  const tol = price * 0.002; const dedupe = (a: number[]) => { const out: number[] = []; for (const x of a) if (!out.some((y) => Math.abs(y - x) < tol)) out.push(x); return out; };
  return {
    supports: dedupe(lo.filter((x) => x < price).sort((a, b2) => b2 - a)).slice(0, 3),
    resistances: dedupe(hi.filter((x) => x > price).sort((a, b2) => a - b2)).slice(0, 3),
  };
}

// ---------- volatility ----------
const LAMBDA = 0.94;
/** RiskMetrics EWMA. cond[i] = sigma used to scale r[i] (known BEFORE r[i]); next = forecast for the bar after the last. */
export function ewma(r: number[]): { cond: number[]; next: number } {
  const seed = std(r.slice(0, Math.min(20, r.length))) || std(r) || 1e-6; let v = seed ** 2; const cond: number[] = [];
  for (const x of r) { cond.push(Math.sqrt(v)); v = LAMBDA * v + (1 - LAMBDA) * x * x; }
  return { cond, next: Math.sqrt(v) };
}

// ---------- seeded PRNG ----------
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export const hashSeed = (s: string): number => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };

// ---------- probability model ----------
export const HORIZONS = [1, 5, 21] as const;   // trading days
export interface HorizonResult {
  days: number;
  sigmaPct: number;                 // 1-sigma move over the horizon, %
  pUp: number;                      // P(close after h > close now)
  pBigUp: number; pBigDown: number; // P(move >= +0.5 sigma) / P(move <= -0.5 sigma)
  pTouchUp: number; pTouchDown: number;   // P(the path touches +1 sigma / -1 sigma at any point within h)
  expectedReturnPct: number;
  pct: { p5: number; p25: number; p50: number; p75: number; p95: number };   // price percentiles
}
export interface ModelResult { horizons: HorizonResult[]; sigmaDailyPct: number; driftDailyPct: number; paths: number; sample: number }

export function simulate(closes: number[], opts: { paths?: number; seed?: number; maxReturns?: number } = {}): ModelResult | null {
  const r = logReturns(closes).slice(-(opts.maxReturns ?? 500));
  if (r.length < 60) return null;
  const { cond, next } = ewma(r);
  const z: number[] = []; for (let i = 20; i < r.length; i++) if (cond[i] > 0) z.push(r[i] / cond[i]);   // skip the EWMA warm-up
  if (z.length < 40) return null;
  const zm = avg(z), zs = std(z) || 1; const zn = z.map((x) => (x - zm) / zs);   // zero mean, unit variance, fat tails kept
  const sigmaLong = std(r); const sigma = 0.7 * next + 0.3 * sigmaLong;
  const mu = clamp(0.25 * avg(r), -0.15 * sigma, 0.15 * sigma);   // drift shrunk hard: past drift is a poor forecast
  const P = opts.paths ?? 2000, maxH = HORIZONS[HORIZONS.length - 1], rnd = mulberry32(opts.seed ?? 1);
  const p0 = closes[closes.length - 1];
  const fin: number[][] = HORIZONS.map(() => new Array(P)); const touchUp = HORIZONS.map(() => 0), touchDn = HORIZONS.map(() => 0);
  const bigUp = HORIZONS.map(() => 0), bigDn = HORIZONS.map(() => 0), up = HORIZONS.map(() => 0);
  const sigH = HORIZONS.map((h) => sigma * Math.sqrt(h));
  for (let p = 0; p < P; p++) {
    let cum = 0, mx = -Infinity, mn = Infinity, hi = 0;
    for (let d = 1; d <= maxH; d++) {
      cum += mu + sigma * zn[(rnd() * zn.length) | 0];
      if (cum > mx) mx = cum; if (cum < mn) mn = cum;
      if (d === HORIZONS[hi]) {
        fin[hi][p] = cum; if (cum > 0) up[hi]++;
        if (cum >= 0.5 * sigH[hi]) bigUp[hi]++; if (cum <= -0.5 * sigH[hi]) bigDn[hi]++;
        if (mx >= sigH[hi]) touchUp[hi]++; if (mn <= -sigH[hi]) touchDn[hi]++;
        hi++;
      }
    }
  }
  const horizons: HorizonResult[] = HORIZONS.map((h, i) => {
    const s = fin[i].slice().sort((a, b) => a - b); const q = (x: number) => p0 * Math.exp(s[Math.min(P - 1, Math.floor(x * P))]);
    return { days: h, sigmaPct: round(sigH[i] * 100, 3), pUp: up[i] / P, pBigUp: bigUp[i] / P, pBigDown: bigDn[i] / P, pTouchUp: touchUp[i] / P, pTouchDown: touchDn[i] / P,
      expectedReturnPct: round((fin[i].reduce((a, x) => a + Math.exp(x), 0) / P - 1) * 100, 3),
      pct: { p5: q(0.05), p25: q(0.25), p50: q(0.5), p75: q(0.75), p95: q(0.95) } };
  });
  return { horizons, sigmaDailyPct: round(sigma * 100, 4), driftDailyPct: round(mu * 100, 4), paths: P, sample: r.length };
}

/** What actually happened in this instrument's own history: share of h-day windows that ended higher, overall and when the trend state matched today's (close vs SMA50). */
export interface Empirical { days: number; n: number; freqUp: number | null; nSame: number; freqUpSameTrend: number | null; effectiveN: number }
export function empirical(closes: number[]): Empirical[] {
  const s50 = smaSeries(closes, 50); const last = closes.length - 1; const nowAbove = s50[last] != null ? closes[last] > (s50[last] as number) : null;
  return HORIZONS.map((h) => {
    let n = 0, up = 0, nS = 0, upS = 0;
    for (let t = 49; t + h < closes.length; t++) {
      const w = closes[t + h] > closes[t]; n++; if (w) up++;
      if (nowAbove !== null && s50[t] != null && (closes[t] > (s50[t] as number)) === nowAbove) { nS++; if (w) upS++; }
    }
    return { days: h, n, freqUp: n ? up / n : null, nSame: nS, freqUpSameTrend: nS ? upS / nS : null, effectiveN: Math.floor(n / h) };   // overlapping windows: only n/h are independent
  });
}

// ---------- bias score ----------
export interface Factor { key: string; label: string; value: string; score: number }   // score in [-1, 1]
export interface Technicals {
  price: number; sma20: number | null; sma50: number | null; sma200: number | null; ema12: number | null; ema26: number | null;
  rsi14: number | null; macd: { macd: number; signal: number; hist: number } | null; atr14: number | null; atrPct: number | null;
  bollinger: ReturnType<typeof bollinger>; roc21: number | null; roc63: number | null; roc126: number | null;
  vol20Annual: number | null; vol60Annual: number | null; maxDrawdown1y: number; high52: number; low52: number; posIn52: number;
  volumeRatio: number | null; supports: number[]; resistances: number[];
}

export function technicals(b: Bar[]): Technicals {
  const c = b.map((x) => x.c), price = c[c.length - 1];
  const roc = (n: number) => (c.length > n ? (price / c[c.length - 1 - n] - 1) * 100 : null);
  const r = logReturns(c), ann = (n: number) => (r.length >= n ? std(r.slice(-n)) * Math.sqrt(252) * 100 : null);
  const yr = b.slice(-252), high52 = Math.max(...yr.map((x) => x.h)), low52 = Math.min(...yr.map((x) => x.l));
  const a = atr(b, 14); const vols = b.slice(-21, -1).map((x) => x.v ?? 0); const vAvg = vols.length ? avg(vols) : 0; const lv = b[b.length - 1].v;
  const e12 = emaSeries(c, 12), e26 = emaSeries(c, 26);
  return { price, sma20: sma(c, 20), sma50: sma(c, 50), sma200: sma(c, 200), ema12: c.length >= 12 ? e12[e12.length - 1] : null, ema26: c.length >= 26 ? e26[e26.length - 1] : null,
    rsi14: rsi(c, 14), macd: macd(c), atr14: a, atrPct: a == null ? null : (a / price) * 100, bollinger: bollinger(c), roc21: roc(21), roc63: roc(63), roc126: roc(126),
    vol20Annual: ann(20), vol60Annual: ann(60), maxDrawdown1y: maxDrawdown(yr.map((x) => x.c)) * 100, high52, low52, posIn52: high52 === low52 ? 0.5 : (price - low52) / (high52 - low52),
    volumeRatio: vAvg > 0 && lv ? lv / vAvg : null, ...swingLevels(b.slice(-260), price) };
}

export function biasFactors(t: Technicals): Factor[] {
  const f: Factor[] = []; const p = t.price;
  const side = (key: string, label: string, ma: number | null) => { if (ma == null) return; const d = (p / ma - 1) * 100; f.push({ key, label, value: `${d >= 0 ? '+' : ''}${d.toFixed(2)}%`, score: clamp(d / 3, -1, 1) }); };
  side('sma20', 'ราคา vs SMA20', t.sma20); side('sma50', 'ราคา vs SMA50', t.sma50); side('sma200', 'ราคา vs SMA200', t.sma200);
  if (t.sma50 != null && t.sma200 != null) f.push({ key: 'cross', label: 'SMA50 vs SMA200', value: t.sma50 > t.sma200 ? 'Golden zone' : 'Death zone', score: t.sma50 > t.sma200 ? 0.6 : -0.6 });
  if (t.macd) { const rel = t.atr14 ? t.macd.hist / t.atr14 : 0; f.push({ key: 'macd', label: 'MACD histogram', value: t.macd.hist >= 0 ? 'บวก' : 'ลบ', score: clamp(rel * 4, -1, 1) }); }
  if (t.roc21 != null) f.push({ key: 'roc21', label: 'โมเมนตัม 1 เดือน', value: `${t.roc21 >= 0 ? '+' : ''}${t.roc21.toFixed(2)}%`, score: clamp(t.roc21 / (Math.max(t.vol20Annual ?? 20, 1) / Math.sqrt(12)), -1, 1) });
  if (t.rsi14 != null) {   // trend-following in the middle, mean-reversion at the extremes
    const v = t.rsi14, s = v >= 70 ? -(v - 70) / 15 : v <= 30 ? (30 - v) / 15 : (v - 50) / 25;
    f.push({ key: 'rsi', label: 'RSI(14)', value: v.toFixed(1) + (v >= 70 ? ' · ซื้อมากเกิน' : v <= 30 ? ' · ขายมากเกิน' : ''), score: clamp(s, -1, 1) });
  }
  return f;
}

export function biasScore(f: Factor[]): { score: number; label: 'BULLISH' | 'BEARISH' | 'NEUTRAL' } {
  if (!f.length) return { score: 0, label: 'NEUTRAL' };
  const score = Math.round(avg(f.map((x) => x.score)) * 100);
  return { score, label: score >= 30 ? 'BULLISH' : score <= -30 ? 'BEARISH' : 'NEUTRAL' };
}

// ---------- headline sentiment (rough English lexicon; flagged as such in the UI) ----------
const POS = ['surge', 'surges', 'rally', 'rallies', 'gain', 'gains', 'jump', 'jumps', 'soar', 'soars', 'rise', 'rises', 'rises', 'record high', 'beat', 'beats', 'upgrade', 'upgrades', 'strong', 'strengthens', 'bullish', 'boost', 'recover', 'recovers', 'optimism', 'growth', 'profit', 'outperform', 'climb', 'climbs'];
const NEG = ['plunge', 'plunges', 'fall', 'falls', 'drop', 'drops', 'slump', 'slumps', 'tumble', 'tumbles', 'sink', 'sinks', 'crash', 'loss', 'losses', 'miss', 'misses', 'downgrade', 'downgrades', 'weak', 'weakens', 'bearish', 'fear', 'fears', 'risk', 'recession', 'inflation', 'lawsuit', 'probe', 'cut', 'cuts', 'decline', 'declines', 'selloff', 'sell-off', 'warning', 'warns'];
export function headlineSentiment(title: string): number {
  const t = ` ${title.toLowerCase()} `; let s = 0;
  for (const w of POS) if (t.includes(` ${w} `) || t.includes(` ${w},`) || t.includes(` ${w}:`)) s++;
  for (const w of NEG) if (t.includes(` ${w} `) || t.includes(` ${w},`) || t.includes(` ${w}:`)) s--;
  return clamp(s, -2, 2);
}
