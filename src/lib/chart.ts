import { NewsError } from './news.ts';
type F = (u: string, i?: RequestInit) => Promise<Response>;
// range -> [Yahoo range (longer than shown, so moving averages have warm-up), interval, bars shown (0 = last session)]
const R: Record<string, [string, string, number]> = { '1d': ['5d', '5m', 0], '5d': ['1mo', '15m', 130], '1mo': ['2y', '1d', 22], '6mo': ['2y', '1d', 126], '1y': ['2y', '1d', 252], '5y': ['10y', '1wk', 260] };
export async function chartData(symbol: string, range: string, f: F) {
  const [yr, iv, n] = R[range] ?? R['6mo']!;
  const res = await f(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=${iv}&range=${yr}&includePrePost=false`, { headers: { 'user-agent': 'Mozilla/5.0' } });
  if (!res.ok) throw new NewsError(502, 'ดึงข้อมูลกราฟไม่ได้');
  const r = ((await res.json()) as any)?.chart?.result?.[0], q = r?.indicators?.quote?.[0], off: number = r?.meta?.gmtoffset ?? 0;
  const bars: number[][] = [];   // [time, open, high, low, close, volume]
  (r?.timestamp ?? []).forEach((t: number, i: number) => {
    const v = [q.open[i], q.high[i], q.low[i], q.close[i]];
    if (v.every((x) => typeof x === 'number')) bars.push([t, ...v, q.volume?.[i] ?? 0]);
  });
  if (!bars.length) throw new NewsError(422, 'ไม่มีข้อมูลกราฟ');
  const day = (t: number) => Math.floor((t + off) / 86400);
  const shown = n || bars.filter((b) => day(b[0]!) === day(bars.at(-1)![0]!)).length;
  return { bars, shown: Math.min(shown, bars.length), offset: off };
}
