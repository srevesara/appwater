// การยืนยันตัวตน: รหัสผ่าน PBKDF2-SHA256 + เซสชันคุกกี้ HttpOnly (เก็บเฉพาะค่าแฮชของโทเคนในฐานข้อมูล)
import { HttpError, b64encode, b64decode, sha256Hex, timingSafeEqualStr, hex } from './util.js';

const SESSION_DAYS = 30;
const MAX_FAILED = 8;
const LOCK_MINUTES = 15;
// ค่าเริ่มต้นเหมาะกับแพ็กเกจฟรี (จำกัด CPU ประมาณ 10 ms ต่อคำขอ) — Workers รองรับสูงสุด 100,000 รอบ
const DEFAULT_ITERATIONS = 20000;

/** จำนวนรอบ PBKDF2 จากตัวแปร PBKDF2_ITERATIONS ใน wrangler.toml (1,000–100,000) */
export function iterationsFor(env) {
  const n = Number(env && env.PBKDF2_ITERATIONS);
  return Number.isInteger(n) && n >= 1000 ? Math.min(n, 100000) : DEFAULT_ITERATIONS;
}

async function pbkdf2(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
}

export async function hashPassword(password, iterations = DEFAULT_ITERATIONS) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const bits = await pbkdf2(password, salt, iterations);
  return `pbkdf2-sha256$${iterations}$${b64encode(salt)}$${b64encode(bits)}`;
}

export async function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2-sha256') return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 1000 || iterations > 100000) return false;
  const bits = await pbkdf2(password, b64decode(parts[2]), iterations);
  return timingSafeEqualStr(b64encode(bits), parts[3]);
}

// ใช้เมื่อไม่พบผู้ใช้ เพื่อให้เวลาตอบสนองใกล้เคียงกัน (ไม่เผยว่ามีชื่อผู้ใช้นี้หรือไม่)
const dummyHash = (n) => ['pbkdf2-sha256', n, 'AAAAAAAAAAAAAAAAAAAAAA==', 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='].join('$');

function cookieName(url) {
  return url.protocol === 'https:' ? '__Host-cwt_session' : 'cwt_session';
}

function readCookie(request, name) {
  const header = request.headers.get('cookie') || '';
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) return part.slice(idx + 1).trim();
  }
  return null;
}

function sessionCookie(url, token, maxAge) {
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  return `${cookieName(url)}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

export const USERNAME_RE = /^[a-zA-Z0-9._-]{3,32}$/;

function publicUser(u) {
  return { id: u.id, username: u.username, display_name: u.display_name, role: u.role };
}

async function createSession(env, url, userId) {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000).toISOString();
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?1, ?2, ?3)')
    .bind(await sha256Hex(token), userId, expires)
    .run();
  // เก็บกวาดเซสชันที่หมดอายุแล้วของผู้ใช้นี้
  await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?1 AND expires_at < ?2')
    .bind(userId, new Date().toISOString())
    .run();
  return sessionCookie(url, token, SESSION_DAYS * 86400);
}

export async function getSessionUser(request, env) {
  const url = new URL(request.url);
  const token = readCookie(request, cookieName(url));
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const tokenHash = await sha256Hex(token);
  const row = await env.DB.prepare(
    `SELECT u.id, u.username, u.display_name, u.role, u.admin_hash IS NOT NULL AS admin_configured,
            s.expires_at, s.admin_until
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?1`
  )
    .bind(tokenHash)
    .first();
  const now = new Date().toISOString();
  if (!row || row.expires_at < now) return null;
  const adminActive = !!row.admin_until && row.admin_until > now;
  return {
    ...publicUser(row),
    admin_configured: !!row.admin_configured,
    admin_active: adminActive,
    admin_until: adminActive ? row.admin_until : null,
    session_hash: tokenHash, // ใช้ภายในเซิร์ฟเวอร์เท่านั้น ไม่ส่งกลับไปที่หน้าเว็บ
  };
}

/** ข้อมูลผู้ใช้ที่ส่งกลับให้หน้าเว็บ (ไม่รวมค่าภายใน) */
export function clientUser(u) {
  if (!u) return null;
  const { session_hash, ...rest } = u; // eslint-disable-line no-unused-vars
  return rest;
}

export async function requireUser(request, env) {
  const user = await getSessionUser(request, env);
  if (!user) throw new HttpError(401, 'กรุณาเข้าสู่ระบบก่อนใช้งาน');
  return user;
}

export async function login(request, env, body) {
  const url = new URL(request.url);
  const username = typeof body.username === 'string' ? body.username.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!username || !password || password.length > 200 || username.length > 64) {
    throw new HttpError(400, 'กรุณากรอกชื่อผู้ใช้และรหัสผ่าน');
  }
  const user = await env.DB.prepare(
    'SELECT id, username, display_name, role, password_hash, failed_logins, locked_until FROM users WHERE username = ?1'
  )
    .bind(username)
    .first();
  const nowIso = new Date().toISOString();
  if (user && user.locked_until && user.locked_until > nowIso) {
    throw new HttpError(429, `บัญชีถูกล็อกชั่วคราวเนื่องจากใส่รหัสผ่านผิดหลายครั้ง กรุณาลองใหม่ภายหลัง`);
  }
  const ok = await verifyPassword(password, user ? user.password_hash : dummyHash(iterationsFor(env)));
  if (!user || !ok) {
    if (user) {
      const failed = (user.failed_logins || 0) + 1;
      const lock = failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MINUTES * 60_000).toISOString() : null;
      await env.DB.prepare('UPDATE users SET failed_logins = ?1, locked_until = ?2 WHERE id = ?3')
        .bind(lock ? 0 : failed, lock, user.id)
        .run();
    }
    throw new HttpError(401, 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง');
  }
  await env.DB.prepare('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ?1').bind(user.id).run();
  const cookie = await createSession(env, url, user.id);
  return { user: publicUser(user), cookie };
}

export async function logout(request, env) {
  const url = new URL(request.url);
  const token = readCookie(request, cookieName(url));
  if (token && /^[0-9a-f]{64}$/.test(token)) {
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?1').bind(await sha256Hex(token)).run();
  }
  return sessionCookie(url, '', 0);
}

/** ลงทะเบียนด้วยรหัสเชิญ (เปิดใช้เมื่อกำหนด secret REGISTRATION_CODE เท่านั้น) */
export async function register(request, env, body) {
  const url = new URL(request.url);
  const code = env.REGISTRATION_CODE;
  if (!code) throw new HttpError(403, 'ระบบปิดการสมัครด้วยตนเอง กรุณาติดต่อผู้ดูแลระบบเพื่อสร้างบัญชี');
  if (typeof body.code !== 'string' || !timingSafeEqualStr(body.code, code)) {
    throw new HttpError(403, 'รหัสลงทะเบียนไม่ถูกต้อง');
  }
  const username = typeof body.username === 'string' ? body.username.trim() : '';
  const displayName = typeof body.display_name === 'string' ? body.display_name.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const errors = {};
  if (!USERNAME_RE.test(username)) errors.username = 'ชื่อผู้ใช้ต้องเป็นอักษรอังกฤษ ตัวเลข . _ - ยาว 3–32 ตัว';
  if (!displayName || displayName.length > 100) errors.display_name = 'กรุณากรอกชื่อ-นามสกุล (ไม่เกิน 100 ตัวอักษร)';
  if (password.length < 8 || password.length > 200) errors.password = 'รหัสผ่านต้องยาวอย่างน้อย 8 ตัวอักษร';
  if (Object.keys(errors).length) throw new HttpError(400, 'ข้อมูลไม่ถูกต้อง', errors);
  const hash = await hashPassword(password, iterationsFor(env));
  const res = await env.DB.prepare(
    'INSERT INTO users (username, display_name, password_hash) VALUES (?1, ?2, ?3) ON CONFLICT(username) DO NOTHING RETURNING id, username, display_name, role'
  )
    .bind(username, displayName, hash)
    .first();
  if (!res) throw new HttpError(409, 'ชื่อผู้ใช้นี้ถูกใช้แล้ว', { username: 'ชื่อผู้ใช้นี้ถูกใช้แล้ว' });
  const cookie = await createSession(env, url, res.id);
  return { user: publicUser(res), cookie };
}
