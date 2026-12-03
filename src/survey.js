// API แบบสำรวจข้อมูลตู้น้ำหยอดเหรียญ — ตรวจข้อมูล/สิทธิ์ฝั่งเซิร์ฟเวอร์ ผูกพารามิเตอร์ทุกคำสั่ง
import { HttpError, todayBangkok } from './util.js';
import { isValidDate, validateClientId } from './validate.js';
import { checkPhotoIds, parseIds } from './photos.js';
import { requireAdmin } from './admin.js';
import { autoRegisterStatement } from './kiosks.js';

export const CRITERIA = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10'];
const PLACE_TYPES = ['home', 'shop', 'dorm', 'other'];
const SOURCES = ['pwa', 'village', 'shallow', 'artesian', 'other'];
const PHYSICAL = ['clear', 'turbid', 'sediment', 'odor'];
const SIG_MAX = 400_000;

const LIST_COLS = `id, client_id, seq_no, survey_date, owner_name, phone, address, place_type, place_type_other,
  house_no, moo, soi, water_sources, water_source_other, physical, treatment, treatment_method,
  c1, c2, c3, c4, c5, c6, c7, c8, c9, c10, c10_frequency, advice, assessee_name, assessor_name,
  photo_ids, version, created_at, updated_at, kiosk_code, lat, lng, assessor2_name, assessor3_name,
  assessee_signature IS NOT NULL AS has_assessee_signature, assessor_signature IS NOT NULL AS has_assessor_signature,
  assessor2_signature IS NOT NULL AS has_assessor2_signature, assessor3_signature IS NOT NULL AS has_assessor3_signature`;
const SIGNATURES = ['assessee_signature', 'assessor_signature', 'assessor2_signature', 'assessor3_signature'];
const PASS_SQL = CRITERIA.map((c) => `(${c}='pass')`).join(' + ');

function clean(v) {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  return String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
}

function shape(row, full) {
  if (!row) return row;
  const out = { ...row };
  out.water_sources = JSON.parse(row.water_sources);
  out.physical = JSON.parse(row.physical);
  out.photo_ids = parseIds(row.photo_ids);
  out.criteria = {};
  let pass = 0;
  for (const c of CRITERIA) {
    out.criteria[c] = row[c];
    if (row[c] === 'pass') pass++;
    delete out[c];
  }
  out.pass_count = pass;
  out.fail_count = CRITERIA.length - pass;
  if (full) {
    for (const f of SIGNATURES) out[`has_${f}`] = !!row[f];
  } else {
    for (const f of SIGNATURES) out[`has_${f}`] = !!row[`has_${f}`];
  }
  return out;
}

async function validateSurvey(env, user, body) {
  if (!body || typeof body !== 'object') throw new HttpError(400, 'ข้อมูลไม่ถูกต้อง');
  const errors = {};
  const out = {};
  const text = (field, label, max, required) => {
    const s = clean(body[field]);
    if (s === null) { errors[field] = `${label}ไม่ถูกต้อง`; return ''; }
    if (required && !s) errors[field] = `กรุณากรอก${label}`;
    else if (s.length > max) errors[field] = `${label}ยาวเกิน ${max} ตัวอักษร`;
    return s;
  };
  out.seq_no = text('seq_no', 'ลำดับที่', 20, true);
  out.owner_name = text('owner_name', 'ชื่อเจ้าของ/ผู้ครอบครอง', 150, true);
  out.phone = text('phone', 'เบอร์โทรศัพท์', 30, false);
  if (out.phone && !/^[0-9+\-\s()#,]+$/.test(out.phone)) errors.phone = 'เบอร์โทรศัพท์ใช้ได้เฉพาะตัวเลข และ + - ( ) ,';
  out.address = text('address', 'ที่อยู่', 300, false);
  out.house_no = text('house_no', 'เลขที่', 30, false);
  out.soi = text('soi', 'ซอย', 100, false);
  out.advice = text('advice', 'คำแนะนำ', 4000, false);
  out.assessee_name = text('assessee_name', 'ชื่อผู้รับการประเมิน', 150, false);
  out.assessor_name = text('assessor_name', 'ชื่อผู้ประเมิน', 150, false);
  out.assessor2_name = text('assessor2_name', 'ชื่อผู้ประเมินคนที่ 2', 150, false);
  out.assessor3_name = text('assessor3_name', 'ชื่อผู้ประเมินคนที่ 3', 150, false);
  out.kiosk_code = text('kiosk_code', 'รหัสตู้', 40, false).toUpperCase();
  // พิกัดตู้ (ไม่บังคับ) เก็บเป็นละติจูด/ลองจิจูด WGS84 — หน้าเว็บแปลงจาก UTM (X/Y) ให้
  const num = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
  const lat = num(body.lat), lng = num(body.lng);
  if ((lat === null) !== (lng === null)) errors.coords = 'กรุณาระบุพิกัดให้ครบทั้งสองค่า หรือเว้นว่างทั้งคู่';
  else if (lat !== null && (!Number.isFinite(lat) || lat < -90 || lat > 90)) errors.lat = 'ละติจูดต้องอยู่ระหว่าง -90 ถึง 90';
  else if (lng !== null && (!Number.isFinite(lng) || lng < -180 || lng > 180)) errors.lng = 'ลองจิจูดต้องอยู่ระหว่าง -180 ถึง 180';
  out.lat = lat === null || !Number.isFinite(lat) ? null : Math.round(lat * 1e7) / 1e7;
  out.lng = lng === null || !Number.isFinite(lng) ? null : Math.round(lng * 1e7) / 1e7;

  if (!isValidDate(body.survey_date) || body.survey_date < '2000-01-01') errors.survey_date = 'กรุณาเลือกวันที่สำรวจให้ถูกต้อง';
  else if (body.survey_date > todayBangkok()) errors.survey_date = 'วันที่สำรวจต้องไม่เป็นวันในอนาคต';
  out.survey_date = body.survey_date;

  const moo = Number(body.moo);
  if (!Number.isInteger(moo) || moo < 1 || moo > 6) errors.moo = 'กรุณาเลือกหมู่ที่';
  out.moo = moo;

  if (!PLACE_TYPES.includes(body.place_type)) errors.place_type = 'กรุณาเลือกสถานที่ตั้ง';
  out.place_type = body.place_type;
  out.place_type_other = out.place_type === 'other' ? text('place_type_other', 'รายละเอียดสถานที่ตั้ง (อื่น ๆ)', 150, true) : '';

  const multi = (field, allowed, label) => {
    const v = body[field];
    if (!Array.isArray(v) || !v.length) { errors[field] = `กรุณาเลือก${label}อย่างน้อย 1 ข้อ`; return []; }
    if (v.some((x) => !allowed.includes(x))) { errors[field] = `${label}ไม่ถูกต้อง`; return []; }
    return allowed.filter((x) => v.includes(x)); // เรียงตามแบบฟอร์ม ไม่ซ้ำ
  };
  out.water_sources = multi('water_sources', SOURCES, 'แหล่งน้ำที่นำมาใช้ในการผลิต');
  out.water_source_other = out.water_sources.includes('other') ? text('water_source_other', 'รายละเอียดแหล่งน้ำ (อื่น ๆ)', 150, true) : '';
  out.physical = multi('physical', PHYSICAL, 'ลักษณะทางกายภาพของน้ำ');

  if (!['yes', 'no'].includes(body.treatment)) errors.treatment = 'กรุณาเลือกการปรับปรุงคุณภาพน้ำเบื้องต้น';
  out.treatment = body.treatment;
  out.treatment_method = out.treatment === 'yes' ? text('treatment_method', 'วิธีปรับปรุงคุณภาพน้ำ', 200, true) : '';

  const crit = body.criteria && typeof body.criteria === 'object' ? body.criteria : {};
  const missing = [];
  for (const c of CRITERIA) {
    if (!['pass', 'fail'].includes(crit[c])) missing.push(c.slice(1));
    out[c] = crit[c];
  }
  if (missing.length) errors.criteria = `กรุณาประเมินให้ครบ 10 ข้อ (ยังไม่ได้ตอบข้อ ${missing.join(', ')})`;
  out.c10_frequency = text('c10_frequency', 'ความถี่ในการเปลี่ยนไส้กรอง (ข้อ 10)', 100, true);

  for (const f of SIGNATURES) {
    const v = body[f];
    if (v === undefined || v === null || v === '') { out[f] = null; continue; }
    if (typeof v !== 'string' || !/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(v) || v.length > SIG_MAX) {
      errors[f] = 'ลายเซ็นไม่ถูกต้องหรือมีขนาดใหญ่เกินไป';
      out[f] = null;
    } else out[f] = v;
  }

  out.photo_ids = await checkPhotoIds(env, user, body.photo_ids, errors);
  if (Object.keys(errors).length) throw new HttpError(400, 'กรุณาตรวจสอบข้อมูลในแบบสำรวจ', errors);
  out.water_sources = JSON.stringify(out.water_sources);
  out.physical = JSON.stringify(out.physical);
  return out;
}

const FIELDS = ['seq_no', 'survey_date', 'owner_name', 'phone', 'address', 'place_type', 'place_type_other', 'house_no',
  'moo', 'soi', 'water_sources', 'water_source_other', 'physical', 'treatment', 'treatment_method', ...CRITERIA,
  'c10_frequency', 'advice', 'assessee_name', 'assessee_signature', 'assessor_name', 'assessor_signature', 'photo_ids',
  'kiosk_code', 'lat', 'lng', 'assessor2_name', 'assessor2_signature', 'assessor3_name', 'assessor3_signature'];

export async function createSurvey(env, user, body) {
  const clientId = validateClientId(body && body.client_id);
  const existing = await env.DB.prepare('SELECT id FROM surveys WHERE user_id = ?1 AND client_id = ?2').bind(user.id, clientId).first();
  if (existing) return { status: 200, data: { item: await getSurvey(env, user, existing.id), duplicate: true } };
  const v = await validateSurvey(env, user, body);
  const cols = ['user_id', 'client_id', ...FIELDS];
  const vals = [user.id, clientId, ...FIELDS.map((f) => v[f])];
  const row = await env.DB.prepare(
    `INSERT INTO surveys (${cols.join(', ')}) VALUES (${cols.map((_, i) => `?${i + 1}`).join(', ')})
     ON CONFLICT(user_id, client_id) DO NOTHING RETURNING id`
  ).bind(...vals).first();
  const id = row ? row.id : (await env.DB.prepare('SELECT id FROM surveys WHERE user_id = ?1 AND client_id = ?2').bind(user.id, clientId).first()).id;
  // ระบุรหัสตู้ที่ยังไม่อยู่ในทะเบียน → เพิ่มเข้าทะเบียนให้ (ใช้ที่อยู่/ชื่อเจ้าของเป็นสถานที่)
  if (row && v.kiosk_code) await autoRegisterStatement(env, user.id, v.kiosk_code, v.address || v.owner_name, v.lat, v.lng).run();
  return { status: row ? 201 : 200, data: { item: await getSurvey(env, user, id), duplicate: !row } };
}

export async function updateSurvey(env, user, id, body) {
  requireAdmin(user);
  const version = Number(body && body.version);
  if (!Number.isInteger(version) || version < 1) throw new HttpError(400, 'ไม่พบเวอร์ชันของรายการที่แก้ไข');
  const v = await validateSurvey(env, user, body);
  const sets = FIELDS.map((f, i) => `${f} = ?${i + 4}`).join(', ');
  const res = await env.DB.prepare(
    `UPDATE surveys SET ${sets}, version = version + 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
     WHERE id = ?1 AND user_id = ?2 AND version = ?3`
  ).bind(id, user.id, version, ...FIELDS.map((f) => v[f])).run();
  if (!res.meta.changes) {
    const cur = await env.DB.prepare('SELECT version, updated_at FROM surveys WHERE id = ?1 AND user_id = ?2').bind(id, user.id).first();
    if (!cur) throw new HttpError(404, 'ไม่พบแบบประเมินนี้');
    throw new HttpError(409, 'แบบประเมินนี้ถูกแก้ไขจากอีกเครื่องหลังจากที่คุณเปิดฟอร์ม กรุณาโหลดข้อมูลล่าสุดแล้วแก้ไขใหม่',
      { version: cur.version, updated_at: cur.updated_at });
  }
  if (v.kiosk_code) await autoRegisterStatement(env, user.id, v.kiosk_code, v.address || v.owner_name, v.lat, v.lng).run();
  return { item: await getSurvey(env, user, id) };
}

export async function getSurvey(env, user, id) {
  const row = await env.DB.prepare(`SELECT * FROM surveys WHERE id = ?1 AND user_id = ?2`).bind(id, user.id).first();
  if (!row) throw new HttpError(404, 'ไม่พบแบบประเมินนี้');
  const out = shape(row, true);
  delete out.user_id;
  return out;
}

function escapeLike(s) {
  return s.replace(/[\\%_]/g, (c) => '\\' + c);
}

function filterSql(url, binds) {
  const where = [];
  const q = (url.searchParams.get('q') || '').trim().slice(0, 100);
  if (q) {
    binds.push(`%${escapeLike(q)}%`);
    const n = binds.length;
    where.push(`(seq_no LIKE ?${n} ESCAPE '\\' OR owner_name LIKE ?${n} ESCAPE '\\' OR house_no LIKE ?${n} ESCAPE '\\' OR soi LIKE ?${n} ESCAPE '\\' OR kiosk_code LIKE ?${n} ESCAPE '\\')`);
  }
  const moo = url.searchParams.get('moo');
  if (moo) {
    const m = Number(moo);
    if (!Number.isInteger(m) || m < 1 || m > 6) throw new HttpError(400, 'หมู่ที่ที่กรองไม่ถูกต้อง');
    binds.push(m);
    where.push(`moo = ?${binds.length}`);
  }
  return where.length ? ' AND ' + where.join(' AND ') : '';
}

export async function listSurveys(env, user, url) {
  const binds = [user.id];
  const extra = filterSql(url, binds);
  const { results } = await env.DB.prepare(
    `SELECT ${LIST_COLS} FROM surveys WHERE user_id = ?1${extra} ORDER BY survey_date DESC, created_at DESC, id DESC LIMIT 5000`
  ).bind(...binds).all();
  return { items: results.map((r) => shape(r, false)) };
}

/** สรุปรายหมู่บ้าน: ร้อยละผ่าน = ข้อที่ผ่านทั้งหมด / (จำนวนแบบประเมิน × 10) × 100 */
export async function summarySurveys(env, user, url) {
  const binds = [user.id];
  const extra = filterSql(url, binds);
  const { results } = await env.DB.prepare(
    `SELECT moo, COUNT(*) AS forms, SUM(${PASS_SQL}) AS pass_items FROM surveys WHERE user_id = ?1${extra} GROUP BY moo`
  ).bind(...binds).all();
  const villages = [];
  let forms = 0, pass = 0;
  for (let m = 1; m <= 6; m++) {
    const r = results.find((x) => x.moo === m) || { forms: 0, pass_items: 0 };
    const total = r.forms * 10;
    villages.push({ moo: m, forms: r.forms, pass_items: r.pass_items || 0, fail_items: total - (r.pass_items || 0),
      pass_percent: total ? Math.round(((r.pass_items || 0) / total) * 10000) / 100 : null });
    forms += r.forms; pass += r.pass_items || 0;
  }
  const total = forms * 10;
  return { villages, overall: { forms, pass_items: pass, fail_items: total - pass, pass_percent: total ? Math.round((pass / total) * 10000) / 100 : null } };
}
