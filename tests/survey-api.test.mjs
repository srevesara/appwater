// ทดสอบ API แบบสำรวจสุขาภิบาลตู้น้ำ, รหัสแอดมิน, รูปถ่าย (R2), ทะเบียนตู้น้ำ และ migration ที่รักษาข้อมูลเดิม
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startServer, client, registerUser, todayTH, addDays, cid } from './helpers.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
let srv, A, B;
const today = todayTH();
const ALL_PASS = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`c${i + 1}`, 'pass']));
const SIG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);

function survey(o = {}) {
  return {
    client_id: cid(), seq_no: '001', survey_date: today, owner_name: 'นายสมศักดิ์ ใจดี', phone: '0812345678',
    address: '12/3 ถ.บ้านดอน-เชิงทะเล', place_type: 'shop', place_type_other: '', house_no: '12/3', moo: 1, soi: 'ซอยร่วมใจ',
    water_sources: ['pwa'], water_source_other: '', physical: ['clear'], treatment: 'no', treatment_method: '',
    criteria: { ...ALL_PASS }, c10_frequency: 'ทุก 3 เดือน', advice: '', assessee_name: 'นายสมศักดิ์ ใจดี', assessor_name: 'เจ้าหน้าที่ เอ',
    assessee_signature: null, assessor_signature: null, photo_ids: [], ...o,
  };
}

async function upload(c, bytes = JPEG, type = 'image/jpeg', clientId = cid()) {
  const res = await fetch(`${srv.base}/api/photos?client_id=${clientId}`, {
    method: 'POST', headers: { cookie: c.cookie, 'content-type': type, origin: srv.base }, body: bytes,
  });
  return { status: res.status, data: await res.json() };
}

before(async () => {
  srv = await startServer();
  A = await registerUser(srv.base, 'sv_a', 'เจ้าหน้าที่ เอ', 'login-pass-A');
  B = await registerUser(srv.base, 'sv_b', 'เจ้าหน้าที่ บี', 'login-pass-B');
});
after(() => srv && srv.stop());

describe('แบบสำรวจ: การตรวจข้อมูลฝั่งเซิร์ฟเวอร์', () => {
  test('ต้องเข้าสู่ระบบ', async () => {
    const anon = client(srv.base);
    assert.equal((await anon.get('/api/surveys')).status, 401);
    assert.equal((await anon.post('/api/surveys', survey())).status, 401);
    assert.equal((await anon.get('/api/photos/1')).status, 401);
  });

  test('ต้องตอบครบ 10 ข้อ และกรอกช่องที่ต้องระบุ', async () => {
    const cases = [
      [{ criteria: { ...ALL_PASS, c4: undefined, c9: 'maybe' } }, 'criteria', /ข้อ 4, 9/],
      [{ place_type: 'other', place_type_other: '' }, 'place_type_other'],
      [{ water_sources: ['pwa', 'other'], water_source_other: ' ' }, 'water_source_other'],
      [{ treatment: 'yes', treatment_method: '' }, 'treatment_method'],
      [{ c10_frequency: '' }, 'c10_frequency'],
      [{ water_sources: [] }, 'water_sources'],
      [{ physical: [] }, 'physical'],
      [{ physical: ['clear', 'bogus'] }, 'physical'],
      [{ moo: 7 }, 'moo'],
      [{ seq_no: '' }, 'seq_no'],
      [{ owner_name: '' }, 'owner_name'],
      [{ survey_date: addDays(today, 1) }, 'survey_date'],
      [{ phone: '08x-abc' }, 'phone'],
      [{ treatment: 'maybe' }, 'treatment'],
      [{ assessee_signature: 'data:text/html;base64,PHNjcmlwdD4=' }, 'assessee_signature'],
      [{ photo_ids: [999999] }, 'photos'],
    ];
    for (const [o, field, re] of cases) {
      const r = await A.post('/api/surveys', survey(o));
      assert.equal(r.status, 400, `${field} ต้องถูกปฏิเสธ`);
      assert.ok(r.data.details[field], `ต้องมีข้อความผิดพลาดของ ${field}: ${JSON.stringify(r.data.details)}`);
      if (re) assert.match(r.data.details[field], re);
    }
  });

  test('บันทึกได้ รักษาเลข 0 ด้านหน้า คำนวณผ่าน/ไม่ผ่าน และกันบันทึกซ้ำ', async () => {
    const body = survey({
      seq_no: '007', phone: '0761234567', place_type: 'other', place_type_other: 'ปั๊มน้ำมัน', water_sources: ['other', 'pwa'],
      water_source_other: 'น้ำฝน', physical: ['turbid', 'clear'], treatment: 'yes', treatment_method: 'กรองทราย',
      criteria: { ...ALL_PASS, c2: 'fail', c7: 'fail', c10: 'fail' }, assessee_signature: SIG, assessor_signature: SIG,
      advice: 'ควรล้างถังทุกเดือน\nเปลี่ยนไส้กรองตามกำหนด',
    });
    const [r1, r2] = await Promise.all([A.post('/api/surveys', body), A.post('/api/surveys', body)]);
    assert.deepEqual([r1.status, r2.status].sort(), [200, 201]);
    const r3 = await A.post('/api/surveys', body);
    assert.equal(r3.status, 200);
    assert.equal(r3.data.duplicate, true);
    const item = r3.data.item;
    assert.equal(item.seq_no, '007');
    assert.equal(item.phone, '0761234567');
    assert.deepEqual(item.water_sources, ['pwa', 'other'], 'เรียงตามแบบฟอร์ม');
    assert.deepEqual(item.physical, ['clear', 'turbid']);
    assert.equal(item.pass_count, 7);
    assert.equal(item.fail_count, 3);
    assert.equal(item.assessee_signature, SIG);
    assert.equal(item.version, 1);
    const list = (await A.get('/api/surveys')).data.items.filter((x) => x.seq_no === '007');
    assert.equal(list.length, 1);
    assert.equal(list[0].assessee_signature, undefined, 'รายการย่อไม่ส่งลายเซ็น');
    assert.equal(list[0].has_assessee_signature, true);
    // ช่อง "อื่น ๆ" ที่ไม่ได้เลือก ต้องไม่ถูกเก็บ
    const r4 = await A.post('/api/surveys', survey({ place_type: 'home', place_type_other: 'ไม่ควรเก็บ' }));
    assert.equal(r4.data.item.place_type_other, '');
  });
});

describe('รหัสแอดมินและการแก้ไขผลประเมิน', () => {
  let id, version;
  test('แก้ไขไม่ได้ถ้าไม่ได้อยู่ในโหมดแอดมิน', async () => {
    const r = await A.post('/api/surveys', survey({ seq_no: '100', owner_name: 'ต้นฉบับ' }));
    id = r.data.item.id; version = r.data.item.version;
    const u = await A.put(`/api/surveys/${id}`, { ...survey({ owner_name: 'แก้ไข' }), version });
    assert.equal(u.status, 403);
    assert.equal(u.data.details.admin, 'required');
    const me = (await A.get('/api/auth/me')).data.user;
    assert.equal(me.admin_configured, false);
    assert.equal(me.admin_active, false);
    assert.equal(me.session_hash, undefined, 'ไม่เปิดเผยค่าภายใน');
  });

  test('ตั้งรหัสแอดมินครั้งแรก: ต้องยืนยันรหัสผ่านบัญชี ยาว ≥ 8 และยืนยันตรงกัน ตั้งได้ครั้งเดียว', async () => {
    assert.equal((await A.post('/api/admin/login', { password: 'whatever1' })).status, 409);
    assert.equal((await A.post('/api/admin/setup', { account_password: 'wrong', password: 'admin-pass-1', confirm: 'admin-pass-1' })).status, 403);
    const short = await A.post('/api/admin/setup', { account_password: 'login-pass-A', password: 'short', confirm: 'short' });
    assert.equal(short.status, 400);
    assert.ok(short.data.details.password);
    const mismatch = await A.post('/api/admin/setup', { account_password: 'login-pass-A', password: 'admin-pass-1', confirm: 'admin-pass-2' });
    assert.equal(mismatch.status, 400);
    assert.ok(mismatch.data.details.confirm);
    const ok = await A.post('/api/admin/setup', { account_password: 'login-pass-A', password: 'admin-pass-1', confirm: 'admin-pass-1' });
    assert.equal(ok.status, 200);
    assert.ok(ok.data.admin_until > new Date().toISOString());
    assert.equal((await A.post('/api/admin/setup', { account_password: 'login-pass-A', password: 'admin-pass-9', confirm: 'admin-pass-9' })).status, 409);
    const me = (await A.get('/api/auth/me')).data.user;
    assert.equal(me.admin_configured, true);
    assert.equal(me.admin_active, true);
  });

  test('แก้ไขในโหมดแอดมิน: ทับรายการเดิม เพิ่มเวอร์ชัน และกันทับการแก้ไขจากอีกเครื่อง (409)', async () => {
    const u = await A.put(`/api/surveys/${id}`, { ...survey({ seq_no: '100', owner_name: 'แก้ไขแล้ว', criteria: { ...ALL_PASS, c1: 'fail' } }), version });
    assert.equal(u.status, 200);
    assert.equal(u.data.item.id, id);
    assert.equal(u.data.item.owner_name, 'แก้ไขแล้ว');
    assert.equal(u.data.item.version, version + 1);
    assert.equal(u.data.item.pass_count, 9);
    const stale = await A.put(`/api/surveys/${id}`, { ...survey({ owner_name: 'ทับจากเครื่องเก่า' }), version });
    assert.equal(stale.status, 409);
    assert.equal(stale.data.details.version, version + 1);
    assert.equal((await A.get(`/api/surveys/${id}`)).data.item.owner_name, 'แก้ไขแล้ว');
    const n = (await A.get('/api/surveys?q=100')).data.items.filter((x) => x.seq_no === '100').length;
    assert.equal(n, 1, 'แก้ไขต้องไม่สร้างรายการใหม่');
  });

  test('โหมดแอดมินผูกกับเซสชัน: อีกเครื่องของบัญชีเดียวกันยังแก้ไม่ได้จนกว่าจะใส่รหัส', async () => {
    const other = client(srv.base);
    await other.post('/api/auth/login', { username: 'sv_a', password: 'login-pass-A' });
    const cur = (await other.get(`/api/surveys/${id}`)).data.item;
    assert.equal((await other.put(`/api/surveys/${id}`, { ...survey(), version: cur.version })).status, 403);
    assert.equal((await other.post('/api/admin/login', { password: 'admin-pass-1' })).status, 200);
    assert.equal((await other.put(`/api/surveys/${id}`, { ...survey({ seq_no: '100', owner_name: 'จากอีกเครื่อง' }), version: cur.version })).status, 200);
    await other.post('/api/admin/logout', {});
    assert.equal((await other.get('/api/auth/me')).data.user.admin_active, false);
    assert.equal((await other.put(`/api/surveys/${id}`, { ...survey(), version: cur.version + 1 })).status, 403);
  });

  test('เปลี่ยนรหัสแอดมินต้องใช้รหัสเดิม และจำกัดจำนวนครั้งที่ลองผิด', async () => {
    assert.equal((await A.post('/api/admin/change', { current: 'nope-nope', password: 'admin-pass-2', confirm: 'admin-pass-2' })).status, 401);
    assert.equal((await A.post('/api/admin/change', { current: 'admin-pass-1', password: 'admin-pass-2', confirm: 'admin-pass-2' })).status, 200);
    await A.post('/api/admin/logout', {});
    assert.equal((await A.post('/api/admin/login', { password: 'admin-pass-1' })).status, 401, 'รหัสเก่าใช้ไม่ได้แล้ว');
    // ลองผิดเกินกำหนด → ล็อก แม้ใส่รหัสถูกก็ยังเข้าไม่ได้
    let last;
    for (let i = 0; i < 5; i++) last = await A.post('/api/admin/login', { password: `wrong-${i}-xxx` });
    assert.equal(last.status, 429);
    assert.equal((await A.post('/api/admin/login', { password: 'admin-pass-2' })).status, 429);
  });
});

describe('รูปถ่าย (R2) และการแยกสิทธิ์', () => {
  test('อัปโหลด/ดาวน์โหลด กันซ้ำ ปฏิเสธไฟล์ที่ไม่ใช่รูป และคนอื่นเปิดไม่ได้', async () => {
    const id1 = cid();
    const u1 = await upload(A, JPEG, 'image/jpeg', id1);
    assert.equal(u1.status, 201);
    const u2 = await upload(A, JPEG, 'image/jpeg', id1);
    assert.equal(u2.status, 200);
    assert.equal(u2.data.photo.id, u1.data.photo.id);
    assert.equal((await upload(A, new TextEncoder().encode('<script>alert(1)</script>'), 'image/jpeg')).status, 415);
    assert.equal((await upload(A, JPEG, 'text/html')).status, 415);
    const got = await fetch(`${srv.base}/api/photos/${u1.data.photo.id}`, { headers: { cookie: A.cookie } });
    assert.equal(got.status, 200);
    assert.equal(got.headers.get('content-type'), 'image/jpeg');
    assert.deepEqual(new Uint8Array(await got.arrayBuffer()), JPEG);
    const other = await fetch(`${srv.base}/api/photos/${u1.data.photo.id}`, { headers: { cookie: B.cookie } });
    assert.equal(other.status, 404);
    // บี ใช้รูปของ เอ ในแบบสำรวจของตัวเองไม่ได้
    const r = await B.post('/api/surveys', survey({ photo_ids: [u1.data.photo.id] }));
    assert.equal(r.status, 400);
    assert.ok(r.data.details.photos);
    // เอ แนบได้ และตรวจตู้น้ำ/คลอรีนแนบรูปได้
    const s = await A.post('/api/surveys', survey({ seq_no: '200', photo_ids: [u1.data.photo.id] }));
    assert.deepEqual(s.data.item.photo_ids, [u1.data.photo.id]);
    const w = await A.post('/api/water', { client_id: cid(), kiosk_code: 'P-1', location: 'ทดสอบรูป', inspect_date: today, inspector: 'เอ', items: { item1: 'pass' }, photo_ids: [u1.data.photo.id] });
    assert.deepEqual(w.data.item.photo_ids, [u1.data.photo.id]);
    const c = await A.post('/api/chlorine', { client_id: cid(), sample_point: 'จุดรูป', test_date: today, free_chlorine: '0', inspector: 'เอ', photo_ids: [u1.data.photo.id] });
    assert.deepEqual(c.data.item.photo_ids, [u1.data.photo.id]);
    assert.equal((await B.post('/api/water', { client_id: cid(), kiosk_code: 'P-2', location: 'x', inspect_date: today, inspector: 'บี', items: { item1: 'pass' }, photo_ids: [u1.data.photo.id] })).status, 400);
    // เกิน 6 รูป
    const ids = [];
    for (let i = 0; i < 7; i++) ids.push((await upload(A)).data.photo.id);
    assert.equal((await A.post('/api/surveys', survey({ photo_ids: ids }))).status, 400);
  });

  test('บัญชีอื่นมองไม่เห็น/แก้ไขแบบประเมินของกันและกัน', async () => {
    const a = (await A.post('/api/surveys', survey({ seq_no: 'PRIV' }))).data.item;
    assert.equal((await B.get(`/api/surveys/${a.id}`)).status, 404);
    assert.equal((await B.get('/api/surveys')).data.items.filter((x) => x.seq_no === 'PRIV').length, 0);
    await B.post('/api/admin/setup', { account_password: 'login-pass-B', password: 'admin-pass-B', confirm: 'admin-pass-B' });
    assert.equal((await B.put(`/api/surveys/${a.id}`, { ...survey(), version: a.version })).status, 404);
    assert.equal((await B.get('/api/surveys/summary')).data.overall.forms, (await B.get('/api/surveys')).data.items.length);
  });
});

describe('ค้นหา กรอง และสรุปรายหมู่บ้าน', () => {
  test('ค้นหาด้วยลำดับที่ ชื่อเจ้าของ เลขที่ ซอย กรองหมู่บ้าน และคำนวณร้อยละตามสูตร', async () => {
    const C = await registerUser(srv.base, 'sv_c', 'ทดสอบ สรุป', 'login-pass-C');
    const fail = (n) => Object.fromEntries(Object.keys(ALL_PASS).map((k, i) => [k, i < n ? 'fail' : 'pass']));
    await C.post('/api/surveys', survey({ seq_no: '0001', owner_name: 'มาลี ศรีสุข', house_no: '45/1', soi: 'ซอยหาดสุรินทร์ 2', moo: 3, criteria: fail(0) }));
    await C.post('/api/surveys', survey({ seq_no: '0002', owner_name: 'สมชาย บางเทา', house_no: '9', soi: 'ซอยมะม่วง', moo: 2, criteria: fail(3) }));
    await C.post('/api/surveys', survey({ seq_no: '0003', owner_name: 'วันดี', house_no: '77', soi: '', moo: 2, criteria: fail(5) }));
    const q = async (qs) => (await C.get('/api/surveys?' + qs)).data.items.map((x) => x.seq_no).sort();
    assert.deepEqual(await q('q=0002'), ['0002']);
    assert.deepEqual(await q('q=' + encodeURIComponent('มาลี')), ['0001']);
    assert.deepEqual(await q('q=' + encodeURIComponent('45/1')), ['0001']);
    assert.deepEqual(await q('q=' + encodeURIComponent('มะม่วง')), ['0002']);
    assert.deepEqual(await q('moo=2'), ['0002', '0003']);
    assert.deepEqual(await q('moo=2&q=' + encodeURIComponent('วันดี')), ['0003']);
    assert.deepEqual(await q('q=' + encodeURIComponent('%')), []);
    assert.equal((await C.get('/api/surveys?moo=9')).status, 400);
    const s = (await C.get('/api/surveys/summary')).data;
    const m2 = s.villages.find((v) => v.moo === 2);
    assert.deepEqual(m2, { moo: 2, forms: 2, pass_items: 12, fail_items: 8, pass_percent: 60 });
    assert.deepEqual(s.villages.find((v) => v.moo === 3), { moo: 3, forms: 1, pass_items: 10, fail_items: 0, pass_percent: 100 });
    assert.equal(s.villages.find((v) => v.moo === 1).pass_percent, null);
    assert.equal(s.villages.length, 6);
    assert.deepEqual(s.overall, { forms: 3, pass_items: 22, fail_items: 8, pass_percent: 73.33 });
  });
});

describe('แบบสำรวจ: รหัสตู้ พิกัด และผู้ประเมิน 3 คน (ตามแบบฟอร์มกระดาษ)', () => {
  test('บันทึก/ตรวจสอบพิกัด ผู้ประเมินคนที่ 2–3 และผูกกับทะเบียนตู้', async () => {
    const E = await registerUser(srv.base, 'sv_e', 'ทดสอบ กระดาษ', 'login-pass-E');
    assert.equal((await E.post('/api/surveys', survey({ lat: 7.98 }))).status, 400, 'พิกัดต้องมีครบสองค่า');
    assert.equal((await E.post('/api/surveys', survey({ lat: 95, lng: 98 }))).status, 400);
    assert.equal((await E.post('/api/surveys', survey({ assessor3_signature: 'data:text/plain;base64,AAAA' }))).status, 400);
    const r = await E.post('/api/surveys', survey({
      kiosk_code: 'ct-501', lat: 7.982672, lng: 98.298263, assessor2_name: 'ผู้ประเมิน สอง', assessor2_signature: SIG,
      assessor3_name: 'ผู้ประเมิน สาม', assessor3_signature: SIG, criteria: { ...ALL_PASS, c1: 'fail' },
    }));
    assert.equal(r.status, 201);
    const it = r.data.item;
    assert.equal(it.kiosk_code, 'CT-501');
    assert.equal(it.lat, 7.982672);
    assert.equal(it.assessor2_name, 'ผู้ประเมิน สอง');
    assert.equal(it.assessor3_signature, SIG);
    const list = (await E.get('/api/surveys?q=ct-501')).data.items;
    assert.equal(list.length, 1, 'ค้นหาด้วยรหัสตู้ได้');
    assert.equal(list[0].has_assessor3_signature, true);
    assert.equal(list[0].assessor3_signature, undefined);
    // ตู้ที่ระบุในแบบสำรวจเข้าทะเบียนอัตโนมัติ พร้อมผลแบบสำรวจล่าสุด
    const k = (await E.get('/api/kiosks')).data.items.find((x) => x.code === 'CT-501');
    assert.ok(k, 'ตู้เข้าทะเบียน');
    assert.equal(k.surveys, 1);
    assert.equal(k.last_survey_pass, 9);
    assert.equal(k.last_survey_id, it.id);
    assert.equal(k.lat, 7.982672);
    // เปลี่ยนรหัสตู้ในทะเบียน → แบบสำรวจตามไปด้วย
    await E.put(`/api/kiosks/${k.id}`, { code: 'CT-555', location: k.location, lat: k.lat, lng: k.lng });
    assert.equal((await E.get(`/api/surveys/${it.id}`)).data.item.kiosk_code, 'CT-555');
  });
});

describe('ทะเบียนตู้น้ำ', () => {
  test('เพิ่ม/แก้ไข/ค้นหา ตู้ที่ตรวจแล้วเข้าทะเบียนอัตโนมัติ และเปลี่ยนรหัสพาประวัติไปด้วย', async () => {
    const D = await registerUser(srv.base, 'sv_d', 'ทดสอบ ทะเบียน', 'login-pass-D');
    const k = await D.post('/api/kiosks', { code: 'ct-900', location: 'หน้าวัด', lat: 7.99, lng: 98.3 });
    assert.equal(k.status, 201);
    assert.equal(k.data.item.code, 'CT-900');
    assert.equal((await D.post('/api/kiosks', { code: 'CT-900', location: 'ซ้ำ' })).status, 409);
    assert.equal((await D.post('/api/kiosks', { code: 'X', location: 'y', lat: 7 })).status, 400);
    await D.post('/api/water', { client_id: cid(), kiosk_code: 'CT-901', location: 'ตลาด', inspect_date: today, inspector: 'ดี', items: { item1: 'fix' } });
    let list = (await D.get('/api/kiosks')).data.items;
    assert.deepEqual(list.map((x) => x.code), ['CT-900', 'CT-901']);
    assert.equal(list[1].inspections, 1);
    assert.equal(list[1].last_status, 'follow');
    assert.equal(list[0].inspections, 0);
    assert.deepEqual((await D.get('/api/kiosks?q=' + encodeURIComponent('ตลาด'))).data.items.map((x) => x.code), ['CT-901']);
    const upd = await D.put(`/api/kiosks/${list[1].id}`, { code: 'CT-911', location: 'ตลาดใหม่', lat: 7.98, lng: 98.29 });
    assert.equal(upd.status, 200);
    list = (await D.get('/api/kiosks')).data.items;
    assert.equal(list.find((x) => x.code === 'CT-911').inspections, 1);
    assert.equal((await D.get('/api/water?q=CT-911')).data.items.length, 1);
    assert.equal((await D.put(`/api/kiosks/${list[0].id}`, { code: 'CT-911', location: 'ชน' })).status, 409);
    assert.equal((await A.put(`/api/kiosks/${list[0].id}`, { code: 'HACK', location: 'x' })).status, 404);
    assert.equal((await A.get('/api/kiosks')).data.items.some((x) => x.code === 'CT-900'), false);
  });
});

describe('migration 0002 รักษาข้อมูลเดิม', () => {
  test('ฐานข้อมูลเวอร์ชันเดิมที่มีประวัติ → ย้ายไป 0002 แล้วข้อมูลยังอยู่ และตู้เดิมเข้าทะเบียน', () => {
    const persist = mkdtempSync(join(ROOT, '.wrangler', 'test-mig-'));
    const run = (args) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', persist, '--yes', ...args], { cwd: ROOT, stdio: 'pipe', env: { ...process.env, CI: '1' } }).toString();
    run(['--file', 'migrations/0001_init.sql']);
    const seed = join(persist, 'seed.sql');
    writeFileSync(seed, `INSERT INTO users (username, display_name, password_hash) VALUES ('old', 'ผู้ใช้เดิม', 'x');
INSERT INTO water_inspections (user_id, client_id, kiosk_code, location, inspect_date, inspector, lat, lng, item1) VALUES (1, 'old-0000001', 'OLD-1', 'สถานที่เก่า', '2025-01-01', 'คนเก่า', NULL, NULL, 'pass');
INSERT INTO water_inspections (user_id, client_id, kiosk_code, location, inspect_date, inspector, lat, lng, item1) VALUES (1, 'old-0000002', 'OLD-1', 'สถานที่ล่าสุด', '2025-02-01', 'คนเก่า', 7.99, 98.3, 'fix');
INSERT INTO chlorine_tests (user_id, client_id, sample_point, test_date, free_chlorine, value_text, inspector) VALUES (1, 'old-0000003', 'จุดเก่า', '2025-01-01', 0.5, '0.50', 'คนเก่า');`);
    run(['--file', seed]);
    run(['--file', 'migrations/0002_survey_admin_photos_kiosks.sql']);
    run(['--file', 'migrations/0003_photo_blobs.sql']);
    run(['--file', 'migrations/0004_survey_kiosk_coords_assessors.sql']);
    const out = JSON.parse(run(['--json', '--command', "SELECT (SELECT COUNT(*) FROM water_inspections) AS w, (SELECT COUNT(*) FROM chlorine_tests) AS c, (SELECT value_text FROM chlorine_tests) AS v, (SELECT photo_ids FROM water_inspections LIMIT 1) AS p, (SELECT json_group_array(json_object('code', code, 'location', location, 'lat', lat)) FROM kiosks) AS k, (SELECT COUNT(*) FROM surveys) AS s, (SELECT COUNT(*) FROM photo_blobs) AS b, (SELECT COUNT(*) FROM pragma_table_info('surveys') WHERE name IN ('kiosk_code','lat','lng','assessor2_name','assessor3_signature')) AS nc"]));
    const row = out[0].results[0];
    assert.equal(row.w, 2);
    assert.equal(row.c, 1);
    assert.equal(row.v, '0.50');
    assert.equal(row.p, '[]');
    assert.equal(row.s, 0);
    assert.equal(row.b, 0);
    assert.equal(row.nc, 5);
    assert.deepEqual(JSON.parse(row.k), [{ code: 'OLD-1', location: 'สถานที่ล่าสุด', lat: 7.99 }]);
  });
});
