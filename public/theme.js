// ธีมทั้งเว็บ: แอดมินเลือก ทุกคนเห็นเหมือนกัน  [ชื่อ, สีเน้น, สีแสงพื้นหลัง, ของตกแต่งที่ร่วงลงมา]
(() => {
  const G = {
    'พื้นฐาน': { default: ['ค่าเริ่มต้น (เรียบ)'] },
    'เทศกาล': { christmas: ['คริสต์มาส'], newyear: ['ปีใหม่', '#e5b53b', '#7a4dff', '🎆✨🎉'], cny: ['ตรุษจีน', '#f04438', '#f2b01e', '🏮🧧✨'], valentine: ['วาเลนไทน์', '#f0568c', '#ff2d6f', '💗🌹'], songkran: ['สงกรานต์', '#12a8d8', '#22d3c5', '💧🌼'], loykrathong: ['ลอยกระทง', '#f59e0b', '#4f46e5', '🪷🏮'], halloween: ['ฮาโลวีน', '#ff7a18', '#7c3aed', '🎃🦇'] },
    'ฤดูกาล': { sakura: ['ซากุระ', '#e8739f', '#f9a8d4', '🌸'], rain: ['หน้าฝน', '#4f8cff', '#64748b', '💧'] },
    'สีพรีเมียม': { gold: ['ทอง', '#d4a72c', '#d4a72c'], emerald: ['เขียวมรกต', '#10b981', '#10b981'], ocean: ['น้ำเงินลึก', '#3b82f6', '#06b6d4'], purple: ['ม่วง', '#a855f7', '#6366f1'] },
  };
  const ALL = Object.assign({}, ...Object.values(G));
  let now;
  function apply(id) {
    if (!ALL[id]) id = 'christmas';
    if (id === now) return; now = id;
    const xmas = document.querySelector('link[href="/xmas.css"]'); if (xmas) xmas.disabled = id !== 'christmas';
    document.getElementById('thCss')?.remove(); document.getElementById('thFx')?.remove();
    try { localStorage.setItem('theme-site', id); } catch {}
    const [, acc, glow, fx] = ALL[id]; if (!acc) return;
    const css = document.createElement('style'); css.id = 'thCss';
    css.textContent = `:root:root:root[data-theme]{--acc:${acc};--accs:${acc}29}html body{background:radial-gradient(70% 45% at 100% 0,${glow}33,#0000),radial-gradient(60% 50% at 0 100%,${acc}26,#0000),var(--bg)!important;background-attachment:fixed!important}html .btn.pri,html .xtabs [aria-pressed=true]{background:${acc}!important}
#thFx{position:fixed;inset:0;overflow:hidden;pointer-events:none;z-index:50}#thFx i{position:absolute;top:-8%;font-style:normal;opacity:.6;animation:thfall linear infinite}@keyframes thfall{to{transform:translateY(115vh) rotate(240deg)}}@media(prefers-reduced-motion:reduce){#thFx{display:none}}`;
    document.head.append(css);
    if (!fx) return;
    const icons = [...new Intl.Segmenter().segment(fx)].map((s) => s.segment), box = document.createElement('div'); box.id = 'thFx'; box.setAttribute('aria-hidden', 'true');
    for (let n = 0; n < 16; n++) { const i = document.createElement('i'); i.textContent = icons[n % icons.length]; i.style.cssText = `left:${(n * 61) % 100}%;font-size:${12 + (n % 4) * 4}px;animation-duration:${9 + (n % 5) * 2}s;animation-delay:-${n * 1.3}s`; box.append(i); }
    document.body.append(box);
  }
  window.siteTheme = { groups: G, apply };
  let saved; try { saved = localStorage.getItem('theme-site'); } catch {}
  if (saved) apply(saved);
  fetch('/api/site').then((r) => (r.ok ? r.json() : null)).then((s) => s && apply(s.theme)).catch(() => {});
})();
