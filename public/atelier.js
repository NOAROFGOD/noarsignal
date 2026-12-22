/* Overview "Atelier": a 24-hour world-market dial, the live BTCUSD readout and the current signal word.
 * Reads the app's own state (S, sigOf, locked); everything else on the page is plain markup + CSS. */
(() => {
  const $ = s => document.querySelector(s);
  const M = [['ไทย · SET', 'Asia/Bangkok', [[600, 750], [840, 990]], 'var(--acc)'], ['ญี่ปุ่น · โตเกียว', 'Asia/Tokyo', [[540, 690], [750, 930]], 'var(--tx)'], ['อังกฤษ · ลอนดอน', 'Europe/London', [[480, 990]], 'var(--info)'], ['สหรัฐฯ · นิวยอร์ก', 'America/New_York', [[570, 960]], '#a9825a']];
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const dur = m => m >= 1440 ? `${Math.floor(m / 1440)} วัน ${Math.floor(m % 1440 / 60)} ชม.` : `${Math.floor(m / 60)} ชม. ${m % 60} นาที`;
  const work = d => d % 7 > 0 && d % 7 < 6;

  function parts(tz, date) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date).map(x => [x.type, x.value]));
    return { day: DAYS.indexOf(p.weekday), min: +p.hour * 60 + +p.minute };
  }
  function status(tz, ss, now) {
    const { day, min } = parts(tz, now), open = work(day) && ss.find(([a, b]) => min >= a && min < b);
    let left = 0;
    if (open) left = open[1] - min;
    else for (let i = 0; i < 8 && !left; i++) { const n = work(day + i) && ss.find(([a]) => i * 1440 + a > min); if (n) left = i * 1440 + n[0] - min; }
    return { open: !!open, cur: open || null, left };
  }

  const C = 200, pol = (r, m) => { const a = m / 1440 * 2 * Math.PI - Math.PI / 2; return [C + r * Math.cos(a), C + r * Math.sin(a)]; };
  const arc = (r, s, e) => { const [x1, y1] = pol(r, s), [x2, y2] = pol(r, e); return `M${x1.toFixed(2)} ${y1.toFixed(2)}A${r} ${r} 0 ${e - s > 720 ? 1 : 0} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`; };

  function dial(now) {
    const loc = now.getHours() * 60 + now.getMinutes(), RS = [150, 126, 102, 78];
    let g = '';
    for (let h = 0; h < 24; h++) { const [x1, y1] = pol(h % 6 ? 178 : 172, h * 60), [x2, y2] = pol(184, h * 60); g += `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" class="${h % 6 ? 't' : 'T'}"/>`; }
    for (const h of [0, 6, 12, 18]) { const [x, y] = pol(197, h * 60); g += `<text x="${x.toFixed(1)}" y="${(y + 3).toFixed(1)}" class="n">${String(h).padStart(2, '0')}</text>`; }
    M.forEach(([, tz, ss, col], k) => {
      const r = RS[k], st = status(tz, ss, now), tzNow = parts(tz, now).min;
      const diff = ((tzNow - loc + 1440 + 720) % 1440) - 720;
      g += `<circle cx="${C}" cy="${C}" r="${r}" class="trk"/>`;
      for (const sx of ss) {
        const s = ((sx[0] - diff) % 1440 + 1440) % 1440, e = s + (sx[1] - sx[0]), on = st.cur === sx;
        const segs = e > 1440 ? [[s, 1440], [0, e - 1440]] : [[s, e]];
        for (const [a, b] of segs) g += `<path d="${arc(r, a, b)}" class="seg${on ? ' on' : ''}" style="stroke:${col}"/>`;
      }
    });
    const [nx, ny] = pol(184, loc + now.getSeconds() / 60), [bx, by] = pol(64, loc + now.getSeconds() / 60);
    g += `<line x1="${bx.toFixed(1)}" y1="${by.toFixed(1)}" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}" class="needle"/><circle cx="${nx.toFixed(1)}" cy="${ny.toFixed(1)}" r="3.2" class="pin"/>`;
    const hh = String(now.getHours()).padStart(2, '0'), mm = String(now.getMinutes()).padStart(2, '0');
    return `<svg viewBox="0 0 400 400" aria-hidden="true">${g}</svg><div class="at-time"><b class="mono">${hh}:${mm}</b><span class="th">เวลาท้องถิ่น</span></div>`;
  }

  function paint() {
    const el = $('#atDial'); if (!el) return;
    const now = new Date();
    el.innerHTML = dial(now);
    $('#atDate').textContent = now.toLocaleDateString('th-TH', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    $('#atMk').innerHTML = M.map(([name, tz, ss, col]) => {
      const s = status(tz, ss, now);
      return `<li class="${s.open ? 'o' : ''}"><i style="background:${col}"></i><span>${name}</span><em>${s.open ? 'เปิด · เหลือ ' : 'ปิด · อีก '}${dur(s.left)}</em></li>`;
    }).join('');
    const sg = $('#atSig'); let d = 'WAIT', txt = 'WAIT';
    try {
      if (typeof locked === 'function' && locked()) { d = 'LOCK'; txt = 'PRO'; }
      else { const s = typeof sigOf === 'function' ? sigOf(S.sym) : null; d = s ? s.direction : 'WAIT'; txt = d; }
    } catch (e) { }
    if (sg.textContent !== txt) sg.textContent = txt; sg.className = 'd-' + d;
  }

  paint();
  setInterval(() => {
    if (document.hidden) return;
    try { if (S.view !== 'overview') return; } catch (e) { return; }
    paint();
  }, 1000);
  const prev = window.renderHome; window.renderHome = () => { prev && prev(); paint(); };
})();
