/** Pure parsing of Binance combined-stream frames (`/stream?streams=a/b`), kept free of runtime imports so Node tests can run it. */
export interface BookTick { kind: 'book'; binanceSymbol: string; bid: number; ask: number }
export interface ClosedKline { kind: 'kline'; binanceSymbol: string; ts: number; o: number; h: number; l: number; c: number; v: number }

const pos = (x: unknown): number | null => { const n = Number(x); return Number.isFinite(n) && n > 0 ? n : null; };

/** Returns a book tick, a CLOSED 5m kline, or null (forming klines, other intervals, malformed or crossed quotes are ignored, never guessed). */
export function parseStreamMessage(raw: string): BookTick | ClosedKline | null {
  let m: { stream?: unknown; data?: Record<string, unknown> };
  try { m = JSON.parse(raw); } catch { return null; }
  const d = m?.data; if (!d || typeof d !== 'object') return null;
  if (d.e === 'kline') {
    const k = d.k as Record<string, unknown> | undefined;
    if (!k || k.x !== true || k.i !== '5m' || typeof k.s !== 'string') return null;
    const [o, h, l, c] = [k.o, k.h, k.l, k.c].map(pos); const ts = Math.floor(Number(k.t) / 1000); const v = Number(k.v);
    if (o === null || h === null || l === null || c === null || !Number.isInteger(ts) || ts % 300 !== 0 || h < Math.max(o, c) || l > Math.min(o, c)) return null;
    return { kind: 'kline', binanceSymbol: k.s, ts, o, h, l, c, v: Number.isFinite(v) ? v : 0 };
  }
  if (typeof d.s === 'string' && d.b !== undefined && d.a !== undefined) {
    const bid = pos(d.b), ask = pos(d.a);
    if (bid === null || ask === null || ask < bid) return null;
    return { kind: 'book', binanceSymbol: d.s, bid, ask };
  }
  return null;
}
