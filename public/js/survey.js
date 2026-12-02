/* โมดูล "สำรวจสุขาภิบาลตู้น้ำ": กรอกแบบสำรวจ, ประวัติการประเมิน, สรุปรายหมู่บ้าน, ดูผล/PDF/พิมพ์ A4, ส่งออก Excel */
(function () {
  'use strict';
  const T = window.SURVEY_TEXT;
  const { el, photoUrl, newClientId, SignaturePad, PhotoPicker } = window.CWT_WIDGETS;
  const R = window.CWT_REPORT;
  const CRIT_KEYS = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10'];
  const CRIT_TEXT = {};
  T.CRITERIA_GROUPS.forEach((g) => g.items.forEach((it) => { CRIT_TEXT[it[0]] = it; }));
  const DOTS = '........................';

  function critLabel(key) {
    const it = CRIT_TEXT[key];
    return key === 'c10' ? `${it[1]}${DOTS}${it[2]}` : it[1];
  }
  function critLabelFilled(key, freq) {
    const it = CRIT_TEXT[key];
    return key === 'c10' ? `${it[1]} ${freq || DOTS}${it[2]}` : it[1];
  }
  const labelOf = (opts, k) => (opts.find((o) => o[0] === k) || [k, k])[1];

  window.CWT_SURVEY = function init(ctx) {
    const { api, toast, state, todayTH, showFieldErrors, setFormError, ensureAdmin } = ctx;
    const form = document.getElementById('survey-form');
    let photoPicker = null;
    let sigAssessee = null, sigAssessor = null;
    const S = { clientId: newClientId(), editId: null, editVersion: null, saving: false, list: [], current: null };

    // ------------------------------------------------------------------
    // สร้างฟอร์มจากข้อความต้นฉบับ
    // ------------------------------------------------------------------
    function chip(type, name, value, label, extra = {}) {
      return el('label', { class: `choice choice-${type === 'radio' ? 'radio' : 'check'}` },
        el('input', { type, name, value, ...extra }), el('span', { text: label }));
    }
    function field(id, label, input, { req = false, err } = {}) {
      input.id = id;
      return el('div', { class: 'field' },
        el('label', { for: id }, label, req ? el('span', { class: 'req', 'aria-hidden': 'true', text: ' *' }) : null),
        input, el('p', { class: 'field-error', 'data-err': err || input.name }));
    }
    const input = (name, attrs = {}) => el('input', { name, autocomplete: 'off', ...attrs });

    function buildForm() {
      const mooSel = el('select', { name: 'moo', required: true },
        el('option', { value: '', text: '— เลือกหมู่ที่ —' }),
        T.MOO_LIST.map(([n, name]) => el('option', { value: n, text: `หมู่ที่ ${n} ${name}` })));

      const crit = T.CRITERIA_GROUPS.map((g) => el('div', { class: 'crit-group' },
        el('h4', { class: 'crit-group-title', text: g.title }),
        g.items.map((it) => {
          const key = it[0];
          const no = Number(key.slice(1));
          return el('fieldset', { class: 'check-item crit-item', 'data-crit': key },
            el('legend', null, el('span', { class: 'crit-no', text: `${no}. ` }), critLabel(key)),
            el('div', { class: 'choices choices-2' },
              el('label', { class: 'choice choice-pass' }, el('input', { type: 'radio', name: key, value: 'pass' }), el('span', { text: T.PASS })),
              el('label', { class: 'choice choice-fail' }, el('input', { type: 'radio', name: key, value: 'fail' }), el('span', { text: T.FAIL }))),
            key === 'c10' ? field('s-c10f', 'ระบุความถี่ (ข้อ 10)', input('c10_frequency', { maxlength: 100, placeholder: 'เช่น ทุก 3 เดือน' }), { req: true }) : null);
        })));

      const sigBlock = (who, role, nameField) => el('div', { class: 'sig-block' },
        el('p', { class: 'sig-title' }, `${T.SIGN} `, el('span', { class: 'muted', text: '........................................' }), ` ${role}`),
        field(`s-${who}-name`, `ชื่อ${role}`, input(nameField, { maxlength: 150, autocomplete: who === 'assessor' ? 'name' : 'off' })),
        el('div', { class: 'sig-pad-wrap' },
          el('canvas', { class: 'sig-pad', id: `s-${who}-pad`, role: 'img', 'aria-label': `กรอบลายเซ็น${role} (วาดด้วยนิ้ว ปากกา หรือเมาส์)` }),
          el('span', { class: 'sig-hint', id: `s-${who}-hint`, text: 'เซ็นชื่อในกรอบนี้' })),
        el('div', { class: 'sig-actions' },
          el('button', { type: 'button', class: 'btn btn-ghost btn-sm', id: `s-${who}-clear` }, 'ล้างลายเซ็น'),
          el('span', { class: 'muted small', id: `s-${who}-state` })),
        el('p', { class: 'field-error', 'data-err': `${who}_signature` }));

      form.replaceChildren(
        el('div', { class: 'card survey-card' },
          el('div', { class: 'survey-head' },
            el('p', { class: 'survey-org', text: `${T.ORG_DIVISION} ${T.ORG_NAME}` }),
            el('h2', { class: 'survey-title', text: T.TITLE }),
            el('p', { class: 'survey-project', text: T.PROJECT })),
          el('div', { class: 'grid-2' },
            field('s-seq', T.SEQ, input('seq_no', { maxlength: 20, inputmode: 'numeric', placeholder: 'เช่น 001' }), { req: true }),
            el('div', { class: 'field' },
              el('label', { for: 's-date' }, T.DATE_LABEL, el('span', { class: 'req', 'aria-hidden': 'true', text: ' *' })),
              el('input', { id: 's-date', name: 'survey_date', type: 'date', required: true }),
              el('p', { class: 'date-preview muted small', id: 's-date-preview' }),
              el('p', { class: 'field-error', 'data-err': 'survey_date' })))),

        el('div', { class: 'card survey-card' },
          el('h3', { class: 'survey-sec', text: T.BASIC }),
          el('div', { class: 'grid-2' },
            field('s-owner', T.OWNER, input('owner_name', { maxlength: 150, autocomplete: 'off' }), { req: true }),
            field('s-phone', T.PHONE, input('phone', { maxlength: 30, inputmode: 'tel', type: 'tel', placeholder: 'เช่น 0812345678' }))),
          field('s-address', T.ADDRESS, el('textarea', { name: 'address', rows: 2, maxlength: 300 })),
          el('fieldset', { class: 'field' },
            el('legend', { class: 'label-like' }, T.PLACE, el('span', { class: 'req', 'aria-hidden': 'true', text: ' *' }), el('span', { class: 'muted small', text: ' (เลือก 1 ข้อ)' })),
            el('div', { class: 'chips' }, T.PLACE_OPTIONS.map(([k, label]) => chip('radio', 'place_type', k, label))),
            el('p', { class: 'field-error', 'data-err': 'place_type' }),
            el('div', { class: 'other-box', 'data-other': 'place_type' }, field('s-place-other', 'ระบุสถานที่ตั้ง (อื่น ๆ)', input('place_type_other', { maxlength: 150 }), { req: true }))),
          el('div', { class: 'grid-3' },
            field('s-house', T.HOUSE_NO, input('house_no', { maxlength: 30 })),
            field('s-moo', T.MOO, mooSel, { req: true }),
            field('s-soi', T.SOI, input('soi', { maxlength: 100 })))),

        el('div', { class: 'card survey-card' },
          el('p', { class: 'instruction' }, el('strong', { text: T.INSTRUCTION_LABEL }), ' ' + T.INSTRUCTION),
          el('fieldset', { class: 'field' },
            el('legend', { class: 'survey-sec' }, T.SOURCES, el('span', { class: 'muted small', text: ' (เลือกได้หลายข้อ)' })),
            el('div', { class: 'chips' }, T.SOURCE_OPTIONS.map(([k, label]) => chip('checkbox', 'water_sources', k, label))),
            el('p', { class: 'field-error', 'data-err': 'water_sources' }),
            el('div', { class: 'other-box', 'data-other': 'water_sources' }, field('s-source-other', 'ระบุแหล่งน้ำ (อื่น ๆ)', input('water_source_other', { maxlength: 150 }), { req: true }))),
          el('fieldset', { class: 'field' },
            el('legend', { class: 'survey-sec' }, T.PHYSICAL, el('span', { class: 'muted small', text: ' (เลือกได้หลายข้อ)' })),
            el('div', { class: 'chips' }, T.PHYSICAL_OPTIONS.map(([k, label]) => chip('checkbox', 'physical', k, label))),
            el('p', { class: 'field-error', 'data-err': 'physical' })),
          el('fieldset', { class: 'field' },
            el('legend', { class: 'survey-sec' }, T.TREATMENT, el('span', { class: 'muted small', text: ' (เลือก 1 ข้อ)' })),
            el('div', { class: 'chips' }, T.TREATMENT_OPTIONS.map(([k, label]) => chip('radio', 'treatment', k, label))),
            el('p', { class: 'field-error', 'data-err': 'treatment' }),
            el('div', { class: 'other-box', 'data-other': 'treatment' }, field('s-method', 'ระบุวิธีปรับปรุงคุณภาพน้ำ', input('treatment_method', { maxlength: 200 }), { req: true })))),

        el('div', { class: 'card survey-card' },
          el('h3', { class: 'survey-sec', text: T.CRITERIA_HEADING }),
          el('p', { class: 'result-caption', text: T.RESULT_CAPTION }),
          el('div', { class: 'checklist-tools' },
            el('button', { type: 'button', class: 'btn btn-ghost btn-sm', id: 's-all-pass' }, 'ติ๊กผ่านทุกข้อ'),
            el('button', { type: 'button', class: 'btn btn-ghost btn-sm', id: 's-all-clear' }, 'ล้างผลประเมินทั้งหมด')),
          crit,
          el('p', { class: 'field-error', 'data-err': 'criteria' })),

        el('div', { class: 'score-bar', id: 's-score', role: 'status', 'aria-live': 'polite' }),

        el('div', { class: 'card survey-card' },
          el('h3', { class: 'survey-sec', text: T.ADVICE }),
          field('s-advice', 'คำแนะนำเพิ่มเติม', el('textarea', { name: 'advice', rows: 4, maxlength: 4000 })),
          el('fieldset', { class: 'field' },
            el('legend', { class: 'label-like', text: 'รูปถ่ายตู้น้ำ (ไม่บังคับ ไม่เกิน 6 รูป)' }),
            el('div', { id: 's-photos' }),
            el('p', { class: 'field-error', 'data-err': 'photos' }))),

        el('div', { class: 'card survey-card' },
          el('h3', { class: 'survey-sec', text: 'ลงชื่อ' }),
          el('div', { class: 'grid-2 sig-grid' },
            sigBlock('assessee', T.ASSESSEE, 'assessee_name'),
            sigBlock('assessor', T.ASSESSOR, 'assessor_name'))),

        el('p', { class: 'form-error', id: 'survey-form-error', role: 'alert', hidden: true }),
        el('div', { class: 'form-actions sticky-actions' },
          el('button', { type: 'submit', class: 'btn btn-primary', id: 'survey-save-btn' }, 'บันทึกแบบประเมิน'),
          el('button', { type: 'button', class: 'btn btn-ghost', id: 'survey-cancel-edit', hidden: true }, 'ยกเลิกการแก้ไข'),
          el('button', { type: 'button', class: 'btn btn-ghost', id: 'survey-reset' }, 'ล้างฟอร์ม')));

      photoPicker = PhotoPicker(document.getElementById('s-photos'), { onError: (m) => toast(m, 'error') });
      const sigState = (who, pad) => () => {
        const empty = pad().isEmpty();
        document.getElementById(`s-${who}-hint`).hidden = !empty;
        document.getElementById(`s-${who}-state`).textContent = empty ? 'ยังไม่ได้ลงลายเซ็น' : '✓ ลงลายเซ็นแล้ว';
      };
      sigAssessee = SignaturePad(document.getElementById('s-assessee-pad'), { onChange: sigState('assessee', () => sigAssessee) });
      sigAssessor = SignaturePad(document.getElementById('s-assessor-pad'), { onChange: sigState('assessor', () => sigAssessor) });
      document.getElementById('s-assessee-clear').addEventListener('click', () => sigAssessee.clear());
      document.getElementById('s-assessor-clear').addEventListener('click', () => sigAssessor.clear());
      document.getElementById('s-all-pass').addEventListener('click', () => { CRIT_KEYS.forEach((k) => { form.querySelector(`input[name="${k}"][value="pass"]`).checked = true; }); updateLive(); });
      document.getElementById('s-all-clear').addEventListener('click', () => { CRIT_KEYS.forEach((k) => form.querySelectorAll(`input[name="${k}"]`).forEach((r) => { r.checked = false; })); updateLive(); });
      document.getElementById('survey-reset').addEventListener('click', () => { if (confirm('ล้างข้อมูลในฟอร์มทั้งหมด?')) resetForm(); });
      document.getElementById('survey-cancel-edit').addEventListener('click', () => { const id = S.editId; resetForm(); location.hash = `#survey/view/${id}`; });
      form.addEventListener('change', updateLive);
      form.addEventListener('input', (e) => { if (e.target.getAttribute('aria-invalid')) e.target.removeAttribute('aria-invalid'); if (e.target.name === 'survey_date') updateLive(); });
      form.addEventListener('submit', onSubmit);
    }

    function checkedValues(name) {
      return Array.from(form.querySelectorAll(`input[name="${name}"]:checked`)).map((i) => i.value);
    }

    function updateLive() {
      const vals = CRIT_KEYS.map((k) => (checkedValues(k)[0] || null));
      const answered = vals.filter(Boolean).length;
      const pass = vals.filter((v) => v === 'pass').length;
      const fail = vals.filter((v) => v === 'fail').length;
      const bar = document.getElementById('s-score');
      bar.replaceChildren(
        el('span', { class: 'score-item' }, 'ตอบแล้ว ', el('strong', { text: `${answered}/10` }), ' ข้อ'),
        el('span', { class: 'score-item score-pass' }, '✓ ผ่าน ', el('strong', { text: pass }), ` ข้อ (${R.pct(pass * 10)}%)`),
        el('span', { class: 'score-item score-fail' }, '✗ ไม่ผ่าน ', el('strong', { text: fail }), ` ข้อ (${R.pct(fail * 10)}%)`));
      bar.classList.toggle('complete', answered === 10);
      // ช่อง "อื่น ๆ ระบุ" / วิธีปรับปรุง
      const show = (key, on) => { const box = form.querySelector(`[data-other="${key}"]`); box.hidden = !on; };
      show('place_type', checkedValues('place_type')[0] === 'other');
      show('water_sources', checkedValues('water_sources').includes('other'));
      show('treatment', checkedValues('treatment')[0] === 'yes');
      const d = form.survey_date.value;
      document.getElementById('s-date-preview').textContent = d ? `${T.DATE_LABEL} ${R.thaiDateLong(d).replace(/^(\d+) /, `$1 ${T.DATE_MONTH} `)}` : '';
    }

    function resetForm() {
      form.reset();
      S.clientId = newClientId();
      S.editId = null;
      S.editVersion = null;
      const today = todayTH();
      form.survey_date.value = today;
      form.survey_date.max = today;
      form.assessor_name.value = state.user ? state.user.display_name : '';
      photoPicker.reset();
      sigAssessee.load(null);
      sigAssessor.load(null);
      showFieldErrors(form, null);
      setFormError('#survey-form-error', '');
      document.getElementById('survey-edit-banner').hidden = true;
      document.getElementById('survey-cancel-edit').hidden = true;
      document.getElementById('survey-save-btn').textContent = 'บันทึกแบบประเมิน';
      updateLive();
    }

    function fillForm(rec) {
      resetForm();
      S.editId = rec.id;
      S.editVersion = rec.version;
      for (const f of ['seq_no', 'survey_date', 'owner_name', 'phone', 'address', 'place_type_other', 'house_no', 'soi',
        'water_source_other', 'treatment_method', 'c10_frequency', 'advice', 'assessee_name', 'assessor_name']) {
        form.elements[f].value = rec[f] || '';
      }
      form.moo.value = String(rec.moo);
      const check = (name, vals) => form.querySelectorAll(`input[name="${name}"]`).forEach((i) => { i.checked = vals.includes(i.value); });
      check('place_type', [rec.place_type]);
      check('water_sources', rec.water_sources);
      check('physical', rec.physical);
      check('treatment', [rec.treatment]);
      CRIT_KEYS.forEach((k) => check(k, [rec.criteria[k]]));
      photoPicker.setExisting(rec.photo_ids);
      sigAssessee.load(rec.assessee_signature);
      sigAssessor.load(rec.assessor_signature);
      const banner = document.getElementById('survey-edit-banner');
      banner.textContent = `โหมดแอดมิน: กำลังแก้ไขแบบประเมินลำดับที่ ${rec.seq_no} (ฉบับแก้ไขครั้งที่ ${rec.version}) — การบันทึกจะทับรายการเดิม`;
      banner.hidden = false;
      document.getElementById('survey-cancel-edit').hidden = false;
      document.getElementById('survey-save-btn').textContent = 'บันทึกการแก้ไข';
      updateLive();
    }

    function collect() {
      const v = (n) => form.elements[n].value.trim();
      const body = {
        client_id: S.clientId,
        seq_no: v('seq_no'), survey_date: form.survey_date.value, owner_name: v('owner_name'), phone: v('phone'),
        address: v('address'), place_type: checkedValues('place_type')[0] || null, place_type_other: v('place_type_other'),
        house_no: v('house_no'), moo: form.moo.value ? Number(form.moo.value) : null, soi: v('soi'),
        water_sources: checkedValues('water_sources'), water_source_other: v('water_source_other'),
        physical: checkedValues('physical'), treatment: checkedValues('treatment')[0] || null, treatment_method: v('treatment_method'),
        criteria: Object.fromEntries(CRIT_KEYS.map((k) => [k, checkedValues(k)[0] || null])),
        c10_frequency: v('c10_frequency'), advice: form.advice.value.trim(),
        assessee_name: v('assessee_name'), assessor_name: v('assessor_name'),
      };
      if (body.place_type !== 'other') body.place_type_other = '';
      if (!body.water_sources.includes('other')) body.water_source_other = '';
      if (body.treatment !== 'yes') body.treatment_method = '';
      return body;
    }

    function validate(b) {
      const e = {};
      if (!b.seq_no) e.seq_no = `กรุณากรอก${T.SEQ}`;
      if (!b.survey_date) e.survey_date = 'กรุณาเลือกวันที่สำรวจ';
      else if (b.survey_date > todayTH()) e.survey_date = 'วันที่สำรวจต้องไม่เป็นวันในอนาคต';
      if (!b.owner_name) e.owner_name = `กรุณากรอก${T.OWNER}`;
      if (b.phone && !/^[0-9+\-\s()#,]+$/.test(b.phone)) e.phone = 'เบอร์โทรศัพท์ใช้ได้เฉพาะตัวเลข และ + - ( ) ,';
      if (!b.place_type) e.place_type = 'กรุณาเลือกสถานที่ตั้ง';
      if (b.place_type === 'other' && !b.place_type_other) e.place_type_other = 'กรุณาระบุสถานที่ตั้ง (อื่น ๆ)';
      if (!b.moo) e.moo = 'กรุณาเลือกหมู่ที่';
      if (!b.water_sources.length) e.water_sources = 'กรุณาเลือกแหล่งน้ำอย่างน้อย 1 ข้อ';
      if (b.water_sources.includes('other') && !b.water_source_other) e.water_source_other = 'กรุณาระบุแหล่งน้ำ (อื่น ๆ)';
      if (!b.physical.length) e.physical = 'กรุณาเลือกลักษณะทางกายภาพของน้ำอย่างน้อย 1 ข้อ';
      if (!b.treatment) e.treatment = 'กรุณาเลือกการปรับปรุงคุณภาพน้ำเบื้องต้น';
      if (b.treatment === 'yes' && !b.treatment_method) e.treatment_method = 'กรุณาระบุวิธีปรับปรุงคุณภาพน้ำ';
      const missing = CRIT_KEYS.filter((k) => !b.criteria[k]).map((k) => k.slice(1));
      if (missing.length) e.criteria = `กรุณาประเมินให้ครบ 10 ข้อ (ยังไม่ได้ตอบข้อ ${missing.join(', ')})`;
      if (!b.c10_frequency) e.c10_frequency = 'กรุณาระบุความถี่ในการเปลี่ยนไส้กรอง (ข้อ 10)';
      return e;
    }

    async function onSubmit(ev) {
      ev.preventDefault();
      if (S.saving) return;
      const body = collect();
      const errs = validate(body);
      if (Object.keys(errs).length) {
        showFieldErrors(form, errs);
        if (errs.criteria && !Object.keys(errs).some((k) => form.elements[k])) {
          const missingKey = CRIT_KEYS.find((k) => !body.criteria[k]);
          const fs = form.querySelector(`[data-crit="${missingKey}"]`);
          if (fs) { fs.scrollIntoView({ block: 'center' }); fs.querySelector('input').focus({ preventScroll: true }); }
        }
        setFormError('#survey-form-error', `กรุณาตรวจสอบข้อมูล ${Object.keys(errs).length} รายการ: ${Object.values(errs)[0]}`);
        return;
      }
      if (S.editId && !(await ensureAdmin('ต้องยืนยันรหัสแอดมินก่อนบันทึกการแก้ไขผลประเมิน'))) return;
      const btn = document.getElementById('survey-save-btn');
      const label = btn.textContent;
      S.saving = true; btn.disabled = true; btn.textContent = 'กำลังบันทึก…';
      showFieldErrors(form, null);
      setFormError('#survey-form-error', '');
      try {
        if (photoPicker.pending) btn.textContent = 'กำลังอัปโหลดรูป…';
        body.photo_ids = await photoPicker.upload();
        btn.textContent = 'กำลังบันทึก…';
        body.assessee_signature = sigAssessee.toDataURL();
        body.assessor_signature = sigAssessor.toDataURL();
        let data;
        if (S.editId) {
          body.version = S.editVersion;
          data = await api(`/api/surveys/${S.editId}`, { method: 'PUT', body });
          toast(`บันทึกการแก้ไขแบบประเมินลำดับที่ ${data.item.seq_no} สำเร็จ`, 'success');
          resetForm();
          location.hash = `#survey/view/${data.item.id}`;
        } else {
          data = await api('/api/surveys', { method: 'POST', body });
          toast(`บันทึกแบบประเมินลำดับที่ ${data.item.seq_no} สำเร็จ`, 'success');
          resetForm();
          const panel = document.getElementById('survey-saved');
          document.getElementById('survey-saved-text').textContent =
            `ลำดับที่ ${data.item.seq_no} · ${data.item.owner_name} · หมู่ที่ ${data.item.moo} ${R.mooName(data.item.moo)} — ผ่าน ${data.item.pass_count} ข้อ (${R.pct(data.item.pass_count * 10)}%) ไม่ผ่าน ${data.item.fail_count} ข้อ (${R.pct(data.item.fail_count * 10)}%)`;
          document.getElementById('survey-saved-view').href = `#survey/view/${data.item.id}`;
          panel.hidden = false;
          form.hidden = true;
          panel.scrollIntoView({ block: 'start' });
          document.getElementById('survey-saved-view').focus({ preventScroll: true });
        }
        ctx.refreshHome();
      } catch (err) {
        if (err.status === 409 && S.editId) {
          setFormError('#survey-form-error', `บันทึกไม่สำเร็จ: ${err.message}`);
          const fe = document.getElementById('survey-form-error');
          fe.append(' ', el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => openEdit(S.editId, true) }, 'โหลดข้อมูลล่าสุด'));
        } else if (err.status === 403 && err.details && err.details.admin) {
          ctx.markAdminInactive();
          setFormError('#survey-form-error', 'โหมดแอดมินหมดอายุ กรุณากดบันทึกอีกครั้งและยืนยันรหัสแอดมิน — ข้อมูลในฟอร์มยังอยู่');
        } else {
          setFormError('#survey-form-error', `บันทึกไม่สำเร็จ: ${err.message} — ข้อมูลในฟอร์มยังอยู่ กดบันทึกอีกครั้งได้ (ระบบจะไม่สร้างรายการซ้ำ)`);
          showFieldErrors(form, err.details);
        }
        toast('บันทึกไม่สำเร็จ', 'error');
      } finally {
        S.saving = false; btn.disabled = false; btn.textContent = label;
      }
    }

    document.getElementById('survey-saved-new').addEventListener('click', () => {
      document.getElementById('survey-saved').hidden = true;
      form.hidden = false;
      form.seq_no.focus();
    });

    async function openEdit(id, force) {
      if (!(await ensureAdmin('การแก้ไขผลประเมินที่บันทึกแล้วต้องใช้รหัสแอดมิน'))) {
        location.hash = `#survey/view/${id}`;
        return;
      }
      if (!force && S.editId === id) return;
      try {
        const { item } = await api(`/api/surveys/${id}`);
        document.getElementById('survey-saved').hidden = true;
        form.hidden = false;
        fillForm(item);
        toast(`โหลดแบบประเมินลำดับที่ ${item.seq_no} เพื่อแก้ไขแล้ว`, 'info', 2500);
      } catch (err) {
        toast(`โหลดแบบประเมินไม่สำเร็จ: ${err.message}`, 'error');
      }
    }

    // ------------------------------------------------------------------
    // ประวัติการประเมิน
    // ------------------------------------------------------------------
    const ff = document.getElementById('survey-filters');
    ff.moo.replaceChildren(el('option', { value: '', text: 'ทุกหมู่บ้าน' }), ...T.MOO_LIST.map(([n, name]) => el('option', { value: n, text: `หมู่ที่ ${n} ${name}` })));
    let timer = null, seq = 0;
    const params = () => {
      const p = new URLSearchParams();
      if (ff.q.value.trim()) p.set('q', ff.q.value.trim());
      if (ff.moo.value) p.set('moo', ff.moo.value);
      return p;
    };
    ff.addEventListener('input', (e) => { clearTimeout(timer); timer = setTimeout(loadHistory, e.target.name === 'q' ? 300 : 0); });
    ff.addEventListener('submit', (e) => { e.preventDefault(); loadHistory(); });
    document.getElementById('sf-clear').addEventListener('click', () => { ff.reset(); loadHistory(); });
    document.getElementById('sf-xlsx').addEventListener('click', () => exportXlsx(S.list, params()));
    document.getElementById('summary-xlsx').addEventListener('click', async () => {
      try { const { items } = await api('/api/surveys'); exportXlsx(items, new URLSearchParams()); } catch (err) { toast(`ส่งออกไม่สำเร็จ: ${err.message}`, 'error'); }
    });

    async function loadHistory() {
      const my = ++seq;
      document.getElementById('survey-count').textContent = 'กำลังโหลด…';
      try {
        const { items } = await api(`/api/surveys?${params()}`);
        if (my !== seq) return;
        S.list = items;
        renderHistory();
      } catch (err) {
        if (my !== seq) return;
        document.getElementById('survey-count').textContent = '';
        document.getElementById('survey-list').replaceChildren(el('p', { class: 'form-error', text: `โหลดประวัติไม่สำเร็จ: ${err.message}` }),
          el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: loadHistory }, 'ลองใหม่'));
      }
    }

    function scoreBadge(r) {
      return r.fail_count === 0
        ? el('span', { class: 'badge st-pass', text: `ผ่าน ${r.pass_count}/10 ข้อ (${R.pct(r.pass_count * 10)}%)` })
        : el('span', { class: 'badge st-follow', text: `ผ่าน ${r.pass_count}/10 · ไม่ผ่าน ${r.fail_count} ข้อ` });
    }

    function renderHistory() {
      const items = S.list;
      document.getElementById('survey-count').textContent = `แสดง ${items.length.toLocaleString('th-TH')} แบบประเมิน`;
      const list = document.getElementById('survey-list');
      if (!items.length) { list.replaceChildren(el('p', { class: 'empty', text: params().toString() ? 'ไม่พบแบบประเมินตามตัวกรอง' : 'ยังไม่มีแบบประเมิน' })); return; }
      list.replaceChildren(...items.map((r) => {
        const d = el('details', { class: 'record', 'data-id': r.id },
          el('summary', null,
            el('span', { class: 'rec-title', text: `${T.SEQ} ${r.seq_no} · ${r.owner_name}` }),
            el('span', { class: 'rec-side' }, scoreBadge(r)),
            el('span', { class: 'rec-sub', text: `หมู่ที่ ${r.moo} ${R.mooName(r.moo)}${r.house_no ? ` · เลขที่ ${r.house_no}` : ''}${r.soi ? ` · ซอย ${r.soi}` : ''} · ${R.thaiDate(r.survey_date)}` })));
        d.addEventListener('toggle', async () => {
          if (!d.open || d.dataset.built) return;
          d.dataset.built = '1';
          const body = el('div', { class: 'rec-body', text: 'กำลังโหลด…' });
          d.append(body);
          try {
            const { item } = await api(`/api/surveys/${r.id}`);
            body.replaceChildren(detailView(item));
          } catch (err) {
            body.textContent = `โหลดไม่สำเร็จ: ${err.message}`;
            delete d.dataset.built;
          }
        });
        return d;
      }));
    }

    function detailView(r) {
      const dl = el('dl', { class: 'dl' });
      const row = (k, v) => dl.append(el('dt', { text: k }), el('dd', { text: v || '-' }));
      row(T.SEQ, r.seq_no);
      row(T.DATE_LABEL, R.thaiDateLong(r.survey_date));
      row(T.OWNER, r.owner_name);
      row(T.PHONE, r.phone);
      row(T.ADDRESS, r.address);
      row(T.PLACE, labelOf(T.PLACE_OPTIONS, r.place_type) + (r.place_type === 'other' ? ` ${r.place_type_other}` : ''));
      row(T.HOUSE_NO, r.house_no);
      row(T.MOO, `${r.moo} ${R.mooName(r.moo)}`);
      row(T.SOI, r.soi);
      row(T.SOURCES, r.water_sources.map((k) => labelOf(T.SOURCE_OPTIONS, k) + (k === 'other' ? ` ${r.water_source_other}` : '')).join(', '));
      row(T.PHYSICAL, r.physical.map((k) => labelOf(T.PHYSICAL_OPTIONS, k)).join(', '));
      row(T.TREATMENT, labelOf(T.TREATMENT_OPTIONS, r.treatment) + (r.treatment === 'yes' ? ` ${r.treatment_method}` : ''));
      const crit = el('ol', { class: 'rec-items crit-results', 'aria-label': 'ผลการประเมินรายข้อ' },
        CRIT_KEYS.map((k) => el('li', null, el('span', { text: `${k.slice(1)}. ${critLabelFilled(k, r.c10_frequency)}` }),
          el('span', { class: `badge ${r.criteria[k] === 'pass' ? 'st-pass' : 'st-fail'}`, text: r.criteria[k] === 'pass' ? T.PASS : T.FAIL }))));
      const sum = el('p', { class: 'score-line' }, `ผ่าน ${r.pass_count} ข้อ (${R.pct(r.pass_count * 10)}%) · ไม่ผ่าน ${r.fail_count} ข้อ (${R.pct(r.fail_count * 10)}%)`);
      const advice = el('div', null, el('h4', { class: 'h4', text: T.ADVICE }), el('p', { class: 'pre', text: r.advice || '-' }));
      const photos = r.photo_ids.length
        ? el('div', { class: 'photo-list' }, r.photo_ids.map((id, i) => el('a', { href: photoUrl(id), target: '_blank', rel: 'noopener', class: 'photo-item' }, el('img', { src: photoUrl(id), alt: `รูปถ่ายที่ ${i + 1}`, loading: 'lazy' }))))
        : el('p', { class: 'muted', text: 'ไม่มีรูปถ่าย' });
      const sig = (data, name, role) => el('figure', { class: 'sig-view' },
        data ? el('img', { src: data, alt: `ลายเซ็น${role}` }) : el('span', { class: 'muted', text: 'ไม่มีลายเซ็น' }),
        el('figcaption', { text: `${T.SIGN} ${role}: ${name || '-'}` }));
      return el('div', null, dl, el('h4', { class: 'h4', text: T.CRITERIA_HEADING }), crit, sum, advice,
        el('h4', { class: 'h4', text: 'รูปถ่าย' }), photos,
        el('h4', { class: 'h4', text: 'ลายเซ็น' }), el('div', { class: 'sig-views' }, sig(r.assessee_signature, r.assessee_name, T.ASSESSEE), sig(r.assessor_signature, r.assessor_name, T.ASSESSOR)),
        el('p', { class: 'muted small', text: `บันทึกเมื่อ ${R.thaiDateTime(r.created_at)}${r.version > 1 ? ` · แก้ไขล่าสุด ${R.thaiDateTime(r.updated_at)} (ฉบับที่ ${r.version})` : ''}` }),
        el('div', { class: 'rec-actions' },
          el('a', { class: 'btn btn-primary btn-sm', href: `#survey/view/${r.id}` }, 'ดูผลประเมิน'),
          el('a', { class: 'btn btn-ghost btn-sm', href: `#survey/edit/${r.id}` }, 'แก้ไข (แอดมิน)')));
    }

    // ------------------------------------------------------------------
    // สรุปรายหมู่บ้าน
    // ------------------------------------------------------------------
    async function loadSummary() {
      try {
        const data = await api('/api/surveys/summary');
        renderSummary(data);
        return data;
      } catch (err) {
        document.getElementById('summary-overall').replaceChildren(el('p', { class: 'form-error', text: `โหลดสรุปไม่สำเร็จ: ${err.message}` }));
        return null;
      }
    }

    function statCards(container, o) {
      container.replaceChildren(
        el('div', { class: 'stat' }, el('span', { class: 'stat-num', text: o.forms }), el('span', { class: 'stat-label', text: 'แบบประเมินทั้งหมด' })),
        el('div', { class: 'stat stat-pass' }, el('span', { class: 'stat-num', text: o.pass_items }), el('span', { class: 'stat-label', text: 'จำนวนข้อที่ผ่าน' })),
        el('div', { class: 'stat stat-overdue' }, el('span', { class: 'stat-num', text: o.fail_items }), el('span', { class: 'stat-label', text: 'จำนวนข้อที่ไม่ผ่าน' })),
        el('div', { class: 'stat stat-done' }, el('span', { class: 'stat-num', text: o.pass_percent === null ? '-' : `${R.pct(o.pass_percent)}%` }), el('span', { class: 'stat-label', text: 'ร้อยละที่ผ่าน' })));
    }

    function renderSummary(data) {
      statCards(document.getElementById('summary-overall'), data.overall);
      const home = document.getElementById('home-survey-stats');
      if (home) statCards(home, data.overall);
      const bar = (p) => el('div', { class: 'pct-cell' },
        el('span', { class: 'pct-text', text: p === null ? '-' : `${R.pct(p)}%` }),
        p === null ? null : el('span', { class: 'pct-bar', 'aria-hidden': 'true' }, el('span', { class: 'pct-fill', 'data-pct': p })));
      const tbody = document.querySelector('#summary-table tbody');
      tbody.replaceChildren(...data.villages.map((v) => el('tr', null,
        el('td', { text: v.moo }), el('th', { scope: 'row', text: R.mooName(v.moo) }), el('td', { text: v.forms }),
        el('td', { text: v.pass_items }), el('td', { text: v.fail_items }), el('td', null, bar(v.pass_percent)))));
      const o = data.overall;
      document.querySelector('#summary-table tfoot').replaceChildren(el('tr', null,
        el('th', { scope: 'row', colspan: 2, text: 'รวมทั้งหมด' }), el('td', { text: o.forms }), el('td', { text: o.pass_items }),
        el('td', { text: o.fail_items }), el('td', null, bar(o.pass_percent))));
      // ความกว้างแถบตามร้อยละ (กำหนดผ่าน CSSOM ไม่ใช้ inline style attribute)
      document.querySelectorAll('#summary-table .pct-fill').forEach((f) => { f.style.width = `${Math.max(0, Math.min(100, Number(f.dataset.pct)))}%`; });
    }

    // ------------------------------------------------------------------
    // ส่งออก Excel (.xlsx)
    // ------------------------------------------------------------------
    function villageSummary(items) {
      const rows = T.MOO_LIST.map(([n, name]) => {
        const sub = items.filter((x) => x.moo === n);
        const pass = sub.reduce((s, x) => s + x.pass_count, 0);
        const total = sub.length * 10;
        return [String(n), name, sub.length, pass, total - pass, total ? Math.round((pass / total) * 10000) / 100 : '-'];
      });
      const pass = items.reduce((s, x) => s + x.pass_count, 0);
      const total = items.length * 10;
      rows.push(['รวม', 'รวมทั้งหมด', items.length, pass, total - pass, total ? Math.round((pass / total) * 10000) / 100 : '-']);
      return rows;
    }

    function exportXlsx(items, p) {
      if (!items.length) { toast('ไม่มีแบบประเมินให้ส่งออก', 'info'); return; }
      const filters = [];
      if (p.get('q')) filters.push(`ค้นหา "${p.get('q')}"`);
      if (p.get('moo')) filters.push(`หมู่ที่ ${p.get('moo')} ${R.mooName(p.get('moo'))}`);
      const notes = [T.PROJECT, `ตัวกรอง: ${filters.length ? filters.join(', ') : 'ทั้งหมด'} · จำนวน ${items.length} แบบประเมิน · ส่งออกเมื่อ ${R.thaiDateTime(new Date().toISOString())}`];
      const cols = [
        { header: T.SEQ, width: 10 }, { header: T.DATE_LABEL, width: 16 }, { header: T.OWNER, width: 24 }, { header: T.PHONE, width: 15 },
        { header: T.ADDRESS, width: 26 }, { header: T.PLACE, width: 16 }, { header: T.HOUSE_NO, width: 12 }, { header: T.MOO, width: 22 },
        { header: T.SOI, width: 14 }, { header: T.SOURCES, width: 24 }, { header: T.PHYSICAL, width: 22 }, { header: T.TREATMENT, width: 26 },
        ...CRIT_KEYS.map((k) => ({ header: `ข้อ ${k.slice(1)}. ${critLabel(k)}`, width: 22 })),
        { header: 'ความถี่ในการเปลี่ยนไส้กรอง (ข้อ 10)', width: 18 },
        { header: 'จำนวนข้อที่ผ่าน', width: 10, type: 'int' }, { header: 'จำนวนข้อที่ไม่ผ่าน', width: 10, type: 'int' },
        { header: 'ร้อยละที่ผ่าน', width: 10, type: 'dec' }, { header: 'ร้อยละที่ไม่ผ่าน', width: 10, type: 'dec' },
        { header: T.ADVICE, width: 36 }, { header: T.ASSESSEE, width: 20 }, { header: T.ASSESSOR, width: 20 },
        { header: 'จำนวนรูปถ่าย', width: 9, type: 'int' }, { header: 'ลายเซ็น', width: 18 }, { header: 'บันทึกเมื่อ', width: 20 }, { header: 'แก้ไขล่าสุด', width: 20 },
      ];
      const rows = items.map((r) => [
        r.seq_no, R.thaiDateLong(r.survey_date), r.owner_name, r.phone, r.address,
        labelOf(T.PLACE_OPTIONS, r.place_type) + (r.place_type === 'other' ? ` ${r.place_type_other}` : ''),
        r.house_no, `${r.moo} ${R.mooName(r.moo)}`, r.soi,
        r.water_sources.map((k) => labelOf(T.SOURCE_OPTIONS, k) + (k === 'other' ? ` ${r.water_source_other}` : '')).join(', '),
        r.physical.map((k) => labelOf(T.PHYSICAL_OPTIONS, k)).join(', '),
        labelOf(T.TREATMENT_OPTIONS, r.treatment) + (r.treatment === 'yes' ? ` ${r.treatment_method}` : ''),
        ...CRIT_KEYS.map((k) => (r.criteria[k] === 'pass' ? T.PASS : T.FAIL)),
        r.c10_frequency, r.pass_count, r.fail_count, r.pass_count * 10, r.fail_count * 10,
        r.advice, r.assessee_name, r.assessor_name, r.photo_ids.length,
        [r.has_assessee_signature ? `มี (${T.ASSESSEE})` : '', r.has_assessor_signature ? `มี (${T.ASSESSOR})` : ''].filter(Boolean).join(', ') || 'ไม่มี',
        R.thaiDateTime(r.created_at), R.thaiDateTime(r.updated_at),
      ]);
      const blob = window.XLSX_LITE.workbook([
        { name: 'ผลประเมิน', title: T.TITLE, notes, columns: cols, rows },
        {
          name: 'สรุปรายหมู่บ้าน', title: `สรุปรายหมู่บ้าน — ${T.TITLE}`,
          notes: ['ร้อยละที่ผ่าน = จำนวนข้อที่ผ่านทั้งหมด ÷ (จำนวนแบบประเมิน × 10) × 100', `ตัวกรอง: ${filters.length ? filters.join(', ') : 'ทั้งหมด'}`],
          columns: [{ header: T.MOO, width: 8 }, { header: 'หมู่บ้าน', width: 24 }, { header: 'จำนวนแบบประเมิน', width: 14, type: 'int' },
            { header: 'จำนวนข้อที่ผ่าน', width: 14, type: 'int' }, { header: 'จำนวนข้อที่ไม่ผ่าน', width: 14, type: 'int' }, { header: 'ร้อยละที่ผ่าน', width: 12, type: 'dec' }],
          rows: villageSummary(items),
        },
      ]);
      const a = el('a', { href: URL.createObjectURL(blob), download: `survey-results-${todayTH()}.xlsx` });
      document.body.append(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
      toast(`ส่งออก Excel ${items.length.toLocaleString('th-TH')} แบบประเมิน`, 'success');
    }

    // ------------------------------------------------------------------
    // ดูผลประเมิน / PDF / พิมพ์
    // ------------------------------------------------------------------
    let reportPages = [];
    const viewport = document.getElementById('report-viewport');
    const scaleBox = document.getElementById('report-scale');
    const pagesBox = document.getElementById('report-pages');

    function fitScale() {
      if (!pagesBox.firstElementChild) return;
      const pageW = pagesBox.firstElementChild.offsetWidth;
      const s = Math.min(1, (viewport.clientWidth - 4) / pageW);
      scaleBox.style.transform = s < 1 ? `scale(${s})` : '';
      viewport.style.height = `${Math.ceil(pagesBox.offsetHeight * s) + 8}px`;
      scaleBox.dataset.scale = String(s);
    }
    window.addEventListener('resize', () => { if (state.route && state.route.sub === 'view') fitScale(); });

    async function openReport(id) {
      const status = document.getElementById('report-status');
      status.textContent = 'กำลังโหลดรายงาน…';
      pagesBox.replaceChildren();
      reportPages = [];
      try {
        const { item } = await api(`/api/surveys/${id}`);
        S.current = item;
        scaleBox.style.transform = '';
        reportPages = await R.render(item, pagesBox);
        fitScale();
        status.textContent = `ลำดับที่ ${item.seq_no} · ${reportPages.length} หน้า A4`;
        document.title = `ผลประเมินลำดับที่ ${item.seq_no} · ${T.APP_NAME}`;
      } catch (err) {
        status.textContent = '';
        pagesBox.replaceChildren(el('p', { class: 'form-error', text: `โหลดรายงานไม่สำเร็จ: ${err.message}` }));
      }
    }

    document.getElementById('report-print').addEventListener('click', () => {
      if (!reportPages.length) return;
      window.print();
    });
    document.getElementById('report-edit').addEventListener('click', () => { if (S.current) location.hash = `#survey/edit/${S.current.id}`; });
    document.getElementById('report-pdf').addEventListener('click', async (e) => {
      if (!reportPages.length || !S.current) return;
      const btn = e.currentTarget;
      const status = document.getElementById('report-status');
      btn.disabled = true;
      const prev = scaleBox.style.transform;
      scaleBox.style.transform = '';
      try {
        const safe = String(S.current.seq_no).replace(/[^0-9A-Za-z_-]/g, '_');
        await R.downloadPdf(reportPages, `survey-${safe}-${S.current.survey_date}.pdf`, (i, n) => { status.textContent = `กำลังสร้าง PDF หน้า ${i}/${n}…`; });
        status.textContent = 'ดาวน์โหลด PDF แล้ว';
        toast('ดาวน์โหลด PDF แล้ว', 'success');
      } catch (err) {
        status.textContent = '';
        toast(`สร้าง PDF ไม่สำเร็จ: ${err.message}`, 'error');
      } finally {
        scaleBox.style.transform = prev;
        btn.disabled = false;
      }
    });

    // ------------------------------------------------------------------
    // เส้นทางย่อย
    // ------------------------------------------------------------------
    buildForm();
    resetForm();

    return {
      async show(sub, id) {
        document.querySelectorAll('#view-survey .subtab').forEach((t) => {
          const on = t.dataset.sub === (sub === 'edit' ? 'new' : sub);
          if (on) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
        });
        const views = { new: 'survey-form-view', edit: 'survey-form-view', history: 'survey-history-view', summary: 'survey-summary-view', view: 'survey-report-view' };
        document.querySelectorAll('#view-survey .sub-view').forEach((v) => { v.hidden = v.id !== views[sub]; });
        if (sub === 'new') {
          if (S.editId) resetForm();
          sigAssessee.resize(); sigAssessor.resize();
        }
        if (sub === 'edit') { await openEdit(id); sigAssessee.resize(); sigAssessor.resize(); }
        if (sub === 'history') loadHistory();
        if (sub === 'summary') loadSummary();
        if (sub === 'view') openReport(id);
      },
      loadSummary,
      reset() { resetForm(); S.list = []; document.getElementById('survey-list').replaceChildren(); },
    };
  };
})();
