// ข้อมูลตลาดฝั่งเซิร์ฟเวอร์: M5 (บริบท) + M1 (จังหวะเข้า) เท่านั้น · ข้อมูลไม่ผ่าน = WAIT · ไม่เติมแท่งที่หาย
export const TF = Object.freeze({ '1m': 60000, '5m': 300000 });
export const FOREX = new Set('EURUSD GBPUSD USDJPY AUDUSD USDCAD USDCHF NZDUSD EURGBP EURJPY GBPJPY'.split(' '));
export const SYMBOLS = new Set([...'BTC ETH BNB SOL XRP DOGE ADA'.split(' ').map((s) => s + 'USDT'), ...FOREX]);
export const LIMITS = { bars: 300, graceMs: 5000, maxSpreadPct: 0.1 }; // 0.1% เป็นค่าตั้งต้น ปรับได้
const HOSTS = ['https://data-api.binance.vision', 'https://api.binance.com'];

export function checkCandles(raw, tf, now, fx) {
  const iv = TF[tf], errors = [], candles = [];
  if (!iv) return { candles, errors: ['timeframe_not_allowed'] };
  if (!Array.isArray(raw)) return { candles, errors: ['bad_payload'] };
  for (const k of raw) {
    if (fx && (k[1] == null || k[0] % iv)) continue; // Yahoo: แท่งว่าง/ราคาสด
    const [t, o, h, l, c, v] = (Array.isArray(k) ? k : []).slice(0, 6).map((x) => (x === null || x === '' ? NaN : Number(x)));
    if (![t, o, h, l, c, v].every(Number.isFinite) || l <= 0 || v < 0 || h < Math.max(o, c) || l > Math.min(o, c) || t % iv) { errors.push('impossible_value'); break; }
    if (t + iv > now) continue; // แท่งยังไม่ปิด
    const prev = candles[candles.length - 1];
    if (prev && (fx ? t <= prev.t : t !== prev.t + iv)) { errors.push(t === prev.t ? 'duplicate' : t < prev.t ? 'out_of_order' : 'missing_candles'); break; }
    candles.push({ t, o, h, l, c, v });
  }
  if (!errors.length) {
    if (candles.length < 60) errors.push('not_enough_candles');
    else if (now - (candles[candles.length - 1].t + iv) > iv + (fx ? 60000 : LIMITS.graceMs)) errors.push('stale');
    else if (fx && candles[candles.length - 1].t - candles[candles.length - 30].t !== 29 * iv) errors.push('missing_candles');
  }
  return { candles, errors };
}

export function checkQuote(q) {
  const bid = Number(q && q.bidPrice), ask = Number(q && q.askPrice);
  if (!(bid > 0 && ask >= bid)) return { errors: ['bad_quote'] };
  const spreadPct = ((ask - bid) / ((ask + bid) / 2)) * 100;
  return { bid, ask, spreadPct, errors: spreadPct > LIMITS.maxSpreadPct ? ['spread_too_wide'] : [] };
}

async function get(path, f) {
  let err;
  for (const h of HOSTS) {
    try {
      const r = await f(h + path, { signal: AbortSignal.timeout(5000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } catch (e) { err = e; }
  }
  throw err;
}

// Forex จาก Yahoo: ไม่มี bid/ask จึงใช้ราคาปิดล่าสุด และคิดสเปรดเป็นค่าสมมติ
async function forex(symbol, f, now) {
  const base = { symbol, source: 'yahoo (spread assumed)', ok: false, action: 'WAIT', serverTime: now };
  try {
    const load = async (tf, range) => {
      const r = await f(`https://query1.finance.yahoo.com/v8/finance/chart/${symbol}=X?interval=${tf}&range=${range}`, { signal: AbortSignal.timeout(7000), headers: { 'User-Agent': 'Mozilla/5.0 NOARSignal' } });
      const x = (await r.json()).chart.result[0], q = x.indicators.quote[0];
      return checkCandles(x.timestamp.map((t, i) => [t * 1000, q.open[i], q.high[i], q.low[i], q.close[i], 0]), tf, now, true);
    };
    const [m5, m1] = await Promise.all([load('5m', '5d'), load('1m', '2d')]);
    const errors = [...m5.errors.map((e) => 'M5:' + e), ...m1.errors.map((e) => 'M1:' + e)];
    const px = m1.candles[m1.candles.length - 1]?.c;
    return { ...base, ok: !errors.length, errors, quote: { bid: px, ask: px }, m5: m5.candles.slice(-300), m1: m1.candles.slice(-300) };
  } catch (e) { return { ...base, errors: ['feed_unavailable'] }; }
}

export async function snapshot(symbol, f = fetch, now0 = Date.now()) {
  const base = { symbol, source: 'binance-spot', ok: false, action: 'WAIT' };
  if (!SYMBOLS.has(symbol)) return { ...base, errors: ['unsupported_symbol'] };
  if (FOREX.has(symbol)) return forex(symbol, f, now0);
  try {
    const q = '?symbol=' + symbol;
    const [time, r5, r1, book] = await Promise.all([
      get('/api/v3/time', f),
      get('/api/v3/klines' + q + '&interval=5m&limit=' + LIMITS.bars, f),
      get('/api/v3/klines' + q + '&interval=1m&limit=' + LIMITS.bars, f),
      get('/api/v3/ticker/bookTicker' + q, f),
    ]);
    const now = Number(time.serverTime);
    if (!Number.isFinite(now)) return { ...base, errors: ['bad_server_time'] };
    const m5 = checkCandles(r5, '5m', now), m1 = checkCandles(r1, '1m', now), quote = checkQuote(book);
    const errors = [...m5.errors.map((e) => 'M5:' + e), ...m1.errors.map((e) => 'M1:' + e), ...quote.errors];
    // action เป็น WAIT เสมอในเฟสนี้: ยังไม่มีการวิเคราะห์สัญญาณ
    return { ...base, ok: !errors.length, errors, serverTime: now, quote, m5: m5.candles, m1: m1.candles };
  } catch (e) {
    return { ...base, errors: ['feed_unavailable'] };
  }
}
