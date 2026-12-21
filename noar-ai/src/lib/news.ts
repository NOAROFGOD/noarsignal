import type { FetchLike } from '../providers/types.ts';
import { HORIZONS, biasFactors, biasScore, empirical, hashSeed, headlineSentiment, round, simulate, technicals, type Bar, type Empirical, type Factor, type ModelResult, type Technicals } from './news-math.ts';

/**
 * News page backend: look up ANY instrument Yahoo Finance knows (forex pairs, stocks, crypto, commodities, indices),
 * and return a deep read: technicals, bias score, headlines with a rough sentiment, and a probability model.
 * Data source: Yahoo's unofficial public endpoints (free, no key, no SLA), same family as providers/yahoo.ts.
 */
export class NewsError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }

const UA = { 'user-agent': 'Mozilla/5.0 (compatible; noar-ai)', accept: 'application/json' };
const CCY = new Set(['USD', 'EUR', 'GBP', 'JPY', 'CHF', 'AUD', 'NZD', 'CAD', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'HUF', 'TRY', 'ZAR', 'MXN', 'CNH', 'CNY', 'HKD', 'SGD', 'THB', 'INR', 'KRW', 'BRL', 'ILS', 'XAU', 'XAG', 'XPT', 'XPD']);
const CRYPTO = new Set(['BTC', 'ETH', 'SOL', 'XRP', 'BNB', 'DOGE', 'ADA', 'LTC', 'DOT', 'AVAX', 'LINK', 'TRX', 'MATIC']);
export const SYMBOL_RE = /^[A-Z0-9.^=\-]{1,20}$/;

/** "eur/usd", "EURUSD", "xauusd", "btcusd" -> the Yahoo ticker. Anything else is returned upper-cased (a ticker such as AAPL) or null if it cannot be one. */
export function normalizeQuery(q: string): string | null {
  const raw = q.trim().toUpperCase().replace(/\s+/g, ''); if (!raw) return null;
  const flat = raw.replace(/[/_]/g, '');
  if (/^[A-Z]{6}$/.test(flat) && CCY.has(flat.slice(0, 3)) && CCY.has(flat.slice(3))) return flat + '=X';
  const m = /^([A-Z]{3,5})-?USD$/.exec(flat); if (m && CRYPTO.has(m[1])) return `${m[1]}-USD`;
  return SYMBOL_RE.test(raw) ? raw : null;
}

export interface Suggestion { symbol: string; name: string; type: string; exchange: string }
export interface Headline { title: string; publisher: string; link: string | null; time: number | null; sentiment: number }

const TYPES = new Set(['EQUITY', 'ETF', 'CURRENCY', 'CRYPTOCURRENCY', 'FUTURE', 'INDEX']);
const safeLink = (u: unknown): string | null => { if (typeof u !== 'string') return null; try { const x = new URL(u); return x.protocol === 'https:' ? x.toString() : null; } catch { return null; } };
const str = (v: unknown, n = 200) => (typeof v === 'string' ? v.slice(0, n) : '');

async function getJson(url: string, f: FetchLike): Promise<unknown> {
  let res; try { res = await f(url, { headers: UA }); } catch { throw new NewsError(502, 'ติดต่อแหล่งข้อมูลไม่ได้ ลองใหม่อีกครั้ง'); }
  if (res.status === 404) throw new NewsError(404, 'ไม่พบสัญลักษณ์นี้');
  if (res.status === 429) throw new NewsError(503, 'แหล่งข้อมูลจำกัดความถี่ชั่วคราว ลองใหม่ในอีกสักครู่');
  if (res.status >= 400) throw new NewsError(502, `แหล่งข้อมูลตอบกลับผิดปกติ (HTTP ${res.status})`);
  try { return await res.json(); } catch { throw new NewsError(502, 'ข้อมูลจากแหล่งข้อมูลอ่านไม่ได้'); }
}

export function parseSearch(body: unknown): { quotes: Suggestion[]; news: Headline[] } {
  const b = body as { quotes?: unknown[]; news?: unknown[] } | null;
  const quotes: Suggestion[] = [];
  for (const q of Array.isArray(b?.quotes) ? b!.quotes! : []) {
    const o = q as Record<string, unknown>; const symbol = str(o.symbol, 24).toUpperCase(); const type = str(o.quoteType, 20);
    if (!SYMBOL_RE.test(symbol) || !TYPES.has(type)) continue;
    quotes.push({ symbol, name: str(o.longname) || str(o.shortname) || symbol, type, exchange: str(o.exchDisp, 30) });
  }
  const news: Headline[] = [];
  for (const n of Array.isArray(b?.news) ? b!.news! : []) {
    const o = n as Record<string, unknown>; const title = str(o.title, 220); if (!title) continue;
    news.push({ title, publisher: str(o.publisher, 60), link: safeLink(o.link), time: typeof o.providerPublishTime === 'number' ? o.providerPublishTime : null, sentiment: headlineSentiment(title) });
  }
  return { quotes, news };
}

export async function searchNews(q: string, f: FetchLike): Promise<{ query: string; direct: string | null; quotes: Suggestion[]; news: Headline[] }> {
  const query = q.trim().slice(0, 40); if (!query) throw new NewsError(422, 'พิมพ์ชื่อหรือสัญลักษณ์ก่อน');
  const direct = normalizeQuery(query);
  const body = await getJson(`https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(direct && direct.includes('=X') ? direct : query)}&quotesCount=8&newsCount=6&lang=en-US`, f);
  const r = parseSearch(body);
  if (direct && !r.quotes.some((x) => x.symbol === direct) && (direct.endsWith('=X') || direct.endsWith('-USD'))) r.quotes.unshift({ symbol: direct, name: direct.replace('=X', '').replace(/^(.{3})(.{3})$/, '$1/$2'), type: direct.endsWith('=X') ? 'CURRENCY' : 'CRYPTOCURRENCY', exchange: '' });
  return { query, direct, ...r };
}

// ---------- chart ----------
interface Meta { symbol: string; name: string; type: string; exchange: string; currency: string; price: number | null; prevClose: number | null }
export function parseDaily(body: unknown): { meta: Meta; bars: Bar[] } {
  const chart = (body as { chart?: { result?: unknown[]; error?: { code?: string } | null } } | null)?.chart;
  if (!chart) throw new NewsError(502, 'ข้อมูลไม่ครบ');
  if (chart.error) throw new NewsError(/not found/i.test(String(chart.error.code)) ? 404 : 502, /not found/i.test(String(chart.error.code)) ? 'ไม่พบสัญลักษณ์นี้' : 'แหล่งข้อมูลตอบกลับผิดปกติ');
  const res = chart.result?.[0] as { meta?: Record<string, unknown>; timestamp?: unknown; indicators?: { quote?: Array<Record<string, unknown>> } } | undefined;
  const q = res?.indicators?.quote?.[0];
  if (!res || !Array.isArray(res.timestamp) || !q) throw new NewsError(502, 'ไม่มีข้อมูลราคา');
  const ts = res.timestamp as unknown[]; const col = (k: string) => (Array.isArray(q[k]) ? (q[k] as unknown[]) : []);
  const [O, H, L, C, V] = [col('open'), col('high'), col('low'), col('close'), col('volume')];
  const bars: Bar[] = [];
  for (let i = 0; i < ts.length; i++) {
    const t = ts[i], o = O[i], h = H[i], l = L[i], c = C[i];
    if (typeof t !== 'number' || [o, h, l, c].some((x) => typeof x !== 'number' || !Number.isFinite(x) || (x as number) <= 0)) continue;
    const [oo, hh, ll, cc] = [o, h, l, c] as number[]; if (hh < ll || hh < Math.max(oo, cc) - 1e-9 * hh || ll > Math.min(oo, cc) + 1e-9 * ll) continue;   // glitch bar: dropped, never repaired
    const v = V[i]; bars.push({ t, o: oo, h: hh, l: ll, c: cc, v: typeof v === 'number' && v > 0 ? v : undefined });
  }
  const m = res.meta ?? {};
  return { bars: bars.sort((a, b) => a.t - b.t), meta: { symbol: str(m.symbol, 24), name: str(m.longName) || str(m.shortName) || str(m.symbol, 24), type: str(m.instrumentType, 20), exchange: str(m.fullExchangeName, 40) || str(m.exchangeName, 30), currency: str(m.currency, 8),
    price: typeof m.regularMarketPrice === 'number' ? m.regularMarketPrice : null, prevClose: typeof m.chartPreviousClose === 'number' ? m.chartPreviousClose : null } };
}

export const digitsFor = (price: number, type: string): number => (type === 'CURRENCY' ? (price < 20 ? 5 : 3) : type === 'CRYPTOCURRENCY' ? (price < 1 ? 6 : price < 100 ? 4 : 2) : price < 1 ? 4 : 2);

// ---------- report ----------
export interface NewsReport {
  symbol: string; name: string; type: string; exchange: string; currency: string; digits: number; asOf: number; generatedAt: number;
  price: number; prevClose: number | null; changePct: number | null; bars: number;
  series: { t: number[]; c: number[] };
  technicals: Technicals; bias: { score: number; label: string; factors: Factor[] };
  model: ModelResult | null; empirical: Empirical[]; edge: { horizon: number; pUp: number; label: string; confidence: 'LOW' | 'MEDIUM' } | null;
  news: Headline[]; newsSentiment: { avg: number | null; n: number; label: string };
  summary: string[]; warnings: string[];
}

const pc = (x: number) => (x * 100).toFixed(0) + '%';
const sg = (x: number | null, d = 2) => (x == null ? '—' : `${x >= 0 ? '+' : ''}${x.toFixed(d)}%`);

export function buildReport(symbolIn: string, meta: Meta, bars: Bar[], news: Headline[], nowTs: number): NewsReport {
  if (bars.length < 60) throw new NewsError(422, `สัญลักษณ์นี้มีข้อมูลย้อนหลังน้อยเกินไป (${bars.length} แท่ง ต้องการอย่างน้อย 60) จึงวิเคราะห์ให้ไม่ได้`);
  const last = bars[bars.length - 1], closes = bars.map((b) => b.c);
  const price = last.c, type = meta.type || 'EQUITY', digits = digitsFor(price, type);
  const prevClose = bars.length > 1 ? bars[bars.length - 2].c : meta.prevClose;
  const t = technicals(bars); const factors = biasFactors(t); const bias = biasScore(factors);
  const model = simulate(closes, { seed: hashSeed(symbolIn + ':' + last.t) });   // same bars -> same numbers
  const emp = empirical(closes);
  const warnings: string[] = [];
  if (bars.length < 252) warnings.push(`ข้อมูลย้อนหลังมี ${bars.length} วันทำการ (น้อยกว่า 1 ปี) ความน่าเชื่อถือของสถิติจึงต่ำลง`);
  const ageDays = (nowTs - last.t) / 86400; if (ageDays > 5) warnings.push(`แท่งราคาล่าสุดเก่า ${Math.floor(ageDays)} วัน อาจเลิกซื้อขาย พักการซื้อขาย หรือแหล่งข้อมูลไม่อัปเดต`);
  if (!model) warnings.push('ข้อมูลไม่พอสำหรับโมเดลความน่าจะเป็น');
  if (type === 'CURRENCY') warnings.push('ตลาดฟอเร็กซ์ไม่มีข้อมูลปริมาณซื้อขายจริง ตัวชี้วัดจึงใช้ราคาเท่านั้น');

  let edge: NewsReport['edge'] = null;
  if (model) {
    const h5 = model.horizons.find((h) => h.days === 5)!; const e = Math.abs(h5.pUp - 0.5);
    edge = { horizon: 5, pUp: h5.pUp, label: e < 0.04 ? 'ไม่มีความได้เปรียบชัดเจน (ใกล้ 50/50)' : h5.pUp > 0.5 ? 'เอนเอียงขึ้นเล็กน้อย' : 'เอนเอียงลงเล็กน้อย', confidence: e >= 0.08 && bars.length >= 252 ? 'MEDIUM' : 'LOW' };
  }

  const sent = news.map((n) => n.sentiment); const sAvg = sent.length ? sent.reduce((a, x) => a + x, 0) / sent.length : null;
  const newsSentiment = { avg: sAvg == null ? null : round(sAvg, 2), n: sent.length, label: sAvg == null ? 'ไม่มีข่าว' : sAvg > 0.25 ? 'ข่าวเอนไปทางบวก' : sAvg < -0.25 ? 'ข่าวเอนไปทางลบ' : 'ข่าวผสม/กลาง' };

  const summary: string[] = [];
  const bl = bias.label === 'BULLISH' ? 'เป็นขาขึ้น' : bias.label === 'BEARISH' ? 'เป็นขาลง' : 'ไม่มีทิศทางชัด (ไซด์เวย์)';
  summary.push(`แนวโน้มทางเทคนิค${bl} (คะแนน ${bias.score}/100): ราคา ${price.toFixed(digits)} ${t.sma50 != null ? (price > t.sma50 ? 'อยู่เหนือ' : 'อยู่ใต้') + ' SMA50' : ''}${t.sma200 != null ? ' และ' + (price > t.sma200 ? 'เหนือ' : 'ใต้') + ' SMA200' : ''}`);
  if (t.rsi14 != null) summary.push(`โมเมนตัม: RSI ${t.rsi14.toFixed(0)}${t.rsi14 >= 70 ? ' (ซื้อมากเกิน เสี่ยงย่อตัว)' : t.rsi14 <= 30 ? ' (ขายมากเกิน อาจเด้งกลับ)' : ''} · ผลตอบแทน 1 เดือน ${sg(t.roc21)} · 3 เดือน ${sg(t.roc63)}`);
  if (t.vol20Annual != null) summary.push(`ความผันผวน: ${t.vol20Annual.toFixed(1)}%/ปี (20 วัน) · ช่วง 52 สัปดาห์ ราคาอยู่ที่ ${pc(t.posIn52)} ของช่วง · Drawdown สูงสุด 1 ปี ${t.maxDrawdown1y.toFixed(1)}%`);
  if (model) { const h = model.horizons; summary.push(`โมเดล: โอกาสปิดสูงกว่าตอนนี้ใน 1 วัน ${pc(h[0].pUp)} · 5 วัน ${pc(h[1].pUp)} · 21 วัน ${pc(h[2].pUp)} · ช่วงที่คาดว่าครอบคลุม 90% ใน 5 วัน ${h[1].pct.p5.toFixed(digits)} – ${h[1].pct.p95.toFixed(digits)}`); }
  if (model && edge) {
    const agree = (bias.label === 'BULLISH' && edge.pUp > 0.54) || (bias.label === 'BEARISH' && edge.pUp < 0.46);
    const clash = (bias.label === 'BULLISH' && edge.pUp < 0.46) || (bias.label === 'BEARISH' && edge.pUp > 0.54);
    summary.push(agree ? 'สัญญาณเทคนิคและโมเดลความน่าจะเป็นชี้ไปทางเดียวกัน แต่ยังไม่ใช่การรับประกันผล' : clash ? 'สัญญาณเทคนิคกับโมเดลความน่าจะเป็นขัดกัน ควรระวังเป็นพิเศษ' : 'สัญญาณเทคนิคกับโมเดลไม่ได้ให้ทิศทางที่ชัดเจนร่วมกัน');
  }
  summary.push(`ข่าวล่าสุด: ${newsSentiment.label}${sent.length ? ` (จาก ${sent.length} พาดหัว คัดคำศัพท์อย่างหยาบ ไม่ใช่การอ่านเนื้อข่าว)` : ''}`);

  const cut = Math.min(120, bars.length);
  return { symbol: symbolIn, name: meta.name || symbolIn, type, exchange: meta.exchange, currency: meta.currency, digits, asOf: last.t, generatedAt: nowTs,
    price, prevClose: prevClose ?? null, changePct: prevClose ? round((price / prevClose - 1) * 100, 3) : null, bars: bars.length,
    series: { t: bars.slice(-cut).map((b) => b.t), c: bars.slice(-cut).map((b) => b.c) },
    technicals: t, bias: { ...bias, factors }, model, empirical: emp, edge, news, newsSentiment, summary, warnings };
}

const cache = new Map<string, { exp: number; v: NewsReport }>();
export async function analyzeSymbol(symbol: string, f: FetchLike, nowTs: number = Math.floor(Date.now() / 1000)): Promise<NewsReport> {
  const sym = symbol.trim().toUpperCase(); if (!SYMBOL_RE.test(sym)) throw new NewsError(422, 'สัญลักษณ์ไม่ถูกต้อง');
  const hit = cache.get(sym); if (hit && hit.exp > nowTs) return hit.v;
  const [chart, search] = await Promise.all([
    getJson(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=2y&includePrePost=false`, f),
    getJson(`https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(sym)}&quotesCount=0&newsCount=8&lang=en-US`, f).catch(() => null),   // headlines are optional
  ]);
  const { meta, bars } = parseDaily(chart);
  const rep = buildReport(sym, meta, bars, search ? parseSearch(search).news : [], nowTs);
  if (cache.size >= 60) cache.delete(cache.keys().next().value as string);
  cache.set(sym, { exp: nowTs + 120, v: rep });
  return rep;
}
export const __clearNewsCache = () => cache.clear();
export { HORIZONS };
