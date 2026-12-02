// กองสาธารณสุขและสิ่งแวดล้อม อบต.เชิงทะเล · ระบบสำรวจและประเมินสุขาภิบาลตู้น้ำหยอดเหรียญ
// Cloudflare Worker (API) + Static Assets (หน้าเว็บ) + D1 (ข้อมูล) + R2 (รูปถ่าย)
import { HttpError, json, errorResponse, readJson, todayBangkok } from './util.js';
import { requireUser, getSessionUser, clientUser, login, logout, register } from './auth.js';
import { setupAdmin, adminLogin, adminLogout, changeAdmin } from './admin.js';
import { createSurvey, updateSurvey, getSurvey, listSurveys, summarySurveys } from './survey.js';
import { uploadPhoto, getPhoto } from './photos.js';
import { listKiosks, createKiosk, updateKiosk } from './kiosks.js';
import { listWater, summaryWater, getWater, createWater, updateWater, setFollowUp, legacyWaterStatement } from './water.js';
import { listChlorine, createChlorine, legacyChlorineStatement } from './chlorine.js';

const API_HEADERS = {
  'x-frame-options': 'DENY',
  'referrer-policy': 'same-origin',
};

/** ป้องกัน CSRF: คำขอที่เปลี่ยนข้อมูลต้องมาจาก origin เดียวกัน และเป็น JSON */
function checkOrigin(request) {
  const origin = request.headers.get('origin');
  if (!origin) return; // เบราว์เซอร์สมัยใหม่ส่ง Origin เสมอสำหรับ POST/PUT/PATCH; เครื่องมือ CLI ไม่มีคุกกี้ของผู้ใช้
  const url = new URL(request.url);
  if (origin !== url.origin) throw new HttpError(403, 'คำขอไม่ได้มาจากหน้าเว็บของระบบ');
}

function parseId(s) {
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n <= 0) throw new HttpError(404, 'ไม่พบรายการนี้');
  return n;
}

async function handleApi(request, env, url) {
  const { pathname } = url;
  const method = request.method;
  if (!['GET', 'HEAD'].includes(method)) checkOrigin(request);

  if (pathname === '/api/health') return json({ ok: true, today: todayBangkok() });

  // ---------- การยืนยันตัวตน ----------
  if (pathname === '/api/auth/login' && method === 'POST') {
    const { user, cookie } = await login(request, env, await readJson(request, 10_000));
    return json({ user }, 200, { 'set-cookie': cookie });
  }
  if (pathname === '/api/auth/register' && method === 'POST') {
    const { user, cookie } = await register(request, env, await readJson(request, 10_000));
    return json({ user }, 201, { 'set-cookie': cookie });
  }
  if (pathname === '/api/auth/logout' && method === 'POST') {
    return json({ ok: true }, 200, { 'set-cookie': await logout(request, env) });
  }
  if (pathname === '/api/auth/me' && method === 'GET') {
    const user = clientUser(await getSessionUser(request, env));
    return json({ user, registration_open: !!env.REGISTRATION_CODE, today: todayBangkok() });
  }

  // ---------- ส่วนที่ต้องเข้าสู่ระบบ ----------
  const user = await requireUser(request, env);

  // ---------- โหมดแอดมิน ----------
  if (pathname === '/api/admin/setup' && method === 'POST') return json(await setupAdmin(env, user, await readJson(request, 10_000)));
  if (pathname === '/api/admin/login' && method === 'POST') return json(await adminLogin(env, user, await readJson(request, 10_000)));
  if (pathname === '/api/admin/logout' && method === 'POST') return json(await adminLogout(env, user));
  if (pathname === '/api/admin/change' && method === 'POST') return json(await changeAdmin(env, user, await readJson(request, 10_000)));

  // ---------- แบบสำรวจสุขาภิบาลตู้น้ำ ----------
  if (pathname === '/api/surveys' && method === 'GET') return json(await listSurveys(env, user, url));
  if (pathname === '/api/surveys' && method === 'POST') {
    const r = await createSurvey(env, user, await readJson(request, 2_000_000));
    return json(r.data, r.status);
  }
  if (pathname === '/api/surveys/summary' && method === 'GET') return json(await summarySurveys(env, user, url));
  let s = pathname.match(/^\/api\/surveys\/([^/]+)$/);
  if (s && method === 'GET') return json({ item: await getSurvey(env, user, parseId(s[1])) });
  if (s && method === 'PUT') return json(await updateSurvey(env, user, parseId(s[1]), await readJson(request, 2_000_000)));

  // ---------- รูปถ่าย (R2) ----------
  if (pathname === '/api/photos' && method === 'POST') {
    const r = await uploadPhoto(request, env, user, url);
    return json(r.data, r.status);
  }
  s = pathname.match(/^\/api\/photos\/([^/]+)$/);
  if (s && method === 'GET') return getPhoto(env, user, parseId(s[1]));

  // ---------- ทะเบียนตู้น้ำ ----------
  if (pathname === '/api/kiosks' && method === 'GET') return json(await listKiosks(env, user, url));
  if (pathname === '/api/kiosks' && method === 'POST') return json(await createKiosk(env, user, await readJson(request, 10_000)), 201);
  s = pathname.match(/^\/api\/kiosks\/([^/]+)$/);
  if (s && method === 'PUT') return json(await updateKiosk(env, user, parseId(s[1]), await readJson(request, 10_000)));

  if (pathname === '/api/water' && method === 'GET') return json(await listWater(env, user, url));
  if (pathname === '/api/water' && method === 'POST') {
    const r = await createWater(env, user, await readJson(request));
    return json(r.data, r.status);
  }
  if (pathname === '/api/water/summary' && method === 'GET') return json(await summaryWater(env, user));

  let m = pathname.match(/^\/api\/water\/([^/]+)$/);
  if (m && method === 'GET') return json(await getWater(env, user, parseId(m[1])));
  if (m && method === 'PUT') return json(await updateWater(env, user, parseId(m[1]), await readJson(request)));
  m = pathname.match(/^\/api\/water\/([^/]+)\/follow-up$/);
  if (m && method === 'PATCH') return json(await setFollowUp(env, user, parseId(m[1]), await readJson(request)));

  if (pathname === '/api/chlorine' && method === 'GET') return json(await listChlorine(env, user));
  if (pathname === '/api/chlorine' && method === 'POST') {
    const r = await createChlorine(env, user, await readJson(request));
    return json(r.data, r.status);
  }

  // ย้ายประวัติจาก localStorage เวอร์ชันเดิม — client_id คงที่ต่อรายการ จึงกดซ้ำได้โดยไม่สร้างข้อมูลซ้ำ
  if (pathname === '/api/import/local' && method === 'POST') {
    const body = await readJson(request, 5_000_000);
    const water = Array.isArray(body.water) ? body.water.slice(0, 5000) : [];
    const chlorine = Array.isArray(body.chlorine) ? body.chlorine.slice(0, 5000) : [];
    const stmts = [];
    const invalid = [];
    water.forEach((rec, i) => {
      try { stmts.push(legacyWaterStatement(env, user, rec)); }
      catch (e) { invalid.push({ type: 'water', index: i, error: e.message, details: e.details }); }
    });
    const waterCount = stmts.length;
    chlorine.forEach((rec, i) => {
      try { stmts.push(legacyChlorineStatement(env, user, rec)); }
      catch (e) { invalid.push({ type: 'chlorine', index: i, error: e.message, details: e.details }); }
    });
    let importedWater = 0, importedChlorine = 0;
    for (let i = 0; i < stmts.length; i += 50) {
      const results = await env.DB.batch(stmts.slice(i, i + 50));
      results.forEach((r, j) => {
        const changed = r.meta && r.meta.changes > 0 ? 1 : 0;
        if (i + j < waterCount) importedWater += changed; else importedChlorine += changed;
      });
    }
    return json({
      imported: { water: importedWater, chlorine: importedChlorine },
      skipped_existing: stmts.length - importedWater - importedChlorine,
      invalid,
    });
  }

  throw new HttpError(404, 'ไม่พบ API นี้');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      let res;
      try {
        res = await handleApi(request, env, url);
      } catch (err) {
        res = errorResponse(err);
      }
      for (const [k, v] of Object.entries(API_HEADERS)) res.headers.set(k, v);
      return res;
    }
    return env.ASSETS.fetch(request);
  },
};
