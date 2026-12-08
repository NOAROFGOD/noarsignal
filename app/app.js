(function () {
  'use strict';
  const E = window.NoarEngine;

  /* ---------- รายการสินทรัพย์ (ดึงจาก Binance ทั้งหมด) ---------- */
  const C = (api, label, name, dec, g) => ({ g: g || 'Crypto ยอดนิยม', label, name, src: 'bn', api, dec, kind: 'crypto', cur: ['USD'] });
  const SYMS = {
    BTC: C('BTCUSDT', 'BTC', 'Bitcoin', 1), ETH: C('ETHUSDT', 'ETH', 'Ethereum', 2), BNB: C('BNBUSDT', 'BNB', 'BNB', 2),
    SOL: C('SOLUSDT', 'SOL', 'Solana', 2), XRP: C('XRPUSDT', 'XRP', 'XRP', 4), DOGE: C('DOGEUSDT', 'DOGE', 'Dogecoin', 5),
    ADA: C('ADAUSDT', 'ADA', 'Cardano', 4),
    ...Object.fromEntries('EURUSD GBPUSD USDJPY AUDUSD USDCAD USDCHF NZDUSD EURGBP EURJPY GBPJPY'.split(' ').map((s) => [s, { g: 'คู่เงิน Forex', label: s, name: s.slice(0, 3) + '/' + s.slice(3), src: 'yf', api: s + '=X', dec: s.endsWith('JPY') ? 3 : 5, kind: 'fx', cur: [s.slice(0, 3), s.slice(3)] }])),
  };
  const HOSTS = {
    bn: ['https://data-api.binance.vision', 'https://api.binance.com', 'https://api-gcp.binance.com', 'https://api1.binance.com'],
  };
  const BAR = 60000, ENTRY_WIN = 20000, KEEP = 1000, WINDOW = 200, CHASE_R = 0.35;
  const GUARD_BEFORE = 3 * 60000, GUARD_AFTER = 5 * 60000; // งดเทรดรอบข่าวแรง

  const $ = (s) => document.querySelector(s);
  const pad = (n) => String(n).padStart(2, '0');
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const cache = {};
  const setT = (id, v) => { const el = $(id); if (el && cache[id + 't'] !== v) { cache[id + 't'] = v; el.textContent = v; } };
  const setH = (id, v) => { const el = $(id); if (el && cache[id + 'h'] !== v) { cache[id + 'h'] = v; el.innerHTML = v; } };
  const setC = (id, v) => { const el = $(id); if (el && cache[id + 'c'] !== v) { cache[id + 'c'] = v; el.className = v; } };
  const setW = (id, v) => { const el = $(id); if (el && cache[id + 'w'] !== v) { cache[id + 'w'] = v; el.style.width = v; } };

  /* ---------- ค่าที่ผู้ใช้ตั้ง ---------- */
  const pref = { sym: 'BTC', sound: false, sys: false, wake: false, stake: 100, mult: 2, max: 5, payout: 85 };
  try {
    const old = JSON.parse(localStorage.getItem('noar_m1') || '{}');
    if (SYMS[old.sym]) pref.sym = old.sym;
    if (old.sound) pref.sound = true;
    Object.assign(pref, JSON.parse(localStorage.getItem('noar_m2') || '{}'));
  } catch (e) {}
  if (!SYMS[pref.sym]) pref.sym = 'BTC';
  const savePref = () => { try { localStorage.setItem('noar_m2', JSON.stringify(pref)); } catch (e) {} };
  const S = () => SYMS[pref.sym];

  let cs = [], off = 0, fetching = false, lastFetch = 0, lastTry = 0, online = true, tFetch = 0;
  let openT = null, lastPrepBar = 0;
  let cur = { dir: 0, lvl: 0, bar: 0, conf: 0, setup: '', why: [], status: '', info: null, cooled: false };
  let res = [], stats = E.stats([]);
  let streak = 0, mx = 0, armed = false, lastAlertBar = 0, closedLen = 0;
  let news = [], me = null, lastRes = null, lastResT = 0;
  const fired = {};

  const now = () => Date.now() + off;
  const dec = () => S().dec;
  const fmt = (n, d) => Number(n).toLocaleString('en-US', { minimumFractionDigits: d == null ? dec() : d, maximumFractionDigits: d == null ? dec() : d });
  const sgn = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + fmt(Math.abs(n));
  const money = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });

  /* ---------- ดึงข้อมูล ---------- */
  async function fetchJSON(url, ms) {
    const ac = new AbortController(), timer = setTimeout(() => ac.abort(), ms || 5000);
    try {
      const r = await fetch(url, { cache: 'no-store', signal: ac.signal });
      if (r.status === 401) { location.replace('/'); throw new Error('unauthorized'); }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } finally { clearTimeout(timer); }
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
  const parseK = (k) => ({ t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4] });
  const kpath = (iv, n) => S().src === 'yf' ? '/api/candles?s=' + encodeURIComponent(S().api) : '/api/v3/klines?symbol=' + S().api + '&interval=' + iv + '&limit=' + n;
  async function syncTime() {
    try {
      const t0 = Date.now(), d = await getJSON('/api/v3/time'), t1 = Date.now();
      off = d.serverTime + (t1 - t0) / 2 - t1; // ชดเชยนาฬิกาเครื่องที่เดินเพี้ยน
    } catch (e) {}
  }

  async function refresh(full) {
    if (fetching) return;
    fetching = true; lastTry = Date.now();
    const sym = pref.sym, src = S();
    try {
      const need = full || !cs.length;
      let raw;
      if (src.src === 'yf') { const d = await fetchJSON(kpath(), 9000); if (!d.ok) throw new Error('feed'); raw = d.candles; }
      else raw = await getJSON(kpath('1m', need ? KEEP : 6), src.src);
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
      if (cs.length > KEEP) cs = cs.slice(-KEEP);
      tFetch = now(); lastFetch = Date.now(); online = true;
      recompute();
    } catch (e) { online = false; }
    finally { fetching = false; }
  }

  const KIND = { tp1: 'ถึงเป้า TP1', sl: 'โดน Stop Loss', time: 'ครบเวลาถือ ปิดที่ราคาตลาด' };
  const fmtR = (r) => (r >= 0 ? '+' : '−') + Math.abs(r).toFixed(2) + 'R';
  function recompute() {
    // แท่งที่ "ปิดจริง" = ปิดก่อนเวลาที่ดึงข้อมูลมาอย่างน้อย 0.25 วินาที (กันเอาค่าที่ยังไม่นิ่งมาคิด)
    let m = cs.length;
    while (m > 0 && cs[m - 1].t + BAR > tFetch - 250) m--;
    if (m < E.CFG.warm + 30) { closedLen = m; return; }
    const closed = cs.slice(0, m), I = E.prepare({ m1: closed }, { kind: S().kind });
    const A = E.analyze(I);
    closedLen = m; res = A.res; openT = A.open;
    stats = E.stats(res, WINDOW);
    streak = E.lossStreak(res); mx = E.maxStreak(res);
    const wasArmed = armed, lr = res[res.length - 1];
    if (lr) lastRes = { t: lr.exitT, dir: lr.dir, win: lr.win, r: lr.r, kind: lr.kind, entry: lr.entry };
    else lastRes = null;
    if (lr && wasArmed && lr.exitT !== lastResT && lastRes) {
      notify('res:' + pref.sym + ':' + lr.exitT, 'signal', (lr.win ? 'WIN ' : 'LOSE ') + S().label + ' · ' + (lr.dir > 0 ? 'BUY' : 'SELL'),
        fmtR(lr.r) + ' · ' + KIND[lr.kind], { quiet: false });
    }
    lastResT = lr ? lr.exitT : 0;
    const s = A.last, bar = closed[m - 1].t + BAR;
    cur = { dir: s.dir, lvl: s.lvl, bar, conf: s.conf || 0, grade: s.grade, setup: s.setup || '', why: s.why || [], status: s.status, info: s.info, parts: s.parts,
      plan: s.dir ? { entry: s.entry, sl: s.sl, tp1: s.tp1, tp2: s.tp2, risk: s.risk } : null, zone: s.zone || null, cooled: A.cooled, prep: !s.dir && !A.open ? A.prep : null };
    if (armed && bar !== lastAlertBar) {
      lastAlertBar = bar;
      if (s.dir && !guard(now())) onSignal(s, bar);
      else if (cur.prep && !guard(now()) && lastPrepBar !== bar) { lastPrepBar = bar; onPrep(cur.prep, bar); }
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
    const n = { id, type, title, body: body || '', t: o.t || Date.now(), read: false };
    notes.unshift(n); notes.sort((a, b) => b.t - a.t); notes = notes.slice(0, 40);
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
    $('#nl').innerHTML = notes.length
      ? notes.map((n) => '<div class="nit' + (n.read ? '' : ' un') + '"><div class="nic ' + n.type + '">' + (ICON[n.type] || '🔔') + '</div><div><b>' + esc(n.title) + '</b>' +
        (n.body ? '<p>' + esc(n.body) + '</p>' : '') + '<small>' + ago(n.t) + '</small></div></div>').join('')
      : '<div class="nempty">ยังไม่มีแจ้งเตือน<br>ข่าวแรง สัญญาณใหม่ และประกาศจากแอดมินจะมาแสดงที่นี่</div>';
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
    if (!sysOK()) { hint('เครื่องนี้ยังเปิดแจ้งเตือนไม่ได้ · iPhone: กดปุ่มแชร์ → "เพิ่มลงหน้าจอโฮม" แล้วเปิดแอปจากไอคอน NOAR แล้วกดปุ่มนี้อีกครั้ง'); return; }
    let p = Notification.permission;
    if (p === 'default') { try { p = await Notification.requestPermission(); } catch (e) {} }
    if (p !== 'granted') { hint('ยังไม่ได้อนุญาตแจ้งเตือน · ไปที่การตั้งค่าของเบราว์เซอร์/แอปแล้วอนุญาตให้ noarsignal.pages.dev แจ้งเตือนได้'); return; }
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
    notify('sig:' + pref.sym + ':' + bar, 'signal', nm + ' ' + l + '',
      s.setup + ' · Entry ' + fmt(s.entry) + ' · SL ' + fmt(s.sl) + ' · TP1 ' + fmt(s.tp1), { t: Date.now() });
  }

  function onPrep(p, bar) {
    if (pref.sound) { beep(p.dir > 0 ? 740 : 520, 0, 0.1); }
    try { navigator.vibrate && navigator.vibrate(40); } catch (e) {}
    const nm = p.dir > 0 ? 'BUY' : 'SELL';
    notify('prep:' + pref.sym + ':' + bar, 'signal', 'เตรียมพร้อม ' + nm + ' ' + S().label + ' · อีก 1 นาที',
      (p.dir > 0 ? 'แนวรับ ' : 'แนวต้าน ') + fmt(p.zone.lo) + '–' + fmt(p.zone.hi) + ' · รอแท่งปิดยืนยัน', { quiet: true, t: Date.now() });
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
  const evs = () => news.filter((e) => S().cur.indexOf(e.cur || 'USD') >= 0);
  const guard = (n) => evs().find((e) => e.impact === 'high' && n >= e.t - GUARD_BEFORE && n <= e.t + GUARD_AFTER) || null;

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

  const clock = (ms) => {
    const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    return (h ? h + ':' + pad(m) : pad(m)) + ':' + pad(s % 60);
  };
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
      const ttl = tier === 60 ? 'ข่าวแรงอีก ' + short(left) : tier === 5 ? 'ข่าวแรงใกล้ประกาศ — งดเทรด' : 'ข่าวแรงประกาศแล้ว — รอราคานิ่ง';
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
    setH('#nn', out ? 'ประกาศแล้ว<small>งดเทรดชั่วคราว</small>' : clock(left) + '<small>' + (left <= 5 * 60000 ? 'ใกล้ประกาศ' : 'อีก') + '</small>');
    newsAlerts(n);
  }

  /* ---------- วาดหน้าจอ ---------- */
  function renderCd(left) {
    const s = Math.ceil(left / 1000), t = pad(Math.floor(s / 60)) + ':' + pad(s % 60);
    setH('#cd', t.split('').map((ch) => (ch === ':' ? '<span class="s">:</span>' : '<span>' + ch + '</span>')).join(''));
    $('#cd').setAttribute('aria-label', 'อีก ' + s + ' วินาที');
  }

  const STATUS = {
    warm: 'กำลังรวบรวมแท่ง M1', quiet: 'ตลาดนิ่งเกินไป ไม่มีจังหวะ', wild: 'ตลาดวิ่งผิดปกติ รอให้นิ่งก่อน', rollover: 'ช่วงรอยต่อวัน (สเปรดกว้าง) งดเทรด',
    kill: 'พักสัญญาณ: ผลล่าสุดแย่กว่าปกติ', cool: 'พักสั้นๆ หลังไม้แพ้', nozone: 'ยังไม่มีแนวรับ/แนวต้านใกล้ราคา', trigger: 'ราคาอยู่ที่แนว รอแท่งปฏิเสธราคา',
    noprep: 'รอเตรียมพร้อมก่อน 1 แท่ง', wide: 'SL ไกลเกินไป ข้ามไม้นี้', noroom: 'แนวตรงข้ามใกล้เกินไป RR ไม่คุ้ม', lowscore: 'เจอแนวแล้วแต่คะแนนยังไม่ถึงเกณฑ์',
    open: 'กำลังถือไม้อยู่',
  };
  function waitText() {
    const I = cur.info, st = cur.status;
    if ((st === 'nozone' || st === 'trigger' || st === 'noprep') && I) {
      const zs = [I.sup && ['แนวรับ', I.sup], I.res && ['แนวต้าน', I.res]].filter(Boolean).sort((x, y) => Math.abs(x[1].mid - I.price) - Math.abs(y[1].mid - I.price));
      if (zs.length) return 'รอราคาเข้าใกล้' + zs[0][0] + ' ' + fmt(zs[0][1].lo) + '–' + fmt(zs[0][1].hi);
    }
    return STATUS[st] || 'ยังไม่มีจังหวะ รอแท่งถัดไป';
  }
  const rClass = (v) => (v > 0.05 ? 'pos' : v < -0.05 ? 'neg' : '');
  const GRADE = { 3: 'A+', 2: 'A', 1: 'B' };
  const gcls = (g) => (g === 'A+' ? 'grade' : g === 'A' ? 'grade a' : 'grade b');
  function render() {
    const n = now(), open = Math.floor(n / BAR) * BAR, left = open + BAR - n, el = n - open;
    const last = cs[cs.length - 1], run = last && last.t === open ? last : null;
    const fresh = cur.bar === open && closedLen > E.CFG.warm + 25;
    const g = guard(n);
    renderCd(left);
    setW('#pg', (el / BAR * 100).toFixed(1) + '%');
    setT('#symlab', S().label + ' · ' + S().name);
    if (last) { setT('#price', fmt(last.c)); setC('#price', run ? (run.c > run.o ? 'up' : run.c < run.o ? 'dn' : '') : ''); }

    let cls = 'card ring-b hero', word = '…', sm = false, sub = '', live = '', why = '', q = false, plan = null, qv = null;
    const px = last ? last.c : 0, chips = (s0) => '<span class="k">' + esc(s0) + '</span>';
    if (!fresh) {
      sub = !cs.length ? (online ? 'กำลังโหลดข้อมูล' : 'เชื่อมต่อไม่ได้ กำลังลองใหม่') : online ? 'กำลังซิงค์แท่งใหม่' : 'ออฟไลน์ กำลังลองใหม่';
    } else if (openT) {
      const buy = openT.dir > 0, lc = E.liveCheck(openT, run || last), r = lc.r;
      cls += buy ? ' buy' : ' sell'; word = buy ? 'BUY' : 'SELL'; q = true; qv = openT;
      plan = { entry: openT.entryFill, sl: openT.sl, tp1: openT.tp1, tp2: openT.tp2, risk: openT.riskA, open: true };
      sub = lc.state === 'tp1' ? 'ราคาถึง TP1 แล้ว รอยืนยันเมื่อแท่งปิด' : lc.state === 'sl' ? 'ราคาแตะ SL แล้ว รอยืนยันเมื่อแท่งปิด' : 'ถือไม้อยู่ · รอถึง TP1 หรือ SL';
      live = 'ตอนนี้ <b class="' + rClass(r) + '">' + fmtR(r) + '</b> · เข้าที่ ' + fmt(openT.entryFill);
      why = chips(openT.setup, openT.zone) + openT.why.map((w) => '<span>' + esc(w) + '</span>').join('');
    } else if (g) {
      cls += ' guard'; word = 'งดเทรด'; sm = true;
      sub = n < g.t ? 'ข่าวแรงอีก ' + clock(g.t - n) : 'ข่าวเพิ่งออก รอราคานิ่ง ' + clock(g.t + GUARD_AFTER - n);
      live = thTitle(g);
    } else if (cur.dir) {
      const buy = cur.dir > 0, P = cur.plan, moved = P.risk ? cur.dir * (px - P.entry) / P.risk : 0;
      const late = el > ENTRY_WIN || moved > CHASE_R || moved < -0.5;
      cls += buy ? ' buy' : ' sell'; if (late) cls += ' late';
      word = buy ? 'BUY' : 'SELL'; q = true; qv = cur; plan = P;
      sub = late ? (el > ENTRY_WIN ? 'เลยเวลาเข้า รอจังหวะถัดไป' : moved > CHASE_R ? 'ราคาหนีจุดเข้าไปแล้ว อย่าไล่' : 'ราคาสวนแผนแล้ว รอจังหวะถัดไป') : 'เข้าที่ราคาตลาดตอนนี้ · ตั้ง SL/TP ตามแผน';
      if (run) live = 'จุดเข้าอ้างอิง ' + fmt(P.entry) + ' · ราคาตอนนี้ ' + fmt(px) + ' (' + (moved >= 0 ? '+' : '−') + Math.abs(moved).toFixed(2) + 'R)';
      why = chips(cur.setup, cur.zone) + cur.why.map((w) => '<span>' + esc(w) + '</span>').join('');
    } else if (cur.prep) {
      // เตรียมพร้อม: แท่งนี้ (1 นาที) คือช่วงเตือนล่วงหน้า · ถ้าแท่งปิดแล้วเข้าเงื่อนไขจะออกไม้ทันทีที่แท่งใหม่เปิด
      const P = cur.prep, buy = P.dir > 0;
      cls += ' prep ' + (buy ? 'pbuy' : 'psell'); word = 'PREPARE'; sm = true;
      sub = 'เตรียมพร้อม ' + (buy ? 'BUY' : 'SELL') + ' · ออกไม้ทันทีถ้าแท่งนี้ปิดยืนยัน';
      live = '<b class="' + (buy ? 'up' : 'dn') + '">' + (buy ? '▲ แนวรับ ' : '▼ แนวต้าน ') + fmt(P.zone.lo) + '–' + fmt(P.zone.hi) + '</b>';
    } else {
      word = 'WAIT'; sm = true; sub = waitText();
    }
    if (plan) {
      const rr = (v) => (Math.abs(v - plan.entry) / plan.risk).toFixed(1) + 'R';
      setT('#plE', fmt(plan.entry)); setT('#plS', fmt(plan.sl)); setT('#plT', fmt(plan.tp1)); setT('#plU', fmt(plan.tp2));
      setT('#plSr', '−1R'); setT('#plTr', '+' + rr(plan.tp1)); setT('#plUr', '+' + rr(plan.tp2));
      setT('#plEl', plan.open ? 'ราคาเข้า' : 'ENTRY');
    }
    $('#plan').hidden = !plan;
    if (q && qv) { cur.qg = qv.grade; cur.qc = qv.conf; }
    if (fresh && left <= 10000) cls += ' hot';
    setC('#hero', cls);
    setC('#sig', 'sig' + (sm ? ' sm' : ''));
    setT('#sig', word);
    setT('#sub', sub);
    setH('#live', live.indexOf('<b') >= 0 ? live : esc(live));
    setH('#why', why);
    $('#qrow').hidden = true;
    if (q) {
      setT('#grade', cur.qg || 'A'); setC('#grade', gcls(cur.qg));
      setW('#cbar', (cur.qc || 0) + '%'); setT('#cpct', 'คะแนน ' + (cur.qc || 0) + '/100');
    }

    renderResult();
    renderNews(n);
    renderUser();
    if (!$('#side').hidden && Date.now() - (cache.sideAt || 0) > 1000) { cache.sideAt = Date.now(); renderSide(); }
    if (cache.lastOnline !== online) { if (cache.lastOnline === true && !online) notify('off:' + Math.floor(Date.now() / 600000), 'system', 'ขาดการเชื่อมต่อข้อมูลราคา', 'กำลังลองเชื่อมต่อใหม่อัตโนมัติ — สัญญาณอาจล่าช้า', { quiet: false }); cache.lastOnline = online; }
  }

  function renderResult() {
    const b = $('#rb');
    if (!lastRes || openT || cur.dir) { b.hidden = true; return; }
    b.hidden = false;
    const r = lastRes, fresh = now() - r.t < 120000;
    setC('#rb', 'rb ' + (r.win ? 'win' : 'lose') + (fresh ? ' fresh' : ''));
    setT('#rbt', r.win ? 'WIN' : 'LOSE');
    setT('#rbv', fmtR(r.r));
    setT('#rbm', 'ไม้ล่าสุด · ' + (r.dir > 0 ? 'BUY' : 'SELL') + ' · ' + KIND[r.kind] + ' · ' +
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
  /* ---------- Sidebar: แท็บ ---------- */
  let tab = 'acc', macro = null, macroAt = 0, macroBusy = false, mcat = 'all';
  function setTab(t) {
    tab = t;
    document.querySelectorAll('.tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.t === t)));
    ['acc', 'mac'].forEach((k) => { $('#tp-' + k).hidden = k !== t; });
    if (t === 'mac' && Date.now() - macroAt > 5 * 60000) loadMacro();
    renderSide();
  }
  document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.t)));
  document.querySelectorAll('#tp-mac .chips button').forEach((b) => b.addEventListener('click', () => {
    mcat = b.dataset.c;
    document.querySelectorAll('#tp-mac .chips button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    cache.macK = ''; renderMacro();
  }));
  function renderSide() { if (tab === 'mac') renderMacro(); }

  async function loadMacro() {
    if (macroBusy) return; macroBusy = true;
    try {
      const r = await fetch('/api/macro', { cache: 'no-store' });
      if (r.status === 401) { location.replace('/'); return; }
      const d = await r.json();
      macro = d; macroAt = Date.now(); cache.macK = '';
    } catch (e) { macro = macro || { markets: [], headlines: [], fail: true }; }
    finally { macroBusy = false; renderMacro(); }
  }
  const CATN = { econ: 'เศรษฐกิจ', pol: 'การเมือง', crypto: 'คริปโต' };
  const pct = (p) => (p >= 0.995 ? '>99' : p < 0.01 ? '<1' : Math.round(p * 100)) + '%';
  function renderMacro() {
    // ปฏิทินข่าว (ทุกสกุลเงิน) — อัปเดตนับถอยหลังทุกวินาที
    const n = now(), show = mcat === 'all' || mcat === 'econ';
    document.querySelectorAll('[data-sec="cal"]').forEach((e) => { e.hidden = !show; });
    if (show) {
      const up = news.filter((e) => e.t + 30 * 60000 > n).slice(0, 18);
      let h = '', day = '';
      for (const e of up) {
        const dl = new Date(e.t).toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', weekday: 'long', day: 'numeric', month: 'short' });
        if (dl !== day) { day = dl; h += '<div class="day">' + esc(dl) + '</div>'; }
        const left = e.t - n, fc = [e.forecast && 'คาด ' + e.forecast, e.previous && 'ก่อนหน้า ' + e.previous].filter(Boolean).join(' · ');
        h += '<div class="ce ' + e.impact + (left < 0 ? ' past' : left < 60 * 60000 ? ' soon' : '') + '"><time>' +
          new Date(e.t).toLocaleTimeString('th-TH', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false }) +
          '</time><div><b><span class="im"></span>' + esc(thTitle(Object.assign({}, e, { cur: e.cur === 'USD' ? '' : e.cur }))) + (e.cur === 'USD' ? ' <small style="display:inline">USD</small>' : '') + '</b>' +
          (fc ? '<small>' + esc(fc) + '</small>' : '') + '</div><em>' + (left < 0 ? 'ออกแล้ว' : clock(left)) + '</em></div>';
      }
      setH('#mCal', h || '<div class="empty2">' + (cache.newsFail ? 'โหลดปฏิทินข่าวไม่ได้ในตอนนี้' : 'ไม่มีข่าวสำคัญในช่วงนี้') + '</div>');
    }
    const key = mcat + ':' + macroAt + ':' + Math.floor(Date.now() / 60000);
    if (cache.macK === key) return; cache.macK = key;
    if (!macro) return;
    const pm = (macro.markets || []).filter((m) => mcat === 'all' || m.cat === mcat).slice(0, 10);
    setH('#mPm', pm.length ? pm.map((m) => '<div class="pmk"><div class="tg"><span>' + (CATN[m.cat] || '') + '</span>' +
      (m.end ? '<span>ปิด ' + new Date(m.end).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' }) + '</span>' : '') +
      (m.vol ? '<span>วอลุ่ม $' + Number(m.vol).toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 }) + '</span>' : '') + '</div>' +
      '<div class="q">' + esc(m.title) + '</div>' +
      m.out.map((o) => '<div class="oc"><div class="ob"><i style="width:' + Math.max(2, o.p * 100).toFixed(1) + '%"></i><span>' + esc(o.name) + '</span></div><b>' + pct(o.p) + '</b></div>').join('') +
      (m.url ? '<a href="' + esc(m.url) + '" target="_blank" rel="noopener">ดูที่ Polymarket ↗</a>' : '') + '</div>').join('')
      : '<div class="empty2">' + (macro.fail ? 'โหลดข้อมูลไม่ได้ในตอนนี้ ลองใหม่อีกครั้ง' : 'ยังไม่มีตลาดคาดการณ์ในหมวดนี้') + '</div>');
    const hl = (macro.headlines || []).filter((x) => mcat === 'all' || x.cat === mcat).slice(0, 20);
    setH('#mHl', hl.length ? hl.map((x) => '<a class="hi" href="' + esc(x.url) + '" target="_blank" rel="noopener"><div class="tg"><span class="' + (x.imp >= 3 ? 'i3' : '') + '">' + esc(x.tag) + '</span>' +
      (x.imp >= 3 ? '🔥 ผลกระทบสูง · ' : '') + esc(x.src) + ' · ' + ago(x.t) + '</div><b>' + esc(x.title) + '</b></a>').join('')
      : '<div class="empty2">' + (macro.fail ? 'โหลดข่าวไม่ได้ในตอนนี้' : 'ยังไม่มีหัวข้อข่าวในหมวดนี้') + '</div>');
    if (macro.at) setT('#mAt', 'อัปเดต ' + ago(macro.at));
  }

  function openSide() { $('#side').hidden = false; $('#sov').hidden = false; $('#sx').focus(); renderSide(); }
  function closeSide() { $('#side').hidden = true; $('#sov').hidden = true; $('#menu').focus(); }
  $('#menu').addEventListener('click', openSide);
  $('#sx').addEventListener('click', closeSide);
  $('#sov').addEventListener('click', closeSide);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#side').hidden) closeSide(); });

  /* ---------- ควบคุม ---------- */
  const CK = '<svg class="ck" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5 9-10"/></svg>';
  function buildPair() {
    let h = '', g = '';
    Object.keys(SYMS).forEach((k) => {
      const y = SYMS[k];
      if (y.g !== g) { g = y.g; h += '<div class="pgl">' + esc(g) + '</div>'; }
      h += '<button type="button" class="pi" role="option" data-k="' + k + '"><b>' + esc(y.label) + '</b><span>' + esc(y.name) + '</span>' + CK + '</button>';
    });
    $('#pm').innerHTML = h;
  }
  function syncUI() {
    setT('#pairLab', S().label);
    document.querySelectorAll('#pm .pi').forEach((el) => el.setAttribute('aria-selected', String(el.dataset.k === pref.sym)));
  }
  function openPair(o) {
    $('#pm').hidden = !o; $('#pov').hidden = !o; $('#pairBtn').setAttribute('aria-expanded', String(o));
    if (o) { const a = $('#pm .pi[aria-selected="true"]'); if (a) a.scrollIntoView({ block: 'center' }); }
  }
  $('#pairBtn').addEventListener('click', () => openPair($('#pm').hidden));
  $('#pov').addEventListener('click', () => openPair(false));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#pm').hidden) { openPair(false); $('#pairBtn').focus(); } });
  $('#pm').addEventListener('click', (e) => {
    const it = e.target.closest('.pi'); if (!it) return;
    const k = it.dataset.k; openPair(false);
    if (!SYMS[k] || k === pref.sym) return;
    pref.sym = k; savePref(); syncUI();
    cs = []; armed = false; cur = { dir: 0, lvl: 0, bar: 0, conf: 0, setup: '', why: [], status: '', info: null, cooled: false };
    res = []; stats = E.stats([]); streak = 0; mx = 0; closedLen = 0; tFetch = 0; openT = null; lastPrepBar = 0;
    lastRes = null; lastResT = 0; online = true; refresh(true);
  });
  function tick() {
    const n = now(), open = Math.floor(n / BAR) * BAR, t = Date.now();
    if (!fetching) {
      if (cur.bar !== open && t - lastTry > 450) refresh(); // แท่งใหม่เพิ่งเริ่ม ดึงทันที
      else if (t - lastFetch > (open + BAR - n < 6000 ? 1500 : 3000) && t - lastTry > 1000) refresh();
    }
    render();
  }

  buildPair(); syncUI(); renderBell(); render();
  loadMe(); loadNews(); loadNotices(); syncTime().then(() => refresh(true));
  setInterval(tick, 250);
  setInterval(loadNews, 10 * 60000);
  setInterval(() => { if (!document.hidden) loadNotices(); }, 30000);
  setInterval(syncTime, 5 * 60000);
  setInterval(loadMe, 5 * 60000);
  setInterval(() => { if (!$('#sheet').hidden) renderSheet(); }, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { lastFetch = 0; refresh(); loadNotices(); } });
})();
