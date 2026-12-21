import { STRATEGY_PREFIX } from '../pipeline.ts';
import type { Env } from '../types.ts';

/**
 * Trade-history statistics straight from SQL: how many trades, how many won, win rate. Same definitions as the analytics page:
 *   WIN  = a take-profit was reached (max_tp >= 1; a later breakeven stop does not undo it)      LOSS = stopped at the original stop
 *   TIMEOUT = held too long with nothing reached (closed as MAX_HOLD)      OPEN = still running, nothing reached yet
 * Win rate = wins / (wins + losses). Origins are never mixed: REAL = LIVE + PAPER, BACKTEST is its own population.
 */
export type OriginFilter = 'REAL' | 'LIVE' | 'PAPER' | 'BACKTEST';
export const ORIGIN_SQL: Record<OriginFilter, string> = { REAL: `('LIVE','PAPER')`, LIVE: `('LIVE')`, PAPER: `('PAPER')`, BACKTEST: `('BACKTEST')` };
export interface Tally { n: number; w: number }
export interface HistRow {
  symbol: string; total: number; resolved: number; wins: number; losses: number; timeouts: number; open: number; winRate: number | null;
  buy: Tally; sell: Tally; withTrend: Tally; counterTrend: Tally;     // n = resolved trades, w = wins
}
export interface HistDay { day: string; total: number; wins: number; losses: number; winRate: number | null }
const RESOLVED = `(max_tp>=1 OR state='SL_HIT')`, WIN = `max_tp>=1`;
const CT = `COALESCE(json_extract(details_json,'$.counterTrend'),0)`;

function shape(r: Record<string, number | string | null>): HistRow {
  const wins = Number(r.wins ?? 0), losses = Number(r.losses ?? 0), resolved = wins + losses, t = (n: string, w: string): Tally => ({ n: Number(r[n] ?? 0), w: Number(r[w] ?? 0) });
  return { symbol: String(r.symbol), total: Number(r.total ?? 0), resolved, wins, losses, timeouts: Number(r.timeouts ?? 0), open: Number(r.open ?? 0), winRate: resolved ? wins / resolved : null,
    buy: t('buy_n', 'buy_w'), sell: t('sell_n', 'sell_w'), withTrend: t('wt_n', 'wt_w'), counterTrend: t('ct_n', 'ct_w') };
}
export function combine(symbol: string, rows: HistRow[]): HistRow {
  const add = (f: (r: HistRow) => number) => rows.reduce((a, r) => a + f(r), 0), tal = (f: (r: HistRow) => Tally): Tally => ({ n: add((r) => f(r).n), w: add((r) => f(r).w) });
  const wins = add((r) => r.wins), losses = add((r) => r.losses), resolved = wins + losses;
  return { symbol, total: add((r) => r.total), resolved, wins, losses, timeouts: add((r) => r.timeouts), open: add((r) => r.open), winRate: resolved ? wins / resolved : null,
    buy: tal((r) => r.buy), sell: tal((r) => r.sell), withTrend: tal((r) => r.withTrend), counterTrend: tal((r) => r.counterTrend) };
}

export async function historySummary(env: Pick<Env, 'DB'>, origin: OriginFilter, symbols: string[], now = Math.floor(Date.now() / 1000)) {
  const dayStart = now - (now % 86400), periods: Array<[string, number]> = [['today', dayStart], ['d7', now - 7 * 86400], ['d30', now - 30 * 86400], ['all', 0]];
  const sym = symbols.map(() => '?').join(',');
  const out: Record<string, HistRow[]> = {};
  for (const [name, since] of periods) {
    const rows = (await env.DB.prepare(
      `SELECT symbol, COUNT(*) AS total,
         SUM(CASE WHEN ${WIN} THEN 1 ELSE 0 END) AS wins,
         SUM(CASE WHEN max_tp=0 AND state='SL_HIT' THEN 1 ELSE 0 END) AS losses,
         SUM(CASE WHEN max_tp=0 AND state IN ('TP3_HIT','INVALIDATED','EXPIRED') AND entry_ts IS NOT NULL THEN 1 ELSE 0 END) AS timeouts,
         SUM(CASE WHEN max_tp=0 AND state IN ('CONFIRMED','ACTIVE') THEN 1 ELSE 0 END) AS open,
         SUM(CASE WHEN direction='BUY' AND ${RESOLVED} THEN 1 ELSE 0 END) AS buy_n, SUM(CASE WHEN direction='BUY' AND ${WIN} THEN 1 ELSE 0 END) AS buy_w,
         SUM(CASE WHEN direction='SELL' AND ${RESOLVED} THEN 1 ELSE 0 END) AS sell_n, SUM(CASE WHEN direction='SELL' AND ${WIN} THEN 1 ELSE 0 END) AS sell_w,
         SUM(CASE WHEN ${CT}=0 AND ${RESOLVED} THEN 1 ELSE 0 END) AS wt_n, SUM(CASE WHEN ${CT}=0 AND ${WIN} THEN 1 ELSE 0 END) AS wt_w,
         SUM(CASE WHEN ${CT}=1 AND ${RESOLVED} THEN 1 ELSE 0 END) AS ct_n, SUM(CASE WHEN ${CT}=1 AND ${WIN} THEN 1 ELSE 0 END) AS ct_w
       FROM signals WHERE origin IN ${ORIGIN_SQL[origin]} AND strategy_version LIKE '${STRATEGY_PREFIX}%' AND created_at>=? AND symbol IN (${sym}) GROUP BY symbol`).bind(since, ...symbols).all<Record<string, number | string | null>>()).results.map(shape);
    const by = new Map(rows.map((r) => [r.symbol, r]));
    const list = symbols.map((s) => by.get(s) ?? shape({ symbol: s }));
    out[name] = [...list, combine('ALL', list)];
  }
  return out;
}

/** Day-by-day trades and win rate (UTC days), newest first. */
export async function historyDaily(env: Pick<Env, 'DB'>, origin: OriginFilter, symbol: string | null, days = 30, now = Math.floor(Date.now() / 1000)): Promise<HistDay[]> {
  const rows = (await env.DB.prepare(
    `SELECT strftime('%Y-%m-%d', created_at, 'unixepoch') AS day, COUNT(*) AS total,
       SUM(CASE WHEN ${WIN} THEN 1 ELSE 0 END) AS wins, SUM(CASE WHEN max_tp=0 AND state='SL_HIT' THEN 1 ELSE 0 END) AS losses
     FROM signals WHERE origin IN ${ORIGIN_SQL[origin]} AND strategy_version LIKE '${STRATEGY_PREFIX}%' AND created_at>=? ${symbol ? 'AND symbol=?' : ''}
     GROUP BY day ORDER BY day DESC LIMIT ?`).bind(...(symbol ? [now - days * 86400, symbol, days + 1] : [now - days * 86400, days + 1])).all<{ day: string; total: number; wins: number; losses: number }>()).results;
  return rows.map((r) => ({ day: r.day, total: r.total, wins: r.wins, losses: r.losses, winRate: r.wins + r.losses ? r.wins / (r.wins + r.losses) : null }));
}

/* ---------- instant replay (like v62): no job, no stored backtest rows ---------- */
export interface ReplayRow { created_at: number; direction: 'BUY' | 'SELL'; state: string; max_tp: number; entry_ts: number | null; ct: boolean }
export function tallyRows(symbol: string, rows: ReplayRow[]): HistRow {
  const isWin = (r: ReplayRow) => r.max_tp >= 1, isLoss = (r: ReplayRow) => r.max_tp === 0 && r.state === 'SL_HIT', res = (r: ReplayRow) => isWin(r) || isLoss(r);
  const t = (f: (r: ReplayRow) => boolean): Tally => ({ n: rows.filter((r) => f(r) && res(r)).length, w: rows.filter((r) => f(r) && isWin(r)).length });
  const wins = rows.filter(isWin).length, losses = rows.filter(isLoss).length;
  return { symbol, total: rows.length, resolved: wins + losses, wins, losses, winRate: wins + losses ? wins / (wins + losses) : null,
    timeouts: rows.filter((r) => r.max_tp === 0 && ['TP3_HIT', 'INVALIDATED', 'EXPIRED'].includes(r.state) && r.entry_ts != null).length, open: rows.filter((r) => r.max_tp === 0 && ['CONFIRMED', 'ACTIVE'].includes(r.state)).length,
    buy: t((r) => r.direction === 'BUY'), sell: t((r) => r.direction === 'SELL'), withTrend: t((r) => !r.ct), counterTrend: t((r) => r.ct) };
}
export function replayPeriods(symbol: string, rows: ReplayRow[], now: number) {
  const dayStart = now - (now % 86400), since: Record<string, number> = { today: dayStart, d7: now - 7 * 86400, d30: now - 30 * 86400, all: 0 };
  const periods = Object.fromEntries(Object.entries(since).map(([k, s]) => [k, tallyRows(symbol, rows.filter((r) => r.created_at >= s))]));
  const days = new Map<string, { total: number; wins: number; losses: number }>();
  for (const r of rows) { const d = new Date(r.created_at * 1000).toISOString().slice(0, 10), x = days.get(d) ?? { total: 0, wins: 0, losses: 0 }; x.total++; if (r.max_tp >= 1) x.wins++; else if (r.state === 'SL_HIT') x.losses++; days.set(d, x); }
  const daily: HistDay[] = [...days].sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, 30).map(([day, x]) => ({ day, ...x, winRate: x.wins + x.losses ? x.wins / (x.wins + x.losses) : null }));
  return { periods, daily };
}
