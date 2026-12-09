/* NOARSignal Risk Engine v35 (P5) — ขนาดไม้จากสเปกสัญญาจริง · โมเดลต้นทุนจากสเปก · ลิมิตความเสี่ยงต่อไม้/สัญลักษณ์/ชั้นสินทรัพย์/พอร์ต/ความสัมพันธ์ ·
 * ขาดทุนรายวัน · drawdown สูงสุด · แพ้ติดกัน · หยุดฉุกเฉิน · audit log · ซีเรียลไลซ์สถานะได้ (ฟังก์ชันล้วน ไม่แตะ DOM/เครือข่าย)
 *
 * หลักการ:
 *  - สัญญาณจาก engine ไม่เคยข้ามด่านนี้: RiskManager.evaluate() ออก token ต่อการอนุมัติ · open() ต้องใช้ token เท่านั้น (ใช้ซ้ำ/ปลอมไม่ได้)
 *  - ไม่สมมติต้นทุนเป็นศูนย์: ถ้าสเปกหรือต้นทุนไม่ครบ → ปฏิเสธพร้อมระบุฟิลด์ที่ขาด (ใส่ 0 ได้ก็ต่อเมื่อระบุ 0 เองอย่างชัดเจน)
 *  - การปัดขนาดไม้ปัดลงเสมอ (ไม่เคยเสี่ยงเกินที่ตั้ง) · ถ้าต่ำกว่า minVol → ไม่เทรด (ไม่ปัดขึ้น)
 *  - ลิมิตทุกตัวตั้งค่าได้ใน limits · ค่าตั้งต้นเป็นค่าเริ่มต้นเชิงอนุรักษ์ ยังไม่ผ่านการ validate กับบัญชี/โบรกเกอร์ใดๆ
 * หน่วย: เงินทั้งหมดเป็นสกุลเงินบัญชี · ราคา/spread/slippage เป็นหน่วยราคาของสัญลักษณ์ · tickValue = มูลค่าต่อ 1 tick ต่อ 1 lot เป็นสกุลเงินบัญชี (แปลงสกุลแล้ว)
 */
(function (root) {
  'use strict';
  const EPS = 1e-9;
  const LIMITS = {
    riskPct: 0.005,                 // เสี่ยงต่อไม้ (สัดส่วนของ equity)
    maxOpenRiskPct: 0.03,           // ความเสี่ยงรวมของไม้ที่เปิดอยู่
    perSymbolRiskPct: 0.01,         // ต่อสัญลักษณ์
    perClassRiskPct: { default: 0.02 },   // ต่อชั้นสินทรัพย์ (ระบุ class ได้ เช่น forex/stock/crypto)
    corrThreshold: 0.8, maxCorrelatedRiskPct: 0.01,   // คู่ที่ |corr| ≥ threshold และทิศทางทำให้ความเสี่ยงซ้อนกัน นับเป็น \"ความเสี่ยงเดียวกัน\" รวมกันไม่เกินค่านี้
    dailyLossPct: 0.03,             // ขาดทุนสุทธิรายวัน (UTC) ถึงเพดาน → ไม่เปิดไม้ใหม่จนถึงวันถัดไป
    maxDrawdownPct: 0.10,           // drawdown จากจุดสูงสุดของ equity ถึงเพดาน → หยุดทั้งหมดจนกว่าจะรีเซ็ตด้วยมือ
    maxConsecLosses: 5, pauseMs: 4 * 3600000,           // แพ้ติดกัน N ไม้ → พักเปิดไม้ใหม่
    reduceAfterLosses: 3, reduceMult: 0.5,              // แพ้ติดกัน ≥ 3 → ลดความเสี่ยงต่อไม้เหลือครึ่ง
    minSizeFraction: 0.25,          // ถ้าลิมิตอื่นบีบให้ไม้เล็กกว่า 25% ของความเสี่ยงต่อไม้ที่ตั้ง → ไม่เปิด (กันไม้จิ๋วที่ใช้ที่ว่างเศษๆ ของลิมิต)
  };

  /* ---------- สเปกสัญลักษณ์ + ต้นทุน ---------- */
  const NEED = ['tickSize', 'tickValue', 'minVol', 'maxVol', 'volStep', 'commissionPerLot', 'spread', 'slippage'];
  function validateSpec(s) {
    const miss = [];
    if (!s || typeof s !== 'object') return { ok: false, missing: ['spec'] };
    if (!s.assetClass) miss.push('assetClass');
    for (const k of NEED) if (!(typeof s[k] === 'number' && isFinite(s[k]))) miss.push(k);
    for (const k of ['tickSize', 'tickValue', 'minVol', 'volStep']) if (typeof s[k] === 'number' && !(s[k] > 0)) miss.push(k + '>0');
    for (const k of ['commissionPerLot', 'spread', 'slippage']) if (typeof s[k] === 'number' && s[k] < 0) miss.push(k + '>=0');
    if (typeof s.maxVol === 'number' && typeof s.minVol === 'number' && s.maxVol < s.minVol) miss.push('maxVol>=minVol');
    if (s.assetClass !== 'stock' && !(typeof s.swapLong === 'number' && typeof s.swapShort === 'number')) miss.push('swapLong/swapShort');   // หุ้นเงินสดไม่มีค่าเงินคืน/ฟันดิ่ง · FX/คริปโต/CFD ต้องระบุ (0 ได้ถ้าระบุเอง)
    return { ok: miss.length === 0, missing: miss };
  }
  // ต้นทุนต่อ 1 lot ไป-กลับ (สกุลเงินบัญชี): สเปรดเต็ม 1 ครั้ง + slippage รวมสองฝั่ง + คอมมิชชั่น + ค่าเงินคืนตามจำนวนคืนที่ถือ (swap ติดลบ = เสีย)
  function costPerLot(s, dir, nights) {
    const ticks = (s.spread + s.slippage) / s.tickSize;
    const swap = dir > 0 ? s.swapLong || 0 : s.swapShort || 0;
    return ticks * s.tickValue + s.commissionPerLot + (nights > 0 ? -swap * nights : 0);
  }
  const floorStep = (x, step) => Math.floor(x / step + EPS) * step;
  const dp = (step) => { let n = 0; while (n < 8 && Math.abs(Math.round(step * Math.pow(10, n)) - step * Math.pow(10, n)) > 1e-9) n++; return n; };
  // ขนาดไม้: ความเสี่ยงที่ตั้ง = equity × riskPct · ขาดทุนต่อ lot = ระยะ SL (tick × tickValue) + ต้นทุนต่อ lot (ไม่เสี่ยงเกินแม้ต้นทุนกิน)
  function positionSize(a) {
    const v = validateSpec(a.spec);
    if (!v.ok) return { ok: false, reason: 'spec_missing', missing: v.missing };
    const s = a.spec, stop = Math.abs(a.entry - a.sl);
    if (!(a.equity > 0) || !(a.riskMoney > 0) || !(stop > 0)) return { ok: false, reason: 'bad_input' };
    const stopTicks = stop / s.tickSize, lossStop = stopTicks * s.tickValue, cost = costPerLot(s, a.dir, 0), lossPerLot = lossStop + cost;
    let lots = floorStep(a.riskMoney / lossPerLot, s.volStep);
    if (lots > s.maxVol) lots = floorStep(s.maxVol, s.volStep);
    if (lots < s.minVol - EPS) return { ok: false, reason: 'below_min_volume', minRiskMoney: s.minVol * lossPerLot, lossPerLot };
    lots = +lots.toFixed(dp(s.volStep));
    return { ok: true, lots, lossPerLot, stopTicks, riskMoney: lots * lossPerLot, costMoney: lots * cost, costR: cost / lossStop };
  }

  /* ---------- ความสัมพันธ์ (causal: ใช้เฉพาะแท่งที่ t ≤ เวลาตัดสินใจ) ---------- */
  function corr(a, b) {
    const n = Math.min(a.length, b.length); if (n < 10) return null;
    let ma = 0, mb = 0; for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; } ma /= n; mb /= n;
    let sab = 0, saa = 0, sbb = 0; for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; sab += x * y; saa += x * x; sbb += y * y; }
    return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : null;
  }
  // series = { SYM: [{t,c,...}] } · คืนฟังก์ชัน (a, b, t) → corr ของผลตอบแทน (log) ในหน้าต่าง `win` แท่งที่ปิดแล้วและ t ≤ t ที่ถาม · จัดแนวด้วยเวลา · null ถ้าข้อมูลไม่พอ
  function corrProvider(series, win) {
    const idx = {}; for (const k of Object.keys(series)) { const m = new Map(); series[k].forEach((x, i) => m.set(x.t, i)); idx[k] = m; }
    const cache = new Map();
    return (a, b, t) => {
      if (a === b) return 1;
      const key = a + '|' + b + '|' + t; if (cache.has(key)) return cache.get(key);
      const A = series[a], B = series[b]; let r = null;
      if (A && B) {
        const ia = idx[a], ib = idx[b], ra = [], rb = [];
        let pa = ia.get(t); if (pa == null) { let lo = 0, hi = A.length - 1; pa = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (A[m].t <= t) { pa = m; lo = m + 1; } else hi = m - 1; } }
        for (let i = pa; i > 0 && ra.length < win; i--) {
          const j = ib.get(A[i].t), jp = ib.get(A[i - 1].t);
          if (j == null || jp == null) continue;
          ra.push(Math.log(A[i].c / A[i - 1].c)); rb.push(Math.log(B[j].c / B[jp].c));
        }
        r = corr(ra, rb);
      }
      cache.set(key, r); if (cache.size > 50000) cache.clear();
      return r;
    };
  }

  /* ---------- ตัวจัดการความเสี่ยง ---------- */
  class RiskManager {
    constructor(equity, limits, opts) {
      this.limits = Object.assign({}, LIMITS, limits || {}); this.limits.perClassRiskPct = Object.assign({}, LIMITS.perClassRiskPct, (limits || {}).perClassRiskPct || {});
      this.equity = equity; this.peak = equity; this.dayId = null; this.dayStart = equity; this.dayPnl = 0;
      this.open = []; this.consec = 0; this.pausedUntil = 0; this.halt = null; this.dayBlocked = false;
      this.seen = new Set(); this.tokens = new Map(); this.seq = 0; this.log = [];
      this.corrFn = (opts && opts.corr) || null;
    }
    _log(t, type, o) { this.log.push(Object.assign({ n: this.log.length, t, type }, o)); }
    _roll(t) { const day = Math.floor(t / 86400000); if (day !== this.dayId) { this.dayId = day; this.dayStart = this.equity; this.dayPnl = 0; this.dayBlocked = false; } }
    openRisk(filter) { let s = 0; for (const p of this.open) if (!filter || filter(p)) s += p.riskMoney; return s; }
    riskPctNow() { const L = this.limits; return L.riskPct * (this.consec >= L.reduceAfterLosses ? L.reduceMult : 1); }
    // req = { key, symbol, spec, dir, entry, sl, t }
    evaluate(req) {
      const L = this.limits, t = req.t, eq = this.equity; this._roll(t);
      const dec = { approved: false, reasons: [], symbol: req.symbol, dir: req.dir, t, key: req.key || null };
      const rej = (r, extra) => { dec.reasons.push(r); this._log(t, 'reject', Object.assign({ symbol: req.symbol, key: req.key || null, reason: r }, extra || {})); return dec; };
      if (req.key && this.seen.has(req.key)) return rej('duplicate');
      if (this.halt) return rej('halt:' + this.halt);
      if (eq <= 0) return rej('no_equity');
      if (this.peak > 0 && (this.peak - eq) / this.peak >= L.maxDrawdownPct - EPS) { this.halt = 'max_drawdown'; this._log(t, 'halt', { reason: this.halt }); return rej('halt:max_drawdown'); }
      if (this.dayBlocked || (this.dayStart > 0 && -this.dayPnl / this.dayStart >= L.dailyLossPct - EPS)) { this.dayBlocked = true; return rej('daily_loss'); }
      if (t < this.pausedUntil) return rej('paused_consecutive_losses');
      const v = validateSpec(req.spec); if (!v.ok) return rej('spec_missing', { missing: v.missing });
      const cls = req.spec.assetClass, clsCap = (L.perClassRiskPct[cls] != null ? L.perClassRiskPct[cls] : L.perClassRiskPct.default) * eq;
      // ลิมิตทุกตัวคิดเป็นเงินที่ \"ยังเหลือ\" ให้ไม้ใหม่ · เล็กสุดคือตัวที่บังคับ
      const caps = [
        ['per_trade', this.riskPctNow() * eq],
        ['symbol', L.perSymbolRiskPct * eq - this.openRisk((p) => p.symbol === req.symbol)],
        ['class', clsCap - this.openRisk((p) => p.cls === cls)],
        ['portfolio', L.maxOpenRiskPct * eq - this.openRisk()],
        ['daily_loss_room', L.dailyLossPct * this.dayStart + this.dayPnl],   // ถ้าไม้นี้แพ้เต็ม R ต้องไม่ทำให้ทะลุเพดานรายวัน
      ];
      if (this.corrFn) {   // ความเสี่ยงที่ทิศทางซ้อนกับไม้เดิม (corr สูงและทิศเดียวกัน หรือ corr ต่ำมากและทิศตรงข้าม) นับรวมเป็นก้อนเดียวกัน
        let same = 0, unknown = false;
        for (const p of this.open) {
          if (p.symbol === req.symbol) { if (p.dir === req.dir) same += p.riskMoney; continue; }
          const c = this.corrFn(req.symbol, p.symbol, t);
          if (c == null) { unknown = true; continue; }
          if (Math.abs(c) >= L.corrThreshold && c * p.dir * req.dir > 0) same += p.riskMoney;
        }
        if (unknown && L.corrUnknownBlocks) return rej('correlation_unknown');
        caps.push(['correlated', L.maxCorrelatedRiskPct * eq - same]);
      }
      let bind = caps[0];
      for (const c of caps) if (c[1] < bind[1]) bind = c;
      if (bind[1] <= EPS) return rej('limit:' + bind[0], { room: bind[1] });
      const sz = positionSize({ spec: req.spec, equity: eq, riskMoney: bind[1], entry: req.entry, sl: req.sl, dir: req.dir });
      if (!sz.ok) return rej(sz.reason === 'below_min_volume' && bind[0] !== 'per_trade' ? 'limit:' + bind[0] : sz.reason, { missing: sz.missing, minRiskMoney: sz.minRiskMoney, binding: bind[0] });
      if (bind[0] !== 'per_trade' && sz.riskMoney < L.minSizeFraction * caps[0][1] - EPS) return rej('limit:' + bind[0], { room: bind[1], sized: sz.riskMoney });
      const token = 'T' + (++this.seq);
      Object.assign(dec, { approved: true, token, lots: sz.lots, riskMoney: sz.riskMoney, costR: sz.costR, costMoney: sz.costMoney, binding: bind[0], cls, entry: req.entry, sl: req.sl });
      this.tokens.set(token, dec); if (req.key) this.seen.add(req.key);
      this._log(t, 'approve', { symbol: req.symbol, key: req.key || null, lots: sz.lots, riskMoney: +sz.riskMoney.toFixed(4), binding: bind[0] });
      return dec;
    }
    // เปิดไม้ได้เฉพาะด้วย token ที่ evaluate อนุมัติแล้ว (ใช้ได้ครั้งเดียว)
    openPosition(token, id, t) {
      const d = this.tokens.get(token);
      if (!d || !d.approved) throw new Error('risk: no approval for this order');
      this.tokens.delete(token);
      if (this.halt) throw new Error('risk: halted (' + this.halt + ')');
      this.open.push({ id, symbol: d.symbol, cls: d.cls, dir: d.dir, riskMoney: d.riskMoney, lots: d.lots, t });
      this._log(t, 'open', { id, symbol: d.symbol });
    }
    closePosition(id, pnl, t) {
      const k = this.open.findIndex((p) => p.id === id); if (k < 0) throw new Error('risk: unknown position ' + id);
      this.open.splice(k, 1); this._roll(t);
      this.equity += pnl; this.dayPnl += pnl; if (this.equity > this.peak) this.peak = this.equity;
      this.consec = pnl > 0 ? 0 : this.consec + 1;
      if (this.consec >= this.limits.maxConsecLosses) { this.pausedUntil = t + this.limits.pauseMs; this._log(t, 'pause', { until: this.pausedUntil, consec: this.consec }); this.consec = 0; }
      if (this.dayStart > 0 && -this.dayPnl / this.dayStart >= this.limits.dailyLossPct - EPS) { this.dayBlocked = true; this._log(t, 'day_blocked', { dayPnl: +this.dayPnl.toFixed(4) }); }
      if (this.peak > 0 && (this.peak - this.equity) / this.peak >= this.limits.maxDrawdownPct - EPS && !this.halt) { this.halt = 'max_drawdown'; this._log(t, 'halt', { reason: this.halt, equity: +this.equity.toFixed(4) }); }
      this._log(t, 'close', { id, pnl: +pnl.toFixed(4), equity: +this.equity.toFixed(4) });
    }
    emergencyStop(reason, t) { this.halt = 'emergency:' + (reason || 'manual'); this._log(t || 0, 'halt', { reason: this.halt }); }
    resetHalt(who, t) { if (!who) throw new Error('risk: resetHalt requires an operator id'); this._log(t || 0, 'reset', { who, was: this.halt }); this.halt = null; this.peak = this.equity; }   // รีเซ็ตด้วยมือเท่านั้น · ตั้งจุดสูงสุดใหม่ที่ equity ปัจจุบัน
    snapshot() { return JSON.parse(JSON.stringify({ limits: this.limits, equity: this.equity, peak: this.peak, dayId: this.dayId, dayStart: this.dayStart, dayPnl: this.dayPnl, open: this.open, consec: this.consec, pausedUntil: this.pausedUntil, halt: this.halt, dayBlocked: this.dayBlocked, seen: [...this.seen], seq: this.seq, log: this.log })); }
    static restore(s, opts) { const r = new RiskManager(s.equity, s.limits, opts); Object.assign(r, { peak: s.peak, dayId: s.dayId, dayStart: s.dayStart, dayPnl: s.dayPnl, open: s.open, consec: s.consec, pausedUntil: s.pausedUntil, halt: s.halt, dayBlocked: s.dayBlocked, seq: s.seq, log: s.log }); r.seen = new Set(s.seen); return r; }
  }

  /* ---------- จำลองพอร์ต: ไม้จาก engine หลายสัญลักษณ์ ผ่านด่านความเสี่ยงเดียวกัน ----------
   * trades = [{ symbol, dir, t (เวลาเข้า), exitT, entry, sl, r (สุทธิ R ตามต้นทุนของ engine), cost (R ที่ engine หักไว้) }] · specs = { SYM: spec }
   * ผลต่อไม้ = (r + cost) [กำไรก่อนต้นทุน ในหน่วย R ของระยะ SL] − ต้นทุนตามสเปกจริง (costR) → ไม่นับต้นทุนซ้ำกับของ engine
   * R ของไม้ = ระยะ SL ล้วน (ไม่รวมต้นทุน) · เงิน = R × lots × stopTicks × tickValue
   */
  function nightsBetween(a, b) { let n = 0; for (let t = Math.ceil((a - 22 * 3600000) / 86400000) * 86400000 + 22 * 3600000; t <= b; t += 86400000) if (t > a) n++; return n; }   // จำนวนครั้งที่ข้ามเวลา rollover 22:00 UTC
  function simulate(trades, specs, startEquity, limits, opts) {
    const o = opts || {}, rm = new RiskManager(startEquity, limits, { corr: o.corr });
    if (o.corrUnknownBlocks) rm.limits.corrUnknownBlocks = true;
    const ev = trades.map((x, k) => Object.assign({ k }, x)).sort((a, b) => a.t - b.t || (a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0) || a.k - b.k);
    const pend = [], out = { taken: [], rejected: [], equity: [], reasons: {} };
    const flush = (upTo) => {   // ปิดไม้ที่จบก่อนเวลา upTo ตามลำดับเวลาจบ
      pend.sort((a, b) => a.x.exitT - b.x.exitT || a.id - b.id);
      while (pend.length && pend[0].x.exitT <= upTo) {
        const p = pend.shift(), x = p.x, s = specs[x.symbol], stopTicks = Math.abs(x.entry - x.sl) / s.tickSize;
        const nights = nightsBetween(x.t, x.exitT), extraFin = nights > 0 ? -((x.dir > 0 ? s.swapLong : s.swapShort) || 0) * nights : 0;
        const stopMoney = p.dec.lots * stopTicks * s.tickValue;
        const costMoney = p.dec.lots * (costPerLot(s, x.dir, 0)) + p.dec.lots * extraFin;
        const gross = (x.r + (x.cost || 0)) * stopMoney, pnl = gross - costMoney;
        rm.closePosition(p.id, pnl, x.exitT);
        out.taken.push({ id: p.id, symbol: x.symbol, dir: x.dir, t: x.t, exitT: x.exitT, lots: p.dec.lots, riskMoney: p.dec.riskMoney, pnl, netR: stopMoney > 0 ? pnl / stopMoney : 0, binding: p.dec.binding });
        out.equity.push({ t: x.exitT, equity: rm.equity });
      }
    };
    let id = 0;
    for (const x of ev) {
      flush(x.t);
      const dec = rm.evaluate({ key: x.symbol + ':' + x.t + ':' + x.dir, symbol: x.symbol, spec: specs[x.symbol], dir: x.dir, entry: x.entry, sl: x.sl, t: x.t });
      if (!dec.approved) { const r = dec.reasons[0]; out.reasons[r] = (out.reasons[r] || 0) + 1; out.rejected.push({ symbol: x.symbol, t: x.t, reason: r }); continue; }
      id++; rm.openPosition(dec.token, id, x.t); pend.push({ id, x, dec });
    }
    flush(Infinity);
    const pnl = out.taken.reduce((a, b) => a + b.pnl, 0);
    let pk = startEquity, dd = 0; for (const q of out.equity) { if (q.equity > pk) pk = q.equity; dd = Math.max(dd, (pk - q.equity) / pk); }
    return Object.assign(out, { rm, startEquity, endEquity: rm.equity, pnl, maxDDPct: dd, halted: rm.halt, signals: trades.length });
  }

  root.NoarRisk = { LIMITS, validateSpec, costPerLot, positionSize, corr, corrProvider, RiskManager, simulate, nightsBetween };
  if (typeof module !== 'undefined') module.exports = root.NoarRisk;
})(typeof window !== 'undefined' ? window : globalThis);
