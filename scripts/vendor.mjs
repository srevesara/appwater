// คัดลอกไลบรารีหน้าเว็บจาก node_modules มาไว้ใน public/vendor (ไม่พึ่ง CDN ภายนอก)
//   - Leaflet (แผนที่), jsPDF + html2canvas (สร้างไฟล์ PDF), ฟอนต์ Sarabun (แสดงภาษาไทยในรายงาน)
import { mkdirSync, copyFileSync, cpSync } from 'node:fs';

const L = 'public/vendor/leaflet';
mkdirSync(L, { recursive: true });
for (const f of ['leaflet.js', 'leaflet.css']) copyFileSync(`node_modules/leaflet/dist/${f}`, `${L}/${f}`);
copyFileSync('node_modules/leaflet/LICENSE', `${L}/LICENSE`);
cpSync('node_modules/leaflet/dist/images', `${L}/images`, { recursive: true });

mkdirSync('public/vendor/pdf', { recursive: true });
copyFileSync('node_modules/jspdf/dist/jspdf.umd.min.js', 'public/vendor/pdf/jspdf.umd.min.js');
copyFileSync('node_modules/jspdf/LICENSE', 'public/vendor/pdf/LICENSE-jspdf');
copyFileSync('node_modules/html2canvas/dist/html2canvas.min.js', 'public/vendor/pdf/html2canvas.min.js');
copyFileSync('node_modules/html2canvas/LICENSE', 'public/vendor/pdf/LICENSE-html2canvas');

const F = 'public/vendor/fonts';
mkdirSync(F, { recursive: true });
for (const subset of ['thai', 'latin']) {
  for (const w of [400, 600, 700]) {
    copyFileSync(`node_modules/@fontsource/sarabun/files/sarabun-${subset}-${w}-normal.woff2`, `${F}/sarabun-${subset}-${w}.woff2`);
  }
}
copyFileSync('node_modules/@fontsource/sarabun/LICENSE', `${F}/LICENSE-Sarabun-OFL`);
console.log('คัดลอกไลบรารีไปที่ public/vendor แล้ว');
