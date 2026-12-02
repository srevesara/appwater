#!/usr/bin/env node
// สร้างบัญชีเจ้าหน้าที่ หรือรีเซ็ตรหัสผ่านในฐานข้อมูล D1
// ใช้งาน:
//   npm run user:add:local  -- <username> "<ชื่อ-นามสกุล>"     (ฐานข้อมูลในเครื่อง)
//   npm run user:add:remote -- <username> "<ชื่อ-นามสกุล>"     (ฐานข้อมูลจริงบน Cloudflare)
// ระบบจะถามรหัสผ่าน (หรือส่งผ่านตัวแปรสภาพแวดล้อม USER_PASSWORD)
// รหัสผ่านถูกแฮชด้วย PBKDF2-SHA256 ในเครื่องก่อนส่งขึ้นฐานข้อมูล
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import { writeFileSync, mkdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';

const args = process.argv.slice(2);
const target = args.find((a) => a === '--local' || a === '--remote');
const [username, displayName] = args.filter((a) => !a.startsWith('--'));
const role = args.includes('--admin') ? 'admin' : 'staff';

if (!target || !username || !displayName) {
  console.error('วิธีใช้: node scripts/create-user.mjs --local|--remote <username> "<ชื่อ-นามสกุล>" [--admin]');
  process.exit(1);
}
if (!/^[a-zA-Z0-9._-]{3,32}$/.test(username)) {
  console.error('ชื่อผู้ใช้ต้องเป็นอักษรอังกฤษ ตัวเลข . _ - ยาว 3–32 ตัว');
  process.exit(1);
}
if (displayName.length > 100) {
  console.error('ชื่อ-นามสกุลยาวเกิน 100 ตัวอักษร');
  process.exit(1);
}

async function askPassword() {
  if (process.env.USER_PASSWORD) return process.env.USER_PASSWORD;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ask = (s) => new Promise((r) => rl.question(s, r));
  const p1 = await ask('รหัสผ่าน (อย่างน้อย 8 ตัว): ');
  const p2 = await ask('ยืนยันรหัสผ่าน: ');
  rl.close();
  if (p1 !== p2) {
    console.error('รหัสผ่านไม่ตรงกัน');
    process.exit(1);
  }
  return p1;
}

const password = await askPassword();
if (password.length < 8) {
  console.error('รหัสผ่านต้องยาวอย่างน้อย 8 ตัวอักษร');
  process.exit(1);
}

// ต้องตรงกับ PBKDF2_ITERATIONS ใน wrangler.toml (ค่าเริ่มต้น 20000 เหมาะกับแพ็กเกจฟรี)
const iterations = Math.min(100000, Math.max(1000, Number(process.env.PBKDF2_ITERATIONS) || 20000));
const salt = randomBytes(16);
const hash = pbkdf2Sync(password, salt, iterations, 32, 'sha256');
const stored = `pbkdf2-sha256$${iterations}$${salt.toString('base64')}$${hash.toString('base64')}`;
const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;
const sql = `INSERT INTO users (username, display_name, password_hash, role)
VALUES (${lit(username)}, ${lit(displayName)}, ${lit(stored)}, ${lit(role)})
ON CONFLICT(username) DO UPDATE SET display_name = excluded.display_name, password_hash = excluded.password_hash,
  role = excluded.role, failed_logins = 0, locked_until = NULL;
-- ล้างเซสชันเดิมของบัญชีนี้ (บังคับเข้าสู่ระบบใหม่หลังรีเซ็ตรหัสผ่าน)
DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE username = ${lit(username)});
`;

const dir = join(process.cwd(), '.wrangler', 'tmp');
mkdirSync(dir, { recursive: true });
const file = join(dir, `user-${process.pid}.sql`);
writeFileSync(file, sql, { mode: 0o600 });
try {
  const extra = process.env.WRANGLER_CONFIG ? ['--config', process.env.WRANGLER_CONFIG] : [];
  const persist = process.env.WRANGLER_PERSIST_TO ? ['--persist-to', process.env.WRANGLER_PERSIST_TO] : [];
  execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', target, '--file', file, '--yes', ...extra, ...(target === '--local' ? persist : [])], { stdio: 'inherit' });
  console.log(`\nสร้าง/อัปเดตบัญชี "${username}" (${displayName}) เรียบร้อย`);
} finally {
  unlinkSync(file);
}
