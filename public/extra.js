(() => {
  const q = (s) => document.querySelector(s), all = (s) => [...document.querySelectorAll(s)];
  const post = (p, b) => api('/api/admin/' + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  const css = document.createElement('style');
  css.textContent = `.xhi{font-size:16px;font-weight:500;color:var(--mut);text-align:center;margin:0}#v-overview,#v-admin{max-width:920px}
.xhero{border-radius:28px;padding:22px;background:radial-gradient(120% 90% at 0 0,var(--accs),transparent 70%),var(--panel);border:1px solid var(--line)}.xbig{display:block;font-size:clamp(34px,11vw,56px);font-weight:800;letter-spacing:-.03em}
.xtabs{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none;margin:12px 0}.xtabs button{flex:none;border:1px solid var(--line);background:none;color:var(--mut);border-radius:99px;padding:8px 15px}.xtabs [aria-pressed=true]{background:var(--acc);color:#12101f;font-weight:700}
.xg{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin:12px 0}.xg .card b{display:block;font-size:24px}
.xc{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;gap:10px;scrollbar-width:none;margin:12px 0}.xc>*{flex:0 0 78%;scroll-snap-align:start}
.xf{display:grid;gap:10px}.xf input,.xf select,.xf textarea{background:var(--panel2);color:var(--tx);border:1px solid var(--line2);border-radius:12px;padding:11px;font:inherit;min-width:0}`;
  css.textContent += `
.xmini{border:1px solid var(--line2);border-radius:20px;background:var(--panel);padding:12px 16px}.xmini small{display:block;color:var(--mut)}.xmini b{font-size:26px}.xw{max-width:360px;margin:0 auto;min-height:calc(100dvh - 190px);display:flex;flex-direction:column;justify-content:center;gap:12px;text-align:center}.xw h2{font-size:24px;margin:0 0 8px}.xw h2 span{display:block;font-size:.55em;font-weight:500;color:var(--mut)}
.xlive{display:grid;grid-template-columns:1fr 1fr;border:1px solid var(--line2);border-radius:24px;background:var(--panel);padding:18px 8px}.xlive small{display:block;color:var(--mut)}.xlive b{font-size:clamp(20px,6vw,30px)}
.xh{margin:28px 0 0}.xgo{display:flex;flex-direction:column;align-items:center;gap:8px;color:var(--tx)}
main .card{border-radius:22px;border-color:var(--line2);background:var(--panel);-webkit-backdrop-filter:blur(18px);backdrop-filter:blur(18px)}
main .btn,#dlg .btn,#cdlg .btn{border-radius:14px;min-height:44px}.btn.pri{background:linear-gradient(120deg,#6f55f6,#4a86ee);color:#fff;border:0}.xtabs [aria-pressed=true]{background:linear-gradient(120deg,#6f55f6,#4a86ee);color:#fff}
main input,main select,main textarea{border-radius:14px}.pagehead h1{font-size:26px}`;
  css.textContent += `.xhero2{text-align:center;padding:40px 0 32px}.xhero2 h2{font-size:clamp(38px,11vw,68px);line-height:1.2;letter-spacing:-.03em;margin:0}.xhero2 p{font-size:19px;color:var(--mut)}
.xpair{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}.xpair .xt{margin:0}html .xmini{border:0;background:var(--panel);border-radius:24px;padding:18px}
.xt{background:var(--panel);border-radius:28px;text-align:center;padding:44px 18px;margin:12px 0}.xt h3{font-size:28px;margin:0}.xt p{color:var(--mut);margin:6px 0 16px}.xt.dk{background:#000;color:#f5f5f7;border:1px solid #2c2c2e}.xt.dk p{color:#a1a1a6}`;
  document.head.append(css);
  let site = {};

  async function dash() {
    const p = pxOf('BTCUSD');
    const tile = (k, h, t, dark) => `<article class="xt${dark ? ' dk' : ''}"><h3>${h}</h3><p>${t}</p><button class="btn pri" onclick="go('${k}')">ดูเพิ่มเติม</button></article>`;
    q('#xDash').innerHTML = `<header class="xhero2"><h2>ลงทุนอย่างเข้าใจ<br>ในที่เดียว</h2><p>สัญญาณ บทวิเคราะห์ ข่าว และความรู้</p><button class="btn pri" onclick="go('live')">เริ่มใช้งาน</button></header>
<div class="xpair"><div class="xmini"><small>BTCUSD ราคาสด</small><b class="mono" data-px="BTCUSD">${p ? fxs('BTCUSD', p.v) : '—'}</b></div><div class="xmini" id="xPerf"><small>ผลสะสมของระบบ</small><b>—</b></div></div>
${tile('stock', 'วิเคราะห์หุ้น', 'กราฟ งบการเงิน และข่าวรายตัว', 1)}${tile('news', 'ข่าวโลก', 'เข้าใจสิ่งที่ขยับตลาด')}<div class="xpair">${tile('tv', 'อินดิเคเตอร์', 'เครื่องมือบน TradingView')}${tile('ebook', 'อีบุ๊ก', 'เรียนรู้ตามจังหวะของคุณ')}</div>${tile('live', 'สัญญาณ', 'มีจุดเข้า SL และ TP', 1)}
<p class="mut" style="text-align:center;font-size:12px">การลงทุนมีความเสี่ยง ผลในอดีตไม่รับประกันอนาคต</p>`;
    refreshPx();
    const box = q('#xPerf');
    try {
      const d = await api('/api/performance');
      let t = 0; const v = [0, ...d.days.map((x) => (t += x.p))];
      const lo = Math.min(...v), span = Math.max(...v) - lo || 1;
      const pts = v.map((x, i) => `${(i / Math.max(1, v.length - 1) * 300).toFixed(1)},${(46 - (x - lo) / span * 42).toFixed(1)}`).join(' ');
      const col = t >= 0 ? 'var(--buy)' : 'var(--sell)';
      box.innerHTML = `<small>ผลสะสมของระบบ</small><b class="mono" style="color:${col}">${t > 0 ? '+' : ''}${Math.round(t).toLocaleString()} <small style="display:inline">${esc(d.unit)}</small></b>${d.days.length ? `<svg viewBox="0 0 300 50" preserveAspectRatio="none" style="width:100%;height:50px" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="${col}" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>` : ''}`;
    } catch { box.innerHTML = '<small>โหลดกำไรไม่สำเร็จ</small>'; }
  }

  const TABS = { sys: 'ระบบหลังบ้าน', mode: 'สถานะเว็บ', note: 'ประกาศ', users: 'ผู้ใช้', key: 'สร้างคีย์', ip: 'แบน IP', link: 'ลิงก์', hist: 'ข้อมูลย้อนหลัง', log: 'บันทึก' };
  function shell() {
    const root = q('#v-admin'); if (q('#xTabs')) return;
    const keep = ['#kForm', '#hhGo', '#kAudit'].map((s) => q(s).closest('.card'));
    root.innerHTML = `<div class="xtabs" id="xTabs">${Object.entries(TABS).map(([k, l]) => `<button data-t="${k}" aria-pressed="${k === 'sys'}">${l}</button>`).join('')}</div>${Object.keys(TABS).map((k) => `<div id="x-${k}"${k === 'sys' ? '' : ' hidden'}></div>`).join('')}`;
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
  async function sys() {
    const s = await api('/api/system/status'), now = s.serverTime, b = s.symbols?.BTCUSD || {}, nt = b.lastNoTrade;
    const age = (t) => t ? Math.round((now - t) / 60) + ' นาทีที่แล้ว' : 'ไม่มีข้อมูล';
    const rows = [['ฐานข้อมูล', s.d1.ok, s.d1.latencyMs + ' ms'], ['ฟีดตลาด', s.feed && s.feed.ageSeconds <= 180, age(s.feed?.lastHeartbeat)], ['ราคาสด Binance', b.lastTick && now - b.lastTick.updatedAt < 180, age(b.lastTick?.updatedAt)], ['ระบบเรียลไทม์', !!s.hub, s.hub ? 'ตอบสนอง' : 'ไม่ตอบ'],
      ...[['M5', 900], ['M15', 1800], ['H1', 7200]].map(([tf, max]) => ['แท่ง ' + tf, s.lastCandle[tf] && now - s.lastCandle[tf] < max, age(s.lastCandle[tf])]), ['กลยุทธ์', !!s.strategyVersion, s.strategyVersion || 'ไม่พบ']];
    q('#x-sys').innerHTML = `<div class="card">${rows.map(([n, ok, v]) => `<div style="display:flex;justify-content:space-between;gap:8px;padding:10px 0;border-bottom:1px solid var(--line)"><span><i class="dot ${ok ? 'ok' : 'bad'}"></i> ${n}</span><span class="mut">${esc(v)}</span></div>`).join('')}</div>
<div class="card" style="margin-top:12px"><h3>สัญญาณ BTCUSD</h3><p>ล่าสุด: ${age(s.lastLiveSignal?.created_at)}</p><p class="mut">${nt ? 'ยังไม่ออกสัญญาณ: ' + esc(nt.reason_text || nt.reason_code) + ' (' + age(nt.created_at) + ')' : 'ไม่มีบันทึกการวิเคราะห์'}</p><button class="btn" onclick="go('system')">รายละเอียดทั้งหมด</button></div>`;
  }
  async function admin() {
    if (S.me?.role !== 'admin') return;
    shell();
    sys().catch(() => { q('#x-sys').innerHTML = '<div class="card">โหลดสถานะไม่สำเร็จ</div>'; });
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
