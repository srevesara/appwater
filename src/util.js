// ฟังก์ชันช่วยทั่วไปฝั่งเซิร์ฟเวอร์

export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
};

export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...extraHeaders } });
}

export function errorResponse(err) {
  if (err instanceof HttpError) {
    return json({ error: err.message, details: err.details }, err.status);
  }
  console.error('Unhandled error', err && err.stack ? err.stack : err);
  return json({ error: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' }, 500);
}

/** วันที่ปัจจุบันตามเวลาไทย (Asia/Bangkok) รูปแบบ YYYY-MM-DD */
export function todayBangkok(now = new Date()) {
  // UTC+7 ตลอดปี (ไทยไม่มีเวลาออมแสง) — คำนวณเองเพื่อไม่พึ่ง ICU timezone data
  const t = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  return t.toISOString().slice(0, 10);
}

export async function readJson(request, maxBytes = 1_000_000) {
  const ct = request.headers.get('content-type') || '';
  if (!ct.toLowerCase().startsWith('application/json')) {
    throw new HttpError(415, 'ต้องส่งข้อมูลแบบ JSON');
  }
  const text = await request.text();
  if (text.length > maxBytes) throw new HttpError(413, 'ข้อมูลมีขนาดใหญ่เกินไป');
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'รูปแบบข้อมูล JSON ไม่ถูกต้อง');
  }
}

export function b64encode(bytes) {
  let s = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) s += String.fromCharCode(arr[i]);
  return btoa(s);
}

export function b64decode(str) {
  const bin = atob(str);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function hex(bytes) {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(text) {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

export function timingSafeEqualStr(a, b) {
  const ea = new TextEncoder().encode(String(a));
  const eb = new TextEncoder().encode(String(b));
  let diff = ea.length ^ eb.length;
  const len = Math.max(ea.length, eb.length);
  for (let i = 0; i < len; i++) diff |= (ea[i] || 0) ^ (eb[i] || 0);
  return diff === 0;
}
