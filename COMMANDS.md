# คำสั่งทั้งหมด (ภาษาไทย)

คำสั่งทั้งหมดพิมพ์ใน **Terminal** (macOS/Linux) หรือ **PowerShell / Command Prompt** (Windows) บนคอมพิวเตอร์ของคุณ
พิมพ์ทีละคำสั่ง รอให้เสร็จก่อนพิมพ์คำสั่งถัดไป

---

## 0. เตรียมเครื่อง (ทำครั้งเดียว)

1. ติดตั้ง **Node.js** รุ่น 20 ขึ้นไป จาก https://nodejs.org (เลือก LTS)
2. ติดตั้ง **Git** จาก https://git-scm.com
3. ตรวจว่าติดตั้งแล้ว:

```bash
node -v
```

```bash
git --version
```

---

## 1. ดาวน์โหลดโค้ดจาก GitHub

```bash
git clone https://github.com/srevesara/appwater.git
```

```bash
cd appwater
```

```bash
npm install
```

---

## 2. รันในเครื่องเพื่อทดลอง (ไม่ต้องใช้อินเทอร์เน็ตหลังติดตั้ง)

สร้างตารางในฐานข้อมูลทดลองในเครื่อง:

```bash
npm run db:migrate:local
```

สร้างบัญชีเจ้าหน้าที่ (ระบบจะถามรหัสผ่าน 2 ครั้ง):

```bash
npm run user:add:local -- somchai "สมชาย ใจดี"
```

เปิดเว็บในเครื่อง:

```bash
npm run dev
```

แล้วเปิดเบราว์เซอร์ไปที่ http://localhost:8787 เข้าสู่ระบบด้วย `somchai` และรหัสที่ตั้งไว้
กด `Ctrl + C` ใน Terminal เพื่อปิด

---

## 3. นำขึ้นใช้งานจริงบน Cloudflare (ฟรี)

เข้าสู่ระบบ Cloudflare (จะเปิดเบราว์เซอร์ให้กดอนุญาต — ไม่ต้องสร้าง API Token เอง):

```bash
npx wrangler login
```

สร้างฐานข้อมูล (ถ้าสร้างในแดชบอร์ดไว้แล้วให้ข้ามคำสั่งนี้):

```bash
npx wrangler d1 create choengthale-water
```

นำ `database_id` ที่ได้ (หรือ Database ID จากแดชบอร์ด) ไปใส่ในไฟล์ `wrangler.toml` แทน `00000000-0000-0000-0000-000000000000` แล้วบันทึกไฟล์

สร้างตารางในฐานข้อมูลจริง:

```bash
npm run db:migrate:remote
```

นำเว็บขึ้นออนไลน์ (จะได้ลิงก์ `https://choengthale-water.<ชื่อบัญชี>.workers.dev`):

```bash
npm run deploy
```

สร้างบัญชีเจ้าหน้าที่บนเว็บจริง (ทำทีละคน คำสั่งเดียวกันใช้รีเซ็ตรหัสผ่านได้):

```bash
npm run user:add:remote -- somchai "สมชาย ใจดี"
```

จากนั้นเข้าเว็บ แล้วกด **ตั้งรหัสแอดมิน** ที่ด้านล่างเมนูซ้าย

---

## 4. คำสั่งที่ใช้บ่อยหลังขึ้นเว็บแล้ว

อัปเดตเว็บหลังแก้โค้ด:

```bash
npm run deploy
```

มีไฟล์ migration ใหม่ (เช่นได้โค้ดเวอร์ชันใหม่จาก GitHub):

```bash
git pull
```

```bash
npm install
```

```bash
npm run db:migrate:remote
```

```bash
npm run deploy
```

สำรองข้อมูลทั้งหมดเป็นไฟล์ (ควรทำก่อนอัปเดตทุกครั้ง):

```bash
npx wrangler d1 export choengthale-water --remote --output backup.sql
```

ดูบันทึกการทำงานของเว็บแบบสด (ใช้ตอนหาสาเหตุปัญหา):

```bash
npx wrangler tail
```

---

## 5. ตั้งค่าเพิ่มเติม (ไม่บังคับ)

เปิดให้เจ้าหน้าที่สมัครบัญชีเองด้วยรหัสลงทะเบียน (ระบบจะถามรหัสที่ต้องการ):

```bash
npx wrangler secret put REGISTRATION_CODE
```

ปิดการสมัครเอง:

```bash
npx wrangler secret delete REGISTRATION_CODE
```

เปลี่ยนไปเก็บรูปใน R2 (ต้องเปิดใช้ R2 ในบัญชี Cloudflare ก่อน แล้วเอา `#` หน้าบล็อก `[[r2_buckets]]` ใน `wrangler.toml` ออก):

```bash
npm run r2:create
```

```bash
npm run deploy
```

---

## 6. ทดสอบระบบอัตโนมัติ (สำหรับผู้พัฒนา)

ทดสอบ API:

```bash
npm run test:api
```

ทดสอบผ่านเบราว์เซอร์จริง (ติดตั้งครั้งแรก 2 คำสั่งแรก):

```bash
npm i -D playwright
```

```bash
npx playwright install chromium
```

```bash
npm test
```

สร้างไฟล์ทดลองใช้ไฟล์เดียว `demo/water-survey-demo.html` ใหม่หลังแก้โค้ด:

```bash
npm run demo
```

คัดลอกไลบรารี (แผนที่ PDF ฟอนต์) ไปไว้ใน `public/vendor` ใหม่ หลังอัปเดตไลบรารี:

```bash
npm run vendor
```
