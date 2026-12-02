// API ผลตรวจตู้น้ำ — ทุกคำสั่ง SQL ใช้พารามิเตอร์ผูกค่า และจำกัดด้วย user_id ของผู้ที่เข้าสู่ระบบเสมอ
import { HttpError, todayBangkok } from './util.js';
import { validateWater, validateClientId, isValidDate, ITEM_KEYS } from './validate.js';
import { checkPhotoIds, parseIds } from './photos.js';
import { autoRegisterStatement } from './kiosks.js';

// สถานะคำนวณจากข้อมูล ณ วันนี้ (?1 = วันนี้ตามเวลาไทย)
const STATUS_SQL = `CASE
    WHEN item1='pass' AND item2='pass' AND item3='pass' AND item4='pass' AND item5='pass' AND item6='pass' THEN 'pass'
    WHEN follow_up_done = 1 THEN 'done'
    ELSE 'follow'
  END`;
// สถานะ "ต้องติดตาม" ที่เลยวันนัดแล้ว (แสดงเป็นหมายเหตุ ไม่ใช่สถานะแยก)
const OVERDUE_SQL = `CASE WHEN follow_up_done = 0 AND follow_up_date IS NOT NULL AND follow_up_date < ?1 THEN 1 ELSE 0 END`;

const COLS = `id, client_id, kiosk_code, location, inspect_date, inspector, lat, lng,
  item1, item2, item3, item4, item5, item6, notes, follow_up_date, follow_up_done, follow_up_done_at,
  source, photo_ids, created_at, updated_at`;

// ?1 = วันนี้, ?2 = user_id
const BASE_CTE = `WITH ranked AS (
  SELECT ${COLS}, ${STATUS_SQL} AS status, ${OVERDUE_SQL} AS overdue,
    ROW_NUMBER() OVER (PARTITION BY kiosk_code ORDER BY inspect_date DESC, created_at DESC, id DESC) AS rn
  FROM water_inspections WHERE user_id = ?2
)`;

const ORDER = 'ORDER BY inspect_date DESC, created_at DESC, id DESC';

function shape(row) {
  if (!row) return row;
  const items = {};
  for (const k of ITEM_KEYS) items[k] = row[k];
  const out = {
    id: row.id,
    client_id: row.client_id,
    kiosk_code: row.kiosk_code,
    location: row.location,
    inspect_date: row.inspect_date,
    inspector: row.inspector,
    lat: row.lat,
    lng: row.lng,
    items,
    notes: row.notes,
    follow_up_date: row.follow_up_date,
    follow_up_done: !!row.follow_up_done,
    follow_up_done_at: row.follow_up_done_at,
    status: row.status,
    follow_overdue: !!row.overdue,
    photo_ids: parseIds(row.photo_ids),
    is_latest: row.rn === 1,
    source: row.source,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
  return out;
}

async function getOne(env, userId, id) {
  const row = await env.DB.prepare(`${BASE_CTE} SELECT * FROM ranked WHERE id = ?3`)
    .bind(todayBangkok(), userId, id)
    .first();
  return shape(row);
}

function escapeLike(s) {
  return s.replace(/[\\%_]/g, (c) => '\\' + c);
}

export async function listWater(env, user, url) {
  const p = url.searchParams;
  const where = [];
  const binds = [todayBangkok(), user.id];
  const q = (p.get('q') || '').trim().slice(0, 100);
  if (q) {
    binds.push(`%${escapeLike(q)}%`);
    const n = binds.length;
    where.push(`(kiosk_code LIKE ?${n} ESCAPE '\\' OR location LIKE ?${n} ESCAPE '\\' OR inspector LIKE ?${n} ESCAPE '\\')`);
  }
  const from = p.get('from');
  if (from) {
    if (!isValidDate(from)) throw new HttpError(400, 'วันที่เริ่มต้นไม่ถูกต้อง');
    binds.push(from);
    where.push(`inspect_date >= ?${binds.length}`);
  }
  const to = p.get('to');
  if (to) {
    if (!isValidDate(to)) throw new HttpError(400, 'วันที่สิ้นสุดไม่ถูกต้อง');
    binds.push(to);
    where.push(`inspect_date <= ?${binds.length}`);
  }
  const status = p.get('status');
  if (status) {
    if (!['pass', 'follow', 'done'].includes(status)) throw new HttpError(400, 'สถานะที่กรองไม่ถูกต้อง');
    binds.push(status);
    where.push(`status = ?${binds.length}`);
  }
  if (p.get('latest') === '1') where.push('rn = 1');
  const sql = `${BASE_CTE} SELECT * FROM ranked ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ${ORDER} LIMIT 5000`;
  const { results } = await env.DB.prepare(sql).bind(...binds).all();
  return { items: results.map(shape), today: binds[0] };
}

export async function summaryWater(env, user) {
  const today = todayBangkok();
  const { results } = await env.DB.prepare(`${BASE_CTE} SELECT * FROM ranked WHERE rn = 1 ORDER BY kiosk_code`)
    .bind(today, user.id)
    .all();
  const counts = { kiosks: results.length, pass: 0, follow: 0, done: 0, follow_overdue: 0 };
  for (const r of results) {
    counts[r.status]++;
    if (r.overdue) counts.follow_overdue++;
  }
  const kiosks = results
    .filter((r) => r.lat !== null && r.lng !== null)
    .map((r) => ({ id: r.id, kiosk_code: r.kiosk_code, location: r.location, lat: r.lat, lng: r.lng, status: r.status, inspect_date: r.inspect_date }));
  return { counts, kiosks, today };
}

export async function getWater(env, user, id) {
  const rec = await getOne(env, user.id, id);
  if (!rec) throw new HttpError(404, 'ไม่พบรายการนี้');
  return { item: rec };
}

export async function createWater(env, user, body) {
  const clientId = validateClientId(body.client_id);
  const dupe = await env.DB.prepare('SELECT id FROM water_inspections WHERE user_id = ?1 AND client_id = ?2').bind(user.id, clientId).first();
  if (dupe) return { status: 200, data: { item: await getOne(env, user.id, dupe.id), duplicate: true } };
  const v = validateWater(body);
  const perr = {};
  v.photo_ids = await checkPhotoIds(env, user, body.photo_ids, perr);
  if (perr.photos) throw new HttpError(400, perr.photos, perr);
  const row = await env.DB.prepare(
    `INSERT INTO water_inspections
       (user_id, client_id, kiosk_code, location, inspect_date, inspector, lat, lng,
        item1, item2, item3, item4, item5, item6, notes, follow_up_date, follow_up_done, follow_up_done_at, photo_ids)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17,
             CASE WHEN ?17 = 1 THEN strftime('%Y-%m-%dT%H:%M:%fZ','now') ELSE NULL END, ?18)
     ON CONFLICT(user_id, client_id) DO NOTHING
     RETURNING id`
  )
    .bind(user.id, clientId, v.kiosk_code, v.location, v.inspect_date, v.inspector, v.lat, v.lng,
      v.item1, v.item2, v.item3, v.item4, v.item5, v.item6, v.notes, v.follow_up_date, v.follow_up_done, v.photo_ids)
    .first();
  if (row) await autoRegisterStatement(env, user.id, v.kiosk_code, v.location, v.lat, v.lng).run();
  if (row) return { status: 201, data: { item: await getOne(env, user.id, row.id), duplicate: false } };
  // ส่งซ้ำ (เช่น เน็ตหลุดแล้วกดใหม่) — คืนรายการเดิม ไม่สร้างใหม่
  const existing = await env.DB.prepare('SELECT id FROM water_inspections WHERE user_id = ?1 AND client_id = ?2')
    .bind(user.id, clientId)
    .first();
  return { status: 200, data: { item: await getOne(env, user.id, existing.id), duplicate: true } };
}

export async function updateWater(env, user, id, body) {
  const v = validateWater(body, { legacy: true });
  // อนุญาตวันที่ย้อนหลังเมื่อแก้ไข แต่ห้ามวันในอนาคต
  if (v.inspect_date > todayBangkok()) throw new HttpError(400, 'กรุณาตรวจสอบข้อมูลที่กรอก', { inspect_date: 'วันที่ตรวจต้องไม่เป็นวันในอนาคต' });
  const perr = {};
  v.photo_ids = await checkPhotoIds(env, user, body.photo_ids, perr);
  if (perr.photos) throw new HttpError(400, perr.photos, perr);
  const res = await env.DB.prepare(
    `UPDATE water_inspections SET
       kiosk_code = ?3, location = ?4, inspect_date = ?5, inspector = ?6, lat = ?7, lng = ?8,
       item1 = ?9, item2 = ?10, item3 = ?11, item4 = ?12, item5 = ?13, item6 = ?14, notes = ?15,
       follow_up_date = ?16,
       follow_up_done_at = CASE WHEN ?17 = 1 THEN COALESCE(CASE WHEN follow_up_done = 1 THEN follow_up_done_at END, strftime('%Y-%m-%dT%H:%M:%fZ','now')) ELSE NULL END,
       follow_up_done = ?17,
       photo_ids = ?18,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
     WHERE id = ?1 AND user_id = ?2`
  )
    .bind(id, user.id, v.kiosk_code, v.location, v.inspect_date, v.inspector, v.lat, v.lng,
      v.item1, v.item2, v.item3, v.item4, v.item5, v.item6, v.notes, v.follow_up_date, v.follow_up_done, v.photo_ids)
    .run();
  if (!res.meta || res.meta.changes === 0) throw new HttpError(404, 'ไม่พบรายการนี้');
  await autoRegisterStatement(env, user.id, v.kiosk_code, v.location, v.lat, v.lng).run();
  return { item: await getOne(env, user.id, id) };
}

export async function setFollowUp(env, user, id, body) {
  if (typeof body.done !== 'boolean') throw new HttpError(400, 'ต้องระบุ done เป็น true หรือ false');
  const current = await getOne(env, user.id, id);
  if (!current) throw new HttpError(404, 'ไม่พบรายการนี้');
  if (current.status === 'pass') throw new HttpError(400, 'รายการนี้ผ่านทุกข้อ ไม่ต้องติดตาม');
  await env.DB.prepare(
    `UPDATE water_inspections SET follow_up_done = ?3,
       follow_up_done_at = CASE WHEN ?3 = 1 THEN COALESCE(follow_up_done_at, strftime('%Y-%m-%dT%H:%M:%fZ','now')) ELSE NULL END,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
     WHERE id = ?1 AND user_id = ?2`
  )
    .bind(id, user.id, body.done ? 1 : 0)
    .run();
  return { item: await getOne(env, user.id, id) };
}

/** แปลงข้อมูลตู้น้ำจาก localStorage เวอร์ชันเดิมเป็นแถวสำหรับบันทึก (คืน null ถ้าไม่ถูกต้อง) */
export function legacyWaterStatement(env, user, rec) {
  const clientId = validateClientId(rec.client_id);
  const v = validateWater(rec, { legacy: true });
  return env.DB.prepare(
    `INSERT INTO water_inspections
       (user_id, client_id, kiosk_code, location, inspect_date, inspector, lat, lng,
        item1, item2, item3, item4, item5, item6, notes, follow_up_date, follow_up_done, source, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, 'localStorage',
             COALESCE(?18, strftime('%Y-%m-%dT%H:%M:%fZ','now')))
     ON CONFLICT(user_id, client_id) DO NOTHING`
  ).bind(user.id, clientId, v.kiosk_code, v.location, v.inspect_date, v.inspector, v.lat, v.lng,
    v.item1, v.item2, v.item3, v.item4, v.item5, v.item6, v.notes, v.follow_up_date, v.follow_up_done,
    typeof rec.created_at === 'string' && !Number.isNaN(Date.parse(rec.created_at)) ? new Date(rec.created_at).toISOString() : null);
}
