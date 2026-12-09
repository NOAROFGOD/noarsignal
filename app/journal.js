/* NOARSignal Journal v1 — บันทึกข้อมูลทุกสัญญาณ/ไม้ "ก่อน" เริ่มเก็บสถิติ
 * หลักการ: บันทึกข้อเท็จจริง ณ เวลาตัดสินใจ (ราคา คะแนนแยกส่วน บริบท) + ผลลัพธ์หลังจบ + ต้นทุน — ไม่คำนวณ/อ้างสถิติใดๆ ในไฟล์นี้
 *  - ระเบียน 1 รายการ = 1 key (idempotent: บันทึกซ้ำ/ประมวลผลหน้าต่างเดิมซ้ำแล้วไม่เกิดข้อมูลซ้ำ)
 *  - ชนิดระเบียน k:  T = สัญญาณ/ไม้จริง (st: signal → open → closed | skip)
 *                    N = near-miss แตะโซนแต่ถูกคัดออก (wide/noroom/lowscore · lowscore มีผลสมมติ sh)
 *                    B = blocked ควรเป็นสัญญาณแต่ติด kill/cool (มีผลสมมติ sh)
 *  - src: live = ตัดสินใจหลังเปิดแอป · replay = คำนวณย้อนจากแท่งที่โหลดมาตอนเปิด · backtest = จากเครื่องมือ node
 *         สถิติจริงให้ใช้ live เท่านั้น (replay ขึ้นกับหน้าต่างข้อมูล ~1000 แท่ง จึงไม่คงที่ข้ามรอบ)
 *  - dq = จำนวนแท่งเติมช่องว่าง (สังเคราะห์) ใน 20 แท่งก่อนตัดสินใจ · ถ้า > 0 ข้อมูลช่วงนั้นไม่ใช่ราคาจริงทั้งหมด
 */
(function (root) {
  'use strict';
  const SCHEMA = 1;
  const r = (v, dp) => (v == null || !isFinite(v) ? null : +Number(v).toFixed(dp));

  /* ---------- สร้างระเบียนจากผลของ NoarEngine.analyze ---------- */
  // A = analyze(ctx) · meta = { sym, kind, dec, ctx, ver, cfg, liveFrom (ms) | src }
  function makeRecords(A, meta) {
    const dec = meta.dec != null ? meta.dec : 5, d = meta.ctx ? meta.ctx.d : null;
    const P = (v) => r(v, dec), R = (v) => r(v, 3);
    const srcOf = (bar) => meta.src || (meta.liveFrom != null && bar > meta.liveFrom ? 'live' : 'replay');
    const dq = (i) => { if (!d) return 0; let c = 0; for (let j = Math.max(0, i - 19); j <= i; j++) if (d[j] && d[j].f) c++; return c; };
    const feat = (f) => f && ({ ss: f.ss, hr: f.hr, bias: f.bias, h4: f.h4, m15: f.m15, cls: f.cls, ct: f.ct ? 1 : 0, strat: f.strat, rgm: f.rgm, zs: f.zs, zt: f.zt, zl: f.zl, htf: f.htf, zid: f.zid, rp: r(f.rp, 2), fvg: f.fvg, ob: f.ob, pdl: f.pdl, pd: f.pd, pos: r(f.pos, 2), reg: f.reg, vol: f.vol, eff: r(f.eff, 2), disp: f.disp, atr: r(f.atr, dec + 1), ap: r(f.atrPct * 1e4, 2) });
    // โซนเป็นอาร์เรย์ [lo, hi, strength, touches, flip] (res/near/blocked) หรืออ็อบเจ็กต์ (open/last จาก signalAt) → ทำให้เป็นรูปเดียวกัน
    const zoneOf = (z) => (!z ? null : Array.isArray(z) ? [P(z[0]), P(z[1]), z[2], z[3], z[4]] : [P(z.lo), P(z.hi), z.strength, z.touches, z.flip ? 1 : 0]);
    const base = (k, bar, dir, i, x) => ({
      key: meta.sym + ':' + k + ':' + bar + ':' + dir, k, sym: meta.sym, kd: meta.kind, t: bar, dir, ver: meta.ver, cfg: meta.cfg, src: srcOf(bar), sv: SCHEMA, dq: dq(i),
      g: x.grade || null, sc: x.score != null ? Math.round(x.score) : null, pa: x.parts || null, su: x.setup || null, tr: x.trigCode || null,
      e: P(x.entry), sl: P(x.sl), tp1: P(x.tp1), tp2: P(x.tp2), rk: P(x.risk), z: zoneOf(x.zone), f: feat(x.feat), sig: x.sig || null,
    });
    const shadow = (o) => o && ({ xk: o.kind, nr: R(o.r), c: R(o.cost), nb: o.bars, mfe: R(o.mfe), mae: R(o.mae), amb: o.both ? 1 : 0, ef: P(o.entry), sl: R(o.slipR) });
    const out = [];

    // ไม้ที่จบแล้ว
    for (const x of A.res || []) {
      const o = base('T', x.bar, x.dir, x.i, x);
      o.st = 'closed'; o.ef = P(x.entry); o.xt = x.exitT; o.xk = x.kind; o.xw = x.why || null; o.nb = x.bars; o.c = R(x.cost); o.nr = R(x.r); o.gr = R(x.r + x.cost);
      o.mfe = R(x.mfe); o.mae = R(x.mae); o.amb = x.both ? 1 : 0; o.gap = x.gap ? 1 : 0; o.slip = R(x.slipR); o.ra = P(x.riskA);
      out.push(o);
    }
    // ไม้ที่ถืออยู่
    if (A.open) { const x = A.open, o = base('T', x.bar, x.dir, x.i, x); o.st = 'open'; o.ef = P(x.entryFill); o.slip = R(x.slipR); o.ra = P(x.riskA); out.push(o); }
    // สัญญาณล่าสุดที่รอแท่งถัดไปเปิด (ยังไม่รู้ราคาเข้า)
    if (A.last && A.last.dir) { const x = A.last, o = base('T', x.bar, x.dir, x.i, x); o.st = 'signal'; out.push(o); }
    // ข้าม: ราคาเปิดแท่งถัดไปหนีจากแผน (ไม่ได้เข้า)
    for (const x of A.skips || []) { const o = base('T', x.bar, x.dir, x.i, x); o.st = 'skip'; o.why = x.why; o.slip = R(x.slipR); out.push(o); }
    // near-miss: lowscore เก็บเต็ม (มีแผน+ผลสมมติ) · wide/noroom เก็บแบบย่อ และรวมแท่งติดกันที่โซน/เหตุผลเดียวกันเป็น 1 ระเบียน (rep = จำนวนแท่ง)
    const prevBy = {};
    for (const x of (A.near || []).slice().sort((p, q) => p.bar - q.bar || p.dir - q.dir)) {
      if (x.miss === 'lowscore') {
        const o = base('N', x.bar, x.dir, x.i, x);
        o.miss = x.miss; o.st = x.sh ? 'closed' : x.skipWhy ? 'skip' : 'pending';
        if (x.sh) o.sh = shadow(x.sh);
        out.push(o); continue;
      }
      const z0 = P(x.zone[0]), prev = prevBy[x.dir + x.miss];
      if (prev && Math.abs(prev.z0 - z0) <= 0.5 * (meta.ctx ? meta.ctx.atr[x.i] : 0) && x.bar - prev.last <= 9 * 300000) { prev.rec.rep++; prev.last = x.bar; continue; }
      const o = { key: meta.sym + ':N:' + x.bar + ':' + x.dir, k: 'N', sym: meta.sym, kd: meta.kind, t: x.bar, dir: x.dir, ver: meta.ver, cfg: meta.cfg, src: srcOf(x.bar), sv: SCHEMA, dq: dq(x.i),
        miss: x.miss, st: 'na', z: zoneOf(x.zone), rep: 1 };
      out.push(o); prevBy[x.dir + x.miss] = { z0, last: x.bar, rec: o };
    }
    // blocked
    for (const x of A.blocked || []) {
      const o = base('B', x.bar, x.dir, x.i, x);
      o.miss = x.reason; o.st = x.sh ? 'closed' : x.skipWhy ? 'skip' : 'pending';
      if (x.sh) o.sh = shadow(x.sh);
      out.push(o);
    }
    return out;
  }

  // รวมระเบียนใหม่เข้ากับของเดิม: src เก็บค่าแรกที่เห็น · ไม่ให้ระเบียนที่ปิดแล้วถอยกลับเป็นสถานะเปิด
  const RANK = { na: 3, skip: 3, closed: 3, open: 2, signal: 1, pending: 1 };
  function merge(old, nw) {
    if (!old) return nw;
    if ((RANK[old.st] || 0) > (RANK[nw.st] || 0)) return old;
    return Object.assign({}, nw, { src: old.src === 'live' || nw.src !== 'live' ? old.src : nw.src });
  }

  const toJSONL = (recs) => recs.map((x) => JSON.stringify(x)).join('\n') + (recs.length ? '\n' : '');

  /* ---------- ที่เก็บในเบราว์เซอร์ (IndexedDB) — เก็บยาวกว่าหน้าต่าง 1000 แท่งของแอป ---------- */
  const DB = 'noar_journal', ST = 'rec';
  let dbp = null;
  function open() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      if (typeof indexedDB === 'undefined') return rej(new Error('no indexedDB'));
      const q = indexedDB.open(DB, 1);
      q.onupgradeneeded = () => { const s = q.result.createObjectStore(ST, { keyPath: 'key' }); s.createIndex('t', 't'); s.createIndex('k', 'k'); };
      q.onsuccess = () => res(q.result);
      q.onerror = () => rej(q.error);
    });
    dbp.catch(() => { dbp = null; });
    return dbp;
  }
  async function putMany(recs) {
    if (!recs.length) return 0;
    const db = await open();
    return new Promise((res, rej) => {
      const tx = db.transaction(ST, 'readwrite'), s = tx.objectStore(ST);
      let n = 0;
      for (const x of recs) {
        const g = s.get(x.key);
        g.onsuccess = () => { const m = merge(g.result, x); if (m !== g.result) { s.put(m); n++; } };
      }
      tx.oncomplete = () => res(n);
      tx.onerror = () => rej(tx.error);
      tx.onabort = () => rej(tx.error || new Error('aborted'));
    });
  }
  async function all() {
    const db = await open();
    return new Promise((res, rej) => { const q = db.transaction(ST).objectStore(ST).getAll(); q.onsuccess = () => res(q.result.sort((a, b) => a.t - b.t)); q.onerror = () => rej(q.error); });
  }
  async function counts() {
    const a = await all(), c = { total: a.length, live: 0, replay: 0, T: 0, N: 0, B: 0, closedLive: 0 };
    for (const x of a) { c[x.src] = (c[x.src] || 0) + 1; c[x.k]++; if (x.src === 'live' && x.k === 'T' && x.st === 'closed') c.closedLive++; }
    return c;
  }
  async function clear() { const db = await open(); return new Promise((res, rej) => { const q = db.transaction(ST, 'readwrite').objectStore(ST).clear(); q.onsuccess = () => res(); q.onerror = () => rej(q.error); }); }
  // ไฟล์ดาวน์โหลด: gzip ถ้าเบราว์เซอร์รองรับ ไม่งั้น .jsonl ธรรมดา
  async function exportBlob() {
    const text = toJSONL(await all());
    if (typeof CompressionStream !== 'undefined') {
      try { const b = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).blob(); return { blob: b, ext: 'jsonl.gz' }; } catch (e) {}
    }
    return { blob: new Blob([text], { type: 'application/x-ndjson' }), ext: 'jsonl' };
  }

  root.NoarJournal = { SCHEMA, makeRecords, merge, toJSONL, putMany, all, counts, clear, exportBlob };
  if (typeof module !== 'undefined') module.exports = root.NoarJournal;
})(typeof window !== 'undefined' ? window : globalThis);
