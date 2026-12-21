import { DEFAULT_CFG, STRATEGY_VERSION, type EngineCfg, type RiskSpec, type SymbolRules } from './noar.ts';
import { profile, type SymbolId } from '../symbols.ts';

/**
 * Strategy configuration from the Worker's string vars. Invalid values THROW: a risk rule is never silently replaced by a default.
 *  Gold (XAUUSD):   fixed risk in price units. SL_FIXED_DISTANCE = 10.00 (1000 points), TP_RR = 0.5,1 -> TP1 500 points, TP2 1000 points.
 *                   MIN_ROOM_TP1 (default 1): no entry when a strong opposing zone sits closer than TP1 (a trade that must run into supply to reach TP1 is skipped).
 *  BTCUSD / EURUSD: volatility stop  <SYMBOL>_SL_ATR_MULT x M5 ATR clamped to <SYMBOL>_SL_ATR_MIN_PCT .. _MAX_PCT of price, same 0.5R / 1R targets.
 */
type Vars = Record<string, string | undefined>;
const num = (v: Vars, k: string, d: number, min = -Infinity): number => {
  const raw = v[k]; if (raw == null || raw.trim() === '') return d;
  const n = Number(raw); if (!Number.isFinite(n) || n < min) throw new Error(`config ${k} invalid: ${raw}`); return n;
};

/** Gold-only overrides: XAUUSD_<KEY> wins over <KEY> for XAUUSD; other symbols are untouched. */
export function varsFor(symbol: string, v: Vars): Vars {
  if (symbol !== 'XAUUSD') return v;
  const out: Vars = { ...v };
  for (const k of ['TP_RR', 'SL_FIXED_DISTANCE', 'MIN_SCORE', 'CHASE_ATR', 'CT_MIN_ZONE_STRENGTH', 'ZONE_MODE']) if (v['XAUUSD_' + k]) out[k] = v['XAUUSD_' + k];
  return out;
}

export function parseEngineCfg(v: Vars): EngineCfg {
  return { ...DEFAULT_CFG, version: STRATEGY_VERSION, confirmEntry: num(v, 'CONFIRM_ENTRY', 0, 0) > 0, skipBounce: num(v, 'SKIP_BOUNCE', 0, 0) > 0, skipCtReversal: num(v, 'SKIP_CT_REVERSAL', 0, 0) > 0, zoneMode: num(v, 'ZONE_MODE', 0, 0) > 0,
    minScore: num(v, 'MIN_SCORE', DEFAULT_CFG.minScore, 0), zoneCool: Math.floor(num(v, 'COOLDOWN_BARS', DEFAULT_CFG.zoneCool, 0)),
    holdBars: Math.floor(num(v, 'HOLD_BARS', DEFAULT_CFG.holdBars, 1)), ctHoldBars: Math.floor(num(v, 'COUNTER_TREND_MAX_HOLD_BARS', DEFAULT_CFG.ctHoldBars, 1)),
    ctMinZone: num(v, 'CT_MIN_ZONE_STRENGTH', DEFAULT_CFG.ctMinZone, 0), chaseAtr: num(v, 'CHASE_ATR', DEFAULT_CFG.chaseAtr, 0), maxCostR: num(v, 'MAX_COST_R', DEFAULT_CFG.maxCostR, 0) };
}

export function parseTpRr(v: Vars): [number, number] {
  const raw = v.TP_RR; if (!raw || !raw.trim()) return [0.5, 1];
  const p = raw.split(',').map((x) => Number(x.trim()));
  if (p.length < 2 || p.some((x) => !Number.isFinite(x) || x <= 0) || !(p[0] < p[1])) throw new Error(`config TP_RR must be two increasing positive numbers (TP1,TP2): ${raw}`);
  return [p[0], p[1]];
}

/** Risk + cost rules of one symbol. `lastPrice` turns the symbol's spread + slippage (price units) into a fraction of price. */
export function buildRules(symbol: string, v: Vars, lastPrice: number): SymbolRules {
  const prof = profile(symbol), [rr1, rr2] = parseTpRr(v); const id = prof.id as SymbolId;
  const kind: SymbolRules['kind'] = prof.market === 'forex-hours' ? 'fx' : 'crypto';
  const costPct = lastPrice > 0 ? (num(v, 'COST_SPREAD', prof.btSpread, 0) + num(v, 'COST_SLIPPAGE', prof.btSlippage, 0)) / lastPrice : 0;
  let risk: RiskSpec;
  if (id === 'XAUUSD') {
    const sl = num(v, 'SL_FIXED_DISTANCE', 10, 0.01);
    const roomTp1 = num(v, 'MIN_ROOM_TP1', 1, 0);   // room to the next strong opposing zone must be at least this many TP1 distances (1 = TP1 must be reachable; the old rule only asked 0.4)
    risk = { mode: 'points', slDist: sl, tp1Dist: rr1 * sl, tp2Dist: rr2 * sl, minRoom: roomTp1 * rr1 * sl };   // 1 point = 0.01: SL 10.00 = 1000 points, TP1 5.00 = 500, TP2 10.00 = 1000
  } else {
    const mult = num(v, `${id}_SL_ATR_MULT`, 5, 0.1), lo = num(v, `${id}_SL_ATR_MIN_PCT`, id === 'BTCUSD' ? 0.3 : 0.15, 0), hi = num(v, `${id}_SL_ATR_MAX_PCT`, id === 'BTCUSD' ? 1.5 : 0.6, 0);
    if (lo > hi || hi >= 50) throw new Error(`config ${id}_SL_ATR_MIN_PCT must be <= ${id}_SL_ATR_MAX_PCT < 50`);
    risk = { mode: 'atr', mult, minPct: lo, maxPct: hi, rr1, rr2 };
  }
  return { kind, risk, costPct, digits: prof.digits };
}
