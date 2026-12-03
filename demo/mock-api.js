/* โหมดทดลองใช้: จำลองเซิร์ฟเวอร์ (API) ไว้ในเบราว์เซอร์ทั้งหมด — ไม่ส่งข้อมูลออกนอกเครื่อง
   ใช้เฉพาะไฟล์ทดลองใช้ (demo) เท่านั้น เวอร์ชันจริงใช้ Cloudflare Workers + D1 + R2 */
(function () {
  'use strict';
  const KEY = 'cwt-demo-db-v2';
  const CRIT = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10'];
  const ITEMS = ['item1', 'item2', 'item3', 'item4', 'item5', 'item6'];
  const nowIso = () => new Date().toISOString();
  const todayTH = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
  const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const clone = (x) => JSON.parse(JSON.stringify(x));

  // ------------------------------------------------------------------
  // ที่เก็บข้อมูล: localStorage ถ้าใช้ได้ ไม่งั้นเก็บในหน่วยความจำ (หายเมื่อปิดหน้า)
  // ------------------------------------------------------------------
  let persistent = true;
  function load() {
    try { const s = localStorage.getItem(KEY); if (s) return JSON.parse(s); } catch { persistent = false; }
    return null;
  }
  let db = null;
  function save() {
    if (!persistent) return;
    try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { persistent = false; }
  }
  const nextId = (t) => (db.seq[t] = (db.seq[t] || 0) + 1);

  function seed() {
    const t = todayTH();
    const d = {
      seq: {}, loggedIn: true,
      user: { id: 1, username: 'demo', display_name: 'ผู้ทดลองใช้ระบบ', role: 'staff', admin_hash: null },
      adminUntil: null, adminFailed: 0, adminLockedUntil: null,
      surveys: [], water: [], chlorine: [], kiosks: [], photos: {},
    };
    db = d;
    const all = Object.fromEntries(CRIT.map((c) => [c, 'pass']));
    const base = { phone: '0812345678', address: 'ต.เชิงทะเล อ.ถลาง จ.ภูเก็ต', place_type: 'shop', place_type_other: '', water_sources: ['pwa'], water_source_other: '',
      physical: ['clear'], treatment: 'no', treatment_method: '', c10_frequency: 'ทุก 3 เดือน', assessor_name: 'ผู้ทดลองใช้ระบบ', assessee_signature: null, assessor_signature: null, photo_ids: [] };
    const samples = [
      ['001', 'นายประเสริฐ ทองดี', 1, '12/3', 'ซอยร่วมใจ', [], 'ควรล้างถังเก็บน้ำทุกเดือน'],
      ['002', 'นางมาลี ศรีสุข', 2, '45', 'ซอยบางเทา 2', ['c2', 'c7'], 'ทำความสะอาดหัวจ่ายและภายในตู้'],
      ['003', 'นายสมชาย ใจงาม', 3, '8/1', '', ['c1'], 'ย้ายตู้ให้ห่างจากที่ทิ้งขยะอย่างน้อย 30 เมตร'],
      ['004', 'นางวันดี หาดสุรินทร์', 3, '101', 'ซอยสุรินทร์', [], ''],
      ['005', 'นายอำนาจ ป่าลัก', 4, '7', '', ['c4', 'c6', 'c9'], 'ยกตู้ให้สูงจากพื้น 10 ซม. และติดตั้งเบรกเกอร์กันไฟรั่ว'],
      ['006', 'นางสาวสุดา ลายัน', 6, '66/2', 'ซอยลายัน', ['c10'], 'เปลี่ยนไส้กรองตามกำหนดและติดป้ายวันที่'],
    ];
    samples.forEach(([seq, owner, moo, house, soi, fails, advice], i) => {
      const criteria = { ...all };
      fails.forEach((c) => { criteria[c] = 'fail'; });
      insertSurvey({ ...base, ...(i === 0 ? { kiosk_code: 'CT-001', lat: 7.982672, lng: 98.298263 } : {}), client_id: `seed-survey-${i}`, seq_no: seq, survey_date: addDays(t, -i * 3), owner_name: owner, moo, house_no: house, soi, criteria, advice, assessee_name: owner });
    });
    [['CT-001', 'หน้าตลาดบ้านเชิงทะเล', 7.9955, 98.2985], ['CT-002', 'หน้าวัดเชิงทะเล', 7.9895, 98.3045], ['CT-003', 'ซอยบางเทา', 8.0012, 98.2961], ['CT-004', 'หาดสุรินทร์', 7.9781, 98.2812]]
      .forEach(([code, location, lat, lng]) => {
        const ex = d.kiosks.find((k) => k.code === code); // ตู้ที่แบบสำรวจตัวอย่างเพิ่มให้แล้ว → ปรับข้อมูลให้ตรง
        if (ex) Object.assign(ex, { location, lat, lng });
        else d.kiosks.push({ id: nextId('kiosks'), code, location, lat, lng, created_at: nowIso(), updated_at: nowIso() });
      });
    const W = (code, loc, date, items, extra = {}) => insertWater({ client_id: `seed-w-${code}-${date}`, kiosk_code: code, location: loc, inspect_date: date, inspector: 'ผู้ทดลองใช้ระบบ', items, notes: '', lat: null, lng: null, follow_up_date: null, follow_up_done: false, photo_ids: [], ...extra });
    const P = Object.fromEntries(ITEMS.map((k) => [k, 'pass']));
    W('CT-001', 'หน้าตลาดบ้านเชิงทะเล', addDays(t, -10), { ...P, item2: 'fix' }, { follow_up_date: addDays(t, -3), notes: 'หัวจ่ายมีคราบ' });
    W('CT-001', 'หน้าตลาดบ้านเชิงทะเล', t, P, { lat: 7.9955, lng: 98.2985 });
    W('CT-002', 'หน้าวัดเชิงทะเล', addDays(t, -2), { ...P, item5: 'fix', item6: 'pending' }, { follow_up_date: addDays(t, 5), lat: 7.9895, lng: 98.3045, notes: 'มีน้ำรั่วใต้ตู้' });
    W('CT-003', 'ซอยบางเทา', addDays(t, -6), { ...P, item1: 'fix' }, { follow_up_date: addDays(t, -1) });
    insertChlorine({ client_id: 'seed-c-1', sample_point: 'ก๊อกปลายท่อ หมู่ 2', test_date: addDays(t, -1), free_chlorine: '0.35', inspector: 'ผู้ทดลองใช้ระบบ', notes: '', photo_ids: [] });
    insertChlorine({ client_id: 'seed-c-2', sample_point: 'ถังพักน้ำประปาหมู่บ้าน', test_date: t, free_chlorine: '0', inspector: 'ผู้ทดลองใช้ระบบ', notes: 'ไม่พบคลอรีนคงเหลือ', photo_ids: [] });
    return d;
  }

  // ------------------------------------------------------------------
  // ตัวช่วย
  // ------------------------------------------------------------------
  class E extends Error { constructor(status, message, details) { super(message); this.status = status; this.details = details; } }
  const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));
  const str = (v) => (v === undefined || v === null ? '' : String(v).trim());
  const like = (q, ...vals) => !q || vals.some((v) => String(v || '').toLowerCase().includes(q.toLowerCase()));

  function checkPhotos(ids, errors) {
    if (!ids) return [];
    if (!Array.isArray(ids) || ids.some((x) => !db.photos[x])) { errors.photos = 'ข้อมูลรูปถ่ายไม่ถูกต้อง'; return []; }
    if (new Set(ids).size > 6) { errors.photos = 'แนบรูปได้ไม่เกิน 6 รูป'; return []; }
    return [...new Set(ids)];
  }

  // ---------- แบบสำรวจ ----------
  function shapeSurvey(r, full) {
    const out = clone(r);
    out.pass_count = CRIT.filter((c) => r.criteria[c] === 'pass').length;
    out.fail_count = 10 - out.pass_count;
    const SIG = ['assessee_signature', 'assessor_signature', 'assessor2_signature', 'assessor3_signature'];
    for (const f of SIG) out[`has_${f}`] = !!r[f];
    if (!full) for (const f of SIG) delete out[f];
    return out;
  }
  function validateSurvey(b) {
    const e = {};
    const o = {};
    for (const f of ['seq_no', 'owner_name', 'phone', 'address', 'house_no', 'soi', 'advice', 'assessee_name', 'assessor_name', 'assessor2_name', 'assessor3_name', 'kiosk_code', 'c10_frequency', 'place_type_other', 'water_source_other', 'treatment_method']) o[f] = str(b[f]);
    o.kiosk_code = o.kiosk_code.toUpperCase();
    o.lat = b.lat === null || b.lat === '' || b.lat === undefined ? null : Number(b.lat);
    o.lng = b.lng === null || b.lng === '' || b.lng === undefined ? null : Number(b.lng);
    if ((o.lat === null) !== (o.lng === null)) e.coords = 'กรุณาระบุพิกัดให้ครบทั้งสองค่า หรือเว้นว่างทั้งคู่';
    if (!o.seq_no) e.seq_no = 'กรุณากรอกลำดับที่';
    if (!o.owner_name) e.owner_name = 'กรุณากรอกชื่อเจ้าของ/ผู้ครอบครอง';
    if (o.phone && !/^[0-9+\-\s()#,]+$/.test(o.phone)) e.phone = 'เบอร์โทรศัพท์ใช้ได้เฉพาะตัวเลข และ + - ( ) ,';
    if (!isDate(b.survey_date)) e.survey_date = 'กรุณาเลือกวันที่สำรวจให้ถูกต้อง';
    else if (b.survey_date > todayTH()) e.survey_date = 'วันที่สำรวจต้องไม่เป็นวันในอนาคต';
    o.survey_date = b.survey_date;
    o.moo = Number(b.moo);
    if (!(o.moo >= 1 && o.moo <= 6)) e.moo = 'กรุณาเลือกหมู่ที่';
    o.place_type = b.place_type;
    if (!['home', 'shop', 'dorm', 'other'].includes(o.place_type)) e.place_type = 'กรุณาเลือกสถานที่ตั้ง';
    if (o.place_type === 'other' && !o.place_type_other) e.place_type_other = 'กรุณากรอกรายละเอียดสถานที่ตั้ง (อื่น ๆ)';
    if (o.place_type !== 'other') o.place_type_other = '';
    const SRC = ['pwa', 'village', 'shallow', 'artesian', 'other'];
    o.water_sources = SRC.filter((x) => (b.water_sources || []).includes(x));
    if (!o.water_sources.length) e.water_sources = 'กรุณาเลือกแหล่งน้ำที่นำมาใช้ในการผลิตอย่างน้อย 1 ข้อ';
    if (o.water_sources.includes('other') && !o.water_source_other) e.water_source_other = 'กรุณากรอกรายละเอียดแหล่งน้ำ (อื่น ๆ)';
    if (!o.water_sources.includes('other')) o.water_source_other = '';
    const PHY = ['clear', 'turbid', 'sediment', 'odor'];
    o.physical = PHY.filter((x) => (b.physical || []).includes(x));
    if (!o.physical.length) e.physical = 'กรุณาเลือกลักษณะทางกายภาพของน้ำอย่างน้อย 1 ข้อ';
    o.treatment = b.treatment;
    if (!['yes', 'no'].includes(o.treatment)) e.treatment = 'กรุณาเลือกการปรับปรุงคุณภาพน้ำเบื้องต้น';
    if (o.treatment === 'yes' && !o.treatment_method) e.treatment_method = 'กรุณากรอกวิธีปรับปรุงคุณภาพน้ำ';
    if (o.treatment !== 'yes') o.treatment_method = '';
    o.criteria = {};
    const miss = [];
    for (const c of CRIT) { const v = b.criteria && b.criteria[c]; if (!['pass', 'fail'].includes(v)) miss.push(c.slice(1)); o.criteria[c] = v; }
    if (miss.length) e.criteria = `กรุณาประเมินให้ครบ 10 ข้อ (ยังไม่ได้ตอบข้อ ${miss.join(', ')})`;
    if (!o.c10_frequency) e.c10_frequency = 'กรุณากรอกความถี่ในการเปลี่ยนไส้กรอง (ข้อ 10)';
    for (const f of ['assessee_signature', 'assessor_signature', 'assessor2_signature', 'assessor3_signature']) o[f] = b[f] || null;
    o.photo_ids = checkPhotos(b.photo_ids, e);
    if (Object.keys(e).length) throw new E(400, 'กรุณาตรวจสอบข้อมูลในแบบสำรวจ', e);
    return o;
  }
  function insertSurvey(b) {
    const v = validateSurvey(b);
    const r = { id: nextId('surveys'), client_id: b.client_id, ...v, version: 1, created_at: nowIso(), updated_at: nowIso() };
    db.surveys.push(r);
    if (v.kiosk_code && db.kiosks && !db.kiosks.some((k) => k.code === v.kiosk_code)) {
      db.kiosks.push({ id: nextId('kiosks'), code: v.kiosk_code, location: v.address || v.owner_name, lat: v.lat, lng: v.lng, created_at: nowIso(), updated_at: nowIso() });
    }
    return r;
  }
  const sortSurveys = (a, b) => (b.survey_date.localeCompare(a.survey_date) || b.created_at.localeCompare(a.created_at) || b.id - a.id);
  function filterSurveys(url) {
    const q = (url.searchParams.get('q') || '').trim();
    const moo = url.searchParams.get('moo');
    return db.surveys.filter((r) => like(q, r.seq_no, r.owner_name, r.house_no, r.soi) && (!moo || r.moo === Number(moo))).sort(sortSurveys);
  }

  // ---------- ตรวจตู้น้ำ ----------
  function waterStatus(r) {
    if (ITEMS.every((k) => r.items[k] === 'pass')) return 'pass';
    return r.follow_up_done ? 'done' : 'follow';
  }
  const sortWater = (a, b) => (b.inspect_date.localeCompare(a.inspect_date) || b.created_at.localeCompare(a.created_at) || b.id - a.id);
  function latestIds() {
    const m = {};
    [...db.water].sort(sortWater).forEach((r) => { if (!m[r.kiosk_code]) m[r.kiosk_code] = r.id; });
    return new Set(Object.values(m));
  }
  function shapeWater(r, latest) {
    const s = waterStatus(r);
    return { ...clone(r), status: s, follow_overdue: s === 'follow' && !!r.follow_up_date && r.follow_up_date < todayTH(), is_latest: latest.has(r.id), source: 'web' };
  }
  function validateWater(b) {
    const e = {};
    const o = { kiosk_code: str(b.kiosk_code).toUpperCase(), location: str(b.location), inspector: str(b.inspector), notes: str(b.notes) };
    if (!o.kiosk_code) e.kiosk_code = 'กรุณากรอกรหัสตู้';
    if (!o.location) e.location = 'กรุณากรอกสถานที่ตั้ง';
    if (!o.inspector) e.inspector = 'กรุณากรอกชื่อผู้ตรวจ';
    if (!isDate(b.inspect_date)) e.inspect_date = 'กรุณาระบุวันที่ตรวจให้ถูกต้อง';
    else if (b.inspect_date > todayTH()) e.inspect_date = 'วันที่ตรวจต้องไม่เป็นวันในอนาคต';
    o.inspect_date = b.inspect_date;
    o.lat = b.lat === null || b.lat === '' || b.lat === undefined ? null : Number(b.lat);
    o.lng = b.lng === null || b.lng === '' || b.lng === undefined ? null : Number(b.lng);
    if ((o.lat === null) !== (o.lng === null)) e.coords = 'กรุณากรอกทั้งละติจูดและลองจิจูด หรือเว้นว่างทั้งคู่';
    o.items = Object.fromEntries(ITEMS.map((k) => [k, ['pass', 'fix', 'pending'].includes(b.items && b.items[k]) ? b.items[k] : 'pending']));
    if (ITEMS.every((k) => o.items[k] === 'pending')) e.items = 'กรุณาเลือกผลตรวจอย่างน้อย 1 ข้อ';
    const allPass = ITEMS.every((k) => o.items[k] === 'pass');
    o.follow_up_date = allPass ? null : (b.follow_up_date || null);
    if (o.follow_up_date && o.follow_up_date < o.inspect_date) e.follow_up_date = 'วันนัดติดตามต้องตรงกับหรืออยู่หลังวันที่ตรวจ';
    o.follow_up_done = !allPass && !!b.follow_up_done;
    o.photo_ids = checkPhotos(b.photo_ids, e);
    if (Object.keys(e).length) throw new E(400, 'กรุณาตรวจสอบข้อมูลที่กรอก', e);
    return o;
  }
  function autoKiosk(v) {
    if (!db.kiosks.some((k) => k.code === v.kiosk_code)) db.kiosks.push({ id: nextId('kiosks'), code: v.kiosk_code, location: v.location, lat: v.lat, lng: v.lng, created_at: nowIso(), updated_at: nowIso() });
  }
  function insertWater(b) {
    const v = validateWater(b);
    const r = { id: nextId('water'), client_id: b.client_id, ...v, follow_up_done_at: v.follow_up_done ? nowIso() : null, created_at: nowIso(), updated_at: nowIso() };
    db.water.push(r);
    autoKiosk(v);
    return r;
  }

  // ---------- คลอรีน ----------
  function insertChlorine(b) {
    const e = {};
    const raw = str(b.free_chlorine).replace(',', '.');
    if (!str(b.sample_point)) e.sample_point = 'กรุณากรอกจุดเก็บตัวอย่าง';
    if (!str(b.inspector)) e.inspector = 'กรุณากรอกชื่อผู้ตรวจ';
    if (!isDate(b.test_date)) e.test_date = 'กรุณาระบุวันที่ตรวจให้ถูกต้อง';
    if (!/^(\d{1,3}(\.\d{1,4})?|\.\d{1,4})$/.test(raw)) e.free_chlorine = 'ค่าคลอรีนต้องเป็นตัวเลข 0 ขึ้นไป ทศนิยมไม่เกิน 4 ตำแหน่ง';
    const photo_ids = checkPhotos(b.photo_ids, e);
    if (Object.keys(e).length) throw new E(400, 'กรุณาตรวจสอบข้อมูลที่กรอก', e);
    const r = { id: nextId('chlorine'), client_id: b.client_id, sample_point: str(b.sample_point), test_date: b.test_date, free_chlorine: Number(raw),
      value_text: raw.startsWith('.') ? '0' + raw : raw, inspector: str(b.inspector), notes: str(b.notes), photo_ids, source: 'web', created_at: nowIso() };
    db.chlorine.push(r);
    return r;
  }

  // ---------- แอดมิน ----------
  async function hash(s) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('cwt-demo|' + s));
    return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  const adminActive = () => !!db.adminUntil && db.adminUntil > nowIso();
  const activate = () => (db.adminUntil = new Date(Date.now() + 30 * 60_000).toISOString());
  function newPw(b) {
    const e = {};
    if (typeof b.password !== 'string' || b.password.length < 8) e.password = 'รหัสแอดมินต้องมีอย่างน้อย 8 ตัวอักษร';
    if (b.password !== b.confirm) e.confirm = 'ยืนยันรหัสแอดมินไม่ตรงกัน';
    if (Object.keys(e).length) throw new E(400, 'กรุณาตรวจสอบรหัสแอดมิน', e);
  }
  async function adminCheck(pw) {
    if (!db.user.admin_hash) throw new E(409, 'ยังไม่ได้ตั้งรหัสแอดมิน');
    if (db.adminLockedUntil && db.adminLockedUntil > nowIso()) throw new E(429, 'ใส่รหัสแอดมินผิดหลายครั้ง ระบบล็อกชั่วคราว 15 นาที กรุณาลองใหม่ภายหลัง');
    if ((await hash(pw || '')) !== db.user.admin_hash) {
      db.adminFailed++;
      if (db.adminFailed >= 5) { db.adminFailed = 0; db.adminLockedUntil = new Date(Date.now() + 15 * 60_000).toISOString(); throw new E(429, 'ใส่รหัสแอดมินผิดหลายครั้ง ระบบล็อกชั่วคราว 15 นาที'); }
      throw new E(401, `รหัสแอดมินไม่ถูกต้อง (ลองได้อีก ${5 - db.adminFailed} ครั้ง)`);
    }
    db.adminFailed = 0;
  }

  const me = () => ({
    id: 1, username: db.user.username, display_name: db.user.display_name, role: 'staff',
    admin_configured: !!db.user.admin_hash, admin_active: adminActive(), admin_until: adminActive() ? db.adminUntil : null,
  });

  // ------------------------------------------------------------------
  // เส้นทาง API
  // ------------------------------------------------------------------
  async function handle(method, url, body) {
    const p = url.pathname;
    if (p === '/api/health') return { ok: true, today: todayTH() };
    if (p === '/api/auth/me') return { user: db.loggedIn ? me() : null, registration_open: false, today: todayTH() };
    if (p === '/api/auth/login' && method === 'POST') {
      if (!str(body.username) || !body.password) throw new E(400, 'กรุณากรอกชื่อผู้ใช้และรหัสผ่าน');
      db.loggedIn = true; db.user.display_name = db.user.display_name || 'ผู้ทดลองใช้ระบบ';
      return { user: me() };
    }
    if (p === '/api/auth/logout' && method === 'POST') { db.loggedIn = false; db.adminUntil = null; return { ok: true }; }
    if (!db.loggedIn) throw new E(401, 'กรุณาเข้าสู่ระบบก่อนใช้งาน');

    if (p === '/api/admin/setup' && method === 'POST') {
      if (db.user.admin_hash) throw new E(409, 'บัญชีนี้ตั้งรหัสแอดมินแล้ว กรุณาใช้เมนูเข้าสู่ระบบแอดมิน');
      if (!body.account_password) throw new E(403, 'รหัสผ่านเข้าสู่ระบบไม่ถูกต้อง', { account_password: 'โหมดทดลอง: กรอกรหัสผ่านใดก็ได้' });
      newPw(body);
      db.user.admin_hash = await hash(body.password);
      return { admin_until: activate() };
    }
    if (p === '/api/admin/login' && method === 'POST') { await adminCheck(body.password); return { admin_until: activate() }; }
    if (p === '/api/admin/logout' && method === 'POST') { db.adminUntil = null; return { ok: true }; }
    if (p === '/api/admin/change' && method === 'POST') {
      await adminCheck(body.current);
      newPw(body);
      db.user.admin_hash = await hash(body.password);
      return { admin_until: activate() };
    }

    // แบบสำรวจ
    if (p === '/api/surveys' && method === 'GET') return { items: filterSurveys(url).map((r) => shapeSurvey(r, false)) };
    if (p === '/api/surveys' && method === 'POST') {
      const ex = db.surveys.find((r) => r.client_id === body.client_id);
      if (ex) return { __status: 200, item: shapeSurvey(ex, true), duplicate: true };
      return { __status: 201, item: shapeSurvey(insertSurvey(body), true), duplicate: false };
    }
    if (p === '/api/surveys/summary') {
      const items = filterSurveys(url);
      const villages = [1, 2, 3, 4, 5, 6].map((m) => {
        const sub = items.filter((r) => r.moo === m);
        const pass = sub.reduce((s, r) => s + CRIT.filter((c) => r.criteria[c] === 'pass').length, 0);
        const total = sub.length * 10;
        return { moo: m, forms: sub.length, pass_items: pass, fail_items: total - pass, pass_percent: total ? Math.round((pass / total) * 10000) / 100 : null };
      });
      const forms = items.length, pass = villages.reduce((s, v) => s + v.pass_items, 0);
      return { villages, overall: { forms, pass_items: pass, fail_items: forms * 10 - pass, pass_percent: forms ? Math.round((pass / (forms * 10)) * 10000) / 100 : null } };
    }
    let m = p.match(/^\/api\/surveys\/(\d+)$/);
    if (m) {
      const r = db.surveys.find((x) => x.id === Number(m[1]));
      if (!r) throw new E(404, 'ไม่พบแบบประเมินนี้');
      if (method === 'GET') return { item: shapeSurvey(r, true) };
      if (method === 'PUT') {
        if (!adminActive()) throw new E(403, 'ต้องเข้าสู่ระบบแอดมินก่อนแก้ไขผลประเมินที่บันทึกแล้ว', { admin: 'required' });
        if (Number(body.version) !== r.version) throw new E(409, 'แบบประเมินนี้ถูกแก้ไขจากอีกเครื่องหลังจากที่คุณเปิดฟอร์ม กรุณาโหลดข้อมูลล่าสุดแล้วแก้ไขใหม่', { version: r.version });
        Object.assign(r, validateSurvey(body), { version: r.version + 1, updated_at: nowIso() });
        return { item: shapeSurvey(r, true) };
      }
    }

    // รูปถ่าย (เก็บเป็น data URL ในเบราว์เซอร์)
    if (p === '/api/photos' && method === 'POST') {
      const cid = url.searchParams.get('client_id');
      const ex = Object.entries(db.photos).find(([, v]) => v.client_id === cid);
      if (ex) return { __status: 200, photo: { id: Number(ex[0]) }, duplicate: true };
      const id = nextId('photos');
      db.photos[id] = { client_id: cid, data: body };
      return { __status: 201, photo: { id, content_type: 'image/jpeg' }, duplicate: false };
    }

    // ตรวจตู้น้ำ
    if (p === '/api/water' && method === 'GET') {
      const q = (url.searchParams.get('q') || '').trim();
      const from = url.searchParams.get('from'), to = url.searchParams.get('to'), st = url.searchParams.get('status');
      const latestOnly = url.searchParams.get('latest') === '1';
      const latest = latestIds();
      const items = db.water.map((r) => shapeWater(r, latest)).filter((r) => like(q, r.kiosk_code, r.location, r.inspector)
        && (!from || r.inspect_date >= from) && (!to || r.inspect_date <= to) && (!st || r.status === st) && (!latestOnly || r.is_latest)).sort(sortWater);
      return { items, today: todayTH() };
    }
    if (p === '/api/water' && method === 'POST') {
      const ex = db.water.find((r) => r.client_id === body.client_id);
      if (ex) return { __status: 200, item: shapeWater(ex, latestIds()), duplicate: true };
      const r = insertWater(body);
      return { __status: 201, item: shapeWater(r, latestIds()), duplicate: false };
    }
    if (p === '/api/water/summary') {
      const latest = latestIds();
      const rows = db.water.filter((r) => latest.has(r.id)).map((r) => shapeWater(r, latest));
      const counts = { kiosks: rows.length, pass: 0, follow: 0, done: 0, follow_overdue: 0 };
      rows.forEach((r) => { counts[r.status]++; if (r.follow_overdue) counts.follow_overdue++; });
      return { counts, kiosks: rows.filter((r) => r.lat !== null).map((r) => ({ id: r.id, kiosk_code: r.kiosk_code, location: r.location, lat: r.lat, lng: r.lng, status: r.status, inspect_date: r.inspect_date })), today: todayTH() };
    }
    m = p.match(/^\/api\/water\/(\d+)(\/follow-up)?$/);
    if (m) {
      const r = db.water.find((x) => x.id === Number(m[1]));
      if (!r) throw new E(404, 'ไม่พบรายการนี้');
      if (m[2] && method === 'PATCH') {
        if (waterStatus(r) === 'pass') throw new E(400, 'รายการนี้ผ่านทุกข้อ ไม่ต้องติดตาม');
        r.follow_up_done = !!body.done; r.follow_up_done_at = body.done ? (r.follow_up_done_at || nowIso()) : null; r.updated_at = nowIso();
        return { item: shapeWater(r, latestIds()) };
      }
      if (method === 'GET') return { item: shapeWater(r, latestIds()) };
      if (method === 'PUT') {
        const v = validateWater(body);
        Object.assign(r, v, { follow_up_done_at: v.follow_up_done ? (r.follow_up_done_at || nowIso()) : null, updated_at: nowIso() });
        autoKiosk(v);
        return { item: shapeWater(r, latestIds()) };
      }
    }

    // คลอรีน
    if (p === '/api/chlorine' && method === 'GET') return { items: [...db.chlorine].sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id) };
    if (p === '/api/chlorine' && method === 'POST') {
      const ex = db.chlorine.find((r) => r.client_id === body.client_id);
      if (ex) return { __status: 200, item: ex, duplicate: true };
      return { __status: 201, item: insertChlorine(body), duplicate: false };
    }

    // ทะเบียนตู้น้ำ
    if (p === '/api/kiosks' && method === 'GET') {
      const q = (url.searchParams.get('q') || '').trim();
      const latest = latestIds();
      return {
        items: db.kiosks.filter((k) => like(q, k.code, k.location)).sort((a, b) => a.code.localeCompare(b.code)).map((k) => {
          const hist = db.water.filter((w) => w.kiosk_code === k.code);
          const last = hist.find((w) => latest.has(w.id));
          const s = last ? shapeWater(last, latest) : null;
          const sv = db.surveys.filter((x) => x.kiosk_code === k.code).sort(sortSurveys);
          const ls = sv[0] ? shapeSurvey(sv[0], false) : null;
          return { ...clone(k), inspections: hist.length, last_inspect_date: s ? s.inspect_date : null, last_status: s ? s.status : null, follow_overdue: s ? s.follow_overdue : false,
            surveys: sv.length, last_survey_id: ls ? ls.id : null, last_survey_seq: ls ? ls.seq_no : null, last_survey_date: ls ? ls.survey_date : null, last_survey_pass: ls ? ls.pass_count : null };
        }),
      };
    }
    const kiosk = (b) => {
      const e = {};
      const o = { code: str(b.code).toUpperCase(), location: str(b.location), lat: b.lat ?? null, lng: b.lng ?? null };
      if (!o.code) e.code = 'กรุณากรอกรหัสตู้';
      if (!o.location) e.location = 'กรุณากรอกสถานที่';
      if ((o.lat === null) !== (o.lng === null)) e.coords = 'กรุณากรอกทั้งละติจูดและลองจิจูด หรือเว้นว่างทั้งคู่';
      if (Object.keys(e).length) throw new E(400, 'กรุณาตรวจสอบข้อมูลตู้', e);
      return o;
    };
    if (p === '/api/kiosks' && method === 'POST') {
      const v = kiosk(body);
      if (db.kiosks.some((k) => k.code === v.code)) throw new E(409, 'มีรหัสตู้นี้ในทะเบียนแล้ว', { code: 'มีรหัสตู้นี้ในทะเบียนแล้ว' });
      const k = { id: nextId('kiosks'), ...v, created_at: nowIso(), updated_at: nowIso() };
      db.kiosks.push(k);
      return { __status: 201, item: k };
    }
    m = p.match(/^\/api\/kiosks\/(\d+)$/);
    if (m && method === 'PUT') {
      const k = db.kiosks.find((x) => x.id === Number(m[1]));
      if (!k) throw new E(404, 'ไม่พบตู้นี้ในทะเบียน');
      const v = kiosk(body);
      if (v.code !== k.code && db.kiosks.some((x) => x.code === v.code)) throw new E(409, 'มีรหัสตู้นี้ในทะเบียนแล้ว', { code: 'มีรหัสตู้นี้ในทะเบียนแล้ว' });
      if (v.code !== k.code) db.water.forEach((w) => { if (w.kiosk_code === k.code) w.kiosk_code = v.code; });
      Object.assign(k, v, { updated_at: nowIso() });
      return { item: k };
    }
    if (p === '/api/import/local') return { imported: { water: 0, chlorine: 0 }, skipped_existing: 0, invalid: [] };
    throw new E(404, 'ไม่พบ API นี้');
  }

  // เริ่มต้นฐานข้อมูลทดลอง (หลังประกาศฟังก์ชันทั้งหมดแล้ว)
  db = load() || seed();

  // ------------------------------------------------------------------
  // ดัก fetch('/api/...') ของหน้าเว็บ
  // ------------------------------------------------------------------
  const realFetch = window.fetch.bind(window);
  const blobToDataUrl = (b) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(b); });

  window.fetch = async function (input, init = {}) {
    const raw = typeof input === 'string' ? input : input.url;
    if (!raw.startsWith('/api/')) return realFetch(input, init);
    const url = new URL(raw, 'https://demo.local');
    const method = (init.method || 'GET').toUpperCase();
    let body = {};
    if (init.body instanceof Blob) body = await blobToDataUrl(init.body);
    else if (typeof init.body === 'string') { try { body = JSON.parse(init.body); } catch { body = {}; } }
    await new Promise((r) => setTimeout(r, 120)); // จำลองเวลาเครือข่ายเล็กน้อย
    let status = 200, data;
    try {
      data = await handle(method, url, body || {});
      if (data && data.__status) { status = data.__status; delete data.__status; }
      save();
    } catch (err) {
      if (!(err instanceof E)) console.error(err);
      status = err.status || 500;
      data = { error: err.message || 'เกิดข้อผิดพลาด', details: err.details };
    }
    return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  };

  window.CWT_PHOTO_URL = (id) => (db.photos[id] ? db.photos[id].data : '');
  window.CWT_DEMO = {
    reset() { try { localStorage.removeItem(KEY); } catch { /* ไม่เป็นไร */ } db = seed(); save(); location.hash = '#home'; location.reload(); },
    get persistent() { return persistent; },
  };
  save();
})();
