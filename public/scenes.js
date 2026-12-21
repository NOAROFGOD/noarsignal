/* หน้าแรกแบบเลื่อนเล่าเรื่อง. ใส่ภาพพื้นหลังเองได้ที่ /art/1.jpg ... /art/4.jpg (ไม่มีก็ใช้สีไล่เฉด) */
(() => {
  const host = document.getElementById('v-overview'), main = document.getElementById('main');
  if (!host || !main) return;
  const S = [ // title, subtitle, coin, sky, accent
    ['Gold', 'ทองคำ XAUUSD', 'Au', '#3a1f12,#b8742c', '#ffd98a'],
    ['Bitcoin', 'ตลาดที่ไม่เคยหลับ', '₿', '#0b1033,#5b3aa8', '#ffb347'],
    ['Euro', 'EURUSD', '€', '#06303a,#2c8c86', '#c9f4e4'],
    ['News', 'ข่าวที่ขยับราคา', '✦', '#2a0c18,#9c3448', '#ffd3c2'],
  ];
  const css = document.createElement('style');
  css.textContent = `
  #story{position:relative;height:440vh;margin-bottom:18px}
  #stage{position:sticky;top:0;height:72vh;height:72dvh;overflow:hidden;border-radius:20px;background:#000;color:#fff;perspective:900px}
  .sc,.sc>*{position:absolute}.sc{inset:0;overflow:hidden}
  .sc .bg{inset:-8%;background-size:cover;background-position:center}
  .sc .arch{left:50%;bottom:-4%;width:150px;height:240px;margin-left:-75px;border:12px solid var(--a);border-bottom:0;border-radius:90px 90px 0 0;opacity:.3;box-shadow:0 0 0 34px #0002,0 0 0 46px var(--a)}
  .sc .coin{left:50%;top:14%;width:130px;height:130px;margin-left:-65px;border-radius:50%;display:grid;place-items:center;font:700 58px Georgia,serif;color:#4a2b05;background:radial-gradient(circle at 32% 28%,#fff,var(--a) 45%,#8a5a18);box-shadow:inset 0 0 0 8px #fff5,0 24px 50px #0008}
  .sc .fl{width:74px;height:96px;border-radius:12px;background:#ffffff1f;border:1px solid #fff5;backdrop-filter:blur(4px)}
  .sc .fl::before{content:'';position:absolute;inset:18px 12px;background:linear-gradient(var(--a),var(--a)) 0 70%/8px 40% no-repeat,linear-gradient(#fff9,#fff9) 50% 35%/8px 55% no-repeat,linear-gradient(var(--a),var(--a)) 100% 0/8px 45% no-repeat}
  .sc h2{left:0;right:0;bottom:14%;margin:0;text-align:center;font:400 clamp(48px,14vw,130px)/1 Georgia,serif;letter-spacing:-.03em;text-shadow:0 6px 30px #000a}
  .sc p{left:0;right:0;bottom:7%;margin:0;text-align:center}
  #dots{position:absolute;right:10px;top:50%;translate:0 -50%;display:grid;gap:7px;z-index:9}
  #dots i{width:6px;height:6px;border-radius:9px;background:#fff6;transition:height .3s}#dots i.on{height:22px;background:#fff}
  @media (prefers-reduced-motion:reduce){#story{height:auto}#stage{position:static}#stage .sc:not(:first-child),#dots{display:none}}`;
  document.head.append(css);
  const story = document.createElement('div'); story.id = 'story';
  story.innerHTML = '<div id="stage">' + S.map(([t, s, c, sky, a], i) =>
    `<div class="sc" style="--a:${a}"><div class="bg" style="background-image:url(/art/${i + 1}.jpg),radial-gradient(circle at 50% 30%,#fff3,transparent 45%),linear-gradient(${sky})"></div><div class="arch"></div><div class="coin">${c}</div>` +
    [[8, 20, 1], [72, 12, 1.6], [78, 52, .8], [4, 56, 1.3]].map(([x, y, d]) => `<div class="fl" data-d="${d}" style="left:${x}%;top:${y}%"></div>`).join('') +
    `<h2>${t}</h2><p>${s}</p></div>`).join('') + '<div id="dots">' + '<i></i>'.repeat(S.length) + '</div></div>';
  host.prepend(story);
  const stage = story.firstChild, sc = [...stage.querySelectorAll('.sc')], dots = [...stage.querySelectorAll('#dots i')];
  const still = matchMedia('(prefers-reduced-motion:reduce)');
  const clamp = v => Math.max(0, Math.min(1, v));
  let queued = false;
  function paint() {
    queued = false;
    if (still.matches || !host.classList.contains('on')) return;
    const run = story.offsetHeight - stage.offsetHeight;
    const p = clamp((main.getBoundingClientRect().top - story.getBoundingClientRect().top) / (run || 1)) * (S.length - 1);
    sc.forEach((el, i) => {
      const k = p - i;                       // -1 = กำลังเข้า, 0 = เต็มจอ, 1 = ออกแล้ว
      el.style.visibility = k > -1 && k < 1 ? 'visible' : 'hidden';
      if (k <= -1 || k >= 1) return;
      el.style.clipPath = `circle(${clamp(1 + Math.min(k, 0) * 1.15) * 150}% at 50% 80%)`;  // ฉากใหม่เปิดเป็นวงกลม
      const q = n => el.querySelector(n).style;
      q('.bg').transform = `scale(${1 + (k + 1) * .1})`;
      q('.arch').transform = `scale(${1 + Math.max(0, k) * 4 + k * .2})`;              // ซูมทะลุซุ้มประตู
      q('.coin').transform = `translateY(${-k * 120}px) rotateY(${k * 200}deg)`;
      q('h2').transform = `translateX(${-k * 60}px) scale(${1 + k * .25})`;
      el.querySelectorAll('.fl').forEach(f => { const d = +f.dataset.d; f.style.transform = `translateY(${-k * 220 * d}px) rotate(${k * 40 * d + (d - 1) * 14}deg)`; });
    });
    dots.forEach((d, i) => d.classList.toggle('on', i === Math.round(p)));
  }
  const ask = () => { if (!queued) { queued = true; requestAnimationFrame(paint); } };
  main.addEventListener('scroll', ask, { passive: true });
  addEventListener('resize', ask);
  new MutationObserver(ask).observe(host, { attributes: true, attributeFilter: ['class'] });
  ask();
})();
