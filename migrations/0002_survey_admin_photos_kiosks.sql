-- Migration 0002: แบบสำรวจสุขาภิบาลตู้น้ำหยอดเหรียญ, รหัสแอดมิน, รูปถ่าย (R2), ทะเบียนตู้น้ำ
-- เพิ่มตารางและคอลัมน์ใหม่เท่านั้น ไม่ลบหรือแก้ข้อมูลเดิมในตาราง water_inspections / chlorine_tests

-- ---------- รหัสแอดมิน (ตั้งครั้งแรกบนเว็บโดยเจ้าของบัญชี) ----------
ALTER TABLE users ADD COLUMN admin_hash TEXT;
ALTER TABLE users ADD COLUMN admin_failed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN admin_locked_until TEXT;
-- โหมดแอดมินผูกกับเซสชัน และหมดอายุเอง
ALTER TABLE sessions ADD COLUMN admin_until TEXT;

-- ---------- รูปถ่าย (ไฟล์อยู่ใน R2, ตารางนี้เก็บข้อมูลอ้างอิงและเจ้าของ) ----------
CREATE TABLE IF NOT EXISTS photos (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES users(id),
  client_id    TEXT    NOT NULL,
  r2_key       TEXT    NOT NULL UNIQUE,
  content_type TEXT    NOT NULL CHECK (content_type IN ('image/jpeg','image/png','image/webp')),
  size_bytes   INTEGER NOT NULL,
  created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (user_id, client_id)
);
CREATE INDEX IF NOT EXISTS idx_photos_user ON photos(user_id);

-- รูปประกอบผลตรวจตู้น้ำและคลอรีน (JSON array ของ photos.id)
ALTER TABLE water_inspections ADD COLUMN photo_ids TEXT NOT NULL DEFAULT '[]';
ALTER TABLE chlorine_tests ADD COLUMN photo_ids TEXT NOT NULL DEFAULT '[]';

-- ---------- ทะเบียนตู้น้ำ ----------
CREATE TABLE IF NOT EXISTS kiosks (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  code        TEXT    NOT NULL,
  location    TEXT    NOT NULL,
  lat         REAL,
  lng         REAL,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (user_id, code),
  CHECK ((lat IS NULL AND lng IS NULL) OR (lat BETWEEN -90 AND 90 AND lng BETWEEN -180 AND 180))
);

-- นำตู้ที่มีประวัติตรวจอยู่แล้วเข้าทะเบียน (ใช้สถานที่/พิกัดจากผลตรวจล่าสุดของแต่ละตู้)
INSERT OR IGNORE INTO kiosks (user_id, code, location, lat, lng)
SELECT user_id, kiosk_code, location, lat, lng FROM (
  SELECT user_id, kiosk_code, location, lat, lng,
         ROW_NUMBER() OVER (PARTITION BY user_id, kiosk_code ORDER BY inspect_date DESC, created_at DESC, id DESC) AS rn
  FROM water_inspections
) WHERE rn = 1;

-- ---------- แบบสำรวจข้อมูลตู้น้ำหยอดเหรียญ ----------
CREATE TABLE IF NOT EXISTS surveys (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id             INTEGER NOT NULL REFERENCES users(id),
  client_id           TEXT    NOT NULL,                 -- กันบันทึกซ้ำเมื่อกดซ้ำ/เน็ตหลุด
  seq_no              TEXT    NOT NULL,                 -- ลำดับที่ (ข้อความ รักษาเลข 0 ด้านหน้า)
  survey_date         TEXT    NOT NULL,                 -- YYYY-MM-DD (เวลาไทย)
  owner_name          TEXT    NOT NULL,                 -- ชื่อเจ้าของ/ผู้ครอบครอง
  phone               TEXT    NOT NULL DEFAULT '',      -- ข้อความ รักษาเลข 0 ด้านหน้า
  address             TEXT    NOT NULL DEFAULT '',
  place_type          TEXT    NOT NULL CHECK (place_type IN ('home','shop','dorm','other')),
  place_type_other    TEXT    NOT NULL DEFAULT '',
  house_no            TEXT    NOT NULL DEFAULT '',      -- ตั้งอยู่เลขที่
  moo                 INTEGER NOT NULL CHECK (moo BETWEEN 1 AND 6),
  soi                 TEXT    NOT NULL DEFAULT '',
  water_sources       TEXT    NOT NULL,                 -- JSON array: pwa, village, shallow, artesian, other
  water_source_other  TEXT    NOT NULL DEFAULT '',
  physical            TEXT    NOT NULL,                 -- JSON array: clear, turbid, sediment, odor
  treatment           TEXT    NOT NULL CHECK (treatment IN ('yes','no')),
  treatment_method    TEXT    NOT NULL DEFAULT '',
  c1  TEXT NOT NULL CHECK (c1  IN ('pass','fail')),
  c2  TEXT NOT NULL CHECK (c2  IN ('pass','fail')),
  c3  TEXT NOT NULL CHECK (c3  IN ('pass','fail')),
  c4  TEXT NOT NULL CHECK (c4  IN ('pass','fail')),
  c5  TEXT NOT NULL CHECK (c5  IN ('pass','fail')),
  c6  TEXT NOT NULL CHECK (c6  IN ('pass','fail')),
  c7  TEXT NOT NULL CHECK (c7  IN ('pass','fail')),
  c8  TEXT NOT NULL CHECK (c8  IN ('pass','fail')),
  c9  TEXT NOT NULL CHECK (c9  IN ('pass','fail')),
  c10 TEXT NOT NULL CHECK (c10 IN ('pass','fail')),
  c10_frequency       TEXT    NOT NULL DEFAULT '',
  advice              TEXT    NOT NULL DEFAULT '',
  assessee_name       TEXT    NOT NULL DEFAULT '',
  assessee_signature  TEXT,                             -- PNG data URL
  assessor_name       TEXT    NOT NULL DEFAULT '',
  assessor_signature  TEXT,                             -- PNG data URL
  photo_ids           TEXT    NOT NULL DEFAULT '[]',
  version             INTEGER NOT NULL DEFAULT 1,       -- ตรวจเวอร์ชันก่อนบันทึกทับ
  created_at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (user_id, client_id)
);
CREATE INDEX IF NOT EXISTS idx_surveys_user_date ON surveys(user_id, survey_date DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_surveys_user_moo ON surveys(user_id, moo);
