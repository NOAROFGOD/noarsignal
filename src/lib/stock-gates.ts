// Stock analysis as fixed GATES (ด่าน). No AI: every gate is a plain rule on numbers we already fetched.
// pass = true / false, or null when the data is missing (a null gate is never counted for or against).
import type { NewsReport } from './news.ts';

export interface Gate { id: string; group: 'trend' | 'momentum' | 'risk' | 'news' | 'company'; name: string; rule: string; value: string; pass: boolean | null }
export interface CompanyData { symbol: string; fin: { currency: string; years: Record<string, number | string>[] } | null; news: unknown }

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const pct = (x: number | null, d = 1) => (x == null ? '—' : `${x.toFixed(d)}%`);
const ok = (cond: boolean | null | undefined): boolean | null => cond ?? null;

export function stockGates(rep: NewsReport, company: CompanyData | null) {
  const t = rep.technicals, p = rep.price, g: Gate[] = [];
  const add = (id: string, group: Gate['group'], name: string, rule: string, value: string, pass: boolean | null) => g.push({ id, group, name, rule, value, pass });

  // ---- กลุ่มเทรนด์ ----
  add('trend', 'trend', 'ราคายืนเหนือเส้นค่าเฉลี่ย', 'ราคา > SMA50 และ SMA50 > SMA200', t.sma50 == null ? '—' : `ราคา ${p.toFixed(rep.digits)} · SMA50 ${t.sma50.toFixed(rep.digits)}${t.sma200 != null ? ' · SMA200 ' + t.sma200.toFixed(rep.digits) : ''}`,
    t.sma50 == null ? null : t.sma200 == null ? p > t.sma50 : p > t.sma50 && t.sma50 > t.sma200);
  add('roc', 'trend', 'ผลตอบแทน 3 เดือนเป็นบวก', 'ROC 63 วัน > 0%', pct(t.roc63), t.roc63 == null ? null : t.roc63 > 0);
  add('pos52', 'trend', 'ไม่ได้อยู่สูงสุดของช่วง 52 สัปดาห์', 'ตำแหน่งราคาในช่วง 52 สัปดาห์ ≤ 90%', pct(t.posIn52 * 100, 0), t.posIn52 <= 0.9);

  // ---- กลุ่มโมเมนตัม ----
  add('macd', 'momentum', 'MACD เป็นบวก', 'MACD histogram > 0', t.macd ? t.macd.hist.toFixed(4) : '—', t.macd ? t.macd.hist > 0 : null);
  add('rsi', 'momentum', 'RSI ไม่ซื้อมากเกิน/ไม่อ่อนเกิน', 'RSI14 อยู่ระหว่าง 40 – 70', t.rsi14 == null ? '—' : t.rsi14.toFixed(0), t.rsi14 == null ? null : t.rsi14 >= 40 && t.rsi14 <= 70);
  add('vol', 'momentum', 'ปริมาณซื้อขายไม่เหี่ยว', 'ปริมาณวันล่าสุด ≥ 0.8 เท่าของค่าเฉลี่ย 20 วัน', t.volumeRatio == null ? '—' : t.volumeRatio.toFixed(2) + 'x', t.volumeRatio == null ? null : t.volumeRatio >= 0.8);

  // ---- กลุ่มความเสี่ยง ----
  const sup = [...t.supports].filter((x) => x < p).sort((a, b) => b - a)[0] ?? null;
  const res = [...t.resistances].filter((x) => x > p).sort((a, b) => a - b)[0] ?? null;
  const atr = t.atr14 ?? 0;
  const stop = sup != null ? sup - 0.5 * atr : null;
  const rr = stop != null && res != null && p > stop ? (res - p) / (p - stop) : null;
  add('rr', 'risk', 'Risk/Reward คุ้มค่า', 'ระยะถึงแนวต้าน ÷ ระยะถึง Stop Loss ≥ 1.5', rr == null ? '—' : rr.toFixed(2), rr == null ? null : rr >= 1.5);
  add('dd', 'risk', 'Drawdown 1 ปีไม่ลึกเกินไป', 'ลดลงสูงสุดใน 1 ปี ≤ 35%', pct(Math.abs(t.maxDrawdown1y)), Math.abs(t.maxDrawdown1y) <= 35);
  add('volat', 'risk', 'ความผันผวนไม่สูงเกินไป', 'ความผันผวน 20 วัน ≤ 50%/ปี', pct(t.vol20Annual), t.vol20Annual == null ? null : t.vol20Annual <= 50);

  // ---- กลุ่มข่าว ----
  const s = rep.newsSentiment;
  add('news', 'news', 'ข่าวล่าสุดไม่เอนไปทางลบ', 'คะแนนข่าวเฉลี่ย ≥ -0.25 (ประเมินคร่าว ๆ จากคำในพาดหัว)', s.avg == null ? 'ไม่มีข่าว' : `${s.avg} (${s.n} พาดหัว)`, s.avg == null ? null : s.avg >= -0.25);

  // ---- กลุ่มงบบริษัท (ปีล่าสุด เทียบปีก่อนหน้า) ----
  const ys = company?.fin?.years ?? [], cur = ys.at(-1), prev = ys.at(-2);
  const f = (y: typeof cur, k: string) => (y ? num(y[k]) : null);
  const rev = f(cur, 'TotalRevenue') ?? f(cur, 'OperatingRevenue'), revP = f(prev, 'TotalRevenue') ?? f(prev, 'OperatingRevenue'), ni = f(cur, 'NetIncome'), niP = f(prev, 'NetIncome');
  const eq = f(cur, 'StockholdersEquity'), debt = f(cur, 'TotalDebt'), fcf = f(cur, 'FreeCashFlow'), gp = f(cur, 'GrossProfit');
  const revG = rev != null && revP != null && revP > 0 ? (rev / revP - 1) * 100 : null;
  const niG = ni != null && niP != null && niP > 0 ? (ni / niP - 1) * 100 : null;
  const npm = ni != null && rev != null && rev > 0 ? (ni / rev) * 100 : null;
  const roe = ni != null && eq != null && eq > 0 ? (ni / eq) * 100 : null;
  const de = debt != null && eq != null && eq > 0 ? debt / eq : null;
  const gm = gp != null && rev != null && rev > 0 ? (gp / rev) * 100 : null;
  add('revg', 'company', 'รายได้เติบโต', 'รายได้ปีล่าสุด > ปีก่อน', pct(revG), revG == null ? null : revG > 0);
  add('nig', 'company', 'กำไรสุทธิเติบโต', 'กำไรสุทธิปีล่าสุด > ปีก่อน', pct(niG), ni == null || niP == null ? null : ni > niP);
  add('gm', 'company', 'อัตรากำไรขั้นต้น', 'Gross Margin ≥ 20%', pct(gm), gm == null ? null : gm >= 20);
  add('npm', 'company', 'อัตรากำไรสุทธิ', 'Net Margin ≥ 5%', pct(npm), npm == null ? null : npm >= 5);
  add('roe', 'company', 'ROE', 'ROE ≥ 10%', pct(roe), roe == null ? null : roe >= 10);
  add('de', 'company', 'หนี้ต่อทุน', 'Debt/Equity ≤ 2', de == null ? '—' : de.toFixed(2), de == null ? null : de <= 2);
  add('fcf', 'company', 'กระแสเงินสดอิสระ', 'Free Cash Flow > 0', fcf == null ? '—' : fcf.toLocaleString('en'), fcf == null ? null : fcf > 0);

  const done = g.filter((x) => x.pass !== null), passed = done.filter((x) => x.pass).length;
  const score = done.length ? Math.round((passed / done.length) * 100) : 0;
  const enough = done.length >= 6;
  const trendOk = g.find((x) => x.id === 'trend')?.pass;
  let verdict: 'BUY' | 'ACCUMULATE' | 'WAIT' | 'AVOID' | 'INSUFFICIENT DATA' = !enough ? 'INSUFFICIENT DATA' : score >= 80 ? 'BUY' : score >= 65 ? 'ACCUMULATE' : score >= 45 ? 'WAIT' : 'AVOID';
  // ด่านบังคับ: เทรนด์ไม่ผ่าน = ห้ามให้สัญญาณซื้อ
  if ((verdict === 'BUY' || verdict === 'ACCUMULATE') && ok(trendOk) === false) verdict = 'WAIT';

  return {
    symbol: rep.symbol, name: rep.name, currency: rep.currency, digits: rep.digits, price: p, asOf: rep.asOf,
    model: 'rule-based (ไม่ใช้ AI)', changePct: rep.changePct, prevClose: rep.prevClose, tech: t, news: rep.news, fin: company?.fin ?? null, gates: g, passed, evaluated: done.length, total: g.length, score, verdict,
    levels: { support: sup, resistance: res, stopLoss: stop, rr },
    notes: [
      enough ? `ผ่าน ${passed} จาก ${done.length} ด่านที่มีข้อมูล` : `ข้อมูลมีแค่ ${done.length} ด่าน (ต้องการอย่างน้อย 6) จึงไม่ตัดสิน`,
      ...(done.length < g.length ? [`${g.length - done.length} ด่านไม่มีข้อมูล จึงไม่นับ`] : []),
      ...(ok(trendOk) === false ? ['ด่านเทรนด์ไม่ผ่าน: ไม่ให้สัญญาณซื้อ'] : []),
      ...rep.warnings,
    ],
  };
}
