// API ผลตรวจคลอรีน — รายงานค่าตามที่กรอก (ยังไม่ตัดสินผ่าน/ไม่ผ่าน จนกว่าหน่วยงานจะกำหนดเกณฑ์)
import { HttpError } from './util.js';
import { validateChlorine, validateClientId } from './validate.js';
import { checkPhotoIds, parseIds } from './photos.js';

const COLS = 'id, client_id, sample_point, test_date, free_chlorine, value_text, inspector, notes, photo_ids, source, created_at';
const shape = (r) => (r ? { ...r, photo_ids: parseIds(r.photo_ids) } : r);

export async function listChlorine(env, user) {
  const { results } = await env.DB.prepare(
    `SELECT ${COLS} FROM chlorine_tests WHERE user_id = ?1 ORDER BY created_at DESC, id DESC LIMIT 2000`
  )
    .bind(user.id)
    .all();
  return { items: results.map(shape) };
}

export async function createChlorine(env, user, body) {
  const clientId = validateClientId(body.client_id);
  const v = validateChlorine(body);
  const perr = {};
  v.photo_ids = await checkPhotoIds(env, user, body.photo_ids, perr);
  if (perr.photos) throw new HttpError(400, perr.photos, perr);
  const row = await env.DB.prepare(
    `INSERT INTO chlorine_tests (user_id, client_id, sample_point, test_date, free_chlorine, value_text, inspector, notes, photo_ids)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
     ON CONFLICT(user_id, client_id) DO NOTHING
     RETURNING ${COLS}`
  )
    .bind(user.id, clientId, v.sample_point, v.test_date, v.free_chlorine, v.value_text, v.inspector, v.notes, v.photo_ids)
    .first();
  if (row) return { status: 201, data: { item: shape(row), duplicate: false } };
  const existing = await env.DB.prepare(`SELECT ${COLS} FROM chlorine_tests WHERE user_id = ?1 AND client_id = ?2`)
    .bind(user.id, clientId)
    .first();
  return { status: 200, data: { item: shape(existing), duplicate: true } };
}

export function legacyChlorineStatement(env, user, rec) {
  const clientId = validateClientId(rec.client_id);
  const v = validateChlorine(rec, { legacy: true });
  return env.DB.prepare(
    `INSERT INTO chlorine_tests (user_id, client_id, sample_point, test_date, free_chlorine, value_text, inspector, notes, source, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'localStorage', COALESCE(?9, strftime('%Y-%m-%dT%H:%M:%fZ','now')))
     ON CONFLICT(user_id, client_id) DO NOTHING`
  ).bind(user.id, clientId, v.sample_point, v.test_date, v.free_chlorine, v.value_text, v.inspector, v.notes,
    typeof rec.created_at === 'string' && !Number.isNaN(Date.parse(rec.created_at)) ? new Date(rec.created_at).toISOString() : null);
}
