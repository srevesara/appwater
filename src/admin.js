// รหัสแอดมิน: เจ้าของบัญชีตั้งครั้งแรกบนเว็บ ใช้ยืนยันก่อนแก้ไขผลประเมินที่บันทึกแล้ว
// - เก็บเป็น salted PBKDF2 hash (แยกจากรหัสผ่านเข้าสู่ระบบ)
// - จำกัดจำนวนครั้งที่ลองผิด แล้วล็อกชั่วคราว
// - โหมดแอดมินผูกกับเซสชัน (คุกกี้เดิม) และหมดอายุเอง
import { HttpError } from './util.js';
import { hashPassword, verifyPassword, iterationsFor } from './auth.js';

export const ADMIN_MINUTES = 30;
const MAX_FAILED = 5;
const LOCK_MINUTES = 15;

function checkNewPassword(pw, confirm) {
  const errors = {};
  if (typeof pw !== 'string' || pw.length < 8) errors.password = 'รหัสแอดมินต้องมีอย่างน้อย 8 ตัวอักษร';
  else if (pw.length > 200) errors.password = 'รหัสแอดมินยาวเกินไป';
  if (pw !== confirm) errors.confirm = 'ยืนยันรหัสแอดมินไม่ตรงกัน';
  if (Object.keys(errors).length) throw new HttpError(400, 'กรุณาตรวจสอบรหัสแอดมิน', errors);
}

async function activate(env, user) {
  const until = new Date(Date.now() + ADMIN_MINUTES * 60_000).toISOString();
  await env.DB.prepare('UPDATE sessions SET admin_until = ?1 WHERE token_hash = ?2 AND user_id = ?3')
    .bind(until, user.session_hash, user.id)
    .run();
  return until;
}

/** ตั้งรหัสแอดมินครั้งแรก — ต้องยืนยันด้วยรหัสผ่านเข้าสู่ระบบของบัญชี */
export async function setupAdmin(env, user, body) {
  const row = await env.DB.prepare('SELECT password_hash, admin_hash FROM users WHERE id = ?1').bind(user.id).first();
  if (row.admin_hash) throw new HttpError(409, 'บัญชีนี้ตั้งรหัสแอดมินแล้ว กรุณาใช้เมนูเข้าสู่ระบบแอดมิน');
  if (typeof body.account_password !== 'string' || !(await verifyPassword(body.account_password, row.password_hash))) {
    throw new HttpError(403, 'รหัสผ่านเข้าสู่ระบบไม่ถูกต้อง', { account_password: 'รหัสผ่านเข้าสู่ระบบไม่ถูกต้อง' });
  }
  checkNewPassword(body.password, body.confirm);
  const hash = await hashPassword(body.password, iterationsFor(env));
  // ตั้งได้ครั้งเดียว: เงื่อนไข admin_hash IS NULL กันการเขียนทับพร้อมกันจากสองเครื่อง
  const res = await env.DB.prepare('UPDATE users SET admin_hash = ?1, admin_failed = 0, admin_locked_until = NULL WHERE id = ?2 AND admin_hash IS NULL')
    .bind(hash, user.id)
    .run();
  if (!res.meta.changes) throw new HttpError(409, 'บัญชีนี้ตั้งรหัสแอดมินแล้ว');
  return { admin_until: await activate(env, user) };
}

export async function adminLogin(env, user, body) {
  const row = await env.DB.prepare('SELECT admin_hash, admin_failed, admin_locked_until FROM users WHERE id = ?1').bind(user.id).first();
  if (!row.admin_hash) throw new HttpError(409, 'ยังไม่ได้ตั้งรหัสแอดมิน');
  const now = new Date().toISOString();
  if (row.admin_locked_until && row.admin_locked_until > now) {
    throw new HttpError(429, 'ใส่รหัสแอดมินผิดหลายครั้ง ระบบล็อกชั่วคราว 15 นาที กรุณาลองใหม่ภายหลัง');
  }
  const pw = typeof body.password === 'string' ? body.password : '';
  if (!pw || pw.length > 200 || !(await verifyPassword(pw, row.admin_hash))) {
    const failed = (row.admin_failed || 0) + 1;
    const lock = failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MINUTES * 60_000).toISOString() : null;
    await env.DB.prepare('UPDATE users SET admin_failed = ?1, admin_locked_until = ?2 WHERE id = ?3')
      .bind(lock ? 0 : failed, lock, user.id)
      .run();
    if (lock) throw new HttpError(429, 'ใส่รหัสแอดมินผิดหลายครั้ง ระบบล็อกชั่วคราว 15 นาที');
    throw new HttpError(401, `รหัสแอดมินไม่ถูกต้อง (ลองได้อีก ${MAX_FAILED - failed} ครั้ง)`);
  }
  await env.DB.prepare('UPDATE users SET admin_failed = 0, admin_locked_until = NULL WHERE id = ?1').bind(user.id).run();
  return { admin_until: await activate(env, user) };
}

export async function adminLogout(env, user) {
  await env.DB.prepare('UPDATE sessions SET admin_until = NULL WHERE token_hash = ?1 AND user_id = ?2')
    .bind(user.session_hash, user.id)
    .run();
  return { ok: true };
}

/** เปลี่ยนรหัสแอดมิน — ต้องใส่รหัสแอดมินเดิม (นับรวมในการจำกัดจำนวนครั้ง) */
export async function changeAdmin(env, user, body) {
  await adminLogin(env, user, { password: body.current });
  checkNewPassword(body.password, body.confirm);
  const hash = await hashPassword(body.password, iterationsFor(env));
  await env.DB.prepare('UPDATE users SET admin_hash = ?1 WHERE id = ?2').bind(hash, user.id).run();
  // ยกเลิกโหมดแอดมินในเครื่องอื่นของบัญชีนี้ คงไว้เฉพาะเครื่องที่เปลี่ยนรหัส
  await env.DB.prepare('UPDATE sessions SET admin_until = NULL WHERE user_id = ?1 AND token_hash <> ?2')
    .bind(user.id, user.session_hash)
    .run();
  return { admin_until: await activate(env, user) };
}

export function requireAdmin(user) {
  if (!user.admin_active) throw new HttpError(403, 'ต้องเข้าสู่ระบบแอดมินก่อนแก้ไขผลประเมินที่บันทึกแล้ว', { admin: 'required' });
}
