-- อบต.เชิงทะเล · ระบบบันทึกผลตรวจน้ำ
-- Migration 0001: โครงสร้างเริ่มต้น (ผู้ใช้, เซสชัน, ผลตรวจตู้น้ำ, ผลตรวจคลอรีน)
-- migration นี้สร้างเฉพาะตารางที่ยังไม่มี (IF NOT EXISTS) จึงไม่ลบหรือเขียนทับข้อมูลเดิม

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  display_name  TEXT    NOT NULL,
  password_hash TEXT    NOT NULL,           -- pbkdf2-sha256$<iterations>$<salt b64>$<hash b64>
  role          TEXT    NOT NULL DEFAULT 'staff' CHECK (role IN ('staff', 'admin')),
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until  TEXT,
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash  TEXT PRIMARY KEY,             -- SHA-256 ของโทเคนในคุกกี้ (ไม่เก็บโทเคนจริง)
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  TEXT    NOT NULL,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- ผลตรวจตู้น้ำ
-- ผลรายข้อ item1..item6: 'pass' = ผ่าน, 'fix' = ต้องแก้ไข, 'pending' = ยังไม่ได้ตรวจ
CREATE TABLE IF NOT EXISTS water_inspections (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id          INTEGER NOT NULL REFERENCES users(id),
  client_id        TEXT    NOT NULL,        -- รหัสที่เบราว์เซอร์สร้าง ใช้กันบันทึกซ้ำ
  kiosk_code       TEXT    NOT NULL,
  location         TEXT    NOT NULL,
  inspect_date     TEXT    NOT NULL,        -- YYYY-MM-DD (เวลาไทย)
  inspector        TEXT    NOT NULL,
  lat              REAL,
  lng              REAL,
  item1            TEXT    NOT NULL DEFAULT 'pending' CHECK (item1 IN ('pass','fix','pending')),
  item2            TEXT    NOT NULL DEFAULT 'pending' CHECK (item2 IN ('pass','fix','pending')),
  item3            TEXT    NOT NULL DEFAULT 'pending' CHECK (item3 IN ('pass','fix','pending')),
  item4            TEXT    NOT NULL DEFAULT 'pending' CHECK (item4 IN ('pass','fix','pending')),
  item5            TEXT    NOT NULL DEFAULT 'pending' CHECK (item5 IN ('pass','fix','pending')),
  item6            TEXT    NOT NULL DEFAULT 'pending' CHECK (item6 IN ('pass','fix','pending')),
  notes            TEXT    NOT NULL DEFAULT '',
  follow_up_date   TEXT,                    -- YYYY-MM-DD หรือ NULL
  follow_up_done   INTEGER NOT NULL DEFAULT 0 CHECK (follow_up_done IN (0,1)),
  follow_up_done_at TEXT,
  source           TEXT    NOT NULL DEFAULT 'web' CHECK (source IN ('web','localStorage')),
  created_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (user_id, client_id),
  CHECK ((lat IS NULL AND lng IS NULL) OR (lat BETWEEN -90 AND 90 AND lng BETWEEN -180 AND 180)),
  CHECK (follow_up_date IS NULL OR follow_up_date >= inspect_date)
);
CREATE INDEX IF NOT EXISTS idx_water_user_date ON water_inspections(user_id, inspect_date DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_water_user_kiosk ON water_inspections(user_id, kiosk_code);

-- ผลตรวจคลอรีนอิสระคงเหลือ
CREATE TABLE IF NOT EXISTS chlorine_tests (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id        INTEGER NOT NULL REFERENCES users(id),
  client_id      TEXT    NOT NULL,
  sample_point   TEXT    NOT NULL,
  test_date      TEXT    NOT NULL,          -- YYYY-MM-DD (เวลาไทย)
  free_chlorine  REAL    NOT NULL CHECK (free_chlorine >= 0),  -- มก./ล.
  value_text     TEXT    NOT NULL,          -- ค่าตามที่กรอก เช่น "0", "0.50"
  inspector      TEXT    NOT NULL,
  notes          TEXT    NOT NULL DEFAULT '',
  source         TEXT    NOT NULL DEFAULT 'web' CHECK (source IN ('web','localStorage')),
  created_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (user_id, client_id)
);
CREATE INDEX IF NOT EXISTS idx_chlorine_user_created ON chlorine_tests(user_id, created_at DESC);
