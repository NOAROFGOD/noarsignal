(() => {
  const q = (s) => document.querySelector(s), all = (s) => [...document.querySelectorAll(s)];
  const post = (p, b) => api('/api/admin/' + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  const css = document.createElement('style');
  css.textContent = `.xhi{font-size:22px;margin:0 0 14px}#v-overview,#v-admin{max-width:920px}
.xhero{border-radius:28px;padding:22px;background:radial-gradient(120% 90% at 0 0,var(--accs),transparent 70%),var(--panel);border:1px solid var(--line)}.xbig{display:block;font-size:clamp(34px,11vw,56px);font-weight:800;letter-spacing:-.03em}
.xtabs{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none;margin:12px 0}.xtabs button{flex:none;border:1px solid var(--line);background:none;color:var(--mut);border-radius:99px;padding:8px 15px}.xtabs [aria-pressed=true]{background:var(--acc);color:#12101f;font-weight:700}
.xg{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin:12px 0}.xg .card b{display:block;font-size:24px}
.xc{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;gap:10px;scrollbar-width:none;margin:12px 0}.xc>*{flex:0 0 78%;scroll-snap-align:start}
.xf{display:grid;gap:10px}.xf input,.xf select,.xf textarea{background:var(--panel2);color:var(--tx);border:1px solid var(--line2);border-radius:12px;padding:11px;font:inherit;min-width:0}`;
  document.head.append(css);
  let site = {}, data, range = 0;
  const sign = (n) => (n > 0 ? '+' : '') + Math.round(n).toLocaleString();

  async function dash() {
    const el = q('#xDash');
    try { data = await api('/api/performance'); } catch { el.innerHTML = '<div class="card">โหลดผลงานไม่สำเร็จ</div>'; return; }
    draw();
  }
  function draw() {
    const el = q('#xDash'), from = range ? new Date(Date.now() - range * 864e5).toISOString().slice(0, 10) : '';
    const days = data.days.filter((d) => d.d >= from), u = esc(data.unit);
    let t = 0, peak = 0, dd = 0, n = 0, w = 0; const months = {};
    const v = [0, ...days.map((d) => { t += d.p; n += d.n; w += d.w; peak = Math.max(peak, t); dd = Math.max(dd, peak - t); months[d.d.slice(0, 7)] = (months[d.d.slice(0, 7)] || 0) + d.p; return t; })];
    const lo = Math.min(...v), span = Math.max(...v) - lo || 1, y = (x) => (190 - (x - lo) / span * 180).toFixed(1);
    const pts = v.map((x, i) => `${(i / Math.max(1, v.length - 1) * 600).toFixed(1)},${y(x)}`).join(' '), col = t >= 0 ? 'var(--buy)' : 'var(--sell)';
    const mname = (m) => new Date(m + '-15').toLocaleDateString('th-TH', { month: 'short', year: '2-digit' });
    el.innerHTML = `<div class="xhero"><span class="mut">ผลสะสม BTCUSD ${days.length ? 'ตั้งแต่ ' + new Date(days[0].d).toLocaleDateString('th-TH', { dateStyle: 'medium' }) : ''}</span><b class="xbig" style="color:${col}">${sign(t)}</b><span class="mut">${u}</span>
${days.length ? `<svg viewBox="0 0 600 200" preserveAspectRatio="none" style="width:100%;height:210px" role="img" aria-label="กราฟผลสะสม"><polygon points="0,${y(0)} ${pts} 600,${y(0)}" fill="${col}" opacity=".14"/><line x1="0" x2="600" y1="${y(0)}" y2="${y(0)}" stroke="var(--line2)"/><polyline points="${pts}" fill="none" stroke="${col}" stroke-width="2.5" vector-effect="non-scaling-stroke"/></svg>` : '<p>ยังไม่มีไม้ที่ปิดแล้ว</p>'}
<div class="xtabs">${[[30, '30 วัน'], [90, '90 วัน'], [0, 'ทั้งหมด']].map(([r, l]) => `<button data-r="${r}" aria-pressed="${r === range}">${l}</button>`).join('')}</div></div>
<div class="xg">${[['อัตราชนะ', n ? Math.round(w / n * 100) + '%' : '—'], ['ไม้ที่ปิดแล้ว', n], ['ย่อตัวสูงสุด', Math.round(dd).toLocaleString()], ['กำไรสูงสุดสะสม', Math.round(peak).toLocaleString()]].map(([l, x]) => `<div class="card"><span class="mut">${l}</span><b>${x}</b></div>`).join('')}</div>
<div class="xc">${Object.entries(months).reverse().map(([m, p]) => `<div class="card"><span class="mut">${mname(m)}</span><b class="xbig ${p >= 0 ? 'buy' : 'sell'}" style="font-size:30px">${sign(p)}</b></div>`).join('')}</div>
<div class="xc">${[['ครบทุกแผน', 'มีจุดเข้า SL และ TP'], ['คัดหลายชั้น', 'ดูภาพใหญ่ก่อนเข้าไม้'], ['โปร่งใส', 'แสดงทั้งกำไรและขาดทุน']].map(([h, p]) => `<div class="card" style="background:var(--accs)"><h3>${h}</h3>${p}</div>`).join('')}</div>
<button class="btn pri" style="width:100%" onclick="go('live')">ดูสัญญาณตอนนี้</button><p class="mut">ผลจากราคาสัญญาณ ยังไม่หักค่าธรรมเนียม ผลในอดีตไม่รับประกันอนาคต</p>`;
    el.querySelectorAll('[data-r]').forEach((b) => b.onclick = () => { range = +b.dataset.r; draw(); });
  }

  const TABS = { mode: 'สถานะเว็บ', note: 'ประกาศ', users: 'ผู้ใช้', key: 'สร้างคีย์', ip: 'แบน IP', link: 'ลิงก์', hist: 'ข้อมูลย้อนหลัง', log: 'บันทึก' };
  function shell() {
    const root = q('#v-admin'); if (q('#xTabs')) return;
    const keep = ['#kForm', '#hhGo', '#kAudit'].map((s) => q(s).closest('.card'));
    root.innerHTML = `<div class="xtabs" id="xTabs">${Object.entries(TABS).map(([k, l]) => `<button data-t="${k}" aria-pressed="${k === 'mode'}">${l}</button>`).join('')}</div>${Object.keys(TABS).map((k) => `<div id="x-${k}"${k === 'mode' ? '' : ' hidden'}></div>`).join('')}`;
    const form = (id, title, body, act) => { q('#x-' + id).innerHTML = `<div class="card xf"><h3>${title}</h3>${body}<button class="btn pri" data-a="${act}">บันทึก</button></div>`; };
    form('mode', 'สถานะเว็บ', '<select id="xMode" aria-label="สถานะเว็บ"><option value="open">เปิดใช้งาน</option><option value="maintenance">ปิดปรับปรุง</option><option value="closed">ปิดเว็บ</option></select>', 'mode');
    form('note', 'ประกาศ', '<textarea id="xNote" rows="4" maxlength="300" aria-label="ข้อความประกาศ"></textarea>', 'note');
    form('link', 'ลิงก์สมาชิก', '<input id="xTv" placeholder="อินดิเคเตอร์ (https)"><input id="xEb" placeholder="อีบุ๊ก (https)">', 'link');
    q('#x-ip').innerHTML = '<div class="card xf"><h3>แบน IP</h3><input id="xIp" placeholder="หมายเลข IP"><button class="btn pri" data-a="ip">แบน</button><div id="xIps" class="xf"></div></div>';
    q('#x-users').innerHTML = '<div class="xf"><input id="xFind" type="search" placeholder="ค้นหาชื่อหรือคีย์"><div id="xUsers" class="xf"></div></div>';
    ['key', 'hist', 'log'].forEach((k, i) => q('#x-' + k).append(keep[i]));
    q('#xTabs').onclick = (e) => { const t = e.target.dataset.t; if (!t) return; all('#xTabs button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.t === t)); Object.keys(TABS).forEach((k) => { q('#x-' + k).hidden = k !== t; }); if (t === 'users') admin(); };
    q('#xFind').oninput = (e) => all('#xUsers details').forEach((d) => { d.hidden = !d.textContent.toLowerCase().includes(e.target.value.toLowerCase()); });
    root.onclick = act;
  }
  async function act(e) {
    const b = e.target.closest('[data-a]'); if (!b) return;
    const a = b.dataset.a, row = b.closest('[data-k]'), val = (s) => q(s).value;
    if (((a === 'mode' && val('#xMode') !== 'open') || a === 'ip' || a === 'del' || (a === 'ban' && b.dataset.v)) && !await confirmDlg('ยืนยันการทำรายการ?')) return;
    try {
      if (a === 'mode') await post('site', { mode: val('#xMode') });
      if (a === 'note') await post('site', { notice: val('#xNote') });
      if (a === 'link') await post('site', { tvUrl: val('#xTv'), ebookUrl: val('#xEb') });
      if (a === 'ip') await post('site', { banIp: val('#xIp') });
      if (a === 'unip') await post('site', { unbanIp: b.dataset.v });
      if (a === 'ban') await post('keys/ban', { key: row.dataset.k, banned: !!b.dataset.v });
      if (a === 'del') await post('keys/delete', { key: row.dataset.k });
      if (a === 'user') await post('keys/update', { key: row.dataset.k, ...Object.fromEntries([...row.querySelectorAll('[data-f]')].map((i) => [i.dataset.f, i.value])) });
      toast('ok', 'บันทึกแล้ว'); await load(); await admin();
    } catch (err) { toast('bad', 'ไม่สำเร็จ', err.message); }
  }
  async function admin() {
    if (S.me?.role !== 'admin') return;
    shell();
    const [s, { keys }] = await Promise.all([api('/api/admin/site'), api('/api/admin/keys')]);
    q('#xMode').value = s.mode; q('#xNote').value = s.notice; q('#xTv').value = s.tvUrl; q('#xEb').value = s.ebookUrl;
    q('#xIps').innerHTML = s.ips.map((i) => `<button class="btn" data-a="unip" data-v="${esc(i)}">${esc(i)} · ปลดแบน</button>`).join('');
    q('#xUsers').innerHTML = keys.map((k) => `<details class="card" data-k="${esc(k.key)}"><summary><b>${esc(k.name || 'ไม่มีชื่อ')}</b> <span class="${k.banned ? 'sell' : 'mut'}">${k.banned ? 'ถูกแบน' : k.plan === 'pro' ? 'Pro' : 'ปกติ'}</span><br><small class="mono">${esc(k.key)}</small></summary><div class="xf" style="margin-top:10px"><input aria-label="ชื่อ" data-f="name" value="${esc(k.name)}"><select aria-label="แพ็กเกจ" data-f="plan"><option value="normal">ปกติ</option><option value="pro"${k.plan === 'pro' ? ' selected' : ''}>Pro</option></select><input aria-label="วันหมดอายุ" type="date" data-f="expires" value="${(k.expires || '').slice(0, 10)}"><button class="btn pri" data-a="user">บันทึก</button><button class="btn" data-a="ban" data-v="${k.banned ? '' : 1}">${k.banned ? 'ปลดแบน' : 'แบน'}</button><button class="btn sell" data-a="del">ลบคีย์</button></div></details>`).join('');
  }

  const page = (id, title, url) => { q(id).innerHTML = `<div class="card"><h3>${title}</h3>${url ? `<a class="btn pri" href="${esc(url)}" target="_blank" rel="noopener">เปิด</a>` : '<p class="mut">เร็ว ๆ นี้</p>'}</div>`; };
  async function load() {
    try { const r = await fetch('/api/site'); if (!r.ok) return; site = await r.json(); } catch { return; }   // an error reply must never count as "closed"
    if (['maintenance', 'closed'].includes(site.mode) && S.me?.role !== 'admin') return location.replace('/login?closed=1');
    q('#xBar')?.remove();
    if (site.notice) q('#main').insertAdjacentHTML('afterbegin', `<div id="xBar" class="card" role="status" style="max-width:920px;margin:0 auto 12px;border-color:var(--acc)">${esc(site.notice)}</div>`);
  }
  const show = (v) => { if (v === 'overview') dash(); if (v === 'tv') page('#v-tv', 'อินดิเคเตอร์ TradingView', site.tvUrl); if (v === 'ebook') page('#v-ebook', 'อีบุ๊ก', site.ebookUrl); if (v === 'admin') admin().catch((e) => toast('bad', 'โหลดไม่สำเร็จ', e.message)); };
  const base = go; go = (v) => { base(v); show(S.view); };
  const start = async () => { if (!S.ready) return setTimeout(start, 300); await load(); show(S.view); setInterval(load, 60000); };
  start();
})();
