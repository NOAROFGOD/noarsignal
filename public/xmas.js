(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const h = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  let pick = 'NVDA', data = [], books = [];
  function paint() {
    if (!$('#xStk')) return;
    const pct = (s) => (s.price / s.prev - 1) * 100;
    $('#xStk').innerHTML = data.map((s) => `<button class="xstk" data-s="${h(s.symbol)}" aria-pressed="${s.symbol === pick}">${h(s.symbol)}<b>$${s.price.toFixed(2)}</b><span class="${pct(s) < 0 ? 'dn' : 'up'}">${pct(s) > 0 ? '+' : ''}${pct(s).toFixed(2)}%</span></button>`).join('');
    const s = data.find((x) => x.symbol === pick) || data[0];
    if (!s || s.points.length < 2) return;
    const lo = Math.min(...s.points), span = Math.max(...s.points) - lo || 1, c = pct(s) < 0 ? '#ff6b76' : '#3ddc84';
    const p = s.points.map((v, i) => `${(i / (s.points.length - 1) * 300).toFixed(1)},${(110 - (v - lo) / span * 100).toFixed(1)}`).join(' ');
    $('#xChart').innerHTML = `<b>${h(s.symbol)}</b> <small class="mut">ราคาระหว่างวัน · อัปเดต ${new Date(s.time * 1000).toLocaleTimeString('th-TH')}</small><svg viewBox="0 0 300 120" width="100%" role="img" aria-label="กราฟราคา ${h(s.symbol)}"><polygon points="0,120 ${p} 300,120" fill="${c}" opacity=".15"/><polyline points="${p}" fill="none" stroke="${c}" stroke-width="2"/></svg>`;
  }
  async function quotes() {
    try { data = await api('/api/quotes'); if (!data.length) throw 0; paint(); }
    catch { if ($('#xChart') && !data.length) $('#xChart').textContent = 'โหลดราคาหุ้นไม่สำเร็จ จะลองใหม่อัตโนมัติ'; }
  }
  window.xDash = () => {
    const icons = { tv: 'M4 4v16h16M7 15l4-5 3 3 5-6', ebook: 'M12 6c-2-2-5-2-8-1v13c3-1 6-1 8 1 2-2 5-2 8-1V5c-3-1-6-1-8 1zM12 6v13', live: 'M3 12h4l3-8 4 16 3-8h4', news: 'M4 5h13v14H6a2 2 0 0 1-2-2zM17 9h3v8a2 2 0 0 1-3 2M7 9h7M7 13h7M7 16h4' };
    const ban = (t, d, v) => `<article class="xban"><h3><svg class="xico" viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[v]}"/></svg>${t}</h3><p>${d}</p><button class="btn pri" data-go="${v}">เปิดดู</button></article>`;
    $('#xDash').innerHTML = `<div class="xrow" id="xRev" aria-label="รีวิวระบบ">${ban('Indicator', 'อินดิเคเตอร์บน TradingView ช่วยดูแนวโน้มและจังหวะ', 'tv')}${ban('eBook', 'คลังอีบุ๊กสำหรับอ่านและเรียนรู้การลงทุน', 'ebook')}${ban('Signal', 'สัญญาณ BUY / SELL พร้อมราคาล่าสุดของแต่ละตลาด', 'live')}${ban('News', 'ข่าวโลกและเรื่องที่มีผลต่อตลาด', 'news')}</div><h3>หุ้นกระแสแรง</h3><div class="xrow" id="xStk"></div><div class="card" id="xChart">กำลังโหลดราคา…</div>`;
    $('#xStk').onclick = (e) => { const b = e.target.closest('[data-s]'); if (b) { pick = b.dataset.s; paint(); } };
    paint(); quotes();
  };
  let hold = 0;
  ['pointerdown', 'touchstart', 'touchmove', 'wheel'].forEach((e) => document.addEventListener(e, (ev) => { if (ev.target.closest?.('#xRev')) hold = Date.now() + 8000; }, { passive: true }));
  setInterval(() => {
    const r = $('#xRev');
    if (!r?.offsetParent || document.hidden || Date.now() < hold || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const step = r.children[1].offsetLeft - r.children[0].offsetLeft;
    const end = r.scrollLeft >= r.scrollWidth - r.clientWidth - 4;
    r.scrollTo({ left: end ? 0 : r.scrollLeft + step, behavior: 'smooth' });
  }, 3500);
  setInterval(() => { if (!document.hidden && $('#xStk')?.offsetParent) quotes(); }, 15000);
})();
