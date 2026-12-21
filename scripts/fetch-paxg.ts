// Downloads gold-backed PAXGUSDT M5 bars from Binance (free, no key, years of history) and writes candles.json for optimize-gold.ts.
// Weekend bars are dropped (gold is closed Fri 22:00 UTC - Sun 22:00 UTC, PAXG is not). PAXG sits a few dollars off spot gold: fine for zone / trend logic, not for exact fills.
// Usage: node --experimental-strip-types scripts/fetch-paxg.ts [days=365] [out=candles.json]
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseKlines, BINANCE_SPOT_HOSTS } from '../src/providers/binance.ts';
import { weekendClosed as goldClosed } from '../src/lib/feed-ingest.ts';

type F = (url: string) => Promise<{ status: number; json(): Promise<unknown> }>;
export async function download(days: number, f: F = (u) => fetch(u) as never, now = Math.floor(Date.now() / 1000), pause = 250): Promise<{ ts: number; o: number; h: number; l: number; c: number }[]> {
  const out = new Map<number, { ts: number; o: number; h: number; l: number; c: number }>();
  const end = Math.floor(now / 300) * 300 - 300;
  for (let t = Math.floor((now - days * 86400) / 300) * 300; t < end;) {
    let rows: ReturnType<typeof parseKlines> | null = null, err = '';
    for (const host of Object.values(BINANCE_SPOT_HOSTS)) {
      try { const r = await f(`${host}/api/v3/klines?symbol=PAXGUSDT&interval=5m&startTime=${t * 1000}&limit=1000`); if (r.status >= 400) { err = `HTTP ${r.status} from ${host}`; continue; } rows = parseKlines(await r.json(), 'XAUUSD', 'M5', now); break; } catch (e) { err = String((e as Error).message); }
    }
    if (!rows) throw new Error(`Binance unreachable: ${err} (HTTP 451 = blocked in your country: use a VPN or run this from another network)`);
    if (!rows.length) break;
    for (const c of rows) if (c.closed && !goldClosed(c.ts)) out.set(c.ts, { ts: c.ts, o: c.o, h: c.h, l: c.l, c: c.c });
    const next = rows[rows.length - 1].ts + 300; if (next <= t) break; t = next;
    if (pause) await new Promise((r) => setTimeout(r, pause));
  }
  return [...out.values()].sort((a, b) => a.ts - b.ts);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const days = Number(process.argv[2] ?? 365), file = process.argv[3] ?? 'candles.json';
  const c = await download(days);
  writeFileSync(file, JSON.stringify(c));
  console.log(`${c.length} M5 bars (${(c.length / 288).toFixed(0)} trading days) -> ${file}`);
}
