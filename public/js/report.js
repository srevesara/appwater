/* รายงานผลการประเมิน A4 แนวตั้ง — จัดหน้าเองทีละบล็อก (ข้อความยาวตัดขึ้นหน้าถัดไป)
   ใช้หน้าเดียวกันทั้งการแสดงผลบนจอ การพิมพ์ (window.print) และไฟล์ PDF (html2canvas + jsPDF) */
(function () {
  'use strict';
  const T = window.SURVEY_TEXT;
  const { el, photoUrl, latLngToUtm } = window.CWT_WIDGETS;
  const TH_MONTHS_FULL = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
  const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

  function dateParts(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
    if (!m) return null;
    return { d: +m[3], month: TH_MONTHS_FULL[+m[2] - 1], short: TH_MONTHS[+m[2] - 1], be: +m[1] + 543 };
  }
  function thaiDateLong(iso) { const p = dateParts(iso); return p ? `${p.d} ${p.month} พ.ศ. ${p.be}` : '-'; }
  function thaiDate(iso) { const p = dateParts(iso); return p ? `${p.d} ${p.short} ${p.be}` : '-'; }
  function thaiDateTime(ts) {
    if (!ts) return '-';
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return ts;
    const t = new Date(d.getTime() + 7 * 3600 * 1000).toISOString();
    return `${thaiDate(t.slice(0, 10))} ${t.slice(11, 16)} น.`;
  }
  function mooName(n) { const m = T.MOO_LIST.find((x) => x[0] === Number(n)); return m ? m[1] : ''; }
  function pct(n) { return (Math.round(n * 100) / 100).toFixed(2); }

  const SVG_NS = 'http://www.w3.org/2000/svg';
  /** ช่องสี่เหลี่ยม (☐ / ☑) วาดด้วย SVG เพื่อให้แสดงเหมือนกันทุกเครื่องและใน PDF */
  function box(checked) {
    const s = document.createElementNS(SVG_NS, 'svg');
    s.setAttribute('viewBox', '0 0 16 16');
    s.setAttribute('class', 'rbox');
    s.setAttribute('aria-hidden', 'true');
    const r = document.createElementNS(SVG_NS, 'rect');
    r.setAttribute('x', '1'); r.setAttribute('y', '1'); r.setAttribute('width', '14'); r.setAttribute('height', '14');
    r.setAttribute('fill', 'none'); r.setAttribute('stroke', '#111'); r.setAttribute('stroke-width', '1.3');
    s.append(r);
    if (checked) {
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', 'M3.5 8.5 L6.8 11.8 L12.8 4');
      p.setAttribute('fill', 'none'); p.setAttribute('stroke', '#0b3a8f'); p.setAttribute('stroke-width', '2.2');
      p.setAttribute('stroke-linecap', 'round'); p.setAttribute('stroke-linejoin', 'round');
      s.append(p);
    }
    return s;
  }
  function tick() {
    const s = document.createElementNS(SVG_NS, 'svg');
    s.setAttribute('viewBox', '0 0 16 16');
    s.setAttribute('class', 'rtick');
    s.setAttribute('role', 'img');
    s.setAttribute('aria-label', '✓');
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', 'M2.5 8.5 L6.3 12.3 L13.5 3.5');
    p.setAttribute('fill', 'none'); p.setAttribute('stroke', '#0b3a8f'); p.setAttribute('stroke-width', '2.4');
    p.setAttribute('stroke-linecap', 'round'); p.setAttribute('stroke-linejoin', 'round');
    s.append(p);
    return s;
  }
  function opt(checked, label, fill) {
    return el('span', { class: 'ropt' + (checked ? ' on' : '') }, box(checked), ' ', label,
      fill !== undefined ? el('span', { class: 'rfill', text: fill || '' }) : null);
  }
  function fillLine(v) { return el('span', { class: 'rfill', text: v || '' }); }

  // ------------------------------------------------------------------
  // สร้างบล็อกเนื้อหารายงาน
  // ------------------------------------------------------------------
  function buildBlocks(rec) {
    const B = []; // { el, keepWithNext?, split?: 'text', critRow?: true }
    const add = (node, o = {}) => B.push({ el: node, ...o });
    const dp = dateParts(rec.survey_date) || { d: '', month: '', be: '' };

    add(el('div', { class: 'r-head' },
      el('div', { class: 'r-org' }, el('div', { class: 'r-org-1', text: T.ORG_DIVISION }), el('div', { class: 'r-org-2', text: T.ORG_NAME })),
      el('div', { class: 'r-seq' }, `${T.SEQ} `, fillLine(rec.seq_no))));
    add(el('h1', { class: 'r-title', text: T.TITLE }));
    add(el('p', { class: 'r-project', text: T.PROJECT }));
    add(el('p', { class: 'r-date' }, `${T.DATE_LABEL} `, fillLine(String(dp.d)), ` ${T.DATE_MONTH} `, fillLine(dp.month), ` ${T.DATE_YEAR} `, fillLine(String(dp.be))));

    add(el('h2', { class: 'r-h2', text: T.BASIC }), { keepWithNext: true });
    add(el('div', { class: 'r-line' }, `${T.OWNER} `, fillLine(rec.owner_name)));
    add(el('div', { class: 'r-line' }, `${T.PHONE} `, fillLine(rec.phone)));
    add(el('div', { class: 'r-line' }, `${T.ADDRESS} `, fillLine(rec.address)));
    add(el('div', { class: 'r-line r-opts' }, el('span', { class: 'r-lbl', text: T.PLACE }),
      T.PLACE_OPTIONS.map(([k, label]) => opt(rec.place_type === k, label, k === 'other' ? (rec.place_type === 'other' ? rec.place_type_other : '') : undefined))));
    add(el('div', { class: 'r-line' }, `${T.HOUSE_NO} `, fillLine(rec.house_no), `  ${T.MOO} `, fillLine(`${rec.moo} ${mooName(rec.moo)}`), `  ${T.SOI} `, fillLine(rec.soi)));
    // ตามแบบฟอร์มกระดาษ: "ระบุพิกัด X = … Y = …" (UTM โซน 47N) + รหัสตู้ในทะเบียน
    const hasXY = rec.lat !== null && rec.lat !== undefined;
    const u = hasXY ? latLngToUtm(rec.lat, rec.lng) : null;
    add(el('div', { class: 'r-line' }, 'รหัสตู้ ', fillLine(rec.kiosk_code || ''), '  ระบุพิกัด X = ', fillLine(u ? String(Math.round(u.x)) : ''),
      ' Y = ', fillLine(u ? String(Math.round(u.y)) : ''),
      hasXY ? el('span', { class: 'r-coord-note', text: ` (UTM 47N · ${Number(rec.lat).toFixed(5)}, ${Number(rec.lng).toFixed(5)})` }) : null));
    add(el('p', { class: 'r-instr' }, el('strong', { text: T.INSTRUCTION_LABEL }), ' ' + T.INSTRUCTION));

    add(el('h3', { class: 'r-h3', text: T.SOURCES }), { keepWithNext: true });
    add(el('div', { class: 'r-opts r-indent' }, T.SOURCE_OPTIONS.map(([k, label]) =>
      opt(rec.water_sources.includes(k), label, k === 'other' ? (rec.water_sources.includes('other') ? rec.water_source_other : '') : undefined))));
    add(el('h3', { class: 'r-h3', text: T.PHYSICAL }), { keepWithNext: true });
    add(el('div', { class: 'r-opts r-indent' }, T.PHYSICAL_OPTIONS.map(([k, label]) => opt(rec.physical.includes(k), label))));
    add(el('h3', { class: 'r-h3', text: T.TREATMENT }), { keepWithNext: true });
    add(el('div', { class: 'r-opts r-indent' }, T.TREATMENT_OPTIONS.map(([k, label]) =>
      opt(rec.treatment === k, label, k === 'yes' ? (rec.treatment === 'yes' ? rec.treatment_method : '') : undefined))));

    add(el('h2', { class: 'r-h2', text: T.CRITERIA_HEADING }), { keepWithNext: true });
    add(el('p', { class: 'r-caption', text: T.RESULT_CAPTION }), { keepWithNext: true });
    const critHead = () => el('div', { class: 'r-crit r-crit-head' },
      el('div', { class: 'rc-no', text: 'ข้อ' }), el('div', { class: 'rc-text', text: 'รายการ' }),
      el('div', { class: 'rc-res', text: T.PASS }), el('div', { class: 'rc-res', text: T.FAIL }));
    add(critHead(), { keepWithNext: true, critHeadFactory: critHead });
    let n = 0;
    for (const g of T.CRITERIA_GROUPS) {
      add(el('div', { class: 'r-crit r-crit-group', text: g.title }), { keepWithNext: true, critRow: true });
      for (const it of g.items) {
        n++;
        const v = rec.criteria[it[0]];
        const text = it[0] === 'c10'
          ? el('div', { class: 'rc-text' }, it[1], fillLine(rec.c10_frequency), it[2])
          : el('div', { class: 'rc-text', text: it[1] });
        add(el('div', { class: 'r-crit' }, el('div', { class: 'rc-no', text: `${n}.` }), text,
          el('div', { class: 'rc-res' }, v === 'pass' ? tick() : ''), el('div', { class: 'rc-res' }, v === 'fail' ? tick() : '')), { critRow: true });
      }
    }
    const passN = rec.pass_count, failN = rec.fail_count;
    add(el('div', { class: 'r-summary' },
      el('strong', { text: 'สรุปผลการประเมิน: ' }),
      `ผ่าน ${passN} ข้อ (ร้อยละ ${pct(passN * 10)}) · ไม่ผ่าน ${failN} ข้อ (ร้อยละ ${pct(failN * 10)}) จากทั้งหมด 10 ข้อ`));

    add(el('h2', { class: 'r-h2', text: T.ADVICE }), { keepWithNext: true });
    const advice = (rec.advice || '').split(/\r?\n/);
    if (!rec.advice || !rec.advice.trim()) {
      add(el('p', { class: 'r-dots' })); add(el('p', { class: 'r-dots' }));
    } else {
      for (const para of advice) add(el('p', { class: 'r-para', text: para || ' ' }), { split: 'text' });
    }

    const photos = rec.photo_ids || [];
    if (photos.length) {
      add(el('h2', { class: 'r-h2', text: `รูปถ่ายตู้น้ำ (${photos.length} รูป)` }), { keepWithNext: true });
      for (let i = 0; i < photos.length; i += 2) {
        add(el('div', { class: 'r-photos' }, photos.slice(i, i + 2).map((id, j) =>
          el('figure', { class: 'r-photo' }, el('div', { class: 'r-photo-box' }, el('img', { src: photoUrl(id), alt: `รูปถ่ายที่ ${i + j + 1}` })), el('figcaption', { text: `รูปที่ ${i + j + 1}` })))));
      }
    }

    const sig = (data, name, role) => el('div', { class: 'r-sig' },
      el('div', { class: 'r-sig-line' }, el('span', { text: T.SIGN }),
        el('span', { class: 'r-sig-box' }, data ? el('img', { src: data, alt: `ลายเซ็น${role}` }) : ''),
        el('span', { text: role })),
      el('div', { class: 'r-sig-name', text: `( ${name || ' '.repeat(30)} )` }));
    // ช่องลงชื่อ 4 ช่องตามแบบฟอร์มกระดาษ: ผู้รับการประเมิน + ผู้ประเมิน 3 คน
    add(el('div', { class: 'r-sigs' },
      sig(rec.assessee_signature, rec.assessee_name, T.ASSESSEE), sig(rec.assessor_signature, rec.assessor_name, T.ASSESSOR),
      sig(rec.assessor2_signature, rec.assessor2_name, T.ASSESSOR), sig(rec.assessor3_signature, rec.assessor3_name, T.ASSESSOR)));
    return B;
  }

  // ------------------------------------------------------------------
  // จัดหน้า A4
  // ------------------------------------------------------------------
  function newPage(rec) {
    const content = el('div', { class: 'a4-content' });
    const footer = el('div', { class: 'a4-footer' },
      el('span', { text: `${T.ORG_DIVISION} ${T.ORG_NAME}` }),
      el('span', { class: 'a4-pageno' }));
    const page = el('section', { class: 'a4-page', 'aria-label': 'หน้ารายงาน' }, el('div', { class: 'a4-inner' }, content, footer));
    page.content = content;
    page.dataset.seq = rec.seq_no;
    return page;
  }

  const overflows = (c) => c.scrollHeight > c.clientHeight + 1;
  const COMBINING = /[ัิ-ฺ็-๎]/;

  /** ตัดย่อหน้าให้พอดีพื้นที่ที่เหลือ คืน [ส่วนที่ใส่ได้, ส่วนที่เหลือ] (หรือ null ถ้าใส่ไม่ได้เลย) */
  function splitText(content, node) {
    const full = node.textContent;
    node.textContent = '';
    content.append(node);
    let lo = 0, hi = full.length, best = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      node.textContent = full.slice(0, mid);
      if (overflows(content)) hi = mid - 1; else { best = mid; lo = mid + 1; }
    }
    // ตัดที่ช่องว่างใกล้ที่สุดถ้ามี และไม่ให้สระ/วรรณยุกต์ขึ้นต้นบรรทัดใหม่
    let cut = best;
    const sp = full.lastIndexOf(' ', best);
    if (sp > best * 0.6) cut = sp + 1;
    while (cut > 0 && cut < full.length && COMBINING.test(full[cut])) cut--;
    if (cut <= 0) { node.remove(); return null; }
    node.textContent = full.slice(0, cut);
    return full.slice(cut);
  }

  async function waitImages(root) {
    const imgs = Array.from(root.querySelectorAll('img'));
    await Promise.all(imgs.map((img) => (img.complete ? Promise.resolve() : new Promise((r) => { img.onload = img.onerror = r; }))));
  }

  function buildBlocksWithFlags(rec) {
    const b = buildBlocks(rec);
    b.forEach((x) => { if (x.keepWithNext) x.el._keepWithNext = true; });
    return b;
  }

  /** สร้างหน้า A4 ทั้งหมดใน container (ต้องอยู่ใน DOM และไม่ถูกย่อขนาด เพื่อวัดความสูงได้ถูกต้อง) */
  function render(rec, container) {
    return paginateImpl(rec, container, buildBlocksWithFlags);
  }

  async function paginateImpl(rec, container, builder) {
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    container.replaceChildren();
    const blocks = builder(rec);
    let page = newPage(rec);
    container.append(page);
    let critHeadFactory = null;
    const startNewPage = () => { page = newPage(rec); container.append(page); };
    for (const b of blocks) {
      if (b.critHeadFactory) critHeadFactory = b.critHeadFactory;
      page.content.append(b.el);
      if (!overflows(page.content)) continue;
      b.el.remove();
      if (b.split === 'text') {
        let rest = splitText(page.content, b.el);
        if (rest === null) {
          startNewPage();
          page.content.append(b.el);
          if (!overflows(page.content)) continue;
          b.el.remove();
          rest = splitText(page.content, b.el);
        }
        while (rest) {
          startNewPage();
          const next = el(b.el.tagName.toLowerCase(), { class: b.el.className });
          next.textContent = rest;
          page.content.append(next);
          if (!overflows(page.content)) break;
          next.remove();
          rest = splitText(page.content, next);
          if (rest === null) { page.content.append(next); break; }
        }
        continue;
      }
      const carry = [];
      while (page.content.lastElementChild && page.content.lastElementChild._keepWithNext) {
        const last = page.content.lastElementChild;
        carry.unshift(last);
        last.remove();
      }
      if (!page.content.childElementCount) {
        // หน้านี้มีแต่หัวข้อ — วางต่อในหน้าเดิม (ปล่อยให้ล้นเล็กน้อยดีกว่าวนไม่จบ)
        carry.forEach((c) => page.content.append(c));
        page.content.append(b.el);
        continue;
      }
      startNewPage();
      if (b.critRow && critHeadFactory && !carry.some((c) => c.classList.contains('r-crit-head'))) {
        const h = critHeadFactory();
        h.classList.add('r-continued');
        h._keepWithNext = true;
        page.content.append(h);
      }
      carry.forEach((c) => page.content.append(c));
      page.content.append(b.el);
    }
    const pages = Array.from(container.querySelectorAll('.a4-page'));
    pages.forEach((p, i) => { p.querySelector('.a4-pageno').textContent = `หน้า ${i + 1}/${pages.length}`; });
    await waitImages(container);
    return pages;
  }

  /** ดาวน์โหลด PDF: วาดแต่ละหน้า A4 เป็นภาพความละเอียดสูง (ฟอนต์ไทยแสดงถูกต้องเหมือนบนจอ) */
  async function downloadPdf(pages, filename, onProgress) {
    if (!window.jspdf || !window.html2canvas) throw new Error('ไม่พบไลบรารีสร้าง PDF');
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
    doc.setProperties({ title: T.TITLE, subject: T.PROJECT, author: `${T.ORG_DIVISION} ${T.ORG_NAME}`, creator: T.APP_NAME });
    for (let i = 0; i < pages.length; i++) {
      if (onProgress) onProgress(i + 1, pages.length);
      const canvas = await window.html2canvas(pages[i], {
        scale: 2.5, backgroundColor: '#ffffff', logging: false, useCORS: false,
        windowWidth: pages[i].scrollWidth, windowHeight: pages[i].scrollHeight,
      });
      if (i > 0) doc.addPage('a4', 'portrait');
      doc.addImage(canvas.toDataURL('image/jpeg', 0.9), 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
    }
    doc.save(filename);
  }

  window.CWT_REPORT = { render, downloadPdf, thaiDate, thaiDateLong, thaiDateTime, mooName, pct };
})();
