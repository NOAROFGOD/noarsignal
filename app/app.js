(function () {
  'use strict';
  const E = window.NoarEngine;

  /* ---------- รายการสินทรัพย์ (ดึงจาก Binance ทั้งหมด) ---------- */
  const C = (api, label, name, dec, g) => ({ g: g || 'Crypto ยอดนิยม', label, name, src: 'bn', api, dec, kind: 'crypto', cur: ['USD'] });
  const FX = (s, name, g, dec) => ({ g: g || 'คู่เงิน Forex', label: s, name: name || s.slice(0, 3) + '/' + s.slice(3), src: 'yf', api: s + '=X', dec: dec != null ? dec : (s.endsWith('JPY') ? 3 : 5), kind: 'fx', cur: [s.slice(0, 3), s.slice(3)] });
  const M = (s, name, dec, pt, bn) => ({ g: 'ทองคำ (Spot)', label: s, name, src: 'yf', api: s + '=X', dec, pt, bn, kind: 'fx', cur: ['USD'] });   // โลหะ Spot (ไม่ใช่ฟิวเจอร์ส) · pt = ขนาด 1 จุดของ SL/TP คงที่
  const SYMS = {   // v22: Crypto (BTC ก่อน) แสดงเป็นกลุ่มแรกในรายการ แล้วตามด้วย Forex
    BTC: C('BTCUSDT', 'BTC', 'Bitcoin', 1), ETH: C('ETHUSDT', 'ETH', 'Ethereum', 2), SOL: C('SOLUSDT', 'SOL', 'Solana', 2), XRP: C('XRPUSDT', 'XRP', 'XRP', 4),
    ...Object.fromEntries('BNB:BNB DOGE:Dogecoin ADA:Cardano TRX:TRON AVAX:Avalanche LINK:Chainlink DOT:Polkadot TON:Toncoin SUI:Sui SHIB:Shiba_Inu LTC:Litecoin BCH:Bitcoin_Cash NEAR:NEAR UNI:Uniswap APT:Aptos ICP:Internet_Computer ETC:Ethereum_Classic XLM:Stellar HBAR:Hedera PEPE:Pepe FIL:Filecoin ARB:Arbitrum OP:Optimism ATOM:Cosmos INJ:Injective RENDER:Render AAVE:Aave POL:Polygon TAO:Bittensor FET:Fetch.ai SEI:Sei TIA:Celestia WLD:Worldcoin JUP:Jupiter ENA:Ethena ONDO:Ondo BONK:Bonk WIF:dogwifhat FLOKI:Floki ALGO:Algorand VET:VeChain GRT:The_Graph LDO:Lido_DAO CRV:Curve SAND:The_Sandbox MANA:Decentraland AXS:Axie_Infinity THETA:Theta STX:Stacks IMX:Immutable RUNE:THORChain PENDLE:Pendle ENS:ENS GALA:Gala CHZ:Chiliz S:Sonic ZEC:Zcash DASH:Dash'.split(' ').map((x) => { const [k, n] = x.split(':'); return [k, Object.assign(C(k + 'USDT', k, n.replace(/_/g, ' '), 4, 'Crypto อื่นๆ'), { auto: true })]; })),
    XAUUSD: M('XAUUSD', 'Gold Spot', 2, 0.05, 'PAXGUSDT'),
    ...Object.fromEntries('EURUSD GBPUSD USDJPY AUDUSD USDCAD USDCHF NZDUSD EURJPY GBPJPY AUDJPY EURGBP EURCHF EURAUD EURCAD EURNZD GBPAUD GBPCAD GBPCHF GBPNZD AUDCAD AUDCHF AUDNZD CADJPY CHFJPY NZDJPY CADCHF NZDCAD NZDCHF'.split(' ').map((k) => [k, FX(k)])),
  };
  const HOSTS = {
    bn: ['https://data-api.binance.vision', 'https://api.binance.com', 'https://api-gcp.binance.com', 'https://api1.binance.com'],
  };
  const BAR = 300000, ENTRY_WIN = 90000, KEEP = 2500, WINDOW = 200, CHASE_R = 0.35;
  const GUARD_BEFORE = 15 * 60000, GUARD_AFTER = 15 * 60000; // งดเทรดรอบข่าวแรง

  const $ = (s) => document.querySelector(s);
  const pad = (n) => String(n).padStart(2, '0');
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const cache = {};
  const setT = (id, v) => { const el = $(id); if (el && cache[id + 't'] !== v) { cache[id + 't'] = v; el.textContent = v; } };
  const setH = (id, v) => { const el = $(id); if (el && cache[id + 'h'] !== v) { cache[id + 'h'] = v; el.innerHTML = v; } };
  const setC = (id, v) => { const el = $(id); if (el && cache[id + 'c'] !== v) { cache[id + 'c'] = v; el.className = v; } };
  const setW = (id, v) => { const el = $(id); if (el && cache[id + 'w'] !== v) { cache[id + 'w'] = v; el.style.width = v; } };

  /* ---------- ค่าที่ผู้ใช้ตั้ง ---------- */
  const pref = { sym: 'BTC', sound: false, sys: false, wake: false, turbo: false };
  try {
    const old = JSON.parse(localStorage.getItem('noar_m1') || '{}');
    if (SYMS[old.sym]) pref.sym = old.sym;
    if (old.sound) pref.sound = true;
    Object.assign(pref, JSON.parse(localStorage.getItem('noar_m2') || '{}'));
  } catch (e) {}
  if (!SYMS[pref.sym]) pref.sym = 'EURUSD';
  const savePref = () => { try { localStorage.setItem('noar_m2', JSON.stringify(pref)); } catch (e) {} };
  const S = () => SYMS[pref.sym];

  let cs = [], off = 0, fetching = false, lastFetch = 0, lastTry = 0, online = true, tFetch = 0;
  let openT = null, lastPrepBar = 0;
  let todayS = E.stats([]);
  let cur = { dir: 0, lvl: 0, bar: 0, conf: 0, setup: '', why: [], status: '', info: null, cooled: false };
  let res = [], stats = E.stats([]);
  let streak = 0, armed = false, lastAlertBar = 0, closedLen = 0;
  let news = [], me = null, lastRes = null, lastResT = 0;
  const fired = {};
  const J = window.NoarJournal;
  let liveFrom = null;            // เวลาปิดของแท่งแรกที่คำนวณหลังเปิดแอป/สลับคู่ — ระเบียนก่อนหน้านี้นับเป็น replay
  const jSeen = new Set();        // กันเขียนซ้ำในหน่วยความจำ (ฐานข้อมูลก็กันซ้ำด้วย key อยู่แล้ว)

  const now = () => Date.now() + off;
  const dec = () => S().dec;
  const fmt = (n, d) => Number(n).toLocaleString('en-US', { minimumFractionDigits: d == null ? dec() : d, maximumFractionDigits: d == null ? dec() : d });

  /* ---------- ดึงข้อมูล ---------- */
  async function fetchJSON(url, ms) {
    const ac = new AbortController(), timer = setTimeout(() => ac.abort(), ms || 5000);
    try {
      const r = await fetch(url, { cache: 'no-store', signal: ac.signal });
      if (r.status === 401) { location.replace('/'); throw new Error('unauthorized'); }
      if (!r.ok) { let m = ''; try { m = ((await r.json()).error || '').slice(0, 140); } catch (e) {} throw new Error('HTTP ' + r.status + (m ? ' ' + m : '')); }
      return await r.json();
    } finally { clearTimeout(timer); }
  }
  // ดึงแท่ง M5 ของ Binance ย้อนหลัง n แท่ง (ครั้งละ ≤1000 → ต่อหน้าด้วย endTime) · H4 ต้องมี ≥ ~1,100 แท่ง M5 ถึงมีเทรนด์
  async function bnM5(api, n) {
    let all = [], end = '';
    while (all.length < n) {
      const raw = await getJSON('/api/v3/klines?symbol=' + api + '&interval=5m&limit=' + Math.min(1000, n - all.length) + end);
      if (!raw.length) break;
      all = raw.concat(all); end = '&endTime=' + (raw[0][0] - 1);
      if (raw.length < 1000) break;
    }
    return all;
  }
  async function getJSON(path, mk) {
    mk = mk || 'bn';
    let err;
    for (const h of HOSTS[mk].slice()) {
      try {
        const d = await fetchJSON(h + path);
        if (HOSTS[mk][0] !== h) HOSTS[mk] = [h].concat(HOSTS[mk].filter((x) => x !== h));
        return d;
      } catch (e) { err = e; }
    }
    throw err;
  }
  // Forex: นาทีที่ไม่มีดีลจะไม่มีแท่ง → เติมแท่งเรียบจากราคาปิดก่อนหน้า (เฉพาะช่องว่างสั้น ≤ 5 นาที) ให้ลำดับแท่งต่อเนื่อง สัญญาณจะไม่หาย
  function fillGaps(a) {
    const out = [];
    for (let i = 0; i < a.length; i++) {
      const c = a[i], p = out[out.length - 1];
      if (p) { const k = Math.round((c.t - p.t) / BAR) - 1; if (k > 0 && k <= 12) for (let j = 1; j <= k; j++) out.push({ t: p.t + j * BAR, o: p.c, h: p.c, l: p.c, c: p.c, f: 1 }); }
      out.push(c);
    }
    return out;
  }
  const autoDec = (p) => (p >= 1000 ? 1 : p >= 20 ? 2 : p >= 1 ? 4 : p >= 0.1 ? 5 : p >= 0.01 ? 6 : 8);
  const parseK = (k) => ({ t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4] });
  const kpath = (iv, n) => S().src === 'yf' ? '/api/candles?s=' + encodeURIComponent(S().api) : '/api/v3/klines?symbol=' + S().api + '&interval=' + iv + '&limit=' + n;
  async function syncTime() {
    try {
      const t0 = Date.now(), d = await getJSON('/api/v3/time'), t1 = Date.now();
      off = d.serverTime + (t1 - t0) / 2 - t1; // ชดเชยนาฬิกาเครื่องที่เดินเพี้ยน
    } catch (e) {}
  }

  /* v46: ทอง Spot — ถ้าเซิร์ฟเวอร์ดึงไม่ได้ ให้ดึง PAXG (ทองจริงเป็นโทเคน) จาก Binance ในเบราว์เซอร์ แล้วปรับระดับให้ตรงราคาสด Spot · ไม่ใช้ฟิวเจอร์ส · ตัดแท่งล้ำเวลา */
  async function yfRaw(src, need, hist) {
    const q = encodeURIComponent(src.api);
    try {
      const d = await fetchJSON('/api/candles?' + (hist ? 'h=1&' : '') + 's=' + q, hist ? 20000 : 9000);
      if (!d.ok) throw new Error('feed');
      return d.candles;
    } catch (e) {
      if (!src.bn || e.message === 'unauthorized') throw e;
      const [raw, lv] = await Promise.all([need ? bnM5(src.bn, hist ? 5000 : KEEP) : getJSON('/api/v3/klines?symbol=' + src.bn + '&interval=5m&limit=6'), fetchJSON('/api/candles?live=1&s=' + q, 6000)]);
      if (!lv.ok || !(lv.mid > 0) || !raw.length) throw e;
      const k = lv.mid / +raw[raw.length - 1][4];
      if (!(k > 0.97 && k < 1.03)) throw e;
      const slot = Math.floor(now() / BAR) * BAR;
      return raw.filter((r) => +r[0] <= slot).map((r) => [+r[0], r[1] * k, r[2] * k, r[3] * k, r[4] * k]);
    }
  }

  async function refresh(full) {
    if (fetching) return;
    fetching = true; lastTry = Date.now();
    const sym = pref.sym, src = S();
    try {
      const need = full || !cs.length;
      let raw;
      if (src.src === 'yf') raw = await yfRaw(src, need);
      else raw = need ? await bnM5(src.api, KEEP) : await getJSON(kpath('5m', 6), src.src);
      const arr = raw.map(parseK);
      if (sym !== pref.sym || !arr.length) return;
      if (!need && arr[0].t > cs[cs.length - 1].t + BAR) { cs = []; return; } // ขาดหายหลายแท่ง → โหลดใหม่ทั้งชุด
      if (need) cs = arr;
      else for (const c of arr) {
        let j = cs.length - 1;
        while (j >= 0 && cs[j].t > c.t) j--;
        if (j >= 0 && cs[j].t === c.t) cs[j] = c; // แทนแท่งที่เคยยังไม่ปิดด้วยค่าสุดท้าย
        else if (j === cs.length - 1) cs.push(c);
      }
      if (src.src === 'yf') cs = fillGaps(cs);
      if (cs.length > KEEP) cs = cs.slice(-KEEP);
      tFetch = now(); lastFetch = Date.now(); online = true;
      if (src.auto) src.dec = autoDec(cs[cs.length - 1].c);
      recompute();
    } catch (e) { online = false; }
    finally { fetching = false; }
  }

  /* ---------- กลยุทธ์อัตโนมัติ: ดึงประวัติ → ให้ worker เลือกค่า → ใช้เฉพาะชุดที่ผ่านข้อมูลทดสอบ ---------- */
  const O = window.NoarOptimizer, BASE = Object.assign({}, E.CFG), opt = {};
  let worker = null, optBusy = false;
  // v57: โหมดบ้าไม้ (สวิตช์ที่หน้า Signal) · ผ่อนคะแนนขั้นต่ำ + ด่านต้นทุน → ไม้ถี่ขึ้น ~2 เท่า · แบ็กเทสต์ 83 วัน: 351 ไม้ avgR +0.03R PF 1.10 (โหมดปกติ 165 ไม้ +0.19R PF 1.89) · ผ่อน maxCostR ถึง 0.1 → ขาดทุน (−0.08R/ไม้)
  const TURBO = { minScore: 50, maxCostR: 0.07 };
  const USE_OPT = false;   // v20: ปิด Auto-strategy/ด่านตรวจ optimizer — เดิมต้องผ่านด่านนี้ก่อนถึงจะโชว์สัญญาณ ทำให้ออกไม้น้อยมาก
  const proven = () => true;   // แสดง/แจ้งสัญญาณเฉพาะเมื่อกลยุทธ์ผ่านการทดสอบ
  function applyStrategy(k) {
    k = k || pref.sym;
    const r = opt[k], kind = SYMS[k].kind;
    Object.assign(E.CFG, BASE, pref.turbo ? TURBO : null, { spreadPct: O.COST[kind] }, kind === 'fx' && SYMS[k].pt ? { maxHold: E.CFG.fixedPts.hold } : null, USE_OPT && r && r.ok ? r.p : null);
  }
  async function history(src) {
    if (src.src === 'yf') return (await yfRaw(src, true, true)).map(parseK);
    let all = [], end = '';
    for (let i = 0; i < 8; i++) {
      const raw = await getJSON('/api/v3/klines?symbol=' + src.api + '&interval=5m&limit=1000' + end);
      if (!raw.length) break;
      all = raw.map(parseK).concat(all); end = '&endTime=' + (raw[0][0] - 1);
    }
    return all;
  }
  async function runOptimizer() {
    const sym = pref.sym, src = S();
    if (!USE_OPT || optBusy || !window.Worker || (opt[sym] && Date.now() - opt[sym].at < 3 * 3600000)) return;
    optBusy = true;
    try {
      let h = (await history(src)).filter((c) => c.t + BAR < now());
      if (src.src === 'yf') h = fillGaps(h);
      worker = worker || new Worker('optimizer.js');
      const r = await new Promise((ok, no) => { worker.onmessage = (e) => ok(e.data); worker.onerror = no; worker.postMessage({ sym, candles: h, kind: src.kind }); });
      opt[sym] = Object.assign(r, { at: Date.now() });
      if (sym === pref.sym) { applyStrategy(); armed = false; liveFrom = null; if (cs.length) recompute(); }
    } catch (e) { worker = null; } finally { optBusy = false; }
  }
  const learn = {};
  async function loadLearn() {
    const kind = S().kind;
    try { learn[kind] = await fetchJSON('/api/learn?kind=' + kind, 9000); } catch (e) { learn[kind] = { err: 1 }; }
  }
  setInterval(loadLearn, 30 * 60000);
  setInterval(runOptimizer, 30000);

  /* ---------- บันทึกข้อมูล (ยังไม่ใช่สถิติ): ทุกสัญญาณ/ไม้/near-miss/blocked พร้อมบริบทและต้นทุน → IndexedDB ---------- */
  function logJournal(A, ctx) {
    if (!J) return;
    try {
      const recs = J.makeRecords(A, { sym: pref.sym, kind: S().kind, dec: S().dec, ctx, ver: E.CFG.version, cfg: E.cfgHash(), liveFrom });
      const fresh = recs.filter((x) => { const g = x.key + '|' + x.st + '|' + (x.sh ? x.sh.xk : ''); if (jSeen.has(g)) return false; jSeen.add(g); return true; });
      if (jSeen.size > 8000) jSeen.clear();
      // replay ที่จบแล้วส่งไปเติมผลให้ระเบียน live เดิมใน DB (กรณีปิดแอปก่อนไม้จบ)
      fresh.forEach((x) => { if (x.src === 'live' || (x.st === 'closed' && x.k !== 'N' && x.t > now() - 2 * 864e5)) upQ.push(x); });
      if (upQ.length > 600) upQ.splice(0, upQ.length - 600);
      if (fresh.length) J.putMany(fresh).then(() => kickBoard()).catch(() => { fresh.forEach((x) => jSeen.delete(x.key + '|' + x.st + '|' + (x.sh ? x.sh.xk : ''))); });
    } catch (e) {}
  }
  // ส่งระเบียน live ขึ้นฐานข้อมูลกลาง (Cloudflare D1) ทุก ~20 วินาที · ส่งไม่ผ่านจะเก็บคิวไว้ลองใหม่ (ข้อมูลในเครื่องยังอยู่ครบ)
  const upQ = []; let upBusy = false;
  async function flushUp() {
    if (upBusy || !upQ.length) return;
    upBusy = true;
    const batch = upQ.slice(0, 150);
    try {
      const r = await fetch('/api/journal', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ recs: batch }) });
      if (r.status === 401) { location.replace('/'); return; }
      if (r.ok || r.status === 400) upQ.splice(0, batch.length);   // 503 (ยังไม่ผูก DB) / ล่ม = เก็บคิวไว้
    } catch (e) {} finally { upBusy = false; }
  }
  setInterval(flushUp, 20000);
  async function renderJournal() {
    const el = $('#jinfo'); if (!el || !J) return;
    try {
      const c = await J.counts();
      el.textContent = 'บันทึกในเครื่อง ' + c.total + ' รายการ';
    } catch (e) { el.textContent = 'บันทึกข้อมูลในเครื่องไม่ได้ (โหมดส่วนตัว?)'; }
  }
  $('#jdl').addEventListener('click', async () => {
    try {
      const o = await J.exportBlob(), a = document.createElement('a');
      a.href = URL.createObjectURL(o.blob); a.download = 'noar-journal-' + new Date().toISOString().slice(0, 10) + '.' + o.ext;
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    } catch (e) { hint('ดาวน์โหลดข้อมูลไม่สำเร็จ'); }
  });
  /* v52: ดาวน์โหลดแท่ง M5 ย้อนหลังยาว (ทอง=PAXG, crypto หลัก, forex หลัก) ไว้ใช้ทดสอบกลยุทธ์กับข้อมูลจริง */
  $('#pdl').addEventListener('click', async () => {
    const b = $('#pdl'), txt = b.textContent; if (b.disabled) return; b.disabled = true;
    const jobs = [['GOLD_PAXG', 'bn', 'PAXGUSDT'], ['BTC', 'bn', 'BTCUSDT'], ['ETH', 'bn', 'ETHUSDT'], ['SOL', 'bn', 'SOLUSDT'], ['XRP', 'bn', 'XRPUSDT'], ['BNB', 'bn', 'BNBUSDT'], ['DOGE', 'bn', 'DOGEUSDT'], ['ADA', 'bn', 'ADAUSDT'], ['LINK', 'bn', 'LINKUSDT'], ['AVAX', 'bn', 'AVAXUSDT'], ['EURUSD', 'yf', 'EURUSD=X'], ['GBPUSD', 'yf', 'GBPUSD=X'], ['USDJPY', 'yf', 'USDJPY=X']];
    const data = {}, fail = []; let done = 0;
    const one = async ([name, kind, api]) => {
      try {
        let rows = [];
        if (kind === 'bn') {
          let end = '';
          for (let i = 0; i < 24; i++) {   // 24 × 1000 แท่ง ≈ 83 วัน
            const raw = await getJSON('/api/v3/klines?symbol=' + api + '&interval=5m&limit=1000' + end);
            if (!raw.length) break;
            rows = raw.map((k) => [+k[0], +k[1], +k[2], +k[3], +k[4]]).concat(rows); end = '&endTime=' + (raw[0][0] - 1);
            if (raw.length < 1000) break;
          }
        } else rows = (await fetchJSON('/api/candles?h=1&s=' + encodeURIComponent(api), 20000)).candles;
        if (rows.length) data[name] = rows; else fail.push(name);
      } catch (e) { fail.push(name); }
      done++; b.textContent = 'กำลังดึงข้อมูล ' + done + '/' + jobs.length;
    };
    try {
      const q = jobs.slice(); await Promise.all([0, 1, 2].map(async () => { while (q.length) await one(q.shift()); }));
      const txtJ = JSON.stringify({ tf: 'M5', at: new Date().toISOString(), fail, data });
      let blob, ext = 'json';
      if (window.CompressionStream) { blob = await new Response(new Blob([txtJ]).stream().pipeThrough(new CompressionStream('gzip'))).blob(); ext = 'json.gz'; } else blob = new Blob([txtJ], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'noar-prices-' + new Date().toISOString().slice(0, 10) + '.' + ext;
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      hint(fail.length ? 'ดึงไม่ได้: ' + fail.join(', ') : '');
    } catch (e) { hint('ดาวน์โหลดข้อมูลราคาไม่สำเร็จ'); }
    finally { b.disabled = false; b.textContent = txt; }
  });
  $('#jclr').addEventListener('click', async () => {
    if (!window.confirm('ลบข้อมูลที่บันทึกไว้ทั้งหมดในเครื่องนี้? (กู้คืนไม่ได้ — ดาวน์โหลดเก็บไว้ก่อนได้)')) return;
    try { await J.clear(); jSeen.clear(); } catch (e) {}
    renderJournal();
  });


  /* ---------- v24: Leaderboard TOP 4 (หน่วย R จากไม้ที่ปิดแล้วใน journal ของเครื่องนี้) · v37: เอากราฟกำไรสะสมออก ---------- */
  const LBC = ['#FF5A1F', '#D9DCE1', '#2df598', '#9aa3b0'];
  let lbT = 0;
  const f2 = (v) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(2);
  async function renderBoard() {
    const ol = $('#lbl'); if (!ol) return;
    const by = {};
    for (const k of Object.keys(scan.trades)) if (SYMS[k] && scan.trades[k].length) by[k] = scan.trades[k];
    const day = (t) => new Date(t + 7 * 3600000).toISOString().slice(0, 10), today = day(now());   // ตัดวันตามเวลาไทย
    const rank = (only) => Object.keys(by).map((sym) => {
      const a = by[sym].filter((x) => !only || day(x.xt) === today).sort((p, q) => p.xt - q.xt);
      let sum = 0, w = 0;
      const pts = a.map((x) => { sum += x.nr; if (x.xk === 'tp1' || x.xk === 'tp2' || x.nr > 0) w++; return [x.xt, +sum.toFixed(3)]; });
      return { sym, n: a.length, w, sum, pts, label: SYMS[sym] ? SYMS[sym].label : sym };
    }).filter((r) => r.n).sort((p, q) => q.sum - p.sum).slice(0, 4);
    const rows = rank(true);
    $('#lbs').textContent = 'หน่วย R · วันนี้';
    ol.innerHTML = rows.length ? rows.map((r, i) =>
      '<li class="lbr" style="--lc:' + LBC[i] + '"><div class="rk">' + (i + 1) + '</div><div class="nm"><b>' + esc(r.label) + '</b><span>' + r.n + ' ไม้ · ชนะ ' + Math.round((r.w / r.n) * 100) + '%</span></div>' +
      '<div class="pf ' + (r.sum >= 0 ? 'pos' : 'neg') + '">' + f2(r.sum) + 'R<small>หลังหักต้นทุน</small></div></li>').join('')
      : '<li class="emp">วันนี้ยังไม่มีไม้ที่ปิดแล้ว</li>';
    $('#lbn').textContent = rows.length ? 'อัปเดตทุกแท่ง M5 ที่ปิด' : '';
  }
  const kickBoard = () => { clearTimeout(lbT); lbT = setTimeout(renderBoard, 600); };
  setInterval(() => { if (!document.hidden) renderBoard(); }, 15000);

  const KIND = { tp2: 'ชนะ TP2', tp1: 'ชนะ TP1', sl: 'โดน Stop Loss', time: 'ครบเวลาถือ ปิดที่ราคาตลาด' };
  const WHY = { giveback: 'ราคาย่อกลับเกินครึ่งทาง', reversal: 'เกิดแท่งกลับตัว (Engulfing)', stall: 'โมเมนตัมหมด ไม่ทำจุดใหม่', back: 'ราคาย้อนมาจุดเข้า', time: 'ครบเวลาถือ' };
  const kindText = (x) => KIND[x.kind] + (x.why ? ' · ' + WHY[x.why] : '');
  const fmtR = (r) => (r >= 0 ? '+' : '−') + Math.abs(r).toFixed(2) + 'R';
  function recompute() {
    // แท่งที่ "ปิดจริง" = ปิดก่อนเวลาที่ดึงข้อมูลมาอย่างน้อย 0.25 วินาที (กันเอาค่าที่ยังไม่นิ่งมาคิด)
    let m = cs.length;
    while (m > 0 && cs[m - 1].t + BAR > tFetch - 250) m--;
    if (m < E.CFG.warm + 30) { closedLen = m; return; }
    const closed = cs.slice(0, m), I = E.prepare({ m5: closed }, { kind: S().kind, point: S().kind === 'fx' && S().pt ? S().pt : 0 });   // v53: SL/TP คงที่เป็นจุดเฉพาะโลหะที่กำหนด pt ไว้ · คู่เงิน Forex ใช้ ATR (เดิมใช้ 1000 จุด = 100 pips กับ EURUSD ทำให้ 53% ของไม้หมดเวลา)
    const L = learn[S().kind];
    I.sym = pref.sym; I.block = new Set();   // v20: ไม่ตัดเงื่อนไขตามผล DB เก่า (เก็บมาจากค่าตั้งเดิม RR 1.5) I.blockFrom = (liveFrom || closed[m - 1].t + BAR) - 1;
    const A = E.analyze(I);
    closedLen = m; res = A.res; openT = A.open;
    if (liveFrom == null) liveFrom = closed[m - 1].t + BAR;
    logJournal(A, I);
    stats = E.stats(res, WINDOW);
    streak = E.lossStreak(res);
    const d0 = new Date(now()).toDateString();
    todayS = E.stats(res.filter((x) => new Date(x.exitT).toDateString() === d0));
    const wasArmed = armed, lr = res[res.length - 1];
    if (lr) lastRes = { t: lr.exitT, dir: lr.dir, win: lr.win, r: lr.r, kind: lr.kind, why: lr.why, entry: lr.entry };
    else lastRes = null;
    if (lr && proven() && wasArmed && lr.exitT !== lastResT && lastRes) {
      notify('res:' + pref.sym + ':' + lr.exitT, 'signal', (lr.win ? 'WIN ' : 'LOSE ') + S().label + ' · ' + (lr.dir > 0 ? 'BUY' : 'SELL'),
        fmtR(lr.r) + ' · ' + kindText(lr), { quiet: false });
    }
    lastResT = lr ? lr.exitT : 0;
    const s = A.last, bar = closed[m - 1].t + BAR;
    cur = { dir: s.dir, lvl: s.lvl, bar, conf: s.conf || 0, grade: s.grade, setup: s.setup || '', why: s.why || [], status: s.status, info: s.info, parts: s.parts,
      plan: s.dir ? { entry: s.entry, sl: s.sl, tp1: s.tp1, tp2: s.tp2, tp3: s.tp3, risk: s.risk } : null, zone: s.zone || null, cooled: A.cooled, prep: !s.dir && !A.open ? A.prep : null };
    if (armed && bar !== lastAlertBar) {
      lastAlertBar = bar;
      if (s.dir && proven() && !guard(now())) onSignal(s, bar);
    }
    if (!armed) { armed = true; lastAlertBar = bar; }
    if (streak >= 3 && res.length) {
      const l = res[res.length - 1];
      notify('st:' + pref.sym + ':' + l.t, 'system', 'แพ้ติด ' + streak + ' ไม้ (' + S().label + ')',
        'พิจารณาหยุดพักหรือลดความเสี่ยงก่อนเข้าไม้ถัดไป');
    }
  }

  /* ---------- เสียง ---------- */
  let ac;
  function beep(f, at, d) {
    try {
      ac = ac || new (window.AudioContext || window.webkitAudioContext)();
      const t = ac.currentTime + at, o = ac.createOscillator(), g = ac.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.18, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + d + 0.02);
    } catch (e) {}
  }
  function alertSignal(dir) {
    if (!pref.sound) return;
    if (dir > 0) { beep(880, 0, 0.14); beep(1175, 0.16, 0.2); } else { beep(660, 0, 0.14); beep(440, 0.16, 0.2); }
    try { navigator.vibrate && navigator.vibrate(dir > 0 ? [80] : [80, 60, 80]); } catch (e) {}
  }
  function alertNews() { if (pref.sound) { beep(1000, 0, 0.12); beep(1000, 0.2, 0.12); beep(1000, 0.4, 0.12); } }

  /* ---------- กระดิ่งแจ้งเตือน ---------- */
  let notes = [];
  try { notes = JSON.parse(localStorage.getItem('noar_notes') || '[]'); if (!Array.isArray(notes)) notes = []; } catch (e) { notes = []; }
  const saveNotes = () => { try { localStorage.setItem('noar_notes', JSON.stringify(notes)); } catch (e) {} };
  const ICON = { news: '📰', signal: '📈', system: '⚠️', license: '🔑', notice: '📢' };
  let toastT;
  function toast(n) {
    const el = $('#toast');
    el.innerHTML = '<b>' + esc(n.title) + '</b>' + (n.body ? esc(n.body) : '');
    el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { el.hidden = true; }, 4500);
  }
  function notify(id, type, title, body, o) {
    o = o || {};
    if (notes.some((n) => n.id === id)) return;
    const n = { id, type, title, body: body || '', t: o.t || Date.now(), read: false, sym: o.sym };
    notes.unshift(n); notes.sort((a, b) => b.t - a.t); notes = notes.slice(0, 150);
    saveNotes(); renderBell();
    if (!o.quiet) sysShow(n);
    if (!o.quiet && $('#sheet').hidden) toast(n);
    if (o.sound === 'news') alertNews();
  }
  const ago = (t) => {
    const s = Math.max(0, (Date.now() - t) / 1000);
    return s < 60 ? 'เมื่อสักครู่' : s < 3600 ? Math.floor(s / 60) + ' นาทีที่แล้ว' : s < 86400 ? Math.floor(s / 3600) + ' ชม.ที่แล้ว' : Math.floor(s / 86400) + ' วันที่แล้ว';
  };
  function renderBell() {
    const u = notes.filter((n) => !n.read).length;
    const b = $('#bdg'); b.hidden = !u; b.textContent = u > 9 ? '9+' : String(u);
    $('#bell').setAttribute('aria-label', 'การแจ้งเตือน' + (u ? ' ยังไม่ได้อ่าน ' + u : ''));
    if (!$('#sheet').hidden) renderSheet();
  }
  function renderSheet() {
    $('#snd').setAttribute('aria-pressed', String(!!pref.sound));
    $('#snd').textContent = 'เสียง: ' + (pref.sound ? 'เปิด' : 'ปิด');
    const sysOn = pref.sys && sysOK() && Notification.permission === 'granted';
    $('#sysb').setAttribute('aria-pressed', String(sysOn)); $('#sysb').textContent = 'แจ้งเตือนบนเครื่อง: ' + (sysOn ? 'เปิด' : 'ปิด');
    $('#wlb').setAttribute('aria-pressed', String(!!pref.wake)); $('#wlb').textContent = 'กันจอดับ: ' + (pref.wake ? 'เปิด' : 'ปิด');
    renderJournal();
    $('#nl').innerHTML = notes.length
      ? notes.map((n) => '<div class="nit' + (n.read ? '' : ' un') + '" data-s="' + esc(n.sym || '') + '"><div class="nic ' + n.type + '">' + (ICON[n.type] || '🔔') + '</div><div><b>' + esc(n.title) + '</b>' +
        (n.body ? '<p>' + esc(n.body) + '</p>' : '') + '<small>' + ago(n.t) + '</small></div></div>').join('')
      : '<div class="nempty">ยังไม่มีแจ้งเตือน</div>';
  }
  function openSheet() {
    $('#sheet').hidden = false; $('#ov').hidden = false; renderSheet();
    notes.forEach((n) => { n.read = true; }); saveNotes();
    setTimeout(() => { const b = $('#bdg'); b.hidden = true; }, 600); // ให้เห็นจุดที่ยังไม่อ่านสักพักก่อนหาย
    $('#cls').focus();
  }
  function closeSheet() { $('#sheet').hidden = true; $('#ov').hidden = true; renderBell(); $('#bell').focus(); }
  /* ---------- แจ้งเตือนของระบบ (ต้องผ่าน Service Worker) + กันจอดับ ---------- */
  let swReg = null, wl = null;
  const sysOK = () => 'Notification' in window;
  async function getSW() {
    if (!('serviceWorker' in navigator)) return null;
    try { swReg = swReg || await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready; return swReg; } catch (e) { return null; }
  }
  async function sysPost(n, force) {
    if (!force && !(pref.sys && sysOK() && Notification.permission === 'granted' && document.hidden)) return;
    const r = await getSW(), opt = { body: n.body || '', icon: '/icon-192.png', badge: '/icon-192.png', tag: n.id, data: { url: '/app/' } };
    try { if (r) await r.showNotification(n.title, opt); else new Notification(n.title, opt); } catch (e) {}
    try { navigator.vibrate && navigator.vibrate([120, 60, 120]); } catch (e) {}
  }
  function sysShow(n) { sysPost(n, false); }
  const hint = (t) => { const h = $('#shint'); h.textContent = t; h.hidden = !t; };
  $('#sysb').addEventListener('click', async () => {
    hint('');
    if (pref.sys) { pref.sys = false; savePref(); renderSheet(); return; }
    if (!sysOK()) { hint('iPhone: กดแชร์ → "เพิ่มลงหน้าจอโฮม" แล้วเปิดจากไอคอน NOAR ก่อนเปิดแจ้งเตือน'); return; }
    let p = Notification.permission;
    if (p === 'default') { try { p = await Notification.requestPermission(); } catch (e) {} }
    if (p !== 'granted') { hint('ยังไม่ได้อนุญาตแจ้งเตือน · เปิดสิทธิ์ในการตั้งค่าเบราว์เซอร์'); return; }
    pref.sys = true; savePref(); renderSheet();
    sysPost({ id: 'test:' + Date.now(), title: 'เปิดแจ้งเตือนแล้ว', body: 'สัญญาณใหม่และข่าวแรงจะเด้งที่เครื่องเมื่อพับแอปไว้' }, true);
  });
  async function wlOn() {
    try { wl = await navigator.wakeLock.request('screen'); wl.addEventListener('release', () => { wl = null; }); } catch (e) { wl = null; }
  }
  $('#wlb').addEventListener('click', async () => {
    hint('');
    if (pref.wake) { pref.wake = false; savePref(); try { wl && await wl.release(); } catch (e) {} wl = null; renderSheet(); return; }
    if (!('wakeLock' in navigator)) { hint('เบราว์เซอร์นี้ไม่รองรับการกันจอดับ'); return; }
    await wlOn();
    if (!wl) { hint('เปิดกันจอดับไม่สำเร็จ (อาจเปิดโหมดประหยัดแบตอยู่)'); return; }
    pref.wake = true; savePref(); renderSheet();
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && pref.wake && !wl && 'wakeLock' in navigator) wlOn(); });
  if (pref.sys && sysOK()) getSW();

  $('#nl').addEventListener('click', (e) => { const it = e.target.closest('.nit'); if (it && SYMS[it.dataset.s]) { closeSheet(); switchSym(it.dataset.s); } });
  $('#bell').addEventListener('click', openSheet);
  $('#cls').addEventListener('click', closeSheet);
  $('#ov').addEventListener('click', closeSheet);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#sheet').hidden) closeSheet(); });
  $('#rdall').addEventListener('click', () => { notes.forEach((n) => { n.read = true; }); saveNotes(); renderBell(); });
  $('#clr').addEventListener('click', () => { notes = []; saveNotes(); renderBell(); });
  $('#snd').addEventListener('click', () => { pref.sound = !pref.sound; savePref(); renderSheet(); if (pref.sound) beep(880, 0, 0.12); });

  function onSignal(s, bar) {
    alertSignal(s.dir);
    const l = S().label, nm = s.dir > 0 ? 'BUY' : 'SELL';
    notify('sig:' + pref.sym + ':' + bar + ':' + s.dir, 'signal', nm + ' ' + l + '',
      s.setup + ' · Entry ' + fmt(s.entry) + ' · SL ' + fmt(s.sl) + ' · TP1 ' + fmt(s.tp1), { t: Date.now(), sym: pref.sym });
  }

  /* ---------- v27: ดึงผลไม้ที่ปิดแล้วของ "ทุกคู่" ทันทีที่เปิดเว็บ → Leaderboard + กราฟกำไรสะสม (ไม่มี toast/กระดิ่ง ไม่บันทึก journal) ---------- */
  const scan = { slot: 0, done: new Set(), busy: false, last: 0, fail: new Set(), ok: new Set(), trades: {}, why: {} };
  async function scanOne(k) {
    const y = SYMS[k];
    let raw;
    if (y.src === 'yf') raw = await yfRaw(y, true);
    else raw = await bnM5(y.api, 1500);
    let a = raw.map(parseK);
    if (y.src === 'yf') a = fillGaps(a);
    const t = now(), c = a.slice(-KEEP).filter((x) => x.t + BAR <= t - 250);
    if (c.length < E.CFG.warm + 30) throw new Error('short');
    if (y.auto) y.dec = autoDec(c[c.length - 1].c);
    let A;
    // ตั้งค่า engine ของคู่นี้ คำนวณ แล้วคืนค่าของคู่ที่เปิดอยู่ (ไม่มี await คั่นกลาง)
    try {
      applyStrategy(k);
      const I = E.prepare({ m5: c }, { kind: y.kind, point: y.kind === 'fx' && y.pt ? y.pt : 0 });
      I.sym = k; I.block = new Set();
      A = E.analyze(I);
    } finally { applyStrategy(); }
    scan.trades[k] = A.res.filter((x) => Number.isFinite(x.r)).map((x) => ({ xt: x.exitT, nr: x.r, xk: x.kind }));
  }
  async function scanAll() {
    const slot = Math.floor((now() - 3000) / BAR) * BAR;
    const fresh = slot !== scan.slot;
    if (scan.busy || (!fresh && Date.now() - scan.last < 60000)) return;
    if (fresh) { scan.slot = slot; scan.done.clear(); }
    const q = Object.keys(SYMS).filter((k) => !scan.done.has(k));
    if (!q.length) return;
    scan.busy = true;
    const run = async () => {
      while (q.length) {
        const k = q.shift();
        try { await scanOne(k); scan.fail.delete(k); scan.ok.add(k); scan.done.add(k); }
        catch (e) { scan.fail.add(k); scan.ok.delete(k); scan.why[k] = (e && e.message) || '?'; }
        await new Promise((r) => setTimeout(r, 30));
      }
    };
    try { await Promise.all([run(), run(), run(), run()]); } finally { scan.busy = false; scan.last = Date.now(); scanInfo(); kickBoard(); }
  }
  function scanInfo() {
    const f = [...scan.fail];
    setT('#scan', f.length ? 'ดึงราคาไม่ได้: ' + f.join(', ') : '');
  }

  /* ---------- ข่าว ---------- */
  const TH = [
    [/ADP/i, 'ADP จ้างงานภาคเอกชน'], [/Non-?Farm|NFP/i, 'จ้างงานนอกภาคเกษตร (NFP)'], [/Unemployment Rate/i, 'อัตราว่างงาน'],
    [/Unemployment Claims/i, 'ผู้ขอรับสวัสดิการว่างงาน'], [/JOLTS/i, 'JOLTS ตำแหน่งงานว่าง'], [/Core CPI/i, 'CPI พื้นฐาน (Core CPI)'],
    [/CPI/i, 'ดัชนีราคาผู้บริโภค (CPI)'], [/Core PCE/i, 'Core PCE (เงินเฟ้อที่เฟดดู)'], [/PCE/i, 'ดัชนี PCE'], [/PPI/i, 'ดัชนีราคาผู้ผลิต (PPI)'],
    [/Federal Funds Rate|FOMC Statement/i, 'FOMC อัตราดอกเบี้ยเฟด'], [/FOMC Press/i, 'แถลงข่าว FOMC'], [/FOMC.*Minutes/i, 'รายงานการประชุม FOMC'],
    [/Main Refinancing|ECB.*Rate/i, 'ECB อัตราดอกเบี้ย'], [/ECB Press/i, 'แถลงข่าว ECB'], [/Official Bank Rate|MPC/i, 'BoE อัตราดอกเบี้ย'],
    [/BOJ.*Policy|Monetary Policy Statement/i, 'BoJ นโยบายการเงิน'], [/Cash Rate/i, 'RBA อัตราดอกเบี้ย'], [/Overnight Rate/i, 'BoC อัตราดอกเบี้ย'],
    [/Retail Sales/i, 'ยอดค้าปลีก'], [/GDP/i, 'GDP'], [/ISM Manufacturing/i, 'ISM ภาคการผลิต'], [/ISM Services/i, 'ISM ภาคบริการ'],
    [/Consumer Sentiment|Michigan/i, 'ความเชื่อมั่นผู้บริโภค (มิชิแกน)'], [/Durable Goods/i, 'ยอดสั่งซื้อสินค้าคงทน'],
    [/Powell|Fed Chair/i, 'ประธานเฟดกล่าว'], [/Employment Change|Employment/i, 'การจ้างงาน'],
  ];
  const thTitle = (e) => { let s = e.title; for (const [re, t] of TH) if (re.test(e.title)) { s = t; break; } return (e.cur && e.cur !== 'USD' ? '[' + e.cur + '] ' : '') + s; };
  const evs = (y) => news.filter((e) => (y || S()).cur.indexOf(e.cur || 'USD') >= 0);
  const guard = (n, y) => evs(y).find((e) => e.impact === 'high' && n >= e.t - GUARD_BEFORE && n <= e.t + GUARD_AFTER) || null;

  async function loadNews() {
    try {
      const r = await fetch('/api/news', { cache: 'no-store' });
      if (r.status === 401) { location.replace('/'); return; }
      const d = await r.json();
      news = Array.isArray(d.events) ? d.events : [];
      cache.newsFail = !d.ok;
    } catch (e) { cache.newsFail = true; }
  }
  /* ---------- ประกาศจากแอดมิน: ดึงทุก 30 วินาที แล้วเด้งป๊อปอัป ---------- */
  let seen = {};
  try { seen = JSON.parse(localStorage.getItem('noar_seen') || '{}') || {}; } catch (e) { seen = {}; }
  const saveSeen = () => { try { const k = Object.keys(seen); if (k.length > 80) k.slice(0, k.length - 80).forEach((x) => delete seen[x]); localStorage.setItem('noar_seen', JSON.stringify(seen)); } catch (e) {} };
  const LVL = { info: ['📢', 'ประกาศ'], warn: ['⚠️', 'แจ้งเตือนสำคัญ'], signal: ['📈', 'สัญญาณพิเศษ'], promo: ['🎁', 'โปรโมชัน'] };
  let popQ = [];
  function showPop() {
    if (!popQ.length || document.querySelector('.nov')) return;
    const n = popQ.shift(), L = LVL[n.level] || LVL.info;
    const ov = document.createElement('div'); ov.className = 'nov';
    ov.innerHTML = '<div class="nmd ' + esc(n.level || 'info') + '" role="alertdialog" aria-modal="true" aria-labelledby="nmdh"><div class="ic">' + L[0] + '</div>' +
      '<div class="lv2">' + L[1] + (n.direct ? ' · ถึงคุณโดยตรง' : '') + '</div><h3 id="nmdh">' + esc(n.title || 'ประกาศจากผู้ดูแล') + '</h3><p>' + esc(n.text) + '</p>' +
      '<small>' + dtTh(n.t) + '</small><button type="button">รับทราบ</button>' + (popQ.length ? '<div class="more">ยังมีอีก ' + popQ.length + ' ประกาศ</div>' : '') + '</div>';
    const close = () => { ov.remove(); setTimeout(showPop, 250); };
    ov.querySelector('button').onclick = close;
    ov.addEventListener('click', (e) => { if (e.target === ov) close(); });
    document.body.append(ov); ov.querySelector('button').focus();
    if (pref.sound) { beep(1046, 0, 0.12); beep(1318, 0.14, 0.18); }
    try { navigator.vibrate && navigator.vibrate([60, 40, 60]); } catch (e) {}
  }
  async function loadNotices() {
    try {
      const r = await fetch('/api/notices', { cache: 'no-store' });
      if (r.status === 401) { location.replace('/'); return; }
      if (!r.ok) return;
      const d = await r.json();
      const list = Array.isArray(d.notices) ? d.notices : [];
      list.slice().reverse().forEach((n) => {
        if (Date.now() - n.t > 14 * 86400000) return;
        const L = LVL[n.level] || LVL.info;
        notify('ad:' + n.id, 'notice', (n.title || L[1]) + (n.direct ? ' (ถึงคุณ)' : ''), n.text, { t: n.t, quiet: true });
        if (!seen[n.id]) {
          seen[n.id] = 1;
          if (Date.now() - n.t < 3 * 86400000) { popQ.push(n); sysPost({ id: 'ad:' + n.id, title: n.title || 'ประกาศจากผู้ดูแล', body: n.text }, false); }
        }
      });
      saveSeen();
      popQ.sort((a, b) => b.t - a.t);
      showPop();
    } catch (e) {}
  }

  const hhmm = (t) => new Date(t).toLocaleTimeString('th-TH', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false });
  const dtTh = (t) => new Date(t).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
  const short = (ms) => { const m = Math.round(ms / 60000); return m < 60 ? m + ' น.' : m < 1440 ? Math.floor(m / 60) + ' ชม. ' + (m % 60 ? m % 60 + ' น.' : '') : Math.floor(m / 1440) + ' วัน'; };

  function newsAlerts(n) {
    // แจ้งเตือนเฉพาะข่าวแรงของคู่ที่เปิดอยู่: 60 นาที / 5 นาที / ประกาศแล้ว
    for (const e of evs()) {
      if (e.impact !== 'high') continue;
      const left = e.t - n;
      const tier = left <= 0 && left > -GUARD_AFTER ? 0 : left > 0 && left <= 5 * 60000 ? 5 : left > 5 * 60000 && left <= 60 * 60000 ? 60 : null;
      if (tier === null) continue;
      const id = 'nw:' + e.t + ':' + e.title + ':' + e.cur + ':' + tier;
      if (fired[id]) continue;
      for (const t of [60, 5, 0]) if (t >= tier) fired['nw:' + e.t + ':' + e.title + ':' + e.cur + ':' + t] = 1;
      const ttl = tier === 60 ? 'ข่าวแรงช่วง ' + hhmm(e.t) + ' น.' : tier === 5 ? 'ข่าวแรงใกล้ประกาศ — งดเทรด' : 'ข่าวแรงประกาศแล้ว — รอราคานิ่ง';
      notify(id, 'news', ttl, thTitle(e) + ' · ' + dtTh(e.t) + (e.forecast ? ' · คาด ' + e.forecast : ''), { sound: tier < 60 ? 'news' : '' });
    }
  }

  function renderNews(n) {
    const list = evs(), i = list.findIndex((e) => e.t + GUARD_AFTER > n), nx = i < 0 ? null : list[i];
    if (!nx) {
      setC('#news', 'card news');
      setT('#nt', cache.newsFail ? 'โหลดข่าวไม่ได้ในตอนนี้' : 'ไม่มีข่าวสำคัญของคู่นี้ในช่วงนี้');
      setT('#nm', cache.newsFail ? 'ดูปฏิทินข่าวเองก่อนเทรด' : 'ตรวจสอบอีกครั้งอัตโนมัติ');
      setT('#nn', ''); return;
    }
    const left = nx.t - n, out = left <= 0;
    const cls = 'card news ' + nx.impact + (!out && left <= 30 * 60000 ? ' soon' : '') + (left <= 5 * 60000 && left > -GUARD_AFTER ? ' now' : '');
    setC('#news', cls);
    setT('#nt', 'ข่าวถัดไป: ' + thTitle(nx));
    const fc = [nx.forecast && 'คาด ' + nx.forecast, nx.previous && 'ก่อนหน้า ' + nx.previous].filter(Boolean).join(' · ');
    setT('#nm', (nx.impact === 'high' ? 'ผลกระทบสูง' : 'ผลกระทบกลาง') + ' · ' + dtTh(nx.t) + (fc ? ' · ' + fc : ''));
    setH('#nn', out ? 'ประกาศแล้ว<small>งดเทรดชั่วคราว</small>' : hhmm(nx.t) + '<small>เวลาประกาศ</small>');
    newsAlerts(n);
  }

  /* ---------- วาดหน้าจอ ---------- */
  const STATUS = {
    warm: 'กำลังรวบรวมแท่ง M5', trend: 'รอเทรนด์ H1 ชัด', daily: 'ถึงเพดานขาดทุนวันนี้ พักก่อน', learn: 'ข้ามจังหวะนี้: ผลจริงที่ผ่านมาแพ้', quiet: 'ตลาดนิ่งเกินไป ไม่มีจังหวะ', wild: 'ตลาดวิ่งผิดปกติ รอให้นิ่งก่อน', rollover: 'ช่วงรอยต่อวัน (สเปรดกว้าง) งดเทรด',
    kill: 'พักสัญญาณ: ผลล่าสุดแย่กว่าปกติ', cool: 'พักสั้นๆ หลังไม้แพ้', nozone: 'ยังไม่มีแนวรับ/แนวต้านใกล้ราคา', trigger: 'ราคาอยู่ที่แนว รอแท่งปฏิเสธราคา',
    wide: 'SL ไกลเกินไป ข้ามไม้นี้', cost: 'สเปรดกินระยะ SL มากเกินไป ข้ามไม้นี้', noroom: 'แนวตรงข้ามใกล้เกินไป RR ไม่คุ้ม', lowscore: 'เจอแนวแล้วแต่คะแนนยังไม่ถึงเกณฑ์',
    open: 'กำลังถือไม้อยู่',
  };
  function waitText() {
    const I = cur.info, st = cur.status;
    if ((st === 'nozone' || st === 'trigger') && I) {
      const zs = [I.sup && ['แนวรับ', I.sup], I.res && ['แนวต้าน', I.res]].filter(Boolean).sort((x, y) => Math.abs(x[1].mid - I.price) - Math.abs(y[1].mid - I.price));
      if (zs.length) return 'รอราคาเข้าใกล้' + zs[0][0] + ' ' + fmt(zs[0][1].lo) + '–' + fmt(zs[0][1].hi);
    }
    return STATUS[st] || 'ยังไม่มีจังหวะ รอแท่งถัดไป';
  }
  const rClass = (v) => (v > 0.05 ? 'pos' : v < -0.05 ? 'neg' : '');
  function render() {
    const n = now(), open = Math.floor(n / BAR) * BAR, left = open + BAR - n, el = n - open;
    const last = cs[cs.length - 1], run = last && last.t === open ? last : null;
    // Forex: ฟีดมักช้ากว่าเวลาจริงเล็กน้อย → ยอมให้แท่งล่าสุดล้าหลังได้ไม่เกิน 2.5 นาที ไม่ปล่อยให้ขึ้น "…" แล้วสัญญาณหาย
    const synced = cur.bar === open, lagOK = S().src === 'yf' && cur.bar > 0 && n - cur.bar < BAR + 150000;
    const fresh = (synced || lagOK) && closedLen > E.CFG.warm + 25;
    const since = n - cur.bar;
    const g = guard(n);
    setT('#symlab', S().label + ' · ' + S().name);
    if (last) { setT('#price', fmt(last.c)); setC('#price', run ? (run.c > run.o ? 'up' : run.c < run.o ? 'dn' : '') : ''); }

    let cls = 'card ring-b hero', word = '…', sm = false, sub = '', live = '', why = '', plan = null;
    const px = last ? last.c : 0, chips = (s0) => '<span class="k">' + esc(s0) + '</span>';
    if (!fresh) {
      sub = !cs.length ? (online ? 'กำลังโหลดข้อมูล' : 'เชื่อมต่อไม่ได้ กำลังลองใหม่') : online ? 'กำลังซิงค์แท่งใหม่' : 'ออฟไลน์ กำลังลองใหม่';
    } else if (!proven()) {
      word = 'WAIT'; sm = true; sub = opt[pref.sym] ? 'ยังไม่มีจังหวะที่ได้เปรียบ' : 'กำลังวิเคราะห์';
    } else if (openT) {
      const buy = openT.dir > 0, lc = E.liveCheck(openT, run || last), r = lc.r;
      cls += buy ? ' buy' : ' sell'; word = buy ? 'BUY' : 'SELL';
      plan = { entry: openT.entryFill, sl: openT.stop || openT.sl, tp1: openT.tp1, tp2: openT.tp2, tp3: openT.tp3, risk: openT.riskA, open: true };
      sub = lc.state === 'tp2' ? 'ราคาถึง TP2 แล้ว รอยืนยันเมื่อแท่งปิด' : lc.state === 'sl' ? 'ราคาแตะ SL แล้ว รอยืนยันเมื่อแท่งปิด' : lc.state === 'tp1' ? 'ถึง TP1 แล้ว ถือต่อหา TP2' : 'ถือไม้อยู่ · รอถึง TP หรือ SL';
      live = 'ตอนนี้ <b class="' + rClass(r) + '">' + fmtR(r) + '</b> · เข้าที่ ' + fmt(openT.entryFill);
      why = chips(openT.setup, openT.zone) + openT.why.map((w) => '<span>' + esc(w) + '</span>').join('');
    } else if (g) {
      cls += ' guard'; word = 'งดเทรด'; sm = true;
      sub = n < g.t ? 'ข่าวแรงใกล้ประกาศ งดเข้าไม้' : 'ข่าวเพิ่งออก รอราคานิ่ง';
      live = thTitle(g);
    } else if (!openT && cur.dir && since < (S().src === 'yf' ? 2 * BAR : BAR)) {
      const buy = cur.dir > 0, P = cur.plan, moved = P.risk ? cur.dir * (px - P.entry) / P.risk : 0;
      const late = since > ENTRY_WIN || moved > CHASE_R || moved < -0.5;
      cls += buy ? ' buy' : ' sell'; if (late) cls += ' late';
      word = buy ? 'BUY' : 'SELL'; plan = P;
      sub = late ? (since > ENTRY_WIN ? 'เลยเวลาเข้า รอจังหวะถัดไป' : moved > CHASE_R ? 'ราคาหนีจุดเข้าไปแล้ว อย่าไล่' : 'ราคาสวนแผนแล้ว รอจังหวะถัดไป') : 'เข้าที่ราคาตลาดตอนนี้ · ตั้ง SL/TP ตามแผน';
      if (last) live = 'จุดเข้าอ้างอิง ' + fmt(P.entry) + ' · ราคาตอนนี้ ' + fmt(px) + ' (' + (moved >= 0 ? '+' : '−') + Math.abs(moved).toFixed(2) + 'R)';
      why = chips(cur.setup, cur.zone) + cur.why.map((w) => '<span>' + esc(w) + '</span>').join('');
    } else {
      word = 'WAIT'; sm = true; sub = waitText();
    }
    if (plan) {
      const rr = (v) => (Math.abs(v - plan.entry) / plan.risk).toFixed(1) + 'R';
      setT('#plE', fmt(plan.entry)); setT('#plS', fmt(plan.sl)); setT('#plT', fmt(plan.tp1)); setT('#plU', fmt(plan.tp2));
      setT('#plSr', '−1R'); setT('#plTr', '+' + rr(plan.tp1)); setT('#plUr', '+' + rr(plan.tp2));
      if (plan.tp3 != null) { setT('#plV', fmt(plan.tp3)); setT('#plVr', '+' + rr(plan.tp3)); }
      setT('#plEl', plan.open ? 'ราคาเข้า' : 'ENTRY');
    }
    $('#plan').hidden = !plan;
    if (plan) $('#plU').parentElement.hidden = Math.abs(plan.tp2 - plan.tp1) < plan.risk * 0.05;
    $('#plV').parentElement.hidden = !plan || plan.tp3 == null;
    setC('#hero', cls);
    setC('#sig', 'sig' + (sm ? ' sm' : ''));
    setT('#sig', word);
    if (word === 'BUY' || word === 'SELL') { if (openT) cls += ' late'; if (!openT) sub = ''; setC('#hero', cls); }
    setT('#sub', sub);
    setH('#live', live.indexOf('<b') >= 0 ? live : esc(live));
    setH('#why', '');

        renderStats();
    renderResult();
    renderNews(n);
    renderUser();
    if (cache.lastOnline !== online) { if (cache.lastOnline === true && !online) notify('off:' + Math.floor(Date.now() / 1800000), 'system', 'ราคาขาดการเชื่อมต่อ', 'กำลังเชื่อมต่อใหม่', { quiet: false }); cache.lastOnline = online; }
  }

  function renderStats() {
    const pc = (x) => (x.rate == null ? '—' : Math.round(x.rate * 100) + '%');
    setT('#wrV', pc(stats)); const rg = $('#ring'); rg.style.setProperty('--p', Math.round((stats.rate || 0) * 100)); rg.style.setProperty('--rc', stats.rate >= 0.5 ? 'var(--green)' : '#ff4d6d'); setT('#wV', String(stats.wins)); setT('#lV', String(stats.losses));
    setT('#wtd', 'วันนี้ ' + todayS.wins + 'W · ' + todayS.losses + 'L' + (todayS.n ? ' · ' + pc(todayS) : '') + '  |  ทั้งหมด ' + stats.n + ' ไม้');
    setC('#wrV', 'v ' + (stats.rate == null ? '' : stats.rate >= 0.5 ? 'pos' : 'neg'));
    setH('#dots', res.slice(-14).map((x) => '<i class="' + (x.win ? 'w' : 'l') + '" title="' + (x.dir > 0 ? 'BUY ' : 'SELL ') + fmtR(x.r) + '"></i>').join(''));
  }
  function renderResult() {
    const b = $('#rb');
    if (!lastRes || openT || cur.dir) { b.hidden = true; return; }
    b.hidden = false;
    const r = lastRes, fresh = now() - r.t < 120000;
    setC('#rb', 'rb ' + (r.win ? 'win' : 'lose') + (fresh ? ' fresh' : ''));
    setT('#rbt', r.win ? 'WIN' : 'LOSE');
    setT('#rbv', fmtR(r.r));
    setT('#rbm', 'ไม้ล่าสุด · ' + (r.dir > 0 ? 'BUY' : 'SELL') + ' · ' + kindText(r) + ' · ' +
      new Date(r.t).toLocaleTimeString('th-TH', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false }) + ' น.');
  }

  /* ช่องทางติดต่อ — แก้ที่นี่ (href = ลิงก์จริง) */
  const IG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r=".6" fill="currentColor"/></svg>';
  const CONTACTS = [
    { ic: IG, name: 'Instagram', val: 'NOARstaywithyou_', href: 'https://www.instagram.com/NOARstaywithyou_/' },
  ];
  $('#contacts').innerHTML = CONTACTS.map((c) => '<a class="ct" href="' + esc(c.href) + '" target="_blank" rel="noopener"><i>' + c.ic + '</i><div>' + esc(c.name) + '<small>' + esc(c.val) + '</small></div></a>').join('');

  async function loadMe() {
    try {
      const r = await fetch('/api/me', { cache: 'no-store' });
      if (r.status === 401 || r.status === 403) { location.replace('/'); return; }
      me = await r.json();
      const nm = me.name || 'ผู้ใช้';
      setT('#uname', 'สวัสดี ' + nm); setT('#uav', nm.trim().charAt(0).toUpperCase()); setT('#ukey', me.key || '');
    } catch (e) {}
  }
  function renderUser() {
    if (!me) return;
    const DAY = 864e5, t = Date.now(), a = Date.parse(me.activated) || t, ex = me.expires ? Date.parse(me.expires) : null;
    setT('#ud', String(Math.max(1, Math.floor((t - a) / DAY) + 1)));
    const lf = ex ? Math.max(0, Math.ceil((ex - t) / DAY)) : null;
    setT('#ul', ex ? String(lf) : '∞');
    setT('#ue', ex ? new Date(ex).toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: 'numeric' }) : 'ตลอดชีพ');
    $('#ubw').hidden = !ex;
    if (ex) setW('#ub', Math.min(100, Math.max(0, ((t - a) / (ex - a)) * 100)).toFixed(1) + '%');
    if (ex && lf <= 3) notify('lic:' + new Date().toISOString().slice(0, 10), 'license', lf <= 0 ? 'คีย์ของคุณหมดอายุวันนี้' : 'คีย์ของคุณเหลืออีก ' + lf + ' วัน', 'ติดต่อผู้ดูแลเพื่อต่ออายุก่อนใช้งานไม่ได้');
  }
  /* ---------- v37: วิเคราะห์ (Tradeify) — ค้นหาสัญลักษณ์ → /api/analyze → NoarAnalyze.analyze → วาดรายงาน ---------- */
  const AZ = window.NoarAnalyze;
  const AZ_ALIAS = { GOLD: 'XAUUSD=X', XAUUSD: 'XAUUSD=X', XAU: 'XAUUSD=X', SILVER: 'XAGUSD=X', XAGUSD: 'XAGUSD=X', XAG: 'XAGUSD=X', OIL: 'CL=F', WTI: 'CL=F', US30: '^DJI', DOW: '^DJI', NAS100: '^NDX', NASDAQ: '^IXIC', SPX: '^GSPC', SP500: '^GSPC', SET: '^SET.BK', NIKKEI: '^N225' };
  const AZ_CHIPS = ['BTC', 'ETH', 'NVDA', 'AAPL', 'TSLA', 'PTT.BK', 'GOLD', 'EURUSD'];
  let azTok = 0, azRep = null, azTab = 'follow';
  function azResolve(raw) {
    const q = String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
    if (!q) return null;
    if (AZ_ALIAS[q]) return { s: AZ_ALIAS[q] };
    if (SYMS[q] && SYMS[q].kind === 'fx') return { s: SYMS[q].api };
    const base = q.replace(/-?USDT?$/, '');
    if (base.length > 1 && SYMS[base] && SYMS[base].kind === 'crypto') return { s: base + '-USD' };
    return { q: String(raw).trim() };
  }
  const azN = (v, dp) => Number(v).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
  const azP = (v) => (v >= 0 ? '+' : '−') + Math.abs(v * 100).toFixed(2) + '%';
  const azAge = (t) => { if (!t) return ''; const m = Math.round((Date.now() - t) / 60000); return m < 60 ? Math.max(1, m) + ' นาทีที่แล้ว' : m < 1440 ? Math.round(m / 60) + ' ชม.ที่แล้ว' : Math.round(m / 1440) + ' วันที่แล้ว'; };
  const AZ_T = { up: ['ขาขึ้น', 'up'], down: ['ขาลง', 'down'], side: ['Sideway', 'side'] };
  const azLis = (a) => a.map((x) => '<li class="' + (x.d > 0 ? 'u' : x.d < 0 ? 'd' : '') + '"><i>' + (x.d > 0 ? '▲' : x.d < 0 ? '▼' : '•') + '</i><span>' + esc(x.t) + '</span></li>').join('');
  function azPlan(r, key) {
    const pl = r.plans[key], dp = r.dp;
    return pl.legs.map((g) =>
      '<div class="az-leg"><div class="az-lh"><span class="az-side ' + g.side + '">' + (g.side === 'BUY' ? 'BUY ซื้อ' : 'SELL ขาย') + '</span><b>' + esc(g.label) + '</b><span class="az-st' + (g.status === 'พร้อมเข้า' ? ' go' : '') + '">' + esc(g.status) + '</span></div>' +
      '<p class="az-cond">' + esc(g.cond) + '</p>' +
      '<div class="az-lv"><div><small>ENTRY</small><b>' + azN(g.entry, dp) + '</b></div><div class="s"><small>SL</small><b>' + azN(g.sl, dp) + '</b></div><div class="t"><small>TP1</small><b>' + azN(g.tp1, dp) + '</b></div><div class="t"><small>TP2</small><b>' + azN(g.tp2, dp) + '</b></div><div><small>R:R</small><b>1:' + g.rr1 + ' / 1:' + g.rr2 + '</b></div></div></div>'
    ).join('') + '<ul class="az-nt">' + pl.notes.map((t) => '<li>' + esc(t) + '</li>').join('') + '</ul>';
  }
  function azRender(r, req) {
    const [tl, tc] = AZ_T[r.trend], ring = r.trend === 'side' ? 'var(--amber)' : r.trend === 'up' ? 'var(--green)' : '#ff5b7a';
    const m = r.mood, rl = { high: 'สูง', med: 'ปานกลาง', low: 'ต่ำ' }[r.riskLevel];
    const alts = r.alts && r.alts.length ? '<div class="az-chips"><span class="lab">หมายถึงตัวนี้ไหม?</span>' + r.alts.map((a) => '<button type="button" data-s="' + esc(a.symbol) + '" title="' + esc(a.name) + '">' + esc(a.symbol) + '</button>').join('') + '</div>' : '';
    const news = r.news.length ? '<section class="card"><div class="ch"><h3><i></i>ข่าวล่าสุด</h3><small>จาก Yahoo Finance</small></div><ul class="az-news">' + r.news.map((n) => '<li>' + (n.link && /^https?:\/\//.test(n.link) ? '<a href="' + esc(n.link) + '" target="_blank" rel="noopener noreferrer">' + esc(n.title) + '</a>' : '<span class="t">' + esc(n.title) + '</span>') + '<small>' + esc(n.pub || '') + (n.t ? ' · ' + azAge(n.t) : '') + '</small></li>').join('') + '</ul></section>' : '';
    return '' +
      '<section class="card az-hero t-' + tc + '"><div class="az-top"><div><b class="az-sym">' + esc(r.sym) + '</b><span class="az-nm">' + esc(r.name) + (r.exchange ? ' · ' + esc(r.exchange) : '') + (r.currency ? ' · ' + esc(r.currency) : '') + '</span></div>' +
      '<div class="az-px"><b>' + azN(r.price, r.dp) + '</b><em class="' + (r.chg1d >= 0 ? 'pos' : 'neg') + '">' + azP(r.chg1d) + '</em></div></div>' +
      '<div class="az-trend"><div><small>แนวโน้มหลัก</small><span class="tv">' + tl + '</span><p>' + esc(r.why) + '</p></div>' +
      '<div class="az-ring" style="--p:' + r.confidence.pct + ';--rc:' + ring + '"><b>' + r.confidence.pct + '%</b><span>มั่นใจ</span></div></div>' +
      '<p class="az-sum">' + esc(r.summary) + '</p><p class="az-asof">ข้อมูลแท่งรายวัน ' + r.bars + ' แท่ง · ล่าสุด ' + new Date(r.asOf).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' }) + '</p>' + alts + '</section>' +

      '<section class="card"><div class="ch"><h3><i></i>เหตุผลหลัก</h3><small>เทคนิค + พื้นฐาน</small></div>' +
      '<div class="az-sub">ด้านเทคนิค</div><ul class="az-ul">' + azLis(r.techReasons) + '</ul>' +
      '<div class="az-sub">ด้านปัจจัยพื้นฐาน / ข่าว / ภาพรวมตลาด</div><ul class="az-ul">' + azLis(r.fundReasons) + '</ul>' +
      '<p class="az-key">▲ หนุนขาขึ้น · ▼ กดขาลง · • กลาง/ข้อมูลประกอบ</p></section>' +

      '<section class="card"><div class="ch"><h3><i></i>อารมณ์ตลาดตอนนี้</h3><small>กลัว · รอจังหวะ · โลภ</small></div>' +
      '<div class="az-mood ' + m.key + '"><b>' + m.label + '</b><span>ดัชนี ' + m.score + '/100</span></div>' +
      '<div class="az-gauge"><i style="left:' + m.score + '%"></i></div><div class="az-gl"><span>กลัว</span><span>รอจังหวะ</span><span>โลภ</span></div>' +
      '<p class="az-mnote">' + esc(m.note) + '</p><p class="az-cp">ปัจจัยที่ดันอารมณ์มากสุด: ' + m.why.map(esc).join(' · ') + '</p></section>' +

      '<section class="card"><div class="ch"><h3><i></i>แผนเทรด 2 แบบ</h3><small>ราคาอ้างอิงแท่งรายวัน</small></div>' +
      '<div class="az-seg" role="group" aria-label="เลือกแผน"><button type="button" data-tab="follow" aria-pressed="' + (azTab === 'follow') + '">Follow trend</button><button type="button" data-tab="contra" aria-pressed="' + (azTab === 'contra') + '">Contrarian</button></div>' +
      '<div id="azPlan">' + azPlan(r, azTab) + '</div></section>' +

      '<section class="card"><div class="ch"><h3><i></i>ความเสี่ยง</h3><small class="az-badge ' + r.riskLevel + '">ระดับรวม: ' + rl + '</small></div>' +
      '<ul class="az-rk">' + r.risks.map((x) => '<li class="' + x.lv + '"><em>' + { high: 'สูง', med: 'กลาง', low: 'ต่ำ' }[x.lv] + '</em><span>' + esc(x.t) + '</span></li>').join('') + '</ul></section>' +

      '<section class="card"><div class="ch"><h3><i></i>ระดับความมั่นใจ</h3><small>ความสอดคล้องของสัญญาณ</small></div>' +
      '<div class="az-mood ' + (r.trend === 'side' ? 'wait' : r.trend === 'up' ? 'greed' : 'fear') + '"><b>' + r.confidence.pct + '%</b><span>ว่าแนวโน้ม "' + tl + '" ถูกต้องตามสัญญาณที่มี</span></div>' +
      '<ul class="az-nt" style="margin-top:10px">' + r.confidence.parts.map((t) => '<li>' + esc(t) + '</li>').join('') + '</ul>' +
      '<p class="az-cp">วัดว่าตัวชี้วัดเห็นตรงกันแค่ไหน ไม่ใช่โอกาสทำกำไร</p></section>' +
      news +
      '<p class="az-foot">ไม่ใช่คำแนะนำการลงทุน · ข้อมูลรายวันจาก Yahoo Finance อาจล่าช้า</p>';
  }
  async function azRun(req) {
    const out = $('#azOut'), tok = ++azTok, btn = $('#azGo');
    btn.disabled = true;
    out.innerHTML = '<section class="card"><div class="az-skel" style="width:40%"></div><div class="az-skel" style="width:70%;height:34px"></div><div class="az-skel"></div><div class="az-skel" style="width:85%"></div></section><p class="az-msg">กำลังวิเคราะห์…</p>';
    try {
      const qs = req.s ? 's=' + encodeURIComponent(req.s) : 'q=' + encodeURIComponent(req.q);
      const ac = new AbortController(), timer = setTimeout(() => ac.abort(), 25000);
      let r; try { r = await fetch('/api/analyze?' + qs, { cache: 'no-store', signal: ac.signal }); } finally { clearTimeout(timer); }
      if (tok !== azTok) return;
      if (r.status === 401) { location.replace('/'); return; }
      const d = await r.json().catch(() => null);
      if (!d) { out.innerHTML = '<p class="az-msg err">วิเคราะห์ไม่สำเร็จ (HTTP ' + r.status + ') ลองใหม่อีกครั้ง</p>'; return; }
      if (tok !== azTok) return;
      if (!d || !d.ok) { out.innerHTML = '<p class="az-msg err">' + esc((d && d.error) || 'วิเคราะห์ไม่สำเร็จ (HTTP ' + r.status + ')') + '</p>'; return; }
      const rep = AZ.analyze(d);
      if (!rep.ok) { out.innerHTML = '<p class="az-msg err">' + esc(rep.error) + '</p>'; return; }
      rep.alts = d.alts || []; rep.news = (d.news || []).slice(0, 6);
      azRep = rep; out.innerHTML = azRender(rep);
      $('#azQ').value = rep.sym;
    } catch (e) {
      if (tok === azTok) out.innerHTML = '<p class="az-msg err">' + (e && e.name === 'AbortError' ? 'ใช้เวลานานเกินไป ลองใหม่อีกครั้ง' : 'เชื่อมต่อไม่ได้ ตรวจสอบอินเทอร์เน็ตแล้วลองใหม่') + '</p>';
    } finally { if (tok === azTok) btn.disabled = false; }
  }
  $('#azChips').innerHTML = AZ_CHIPS.map((k) => '<button type="button" data-q="' + k + '">' + k + '</button>').join('');
  $('#azForm').addEventListener('submit', (e) => { e.preventDefault(); const rq = azResolve($('#azQ').value); if (!rq) { $('#azQ').focus(); return; } $('#azQ').blur(); azRun(rq); });
  $('#azChips').addEventListener('click', (e) => { const b = e.target.closest('button[data-q]'); if (!b) return; $('#azQ').value = b.dataset.q; azRun(azResolve(b.dataset.q)); });
  $('#azOut').addEventListener('click', (e) => {
    const a = e.target.closest('button[data-s]'); if (a) { azRun({ s: a.dataset.s }); return; }
    const t = e.target.closest('button[data-tab]');
    if (t && azRep) { azTab = t.dataset.tab; document.querySelectorAll('#azOut .az-seg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === azTab))); $('#azPlan').innerHTML = azPlan(azRep, azTab); }
  });

  /* ---------- แถบเมนูล่าง: สลับหน้า ---------- */
  function setPage(name) {
    if (!document.querySelector('.page[data-page="' + name + '"]')) name = 'home';
    document.querySelectorAll('.page').forEach((el) => { el.hidden = el.dataset.page !== name; });
    document.querySelectorAll('#bnav button').forEach((b) => {
      if (b.dataset.go === name) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    document.body.dataset.page = name;
    const bi = Array.from(document.querySelectorAll('#bnav button')).findIndex((b) => b.dataset.go === name);
    
    if (name !== 'signal') openPair(false);
    if (name === 'home') { syncHome(); document.dispatchEvent(new Event('noar:home')); }
    if (name === 'user') renderUser();
    const pg = document.querySelector('.page[data-page="' + name + '"]'); pg.classList.remove('pin'); void pg.offsetWidth; pg.classList.add('pin');
    window.scrollTo(0, 0);
  }
  document.querySelectorAll('#bnav button').forEach((b) => b.addEventListener('click', () => setPage(b.dataset.go)));
  /* ---------- ริปเปิลตอนกด ---------- */
  const RP = '.hs-i,.hm-gear,.hs-seg button,.pairb,.hm-slide,.az-form button,.out,.pi,.ni,.az-chips button,.chips button,.ibtn';
  document.addEventListener('pointerdown', (e) => {
    const el = e.target.closest(RP); if (!el || el.classList.contains('skel')) return;
    if (el.matches('.ibtn')) return;
    el.classList.add('rp');
    const r = el.getBoundingClientRect(), d = Math.max(r.width, r.height) * 2, sp = document.createElement('span');
    sp.className = 'rip'; sp.style.cssText = 'width:' + d + 'px;height:' + d + 'px;left:' + (e.clientX - r.left - d / 2) + 'px;top:' + (e.clientY - r.top - d / 2) + 'px';
    el.appendChild(sp); setTimeout(() => sp.remove(), 600);
  }, { passive: true });

  /* ---------- หน้า Home ---------- */
  const TH_D = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'], TH_DS = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'], TH_M = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  const RM = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const GR = [['#3b4a66', '#1c2230'], ['#2f5457', '#1a2628'], ['#5b3f57', '#241a26'], ['#6a4a35', '#271d17'], ['#3d4a3a', '#1c2219']];
  const rd = (v, d) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(d);

  function countTo(el, to, d, signed, unit) {
    const from = el._v == null ? 0 : el._v; el._v = to; cancelAnimationFrame(el._r);
    const fmt = (v) => (signed ? rd(v, d) : v.toFixed(d)) + (unit || '');
    el.className = signed ? (to > 0 ? 'pos' : to < 0 ? 'neg' : '') : '';
    if (RM || from === to) { el.textContent = fmt(to); return; }
    const t0 = performance.now();
    const st = (t) => { const p = Math.min(1, (t - t0) / 900), e = 1 - Math.pow(1 - p, 3); el.textContent = fmt(from + (to - from) * e); if (p < 1) el._r = requestAnimationFrame(st); };
    el._r = requestAnimationFrame(st);
  }
  const agoT = (t) => { const m = Math.round((now() - t) / 60000); return m < 1 ? 'เมื่อสักครู่' : m < 60 ? m + ' นาทีที่แล้ว' : m < 1440 ? Math.round(m / 60) + ' ชม.ที่แล้ว' : Math.round(m / 1440) + ' วันที่แล้ว'; };

  /* ข่าว: พาดหัวจาก /api/headlines · ถ้าโหลดไม่ได้ใช้ปฏิทินข่าวเศรษฐกิจสำคัญแทน */
  let hl = [], hlSig = '', hlI = 0, hlPause = 0;
  async function loadHeadlines() {
    try { const r = await fetch('/api/headlines', { cache: 'no-store' }); const d = await r.json(); hl = Array.isArray(d.items) ? d.items : []; } catch (e) {}
    buildCar();
  }
  function carItems() {
    if (hl.length) return hl.map((x) => ({ src: x.src, when: x.t ? agoT(x.t) : '', title: x.title, link: x.link, img: x.img }));
    return news.filter((e) => e.impact === 'high' && e.t > now() - 3600000).slice(0, 6).map((e) => ({
      src: 'ปฏิทินข่าว', when: new Date(e.t + 7 * 3600000).toISOString().slice(5, 16).replace('T', ' '), title: thTitle(e),
      meta: [e.forecast && 'คาด ' + e.forecast, e.previous && 'ก่อนหน้า ' + e.previous].filter(Boolean).join(' · '),
    }));
  }
  function buildCar() {
    const it = carItems(), sig = JSON.stringify(it.map((x) => x.title)); if (sig === hlSig) return; hlSig = sig;
    const tr = $('#hmTrack');
    if (!it.length) { tr.innerHTML = '<div class="hm-slide skel"><span>ยังไม่มีข่าวในตอนนี้</span></div>'; $('#hmDots').innerHTML = ''; return; }
    tr.innerHTML = it.map((x, i) => {
      const g = GR[i % GR.length], inner = (x.img ? '<img alt="" draggable="false" loading="lazy" referrerpolicy="no-referrer" onload="this.classList.add(\'ok\')" onerror="this.remove()" src="' + esc(x.img) + '">' : '') +
        '<span class="hm-src">' + esc(x.src) + (x.when ? '<em>' + esc(x.when) + '</em>' : '') + '</span><div class="hm-ttl">' + esc(x.title) + '</div>' + (x.meta ? '<div class="hm-meta">' + esc(x.meta) + '</div>' : '');
      return x.link ? '<a class="hm-slide" draggable="false" style="--g1:' + g[0] + ';--g2:' + g[1] + '" href="' + esc(x.link) + '" target="_blank" rel="noopener noreferrer">' + inner + '</a>'
        : '<div class="hm-slide" style="--g1:' + g[0] + ';--g2:' + g[1] + '">' + inner + '</div>';
    }).join('');
    $('#hmDots').innerHTML = it.map((_, i) => '<i' + (i ? '' : ' class="on"') + '></i>').join(''); hlI = 0; tr.scrollLeft = 0;
  }
  (function () {
    const tr = $('#hmTrack'); let tm = 0;
    tr.addEventListener('scroll', () => { clearTimeout(tm); tm = setTimeout(() => {
      const sl = tr.querySelectorAll('.hm-slide'); let b = 0, bd = 1e9;
      sl.forEach((el, i) => { const d = Math.abs(el.offsetLeft - tr.scrollLeft - 14); if (d < bd) { bd = d; b = i; } });
      hlI = b; document.querySelectorAll('#hmDots i').forEach((x, i) => x.classList.toggle('on', i === b));
    }, 60); }, { passive: true });
    ['pointerdown', 'touchstart', 'wheel'].forEach((ev) => tr.addEventListener(ev, () => { hlPause = Date.now() + 9000; }, { passive: true }));
    setInterval(() => {
      if (RM || document.hidden || document.body.dataset.page !== 'home' || Date.now() < hlPause) return;
      const sl = tr.querySelectorAll('.hm-slide:not(.skel)'); if (sl.length < 2) return;
      hlI = (hlI + 1) % sl.length; tr.scrollTo({ left: sl[hlI].offsetLeft - 14, behavior: 'smooth' });
    }, 5000);
  })();
  loadHeadlines(); setInterval(loadHeadlines, 600000);

  /* KPI · กราฟแท่ง · Kanban จากไม้ที่ปิดแล้วของทุกคู่ */
  /* ตั้งค่าหน้าหลัก: โชว์หุ้น/คริปโตเพียง 1 ตัว + นับผลปัจจุบัน(วันนี้) หรืออดีต(ย้อนหลังทั้งหมด) — เริ่มต้น BTC */
  const HK = 'noar_home'; let hmCfg = { sym: 'BTC', mode: 'now' };
  try { Object.assign(hmCfg, JSON.parse(localStorage.getItem(HK) || '{}')); } catch (e) {}
  if (!SYMS[hmCfg.sym]) hmCfg.sym = 'BTC'; if (hmCfg.mode !== 'past') hmCfg.mode = 'now';
  const saveHm = () => { try { localStorage.setItem(HK, JSON.stringify(hmCfg)); } catch (e) {} };
  let hmSig = '';
  function renderHome(force) {
    const day = (t) => new Date(t + 7 * 3600000).toISOString().slice(0, 10), td = day(now()), days = [], by = {};
    for (let i = 6; i >= 0; i--) { const d = day(now() - i * 86400000); days.push(d); by[d] = 0; }
    const tr = [], hs = hmCfg.sym, past = hmCfg.mode === 'past', hl0 = SYMS[hs].label;
    (scan.trades[hs] || []).forEach((x) => { const d = day(x.xt); if (d in by) by[d] += x.nr; if (past || d === td) tr.push({ l: hl0, r: x.nr, k: x.xk, t: x.xt }); });
    tr.sort((a, b) => b.t - a.t);
    const rT = tr.reduce((s, x) => s + x.r, 0), w = tr.filter((x) => x.r > 0).length, n = tr.length, r7 = days.reduce((s, d) => s + by[d], 0);
    const op = openT && hs === pref.sym ? S().label + (openT.dir > 0 ? ' BUY' : ' SELL') : '';
    const sig = [hs, hmCfg.mode, rT.toFixed(2), w, n, r7.toFixed(2), op, days.map((d) => by[d].toFixed(2)).join()].join('|');
    if (!force && sig === hmSig) return; hmSig = sig;
    if (force) ['#kR', '#kW', '#kN', '#k7'].forEach((q) => { $(q)._v = null; });
    setT('#hmChipS', hl0 + ' · ' + SYMS[hs].name.replace(/_/g, ' ')); setT('#hmChipM', past ? 'อดีต · ย้อนหลังทั้งหมด' : 'ปัจจุบัน · วันนี้');
    setT('#kRl', past ? 'กำไรย้อนหลัง' : 'กำไรวันนี้'); setT('#kWl', past ? 'Winrate ย้อนหลัง' : 'Winrate วันนี้'); setT('#kNl', past ? 'ไม้ที่ปิดทั้งหมด' : 'ไม้ที่ปิดวันนี้');
    setT('#kRs', 'หน่วย R · ' + hl0); setT('#hmCs', 'หน่วย R · ' + hl0); setT('#hmKt', past ? 'บอร์ดไม้ย้อนหลัง' : 'บอร์ดไม้วันนี้');
    countTo($('#kR'), rT, 2, true); countTo($('#k7'), r7, 2, true); countTo($('#kN'), n, 0);
    if (n) countTo($('#kW'), Math.round(w / n * 100), 0, false, '%'); else { $('#kW')._v = null; $('#kW').textContent = '—'; $('#kW').className = ''; }
    setT('#kWs', n ? 'ชนะ ' + w + ' จาก ' + n + ' ไม้' : 'ยังไม่มีไม้ปิด'); setT('#kNs', 'ชนะ ' + w + ' · แพ้ ' + (n - w));
    // กราฟแท่ง
    const mx = Math.max(0.5, ...days.map((d) => Math.abs(by[d])));
    const bars = $('#hmBars'), has = days.some((d) => Math.abs(by[d]) > 0.004);
    bars.classList.remove('go');
    bars.innerHTML = has ? days.map((d, i) => {
      const v = by[d], h = Math.max(3, Math.abs(v) / mx * 100), lab = TH_DS[new Date(d + 'T00:00:00Z').getUTCDay()], pos = v >= 0;
      return '<div class="hm-col' + (d === td ? ' today' : '') + '" style="--i:' + i + '"><div class="u">' + (pos ? '<em>' + rd(v, 1) + '</em><i style="height:' + h + '%"></i>' : '') + '</div><div class="d">' + (pos ? '' : '<i style="height:' + h + '%"></i><em>' + rd(v, 1) + '</em>') + '</div><span>' + lab + '</span></div>';
    }).join('') : '<p class="hm-emp">ยังไม่มีไม้ที่ปิดใน 7 วันนี้</p>';
    void bars.offsetWidth; requestAnimationFrame(() => bars.classList.add('go'));
    // Kanban
    const tag = { tp2: 'TP2', tp1: 'TP1', sl: 'SL', time: 'ครบเวลา' }, MAXC = 4;
    const card = (x, i) => '<div class="hm-kcard" style="--i:' + i + '"><b>' + esc(x.l) + '</b><span class="' + (x.r > 0 ? 'pos' : 'neg') + '">' + rd(x.r, 2) + 'R</span><small>' + (tag[x.k] || '') + '</small></div>';
    const col = (cls, ttl, arr, extra) => '<div class="hm-kc ' + cls + '"><h3>' + ttl + '<em>' + (arr.length + (extra ? 1 : 0)) + '</em></h3>' + (extra || '') +
      arr.slice(0, MAXC).map(card).join('') + (arr.length > MAXC ? '<p class="more">+' + (arr.length - MAXC) + ' ไม้</p>' : '') + (!arr.length && !extra ? '<p class="emp">ว่าง</p>' : '') + '</div>';
    const hold = op ? '<div class="hm-kcard" style="--i:0"><b>' + esc(S().label) + '</b><span class="hd">' + (openT.dir > 0 ? 'BUY' : 'SELL') + '</span><small>ถืออยู่</small></div>' : '';
    $('#hmKb').innerHTML = col('h', 'ถืออยู่', [], hold) + col('w', 'ชนะ', tr.filter((x) => x.r > 0)) + col('l', 'แพ้', tr.filter((x) => x.r <= 0));
    setT('#hmKs', n + (past ? ' ไม้ทั้งหมด' : ' ไม้วันนี้'));
  }
  function syncHome() {
    if (document.body.dataset.page !== 'home') return;
    const th = new Date(Date.now() + 7 * 3600000), h = th.getUTCHours();
    setT('#hmDate', 'วัน' + TH_D[th.getUTCDay()] + 'ที่ ' + th.getUTCDate() + ' ' + TH_M[th.getUTCMonth()] + ' ' + (th.getUTCFullYear() + 543));
    setT('#hmGreet', h < 5 ? 'ดึกแล้ว พักบ้างนะ' : h < 12 ? 'สวัสดีตอนเช้า' : h < 17 ? 'สวัสดีตอนบ่าย' : h < 20 ? 'สวัสดีตอนเย็น' : 'สวัสดีตอนค่ำ');
    const un = $('#uname'); setT('#hmName', un && un.textContent && un.textContent !== 'สวัสดี' ? un.textContent : '');
    if (!hl.length) buildCar();
    renderHome(false);
  }

  /* ---------- แผงตั้งค่าหน้าหลัก ---------- */
  const hsEl = $('#hs'), hsOv = $('#hsOv'), CKM = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5 9-10"/></svg>';
  function hsRender() {
    const q = $('#hsQ').value.trim().toUpperCase(), day = (t) => new Date(t + 7 * 3600000).toISOString().slice(0, 10), td = day(now()), past = hmCfg.mode === 'past';
    document.querySelectorAll('#hsSeg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.m === hmCfg.mode)));
    let h = '', lg = null, c = 0;
    Object.keys(SYMS).forEach((k) => {
      const y = SYMS[k], nm = y.name.replace(/_/g, ' ');
      if (q && k.indexOf(q) < 0 && y.label.toUpperCase().indexOf(q) < 0 && nm.toUpperCase().indexOf(q) < 0) return;
      if (y.g !== lg) { lg = y.g; if (y.g) h += '<div class="hs-g">' + esc(y.g) + '</div>'; }
      const a = (scan.trades[k] || []).filter((x) => past || day(x.xt) === td), v = a.length ? a.reduce((s, x) => s + x.nr, 0) : null;
      h += '<button type="button" class="hs-i rp" role="option" data-k="' + k + '" aria-selected="' + (k === hmCfg.sym) + '"><b>' + esc(y.label) + '</b><span>' + esc(nm) + '</span><em class="' + (v == null ? '' : v >= 0 ? 'pos' : 'neg') + '">' + (v == null ? '' : rd(v, 1) + 'R') + '</em>' + CKM + '</button>'; c++;
    });
    $('#hsList').innerHTML = c ? h : '<p class="hs-emp">ไม่พบสินทรัพย์ที่ค้นหา</p>';
  }
  function hsOpen(o) {
    if (o) {
      hsEl.classList.remove('out'); hsOv.classList.remove('out'); hsEl.hidden = false; hsOv.hidden = false; $('#hsQ').value = ''; hsRender();
      setTimeout(() => { const s = $('#hsList .hs-i[aria-selected="true"]'); if (s) s.scrollIntoView({ block: 'center' }); }, 60);
    } else if (!hsEl.hidden) {
      hsEl.classList.add('out'); hsOv.classList.add('out');
      setTimeout(() => { hsEl.hidden = true; hsOv.hidden = true; }, RM ? 0 : 220);
    }
  }
  $('#hmGear').addEventListener('click', () => hsOpen(true));
  $('#hsX').addEventListener('click', () => hsOpen(false));
  hsOv.addEventListener('click', () => hsOpen(false));
  $('#hsQ').addEventListener('input', hsRender);
  $('#hsSeg').addEventListener('click', (e) => { const b = e.target.closest('button[data-m]'); if (!b) return; hmCfg.mode = b.dataset.m; saveHm(); hsRender(); hmSig = ''; renderHome(true); });
  $('#hsList').addEventListener('click', (e) => {
    const b = e.target.closest('.hs-i'); if (!b) return;
    hmCfg.sym = b.dataset.k; saveHm(); hsRender(); hmSig = ''; renderHome(true); setTimeout(() => hsOpen(false), RM ? 0 : 260);
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hsOpen(false); });
  document.addEventListener('noar:home', () => { hmSig = ''; renderHome(true); });
  setInterval(syncHome, 1000); syncHome();

  /* ---------- ควบคุม ---------- */
  const CK = '<svg class="ck" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5 9-10"/></svg>';
  /* v28: ตัวกรองรายการคู่/หุ้น — เรียงตามกำไรระยะยาว · ดีสุดวันนี้ · แย่สุดวันนี้ (หน่วย R จาก scan.trades เดียวกับ Leaderboard) */
  const PF = [['all', 'ทั้งหมด'], ['long', 'ระยะยาว'], ['best', 'ดีสุดวันนี้'], ['worst', 'แย่สุดวันนี้']];
  let pairF = 'all';
  function pairStats() {
    const day = (t) => new Date(t + 7 * 3600000).toISOString().slice(0, 10), today = day(now()), o = {};
    Object.keys(scan.trades).forEach((k) => {
      const a = scan.trades[k] || [];
      if (!SYMS[k] || !a.length) return;
      let all = 0, td = 0, nt = 0;
      a.forEach((x) => { all += x.nr; if (day(x.xt) === today) { td += x.nr; nt++; } });
      o[k] = { all, td, nt, n: a.length };
    });
    return o;
  }
  function renderPair() {
    const keys = Object.keys(SYMS), st = pairStats();
    let val = null;                                   // ฟังก์ชันดึงค่าที่ใช้เรียง (null = ไม่มีข้อมูล)
    if (pairF === 'long') val = (k) => (st[k] ? st[k].all : null);
    else if (pairF === 'best' || pairF === 'worst') val = (k) => (st[k] && st[k].nt ? st[k].td : null);   // วันนี้ต้องมีไม้ปิดแล้ว
    const item = (k) => {
      const y = SYMS[k], v = val ? val(k) : null;
      const pr = v == null ? (val ? '<em class="pr">—</em>' : '<em class="pr"></em>') : '<em class="pr ' + (v >= 0 ? 'pos' : 'neg') + '">' + f2(v) + 'R</em>';
      return '<button type="button" class="pi" role="option" data-k="' + k + '"><b>' + esc(y.label) + '</b><span>' + esc(y.name) + '</span>' + pr + CK + '</button>';
    };
    let h = '';
    if (!val) {
      let g = '';
      keys.forEach((k) => { const y = SYMS[k]; if (y.g !== g) { g = y.g; h += '<div class="pgl">' + esc(g) + '</div>'; } h += item(k); });
    } else {
      const withV = keys.filter((k) => val(k) != null), noV = keys.filter((k) => val(k) == null);
      withV.sort((p, q) => (pairF === 'worst' ? val(p) - val(q) : val(q) - val(p)));
      h = withV.map(item).join('') + (noV.length ? '<div class="pgl">' + (pairF === 'long' ? 'ยังไม่มีข้อมูล' : 'วันนี้ยังไม่มีไม้ที่ปิด') + '</div>' + noV.map(item).join('') : '');
      if (!withV.length && !Object.keys(scan.trades).length) h = '<div class="pgl">กำลังคำนวณข้อมูลทุกคู่…</div>' + h;
    }
    $('#pl').innerHTML = h;
    document.querySelectorAll('#pf button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.f === pairF)));
    const q = ($('#pq').value || '').trim().toLowerCase();
    if (q) {
      document.querySelectorAll('#pl .pi').forEach((el) => { el.style.display = el.textContent.toLowerCase().includes(q) ? '' : 'none'; });
      document.querySelectorAll('#pl .pgl').forEach((el) => { el.style.display = 'none'; });
    }
    syncUI();
  }
  function buildPair() {
    $('#pm').innerHTML = '<input id="pq" type="search" placeholder="ค้นหาคู่ เช่น DOGE, EUR" aria-label="ค้นหาคู่">' +
      '<div class="chips" id="pf" role="group" aria-label="เรียงลำดับ">' + PF.map((f) => '<button type="button" data-f="' + f[0] + '" aria-pressed="' + (f[0] === pairF) + '">' + f[1] + '</button>').join('') + '</div>' +
      '<div id="pl"></div>';
    $('#pq').addEventListener('input', renderPair);
    $('#pf').addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      pairF = b.dataset.f; renderPair(); $('#pm').scrollTop = 0;
    });
    renderPair();
  }
  function syncTurbo() {
    const b = $('#turboBtn'); if (!b) return;
    b.setAttribute('aria-checked', String(!!pref.turbo)); b.classList.toggle('on', !!pref.turbo);
    setT('#turboNote', pref.turbo ? 'ไม้ถี่ขึ้น ~2 เท่า · กำไรเฉลี่ยต่อไม้ต่ำลง เสี่ยงขึ้น' : 'โหมดปกติ · คัดไม้คุณภาพ');
  }
  function setTurbo(on) {
    pref.turbo = !!on; savePref(); syncTurbo();
    applyStrategy(); armed = false; liveFrom = null;   // เปลี่ยนโหมด: คำนวณใหม่ทันที ไม่แจ้งเตือนย้อนหลัง
    if (cs.length) recompute();
    scan.slot = 0; scan.trades = {}; scanAll();
    try { render(); } catch (e) {}
  }
  const tb = $('#turboBtn'); if (tb) tb.addEventListener('click', () => setTurbo(!pref.turbo));
  function syncUI() {
    syncTurbo();
    setT('#pairLab', S().label);
    document.querySelectorAll('#pm .pi').forEach((el) => el.setAttribute('aria-selected', String(el.dataset.k === pref.sym)));
  }
  function openPair(o) {
    if (o && $('#pl')) renderPair();
    $('#pm').hidden = !o; $('#pov').hidden = !o; $('#pairBtn').setAttribute('aria-expanded', String(o));
    if (o) { const a = $('#pm .pi[aria-selected="true"]'); if (a) a.scrollIntoView({ block: 'center' }); }
  }
  $('#pairBtn').addEventListener('click', () => openPair($('#pm').hidden));
  $('#pov').addEventListener('click', () => openPair(false));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#pm').hidden) { openPair(false); $('#pairBtn').focus(); } });
  $('#pm').addEventListener('click', (e) => {
    const it = e.target.closest('.pi'); if (!it) return;
    openPair(false); switchSym(it.dataset.k);
  });
  function switchSym(k) {
    if (!SYMS[k] || k === pref.sym) return;
    pref.sym = k; savePref(); syncUI();
    cs = []; armed = false; cur = { dir: 0, lvl: 0, bar: 0, conf: 0, setup: '', why: [], status: '', info: null, cooled: false };
    res = []; stats = E.stats([]); streak = 0; closedLen = 0; tFetch = 0; openT = null; lastPrepBar = 0; liveFrom = null;
    lastRes = null; lastResT = 0; online = true; applyStrategy(); loadLearn(); refresh(true); runOptimizer();
  }
  function tick() {
    const n = now(), open = Math.floor(n / BAR) * BAR, t = Date.now();
    if (!fetching) {
      if (cur.bar !== open && t - lastTry > 450) refresh(); // แท่งใหม่เพิ่งเริ่ม ดึงทันที
      else if (t - lastFetch > (open + BAR - n < 6000 ? 1500 : 3000) && t - lastTry > 1000) refresh();
    }
    render();
  }

  buildPair(); syncUI(); renderBell(); render(); kickBoard();
  loadMe(); loadNews(); loadNotices(); applyStrategy(); loadLearn(); syncTime().then(() => { refresh(true); runOptimizer(); loadNews().then(scanAll); });
  setInterval(scanAll, 5000);
  setInterval(tick, 250);
  setInterval(loadNews, 10 * 60000);
  setInterval(() => { if (!document.hidden) loadNotices(); }, 30000);
  setInterval(syncTime, 5 * 60000);
  setInterval(loadMe, 5 * 60000);
  setInterval(() => { if (!$('#sheet').hidden) renderSheet(); }, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { lastFetch = 0; refresh(); loadNotices(); } });
})();
