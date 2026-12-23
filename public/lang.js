// Site language (Thai is the source text). Swaps known UI strings; market analysis and news text stay as received.
(() => {
  let lang = 'th'; try { lang = localStorage.getItem('noar_lang') || 'th'; } catch {}
  const EN = {"หน้าหลัก": "Home", "สัญญาณ": "Signals", "ข่าว": "News", "วิเคราะห์หุ้น": "Stock analysis", "คลังความรู้": "Library", "อินดิเคเตอร์ TradingView": "TradingView indicators", "อีบุ๊ก": "E-books", "ระบบ": "System", "ตั้งค่า": "Settings", "เทรด": "Trade", "ผู้ดูแล": "Admin", "บัญชีผู้ใช้": "Account", "บัญชีของฉัน": "My account", "บัญชี": "Account", "ออกจากระบบ": "Log out", "ส่งสัญญาณเท่านั้น ไม่เปิดหรือปิดออเดอร์แทน": "Signals only. No orders are opened or closed for you.", "การแจ้งเตือน": "Notifications", "เลือกเรื่องที่อยากให้แจ้งเตือนบนเครื่องนี้": "Choose what to be notified about on this device", "ดูแพ็กเกจและวันหมดอายุ": "View your plan and expiry date", "ดูบัญชีของฉัน": "View my account", "สัญญาณใหม่": "New signal", "ถึงจุดเข้า": "Entry reached", "สัญญาณถูกยกเลิก": "Signal cancelled", "ฟีดข้อมูลขาด": "Data feed lost", "ประวัติสัญญาณ": "Signal history", "สถานะระบบ": "System status", "สถิติ": "Statistics", "เฉพาะสมาชิก Pro": "Pro members only", "รายละเอียดสัญญาณ": "Signal details", "ตลาด": "Market", "ชนะ": "Wins", "แพ้": "Losses", "วันนี้": "Today", "รอข้อมูล": "Waiting for data", "ลองใหม่": "Retry", "ปิด": "Close", "ยกเลิก": "Cancel", "ยืนยัน": "Confirm", "ตกลง": "OK", "บันทึก": "Save", "สถานะเว็บ": "Site status", "ประกาศ": "Announcement", "ผู้ใช้": "Users", "สร้างคีย์": "Create key", "แบน IP": "Ban IP", "แบน": "Ban", "ปลดแบน": "Unban", "แบน IP นี้": "Ban this IP", "ปลดแบน IP": "Unban IP", "รีเซ็ตเครื่อง": "Reset device", "ลบคีย์": "Delete key", "IP ของผู้ใช้": "User IPs", "หมายเลข IP": "IP address", "ข้อมูลย้อนหลัง": "Historical data", "คลังไฟล์": "Files", "อัปโหลดไฟล์": "Upload file", "อัปโหลด": "Upload", "ชื่อ": "Name", "คำอธิบาย": "Description", "อ่าน": "Read", "ดูโค้ด": "View code", "ดาวน์โหลด": "Download", "คัดลอกโค้ด": "Copy code", "คัดลอกแล้ว": "Copied", "ยังไม่มีอีบุ๊ก": "No e-books yet", "ยังไม่มีอินดิเคเตอร์": "No indicators yet", "กำลังโหลด…": "Loading…", "เข้าสู่ระบบ": "Sign in", "ใส่ License Key เพื่อเริ่มใช้งาน": "Enter your license key to start", "วาง": "Paste", "แสดง": "Show", "ซ่อน": "Hide", "ยังไม่มีคีย์? ติดต่อผู้ดูแลระบบ": "No key? Contact the administrator", "เปิดดู": "Open", "หุ้นกระแสแรง": "Trending stocks", "รูปปกอีบุ๊ก (ไม่เลือก = ใช้หน้าแรกของ PDF)": "E-book cover (empty = first PDF page)", "เริ่ม Backtest": "Start backtest", "รีเฟรช": "Refresh", "ดูผล": "View result"};
  const swap = (s) => { const k = s.trim(); return Object.hasOwn(EN, k) ? s.replace(k, EN[k]) : s; };
  const walk = (n) => {
    if (n.nodeType === 3) { const t = swap(n.nodeValue); if (t !== n.nodeValue) n.nodeValue = t; return; }
    if (n.nodeType !== 1 || /^(SCRIPT|STYLE|PRE|TEXTAREA)$/.test(n.tagName) && !n.placeholder) return;
    for (const a of ['placeholder', 'aria-label', 'title']) { const v = n.getAttribute(a); if (v && swap(v) !== v) n.setAttribute(a, swap(v)); }
    n.childNodes.forEach(walk);
  };
  const card = () => {
    const grid = document.querySelector('#v-settings .grid'); if (!grid) return;
    grid.insertAdjacentHTML('beforeend', '<div class="card"><h3>ภาษา / Language</h3><select id="langSel" class="btn" aria-label="Language"><option value="th">ไทย</option><option value="en">English</option></select></div>');
    const s = document.getElementById('langSel'); s.value = lang;
    s.onchange = () => { try { localStorage.setItem('noar_lang', s.value); } catch {} location.reload(); };
  };
  card();
  if (lang !== 'en') return;
  document.documentElement.lang = 'en';
  walk(document.body);
  new MutationObserver((list) => list.forEach((m) => { if (m.type === 'characterData') walk(m.target); else m.addedNodes.forEach(walk); })).observe(document.body, { childList: true, subtree: true, characterData: true });
})();
