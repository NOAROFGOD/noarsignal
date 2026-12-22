/* Dashboard (Overview) hero: "Halden Peaks" scroll-driven elevator ride. Replaces the old 4-scene story.
 * The stage is sticky inside #main; scroll position -> 10 s timeline -> stills + scroll-scrubbed flight clips + UI. */
(() => {
  const host = document.getElementById('v-overview'), main = document.getElementById('main');
  if (!host || !main) return;
  const CDN = 'https://d8j0ntlcm91z4.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/';
  const IMG = ['hf_20261213_152412_901ef06a-c597-4535-8085-8ac8a08beb68.png', 'hf_20261213_152503_26bcfbd7-42a8-4f87-86dd-382db13582c7.png', 'hf_20261213_152602_97a67783-cae7-4c36-b3ae-458e4c6949a0.png', 'hf_20261213_152505_d2b56638-548d-4a55-8c4b-aac2d9bdf57e.png', 'hf_20261213_155001_c4056915-14ea-4636-9e7e-05c4fbf296a9.png', 'hf_20261213_152652_cbe78d90-364b-4c1e-869a-817819435823.png', 'hf_20261213_152510_24a549a4-c8ef-4000-88b8-059e24f5d0ed.png'];
  const CLIP = ['hf_20261213_161927_b2a810dd-1463-4edd-bed7-b5499cc5327b.mp4', 'hf_20261213_161930_d5746f74-e791-4735-910d-44fa2992512e.mp4', 'hf_20261213_161933_f4aacb64-d042-490f-bf60-94f1864eed2a.mp4', 'hf_20261213_161937_40a0f2b6-9401-430f-86c1-5dffd58d9c66.mp4', 'hf_20261213_161940_0dd76633-2a94-49d9-abfc-fe0b5823d9f6.mp4'];
  const imgUrl = f => 'https://images.higgs.ai/?default=1&output=webp&url=' + encodeURIComponent(CDN + f) + '&w=2400&q=85';
  const IMG_AR = 2688 / 1520, T_END = 10;
  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const ease = x => x < .5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2;
  const reduce = matchMedia('(prefers-reduced-motion:reduce)').matches;

  /* ---------- fonts + css ---------- */
  for (const h of ['https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400..900&display=swap', 'https://fonts.googleapis.com/css2?family=Montserrat:wght@100..900&display=swap']) {
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = h; document.head.append(l);
  }
  const CSS = `
#hp{--lav:#b9acd8;--ink:#1f2f5c;--serif:"Playfair Display",Georgia,serif;--sans:"Montserrat",system-ui,sans-serif;position:relative;height:1040vh;margin-bottom:18px}
#hp *{box-sizing:border-box;margin:0;padding:0}
#hp a{color:inherit;text-decoration:none}#hp button{font:inherit;color:inherit;background:none;border:0;cursor:pointer}
#hs{position:fixed;inset:0;z-index:45;overflow:hidden;background:#24396b;transition:opacity .4s,visibility 0s;color:#fff;font-family:var(--sans);-webkit-font-smoothing:antialiased}
#hs.off{opacity:0;visibility:hidden;pointer-events:none;transition:opacity .4s,visibility 0s .4s}
.layer{position:absolute;left:0;top:0;width:100%;height:100%;opacity:0;will-change:transform,opacity;transform-origin:50% 50%}
.layer img{position:absolute;left:50%;top:50%;width:var(--iw);height:var(--ih);transform:translate(-50%,-50%);display:block;max-width:none}
#hFl{position:absolute;inset:0;width:100%;height:100%;opacity:0;pointer-events:none}
#hSh{position:absolute;inset:0;pointer-events:none;background:linear-gradient(180deg,rgba(20,32,66,.45) 0%,rgba(20,32,66,0) 26%,rgba(20,32,66,0) 74%,rgba(20,32,66,.5) 100%)}
#hTr{position:absolute;width:3u;margin-left:-1.5u;border-radius:9px;transform-origin:50% 100%;opacity:0;pointer-events:none;background:linear-gradient(0deg,rgba(255,226,180,.25),#fff6e6 70%,#fff);box-shadow:0 0 10u rgba(255,214,150,.9),0 0 26u rgba(255,196,120,.55)}
#hUi{position:absolute;inset:0;pointer-events:none;z-index:5}#hUi a,#hUi button{pointer-events:auto}#hUi>*{position:absolute}
.ld{opacity:0}.ready .ld{opacity:1}
#hSkip{left:50%;top:10u;transform:translateX(-50%);padding:6u 14u;border:1px solid rgba(255,255,255,.5);border-radius:99px;background:rgba(22,32,66,.45);backdrop-filter:blur(6px);font-size:11u;letter-spacing:.12em;font-weight:500;white-space:nowrap;z-index:2}
.util{top:10u;left:64u;right:56u;display:flex;justify-content:space-between;align-items:center;font-size:11u;letter-spacing:.28em;font-weight:500;text-transform:uppercase}
.ic{display:flex;align-items:center;gap:26u;letter-spacing:.06em}.ic svg{width:17u;height:17u;fill:none;stroke:#fff;stroke-width:1.6}
.lang{display:flex;align-items:center;gap:6u;font-weight:600}.lang svg:last-child{width:10u;height:10u}
.mainnav{top:36u;left:64u;right:56u;height:56u;display:flex;align-items:center}
.hb b{font:400 40u/1 var(--serif);letter-spacing:.01em}
.links{position:absolute;left:410u;display:flex;gap:41u;font-size:16u;font-weight:500}
.links a{padding-bottom:8u;position:relative}.links a.on::after{content:"";position:absolute;left:0;right:0;bottom:0;height:2u;background:var(--lav)}
.book{position:absolute;right:66u;top:4u;width:212u;height:47u;display:flex;align-items:center;justify-content:center;padding-left:.24em;background:var(--lav);color:var(--ink)!important;font-size:14u;letter-spacing:.24em;font-weight:600}
.burger{position:absolute;right:0;top:14u;width:30u;height:26u;display:flex;flex-direction:column;justify-content:space-between}.burger i{display:block;height:2u;background:#fff}
.hh{left:62u;top:128u}.eyebrow{font:400 28u/1.1 var(--serif)}
.h1{font:400 95u/.98 var(--serif);letter-spacing:.005em;margin-top:4u;white-space:nowrap}
.dots{left:22u;top:302u;display:flex;flex-direction:column;gap:19u}.dots i{width:10u;height:10u;border-radius:50%;background:rgba(232,231,238,.55)}.dots i.on{background:#fff}
.explore,.fcta a{display:flex;align-items:center;justify-content:center;white-space:nowrap}
.explore{right:124u;bottom:22u;width:232u;height:48u;border:1.5px solid rgba(255,255,255,.85);font-size:13u;letter-spacing:.2em;font-weight:500;padding-left:.24em}
.round{right:55u;bottom:18u;width:54u;height:54u;border-radius:50%;background:var(--lav);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:5u;box-shadow:0 0 18u rgba(185,172,216,.45)}.round i{display:block;width:18u;height:2u;border-radius:2px;background:var(--ink)}
.rail{right:72u;top:158u;height:520u;width:0}
.rail .top{position:absolute;top:0;left:0;transform:translateX(-50%);font-size:17u;font-weight:600;letter-spacing:.04em}
.rail .line{position:absolute;top:30u;bottom:0;left:-.75px;width:1.5px;background:rgba(255,255,255,.8)}
.rail .word{position:absolute;left:0;top:178u;transform:translate(-50%,-50%) rotate(-90deg);font-size:14u;font-weight:600;letter-spacing:.2em;padding:0 8u;white-space:nowrap}
.rail .rd{position:absolute;left:0;top:267u;width:16u;height:16u;margin:-8u 0 0 -8u;border-radius:50%;background:#fff;box-shadow:0 0 0 4u rgba(185,172,216,.55),0 0 16u rgba(255,255,255,.8)}
.lab{position:absolute;right:26u;top:267u;transform:translateY(-50%);height:24u;min-width:120u;overflow:hidden;text-align:right}
.lab span{position:absolute;right:0;top:0;font-size:19u;font-weight:600;line-height:24u;white-space:nowrap;transition:transform .45s cubic-bezier(.2,.8,.2,1),opacity .45s}
.lab span.sml{font-size:12u;letter-spacing:.2em}
.stat{position:absolute;right:24u;top:330u;text-align:right;font:400 22u var(--serif);opacity:0;transform:translateX(10u);transition:opacity .5s,transform .5s;white-space:nowrap}
.stat small{display:block;font:500 10u var(--sans);letter-spacing:.24em;margin-top:3u}.stat.show{opacity:1;transform:none}
.counter{left:64u;bottom:16u;line-height:1}
.cs{position:relative;font-size:14u;letter-spacing:.2em;font-weight:500;height:17u;overflow:hidden;min-width:200u}
.cs span{position:absolute;left:0;top:0;white-space:nowrap}
.hbig{font:400 16px var(--sans);letter-spacing:0;display:flex;align-items:flex-end;gap:12u;height:0;overflow:hidden;opacity:0;transition:height .55s cubic-bezier(.2,.8,.2,1),opacity .45s,margin .55s}
.big-on .hbig{height:42u;opacity:1;margin-top:8u}
.bigword{font-size:34u;font-weight:300;letter-spacing:.06em;line-height:42u;white-space:nowrap}
.num{position:relative;font-size:40u;font-weight:400;width:62u;height:42u;overflow:hidden}.num span{position:absolute;left:0;bottom:0;line-height:42u}
.cs span,.num span{transition:transform .28s cubic-bezier(.2,.8,.2,1),opacity .28s}
.info{right:130u;bottom:36u;display:flex;align-items:center;gap:10u;font-size:12u;letter-spacing:.22em;font-weight:600;opacity:0;transition:opacity .5s;white-space:nowrap}
.info svg{width:10u;height:14u;fill:none;stroke:#fff;stroke-width:2}.info.show{opacity:1}
.dashes{left:50%;transform:translateX(-50%);bottom:40u;display:flex;align-items:center;gap:8u;opacity:0;transition:opacity .5s}.dashes.show{opacity:1}
.dashes i{display:block;width:26u;height:2px;background:rgba(255,255,255,.35);transition:background .4s,width .4s}.dashes i.on{background:#fff;width:40u}
.resi{left:50%;transform:translateX(-50%);bottom:66u;font-size:12u;letter-spacing:.24em;font-weight:600;white-space:nowrap;opacity:0;transition:opacity .5s}.resi.show{opacity:1}
.tl{left:330u;right:400u;bottom:30u;height:30u;opacity:0;transition:opacity .5s}.tl.show{opacity:1}
.tl .ln{position:absolute;left:0;right:0;top:9u;height:1px;background:rgba(255,255,255,.55)}
.tk{position:absolute;top:5u;width:1px;height:9u;background:rgba(255,255,255,.7)}
.tt{position:absolute;top:12u;left:50%;transform:translateX(-50%);font-size:10u;letter-spacing:.1em;opacity:.8;white-space:nowrap}
#hScrub{position:absolute;top:9.5u;width:10u;height:10u;margin:-5u 0 0 -5u;border-radius:50%;background:var(--lav);box-shadow:0 0 10u rgba(185,172,216,.9)}
#hNow{position:absolute;bottom:22u;transform:translateX(-50%);font-size:11u;letter-spacing:.14em;font-weight:600;white-space:nowrap}
.tag{display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-100%);opacity:0;transition:opacity .45s;pointer-events:none;white-space:nowrap}.tag.show{opacity:1}
.tag span{background:rgba(22,32,66,.55);backdrop-filter:blur(6px);border:1px solid rgba(255,255,255,.35);padding:6u 11u;font-size:11u;letter-spacing:.2em;font-weight:600;transform:translateY(8u) scale(.92);transition:transform .5s cubic-bezier(.2,.9,.25,1.25)}.tag.show span{transform:none}
.tag i{display:block;width:1px;height:0;background:rgba(255,255,255,.8);transition:height .45s .1s cubic-bezier(.2,.8,.2,1)}.tag.show i{height:44u}
.tag b{display:block;width:7u;height:7u;border-radius:50%;background:#fff;box-shadow:0 0 8u rgba(255,255,255,.9);transform:scale(0);transition:transform .35s .3s}.tag.show b{transform:none}
.fin{left:62u;top:128u;pointer-events:none}.fin .h1{white-space:normal;line-height:1}
.fin p{font-size:15u;margin-top:16u;color:rgba(255,255,255,.9);max-width:460u;line-height:1.55}
.pv{display:inline-block;margin-top:14u;font-size:12u;letter-spacing:.24em;font-weight:600;border-bottom:1px solid rgba(255,255,255,.6);padding-bottom:5u}
.fcta{right:124u;bottom:22u;display:flex;gap:12u;pointer-events:none}
.fcta a{height:48u;padding:0 26u;font-size:13u;letter-spacing:.22em;font-weight:600}.fcta .solid{background:var(--lav);color:var(--ink)}.fcta .ghost{border:1.5px solid rgba(255,255,255,.85)}
.fx{opacity:0;filter:blur(10px);transform:translateY(26u);transition:opacity .7s cubic-bezier(.2,.8,.2,1),filter .7s cubic-bezier(.2,.8,.2,1),transform .7s cubic-bezier(.2,.8,.2,1)}
.fin>:nth-child(2){transition-delay:.08s}.fin>:nth-child(3){transition-delay:.16s}.fin>:nth-child(4){transition-delay:.24s}.fcta{transition-delay:.32s}
#hp .fin a,#hp .fcta a{pointer-events:none}
.fin-on .fx{opacity:1;filter:none;transform:none}.fin-on .fin a,.fin-on .fcta a{pointer-events:auto}
@media (prefers-reduced-motion:reduce){#hp *{transition:none!important}}
/*CP*/
.util,.links,.dots{display:none}
.mainnav{top:18m;left:20m;right:20m;height:44m}.hb b{font-size:21m}
.book{right:42m;top:7m;width:auto;height:32m;padding:0 10m;font-size:9m;letter-spacing:.14em;white-space:nowrap}
.burger{top:11m;width:24m;height:20m}
.hh,.fin{left:20m;right:20m;top:92m}.eyebrow{font-size:19m}.h1{font-size:46m;white-space:normal;line-height:1.02}
.fin p{font-size:13m;max-width:none;margin-top:10m}.pv{font-size:11m}
.explore{left:20m;right:auto;top:232m;bottom:auto;width:214m;height:42m;font-size:11m}
.round{right:20m;bottom:20m;width:46m;height:46m;gap:4m}.round i{width:16m}
.rail{right:24m;bottom:150m;top:auto;height:300m}.rail .top{font-size:13m}.rail .line{top:22m}.rail .word{top:100m;font-size:11m}
.rail .rd{top:180m;width:12m;height:12m;margin:-6m 0 0 -6m}
.lab{top:180m;right:18m;height:20m}.lab span{font-size:14m;line-height:20m}.lab span.sml{font-size:10m}
.stat{top:220m;font-size:17m}.stat small{font-size:9m}
.counter{left:20m;bottom:20m}.cs{font-size:11m;height:14m}.big-on .hbig{height:32m;margin-top:6m}.bigword{font-size:24m;line-height:32m}.num{font-size:30m;width:46m;height:32m}.num span{line-height:32m}
.info{right:20m;bottom:80m;font-size:10m;gap:6m}.info svg{width:8m;height:11m}
.dashes{bottom:132m}.dashes i{width:18m}.dashes i.on{width:28m}
.tag span{font-size:9m;padding:5m 8m}.tag.show i{height:30m}.tag b{width:6m;height:6m}
.resi{bottom:188m;font-size:10m}
.tl{left:20m;right:20m;bottom:116m}.tt{font-size:9m}#hNow{font-size:10m}
.fcta{left:20m;right:auto;top:330m;bottom:auto;flex-wrap:wrap}.fcta a{height:40m;padding:0 14m;font-size:10m}
#hTr{width:3m;margin-left:-1.5m}
/*END*/`.replace(/(-?[\d.]+)u\b/g, 'calc($1*var(--u))').replace(/(-?[\d.]+)m(?![\w%])/g, 'calc($1*var(--m))');

  const scope = (css, pre) => css.replace(/(^|\})\s*([^{}@][^{}]*)\{/g, (m, a, sel) => a + sel.split(',').map(x => { x = x.trim(); return /^#h/.test(x) ? (pre && !x.startsWith('#hp') ? pre + x : x) : (pre || '#hp ') + x; }).join(',') + '{');
  const sc = CSS.split('/*CP*/'), cpPart = sc[1].split('/*END*/')[0];
  const CSS2 = scope(sc[0], '#hp ').replace(/#hp #hp/g, '#hp') + scope(cpPart, '#hp.cp ');
  const st = document.createElement('style'); st.textContent = CSS2; document.head.append(st);

  /* ---------- dom ---------- */
  const TAGS = [['PRIVATE ARRIVAL', 1, .305, .70, 2.15, 2.62], ['24/7 SKI VALET', 1, .74, .66, 2.25, 2.62], ['FIRESIDE BAR', 2, .14, .62, 3.72, 4.32], ['CONCIERGE', 2, .50, .62, 3.86, 4.32], ['RESIDENTS’ LOUNGE', 2, .85, .70, 4.0, 4.32], ['32 · RESIDENCE', 3, .55, .42, 5.8, 6.45], ['PANORAMIC RESIDENCE', 4, .55, .40, 7.52, 8.0], ['INFINITY POOL', 5, .38, .80, 8.72, 9.02], ['PRIVATE DINING', 5, .84, .62, 8.8, 9.02]];
  const ch = '<svg viewBox="0 0 10 14"><path d="M8 1L2 7l6 6"/></svg>';
  const root = document.createElement('div'); root.id = 'hp';
  root.innerHTML = `<div id="hs"><div id="hLayers">${IMG.map((f, k) => `<div class="layer" data-k="${k}"><img alt="" ${k ? 'loading="lazy"' : ''} src="${imgUrl(f)}"></div>`).join('')}</div><canvas id="hFl"></canvas><div id="hTr"></div><div id="hSh"></div>
<div id="hUi">
<button id="hSkip" type="button">ข้ามไป Dashboard ›</button>
<div class="util ld" id="hUtil"><span>Luxury Alpine Living</span><span class="ic"><svg viewBox="0 0 20 20"><circle cx="8.5" cy="8.5" r="6"/><path d="M13 13l5 5"/></svg><svg viewBox="0 0 20 20"><circle cx="10" cy="6.5" r="3.5"/><path d="M3 18c1-4 4-6 7-6s6 2 7 6"/></svg><span class="lang"><svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="8"/><path d="M2 10h16M10 2c3 3 3 13 0 16M10 2c-3 3-3 13 0 16"/></svg>EN<svg viewBox="0 0 20 20"><path d="M4 7l6 6 6-6"/></svg></span></span></div>
<div class="mainnav ld" id="hNav"><a class="hb" href="#"><b>HALDEN PEAKS</b></a><div class="links"><a class="on" href="#">Chalets</a><a href="#">Amenities</a><a href="#">Architecture</a><a href="#">Location</a><a href="#">Gallery</a></div><a class="book" href="#">BOOK A VIEWING</a><button class="burger" aria-label="Menu"><i></i><i></i><i></i></button></div>
<div class="hh" id="hHero"><div id="hHeroIn" class="ld"><div class="eyebrow">Upper Valley</div><h1 class="h1">LIVE ABOVE THE PINES.</h1></div></div>
<div class="dots" id="hDots"><i></i><i class="on"></i><i></i></div><a class="explore" id="hExp" href="#">EXPLORE THE CHALETS</a>
<div class="rail ld" id="hRail"><div class="top">02</div><div class="line"></div><div class="word">ALTITUDE</div><div class="rd"></div><div class="lab" id="hLab"></div><div class="stat" id="hStat">245 m²<small>INTERIOR</small></div></div>
<div class="counter ld" id="hCnt"><div class="cs" id="hSm"></div><div class="hbig"><span class="bigword" id="hWord">GROUND FLOOR</span><span class="num" id="hNum"></span></div></div>
<div class="info" id="hInfo">${ch}<span id="hInfoT"></span></div><div class="dashes" id="hDash"><i></i><i></i><i></i><i></i><i></i></div>
<div class="resi" id="hResi">THREE-BEDROOM RESIDENCE</div>
<div class="tl" id="hTl"><div class="ln"></div>${['16:00', '17:30', '19:00', '20:30'].map((t, i) => `<div class="tk" style="left:${i * 33.3333}%"><span class="tt">${t}</span></div>`).join('')}<div id="hScrub"></div><div id="hNow"></div></div>
${TAGS.map(t => `<div class="tag"><span>${t[0]}</span><i></i><b></b></div>`).join('')}
<div id="hFin"><div class="fin"><div class="eyebrow fx">Summit Level</div><h2 class="h1 fx">WAKE ABOVE<br>THE CLOUDS.</h2><p class="fx">Forty-eight floors of timber, glass and alpine light.</p><a class="pv fx" href="#">BOOK A PRIVATE VIEWING</a></div><div class="fcta fx"><a class="solid" href="#">EXPLORE THE CHALETS</a><a class="ghost" href="#">VIRTUAL TOUR</a></div></div>
<a class="round ld" id="hRound" href="#" aria-label="Floor plans"><i></i><i></i><i></i></a>
</div></div>`;
  host.prepend(root);
  root.addEventListener('click', e => { if (e.target.closest('a')) e.preventDefault(); });
  const $ = s => root.querySelector(s), hs = $('#hs'), cv = $('#hFl'), cx = cv.getContext('2d'), tr = $('#hTr');
  $('#hSkip').onclick = () => {
    const run = root.offsetHeight - main.clientHeight, y = main.getBoundingClientRect().top - root.getBoundingClientRect().top;
    main.scrollTo({ top: main.scrollTop + (run - y) + 2, behavior: 'instant' });
  };
  const layers = [...root.querySelectorAll('.layer')], tags = [...root.querySelectorAll('.tag')];
  const dashes = [...root.querySelectorAll('#hDash i')];

  /* ---------- rolling slots ---------- */
  function roller(el) {
    let cur = null;
    return (txt, dir, small) => {
      if (txt === cur) return; cur = txt;
      const old = el.querySelector('span:not(.out)'), s = document.createElement('span');
      s.textContent = txt; if (small) s.className = 'sml';
      if (old) { s.style.transform = `translateY(${dir * 100}%)`; s.style.opacity = 0; }
      el.append(s);
      if (old) { requestAnimationFrame(() => requestAnimationFrame(() => { s.style.transform = 'none'; s.style.opacity = 1; })); old.classList.add('out'); old.style.transform = `translateY(${-dir * 100}%)`; old.style.opacity = 0; setTimeout(() => old.remove(), 320); }
    };
  }
  const rSm = roller($('#hSm')), rNum = roller($('#hNum')), rLab = roller($('#hLab'));

  /* ---------- state + layout ---------- */
  let W = 0, H = 0, iw = 0, ih = 0, cur = 0, target = 0, lastT = 0, introAt = 0, ready = false, flightOn = false, lvPrev = null, cp = false, until = 0;
  const LV = [];
  function resize() {
    W = hs.clientWidth; H = hs.clientHeight; if (!W || !H) return;
    if (W / H > IMG_AR) { iw = Math.ceil(W); ih = Math.ceil(W / IMG_AR); } else { ih = Math.ceil(H); iw = Math.ceil(H * IMG_AR); }
    hs.style.setProperty('--iw', iw + 'px'); hs.style.setProperty('--ih', ih + 'px');
    root.style.setProperty('--u', Math.min(W / 1440, H / 900) + 'px'); root.style.setProperty('--m', Math.min(W / 390, H / 760) + 'px');
    cp = matchMedia('(max-width:820px), (orientation:portrait) and (max-width:1024px)').matches; root.classList.toggle('cp', cp);
    const d = Math.min(devicePixelRatio || 1, 2); cv.width = Math.round(W * d); cv.height = Math.round(H * d); lastDrawn = null; kick();
  }
  const readTarget = () => {
    const run = root.offsetHeight - main.clientHeight;
    const y = main.getBoundingClientRect().top - root.getBoundingClientRect().top;
    target = clamp(y / (run || 1) / 0.96) * T_END;
    const off = y >= run - 1; if (off !== hs.classList.contains('off')) hs.classList.toggle('off', off);
  };

  /* ---------- stills ---------- */
  const KEYS = [
    [[0, 1, 1, 0, 0], [1.2, 1, 1, 0, 0], [1.8, 1, 1.38, 0, -.19], [2.05, 0, 1.5, 0, -.25]],
    [[1.7, 0, 1.22, 0, .1], [2.05, 1, 1.1, 0, -.02], [2.6, 1, 1.3, 0, -.066], [3.2, 1, 1.8, 0, -.40], [3.45, 0, 2.1, 0, -.46]],
    [[3.15, 0, 1, 0, 0], [3.45, 1, 1.03, 0, 0], [4.3, 1, 1.12, 0, 0], [4.68, 0, 1.45, 0, .22]],
    [[4.45, 0, 1.4, 0, -.2], [4.78, 1, 1.3, 0, -.15], [5.9, 1, 1.04, 0, 0], [6.6, 1, 1.08, 0, 0], [7.0, 0, 1.12, 0, 0]],
    [[6.45, 0, 1.06, 0, 0], [7.0, 1, 1.08, 0, 0], [8.0, 1, 1.14, 0, 0], [8.5, 0, 1.45, 0, .22]],
    [[8.2, 0, 1.45, 0, -.22], [8.55, 1, 1.25, 0, -.12], [9.0, 1, 1.05, 0, 0], [9.3, 0, 1.06, 0, 0]],
    [[9.0, 0, 1.1, 0, 0], [9.3, 1, 1.05, 0, 0], [10, 1, 1, 0, 0]]];
  function layerVals(k, t) {
    const K = KEYS[k], L = K[K.length - 1]; let v;
    if (t < K[0][0]) v = [0, K[0][1], K[0][2], K[0][3], K[0][4]].slice(0);
    else if (t >= L[0]) v = [0, L[0] === T_END ? L[1] : 0, L[2], L[3], L[4]];
    else {
      let i = 0; while (K[i + 1][0] <= t) i++;
      const a = K[i], b = K[i + 1], x = ease((t - a[0]) / (b[0] - a[0]));
      v = [0, ...[1, 2, 3, 4].map(j => a[j] + (b[j] - a[j]) * x)];
    }
    if (t < K[0][0]) v[1] = K[0][0] === 0 ? K[0][1] : 0;
    let [, o, sc, px, py] = v;
    if (k === 6 && iw * sc > W * 1.3) px += (.5 - (W / H < .6 ? .7 : .645)) * iw * sc / W;
    const mx = Math.max(0, (iw * sc - W) / 2 / W), my = Math.max(0, (ih * sc - H) / 2 / H);
    return { o, sc, px: clamp(px, -mx, mx), py: clamp(py, -my, my) };
  }
  const LVS = [];
  function renderStills(t) {
    layers.forEach((el, k) => {
      const v = LVS[k] = layerVals(k, t);
      el.style.opacity = v.o; el.style.visibility = v.o <= .001 ? 'hidden' : 'visible';
      el.style.transform = `translate(${v.px * W}px,${v.py * H}px) scale(${v.sc})`;
    });
  }

  /* ---------- flight clips: worker decode -> jpeg cache -> scrubbed canvas ---------- */
  const SP = [[1.2, 2.3], [2.45, 3.7], [4.3, 5.75], [6.45, 7.5], [8.0, 8.7]];
  const N = [106, 106, 106, 106, 106], blobs = CLIP.map(() => []), lru = new Map(), pend = new Set();
  let inflight = 0, lastBmp = null, lastDrawn = null, loading = false;
  function workerMain() {   // demux + decode; decoded bitmaps go to the page, which hands them to the JPEG encoder workers
    let loaded = false, fl = 0, posted = 0, idx = 0;
    self.onmessage = async e => {
      if (e.data.ack) { fl--; return; }
      const { url, c } = e.data; fl = posted = idx = 0;
      try {
        if (!loaded) { importScripts('https://unpkg.com/mp4box@0.5.2/dist/mp4box.all.min.js'); loaded = true; }
        const buf = await (await fetch(url, { mode: 'cors' })).arrayBuffer(); buf.fileStart = 0; const q = [];
        const dec = new VideoDecoder({
          output: f => { fl++; const i = idx++; createImageBitmap(f).then(bm => { f.close(); postMessage({ c, i, bm }, [bm]); posted++; }); },
          error: er => postMessage({ c, err: String(er) })
        });
        const mp = MP4Box.createFile();
        mp.onError = er => postMessage({ c, err: String(er) });
        mp.onReady = info => {
          const t = info.videoTracks[0], d = mp.getTrackById(t.id).mdia.minf.stbl.stsd.entries[0], bx = d.avcC || d.hvcC;
          const ds = new DataStream(undefined, 0, DataStream.BIG_ENDIAN); bx.write(ds);
          dec.configure({ codec: t.codec, codedWidth: t.video.width, codedHeight: t.video.height, description: new Uint8Array(ds.buffer, 8) });
          postMessage({ c, n: t.nb_samples }); mp.setExtractionOptions(t.id, null, { nbSamples: 100000 }); mp.start();
        };
        mp.onSamples = (id, u, ss) => { for (const s of ss) q.push(new EncodedVideoChunk({ type: s.is_sync ? 'key' : 'delta', timestamp: 1e6 * s.cts / s.timescale, duration: 1e6 * s.duration / s.timescale, data: s.data })); };
        mp.appendBuffer(buf); mp.flush();
        while (q.length) { if (dec.decodeQueueSize >= 6 || fl >= 16) { await new Promise(r => setTimeout(r, 6)); continue; } dec.decode(q.shift()); }
        await dec.flush(); while (posted < idx) await new Promise(r => setTimeout(r, 10));
        postMessage({ c, done: 1 });
      } catch (er) { postMessage({ c, err: String(er) }); }
    };
  }
  function encMain() {      // JPEG encoder: draw the bitmap at the cache size, post a jpeg blob
    self.onmessage = async e => {
      const { c, i, bm, w, h } = e.data, oc = new OffscreenCanvas(w, h);
      oc.getContext('2d').drawImage(bm, 0, 0, w, h); bm.close();
      postMessage({ c, i, b: await oc.convertToBlob({ type: 'image/jpeg', quality: .88 }) });
    };
  }
  function startLoad() {
    if (loading) return; loading = true;
    if (!window.VideoDecoder || !window.OffscreenCanvas || !window.Worker) return;   // stills only
    const small = Math.min(innerWidth, innerHeight) < 820, size = small ? [1280, 720] : [1600, 900];
    const mk = fn => { const u = URL.createObjectURL(new Blob(['(' + fn + ')()'])); return [new Worker(u), u]; };
    const ws = [], encs = [0, 1, 2].map(() => mk(encMain)[0]); let rr = 0;
    encs.forEach(en => en.onmessage = e => { blobs[e.data.c][e.data.i] = e.data.b; if (ws[e.data.c]) ws[e.data.c].postMessage({ ack: 1 }); kick(); });
    let next = 0, running = 0;
    const pump = () => {
      while (running < 2 && next < CLIP.length) {
        const c = next++; running++; const [w, url] = mk(workerMain); ws[c] = w;
        w.onmessage = e => {
          const m = e.data;
          if (m.bm) encs[rr++ % 3].postMessage({ c: m.c, i: m.i, bm: m.bm, w: size[0], h: size[1] }, [m.bm]);
          else if (m.n) N[m.c] = m.n;
          else if (m.done || m.err) { if (m.err) console.warn('clip', m.c, m.err); w.terminate(); URL.revokeObjectURL(url); ws[c] = null; running--; pump(); }
        };
        w.postMessage({ url: CDN + CLIP[c], c });
      }
    };
    pump();
  }
  function frameFor(t) {
    if (t < SP[0][0]) return null;
    let c = 0; for (let i = 0; i < SP.length; i++) if (t >= SP[i][0]) c = i;
    return [c, Math.round(clamp((t - SP[c][0]) / (SP[c][1] - SP[c][0])) * (N[c] - 1))];
  }
  function req(c, i) {
    const key = c * 1000 + i;
    if (i < 0 || i >= N[c] || lru.has(key) || pend.has(key) || !blobs[c][i] || inflight >= 6) return;
    pend.add(key); inflight++;
    createImageBitmap(blobs[c][i]).then(b => {
      lru.set(key, b); const lim = Math.min(innerWidth, innerHeight) < 820 ? 40 : 70;
      while (lru.size > lim) { const [k0, v] = lru.entries().next().value; lru.delete(k0); if (v !== lastBmp) v.close(); }
    }).catch(() => { }).finally(() => { pend.delete(key); inflight--; kick(); });
  }
  function want(c, f, g) {
    const L = [];
    if (g[0] === c) { const d = g[1] >= f ? 1 : -1; for (let i = f, e = g[1] + d * 12; d > 0 ? i <= e : i >= e; i += d) L.push([c, i]); }
    else {
      const d = g[0] > c ? 1 : -1; for (let i = f; i >= 0 && i < N[c]; i += d) L.push([c, i]);
      for (let j = 0; j < 8; j++) L.push([g[0], d > 0 ? j : N[g[0]] - 1 - j]);
    }
    for (const [cc, i] of L) req(cc, i);
  }
  function drawFlight(t) {
    const o = t < 1.2 ? 0 : t <= 9 ? 1 : clamp(1 - (t - 9) / .3);
    cv.style.opacity = o; flightOn = o === 1; if (o === 0) return;
    const [c, f] = frameFor(t), g = frameFor(target) || [c, f];
    want(c, f, g);
    let b = lru.get(c * 1000 + f);
    if (b) { lru.delete(c * 1000 + f); lru.set(c * 1000 + f, b); }
    else for (let d = 1; d <= 5 && !b; d++) b = lru.get(c * 1000 + f - d) || lru.get(c * 1000 + f + d);
    b = b || lastBmp; if (!b || b === lastDrawn) return;
    const s = Math.max(cv.width / b.width, cv.height / b.height);
    cx.drawImage(b, (cv.width - b.width * s) / 2, (cv.height - b.height * s) / 2, b.width * s, b.height * s);
    lastBmp = lastDrawn = b;
  }

  /* ---------- ui ---------- */
  const tg = (el, c, on) => el.classList.toggle(c, !!on);
  const lvl = t => {
    if (t < 4.35) return null;
    if (t >= 6.45) return Math.min(48, 32 + Math.floor((t - 6.45) / 1.05 * 16));
    let v = 1; for (const [a, n] of [[4.35, 1], [4.6, 2], [4.85, 3], [5.0, 8], [5.12, 14], [5.24, 21], [5.36, 27], [5.46, 33], [5.56, 34], [5.66, 36], [5.76, 32]]) if (t >= a) v = n;
    return v;
  };
  function pt(k, u, v) {
    const L = flightOn && k >= 1 && k <= 5 ? { sc: 1, px: 0, py: 0 } : LVS[k];
    const x0 = (W - iw) / 2 + u * iw, y0 = (H - ih) / 2 + v * ih;
    return [W / 2 + (x0 - W / 2) * L.sc + L.px * W, H / 2 + (y0 - H / 2) * L.sc + L.py * H];
  }
  function renderUi(t, now) {
    const dir = t >= lastT ? 1 : -1; lastT = t;
    const hk = clamp((t - 1.2) / .45), ik = introAt ? clamp((now - introAt - 450) / 900) : 0, ie = 1 - (1 - ik) ** 3;
    const hero = $('#hHero').style; hero.opacity = 1 - hk; hero.filter = `blur(${8 * hk}px)`; hero.transform = `translateY(${-30 * hk}px)`;
    for (const e of [$('#hDots'), $('#hExp')]) { e.style.opacity = (1 - hk) * ie; e.style.filter = `blur(${8 * hk}px)`; e.style.transform = `translateY(${-30 * hk + (1 - ie) * 16}px)`; e.style.pointerEvents = hk > .5 ? 'none' : ''; }
    rSm(t < 8.1 ? 'VALLEY LEVEL' : 'SUMMIT LEVEL', dir);
    tg($('#hCnt'), 'big-on', t >= 1.7);
    const lv = lvl(t); $('#hWord').textContent = lv == null ? 'GROUND FLOOR' : 'LEVEL';
    if (lv == null) { if (lvPrev !== null) { rNum('', 1); lvPrev = null; } } else { rNum(String(lv).padStart(2, '0'), lv >= (lvPrev ?? 0) ? 1 : -1); lvPrev = lv; }
    tg($('#hInfo'), 'show', t >= 1.7 && t < 9.25); $('#hInfoT').textContent = t < 5.5 ? '24/7 SKI VALET' : '245 m² · 3 BEDROOMS';
    tg($('#hDash'), 'show', t >= 1.7 && t < 5.55);
    const ad = t < 3.3 ? 0 : t < 4.35 ? 1 : t < 6.6 ? 2 : t < 8.1 ? 3 : 4; dashes.forEach((d, i) => tg(d, 'on', i === ad));
    if (t < 1.7 || t >= 9.25) rLab('01', dir, false);
    else rLab([[3.4, 'ARRIVAL'], [4.35, 'LOUNGE'], [5.6, 'FACADE'], [6.9, 'RESIDENCE'], [8.3, 'PANORAMIC'], [9.25, 'ROOFTOP']].find(a => t < a[0])[1], dir, true);
    tg($('#hStat'), 'show', t >= 4.75 && t < 5.6); tg($('#hResi'), 'show', t >= 5.6 && t < 8.1);
    tg($('#hTl'), 'show', t >= 5.6 && t < 9.25);
    const f = clamp((t - 5.6) / 3.65), mins = 960 + Math.round(f * 270);
    $('#hScrub').style.left = $('#hNow').style.left = f * 100 + '%';
    $('#hNow').textContent = `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')} · ${t < 7 ? 'GOLDEN HOUR' : t < 8.2 ? 'SUNSET' : 'DINING'}`;
    tags.forEach((el, i) => {
      const [, k, u, v, a, b] = TAGS[i]; let [x, y] = pt(k, u, v); const hw = el.offsetWidth / 2 + 8;
      x = clamp(x, hw, Math.max(hw, W - hw)); el.style.left = x + 'px'; el.style.top = y + 'px';
      tg(el, 'show', t >= a && t < b && LVS[k].o > .4);
    });
    tg($('#hFin'), 'fin-on', t >= 9.25);
    const nv = LVS[6];
    if (nv.o > .001) {
      const [x, y0] = pt(6, .7715, .17), [, y1] = pt(6, .7715, .875), tk = clamp((t - 9.5) / .5);
      tr.style.left = x + 'px'; tr.style.top = y0 + 'px'; tr.style.height = Math.max(0, y1 - y0) + 'px';
      tr.style.transform = `scaleY(${ease(tk)})`; tr.style.opacity = Math.min(1, 3 * tk);
    } else tr.style.opacity = 0;
  }

  /* ---------- loop ---------- */
  let raf = 0;
  const active = () => host.classList.contains('on') && !document.hidden && W > 0;
  function frame(now) {
    raf = 0; if (!active()) return;
    readTarget();
    cur = reduce || Math.abs(target - cur) < .0005 ? target : cur + (target - cur) * .085;
    renderStills(cur); drawFlight(cur); renderUi(cur, now);
    if (Math.abs(target - cur) > .0005 || now < until) raf = requestAnimationFrame(frame);
  }
  function kick() { if (!raf && W) { until = Math.max(until, performance.now() + 150); raf = requestAnimationFrame(frame); } }

  /* ---------- load entrance ---------- */
  function intro() {
    if (ready) return; ready = true; root.classList.add('ready'); introAt = performance.now(); until = introAt + 2200;
    if (!reduce) [['#hUtil', 0, -14], ['#hNav', 50, -14], ['#hHeroIn', 180, 28], ['#hRail', 350, 0], ['#hCnt', 550, 16], ['#hRound', 600, 16]].forEach(([s, d, y]) => {
      const a = { opacity: 0, transform: `translateY(${y}px)` }, b = { opacity: 1, transform: 'none' };
      if (Math.abs(y) > 20) { a.filter = 'blur(10px)'; b.filter = 'none'; }
      $(s).animate([a, b], { duration: 1000, delay: d, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' });
    });
    kick();
  }
  const first = layers[0].querySelector('img');
  first.decode ? first.decode().then(intro, intro) : first.addEventListener('load', intro);
  setTimeout(intro, 2500); setTimeout(intro, 4000);

  new ResizeObserver(resize).observe(hs);
  main.addEventListener('scroll', kick, { passive: true });
  document.addEventListener('visibilitychange', kick);
  new MutationObserver(() => { if (host.classList.contains('on')) { resize(); startLoad(); kick(); } }).observe(host, { attributes: true, attributeFilter: ['class'] });
  resize(); if (host.classList.contains('on')) startLoad(); kick();
})();
