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
  let site = {}, pic = '', shown = '';
  const setPic = () => { const i = q('#xPrev'); if (!i) return; i.hidden = !pic; if (pic) i.src = pic; };
  function popup(title, text, image, done) {
    q('#xPop')?.remove();
    const d = document.createElement('dialog'); d.id = 'xPop';
    d.style.cssText = 'margin:auto;width:min(92vw,440px);max-height:86vh;overflow:auto;padding:0;border:1px solid var(--line2);border-radius:20px;background:var(--panel2);color:var(--tx);text-align:center';
    d.innerHTML = `${/^data:image\/jpeg;base64,/.test(image || '') ? `<img src="${esc(image)}" alt="" style="width:100%;display:block">` : ''}<div style="padding:20px"><h2 style="margin:0 0 8px">${esc(title || 'ประกาศ')}</h2><p style="white-space:pre-wrap;margin:0 0 18px">${esc(text || '')}</p><button class="btn pri" style="width:100%">รับทราบ</button></div>`;
    document.body.append(d);
    d.querySelector('button').onclick = () => d.close();
    d.onclose = () => { d.remove(); done?.(); };
    d.showModal?.();
  }

  const TABS = { sys: 'ระบบหลังบ้าน', mode: 'สถานะเว็บ', note: 'ประกาศ', theme: 'ธีม', users: 'ผู้ใช้', key: 'สร้างคีย์', ip: 'แบน IP', hist: 'ข้อมูลย้อนหลัง', bt: 'Backtest', files: 'คลังไฟล์' };
  function shell() {
    const root = q('#v-admin'); if (q('#xTabs')) return;
    const keep = ['#kForm', '#hhGo', '#kAudit'].map((s) => q(s).closest('.card'));
    const bt = q('#btCard');   // added by admin-bt.js: keep it, the innerHTML below would otherwise wipe it
    root.innerHTML = `<div class="xtabs" id="xTabs">${Object.entries(TABS).map(([k, l]) => `<button data-t="${k}" aria-pressed="${k === 'sys'}">${l}</button>`).join('')}</div>${Object.keys(TABS).map((k) => `<div id="x-${k}"${k === 'sys' ? '' : ' hidden'}></div>`).join('')}`;
    const form = (id, title, body, act) => { q('#x-' + id).innerHTML = `<div class="card xf"><h3>${title}</h3>${body}<button class="btn pri" data-a="${act}">บันทึก</button></div>`; };
    form('mode', 'สถานะเว็บ', '<select id="xMode" aria-label="สถานะเว็บ"><option value="open">เปิดใช้งาน</option><option value="maintenance">ปิดปรับปรุง</option><option value="closed">ปิดเว็บ</option></select>', 'mode');
    form('note', 'ประกาศ', '<input id="xTitle" maxlength="100" placeholder="หัวข้อ" aria-label="หัวข้อประกาศ"><textarea id="xNote" rows="5" maxlength="1000" placeholder="คำอธิบาย" aria-label="คำอธิบาย"></textarea><label>รูปภาพ <input id="xImg" type="file" accept="image/*"></label><img id="xPrev" alt="รูปประกาศ" style="max-width:100%;border-radius:12px" hidden><button type="button" class="btn" data-a="noimg">ลบรูป</button><button type="button" class="btn" data-a="preview">ดูตัวอย่าง</button><small class="mut">เว้นว่างทั้งหมดแล้วบันทึก = ปิดประกาศ</small>', 'note');
    form('theme', 'ธีมสำหรับทุกคน', `<select id="xTheme" aria-label="ธีม">${Object.entries(window.siteTheme?.groups || {}).map(([g, o]) => `<optgroup label="${g}">${Object.entries(o).map(([k, v]) => `<option value="${k}">${v[0]}</option>`).join('')}</optgroup>`).join('')}</select>`, 'theme');
    q('#xImg').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; try { const b = await createImageBitmap(f), k = Math.min(1, 900 / Math.max(b.width, b.height)), c = document.createElement('canvas'); c.width = b.width * k; c.height = b.height * k; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(b, 0, 0, c.width, c.height); let ql = 0.85; do { pic = c.toDataURL('image/jpeg', ql); ql -= 0.15; } while (pic.length > 280000 && ql > 0.2); setPic(); } catch { toast('bad', 'อ่านรูปไม่ได้'); } };
    q('#x-ip').innerHTML = '<div class="card xf"><h3>แบน IP</h3><input id="xIp" placeholder="หมายเลข IP"><button class="btn pri" data-a="ip">แบน</button><div id="xIps" class="xf"></div></div><h3>IP ของผู้ใช้</h3><div id="xSeen" class="xf"></div>';
    q('#x-users').innerHTML = '<div class="xf"><input id="xFind" type="search" placeholder="ค้นหาชื่อหรือคีย์"><div id="xUsers" class="xf"></div></div>';
    ['key', 'hist'].forEach((k, i) => q('#x-' + k).append(keep[i]));
    if (bt) q('#x-bt').append(bt);
    keep[2].hidden = true; root.append(keep[2]);   // the activity card is no longer a tab; the page script still writes into it
    q('#xTabs').onclick = (e) => { const t = e.target.dataset.t; if (!t) return; all('#xTabs button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.t === t)); Object.keys(TABS).forEach((k) => { q('#x-' + k).hidden = k !== t; }); if (t === 'users') admin(); if (t === 'bt') bt?.querySelectorAll('button')[1]?.click(); };
    q('#xFind').oninput = (e) => all('#xUsers details').forEach((d) => { d.hidden = !d.textContent.toLowerCase().includes(e.target.value.toLowerCase()); });
    root.onclick = act;
    xLibAdmin(q('#x-files'));
  }
  async function act(e) {
    const b = e.target.closest('[data-a]'); if (!b) return;
    const a = b.dataset.a, row = b.closest('[data-k]'), val = (s) => q(s).value;
    if (((a === 'mode' && val('#xMode') !== 'open') || a === 'ip' || a === 'del' || a === 'banip' || a === 'reset' || (a === 'ban' && b.dataset.v)) && !await confirmDlg('ยืนยันการทำรายการ?')) return;
    try {
      if (a === 'mode') await post('site', { mode: val('#xMode') });
      if (a === 'preview') return popup(val('#xTitle'), val('#xNote'), pic);
      if (a === 'noimg') { pic = ''; q('#xImg').value = ''; return setPic(); }
      if (a === 'note') await post('site', { noticeTitle: val('#xTitle'), notice: val('#xNote'), noticeImage: pic });
      if (a === 'theme') { await post('site', { theme: val('#xTheme') }); window.siteTheme?.apply(val('#xTheme')); }
      if (a === 'ip') await post('site', { banIp: val('#xIp') });
      if (a === 'banip') await post('site', { banIp: b.dataset.v });
      if (a === 'reset') await post('keys/reset-device', { key: row.dataset.k });
      if (a === 'unip') await post('site', { unbanIp: b.dataset.v });
      if (a === 'ban') await post('keys/ban', { key: row.dataset.k, banned: !!b.dataset.v });
      if (a === 'del') await post('keys/delete', { key: row.dataset.k });
      if (a === 'user') await post('keys/update', { key: row.dataset.k, ...Object.fromEntries([...row.querySelectorAll('[data-f]')].map((i) => [i.dataset.f, i.value])) });
      toast('ok', 'บันทึกแล้ว'); await load(); await admin();
    } catch (err) { toast('bad', 'ไม่สำเร็จ', err.message); }
  }
  const banBtn = (ip, banned) => banned.includes(ip) ? `<button class="btn" data-a="unip" data-v="${esc(ip)}">ปลดแบน IP</button>` : `<button class="btn" data-a="banip" data-v="${esc(ip)}">แบน IP นี้</button>`;
  const device = (k) => [k.locked ? 'ล็อกเครื่องแล้ว' : 'ยังไม่ล็อกเครื่อง', /iPhone|iPad|Android|Windows|Macintosh|Linux/.exec(k.ua || '')?.[0], k.seen && 'เข้าล่าสุด ' + new Date(k.seen).toLocaleString('th-TH')].filter(Boolean).map((x) => esc(x)).join(' / ');
  async function sys() {
    const s = await api('/api/system/status'), now = s.serverTime, b = s.symbols?.BTCUSD || {}, nt = b.lastNoTrade;
    const age = (t) => t ? Math.round((now - t) / 60) + ' นาทีที่แล้ว' : 'ไม่มีข้อมูล';
    const rows = [['ฐานข้อมูล', s.d1.ok, s.d1.latencyMs + ' ms'], ['ฟีดตลาด', s.feed && s.feed.ageSeconds <= 180, age(s.feed?.lastHeartbeat)], ['ราคาสด Binance', b.lastTick && now - b.lastTick.updatedAt < 180, age(b.lastTick?.updatedAt)], ['ระบบเรียลไทม์', !!s.hub, s.hub ? 'ตอบสนอง' : 'ไม่ตอบ'],
      ...[['M5', 900], ['M15', 1800], ['H1', 7200]].map(([tf, max]) => ['แท่ง ' + tf, s.lastCandle[tf] && now - s.lastCandle[tf] < max, age(s.lastCandle[tf])]), ['กลยุทธ์', !!s.strategyVersion, s.strategyVersion || 'ไม่พบ']];
    q('#x-sys').innerHTML = `<div class="card">${rows.map(([n, ok, v]) => `<div style="display:flex;justify-content:space-between;gap:8px;padding:10px 0;border-bottom:1px solid var(--line)"><span><i class="dot ${ok ? 'ok' : 'bad'}"></i> ${n}</span><span class="mut">${esc(v)}</span></div>`).join('')}</div>
<div class="card" style="margin-top:12px"><h3>สัญญาณ BTCUSD</h3><p>ล่าสุด: ${age(s.lastLiveSignal?.created_at)}</p><p class="mut">${nt ? 'ยังไม่ออกสัญญาณ: ' + esc(nt.reason_text || nt.reason_code) + ' (' + age(nt.created_at) + ')' : 'ไม่มีบันทึกการวิเคราะห์'}</p><button class="btn" data-go="system">รายละเอียดทั้งหมด</button></div>`;
  }
  async function admin() {
    if (S.me?.role !== 'admin') return;
    shell();
    sys().catch(() => { q('#x-sys').innerHTML = '<div class="card">โหลดสถานะไม่สำเร็จ</div>'; });
    const [s, { keys }] = await Promise.all([api('/api/admin/site'), api('/api/admin/keys')]);
    q('#xMode').value = s.mode; q('#xNote').value = s.notice; q('#xTitle').value = s.noticeTitle || ''; q('#xTheme').value = s.theme || 'christmas'; pic = s.noticeImage || ''; setPic();
    q('#xIps').innerHTML = s.ips.map((i) => `<button class="btn" data-a="unip" data-v="${esc(i)}">${esc(i)} · ปลดแบน</button>`).join('');
    q('#xSeen').innerHTML = keys.filter((k) => k.ip).sort((a, b) => String(b.seen).localeCompare(String(a.seen))).map((k) => `<div class="card xf"><b>${esc(k.name || k.key)}</b><span class="mono">${esc(k.ip)}</span><small class="mut">${device(k)}</small>${banBtn(k.ip, s.ips)}</div>`).join('') || '<p class="mut">ยังไม่มีข้อมูล จะแสดงหลังผู้ใช้เข้าสู่ระบบครั้งถัดไป</p>';
    q('#xUsers').innerHTML = keys.map((k) => `<details class="card" data-k="${esc(k.key)}"><summary><b>${esc(k.name || 'ไม่มีชื่อ')}</b> <span class="${k.banned ? 'sell' : 'mut'}">${k.banned ? 'ถูกแบน' : k.plan === 'pro' ? 'Pro' : 'ปกติ'}</span><br><small class="mono">${esc(k.key)}</small><br><small class="mut">IP: ${esc(k.ip || 'ยังไม่มีข้อมูล')}</small></summary><div class="xf" style="margin-top:10px"><input aria-label="ชื่อ" data-f="name" value="${esc(k.name)}"><select aria-label="แพ็กเกจ" data-f="plan"><option value="normal">ปกติ</option><option value="pro"${k.plan === 'pro' ? ' selected' : ''}>Pro</option></select><input aria-label="วันหมดอายุ" type="date" data-f="expires" value="${esc((k.expires || '').slice(0, 10))}"><small class="mut">${device(k)}</small>${k.ip ? banBtn(k.ip, s.ips) : ''}${k.locked ? '<button class="btn" data-a="reset">รีเซ็ตเครื่อง</button>' : ''}<button class="btn pri" data-a="user">บันทึก</button><button class="btn" data-a="ban" data-v="${k.banned ? '' : 1}">${k.banned ? 'ปลดแบน' : 'แบน'}</button><button class="btn sell" data-a="del">ลบคีย์</button></div></details>`).join('');
  }

  async function load() {
    try { const r = await fetch('/api/site'); if (!r.ok) return; site = await r.json(); } catch { return; }   // an error reply must never count as "closed"
    if (['maintenance', 'closed'].includes(site.mode) && S.me?.role !== 'admin') return location.replace('/login?closed=1');
    window.siteTheme?.apply(site.theme);
    // ประกาศกลางจอ: แสดงครั้งเดียวต่อประกาศ จนกว่าแอดมินจะแก้เนื้อหา
    const key = JSON.stringify([site.noticeTitle, site.notice, site.noticeImage?.length, site.noticeImage?.slice(-40)]);
    let seen; try { seen = localStorage.getItem('notice-seen'); } catch {}
    if ((site.noticeTitle || site.notice || site.noticeImage) && key !== seen && key !== shown) { shown = key; popup(site.noticeTitle, site.notice, site.noticeImage, () => { try { localStorage.setItem('notice-seen', key); } catch {} }); }
  }
  const show = (v) => { if (v === 'overview') xDash(); if (v === 'tv' || v === 'ebook') xLibrary(v).catch((e) => toast('bad', 'โหลดไฟล์ไม่สำเร็จ', e.message)); if (v === 'admin') admin().catch((e) => toast('bad', 'โหลดไม่สำเร็จ', e.message)); };
  const base = go; go = (v) => { base(v); show(S.view); };
  const start = async () => { if (!S.ready) return setTimeout(start, 300); await load(); show(S.view); setInterval(load, 60000); };
  start();
})();
