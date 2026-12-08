# NOARSignal v11 — M1 Support/Resistance
สัญญาณ BUY/SELL จากแนวรับ–แนวต้านบนแท่ง M1 พร้อม Entry/SL/TP · ล็อกอินด้วย License Key · Cloudflare Pages + Functions + KV

## Engine (`app/engine.js`)
- **โซน**: Swing pivot M1 → จัดกลุ่มเป็นโซน (≥2 จุด หรือจุดเดียวที่ราคาเด้งหนี ≥1.6 ATR) · คะแนนตามจำนวนครั้ง/ความใหม่ · ตรวจ Flip
- **เข้าไม้ทันที**: แท่ง M1 ปิดแล้วแตะ/แทงไส้ผ่านโซนแล้วปิดกลับ (Pin / Engulfing / ปิดกลับเหนือแนว / แท่งเด้ง) → เข้าที่ open แท่งถัดไป ไม่ต้องรอ PREPARE
- **PREPARE**: เตือนล่วงหน้า 1 แท่งบนหน้าจอเท่านั้น ไม่ใช่เงื่อนไข
- **READY (v11)**: 20 วิสุดท้ายของแท่ง ถ้าราคาตอนนี้ทำให้เข้าเงื่อนไขสัญญาณ จะขึ้น "เตรียมพร้อม BUY/SELL · สัญญาณมาใน N วิ" พร้อมแผน Entry/SL/TP ล่วงหน้า + เสียง/สั่น/แจ้งเตือน · พอหมดเวลา สัญญาณขึ้นทันทีโดยไม่รอดึงข้อมูล (สัญญาณชั่วคราว) แล้วยืนยันซ้ำเมื่อได้แท่งที่ปิดจริง · ถ้าแท่งปิดไม่ยืนยันจะขึ้น "ยกเลิกสัญญาณล่วงหน้า" (คำนวณด้วยกติกาเดียวกับ engine ทุกอย่าง ผลจริงตัดสินที่แท่งปิดเท่านั้น)
- **แผน**: SL เลยแนว/ไส้ +0.15 ATR · TP1 1.5R (หดก่อนแนวตรงข้าม แต่ ≥1R) · TP2 2.5R · ถือสูงสุด 20 แท่ง
- **กันพลาด**: ตลาดนิ่ง/วิ่งผิดปกติ · rollover FX · ข่าวแรง · SL กว้างเกิน · พักหลังแพ้ · kill-switch (10 ไม้รวม < −5R) · ถือทีละไม้ · หักสเปรด · ตัดสินที่แท่งปิดเท่านั้น
- ปรับค่าที่ `CFG` ต้นไฟล์ (ระวัง overfit)

## ทดสอบ
```
node tools/selftest.js                 # no look-ahead, SL/TP, สมมาตร BUY/SELL
node tools/backtest.js                 # random walk: ต้องไม่มีความได้เปรียบปลอม
node tools/backtest.js --synth sr
node tools/backtest.js klines.json crypto --cost 0.00003
```
> ข้อมูลสังเคราะห์พิสูจน์ได้แค่ว่ากลไกถูกต้อง ไม่ใช่ว่าทำกำไรได้จริง · ต้อง backtest M1 จริงหลายสัปดาห์ แล้ว forward-test เงินน้อยก่อน

## ไฟล์
`snow.js` หิมะพื้นหลัง (ใช้ทั้ง Login และแอป) · `index.html` Login · `admin.html` จัดการคีย์/ประกาศ · `app/` แอป (index.html, app.js, engine.js) · `functions/api/` login, logout, me, news, notices, candles (FX), admin/keys, admin/notices · `functions/app/_middleware.js` กันหน้า /app · `sw.js` แจ้งเตือนบนเครื่อง

## ตั้งค่า Cloudflare Pages
KV binding `KEYS` · Secret `ADMIN_PASSWORD` · ไม่ต้องมี build command · ราคา Crypto ดึงจาก Binance ในเบราว์เซอร์, FX ผ่าน `/api/candles`
