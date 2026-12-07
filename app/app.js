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
    const closed = cs.slice(0, m), ind = E.build(closed, { kind: S().kind });
    const A = E.analyze(closed, ind);
    closedLen = m; res = A.res;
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
    cur = { dir: s.dir, lvl: s.lvl, bar, p: s.p, setup: s.setup, setupN: s.setupN, why: s.why || [], snap: s.snap, cooled: A.cooled };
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
    notify('sig:' + pref.sym + ':' + bar, 'signal', nm + ' ' + l + ' (ความแรง ' + s.lvl + '/3)',
      s.setup + (s.p ? ' · รูปแบบนี้ชนะ ~' + Math.round(s.p * 100) + '% ในช่วงหลัง' : ''), { t: Date.now() });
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
  async function loadNotices() {
    try {
      const r = await fetch('/api/notices', { cache: 'no-store' });
      if (!r.ok) return;
      const d = await r.json();
      (d.notices || []).slice().reverse().forEach((n) => {
        if (Date.now() - n.t < 7 * 86400000) notify('ad:' + n.id, 'notice', 'ประกาศจากผู้ดูแล', n.text, { t: n.t, quiet: Date.now() - n.t > 600000 });
      });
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
  function session(n) {
    const h = new Date(n).getUTCHours(), a = [];
    if (h < 9) a.push('โตเกียว'); if (h >= 7 && h < 16) a.push('ลอนดอน'); if (h >= 12 && h < 21) a.push('นิวยอร์ก');
    return a.length ? a.join(' + ') : 'เงียบ (รอยต่อวัน)';
  }

  function render() {
    const n = now(), open = Math.floor(n / BAR) * BAR, left = open + BAR - n, el = n - open;
    const last = cs[cs.length - 1], run = last && last.t === open ? last : null;
    const closedMkt = false;
    const fresh = cur.bar === open && closedLen > E.CFG.warm + 25 && !closedMkt;
    const g = guard(n);
    renderCd(left);
    setW('#pg', (el / BAR * 100).toFixed(1) + '%');
    setT('#symlab', S().label + ' · ' + S().name + ' · M1');
    if (last) setT('#price', fmt(last.c));

    let cls = 'hero', word = '…', sm = false, sub = '', live = '', dots = '', why = '';
    if (closedMkt) { word = 'ปิด'; sm = true; sub = 'ตลาดปิดอยู่ · รอเปิดใหม่'; live = 'แท่งล่าสุด ' + dtTh(last.t); }
    else if (!fresh) {
      sub = !cs.length ? (online ? 'กำลังโหลดข้อมูล' : 'เชื่อมต่อไม่ได้ กำลังลองใหม่') : online ? 'กำลังซิงค์แท่งใหม่' : 'ออฟไลน์ กำลังลองใหม่';
    } else if (g) {
      cls += ' guard'; word = 'งดเทรด'; sm = true;
      sub = n < g.t ? 'ข่าวแรงอีก ' + clock(g.t - n) : 'ข่าวเพิ่งออก รอราคานิ่ง ' + clock(g.t + GUARD_AFTER - n);
      live = thTitle(g);
    } else if (!cur.dir) {
      word = 'WAIT'; sm = true;
      sub = cur.cooled ? 'พักสัญญาณ ผลล่าสุดแย่กว่าปกติ' : cur.snap && cur.snap.block ? BLOCK[cur.snap.block] : cur.why[0] || 'ยังไม่มีจังหวะ รอแท่งถัดไป';
    } else {
      const buy = cur.dir > 0, late = el > ENTRY_WIN;
      cls += buy ? ' buy' : ' sell'; if (late) cls += ' late';
      word = buy ? 'BUY' : 'SELL';
      sub = late ? 'เลยเวลาเข้า รอแท่งถัดไป' : 'เข้าตอนนี้ · ถือ 1 นาที';
      if (run) {
        const diff = run.c - run.o;
        live = 'เปิดแท่ง ' + fmt(run.o) + ' · ตอนนี้ <b class="' + (diff * cur.dir > 0 ? 'pos' : diff * cur.dir < 0 ? 'neg' : '') + '">' + sgn(diff) + '</b> · ' + (diff * cur.dir > 0 ? 'กำลัง WIN' : diff * cur.dir < 0 ? 'กำลัง LOSE' : 'เสมอ');
      }
      dots = '<span class="dots" aria-label="ความแรง ' + cur.lvl + ' จาก 3">' + [1, 2, 3].map((k) => '<i class="' + (k <= cur.lvl ? 'on' : '') + '"></i>').join('') + '</span>';
      why = '<span class="k">' + esc(cur.setup) + '</span><span class="k">ถือ 1 นาที</span>' + cur.why.slice(1).map((w) => '<span>' + esc(w) + '</span>').join('') +
        (cur.p ? '<span>ช่วงหลังชนะ ~' + Math.round(cur.p * 100) + '%</span>' : '');
    }
    if (fresh && left <= 10000) cls += ' hot';
    setC('#hero', cls);
    setC('#sig', 'sig' + (sm || word === 'WAIT' ? ' sm' : ''));
    setT('#sig', word);
    setH('#sub', esc(sub) + dots);
    setH('#live', live.indexOf('<b') >= 0 ? live : esc(live));
    setH('#why', why);
    setT('#cdl', fresh ? (cur.dir && !g && el <= ENTRY_WIN ? 'ออกเมื่อแท่งปิดใน' : 'แท่งปิดใน') : 'แท่งปิดใน');

    renderStats();
    renderResult();
    renderNews(n);
    renderUser();
    if (cache.lastOnline !== online) { if (cache.lastOnline === true && !online) notify('off:' + Math.floor(Date.now() / 600000), 'system', 'ขาดการเชื่อมต่อข้อมูลราคา', 'กำลังลองเชื่อมต่อใหม่อัตโนมัติ — สัญญาณอาจล่าช้า', { quiet: false }); cache.lastOnline = online; }
  }

  function renderStats() {
    const be = 1 / (1 + pref.payout / 100) * 100, n = stats.n, pc = n ? stats.rate * 100 : 0;
    setT('#wr', n ? pc.toFixed(0) + '%' : '—');
    setC('#wrw', 'wrw' + (n < 10 ? ' low' : pc >= be + 1 ? ' good' : pc < be - 1 ? ' bad' : ''));
    const ring = $('#wrRing'), off = (314.16 * (1 - (n ? stats.rate : 0))).toFixed(1);
    if (ring && cache.ring !== off) { cache.ring = off; ring.style.strokeDashoffset = off; }
    setT('#wrW', String(stats.wins)); setT('#wrL', String(stats.losses)); setT('#wrT', String(n));
    const bp = stats.buy.n ? Math.round(100 * stats.buy.w / stats.buy.n) : null, sp = stats.sell.n ? Math.round(100 * stats.sell.w / stats.sell.n) : null;
    setW('#bbf', (bp || 0) + '%'); setT('#bbp', bp === null ? '–' : bp + '%');
    setW('#sbf', (sp || 0) + '%'); setT('#sbp', sp === null ? '–' : sp + '%');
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
  function openSide() { $('#side').hidden = false; $('#sov').hidden = false; $('#sx').focus(); }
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
    lastRes = null; lastResT = 0; online = true; refresh(true);
  });
  function tick() {
    const n = now(), open = Math.floor(n / BAR) * BAR, last = cs[cs.length - 1], t = Date.now(), yh = false;
    const closedMkt = false;
    if (!fetching) {
      if (closedMkt) { if (t - lastTry > 30000) refresh(); }
      else if (cur.bar !== open && t - lastTry > (yh ? 1500 : 450)) refresh(); // แท่งใหม่เพิ่งเริ่ม ดึงทันที
      else if (t - lastFetch > (yh ? 6000 : (open + BAR - n < 6000 ? 1500 : 3000)) && t - lastTry > 1000) refresh();
    }
    render();
  }

  buildPair(); syncUI(); renderBell(); render();
  loadMe(); loadNews(); loadNotices(); syncTime().then(() => refresh(true));
  setInterval(tick, 250);
  setInterval(loadNews, 10 * 60000);
  setInterval(loadNotices, 5 * 60000);
  setInterval(syncTime, 5 * 60000);
  setInterval(loadMe, 5 * 60000);
  setInterval(() => { if (!$('#sheet').hidden) renderSheet(); }, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { lastFetch = 0; refresh(); } });
})();
