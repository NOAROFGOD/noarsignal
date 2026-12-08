/* สรุปผลจาก DB + คำนวณขนาดไม้ตามความเสี่ยง */
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const NAME = { 'dir:1': 'BUY', 'dir:-1': 'SELL', 'ss:LON': 'ช่วงลอนดอน', 'ss:NY': 'ช่วงนิวยอร์ก', 'ss:ASIA': 'ช่วงเอเชีย', 'ss:OFF': 'นอกช่วงหลัก',
    'trend:with': 'ตามเทรนด์', 'reg:trend': 'ตลาดมีเทรนด์', 'reg:range': 'ตลาดไซด์เวย์', 'reg:mix': 'ตลาดผสม', 'vol:hi': 'ผันผวนสูง', 'vol:norm': 'ผันผวนปกติ', 'vol:lo': 'ผันผวนต่ำ',
    'tr:ENG': 'Engulfing', 'tr:PIN': 'Pin bar', 'tr:RCL': 'ปิดกลับข้ามแนว', 'tr:BNC': 'แท่งเด้งจากแนว' };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;inset:0;z-index:60;overflow:auto;background:#0b070a;padding:calc(16px + env(safe-area-inset-top)) 16px 40px;font-size:14px';
  box.hidden = true;
  box.innerHTML = '<button id="sumX" class="ibtn" type="button" style="float:right">✕</button><h3>คำนวณขนาดไม้</h3>' +
    '<p>ทุน (USD) <input id="bal" type="number" inputmode="decimal" value="1000" style="width:100px"> เสี่ยง % <input id="rsk" type="number" inputmode="decimal" value="1" style="width:60px"></p>' +
    '<p id="size"></p><h3 style="margin-top:20px">ผลจริงจาก DB</h3><div id="sumT"></div>';
  document.body.append(box);
  const kind = () => (/^(BTC|ETH|SOL|XRP)$/.test($('#pairLab').textContent) ? 'crypto' : 'fx');
  const num = (id) => parseFloat($(id).textContent.replace(/,/g, ''));
  function size() {
    const sym = $('#pairLab').textContent, e = num('#plE'), d = Math.abs(e - num('#plS')), usd = $('#bal').value * $('#rsk').value / 100;
    let u = null;
    if (!$('#plan').hidden && d > 0) u = kind() === 'crypto' || sym.endsWith('USD') ? usd / d : sym.startsWith('USD') ? usd * e / d : null;
    $('#size').textContent = u == null ? 'คำนวณได้เมื่อมีแผนเข้าไม้ (ไม่รองรับคู่ที่ไม่มี USD)' :
      sym + ' · เสี่ยง $' + usd.toFixed(2) + ' → ' + (kind() === 'fx' ? (u / 100000).toFixed(2) + ' lot' : u.toFixed(4) + ' ' + sym);
  }
  async function load() {
    const el = $('#sumT');
    el.textContent = 'กำลังโหลด…';
    try {
      const r = await fetch('/api/learn?kind=' + kind(), { cache: 'no-store' });
      const o = await r.json();
      if (!o.ok) throw new Error();
      const rows = Object.entries(o.stats).sort((a, b) => b[1].r - a[1].r).map(([k, v]) =>
        '<tr style="color:' + (o.block.includes(k) ? '#ff4d6d' : 'inherit') + '"><td>' + esc(NAME[k] || k.replace('sym:', '')) + (o.block.includes(k) ? ' (ตัดออก)' : '') +
        '</td><td>' + v.n + '</td><td>' + Math.round(v.w / v.n * 100) + '%</td><td>' + v.r.toFixed(2) + 'R</td></tr>').join('');
      el.innerHTML = o.total ? '<p>' + o.total + ' ไม้ · ตัดเงื่อนไขเมื่อมี ≥' + o.need + ' ไม้และแพ้ชัดเจน</p><table style="width:100%;text-align:left"><tr><th>เงื่อนไข</th><th>ไม้</th><th>ชนะ</th><th>เฉลี่ย</th></tr>' + rows + '</table>' : 'ยังไม่มีผลที่บันทึกใน DB';
    } catch (e) { el.textContent = 'อ่าน DB ไม่ได้ (ตรวจ D1 binding ชื่อ DB)'; }
  }
  const btn = document.createElement('button');
  btn.className = 'out'; btn.type = 'button'; btn.style.width = '100%'; btn.textContent = 'สรุปผล & ขนาดไม้';
  $('#nbtn').before(btn);
  btn.addEventListener('click', () => { $('#sx').click(); box.hidden = false; size(); load(); });
  $('#sumX').addEventListener('click', () => { box.hidden = true; });
  box.addEventListener('input', size);
})();
