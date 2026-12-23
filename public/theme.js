// ธีมทั้งเว็บ: แอดมินเลือก ทุกคนเห็นเหมือนกัน  [ชื่อ, สีเน้น, สีแสงพื้นหลัง, ของตกแต่งที่ร่วงลงมา]
(() => {
  // [ชื่อ, สีเน้น, สีรอง, สีไฮไลต์]
  const G = {
    'พื้นฐาน': { default: ['ค่าเริ่มต้น (เรียบ)', '#2997ff', '#6366f1', '#dbeafe'] },
    'เทศกาล': { christmas: ['คริสต์มาส'], newyear: ['ปีใหม่', '#e5b53b', '#7c5cff', '#fff1b8'], cny: ['ตรุษจีน', '#e23b32', '#f2b01e', '#ffe08a'], valentine: ['วาเลนไทน์', '#ef5288', '#b4235a', '#ffd1e0'], songkran: ['สงกรานต์', '#14a7d6', '#f5b82e', '#d5f5ff'], loykrathong: ['ลอยกระทง', '#f0a020', '#2f8f5b', '#ffe9a8'], halloween: ['ฮาโลวีน', '#f9741a', '#6d3bbd', '#ffd27a'] },
    'ฤดูกาล': { sakura: ['ซากุระ', '#e8739f', '#8a5a6b', '#ffe0ec'], rain: ['หน้าฝน', '#4f8cff', '#475a7a', '#cfe0ff'] },
    'สีพรีเมียม': { gold: ['ทอง', '#d4a72c', '#8a6a12', '#fbe7a1'], emerald: ['เขียวมรกต', '#10b981', '#065f46', '#bbf7d0'], ocean: ['น้ำเงินลึก', '#3b82f6', '#1e3a8a', '#bfdbfe'], purple: ['ม่วง', '#a855f7', '#4c1d95', '#e9d5ff'] },
  };
  const ALL = Object.assign({}, ...Object.values(G));
  let now;
  function apply(id) {
    if (!ALL[id]) id = 'christmas';
    if (id === now) return; now = id;
    document.getElementById('thCss')?.remove(); 
    try { localStorage.setItem('theme-site', id); } catch {}
    paint(id);
  }
  // ลายวาดเองเป็น SVG: โลโก้ (44x40), สายประดับบน (160x40), ฉากล่าง (400x150) แยกเฉพาะของแต่ละธีม
  const P = (d, f, x = '') => `<path d="${d}" fill="${f}" ${x}/>`, C = (x, y, r, f, o = 1) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${f}" opacity="${o}"/>`, L = (d, c, w = 1.5, o = 1) => P(d, 'none', `stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" opacity="${o}"`);
  const at = (s, x, y, k = 1, o = 1) => `<g transform="translate(${x} ${y}) scale(${k})" opacity="${o}">${s}</g>`, rep = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join('');
  const petals = (c, mid, d = 'M0 0C-9-5-9-16-3-16L0-12 3-16C9-16 9-5 0 0z') => rep(5, (i) => P(d, c, `transform="rotate(${i * 72})"`)) + rep(5, (i) => L('M0-2v-6', mid, 0.7).replace('/>', ` transform="rotate(${i * 72})"/>`)) + C(0, 0, 2.4, mid);
  const heart = (a, b) => P('M0 14C-18 2-16-13-7-13q5 0 7 6 2-6 7-6c9 0 11 15-7 27z', a) + P('M0-7q2-6 7-6c9 0 11 15-7 27C10 4 11-6 0-7z', b) + L('M-11-4q0-5 5-5', '#fff', 2, 0.8);
  const lantern = (a, b) => L('M0-16v5', b) + `<ellipse rx="13" ry="10" fill="${a}"/>` + L('M0-10v20M-7-8q-6 8 0 16M7-8q6 8 0 16', b, 0.8, 0.8) + P('M-7-12h14v3H-7zM-7 9h14v3H-7z', b) + L('M0 12v9M-3 12v6M3 12v6', b, 1) + C(-6, -3, 2.5, '#fff', 0.35);
  const krathong = (h) => rep(7, (i) => P('M0 0L-4-9 0-15 4-9z', i % 2 ? '#2f8f5b' : '#57c98a', `transform="translate(${i * 6 - 18} 2) rotate(${(i - 3) * 14})"`)) + rep(3, (i) => P('M0 0q-8-3-6-10 6 2 6 10 0-8 6-10 2 7-6 10z', '#f48fb1', `transform="translate(${i * 10 - 10} 1)"`)) + P('M-22 0h44l-7 10h-30z', '#1f6b45') + L('M-19 3h38', '#f6c945', 1) + P('M-1.5-20h3v19h-3z', h) + P('M0-31q5 7 0 10-5-3 0-10z', '#ffb020') + C(0, -25, 7, '#ffb020', 0.18);
  const pumpkin = () => `<ellipse rx="17" ry="13" fill="#e8630f"/><ellipse rx="10" ry="13" fill="#fb7d1e"/>` + L('M0-13q0-6 5-7', '#4f7a28', 3) + P('M-10-3l4-5 3 6zM10-3L6-8 3-2zM-9 3l4 3 3-2 2 3 2-3 3 2 4-3q-9 11-18 0z', '#ffe27a');
  const gem = (a, b, h) => P('M-14-8h28l7 8L0 20-21 0z', a) + P('M-14-8l6 8h-13zM14-8L8 0h13z', b) + P('M-8 0l8-8 8 8-8 20z', h, 'opacity=".7"') + L('M-21 0h42', '#fff', 0.6, 0.6);
  const star = (c) => P('M0-9q1.5 7.5 9 9-7.5 1.5-9 9-1.5-7.5-9-9 7.5-1.5 9-9z', c);
  // โลโก้
  function mark(id, a, b, h) {
    const M = {
      newyear: () => P('M8 37L23 7l13 30z', a) + P('M12 29l18-8 2 5-22 9zM18 17l7-3 2 4-11 5z', b) + L('M8 37q14 4 28 0', h, 3) + at(star(h), 23, 6, 0.8) + at(star(h), 6, 14, 0.45) + at(star(a), 39, 20, 0.4),
      cny: () => at(lantern(a, b), 22, 18, 1.15),
      valentine: () => L('M3 33L41 7', h, 2) + at(heart(a, b), 22, 21, 1.05) + P('M41 7l-8 1 5 6zM3 33l1-7 4 4zM3 33l7-1-4-4z', h),
      songkran: () => at(petals(b, '#c97a08'), 18, 23, 1.05) + at(petals('#ffe27a', '#e8900c'), 31, 30, 0.6) + P('M35 2q7 9 0 12-7-3 0-12z', a) + C(6, 8, 3, a) + C(41, 18, 1.8, h),
      loykrathong: () => at(krathong(h), 22, 29, 0.95),
      halloween: () => P('M10 31C18 22 19 10 24 3q7 1 13 8-6-2-8 1l6 19z', b) + P('M13 25q10-4 21 0l2 6q-12-4-25 0z', a) + `<ellipse cx="22" cy="33" rx="21" ry="5" fill="${b}"/>` + P('M20 23h7v6h-7z', 'none', `stroke="${h}" stroke-width="1.6"`) + L('M25 7q-5 8-7 14', '#fff', 1, 0.35),
      sakura: () => L('M4 37q14-4 20-16t17-13', '#7a4a55', 2.5) + at(petals(a, '#b8456b'), 16, 25, 0.8) + at(petals(h, '#e8739f'), 33, 12, 0.65),
      rain: () => P('M3 21C4 8 12 3 22 3s18 5 19 18q-5-4-9.5 0-4.500-4-9.500 0-5-4-9.500 0-4.500-4-9.500 0z', a) + P('M22 3q-9 4-9.500 18 4.500-4 9.500 0 5-4 9.500 0Q31 7 22 3z', h, 'opacity=".4"') + L('M22 21v13q0 4-5 2M22 1v2', h, 2.2),
      gold: () => P('M5 31L2 9l12 11 8-17 8 17 12-11-3 22z', a) + L('M14 20l8-17 8 17', h, 1) + P('M5 33h34v5H5z', b) + rep(3, (i) => C(12 + i * 10, 35.500, 1.600, h)) + C(2, 8, 2.500, h) + C(22, 3, 2.500, h) + C(42, 8, 2.500, h),
    };
    return M[id] ? M[id]() : at(gem(a, b, h), 22, 17) + at(star(h), 39, 6, 0.55);
  }
  // สายประดับด้านบน
  function garland(id, a, b, h) {
    const wire = (c) => L('M0 4q40 14 80 0t80 0', c, 1.2), flag = (x, y, c) => P(`M${x} ${y}h16l-8 17z`, c) + L(`M${x + 3} ${y + 4}h10`, h, 1, 0.7);
    const G = {
      newyear: () => wire(h) + [a, b, h, a, b, h].map((c, i) => flag(i * 27 + 3, [6, 11, 6, 6, 11, 6][i], c)).join(''),
      cny: () => wire(b) + at(lantern(a, b), 40, 20, 0.75) + at(lantern(a, b), 120, 18, 0.55) + C(80, 4, 2.500, h),
      valentine: () => wire(b) + at(heart(a, b), 40, 19, 0.6) + at(heart(h, a), 100, 12, 0.38) + at(heart(a, b), 135, 17, 0.45),
      songkran: () => rep(27, (i) => C(i * 6 + 2, 6 + Math.sin((i * Math.PI) / 13.500) * 7, 3.600, i % 3 ? '#ffb31a' : '#fff6d8')) + rep(2, (i) => L(`M${40 + i * 80} 13v9`, '#fff6d8', 3) + at(petals('#e0407a', b), 40 + i * 80, 28, 0.45)),
      loykrathong: () => wire(h) + [a, b, '#e0407a', a, b].map((c, i) => P(`M${i * 32 + 9} 8h9l-1 9 3 6-4 5 3 8h-11l3-8-4-5 3-6z`, c, 'opacity=".9"')).join(''),
      halloween: () => L('M0 0l34 34M0 0l14 38M0 0l40 14M0 22q8-4 10 4 8-6 13 2 0-10 10-12-6-6 0-10', '#cbb8ee', 0.7, 0.6) + L('M105 0v24', '#cbb8ee', 0.7) + C(105, 28, 4.500, b) + L('M101 26l-7-4M101 29l-8 3M109 26l7-4M109 29l8 3', b, 1.2) + C(103.500, 27, 0.9, a) + C(106.500, 27, 0.9, a) + at(pumpkin(), 144, 13, 0.55),
      sakura: () => L('M0 5q40 12 80 2t80-2M40 11l8 12M118 8l-6 11', '#7a4a55', 2) + [[18, 10, .6], [48, 24, .5], [72, 9, .4], [112, 20, .65], [142, 8, .45]].map(([x, y, k]) => at(petals(k > .45 ? a : h, '#b8456b'), x, y, k)).join(''),
      rain: () => L('M0 5h160', b, 2) + rep(8, (i) => L(`M${i * 20 + 8} 5v${6 + ((i * 7) % 17)}`, b, 0.8) + P(`M${i * 20 + 8} ${11 + ((i * 7) % 17)}q5 8 0 10-5-2 0-10z`, i % 2 ? a : h)),
    };
    return G[id] ? G[id]() : L('M0 3h160M0 8h160', a, 0.8, 0.7) + rep(4, (i) => L(`M${i * 40 + 20} 8v${i % 2 ? 9 : 17}`, a, 0.8) + at(gem(a, b, h), i * 40 + 20, i % 2 ? 22 : 30, 0.28));
  }
  // ฉากด้านล่าง
  function scene(id, a, b, h) {
    const land = (y, c, o = 1) => P(`M0 ${y}q50-14 100 0t100 0 100 0 100 0V150H0z`, c, `opacity="${o}"`), moon = (x, y, r) => C(x, y, r * 1.900, h, 0.08) + C(x, y, r * 1.350, h, 0.14) + C(x, y, r, h);
    const windows = (x, y, cols, rows) => rep(cols * rows, (i) => ((i * 7) % 3 ? `<rect x="${x + (i % cols) * 7}" y="${y + Math.floor(i / cols) * 9}" width="3" height="4" fill="${h}" opacity=".7"/>` : ''));
    const burst = (x, y, r, c) => rep(14, (i) => `<g transform="translate(${x} ${y}) rotate(${(i * 360) / 14})">${L(`M0 ${-r * .35}V${-r}`, c, 1.3)}${C(0, -r - 4, 1.4, c)}</g>`) + C(x, y, 2.5, '#fff');
    const S = {
      newyear: () => burst(70, 45, 28, a) + burst(208, 24, 18, b) + burst(322, 52, 34, h) + P('M0 150V112h28V88h24v30h22V70l12-10 12 10v52h30V96h34v24h20V60h4V44h4v16h4v62h26V84h30v32h24V74h32v40h26V98h32v52z', '#17132e') + windows(32, 94, 3, 5) + windows(80, 78, 3, 6) + windows(236, 92, 3, 4) + windows(294, 82, 3, 5) + land(138, b, .55),
      cny: () => L('M20 62q12-14 24-2t-6 10q-8-6 2-10M150 44q10-12 20-2t-5 9q-7-5 2-9', b, 1.5, .6) + P('M250 150v-18h120v18zM266 132v-20h88v20zM282 112V92h56v20zM296 92V74h28v18z', '#5a1512') + [[240, 132, 140], [256, 112, 108], [272, 92, 76], [288, 74, 44]].map(([x, y, w]) => P(`M${x} ${y}q14-2 18-12h${w - 36}q4 10 18 12z`, a) + L(`M${x} ${y}q14-2 18-12h${w - 36}q4 10 18 12`, b, 1.6)).join('') + L('M310 62V50', b, 3) + at(lantern(a, b), 40, 108, 1.3) + at(lantern(a, b), 82, 120, .85) + at(lantern(a, b), 215, 116, .9) + land(138, '#4a100e') + L('M0 142q25-8 50 0t50 0 50 0 50 0 50 0 50 0 50 0 50 0', b, 1, .7),
      valentine: () => land(122, b, .35) + [[44, 70, 1.200], [88, 98, .7], [318, 88, .9], [360, 52, 1.400]].map(([x, y, k]) => L(`M${x} ${y + 14 * k}q-9 20 0 34t-2 34`, h, .8, .6) + at(heart(a, b), x, y, k)).join('') + land(134, '#7d1a42') + rep(13, (i) => L(`M${i * 32 + 10} 142v-10`, '#2f7a4d', 1.2) + C(i * 32 + 10, 130, 4.500, i % 2 ? a : b) + L(`M${i * 32 + 8} 130q2-3 4 0t-2 2`, h, .7)),
      songkran: () => P('M24 134V98h72v36zM14 100l46-34 46 34zM28 78l32-30 32 30z', '#6b4a10') + L('M14 100l46-34 46 34M28 78l32-30 32 30M60 48q-2-12 8-18M28 78l-7-7M92 78l7-7M14 100l-7-7M106 100l7-7', a, 2) + P('M52 134v-22q8-10 16 0v22z', h, 'opacity=".55"') + [[322, 1.100], [368, .7]].map(([x, k]) => at(P('M-30 0h60L16-12h-4L7-24H4L0-44l-4 20h-3l-5 12h-4z', '#d9b36a') + L('M0-44v-16', '#fff', .8) + P('M0-60l13 5-13 5z', '#e0407a'), x, 134, k)).join('') + P('M176 112h48q-2 24-24 24t-24-24z', '#cbd5e1') + L('M176 112h48M181 121h38', '#64748b', 1.5) + L('M188 108q-14-28-30-18M200 106q0-30 4-36M212 108q14-28 32-16', a, 2.5) + [[156, 98], [204, 62], [246, 100], [170, 74], [236, 74]].map(([x, y]) => P(`M${x} ${y}q5 8 0 10-5-2 0-10z`, h)).join('') + land(132, a, .5) + land(141, a, .85),
      loykrathong: () => moon(322, 36, 19) + [[150, 40, 1], [184, 66, .7], [238, 30, .55], [96, 26, .45]].map(([x, y, k]) => at(C(0, 0, 18, '#ffb020', .15) + P('M-8 10l-2-16q10-10 20 0l-2 16z', '#ffc14d') + P('M-6 10h12l-2 4h-8z', '#c2410c'), x, y, k)).join('') + P('M0 116h24l8-18 6 18h8l10-44 3-30 3 30 10 44h10l6-18 8 18h24v10H0z', '#123528') + P('M0 122h400v28H0z', '#0d2a44') + rep(16, (i) => L(`M${(i * 83) % 380} ${126 + ((i * 7) % 22)}h${12 + (i % 3) * 8}`, i % 4 ? '#5aa9d6' : h, 1, .5)) + at(krathong(h), 66, 132, 1) + at(krathong(h), 214, 140, .65) + at(krathong(h), 334, 134, 1.150),
      halloween: () => moon(318, 40, 21) + rep(4, (i) => at(P('M0 0q6-9 11-2 3-3 6 0 5-7 11 2-8-3-11 4-3-3-6 0-3-7-11-4z', '#2a1c44'), [296, 334, 150, 196][i], [32, 46, 40, 62][i], [1, .7, 1.200, .8][i])) + P('M230 134V82l10-8V54l12-18 12 18v16l22-20 24 22v62z', '#21163a') + [[248, 58], [270, 92], [292, 92], [246, 100]].map(([x, y]) => `<rect x="${x}" y="${y}" width="8" height="11" rx="3" fill="${h}"/>`).join('') + L('M52 134q6-30-2-54M50 98q-18-6-22-24M51 88q18-8 20-28M28 74l-12-2M71 60l12-8', '#3a2860', 4) + land(130, '#2c1b4a') + at(pumpkin(), 96, 126, 1) + at(pumpkin(), 128, 134, .65) + at(pumpkin(), 356, 128, .9) + land(143, '#160d28'),
      sakura: () => P('M110 134l72-72q8-6 16 0l72 72z', '#3b3352') + P('M160 84l22-22q8-6 16 0l22 22-12-5-9 9-9-9-10 9-8-8z', h) + L('M318 134V88M362 134V88M308 100h64', '#c4374f', 5) + L('M300 85q40 9 80 0', '#c4374f', 7) + L('M0 62q34 4 52 24t44 14M40 76l8-22', '#7a4a55', 4) + [[8, 60, .9], [34, 72, .7], [50, 52, 1], [66, 92, .8], [96, 100, .65]].map(([x, y, k]) => at(petals(a, '#b8456b'), x, y, k)).join('') + land(134, b, .7) + rep(9, (i) => at(petals(h, a), 20 + i * 45, 142 + (i % 2) * 4, .3)),
      rain: () => [[50, 30, 1], [250, 18, 1.300]].map(([x, y, k]) => at(P('M-34 10a13 13 0 0 1 8-23 20 20 0 0 1 36-5 16 16 0 0 1 22 14 8 8 0 0 1-2 14z', '#2b3b58'), x, y, k)).join('') + rep(34, (i) => L(`M${(i * 61) % 396 + 4} ${48 + ((i * 37) % 66)}l-3 9`, h, 1, .45)) + P('M0 150v-30h40V98h34v26h50v-38h36v36h80V92h38v30h52v-18h34v18h36v28z', '#182338') + windows(46, 104, 4, 2) + windows(130, 92, 4, 3) + windows(244, 98, 4, 3) + land(136, b, .8) + [[70, 142, 14], [200, 145, 20], [330, 141, 12]].map(([x, y, r]) => L(`M${x - r} ${y}a${r} ${r / 4} 0 1 0 ${r * 2} 0 ${r} ${r / 4} 0 1 0 ${-r * 2} 0`, h, 1, .7)).join(''),
    };
    if (S[id]) return S[id]();
    const fan = (x, r) => rep(9, (i) => L(`M${x} 150L${x - Math.cos((i * Math.PI) / 8) * r} ${150 - Math.sin((i * Math.PI) / 8) * r}`, a, .8, .55)) + [1, .72, .44].map((k) => L(`M${x - r * k} 150a${r * k} ${r * k} 0 0 1 ${r * k * 2} 0`, a, 1.2)).join('');
    return fan(0, 92) + fan(400, 92) + fan(200, 54) + at(gem(a, b, h), 200, 74, 1) + at(star(h), 112, 92, .8) + at(star(h), 290, 70, 1) + L('M0 146h400', a, 2);
  }
  const url = (w, hh, body) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${hh}" width="${w}" height="${hh}">${body}</svg>`)}")`;
  const xmasHat = new WeakMap();
  function paint(id) {
    const [, a, b, h] = ALL[id], on = id !== 'default' && id !== 'christmas';
    document.querySelectorAll('svg.hat').forEach((el) => { if (!xmasHat.has(el)) xmasHat.set(el, el.innerHTML); el.innerHTML = id === 'christmas' ? xmasHat.get(el) : on ? mark(id, a, b, h) : ''; });
    if (!a) return;
    const css = document.createElement('style'); css.id = 'thCss';
    const top = on && url(160, 40, garland(id, a, b, h)), low = on && url(400, 150, scene(id, a, b, h));
    const line = on && url(120, 10, L('M2 5h44', a, 1.2) + L('M74 5h44', h, 1.2) + at(star(h), 60, 5, .55) + C(50, 5, 1.5, a) + C(70, 5, 1.5, h));
    css.textContent = `:root:root:root:root:root[data-theme]{--acc:${a};--accs:${a}29;--gold:${a};--line:${a}33;--line2:${a}66}
#snow{display:none!important}
html .nl{position:relative}html .nl .hat{width:.92em;height:.84em;left:-.2em;top:-.62em;transform:rotate(-10deg)}
html .nl-n{background:linear-gradient(180deg,#fff 45%,${h});-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent}
html .nl-d,html .nl-a{background-image:linear-gradient(120deg,${h},${a} 55%,${b === '#6d3bbd' ? '#a77bf3' : a})!important}
html .nl::after{content:"";position:absolute;left:0;right:0;bottom:-.34em;height:.24em;${line ? `background:${line} center/100% 100% no-repeat` : 'display:none'}}
html body #top{border-bottom:1px solid ${a}66!important}html body section.card:has(>#f),html body .xrow .xban,html body dialog{border-color:${a}66!important}
html body .xrow .xban,html body section.card:has(>#f){background:linear-gradient(160deg,${a}26,#000 62%)!important}
html body .btn.pri,html body #go,html body .xtabs [aria-pressed=true],html body #nav button[aria-current=page]{background:linear-gradient(135deg,${h},${a})!important;color:#111!important}html body #nav button[aria-current=page] svg{color:#111!important}
html body::before{${top ? `height:40px;background:${top} 0 0/160px 40px repeat-x` : 'display:none'}}
html body::after,html body:has(#app)::after{${low ? `height:150px;opacity:1;background:${low} bottom center/400px 150px repeat-x!important` : 'display:none'}}
html body #side::after{${low ? `height:104px;background:${low} bottom left/auto 100% no-repeat` : 'display:none'}}
html body .xrow .xban::after{content:"";width:56px;height:50px;${on ? `background:${url(44, 40, mark(id, a, b, h))} center/contain no-repeat;opacity:.55;animation:none` : 'display:none'}}
html body dialog.xm::before{display:none}
html body .inp,html body .inp:focus-within{border-color:${a}88!important;box-shadow:0 0 0 3px ${a}22!important}`;
    document.body.append(css);
  }
  window.siteTheme = { groups: G, apply };
  let saved; try { saved = localStorage.getItem('theme-site'); } catch {}
  apply(saved || 'christmas');
  fetch('/api/site').then((r) => (r.ok ? r.json() : null)).then((s) => s && apply(s.theme)).catch(() => {});
})();
