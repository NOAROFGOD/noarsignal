-- D1 schema สำหรับ Journal กลาง (รันครั้งเดียวตอนตั้งค่า)
CREATE TABLE IF NOT EXISTS journal (
  key     TEXT PRIMARY KEY,          -- SYM:k:t:dir (ซ้ำกัน = ระเบียนเดียวกัน ไม่ว่าใครส่งมา)
  sym     TEXT NOT NULL,
  k       TEXT NOT NULL,             -- T / N / B
  t       INTEGER NOT NULL,          -- เวลาตัดสินใจ (ms)
  st      TEXT NOT NULL,             -- signal/open/closed/skip/pending/na
  rank    INTEGER NOT NULL,          -- ลำดับสถานะ ใช้กันระเบียนถอยหลัง
  ver     TEXT,
  cfg     TEXT,
  u       TEXT,                      -- แฮชสั้นของคีย์ผู้ส่งรายแรก (ไว้ตรวจสอบย้อนหลัง)
  data    TEXT NOT NULL,             -- ระเบียนเต็ม (JSON)
  updated INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS j_sym_t ON journal(sym, t);
CREATE INDEX IF NOT EXISTS j_k_st ON journal(k, st);
