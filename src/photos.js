// รูปถ่าย: เก็บไฟล์ใน Cloudflare R2 (binding PHOTOS) และข้อมูลอ้างอิง/เจ้าของใน D1
// ดาวน์โหลดได้เฉพาะเจ้าของบัญชี ผ่าน /api/photos/:id (ไม่มี URL สาธารณะ)
import { HttpError } from './util.js';
import { validateClientId } from './validate.js';

export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
export const MAX_PHOTOS_PER_RECORD = 6;
const TYPES = ['image/jpeg', 'image/png', 'image/webp'];

function sniff(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
  return null;
}

export async function uploadPhoto(request, env, user, url) {
  const clientId = validateClientId(url.searchParams.get('client_id'));
  const declared = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!TYPES.includes(declared)) throw new HttpError(415, 'รองรับเฉพาะไฟล์รูป JPEG, PNG หรือ WebP');
  const len = Number(request.headers.get('content-length') || 0);
  if (len > MAX_PHOTO_BYTES) throw new HttpError(413, 'รูปมีขนาดใหญ่เกิน 5 MB');

  const existing = await env.DB.prepare('SELECT id, content_type, size_bytes FROM photos WHERE user_id = ?1 AND client_id = ?2')
    .bind(user.id, clientId)
    .first();
  if (existing) return { status: 200, data: { photo: existing, duplicate: true } };

  const buf = new Uint8Array(await request.arrayBuffer());
  if (buf.byteLength === 0) throw new HttpError(400, 'ไม่พบข้อมูลรูป');
  if (buf.byteLength > MAX_PHOTO_BYTES) throw new HttpError(413, 'รูปมีขนาดใหญ่เกิน 5 MB');
  const actual = sniff(buf);
  if (!actual || actual !== declared) throw new HttpError(415, 'ไฟล์ไม่ใช่รูปภาพที่รองรับ');

  const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[actual];
  const key = `u${user.id}/${crypto.randomUUID()}.${ext}`;
  await env.PHOTOS.put(key, buf, { httpMetadata: { contentType: actual } });
  const row = await env.DB.prepare(
    `INSERT INTO photos (user_id, client_id, r2_key, content_type, size_bytes) VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT(user_id, client_id) DO NOTHING RETURNING id, content_type, size_bytes`
  )
    .bind(user.id, clientId, key, actual, buf.byteLength)
    .first();
  if (row) return { status: 201, data: { photo: row, duplicate: false } };
  // อัปโหลดซ้ำพร้อมกัน: ลบไฟล์ที่เพิ่งใส่ แล้วคืนรายการเดิม
  await env.PHOTOS.delete(key);
  const again = await env.DB.prepare('SELECT id, content_type, size_bytes FROM photos WHERE user_id = ?1 AND client_id = ?2')
    .bind(user.id, clientId)
    .first();
  return { status: 200, data: { photo: again, duplicate: true } };
}

export async function getPhoto(env, user, id) {
  const row = await env.DB.prepare('SELECT r2_key, content_type FROM photos WHERE id = ?1 AND user_id = ?2').bind(id, user.id).first();
  if (!row) throw new HttpError(404, 'ไม่พบรูปนี้');
  const obj = await env.PHOTOS.get(row.r2_key);
  if (!obj) throw new HttpError(404, 'ไม่พบไฟล์รูป');
  return new Response(obj.body, {
    headers: {
      'content-type': row.content_type,
      'cache-control': 'private, max-age=86400',
      'x-content-type-options': 'nosniff',
      'content-disposition': 'inline',
    },
  });
}

/** ตรวจว่า photo_ids เป็นรูปของบัญชีนี้ทั้งหมด แล้วคืนเป็น JSON string */
export async function checkPhotoIds(env, user, ids, errors) {
  if (ids === undefined || ids === null) return '[]';
  if (!Array.isArray(ids) || ids.some((x) => !Number.isSafeInteger(x) || x <= 0)) {
    errors.photos = 'ข้อมูลรูปถ่ายไม่ถูกต้อง';
    return '[]';
  }
  const unique = [...new Set(ids)];
  if (unique.length > MAX_PHOTOS_PER_RECORD) {
    errors.photos = `แนบรูปได้ไม่เกิน ${MAX_PHOTOS_PER_RECORD} รูป`;
    return '[]';
  }
  if (!unique.length) return '[]';
  const ph = unique.map((_, i) => `?${i + 2}`).join(',');
  const { results } = await env.DB.prepare(`SELECT id FROM photos WHERE user_id = ?1 AND id IN (${ph})`)
    .bind(user.id, ...unique)
    .all();
  if (results.length !== unique.length) {
    errors.photos = 'พบรูปที่ไม่ใช่ของบัญชีนี้ หรือรูปถูกลบไปแล้ว';
    return '[]';
  }
  return JSON.stringify(unique);
}

export function parseIds(s) {
  try {
    const v = JSON.parse(s || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
