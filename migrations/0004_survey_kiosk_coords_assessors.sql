-- Migration 0004: ผูกแบบสำรวจกับรหัสตู้, พิกัดตู้ (ตามแบบฟอร์มกระดาษ "ระบุพิกัด X = … Y = …"),
-- และลายเซ็นผู้ประเมินคนที่ 2–3 (แบบฟอร์มกระดาษมีช่องผู้ประเมิน 3 ช่อง)
-- เพิ่มคอลัมน์อย่างเดียว แบบประเมินเดิมยังอยู่ครบ (ค่าใหม่ว่าง/NULL)
ALTER TABLE surveys ADD COLUMN kiosk_code TEXT NOT NULL DEFAULT '';
ALTER TABLE surveys ADD COLUMN lat REAL;
ALTER TABLE surveys ADD COLUMN lng REAL;
ALTER TABLE surveys ADD COLUMN assessor2_name TEXT NOT NULL DEFAULT '';
ALTER TABLE surveys ADD COLUMN assessor2_signature TEXT;
ALTER TABLE surveys ADD COLUMN assessor3_name TEXT NOT NULL DEFAULT '';
ALTER TABLE surveys ADD COLUMN assessor3_signature TEXT;
CREATE INDEX IF NOT EXISTS idx_surveys_user_kiosk ON surveys(user_id, kiosk_code);
