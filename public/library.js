// Member library: upload (admin) and in-site reading of PDF e-books and Pine Script indicators.
(() => {
  const $ = (s) => document.querySelector(s);
  const h = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
  const css = document.createElement('style');
  css.textContent = `.lib{display:grid;gap:12px;max-width:720px;margin:0 auto}.lib p{white-space:pre-wrap;overflow-wrap:anywhere}
#reader{position:fixed;inset:0;width:100%;height:100%;max-width:none;max-height:none;margin:0;padding:env(safe-area-inset-top) 12px env(safe-area-inset-bottom);border:0;background:#000;color:#f5f5f7;overflow:auto;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
#reader header{position:sticky;top:0;display:flex;justify-content:space-between;align-items:center;gap:8px;padding:10px 0;background:#000;z-index:1}
#reader canvas{display:block;width:100%;height:auto;margin:0 auto 8px;max-width:900px;pointer-events:none}
#reader pre{font:13px/1.6 ui-monospace,Menlo,monospace;overflow-x:auto;padding-bottom:24px}
@media print{#reader{display:none}}`;
  document.head.append(css);

  const script = (src) => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('โหลดตัวอ่าน PDF ไม่สำเร็จ')); document.head.append(s); });

  async function loadPdfJs() {
    if (!window.pdfjsLib) await script(PDFJS + 'pdf.min.js');
    pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js';
  }
  // Cover = the chosen picture, or page 1 of the PDF; always shrunk to a 420 px wide JPEG.
  async function makeCover(pdfFile, picture) {
    const c = document.createElement('canvas'), W = 420;
    const size = (w, h) => { c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); return g; };
    if (picture) {
      const img = await createImageBitmap(picture), k = Math.min(1, W / img.width, 700 / img.height);
      const w = Math.round(img.width * k), h = Math.round(img.height * k);
      size(w, h).drawImage(img, 0, 0, w, h);
    } else {
      await loadPdfJs();
      const pdf = await pdfjsLib.getDocument({ data: await pdfFile.arrayBuffer(), isEvalSupported: false }).promise;
      const page = await pdf.getPage(1), k = W / page.getViewport({ scale: 1 }).width, vp = page.getViewport({ scale: k });
      await page.render({ canvasContext: size(W, Math.round(Math.min(vp.height, 900))), viewport: vp }).promise;
      pdf.destroy();
    }
    return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('สร้างปกไม่ได้'))), 'image/jpeg', 0.82));
  }

  async function open(f) {
    const d = document.createElement('dialog'); d.id = 'reader';
    d.innerHTML = `<header><b>${h(f.title)}</b><span>${f.type === 'pine' ? '<button class="btn" data-copy hidden>คัดลอกโค้ด</button> ' : ''}<button class="btn" data-x>ปิด</button></span></header><div data-body>กำลังโหลด…</div>`;
    document.body.append(d);
    d.onclose = () => d.remove();
    d.oncontextmenu = (e) => e.preventDefault();
    d.querySelector('[data-x]').onclick = () => d.close();
    d.showModal();
    const body = d.querySelector('[data-body]');
    try {
      const r = await fetch('/api/files/' + f.id, { headers: { 'x-noar-view': '1' } });
      if (!r.ok) throw new Error('เปิดไฟล์ไม่ได้');
      if (f.type === 'pine') {
        const code = await r.text(), pre = document.createElement('pre'); pre.textContent = code; body.replaceChildren(pre);
        const c = d.querySelector('[data-copy]');
        if (c) { c.hidden = false; c.onclick = () => navigator.clipboard.writeText(code).then(() => { c.textContent = 'คัดลอกแล้ว'; }, () => { c.textContent = 'คัดลอกไม่ได้'; }); }
        return;
      }
      await loadPdfJs();
      const pdf = await pdfjsLib.getDocument({ data: await r.arrayBuffer(), isEvalSupported: false }).promise;
      // Pages are drawn only when scrolled near, so a long book does not exhaust a phone's memory.
      const see = new IntersectionObserver((es) => es.forEach(async (e) => {
        if (!e.isIntersecting) return;
        const c = e.target; see.unobserve(c);
        const page = await pdf.getPage(+c.dataset.n), base = page.getViewport({ scale: 1 });
        const vp = page.getViewport({ scale: Math.min(1400, c.clientWidth * Math.min(devicePixelRatio, 2)) / base.width });
        c.style.aspectRatio = 'auto'; c.width = vp.width; c.height = vp.height;
        page.render({ canvasContext: c.getContext('2d'), viewport: vp });
      }), { root: d, rootMargin: '600px' });
      body.replaceChildren();
      for (let n = 1; n <= pdf.numPages; n++) { const c = document.createElement('canvas'); c.dataset.n = n; c.style.aspectRatio = '210/297'; body.append(c); see.observe(c); }
    } catch (e) { body.textContent = e.message || 'เปิดไฟล์ไม่ได้'; }
  }

  async function download(f) {
    const r = await fetch('/api/files/' + f.id, { headers: { 'x-noar-view': '1' } });
    if (!r.ok) throw new Error('ดาวน์โหลดไม่สำเร็จ');
    const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob());
    a.download = (f.title.replace(/[^\wก-๙ .-]/g, '_') || 'indicator') + '.pine';
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
  window.xLibrary = async (view) => {
    const box = $('#v-' + view), type = view === 'tv' ? 'pine' : 'pdf';
    const list = (await api('/api/files')).filter((f) => f.type === type);
    box.innerHTML = `<div class="lib">${list.map((f) => `<article class="card">${f.cover ? `<img src="/api/files/${h(f.id)}/cover" alt="" loading="lazy" style="display:block;width:100%;max-width:240px;height:auto;margin:0 auto 12px;border-radius:12px">` : ''}<h3>${h(f.title)}</h3><p class="mut">${h(f.desc)}</p><button class="btn pri" data-id="${h(f.id)}">${type === 'pdf' ? 'อ่าน' : 'ดูโค้ด'}</button>${type === 'pine' ? ` <button class="btn" data-dl="${h(f.id)}">ดาวน์โหลด</button>` : ''}</article>`).join('') || `<div class="card">${type === 'pdf' ? 'ยังไม่มีอีบุ๊ก' : 'ยังไม่มีอินดิเคเตอร์'}</div>`}</div>`;
    box.onclick = (e) => { const d = list.find((x) => x.id === e.target.dataset.dl); if (d) download(d).catch((x) => toast('bad', 'ไม่สำเร็จ', x.message)); const f = list.find((x) => x.id === e.target.dataset.id); if (f) open(f); };
  };

  window.xLibAdmin = async (box) => {
    box.innerHTML = `<div class="card xf"><h3>อัปโหลดไฟล์</h3><input id="lT" placeholder="ชื่อ" maxlength="100"><textarea id="lD" rows="4" maxlength="500" placeholder="คำอธิบาย"></textarea><label>ไฟล์ PDF หรือ Pine Script (.pine .txt) ไม่เกิน 20 MB<input id="lF" type="file" accept=".pdf,.pine,.txt"></label><label>รูปปกอีบุ๊ก (ไม่เลือก = ใช้หน้าแรกของ PDF)<input id="lC" type="file" accept="image/*"></label><button class="btn pri" id="lAdd">อัปโหลด</button></div><div id="lL" class="xf"></div>`;
    let files = [];
    const paint = () => { $('#lL').innerHTML = files.map((f) => `<button class="btn" data-id="${h(f.id)}">ลบ: ${h(f.title)} (${f.type === 'pdf' ? 'PDF' : 'Pine'})</button>`).join(''); };
    $('#lAdd').onclick = async (e) => {
      const file = $('#lF').files[0], title = $('#lT').value.trim();
      if (!file || !title) return toast('bad', 'ใส่ชื่อและเลือกไฟล์ก่อน');
      if (file.size > 20 * 1024 * 1024) return toast('bad', 'ไฟล์ใหญ่เกิน 20 MB');
      e.target.disabled = true; e.target.textContent = 'กำลังอัปโหลด…';
      try {
        const q = new URLSearchParams({ name: file.name, title, desc: $('#lD').value });
        files = await api('/api/admin/files?' + q, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: file });
        if (/\.pdf$/i.test(file.name)) {
          try { files = await api('/api/admin/files/cover?id=' + files[0].id, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: await makeCover(file, $('#lC').files[0]) }); }
          catch (x) { toast('bad', 'อัปโหลดแล้ว แต่ใส่ปกไม่สำเร็จ', x.message); }
        }
        ['#lT', '#lD', '#lF', '#lC'].forEach((s) => { $(s).value = ''; }); paint(); toast('ok', 'อัปโหลดแล้ว');
      } catch (x) { toast('bad', 'ไม่สำเร็จ', x.message); }
      e.target.disabled = false; e.target.textContent = 'อัปโหลด';
    };
    $('#lL').onclick = async (e) => {
      const id = e.target.dataset.id; if (!id || !await confirmDlg('ลบไฟล์นี้?')) return;
      try { files = await api('/api/admin/files/delete', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) }); paint(); }
      catch (x) { toast('bad', 'ไม่สำเร็จ', x.message); }
    };
    try { files = await api('/api/files'); paint(); } catch { $('#lL').textContent = 'โหลดรายการไฟล์ไม่สำเร็จ'; }
  };
})();
