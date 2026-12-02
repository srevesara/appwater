-- Migration 0003: เก็บไฟล์รูปถ่ายในฐานข้อมูล D1 (ใช้เมื่อไม่ได้ตั้งค่า R2 — แพ็กเกจฟรีไม่ต้องผูกบัตร)
-- เพิ่มตารางใหม่อย่างเดียว ไม่แก้ข้อมูลเดิม รูปที่อยู่ใน R2 อยู่ที่เดิม (photos.r2_key ไม่ขึ้นต้นด้วย "d1:")
CREATE TABLE IF NOT EXISTS photo_blobs (
  photo_id INTEGER PRIMARY KEY REFERENCES photos(id),
  data     BLOB    NOT NULL
);
