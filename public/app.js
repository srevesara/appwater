/* กองสาธารณสุขและสิ่งแวดล้อม อบต.เชิงทะเล · ระบบสำรวจและประเมินสุขาภิบาลตู้น้ำหยอดเหรียญ — สคริปต์หลักของหน้าเว็บ */
(function () {
  'use strict';
  const T = window.SURVEY_TEXT;
  const { el, photoUrl, newClientId, PhotoPicker, MapPicker, MiniMap } = window.CWT_WIDGETS;
  const R = window.CWT_REPORT;

  const ITEMS = [
    { key: 'item1', label: 'ความสะอาดตัวตู้และพื้นที่รอบตู้' },
    { key: 'item2', label: 'ความสะอาดหัวจ่ายน้ำ' },
    { key: 'item3', label: 'สี กลิ่น และสิ่งผิดปกติที่สังเกตได้' },
    { key: 'item4', label: 'ช่องหยอดเหรียญและการจ่ายน้ำ' },
    { key: 'item5', label: 'การรั่วซึมและสภาพตู้' },
    { key: 'item6', label: 'วันที่เปลี่ยนไส้กรองตามป้าย' },
  ];
  const RESULT_LABEL = { pass: 'ผ่าน', fix: 'ต้องแก้ไข', pending: 'ยังไม่ได้ตรวจ' };
  const STATUS_LABEL = { pass: 'ผ่าน', follow: 'ต้องติดตาม', done: 'ติดตามเสร็จแล้ว' };
  const LEGACY_WATER_KEYS = ['waterInspections', 'water_inspections', 'waterRecords', 'water-records', 'kioskInspections', 'cwt_water'];
  const LEGACY_CHLORINE_KEYS = ['chlorineRecords', 'chlorine_records', 'chlorine-records', 'chlorineTests', 'cwt_chlorine'];

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const state = {
    user: null, view: null, route: null, summary: null, waterList: [], chlorineList: [], kiosks: [],
    waterEditId: null, waterClientId: null, chlorineClientId: null, savingWater: false, savingChlorine: false,
    kioskEditId: null,
  };

  function todayTH() { return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10); }
  const thaiDate = R.thaiDate;
  const thaiDateTime = R.thaiDateTime;

  function statusBadge(status, overdue) {
    return el('span', { class: `badge st-${status}`, text: STATUS_LABEL[status] + (overdue ? ' (เลยวันนัด)' : '') });
  }

  function toast(message, type = 'info', ms = 4500) {
    const t = el('div', { class: `toast toast-${type}`, role: type === 'error' ? 'alert' : 'status' },
      el('span', { text: message }),
      el('button', { type: 'button', 'aria-label': 'ปิดข้อความ', text: '×', onclick: () => t.remove() }));
    $('#toasts').append(t);
    if (ms) setTimeout(() => t.remove(), ms);
  }

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* ไม่สำคัญ */ } },
  };

  class ApiError extends Error {
    constructor(status, message, details) { super(message); this.status = status; this.details = details; }
  }

  async function api(path, { method = 'GET', body } = {}) {
    let res;
    try {
      res = await fetch(path, {
        method, credentials: 'same-origin',
        headers: body !== undefined ? { 'content-type': 'application/json' } : {},
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new ApiError(0, 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่');
    }
    let data = null;
    try { data = await res.json(); } catch { /* ไม่มี JSON */ }
    if (!res.ok) {
      if (res.status === 401 && !path.startsWith('/api/auth/') && !path.startsWith('/api/admin/')) {
        state.user = null;
        showLogin('เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง');
      }
      throw new ApiError(res.status, (data && data.error) || `เกิดข้อผิดพลาด (${res.status})`, data && data.details);
    }
    return data;
  }

  function showFieldErrors(form, details) {
    $$('[data-err]', form).forEach((p) => { p.textContent = ''; });
    $$('[aria-invalid]', form).forEach((i) => i.removeAttribute('aria-invalid'));
    if (!details || typeof details !== 'object') return;
    let first = null;
    for (const [field, msg] of Object.entries(details)) {
      if (typeof msg !== 'string') continue;
      const p = $(`[data-err="${field}"]`, form);
      if (p) p.textContent = msg;
      const input = form.elements[field];
      if (input && input.setAttribute) {
        input.setAttribute('aria-invalid', 'true');
        if (p) { p.id = p.id || `err-${form.id}-${field}`; input.setAttribute('aria-describedby', p.id); }
        if (!first) first = input;
      } else if (!first && p) first = p;
    }
    if (first && first.focus && first.tagName !== 'P') first.focus();
    else if (first) first.scrollIntoView({ block: 'center' });
  }

  function setFormError(id, msg) {
    const p = $(id);
    p.textContent = msg || '';
    p.hidden = !msg;
  }

  // ------------------------------------------------------------------
  // เข้าสู่ระบบ / ออกจากระบบ
  // ------------------------------------------------------------------
  function showLogin(msg) {
    $('#loading-view').hidden = true;
    $('#login-view').hidden = false;
    $('#tabs').hidden = true;
    $('#menu-toggle').hidden = true;
    closeNav(false);
    $('#user-box').hidden = true;
    $$('.view').forEach((v) => { v.hidden = true; });
    if (msg) setFormError('#login-error', msg);
    $('#login-username').focus();
  }

  let survey = null;

  async function afterLogin() {
    const me = await api('/api/auth/me');
    if (!me.user) { showLogin(); return; }
    state.user = me.user;
    $('#login-view').hidden = true;
    $('#loading-view').hidden = true;
    $('#tabs').hidden = false;
    $('#menu-toggle').hidden = false;
    $('#user-box').hidden = false;
    $('#user-name').textContent = state.user.display_name;
    $('#user-username').textContent = `บัญชี: ${state.user.username}`;
    // อักษรแรกของชื่อ (ข้ามคำนำหน้า นาย/นาง/นางสาว) แสดงในวงกลมรูปผู้ใช้
    const bareName = state.user.display_name.replace(/^(นางสาว|นาง|นาย|ดร\.|น\.ส\.)\s*/, '').trim() || state.user.username;
    $('#user-avatar').textContent = Array.from(bareName)[0].toUpperCase();
    $('#home-name').textContent = state.user.display_name;
    $('#login-form').reset();
    setFormError('#login-error', '');
    updateAdminUi();
    if (!survey) survey = window.CWT_SURVEY(ctx);
    else survey.reset();
    resetWaterForm();
    resetChlorineForm();
    route();
    await Promise.allSettled([loadSummary(), loadWaterList(), loadChlorineList(), loadKiosks(), survey.loadSummary()]);
    checkLegacy();
  }

  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const btn = $('button[type=submit]', f);
    const username = f.username.value.trim();
    const password = f.password.value;
    if (!username || !password) { setFormError('#login-error', 'กรุณากรอกชื่อผู้ใช้และรหัสผ่าน'); return; }
    btn.disabled = true; btn.textContent = 'กำลังเข้าสู่ระบบ…';
    try {
      await api('/api/auth/login', { method: 'POST', body: { username, password } });
      await afterLogin();
    } catch (err) {
      setFormError('#login-error', err.message);
    } finally {
      btn.disabled = false; btn.textContent = 'เข้าสู่ระบบ';
    }
  });

  $('#register-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const btn = $('button[type=submit]', f);
    btn.disabled = true;
    try {
      await api('/api/auth/register', { method: 'POST', body: { display_name: f.display_name.value, username: f.username.value, password: f.password.value, code: f.code.value } });
      f.reset();
      toast('สร้างบัญชีสำเร็จ', 'success');
      await afterLogin();
    } catch (err) {
      setFormError('#register-error', err.message);
      showFieldErrors(f, err.details);
    } finally {
      btn.disabled = false;
    }
  });

  $('#logout-btn').addEventListener('click', async () => {
    try { await api('/api/auth/logout', { method: 'POST', body: {} }); } catch { /* ไม่เป็นไร */ }
    state.user = null; state.waterList = []; state.chlorineList = []; state.summary = null; state.kiosks = [];
    $('#water-list').replaceChildren(); $('#chlorine-list').replaceChildren(); $('#kiosk-list').replaceChildren();
    location.hash = '#home';
    showLogin();
  });

  // ------------------------------------------------------------------
  // โหมดแอดมิน
  // ------------------------------------------------------------------
  let adminTimer = null;
  const dlg = $('#admin-dialog');
  const aForm = $('#admin-form');
  let dlgMode = 'login';
  let dlgResolve = null;

  function updateAdminUi() {
    const u = state.user;
    const active = !!(u && u.admin_active && u.admin_until && u.admin_until > new Date().toISOString());
    if (u) u.admin_active = active;
    $('#admin-btn').hidden = active;
    $('#admin-exit-btn').hidden = !active;
    $('#admin-change-btn').hidden = !active;
    $('#header-admin-chip').hidden = !active;
    $('#admin-btn').textContent = u && !u.admin_configured ? 'ตั้งรหัสแอดมิน' : 'เข้าสู่ระบบแอดมิน';
    document.body.classList.toggle('admin-on', active);
    $('#side-admin').classList.toggle('on', active);
    // แสดงชื่อแอดมินที่กำลังใช้งาน (แอดมินคือเจ้าของบัญชีที่ยืนยันรหัสแอดมินแล้วบนเครื่องนี้)
    $('#admin-state').textContent = !u ? '' : active
      ? `🔑 แอดมิน: ${u.display_name}`
      : u.admin_configured ? 'ไม่ได้อยู่ในโหมดแอดมิน' : 'ยังไม่ได้ตั้งรหัสแอดมิน';
    $('#admin-until').textContent = '';
    clearTimeout(adminTimer);
    if (active) {
      const t = new Date(new Date(u.admin_until).getTime() + 7 * 3600 * 1000).toISOString().slice(11, 16);
      $('#admin-until').textContent = `ใช้งานได้ถึง ${t} น.`;
      adminTimer = setTimeout(() => { markAdminInactive(); toast('ออกจากโหมดแอดมินอัตโนมัติ (หมดเวลา)', 'info'); },
        Math.min(new Date(u.admin_until).getTime() - Date.now(), 2 ** 31 - 1));
    }
  }

  function markAdminInactive() {
    if (state.user) { state.user.admin_active = false; state.user.admin_until = null; }
    updateAdminUi();
  }

  function openAdminDialog(mode, desc) {
    dlgMode = mode;
    aForm.reset();
    showFieldErrors(aForm, null);
    setFormError('#admin-error', '');
    const titles = { setup: 'ตั้งรหัสแอดมินครั้งแรก', login: 'เข้าสู่ระบบแอดมิน', change: 'เปลี่ยนรหัสแอดมิน' };
    $('#admin-dialog-title').textContent = titles[mode];
    $('#admin-dialog-desc').textContent = desc || {
      setup: 'รหัสแอดมินใช้ยืนยันก่อนแก้ไขผลประเมินที่บันทึกแล้ว ตั้งได้ครั้งเดียวโดยเจ้าของบัญชี (อย่างน้อย 8 ตัวอักษร)',
      login: 'ใส่รหัสแอดมินเพื่อแก้ไขผลประเมินที่บันทึกแล้ว โหมดแอดมินจะหมดอายุเองใน 30 นาที',
      change: 'ใส่รหัสแอดมินเดิม แล้วตั้งรหัสใหม่อย่างน้อย 8 ตัวอักษร',
    }[mode];
    $('#admin-f-account').hidden = mode !== 'setup';
    $('#admin-f-current').hidden = mode !== 'change';
    $('#admin-f-confirm').hidden = mode === 'login';
    $('#admin-password-label').textContent = mode === 'login' ? 'รหัสแอดมิน' : mode === 'change' ? 'รหัสแอดมินใหม่' : 'ตั้งรหัสแอดมิน';
    $('#admin-submit').textContent = mode === 'login' ? 'เข้าสู่โหมดแอดมิน' : 'บันทึกรหัสแอดมิน';
    dlg.showModal();
    const first = mode === 'setup' ? '#admin-account' : mode === 'change' ? '#admin-current' : '#admin-password';
    $(first).focus();
    return new Promise((resolve) => { dlgResolve = resolve; });
  }

  function closeAdminDialog(ok) {
    if (dlg.open) dlg.close();
    if (dlgResolve) { const r = dlgResolve; dlgResolve = null; r(ok); }
  }
  $('#admin-cancel').addEventListener('click', () => closeAdminDialog(false));
  dlg.addEventListener('cancel', () => closeAdminDialog(false));

  aForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = aForm;
    setFormError('#admin-error', '');
    showFieldErrors(f, null);
    const pw = f.password.value;
    const errs = {};
    if (dlgMode !== 'login') {
      if (pw.length < 8) errs.password = 'รหัสแอดมินต้องมีอย่างน้อย 8 ตัวอักษร';
      if (pw !== f.confirm.value) errs.confirm = 'ยืนยันรหัสแอดมินไม่ตรงกัน';
      if (dlgMode === 'setup' && !f.account_password.value) errs.account_password = 'กรุณาใส่รหัสผ่านเข้าสู่ระบบ';
    } else if (!pw) errs.password = 'กรุณาใส่รหัสแอดมิน';
    if (Object.keys(errs).length) { showFieldErrors(f, errs); return; }
    const btn = $('#admin-submit');
    btn.disabled = true;
    try {
      const path = { setup: '/api/admin/setup', login: '/api/admin/login', change: '/api/admin/change' }[dlgMode];
      const body = dlgMode === 'setup' ? { account_password: f.account_password.value, password: pw, confirm: f.confirm.value }
        : dlgMode === 'change' ? { current: f.current.value, password: pw, confirm: f.confirm.value } : { password: pw };
      const r = await api(path, { method: 'POST', body });
      state.user.admin_configured = true;
      state.user.admin_active = true;
      state.user.admin_until = r.admin_until;
      updateAdminUi();
      toast({ setup: 'ตั้งรหัสแอดมินแล้ว และเข้าสู่โหมดแอดมิน', login: 'เข้าสู่โหมดแอดมินแล้ว', change: 'เปลี่ยนรหัสแอดมินแล้ว' }[dlgMode], 'success');
      closeAdminDialog(true);
    } catch (err) {
      setFormError('#admin-error', err.message);
      showFieldErrors(f, err.details);
    } finally {
      btn.disabled = false;
    }
  });

  /** ขอสิทธิ์แอดมิน: ถ้ายังไม่อยู่ในโหมดแอดมินจะเปิดกล่องให้ตั้ง/ใส่รหัส คืน true เมื่อพร้อม */
  async function ensureAdmin(reason) {
    updateAdminUi();
    if (state.user && state.user.admin_active) return true;
    return openAdminDialog(state.user && state.user.admin_configured ? 'login' : 'setup', reason);
  }

  $('#admin-btn').addEventListener('click', () => { closeNav(false); openAdminDialog(state.user.admin_configured ? 'login' : 'setup'); });
  $('#admin-change-btn').addEventListener('click', () => { closeNav(false); openAdminDialog('change'); });
  $('#admin-exit-btn').addEventListener('click', async () => {
    closeNav(false);
    try { await api('/api/admin/logout', { method: 'POST', body: {} }); } catch { /* ไม่เป็นไร */ }
    markAdminInactive();
    toast('ออกจากโหมดแอดมินแล้ว', 'info');
    if (state.route && state.route.view === 'survey' && state.route.sub === 'edit') location.hash = '#survey/history';
  });

  // ------------------------------------------------------------------
  // เมนูด้านข้าง (บนจอเล็กเป็นลิ้นชักเลื่อนออกจากด้านซ้าย)
  // ------------------------------------------------------------------
  const nav = $('#tabs');
  const navToggle = $('#menu-toggle');
  const backdrop = $('#nav-backdrop');
  const isDrawer = () => window.matchMedia('(max-width: 959px)').matches;
  function openNav() {
    if (!isDrawer()) return;
    nav.classList.add('open');
    backdrop.hidden = false;
    navToggle.setAttribute('aria-expanded', 'true');
    const cur = nav.querySelector('[aria-current="page"]') || nav.querySelector('a');
    if (cur) cur.focus();
  }
  function closeNav(returnFocus) {
    if (!nav.classList.contains('open')) return;
    nav.classList.toggle('open', false);
    backdrop.hidden = true;
    navToggle.setAttribute('aria-expanded', 'false');
    if (returnFocus) navToggle.focus();
  }
  navToggle.addEventListener('click', () => (nav.classList.contains('open') ? closeNav(true) : openNav()));
  $('#menu-close').addEventListener('click', () => closeNav(true));
  backdrop.addEventListener('click', () => closeNav(true));
  nav.addEventListener('click', (e) => { if (e.target.closest('a')) closeNav(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && nav.classList.contains('open')) closeNav(true); });
  window.addEventListener('resize', () => { if (!isDrawer()) closeNav(false); });

  // ------------------------------------------------------------------
  // เส้นทาง: #home, #survey/new|history|summary|view/ID|edit/ID, #water, #chlorine, #kiosks
  // ------------------------------------------------------------------
  function parseHash() {
    const h = (location.hash || '#home').slice(1);
    const parts = h.split('/');
    const view = ['home', 'survey', 'water', 'chlorine', 'kiosks'].includes(parts[0]) ? parts[0] : 'home';
    let sub = null, id = null;
    if (view === 'survey') {
      sub = ['new', 'history', 'summary', 'view', 'edit'].includes(parts[1]) ? parts[1] : 'new';
      if (sub === 'view' || sub === 'edit') {
        id = Number(parts[2]);
        if (!Number.isSafeInteger(id) || id <= 0) { sub = 'history'; id = null; }
      }
    }
    return { view, sub, id };
  }

  function route() {
    if (!state.user) return;
    const r = parseHash();
    const changed = !state.route || state.route.view !== r.view || state.route.sub !== r.sub || state.route.id !== r.id;
    state.route = r;
    state.view = r.view;
    $$('.view').forEach((v) => { v.hidden = v.id !== `view-${r.view}`; });
    $$('#tabs .tab').forEach((t) => {
      if (t.dataset.tab === r.view) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
    });
    const activeSub = r.view === 'survey' ? (r.sub === 'edit' ? 'new' : r.sub === 'view' ? 'history' : r.sub) : null;
    $$('#tabs .side-sub').forEach((t) => {
      if (t.dataset.sub === activeSub) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
    });
    closeNav(false);
    const titles = { home: 'หน้าแรก', survey: 'สำรวจสุขาภิบาลตู้น้ำ', water: 'ตรวจตู้น้ำ', chlorine: 'ตรวจคลอรีน', kiosks: 'ทะเบียนตู้น้ำ' };
    document.title = `${titles[r.view]} · ${T.APP_NAME}`;
    if (r.view === 'survey') survey.show(r.sub, r.id);
    if (r.view === 'water') { waterMap.ensure(); waterMap.invalidate(); }
    if (r.view === 'kiosks') { kioskMap.ensure(); kioskMap.invalidate(); loadKiosks(); }
    if (r.view === 'home') { loadSummary(); survey.loadSummary(); }
    if (changed) {
      window.scrollTo(0, 0);
      $('#main').focus({ preventScroll: true });
    }
  }
  window.addEventListener('hashchange', route);

  $$('[data-jump]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    const target = document.getElementById(a.dataset.jump);
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const focusable = $('input, select, textarea, button', target);
    if (focusable) focusable.focus({ preventScroll: true });
  }));

  // ------------------------------------------------------------------
  // สรุปตู้น้ำ (ตรวจประจำ)
  // ------------------------------------------------------------------
  function renderStats(container, c) {
    const cards = [
      ['stat', c.kiosks, 'ตู้ที่เคยตรวจ'],
      ['stat stat-pass', c.pass, 'ผ่าน (ล่าสุด)'],
      ['stat stat-follow', c.follow, `ต้องติดตาม${c.follow_overdue ? ` (เลยวันนัด ${c.follow_overdue})` : ''}`],
      ['stat stat-done', c.done, 'ติดตามเสร็จแล้ว'],
    ];
    container.replaceChildren(...cards.map(([cls, n, label]) =>
      el('div', { class: cls }, el('span', { class: 'stat-num', text: n }), el('span', { class: 'stat-label', text: label }))));
  }

  async function loadSummary() {
    try {
      const data = await api('/api/water/summary');
      state.summary = data;
      renderStats($('#home-stats'), data.counts);
      renderStats($('#water-stats'), data.counts);
    } catch (err) {
      if (err.status !== 401) $('#home-stats').replaceChildren(el('p', { class: 'form-error', text: `โหลดสรุปผลไม่สำเร็จ: ${err.message}` }));
    }
  }

  // ------------------------------------------------------------------
  // ฟอร์มตรวจตู้น้ำ
  // ------------------------------------------------------------------
  const wForm = $('#water-form');
  const waterMap = MapPicker($('#water-map-box'));
  const waterPhotos = PhotoPicker($('#w-photos'), { onError: (m) => toast(m, 'error') });

  $('#w-items').replaceChildren(...ITEMS.map((it, i) => {
    const opt = (value, cls) => el('label', { class: `choice ${cls}` },
      el('input', { type: 'radio', name: it.key, value, checked: value === 'pending' }), el('span', { text: RESULT_LABEL[value] }));
    return el('fieldset', { class: 'check-item' }, el('legend', { text: `${i + 1}. ${it.label}` }),
      el('div', { class: 'choices' }, opt('pass', 'choice-pass'), opt('fix', 'choice-fix'), opt('pending', 'choice-pending')));
  }));

  function readItems() {
    const items = {};
    for (const it of ITEMS) {
      const c = $(`input[name="${it.key}"]:checked`, wForm);
      items[it.key] = c ? c.value : 'pending';
    }
    return items;
  }
  function setItems(items) {
    for (const it of ITEMS) {
      const r = $(`input[name="${it.key}"][value="${(items && items[it.key]) || 'pending'}"]`, wForm);
      if (r) r.checked = true;
    }
  }
  function computeStatus(items, followDone) {
    if (ITEMS.every((it) => items[it.key] === 'pass')) return 'pass';
    return followDone ? 'done' : 'follow';
  }
  function updateWaterLive() {
    const status = computeStatus(readItems(), wForm.follow_up_done.checked);
    const badge = $('#water-live-status');
    badge.className = `badge st-${status}`;
    badge.textContent = `สถานะ: ${STATUS_LABEL[status]}`;
    $('#w-follow-box').hidden = status === 'pass';
    wForm.follow_up_date.min = wForm.inspect_date.value || '';
  }
  wForm.addEventListener('change', updateWaterLive);
  wForm.addEventListener('input', (e) => { if (e.target.getAttribute('aria-invalid')) e.target.removeAttribute('aria-invalid'); });
  $('#w-all-pass').addEventListener('click', () => { setItems(Object.fromEntries(ITEMS.map((i) => [i.key, 'pass']))); updateWaterLive(); });
  $('#w-all-reset').addEventListener('click', () => { setItems({}); updateWaterLive(); });

  wForm.kiosk_code.addEventListener('change', () => {
    const code = wForm.kiosk_code.value.trim().toUpperCase();
    const k = state.kiosks.find((x) => x.code === code);
    if (!k) return;
    if (!wForm.location.value.trim()) wForm.location.value = k.location;
    if (!wForm.lat.value && !wForm.lng.value && k.lat !== null) { wForm.lat.value = k.lat; wForm.lng.value = k.lng; waterMap.sync(true); }
  });

  function resetWaterForm() {
    wForm.reset();
    state.waterEditId = null;
    state.waterClientId = newClientId();
    const today = todayTH();
    wForm.inspect_date.value = today;
    wForm.inspect_date.max = today;
    wForm.inspector.value = store.get('cwt_last_inspector') || (state.user ? state.user.display_name : '');
    setItems({});
    waterPhotos.reset();
    showFieldErrors(wForm, null);
    setFormError('#water-form-error', '');
    $('#water-form-title').textContent = 'บันทึกผลตรวจตู้น้ำ';
    $('#water-edit-banner').hidden = true;
    $('#water-cancel-edit').hidden = true;
    $('#water-save-btn').textContent = 'บันทึกผลตรวจ';
    waterMap.reset();
    updateWaterLive();
  }

  /** เปิดฟอร์มตรวจตู้น้ำพร้อมกรอกรหัสตู้ สถานที่ และพิกัดจากทะเบียน */
  function startWaterForKiosk(k) {
    resetWaterForm();
    wForm.kiosk_code.value = k.code;
    wForm.location.value = k.location;
    wForm.lat.value = k.lat ?? '';
    wForm.lng.value = k.lng ?? '';
    location.hash = '#water';
    setTimeout(() => {
      waterMap.ensure(); waterMap.invalidate(); waterMap.sync(true);
      $('#water-form-card').scrollIntoView({ block: 'start' });
      toast(`เปิดฟอร์มตรวจตู้ ${k.code} แล้ว`, 'info', 2500);
    }, 60);
  }

  function loadIntoWaterForm(rec) {
    resetWaterForm();
    state.waterEditId = rec.id;
    wForm.kiosk_code.value = rec.kiosk_code;
    wForm.location.value = rec.location;
    wForm.inspect_date.value = rec.inspect_date;
    wForm.inspector.value = rec.inspector;
    wForm.notes.value = rec.notes || '';
    wForm.lat.value = rec.lat ?? '';
    wForm.lng.value = rec.lng ?? '';
    setItems(rec.items);
    wForm.follow_up_date.value = rec.follow_up_date || '';
    wForm.follow_up_done.checked = !!rec.follow_up_done;
    waterPhotos.setExisting(rec.photo_ids);
    $('#water-form-title').textContent = `แก้ไขผลตรวจตู้ ${rec.kiosk_code}`;
    $('#water-edit-banner').hidden = false;
    $('#water-cancel-edit').hidden = false;
    $('#water-save-btn').textContent = 'บันทึกการแก้ไข';
    updateWaterLive();
    if (location.hash !== '#water') location.hash = '#water';
    waterMap.ensure();
    waterMap.sync(true);
    $('#water-form-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
    wForm.kiosk_code.focus({ preventScroll: true });
  }
  // เปิดแบบสำรวจสุขาภิบาล (แบบฟอร์มเต็ม) ของตู้ที่กำลังตรวจ พร้อมรหัสตู้ สถานที่ และพิกัด
  $('#water-open-survey').addEventListener('click', () => {
    const code = wForm.kiosk_code.value.trim().toUpperCase();
    const lat = wForm.lat.value.trim(), lng = wForm.lng.value.trim();
    const reg = state.kiosks.find((x) => x.code === code);
    survey.startForKiosk({
      code, location: wForm.location.value.trim() || (reg ? reg.location : ''),
      lat: lat !== '' ? Number(lat) : reg ? reg.lat : null, lng: lng !== '' ? Number(lng) : reg ? reg.lng : null,
    });
  });
  $('#water-cancel-edit').addEventListener('click', () => { resetWaterForm(); toast('ยกเลิกการแก้ไขแล้ว', 'info', 2500); });
  $('#water-reset').addEventListener('click', resetWaterForm);

  function clientValidateWater(b) {
    const e = {};
    if (!b.kiosk_code) e.kiosk_code = 'กรุณากรอกรหัสตู้';
    if (!b.location) e.location = 'กรุณากรอกสถานที่ตั้ง';
    if (!b.inspect_date) e.inspect_date = 'กรุณาระบุวันที่ตรวจ';
    else if (b.inspect_date > todayTH()) e.inspect_date = 'วันที่ตรวจต้องไม่เป็นวันในอนาคต';
    if (!b.inspector) e.inspector = 'กรุณากรอกชื่อผู้ตรวจ';
    if (Object.values(b.items).every((v) => v === 'pending')) e.items = 'กรุณาเลือกผลตรวจอย่างน้อย 1 ข้อ';
    if (b.follow_up_date && b.inspect_date && b.follow_up_date < b.inspect_date) e.follow_up_date = 'วันนัดติดตามต้องตรงกับหรืออยู่หลังวันที่ตรวจ';
    const hasLat = b.lat !== '', hasLng = b.lng !== '';
    if (hasLat !== hasLng) e.coords = 'กรุณากรอกทั้งละติจูดและลองจิจูด หรือเว้นว่างทั้งคู่';
    if (hasLat && (!Number.isFinite(+b.lat) || +b.lat < -90 || +b.lat > 90)) e.lat = 'ละติจูดต้องอยู่ระหว่าง -90 ถึง 90';
    if (hasLng && (!Number.isFinite(+b.lng) || +b.lng < -180 || +b.lng > 180)) e.lng = 'ลองจิจูดต้องอยู่ระหว่าง -180 ถึง 180';
    return e;
  }

  wForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (state.savingWater) return;
    const items = readItems();
    const allPass = Object.values(items).every((v) => v === 'pass');
    const body = {
      client_id: state.waterClientId,
      kiosk_code: wForm.kiosk_code.value.trim(), location: wForm.location.value.trim(),
      inspect_date: wForm.inspect_date.value, inspector: wForm.inspector.value.trim(),
      lat: wForm.lat.value.trim(), lng: wForm.lng.value.trim(), items, notes: wForm.notes.value.trim(),
      follow_up_date: allPass ? '' : wForm.follow_up_date.value,
      follow_up_done: allPass ? false : wForm.follow_up_done.checked,
    };
    const errs = clientValidateWater(body);
    if (Object.keys(errs).length) { showFieldErrors(wForm, errs); setFormError('#water-form-error', 'กรุณาตรวจสอบข้อมูลที่กรอก'); return; }
    body.lat = body.lat === '' ? null : Number(body.lat);
    body.lng = body.lng === '' ? null : Number(body.lng);
    body.follow_up_date = body.follow_up_date || null;
    const btn = $('#water-save-btn');
    const label = btn.textContent;
    state.savingWater = true; btn.disabled = true; btn.textContent = 'กำลังบันทึก…';
    showFieldErrors(wForm, null);
    setFormError('#water-form-error', '');
    try {
      body.photo_ids = await waterPhotos.upload();
      const editing = state.waterEditId;
      const data = editing ? await api(`/api/water/${editing}`, { method: 'PUT', body }) : await api('/api/water', { method: 'POST', body });
      store.set('cwt_last_inspector', body.inspector);
      toast(editing ? `บันทึกการแก้ไขตู้ ${data.item.kiosk_code} สำเร็จ` : `บันทึกผลตรวจตู้ ${data.item.kiosk_code} สำเร็จ — สถานะ: ${STATUS_LABEL[data.item.status]}`, 'success');
      btn.textContent = label;
      resetWaterForm();
      await Promise.allSettled([loadSummary(), loadWaterList(), loadKiosks()]);
    } catch (err) {
      setFormError('#water-form-error', `บันทึกไม่สำเร็จ: ${err.message} — ข้อมูลในฟอร์มยังอยู่ กดบันทึกอีกครั้งได้`);
      showFieldErrors(wForm, err.details);
      toast('บันทึกไม่สำเร็จ', 'error');
      btn.textContent = label;
    } finally {
      state.savingWater = false; btn.disabled = false;
    }
  });

  // ------------------------------------------------------------------
  // ประวัติผลตรวจตู้น้ำ
  // ------------------------------------------------------------------
  const fForm = $('#water-filters');
  let filterTimer = null, listSeq = 0;
  function filterParams() {
    const p = new URLSearchParams();
    if (fForm.q.value.trim()) p.set('q', fForm.q.value.trim());
    if (fForm.from.value) p.set('from', fForm.from.value);
    if (fForm.to.value) p.set('to', fForm.to.value);
    if (fForm.status.value) p.set('status', fForm.status.value);
    if (fForm.latest.checked) p.set('latest', '1');
    return p;
  }
  async function loadWaterList() {
    const seq = ++listSeq;
    $('#water-count').textContent = 'กำลังโหลดประวัติ…';
    try {
      const data = await api(`/api/water?${filterParams()}`);
      if (seq !== listSeq) return;
      state.waterList = data.items;
      renderWaterList();
    } catch (err) {
      if (seq !== listSeq) return;
      $('#water-count').textContent = '';
      $('#water-list').replaceChildren(el('p', { class: 'form-error', text: `โหลดประวัติไม่สำเร็จ: ${err.message}` }),
        el('button', { type: 'button', class: 'btn btn-ghost btn-sm', text: 'ลองใหม่', onclick: loadWaterList }));
    }
  }
  fForm.addEventListener('input', (e) => { clearTimeout(filterTimer); filterTimer = setTimeout(loadWaterList, e.target.name === 'q' ? 300 : 0); });
  fForm.addEventListener('submit', (e) => { e.preventDefault(); loadWaterList(); });
  $('#f-clear').addEventListener('click', () => { fForm.reset(); loadWaterList(); });
  $('#f-csv').addEventListener('click', exportCsv);

  function renderWaterList() {
    const items = state.waterList;
    $('#water-count').textContent = `แสดง ${items.length.toLocaleString('th-TH')} รายการ`;
    if (!items.length) {
      $('#water-list').replaceChildren(el('p', { class: 'empty', text: filterParams().toString() ? 'ไม่พบรายการตามตัวกรอง' : 'ยังไม่มีประวัติการตรวจ' }));
      return;
    }
    $('#water-list').replaceChildren(...items.map((rec) => {
      const d = el('details', { class: 'record', 'data-id': rec.id },
        el('summary', null,
          el('span', { class: 'rec-title' }, `ตู้ ${rec.kiosk_code}`, rec.is_latest ? el('span', { class: 'latest-tag', text: ' · ล่าสุด' }) : null),
          el('span', { class: 'rec-side' }, statusBadge(rec.status, rec.follow_overdue)),
          el('span', { class: 'rec-sub', text: `${rec.location} · ${thaiDate(rec.inspect_date)}${rec.photo_ids.length ? ` · 📷 ${rec.photo_ids.length}` : ''}` })));
      d.addEventListener('toggle', () => { if (d.open && !d.dataset.built) { d.dataset.built = '1'; d.append(buildWaterBody(rec)); } });
      return d;
    }));
  }

  function photoStrip(ids) {
    return el('div', { class: 'photo-list' }, ids.map((id, i) => el('a', { href: photoUrl(id), target: '_blank', rel: 'noopener', class: 'photo-item' },
      el('img', { src: photoUrl(id), alt: `รูปถ่ายที่ ${i + 1}`, loading: 'lazy' }))));
  }

  function buildWaterBody(rec) {
    const body = el('div', { class: 'rec-body' });
    body.append(el('ul', { class: 'rec-items', 'aria-label': 'ผลตรวจรายข้อ' }, ITEMS.map((it, i) =>
      el('li', null, el('span', { text: `${i + 1}. ${it.label}` }),
        el('span', { class: `badge st-${rec.items[it.key] === 'pass' ? 'pass' : rec.items[it.key] === 'fix' ? 'follow' : 'pending'}`, text: RESULT_LABEL[rec.items[it.key]] })))));
    const dl = el('dl', { class: 'dl' });
    const row = (k, v) => dl.append(el('dt', { text: k }), el('dd', { text: v }));
    row('ผู้ตรวจ', rec.inspector);
    row('หมายเหตุ', rec.notes || '-');
    if (rec.status !== 'pass') {
      row('วันนัดติดตาม', rec.follow_up_date ? thaiDate(rec.follow_up_date) + (rec.follow_overdue ? ' (เลยวันนัดแล้ว)' : '') : 'ไม่ได้นัด');
      row('สถานะติดตาม', rec.follow_up_done ? `ติดตามเสร็จแล้ว (${thaiDateTime(rec.follow_up_done_at)})` : 'ยังไม่เสร็จ');
    }
    row('พิกัด', rec.lat !== null ? `${rec.lat}, ${rec.lng}` : 'ไม่ได้ระบุ');
    row('บันทึกเมื่อ', thaiDateTime(rec.created_at) + (rec.updated_at !== rec.created_at ? ` · แก้ไขล่าสุด ${thaiDateTime(rec.updated_at)}` : ''));
    body.append(dl);
    if (rec.photo_ids.length) body.append(photoStrip(rec.photo_ids));
    if (rec.lat !== null) {
      const mapDiv = el('div', { class: 'map map-small', role: 'img', 'aria-label': `แผนที่ตำแหน่งตู้ ${rec.kiosk_code}` });
      body.append(mapDiv);
      setTimeout(() => MiniMap(mapDiv, rec.lat, rec.lng, `ตู้ ${rec.kiosk_code}`, rec.location), 0);
    }
    const actions = el('div', { class: 'rec-actions' },
      el('button', { type: 'button', class: 'btn btn-secondary btn-sm', text: 'แก้ไขรายการนี้', onclick: () => loadIntoWaterForm(rec) }));
    if (rec.lat !== null) actions.append(el('a', { class: 'btn btn-ghost btn-sm', href: `https://www.openstreetmap.org/?mlat=${rec.lat}&mlon=${rec.lng}#map=18/${rec.lat}/${rec.lng}`, target: '_blank', rel: 'noopener', text: 'เปิดใน OpenStreetMap' }));
    if (rec.status !== 'pass') {
      const cb = el('input', { type: 'checkbox', checked: rec.follow_up_done });
      cb.addEventListener('change', async () => {
        cb.disabled = true;
        try {
          await api(`/api/water/${rec.id}/follow-up`, { method: 'PATCH', body: { done: cb.checked } });
          toast(cb.checked ? `ตู้ ${rec.kiosk_code}: ติดตามเสร็จแล้ว` : `ตู้ ${rec.kiosk_code}: ยกเลิกสถานะติดตามเสร็จ`, 'success');
          await Promise.allSettled([loadSummary(), loadWaterList()]);
        } catch (err) {
          cb.checked = !cb.checked;
          toast(`เปลี่ยนสถานะไม่สำเร็จ: ${err.message}`, 'error');
        } finally { cb.disabled = false; }
      });
      actions.append(el('label', { class: 'check-label' }, cb, el('span', { text: 'ติดตามเสร็จแล้ว' })));
    }
    body.append(actions);
    return body;
  }

  // CSV (UTF-8 BOM)
  function csvCell(v, isText = true) {
    let s = v === null || v === undefined ? '' : String(v);
    if (isText && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return `"${s.replace(/"/g, '""')}"`;
  }
  function buildCsv(items) {
    const header = ['รหัสตู้', 'สถานที่ตั้ง', 'วันที่ตรวจ', 'ผู้ตรวจ', ...ITEMS.map((it, i) => `${i + 1}. ${it.label}`),
      'สถานะ', 'หมายเหตุ', 'ละติจูด', 'ลองจิจูด', 'วันนัดติดตาม', 'สถานะติดตาม', 'ติดตามเสร็จเมื่อ', 'จำนวนรูปถ่าย', 'บันทึกเมื่อ', 'แก้ไขล่าสุด'];
    const rows = items.map((r) => [
      csvCell(r.kiosk_code), csvCell(r.location), csvCell(r.inspect_date, false), csvCell(r.inspector),
      ...ITEMS.map((it) => csvCell(RESULT_LABEL[r.items[it.key]])),
      csvCell(STATUS_LABEL[r.status]), csvCell(r.notes), csvCell(r.lat, false), csvCell(r.lng, false),
      csvCell(r.follow_up_date || '', false),
      csvCell(r.status === 'pass' ? 'ไม่ต้องติดตาม' : r.follow_up_done ? 'ติดตามเสร็จแล้ว' : r.follow_overdue ? 'ยังไม่เสร็จ (เลยวันนัด)' : 'ยังไม่เสร็จ'),
      csvCell(r.follow_up_done_at ? thaiDateTime(r.follow_up_done_at) : ''), csvCell(r.photo_ids.length, false),
      csvCell(thaiDateTime(r.created_at)), csvCell(thaiDateTime(r.updated_at)),
    ].join(','));
    return '﻿' + [header.map((h) => csvCell(h)).join(','), ...rows].join('\r\n') + '\r\n';
  }
  function exportCsv() {
    const items = state.waterList;
    if (!items.length) { toast('ไม่มีรายการให้ส่งออก', 'info'); return; }
    const blob = new Blob([buildCsv(items)], { type: 'text/csv;charset=utf-8' });
    const a = el('a', { href: URL.createObjectURL(blob), download: `water-inspections-${todayTH()}.csv` });
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    toast(`ส่งออก CSV ${items.length.toLocaleString('th-TH')} รายการ`, 'success');
  }

  // ------------------------------------------------------------------
  // ตรวจคลอรีน
  // ------------------------------------------------------------------
  const cForm = $('#chlorine-form');
  const chlorinePhotos = PhotoPicker($('#c-photos'), { onError: (m) => toast(m, 'error') });
  function resetChlorineForm() {
    cForm.reset();
    state.chlorineClientId = newClientId();
    const today = todayTH();
    cForm.test_date.value = today;
    cForm.test_date.max = today;
    cForm.inspector.value = store.get('cwt_last_inspector') || (state.user ? state.user.display_name : '');
    chlorinePhotos.reset();
    showFieldErrors(cForm, null);
    setFormError('#chlorine-form-error', '');
  }
  $('#chlorine-reset').addEventListener('click', resetChlorineForm);

  cForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (state.savingChlorine) return;
    const raw = cForm.free_chlorine.value.trim().replace(',', '.');
    const body = {
      client_id: state.chlorineClientId, sample_point: cForm.sample_point.value.trim(), test_date: cForm.test_date.value,
      free_chlorine: raw, inspector: cForm.inspector.value.trim(), notes: cForm.notes.value.trim(),
    };
    const errs = {};
    if (!body.sample_point) errs.sample_point = 'กรุณากรอกจุดเก็บตัวอย่าง';
    if (!body.test_date) errs.test_date = 'กรุณาระบุวันที่ตรวจ';
    else if (body.test_date > todayTH()) errs.test_date = 'วันที่ตรวจต้องไม่เป็นวันในอนาคต';
    if (raw === '') errs.free_chlorine = 'กรุณากรอกค่าคลอรีนอิสระคงเหลือ (กรอก 0 ได้)';
    else if (!/^(\d{1,3}(\.\d{1,4})?|\.\d{1,4})$/.test(raw)) errs.free_chlorine = 'ค่าคลอรีนต้องเป็นตัวเลข 0 ขึ้นไป ทศนิยมไม่เกิน 4 ตำแหน่ง';
    if (!body.inspector) errs.inspector = 'กรุณากรอกชื่อผู้ตรวจ';
    if (Object.keys(errs).length) { showFieldErrors(cForm, errs); setFormError('#chlorine-form-error', 'กรุณาตรวจสอบข้อมูลที่กรอก'); return; }
    const btn = $('#chlorine-save-btn');
    state.savingChlorine = true; btn.disabled = true; btn.textContent = 'กำลังบันทึก…';
    showFieldErrors(cForm, null);
    setFormError('#chlorine-form-error', '');
    try {
      body.photo_ids = await chlorinePhotos.upload();
      const data = await api('/api/chlorine', { method: 'POST', body });
      store.set('cwt_last_inspector', body.inspector);
      toast(`บันทึกค่าคลอรีน ${data.item.value_text} มก./ล. ที่ ${data.item.sample_point} สำเร็จ`, 'success');
      resetChlorineForm();
      await loadChlorineList();
    } catch (err) {
      setFormError('#chlorine-form-error', `บันทึกไม่สำเร็จ: ${err.message} — ข้อมูลในฟอร์มยังอยู่ กดบันทึกอีกครั้งได้`);
      showFieldErrors(cForm, err.details);
      toast('บันทึกไม่สำเร็จ', 'error');
    } finally {
      state.savingChlorine = false; btn.disabled = false; btn.textContent = 'บันทึกค่าคลอรีน';
    }
  });

  async function loadChlorineList() {
    $('#chlorine-count').textContent = 'กำลังโหลดประวัติ…';
    try {
      const data = await api('/api/chlorine');
      state.chlorineList = data.items;
      renderChlorineList();
    } catch (err) {
      $('#chlorine-count').textContent = '';
      $('#chlorine-list').replaceChildren(el('p', { class: 'form-error', text: `โหลดประวัติไม่สำเร็จ: ${err.message}` }),
        el('button', { type: 'button', class: 'btn btn-ghost btn-sm', text: 'ลองใหม่', onclick: loadChlorineList }));
    }
  }
  function renderChlorineList() {
    const items = state.chlorineList;
    $('#chlorine-count').textContent = `ทั้งหมด ${items.length.toLocaleString('th-TH')} รายการ (เรียงจากที่บันทึกล่าสุด)`;
    $('#point-list').replaceChildren(...[...new Set(items.map((i) => i.sample_point))].map((p) => el('option', { value: p })));
    if (!items.length) { $('#chlorine-list').replaceChildren(el('p', { class: 'empty', text: 'ยังไม่มีประวัติการตรวจคลอรีน' })); return; }
    $('#chlorine-list').replaceChildren(...items.map((r) => {
      const dl = el('dl', { class: 'dl' },
        el('dt', { text: 'ผู้ตรวจ' }), el('dd', { text: r.inspector }),
        el('dt', { text: 'หมายเหตุ' }), el('dd', { text: r.notes || '-' }),
        el('dt', { text: 'บันทึกเมื่อ' }), el('dd', { text: thaiDateTime(r.created_at) }));
      return el('details', { class: 'record', 'data-id': r.id },
        el('summary', null,
          el('span', { class: 'rec-title', text: r.sample_point }),
          el('span', { class: 'rec-side' }, el('span', { class: 'rec-value', text: r.value_text }), el('span', { class: 'muted small', text: 'มก./ล.' })),
          el('span', { class: 'rec-sub', text: `วันที่ตรวจ ${thaiDate(r.test_date)}${r.photo_ids.length ? ` · 📷 ${r.photo_ids.length}` : ''}` })),
        el('div', { class: 'rec-body' }, dl, r.photo_ids.length ? photoStrip(r.photo_ids) : null));
    }));
  }

  // ------------------------------------------------------------------
  // ทะเบียนตู้น้ำ
  // ------------------------------------------------------------------
  const kForm = $('#kiosk-form');
  const kioskMap = MapPicker($('#kiosk-map-box'));
  let kioskSeq = 0, kioskTimer = null;

  async function loadKiosks() {
    const my = ++kioskSeq;
    const q = $('#k-q').value.trim();
    try {
      const { items } = await api(`/api/kiosks${q ? `?q=${encodeURIComponent(q)}` : ''}`);
      if (my !== kioskSeq) return;
      if (!q) {
        state.kiosks = items;
        // ตัวเลือกรหัสตู้ในฟอร์มตรวจตู้น้ำ
        $('#kiosk-codes').replaceChildren(...items.map((k) => el('option', { value: k.code, label: k.location })));
      }
      renderKiosks(items);
      const toPin = (k) => ({ ...k, note: k.inspections ? `ตรวจ ${k.inspections} ครั้ง · ล่าสุด ${thaiDate(k.last_inspect_date)} (${STATUS_LABEL[k.last_status]})` : 'ยังไม่มีประวัติตรวจ' });
      kioskMap.setSaved(items.map(toPin), startWaterForKiosk);
      waterMap.setSaved(state.kiosks.map(toPin), startWaterForKiosk);
    } catch (err) {
      if (my !== kioskSeq) return;
      $('#kiosk-list').replaceChildren(el('p', { class: 'form-error', text: `โหลดทะเบียนไม่สำเร็จ: ${err.message}` }));
    }
  }

  function renderKiosks(items) {
    $('#kiosk-count').textContent = `${items.length.toLocaleString('th-TH')} ตู้ · มีประวัติตรวจแล้ว ${items.filter((k) => k.inspections).length} ตู้`;
    const list = $('#kiosk-list');
    if (!items.length) { list.replaceChildren(el('p', { class: 'empty', text: $('#k-q').value.trim() ? 'ไม่พบตู้ตามคำค้น' : 'ยังไม่มีตู้ในทะเบียน' })); return; }
    list.replaceChildren(...items.map((k) => el('div', { class: 'record kiosk-row', 'data-code': k.code },
      el('div', { class: 'kiosk-main' },
        el('span', { class: 'rec-title', text: `ตู้ ${k.code}` }),
        el('span', { class: 'rec-sub', text: `${k.location}${k.lat !== null ? ` · ${k.lat}, ${k.lng}` : ' · ยังไม่มีพิกัด'}` }),
        el('span', { class: 'rec-sub' }, k.inspections
          ? [`มีประวัติตรวจ ${k.inspections} ครั้ง · ล่าสุด ${thaiDate(k.last_inspect_date)} `, statusBadge(k.last_status, k.follow_overdue)]
          : el('span', { class: 'muted', text: 'ยังไม่มีประวัติตรวจ' })),
        el('span', { class: 'rec-sub' }, k.surveys
          ? [`แบบสำรวจสุขาภิบาล ${k.surveys} ครั้ง · ล่าสุด ${thaiDate(k.last_survey_date)} `,
            el('span', { class: `badge ${k.last_survey_pass === 10 ? 'st-pass' : 'st-follow'}`, text: `ผ่าน ${k.last_survey_pass}/10 ข้อ` }), ' ',
            el('a', { href: `#survey/view/${k.last_survey_id}`, class: 'small' }, 'ดูผลประเมิน')]
          : el('span', { class: 'muted', text: 'ยังไม่มีแบบสำรวจสุขาภิบาล' }))),
      el('div', { class: 'rec-actions' },
        el('button', { type: 'button', class: 'btn btn-primary btn-sm', onclick: () => startWaterForKiosk(k) }, 'ตรวจตู้นี้'),
        el('button', { type: 'button', class: 'btn btn-secondary btn-sm', onclick: () => survey.startForKiosk(k) }, 'แบบสำรวจสุขาภิบาล'),
        el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => editKiosk(k) }, 'แก้ไข')))));
  }

  $('#k-q').addEventListener('input', () => { clearTimeout(kioskTimer); kioskTimer = setTimeout(loadKiosks, 250); });

  function resetKioskForm() {
    kForm.reset();
    state.kioskEditId = null;
    kioskMap.reset();
    showFieldErrors(kForm, null);
    setFormError('#kiosk-form-error', '');
    $('#kiosk-form-title').textContent = 'เพิ่มตู้น้ำ';
    $('#kiosk-save-btn').textContent = 'เพิ่มเข้าทะเบียน';
    $('#kiosk-cancel').hidden = true;
  }
  function editKiosk(k) {
    resetKioskForm();
    state.kioskEditId = k.id;
    kForm.code.value = k.code;
    kForm.location.value = k.location;
    kForm.lat.value = k.lat ?? '';
    kForm.lng.value = k.lng ?? '';
    kioskMap.sync(true);
    $('#kiosk-form-title').textContent = `แก้ไขตู้ ${k.code}`;
    $('#kiosk-save-btn').textContent = 'บันทึกการแก้ไข';
    $('#kiosk-cancel').hidden = false;
    kForm.scrollIntoView({ block: 'start' });
    kForm.code.focus({ preventScroll: true });
  }
  $('#kiosk-cancel').addEventListener('click', resetKioskForm);

  kForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = { code: kForm.code.value.trim(), location: kForm.location.value.trim(), lat: kForm.lat.value.trim(), lng: kForm.lng.value.trim() };
    const errs = {};
    if (!body.code) errs.code = 'กรุณากรอกรหัสตู้';
    if (!body.location) errs.location = 'กรุณากรอกสถานที่';
    if ((body.lat === '') !== (body.lng === '')) errs.coords = 'กรุณากรอกทั้งละติจูดและลองจิจูด หรือเว้นว่างทั้งคู่';
    if (Object.keys(errs).length) { showFieldErrors(kForm, errs); return; }
    body.lat = body.lat === '' ? null : Number(body.lat);
    body.lng = body.lng === '' ? null : Number(body.lng);
    const btn = $('#kiosk-save-btn');
    btn.disabled = true;
    try {
      if (state.kioskEditId) await api(`/api/kiosks/${state.kioskEditId}`, { method: 'PUT', body });
      else await api('/api/kiosks', { method: 'POST', body });
      toast(state.kioskEditId ? `บันทึกการแก้ไขตู้ ${body.code.toUpperCase()} แล้ว` : `เพิ่มตู้ ${body.code.toUpperCase()} เข้าทะเบียนแล้ว`, 'success');
      resetKioskForm();
      await Promise.allSettled([loadKiosks(), loadWaterList()]);
    } catch (err) {
      setFormError('#kiosk-form-error', `บันทึกไม่สำเร็จ: ${err.message}`);
      showFieldErrors(kForm, err.details);
    } finally {
      btn.disabled = false;
    }
  });

  // ------------------------------------------------------------------
  // ย้ายประวัติจาก localStorage เวอร์ชันเดิม
  // ------------------------------------------------------------------
  function readLegacyArray(keys) {
    const out = [];
    for (const k of keys) {
      const raw = store.get(k);
      if (!raw) continue;
      try {
        const v = JSON.parse(raw);
        const arr = Array.isArray(v) ? v : (v && Array.isArray(v.items) ? v.items : (v && Array.isArray(v.records) ? v.records : null));
        if (arr) out.push(...arr.filter((x) => x && typeof x === 'object'));
      } catch { /* ข้าม */ }
    }
    return out;
  }
  const pick = (o, ...names) => { for (const n of names) if (o[n] !== undefined && o[n] !== null && o[n] !== '') return o[n]; return undefined; };
  function normResult(v) {
    if (v === true) return 'pass';
    if (v === false) return 'fix';
    const s = String(v ?? '').trim().toLowerCase();
    if (['pass', 'ok', 'ผ่าน', 'yes', 'y', '1'].includes(s)) return 'pass';
    if (['fix', 'fail', 'ต้องแก้ไข', 'ไม่ผ่าน', 'no', 'n', '0'].includes(s)) return 'fix';
    return 'pending';
  }
  function normDate(v) {
    if (!v) return undefined;
    const s = String(v);
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? undefined : new Date(d.getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10);
  }
  async function sha(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('').slice(0, 40);
  }
  async function mapLegacyWater(o) {
    const src = pick(o, 'items', 'checks', 'checklist', 'results') || {};
    const items = {};
    ITEMS.forEach((it, i) => {
      const v = Array.isArray(src) ? src[i] : pick(src, it.key, String(i + 1), String(i), it.label);
      items[it.key] = normResult(v && typeof v === 'object' ? pick(v, 'status', 'result', 'value') : v);
    });
    const fd = pick(o, 'follow_up_done', 'followUpDone', 'followupDone', 'resolved');
    return {
      client_id: 'ls:' + await sha('water|' + JSON.stringify(o)),
      kiosk_code: pick(o, 'kiosk_code', 'kioskCode', 'kioskId', 'code', 'machineCode') || '',
      location: pick(o, 'location', 'place', 'address') || 'ไม่ระบุ',
      inspect_date: normDate(pick(o, 'inspect_date', 'inspectDate', 'date', 'checkedAt', 'createdAt')),
      inspector: pick(o, 'inspector', 'inspectorName', 'checker', 'staff') || 'ไม่ระบุ (ย้ายจากเครื่องเดิม)',
      lat: pick(o, 'lat', 'latitude') ?? null, lng: pick(o, 'lng', 'lon', 'longitude') ?? null, items,
      notes: pick(o, 'notes', 'note', 'remark', 'remarks') || '',
      follow_up_date: normDate(pick(o, 'follow_up_date', 'followUpDate', 'followupDate')) || null,
      follow_up_done: fd === true || fd === 1 || fd === 'true',
      created_at: pick(o, 'created_at', 'createdAt', 'savedAt', 'timestamp'),
    };
  }
  async function mapLegacyChlorine(o) {
    return {
      client_id: 'ls:' + await sha('chlorine|' + JSON.stringify(o)),
      sample_point: pick(o, 'sample_point', 'samplePoint', 'point', 'location') || '',
      test_date: normDate(pick(o, 'test_date', 'testDate', 'date', 'createdAt')),
      free_chlorine: String(pick(o, 'free_chlorine', 'freeChlorine', 'chlorine', 'value') ?? ''),
      inspector: pick(o, 'inspector', 'inspectorName', 'staff') || 'ไม่ระบุ (ย้ายจากเครื่องเดิม)',
      notes: pick(o, 'notes', 'note', 'remark') || '',
      created_at: pick(o, 'created_at', 'createdAt', 'savedAt', 'timestamp'),
    };
  }
  function checkLegacy() {
    const w = readLegacyArray(LEGACY_WATER_KEYS);
    const c = readLegacyArray(LEGACY_CHLORINE_KEYS);
    const card = $('#migrate-card');
    if (!w.length && !c.length) { card.hidden = true; return; }
    card.hidden = false;
    const done = store.get('cwt_migrated_at');
    $('#migrate-desc').textContent = `พบผลตรวจตู้น้ำ ${w.length} รายการ และผลตรวจคลอรีน ${c.length} รายการ ที่บันทึกไว้ในเบราว์เซอร์นี้จากเวอร์ชันเดิม`
      + (done ? ` (เคยย้ายแล้วเมื่อ ${thaiDateTime(done)} — กดซ้ำได้ ระบบจะข้ามรายการที่มีอยู่แล้ว)` : '');
  }
  $('#migrate-btn').addEventListener('click', async () => {
    const btn = $('#migrate-btn');
    btn.disabled = true;
    $('#migrate-result').textContent = 'กำลังย้ายข้อมูล…';
    try {
      const water = await Promise.all(readLegacyArray(LEGACY_WATER_KEYS).map(mapLegacyWater));
      const chlorine = await Promise.all(readLegacyArray(LEGACY_CHLORINE_KEYS).map(mapLegacyChlorine));
      const r = await api('/api/import/local', { method: 'POST', body: { water, chlorine } });
      store.set('cwt_migrated_at', new Date().toISOString());
      $('#migrate-result').textContent = `ย้ายสำเร็จ: ตู้น้ำ ${r.imported.water} รายการ, คลอรีน ${r.imported.chlorine} รายการ`
        + ` · ข้ามรายการที่มีอยู่แล้ว ${r.skipped_existing} รายการ`
        + (r.invalid.length ? ` · ข้อมูลไม่ครบ/ไม่ถูกต้อง ${r.invalid.length} รายการ (ไม่ได้ย้าย)` : '');
      toast('ย้ายประวัติเรียบร้อย', 'success');
      await Promise.allSettled([loadSummary(), loadWaterList(), loadChlorineList(), loadKiosks()]);
      checkLegacy();
    } catch (err) {
      $('#migrate-result').textContent = `ย้ายไม่สำเร็จ: ${err.message} — กดลองใหม่ได้ ระบบจะไม่สร้างรายการซ้ำ`;
    } finally {
      btn.disabled = false;
    }
  });

  // ------------------------------------------------------------------
  // เริ่มต้น
  // ------------------------------------------------------------------
  const ctx = {
    api, toast, state, todayTH, showFieldErrors, setFormError, ensureAdmin, markAdminInactive,
    getKiosks: () => state.kiosks,
    refreshHome() { loadSummary(); loadKiosks(); if (survey) survey.loadSummary(); },
  };
  resetWaterForm();
  resetChlorineForm();

  (async function init() {
    try {
      const data = await api('/api/auth/me');
      $('#register-box').hidden = !data.registration_open;
      if (data.user) await afterLogin();
      else showLogin();
    } catch (err) {
      $('#loading-view').textContent = `เชื่อมต่อระบบไม่สำเร็จ: ${err.message}`;
      $('#loading-view').append(el('br'), el('button', { type: 'button', class: 'btn btn-primary', text: 'ลองใหม่', onclick: () => location.reload() }));
    }
  })();
})();
