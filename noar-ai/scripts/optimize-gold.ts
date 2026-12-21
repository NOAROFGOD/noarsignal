// Gold parameter sweep on your own M5 candles. Picks on the first 70% of the data, then checks on the last 30% it never saw.
// Usage: node --experimental-strip-types scripts/optimize-gold.ts candles.json
import { readFileSync } from 'node:fs';
import { analyseRange } from '../src/backtest/sim.ts';
import { buildRules, parseEngineCfg } from '../src/engine/config.ts';
import { profile } from '../src/symbols.ts';

const raw = JSON.parse(readFileSync(process.argv[2] ?? 'candles.json', 'utf8'));
const candles = (raw[0]?.results ?? raw).sort((a: any, b: any) => a.ts - b.ts);
const prof = profile('XAUUSD');

function stats(trades: any[]) {
  const r: number[] = trades.filter((t) => t.r != null).map((t) => t.r);
  let win = 0, loss = 0, eq = 0, peak = 0, dd = 0;
  for (const x of r) { if (x > 0) win += x; else loss -= x; eq += x; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq); }
  return { n: r.length, wr: r.length ? (r.filter((x) => x > 0).length / r.length) * 100 : 0, pf: loss ? win / loss : 0, net: eq, dd };
}
function run(v: Record<string, string>) {
  const cfg = parseEngineCfg(v), rules = buildRules('XAUUSD', v, candles.at(-1).c);
  const p = { symbol: 'XAUUSD', cfg, rules, spread: prof.btSpread, slippage: prof.btSlippage, sessions: null, maxHoldBars: 288 };
  const { trades } = analyseRange(candles, candles[cfg.warm].ts, candles.at(-1).ts, p, [], null, { analysed: 0, noTrade: 0, skippedSession: 0 });
  const cut = candles[Math.floor(candles.length * 0.7)].ts;
  return { train: stats(trades.filter((t) => t.sig.createdAt < cut)), test: stats(trades.filter((t) => t.sig.createdAt >= cut)) };
}
const rows: any[] = [];
for (const tp of ['0.5,1', '0.8,1.6', '1,2', '1.5,3', '2,4'])
  for (const sl of ['6', '10', '15'])
    for (const score of ['40', '55', '70'])
      for (const ct of ['35', '101']) {   // 101 = counter-trend trades off
        const v = { TP_RR: tp, SL_FIXED_DISTANCE: sl, MIN_SCORE: score, CT_MIN_ZONE_STRENGTH: ct };
        rows.push({ v, ...run(v) });
        process.stderr.write(`\r${rows.length}/90`);
      }
const show = (x: any) => `n=${x.n} WR=${x.wr.toFixed(1)}% PF=${x.pf.toFixed(2)} net=${x.net.toFixed(1)}R DD=${x.dd.toFixed(1)}R`;
const good = rows.filter((r) => r.train.n >= 100 && r.train.pf > 1).sort((a, b) => b.train.net / (b.train.dd || 1) - a.train.net / (a.train.dd || 1));
console.log(`\n${candles.length} bars. Old settings:`);
const cur = rows.find((r) => r.v.TP_RR === '0.5,1' && r.v.SL_FIXED_DISTANCE === '10' && r.v.MIN_SCORE === '40' && r.v.CT_MIN_ZONE_STRENGTH === '35');
console.log(' train', show(cur.train), '\n test ', show(cur.test));
const next = run({ ZONE_MODE: '1' });
console.log('New gold settings:\n train', show(next.train), '\n test ', show(next.test));
if (!good.length) console.log('No setting had PF > 1 with 100+ trades: the entry logic itself needs work.');
for (const r of good.slice(0, 5)) console.log('\n', JSON.stringify(r.v), '\n  train', show(r.train), '\n  test ', show(r.test), r.test.pf > 1.1 && r.test.n >= 40 ? ' <- holds up' : ' <- do not use');
