// ทดสอบผ่านเบราว์เซอร์จริง: แบบสำรวจสุขาภิบาลตู้น้ำ (ข้อความต้นฉบับ, กรอกบนมือถือ, ลายเซ็น, รูปถ่าย, บันทึก,
// แก้ไขผ่านแอดมิน, ค้นหา/กรอง, Excel, PDF, พิมพ์ A4, แยกสิทธิ์) และทะเบียนตู้น้ำ
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync, copyFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { deflateSync } from 'node:zlib';
import { join } from 'node:path';
import { startServer, registerUser, todayTH } from './helpers.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = new URL('..', import.meta.url).pathname;
const OUT = join(ROOT, 'test-results');
mkdirSync(OUT, { recursive: true });

let srv, browser;
const today = todayTH();
const TH_MONTHS_FULL = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const [ty, tm, td] = today.split('-').map(Number);

/** สร้างไฟล์ PNG สีพื้นจริง (ให้เบราว์เซอร์ถอดรหัสได้) */
function makePng(w, h, [r, g, b]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const x of buf) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td2 = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td2));
    return Buffer.concat([len, td2, c]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = y * (w * 3 + 1) + 1 + x * 3;
    const stripe = ((x >> 4) + (y >> 4)) % 2 ? 40 : 0;
    raw[o] = r - stripe; raw[o + 1] = g - stripe; raw[o + 2] = b;
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** แยกข้อความต้นฉบับเป็นท่อน ๆ (ตัดเครื่องหมาย markdown และเส้นจุดไข่ปลาสำหรับเติม) */
function originalSegments() {
  const md = readFileSync(join(ROOT, 'tests/fixtures/survey-original.md'), 'utf8');
  const segs = [];
  for (let line of md.split('\n')) {
    line = line.trim().replace(/^#+\s*/, '').replace(/^-\s+/, '').replace(/^\d+\.\s+/, '').replace(/\*\*/g, '');
    for (const part of line.split(/\.{3,}/)) {
      const p = part.trim();
      if (p) segs.push(p);
    }
  }
  return [...new Set(segs)];
}
const norm = (s) => s.replace(/\s+/g, ' ');

before(async () => {
  srv = await startServer();
  await registerUser(srv.base, 'officer1', 'นางสาวใจดี มีสุข', 'officer-pass-1');
  await registerUser(srv.base, 'officer2', 'นายสมปอง ตรวจไว', 'officer-pass-2');
  browser = await chromium.launch();
});
after(async () => {
  if (browser) await browser.close();
  if (srv) srv.stop();
});

async function newPage(opts = {}) {
  const context = await browser.newContext({ locale: 'th-TH', acceptDownloads: true, ...opts });
  await context.route(/tile\.openstreetmap\.org/, (r) => r.fulfill({ status: 204, body: '' }));
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  return page;
}

async function login(page, username, password, hash = '') {
  await page.goto(srv.base + '/' + hash);
  await page.getByLabel('ชื่อผู้ใช้', { exact: true }).fill(username);
  await page.getByLabel('รหัสผ่าน', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'เข้าสู่ระบบ', exact: true }).click();
  await page.waitForFunction(() => !document.getElementById('tabs').hidden);
}

const crit = (page, n) => page.locator(`#survey-form [data-crit="c${n}"]`);

async function sign(page, canvasSel, kind) {
  const c = page.locator(canvasSel);
  await c.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const b = await c.boundingBox();
  if (kind === 'mouse') {
    await page.mouse.move(b.x + 20, b.y + b.height * 0.6);
    await page.mouse.down();
    for (let i = 1; i <= 12; i++) await page.mouse.move(b.x + 20 + i * 18, b.y + b.height * (0.6 + 0.25 * Math.sin(i)));
    await page.mouse.up();
  } else {
    // นิ้ว: ส่งเหตุการณ์สัมผัสจริงผ่าน Chrome DevTools Protocol (เบราว์เซอร์แปลงเป็น PointerEvent ชนิด touch)
    const cdp = await page.context().newCDPSession(page);
    const pt = (x, y) => [{ x: b.x + x, y: b.y + y, id: 1 }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt(30, 40) });
    for (let i = 1; i <= 10; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pt(30 + i * 20, 40 + (i % 2) * 50) });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
    await page.waitForTimeout(700); // ให้ตัวตรวจจับท่าทางของเบราว์เซอร์จบท่าลาก ก่อนแตะปุ่มถัดไป
  }
}

async function fillSurvey(page, o = {}) {
  const f = page.locator('#survey-form');
  await f.getByLabel('ลำดับที่').fill(o.seq || '007');
  await f.getByLabel('ชื่อเจ้าของ/ผู้ครอบครอง').fill(o.owner || 'นายประเสริฐ ทองดี');
  await f.getByLabel('เบอร์โทรศัพท์').fill(o.phone || '0812345678');
  await f.getByLabel('ที่อยู่', { exact: true }).fill('99/9 หมู่ 2 ต.เชิงทะเล อ.ถลาง จ.ภูเก็ต');
  await f.locator('label.choice', { hasText: o.place || 'ร้านค้า' }).click();
  await f.getByLabel('ตั้งอยู่เลขที่').fill(o.house || '99/9');
  await f.getByLabel('หมู่ที่').selectOption(String(o.moo || 2));
  await f.getByLabel('ซอย').fill(o.soi || 'ซอยบางเทา 3');
  await f.locator('label.choice', { hasText: 'น้ำประปาภูมิภาค' }).click();
  await f.locator('label.choice', { hasText: /^ใส$/ }).click();
  await f.locator('label.choice', { hasText: 'ไม่มีการปรับปรุง' }).click();
  for (let i = 1; i <= 10; i++) {
    await crit(page, i).locator('label.choice', { hasText: (o.fails || []).includes(i) ? 'ไม่ผ่าน' : /^ผ่าน$/ }).click();
  }
  await f.getByLabel('ระบุความถี่ (ข้อ 10)').fill('ทุก 3 เดือน');
}

describe('แบบสำรวจสุขาภิบาลตู้น้ำ', () => {
  test('ข้อความในฟอร์มตรงกับต้นฉบับทุกข้อ และเมนูหลักครบ', async () => {
    const page = await newPage();
    await login(page, 'officer1', 'officer-pass-1');
    // หน้าแรก: ชื่อหน่วยงาน + เมนูหลัก + ทางเข้าอื่น
    const home = page.locator('#view-home');
    await home.getByText('กองสาธารณสุขและสิ่งแวดล้อม').first().waitFor();
    await home.getByText('องค์การบริหารส่วนตำบลเชิงทะเล').first().waitFor();
    for (const name of ['กรอกแบบสำรวจ', 'ประวัติการประเมิน', 'สรุปรายหมู่บ้าน', 'ตรวจตู้น้ำ', 'ตรวจคลอรีน', 'ทะเบียนตู้น้ำ']) {
      assert.equal(await home.getByRole('link', { name: new RegExp(name) }).count(), 1, `หน้าแรกต้องมีทางเข้า ${name}`);
    }
    await home.getByRole('link', { name: /กรอกแบบสำรวจ/ }).click();
    await page.locator('#survey-form').waitFor();
    assert.equal(await page.locator('#tabs [data-tab=survey]').getAttribute('aria-current'), 'page');
    const text = norm(await page.locator('#survey-form').innerText());
    const missing = originalSegments().filter((s) => !text.includes(norm(s)));
    assert.deepEqual(missing, [], 'ข้อความต้นฉบับที่ไม่พบในฟอร์ม');
    // หมู่บ้าน 6 แห่ง
    const moos = await page.locator('#survey-form select[name=moo] option').allInnerTexts();
    assert.deepEqual(moos.slice(1), ['หมู่ที่ 1 บ้านเชิงทะเล', 'หมู่ที่ 2 บ้านบางเทา', 'หมู่ที่ 3 บ้านหาดสุรินทร์', 'หมู่ที่ 4 บ้านป่าลัก', 'หมู่ที่ 5 บ้านบางเทานอก', 'หมู่ที่ 6 บ้านโคกโตนด – ลายัน']);
    assert.deepEqual(page.errors, []);
    await page.context().close();
  });

  test('กรอกบนจอมือถือ: ค่าเริ่มต้น ช่องระบุเพิ่ม คะแนนทันที รูปถ่าย ลายเซ็น บันทึก และดูผล/PDF/พิมพ์', async () => {
    const page = await newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    await login(page, 'officer1', 'officer-pass-1', '#survey/new');
    const f = page.locator('#survey-form');
    await f.waitFor();
    // วันที่เริ่มต้นเป็นวันนี้ตามเวลาไทย + แสดงแบบไทย พ.ศ.
    assert.equal(await f.locator('input[name=survey_date]').inputValue(), today);
    assert.equal(await page.locator('#s-date-preview').innerText(), `วันที่สำรวจ ${td} เดือน ${TH_MONTHS_FULL[tm - 1]} พ.ศ. ${ty + 543}`);
    assert.equal(await f.getByLabel('ชื่อผู้ประเมิน', { exact: true }).inputValue(), 'นางสาวใจดี มีสุข');

    // ส่งฟอร์มว่าง → แจ้งข้อผิดพลาด ไม่บันทึก
    await page.getByRole('button', { name: 'บันทึกแบบประเมิน' }).click();
    await page.locator('#survey-form-error').waitFor();
    assert.match(await page.locator('[data-err=criteria]').innerText(), /กรุณาประเมินให้ครบ 10 ข้อ/);

    // ช่อง "อื่น ๆ ระบุ" และวิธีปรับปรุงน้ำ แสดงและบังคับเมื่อเลือก
    const otherPlace = f.locator('[data-other=place_type]');
    assert.equal(await otherPlace.isVisible(), false);
    await f.locator('.chips label.choice', { hasText: 'อื่น ๆ ระบุ' }).first().tap();
    assert.equal(await otherPlace.isVisible(), true);
    await f.locator('.chips label.choice', { hasText: 'มีการปรับปรุงเบื้องต้น ด้วยวิธี' }).tap();
    assert.equal(await f.locator('[data-other=treatment]').isVisible(), true);
    // แหล่งน้ำเลือกได้หลายข้อ / สถานที่เลือกได้ข้อเดียว
    await f.locator('label.choice', { hasText: 'น้ำประปาหมู่บ้าน' }).tap();
    await f.locator('label.choice', { hasText: 'บ่อบาดาล' }).tap();
    assert.equal(await f.locator('input[name=water_sources]:checked').count(), 2);
    await f.locator('label.choice', { hasText: 'หอพักฯ' }).tap();
    assert.equal(await f.locator('input[name=place_type]:checked').count(), 1);
    assert.equal(await otherPlace.isVisible(), false);

    // คะแนนทันที (ฐาน 10 ข้อ)
    await crit(page, 1).locator('label.choice', { hasText: /^ผ่าน$/ }).tap();
    await crit(page, 2).locator('label.choice', { hasText: 'ไม่ผ่าน' }).tap();
    await crit(page, 3).locator('label.choice', { hasText: /^ผ่าน$/ }).tap();
    assert.match(norm(await page.locator('#s-score').innerText()), /ตอบแล้ว 3\/10 ข้อ.*ผ่าน 2 ข้อ \(20\.00%\).*ไม่ผ่าน 1 ข้อ \(10\.00%\)/);
    await crit(page, 2).locator('label.choice', { hasText: /^ผ่าน$/ }).tap();
    assert.equal(await crit(page, 2).locator('input[value=fail]').isChecked(), false, 'เลือกได้หนึ่งผลต่อข้อ');

    await fillSurvey(page, { place: 'ร้านค้า', fails: [2, 7] });
    await f.locator('label.choice', { hasText: 'อื่น ๆ ระบุ' }).nth(1).tap();
    await f.getByLabel('ระบุแหล่งน้ำ (อื่น ๆ)').fill('น้ำฝน');
    await f.locator('label.choice', { hasText: 'มีการปรับปรุงเบื้องต้น ด้วยวิธี' }).tap();
    await page.getByRole('button', { name: 'บันทึกแบบประเมิน' }).click();
    assert.match(await page.locator('[data-err=treatment_method]').innerText(), /กรุณาระบุวิธี/);
    await f.getByLabel('ระบุวิธีปรับปรุงคุณภาพน้ำ').fill('กรองผ่านถังทรายและคาร์บอน');
    assert.match(norm(await page.locator('#s-score').innerText()), /ตอบแล้ว 10\/10 ข้อ.*ผ่าน 8 ข้อ \(80\.00%\).*ไม่ผ่าน 2 ข้อ \(20\.00%\)/);

    await f.getByLabel('คำแนะนำเพิ่มเติม').fill(('ควรล้างทำความสะอาดถังเก็บน้ำภายในตู้อย่างน้อยเดือนละ 1 ครั้ง และติดป้ายบันทึกวันที่เปลี่ยนไส้กรองให้ชัดเจน ').repeat(14) + '\nย้ายตู้ให้ห่างจากรางระบายน้ำ');

    // รูปถ่าย: เลือกจากเครื่อง 3 รูป ดูตัวอย่าง แล้วเอาออก 1 รูป
    const chooser = page.waitForEvent('filechooser');
    await f.getByRole('button', { name: /เลือกจากเครื่อง/ }).click();
    await (await chooser).setFiles([
      { name: 'kiosk-front.png', mimeType: 'image/png', buffer: makePng(640, 480, [60, 130, 220]) },
      { name: 'kiosk-tap.png', mimeType: 'image/png', buffer: makePng(480, 640, [230, 160, 60]) },
      { name: 'extra.png', mimeType: 'image/png', buffer: makePng(300, 300, [120, 200, 120]) },
    ]);
    await f.locator('#s-photos .photo-item').nth(2).waitFor();
    await f.getByRole('button', { name: 'เอารูปที่ 3 ออก' }).tap();
    assert.equal(await f.locator('#s-photos .photo-item').count(), 2);
    assert.match(await f.locator('#s-photos').innerText(), /2\/6 รูป/);
    // ปุ่มถ่ายรูปเปิดกล้อง (input capture)
    assert.equal(await f.locator('#s-photos input[capture=environment]').count(), 1);

    // ลายเซ็น: ผู้รับการประเมินเซ็นด้วยนิ้ว ผู้ประเมินเซ็นด้วยเมาส์ ล้างแล้วเซ็นใหม่ได้
    await f.getByLabel('ชื่อผู้รับการประเมิน').fill('นายประเสริฐ ทองดี');
    await sign(page, '#s-assessee-pad', 'touch');
    assert.equal(await page.locator('#s-assessee-state').innerText(), '✓ ลงลายเซ็นแล้ว');
    await f.locator('#s-assessee-clear').tap();
    assert.equal(await page.locator('#s-assessee-state').innerText(), 'ยังไม่ได้ลงลายเซ็น');
    await sign(page, '#s-assessee-pad', 'touch');
    await sign(page, '#s-assessor-pad', 'mouse');
    assert.equal(await page.locator('#s-assessor-state').innerText(), '✓ ลงลายเซ็นแล้ว');
    await page.screenshot({ path: join(OUT, 'survey-mobile-form.png'), fullPage: false });

    // บันทึก
    await page.getByRole('button', { name: 'บันทึกแบบประเมิน' }).click();
    await page.locator('#survey-saved').waitFor({ state: 'visible' });
    assert.match(await page.locator('#survey-saved-text').innerText(), /ลำดับที่ 007 .* ผ่าน 8 ข้อ \(80\.00%\) ไม่ผ่าน 2 ข้อ \(20\.00%\)/);
    await page.getByRole('link', { name: 'ดูผลประเมิน' }).click();
    await page.locator('#report-pages .a4-page').first().waitFor();
    await page.locator('#report-status', { hasText: 'หน้า A4' }).waitFor();
    const pages = await page.locator('#report-pages .a4-page').count();
    assert.ok(pages >= 2, `รายงานควรมีหลายหน้า (มี ${pages})`);
    const report = norm(await page.locator('#report-pages').innerText());
    const missing = originalSegments().filter((s) => !report.includes(norm(s)));
    assert.deepEqual(missing, [], 'ข้อความต้นฉบับที่ไม่พบในรายงาน');
    for (const v of ['007', '0812345678', 'นายประเสริฐ ทองดี', 'ซอยบางเทา 3', '2 บ้านบางเทา', 'น้ำฝน', 'กรองผ่านถังทรายและคาร์บอน', 'ทุก 3 เดือน',
      `วันที่สำรวจ ${td} เดือน ${TH_MONTHS_FULL[tm - 1]} พ.ศ. ${ty + 543}`, 'ผ่าน 8 ข้อ (ร้อยละ 80.00) · ไม่ผ่าน 2 ข้อ (ร้อยละ 20.00) จากทั้งหมด 10 ข้อ',
      'ย้ายตู้ให้ห่างจากรางระบายน้ำ', 'กองสาธารณสุขและสิ่งแวดล้อม']) {
      assert.ok(report.includes(v), `รายงานต้องมี "${v}"`);
    }
    assert.equal(await page.locator('#report-pages .r-photo img').count(), 2);
    assert.equal(await page.locator('#report-pages .r-sig-box img').count(), 2);
    assert.equal(await page.locator('#report-pages .r-crit .rtick').count(), 10);
    // ไม่มีหน้าที่เนื้อหาล้น
    const overflow = await page.locator('#report-pages .a4-content').evaluateAll((els) => els.filter((e) => e.scrollHeight > e.clientHeight + 2).length);
    assert.equal(overflow, 0, 'ไม่มีหน้าที่เนื้อหาล้นกรอบ A4');
    await page.screenshot({ path: join(OUT, 'survey-mobile-report.png') });

    // ดาวน์โหลด PDF
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.getByRole('button', { name: 'ดาวน์โหลด PDF' }).tap()]);
    assert.match(dl.suggestedFilename(), /^survey-007-\d{4}-\d{2}-\d{2}\.pdf$/);
    const pdfPath = join(OUT, 'survey-007.pdf');
    copyFileSync(await dl.path(), pdfPath);
    const info = execFileSync('pdfinfo', [pdfPath]).toString();
    assert.match(info, new RegExp(`Pages:\\s+${pages}\\b`));
    assert.match(info, /Page size:\s+595\.2\d* x 841\.8\d* pts \(A4\)/);
    execFileSync('pdftoppm', ['-png', '-r', '60', pdfPath, join(OUT, 'survey-007-page')]);

    // พิมพ์ A4: ปุ่มเปิดหน้าต่างพิมพ์ของเบราว์เซอร์ และหน้าพิมพ์มีเฉพาะรายงาน
    await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
    await page.getByRole('button', { name: 'พิมพ์ A4' }).tap();
    assert.equal(await page.evaluate(() => window.__printed), 1);
    await page.emulateMedia({ media: 'print' });
    assert.equal(await page.locator('.site-header').isVisible(), false);
    assert.equal(await page.locator('.report-toolbar').isVisible(), false);
    await page.emulateMedia({ media: 'screen' });
    assert.deepEqual(page.errors, []);
    await page.context().close();

    // สร้าง PDF จากหน้าพิมพ์ของเบราว์เซอร์ (เหมือนกด "บันทึกเป็น PDF" ในหน้าต่างพิมพ์) ตรวจขนาด/จำนวนหน้า/ข้อความ
    const desk = await newPage({ viewport: { width: 1280, height: 900 } });
    await login(desk, 'officer1', 'officer-pass-1', '#survey/history');
    await desk.locator('#survey-list .record').first().waitFor();
    await desk.locator('#survey-list .record summary').first().click();
    await desk.getByRole('link', { name: 'ดูผลประเมิน' }).first().click();
    await desk.locator('#report-status', { hasText: 'หน้า A4' }).waitFor();
    const deskPages = await desk.locator('#report-pages .a4-page').count();
    const printPdf = join(OUT, 'survey-007-print.pdf');
    await desk.pdf({ path: printPdf, preferCSSPageSize: true, printBackground: true });
    const pinfo = execFileSync('pdfinfo', [printPdf]).toString();
    assert.match(pinfo, new RegExp(`Pages:\\s+${deskPages}\\b`), 'จำนวนหน้าพิมพ์ต้องเท่ากับหน้ารายงาน');
    assert.match(pinfo, /A4/);
    const ptext = execFileSync('pdftotext', ['-layout', printPdf, '-']).toString();
    assert.ok(ptext.includes('แบบสำรวจข้อมูลตู้น้ำหยอดเหรียญ'), 'หน้าพิมพ์ต้องมีหัวเรื่อง');
    assert.ok(!ptext.includes('ดาวน์โหลด PDF') && !ptext.includes('ออกจากระบบ'), 'หน้าพิมพ์ต้องไม่มีเมนู/ปุ่ม');
    execFileSync('pdftoppm', ['-png', '-r', '60', '-f', '1', '-l', '1', printPdf, join(OUT, 'survey-007-print')]);
    await desk.context().close();
  });

  test('บันทึกไม่สำเร็จ (เน็ตหลุด) → เก็บข้อมูลในฟอร์ม และลองใหม่ไม่เกิดรายการซ้ำ', async () => {
    const page = await newPage();
    await login(page, 'officer1', 'officer-pass-1', '#survey/new');
    await fillSurvey(page, { seq: '0450', owner: 'เน็ตหลุด ทดสอบ', moo: 3 });
    let n = 0;
    await page.route('**/api/surveys', async (route) => {
      if (route.request().method() === 'POST' && n++ === 0) { await route.fetch(); return route.abort('connectionreset'); }
      return route.continue();
    });
    await page.getByRole('button', { name: 'บันทึกแบบประเมิน' }).click();
    await page.locator('#survey-form-error', { hasText: 'บันทึกไม่สำเร็จ' }).waitFor();
    assert.equal(await page.locator('#survey-form input[name=seq_no]').inputValue(), '0450');
    assert.equal(await crit(page, 10).locator('input[value=pass]').isChecked(), true);
    await page.getByRole('button', { name: 'บันทึกแบบประเมิน' }).click();
    await page.locator('#survey-saved').waitFor({ state: 'visible' });
    const count = await page.evaluate(async () => (await (await fetch('/api/surveys?q=0450')).json()).items.length);
    assert.equal(count, 1);
    await page.context().close();
  });

  test('แก้ไขผ่านรหัสแอดมิน: ตั้งรหัสครั้งแรก โหลดข้อมูลเดิมครบ บันทึกทับ กันทับจากอีกเครื่อง เปลี่ยนรหัส/ออกจากโหมดแอดมิน', async () => {
    const page = await newPage();
    await login(page, 'officer1', 'officer-pass-1', '#survey/history');
    await page.locator('#survey-list .record', { hasText: 'ลำดับที่ 007' }).locator('summary').click();
    const rec = page.locator('#survey-list .record', { hasText: 'ลำดับที่ 007' });
    await rec.locator('.sig-view img').nth(1).waitFor();
    assert.equal(await rec.locator('.photo-item img').count(), 2);
    await rec.getByRole('link', { name: 'แก้ไข (แอดมิน)' }).click();

    // ยังไม่ได้ตั้งรหัส → กล่องตั้งรหัสครั้งแรก
    const dlg = page.locator('#admin-dialog');
    await dlg.waitFor({ state: 'visible' });
    assert.equal(await page.locator('#admin-dialog-title').innerText(), 'ตั้งรหัสแอดมินครั้งแรก');
    await dlg.getByLabel(/รหัสผ่านเข้าสู่ระบบของบัญชีนี้/).fill('officer-pass-1');
    await dlg.getByLabel('ตั้งรหัสแอดมิน').fill('short');
    await dlg.getByLabel('ยืนยันรหัสแอดมิน').fill('short');
    await dlg.getByRole('button', { name: 'บันทึกรหัสแอดมิน' }).click();
    await dlg.getByText('รหัสแอดมินต้องมีอย่างน้อย 8 ตัวอักษร').waitFor();
    await dlg.getByLabel('ตั้งรหัสแอดมิน').fill('Admin#2569');
    await dlg.getByLabel('ยืนยันรหัสแอดมิน').fill('Admin#2569');
    await dlg.getByRole('button', { name: 'บันทึกรหัสแอดมิน' }).click();
    await dlg.waitFor({ state: 'hidden' });
    await page.locator('#admin-exit-btn').waitFor({ state: 'visible' });
    // ด้านล่างเมนูแสดงผู้ใช้งานและชื่อแอดมินที่กำลังใช้งาน
    assert.equal(await page.locator('#user-name').innerText(), 'นางสาวใจดี มีสุข');
    assert.equal(await page.locator('#user-username').innerText(), 'บัญชี: officer1');
    assert.equal(await page.locator('#admin-state').innerText(), '🔑 แอดมิน: นางสาวใจดี มีสุข');
    assert.match(await page.locator('#admin-until').innerText(), /^ใช้งานได้ถึง \d{2}:\d{2} น\.$/);
    assert.equal(await page.locator('#header-admin-chip').isVisible(), true);

    // ฟอร์มโหลดข้อมูลเดิมครบ
    const f = page.locator('#survey-form');
    await page.locator('#survey-edit-banner', { hasText: 'ลำดับที่ 007' }).waitFor();
    assert.equal(await f.locator('input[name=seq_no]').inputValue(), '007');
    assert.equal(await f.locator('input[name=phone]').inputValue(), '0812345678');
    assert.equal(await f.locator('select[name=moo]').inputValue(), '2');
    assert.equal(await f.locator('input[name=place_type][value=shop]').isChecked(), true);
    assert.deepEqual(await f.locator('input[name=water_sources]:checked').evaluateAll((els) => els.map((e) => e.value)), ['pwa', 'village', 'artesian', 'other']);
    assert.equal(await f.locator('input[name=water_source_other]').inputValue(), 'น้ำฝน');
    assert.equal(await f.locator('input[name=treatment_method]').inputValue(), 'กรองผ่านถังทรายและคาร์บอน');
    assert.equal(await crit(page, 2).locator('input[value=fail]').isChecked(), true);
    assert.equal(await crit(page, 7).locator('input[value=fail]').isChecked(), true);
    assert.equal(await crit(page, 1).locator('input[value=pass]').isChecked(), true);
    assert.equal(await f.locator('#s-photos .photo-item').count(), 2);
    await page.locator('#s-assessee-state', { hasText: '✓ ลงลายเซ็นแล้ว' }).waitFor();
    await page.locator('#s-assessor-state', { hasText: '✓ ลงลายเซ็นแล้ว' }).waitFor();

    // อีกเครื่อง (บัญชีเดียวกัน) เปิดฟอร์มแก้ไขค้างไว้
    const other = await newPage();
    await login(other, 'officer1', 'officer-pass-1', '#survey/history');
    await other.locator('#survey-list .record', { hasText: 'ลำดับที่ 007' }).locator('summary').click();
    await other.locator('#survey-list .record', { hasText: 'ลำดับที่ 007' }).getByRole('link', { name: 'แก้ไข (แอดมิน)' }).click();
    await other.locator('#admin-dialog').getByLabel('รหัสแอดมิน', { exact: true }).fill('Admin#2569');
    await other.locator('#admin-dialog').getByRole('button', { name: 'เข้าสู่โหมดแอดมิน' }).click();
    await other.locator('#survey-edit-banner', { hasText: 'ลำดับที่ 007' }).waitFor();

    // เครื่องแรกบันทึกการแก้ไข
    await crit(page, 7).locator('label.choice', { hasText: /^ผ่าน$/ }).click();
    await f.getByLabel('ชื่อเจ้าของ/ผู้ครอบครอง').fill('นายประเสริฐ ทองดี (แก้ไข)');
    await page.getByRole('button', { name: 'บันทึกการแก้ไข' }).click();
    await page.locator('#report-status', { hasText: 'หน้า A4' }).waitFor();
    assert.ok(norm(await page.locator('#report-pages').innerText()).includes('ผ่าน 9 ข้อ (ร้อยละ 90.00)'));
    assert.ok(norm(await page.locator('#report-pages').innerText()).includes('นายประเสริฐ ทองดี (แก้ไข)'));

    // เครื่องที่สองบันทึกทับ → ถูกปฏิเสธ (409) และข้อมูลในฟอร์มยังอยู่
    await other.locator('#survey-form').getByLabel('ซอย').fill('ซอยทับข้อมูล');
    await other.getByRole('button', { name: 'บันทึกการแก้ไข' }).click();
    await other.locator('#survey-form-error', { hasText: 'ถูกแก้ไขจากอีกเครื่อง' }).waitFor();
    await other.getByRole('button', { name: 'โหลดข้อมูลล่าสุด' }).click();
    await other.locator('#survey-edit-banner', { hasText: 'ฉบับแก้ไขครั้งที่ 2' }).waitFor();
    assert.equal(await other.locator('#survey-form input[name=owner_name]').inputValue(), 'นายประเสริฐ ทองดี (แก้ไข)');
    await other.context().close();

    // ประวัติยังมีรายการเดียว
    const n = await page.evaluate(async () => (await (await fetch('/api/surveys?q=007')).json()).items.filter((x) => x.seq_no === '007').length);
    assert.equal(n, 1);

    // เปลี่ยนรหัสแอดมิน และออกจากโหมดแอดมิน
    await page.getByRole('button', { name: 'เปลี่ยนรหัสแอดมิน' }).click();
    await dlg.getByLabel('รหัสแอดมินเดิม').fill('Admin#2569');
    await dlg.getByLabel('รหัสแอดมินใหม่').fill('NewAdmin#2569');
    await dlg.getByLabel('ยืนยันรหัสแอดมิน').fill('NewAdmin#2569');
    await dlg.getByRole('button', { name: 'บันทึกรหัสแอดมิน' }).click();
    await page.locator('.toast-success', { hasText: 'เปลี่ยนรหัสแอดมินแล้ว' }).waitFor();
    await page.getByRole('button', { name: 'ออกจากโหมดแอดมิน' }).click();
    await page.getByRole('button', { name: 'เข้าสู่ระบบแอดมิน' }).waitFor();
    assert.equal(await page.locator('#admin-state').innerText(), 'ไม่ได้อยู่ในโหมดแอดมิน');
    assert.equal(await page.locator('#header-admin-chip').isVisible(), false);
    // แก้ไขอีกครั้งต้องใส่รหัส (รหัสเดิมใช้ไม่ได้)
    await page.getByRole('button', { name: 'แก้ไข (ต้องใช้รหัสแอดมิน)' }).click();
    await dlg.getByLabel('รหัสแอดมิน', { exact: true }).fill('Admin#2569');
    await dlg.getByRole('button', { name: 'เข้าสู่โหมดแอดมิน' }).click();
    await dlg.getByText('รหัสแอดมินไม่ถูกต้อง').waitFor();
    await dlg.getByRole('button', { name: 'ยกเลิก' }).click();
    await page.locator('#survey-report-view').waitFor({ state: 'visible' });
    assert.deepEqual(page.errors, []);
    await page.context().close();
  });

  test('ค้นหา กรองหมู่บ้าน สรุปรายหมู่บ้าน และส่งออก Excel (.xlsx) ตามตัวกรอง', async () => {
    const page = await newPage({ viewport: { width: 1280, height: 900 } });
    await login(page, 'officer1', 'officer-pass-1', '#survey/history');
    await page.evaluate(async (today) => {
      const all = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`c${i + 1}`, 'pass']));
      const base = { survey_date: today, phone: '0761112222', address: '', place_type: 'home', house_no: '1', soi: '', water_sources: ['village'], physical: ['clear'], treatment: 'no', c10_frequency: '6 เดือน', photo_ids: [] };
      const post = (b) => fetch('/api/surveys', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
      await post({ ...base, client_id: 'xlsx-test-0001', seq_no: '0101', owner_name: 'ชาวบ้าน หาดสุรินทร์', moo: 3, soi: 'ซอยสุรินทร์', criteria: all });
      await post({ ...base, client_id: 'xlsx-test-0002', seq_no: '0102', owner_name: 'ชาวบ้าน ลายัน', moo: 6, criteria: { ...all, c1: 'fail', c2: 'fail', c3: 'fail', c4: 'fail' } });
      await post({ ...base, client_id: 'xlsx-test-0003', seq_no: '0103', owner_name: '=HYPERLINK("x")', moo: 6, criteria: { ...all, c9: 'fail' } });
    }, today);
    await page.reload();
    await page.locator('#survey-count', { hasText: 'แสดง 5 แบบประเมิน' }).waitFor();
    await page.getByRole('searchbox', { name: 'ค้นหา' }).fill('สุรินทร์');
    await page.locator('#survey-count', { hasText: 'แสดง 1 แบบประเมิน' }).waitFor();
    await page.getByRole('button', { name: 'ล้างตัวกรอง' }).click();
    await page.getByLabel('หมู่บ้าน', { exact: true }).selectOption('6');
    await page.locator('#survey-count', { hasText: 'แสดง 2 แบบประเมิน' }).waitFor();

    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'ส่งออก Excel' }).click()]);
    assert.match(dl.suggestedFilename(), /^survey-results-\d{4}-\d{2}-\d{2}\.xlsx$/);
    const xlsx = join(OUT, 'survey-results.xlsx');
    copyFileSync(await dl.path(), xlsx);
    const py = `
import json, sys, openpyxl
wb = openpyxl.load_workbook(sys.argv[1])
out = {'sheets': wb.sheetnames}
ws = wb['ผลประเมิน']
rows = [[c.value for c in r] for r in ws.iter_rows()]
hdr_i = next(i for i, r in enumerate(rows) if r[0] == 'ลำดับที่')
out['title'] = rows[0][0]
out['header'] = rows[hdr_i]
out['data'] = rows[hdr_i + 1:]
out['seq_types'] = [ws.cell(row=hdr_i + 2 + k, column=1).data_type for k in range(len(out['data']))]
out['seq_fmt'] = ws.cell(row=hdr_i + 2, column=1).number_format
s2 = wb['สรุปรายหมู่บ้าน']
r2 = [[c.value for c in r] for r in s2.iter_rows()]
h2 = next(i for i, r in enumerate(r2) if r[0] == 'หมู่ที่')
out['summary'] = r2[h2:]
print(json.dumps(out, ensure_ascii=False))`;
    writeFileSync(join(OUT, 'read_xlsx.py'), py);
    const x = JSON.parse(execFileSync('python3', ['-I', join(OUT, 'read_xlsx.py'), xlsx]).toString());
    assert.deepEqual(x.sheets, ['ผลประเมิน', 'สรุปรายหมู่บ้าน']);
    assert.equal(x.title, 'แบบสำรวจข้อมูลตู้น้ำหยอดเหรียญ ในเขตพื้นที่องค์การบริหารส่วนตำบลเชิงทะเล');
    assert.equal(x.data.length, 2, 'ส่งออกตามตัวกรอง (หมู่ 6)');
    assert.deepEqual(x.data.map((r) => r[0]).sort(), ['0102', '0103'], 'ลำดับที่เป็นข้อความ รักษาเลข 0');
    assert.ok(x.seq_types.every((t) => t === 's'));
    assert.equal(x.seq_fmt, '@');
    const phoneCol = x.header.indexOf('เบอร์โทรศัพท์');
    assert.equal(x.data[0][phoneCol], '0761112222');
    assert.ok(x.header.includes('ข้อ 1. ต้องตั้งอยู่ห่างจากบริเวณที่มีฝุ่นละออง แหล่งระบายน้ำ และขยะมูลฝอยไม่น้อยกว่า 30 เมตร'));
    const passCol = x.header.indexOf('จำนวนข้อที่ผ่าน');
    const r102 = x.data.find((r) => r[0] === '0102');
    assert.equal(r102[passCol], 6);
    assert.equal(r102[x.header.indexOf('ร้อยละที่ผ่าน')], 60);
    assert.equal(r102[x.header.indexOf('หมู่ที่')], '6 บ้านโคกโตนด – ลายัน');
    assert.equal(x.data.find((r) => r[0] === '0103')[x.header.indexOf('ชื่อเจ้าของ/ผู้ครอบครอง')], '=HYPERLINK("x")', 'ข้อความที่ขึ้นต้นด้วย = เป็นข้อความ ไม่ใช่สูตร');
    assert.deepEqual(x.summary[0], ['หมู่ที่', 'หมู่บ้าน', 'จำนวนแบบประเมิน', 'จำนวนข้อที่ผ่าน', 'จำนวนข้อที่ไม่ผ่าน', 'ร้อยละที่ผ่าน']);
    assert.deepEqual(x.summary[6], ['6', 'บ้านโคกโตนด – ลายัน', 2, 15, 5, 75]);
    assert.deepEqual(x.summary[7], ['รวม', 'รวมทั้งหมด', 2, 15, 5, 75]);
    assert.deepEqual(x.summary[1], ['1', 'บ้านเชิงทะเล', 0, 0, 0, '-']);

    // หน้า สรุปรายหมู่บ้าน (ทุกแบบประเมินของบัญชี)
    await page.getByRole('link', { name: 'สรุปรายหมู่บ้าน' }).first().click();
    const table = page.locator('#summary-table');
    await table.locator('tbody tr').nth(5).waitFor();
    const rows = await table.locator('tbody tr').evaluateAll((trs) => trs.map((tr) => Array.from(tr.cells).map((c) => c.innerText.trim())));
    assert.equal(rows.length, 6);
    assert.deepEqual(rows[5], ['6', 'บ้านโคกโตนด – ลายัน', '2', '15', '5', '75.00%']);
    assert.deepEqual(rows[2], ['3', 'บ้านหาดสุรินทร์', '2', '20', '0', '100.00%']);
    const foot = await table.locator('tfoot tr').evaluate((tr) => Array.from(tr.cells).map((c) => c.innerText.trim()));
    // 007 (9 ผ่าน), 0450 (10), 0101 (10), 0102 (6), 0103 (9) = 44/50
    assert.deepEqual(foot, ['รวมทั้งหมด', '5', '44', '6', '88.00%']);
    await page.screenshot({ path: join(OUT, 'survey-summary.png'), fullPage: true });
    await page.context().close();
  });

  test('แยกสิทธิ์: บัญชีอื่นไม่เห็นแบบประเมิน รูปถ่าย และลายเซ็น', async () => {
    const page = await newPage();
    await login(page, 'officer2', 'officer-pass-2', '#survey/history');
    await page.locator('#survey-list .empty', { hasText: 'ยังไม่มีแบบประเมิน' }).waitFor();
    const res = await page.evaluate(async () => {
      const photo = await fetch('/api/photos/1');
      const s = await fetch('/api/surveys/1');
      const sum = await (await fetch('/api/surveys/summary')).json();
      return [photo.status, s.status, sum.overall.forms];
    });
    assert.deepEqual(res, [404, 404, 0]);
    await page.goto(srv.base + '/#survey/view/1');
    await page.locator('#report-pages .form-error', { hasText: 'ไม่พบแบบประเมินนี้' }).waitFor();
    await page.context().close();
  });
});

describe('แบบสำรวจตามแบบฟอร์มกระดาษ: พิกัด X/Y และผู้ประเมิน 3 คน', () => {
  test('เปิดจากทะเบียนตู้ กรอกพิกัด UTM ตามกระดาษ ลงชื่อผู้ประเมิน 3 คน และรายงานแสดงครบ', async () => {
    const page = await newPage({ viewport: { width: 1280, height: 900 } });
    await login(page, 'officer2', 'officer-pass-2', '#kiosks');
    const kf = page.locator('#kiosk-form');
    await kf.getByLabel('รหัสตู้').fill('PAPER-1');
    await kf.getByLabel('สถานที่').fill('หมู่ 5 ซอย 4/1');
    await page.getByRole('button', { name: 'เพิ่มเข้าทะเบียน' }).click();
    const row = page.locator('#kiosk-list .kiosk-row', { hasText: 'PAPER-1' });
    await row.waitFor();
    assert.match(await row.innerText(), /ยังไม่มีแบบสำรวจสุขาภิบาล/);
    await row.getByRole('button', { name: 'แบบสำรวจสุขาภิบาล' }).click();
    const f = page.locator('#survey-form');
    await f.waitFor({ state: 'visible' });
    assert.equal(await f.locator('[name=kiosk_code]').inputValue(), 'PAPER-1');
    assert.equal(await f.locator('[name=address]').inputValue(), 'หมู่ 5 ซอย 4/1');

    // พิกัดตามแบบฟอร์มกระดาษ: X = 422664 Y = 882448 (UTM 47N) → ละติจูด/ลองจิจูด
    await f.getByLabel('ระบุพิกัด X (UTM โซน 47N)').fill('422664');
    await f.getByLabel('ระบุพิกัด Y (UTM โซน 47N)').fill('882448');
    assert.equal(await f.locator('[name=lat]').inputValue(), '7.982672');
    assert.equal(await f.locator('[name=lng]').inputValue(), '98.298263');
    await page.locator('#s-map .pin-orange').waitFor({ state: 'attached' });
    // กลับกัน: แตะแผนที่ → X/Y อัปเดต
    const box = await page.locator('#s-map').boundingBox();
    await page.mouse.click(box.x + box.width / 2 + 40, box.y + box.height / 2);
    assert.notEqual(await f.locator('[name=utm_x]').inputValue(), '422664');
    await f.getByLabel('ระบุพิกัด X (UTM โซน 47N)').fill('422664');
    await f.getByLabel('ระบุพิกัด Y (UTM โซน 47N)').fill('882448');

    await fillSurvey(page, { seq: '1', owner: 'นางขวัญตา ทดสอบ', moo: 5, soi: '4/1', fails: [1, 6] });
    for (const [who, name] of [['assessee', 'นางขวัญตา ทดสอบ'], ['assessor', 'ผู้ประเมิน หนึ่ง'], ['assessor2', 'ผู้ประเมิน สอง'], ['assessor3', 'ผู้ประเมิน สาม']]) {
      await page.locator(`#s-${who}-name`).fill(name);
      await sign(page, `#s-${who}-pad`, 'mouse');
    }
    await page.getByRole('button', { name: 'บันทึกแบบประเมิน' }).click();
    await page.locator('#survey-saved').waitFor({ state: 'visible' });
    await page.getByRole('link', { name: 'ดูผลประเมิน' }).click();
    await page.locator('#report-status', { hasText: 'หน้า A4' }).waitFor();
    const report = norm(await page.locator('#report-pages').innerText());
    assert.ok(report.includes('ระบุพิกัด X = 422664 Y = 882448'), 'รายงานต้องมีพิกัดตามแบบฟอร์มกระดาษ');
    assert.ok(report.includes('รหัสตู้ PAPER-1'));
    for (const n of ['ผู้ประเมิน หนึ่ง', 'ผู้ประเมิน สอง', 'ผู้ประเมิน สาม']) assert.ok(report.includes(n), n);
    assert.equal(await page.locator('#report-pages .r-sig').count(), 4, 'ช่องลงชื่อ 4 ช่องตามแบบฟอร์มกระดาษ');
    assert.equal(await page.locator('#report-pages .r-sig-box img').count(), 4);

    // ทะเบียนตู้แสดงแบบสำรวจล่าสุด และลิงก์ไปดูผล
    await page.goto(srv.base + '/#kiosks');
    const row2 = page.locator('#kiosk-list .kiosk-row', { hasText: 'PAPER-1' });
    await row2.getByText('แบบสำรวจสุขาภิบาล 1 ครั้ง').waitFor();
    assert.match(await row2.innerText(), /ผ่าน 8\/10 ข้อ/);
    await row2.getByRole('link', { name: 'ดูผลประเมิน' }).click();
    await page.locator('#report-status', { hasText: 'หน้า A4' }).waitFor();

    // จากหน้าตรวจตู้น้ำ → เปิดแบบสำรวจของตู้นั้นพร้อมข้อมูล
    await page.goto(srv.base + '/#water');
    await page.locator('#w-kiosk').fill('PAPER-2');
    await page.locator('#w-location').fill('หน้าโรงเรียน');
    await page.locator('#w-lat').fill('7.99');
    await page.locator('#w-lng').fill('98.3');
    await page.getByRole('button', { name: /เปิดแบบสำรวจสุขาภิบาลของตู้นี้/ }).click();
    await f.waitFor({ state: 'visible' });
    assert.equal(await f.locator('[name=kiosk_code]').inputValue(), 'PAPER-2');
    assert.equal(await f.locator('[name=address]').inputValue(), 'หน้าโรงเรียน');
    assert.equal(await f.locator('[name=lat]').inputValue(), '7.99');
    assert.ok(Number(await f.locator('[name=utm_x]').inputValue()) > 400000);
    assert.deepEqual(page.errors, []);
    await page.context().close();
  });
});

describe('ทะเบียนตู้น้ำ', () => {
  test('เพิ่มตู้ด้วยการแตะแผนที่ ค้นหา และกดจากรายการ/หมุดเพื่อเปิดฟอร์มตรวจพร้อมข้อมูลตู้', async () => {
    const page = await newPage({ viewport: { width: 1280, height: 900 } });
    await login(page, 'officer2', 'officer-pass-2', '#kiosks');
    const f = page.locator('#kiosk-form');
    await f.getByLabel('รหัสตู้').fill('ct-777');
    await f.getByLabel('สถานที่').fill('หน้าโรงเรียนบ้านเชิงทะเล');
    const box = await page.locator('#kiosk-map').boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    assert.ok((await f.getByLabel('ละติจูด').inputValue()).startsWith('7.9'));
    assert.equal(await page.locator('#kiosk-map .pin-orange').count(), 1);
    await page.getByRole('button', { name: 'เพิ่มเข้าทะเบียน' }).click();
    await page.locator('.toast-success', { hasText: 'เพิ่มตู้ CT-777' }).waitFor();
    await page.locator('#kiosk-list .kiosk-row', { hasText: 'ตู้ CT-777' }).waitFor();
    await page.locator('#kiosk-map .pin-green').first().waitFor({ state: 'attached' });

    await page.getByLabel('ค้นหาจากรหัสหรือสถานที่').fill('ไม่มีตู้นี้');
    await page.locator('#kiosk-list .empty').waitFor();
    await page.getByLabel('ค้นหาจากรหัสหรือสถานที่').fill('โรงเรียน');
    await page.locator('#kiosk-list .kiosk-row', { hasText: 'CT-777' }).waitFor();

    // กดจากรายการ → ฟอร์มตรวจตู้น้ำ กรอกรหัส สถานที่ พิกัดให้
    await page.locator('#kiosk-list .kiosk-row', { hasText: 'CT-777' }).getByRole('button', { name: 'ตรวจตู้นี้' }).click();
    await page.locator('#view-water').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#w-kiosk').inputValue(), 'CT-777');
    assert.equal(await page.locator('#w-location').inputValue(), 'หน้าโรงเรียนบ้านเชิงทะเล');
    assert.ok((await page.locator('#w-lat').inputValue()).startsWith('7.9'));
    await page.locator('#water-map .pin-orange').waitFor({ state: 'attached' });

    // กดหมุดสีเขียวบนแผนที่ทะเบียน → ปุ่ม "ตรวจตู้นี้" ในป้าย
    await page.goto(srv.base + '/#kiosks');
    await page.getByLabel('ค้นหาจากรหัสหรือสถานที่').fill('');
    await page.locator('#kiosk-map .pin-green').first().click();
    await page.locator('#kiosk-map .leaflet-popup').getByRole('button', { name: 'ตรวจตู้นี้' }).click();
    await page.locator('#view-water').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#w-kiosk').inputValue(), 'CT-777');

    // ตรวจแล้ว → ทะเบียนแสดงประวัติ
    await page.locator('#w-items .check-item').first().getByText('ผ่าน', { exact: true }).click();
    await page.getByRole('button', { name: 'บันทึกผลตรวจ' }).click();
    await page.locator('.toast-success', { hasText: 'CT-777' }).waitFor();
    await page.goto(srv.base + '/#kiosks');
    await page.locator('#kiosk-list .kiosk-row', { hasText: 'มีประวัติตรวจ 1 ครั้ง' }).waitFor();
    assert.deepEqual(page.errors, []);
    await page.context().close();
  });
});
