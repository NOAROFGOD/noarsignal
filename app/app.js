(function () {
  'use strict';
  const E = window.NoarEngine;

  /* ---------- รายการสินทรัพย์ ----------
   * src 'bn' = Binance (ดึงตรงจากเบราว์เซอร์) · 'yh' = Yahoo Finance ผ่าน /api/candles (ฟอเร็กซ์/ดัชนี/น้ำมัน/เงิน)
   * kind 'fx' = ตลาดมีช่วง rollover · 'crypto' = 24/7 · cur = สกุลเงินที่ใช้กรองข่าว */
  const SYMS = {
    EURUSD: { g: 'Forex', label: 'EURUSD', src: 'yh', api: 'EURUSD=X', dec: 5, kind: 'fx', cur: ['EUR', 'USD'] },
    GBPUSD: { g: 'Forex', label: 'GBPUSD', src: 'yh', api: 'GBPUSD=X', dec: 5, kind: 'fx', cur: ['GBP', 'USD'] },
    USDJPY: { g: 'Forex', label: 'USDJPY', src: 'yh', api: 'USDJPY=X', dec: 3, kind: 'fx', cur: ['USD', 'JPY'] },
    AUDUSD: { g: 'Forex', label: 'AUDUSD', src: 'yh', api: 'AUDUSD=X', dec: 5, kind: 'fx', cur: ['AUD', 'USD'] },
    USDCAD: { g: 'Forex', label: 'USDCAD', src: 'yh', api: 'USDCAD=X', dec: 5, kind: 'fx', cur: ['USD', 'CAD'] },
    USDCHF: { g: 'Forex', label: 'USDCHF', src: 'yh', api: 'USDCHF=X', dec: 5, kind: 'fx', cur: ['USD', 'CHF'] },
    NZDUSD: { g: 'Forex', label: 'NZDUSD', src: 'yh', api: 'NZDUSD=X', dec: 5, kind: 'fx', cur: ['NZD', 'USD'] },
    EURGBP: { g: 'Forex', label: 'EURGBP', src: 'yh', api: 'EURGBP=X', dec: 5, kind: 'fx', cur: ['EUR', 'GBP'] },
    EURJPY: { g: 'Forex', label: 'EURJPY', src: 'yh', api: 'EURJPY=X', dec: 3, kind: 'fx', cur: ['EUR', 'JPY'] },
    GBPJPY: { g: 'Forex', label: 'GBPJPY', src: 'yh', api: 'GBPJPY=X', dec: 3, kind: 'fx', cur: ['GBP', 'JPY'] },
    XAU: { g: 'โลหะ', label: 'XAUUSD', src: 'bn', api: 'PAXGUSDT', dec: 2, kind: 'crypto', cur: ['USD'], note: 'ราคาทองจาก PAXG (ตัวแทน)' },
    XAG: { g: 'โลหะ', label: 'XAGUSD', src: 'yh', api: 'SI=F', dec: 3, kind: 'fx', cur: ['USD'], note: 'ฟิวเจอร์สเงิน SI' },
    US30: { g: 'ดัชนี / น้ำมัน', label: 'US30', src: 'yh', api: 'YM=F', dec: 0, kind: 'fx', cur: ['USD'], note: 'ฟิวเจอร์ส YM' },
    NAS100: { g: 'ดัชนี / น้ำมัน', label: 'NAS100', src: 'yh', api: 'NQ=F', dec: 1, kind: 'fx', cur: ['USD'], note: 'ฟิวเจอร์ส NQ' },
    US500: { g: 'ดัชนี / น้ำมัน', label: 'US500', src: 'yh', api: 'ES=F', dec: 2, kind: 'fx', cur: ['USD'], note: 'ฟิวเจอร์ส ES' },
    USOIL: { g: 'ดัชนี / น้ำมัน', label: 'USOIL', src: 'yh', api: 'CL=F', dec: 2, kind: 'fx', cur: ['USD'], note: 'ฟิวเจอร์ส CL' },
    BTC: { g: 'Crypto', label: 'BTCUSD', src: 'bn', api: 'BTCUSDT', dec: 1, kind: 'crypto', cur: ['USD'] },
    ETH: { g: 'Crypto', label: 'ETHUSD', src: 'bn', api: 'ETHUSDT', dec: 2, kind: 'crypto', cur: ['USD'] },
    SOL: { g: 'Crypto', label: 'SOLUSD', src: 'bn', api: 'SOLUSDT', dec: 2, kind: 'crypto', cur: ['USD'] },
    BNB: { g: 'Crypto', label: 'BNBUSD', src: 'bn', api: 'BNBUSDT', dec: 2, kind: 'crypto', cur: ['USD'] },
    XRP: { g: 'Crypto', label: 'XRPUSD', src: 'bn', api: 'XRPUSDT', dec: 4, kind: 'crypto', cur: ['USD'] },
    DOGE: { g: 'Crypto', label: 'DOGEUSD', src: 'bn', api: 'DOGEUSDT', dec: 5, kind: 'crypto', cur: ['USD'] },
  };
  let HOSTS = ['https://data-api.binance.vision', 'https://api.binance.com', 'https://api-gcp.binance.com', 'https://api1.binance.com'];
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
  const pref = { sym: 'XAU', sound: false, stake: 100, mult: 2, max: 5, payout: 85 };
  try {
    const old = JSON.parse(localStorage.getItem('noar_m1') || '{}');
    if (old.sym === 'BTC' || old.sym === 'XAU') pref.sym = old.sym;
    if (old.sound) pref.sound = true;
    Object.assign(pref, JSON.parse(localStorage.getItem('noar_m2') || '{}'));
  } catch (e) {}
  if (!SYMS[pref.sym]) pref.sym = 'XAU';
  const savePref = () => { try { localStorage.setItem('noar_m2', JSON.stringify(pref)); } catch (e) {} };
  const S = () => SYMS[pref.sym];

  let cs = [], off = 0, fetching = false, lastFetch = 0, lastTry = 0, online = true, tFetch = 0;
  let cur = { dir: 0, lvl: 0, bar: 0, p: null, setup: '', why: [], snap: null, cooled: false };
  let res = [], stats = { n: 0, rate: null, wins: 0, losses: 0, buy: { n: 0, w: 0 }, sell: { n: 0, w: 0 } };
  let streak = 0, mx = 0, armed = false, lastAlertBar = 0, closedLen = 0;
  let news = [], me = null;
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
  async function getJSON(path) {
    let err;
    for (const h of HOSTS.slice()) {
      try {
        const d = await fetchJSON(h + path);
        if (HOSTS[0] !== h) HOSTS = [h].concat(HOSTS.filter((x) => x !== h));
        return d;
      } catch (e) { err = e; }
    }
    throw err;
  }
  const parseK = (k) => ({ t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4] });
  const kpath = (n) => '/api/v3/klines?symbol=' + S().api + '&interval=1m&limit=' + n;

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
      if (src.src === 'bn') {
        const need = full || !cs.length;
        const arr = (await getJSON(kpath(need ? KEEP : 6))).map(parseK);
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
      } else {
        const d = await fetchJSON('/api/candles?s=' + encodeURIComponent(src.api), 9000);
        if (sym !== pref.sym) return;
        if (!d.ok || !Array.isArray(d.candles)) throw new Error(d.error || 'no data');
        cs = d.candles.map(parseK);
      }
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
        'ไม้ถัดไปตาม Martingale คือไม้ที่ ' + ((streak % pref.max) + 1) + ' จากเพดาน ' + pref.max + ' ไม้ — พิจารณาหยุดพักหรือลดความเสี่ยง');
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
      setT('#nn', ''); $('#nlc').hidden = true; return;
    }
    const left = nx.t - n, out = left <= 0;
    const cls = 'card news ' + nx.impact + (!out && left <= 30 * 60000 ? ' soon' : '') + (left <= 5 * 60000 && left > -GUARD_AFTER ? ' now' : '');
    setC('#news', cls);
    setT('#nt', 'ข่าวถัดไป: ' + thTitle(nx));
    const fc = [nx.forecast && 'คาด ' + nx.forecast, nx.previous && 'ก่อนหน้า ' + nx.previous].filter(Boolean).join(' · ');
    setT('#nm', (nx.impact === 'high' ? 'ผลกระทบสูง' : 'ผลกระทบกลาง') + ' · ' + dtTh(nx.t) + (fc ? ' · ' + fc : ''));
    setH('#nn', out ? 'ประกาศแล้ว<small>งดเทรดชั่วคราว</small>' : clock(left) + '<small>' + (left <= 5 * 60000 ? 'ใกล้ประกาศ' : 'อีก') + '</small>');
    const more = list.slice(i + 1, i + 5);
    $('#nlc').hidden = !more.length;
    setH('#nlist', more.map((e) => '<div class="ev ' + e.impact + '"><i></i><div>' + esc(thTitle(e)) + '<small>' + (e.impact === 'high' ? 'ผลกระทบสูง' : 'ผลกระทบกลาง') + ' · ' + dtTh(e.t) +
      '</small></div><em>' + (e.t - n > 0 ? 'อีก ' + short(e.t - n) : 'ประกาศแล้ว') + '</em></div>').join(''));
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
    const closedMkt = S().src === 'yh' && last && n - last.t > 20 * 60000;
    const fresh = cur.bar === open && closedLen > E.CFG.warm + 25 && !closedMkt;
    const g = guard(n);
    renderCd(left);
    setW('#pg', (el / BAR * 100).toFixed(1) + '%');
    setT('#symlab', S().label + ' M1' + (S().note ? ' · ' + S().note : ''));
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
      sub = late ? 'เลยเวลาเข้า รอแท่งถัดไป' : 'เข้าตอนนี้ · ออกเมื่อแท่งปิด';
      if (run) {
        const diff = run.c - run.o;
        live = 'เปิดแท่ง ' + fmt(run.o) + ' · ตอนนี้ <b class="' + (diff * cur.dir > 0 ? 'pos' : diff * cur.dir < 0 ? 'neg' : '') + '">' + sgn(diff) + '</b>';
      }
      dots = '<span class="dots" aria-label="ความแรง ' + cur.lvl + ' จาก 3">' + [1, 2, 3].map((k) => '<i class="' + (k <= cur.lvl ? 'on' : '') + '"></i>').join('') + '</span>';
      why = '<span class="k">' + esc(cur.setup) + '</span>' + cur.why.slice(1).map((w) => '<span>' + esc(w) + '</span>').join('') +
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
    renderMg();
    renderChart();
    renderSnap(n);
    renderNews(n);
    renderUser();
    if (cache.lastOnline !== online) { if (cache.lastOnline === true && !online) notify('off:' + Math.floor(Date.now() / 600000), 'system', 'ขาดการเชื่อมต่อข้อมูลราคา', 'กำลังลองเชื่อมต่อใหม่อัตโนมัติ — สัญญาณอาจล่าช้า', { quiet: false }); cache.lastOnline = online; }
  }

  function renderStats() {
    const be = 1 / (1 + pref.payout / 100) * 100;
    if (stats.n >= 10) {
      const pc = stats.rate * 100;
      setT('#wr', pc.toFixed(0) + '%');
      setC('#wr', 'big ' + (pc >= be + 1 ? 'pos' : pc < be - 1 ? 'neg' : ''));
      const bs = stats.buy.n ? Math.round(100 * stats.buy.w / stats.buy.n) + '%' : '–', ss = stats.sell.n ? Math.round(100 * stats.sell.w / stats.sell.n) + '%' : '–';
      setT('#wrn', 'ชนะ ' + stats.wins + ' · แพ้ ' + stats.losses + ' (รวม ' + stats.n + ' ไม้)\nBUY ' + bs + ' · SELL ' + ss + '\nคุ้มทุนที่ ' + be.toFixed(1) + '% (payout ' + pref.payout + '%)' + (stats.n < 30 ? '\nตัวอย่างยังน้อย อย่าเพิ่งเชื่อตัวเลขนี้' : ''));
      $('#wrn').style.whiteSpace = 'pre-line';
    } else { setT('#wr', '—'); setT('#wrn', 'กำลังรวบรวม · ระบบเลือกออกสัญญาณเฉพาะจังหวะที่ชัด จึงอาจใช้เวลา'); }
    const lastR = res.slice(-20);
    let chips = '';
    for (let k = 0; k < 20 - lastR.length; k++) chips += '<i class="e"></i>';
    lastR.forEach((r) => { chips += '<i class="' + (r.win ? 'w' : 'l') + '" title="' + (r.dir > 0 ? 'BUY' : 'SELL') + '">' + (r.win ? 'W' : 'L') + '</i>'; });
    setH('#rc', chips);
    const t0 = Math.floor((now() + 7 * 3600000) / 86400000) * 86400000 - 7 * 3600000;
    const today = res.filter((r) => r.t >= t0);
    setT('#rcn', 'วันนี้ ' + today.length + ' สัญญาณ · ชนะ ' + today.filter((r) => r.win).length + '\nแพ้ติดสูงสุด ' + mx + ' ไม้');
    $('#rcn').style.whiteSpace = 'pre-line';
  }

  // Martingale: ไม้ที่ k ลง = ทุนไม้แรก × ตัวคูณ^(k-1) · ไม้ถัดไป = (จำนวนไม้ที่แพ้ติด mod เพดาน) + 1
  function renderMg() {
    const { stake, mult, max, payout } = pref, po = payout / 100;
    const step = (streak % max) + 1, bust = streak > 0 && streak % max === 0;
    const rows = []; let cum = 0;
    for (let k = 1; k <= max; k++) { const s = stake * Math.pow(mult, k - 1), prior = cum; cum += s; rows.push({ k, m: Math.pow(mult, k - 1), s, lose: cum, win: s * po - prior }); }
    const cs_ = rows[step - 1];
    setH('#mgnow', 'ไม้ที่ ' + step + ' · ลง ' + money(cs_.s) + '<small>×' + +cs_.m.toFixed(2) + '</small>');
    setT('#mgsub', bust ? 'แพ้ครบ ' + max + ' ไม้ (เสียสะสมรอบที่แล้ว ' + money(rows[max - 1].lose) + ') → เริ่มรอบใหม่ที่ไม้ 1'
      : step === 1 ? 'ไม้แรก ลงเท่าทุนตั้งต้น · ถ้าแพ้ ไม้ถัดไปลง ' + money(rows[1] ? rows[1].s : stake * mult) + ' (= ' + money(stake) + ' × ' + mult + ')'
        : 'แพ้ติด ' + (step - 1) + ' ไม้ → ไม้นี้ = ไม้ก่อนหน้า ' + money(rows[step - 2].s) + ' × ' + mult + ' · ชนะแล้วกลับไปไม้ 1');
    let chips = '';
    rows.forEach((r) => { chips += '<i class="' + (r.k === step ? 'on' : r.k < step ? 'done' : '') + '">×' + +r.m.toFixed(1) + '</i>'; });
    setH('#mg', chips);
    let t = '<tr><th>ไม้</th><th>คูณ</th><th>ลง</th><th>เสียสะสมถ้าแพ้</th><th>กำไรถ้าชนะ</th></tr>';
    rows.forEach((r) => { t += '<tr class="' + (r.k === step ? 'on' : '') + '"><td>' + r.k + '</td><td>×' + +r.m.toFixed(2) + '</td><td>' + money(r.s) + '</td><td class="neg">−' + money(r.lose) + '</td><td class="' + (r.win > 0 ? 'pos' : 'neg') + '">' + (r.win > 0 ? '+' : '−') + money(Math.abs(r.win)) + '</td></tr>'; });
    setH('#mgt', t);
    const p = stats.n >= 10 ? stats.rate : 0.5, ruin = Math.pow(1 - p, max) * 100;
    const bad = rows.find((r) => r.win <= 0);
    let need = null;
    if (bad) { // หาตัวคูณขั้นต่ำที่ทำให้ "ชนะไม้ไหนก็ยังกำไร" ตลอดทุกไม้ที่ตั้งไว้
      for (let m = mult; m <= 5.001; m += 0.05) {
        let c = 0, ok = true;
        for (let k = 1; k <= max; k++) { const s = Math.pow(m, k - 1); if (s * po - c <= 0) { ok = false; break; } c += s; }
        if (ok) { need = m; break; }
      }
    }
    setH('#mgw', (bad ? '<b>ตัวคูณ ×' + mult + ' กู้ทุนไม่ทันตั้งแต่ไม้ที่ ' + bad.k + '</b> ที่ payout ' + payout + '% (ชนะแล้วยังขาดทุน) — ต้องคูณอย่างน้อย ×' + (need ? need.toFixed(2) : 'มากกว่า 5') + ' ถึงจะกำไรทุกไม้ แต่ทุนที่เสี่ยงจะยิ่งสูงขึ้น<br>' : '') +
      'ถ้าแพ้ครบ ' + max + ' ไม้ติด จะเสีย ' + money(rows[max - 1].lose) + ' · ที่ winrate ' + (p * 100).toFixed(0) + '% โอกาสแพ้ติด ' + max + ' ไม้ ≈ ' + (ruin < 0.1 ? '&lt;0.1' : ruin.toFixed(1)) + '% ต่อรอบ และเกิดขึ้นได้จริง (ย้อนหลังแพ้ติดสูงสุด ' + mx + ' ไม้) — ใช้เฉพาะเงินที่รับความเสี่ยงได้');
    
  }

  function renderChart() {
    if (!cs.length) { setH('#chart', ''); return; }
    const arr = cs.slice(-CHART_N), start = cs.length - arr.length, W = 480, H = 150, pt = 8, pb = 14;
    let lo = Infinity, hi = -Infinity;
    arr.forEach((c) => { lo = Math.min(lo, c.l); hi = Math.max(hi, c.h); });
    if (hi === lo) hi = lo + 1e-9;
    const y = (v) => pt + (hi - v) / (hi - lo) * (H - pt - pb), bw = W / CHART_N, cw = Math.max(2, bw * 0.62);
    const mk = {}; res.forEach((r) => { mk[r.i + 1] = r; });
    let s = '';
    arr.forEach((c, k) => {
      const x = k * bw + bw / 2, up = c.c >= c.o, col = up ? '#34e27a' : '#ff3b45';
      const y1 = y(Math.max(c.o, c.c)), y2 = y(Math.min(c.o, c.c));
      s += '<line x1="' + x.toFixed(1) + '" x2="' + x.toFixed(1) + '" y1="' + y(c.h).toFixed(1) + '" y2="' + y(c.l).toFixed(1) + '" stroke="' + col + '" stroke-width="1"/>' +
        '<rect x="' + (x - cw / 2).toFixed(1) + '" y="' + y1.toFixed(1) + '" width="' + cw.toFixed(1) + '" height="' + Math.max(1, y2 - y1).toFixed(1) + '" fill="' + col + '"/>';
      const r = mk[start + k];
      if (r) {
        const mc = r.win ? '#34e27a' : '#ff3b45', ty = r.dir > 0 ? H - 3 : 8;
        s += r.dir > 0
          ? '<path d="M' + x.toFixed(1) + ' ' + (ty - 8) + 'l4 8h-8z" fill="' + mc + '" stroke="#000" stroke-width=".6"/>'
          : '<path d="M' + x.toFixed(1) + ' ' + (ty + 8) + 'l4 -8h-8z" fill="' + mc + '" stroke="#000" stroke-width=".6"/>';
      }
    });
    if (cur.dir && cur.bar === Math.floor(now() / BAR) * BAR) {
      const k = cs.length - 1 - start;
      if (k >= 0 && cs[cs.length - 1].t === cur.bar) {
        const x = k * bw + bw / 2;
        s += '<rect x="' + (x - bw / 2).toFixed(1) + '" y="0" width="' + bw.toFixed(1) + '" height="' + H + '" fill="' + (cur.dir > 0 ? '#34e27a' : '#ff3b45') + '" opacity=".13"/>';
      }
    }
    setH('#chart', s);
    setT('#chn', '▲▼ เขียว=ชนะ แดง=แพ้');
  }

  function renderSnap(n) {
    const sn = cur.snap;
    const cell = (k, v) => '<div><span>' + k + '</span><b>' + v + '</b></div>';
    if (!sn) { setH('#snap', cell('สภาวะ', '…') + cell('เทรนด์ M5', '…') + cell('ช่วงตลาด', esc(session(n)))); return; }
    const tr = (v) => (v > 0 ? '<span class="pos" style="font-size:15px">ขึ้น</span>' : v < 0 ? '<span class="neg" style="font-size:15px">ลง</span>' : 'กลางๆ');
    setH('#snap', cell('สภาวะ', REG[sn.regime]) + cell('เทรนด์ M5', tr(sn.t5)) + cell('เทรนด์ M1', tr(sn.t1)) +
      cell('ADX', sn.adx.toFixed(0)) + cell('RSI(7)', sn.rsi.toFixed(0)) + cell('ผันผวน (ATR)', (sn.atrPct * 1e4).toFixed(1) + ' bp') +
      '<div style="grid-column:1/-1"><span>ช่วงตลาดที่เปิดอยู่</span><b>' + esc(session(n)) + '</b></div>');
  }

  /* ---------- ผู้ใช้ ---------- */
  async function loadMe() {
    try {
      const r = await fetch('/api/me', { cache: 'no-store' });
      if (r.status === 401 || r.status === 403) { location.replace('/'); return; }
      me = await r.json();
      $('#user').hidden = false;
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

  /* ---------- ควบคุม ---------- */
  function buildPair() {
    const sel = $('#pair'), groups = {};
    Object.keys(SYMS).forEach((k) => { (groups[SYMS[k].g] = groups[SYMS[k].g] || []).push(k); });
    Object.keys(groups).forEach((g) => {
      const og = document.createElement('optgroup'); og.label = g;
      groups[g].forEach((k) => { const o = document.createElement('option'); o.value = k; o.textContent = SYMS[k].label; og.appendChild(o); });
      sel.appendChild(og);
    });
  }
  function syncUI() {
    $('#pair').value = pref.sym;
    $('#mgS').value = pref.stake; $('#mgM').value = String(pref.mult); $('#mgN').value = String(pref.max); $('#mgP').value = pref.payout;
  }
  $('#pair').addEventListener('change', (e) => {
    if (!SYMS[e.target.value] || e.target.value === pref.sym) return;
    pref.sym = e.target.value; savePref();
    cs = []; armed = false; cur = { dir: 0, lvl: 0, bar: 0, p: null, setup: '', why: [], snap: null, cooled: false };
    res = []; stats = { n: 0, rate: null, wins: 0, losses: 0, buy: { n: 0, w: 0 }, sell: { n: 0, w: 0 } }; streak = 0; mx = 0; closedLen = 0; tFetch = 0;
    online = true; refresh(true);
  });
  const num = (v, lo, hi, d) => { v = parseFloat(v); return isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };
  $('#mgS').addEventListener('change', (e) => { pref.stake = num(e.target.value, 0.01, 1e9, 100); e.target.value = pref.stake; savePref(); });
  $('#mgP').addEventListener('change', (e) => { pref.payout = num(e.target.value, 10, 100, 85); e.target.value = pref.payout; savePref(); });
  $('#mgM').addEventListener('change', (e) => { pref.mult = num(e.target.value, 1.1, 5, 2); savePref(); });
  $('#mgN').addEventListener('change', (e) => { pref.max = Math.round(num(e.target.value, 2, 10, 5)); savePref(); });

  function tick() {
    const n = now(), open = Math.floor(n / BAR) * BAR, last = cs[cs.length - 1], t = Date.now(), yh = S().src === 'yh';
    const closedMkt = yh && last && n - last.t > 20 * 60000;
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
