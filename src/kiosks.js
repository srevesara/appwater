// ทะเบียนตู้น้ำ — เพิ่ม/แก้ไขรหัสตู้ สถานที่ พิกัด และแสดงสรุปประวัติการตรวจของแต่ละตู้
import { HttpError, todayBangkok } from './util.js';

function validateKiosk(body) {
  if (!body || typeof body !== 'object') throw new HttpError(400, 'ข้อมูลไม่ถูกต้อง');
  const errors = {};
  const str = (v) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');
  const code = str(body.code).toUpperCase();
  const location = str(body.location);
  if (!code) errors.code = 'กรุณากรอกรหัสตู้';
  else if (code.length > 40) errors.code = 'รหัสตู้ยาวเกิน 40 ตัวอักษร';
  if (!location) errors.location = 'กรุณากรอกสถานที่';
  else if (location.length > 200) errors.location = 'สถานที่ยาวเกิน 200 ตัวอักษร';
  const n = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
  const lat = n(body.lat), lng = n(body.lng);
  if ((lat === null) !== (lng === null)) errors.coords = 'กรุณากรอกทั้งละติจูดและลองจิจูด หรือเว้นว่างทั้งคู่';
  else if (lat !== null && (!Number.isFinite(lat) || lat < -90 || lat > 90)) errors.lat = 'ละติจูดต้องอยู่ระหว่าง -90 ถึง 90';
  else if (lng !== null && (!Number.isFinite(lng) || lng < -180 || lng > 180)) errors.lng = 'ลองจิจูดต้องอยู่ระหว่าง -180 ถึง 180';
  if (Object.keys(errors).length) throw new HttpError(400, 'กรุณาตรวจสอบข้อมูลตู้', errors);
  return { code, location, lat: lat === null ? null : Math.round(lat * 1e7) / 1e7, lng: lng === null ? null : Math.round(lng * 1e7) / 1e7 };
}

function escapeLike(s) {
  return s.replace(/[\\%_]/g, (c) => '\\' + c);
}

export async function listKiosks(env, user, url) {
  const binds = [user.id, todayBangkok()];
  let where = '';
  const q = (url.searchParams.get('q') || '').trim().slice(0, 100);
  if (q) {
    binds.push(`%${escapeLike(q)}%`);
    where = ` AND (k.code LIKE ?3 ESCAPE '\\' OR k.location LIKE ?3 ESCAPE '\\')`;
  }
  const { results } = await env.DB.prepare(
    `WITH latest AS (
       SELECT kiosk_code, inspect_date, follow_up_date,
         CASE WHEN item1='pass' AND item2='pass' AND item3='pass' AND item4='pass' AND item5='pass' AND item6='pass' THEN 'pass'
              WHEN follow_up_done = 1 THEN 'done' ELSE 'follow' END AS status,
         COUNT(*) OVER (PARTITION BY kiosk_code) AS n,
         ROW_NUMBER() OVER (PARTITION BY kiosk_code ORDER BY inspect_date DESC, created_at DESC, id DESC) AS rn
       FROM water_inspections WHERE user_id = ?1
     ),
     sv AS (
       SELECT kiosk_code, id, seq_no, survey_date,
         (c1='pass')+(c2='pass')+(c3='pass')+(c4='pass')+(c5='pass')+(c6='pass')+(c7='pass')+(c8='pass')+(c9='pass')+(c10='pass') AS pass_count,
         COUNT(*) OVER (PARTITION BY kiosk_code) AS n,
         ROW_NUMBER() OVER (PARTITION BY kiosk_code ORDER BY survey_date DESC, created_at DESC, id DESC) AS rn
       FROM surveys WHERE user_id = ?1 AND kiosk_code <> ''
     )
     SELECT k.id, k.code, k.location, k.lat, k.lng, k.created_at, k.updated_at,
            COALESCE(l.n, 0) AS inspections, l.inspect_date AS last_inspect_date, l.status AS last_status,
            CASE WHEN l.status = 'follow' AND l.follow_up_date IS NOT NULL AND l.follow_up_date < ?2 THEN 1 ELSE 0 END AS follow_overdue,
            COALESCE(s.n, 0) AS surveys, s.id AS last_survey_id, s.seq_no AS last_survey_seq, s.survey_date AS last_survey_date,
            s.pass_count AS last_survey_pass
       FROM kiosks k LEFT JOIN latest l ON l.kiosk_code = k.code AND l.rn = 1
                     LEFT JOIN sv s ON s.kiosk_code = k.code AND s.rn = 1
      WHERE k.user_id = ?1${where}
      ORDER BY k.code`
  ).bind(...binds).all();
  return { items: results.map((r) => ({ ...r, follow_overdue: !!r.follow_overdue })) };
}

export async function createKiosk(env, user, body) {
  const v = validateKiosk(body);
  const row = await env.DB.prepare(
    `INSERT INTO kiosks (user_id, code, location, lat, lng) VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT(user_id, code) DO NOTHING RETURNING id, code, location, lat, lng`
  ).bind(user.id, v.code, v.location, v.lat, v.lng).first();
  if (!row) throw new HttpError(409, 'มีรหัสตู้นี้ในทะเบียนแล้ว', { code: 'มีรหัสตู้นี้ในทะเบียนแล้ว' });
  return { item: row };
}

export async function updateKiosk(env, user, id, body) {
  const v = validateKiosk(body);
  const cur = await env.DB.prepare('SELECT code FROM kiosks WHERE id = ?1 AND user_id = ?2').bind(id, user.id).first();
  if (!cur) throw new HttpError(404, 'ไม่พบตู้นี้ในทะเบียน');
  if (v.code !== cur.code) {
    const dup = await env.DB.prepare('SELECT id FROM kiosks WHERE user_id = ?1 AND code = ?2').bind(user.id, v.code).first();
    if (dup) throw new HttpError(409, 'มีรหัสตู้นี้ในทะเบียนแล้ว', { code: 'มีรหัสตู้นี้ในทะเบียนแล้ว' });
  }
  const stmts = [
    env.DB.prepare(`UPDATE kiosks SET code = ?3, location = ?4, lat = ?5, lng = ?6, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
                    WHERE id = ?1 AND user_id = ?2`).bind(id, user.id, v.code, v.location, v.lat, v.lng),
  ];
  // เปลี่ยนรหัสตู้ → ย้ายประวัติผลตรวจของรหัสเดิมให้ตามไปด้วย
  if (v.code !== cur.code) {
    stmts.push(env.DB.prepare('UPDATE water_inspections SET kiosk_code = ?3 WHERE user_id = ?1 AND kiosk_code = ?2').bind(user.id, cur.code, v.code));
    stmts.push(env.DB.prepare('UPDATE surveys SET kiosk_code = ?3 WHERE user_id = ?1 AND kiosk_code = ?2').bind(user.id, cur.code, v.code));
  }
  await env.DB.batch(stmts);
  return { item: { id, ...v } };
}

/** บันทึกผลตรวจตู้ที่ยังไม่อยู่ในทะเบียน → เพิ่มเข้าทะเบียนอัตโนมัติ (ไม่แก้ของเดิม) */
export function autoRegisterStatement(env, userId, code, location, lat, lng) {
  return env.DB.prepare(
    'INSERT INTO kiosks (user_id, code, location, lat, lng) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(user_id, code) DO NOTHING'
  ).bind(userId, code, location, lat, lng);
}
