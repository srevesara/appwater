/* ส่วนประกอบหน้าเว็บที่ใช้ซ้ำ: กรอบลายเซ็น, ตัวเลือกรูปถ่าย, แผนที่ปักหมุด + GPS */
(function () {
  'use strict';

  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === null || v === undefined || v === false) continue;
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
        else node.setAttribute(k, v === true ? '' : String(v));
      }
    }
    for (const c of children.flat()) {
      if (c === null || c === undefined || c === false) continue;
      node.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return node;
  }

  /** ที่อยู่รูปถ่าย (โหมดทดลองใช้แทนที่ได้ผ่าน window.CWT_PHOTO_URL) */
  function photoUrl(id) {
    return window.CWT_PHOTO_URL ? window.CWT_PHOTO_URL(id) : `/api/photos/${id}`;
  }

  function newClientId() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  }

  // ------------------------------------------------------------------
  // กรอบลายเซ็น: วาดด้วยนิ้ว ปากกา หรือเมาส์ (Pointer Events)
  // เก็บเส้นเป็นพิกัดสัมพัทธ์ เพื่อวาดใหม่ได้เมื่อขนาดจอเปลี่ยน
  // ------------------------------------------------------------------
  function SignaturePad(canvas, { onChange } = {}) {
    const ctx = canvas.getContext('2d');
    let strokes = [];
    let current = null;
    let baseImage = null; // ลายเซ็นเดิมที่โหลดมาตอนแก้ไข
    let dirty = false;

    function resize() {
      const rect = canvas.getBoundingClientRect();
      if (!rect.width) return;
      const dpr = Math.max(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      redraw();
    }

    function redraw() {
      const w = canvas.width, h = canvas.height;
      ctx.clearRect(0, 0, w, h);
      if (baseImage) {
        const s = Math.min(w / baseImage.width, h / baseImage.height);
        const dw = baseImage.width * s, dh = baseImage.height * s;
        ctx.drawImage(baseImage, (w - dw) / 2, (h - dh) / 2, dw, dh);
      }
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#0b1f4d';
      ctx.lineWidth = Math.max(2, w / 260);
      for (const s of strokes) drawStroke(s);
    }

    function drawStroke(s) {
      const w = canvas.width, h = canvas.height;
      ctx.beginPath();
      s.forEach((p, i) => (i ? ctx.lineTo(p[0] * w, p[1] * h) : ctx.moveTo(p[0] * w, p[1] * h)));
      if (s.length === 1) ctx.lineTo(s[0][0] * w + 0.5, s[0][1] * h + 0.5);
      ctx.stroke();
    }

    function point(e) {
      const r = canvas.getBoundingClientRect();
      return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
    }

    canvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      try { canvas.setPointerCapture(e.pointerId); } catch { /* บางเบราว์เซอร์ไม่รองรับ */ }
      current = [point(e)];
      strokes.push(current);
      redraw();
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!current) return;
      e.preventDefault();
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      for (const ev of evs) current.push(point(ev));
      redraw();
    });
    const end = () => {
      if (!current) return;
      current = null;
      dirty = true;
      if (onChange) onChange();
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    new ResizeObserver(() => resize()).observe(canvas);

    return {
      clear() { strokes = []; baseImage = null; dirty = true; redraw(); if (onChange) onChange(); },
      isEmpty() { return !strokes.length && !baseImage; },
      /** คืน PNG data URL (null ถ้าว่าง) */
      toDataURL() {
        if (!strokes.length && !baseImage) return null;
        if (!strokes.length && baseImage && !dirty) return baseImage.src;
        // ส่งออกที่ความกว้างคงที่ 900px เพื่อให้ขนาดไฟล์คงที่
        const out = document.createElement('canvas');
        const ratio = canvas.height / canvas.width || 0.32;
        out.width = 900;
        out.height = Math.round(900 * ratio);
        const o = out.getContext('2d');
        if (baseImage) {
          const s = Math.min(out.width / baseImage.width, out.height / baseImage.height);
          o.drawImage(baseImage, (out.width - baseImage.width * s) / 2, (out.height - baseImage.height * s) / 2, baseImage.width * s, baseImage.height * s);
        }
        o.lineCap = 'round'; o.lineJoin = 'round'; o.strokeStyle = '#0b1f4d'; o.lineWidth = 3.5;
        for (const s of strokes) {
          o.beginPath();
          s.forEach((p, i) => (i ? o.lineTo(p[0] * out.width, p[1] * out.height) : o.moveTo(p[0] * out.width, p[1] * out.height)));
          if (s.length === 1) o.lineTo(s[0][0] * out.width + 0.5, s[0][1] * out.height + 0.5);
          o.stroke();
        }
        return out.toDataURL('image/png');
      },
      load(dataUrl) {
        strokes = [];
        dirty = false;
        if (!dataUrl) { baseImage = null; redraw(); if (onChange) onChange(); return Promise.resolve(); }
        return new Promise((resolve) => {
          const img = new Image();
          img.onload = () => { baseImage = img; redraw(); if (onChange) onChange(); resolve(); };
          img.onerror = () => resolve();
          img.src = dataUrl;
        });
      },
      resize,
    };
  }

  // ------------------------------------------------------------------
  // ตัวเลือกรูปถ่าย: ถ่ายจากกล้อง / เลือกจากเครื่อง → ย่อรูป → แสดงตัวอย่าง → อัปโหลดเมื่อบันทึก
  // ------------------------------------------------------------------
  const MAX_PHOTOS = 6;

  async function shrink(file) {
    // ย่อด้านยาวไม่เกิน 1600px และแปลงเป็น JPEG (ลบข้อมูล EXIF เช่นพิกัด GPS ในรูปไปด้วย)
    let src;
    try {
      src = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      src = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('อ่านไฟล์รูปไม่ได้'));
        img.src = URL.createObjectURL(file);
      });
    }
    const w0 = src.width, h0 = src.height;
    const s = Math.min(1, 1600 / Math.max(w0, h0));
    const c = document.createElement('canvas');
    c.width = Math.round(w0 * s);
    c.height = Math.round(h0 * s);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(src, 0, 0, c.width, c.height);
    if (src.close) src.close();
    return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('แปลงรูปไม่สำเร็จ'))), 'image/jpeg', 0.82));
  }

  function PhotoPicker(root, { onError } = {}) {
    let items = []; // { id?, clientId, blob?, url }
    const list = el('div', { class: 'photo-list', role: 'list' });
    const cam = el('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'visually-hidden', tabindex: '-1', 'aria-hidden': 'true' });
    const pick = el('input', { type: 'file', accept: 'image/*', multiple: true, class: 'visually-hidden', tabindex: '-1', 'aria-hidden': 'true' });
    const count = el('span', { class: 'muted small' });
    const btnCam = el('button', { type: 'button', class: 'btn btn-secondary btn-sm', onclick: () => cam.click() }, '📷 ถ่ายรูป');
    const btnPick = el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => pick.click() }, '🖼 เลือกจากเครื่อง');
    root.replaceChildren(el('div', { class: 'photo-buttons' }, btnCam, btnPick, count), cam, pick, list);

    async function addFiles(files) {
      for (const f of Array.from(files)) {
        if (items.length >= MAX_PHOTOS) { if (onError) onError(`แนบรูปได้ไม่เกิน ${MAX_PHOTOS} รูป`); break; }
        if (!/^image\//.test(f.type)) { if (onError) onError(`ไฟล์ ${f.name} ไม่ใช่รูปภาพ`); continue; }
        try {
          const blob = await shrink(f);
          items.push({ clientId: newClientId(), blob, url: URL.createObjectURL(blob) });
        } catch (e) {
          if (onError) onError(e.message);
        }
      }
      render();
    }
    cam.addEventListener('change', () => { addFiles(cam.files); cam.value = ''; });
    pick.addEventListener('change', () => { addFiles(pick.files); pick.value = ''; });

    function render() {
      count.textContent = `${items.length}/${MAX_PHOTOS} รูป`;
      btnCam.disabled = btnPick.disabled = items.length >= MAX_PHOTOS;
      list.replaceChildren(...items.map((it, i) => el('figure', { class: 'photo-item', role: 'listitem' },
        el('img', { src: it.url, alt: `รูปถ่ายที่ ${i + 1}`, loading: 'lazy' }),
        el('figcaption', null,
          el('span', { class: 'small', text: it.id ? 'บันทึกแล้ว' : 'ยังไม่อัปโหลด' }),
          el('button', { type: 'button', class: 'btn btn-danger btn-xs', 'aria-label': `เอารูปที่ ${i + 1} ออก`, onclick: () => remove(i) }, 'เอาออก')))));
    }

    function remove(i) {
      const [it] = items.splice(i, 1);
      if (it && it.blob) URL.revokeObjectURL(it.url);
      render();
    }

    render();
    return {
      /** อัปโหลดรูปที่ยังไม่อัปโหลด (client_id เดิมทุกครั้ง จึงลองใหม่ได้ไม่ซ้ำ) แล้วคืนรายการ id */
      async upload() {
        for (const it of items) {
          if (it.id) continue;
          let res;
          try {
            res = await fetch(`/api/photos?client_id=${encodeURIComponent(it.clientId)}`, {
              method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'image/jpeg' }, body: it.blob,
            });
          } catch {
            throw new Error('อัปโหลดรูปไม่สำเร็จ: เชื่อมต่อเซิร์ฟเวอร์ไม่ได้');
          }
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw Object.assign(new Error(`อัปโหลดรูปไม่สำเร็จ: ${data.error || res.status}`), { status: res.status });
          it.id = data.photo.id;
        }
        render();
        return items.map((it) => it.id);
      },
      setExisting(ids) {
        items.forEach((it) => it.blob && URL.revokeObjectURL(it.url));
        items = (ids || []).map((id) => ({ id, clientId: `existing-${id}`, url: photoUrl(id) }));
        render();
      },
      reset() { this.setExisting([]); },
      get count() { return items.length; },
      get pending() { return items.filter((x) => !x.id).length; },
    };
  }

  // ------------------------------------------------------------------
  // แผนที่ปักหมุด (OpenStreetMap + Leaflet)
  //   จุดสีน้ำเงิน = ตำแหน่งผู้ตรวจจาก GPS, หมุดสีส้ม = พิกัดที่กำลังเลือก, หมุดสีเขียว = ตู้ที่บันทึกแล้ว
  // ------------------------------------------------------------------
  const MAP_CENTER = [7.9935, 98.2995]; // ต.เชิงทะเล อ.ถลาง จ.ภูเก็ต
  const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  const TILE_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">ผู้ร่วมสร้าง OpenStreetMap</a>';

  function pinIcon(color) {
    return L.divIcon({
      className: `pin-icon pin-${color}`,
      html: '<span></span>',
      iconSize: color === 'orange' ? [32, 32] : [26, 26],
      iconAnchor: color === 'orange' ? [16, 38] : [13, 32],
      popupAnchor: [0, -30],
    });
  }

  function tileLayer() {
    return L.tileLayer(TILE_URL, { maxZoom: 19, attribution: TILE_ATTR });
  }

  function fmtCoord(n) { return (Math.round(n * 1e6) / 1e6).toString(); }

  /**
   * root ต้องมี: [data-map], [data-lat], [data-lng], [data-gps], [data-pin-me], [data-fit], [data-clear], [data-gps-status]
   */
  function MapPicker(root, { readOnly = false, onChange = null } = {}) {
    const q = (s) => root.querySelector(s);
    const mapDiv = q('[data-map]');
    const latIn = q('[data-lat]');
    const lngIn = q('[data-lng]');
    const status = q('[data-gps-status]');
    let map = null, kiosk = null, me = null, meAcc = null, myPos = null, saved = null;
    let savedData = [];
    let onSavedClick = null;

    function setStatus(msg, warn) {
      if (!status) return;
      status.textContent = msg;
      status.classList.toggle('warn', !!warn);
    }

    function ensure() {
      if (map || typeof L === 'undefined') return map;
      map = L.map(mapDiv, { center: MAP_CENTER, zoom: 13, keyboard: true });
      map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
      tileLayer().addTo(map);
      saved = L.layerGroup().addTo(map);
      if (!readOnly) {
        map.on('click', (e) => {
          setPin(e.latlng, true);
          setStatus('ปักหมุดแล้ว (ลากหมุดสีส้มเพื่อปรับตำแหน่งได้)', false);
        });
      }
      drawSaved();
      syncFromInputs(true);
      return map;
    }

    function setPin(latlng, write) {
      if (write && latlng && latIn) { latIn.value = fmtCoord(latlng.lat); lngIn.value = fmtCoord(latlng.lng); if (onChange) onChange(); }
      if (!map) return;
      if (!latlng) { if (kiosk) { map.removeLayer(kiosk); kiosk = null; } return; }
      if (!kiosk) {
        kiosk = L.marker(latlng, { icon: pinIcon('orange'), draggable: !readOnly, title: 'พิกัดที่กำลังเลือก', alt: 'พิกัดที่กำลังเลือก', zIndexOffset: 1000 }).addTo(map);
        kiosk.on('dragend', () => {
          const p = kiosk.getLatLng();
          latIn.value = fmtCoord(p.lat); lngIn.value = fmtCoord(p.lng);
          if (onChange) onChange();
        });
      } else kiosk.setLatLng(latlng);
    }

    function syncFromInputs(pan) {
      if (!latIn) return;
      const lat = latIn.value.trim(), lng = lngIn.value.trim();
      if (lat === '' || lng === '' || !Number.isFinite(+lat) || !Number.isFinite(+lng) || Math.abs(+lat) > 90 || Math.abs(+lng) > 180) {
        setPin(null);
        return;
      }
      setPin(L.latLng(+lat, +lng), false);
      if (pan && map) map.setView([+lat, +lng], Math.max(map.getZoom(), 16));
    }

    function drawSaved() {
      if (!saved) return;
      saved.clearLayers();
      for (const k of savedData) {
        if (k.lat === null || k.lat === undefined) continue;
        const content = el('div', { class: 'popup' },
          el('span', { class: 'popup-code', text: `ตู้ ${k.code}` }),
          el('span', { text: k.location }),
          k.note ? el('span', { class: 'small', text: k.note }) : null,
          onSavedClick ? el('button', { type: 'button', class: 'btn btn-primary btn-xs', onclick: () => onSavedClick(k) }, 'ตรวจตู้นี้') : null);
        L.marker([k.lat, k.lng], { icon: pinIcon('green'), title: `ตู้ ${k.code}`, alt: `ตู้ ${k.code}` }).bindPopup(content).addTo(saved);
      }
    }

    if (latIn) {
      [latIn, lngIn].forEach((i) => i.addEventListener('input', () => syncFromInputs(false)));
    }
    const gps = q('[data-gps]');
    const pinMe = q('[data-pin-me]');
    if (gps) gps.addEventListener('click', () => {
      ensure();
      if (!('geolocation' in navigator)) { setStatus('อุปกรณ์นี้ไม่รองรับ GPS — แตะบนแผนที่เพื่อปักหมุดเอง หรือกรอกละติจูด/ลองจิจูด', true); return; }
      if (!window.isSecureContext) { setStatus('เบราว์เซอร์อนุญาต GPS เฉพาะเว็บที่เปิดผ่าน https — แตะบนแผนที่เพื่อปักหมุดเอง', true); return; }
      gps.disabled = true;
      setStatus('กำลังหาตำแหน่งของคุณ… (เบราว์เซอร์อาจถามขออนุญาต)', false);
      navigator.geolocation.getCurrentPosition((pos) => {
        gps.disabled = false;
        const { latitude, longitude, accuracy } = pos.coords;
        myPos = L.latLng(latitude, longitude);
        if (!me) {
          me = L.circleMarker(myPos, { radius: 9, color: '#ffffff', weight: 3, fillColor: '#1a73e8', fillOpacity: 1 }).addTo(map).bindTooltip('ตำแหน่งของฉัน');
          meAcc = L.circle(myPos, { radius: accuracy, color: '#1a73e8', weight: 1, fillColor: '#1a73e8', fillOpacity: 0.12, interactive: false }).addTo(map);
        } else { me.setLatLng(myPos); meAcc.setLatLng(myPos).setRadius(accuracy); }
        map.setView(myPos, Math.max(map.getZoom(), 17));
        if (pinMe) pinMe.disabled = false;
        const acc = Math.round(accuracy);
        setStatus(`แสดงตำแหน่งของคุณแล้ว (จุดสีน้ำเงิน) ความคลาดเคลื่อนประมาณ ±${acc.toLocaleString('th-TH')} เมตร${acc > 50 ? ' — ค่อนข้างสูง ลองออกไปที่โล่งแล้วกดใหม่' : ''}`, acc > 50);
      }, (err) => {
        gps.disabled = false;
        const msgs = {
          1: 'ไม่ได้รับอนุญาตให้ใช้ตำแหน่ง — เปิดสิทธิ์ตำแหน่งให้เว็บนี้ในการตั้งค่าเบราว์เซอร์ (แตะไอคอนแม่กุญแจข้างแถบที่อยู่) แล้วกดใหม่ หรือแตะบนแผนที่เพื่อปักหมุดเอง',
          2: 'หาตำแหน่งไม่ได้ในขณะนี้ — ตรวจสอบว่าเปิด GPS ของเครื่องแล้ว หรือแตะบนแผนที่เพื่อปักหมุดเอง',
          3: 'หาตำแหน่งนานเกินไป — ลองกดใหม่ หรือแตะบนแผนที่เพื่อปักหมุดเอง',
        };
        setStatus(msgs[err.code] || 'ไม่สามารถหาตำแหน่งได้ — แตะบนแผนที่เพื่อปักหมุดเอง', true);
      }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 10000 });
    });
    if (pinMe) pinMe.addEventListener('click', () => {
      if (!myPos) return;
      setPin(myPos, true);
      setStatus('คัดลอกตำแหน่งของฉันเป็นพิกัดตู้แล้ว (หมุดสีส้ม)', false);
    });
    const fit = q('[data-fit]');
    if (fit) fit.addEventListener('click', () => {
      ensure();
      const pts = [];
      if (myPos) pts.push(myPos);
      if (kiosk) pts.push(kiosk.getLatLng());
      if (!pts.length) { setStatus('ยังไม่มีตำแหน่งของฉันหรือหมุดตู้ — กด “แสดงตำแหน่งของฉัน (GPS)” หรือแตะบนแผนที่', true); return; }
      if (pts.length === 1) map.setView(pts[0], 17);
      else map.fitBounds(L.latLngBounds(pts), { padding: [40, 40], maxZoom: 18 });
    });
    const clear = q('[data-clear]');
    if (clear) clear.addEventListener('click', () => {
      setPin(null);
      latIn.value = ''; lngIn.value = '';
      if (onChange) onChange();
      setStatus('ล้างหมุดตู้แล้ว', false);
    });

    return {
      ensure,
      invalidate() { if (map) setTimeout(() => map.invalidateSize(), 50); },
      sync(pan) { syncFromInputs(pan); },
      reset() { setPin(null); setStatus('', false); },
      setSaved(list, onClick) { savedData = list || []; if (onClick !== undefined) onSavedClick = onClick; drawSaved(); },
      fitSaved() {
        ensure();
        const pts = savedData.filter((k) => k.lat !== null && k.lat !== undefined).map((k) => [k.lat, k.lng]);
        if (pts.length === 1) map.setView(pts[0], 16);
        else if (pts.length > 1) map.fitBounds(L.latLngBounds(pts), { padding: [30, 30], maxZoom: 17 });
      },
      get map() { return map; },
    };
  }

  /** แผนที่ขนาดเล็กแบบดูอย่างเดียว */
  function MiniMap(div, lat, lng, title, sub) {
    if (typeof L === 'undefined') return;
    const m = L.map(div, { center: [lat, lng], zoom: 17, scrollWheelZoom: false });
    tileLayer().addTo(m);
    L.marker([lat, lng], { icon: pinIcon('green'), title })
      .bindPopup(el('div', null, el('span', { class: 'popup-code', text: title }), el('span', { text: sub || '' })))
      .addTo(m);
  }

  // ------------------------------------------------------------------
  // แปลงพิกัด UTM (WGS84) ⇄ ละติจูด/ลองจิจูด — แบบฟอร์มกระดาษระบุพิกัดเป็น X/Y (ภูเก็ตอยู่โซน 47N)
  // ------------------------------------------------------------------
  const WGS = { a: 6378137, f: 1 / 298.257223563, k0: 0.9996 };
  WGS.e2 = WGS.f * (2 - WGS.f);
  WGS.ep2 = WGS.e2 / (1 - WGS.e2);
  const rad = (d) => (d * Math.PI) / 180;
  const deg = (r) => (r * 180) / Math.PI;

  function latLngToUtm(lat, lng, zone = 47) {
    const { a, k0, e2, ep2 } = WGS;
    const phi = rad(lat), lam = rad(lng), lam0 = rad((zone - 1) * 6 - 180 + 3);
    const N = a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
    const T = Math.tan(phi) ** 2, C = ep2 * Math.cos(phi) ** 2, A = Math.cos(phi) * (lam - lam0);
    const M = a * ((1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256) * phi
      - (3 * e2 / 8 + 3 * e2 ** 2 / 32 + 45 * e2 ** 3 / 1024) * Math.sin(2 * phi)
      + (15 * e2 ** 2 / 256 + 45 * e2 ** 3 / 1024) * Math.sin(4 * phi)
      - (35 * e2 ** 3 / 3072) * Math.sin(6 * phi));
    const x = k0 * N * (A + (1 - T + C) * A ** 3 / 6 + (5 - 18 * T + T ** 2 + 72 * C - 58 * ep2) * A ** 5 / 120) + 500000;
    let y = k0 * (M + N * Math.tan(phi) * (A ** 2 / 2 + (5 - T + 9 * C + 4 * C ** 2) * A ** 4 / 24
      + (61 - 58 * T + T ** 2 + 600 * C - 330 * ep2) * A ** 6 / 720));
    if (lat < 0) y += 10000000;
    return { x, y, zone };
  }

  function utmToLatLng(x, y, zone = 47) {
    const { a, k0, e2, ep2 } = WGS;
    const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
    const mu = (y / k0) / (a * (1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256));
    const p1 = mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu) + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu)
      + (151 * e1 ** 3 / 96) * Math.sin(6 * mu) + (1097 * e1 ** 4 / 512) * Math.sin(8 * mu);
    const N1 = a / Math.sqrt(1 - e2 * Math.sin(p1) ** 2);
    const T1 = Math.tan(p1) ** 2, C1 = ep2 * Math.cos(p1) ** 2;
    const R1 = a * (1 - e2) / (1 - e2 * Math.sin(p1) ** 2) ** 1.5;
    const D = (x - 500000) / (N1 * k0);
    const lat = p1 - (N1 * Math.tan(p1) / R1) * (D ** 2 / 2 - (5 + 3 * T1 + 10 * C1 - 4 * C1 ** 2 - 9 * ep2) * D ** 4 / 24
      + (61 + 90 * T1 + 298 * C1 + 45 * T1 ** 2 - 252 * ep2 - 3 * C1 ** 2) * D ** 6 / 720);
    const lng = rad((zone - 1) * 6 - 180 + 3) + (D - (1 + 2 * T1 + C1) * D ** 3 / 6
      + (5 - 2 * C1 + 28 * T1 - 3 * C1 ** 2 + 8 * ep2 + 24 * T1 ** 2) * D ** 5 / 120) / Math.cos(p1);
    return { lat: deg(lat), lng: deg(lng) };
  }

  window.CWT_WIDGETS = { el, photoUrl, newClientId, SignaturePad, PhotoPicker, MapPicker, MiniMap, latLngToUtm, utmToLatLng };
})();
