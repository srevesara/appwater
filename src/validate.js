// ตรวจความถูกต้องของข้อมูลฝั่งเซิร์ฟเวอร์
import { HttpError, todayBangkok } from './util.js';

export const ITEM_KEYS = ['item1', 'item2', 'item3', 'item4', 'item5', 'item6'];
export const ITEM_VALUES = ['pass', 'fix', 'pending'];
export const CLIENT_ID_RE = /^[A-Za-z0-9:_-]{8,80}$/;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidDate(s) {
  if (typeof s !== 'string') return false;
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

function str(v, { field, label, max, required, errors }) {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string' && typeof v !== 'number') {
    errors[field] = `${label}ไม่ถูกต้อง`;
    return '';
  }
  // ตัดช่องว่างหัวท้ายและอักขระควบคุม (ยกเว้นขึ้นบรรทัดใหม่)
  const s = String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  if (required && !s) errors[field] = `กรุณากรอก${label}`;
  else if (s.length > max) errors[field] = `${label}ยาวเกิน ${max} ตัวอักษร`;
  return s;
}

function num(v) {
  if (v === '' || v === null || v === undefined) return null;
  const n = typeof v === 'number' ? v : Number(String(v).trim());
  return Number.isFinite(n) ? n : NaN;
}

/**
 * ตรวจข้อมูลผลตรวจตู้น้ำ
 * @param {object} body
 * @param {{legacy?: boolean}} opts legacy = ข้อมูลที่ย้ายจาก localStorage (อนุญาตวันที่ย้อนหลังใด ๆ)
 */
export function validateWater(body, opts = {}) {
  if (!body || typeof body !== 'object') throw new HttpError(400, 'ข้อมูลไม่ถูกต้อง');
  const errors = {};
  const today = todayBangkok();
  const out = {};
  out.kiosk_code = str(body.kiosk_code, { field: 'kiosk_code', label: 'รหัสตู้', max: 40, required: true, errors }).toUpperCase();
  out.location = str(body.location, { field: 'location', label: 'สถานที่ตั้ง', max: 200, required: true, errors });
  out.inspector = str(body.inspector, { field: 'inspector', label: 'ชื่อผู้ตรวจ', max: 100, required: true, errors });
  out.notes = str(body.notes, { field: 'notes', label: 'หมายเหตุ', max: 2000, required: false, errors });

  if (!isValidDate(body.inspect_date)) errors.inspect_date = 'กรุณาระบุวันที่ตรวจให้ถูกต้อง';
  else if (body.inspect_date < '2000-01-01') errors.inspect_date = 'วันที่ตรวจไม่ถูกต้อง';
  else if (!opts.legacy && body.inspect_date > today) errors.inspect_date = 'วันที่ตรวจต้องไม่เป็นวันในอนาคต';
  out.inspect_date = body.inspect_date;

  const lat = num(body.lat);
  const lng = num(body.lng);
  if ((lat === null) !== (lng === null)) {
    errors.coords = 'กรุณากรอกทั้งละติจูดและลองจิจูด หรือเว้นว่างทั้งคู่';
  } else if (lat !== null && (Number.isNaN(lat) || lat < -90 || lat > 90)) {
    errors.lat = 'ละติจูดต้องอยู่ระหว่าง -90 ถึง 90';
  } else if (lng !== null && (Number.isNaN(lng) || lng < -180 || lng > 180)) {
    errors.lng = 'ลองจิจูดต้องอยู่ระหว่าง -180 ถึง 180';
  }
  out.lat = lat === null || Number.isNaN(lat) ? null : Math.round(lat * 1e7) / 1e7;
  out.lng = lng === null || Number.isNaN(lng) ? null : Math.round(lng * 1e7) / 1e7;

  const items = body.items && typeof body.items === 'object' ? body.items : {};
  let checked = 0;
  for (const k of ITEM_KEYS) {
    const v = items[k] === undefined ? 'pending' : items[k];
    if (!ITEM_VALUES.includes(v)) {
      errors.items = 'ผลตรวจรายข้อไม่ถูกต้อง';
      out[k] = 'pending';
    } else {
      out[k] = v;
      if (v !== 'pending') checked++;
    }
  }
  if (!errors.items && checked === 0) errors.items = 'กรุณาเลือกผลตรวจอย่างน้อย 1 ข้อ';
  const allPass = ITEM_KEYS.every((k) => out[k] === 'pass');

  let follow = body.follow_up_date;
  if (follow === '' || follow === undefined) follow = null;
  if (follow !== null) {
    if (!isValidDate(follow)) errors.follow_up_date = 'วันนัดติดตามไม่ถูกต้อง';
    else if (isValidDate(out.inspect_date) && follow < out.inspect_date)
      errors.follow_up_date = 'วันนัดติดตามต้องตรงกับหรืออยู่หลังวันที่ตรวจ';
  }
  out.follow_up_date = allPass ? null : follow;
  out.follow_up_done = !allPass && (body.follow_up_done === true || body.follow_up_done === 1) ? 1 : 0;

  if (Object.keys(errors).length) throw new HttpError(400, 'กรุณาตรวจสอบข้อมูลที่กรอก', errors);
  return out;
}

const CHLORINE_RE = /^(\d{1,3}(\.\d{1,4})?|\.\d{1,4})$/;

export function validateChlorine(body, opts = {}) {
  if (!body || typeof body !== 'object') throw new HttpError(400, 'ข้อมูลไม่ถูกต้อง');
  const errors = {};
  const out = {};
  out.sample_point = str(body.sample_point, { field: 'sample_point', label: 'จุดเก็บตัวอย่าง', max: 200, required: true, errors });
  out.inspector = str(body.inspector, { field: 'inspector', label: 'ชื่อผู้ตรวจ', max: 100, required: true, errors });
  out.notes = str(body.notes, { field: 'notes', label: 'หมายเหตุ', max: 2000, required: false, errors });
  if (!isValidDate(body.test_date)) errors.test_date = 'กรุณาระบุวันที่ตรวจให้ถูกต้อง';
  else if (body.test_date < '2000-01-01') errors.test_date = 'วันที่ตรวจไม่ถูกต้อง';
  else if (!opts.legacy && body.test_date > todayBangkok()) errors.test_date = 'วันที่ตรวจต้องไม่เป็นวันในอนาคต';
  out.test_date = body.test_date;

  const raw = body.free_chlorine === undefined || body.free_chlorine === null ? '' : String(body.free_chlorine).trim().replace(',', '.');
  if (raw === '') errors.free_chlorine = 'กรุณากรอกค่าคลอรีนอิสระคงเหลือ (กรอก 0 ได้)';
  else if (!CHLORINE_RE.test(raw)) errors.free_chlorine = 'ค่าคลอรีนต้องเป็นตัวเลข 0 ขึ้นไป ทศนิยมไม่เกิน 4 ตำแหน่ง';
  else if (Number(raw) > 100) errors.free_chlorine = 'ค่าคลอรีนสูงผิดปกติ (เกิน 100 มก./ล.) กรุณาตรวจสอบ';
  out.free_chlorine = Number(raw);
  out.value_text = raw.startsWith('.') ? '0' + raw : raw;

  if (Object.keys(errors).length) throw new HttpError(400, 'กรุณาตรวจสอบข้อมูลที่กรอก', errors);
  return out;
}

export function validateClientId(v) {
  if (typeof v !== 'string' || !CLIENT_ID_RE.test(v)) throw new HttpError(400, 'รหัสอ้างอิงรายการ (client_id) ไม่ถูกต้อง');
  return v;
}
