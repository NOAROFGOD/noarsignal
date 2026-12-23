// News Pro: world/politics headlines (Google News RSS), macro trend and company financials (Yahoo). Free, keyless, unofficial sources.
import { NewsError } from './news.ts';
type F = (u: string, i?: RequestInit) => Promise<Response>;
const UA = { headers: { 'user-agent': 'Mozilla/5.0' } };

export const TOPICS: [string, string, string][] = [
  ['politics', 'การเมืองโลก', 'การเมืองโลก OR เลือกตั้ง OR รัฐบาลสหรัฐ'],
  ['conflict', 'สงครามและความขัดแย้ง', 'สงคราม OR คว่ำบาตร OR ความขัดแย้ง'],
  ['economy', 'เศรษฐกิจและธนาคารกลาง', 'เฟด OR ดอกเบี้ย OR เงินเฟ้อ OR เศรษฐกิจโลก'],
  ['trade', 'การค้าและภาษี', 'ภาษีนำเข้า OR สงครามการค้า'],
  ['tech', 'เทคโนโลยีและ AI', 'ปัญญาประดิษฐ์ OR ชิป เทคโนโลยี'],
  ['energy', 'พลังงาน', 'ราคาน้ำมัน OR โอเปก OR พลังงาน'],
  ['thai', 'การเมืองและเศรษฐกิจไทย', 'การเมืองไทย OR เศรษฐกิจไทย'],
];
const MACRO: [string, string][] = [['^GSPC', 'หุ้นสหรัฐ S&P 500'], ['^SET.BK', 'หุ้นไทย SET'], ['^VIX', 'ดัชนีความกลัว VIX'], ['DX-Y.NYB', 'ดอลลาร์ DXY'], ['^TNX', 'บอนด์สหรัฐ 10 ปี (%)'], ['THB=X', 'USD/THB'], ['CL=F', 'น้ำมัน WTI'], ['BTC-USD', 'Bitcoin']];

const decode = (s: string) => s.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&').trim();
export function parseRss(xml: string) {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => {
    const tag = (t: string) => decode(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`).exec(m[1]!)?.[1] ?? '');
    const source = tag('source'), link = tag('link'), time = Math.floor(Date.parse(tag('pubDate')) / 1000) || 0;
    const src = source || tag('News:Source');
    const img = (tag('News:Image') || /<media:(?:thumbnail|content)[^>]*url="([^"]+)"/.exec(m[1]!)?.[1] || '').replace(/&amp;/g, '&').replace(/^http:/, 'https:');
    let url = link.replace(/^http:\/\/www\.bing\.com/, 'https://www.bing.com');
    try { const u = new URL(url); if (u.hostname.endsWith('bing.com')) url = u.searchParams.get('url') || url; } catch { /* keep as is */ }
    return { title: tag('title').replace(` - ${source}`, ''), source: src, link: /^https:\/\//.test(url) ? url : null, time, ...(/^https:\/\//.test(img) ? { image: img } : {}) };
  }).filter((n) => n.title);
}
// Several free feeds, tried in order: Google often refuses requests from Cloudflare. Bing comes first because it carries pictures.
async function headlines(q: string, f: F, now: number, backup = false) {
  const urls = [
    `https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss&setlang=th&cc=TH`,
    `https://news.google.com/rss/search?q=${encodeURIComponent(q + ' when:7d')}&hl=th&gl=TH&ceid=TH:th`,
    ...(backup ? ['https://feeds.bbci.co.uk/thai/rss.xml'] : []),
  ];
  for (const u of urls) {
    try {
      const r = await f(u, UA);
      if (!r.ok) continue;
      const all = parseRss(await r.text()).sort((a, b) => b.time - a.time);
      if (!all.length) continue;
      const day = all.filter((n) => n.time > now - 86400).length;
      return { items: all.slice(0, 8), day, week: all.length, heat: Number((day / (all.length / 7)).toFixed(1)) };
    } catch { /* try the next feed */ }
  }
  throw new NewsError(502, 'ดึงข่าวไม่ได้');
}
async function macro(sym: string, name: string, f: F) {
  const r = await f(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=1y`, UA);
  const j = (await r.json()) as any;
  const c: number[] = (j?.chart?.result?.[0]?.indicators?.quote?.[0]?.close ?? []).filter((x: unknown) => typeof x === 'number');
  if (c.length < 2) throw new NewsError(502, 'ไม่มีข้อมูล');
  const last = c.at(-1)!, chg = (n: number) => (last / c[Math.max(0, c.length - 1 - n)]! - 1) * 100;
  return { name, last, d: chg(1), m: chg(21), y: chg(c.length - 1) };
}
const cache = new Map<string, { at: number; v: unknown }>();
export async function worldBrief(f: F, now = Math.floor(Date.now() / 1000)) {
  const hit = cache.get('w'); if (hit && now - hit.at < 300) return hit.v;
  const [t, m] = await Promise.all([
    Promise.all(TOPICS.map(([id, name, q]) => headlines(q, f, now, id === 'politics' || id === 'thai').then((h) => ({ id, name, ...h })).catch(() => null))),
    Promise.all(MACRO.map(([s, n]) => macro(s, n, f).catch(() => null))),
  ]);
  const v = { at: now, topics: t.filter(Boolean), macro: m.filter(Boolean), missing: t.filter((x) => !x).length + m.filter((x) => !x).length };
  if (!v.topics.length && !v.macro.length) throw new NewsError(502, 'ติดต่อแหล่งข้อมูลไม่ได้');
  if (!v.missing) cache.set('w', { at: now, v });
  return v;
}

const FIELDS = 'TotalRevenue,OperatingRevenue,GrossProfit,OperatingIncome,NetIncome,TotalAssets,CurrentAssets,CashAndCashEquivalents,TotalLiabilitiesNetMinorityInterest,CurrentLiabilities,TotalDebt,StockholdersEquity,OperatingCashFlow,InvestingCashFlow,FinancingCashFlow,CapitalExpenditure,FreeCashFlow'.split(',');
export function parseFinancials(body: any) {
  const years: Record<string, Record<string, number>> = {}; let currency = '';
  for (const s of body?.timeseries?.result ?? []) {
    const type: string = s?.meta?.type?.[0] ?? '';
    for (const p of s?.[type] ?? []) {
      if (typeof p?.reportedValue?.raw !== 'number') continue;
      currency ||= p.currencyCode ?? '';
      (years[p.asOfDate] ??= {})[type.replace(/^annual/, '')] = p.reportedValue.raw;
    }
  }
  return { currency, years: Object.keys(years).sort().slice(-4).map((date) => ({ date, ...years[date] })) };
}
export async function companyReport(symbol: string, f: F, now = Math.floor(Date.now() / 1000)) {
  const url = `https://query1.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/${encodeURIComponent(symbol)}?type=${FIELDS.map((x) => 'annual' + x).join(',')}&period1=${now - 6 * 31557600}&period2=${now}`;
  const [fin, news] = await Promise.all([
    f(url, UA).then(async (r) => (r.ok ? parseFinancials(await r.json()) : null)).catch(() => null),
    headlines(`"${symbol.replace(/\.BK$/, '')}" หุ้น`, f, now).catch(() => null),
  ]);
  return { symbol, fin, news };
}
