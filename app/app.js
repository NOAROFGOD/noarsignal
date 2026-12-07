(function () {
  'use strict';
  const E = window.NoarEngine;

  /* ---------- รายการสินทรัพย์ (ดึงจาก Binance ทั้งหมด) ----------
   * src 'bn' = Binance Spot · 'bf' = Binance Futures (ทอง/เงินจริง XAUUSDT/XAGUSDT ไม่ใช่ PAXG) */
  const C = (api, label, name, dec, g) => ({ g: g || 'Crypto ยอดนิยม', label, name, src: 'bn', api, dec, kind: 'crypto', cur: ['USD'] });
  const SYMS = {
    XAU: { g: 'ทอง / เงิน', label: 'XAU', name: 'ทองคำ · Gold', src: 'bf', api: 'XAUUSDT', dec: 2, kind: 'crypto', cur: ['USD'] },
    XAG: { g: 'ทอง / เงิน', label: 'XAG', name: 'เงิน · Silver', src: 'bf', api: 'XAGUSDT', dec: 3, kind: 'crypto', cur: ['USD'] },
    BTC: C('BTCUSDT', 'BTC', 'Bitcoin', 1), ETH: C('ETHUSDT', 'ETH', 'Ethereum', 2), BNB: C('BNBUSDT', 'BNB', 'BNB', 2),
    SOL: C('SOLUSDT', 'SOL', 'Solana', 2), XRP: C('XRPUSDT', 'XRP', 'XRP', 4), DOGE: C('DOGEUSDT', 'DOGE', 'Dogecoin', 5),
    ADA: C('ADAUSDT', 'ADA', 'Cardano', 4),
    AVAX: C('AVAXUSDT', 'AVAX', 'Avalanche', 2, 'Crypto อื่นๆ'), LINK: C('LINKUSDT', 'LINK', 'Chainlink', 3, 'Crypto อื่นๆ'),
    TRX: C('TRXUSDT', 'TRX', 'TRON', 5, 'Crypto อื่นๆ'), DOT: C('DOTUSDT', 'DOT', 'Polkadot', 3, 'Crypto อื่นๆ'),
    LTC: C('LTCUSDT', 'LTC', 'Litecoin', 2, 'Crypto อื่นๆ'), SUI: C('SUIUSDT', 'SUI', 'Sui', 4, 'Crypto อื่นๆ'),
    TON: C('TONUSDT', 'TON', 'Toncoin', 3, 'Crypto อื่นๆ'), NEAR: C('NEARUSDT', 'NEAR', 'NEAR', 3, 'Crypto อื่นๆ'),
    BCH: C('BCHUSDT', 'BCH', 'Bitcoin Cash', 2, 'Crypto อื่นๆ'), SHIB: C('SHIBUSDT', 'SHIB', 'Shiba Inu', 8, 'Crypto อื่นๆ'),
    PEPE: C('PEPEUSDT', 'PEPE', 'Pepe', 8, 'Crypto อื่นๆ'), UNI: C('UNIUSDT', 'UNI', 'Uniswap', 3, 'Crypto อื่นๆ'),
    AAVE: C('AAVEUSDT', 'AAVE', 'Aave', 2, 'Crypto อื่นๆ'), ATOM: C('ATOMUSDT', 'ATOM', 'Cosmos', 3, 'Crypto อื่นๆ'),
  };
  const HOSTS = {
    bn: ['https://data-api.binance.vision', 'https://api.binance.com', 'https://api-gcp.binance.com', 'https://api1.binance.com'],
    bf: ['https://fapi.binance.com', 'https://fapi1.binance.com', 'https://fapi2.binance.com', 'https://fapi3.binance.com'],
  };
  const BAR = 60000, ENTRY_WIN = 20000, KEEP = 1000, WINDOW = 300, CHART_N = 45;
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
  let cur = { dir: 0, lvl: 0, bar: 0, p: null, setup: '', why: [], snap: null, cooled: false };
  let res = [], stats = { n: 0, rate: null, wins: 0, losses: 0, buy: { n: 0, w: 0 }, sell: { n: 0, w: 0 } };
  let streak = 0, mx = 0, armed = false, lastAlertBar = 0, closedLen = 0;
  let news = [], me = null, lastRes = null, lastResT = 0, ind = null, closedArr = [], ext = null;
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
  const kpath = (n) => (S().src === 'bf' ? '/fapi/v1/klines?symbol=' : '/api/v3/klines?symbol=') + S().api + '&interval=1m&limit=' + n;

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
      const arr = (await getJSON(kpath(need ? KEEP : 6), src.src)).map(parseK);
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

  function recompute() {
    // แท่งที่ "ปิดจริง" = ปิดก่อนเวลาที่ดึงข้อมูลมาอย่างน้อย 0.25 วินาที (กันเอาค่าที่ยังไม่นิ่งมาคิด)
    let m = cs.length;
    while (m > 0 && cs[m - 1].t + BAR > tFetch - 250) m--;
    if (m < E.CFG.warm + 30) { closedLen = m; return; }
    const closed = cs.slice(0, m), I = E.build(closed, { kind: S().kind });
    const A = E.analyze(closed, I);
    closedLen = m; res = A.res; ind = I; closedArr = closed;
    try { ext = extras(closed, I, m - 1, A); } catch (e) { ext = null; }
    stats = E.stats(res, WINDOW);
    streak = E.lossStreak(res); mx = E.maxStreak(res);
    const wasArmed = armed, lr = res[res.length - 1];
    if (lr && cs[lr.i + 1]) {
      const k = cs[lr.i + 1], pnl = lr.dir * (k.c - k.o);
      lastRes = { t: lr.t, dir: lr.dir, win: lr.win, pnl, pct: pnl / k.o * 100 };
    } else lastRes = null;
    if (lr && wasArmed && lr.t !== lastResT && lastRes) {
      notify('res:' + pref.sym + ':' + lr.t, 'signal', (lr.win ? 'WIN ' : 'LOSE ') + S().label + ' · ' + (lr.dir > 0 ? 'BUY' : 'SELL'),
        (lastRes.pnl >= 0 ? '+' : '−') + fmt(Math.abs(lastRes.pnl)) + ' · ถือ 1 นาที', { quiet: false });
    }
    lastResT = lr ? lr.t : 0;
    const s = A.last, bar = closed[m - 1].t + BAR;
    cur = { dir: s.dir, lvl: s.lvl, bar, p: s.p, conf: s.conf, grade: s.grade, agree: s.agree || 0, setup: s.setup, setupN: s.setupN, why: s.why || [], snap: s.snap, cooled: A.cooled };
    if (armed && bar !== lastAlertBar) {
      lastAlertBar = bar;
      if (s.dir && !guard(now())) onSignal(s, bar);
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
    notify('sig:' + pref.sym + ':' + bar, 'signal', nm + ' ' + l + ' · เกรด ' + (s.grade || '') + ' (มั่นใจ ' + (s.conf || 0) + '%)',
      s.setup + (s.agree > 1 ? ' · ยืนยัน ' + s.agree + ' กลยุทธ์' : ''), { t: Date.now() });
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

  const BLOCK = { quiet: 'ตลาดนิ่งเกินไป ไม่มีจังหวะ', wild: 'ตลาดวิ่งผิดปกติ รอให้นิ่งก่อน', rollover: 'ช่วงรอยต่อวัน (สเปรดกว้าง) งดเทรด', nodata: 'ข้อมูลยังไม่พอ' };
  const REG = { trend: 'มีเทรนด์', range: 'ไซด์เวย์', mixed: 'กึ่งเทรนด์' };
  const GRADE = { 3: 'A+', 2: 'A', 1: 'B' };
  const gcls = (g) => (g === 'A+' ? 'grade' : g === 'A' ? 'grade a' : 'grade b');
  function session(n) {
    const h = new Date(n).getUTCHours(), a = [];
    if (h < 9) a.push('โตเกียว'); if (h >= 7 && h < 16) a.push('ลอนดอน'); if (h >= 12 && h < 21) a.push('นิวยอร์ก');
    return a.length ? a.join(' + ') : 'เงียบ (รอยต่อวัน)';
  }

  function render() {
    const n = now(), open = Math.floor(n / BAR) * BAR, left = open + BAR - n, el = n - open;
    const last = cs[cs.length - 1], run = last && last.t === open ? last : null;
    const fresh = cur.bar === open && closedLen > E.CFG.warm + 25;
    const g = guard(n);
    renderCd(left);
    setW('#pg', (el / BAR * 100).toFixed(1) + '%');
    setT('#symlab', S().label + ' · ' + S().name + ' · M1');
    if (last) { setT('#price', fmt(last.c)); setC('#price', run ? (run.c > run.o ? 'up' : run.c < run.o ? 'dn' : '') : ''); }

    let cls = 'card ring-b hero', word = '…', sm = false, sub = '', live = '', why = '', q = false;
    if (!fresh) {
      sub = !cs.length ? (online ? 'กำลังโหลดข้อมูล' : 'เชื่อมต่อไม่ได้ กำลังลองใหม่') : online ? 'กำลังซิงค์แท่งใหม่' : 'ออฟไลน์ กำลังลองใหม่';
    } else if (g) {
      cls += ' guard'; word = 'งดเทรด'; sm = true;
      sub = n < g.t ? 'ข่าวแรงอีก ' + clock(g.t - n) : 'ข่าวเพิ่งออก รอราคานิ่ง ' + clock(g.t + GUARD_AFTER - n);
      live = thTitle(g);
    } else if (!cur.dir) {
      word = 'WAIT'; sm = true;
      sub = cur.cooled ? 'พักสัญญาณ ตลาดช่วงนี้แกว่งผิดจังหวะ' : cur.snap && cur.snap.block ? BLOCK[cur.snap.block] : cur.why[0] || 'ยังไม่มีจังหวะ รอแท่งถัดไป';
    } else {
      const buy = cur.dir > 0, late = el > ENTRY_WIN;
      cls += buy ? ' buy' : ' sell'; if (late) cls += ' late';
      word = buy ? 'BUY' : 'SELL'; q = true;
      sub = late ? 'เลยเวลาเข้า รอแท่งถัดไป' : 'เข้าตอนนี้ · ถือ 1 นาที';
      if (run) {
        const diff = run.c - run.o;
        live = 'เปิดแท่ง ' + fmt(run.o) + ' · ตอนนี้ <b class="' + (diff * cur.dir > 0 ? 'pos' : diff * cur.dir < 0 ? 'neg' : '') + '">' + sgn(diff) + '</b> · ' + (diff * cur.dir > 0 ? 'กำลัง WIN' : diff * cur.dir < 0 ? 'กำลัง LOSE' : 'เสมอ');
      }
      why = '<span class="k">' + esc(cur.setup) + '</span>' + (cur.agree > 1 ? '<span class="k">ยืนยัน ' + cur.agree + ' กลยุทธ์</span>' : '') +
        cur.why.slice(1).map((w) => '<span>' + esc(w) + '</span>').join('');
    }
    if (fresh && left <= 10000) cls += ' hot';
    setC('#hero', cls);
    setC('#sig', 'sig' + (sm ? ' sm' : ''));
    setT('#sig', word);
    setT('#sub', sub);
    setH('#live', live.indexOf('<b') >= 0 ? live : esc(live));
    setH('#why', why);
    $('#qrow').hidden = !q;
    if (q) {
      setT('#grade', cur.grade || 'A'); setC('#grade', gcls(cur.grade));
      setW('#cbar', (cur.conf || 0) + '%'); setT('#cpct', 'มั่นใจ ' + (cur.conf || 0) + '%');
    }
    setT('#cdl', fresh && cur.dir && !g && el <= ENTRY_WIN ? 'ออกเมื่อแท่งปิดใน' : 'แท่งปิดใน');

    renderQuality(fresh);
    renderResult();
    renderNews(n);
    renderUser();
    if (Date.now() - (cache.chartAt || 0) > 1000) { cache.chartAt = Date.now(); renderChart(); }
    if (!$('#side').hidden && Date.now() - (cache.sideAt || 0) > 1000) { cache.sideAt = Date.now(); renderSide(); }
    if (cache.lastOnline !== online) { if (cache.lastOnline === true && !online) notify('off:' + Math.floor(Date.now() / 600000), 'system', 'ขาดการเชื่อมต่อข้อมูลราคา', 'กำลังลองเชื่อมต่อใหม่อัตโนมัติ — สัญญาณอาจล่าช้า', { quiet: false }); cache.lastOnline = online; }
  }

  /* ---------- ข้อมูลเสริม: คำนวณครั้งเดียวต่อแท่ง ---------- */
  const emaA = (v, p) => { const k = 2 / (p + 1), o = []; let e = v[0]; for (let i = 0; i < v.length; i++) { e = i ? v[i] * k + e * (1 - k) : v[0]; o.push(e); } return o; };
  function rsiLast(c, p) {
    if (c.length < p + 1) return null;
    let ag = 0, al = 0;
    for (let i = 1; i < c.length; i++) {
      const d = c[i] - c[i - 1], gg = d > 0 ? d : 0, l = d < 0 ? -d : 0;
      if (i <= p) { ag += gg / p; al += l / p; } else { ag = (ag * (p - 1) + gg) / p; al = (al * (p - 1) + l) / p; }
    }
    return al === 0 ? 100 : 100 - 100 / (1 + ag / al);
  }
  function agg(cl, ms) {
    const out = [];
    for (const k of cl) {
      const b = Math.floor(k.t / ms) * ms, o = out[out.length - 1];
      if (o && o.t === b) { o.h = Math.max(o.h, k.h); o.l = Math.min(o.l, k.l); o.c = k.c; }
      else out.push({ t: b, o: k.o, h: k.h, l: k.l, c: k.c });
    }
    return out;
  }
  function tfInfo(cl, ms, lab) {
    const b = ms === BAR ? cl : agg(cl, ms);
    if (b.length < 8) return { lab, dir: 0, rsi: null, chg: null, rng: null };
    const c = b.map((x) => x.c), f = emaA(c, 5), s = emaA(c, Math.min(13, Math.floor(b.length / 2))), i = b.length - 1;
    const dir = f[i] > s[i] && c[i] > s[i] ? 1 : f[i] < s[i] && c[i] < s[i] ? -1 : 0;
    const lb = b.slice(-Math.min(12, b.length));
    const ref = b[Math.max(0, i - 1)].c;
    return { lab, dir, rsi: rsiLast(c, Math.min(14, b.length - 2)), chg: (c[i] - ref) / ref * 100, rng: [Math.min(...lb.map((x) => x.l)), Math.max(...lb.map((x) => x.h))] };
  }
  function extras(cl, ind, i, A) {
    const x = {};
    const last20 = cl.slice(-20);
    let ub = 0, db = 0;
    for (const k of last20) { const d = k.c - k.o; if (d > 0) ub += d; else db -= d; }
    x.buyP = ub + db > 0 ? Math.round(ub / (ub + db) * 100) : 50;
    let avg = 0, m = 0; for (let j = Math.max(0, i - 99); j <= i; j++) { avg += ind.atr[j]; m++; } avg = m ? avg / m : 0;
    x.volR = avg ? ind.atr[i] / avg : 1;
    x.vol = x.volR < 0.7 ? 'ต่ำ' : x.volR > 1.5 ? 'สูง' : 'ปกติ';
    x.health = E.health(ind, i);
    x.ready = x.health.filter((h) => h.on).length;
    x.feed = A.res.slice(-12).map((r) => ({ t: r.t, dir: r.dir, g: GRADE[r.lvl] || 'B' })).reverse();
    x.mtf = [tfInfo(cl, BAR, 'M1'), tfInfo(cl, 5 * BAR, 'M5'), tfInfo(cl, 15 * BAR, 'M15'), tfInfo(cl, 60 * BAR, 'H1')];
    const h60 = cl.slice(-60), H = Math.max(...h60.map((k) => k.h)), L = Math.min(...h60.map((k) => k.l)), Cc = h60[h60.length - 1].c;
    const P = (H + L + Cc) / 3;
    x.piv = { R2: P + (H - L), R1: 2 * P - L, P, S1: 2 * P - H, S2: P - (H - L) };
    const d0 = Math.floor(cl[i].t / 864e5) * 864e5, today = cl.filter((k) => k.t >= d0);
    x.day = today.length ? { o: today[0].o, h: Math.max(...today.map((k) => k.h)), l: Math.min(...today.map((k) => k.l)), n: today.length } : null;
    // มุมมองรวม: ถ่วงน้ำหนักเทรนด์หลายไทม์เฟรม + RSI + แรงซื้อ + ตำแหน่งใน Bollinger
    const w = { M1: 0.6, M5: 1, M15: 1.2, H1: 1.4 };
    let sc = 0, tot = 0;
    for (const t of x.mtf) { sc += t.dir * w[t.lab]; tot += w[t.lab]; }
    const r = ind.rsi[i], bbw = ind.up[i] - ind.lo[i], pb = isFinite(bbw) && bbw > 0 ? (cl[i].c - ind.lo[i]) / bbw : 0.5;
    sc += ((x.buyP - 50) / 50) * 1.2; tot += 1.2;
    sc += ((r - 50) / 50) * 0.6; tot += 0.6;
    x.bias = Math.max(-1, Math.min(1, sc / tot));
    x.pb = pb;
    return x;
  }

  function renderQuality(fresh) {
    const x = ext;
    let v = null, lab = 'ความพร้อม';
    if (x) {
      if (cur.dir && fresh) { v = cur.conf || 0; lab = 'เกรด ' + (cur.grade || '') + ' · มั่นใจ'; }
      else {
        const blk = cur.snap && cur.snap.block;
        v = blk ? 15 : Math.round(Math.max(10, Math.min(95, 28 + x.ready * 9 + Math.min(15, (cur.snap ? cur.snap.adx : 0) / 2) - Math.abs(x.volR - 1) * 12)));
        lab = 'ความพร้อม';
      }
    }
    setT('#qv', v == null ? '—' : v + '%'); setT('#ql', lab);
    const ring = $('#qRing'), off = (314.16 * (1 - (v || 0) / 100)).toFixed(1);
    if (ring && cache.ring !== off) { cache.ring = off; ring.style.strokeDashoffset = off; }
    if (!x) return;
    const t5 = cur.snap ? cur.snap.t5 : 0;
    setH('#mT', t5 > 0 ? '<span class="up">▲ ขาขึ้น</span>' : t5 < 0 ? '<span class="dn">▼ ขาลง</span>' : '<span class="fl">● ยังไม่ชัด</span>');
    setT('#mR', cur.snap ? (REG[cur.snap.regime] || '—') + ' · ADX ' + cur.snap.adx.toFixed(0) : '—');
    setH('#mV', '<span class="' + (x.vol === 'สูง' ? 'dn' : x.vol === 'ต่ำ' ? 'fl' : 'up') + '">' + x.vol + '</span> · ×' + x.volR.toFixed(2));
    setT('#mS', x.ready + ' / ' + E.NS + ' ตัว');
    setT('#pB', x.buyP + '%'); setT('#pS', (100 - x.buyP) + '%');
    setW('#pbB', x.buyP + '%'); setW('#pbS', (100 - x.buyP) + '%');
    const tm = (t) => new Date(t).toLocaleTimeString('th-TH', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false });
    let fh = '';
    if (cur.dir && fresh) fh += '<div class="fi new ' + (cur.dir > 0 ? 'buy' : 'sell') + '"><b>' + (cur.dir > 0 ? '▲ BUY' : '▼ SELL') + '</b>ตอนนี้ · ' + esc(cur.grade || '') + '</div>';
    fh += x.feed.map((f) => '<div class="fi ' + (f.dir > 0 ? 'buy' : 'sell') + '"><b>' + (f.dir > 0 ? '▲ BUY' : '▼ SELL') + '</b>' + tm(f.t) + ' · ' + f.g + '</div>').join('');
    setH('#feed', fh || '<div class="fi" style="min-width:100%">ยังไม่มีสัญญาณในช่วงนี้</div>');
    setT('#qsub', session(now()));
  }

  function renderChart() {
    const svg = $('#chart');
    if (!cs.length || !ind) { if (cache.chartK !== 'empty') { cache.chartK = 'empty'; svg.innerHTML = '<text x="250" y="105" fill="#776b72" font-size="13" text-anchor="middle">กำลังโหลดกราฟ…</text>'; } return; }
    const N = CHART_N, arr = cs.slice(-N), last = arr[arr.length - 1];
    const key = last.t + ':' + last.c + ':' + res.length;
    if (cache.chartK === key) return; cache.chartK = key;
    const W = 500, Hh = 200, pt = 10, pb = 16, pr = 46;
    let hi = -Infinity, lo = Infinity;
    for (const k of arr) { hi = Math.max(hi, k.h); lo = Math.min(lo, k.l); }
    const pad2 = (hi - lo) * 0.08 || 1; hi += pad2; lo -= pad2;
    const y = (v) => pt + (hi - v) / (hi - lo) * (Hh - pt - pb), cw = (W - pr) / N, bx = (j) => j * cw + cw / 2;
    const off2 = cs.length - arr.length;
    let h = '';
    for (let g = 0; g <= 3; g++) { const v = lo + (hi - lo) * g / 3, yy = y(v).toFixed(1); h += '<line x1="0" x2="' + (W - pr) + '" y1="' + yy + '" y2="' + yy + '" stroke="rgba(255,255,255,.06)"/><text x="' + (W - 2) + '" y="' + (+yy + 4) + '" fill="#776b72" font-size="10" text-anchor="end">' + fmt(v) + '</text>'; }
    // เส้น EMA จาก ind (เฉพาะแท่งที่ปิดแล้ว)
    const line = (src, col) => {
      let d = '';
      for (let j = 0; j < arr.length; j++) { const gi = off2 + j; if (gi < src.length) d += (d ? 'L' : 'M') + bx(j).toFixed(1) + ' ' + y(src[gi]).toFixed(1); }
      return d ? '<path d="' + d + '" fill="none" stroke="' + col + '" stroke-width="1.4" opacity=".85"/>' : '';
    };
    h += line(ind.eF, '#ff4fd8') + line(ind.eS, '#ffd166');
    arr.forEach((k, j) => {
      const upk = k.c >= k.o, col = upk ? '#2df598' : '#ff2d55', x0 = bx(j);
      const yb = y(Math.max(k.o, k.c)), hb = Math.max(1, Math.abs(y(k.o) - y(k.c)));
      h += '<line x1="' + x0.toFixed(1) + '" x2="' + x0.toFixed(1) + '" y1="' + y(k.h).toFixed(1) + '" y2="' + y(k.l).toFixed(1) + '" stroke="' + col + '" stroke-width="1"/>' +
        '<rect x="' + (x0 - cw * 0.32).toFixed(1) + '" y="' + yb.toFixed(1) + '" width="' + (cw * 0.64).toFixed(1) + '" height="' + hb.toFixed(1) + '" rx="1" fill="' + col + '"' + (j === arr.length - 1 ? ' opacity=".7"' : '') + '/>';
    });
    // จุดสัญญาณ: แสดงที่แท่งที่เข้าเทรด (แท่งถัดจากสัญญาณ)
    for (const r of res) {
      const j = r.i + 1 - off2; if (j < 0 || j >= arr.length) continue;
      const k = arr[j], x0 = bx(j);
      h += r.dir > 0
        ? '<path d="M' + x0.toFixed(1) + ' ' + (y(k.l) + 4).toFixed(1) + 'l5 8h-10z" fill="#2df598" filter="url(#gl)"/>'
        : '<path d="M' + x0.toFixed(1) + ' ' + (y(k.h) - 4).toFixed(1) + 'l5 -8h-10z" fill="#ff2d55" filter="url(#gl)"/>';
    }
    if (cur.dir) {
      const j = arr.length - 1, k = arr[j], x0 = bx(j);
      if (k.t === cur.bar) h += '<circle cx="' + x0.toFixed(1) + '" cy="' + (cur.dir > 0 ? y(k.l) + 10 : y(k.h) - 10).toFixed(1) + '" r="5" fill="' + (cur.dir > 0 ? '#2df598' : '#ff2d55') + '"><animate attributeName="r" values="4;7;4" dur="1.2s" repeatCount="indefinite"/></circle>';
    }
    const ly = y(last.c).toFixed(1);
    h += '<line x1="0" x2="' + (W - pr) + '" y1="' + ly + '" y2="' + ly + '" stroke="#fff" stroke-dasharray="3 3" opacity=".35"/>' +
      '<rect x="' + (W - pr + 1) + '" y="' + (+ly - 8) + '" width="' + (pr - 1) + '" height="16" rx="4" fill="url(#gq)"/><text x="' + (W - 3) + '" y="' + (+ly + 4) + '" fill="#fff" font-size="10" font-weight="700" text-anchor="end">' + fmt(last.c) + '</text>';
    svg.innerHTML = '<defs><filter id="gl" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="1.6" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>' + h;
    const inWin = res.filter((r) => r.i + 1 - off2 >= 0).length;
    setT('#chsub', N + ' แท่งล่าสุด · ' + inWin + ' จุดสัญญาณ');
  }

  function renderResult() {
    const b = $('#rb');
    if (!lastRes) { b.hidden = true; return; }
    b.hidden = false;
    const r = lastRes, fresh = now() - (r.t + BAR) < 60000;
    setC('#rb', 'rb ' + (r.win ? 'win' : 'lose') + (fresh ? ' fresh' : ''));
    setT('#rbt', r.win ? 'WIN' : 'LOSE');
    setT('#rbv', (r.pnl >= 0 ? '+' : '−') + fmt(Math.abs(r.pnl)) + ' (' + (r.pct >= 0 ? '+' : '−') + Math.abs(r.pct).toFixed(3) + '%)');
    setT('#rbm', 'ผลไม้ล่าสุด · ' + (r.dir > 0 ? 'BUY' : 'SELL') + ' · ถือ 1 นาที · ' +
      new Date(r.t + BAR).toLocaleTimeString('th-TH', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false }) + ' น.');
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
    ['acc', 'ana', 'mac'].forEach((k) => { $('#tp-' + k).hidden = k !== t; });
    if (t === 'mac' && Date.now() - macroAt > 5 * 60000) loadMacro();
    renderSide();
  }
  document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.t)));
  document.querySelectorAll('#tp-mac .chips button').forEach((b) => b.addEventListener('click', () => {
    mcat = b.dataset.c;
    document.querySelectorAll('#tp-mac .chips button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    cache.macK = ''; renderMacro();
  }));
  function renderSide() { if (tab === 'ana') renderAnalysis(); else if (tab === 'mac') renderMacro(); }

  const arrow = (d) => (d > 0 ? '<span class="up">▲ ขึ้น</span>' : d < 0 ? '<span class="dn">▼ ลง</span>' : '<span class="fl">● ข้าง</span>');
  function renderAnalysis() {
    setT('#aTitle', 'วิเคราะห์ ' + S().label + ' · ' + S().name);
    if (!ext || !ind || !closedArr.length) { setH('#aMtf', '<tr><td colspan="5" class="fl">กำลังโหลดข้อมูล…</td></tr>'); return; }
    const x = ext, i = closedArr.length - 1, px = cs.length ? cs[cs.length - 1].c : closedArr[i].c;
    setT('#aAt', 'แท่ง ' + new Date(closedArr[i].t + BAR).toLocaleTimeString('th-TH', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false }));
    const b = Math.round(x.bias * 100);
    setH('#aBias', '<span class="' + (b > 15 ? 'up' : b < -15 ? 'dn' : 'fl') + '">' + (b > 0 ? '+' : '') + b + '</span>');
    setT('#aBiasL', b > 45 ? 'ซื้อแรง' : b > 15 ? 'เอียงซื้อ' : b < -45 ? 'ขายแรง' : b < -15 ? 'เอียงขาย' : 'กลางๆ / รอทาง');
    $('#aNeedle').style.left = (50 + x.bias * 50).toFixed(1) + '%';
    setH('#aMtf', x.mtf.map((t) => '<tr><td><b>' + t.lab + '</b></td><td>' + arrow(t.dir) + '</td><td class="' + (t.rsi > 70 ? 'dn' : t.rsi < 30 ? 'up' : '') + '">' + (t.rsi == null ? '–' : t.rsi.toFixed(0)) +
      '</td><td class="' + (t.chg > 0 ? 'up' : t.chg < 0 ? 'dn' : 'fl') + '">' + (t.chg == null ? '–' : (t.chg > 0 ? '+' : '') + t.chg.toFixed(3) + '%') + '</td><td class="fl">' +
      (t.rng ? (((px - t.rng[0]) / ((t.rng[1] - t.rng[0]) || 1)) * 100).toFixed(0) + '%' : '–') + '</td></tr>').join(''));
    const pv = x.piv, rows = [['R2', pv.R2, 'r'], ['R1', pv.R1, 'r'], ['P', pv.P, 'p'], ['S1', pv.S1, 's'], ['S2', pv.S2, 's']];
    let lv = '', placed = false;
    const span = (pv.R2 - pv.S2) || 1;
    for (const [n2, v, c] of rows) {
      if (!placed && px >= v) { placed = true; lv += '<div class="now"><b style="color:var(--gold)">ราคา</b><i><u style="width:' + Math.max(2, Math.min(100, (px - pv.S2) / span * 100)).toFixed(0) + '%"></u></i><b>' + fmt(px) + '</b><em>ตอนนี้</em></div>'; }
      lv += '<div class="' + c + '"><b>' + n2 + '</b><i><u style="width:' + Math.max(2, Math.min(100, (v - pv.S2) / span * 100)).toFixed(0) + '%"></u></i><b>' + fmt(v) + '</b><em>' + ((v - px) / px * 100 >= 0 ? '+' : '') + ((v - px) / px * 100).toFixed(2) + '%</em></div>';
    }
    if (!placed) lv += '<div class="now"><b style="color:var(--gold)">ราคา</b><i><u style="width:2%"></u></i><b>' + fmt(px) + '</b><em>ใต้ S2</em></div>';
    setH('#aLv', lv);
    const kv = (a) => a.map(([k, v]) => '<div><span>' + k + '</span><b>' + v + '</b></div>').join('');
    const r = ind.rsi[i], ax = ind.adx[i], at = ind.atr[i];
    setH('#aInd', kv([
      ['EMA8', fmt(ind.eF[i])], ['EMA21', fmt(ind.eS[i])], ['EMA50', fmt(ind.eT[i])],
      ['เรียง EMA', E.trendDir(ind, i) > 0 ? '<span class="up">ขาขึ้น</span>' : E.trendDir(ind, i) < 0 ? '<span class="dn">ขาลง</span>' : 'ไม่เรียง'],
      ['RSI(7)', '<span class="' + (r > 70 ? 'dn' : r < 30 ? 'up' : '') + '">' + r.toFixed(1) + (r > 70 ? ' ซื้อมาก' : r < 30 ? ' ขายมาก' : '') + '</span>'],
      ['ADX(14)', ax.toFixed(1) + (ax >= 25 ? ' แรง' : ax < 18 ? ' อ่อน' : '')],
      ['ATR(14)', fmt(at)], ['ATR %', (at / closedArr[i].c * 100).toFixed(3) + '%'],
      ['BB บน', isFinite(ind.up[i]) ? fmt(ind.up[i]) : '–'], ['BB ล่าง', isFinite(ind.lo[i]) ? fmt(ind.lo[i]) : '–'],
      ['%B', (x.pb * 100).toFixed(0) + '%'], ['แรงซื้อ 20 แท่ง', x.buyP + '%'],
    ]));
    const d = x.day;
    setH('#aDay', d ? kv([
      ['เปิด', fmt(d.o)], ['ล่าสุด', fmt(px)], ['สูงสุด', fmt(d.h)], ['ต่ำสุด', fmt(d.l)],
      ['เปลี่ยนแปลง', '<span class="' + (px >= d.o ? 'up' : 'dn') + '">' + ((px - d.o) / d.o * 100 >= 0 ? '+' : '') + ((px - d.o) / d.o * 100).toFixed(2) + '%</span>'],
      ['กรอบวัน', ((d.h - d.l) / d.o * 100).toFixed(2) + '%'], ['ช่วงตลาด', session(now())], ['ความผันผวน', x.vol],
    ]) : '<div><span>ยังไม่มีข้อมูลของวันนี้</span><b></b></div>');
    setH('#aSt', x.health.map((h) => '<div><span' + (h.now ? ' class="now"' : '') + '>' + (h.now ? '● ' : '') + esc(h.name) + '</span><div class="tr"><i style="width:' +
      Math.max(4, Math.min(100, (h.p - 0.4) / 0.3 * 100)).toFixed(0) + '%' + (h.on ? '' : ';opacity:.35') + '"></i></div><em class="' + (h.on ? 'on' : 'off') + '">' + (h.on ? 'ใช้งาน' : h.n < E.CFG.minN ? 'ข้อมูลน้อย' : 'พัก') + '</em></div>').join(''));
  }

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
    cs = []; armed = false; cur = { dir: 0, lvl: 0, bar: 0, p: null, setup: '', why: [], snap: null, cooled: false };
    res = []; stats = { n: 0, rate: null, wins: 0, losses: 0, buy: { n: 0, w: 0 }, sell: { n: 0, w: 0 } }; streak = 0; mx = 0; closedLen = 0; tFetch = 0;
    lastRes = null; lastResT = 0; online = true; ind = null; closedArr = []; ext = null; cache.chartK = ''; refresh(true);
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
