// ทดสอบ API ฝั่งเซิร์ฟเวอร์ (Worker + D1 ในเครื่อง): สิทธิ์, การตรวจข้อมูล, การกันบันทึกซ้ำ, การแยกบัญชี
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, client, registerUser, todayTH, addDays, cid } from './helpers.mjs';

let srv, A, B;
const today = todayTH();
const yesterday = addDays(today, -1);

function water(overrides = {}) {
  return {
    client_id: cid(),
    kiosk_code: 'ct-001',
    location: 'หน้าตลาดบ้านเชิงทะเล',
    inspect_date: today,
    inspector: 'สมชาย ใจดี',
    items: { item1: 'pass', item2: 'pass', item3: 'pass', item4: 'pass', item5: 'pass', item6: 'pass' },
    notes: '',
    lat: null,
    lng: null,
    follow_up_date: null,
    follow_up_done: false,
    ...overrides,
  };
}

before(async () => {
  srv = await startServer();
  A = await registerUser(srv.base, 'staff_a', 'เจ้าหน้าที่ เอ');
  B = await registerUser(srv.base, 'staff_b', 'เจ้าหน้าที่ บี');
});
after(() => srv && srv.stop());

describe('การเข้าสู่ระบบและสิทธิ์', () => {
  test('ต้องเข้าสู่ระบบก่อนอ่านหรือบันทึก', async () => {
    const anon = client(srv.base);
    assert.equal((await anon.get('/api/water')).status, 401);
    assert.equal((await anon.get('/api/water/summary')).status, 401);
    assert.equal((await anon.get('/api/chlorine')).status, 401);
    assert.equal((await anon.post('/api/water', water())).status, 401);
    assert.equal((await anon.post('/api/chlorine', {})).status, 401);
    const me = await anon.get('/api/auth/me');
    assert.equal(me.data.user, null);
  });

  test('เข้าสู่ระบบด้วยรหัสผ่านผิดไม่ได้ / ถูกได้ และออกจากระบบแล้วเซสชันใช้ไม่ได้', async () => {
    const c = client(srv.base);
    assert.equal((await c.post('/api/auth/login', { username: 'staff_a', password: 'wrong-pass' })).status, 401);
    const ok = await c.post('/api/auth/login', { username: 'STAFF_A', password: 'password-123' });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.user.username, 'staff_a');
    assert.equal((await c.get('/api/water')).status, 200);
    await c.post('/api/auth/logout', {});
    assert.equal((await c.get('/api/water')).status, 401);
  });

  test('สมัครด้วยรหัสลงทะเบียนผิดไม่ได้ และชื่อผู้ใช้ซ้ำไม่ได้', async () => {
    const c = client(srv.base);
    const bad = await c.post('/api/auth/register', { username: 'x_user', display_name: 'X', password: 'password-123', code: 'nope' });
    assert.equal(bad.status, 403);
    const dup = await c.post('/api/auth/register', { username: 'staff_a', display_name: 'X', password: 'password-123', code: 'test-registration-code' });
    assert.equal(dup.status, 409);
  });

  test('ปฏิเสธคำขอเปลี่ยนข้อมูลจากเว็บอื่น (CSRF) และคำขอที่ไม่ใช่ JSON', async () => {
    const r = await A.post('/api/water', water(), { origin: 'https://evil.example' });
    assert.equal(r.status, 403);
    const res = await fetch(srv.base + '/api/chlorine', {
      method: 'POST', headers: { cookie: A.cookie, 'content-type': 'text/plain' }, body: '{}',
    });
    assert.equal(res.status, 415);
  });
});

describe('ผลตรวจตู้น้ำ', () => {
  test('ตรวจความถูกต้องของข้อมูลฝั่งเซิร์ฟเวอร์', async () => {
    const none = await A.post('/api/water', water({ items: {} }));
    assert.equal(none.status, 400);
    assert.ok(none.data.details.items);

    const allPending = await A.post('/api/water', water({ items: { item1: 'pending' } }));
    assert.equal(allPending.status, 400);

    const badItem = await A.post('/api/water', water({ items: { item1: 'maybe' } }));
    assert.equal(badItem.status, 400);

    const missing = await A.post('/api/water', water({ kiosk_code: '  ', location: '', inspector: '' }));
    assert.equal(missing.status, 400);
    assert.ok(missing.data.details.kiosk_code && missing.data.details.location && missing.data.details.inspector);

    const future = await A.post('/api/water', water({ inspect_date: addDays(today, 2) }));
    assert.equal(future.status, 400);
    assert.ok(future.data.details.inspect_date);

    const badFollow = await A.post('/api/water', water({ inspect_date: today, follow_up_date: yesterday, items: { item1: 'fix' } }));
    assert.equal(badFollow.status, 400);
    assert.ok(badFollow.data.details.follow_up_date);

    const halfCoord = await A.post('/api/water', water({ lat: 7.99 }));
    assert.equal(halfCoord.status, 400);
    assert.ok(halfCoord.data.details.coords);

    const outCoord = await A.post('/api/water', water({ lat: 95, lng: 98 }));
    assert.equal(outCoord.status, 400);

    const badDate = await A.post('/api/water', water({ inspect_date: '2026-02-30' }));
    assert.equal(badDate.status, 400);

    const badCid = await A.post('/api/water', water({ client_id: "x'; DROP TABLE users;--" }));
    assert.equal(badCid.status, 400);
  });

  test('ผ่านทุกข้อ → สถานะ "ผ่าน" และไม่เก็บวันนัดติดตาม', async () => {
    const r = await A.post('/api/water', water({ kiosk_code: 'ct-100', follow_up_date: today }));
    assert.equal(r.status, 201);
    assert.equal(r.data.item.status, 'pass');
    assert.equal(r.data.item.kiosk_code, 'CT-100');
    assert.equal(r.data.item.follow_up_date, null);
  });

  test('มีข้อต้องแก้ไข/ยังไม่ได้ตรวจ → "ต้องติดตาม", วันนัดเท่ากับวันตรวจได้', async () => {
    const r = await A.post('/api/water', water({ kiosk_code: 'CT-101', items: { item1: 'pass', item2: 'fix' }, follow_up_date: today }));
    assert.equal(r.status, 201);
    assert.equal(r.data.item.status, 'follow');
    assert.equal(r.data.item.items.item3, 'pending');
    assert.equal(r.data.item.follow_up_date, today);
  });

  test('เลยวันนัดและยังไม่เสร็จ → ยังเป็น "ต้องติดตาม" พร้อมเครื่องหมายเลยวันนัด แล้วติ๊กติดตามเสร็จ → "ติดตามเสร็จแล้ว" โดยผลรายข้อคงเดิม', async () => {
    const r = await A.post('/api/water', water({
      kiosk_code: 'CT-102', inspect_date: addDays(today, -5), items: { item1: 'fix', item4: 'pass' }, follow_up_date: yesterday,
    }));
    assert.equal(r.data.item.status, 'follow');
    assert.equal(r.data.item.follow_overdue, true);
    const id = r.data.item.id;
    const done = await A.patch(`/api/water/${id}/follow-up`, { done: true });
    assert.equal(done.status, 200);
    assert.equal(done.data.item.status, 'done');
    assert.equal(done.data.item.follow_up_done, true);
    assert.ok(done.data.item.follow_up_done_at);
    assert.deepEqual(done.data.item.items, r.data.item.items);
    const undo = await A.patch(`/api/water/${id}/follow-up`, { done: false });
    assert.equal(undo.data.item.status, 'follow');
  });

  test('กดบันทึกซ้ำ/ลองใหม่ด้วย client_id เดิม ไม่สร้างรายการซ้ำ', async () => {
    const body = water({ kiosk_code: 'CT-200', items: { item1: 'fix' } });
    const before = (await A.get('/api/water')).data.items.length;
    const [r1, r2] = await Promise.all([A.post('/api/water', body), A.post('/api/water', body)]);
    const r3 = await A.post('/api/water', body);
    const statuses = [r1.status, r2.status].sort();
    assert.deepEqual(statuses, [200, 201]);
    assert.equal(r3.status, 200);
    assert.equal(r3.data.duplicate, true);
    assert.equal(r1.data.item.id, r3.data.item.id);
    const afterN = (await A.get('/api/water')).data.items.length;
    assert.equal(afterN, before + 1);
  });

  test('แก้ไขรายการเดิม: อัปเดตแถวเดิม ไม่สร้างใหม่ และเก็บค่าครบ (ช่องติ๊ก พิกัด)', async () => {
    const created = (await A.post('/api/water', water({ kiosk_code: 'CT-300', items: { item1: 'fix' }, lat: 7.9901, lng: 98.2901 }))).data.item;
    const n0 = (await A.get('/api/water')).data.items.length;
    const upd = await A.put(`/api/water/${created.id}`, {
      ...water({ kiosk_code: 'CT-300', location: 'ย้ายตู้ไปหน้าวัด', lat: 7.9955, lng: 98.3012, notes: 'เปลี่ยนไส้กรองแล้ว' }),
      items: { item1: 'pass', item2: 'pass', item3: 'pass', item4: 'pass', item5: 'pass', item6: 'fix' },
      follow_up_date: addDays(today, 3),
    });
    assert.equal(upd.status, 200);
    const got = (await A.get(`/api/water/${created.id}`)).data.item;
    assert.equal(got.id, created.id);
    assert.equal(got.location, 'ย้ายตู้ไปหน้าวัด');
    assert.equal(got.lat, 7.9955);
    assert.equal(got.lng, 98.3012);
    assert.equal(got.items.item6, 'fix');
    assert.equal(got.items.item1, 'pass');
    assert.equal(got.follow_up_date, addDays(today, 3));
    assert.equal(got.notes, 'เปลี่ยนไส้กรองแล้ว');
    assert.equal(got.created_at, created.created_at);
    assert.equal((await A.get('/api/water')).data.items.length, n0);
    // ล้างพิกัดได้
    const cleared = await A.put(`/api/water/${created.id}`, { ...water({ kiosk_code: 'CT-300' }), lat: null, lng: null });
    assert.equal(cleared.data.item.lat, null);
  });

  test('เรียงประวัติ: วันที่ตรวจล่าสุดก่อน วันเดียวกันรายการที่บันทึกทีหลังขึ้นก่อน', async () => {
    const c = await registerUser(srv.base, 'sorter', 'ทดสอบ เรียง');
    const a = (await c.post('/api/water', water({ kiosk_code: 'S-1', inspect_date: yesterday }))).data.item;
    const b = (await c.post('/api/water', water({ kiosk_code: 'S-2', inspect_date: today }))).data.item;
    const d = (await c.post('/api/water', water({ kiosk_code: 'S-3', inspect_date: today }))).data.item;
    const e = (await c.post('/api/water', water({ kiosk_code: 'S-4', inspect_date: addDays(today, -3) }))).data.item;
    const ids = (await c.get('/api/water')).data.items.map((x) => x.id);
    assert.deepEqual(ids, [d.id, b.id, a.id, e.id]);
  });

  test('ค้นหาและกรอง: ข้อความ ช่วงวันที่ สถานะ และเฉพาะล่าสุดของแต่ละตู้', async () => {
    const c = await registerUser(srv.base, 'filterer', 'ทดสอบ กรอง');
    await c.post('/api/water', water({ kiosk_code: 'F-1', location: 'หาดบางเทา', inspector: 'มานี', inspect_date: addDays(today, -10) }));
    await c.post('/api/water', water({ kiosk_code: 'F-1', location: 'หาดบางเทา', inspector: 'มานี', inspect_date: addDays(today, -2), items: { item1: 'fix' } }));
    await c.post('/api/water', water({ kiosk_code: 'F-2', location: 'ตลาดเชิงทะเล', inspector: 'ปิติ', inspect_date: today }));
    await c.post('/api/water', water({ kiosk_code: 'F-3', location: '50%_off', inspector: 'ชูใจ', inspect_date: today, items: { item1: 'fix' }, follow_up_date: today }));

    const q = async (qs) => (await c.get('/api/water?' + qs)).data.items;
    assert.equal((await q('q=f-1')).length, 2);
    assert.equal((await q('q=' + encodeURIComponent('บางเทา'))).length, 2);
    assert.equal((await q('q=' + encodeURIComponent('ปิติ'))).length, 1);
    assert.equal((await q('q=' + encodeURIComponent('%'))).length, 1, 'อักขระ % ต้องค้นหาแบบตัวอักษร');
    assert.equal((await q('q=' + encodeURIComponent("' OR 1=1 --"))).length, 0);
    assert.equal((await q(`from=${addDays(today, -3)}`)).length, 3);
    assert.equal((await q(`from=${addDays(today, -11)}&to=${addDays(today, -5)}`)).length, 1);
    assert.equal((await q('status=pass')).length, 2);
    assert.equal((await q('status=follow')).length, 2);
    const latest = await q('latest=1');
    assert.equal(latest.length, 3);
    assert.equal(latest.find((x) => x.kiosk_code === 'F-1').inspect_date, addDays(today, -2));
    assert.equal((await q('latest=1&status=pass')).length, 1);
    assert.equal((await c.get('/api/water?status=bogus')).status, 400);
    assert.equal((await c.get('/api/water?from=nope')).status, 400);

    const s = (await c.get('/api/water/summary')).data;
    assert.deepEqual(s.counts, { kiosks: 3, pass: 1, follow: 2, done: 0, follow_overdue: 0 });
    assert.equal((await c.get('/api/water?status=overdue')).status, 400, 'ไม่มีสถานะ overdue แยกแล้ว');
  });
});

describe('ผลตรวจคลอรีน', () => {
  test('บันทึกค่า 0 และทศนิยมได้ และรายงานค่าตามที่กรอก', async () => {
    const zero = await A.post('/api/chlorine', { client_id: cid(), sample_point: 'ก๊อกปลายท่อ หมู่ 2', test_date: today, free_chlorine: '0', inspector: 'สมชาย', notes: '' });
    assert.equal(zero.status, 201);
    assert.equal(zero.data.item.free_chlorine, 0);
    assert.equal(zero.data.item.value_text, '0');

    const numZero = await A.post('/api/chlorine', { client_id: cid(), sample_point: 'ถังพักน้ำ', test_date: today, free_chlorine: 0, inspector: 'สมชาย' });
    assert.equal(numZero.status, 201);
    assert.equal(numZero.data.item.value_text, '0');

    const dec = await A.post('/api/chlorine', { client_id: cid(), sample_point: 'โรงเรียน', test_date: today, free_chlorine: '0.50', inspector: 'สมชาย', notes: 'เก็บตอนเช้า' });
    assert.equal(dec.status, 201);
    assert.equal(dec.data.item.free_chlorine, 0.5);
    assert.equal(dec.data.item.value_text, '0.50');

    const comma = await A.post('/api/chlorine', { client_id: cid(), sample_point: 'วัด', test_date: today, free_chlorine: '1,2', inspector: 'สมชาย' });
    assert.equal(comma.data.item.value_text, '1.2');

    const list = (await A.get('/api/chlorine')).data.items;
    assert.deepEqual(list.slice(0, 4).map((x) => x.value_text), ['1.2', '0.50', '0', '0']);
    assert.equal(list[1].notes, 'เก็บตอนเช้า');
    assert.equal(list[1].inspector, 'สมชาย');
  });

  test('ปฏิเสธค่าไม่ถูกต้อง: ค่าว่าง ค่าติดลบ ตัวอักษร วันที่อนาคต', async () => {
    const base = { sample_point: 'จุด ก', test_date: today, inspector: 'สมชาย' };
    for (const v of ['', '-0.2', 'abc', '1.2.3', '1e3', '0.12345', '500']) {
      const r = await A.post('/api/chlorine', { ...base, client_id: cid(), free_chlorine: v });
      assert.equal(r.status, 400, `ค่า "${v}" ต้องถูกปฏิเสธ`);
      assert.ok(r.data.details.free_chlorine);
    }
    const fut = await A.post('/api/chlorine', { ...base, client_id: cid(), free_chlorine: '0.2', test_date: addDays(today, 3) });
    assert.equal(fut.status, 400);
    const noPoint = await A.post('/api/chlorine', { ...base, client_id: cid(), free_chlorine: '0.2', sample_point: '' });
    assert.equal(noPoint.status, 400);
  });

  test('กันบันทึกซ้ำด้วย client_id เดิม', async () => {
    const body = { client_id: cid(), sample_point: 'จุดซ้ำ', test_date: today, free_chlorine: '0.3', inspector: 'สมชาย' };
    const r1 = await A.post('/api/chlorine', body);
    const r2 = await A.post('/api/chlorine', body);
    assert.equal(r1.status, 201);
    assert.equal(r2.status, 200);
    assert.equal(r2.data.duplicate, true);
    const n = (await A.get('/api/chlorine')).data.items.filter((x) => x.sample_point === 'จุดซ้ำ').length;
    assert.equal(n, 1);
  });
});

describe('การแยกประวัติระหว่างบัญชี', () => {
  test('บัญชี บี มองไม่เห็นและแก้ไขข้อมูลของบัญชี เอ ไม่ได้', async () => {
    const aItem = (await A.post('/api/water', water({ kiosk_code: 'PRIV-1', items: { item1: 'fix' } }))).data.item;
    await A.post('/api/chlorine', { client_id: cid(), sample_point: 'จุดของ เอ', test_date: today, free_chlorine: '0.4', inspector: 'เอ' });

    const bWater = (await B.get('/api/water')).data.items;
    assert.equal(bWater.length, 0);
    assert.equal((await B.get('/api/chlorine')).data.items.length, 0);
    assert.equal((await B.get('/api/water/summary')).data.counts.kiosks, 0);
    assert.equal((await B.get(`/api/water/${aItem.id}`)).status, 404);
    assert.equal((await B.put(`/api/water/${aItem.id}`, water({ kiosk_code: 'HACK' }))).status, 404);
    assert.equal((await B.patch(`/api/water/${aItem.id}/follow-up`, { done: true })).status, 404);
    const still = (await A.get(`/api/water/${aItem.id}`)).data.item;
    assert.equal(still.kiosk_code, 'PRIV-1');
    assert.equal(still.follow_up_done, false);

    // client_id เดียวกันในคนละบัญชีเป็นคนละรายการ
    const shared = cid();
    const ra = await A.post('/api/water', water({ client_id: shared, kiosk_code: 'SAME' }));
    const rb = await B.post('/api/water', water({ client_id: shared, kiosk_code: 'SAME' }));
    assert.equal(ra.status, 201);
    assert.equal(rb.status, 201);
    assert.notEqual(ra.data.item.id, rb.data.item.id);
    assert.equal((await B.get('/api/water')).data.items.length, 1);
  });
});

describe('ย้ายประวัติจาก localStorage', () => {
  test('ย้ายแล้วกดซ้ำไม่สร้างข้อมูลซ้ำ และข้ามรายการที่ไม่ถูกต้อง', async () => {
    const c = await registerUser(srv.base, 'migrator', 'ทดสอบ ย้าย');
    const payload = {
      water: [
        { client_id: 'ls:aaaaaaaaaaaa', kiosk_code: 'OLD-1', location: 'ตู้เก่า', inspect_date: '2025-06-01', inspector: 'คนเก่า', items: { item1: 'pass', item2: 'fix' }, created_at: '2025-06-01T03:00:00Z' },
        { client_id: 'ls:bbbbbbbbbbbb', kiosk_code: 'OLD-2', location: 'ตู้เก่า 2', inspect_date: '2025-06-02', inspector: 'คนเก่า', items: {} },
      ],
      chlorine: [
        { client_id: 'ls:cccccccccccc', sample_point: 'จุดเก่า', test_date: '2025-06-01', free_chlorine: '0', inspector: 'คนเก่า' },
      ],
    };
    const r1 = await c.post('/api/import/local', payload);
    assert.equal(r1.status, 200);
    assert.deepEqual(r1.data.imported, { water: 1, chlorine: 1 });
    assert.equal(r1.data.invalid.length, 1);
    const r2 = await c.post('/api/import/local', payload);
    assert.deepEqual(r2.data.imported, { water: 0, chlorine: 0 });
    assert.equal(r2.data.skipped_existing, 2);
    const items = (await c.get('/api/water')).data.items;
    assert.equal(items.length, 1);
    assert.equal(items[0].source, 'localStorage');
    assert.equal(items[0].created_at, '2025-06-01T03:00:00.000Z');
  });
});
