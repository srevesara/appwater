// ทดสอบผ่านเบราว์เซอร์จริง (Playwright + Chromium) กับ Worker + D1 ในเครื่อง
// ต้องติดตั้ง playwright ก่อน: npm i -D playwright && npx playwright install chromium
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { startServer, registerUser, todayTH, addDays } from './helpers.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

let srv, browser;
const today = todayTH();

before(async () => {
  srv = await startServer();
  await registerUser(srv.base, 'field1', 'นางสาว ภาคสนาม หนึ่ง', 'field-pass-1');
  await registerUser(srv.base, 'field2', 'นาย ภาคสนาม สอง', 'field-pass-2');
  browser = await chromium.launch();
});
after(async () => {
  if (browser) await browser.close();
  if (srv) srv.stop();
});

async function newPage(opts = {}) {
  const context = await browser.newContext({ locale: 'th-TH', acceptDownloads: true, ...opts });
  // ไม่โหลดภาพแผนที่จริงระหว่างทดสอบ (ไม่ต้องพึ่งอินเทอร์เน็ต)
  await context.route(/tile\.openstreetmap\.org/, (r) => r.fulfill({ status: 204, body: '' }));
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.errors = errors;
  return page;
}

async function login(page, username, password, hash = '') {
  await page.goto(srv.base + '/' + hash);
  await page.getByLabel('ชื่อผู้ใช้', { exact: true }).fill(username);
  await page.getByLabel('รหัสผ่าน', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'เข้าสู่ระบบ' }).click();
  await page.waitForFunction(() => !document.getElementById('tabs').hidden);
}

function item(page, n) {
  return page.locator('#w-items .check-item').nth(n - 1);
}

describe('หน้าเว็บ', () => {
  test('ต้องเข้าสู่ระบบก่อน แล้วเห็นชื่อหน่วยงานและเข้าแต่ละแท็บได้ (รวมลิงก์ #water #chlorine)', async () => {
    const page = await newPage();
    await page.goto(srv.base + '/#water');
    await page.locator('#login-view').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#view-water').isVisible(), false);
    await assert.doesNotReject(page.getByText('องค์การบริหารส่วนตำบลเชิงทะเล').first().waitFor());
    await assert.doesNotReject(page.getByText('ระบบสำรวจและประเมินสุขาภิบาลตู้น้ำหยอดเหรียญ').first().waitFor());
    await assert.doesNotReject(page.getByText('กองสาธารณสุขและสิ่งแวดล้อม').first().waitFor());

    await page.getByLabel('ชื่อผู้ใช้', { exact: true }).fill('field1');
    await page.getByLabel('รหัสผ่าน', { exact: true }).fill('wrong-password');
    await page.getByRole('button', { name: 'เข้าสู่ระบบ' }).click();
    await page.getByText('ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง').waitFor();

    await page.getByLabel('รหัสผ่าน', { exact: true }).fill('field-pass-1');
    await page.getByRole('button', { name: 'เข้าสู่ระบบ' }).click();
    // ลิงก์ #water เปิดแท็บตรวจตู้น้ำโดยตรงหลังเข้าสู่ระบบ
    await page.locator('#view-water').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#tabs [data-tab=water]').getAttribute('aria-current'), 'page');

    await page.locator('#tabs').getByRole('link', { name: 'ตรวจคลอรีน' }).click();
    await page.locator('#view-chlorine').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#tabs [data-tab=chlorine]').getAttribute('aria-current'), 'page');
    assert.equal(await page.locator('#tabs [data-tab=water]').getAttribute('aria-current'), null);
    assert.equal(new URL(page.url()).hash, '#chlorine');

    await page.getByRole('link', { name: 'กลับหน้าแรก' }).click();
    await page.locator('#view-home').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#tabs [data-tab=home]').getAttribute('aria-current'), 'page');

    // เปิดลิงก์ #chlorine โดยตรง (เซสชันเดิม)
    await page.goto(srv.base + '/#chlorine');
    await page.locator('#view-chlorine').waitFor({ state: 'visible' });
    await page.goto(srv.base + '/#water');
    await page.locator('#view-water').waitFor({ state: 'visible' });
    // ใช้แป้นพิมพ์สลับแท็บได้
    await page.locator('#tabs [data-tab=home]').focus();
    await page.keyboard.press('Enter');
    await page.locator('#view-home').waitFor({ state: 'visible' });
    assert.deepEqual(page.errors, []);
    await page.context().close();
  });

  test('ฟอร์มตู้น้ำ: ค่าเริ่มต้น ช่องแตะติ๊ก สถานะสด ปักหมุด บันทึก และแก้ไข', async () => {
    const page = await newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await login(page, 'field1', 'field-pass-1', '#water');
    await page.locator('#view-water').waitFor({ state: 'visible' });

    // ค่าเริ่มต้น: วันนี้ตามเวลาไทย และทุกข้อ "ยังไม่ได้ตรวจ"
    assert.equal(await page.locator('#w-date').inputValue(), today);
    for (let i = 1; i <= 6; i++) {
      assert.equal(await item(page, i).getByRole('radio', { name: 'ยังไม่ได้ตรวจ' }).isChecked(), true);
    }

    // ยังไม่เลือกผลข้อใด → บันทึกไม่ได้
    await page.locator('#w-kiosk').fill('ct-501');
    await page.locator('#w-location').fill('หน้าตลาดบ้านเชิงทะเล');
    await page.getByRole('button', { name: 'บันทึกผลตรวจ' }).click();
    await page.getByText('กรุณาเลือกผลตรวจอย่างน้อย 1 ข้อ').waitFor();

    // แตะติ๊กผลรายข้อ (เลือกได้สถานะเดียวต่อข้อ)
    await item(page, 1).getByText('ผ่าน', { exact: true }).tap();
    assert.equal(await item(page, 1).getByRole('radio', { name: 'ผ่าน' }).isChecked(), true);
    assert.equal(await item(page, 1).getByRole('radio', { name: 'ยังไม่ได้ตรวจ' }).isChecked(), false);
    await assert.doesNotReject(page.locator('#water-live-status', { hasText: 'ต้องติดตาม' }).waitFor());
    assert.equal(await page.locator('#w-follow-box').isVisible(), true);

    await page.getByRole('button', { name: 'ติ๊กผ่านทุกข้อ' }).click();
    await page.locator('#water-live-status', { hasText: 'ผ่าน' }).waitFor();
    assert.equal(await page.locator('#w-follow-box').isVisible(), false);

    await item(page, 2).getByText('ต้องแก้ไข').tap();
    await page.locator('#water-live-status', { hasText: 'ต้องติดตาม' }).waitFor();
    // วันนัดก่อนวันตรวจ → ไม่ผ่านการตรวจสอบ
    await page.locator('#w-follow-date').fill(addDays(today, -1));
    await page.getByRole('button', { name: 'บันทึกผลตรวจ' }).click();
    await page.getByText('วันนัดติดตามต้องตรงกับหรืออยู่หลังวันที่ตรวจ').waitFor();
    await page.locator('#w-follow-date').fill(addDays(today, 7));

    // แตะบนแผนที่เพื่อปักหมุด → เติมละติจูด/ลองจิจูด
    await page.locator('#water-map').scrollIntoViewIfNeeded();
    const box = await page.locator('#water-map').boundingBox();
    await page.mouse.click(box.x + box.width / 2 + 20, box.y + box.height / 2 + 20);
    const lat1 = await page.locator('#w-lat').inputValue();
    assert.ok(lat1 && Math.abs(+lat1 - 7.99) < 0.1, `lat=${lat1}`);
    assert.equal(await page.locator('#water-map .pin-orange').count(), 1);
    // กรอกพิกัดเองได้
    await page.locator('#w-lat').fill('7.993412');
    await page.locator('#w-lng').fill('98.296901');
    await page.locator('#w-notes').fill('หัวจ่ายมีคราบ แจ้งผู้ประกอบการทำความสะอาด');

    await page.getByRole('button', { name: 'บันทึกผลตรวจ' }).click();
    await page.locator('.toast-success', { hasText: 'บันทึกผลตรวจตู้ CT-501 สำเร็จ' }).waitFor();
    // ฟอร์มรีเซ็ตเป็นค่าเริ่มต้น
    assert.equal(await page.locator('#w-kiosk').inputValue(), '');
    assert.equal(await item(page, 1).getByRole('radio', { name: 'ยังไม่ได้ตรวจ' }).isChecked(), true);

    // ประวัติแสดงข้อมูลทันที
    const rec = page.locator('#water-list .record').first();
    await rec.locator('summary', { hasText: 'ตู้ CT-501' }).waitFor();
    assert.match(await rec.locator('summary').innerText(), /หน้าตลาดบ้านเชิงทะเล/);
    assert.match(await rec.locator('summary').innerText(), /ต้องติดตาม/);
    assert.equal(await page.locator('#water-stats .stat-follow .stat-num').innerText(), '1');
    // หมุดสีเขียวของตู้ที่บันทึกแล้ว
    await page.locator('#water-map .pin-green').first().waitFor({ state: 'attached' });

    // เปิดดูรายละเอียด
    await rec.locator('summary').click();
    await rec.getByText('หัวจ่ายมีคราบ').waitFor();
    assert.match(await rec.locator('.rec-items').innerText(), /2\. ความสะอาดหัวจ่ายน้ำ\s*ต้องแก้ไข/);
    await rec.locator('.map-small .pin-green').waitFor({ state: 'attached' });

    // แก้ไข → ฟอร์มแสดงค่าเดิมครบ
    await rec.getByRole('button', { name: 'แก้ไขรายการนี้' }).click();
    await page.locator('#water-edit-banner').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#w-kiosk').inputValue(), 'CT-501');
    assert.equal(await page.locator('#w-location').inputValue(), 'หน้าตลาดบ้านเชิงทะเล');
    assert.equal(await page.locator('#w-lat').inputValue(), '7.993412');
    assert.equal(await page.locator('#w-lng').inputValue(), '98.296901');
    assert.equal(await page.locator('#w-follow-date').inputValue(), addDays(today, 7));
    assert.equal(await item(page, 2).getByRole('radio', { name: 'ต้องแก้ไข' }).isChecked(), true);
    assert.equal(await item(page, 6).getByRole('radio', { name: 'ผ่าน' }).isChecked(), true);
    assert.equal(await page.locator('#water-map .pin-orange').count(), 1);

    await item(page, 2).getByText('ผ่าน', { exact: true }).tap();
    await page.locator('#w-location').fill('หน้าตลาดบ้านเชิงทะเล (ประตูทิศเหนือ)');
    await page.getByRole('button', { name: 'บันทึกการแก้ไข' }).click();
    await page.locator('.toast-success', { hasText: 'บันทึกการแก้ไขตู้ CT-501 สำเร็จ' }).waitFor();
    await page.locator('#water-list .record summary', { hasText: 'ประตูทิศเหนือ' }).waitFor();
    assert.equal(await page.locator('#water-list .record').count(), 1, 'แก้ไขต้องไม่สร้างรายการใหม่');
    assert.match(await page.locator('#water-list .record summary').first().innerText(), /ผ่าน/);
    assert.equal(await page.locator('#water-stats .stat-pass .stat-num').innerText(), '1');
    assert.deepEqual(page.errors, []);
    await page.context().close();
  });

  test('GPS: แสดงจุดสีน้ำเงิน ค่าความคลาดเคลื่อน และปักหมุดตู้ที่จุดของฉัน / กรณีไม่ได้รับสิทธิ์', async () => {
    const page = await newPage({ geolocation: { latitude: 7.9871, longitude: 98.3012, accuracy: 12 }, permissions: ['geolocation'] });
    await login(page, 'field1', 'field-pass-1', '#water');
    assert.equal(await page.getByRole('button', { name: 'ปักหมุดตู้ที่จุดของฉัน' }).isDisabled(), true);
    await page.getByRole('button', { name: 'แสดงตำแหน่งของฉัน (GPS)' }).click();
    await page.locator('#water-map-box [data-gps-status]', { hasText: '±12 เมตร' }).waitFor();
    await page.locator('#water-map path.leaflet-interactive').first().waitFor({ state: 'attached' });
    assert.equal(await page.locator('#w-lat').inputValue(), '', 'GPS ต้องไม่กลายเป็นพิกัดตู้เองอัตโนมัติ');
    await page.getByRole('button', { name: 'ปักหมุดตู้ที่จุดของฉัน' }).click();
    assert.equal(await page.locator('#w-lat').inputValue(), '7.9871');
    assert.equal(await page.locator('#w-lng').inputValue(), '98.3012');
    await page.getByRole('button', { name: 'ดูฉันและหมุดตู้' }).click();
    await page.getByRole('button', { name: 'ล้างหมุดตู้' }).click();
    assert.equal(await page.locator('#w-lat').inputValue(), '');
    assert.equal(await page.locator('#water-map .pin-orange').count(), 0);
    await page.context().close();

    const denied = await newPage(); // ไม่ได้ให้สิทธิ์ตำแหน่ง
    await denied.context().clearPermissions();
    await login(denied, 'field1', 'field-pass-1', '#water');
    await denied.getByRole('button', { name: 'แสดงตำแหน่งของฉัน (GPS)' }).click();
    await denied.locator('#water-map-box [data-gps-status].warn', { hasText: 'ปักหมุดเอง' }).waitFor({ timeout: 25000 });
    await denied.context().close();
  });

  test('ค้นหา กรอง ล้างตัวกรอง และส่งออก CSV (UTF-8 BOM) ตามรายการที่แสดง', async () => {
    const page = await newPage();
    await login(page, 'field1', 'field-pass-1', '#water');
    // เพิ่มข้อมูลผ่าน API ของหน้าเว็บ (ใช้เซสชันเดียวกัน)
    await page.evaluate(async ({ today, yest }) => {
      const post = (b) => fetch('/api/water', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
      const all = { item1: 'pass', item2: 'pass', item3: 'pass', item4: 'pass', item5: 'pass', item6: 'pass' };
      await post({ client_id: 'e2e-filter-0001', kiosk_code: 'CT-601', location: 'หาดบางเทา', inspect_date: yest, inspector: 'มานี', items: all });
      await post({ client_id: 'e2e-filter-0002', kiosk_code: 'CT-602', location: 'วัดเชิงทะเล', inspect_date: yest, inspector: 'ปิติ', items: { ...all, item3: 'fix' }, follow_up_date: yest, notes: '=SUM(A1) "ทดสอบ"' });
    }, { today, yest: addDays(today, -1) });
    await page.reload();
    await page.locator('#water-list .record').nth(2).waitFor();
    assert.equal(await page.locator('#water-list .record').count(), 3);
    // ลำดับ: วันที่ตรวจล่าสุดก่อน (CT-501 วันนี้) แล้ววันเดียวกันรายการบันทึกทีหลังขึ้นก่อน (CT-602 ก่อน CT-601)
    const order = await page.locator('#water-list .rec-title').allInnerTexts();
    assert.deepEqual(order.map((t) => t.match(/CT-\d+/)[0]), ['CT-501', 'CT-602', 'CT-601']);
    assert.match(await page.locator('#water-list .record summary', { hasText: 'CT-602' }).innerText(), /ต้องติดตาม \(เลยวันนัด\)/);

    await page.getByRole('searchbox', { name: 'ค้นหาประวัติตู้' }).fill('บางเทา');
    await page.locator('#water-count', { hasText: 'แสดง 1 รายการ' }).waitFor();
    await page.getByRole('searchbox', { name: 'ค้นหาประวัติตู้' }).fill('');
    await page.getByLabel('สถานะ', { exact: true }).selectOption('follow');
    // รอผลของตัวกรองใหม่ (ผลค้นหาก่อนหน้าก็มี 1 รายการ จึงต้องรอให้เป็นตู้ CT-602)
    await page.locator('#water-list .rec-title', { hasText: 'CT-602' }).waitFor();
    await page.locator('#water-count', { hasText: 'แสดง 1 รายการ' }).waitFor();
    assert.equal(await page.locator('#water-list .record').count(), 1);
    assert.match(await page.locator('#water-list .rec-title').first().innerText(), /CT-602/);

    // ส่งออก CSV ตามรายการที่แสดง
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'ส่งออก CSV' }).click()]);
    const csv = readFileSync(await dl.path(), 'utf8');
    assert.equal(csv.charCodeAt(0), 0xfeff, 'ต้องมี UTF-8 BOM');
    const lines = csv.slice(1).trim().split('\r\n');
    assert.equal(lines.length, 2, 'หัวตาราง + 1 รายการ');
    assert.match(lines[0], /"รหัสตู้","สถานที่ตั้ง","วันที่ตรวจ","ผู้ตรวจ","1\. ความสะอาดตัวตู้และพื้นที่รอบตู้"/);
    assert.match(lines[0], /"หมายเหตุ","ละติจูด","ลองจิจูด","วันนัดติดตาม","สถานะติดตาม"/);
    assert.match(lines[1], /^"CT-602","วัดเชิงทะเล"/);
    assert.match(lines[1], /"ต้องแก้ไข"/);
    assert.match(lines[1], /"ต้องติดตาม"/);
    assert.match(lines[1], /"'=SUM\(A1\) ""ทดสอบ"""/, 'ต้องกันสูตร Excel และ escape เครื่องหมายคำพูด');
    assert.match(lines[1], /"ยังไม่เสร็จ \(เลยวันนัด\)"/);
    assert.match(dl.suggestedFilename(), /\.csv$/);

    // ช่วงวันที่ + เฉพาะล่าสุด
    await page.getByRole('button', { name: 'ล้างตัวกรอง' }).click();
    await page.locator('#water-count', { hasText: 'แสดง 3 รายการ' }).waitFor();
    await page.getByLabel('ตั้งแต่วันที่').fill(today);
    await page.locator('#water-count', { hasText: 'แสดง 1 รายการ' }).waitFor();
    await page.getByRole('button', { name: 'ล้างตัวกรอง' }).click();
    await page.locator('#water-count', { hasText: 'แสดง 3 รายการ' }).waitFor();
    await page.getByLabel('เฉพาะผลตรวจล่าสุดของแต่ละตู้').check();
    await page.locator('#water-count', { hasText: 'แสดง 3 รายการ' }).waitFor();

    // ติ๊ก "ติดตามเสร็จแล้ว" จากประวัติ
    await page.getByRole('button', { name: 'ล้างตัวกรอง' }).click();
    const r602 = page.locator('#water-list .record', { hasText: 'CT-602' });
    await r602.locator('summary').click();
    await r602.getByLabel('ติดตามเสร็จแล้ว').check();
    await page.locator('#water-list .record summary', { hasText: 'CT-602' }).filter({ hasText: 'ติดตามเสร็จแล้ว' }).waitFor();
    await page.locator('#water-stats .stat-done .stat-num', { hasText: '1' }).waitFor();
    assert.deepEqual(page.errors, []);
    await page.context().close();
  });

  test('ตรวจคลอรีน: บันทึกค่า 0 และทศนิยม เรียงล่าสุดก่อน และเก็บข้อมูลฟอร์มเมื่อบันทึกไม่สำเร็จ', async () => {
    const page = await newPage();
    await login(page, 'field1', 'field-pass-1', '#chlorine');
    await page.locator('#view-chlorine').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#c-date').inputValue(), today);

    await page.getByLabel('จุดเก็บตัวอย่าง').fill('ก๊อกปลายท่อ หมู่ 2');
    await page.locator('#c-value').fill('0');
    await page.getByRole('button', { name: 'บันทึกค่าคลอรีน' }).click();
    await page.locator('.toast-success', { hasText: 'บันทึกค่าคลอรีน 0 มก./ล.' }).waitFor();

    await page.getByLabel('จุดเก็บตัวอย่าง').fill('โรงเรียนบ้านเชิงทะเล');
    await page.locator('#c-value').fill('0.25');
    await page.locator('#c-notes').fill('เก็บตัวอย่าง 09.00 น.');

    // จำลองเน็ตหลุดครั้งแรก → แสดงข้อผิดพลาด ข้อมูลยังอยู่
    let attempts = 0;
    await page.route('**/api/chlorine', async (route) => {
      if (route.request().method() === 'POST' && attempts++ === 0) return route.abort('internetdisconnected');
      return route.continue();
    });
    await page.getByRole('button', { name: 'บันทึกค่าคลอรีน' }).click();
    await page.locator('#chlorine-form-error', { hasText: 'บันทึกไม่สำเร็จ' }).waitFor();
    assert.equal(await page.locator('#c-value').inputValue(), '0.25');
    assert.equal(await page.locator('#c-notes').inputValue(), 'เก็บตัวอย่าง 09.00 น.');
    // ลองใหม่สำเร็จ
    await page.getByRole('button', { name: 'บันทึกค่าคลอรีน' }).click();
    await page.locator('.toast-success', { hasText: 'บันทึกค่าคลอรีน 0.25 มก./ล.' }).waitFor();

    await page.locator('#chlorine-list .record').nth(1).waitFor();
    assert.equal(await page.locator('#chlorine-list .record').count(), 2);
    const values = await page.locator('#chlorine-list .rec-value').allInnerTexts();
    assert.deepEqual(values, ['0.25', '0']);
    const first = page.locator('#chlorine-list .record').first();
    assert.match(await first.locator('summary').innerText(), /โรงเรียนบ้านเชิงทะเล/);
    await first.locator('summary').click();
    await first.getByText('เก็บตัวอย่าง 09.00 น.').waitFor();
    await first.getByText('นางสาว ภาคสนาม หนึ่ง').waitFor();

    // ค่าไม่ถูกต้อง
    await page.getByLabel('จุดเก็บตัวอย่าง').fill('จุดทดสอบ');
    await page.locator('#c-value').fill('-1');
    await page.getByRole('button', { name: 'บันทึกค่าคลอรีน' }).click();
    await page.locator('[data-err="free_chlorine"]', { hasText: 'ค่าคลอรีนต้องเป็นตัวเลข' }).waitFor();
    assert.deepEqual(page.errors, []);
    await page.context().close();
  });

  test('บันทึกตู้น้ำไม่สำเร็จ → เก็บฟอร์มไว้ และลองใหม่ไม่เกิดรายการซ้ำ', async () => {
    const page = await newPage();
    await login(page, 'field1', 'field-pass-1', '#water');
    await page.locator('#water-list .record').first().waitFor();
    const before = await page.locator('#water-list .record').count();
    await page.locator('#w-kiosk').fill('CT-777');
    await page.locator('#w-location').fill('ท่าเรือ');
    await item(page, 1).getByText('ผ่าน', { exact: true }).click();
    // คำขอแรกไปถึงเซิร์ฟเวอร์และบันทึกแล้ว แต่คำตอบหายระหว่างทาง (เน็ตหลุด)
    let n = 0;
    await page.route('**/api/water', async (route) => {
      if (route.request().method() === 'POST' && n++ === 0) {
        await route.fetch();
        return route.abort('connectionreset');
      }
      return route.continue();
    });
    await page.getByRole('button', { name: 'บันทึกผลตรวจ' }).click();
    await page.locator('#water-form-error', { hasText: 'บันทึกไม่สำเร็จ' }).waitFor();
    assert.equal(await page.locator('#w-kiosk').inputValue(), 'CT-777');
    assert.equal(await item(page, 1).getByRole('radio', { name: 'ผ่าน' }).isChecked(), true);
    await page.getByRole('button', { name: 'บันทึกผลตรวจ' }).click();
    await page.locator('.toast-success', { hasText: 'CT-777' }).waitFor();
    await page.locator('#water-list .record summary', { hasText: 'CT-777' }).waitFor();
    assert.equal(await page.locator('#water-list .record').count(), before + 1);
    assert.equal(await page.locator('#water-list .record', { hasText: 'CT-777' }).count(), 1);
    await page.context().close();
  });

  test('แยกประวัติระหว่างบัญชี และใช้บัญชีเดิมเปิดดูจากอีกเครื่องได้', async () => {
    const other = await newPage();
    await login(other, 'field2', 'field-pass-2', '#water');
    await other.locator('#water-list .empty', { hasText: 'ยังไม่มีประวัติการตรวจ' }).waitFor();
    assert.equal(await other.locator('#water-stats .stat-num').first().innerText(), '0');
    await other.goto(srv.base + '/#chlorine');
    await other.locator('#chlorine-list .empty').waitFor();
    await other.getByRole('button', { name: 'ออกจากระบบ' }).click();
    await other.locator('#login-view').waitFor({ state: 'visible' });
    await other.context().close();

    // "คอมพิวเตอร์" อีกเครื่อง ใช้บัญชีเดิมเห็นประวัติที่บันทึกจากมือถือ
    const desktop = await newPage({ viewport: { width: 1366, height: 900 } });
    await login(desktop, 'field1', 'field-pass-1', '#water');
    await desktop.locator('#water-list .record summary', { hasText: 'CT-501' }).waitFor();
    await desktop.goto(srv.base + '/#chlorine');
    await desktop.locator('#chlorine-list .record').nth(1).waitFor();
    await desktop.context().close();
  });

  test('ย้ายประวัติจาก localStorage เวอร์ชันเดิมโดยไม่สร้างข้อมูลซ้ำ', async () => {
    const page = await newPage();
    await page.goto(srv.base + '/');
    await page.evaluate(() => {
      localStorage.setItem('waterInspections', JSON.stringify([
        { id: 1, kioskCode: 'OLD-9', location: 'ตู้เก่าหน้าอบต.', date: '2025-01-15', inspector: 'คนเก่า', items: ['pass', 'pass', 'fix', 'pass', 'pass', 'pass'], notes: 'ข้อมูลเก่า' },
      ]));
      localStorage.setItem('chlorineRecords', JSON.stringify([{ point: 'ประปาหมู่บ้าน', date: '2025-01-15', value: 0.3, inspector: 'คนเก่า' }]));
    });
    await login(page, 'field2', 'field-pass-2');
    await page.locator('#migrate-card').waitFor({ state: 'visible' });
    await page.getByRole('button', { name: 'ย้ายประวัติขึ้นฐานข้อมูลออนไลน์' }).click();
    await page.locator('#migrate-result', { hasText: 'ตู้น้ำ 1 รายการ, คลอรีน 1 รายการ' }).waitFor();
    await page.getByRole('button', { name: 'ย้ายประวัติขึ้นฐานข้อมูลออนไลน์' }).click();
    await page.locator('#migrate-result', { hasText: 'ตู้น้ำ 0 รายการ, คลอรีน 0 รายการ · ข้ามรายการที่มีอยู่แล้ว 2 รายการ' }).waitFor();
    await page.goto(srv.base + '/#water');
    await page.locator('#water-list .record summary', { hasText: 'OLD-9' }).waitFor();
    assert.equal(await page.locator('#water-list .record').count(), 1);
    await page.context().close();
  });
});
