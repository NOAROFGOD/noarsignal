/* NOARSignal SMC engine — วิเคราะห์เฉพาะแท่งที่ปิดแล้ว (ไม่มี look-ahead)
   candle = {t: เวลาเปิดแท่ง(ms), o, h, l, c}  ข้อมูล M15 */
(function (root) {
  'use strict';
  const H1 = 3600000, M15 = 900000;

  /* ---------- โครงสร้างตลาด: swing, BOS/CHoCH, Order Block ---------- */
  class Struct {
    constructor(n) { this.n = n; this.b = []; this.trend = 0; this.sh = null; this.sl = null; this.swings = []; this.obs = []; }

    push(bar) {
      const b = this.b, n = this.n;
      b.push(bar);
      const i = b.length - 1, j = i - n, ev = [];
      if (j >= n) { // ยืนยัน swing ที่ j ได้เมื่อมีแท่งถัดมาครบ n แท่ง
        const hj = b[j].h, lj = b[j].l;
        let isH = true, isL = true;
        for (let k = j - n; k <= i; k++) {
          if (k === j) continue;
          const x = b[k];
          if (k < j) { if (x.h >= hj) isH = false; if (x.l <= lj) isL = false; }
          else { if (x.h > hj) isH = false; if (x.l < lj) isL = false; }
        }
        if (isH) { this.sh = { p: hj, i: j, broken: false }; this.swings.push({ type: 'H', p: hj, i: j }); }
        if (isL) { this.sl = { p: lj, i: j, broken: false }; this.swings.push({ type: 'L', p: lj, i: j }); }
      }
      const c = bar.c;
      let up = this.sh && !this.sh.broken && c > this.sh.p;
      let dn = this.sl && !this.sl.broken && c < this.sl.p;
      if (up && dn) { if (c >= bar.o) dn = false; else up = false; }
      if (up) {
        const type = this.trend === -1 ? 'CHOCH' : 'BOS';
        this.sh.broken = true; this.trend = 1;
        const ob = this._ob(1, i); if (ob) this.obs.push(ob);
        ev.push({ type, dir: 1, level: this.sh.p, i, t: bar.t, ob });
      } else if (dn) {
        const type = this.trend === 1 ? 'CHOCH' : 'BOS';
        this.sl.broken = true; this.trend = -1;
        const ob = this._ob(-1, i); if (ob) this.obs.push(ob);
        ev.push({ type, dir: -1, level: this.sl.p, i, t: bar.t, ob });
      }
      return ev;
    }

    // Order Block = แท่งสวนทางล่าสุดก่อนแรงเคลื่อนที่ที่ทำให้โครงสร้างหัก
    _ob(dir, i) {
      const b = this.b, ref = dir === 1 ? this.sl : this.sh;
      const from = Math.max(ref ? ref.i : i - 30, i - 40, 0);
      let best = -1;
      for (let k = from; k < i; k++) {
        const x = b[k];
        if (!(dir === 1 ? x.c < x.o : x.c > x.o)) continue;
        if (best < 0 || (dir === 1 ? x.l < b[best].l : x.h > b[best].h)) best = k;
      }
      if (best < 0) {
        for (let k = from; k < i; k++) {
          if (best < 0 || (dir === 1 ? b[k].l < b[best].l : b[k].h > b[best].h)) best = k;
        }
      }
      if (best < 0) return null;
      const x = b[best];
      return { dir, lo: x.l, hi: x.h, i: best, t: x.t, created: i };
    }
  }

  function hasFVG(b, from, to, dir) {
    for (let k = Math.max(from + 2, 2); k <= to; k++) {
      if (dir === 1 ? b[k].l > b[k - 2].h : b[k].h < b[k - 2].l) return true;
    }
    return false;
  }

  /* ---------- สร้างสัญญาณ ---------- */
  function build(ev, bar, i, h, m, atr, o) {
    const ob = ev.ob, d = ev.dir;
    if (!ob || !(atr > 0)) return null;
    const entry = (ob.lo + ob.hi) / 2;
    const sl = d === 1 ? ob.lo - 0.15 * atr : ob.hi + 0.15 * atr;
    const risk = Math.abs(entry - sl);
    if (risk < 0.4 * atr || risk > 3 * atr) return null;
    if (d === 1 ? bar.c <= entry : bar.c >= entry) return null; // ราคาต้องยังไม่ถึงจุดเข้า
    const fvg = hasFVG(m.b, ob.i, i, d);
    let disc = false;
    if (h.sh && h.sl) { const eq = (h.sh.p + h.sl.p) / 2; disc = d === 1 ? entry < eq : entry > eq; }
    if (o.strict && !(fvg && disc)) return null;
    const tags = [d === 1 ? 'H1 Bullish' : 'H1 Bearish', ev.type];
    if (fvg) tags.push('FVG');
    if (disc) tags.push(d === 1 ? 'Discount' : 'Premium');
    return {
      status: 'pending', dir: d, entry, sl, tp: entry + d * o.rr * risk, risk, rr: o.rr,
      ob: { lo: ob.lo, hi: ob.hi, t: ob.t }, tags, created: i, tCreated: bar.t, expire: i + o.expire,
    };
  }

  function closeTrade(s, bar, i, res, R, trades) {
    trades.push({
      dir: s.dir, tCreated: s.tCreated, tEntry: s.tEntry, tExit: bar.t, entry: s.entry, sl: s.sl, tp: s.tp,
      result: res, R, idxEntry: s.entryIdx, idxExit: i, tags: s.tags,
    });
    return null;
  }

  // จำลองการเข้าออเดอร์ (limit ที่ Entry) — ถ้า SL และ TP โดนในแท่งเดียวกัน นับ SL ก่อน (เข้มงวดกว่า)
  function manage(s, bar, i, trades, hold) {
    const d = s.dir;
    if (s.status === 'pending') {
      if (d === 1 ? bar.l <= s.entry : bar.h >= s.entry) {
        s.status = 'open'; s.entryIdx = i; s.tEntry = bar.t;
        if (d === 1 ? bar.l <= s.sl : bar.h >= s.sl) return closeTrade(s, bar, i, 'SL', -1, trades);
        return s;
      }
      const tpHit = d === 1 ? bar.h >= s.tp : bar.l <= s.tp; // วิ่งไปถึง TP โดยไม่ได้เข้า = พลาดจังหวะ
      const inval = d === 1 ? bar.c < s.ob.lo : bar.c > s.ob.hi;
      if (tpHit || inval || i >= s.expire) return null;
      return s;
    }
    if (d === 1 ? bar.l <= s.sl : bar.h >= s.sl) return closeTrade(s, bar, i, 'SL', -1, trades);
    if (d === 1 ? bar.h >= s.tp : bar.l <= s.tp) return closeTrade(s, bar, i, 'TP', s.rr, trades);
    if (i - s.entryIdx >= hold) return closeTrade(s, bar, i, 'TIME', d * (bar.c - s.entry) / s.risk, trades);
    return s;
  }

  /* ---------- แนวรับ/แนวต้าน ---------- */
  function computeLevels(m, h, price, atr) {
    const out = [];
    const swings = (st, tf, win) => {
      const b = st.b, L = b.length, n = st.n;
      for (let q = st.swings.length - 1; q >= 0; q--) {
        const s = st.swings[q];
        if (s.i < L - win) break;
        let broken = false;
        for (let k = s.i + n + 1; k < L; k++) { if (s.type === 'H' ? b[k].c > s.p : b[k].c < s.p) { broken = true; break; } }
        if (!broken) out.push({ kind: s.type === 'H' ? 'SH' : 'SL', tf, lo: s.p, hi: s.p });
      }
    };
    const obs = (st, tf, win) => {
      const b = st.b, L = b.length;
      for (let q = st.obs.length - 1; q >= 0; q--) {
        const o = st.obs[q];
        if (o.created < L - win) break;
        let dead = false;
        for (let k = o.created + 1; k < L; k++) { if (o.dir === 1 ? b[k].l <= o.hi : b[k].h >= o.lo) { dead = true; break; } }
        if (!dead) out.push({ kind: 'OB', dir: o.dir, tf, lo: o.lo, hi: o.hi });
      }
    };
    const fvgs = (st, tf, win, minSize) => {
      const b = st.b, L = b.length;
      for (let k = Math.max(2, L - win); k < L; k++) {
        let lo, hi, dir;
        if (b[k].l > b[k - 2].h) { dir = 1; lo = b[k - 2].h; hi = b[k].l; }
        else if (b[k].h < b[k - 2].l) { dir = -1; lo = b[k].h; hi = b[k - 2].l; }
        else continue;
        if (hi - lo < minSize) continue;
        let dead = false;
        for (let q = k + 1; q < L; q++) { if (dir === 1 ? b[q].l <= hi : b[q].h >= lo) { dead = true; break; } }
        if (!dead) out.push({ kind: 'FVG', dir, tf, lo, hi });
      }
    };
    swings(m, 'M15', 1500); swings(h, 'H1', 500);
    obs(m, 'M15', 1500); obs(h, 'H1', 500);
    fvgs(m, 'M15', 500, 0.3 * atr); fvgs(h, 'H1', 150, 0.8 * atr);

    const R = [], S = [];
    for (const l of out) {
      l.mid = (l.lo + l.hi) / 2;
      l.dist = price < l.lo ? l.lo - price : price > l.hi ? price - l.hi : 0;
      l.inside = l.dist === 0 && l.lo !== l.hi;
      const res = l.kind === 'SH' ? true : l.kind === 'SL' ? false : l.dir === -1;
      (res ? R : S).push(l);
    }
    const pick = (arr) => {
      arr.sort((a, b) => a.dist - b.dist || (a.tf === 'H1' ? -1 : 1));
      const kept = [];
      for (const l of arr) {
        if (kept.some((k) => Math.abs(k.mid - l.mid) < 0.25 * atr)) continue;
        kept.push(l); if (kept.length >= 5) break;
      }
      return kept;
    };
    return { R: pick(R), S: pick(S) };
  }

  /* ---------- สถิติ ---------- */
  function stat(list) {
    let wins = 0, win = 0, loss = 0, cum = 0, peak = 0, dd = 0;
    for (const t of list) {
      if (t.R > 0) { wins++; win += t.R; } else loss += -t.R;
      cum += t.R; if (cum > peak) peak = cum; if (peak - cum > dd) dd = peak - cum; // drawdown สูงสุด (หน่วย R)
    }
    const n = list.length;
    return {
      n, wins, losses: n - wins, wr: n ? wins / n : null, maxDD: dd,
      netR: win - loss, pf: loss > 0 ? win / loss : (win > 0 ? Infinity : null), avgR: n ? (win - loss) / n : null,
    };
  }

  /* ---------- ตัวหลัก ---------- */
  function analyze(candles, opt) {
    opt = opt || {};
    const o = { rr: opt.rr || 2, strict: !!opt.strict, expire: opt.expire || 32 };
    const warm = opt.warm == null ? 150 : opt.warm, hold = opt.hold || 96;
    const m = new Struct(4), h = new Struct(3);
    const N = candles.length, trades = [];
    let hb = null, atr = 0, prev = null, state = null;

    for (let i = 0; i < N; i++) {
      const bar = candles[i];
      const bk = Math.floor(bar.t / H1);
      if (hb && hb.k !== bk) { h.push({ t: hb.k * H1, o: hb.o, h: hb.h, l: hb.l, c: hb.c }); hb = null; }
      if (!hb) hb = { k: bk, o: bar.o, h: bar.h, l: bar.l, c: bar.c };
      else { if (bar.h > hb.h) hb.h = bar.h; if (bar.l < hb.l) hb.l = bar.l; hb.c = bar.c; }

      const tr = prev ? Math.max(bar.h - bar.l, Math.abs(bar.h - prev.c), Math.abs(bar.l - prev.c)) : bar.h - bar.l;
      atr = i < 14 ? (atr * i + tr) / (i + 1) : (atr * 13 + tr) / 14;
      prev = bar;

      if (state) state = manage(state, bar, i, trades, hold);
      const evs = m.push(bar);
      if (i < warm || (state && state.status === 'open')) continue;
      for (const ev of evs) {
        if (h.trend !== ev.dir) continue;
        const s = build(ev, bar, i, h, m, atr, o);
        if (s) state = s;
      }
    }

    const last = candles[N - 1];
    const price = last ? last.c : 0;
    let zone = null;
    if (h.sh && h.sl && price) zone = price > (h.sh.p + h.sl.p) / 2 ? 'premium' : 'discount';
    const levels = N > 50 ? computeLevels(m, h, price, atr) : { R: [], S: [] };
    const ds = opt.dayStart;
    let cum = 0; const equity = trades.map((t) => (cum += t.R));
    return {
      trades, current: state, levels, atr, price,
      bias: { h1: h.trend, m15: m.trend, zone },
      stats: { year: stat(trades), today: ds == null ? stat([]) : stat(trades.filter((t) => t.tEntry >= ds)) },
      equity, from: candles[0] ? candles[0].t : null, to: last ? last.t : null,
    };
  }

  const api = { analyze, Struct, M15 };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SMC = api;
})(typeof self !== 'undefined' ? self : globalThis);
