// สร้างไฟล์ทดลองใช้ไฟล์เดียว (demo/water-survey-demo.html)
// รวม HTML + CSS + JS + ฟอนต์ + ไลบรารีไว้ในไฟล์เดียว และใช้ demo/mock-api.js จำลองเซิร์ฟเวอร์ในเบราว์เซอร์
// เปิดไฟล์ได้เลยโดยไม่ต้องมีเซิร์ฟเวอร์ ข้อมูลเก็บในเบราว์เซอร์นั้นเท่านั้น
import { readFileSync, writeFileSync } from 'node:fs';

const pub = (p) => readFileSync(`public${p}`);
const b64 = (buf) => Buffer.from(buf).toString('base64');
const inlineScript = (code) => `<script>\n${String(code).replace(/<\/script/gi, '<\\/script')}\n</script>`;

let html = readFileSync('public/index.html', 'utf8');

// CSS: ฝังฟอนต์และรูปของ Leaflet เป็น data URI
let leafletCss = pub('/vendor/leaflet/leaflet.css').toString()
  .replace(/url\(images\/([a-z0-9-]+\.png)\)/gi, (_, f) => `url(data:image/png;base64,${b64(pub(`/vendor/leaflet/images/${f}`))})`);
let appCss = pub('/app.css').toString()
  .replace(/url\("\/vendor\/fonts\/([a-z0-9-]+\.woff2)"\)/gi, (_, f) => `url(data:font/woff2;base64,${b64(pub(`/vendor/fonts/${f}`))})`);
const demoCss = `
.demo-bar { background: #fff4d6; color: #5b4300; border-bottom: 2px solid #f0c64f; padding: 8px 16px; display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: center; justify-content: center; font-size: .95rem; }
.demo-bar strong { color: #3d2c00; }
.demo-bar button { font: inherit; font-weight: 600; border: 1.5px solid #c99a1c; background: #fff; color: #5b4300; border-radius: 8px; padding: 4px 12px; min-height: 36px; cursor: pointer; }
@media print { .demo-bar { display: none !important; } }`;

html = html.replace('<link rel="stylesheet" href="/vendor/leaflet/leaflet.css">', `<style>\n${leafletCss}\n</style>`);
html = html.replace('<link rel="stylesheet" href="/app.css">', `<style>\n${appCss}\n${demoCss}\n</style>`);
html = html.replace('<link rel="icon" href="/favicon.svg" type="image/svg+xml">', `<link rel="icon" href="data:image/svg+xml;base64,${b64(pub('/favicon.svg'))}">`);
html = html.replace('<title>', '<title>ทดลองใช้ · ');

// แถบแจ้งโหมดทดลอง
html = html.replace('<a class="skip-link"', `<div class="demo-bar no-print" role="note">
    <span><strong>โหมดทดลองใช้</strong> — ข้อมูลที่กรอกเก็บไว้ในเบราว์เซอร์นี้เท่านั้น ไม่ได้ส่งขึ้นเซิร์ฟเวอร์ · เข้าสู่ระบบด้วยชื่อ/รหัสอะไรก็ได้</span>
    <button type="button" id="demo-reset">ล้างข้อมูลทดลอง</button>
  </div>
  <a class="skip-link"`);

// สคริปต์: ฝังทุกไฟล์ และใส่ตัวจำลองเซิร์ฟเวอร์ก่อนสคริปต์ของแอป
html = html.replace(/<script src="([^"]+)"><\/script>/g, (_, src) => {
  const code = pub(src).toString();
  const pre = src === '/js/survey-text.js' ? inlineScript(readFileSync('demo/mock-api.js', 'utf8')) + '\n  ' : '';
  return pre + inlineScript(code);
});
html = html.replace('</body>', `${inlineScript(`document.getElementById('demo-reset').addEventListener('click', () => { if (confirm('ล้างข้อมูลทดลองทั้งหมดและเริ่มใหม่ด้วยข้อมูลตัวอย่าง?')) window.CWT_DEMO.reset(); });`)}\n</body>`);

if (/(src|href)="\/(?!\/)/.test(html.replace(/href="#[^"]*"/g, ''))) {
  const left = html.match(/(src|href)="\/(?!\/)[^"]*"/g);
  throw new Error('ยังมีไฟล์ที่ไม่ได้ฝัง: ' + left.join(', '));
}
writeFileSync('demo/water-survey-demo.html', html);
console.log(`สร้าง demo/water-survey-demo.html แล้ว (${(html.length / 1024 / 1024).toFixed(2)} MB)`);
