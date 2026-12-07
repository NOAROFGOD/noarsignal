(function () {
  'use strict';
  const SYM = {
    XAU: { label: 'XAUUSD', api: 'PAXGUSDT', dec: 2 },
    BTC: { label: 'BTCUSD', api: 'BTCUSDT', dec: 1 },
  };
  // data-api.binance.vision เปิด CORS และใช้ได้ทั่วโลก; ตัวอื่นเป็นสำรอง
  let HOSTS = ['https://data-api.binance.vision', 'https://api.binance.com', 'https://api-gcp.binance.com', 'https://api1.binance.com'];
  const TZ = 7 * 3600000, M15 = 900000, DAYS = 365, PAGE = 1000, POLL_MS = 8000;

  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // เขียน innerHTML เฉพาะตอนที่เนื้อหาเปลี่ยนจริง — กันกระพริบ/ปุ่มหลุดโฟกัสตอนอัปเดตสด
  const put = (sel, html) => { const el = $(sel); if (el && el._h !== html) { el._h = html; el.innerHTML = html; } return el; };

  /* ---------- การตั้งค่าที่จำไว้ ---------- */
  const pref = { sym: 'XAU', rr: 2, strict: false };
  try { Object.assign(pref, JSON.parse(localStorage.getItem('noar_pref') || '{}')); } catch (e) {}
  if (!SYM[pref.sym]) pref.sym = 'XAU';
  if (![1.5, 2, 3].includes(pref.rr)) pref.rr = 2;
  pref.strict = !!pref.strict;
  const savePref = () => { try { localStorage.setItem('noar_pref', JSON.stringify(pref)); } catch (e) {} };

  const store = {};
  let chart = null, series = null, lines = [], pollTimer = null, polling = false, online = true;

  /* ---------- ตัวช่วย ---------- */
  const dec = () => SYM[pref.sym].dec;
  const fmt = (n, d) => Number(n).toLocaleString('en-US', { minimumFractionDigits: d == null ? dec() : d, maximumFractionDigits: d == null ? dec() : d });
  const hm = (t) => new Date(t).toLocaleTimeString('th-TH', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false });
  const hms = (t) => new Date(t).toLocaleTimeString('th-TH', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  const dt = (t) => new Date(t).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
  const dayStart = () => Math.floor((Date.now() + TZ) / 864e5) * 864e5 - TZ;
  const ltime = (t) => Math.floor(t / 1000) + TZ / 1000; // แสดงแกนเวลาเป็นเวลาไทย
  const LT = (c) => ({ time: ltime(c.t), open: c.o, high: c.h, low: c.l, close: c.c });
  const sgn = (n, d) => (n > 0 ? '+' : '') + n.toFixed(d == null ? 1 : d);

  let toastT;
  function toast(msg, ms) {
    const el = $('#toast'); el.textContent = msg; el.classList.add('on');
    clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('on'), ms || 1800);
  }

  /* ---------- ดึงข้อมูล (Binance public API) ---------- */
  async function fetchJSON(url, ms) {
    const ac = new AbortController(), timer = setTimeout(() => ac.abort(), ms || 10000);
    try {
      const r = await fetch(url, { cache: 'no-store', signal: ac.signal });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } finally { clearTimeout(timer); }
  }
  async function getJSON(path) {
    let err;
    for (let round = 0; round < 2; round++) {
      for (const h of HOSTS.slice()) {
        try {
          const d = await fetchJSON(h + path);
          if (HOSTS[0] !== h) HOSTS = [h].concat(HOSTS.filter((x) => x !== h)); // จำโฮสต์ที่ใช้ได้ไว้ลองก่อน
          return d;
        } catch (e) { err = e; }
      }
      await new Promise((r) => setTimeout(r, 700));
    }
    throw err;
  }
  const parseK = (k) => ({ t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], ct: k[6] });
  const kpath = (sym, from) => '/api/v3/klines?symbol=' + sym + '&interval=15m&startTime=' + from + '&limit=' + PAGE;

  /* ---------- แคชข้อมูลในเครื่อง (IndexedDB) — เปิดครั้งต่อไปเร็วขึ้นมาก ---------- */
  let dbp = null;
  function idb() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      if (!window.indexedDB) return rej(new Error('no idb'));
      const rq = indexedDB.open('noarsignal', 1);
      rq.onupgradeneeded = () => rq.result.createObjectStore('k');
      rq.onsuccess = () => res(rq.result);
      rq.onerror = () => rej(rq.error);
      rq.onblocked = () => rej(new Error('blocked'));
    });
    dbp.catch(() => { dbp = null; });
    return dbp;
  }
  async function cacheGet(sym) {
    try {
      const db = await idb();
      const v = await new Promise((res) => {
        const rq = db.transaction('k').objectStore('k').get(sym);
        rq.onsuccess = () => res(rq.result || null); rq.onerror = () => res(null);
      });
      if (!v || v.v !== 1 || !v.f || v.f.length % 6) return null;
      const f = v.f, out = new Array(f.length / 6);
      for (let i = 0; i < out.length; i++) { const j = i * 6; out[i] = { t: f[j], o: f[j + 1], h: f[j + 2], l: f[j + 3], c: f[j + 4], ct: f[j + 5] }; }
      return out;
    } catch (e) { return null; }
  }
  async function cachePut(sym, all) {
    try {
      const db = await idb(), f = new Float64Array(all.length * 6);
      all.forEach((c, i) => { const j = i * 6; f[j] = c.t; f[j + 1] = c.o; f[j + 2] = c.h; f[j + 3] = c.l; f[j + 4] = c.c; f[j + 5] = c.ct; });
      db.transaction('k', 'readwrite').objectStore('k').put({ v: 1, f }, sym);
    } catch (e) {}
  }

  // ต่อข้อมูลจากแท่งสุดท้ายไปจนถึงปัจจุบัน (รองรับช่องว่างหลายวัน)
  async function catchUp(sym, all, onProgress) {
    for (let guard = 0; guard < 80; guard++) {
      const d = await getJSON(kpath(sym, all[all.length - 1].t));
      let added = 0;
      for (const k of d) {
        const c = parseK(k), tail = all[all.length - 1];
        if (c.t === tail.t) all[all.length - 1] = c; // แท่งล่าสุดอัปเดตค่าใหม่
        else if (c.t > tail.t) { all.push(c); added++; }
      }
      if (onProgress) onProgress(Math.min(0.95, (guard + 1) / 8));
      if (d.length < PAGE || !added) break;
    }
    return all;
  }

  async function fullLoad(sym, onProgress) {
    const end = Date.now(), start = end - (DAYS + 3) * 864e5, span = PAGE * M15;
    const starts = [];
    for (let s = Math.floor(start / M15) * M15; s < end; s += span) starts.push(s);
    const pages = new Array(starts.length);
    let next = 0, done = 0;
    async function worker() {
      while (next < starts.length) {
        const my = next++;
        const d = await getJSON(kpath(sym, starts[my]));
        pages[my] = d.map(parseK);
        onProgress(++done / starts.length);
      }
    }
    await Promise.all(Array.from({ length: 6 }, worker));
    const all = []; let lastT = -1;
    for (const pg of pages) for (const c of pg) if (c.t > lastT) { all.push(c); lastT = c.t; }
    if (all.length < 500) throw new Error('ได้ข้อมูลไม่พอ');
    return all;
  }

  async function loadHistory(sym, onProgress) {
    const winStart = Date.now() - (DAYS + 3) * 864e5;
    let all = await cacheGet(sym);
    if (all && all.length > 5000) {
      all = all.filter((c) => c.t >= winStart);
      if (all.length > 5000 && all[0].t <= winStart + 3 * 864e5) {
        try { all = await catchUp(sym, all, onProgress); cachePut(sym, all); return { all, cached: true }; } catch (e) { /* แคชใช้ไม่ได้ → โหลดใหม่ทั้งหมด */ }
      }
    }
    all = await fullLoad(sym, onProgress);
    cachePut(sym, all);
    return { all, cached: false };
  }

  const closedCount = (all) => (all.length && all[all.length - 1].ct >= Date.now() ? all.length - 1 : all.length);
  // ลายเซ็นของ "แท่งที่ปิดแล้ว" — ถ้าเปลี่ยน (มีแท่งปิดใหม่ หรือแท่งที่เพิ่งปิดได้ค่าสุดท้าย) ต้องคำนวณใหม่
  const sigOf = (S) => { const n = closedCount(S.all), c = S.all[n - 1]; return n + '|' + c.t + '|' + c.h + '|' + c.l + '|' + c.c; };

  /* ---------- วิเคราะห์ ---------- */
  function analyze(S) {
    const n = closedCount(S.all);
    S.res = SMC.analyze(S.all.slice(0, n), { rr: pref.rr, strict: pref.strict, dayStart: dayStart() });
    S.sig = sigOf(S);
  }

  /* ---------- หน้าโหลด / error ---------- */
  function showBoot(kind, msg) {
    $('#boot').hidden = false; $('#app').hidden = true;
    const label = SYM[pref.sym].label;
    if (kind === 'loading') {
      $('#boot').innerHTML = '<div class="card boot"><div class="spin"></div><h2>กำลังโหลดข้อมูล ' + esc(label) + '</h2>' +
        '<p id="bootmsg">ดึงกราฟ M15 ย้อนหลัง 1 ปี ครั้งแรกอาจใช้เวลา 5–15 วินาที</p><div class="bar"><i id="prog"></i></div></div>';
    } else {
      $('#boot').innerHTML = '<div class="card boot"><h2>โหลดข้อมูลไม่สำเร็จ</h2><p>' + esc(msg || 'ตรวจสอบอินเทอร์เน็ตแล้วลองใหม่') +
        '</p><button class="btn" id="retry" type="button">ลองใหม่</button></div>';
      $('#retry').onclick = () => show(pref.sym);
    }
  }
  const setProg = (p) => { const el = $('#prog'); if (el) el.style.width = Math.round(p * 100) + '%'; };

  /* ---------- กราฟ ---------- */
  function initChart() {
    if (chart || typeof LightweightCharts === 'undefined') return;
    const el = $('#chart');
    chart = LightweightCharts.createChart(el, {
      width: el.clientWidth, height: el.clientHeight,
      layout: { background: { type: 'solid', color: '#141414' }, textColor: '#9a9a9a', fontFamily: 'Noto Sans Thai, system-ui, sans-serif' },
      grid: { vertLines: { color: 'rgba(255,255,255,.04)' }, horzLines: { color: 'rgba(255,255,255,.04)' } },
      rightPriceScale: { borderColor: '#2a2a2a' },
      timeScale: { borderColor: '#2a2a2a', timeVisible: true, secondsVisible: false, rightOffset: 6 },
    });
    series = chart.addCandlestickSeries({ upColor: '#46d369', downColor: '#E50914', borderVisible: false, wickUpColor: '#46d369', wickDownColor: '#E50914' });
    new ResizeObserver(() => { if (el.clientWidth) chart.applyOptions({ width: el.clientWidth, height: el.clientHeight }); }).observe(el);
  }

  const lvlLabel = (l) => (l.kind === 'SH' ? 'Swing High' : l.kind === 'SL' ? 'Swing Low' :
    l.kind === 'OB' ? (l.dir === 1 ? 'Demand OB' : 'Supply OB') : (l.dir === 1 ? 'Bullish FVG' : 'Bearish FVG'));

  function paintChart(S) {
    if (!chart) { $('#chart').hidden = true; $('.legend').hidden = true; $('#latest').hidden = true; return; }
    const bars = S.all.slice(-2500);
    series.applyOptions({ priceFormat: { type: 'price', precision: dec(), minMove: Math.pow(10, -dec()) } });
    series.setData(bars.map(LT));
    chart.timeScale().setVisibleLogicalRange({ from: bars.length - 110, to: bars.length + 8 });
    paintOverlays(S);
  }

  function paintOverlays(S) {
    if (!chart) return;
    lines.forEach((l) => { try { series.removePriceLine(l); } catch (e) {} });
    lines = [];
    const add = (price, color, title, style, w) => lines.push(series.createPriceLine({ price, color, lineWidth: w || 1, lineStyle: style, axisLabelVisible: true, title }));
    const st = S.res.current;
    if (st) { add(st.entry, '#f5f5f5', 'ENTRY', 0, 2); add(st.sl, '#E50914', 'SL', 0, 1); add(st.tp, '#46d369', 'TP', 0, 1); }
    S.res.levels.R.slice(0, 2).forEach((l) => add(l.kind === 'SH' ? l.mid : l.lo, 'rgba(229,9,20,.6)', 'R ' + l.tf, 2));
    S.res.levels.S.slice(0, 2).forEach((l) => add(l.kind === 'SL' ? l.mid : l.hi, 'rgba(70,211,105,.6)', 'S ' + l.tf, 2));

    const ds = dayStart(), mk = [];
    for (const t of S.res.trades) {
      if (t.tEntry < ds) continue;
      const buy = t.dir === 1;
      mk.push({ time: ltime(t.tEntry), position: buy ? 'belowBar' : 'aboveBar', color: buy ? '#46d369' : '#E50914', shape: buy ? 'arrowUp' : 'arrowDown', text: buy ? 'BUY' : 'SELL' });
      mk.push({ time: ltime(t.tExit), position: buy ? 'aboveBar' : 'belowBar', color: t.R > 0 ? '#46d369' : '#E50914', shape: 'circle', text: sgn(t.R) + 'R' });
    }
    mk.sort((a, b) => a.time - b.time);
    series.setMarkers(mk);
  }

  /* ---------- ส่วนแสดงผล ---------- */
  const livePrice = (S) => S.all[S.all.length - 1].c;

  function renderHeader(S) {
    const P = livePrice(S), ds = dayStart();
    const first = S.all.find((c) => c.t >= ds);
    $('#price').textContent = fmt(P);
    const chg = $('#chg');
    if (first) {
      const p = (P - first.o) / first.o * 100;
      chg.textContent = sgn(p, 2) + '% วันนี้'; chg.className = 'chg ' + (p >= 0 ? 'pos' : 'neg');
    } else chg.textContent = '';
    setStatus(S);
  }
  function setStatus(S) {
    $('#dot').className = 'dot' + (online ? '' : ' off');
    $('#upd').textContent = online ? 'อัปเดต ' + hms(S && S.updated ? S.updated : Date.now()) : 'ออฟไลน์ · กำลังลองใหม่';
  }

  const trendTxt = (v) => (v === 1 ? 'ขาขึ้น' : v === -1 ? 'ขาลง' : 'ยังไม่ชัด');
  function biasTags(b) {
    const cls = (v) => 'tag ' + (v === 1 ? 't-up' : v === -1 ? 't-dn' : '');
    return '<span class="' + cls(b.h1) + '">H1 ' + trendTxt(b.h1) + '</span><span class="' + cls(b.m15) + '">M15 ' + trendTxt(b.m15) + '</span>' +
      (b.zone ? '<span class="tag">โซน ' + (b.zone === 'premium' ? 'Premium' : 'Discount') + '</span>' : '');
  }

  // แถบแสดงตำแหน่งราคา: ซ้าย = SL, กลาง = Entry, ขวา = TP (คิดเป็นหน่วย R จึงใช้ได้ทั้ง BUY/SELL)
  function ladder(st, P) {
    const rr = st.rr, lo = -1.3, hi = rr + 0.5, span = hi - lo;
    const pc = (x) => (Math.min(hi, Math.max(lo, x)) - lo) / span * 100;
    const x = st.dir * (P - st.entry) / st.risk;
    const a = pc(-1), b = pc(0), c = pc(rr);
    return '<div class="ladder" role="img" aria-label="ตำแหน่งราคาเทียบกับ SL, Entry และ TP">' +
      '<div class="trk"><i class="risk" style="left:' + a.toFixed(1) + '%;width:' + (b - a).toFixed(1) + '%"></i><i class="rew" style="left:' + b.toFixed(1) + '%;width:' + (c - b).toFixed(1) + '%"></i></div>' +
      '<i class="px" style="left:' + pc(x).toFixed(1) + '%" title="ราคาตอนนี้"></i>' +
      '<span class="lb" style="left:' + a.toFixed(1) + '%">SL</span><span class="lb" style="left:' + b.toFixed(1) + '%">Entry</span><span class="lb" style="left:' + c.toFixed(1) + '%">TP</span></div>';
  }

  function renderSignal(S) {
    const res = S.res, st = res.current, P = livePrice(S), L = SYM[pref.sym].label;
    let html, cls;
    if (st) {
      const buy = st.dir === 1, open = st.status === 'open';
      const touched = !open && (buy ? P <= st.entry : P >= st.entry);
      const missed = !open && (buy ? P >= st.tp : P <= st.tp); // ราคาวิ่งถึงเป้าไปแล้วโดยไม่ได้ย่อมาเข้า
      const pill = open ? 'เข้าออเดอร์แล้ว' : missed ? 'ราคาวิ่งเลย TP แล้ว · ไม่ควรไล่เข้า' : touched ? 'ราคาถึงจุดเข้าแล้ว' : 'รอราคาย่อมาที่ Entry';
      const dist = Math.abs(P - st.entry);
      let meta = '<span>RR <b>1:' + st.rr + '</b></span><span>ความเสี่ยง <b>' + fmt(st.risk) + '</b> จุด</span>';
      if (open) {
        const fr = st.dir * (P - st.entry) / st.risk;
        meta += '<span>เข้าเมื่อ <b>' + hm(st.tEntry) + '</b></span><span>ผลตอนนี้ <b class="' + (fr >= 0 ? 'pos' : 'neg') + '">' + sgn(fr, 2) + 'R</b></span>';
      } else {
        meta += '<span>ห่างจาก Entry <b>' + fmt(dist) + '</b> (' + (dist / P * 100).toFixed(2) + '%)</span>' +
          '<span>ใช้ได้ถึง <b>' + hm(st.tCreated + (st.expire - st.created + 1) * M15) + '</b></span>';
      }
      meta += '<span>สัญญาณเมื่อ <b>' + hm(st.tCreated + M15) + '</b></span>';
      const tags = st.tags.map((t) => '<span class="tag">' + esc(t) + '</span>').join('');
      const cp = (label, v, c) => '<button class="lv ' + c + '" type="button" data-copy="' + v.toFixed(dec()) + '"><span>' + label + '</span><b>' + fmt(v) + '</b></button>';
      html = '<div class="sig-top"><span class="pill' + (open ? ' live' : '') + '">' + pill + '</span><span class="tag">M15</span></div>' +
        '<h2>' + (buy ? 'BUY' : 'SELL') + ' ' + esc(L) + '</h2>' +
        '<div class="lv3">' + cp('Entry', st.entry, '') + cp('SL', st.sl, 'sl') + cp('TP', st.tp, 'tp') + '</div>' +
        ladder(st, P) +
        '<div class="meta">' + meta + '</div><div class="tags">' + tags + '</div>' +
        '<p class="hint">แตะราคาเพื่อคัดลอก</p>';
      cls = 'card sig ' + (buy ? 'buy' : 'sell');
    } else {
      const b = res.bias.h1;
      const msg = b === 1 ? 'H1 แนวโน้มขึ้น (Bullish) รอ M15 ทำ BOS/CHoCH ขึ้น แล้วรอราคาย่อมาที่ Order Block'
        : b === -1 ? 'H1 แนวโน้มลง (Bearish) รอ M15 ทำ BOS/CHoCH ลง แล้วรอราคาเด้งขึ้นมาที่ Order Block'
        : 'ยังไม่เห็นโครงสร้าง H1 ที่ชัดเจน';
      html = '<div class="sig-top"><span class="pill">ยังไม่มีสัญญาณ</span><span class="tag">M15</span></div>' +
        '<h2>' + esc(L) + ' รอจังหวะเข้า</h2><p class="idle-msg">' + msg + '</p><div class="tags">' + biasTags(res.bias) + '</div>';
      cls = 'card sig';
    }
    $('#signal').className = cls;
    put('#signal', html);
  }

  const ring = (s) => {
    if (!s.n) return '<div class="ring none"><b>–</b></div>';
    const be = 1 / (1 + pref.rr), ok = s.wr >= be;
    return '<div class="ring" style="--p:' + Math.round(s.wr * 100) + ';--c:' + (ok ? 'var(--green)' : 'var(--red)') + '"><b>' + Math.round(s.wr * 100) + '%</b></div>';
  };
  const statBox = (title, s) =>
    '<div class="st"><h3>' + title + '</h3>' + ring(s) +
    '<p><b>' + s.wins + '</b> ชนะ · <b>' + s.losses + '</b> แพ้</p><p>รวม <b>' + s.n + '</b> ออเดอร์</p>' +
    '<p>กำไรสุทธิ <b class="' + (!s.n ? '' : s.netR >= 0 ? 'pos' : 'neg') + '">' + (s.n ? sgn(s.netR, 1) + 'R' : '–') + '</b></p></div>';

  function spark(eq) {
    if (eq.length < 2) return '';
    const step = Math.max(1, Math.ceil(eq.length / 150)), pts = [0];
    for (let i = step - 1; i < eq.length; i += step) pts.push(eq[i]);
    if (pts[pts.length - 1] !== eq[eq.length - 1]) pts.push(eq[eq.length - 1]);
    const W = 300, H = 64;
    let mn = 0, mx = 0;
    for (const v of pts) { if (v < mn) mn = v; if (v > mx) mx = v; }
    const sp = mx - mn || 1, y = (v) => (H - 4 - (v - mn) / sp * (H - 8)).toFixed(1);
    const d = pts.map((v, i) => (i ? 'L' : 'M') + (i / (pts.length - 1) * W).toFixed(1) + ' ' + y(v)).join(' ');
    const col = eq[eq.length - 1] >= 0 ? '#46d369' : '#E50914';
    return '<svg class="spark" viewBox="0 0 300 64" preserveAspectRatio="none" role="img" aria-label="กราฟกำไรสะสมเป็น R">' +
      '<line x1="0" x2="300" y1="' + y(0) + '" y2="' + y(0) + '" stroke="#333" stroke-dasharray="3 3"/>' +
      '<path d="' + d + '" fill="none" stroke="' + col + '" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>';
  }

  function renderStats(S) {
    const t = S.res.stats.today, y = S.res.stats.year;
    const pf = y.pf === Infinity ? '∞' : y.pf == null ? '–' : y.pf.toFixed(2);
    const avg = y.avgR == null ? '–' : sgn(y.avgR, 2) + 'R';
    const rrChips = [1.5, 2, 3].map((r) => '<button class="chip" type="button" data-rr="' + r + '" aria-pressed="' + (pref.rr === r) + '">1:' + r + '</button>').join('');
    put('#stats',
      '<div class="sh"><h3>Winrate (ทดสอบย้อนหลัง M15)</h3></div>' +
      '<div class="sh"><div class="chips" role="group" aria-label="เลือก RR">' + rrChips + '</div>' +
      '<button class="chip" type="button" data-strict aria-pressed="' + pref.strict + '">เข้มงวด (FVG + โซนที่ถูกต้อง)</button></div>' +
      '<div class="st2">' + statBox('วันนี้', t) + statBox('ตลอดปี', y) + '</div>' +
      '<div class="kv"><div><span>Profit Factor</span><b>' + pf + '</b></div><div><span>เฉลี่ย/ออเดอร์</span><b class="' + (!y.n ? '' : y.avgR >= 0 ? 'pos' : 'neg') + '">' + avg + '</b></div>' +
      '<div><span>Drawdown สูงสุด</span><b>' + (y.n ? '−' + y.maxDD.toFixed(1) + 'R' : '–') + '</b></div></div>' +
      spark(S.res.equity) +
      '<p class="be">ที่ RR 1:' + pref.rr + ' ต้องชนะอย่างน้อย ' + Math.round(100 / (1 + pref.rr)) + '% ถึงจะเท่าทุน (วงแหวนเขียว = สูงกว่าเกณฑ์)</p>');
  }

  function levelList(arr, side, P) {
    if (!arr.length) return '<p class="empty">ไม่พบระดับที่ใกล้ราคา</p>';
    return '<ul>' + arr.map((l) => {
      const price = l.lo === l.hi ? fmt(l.lo) : fmt(l.lo) + ' – ' + fmt(l.hi);
      const d = l.inside ? 'ราคาอยู่ในโซน' : (side === 'R' ? '+' : '−') + (l.dist / P * 100).toFixed(2) + '%';
      return '<li class="lr ' + side + '"><div class="a"><span>' + esc(l.tf) + ' ' + esc(lvlLabel(l)) + '</span><b>' + price + '</b></div><div class="d">' + d + '<br>' + fmt(l.dist) + ' จุด</div></li>';
    }).join('') + '</ul>';
  }

  function renderLevels(S) {
    const P = livePrice(S), lv = S.res.levels;
    put('#levels', '<div class="sh"><h3>แนวรับ / แนวต้าน (SMC)</h3><span class="muted" style="font-size:12px">โซนที่ราคายังไม่เคยกลับมาทดสอบ</span></div>' +
      '<div class="lvs"><div><h3 class="neg" style="margin-bottom:8px">แนวต้าน</h3>' + levelList(lv.R, 'R', P) + '</div>' +
      '<div><h3 class="pos" style="margin-bottom:8px">แนวรับ</h3>' + levelList(lv.S, 'S', P) + '</div></div>');
  }

  function renderTrades(S) {
    const all = S.res.trades, cap = S.more ? 60 : 12, list = all.slice(-cap).reverse();
    const st = S.res.current;
    let rows = '';
    if (st) {
      const buy = st.dir === 1;
      rows += '<li class="tr"><span class="bd ' + (buy ? 'b' : 's') + '">' + (buy ? 'BUY' : 'SELL') + '</span><div class="m"><b>' + fmt(st.entry) + '</b><span>' + (st.status === 'open' ? 'กำลังถือ' : 'รอเข้า') + ' · SL ' + fmt(st.sl) + ' · TP ' + fmt(st.tp) + '</span></div><span class="r muted">' + (st.status === 'open' ? 'เปิดอยู่' : 'รอ') + '</span></li>';
    }
    rows += list.map((t) => {
      const buy = t.dir === 1, name = t.result === 'TP' ? 'ถึง TP' : t.result === 'SL' ? 'โดน SL' : 'ปิดตามเวลา';
      return '<li class="tr"><span class="bd ' + (buy ? 'b' : 's') + '">' + (buy ? 'BUY' : 'SELL') + '</span><div class="m"><b>' + fmt(t.entry) + '</b><span>' + dt(t.tEntry) + ' · ' + name + '</span></div><span class="r ' + (t.R > 0 ? 'pos' : 'neg') + '">' + sgn(t.R, 1) + 'R</span></li>';
    }).join('');
    const more = all.length > 12 ? '<button class="chip more" type="button" data-more>' + (S.more ? 'ย่อรายการ' : 'ดูเพิ่ม (' + Math.min(60, all.length) + ' ล่าสุด)') + '</button>' : '';
    put('#trades', '<div class="sh"><h3>ออเดอร์ล่าสุด</h3><span class="muted" style="font-size:12px">เวลาประเทศไทย</span></div>' +
      (rows ? '<ul class="tl">' + rows + '</ul>' + more : '<p class="empty">ยังไม่มีออเดอร์ในช่วงข้อมูลนี้</p>'));
  }

  function renderDisc() {
    put('#disc', 'ข้อมูลเพื่อการศึกษา ไม่ใช่คำแนะนำการลงทุน ผลทดสอบย้อนหลังไม่รับประกันผลในอนาคต และไม่รวมสเปรด ค่าธรรมเนียม หรือสลิปเพจ ' +
      'วันนี้นับตั้งแต่เที่ยงคืนเวลาไทย ราคาทองใช้ PAXG/USDT จาก Binance เป็นตัวแทน XAUUSD ซึ่งอาจต่างจากราคาโบรกเกอร์เล็กน้อย');
  }

  function renderAll(S) {
    renderHeader(S); renderSignal(S); renderStats(S); renderLevels(S); renderTrades(S); renderDisc();
  }

  /* ---------- แจ้งเตือนสัญญาณใหม่ ---------- */
  const baseTitle = document.title;
  function checkNewSignal(S, label) {
    const st = S.res.current, key = st ? st.tCreated + ':' + st.dir : '';
    const first = S.sigKey === undefined, changed = S.sigKey !== key;
    S.sigKey = key;
    if (first || !changed || !st) return;
    const txt = (st.dir === 1 ? 'BUY ' : 'SELL ') + label + ' @ ' + fmt(st.entry);
    toast('สัญญาณใหม่: ' + txt, 4000);
    if (document.hidden) document.title = '● ' + txt;
  }

  /* ---------- นับถอยหลังปิดแท่ง M15 ---------- */
  let lastRem = 0;
  function tick() {
    const now = Date.now(), rem = M15 - (now % M15);
    const m = Math.floor(rem / 60000), s = Math.floor(rem / 1000) % 60;
    const el = $('#cd'); if (el) el.textContent = 'แท่งปิดใน ' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
    if (lastRem && rem > lastRem + 5000) { // ข้ามขอบแท่งใหม่ → ดึงค่าสุดท้ายของแท่งที่เพิ่งปิด
      setTimeout(() => pollOnce(false), 2500); setTimeout(() => pollOnce(false), 7000);
    }
    lastRem = rem;
  }

  /* ---------- เลือกสินทรัพย์ / โหลดข้อมูล ---------- */
  function syncSeg() {
    document.querySelectorAll('.seg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.sym === pref.sym)));
  }

  async function show(sym) {
    pref.sym = sym; savePref(); syncSeg();
    const S = store[sym] || (store[sym] = { all: [], res: null });
    const fresh = !S.all.length;
    if (fresh) {
      showBoot('loading');
      try {
        S.loading = S.loading || loadHistory(SYM[sym].api, (p) => { if (pref.sym === sym) setProg(p); });
        const r = await S.loading;
        S.all = r.all; S.updated = Date.now();
      } catch (e) {
        S.loading = null;
        if (pref.sym === sym) showBoot('error', (e && e.name === 'AbortError') ? 'เชื่อมต่อช้าเกินไป' : ((e && e.message) || ''));
        return;
      }
      S.loading = null;
      if (pref.sym !== sym) return;
    }
    analyze(S);
    $('#boot').hidden = true; $('#app').hidden = false;
    initChart();
    paintChart(S);
    renderAll(S);
    checkNewSignal(S, SYM[sym].label);
    startPolling();
    if (!fresh) pollOnce(false); // สลับกลับมาสินทรัพย์ที่โหลดไว้แล้ว → ซิงก์ข้อมูลล่าสุดทันที
  }

  /* ---------- อัปเดตสด ---------- */
  async function pollOnce(manual) {
    const sym = pref.sym, S = store[sym];
    if (!S || !S.all.length || polling) return;
    polling = true;
    const btn = $('#refresh'); if (manual) btn.classList.add('spin');
    try {
      const from = S.all.length - 1;
      await catchUp(SYM[sym].api, S.all);
      S.updated = Date.now(); online = true;
      if (pref.sym !== sym) return;
      if (chart) {
        const added = S.all.length - from;
        if (added > 200) paintChart(S);
        else for (let i = from; i < S.all.length; i++) { try { series.update(LT(S.all[i])); } catch (e) {} }
      }
      if (sigOf(S) !== S.sig) {
        analyze(S); paintOverlays(S); renderAll(S); checkNewSignal(S, SYM[sym].label);
        if (!S.saved || Date.now() - S.saved > 600000) { S.saved = Date.now(); cachePut(SYM[sym].api, S.all); }
      } else { renderHeader(S); renderSignal(S); renderLevels(S); }
      if (manual) toast('อัปเดตแล้ว', 1200);
    } catch (e) {
      online = false; setStatus(S);
      if (manual) toast('เชื่อมต่อไม่ได้ ลองใหม่อีกครั้ง');
    } finally {
      polling = false; btn.classList.remove('spin');
    }
  }

  function startPolling() {
    clearInterval(pollTimer);
    pollTimer = setInterval(() => { if (!document.hidden) pollOnce(false); }, POLL_MS);
  }

  /* ---------- ผูกเหตุการณ์ ---------- */
  document.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.sym && t.dataset.sym !== pref.sym) { show(t.dataset.sym); return; }
    if (t.dataset.copy) {
      const v = t.dataset.copy;
      (navigator.clipboard ? navigator.clipboard.writeText(v) : Promise.reject()).then(() => toast('คัดลอก ' + v + ' แล้ว'), () => toast(v));
      return;
    }
    const S = store[pref.sym];
    if (t.dataset.rr && S) { pref.rr = +t.dataset.rr; savePref(); analyze(S); S.sigKey = undefined; paintOverlays(S); renderAll(S); checkNewSignal(S, SYM[pref.sym].label); return; }
    if (t.hasAttribute('data-strict') && S) { pref.strict = !pref.strict; savePref(); analyze(S); S.sigKey = undefined; paintOverlays(S); renderAll(S); checkNewSignal(S, SYM[pref.sym].label); return; }
    if (t.hasAttribute('data-more') && S) { S.more = !S.more; renderTrades(S); return; }
    if (t.id === 'latest' && chart) { chart.timeScale().scrollToRealTime(); return; }
    if (t.id === 'refresh') pollOnce(true);
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) { document.title = baseTitle; pollOnce(false); }
  });
  window.addEventListener('online', () => { online = true; pollOnce(false); });
  window.addEventListener('offline', () => { online = false; const S = store[pref.sym]; if (S && S.all.length) setStatus(S); });

  setInterval(tick, 1000); tick();
  if (typeof SMC === 'undefined') showBoot('error', 'โหลดระบบวิเคราะห์ไม่สำเร็จ ลองรีเฟรชหน้า');
  else show(pref.sym);
})();
