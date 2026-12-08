/* NOARSignal — หิมะตกพื้นหลัง (ใช้ร่วมกันทั้งหน้า login และหน้าแอป)
 * 3 ชั้นความลึก: ไกล (เล็ก ช้า จาง) · กลาง · ใกล้ (ใหญ่ เร็ว สว่าง) + ลมพัดโยกซ้ายขวา
 * เบา: วาดจากสไปรต์ที่เตรียมไว้ · จำกัด DPR · หยุดเมื่อแท็บถูกซ่อน · ปิดอัตโนมัติถ้าเปิด "ลดการเคลื่อนไหว" */
(function () {
  'use strict';
  var cv = document.getElementById('snow');
  if (!cv || !cv.getContext) return;
  var ctx = cv.getContext('2d', { alpha: true });
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var W = 0, H = 0, dpr = 1, flakes = [], sprites = [], raf = 0, last = 0, t0 = performance.now();

  // สไปรต์เกล็ดหิมะ: วงกลมนุ่มๆ มีแสงเรือง (เตรียมครั้งเดียว ไม่ต้องคำนวณ gradient ทุกเฟรม)
  function sprite(r, glow) {
    var s = Math.ceil(r * 2 * (1 + glow)) + 4, c = document.createElement('canvas');
    c.width = c.height = s;
    var x = c.getContext('2d'), m = s / 2, g = x.createRadialGradient(m, m, 0, m, m, m);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(r / m * 0.55, 'rgba(255,255,255,.95)');
    g.addColorStop(r / m, 'rgba(235,245,255,.55)');
    g.addColorStop(1, 'rgba(220,235,255,0)');
    x.fillStyle = g; x.beginPath(); x.arc(m, m, m, 0, 6.2832); x.fill();
    return c;
  }
  // [รัศมี, ความเร็วตก, ความทึบ, ความแรงลม, สัดส่วนจำนวน]
  var LAYERS = [
    { r: 1.2, v: 18, a: 0.45, sway: 10, share: 0.5 },   // ไกล
    { r: 2.0, v: 34, a: 0.7, sway: 18, share: 0.32 },   // กลาง
    { r: 3.4, v: 62, a: 0.95, sway: 30, share: 0.18 },  // ใกล้
  ];
  function build() {
    sprites = LAYERS.map(function (L) { return sprite(L.r, L.r > 3 ? 1.6 : 1.1); });
    var total = Math.max(36, Math.min(120, Math.round(W * H / 15000)));
    if (reduce) total = Math.min(total, 40);
    flakes = [];
    LAYERS.forEach(function (L, li) {
      var n = Math.round(total * L.share);
      for (var i = 0; i < n; i++) flakes.push({
        l: li, x: Math.random() * W, y: Math.random() * H,
        k: 0.7 + Math.random() * 0.6,                 // สุ่มขนาด/ความเร็วเล็กน้อย
        ph: Math.random() * 6.2832, fr: 0.4 + Math.random() * 0.9,
      });
    });
  }
  function size() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth; H = window.innerHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    cv.style.width = W + 'px'; cv.style.height = H + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    build();
  }
  function draw(dt, now) {
    ctx.clearRect(0, 0, W, H);
    var wind = Math.sin(now / 5200) * 0.6 + Math.sin(now / 1900) * 0.25;   // ลมเปลี่ยนทิศช้าๆ
    for (var i = 0; i < flakes.length; i++) {
      var f = flakes[i], L = LAYERS[f.l], sp = sprites[f.l];
      f.y += L.v * f.k * dt;
      f.x += (wind * L.sway + Math.sin(now / 1000 * f.fr + f.ph) * L.sway * 0.35) * dt;
      if (f.y > H + 8) { f.y = -8; f.x = Math.random() * W; }
      if (f.x > W + 8) f.x = -8; else if (f.x < -8) f.x = W + 8;
      ctx.globalAlpha = L.a * (0.75 + 0.25 * Math.sin(now / 900 + f.ph));
      var s = sp.width * f.k * 0.85;
      ctx.drawImage(sp, f.x - s / 2, f.y - s / 2, s, s);
    }
    ctx.globalAlpha = 1;
  }
  function frame(now) {
    raf = requestAnimationFrame(frame);
    var dt = Math.min(0.05, (now - last) / 1000 || 0.016); last = now;
    draw(dt, now - t0);
  }
  function start() { if (!raf && !reduce) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  function stop() { if (raf) { cancelAnimationFrame(raf); raf = 0; } }

  size();
  if (reduce) draw(0, 0); else start();
  var rt; window.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(function () { size(); if (reduce) draw(0, 0); }, 150); });
  document.addEventListener('visibilitychange', function () { if (document.hidden) stop(); else start(); });
})();
