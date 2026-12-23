import { DEFAULT_CFG, STRATEGY_VERSION, type EngineCfg, type RiskSpec, type SymbolRules } from './noar.ts';
import { profile } from '../symbols.ts';

/**
 * Strategy configuration from the Worker's string vars. Invalid values THROW: a risk rule is never silently replaced by a default.
 *  BTCUSD: volatility stop  BTCUSD_SL_ATR_MULT x M5 ATR clamped to BTCUSD_SL_ATR_MIN_PCT .. _MAX_PCT of price; TP1 / TP2 = TP_RR (default 0.5R / 1R).
 */
type Vars = Record<string, string | undefined>;
const num = (v: Vars, k: string, d: number, min = -Infinity): number => {
  const raw = v[k]; if (raw == null || raw.trim() === '') return d;
  const n = Number(raw); if (!Number.isFinite(n) || n < min) throw new Error(`config ${k} invalid: ${raw}`); return n;
};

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
  const prof = profile(symbol), [rr1, rr2] = parseTpRr(v), id = prof.id;
  const costPct = lastPrice > 0 ? (num(v, 'COST_SPREAD', prof.btSpread, 0) + num(v, 'COST_SLIPPAGE', prof.btSlippage, 0)) / lastPrice : 0;
  const mult = num(v, `${id}_SL_ATR_MULT`, 5, 0.1), lo = num(v, `${id}_SL_ATR_MIN_PCT`, 0.3, 0), hi = num(v, `${id}_SL_ATR_MAX_PCT`, 1.5, 0);
  if (lo > hi || hi >= 50) throw new Error(`config ${id}_SL_ATR_MIN_PCT must be <= ${id}_SL_ATR_MAX_PCT < 50`);
  return { risk: { mode: 'atr', mult, minPct: lo, maxPct: hi, rr1, rr2 }, costPct, digits: prof.digits };
}
