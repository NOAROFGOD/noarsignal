// Gold parameter sweep on your own M5 candles (scripts/fetch-paxg.ts makes candles.json; so does a D1 export).
// The data is cut into 3 chronological folds. A setting only counts when it is profitable in EVERY fold (min PF), not just on average:
// this is what separates a real edge from a lucky stretch. Nothing here changes the live system: it prints the variables to put in wrangler.toml.
// Usage: node --experimental-strip-types scripts/optimize-gold.ts candles.json [quick]
import { readFileSync } from 'node:fs';
import { analyseRange } from '../src/backtest/sim.ts';
import { buildRules, parseEngineCfg } from '../src/engine/config.ts';
import { profile } from '../src/symbols.ts';

const raw = JSON.parse(readFileSync(process.argv[2] ?? 'candles.json', 'utf8'));
const quick = process.argv[3] === 'quick';
const candles = (raw[0]?.results ?? raw).sort((a: any, b: any) => a.ts - b.ts);
const prof = profile('XAUUSD');
const FOLDS = 3, MIN_TRADES = 30;

function stats(trades: any[]) {
  const r: number[] = trades.filter((t) => t.r != null).map((t) => t.r);
  let win = 0, loss = 0, eq = 0, peak = 0, dd = 0;
  for (const x of r) { if (x > 0) win += x; else loss -= x; eq += x; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq); }
  return { n: r.length, wr: r.length ? (r.filter((x) => x > 0).length / r.length) * 100 : 0, pf: loss ? win / loss : win > 0 ? 99 : 0, net: eq, dd };
}
function run(v: Record<string, string>) {
  const cfg = parseEngineCfg(v), rules = buildRules('XAUUSD', v, candles.at(-1).c);
  const p = { symbol: 'XAUUSD', cfg, rules, spread: prof.btSpread, slippage: prof.btSlippage, sessions: null, maxHoldBars: 288 };
  const { trades } = analyseRange(candles, candles[cfg.warm].ts, candles.at(-1).ts, p, [], null, { analysed: 0, noTrade: 0, skippedSession: 0 });
  const t0 = candles[cfg.warm].ts, span = (candles.at(-1).ts - t0) / FOLDS;
  const folds = Array.from({ length: FOLDS }, (_, k) => stats(trades.filter((t) => t.sig.createdAt >= t0 + k * span && t.sig.createdAt < t0 + (k + 1) * span + 1)));
  return { all: stats(trades), folds, minPf: Math.min(...folds.map((f) => (f.n >= MIN_TRADES ? f.pf : 0))) };
}
const grid = (o: Record<string, string[]>) => Object.entries(o).reduce<Record<string, string>[]>((acc, [k, vals]) => acc.flatMap((a) => vals.map((x) => ({ ...a, [k]: x }))), [{}]);
const space = quick
  ? { TP_RR: ['0.5,1', '1,2', '1.5,3'], SL_FIXED_DISTANCE: ['8', '10', '15'], ZONE_MODE: ['0', '1'], CT_MIN_ZONE_STRENGTH: ['35', '101'] }
  : { TP_RR: ['0.5,1', '1,2', '1.5,3'], SL_FIXED_DISTANCE: ['8', '10', '15'], ZONE_MODE: ['0', '1'], CONFIRM_ENTRY: ['0', '1'], SKIP_BOUNCE: ['0', '1'], CT_MIN_ZONE_STRENGTH: ['35', '101'] };   // 101 = counter-trend off
const combos = grid(space), rows: { v: Record<string, string>; all: ReturnType<typeof stats>; folds: ReturnType<typeof stats>[]; minPf: number }[] = [];
for (const v of combos) { rows.push({ v, ...run(v) }); process.stderr.write(`\r${rows.length}/${combos.length}`); }
const show = (x: ReturnType<typeof stats>) => `n=${x.n} WR=${x.wr.toFixed(1)}% PF=${x.pf.toFixed(2)} net=${x.net.toFixed(1)}R DD=${x.dd.toFixed(1)}R`;
console.log(`\n${candles.length} bars, ${FOLDS} folds. Current wrangler.toml gold settings:`);
const cur = run({ XAUUSD_TP_RR: '1,2', ZONE_MODE: '1', CONFIRM_ENTRY: '1', SKIP_BOUNCE: '1', SKIP_CT_REVERSAL: '1', SL_FIXED_DISTANCE: '10', TP_RR: '1,2', CT_MIN_ZONE_STRENGTH: '35' });
console.log(' all   ', show(cur.all)); cur.folds.forEach((f, k) => console.log(` fold ${k + 1}`, show(f)));
const good = rows.filter((r) => r.minPf > 1 && r.all.n >= MIN_TRADES * FOLDS).sort((a, b) => b.minPf - a.minPf);
if (!good.length) console.log('\nNo setting was profitable in every fold with enough trades. That means the entry logic has no stable edge on this data: do NOT trade a "best" row.');
for (const r of good.slice(0, 5)) { console.log('\n', JSON.stringify(r.v), `\n  all   ${show(r.all)}`); r.folds.forEach((f, k) => console.log(`  fold ${k + 1} ${show(f)}`)); console.log(r.minPf >= 1.1 ? '  <- profitable in every fold' : '  <- marginal: PF barely above 1, costs may erase it'); }
