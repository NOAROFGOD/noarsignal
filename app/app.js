(function () {
  'use strict';
  const E = window.NoarEngine;
  const SYM = {
    XAU: { label: 'XAUUSD', api: 'PAXGUSDT', dec: 2 }, // PAXG = ตัวแทนราคาทอง
    BTC: { label: 'BTCUSD', api: 'BTCUSDT', dec: 1 },
  };
  let HOSTS = ['https://data-api.binance.vision', 'https://api.binance.com', 'https://api-gcp.binance.com', 'https://api1.binance.com'];
  const BAR = 60000, ENTRY_WIN = 20000, KEEP = 520, WINDOW = 300, MAXSTEP = 5;
  const GUARD_BEFORE = 3 * 60000, GUARD_AFTER = 5 * 60000; // งดเทรดรอบข่าวแรง

  const $ = (s) => document.querySelector(s);
  const pad = (n) => String(n).padStart(2, '0');
  const cache = {};
  const setT = (id, v) => { const el = $(id); if (el && cache[id + 't'] !== v) { cache[id + 't'] = v; el.textContent = v; } };
  const setH = (id, v) => { const el = $(id); if (el && cache[id + 'h'] !== v) { cache[id + 'h'] = v; el.innerHTML = v; } };
  const setC = (id, v) => { const el = $(id); if (el && cache[id + 'c'] !== v) { cache[id + 'c'] = v; el.className = v; } };
  const setW = (id, v) => { const el = $(id); if (el && cache[id + 'w'] !== v) { cache[id + 'w'] = v; el.style.width = v; } };

  const pref = { sym: 'XAU', sound: false };
  try { Object.assign(pref, JSON.parse(localStorage.getItem('noar_m1') || '{}')); } catch (e) {}
  if (!SYM[pref.sym]) pref.sym = 'XAU';
  const savePref = () => { try { localStorage.setItem('noar_m1', JSON.stringify(pref)); } catch (e) {} };

  let cs = [], off = 0, fetching = false, lastFetch = 0, lastTry = 0, online = true;
  let cur = { dir: 0, lvl: 0, bar: 0 }, stats = { n: 0, rate: null }, streak = 0, armed = false, lastAlertBar = 0;
  let news = [], me = null;
  const fired = {};

  const now = () => Date.now() + off;
  const dec = () => SYM[pref.sym].dec;
  const fmt = (n, d) => Number(n).toLocaleString('en-US', { minimumFractionDigits: d == null ? dec() : d, maximumFractionDigits: d == null ? dec() : d });
  const sgn = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + fmt(Math.abs(n));

  /* ---------- ดึงข้อมูล ---------- */
  async function fetchJSON(url, ms) {
    const ac = new AbortController(), timer = setTimeout(() => ac.abort(), ms || 5000);
    try {
      const r = await fetch(url, { cache: 'no-store', signal: ac.signal });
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
  const kpath = (n) => '/api/v3/klines?symbol=' + SYM[pref.sym].api + '&interval=1m&limit=' + n;

  async function syncTime() {
    try {
      const t0 = Date.now(), d = await getJSON('/api/v3/time'), t1 = Date.now();
      off = d.serverTime + (t1 - t0) / 2 - t1; // ชดเชยนาฬิกาเครื่องที่เดินเพี้ยน
    } catch (e) {}
  }

  async function refresh(full) {
    if (fetching) return;
    fetching = true; lastTry = Date.now();
    const sym = pref.sym;
    try {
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
      lastFetch = Date.now(); online = true;
      recompute();
    } catch (e) { online = false; }
    finally { fetching = false; }
  }

  function recompute() {
    if (cs.length < E.CFG.warm + 25) return;
    const closed = cs.slice(0, -1), ind = E.build(closed); // แท่งสุดท้ายคือแท่งที่กำลังวิ่ง ไม่เอามาคิด
    const res = E.backtest(closed, ind);
    stats = E.stats(res, WINDOW);
    streak = E.lossStreak(res);
    const s = E.signalAt(closed, ind, closed.length - 1);
    const bar = cs[cs.length - 1].t;
    cur = { dir: s.dir, lvl: s.lvl, bar };
    if (armed && bar !== lastAlertBar) { lastAlertBar = bar; if (s.dir && !guard(now())) alertSignal(s.dir); }
    if (!armed) { armed = true; lastAlertBar = bar; }
  }

  /* ---------- เสียงแจ้งเตือน ---------- */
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

  /* ---------- ข่าว ---------- */
  const TH = [
    [/ADP/i, 'ADP จ้างงานภาคเอกชน'], [/Non-?Farm|NFP/i, 'จ้างงานนอกภาคเกษตร (NFP)'], [/Unemployment Rate/i, 'อัตราว่างงาน'],
    [/Unemployment Claims/i, 'ผู้ขอรับสวัสดิการว่างงาน'], [/JOLTS/i, 'JOLTS ตำแหน่งงานว่าง'], [/Core CPI/i, 'CPI พื้นฐาน (Core CPI)'],
    [/CPI/i, 'ดัชนีราคาผู้บริโภค (CPI)'], [/Core PCE/i, 'Core PCE (เงินเฟ้อที่เฟดดู)'], [/PCE/i, 'ดัชนี PCE'], [/PPI/i, 'ดัชนีราคาผู้ผลิต (PPI)'],
    [/Federal Funds Rate|FOMC Statement/i, 'FOMC อัตราดอกเบี้ยเฟด'], [/FOMC Press/i, 'แถลงข่าว FOMC'], [/FOMC.*Minutes/i, 'รายงานการประชุม FOMC'],
    [/Retail Sales/i, 'ยอดค้าปลีก'], [/GDP/i, 'GDP'], [/ISM Manufacturing/i, 'ISM ภาคการผลิต'], [/ISM Services/i, 'ISM ภาคบริการ'],
    [/Consumer Sentiment|Michigan/i, 'ความเชื่อมั่นผู้บริโภค (มิชิแกน)'], [/Durable Goods/i, 'ยอดสั่งซื้อสินค้าคงทน'],
    [/Powell|Fed Chair/i, 'ประธานเฟดกล่าว'],
  ];
  const thTitle = (t) => { for (const [re, s] of TH) if (re.test(t)) return s; return t; };
  const guard = (n) => news.find((e) => e.impact === 'high' && n >= e.t - GUARD_BEFORE && n <= e.t + GUARD_AFTER) || null;

  async function loadNews() {
    try {
      const r = await fetch('/api/news', { cache: 'no-store' });
      if (r.status === 401) { location.replace('/'); return; }
      const d = await r.json();
      news = Array.isArray(d.events) ? d.events : [];
      cache.newsFail = !d.ok;
    } catch (e) { cache.newsFail = true; }
  }

  const clock = (ms) => {
    const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    return (h ? h + ':' + pad(m) : pad(m)) + ':' + pad(s % 60);
  };
  const dtTh = (t) => new Date(t).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });

  function renderNews(n) {
    const i = news.findIndex((e) => e.t + GUARD_AFTER > n), nx = i < 0 ? null : news[i];
    if (!nx) {
      setC('#news', 'card news');
      setT('#nt', cache.newsFail ? 'โหลดข่าวไม่ได้ในตอนนี้' : 'ไม่มีข่าว USD สำคัญในช่วงนี้');
      setT('#nm', cache.newsFail ? 'ดูปฏิทินข่าวเองก่อนเทรด' : 'ตรวจสอบอีกครั้งอัตโนมัติ');
      setT('#nn', ''); return;
    }
    const left = nx.t - n, out = left <= 0;
    const cls = 'card news ' + nx.impact + (!out && left <= 30 * 60000 ? ' soon' : '') + (left <= 5 * 60000 && left > -GUARD_AFTER ? ' now' : '');
    setC('#news', cls);
    setT('#nt', 'ข่าวถัดไป: ' + thTitle(nx.title));
    const fc = [nx.forecast && 'คาด ' + nx.forecast, nx.previous && 'ก่อนหน้า ' + nx.previous].filter(Boolean).join(' · ');
    const nx2 = news[i + 1];
    setT('#nm', (nx.impact === 'high' ? 'ผลกระทบสูง' : 'ผลกระทบกลาง') + ' · ' + dtTh(nx.t) + (fc ? ' · ' + fc : '') + (nx2 ? '\nต่อไป: ' + thTitle(nx2.title) + ' ' + dtTh(nx2.t) : ''));
    $('#nm').style.whiteSpace = 'pre-line';
    setH('#nn', out ? 'ประกาศแล้ว<small>งดเทรดชั่วคราว</small>' : clock(left) + '<small>' + (left <= 5 * 60000 ? 'ใกล้ประกาศ' : 'อีก') + '</small>');
    for (const th of [300000, 0]) {
      const k = nx.t + ':' + th;
      if (!fired[k] && left <= th && left > th - 20000) { fired[k] = 1; alertNews(); }
    }
  }

  /* ---------- วาดหน้าจอ ---------- */
  function renderCd(left) {
    const s = Math.ceil(left / 1000), t = pad(Math.floor(s / 60)) + ':' + pad(s % 60);
    setH('#cd', t.split('').map((ch) => (ch === ':' ? '<span class="s">:</span>' : '<span>' + ch + '</span>')).join(''));
    $('#cd').setAttribute('aria-label', 'อีก ' + s + ' วินาที');
  }

  function render() {
    const n = now(), open = Math.floor(n / BAR) * BAR, left = open + BAR - n, el = n - open;
    const last = cs[cs.length - 1], fresh = !!last && last.t === open && cs.length > E.CFG.warm + 25;
    const g = guard(n);
    renderCd(left);
    setW('#pg', (el / BAR * 100).toFixed(1) + '%');
    setT('#symlab', SYM[pref.sym].label + ' M1');
    if (last) setT('#price', fmt(last.c));

    let cls = 'hero', word = '…', sm = false, sub = '', live = '', dots = '';
    if (!fresh) {
      word = '…'; sub = !cs.length ? (online ? 'กำลังโหลดข้อมูล' : 'เชื่อมต่อไม่ได้ กำลังลองใหม่') : online ? 'กำลังซิงค์แท่งใหม่' : 'ออฟไลน์ กำลังลองใหม่';
    } else if (g) {
      cls += ' guard'; word = 'งดเทรด'; sm = true;
      sub = n < g.t ? 'ข่าวแรงอีก ' + clock(g.t - n) : 'ข่าวเพิ่งออก รอราคานิ่ง ' + clock(g.t + GUARD_AFTER - n);
      live = thTitle(g.title);
    } else if (!cur.dir) {
      word = 'WAIT'; sub = 'ยังไม่มีจังหวะ รอแท่งถัดไป';
    } else {
      const buy = cur.dir > 0, late = el > ENTRY_WIN, diff = last.c - last.o;
      cls += buy ? ' buy' : ' sell'; if (late) cls += ' late';
      word = buy ? 'BUY' : 'SELL';
      sub = late ? 'เลยเวลาเข้า รอแท่งถัดไป' : 'เข้าตอนนี้ · ออกเมื่อแท่งปิด';
      live = 'เปิดแท่ง ' + fmt(last.o) + ' · ตอนนี้ <b class="' + (diff * cur.dir > 0 ? 'pos' : diff * cur.dir < 0 ? 'neg' : '') + '">' + sgn(diff) + '</b>';
      dots = '<span class="dots" aria-label="ความแรง ' + cur.lvl + ' จาก 3">' + [1, 2, 3].map((k) => '<i class="' + (k <= cur.lvl ? 'on' : '') + '"></i>').join('') + '</span>';
    }
    if (fresh && left <= 10000) cls += ' hot';
    setC('#hero', cls);
    setC('#sig', 'sig' + (sm || word === 'WAIT' ? ' sm' : ''));
    setT('#sig', word);
    setH('#sub', sub.replace(/&/g, '&amp;').replace(/</g, '&lt;') + dots);
    setH('#live', live.indexOf('<b') >= 0 ? live : live.replace(/&/g, '&amp;').replace(/</g, '&lt;'));
    setT('#cdl', fresh ? (cur.dir && !g && el <= ENTRY_WIN ? 'ออกเมื่อแท่งปิดใน' : 'แท่งปิดใน') : 'แท่งปิดใน');

    // Winrate
    if (stats.n >= 20) {
      const pc = stats.rate * 100;
      setT('#wr', pc.toFixed(0) + '%');
      setC('#wr', 'big ' + (pc >= 55 ? 'pos' : pc < 50 ? 'neg' : ''));
      setT('#wrn', stats.n + ' ไม้ล่าสุด');
    } else { setT('#wr', '—'); setT('#wrn', 'กำลังรวบรวม'); }

    // Martingale: ไม้ถัดไป = แพ้ติดมากี่ไม้ (วนกลับ 1 เมื่อครบเพดาน)
    const step = (streak % MAXSTEP) + 1, bust = streak > 0 && streak % MAXSTEP === 0;
    let chips = '';
    for (let k = 1; k <= MAXSTEP; k++) chips += '<i class="' + (k === step ? 'on' : k < step ? 'done' : '') + '">×' + Math.pow(2, k - 1) + '</i>';
    setH('#mg', chips);
    setT('#mgn', bust ? 'แพ้ครบ ' + MAXSTEP + ' ไม้ เริ่มรอบใหม่ที่ ×1' : step === 1 ? 'ไม้แรก ×1 · แพ้ → ไม้ถัดไปคูณสอง' : 'แพ้ติด ' + (step - 1) + ' ไม้ → ไม้นี้ ×' + Math.pow(2, step - 1) + ' · ชนะแล้วกลับ ×1 · เพดาน ' + MAXSTEP + ' ไม้');

    renderNews(n);
    renderUser();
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
    setT('#ul', ex ? String(Math.max(0, Math.ceil((ex - t) / DAY))) : '∞');
    setT('#ue', ex ? new Date(ex).toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: 'numeric' }) : 'ตลอดชีพ');
    $('#ubw').hidden = !ex;
    if (ex) setW('#ub', Math.min(100, Math.max(0, ((t - a) / (ex - a)) * 100)).toFixed(1) + '%');
  }

  /* ---------- ควบคุม ---------- */
  function syncUI() {
    document.querySelectorAll('.seg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.sym === pref.sym)));
    $('#snd').setAttribute('aria-pressed', String(!!pref.sound));
  }
  document.querySelectorAll('.seg button').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.sym === pref.sym) return;
    pref.sym = b.dataset.sym; savePref(); syncUI();
    cs = []; armed = false; cur = { dir: 0, lvl: 0, bar: 0 }; stats = { n: 0, rate: null }; streak = 0;
    refresh(true);
  }));
  $('#snd').addEventListener('click', () => {
    pref.sound = !pref.sound; savePref(); syncUI();
    if (pref.sound) { beep(880, 0, 0.12); }
  });

  function tick() {
    const n = now(), open = Math.floor(n / BAR) * BAR, last = cs[cs.length - 1], t = Date.now();
    if (!fetching) {
      if ((!last || last.t < open) && t - lastTry > 400) refresh();   // แท่งใหม่เพิ่งเริ่ม ดึงทันที
      else if (t - lastFetch > (open + BAR - n < 6000 ? 1500 : 3000) && t - lastTry > 1000) refresh(); // ใกล้ปิดแท่งถี่ขึ้น
    }
    render();
  }

  syncUI(); render();
  loadMe(); loadNews(); syncTime().then(() => refresh(true));
  setInterval(tick, 250);
  setInterval(loadNews, 10 * 60000);
  setInterval(syncTime, 5 * 60000);
  setInterval(loadMe, 30 * 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { lastFetch = 0; refresh(); } });
})();
