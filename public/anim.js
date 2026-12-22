'use strict';
// อนิเมชัน: scroll reveal, parallax, เปลี่ยนหน้า, แตะปุ่ม (ปิดเองถ้าเครื่องตั้ง "ลดการเคลื่อนไหว")
(() => {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !window.IntersectionObserver || !Element.prototype.animate) return;
  const root = document.documentElement, ease = 'cubic-bezier(.2,.7,.2,1)';
  root.classList.add('anim');

  // ชั้นพื้นหลังสำหรับ parallax
  const layer = (cls) => { const d = document.createElement('div'); d.className = cls; d.setAttribute('aria-hidden', 'true'); document.body.prepend(d); return d; };
  const stars = layer('px px-stars'), glow = layer('px px-glow');
  const bar = layer('px-bar');

  // Parallax + แถบความคืบหน้า (คำนวณครั้งเดียวต่อเฟรม)
  let want = 0, now = 0, raf = 0;
  const frame = () => {
    now += (want - now) * .12;
    if (Math.abs(want - now) < .3) now = want;
    const max = Math.max(1, sc.scrollHeight - sc.clientHeight), p = Math.min(1, want / max);
    stars.style.transform = `translate3d(0,${(-now * .18) % 300}px,0)`;
    glow.style.transform = `translate3d(0,${now * .25}px,0)`;
    root.style.setProperty('--sy', now.toFixed(1));
    bar.style.transform = `scaleX(${sc.scrollHeight > sc.clientHeight + 4 ? p : 0})`;
    raf = now === want ? 0 : requestAnimationFrame(frame);
  };
  let sc = root;
  // จับการเลื่อนทั้งของหน้าเว็บและของกล่องเนื้อหา (#main)
  document.addEventListener('scroll', (e) => {
    const t = e.target === document ? root : e.target;
    if (t !== root && t.id !== 'main' && t.id !== 'col' && t.id !== 'app') return;
    sc = t; want = t.scrollTop; root.classList.toggle('scrolled', want > 8);
    if (!raf) raf = requestAnimationFrame(frame);
  }, { passive: true, capture: true });

  // Scroll reveal: เล่นครั้งเดียวต่อชิ้น เมื่อเลื่อนมาถึง
  const SEL = '.card,.xhi,.xban,.xstk,.xhero,.xmini,.xlive,.xt,.xtabs,.kv,.ni,.nlist>*,.xbooks article,main h3,.filters,.selrow,footer,.brandbox';
  let batch = 0;
  const io = new IntersectionObserver((list) => {
    for (const e of list) {
      if (!e.isIntersecting) continue;
      const el = e.target; io.unobserve(el); el.classList.remove('rv');
      el.animate([{ opacity: 0, transform: 'translateY(26px) scale(.97)' }, { opacity: 1, transform: 'none' }],
        { duration: 650, delay: Math.min(batch++, 8) * 60, easing: ease, fill: 'backwards' });
    }
    setTimeout(() => { batch = 0; }, 60);
  }, { threshold: .05 });
  const add = (el) => { if (el.dataset.rv) return; el.dataset.rv = '1'; el.classList.add('rv'); io.observe(el); };
  const scan = (n) => { if (n.matches?.(SEL)) add(n); n.querySelectorAll?.(SEL).forEach(add); };

  // รับเฉพาะเนื้อหาใหม่ช่วงเพิ่งเปิดหน้า กันการ์ดกะพริบตอนข้อมูลสดอัปเดต
  let openUntil = Date.now() + 2500;
  new MutationObserver((ms) => {
    if (Date.now() > openUntil) return;
    ms.forEach((m) => m.addedNodes.forEach((n) => n.nodeType === 1 && scan(n)));
  }).observe(document.body, { childList: true, subtree: true });
  scan(document.body);

  // เปลี่ยนหน้า: เล่น reveal ของหน้านั้นใหม่
  const seen = new WeakSet();
  const views = new MutationObserver((ms) => ms.forEach(({ target: v }) => {
    const on = v.offsetParent !== null;
    if (!on) { seen.delete(v); return; }
    if (seen.has(v)) return;
    seen.add(v); openUntil = Date.now() + 2500;
    v.animate([{ opacity: 0, transform: 'translateX(18px)' }, { opacity: 1, transform: 'none' }], { duration: 420, easing: ease });
    v.querySelectorAll(SEL).forEach((el) => { delete el.dataset.rv; add(el); });
  }));
  document.querySelectorAll('.view').forEach((v) => { if (v.offsetParent !== null) seen.add(v); views.observe(v, { attributes: true, attributeFilter: ['class', 'hidden', 'style'] }); });

  // แตะปุ่มแล้วมีระลอกคลื่น
  addEventListener('pointerdown', (e) => {
    const b = e.target.closest?.('.btn,#go,.xtabs button,#nav button');
    if (!b) return;
    const r = b.getBoundingClientRect(), s = document.createElement('span'), d = Math.max(r.width, r.height) * 2;
    s.style.cssText = `position:fixed;pointer-events:none;border-radius:50%;background:#8888;z-index:99;width:${d}px;height:${d}px;left:${e.clientX - d / 2}px;top:${e.clientY - d / 2}px`;
    const clip = document.createElement('div');
    clip.style.cssText = `position:fixed;pointer-events:none;z-index:99;overflow:hidden;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;border-radius:${getComputedStyle(b).borderRadius}`;
    s.style.position = 'absolute'; s.style.left = `${e.clientX - r.left - d / 2}px`; s.style.top = `${e.clientY - r.top - d / 2}px`;
    clip.append(s); (b.closest('dialog') || document.body).append(clip);
    s.animate([{ transform: 'scale(0)', opacity: .6 }, { transform: 'scale(1)', opacity: 0 }], { duration: 550, easing: ease }).onfinish = () => clip.remove();
  }, { passive: true });
})();
