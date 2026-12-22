(() => {
  const q = (s) => document.querySelector(s);
  const post = (p, b) => api('/api/admin/' + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  const css = document.createElement('style');
  css.textContent = '.xc{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;gap:12px;scrollbar-width:none}.xs{flex:0 0 100%;scroll-snap-align:start;min-height:170px;display:flex;flex-direction:column;justify-content:flex-end;background:linear-gradient(130deg,var(--accs),var(--panel) 65%)}.xs h2{margin:0;font-size:26px}.xs p{margin:4px 0 0;color:var(--mut)}.xd{display:flex;justify-content:center;margin:6px 0}.xd button{width:28px;height:24px;border:0;background:none;color:var(--mut)}.xd [aria-current]{color:var(--acc)}.xr{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:8px 0}.xr input,.xr select{background:var(--panel2);border:1px solid var(--line2);border-radius:var(--rs);padding:6px 10px;min-width:0}#xWall{position:fixed;inset:0;z-index:999;background:var(--bg);display:grid;place-content:center;text-align:center;padding:24px}';
  document.head.append(css);
  let site = {};

  const SL = [['วางแผนครบทุกไม้', 'จุดเข้า SL และ TP ชัดก่อนตัดสินใจ'], ['มองภาพใหญ่ก่อนเข้า', 'กรองหลายกรอบเวลา จาก H4 ลงถึง M5'], ['เฝ้าตลาดแทนคุณ', 'ติดตามราคาและสถานะสัญญาณต่อเนื่อง'], ['โปร่งใส ตรวจสอบได้', 'กราฟผลงานรวมทั้งไม้กำไรและขาดทุน']];
  let at = 0;
  const slide = (i) => { const c = q('#xCar'); if (c) c.scrollTo({ left: i * (c.clientWidth + 12), behavior: 'smooth' }); };
  setInterval(() => { if (S.view === 'overview' && !matchMedia('(prefers-reduced-motion: reduce)').matches) slide((at + 1) % SL.length); }, 6000);

  async function dash() {
    const el = q('#xDash');
    if (!el.firstChild) {
      el.innerHTML = `<div class="xc" id="xCar">${SL.map(([h, p]) => `<article class="card xs"><h2>${h}</h2><p>${p}</p></article>`).join('')}</div><div class="xd">${SL.map((_, i) => `<button aria-label="สไลด์ ${i + 1}" data-i="${i}">●</button>`).join('')}</div><div class="card" id="xPnl" style="margin-bottom:16px"></div>`;
      const mark = () => el.querySelectorAll('.xd button').forEach((b, i) => b.toggleAttribute('aria-current', i === at));
      q('#xCar').onscroll = (e) => { at = Math.round(e.target.scrollLeft / (e.target.clientWidth + 12)); mark(); };
      el.querySelector('.xd').onclick = (e) => { if (e.target.dataset.i) slide(+e.target.dataset.i); };
      mark();
    }
    const box = q('#xPnl');
    if (S.me?.plan === 'normal') { box.innerHTML = '<b>กราฟผลงานสำหรับสมาชิก Pro</b>'; return; }
    try {
      const rows = (await loadSignalsFor(S.sym, 200)).filter((s) => s.pnl && s.outcome && s.origin !== 'BACKTEST').sort((a, b) => a.created_at - b.created_at);
      if (!rows.length) { box.innerHTML = '<b>ยังไม่มีสัญญาณที่ปิดแล้ว</b>'; return; }
      let t = 0; const v = [0, ...rows.map((s) => (t += s.pnl.value))];
      const lo = Math.min(...v), span = Math.max(...v) - lo || 1, y = (n) => (150 - (n - lo) / span * 140).toFixed(1);
      const pts = v.map((n, i) => `${(i / (v.length - 1) * 600).toFixed(1)},${y(n)}`).join(' ');
      const col = t >= 0 ? 'var(--buy)' : 'var(--sell)', win = rows.filter((s) => s.pnl.value > 0).length;
      box.innerHTML = `<h3>ผลสะสม ${esc(S.sym)}</h3><b class="mono" style="font-size:30px;color:${col}">${t > 0 ? '+' : ''}${t.toFixed(1)} ${esc(rows[0].pnl.unit)}</b><svg viewBox="0 0 600 160" preserveAspectRatio="none" style="width:100%;height:160px" role="img" aria-label="กราฟผลสะสม"><line x1="0" x2="600" y1="${y(0)}" y2="${y(0)}" stroke="var(--line2)"/><polyline points="${pts}" fill="none" stroke="${col}" stroke-width="2.5" vector-effect="non-scaling-stroke"/></svg><div class="mut">${rows.length} ไม้ล่าสุด · ชนะ ${Math.round(win / rows.length * 100)}% · ผลในอดีตไม่รับประกันอนาคต</div>`;
    } catch { box.innerHTML = '<b>โหลดกราฟไม่สำเร็จ</b>'; }
  }

  const page = (id, title, url) => { q(id).innerHTML = `<div class="card"><h3>${title}</h3>${url ? `<a class="btn pri" href="${esc(url)}" target="_blank" rel="noopener">เปิด${title}</a>` : '<p class="mut">เร็ว ๆ นี้</p>'}</div>`; };

  async function admin() {
    if (S.me?.role !== 'admin') return;
    const [s, { keys }] = await Promise.all([api('/api/admin/site'), api('/api/admin/keys')]);
    const el = q('#xAdmin');
    el.innerHTML = `<div class="card" style="margin-bottom:16px"><h3>ควบคุมเว็บ</h3>
      <div class="xr"><select id="xMode"><option value="open">เปิดใช้งาน</option><option value="maintenance">ปิดปรับปรุง</option><option value="closed">ปิดเว็บ</option></select></div>
      <div class="xr"><input id="xNote" placeholder="ข้อความประกาศ" maxlength="300" style="flex:1" value="${esc(s.notice)}"></div>
      <div class="xr"><input id="xTv" placeholder="ลิงก์อินดิเคเตอร์ (https)" value="${esc(s.tvUrl)}"><input id="xEb" placeholder="ลิงก์อีบุ๊ก (https)" value="${esc(s.ebookUrl)}"><button class="btn pri" data-a="save">บันทึก</button></div>
      <div class="xr"><input id="xIp" placeholder="IP ที่ต้องการแบน"><button class="btn" data-a="ip">แบน IP</button></div>
      ${s.ips.map((i) => `<div class="xr"><span class="mono">${esc(i)}</span><button class="btn" data-a="unip" data-v="${esc(i)}">ปลดแบน</button></div>`).join('')}</div>
      <div class="card" style="margin-bottom:16px"><h3>ผู้ใช้งาน</h3>${keys.map((k) => `<div class="xr" data-k="${esc(k.key)}"><span class="mono">${esc(k.key)}</span><input aria-label="ชื่อ" data-f="name" value="${esc(k.name)}" placeholder="ชื่อ"><select aria-label="แพ็กเกจ" data-f="plan"><option value="normal">ปกติ</option><option value="pro"${k.plan === 'pro' ? ' selected' : ''}>Pro</option></select><input aria-label="วันหมดอายุ" type="date" data-f="expires" value="${(k.expires || '').slice(0, 10)}"><button class="btn" data-a="user">บันทึก</button><button class="btn ${k.banned ? '' : 'sell'}" data-a="ban" data-v="${k.banned ? '' : 1}">${k.banned ? 'ปลดแบน' : 'แบน'}</button></div>`).join('')}</div>`;
    q('#xMode').value = s.mode;
    el.onclick = async (e) => {
      const b = e.target.closest('[data-a]'); if (!b) return;
      const a = b.dataset.a, row = b.closest('[data-k]');
      if ((a === 'ban' && b.dataset.v) || a === 'ip' || (a === 'save' && q('#xMode').value !== 'open')) { if (!await confirmDlg('ยืนยันการทำรายการ?')) return; }
      try {
        if (a === 'save') await post('site', { mode: q('#xMode').value, notice: q('#xNote').value, tvUrl: q('#xTv').value, ebookUrl: q('#xEb').value });
        if (a === 'ip') await post('site', { banIp: q('#xIp').value });
        if (a === 'unip') await post('site', { unbanIp: b.dataset.v });
        if (a === 'ban') await post('keys/ban', { key: row.dataset.k, banned: !!b.dataset.v });
        if (a === 'user') await post('keys/update', { key: row.dataset.k, ...Object.fromEntries([...row.querySelectorAll('[data-f]')].map((i) => [i.dataset.f, i.value || (i.dataset.f === 'expires' ? null : '')])) });
        toast('ok', 'บันทึกแล้ว'); await load(); admin();
      } catch (err) { toast('bad', 'ไม่สำเร็จ', err.message); }
    };
  }

  async function load() {
    try { site = await (await fetch('/api/site')).json(); } catch { return; }
    q('#xWall')?.remove(); q('#xBar')?.remove();
    if (site.mode && site.mode !== 'open' && S.me?.role !== 'admin') {
      document.body.insertAdjacentHTML('beforeend', `<div id="xWall"><h1>${site.mode === 'closed' ? 'ปิดให้บริการ' : 'กำลังปิดปรับปรุง'}</h1><p>${esc(site.notice)}</p><a class="btn" href="/login">เข้าสู่ระบบผู้ดูแล</a></div>`);
    } else if (site.notice) q('#main').insertAdjacentHTML('afterbegin', `<div id="xBar" class="card" role="status" style="margin-bottom:12px;border-color:var(--acc)">${esc(site.notice)}</div>`);
  }
  const show = (v) => { if (v === 'overview') dash(); if (v === 'tv') page('#v-tv', 'อินดิเคเตอร์ TradingView', site.tvUrl); if (v === 'ebook') page('#v-ebook', 'อีบุ๊ก', site.ebookUrl); if (v === 'admin') admin().catch((e) => toast('bad', 'โหลดไม่สำเร็จ', e.message)); };
  const base = go; go = (v) => { base(v); show(S.view); };
  const start = async () => { if (!S.ready) return setTimeout(start, 300); await load(); show(S.view); setInterval(load, 60000); };
  start();
})();
