/* Dashboard (Overview) intro: two reaching hands drawn live as a black dot-matrix on a canvas (Kindred-style hero),
 * with a short review of what NOAR-AI is. In-flow card inside the normal Dashboard, no fixed overlay. */
(() => {
  const host = document.getElementById('v-overview');
  if (!host) return;
  const SRC = 'https://images.higgs.ai/?default=1&output=webp&url=https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261030_025250_100df7b8-31fd-4614-aa4a-c1b7d5b6b273.png&w=1600&q=85';
  const RECT = [[0, .06, .47, .40], [.53, .06, .47, .40], [0, .55, .47, .40], [.53, .55, .47, .40]]; // LA RA LB RB
  const LOOP = 20, LEVELS = [.26, .52, .78, 1];
  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const smooth = (a, b, x) => { x = clamp((x - a) / (b - a)); return x * x * (3 - 2 * x); };
  const fract = x => x - Math.floor(x), hash = (a, b) => fract(Math.sin(a * 127.1 + b * 311.7) * 43758.5453);
  const mixAt = (t, on, off, d) => smooth(on, on + d, t) * (1 - smooth(off, off + d, t));
  const reduce = matchMedia('(prefers-reduced-motion:reduce)').matches;

  const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&display=swap'; document.head.append(l);
  const css = document.createElement('style');
  css.textContent = `
.kh{position:relative;height:clamp(520px,78vh,720px);min-height:520px;margin-bottom:16px;border-radius:20px;overflow:hidden;background:#f7f7f5;color:#111;font-family:Inter,system-ui,sans-serif;-webkit-font-smoothing:antialiased}
.kh *{box-sizing:border-box;margin:0;padding:0}
.kh canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.kh .kc{position:absolute;left:50%;top:24.5%;transform:translateX(-50%);text-align:center;width:min(92%,720px);z-index:3}
.kh .kt{display:block;font-weight:500;letter-spacing:-.035em;line-height:1.04;font-size:clamp(34px,3.75vw,68px)}
.kh .kt span{display:block;color:#9a9a9a}
.kh .ks{margin:20px auto 0;max-width:380px;color:#7b7b7b;font-size:clamp(13px,1.02vw,15.5px);line-height:1.4}
.kh .kw{display:inline-block;position:relative;margin-top:clamp(30px,3.2vw,48px)}
.kh .kw::before{content:"";position:absolute;left:10%;right:10%;bottom:-6px;height:16px;border-radius:50%;background:linear-gradient(90deg,#ffcf5a,#7dffa8,#5ad7ff,#9b7bff,#ff6fd8,#ffb36b);filter:blur(9px);opacity:.85;transition:.3s}
.kh .kb{position:relative;display:inline-block;background:#111;color:#fff;font-size:13.5px;font-weight:500;padding:11px 20px;border-radius:999px;text-decoration:none;transition:transform .3s}
.kh .kw:hover::before{opacity:1;filter:blur(12px);bottom:-9px}.kh .kw:hover .kb{transform:translateY(-1px)}
.kh .kl{position:absolute;left:0;right:0;bottom:clamp(24px,6vh,52px);display:flex;justify-content:center;flex-wrap:wrap;gap:12px clamp(22px,3.6vw,52px);padding:0 16px;color:#8d8d8d;font-size:clamp(13px,1.1vw,16px);font-weight:500;letter-spacing:-.01em;z-index:3}
.kh .kl span{display:inline-flex;align-items:center;gap:7px}.kh .kl svg{width:17px;height:17px;fill:currentColor}
@media (max-width:760px){.kh .kc{top:20%}.kh .kl{gap:12px 22px;font-size:12.5px}}`;
  document.head.append(css);

  const ICONS = ['M3 15c0-7 5-12 14-12-1 9-6 14-13 13l-1 2-2-1z', 'M10 1l8 4.5v9L10 19l-8-4.5v-9zM10 6l-4 2.3v4.4L10 15l4-2.3V8.3z', 'M1 5q4.5-3 9 0t9 0v3q-4.5 3-9 0t-9 0zm0 7q4.5-3 9 0t9 0v3q-4.5 3-9 0t-9 0z', 'M10 1a9 9 0 110 18 9 9 0 010-18zm0 3a6 6 0 100 12 6 6 0 000-12zm0 3a3 3 0 110 6 3 3 0 010-6z', 'M1 17L7 6l3 5 3-7 6 13z', 'M10 1l9 4-9 4-9-4zm-9 8l9 4 9-4v3l-9 4-9-4zm0 5l9 4 9-4v2l-9 4-9-4z'];
  const FEATS = ['Gold · XAUUSD', 'Bitcoin · BTCUSD', 'Euro · EURUSD', 'Live signals', 'Backtest', 'Market news'];
  const kh = document.createElement('section'); kh.className = 'kh'; kh.setAttribute('aria-label', 'NOAR-AI');
  kh.innerHTML = `<canvas aria-hidden="true"></canvas><div class="kc"><h1 class="kt"><span>Market Signals,</span>Made Simple.</h1><p class="ks">สัญญาณ BUY / SELL ที่ชัดเจนในที่เดียว NOAR-AI ไม่ส่งคำสั่งแทนคุณ ตัดสินใจเองเสมอ</p><div class="kw"><a class="kb" href="#">ดูสัญญาณสด</a></div></div><div class="kl">${FEATS.map((f, i) => `<span><svg viewBox="0 0 20 20" aria-hidden="true"><path d="${ICONS[i]}"/></svg>${f}</span>`).join('')}</div>`;
  host.prepend(kh);
  kh.querySelector('.kb').addEventListener('click', e => { e.preventDefault(); if (typeof go === 'function') go('live'); });

  const cv = kh.querySelector('canvas'), cx = cv.getContext('2d');
  const mk = () => { const c = document.createElement('canvas'); return [c, c.getContext('2d', { willReadFrequently: true })]; };
  const [cA, fA] = mk(), [cB, fB] = mk();
  let tiles = null, W = 0, H = 0, DPR = 1, step = 7, rowStep = 14, cols = 0, rows = 0, R = 3, seeds = null, t0 = performance.now(), raf = 0;

  const img = new Image(); img.crossOrigin = 'anonymous'; img.src = SRC;
  img.onload = () => {
    tiles = RECT.map(([x, y, w, h]) => {
      const sw = img.naturalWidth * w, sh = img.naturalHeight * h, c = document.createElement('canvas'), g = c.getContext('2d');
      c.width = 420; c.height = Math.round(420 * sh / sw); g.imageSmoothingQuality = 'high';
      g.drawImage(img, img.naturalWidth * x, img.naturalHeight * y, sw, sh, 0, 0, c.width, c.height); return c;
    });
    kick();
  };

  function resize() {
    W = kh.clientWidth; H = kh.clientHeight; if (!W || !H) return;
    DPR = Math.min(2, devicePixelRatio || 1); cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
    step = Math.max(5, W / 205); rowStep = step * 2.05; cols = Math.ceil(W / step); rows = Math.ceil(H / rowStep); R = step * .46;
    cA.width = cB.width = cols; cA.height = cB.height = rows;
    seeds = new Float32Array(cols * rows);
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) seeds[j * cols + i] = .55 * hash(i, j) + .45 * hash(j * 3.1, 7.7);
    kick();
  }

  function hand(g, tile, left, a, portrait) {
    const ph = left ? 0 : Math.PI, hw = W * (portrait ? .66 : .53), hh = hw * (.40 * 1520) / (.47 * 2688), cy = H * (portrait ? .66 : .54);
    const reach = (.035 * Math.sin(a + ph) + .012 * Math.sin(2 * a + 1.3 + ph)) * W, sc = 1 + .07 * Math.sin(a + .9 + ph), rot = (left ? 1 : -1) * .045 * Math.sin(a + 2.1 + ph);
    const x = left ? reach - W * .045 : W - hw + W * .045 - reach, px = left ? x : x + hw;
    g.setTransform(cols / W, 0, 0, rows / H, 0, 0); g.translate(px, cy); g.rotate(rot); g.scale(sc, sc); g.translate(-px, -cy);
    g.drawImage(tile, x, cy - hh / 2, hw, hh);
  }

  function render(t) {
    if (!tiles || !cols) return;
    t = ((t % LOOP) + LOOP) % LOOP; const a = 2 * Math.PI * t / LOOP, portrait = H > W;
    for (const g of [fA, fB]) { g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#fff'; g.fillRect(0, 0, cols, rows); }
    hand(fA, tiles[0], true, a, portrait); fA.setTransform(1, 0, 0, 1, 0, 0); hand(fA, tiles[1], false, a, portrait);
    hand(fB, tiles[2], true, a, portrait); fB.setTransform(1, 0, 0, 1, 0, 0); hand(fB, tiles[3], false, a, portrait);
    const dA = fA.getImageData(0, 0, cols, rows).data, dB = fB.getImageData(0, 0, cols, rows).data;
    cx.setTransform(DPR, 0, 0, DPR, 0, 0); cx.clearRect(0, 0, W, H); cx.fillStyle = '#0d0d0d';
    const mL = mixAt(t, 6.2, 14.6, 1.6), mR = mixAt(t, 2.4, 10.4, 1.6), tick = Math.floor(t * 7), qc = portrait ? .33 : .385, qw = portrait ? .44 : .2;
    for (let j = 0; j < rows; j++) {
      const shift = hash(j, tick) > .965 ? Math.round((hash(tick, j) - .5) * 8) : 0, py = (j + .5) * rowStep, ey = (py / H - qc) / .085;
      for (let i = 0; i < cols; i++) {
        const seed = seeds[j * cols + i], m = i < cols / 2 ? mL : mR, d = (j * cols + clamp(i - shift, 0, cols - 1)) * 4;
        let v = clamp((1 - (seed < m ? dB : dA)[d] / 255 - .16) / .42);
        if (m > .001 && m < .999) { const q = Math.abs(seed - m); if (q < .12) { v *= q / .12; if (hash(i + tick, j) <= .4) v *= .3; } }
        v *= .86 + .14 * Math.sin(t * 3.2 + seed * 40);
        const c = Math.abs((i + .5) / cols - .5); v *= smooth(.035, .11, c);
        v *= smooth(.85, 1.25, Math.hypot(c / qw, ey));
        let lv = 0; for (const L of LEVELS) if (v >= L - .13) lv = L;
        if (!lv) continue;
        cx.beginPath(); cx.arc((i + .5) * step, py, lv === .26 ? R * .38 : R * lv, 0, 6.2832); cx.fill();
      }
    }
  }
  window.__render = render;

  const active = () => host.classList.contains('on') && !document.hidden && W > 0;
  function frame(now) { raf = 0; if (!active()) return; render((now - t0) / 1000); if (!reduce) raf = requestAnimationFrame(frame); }
  function kick() { if (!raf && W) raf = requestAnimationFrame(frame); }
  new ResizeObserver(resize).observe(kh);
  document.addEventListener('visibilitychange', kick);
  new MutationObserver(() => { resize(); kick(); }).observe(host, { attributes: true, attributeFilter: ['class'] });
  resize(); kick();
})();
